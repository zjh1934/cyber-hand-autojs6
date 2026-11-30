// tests/test_sync.js — 「最新未执行」判定，直接跑真实 JS 模块
// 用法: node tests/test_sync.js
"use strict";
const assert = require("assert");
const sync = require("../daemon/lib/sync.js");

let pass = 0;
function t(name, fn) { fn(); pass++; console.log("  ok  " + name); }

const M = {
  commit_sha: "abc123",
  scripts: [
    { path: "scripts/a.js", sha256: "h1", desc: "A" },
    { path: "scripts/b.js", sha256: "h2", desc: "B" },
    { path: "scripts/c.js", sha256: "", desc: "未验签" },
    { path: "scripts/d.js", sha256: "h4", desc: "D" }
  ]
};

t("全新状态：跳过未验签，按 manifest 顺序挑出 3 个", () => {
  const p = sync.pending(M, { hashes: [], runs: [] });
  assert.deepStrictEqual(p.map(x => x.path), ["scripts/a.js", "scripts/b.js", "scripts/d.js"]);
  assert.deepStrictEqual(p.map(x => x.desc), ["A", "B", "D"]);
});

t("已执行过的不重跑", () => {
  const p = sync.pending(M, { hashes: ["h1", "h2"], runs: [] });
  assert.deepStrictEqual(p.map(x => x.path), ["scripts/d.js"]);
});

t("全部执行过 → 空", () => {
  assert.deepStrictEqual(sync.pending(M, { hashes: ["h1", "h2", "h4"] }), []);
});

t("manifest 空 / 缺 scripts 不炸", () => {
  assert.deepStrictEqual(sync.pending({}, { hashes: [] }), []);
  assert.deepStrictEqual(sync.pending({ scripts: null }, { hashes: [] }), []);
});

t("markDone 记账、不重复、runs 累加", () => {
  let s = { version: 1, hashes: [], last_sha: "", runs: [] };
  s = sync.markDone(s, { path: "scripts/a.js", sha256: "h1" }, "abc123", { ok: true, ms: 12 });
  assert.deepStrictEqual(s.hashes, ["h1"]);
  assert.strictEqual(s.last_sha, "abc123");
  assert.strictEqual(s.runs.length, 1);
  assert.strictEqual(s.runs[0].ok, true);
  assert.strictEqual(s.runs[0].ms, 12);
  s = sync.markDone(s, { path: "scripts/a.js", sha256: "h1" }, "abc123", { ok: false, ms: 3, error: "boom" });
  assert.deepStrictEqual(s.hashes, ["h1"], "同一 sha256 不能记两次");
  assert.strictEqual(s.runs.length, 2);
  assert.strictEqual(s.runs[1].error, "boom");
  s = sync.markDone(s, { path: "scripts/b.js", sha256: "h2" }, "def456", { ok: true, ms: 5 });
  assert.deepStrictEqual(s.hashes, ["h1", "h2"]);
  assert.strictEqual(s.last_sha, "def456");
  assert.strictEqual(s.runs.length, 3);
});

t("幂等闭环：跑完再判定只剩新增", () => {
  let s = { hashes: [], runs: [] };
  for (const item of sync.pending(M, s)) {
    s = sync.markDone(s, item, "abc123", { ok: true, ms: 1 });
  }
  assert.deepStrictEqual(sync.pending(M, s), []);
  const M2 = JSON.parse(JSON.stringify(M));
  M2.scripts.push({ path: "scripts/e.js", sha256: "h5", desc: "E" });
  assert.deepStrictEqual(sync.pending(M2, s).map(x => x.path), ["scripts/e.js"]);
});

console.log("test_sync: " + pass + " passed");
