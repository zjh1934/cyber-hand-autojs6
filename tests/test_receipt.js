// tests/test_receipt.js — 回执字段契约（我查 bug 就靠这些字段）
"use strict";
const assert = require("assert");
const R = require("../daemon/lib/receipt.js");
let n = 0;
const t = (s, f) => { f(); n++; console.log("  ok  " + s); };

const cfg = { receipts_dir: "receipts", module_version: "1.1", write_receipts: true, token: "ghp_fake" };
const task = { task_id: "task-001", path: "scripts/a.js", sha256: "h1", commit: "abc123", priority: 1 };
const pushed = [];
const feed = { putFile: (c, path, content, msg) => { pushed.push({ path, content, msg }); return { ok: true, path }; } };
const files = { path: p => "/v/" + p, exists: () => true, mkdir: () => {}, write: () => {} };

t("ack 写 receipts/task-001.json", () => {
  const r = R.write(cfg, files, feed, task, "ack", { poll_seq: 7 });
  assert.strictEqual(r.path, "receipts/task-001.json");
  assert.strictEqual(r.pushed.ok, true);
});
t("四阶段字段齐全", () => {
  for (const type of ["ack", "running", "done", "fail"]) {
    const g = R.make(cfg, task, type, {
      poll_seq: 7, started_at: "s", finished_at: "f", duration_ms: 123,
      exit: type === "fail" ? "error" : "ok", error: "boom", stack: "at x",
      log_excerpt: "line1\nline2", next_poll_at: "iso"
    });
    for (const k of ["schema", "task_id", "type", "at", "module_version", "device_id",
                     "android", "app_version", "path", "sha256", "commit", "poll_seq",
                     "started_at", "finished_at", "duration_ms", "exit", "error",
                     "stack", "log_excerpt", "next_poll_at"]) {
      assert.ok(g[k] !== undefined, type + " 缺字段 " + k);
    }
  }
});
t("fail 默认 exit=error", () => assert.strictEqual(R.make(cfg, task, "fail", {}).exit, "error"));
t("write_receipts 关掉时不推仓库但本地仍记", () => {
  pushed.length = 0;
  const c = Object.assign({}, cfg, { write_receipts: false, token: "" });
  const store = {};
  const r = R.write(c, files, feed, task, "done", {}, store);
  assert.strictEqual(pushed.length, 0);
  assert.ok(store["receipts/task-001.json"]);
});
t("推送 message 带 task_id 与阶段且 skip ci", () => {
  pushed.length = 0;
  R.write(cfg, files, feed, task, "running", {});
  assert.ok(pushed[0].msg.indexOf("task-001") >= 0);
  assert.ok(pushed[0].msg.indexOf("running") >= 0);
  assert.ok(pushed[0].msg.indexOf("[skip ci]") >= 0);
});
console.log("test_receipt: " + n + " passed");
