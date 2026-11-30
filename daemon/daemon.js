// daemon/daemon.js — Cyber Hand v1.2 守护脚本（装进 AutoJs6）
//
// v1.2 补：多设备认领(lease) / 写失败补传(outbox) / 急停·撤回·过期·重试(policy)
//          / 存活心跳(heartbeat) / 模块自更新(selfupdate) / 养成回流(assistant/)
// 仍然：上游 AutoJs6 一行不改，只加 JS 模块。

"use strict";

var BASE = (typeof __dirname__ !== "undefined") ? __dirname__ : files.cwd();
function P(p) { return BASE + "/" + p; }
function req(n) { return require(P("lib/" + n + ".js")); }

var feed = req("feed"), sync = req("sync"), queueLib = req("queue");
var pollLib = req("poll"), receiptLib = req("receipt"), logmod = req("logger");
var lease = req("lease"), outbox = req("outbox"), policy = req("policy");
var heartbeat = req("heartbeat"), selfupdate = req("selfupdate");

var busy = false, timer = null, lastHeartbeat = null;

function cfgRead() {
  var p = P("config.json");
  if (!files.exists(p)) p = P("../config.json");
  var c = JSON.parse(files.read(p));
  c.module_version = files.exists(P("../VERSION")) ? files.read(P("../VERSION")).trim() : "1.2";
  return c;
}
function seed() { try { return device.brand + device.model; } catch (e) { return "device"; } }
function nowMs() { return Date.now(); }

/** 统一的「写回仓」：失败自动进 outbox */
function writeBack(cfg, files2, path, text, msg, kind) {
  try {
    var r = feed.putFile(cfg, path, text, msg);
    if (r && r.ok) return { ok: true, queued: false };
  } catch (e) { /* 落队列 */ }
  outbox.enqueue(cfg, files2,
    { path: path, content: text, message: msg || (path + " [skip ci]"), kind: kind || "log" });
  return { ok: false, queued: true };
}

function capture(rec, logger, fn) {
  var oldLog = (typeof log !== "undefined") ? log : null;
  var collect = function (s) { logger.out(rec, s); };
  try {
    if (typeof log !== "undefined") globalThis.log = collect;
    logger.start(rec); fn(); logger.end(rec, null);
  } catch (err) { logger.end(rec, err); }
  finally { if (oldLog) globalThis.log = oldLog; }
}

function putLog(cfg, md, day) {
  if (!cfg.write_logs) return;
  writeBack(cfg, files, (cfg.logs_dir || "logs") + "/" + day + ".md", md,
    "log: cyber-hand " + day + " [skip ci]", "log");
}

function putState(cfg, state, runtime) {
  if (!cfg.write_state) return;
  writeBack(cfg, files, (cfg.state_dir || "state") + "/executed.json",
    JSON.stringify(state, null, 2), "state: executed [skip ci]", "state");
  writeBack(cfg, files, (cfg.state_dir || "state") + "/runtime.json",
    JSON.stringify(runtime, null, 2), "state: runtime [skip ci]", "state");
}

/** 回执四阶段；推送失败的路径补进 outbox */
function receipt(cfg, task, type, extra) {
  var r = receiptLib.write(cfg, files, feed, task, type, extra || {});
  if (r.pushed && r.pushed.ok === false) {
    outbox.enqueue(cfg, files, {
      path: r.path, content: JSON.stringify(r.receipt, null, 2),
      message: "receipt: " + r.receipt.task_id + " " + type + " [skip ci]", kind: "receipt"
    });
  }
  return r;
}

