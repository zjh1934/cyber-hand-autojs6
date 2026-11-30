// daemon/lib/queue.js — 抓到多条指令怎么办：串行 FIFO 队列
// 规则：跳过未验签 / 已执行 → 按 priority 升序（小优先）→ 同优先级保持 manifest 顺序。

"use strict";

function build(manifest, state) {
  var done = {};
  for (var i = 0; i < (state.hashes || []).length; i++) done[state.hashes[i]] = true;
  var list = manifest.scripts || [];
  var out = [];
  for (var j = 0; j < list.length; j++) {
    var s = list[j];
    if (!s.path || !s.sha256) continue;          // 未验签，不进队
    if (done[s.sha256]) continue;                 // 跑过，不重跑
    out.push({
      task_id: s.task_id || s.id || s.sha256.slice(0, 12),
      path: s.path,
      sha256: s.sha256,
      desc: s.desc || "",
      priority: (typeof s.priority === "number") ? s.priority : 10,
      timeout_ms: s.timeout_ms || 0,
      order: j
    });
  }
  out.sort(function (a, b) {
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.order - b.order;                    // 稳定：同优先级按发布顺序
  });
  return out;
}

/** 取队首，不移除由调用方 markDone 后重建；这里提供显式 shift 语义 */
function take(q) { return q.length ? q.shift() : null; }

/** 同一 task_id 在队列里只留一条 */
function dedup(q) {
  var seen = {}, out = [];
  for (var i = 0; i < q.length; i++) {
    if (seen[q[i].task_id]) continue;
    seen[q[i].task_id] = true; out.push(q[i]);
  }
  return out;
}

module.exports = { build: build, take: take, dedup: dedup };
