// daemon/round.js — 单轮核心。daemon.js（常驻）与 once.js（闹钟单轮）共用。
// 不碰定时器、不碰进程锁；只负责「抓→认领→跑→回执→心跳→算下次间隔」这一轮。

"use strict";

var BASE = (typeof __dirname__ !== "undefined") ? __dirname__ : files.cwd();
function P(p) { return BASE + "/" + p; }
function req(n) { return require(P("lib/" + n + ".js")); }

var feed = req("feed"), sync = req("sync"), queueLib = req("queue");
var pollLib = req("poll"), receiptLib = req("receipt"), logmod = req("logger");
var lease = req("lease"), outbox = req("outbox"), policy = req("policy");
var heartbeat = req("heartbeat"), selfupdate = req("selfupdate");

function writeBack(cfg, files, path, text, msg, kind) {
  try {
    var r = feed.putFile(cfg, path, text, msg);
    if (r && r.ok) return { ok: true, queued: false };
  } catch (e) { /* 落队列 */ }
  outbox.enqueue(cfg, files,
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

function receipt(cfg, files, task, type, extra) {
  var r = receiptLib.write(cfg, files, feed, task, type, extra || {});
  if (r.pushed && r.pushed.ok === false) {
    outbox.enqueue(cfg, files, {
      path: r.path, content: JSON.stringify(r.receipt, null, 2),
      message: "receipt: " + r.receipt.task_id + " " + type + " [skip ci]", kind: "receipt"
    });
  }
  return r;
}

function runTask(cfg, files, task, commitSha, state, logger, runtime, attempt) {
  var started = new Date().toISOString(), t0 = Date.now();
  task.commit = commitSha;

  receipt(cfg, files, task, "ack",
    { poll_seq: runtime.poll_seq, next_poll_at: runtime.next_poll_at, attempt: attempt });
  receipt(cfg, files, task, "running",
    { poll_seq: runtime.poll_seq, started_at: started, attempt: attempt });

  var rec = logger.begin(task, commitSha);
  var ok = false, errorText = "", stack = "";
  try {
    var src = feed.fetchRaw(cfg, commitSha,
      (cfg.commands_dir || "commands") + "/scripts/" +
      task.path.substring(task.path.lastIndexOf("/") + 1));
    var bytes = new java.lang.String(src).getBytes("UTF-8");
    if (sync.sha256Hex(bytes) !== task.sha256) {
      throw new Error("sha256 不符，丢弃不执行: " + task.path);
    }
    var local = files.path((cfg.scripts_dir || "scripts") + "/" +
      task.path.substring(task.path.lastIndexOf("/") + 1));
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
  receipt(cfg, files, task, ok ? "done" : "fail", {
    poll_seq: runtime.poll_seq, started_at: started, finished_at: finished,
    duration_ms: Date.now() - t0,
    exit: ok ? "ok" : (stack.indexOf("timeout") >= 0 ? "timeout" : "error"),
    error: errorText, stack: stack, log_excerpt: excerpt,
    next_poll_at: runtime.next_poll_at, attempt: attempt
  });

  var result = { ok: ok, ms: Date.now() - t0, error: errorText, attempt: attempt };
  if (ok) return { state: sync.markDone(state, task, commitSha, result), retry: null, ok: true };

  var d = policy.retryDecision(state, task, cfg.max_retries);
  return {
    state: sync.markFailed(state, task, commitSha,
      { ms: result.ms, error: errorText, attempt: d.attempt }, !d.retry),
    retry: d, ok: false
  };
}

/** 依赖：A 失败则跳过所有 depends_on 含 A 的项 */
function skipDependents(items, failedId) {
  var out = [];
  for (var i = 0; i < items.length; i++) {
    var deps = items[i].depends_on || [];
    if (deps.indexOf(failedId) >= 0) out.push({ task: items[i], why: "depends-on-" + failedId + "-failed" });
  }
  return out;
}

/**
 * 跑完整一轮。
 * ctx: { files, state, runtime, logger, dev, lastHeartbeat, seed }
 * 返回 { state, runtime, hadWork, errText, success, skipped, delay, lastHeartbeat, md, day, paused }
 */
function runRound(cfg, ctx) {
  var files = ctx.files, state = ctx.state, runtime = ctx.runtime;
  var logger = ctx.logger, dev = ctx.dev;
  var commitSha = runtime.last_commit, hadWork = false, errText = "";
  var skipped = [], paused = false, pausedReason = "";

  try {
    var ob = outbox.flush(cfg, files, feed);
    if (ob.sent && typeof log !== "undefined") log("[cyber-hand] 补传 " + ob.sent + " 条积压");

    var info = feed.latest(cfg);
    commitSha = info.sha;

    var stopDoc = feed.optionalJson(cfg, commitSha, (cfg.commands_dir || "commands") + "/STOP.json");
    var cancelDoc = feed.optionalJson(cfg, commitSha, (cfg.commands_dir || "commands") + "/cancel.json");
    var pauseDoc = feed.optionalJson(cfg, commitSha, (cfg.commands_dir || "commands") + "/PAUSE.json");
    if (pauseDoc && pauseDoc.enabled) {
      paused = true; pausedReason = pauseDoc.reason || "";
      if (typeof log !== "undefined") log("[cyber-hand] PAUSE 生效：" + pausedReason);
    }

    if (cfg.self_update) {
      var mu = feed.optionalJson(cfg, commitSha,
        (cfg.commands_dir || "commands") + "/module/manifest.json");
      var plan = selfupdate.plan(mu, cfg.module_version);
      if (plan) {
        var mk = selfupdate.apply(cfg, files, feed, commitSha, plan);
        if (typeof log !== "undefined") {
          log("[cyber-hand] 模块有新版 " + plan.to + "，已下载到 " + mk.dir + "，重启守护生效");
        }
      }
    }

    var manifestText = feed.fetchRaw(cfg, commitSha,
      (cfg.commands_dir || "commands") + "/manifest.json");
    var manifest = JSON.parse(manifestText);
    if (manifest.commit_sha && manifest.commit_sha !== commitSha) {
      throw new Error("manifest 钉的 SHA 与 feed 不一致，跳过本轮");
    }

    var q = queueLib.dedup(queueLib.build(manifest, state));
    var f = paused
      ? { runnable: [], skipped: q.map(function (x) { return { task: x, why: "paused" }; }), stopped: true }
      : policy.filter(q, stopDoc, cancelDoc, Date.now());
    skipped = f.skipped.slice();
    for (var si = 0; si < skipped.length; si++) {
      receipt(cfg, files, skipped[si].task, "fail",
        { poll_seq: runtime.poll_seq, exit: "skipped", error: skipped[si].why });
    }
    if (f.stopped && !paused && typeof log !== "undefined") {
      log("[cyber-hand] 急停生效：" + policy.stop(stopDoc).reason);
    }

    runtime = pollLib.start(runtime,
      f.runnable.length ? f.runnable[0].task_id : "", new Date().toISOString());
    sync.saveRuntime(cfg, files, runtime);

    var runnable = f.runnable.slice();
    var failedIds = [];
    for (var i = 0; i < runnable.length; i++) {
      var task = runnable[i];
      var blocked = false;
      for (var k = 0; k < failedIds.length; k++) {
        if ((task.depends_on || []).indexOf(failedIds[k]) >= 0) blocked = true;
      }
      if (blocked) {
        skipped.push({ task: task, why: "depends-on-failed" });
        receipt(cfg, files, task, "fail",
          { poll_seq: runtime.poll_seq, exit: "skipped", error: "depends-on-failed" });
        continue;
      }
      var a = lease.acquire(cfg, files, feed, task, dev, commitSha, 1, Date.now());
      if (!a.acquired) {
        if (typeof log !== "undefined") log("[cyber-hand] 让出 " + task.task_id + "：" + a.reason);
        continue;
      }
      hadWork = true;
      var out = runTask(cfg, files, task, commitSha, state, logger, runtime, 1);
      state = out.state;
      lease.done(cfg, feed, task, dev, commitSha, 1, a.claim);
      sync.saveState(cfg, files, state);
      if (!out.ok) {
        failedIds.push(task.task_id);
        var more = skipDependents(runnable.slice(i + 1), task.task_id);
        for (var m = 0; m < more.length; m++) {
          skipped.push(more[m]);
          receipt(cfg, files, more[m].task, "fail",
            { poll_seq: runtime.poll_seq, exit: "skipped", error: more[m].why });
        }
      }
      if (out.retry && typeof log !== "undefined") {
        log("[cyber-hand] " + task.task_id + " " + out.retry.reason);
      }
      runtime = pollLib.start(runtime, task.task_id, runtime.running_since);
      sync.saveRuntime(cfg, files, runtime);
    }
  } catch (e) {
    errText = e.message || String(e);
    if (typeof log !== "undefined") log("[cyber-hand] 本轮异常: " + errText);
  } finally {
    var success = !errText;
    var delay = pollLib.nextDelayMs(cfg, runtime, ctx.seed || "device");
    if (paused) delay = Math.max(delay, (cfg.paused_interval_minutes || 60) * 60000);
    var nextIso = new Date(Date.now() + delay).toISOString();
    runtime = pollLib.finish(runtime, success, errText, nextIso, commitSha);
    sync.saveRuntime(cfg, files, runtime);

    var md = logger.flush();
    var day = logmod.day();
    if (cfg.write_logs) {
      writeBack(cfg, files, (cfg.logs_dir || "logs") + "/" + day + ".md", md,
        "log: cyber-hand " + day + " [skip ci]", "log");
    }
    if (cfg.write_state && (hadWork || !success || skipped.length)) {
      writeBack(cfg, files, (cfg.state_dir || "state") + "/executed.json",
        JSON.stringify(state, null, 2), "state: executed [skip ci]", "state");
      writeBack(cfg, files, (cfg.state_dir || "state") + "/runtime.json",
        JSON.stringify(runtime, null, 2), "state: runtime [skip ci]", "state");
    }

    var hb = heartbeat.make(cfg, runtime, {
      device_id: dev,
      outbox_pending: outbox.size(cfg, files),
      queue_len: skipped.length,
      update_pending: !!selfupdate.pending(cfg, files),
      mode: ctx.mode || "once",
      keepalive: ctx.keepalive || "",
      paused: paused
    });
    var lastHeartbeat = ctx.lastHeartbeat;
    if (heartbeat.shouldWrite(lastHeartbeat, hb,
        cfg.heartbeat_min_interval_ms || 1800000, Date.now())) {
      heartbeat.write(cfg, files, feed, hb, outbox);
      lastHeartbeat = hb;
    }

    // 本地日志轮转（只清本地，不动仓库）
    if (typeof rotateLocalLogs === "function") rotateLocalLogs(cfg, files, day);
    logger.records = [];
  }

  return {
    state: state, runtime: runtime, hadWork: hadWork, errText: errText,
    success: success, skipped: skipped, delay: delay,
    lastHeartbeat: lastHeartbeat, md: md, day: day, paused: paused,
    commitSha: commitSha
  };
}

/** 本地日志保留 N 天，files.remove 不存在时静默跳过 */
function rotateLocalLogs(cfg, files, day) {
  var keep = cfg.log_retention_days || 14;
  try {
    var dir = files.path(cfg.logs_dir || "logs");
    if (!files.exists(dir) || typeof files.listDir !== "function") return;
    var names = files.listDir(dir);
    var cutoff = Date.parse(day) - keep * 86400000;
    for (var i = 0; i < names.length; i++) {
      var n = names[i];
      var m = /^(\d{4}-\d{2}-\d{2})\.md$/.exec(n);
      if (m && Date.parse(m[1]) < cutoff && typeof files.remove === "function") {
        files.remove(cfg.logs_dir + "/" + n);
      }
    }
  } catch (e) { /* 轮转失败不影响主流程 */ }
}

module.exports = {
  runRound: runRound, runTask: runTask, writeBack: writeBack,
  skipDependents: skipDependents, rotateLocalLogs: rotateLocalLogs,
  libs: {
    feed: feed, sync: sync, queueLib: queueLib, pollLib: pollLib,
    receiptLib: receiptLib, logmod: logmod, lease: lease, outbox: outbox,
    policy: policy, heartbeat: heartbeat, selfupdate: selfupdate
  }
};
