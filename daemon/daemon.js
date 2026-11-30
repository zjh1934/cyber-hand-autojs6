// daemon/daemon.js — Cyber Hand v1.1 守护脚本（装进 AutoJs6）
//
// 单飞：执行中到点不抓、不重入。
// 队列：抓到多条按 priority + 发布顺序串行 FIFO，一条 done 才下一条。
// 回执：ack → running → done/fail，写 receipts/<task_id>.json。
// 频率：基准 15min + 设备错峰；失败退避 15→30→60；跑完立刻 catch-up。
// 目录：commands/ 我写，receipts/ + logs/ + state/ 手机写，互不覆盖。

"use strict";

var BASE = (typeof __dirname__ !== "undefined") ? __dirname__ : files.cwd();
function P(p) { return BASE + "/" + p; }
function req(n) { return require(P("lib/" + n + ".js")); }

var feed = req("feed"), sync = req("sync"), queueLib = req("queue");
var pollLib = req("poll"), receiptLib = req("receipt"), logmod = req("logger");

var busy = false;   // 进程内 single-flight，比 runtime.json 更快
var timer = null;

function cfgRead() {
  var p = P("config.json");
  if (!files.exists(p)) p = P("../config.json");
  var c = JSON.parse(files.read(p));
  c.module_version = files.exists(P("../VERSION")) ? files.read(P("../VERSION")).trim() : "1.1";
  return c;
}

function deviceSeed() {
  try { return device.brand + device.model; } catch (e) { return "device"; }
}

function capture(rec, logger, fn) {
  var oldLog = (typeof log !== "undefined") ? log : null;
  var collect = function (s) { logger.out(rec, s); };
  try {
    if (typeof log !== "undefined") globalThis.log = collect;
    logger.start(rec); fn(); logger.end(rec, null);
  } catch (err) {
    logger.end(rec, err);
  } finally {
    if (oldLog) globalThis.log = oldLog;
  }
}

function putLog(cfg, md, day) {
  if (!cfg.write_logs || !cfg.token) return { ok: false, reason: "disabled" };
  try {
    return feed.putFile(cfg, (cfg.logs_dir || "logs") + "/" + day + ".md", md,
      "log: cyber-hand " + day + " [skip ci]");
  } catch (e) { return { ok: false, reason: e.message || String(e) }; }
}

function putState(cfg, state, runtime) {
  if (!cfg.write_state || !cfg.token) return;
  try {
    feed.putFile(cfg, (cfg.state_dir || "state") + "/executed.json",
      JSON.stringify(state, null, 2), "state: executed [skip ci]");
    feed.putFile(cfg, (cfg.state_dir || "state") + "/runtime.json",
      JSON.stringify(runtime, null, 2), "state: runtime [skip ci]");
  } catch (e) { /* 回流失败不影响本地执行 */ }
}

function runTask(cfg, task, commitSha, state, logger, runtime) {
  var started = new Date().toISOString();
  var t0 = Date.now();
  task.commit = commitSha;

  receiptLib.write(cfg, files, feed, task, "ack", {
    poll_seq: runtime.poll_seq, next_poll_at: runtime.next_poll_at
  });
  receiptLib.write(cfg, files, feed, task, "running", {
    poll_seq: runtime.poll_seq, started_at: started
  });

  var rec = logger.begin(task, commitSha);
  var ok = false, errorText = "", stack = "";
  try {
    var src = feed.fetchRaw(cfg, commitSha, (cfg.commands_dir || "commands") + "/" + task.path);
    var bytes = new java.lang.String(src).getBytes("UTF-8");
    if (sync.sha256Hex(bytes) !== task.sha256) {
      throw new Error("sha256 不符，丢弃不执行: " + task.path);
    }
    var local = files.path((cfg.scripts_dir || "scripts") + "/" + task.path.substring(task.path.lastIndexOf("/") + 1));
    var ld = local.substring(0, local.lastIndexOf("/"));
    if (ld && !files.exists(ld)) files.mkdir(ld);
    files.write(local, src);
    capture(rec, logger, function () { eval(src); });
    if (!rec.ok) throw new Error(rec.error);
    ok = true;
  } catch (err) {
    errorText = err.message || String(err);
    stack = (err.stack || "").slice(0, 4000);
    rec.ok = false; rec.error = errorText;
  }

  var finished = new Date().toISOString();
  var excerpt = rec.output.slice(-20).join("\n").slice(0, 4000);
  receiptLib.write(cfg, files, feed, task, ok ? "done" : "fail", {
    poll_seq: runtime.poll_seq, started_at: started, finished_at: finished,
    duration_ms: Date.now() - t0,
    exit: ok ? "ok" : (stack.indexOf("timeout") >= 0 ? "timeout" : "error"),
    error: errorText, stack: stack, log_excerpt: excerpt,
    next_poll_at: runtime.next_poll_at
  });

  return sync.markDone(state, task, commitSha, {
    ok: ok, ms: Date.now() - t0, error: errorText
  });
}

