// daemon/lib/heartbeat.js — 让远端（我）知道手机还活着
// state/heartbeat.json 节流写：状态没变且没到最小间隔就不写，压住 commit 数量。

"use strict";

function make(cfg, runtime, extra) {
  var e = extra || {};
  var fails = runtime.consecutive_failures || 0;
  return {
    schema: 1,
    at: new Date().toISOString(),
    device_id: e.device_id || "unknown",
    module_version: cfg.module_version || "1.2",
    app_version: e.app_version || "autojs6",
    running: !!runtime.running,
    running_task: runtime.running_task || "",
    last_poll_at: runtime.last_poll_at || "",
    next_poll_at: runtime.next_poll_at || "",
    poll_seq: runtime.poll_seq || 0,
    last_commit: runtime.last_commit || "",
    consecutive_failures: fails,
    last_error: runtime.last_error || "",
    outbox_pending: e.outbox_pending || 0,
    queue_len: e.queue_len || 0,
    update_pending: !!e.update_pending,
    mode: e.mode || "once",
    paused: !!e.paused,
    keepalive: e.keepalive || "",
    alert: fails >= (cfg.alert_after_failures || 3)
      ? ("连续失败 " + fails + " 轮: " + (runtime.last_error || "unknown")) : ""
  };
}

/** 该不该写：状态变化立即写；否则按 minIntervalMs 节流 */
function shouldWrite(prev, cur, minIntervalMs, nowMs) {
  if (!prev) return true;
  var keys = ["running", "running_task", "consecutive_failures", "last_error",
              "last_commit", "update_pending", "alert", "outbox_pending",
              "mode", "paused", "keepalive"];
  for (var i = 0; i < keys.length; i++) {
    if (String(prev[keys[i]] || "") !== String(cur[keys[i]] || "")) return true;
  }
  var t = Date.parse(prev.at || "") || 0;
  return (nowMs - t) >= minIntervalMs;
}

function write(cfg, files, feed, hb, outbox) {
  var path = (cfg.state_dir || "state") + "/heartbeat.json";
  var content = JSON.stringify(hb, null, 2);
  try {
    var r = feed.putFile(cfg, path, content, "heartbeat [skip ci]");
    if (r && r.ok) return { ok: true, path: path };
  } catch (e) { /* 落 outbox */ }
  if (outbox) outbox.enqueue(cfg, files,
    { path: path, content: content, message: "heartbeat [skip ci]", kind: "state" });
  return { ok: false, path: path, queued: true };
}

module.exports = { make: make, shouldWrite: shouldWrite, write: write };
