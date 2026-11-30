// daemon/lib/outbox.js — 写回仓失败时的本地积压补传
// 回执/日志/状态/claim 的 PUT 失败（断网、401、403 限流、409）→ 入队 → 下轮补传。
// 队列有上限，超出先丢最老的日志类，保留回执与 claim。

"use strict";

var MAX = 200;

function queuePath(cfg) {
  return (cfg.outbox_dir || "outbox") + "/queue.json";
}

function load(cfg, files) {
  var p = files.path(queuePath(cfg));
  if (!files.exists(p)) return [];
  try { var a = JSON.parse(files.read(p)); return Array.isArray(a) ? a : []; }
  catch (e) { return []; }
}

function save(cfg, files, q) {
  var p = files.path(queuePath(cfg));
  var dir = p.substring(0, p.lastIndexOf("/"));
  if (dir && !files.exists(dir)) files.mkdir(dir);
  files.write(p, JSON.stringify(q, null, 2));
}

/** item: { path, content, message, kind: receipt|log|state|claim } */
function enqueue(cfg, files, item) {
  var q = load(cfg, files);
  // 同 path 覆盖，避免同一文件堆多条
  q = q.filter(function (x) { return x.path !== item.path; });
  q.push({
    path: item.path, content: item.content, message: item.message || "cyber-hand outbox [skip ci]",
    kind: item.kind || "log", at: new Date().toISOString(), attempts: 0
  });
  if (q.length > MAX) {
    var logs = q.filter(function (x) { return x.kind === "log"; });
    var keep = q.filter(function (x) { return x.kind !== "log"; });
    q = keep.concat(logs.slice(-Math.max(0, MAX - keep.length)));
  }
  save(cfg, files, q);
  return q.length;
}

/** 逐条补传；成功移除，失败保留并累加 attempts。返回 {sent, failed, remaining} */
function flush(cfg, files, feed) {
  var q = load(cfg, files);
  var left = [], sent = 0, failed = 0;
  for (var i = 0; i < q.length; i++) {
    var it = q[i];
    try {
      var r = feed.putFile(cfg, it.path, it.content, it.message);
      if (r && r.ok) { sent++; continue; }
    } catch (e) { /* 落到 failed */ }
    it.attempts = (it.attempts || 0) + 1;
    failed++;
    left.push(it);
  }
  save(cfg, files, left);
  return { sent: sent, failed: failed, remaining: left.length };
}

function size(cfg, files) { return load(cfg, files).length; }

module.exports = { MAX: MAX, queuePath: queuePath, load: load, save: save,
                   enqueue: enqueue, flush: flush, size: size };