function runTask(cfg, task, commitSha, state, logger, runtime, dev, attempt) {
  var started = new Date().toISOString(), t0 = nowMs();
  task.commit = commitSha;

  receipt(cfg, task, "ack", { poll_seq: runtime.poll_seq, next_poll_at: runtime.next_poll_at, attempt: attempt });
  receipt(cfg, task, "running", { poll_seq: runtime.poll_seq, started_at: started, attempt: attempt });

  var rec = logger.begin(task, commitSha);
  var ok = false, errorText = "", stack = "";
  try {
    var src = feed.fetchRaw(cfg, commitSha,
      (cfg.commands_dir || "commands") + "/scripts/" + task.path.substring(task.path.lastIndexOf("/") + 1));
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
  receipt(cfg, task, ok ? "done" : "fail", {
    poll_seq: runtime.poll_seq, started_at: started, finished_at: finished,
    duration_ms: nowMs() - t0,
    exit: ok ? "ok" : (stack.indexOf("timeout") >= 0 ? "timeout" : "error"),
    error: errorText, stack: stack, log_excerpt: excerpt,
    next_poll_at: runtime.next_poll_at, attempt: attempt
  });

  var result = { ok: ok, ms: nowMs() - t0, error: errorText, attempt: attempt };
  if (ok) return { state: sync.markDone(state, task, commitSha, result), retry: null };

  var d = policy.retryDecision(state, task, cfg.max_retries);
  return {
    state: sync.markFailed(state, task, commitSha,
      { ms: result.ms, error: errorText, attempt: d.attempt }, !d.retry),
    retry: d
  };
}

function touchHeartbeat(cfg, runtime, dev, extra) {
  var e = {
    device_id: dev,
    outbox_pending: outbox.size(cfg, files),
    update_pending: !!selfupdate.pending(cfg, files)
  };
  if (extra) for (var k in extra) e[k] = extra[k];
  var hb = heartbeat.make(cfg, runtime, e);
  if (heartbeat.shouldWrite(lastHeartbeat, hb,
      cfg.heartbeat_min_interval_ms || 1800000, nowMs())) {
    heartbeat.write(cfg, files, feed, hb, outbox);
    lastHeartbeat = hb;
  }
  return hb;
}

function tick(cfg, state, runtime, logger, dev) {
  if (busy) {
    if (typeof log !== "undefined") log("[cyber-hand] 本轮跳过：正在跑任务（single-flight）");
    return;
  }
  var decision = pollLib.busyDecision(cfg, runtime, nowMs());
  if (decision.skip) return;
  if (decision.stale) {
    var st = { task_id: runtime.running_task, path: runtime.running_task, sha256: "", commit: runtime.last_commit };
    receipt(cfg, st, "fail", { poll_seq: runtime.poll_seq, exit: "timeout", error: "stale beyond task_timeout_ms" });
    runtime = pollLib.finish(runtime, false, "stale task", new Date().toISOString(), runtime.last_commit);
  }

  busy = true;
  var commitSha = runtime.last_commit, hadWork = false, errText = "", skipped = [];
  try {
    // 0) 先补传上次写失败的
    var ob = outbox.flush(cfg, files, feed);
    if (ob.sent && typeof log !== "undefined") log("[cyber-hand] 补传 " + ob.sent + " 条积压");

    var info = feed.latest(cfg);
    commitSha = info.sha;

    // 1) 控制文件 + 模块自更新
    var stopDoc = feed.optionalJson(cfg, commitSha, (cfg.commands_dir || "commands") + "/STOP.json");
    var cancelDoc = feed.optionalJson(cfg, commitSha, (cfg.commands_dir || "commands") + "/cancel.json");
    if (cfg.self_update) {
      var mu = feed.optionalJson(cfg, commitSha, (cfg.commands_dir || "commands") + "/module/manifest.json");
      var plan = selfupdate.plan(mu, cfg.module_version);
      if (plan) {
        var mk = selfupdate.apply(cfg, files, feed, commitSha, plan);
        if (typeof log !== "undefined") log("[cyber-hand] 模块有新版 " + plan.to + "，已下载到 " + mk.dir + "，重启守护生效");
      }
    }

    // 2) 拉指令清单
    var manifestText = feed.fetchRaw(cfg, commitSha,
      (cfg.commands_dir || "commands") + "/manifest.json");
    var manifest = JSON.parse(manifestText);
    if (manifest.commit_sha && manifest.commit_sha !== commitSha) {
      throw new Error("manifest 钉的 SHA 与 feed 不一致，跳过本轮");
    }

    var q = queueLib.dedup(queueLib.build(manifest, state));
    var f = policy.filter(q, stopDoc, cancelDoc, nowMs());
    skipped = f.skipped;
    for (var si = 0; si < skipped.length; si++) {
      receipt(cfg, skipped[si].task, "fail",
        { poll_seq: runtime.poll_seq, exit: "skipped", error: skipped[si].why });
    }
    if (f.stopped && typeof log !== "undefined") log("[cyber-hand] 急停生效：" + policy.stop(stopDoc).reason);

    runtime = pollLib.start(runtime, f.runnable.length ? f.runnable[0].task_id : "", new Date().toISOString());
    sync.saveRuntime(cfg, files, runtime);

    // 3) 逐条认领 → 执行
    for (var i = 0; i < f.runnable.length; i++) {
      var task = f.runnable[i];
      var a = lease.acquire(cfg, files, feed, task, dev, commitSha, 1, nowMs());
      if (!a.acquired) {
        if (typeof log !== "undefined") log("[cyber-hand] 让出 " + task.task_id + "：" + a.reason);
        continue;
      }
      hadWork = true;
      var out = runTask(cfg, task, commitSha, state, logger, runtime, dev, 1);
      state = out.state;
      lease.done(cfg, feed, task, dev, commitSha, 1, a.claim);
      sync.saveState(cfg, files, state);
      if (out.retry && typeof log !== "undefined") log("[cyber-hand] " + task.task_id + " " + out.retry.reason);
    }
  } catch (e) {
    errText = e.message || String(e);
    if (typeof log !== "undefined") log("[cyber-hand] 本轮异常: " + errText);
  } finally {
    var success = !errText;
    var delay = pollLib.nextDelayMs(cfg, runtime, seed());
    var nextIso = new Date(nowMs() + delay).toISOString();
    runtime = pollLib.finish(runtime, success, errText, nextIso, commitSha);
    sync.saveRuntime(cfg, files, runtime);

    var md = logger.flush();
    var day = logmod.day();
    putLog(cfg, md, day);
    if (hadWork || !success || skipped.length) putState(cfg, state, runtime);
    touchHeartbeat(cfg, runtime, dev, { queue_len: skipped.length });
    logger.records = [];
    busy = false;

    if (hadWork && success) {
      timer = setTimeout(function () { tick(cfg, state, runtime, logger, dev); }, 1500);
      return;
    }
    timer = setTimeout(function () { tick(cfg, state, runtime, logger, dev); }, delay);
    if (typeof log !== "undefined") {
      log("[cyber-hand] 下次 " + runtime.next_poll_at +
          "（" + Math.round(delay / 60000) + " 分钟，失败 " + runtime.consecutive_failures +
          "，积压 " + outbox.size(cfg, files) + "）");
    }
  }
}

function main() {
  var cfg = cfgRead();
  if (!cfg.private_repo || !cfg.token) {
    if (typeof log !== "undefined") log("[cyber-hand] 私有中继仓必须在 config.json 填 fine-grained token");
  }
  var dev = lease.deviceId(cfg, files);
  var state = sync.loadState(cfg, files);
  var runtime = sync.loadRuntime(cfg, files);
  var logger = new logmod.Logger(cfg, files);
  if (!cfg.auto_execute) {
    if (typeof log !== "undefined") log("[cyber-hand] auto_execute=false");
    return;
  }
  tick(cfg, state, runtime, logger, dev);
  if (typeof toast !== "undefined") {
    toast("Cyber Hand v" + cfg.module_version + " 启动 · " + dev + " · 每 " +
          (cfg.poll_interval_minutes || 15) + " 分钟抓一次");
  }
}

main();