function tick(cfg, state, runtime, logger) {
  if (busy) {
    if (typeof log !== "undefined") log("[cyber-hand] 本轮跳过：正在跑任务（single-flight）");
    return;
  }
  var decision = pollLib.busyDecision(cfg, runtime, Date.now());
  if (decision.skip) return;
  if (decision.stale) {
    if (typeof log !== "undefined") log("[cyber-hand] 上一轮僵死超时，重置并写 fail 回执");
    var st = { task_id: runtime.running_task, path: runtime.running_task, sha256: "", commit: runtime.last_commit };
    receiptLib.write(cfg, files, feed, st, "fail", {
      poll_seq: runtime.poll_seq, exit: "timeout", error: "stale running beyond task_timeout_ms"
    });
    runtime = pollLib.finish(runtime, false, "stale task", new Date().toISOString(), runtime.last_commit);
  }

  busy = true;
  var commitSha = runtime.last_commit, hadWork = false, errText = "";
  try {
    var info = feed.latest(cfg);
    commitSha = info.sha;
    var manifestText = feed.fetchRaw(cfg, commitSha,
      (cfg.commands_dir || "commands") + "/manifest.json");
    var manifest = JSON.parse(manifestText);
    if (manifest.commit_sha && manifest.commit_sha !== commitSha) {
      throw new Error("manifest 钉的 SHA 与 feed 不一致，跳过本轮");
    }
    var q = queueLib.dedup(queueLib.build(manifest, state));
    runtime = pollLib.start(runtime, q.length ? q[0].task_id : "", new Date().toISOString());
    sync.saveRuntime(cfg, files, runtime);

    for (var i = 0; i < q.length; i++) {
      hadWork = true;
      // 执行中即使到点也不再拉：busy=true 会让后续 tick 直接返回
      state = runTask(cfg, q[i], commitSha, state, logger, runtime);
      sync.saveState(cfg, files, state);
      runtime = pollLib.start(runtime, q[i].task_id, runtime.running_since);
      sync.saveRuntime(cfg, files, runtime);
    }
  } catch (e) {
    errText = e.message || String(e);
    if (typeof log !== "undefined") log("[cyber-hand] 本轮异常: " + errText);
  } finally {
    var success = !errText;
    var delay = pollLib.nextDelayMs(cfg, runtime, deviceSeed());
    var nextIso = new Date(Date.now() + delay).toISOString();
    runtime = pollLib.finish(runtime, success, errText, nextIso, commitSha);
    sync.saveRuntime(cfg, files, runtime);

    var md = logger.flush();
    var day = logmod.day();
    putLog(cfg, md, day);
    putState(cfg, state, runtime);
    logger.records = [];
    busy = false;

    // 跑完立刻 catch-up：刚执行时有新 commit 进来，不等下一个 15 分钟
    if (hadWork && success) {
      timer = setTimeout(function () { tick(cfg, state, runtime, logger); }, 1500);
      return;
    }
    timer = setTimeout(function () { tick(cfg, state, runtime, logger); }, delay);
    if (typeof log !== "undefined") {
      log("[cyber-hand] 下次抓取 " + runtime.next_poll_at +
          "（间隔 " + Math.round(delay / 60000) + " 分钟，连续失败 " + runtime.consecutive_failures + "）");
    }
  }
}

function main() {
  var cfg = cfgRead();
  if (!cfg.private_repo || !cfg.token) {
    if (typeof log !== "undefined") log("[cyber-hand] 私有中继仓必须在 config.json 填 fine-grained token");
  }
  var state = sync.loadState(cfg, files);
  var runtime = sync.loadRuntime(cfg, files);
  var logger = new logmod.Logger(cfg, files);
  if (!cfg.auto_execute) {
    if (typeof log !== "undefined") log("[cyber-hand] auto_execute=false");
    return;
  }
  tick(cfg, state, runtime, logger);   // 启动立即抓一次
  if (typeof toast !== "undefined") {
    toast("Cyber Hand v" + cfg.module_version + " 已启动 · 每 " +
          (cfg.poll_interval_minutes || 15) + " 分钟抓一次");
  }
}

main();
