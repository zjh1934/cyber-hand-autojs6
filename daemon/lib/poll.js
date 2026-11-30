// daemon/lib/poll.js — 抓取频率怎么算
// 基准 15 分钟；执行中不抓（single-flight）；跑完立刻补一次；
// 连续失败指数退避 15→30→60 封顶；加设备错峰避免整点打 API。

"use strict";

function jitter(cfg, seed) {
  var cap = Math.max(0, cfg.poll_jitter_minutes || 0);
  if (!cap) return 0;
  var h = 0, s = String(seed || "device");
  for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h % (cap + 1);
}

/** 下一次延迟（毫秒） */
function nextDelayMs(cfg, runtime, seed) {
  var base = Math.max(1, cfg.poll_interval_minutes || 15);
  var cap = Math.max(base, cfg.backoff_cap_minutes || 60);
  var f = runtime.consecutive_failures || 0;
  var minutes = f > 0 ? Math.min(cap, base * Math.pow(2, f)) : base;
  return Math.round((minutes + (f > 0 ? 0 : jitter(cfg, seed))) * 60 * 1000);
}

/** 执行中是否该跳过本轮；超时视为僵死，返回 stale 让调用方写 fail 回执 */
function busyDecision(cfg, runtime, nowMs) {
  if (!runtime.running) return { skip: false, stale: false };
  var since = Date.parse(runtime.running_since || "") || 0;
  var timeout = cfg.task_timeout_ms || 600000;
  if (since && (nowMs - since) > timeout) return { skip: false, stale: true };
  return { skip: true, stale: false };
}

function start(runtime, task, nowIso) {
  var r = {};
  for (var k in runtime) r[k] = runtime[k];
  r.running = true;
  r.running_task = task;
  r.running_since = nowIso;
  r.poll_seq = (r.poll_seq || 0) + 1;
  return r;
}

function finish(runtime, ok, err, nextIso, commit) {
  var r = {};
  for (var k in runtime) r[k] = runtime[k];
  r.running = false;
  r.running_task = "";
  r.running_since = "";
  r.last_poll_at = new Date().toISOString();
  r.next_poll_at = nextIso;
  r.last_commit = commit || r.last_commit;
  if (ok) { r.consecutive_failures = 0; r.last_error = ""; }
  else { r.consecutive_failures = (r.consecutive_failures || 0) + 1; r.last_error = err || "unknown"; }
  return r;
}

module.exports = {
  jitter: jitter, nextDelayMs: nextDelayMs, busyDecision: busyDecision,
  start: start, finish: finish
};
