// tests/test_queue.js — 抓到两条/多条指令的排队规则
"use strict";
const assert = require("assert");
const q = require("../daemon/lib/queue.js");
let n = 0;
const t = (s, f) => { f(); n++; console.log("  ok  " + s); };

const M = { scripts: [
  { path: "scripts/a.js", sha256: "h1", priority: 30, desc: "低优先" },
  { path: "scripts/b.js", sha256: "h2", priority: 1, desc: "高优先" },
  { path: "scripts/c.js", sha256: "h3", desc: "默认优先" },
  { path: "scripts/d.js", sha256: "", desc: "未验签" },
  { path: "scripts/e.js", sha256: "h5", priority: 1, desc: "同为高优先" }
] };

t("跳过未验签，4 条入队", () => {
  assert.strictEqual(q.build(M, { hashes: [] }).length, 4);
});
t("priority 小的先跑，同优先级保持发布顺序", () => {
  assert.deepStrictEqual(q.build(M, { hashes: [] }).map(x => x.path),
    ["scripts/b.js", "scripts/e.js", "scripts/c.js", "scripts/a.js"]);
});
t("已执行的不重跑", () => {
  assert.deepStrictEqual(q.build(M, { hashes: ["h2", "h3"] }).map(x => x.path),
    ["scripts/e.js", "scripts/a.js"]);
});
t("FIFO take 逐条出队", () => {
  const a = q.build(M, { hashes: [] });
  assert.strictEqual(q.take(a).path, "scripts/b.js");
  assert.strictEqual(q.take(a).path, "scripts/e.js");
  assert.strictEqual(a.length, 2);
});
t("同一 task_id 去重", () => {
  const a = q.build({ scripts: [
    { task_id: "x", path: "a", sha256: "h1" },
    { task_id: "x", path: "b", sha256: "h2" }
  ] }, { hashes: [] });
  assert.strictEqual(q.dedup(a).length, 1);
});
t("task_id 缺省用 sha256 前 12 位", () => {
  assert.strictEqual(q.build(M, { hashes: [] })[0].task_id, "h2");
});
t("空 manifest 不炸", () => assert.deepStrictEqual(q.build({}, { hashes: [] }), []));
console.log("test_queue: " + n + " passed");
