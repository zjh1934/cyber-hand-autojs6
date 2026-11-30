// daemon/lib/policy.js — 急停 / 撤回 / 过期 / 失败重试决策
// 纯函数，不碰网络；fetch 由 daemon 做，这里只判定。

"use strict";

/** STOP.json: { "enabled": true, "reason": "..." } */
function stop(stopDoc) {
  if (!stopDoc) return { stopped: false, reason: "" };
  return { stopped: !!stopDoc.enabled, reason: stopDoc.reason || "" };
}

/** cancel.json: { "task_ids": ["..."], "all": false } */
function cancel(cancelDoc, taskId) {
  if (!cancelDoc) return false;
  if (cancelDoc.all) return true;
  var ids = cancelDoc.task_ids || [];
  return ids.indexOf(taskId) >= 0;
}

function expired(item, nowMs) {
  if (!item.expires_at) return false;
  var t = Date.parse(item.expires_at);
  return !isNaN(t) && nowMs > t;
}

/** 统计该 task 已失败次数（runs 里 ok=false 且未放弃） */
function failures(runs, taskId) {
  var n = 0;
  for (var i = 0; i < (runs || []).length; i++) {
    if (runs[i].task_id === taskId && !runs[i].ok && !runs[i].abandoned) n++;
  }
  return n;
}

/**
 * 失败后怎么办：
 *  attempts < max_retries → retry（不写 hashes，下轮还能被 pending 挑出来）
 *  否则 → abandon（写 hashes，永久跳过，留一条 abandoned 记录）
 */
function retryDecision(state, task, maxRetries) {
  var mr = (typeof task.max_retries === "number") ? task.max_retries
         : ((typeof maxRetries === "number") ? maxRetries : 2);
  var n = failures(state.runs || [], task.task_id);
  return {
    retry: n < mr,
    attempt: n + 1,
    failures: n,
    max_retries: mr,
    reason: n < mr ? ("第 " + (n + 1) + " 次失败，可重试") : ("已达 " + mr + " 次，放弃")
  };
}

/** 抓到一批时的总筛选：停 / 撤回 / 过期，返回 { runnable, skipped[] } */
function filter(items, stopDoc, cancelDoc, nowMs) {
  var s = stop(stopDoc);
  var runnable = [], skipped = [];
  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    if (s.stopped) { skipped.push({ task: it, why: "stop:" + s.reason }); continue; }
    if (cancel(cancelDoc, it.task_id)) { skipped.push({ task: it, why: "cancelled" }); continue; }
    if (expired(it, nowMs)) { skipped.push({ task: it, why: "expired" }); continue; }
    runnable.push(it);
  }
  return { runnable: runnable, skipped: skipped, stopped: s.stopped };
}

module.exports = { stop: stop, cancel: cancel, expired: expired,
                   failures: failures, retryDecision: retryDecision, filter: filter };
