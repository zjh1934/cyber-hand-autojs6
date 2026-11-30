// tests/test_outbox.js — 写失败积压补传
"use strict";
const assert = require("assert");
const O = require("../daemon/lib/outbox.js");
let n = 0; const t = (s, f) => { f(); n++; console.log("  ok  " + s); };

function mockFiles() {
  const s = {};
  return { _s: s, path: p => "/v/" + p, exists: p => !!s[p],
    read: p => s[p], write: (p, v) => { s[p] = v; }, mkdir: () => {} };
}
const cfg = { outbox_dir: "outbox" };
const item = (p, k) => ({ path: p, content: "DATA-" + p, message: "m [skip ci]", kind: k || "receipt" });

t("入队并持久化", () => {
  const f = mockFiles();
  assert.strictEqual(O.enqueue(cfg, f, item("receipts/t1.json")), 1);
  assert.strictEqual(O.load(cfg, f).length, 1);
});
t("同 path 覆盖不堆重复", () => {
  const f = mockFiles(); O.enqueue(cfg, f, item("logs/a.md", "log"));
  O.enqueue(cfg, f, item("logs/a.md", "log"));
  assert.strictEqual(O.size(cfg, f), 1);
});
t("全部补传成功 → 队列清空", () => {
  const f = mockFiles(); O.enqueue(cfg, f, item("a")); O.enqueue(cfg, f, item("b"));
  const feed = { putFile: () => ({ ok: true }) };
  const r = O.flush(cfg, f, feed);
  assert.deepStrictEqual([r.sent, r.failed, r.remaining], [2, 0, 0]);
  assert.strictEqual(O.size(cfg, f), 0);
});
t("失败保留并累加 attempts", () => {
  const f = mockFiles(); O.enqueue(cfg, f, item("a"));
  const feed = { putFile: () => ({ ok: false }) };
  const r = O.flush(cfg, f, feed);
  assert.deepStrictEqual([r.sent, r.failed, r.remaining], [0, 1, 1]);
  assert.strictEqual(O.load(cfg, f)[0].attempts, 1);
  O.flush(cfg, f, feed);
  assert.strictEqual(O.load(cfg, f)[0].attempts, 2);
});
t("抛异常也保留", () => {
  const f = mockFiles(); O.enqueue(cfg, f, item("a"));
  const feed = { putFile: () => { throw new Error("401 token expired"); } };
  assert.strictEqual(O.flush(cfg, f, feed).remaining, 1);
});
t("超过上限先丢最老日志、保留回执", () => {
  const f = mockFiles();
  for (let i = 0; i < O.MAX + 30; i++) O.enqueue(cfg, f, item("logs/" + i + ".md", "log"));
  O.enqueue(cfg, f, item("receipts/keep.json"));
  const q = O.load(cfg, f);
  assert.ok(q.length <= O.MAX);
  assert.ok(q.some(x => x.path === "receipts/keep.json"));
});
t("部分成功只移除成功的", () => {
  const f = mockFiles(); O.enqueue(cfg, f, item("a")); O.enqueue(cfg, f, item("b"));
  const feed = { putFile: (c, p) => ({ ok: p === "a" }) };
  O.flush(cfg, f, feed);
  assert.deepStrictEqual(O.load(cfg, f).map(x => x.path), ["b"]);
});
console.log("test_outbox: " + n + " passed");
