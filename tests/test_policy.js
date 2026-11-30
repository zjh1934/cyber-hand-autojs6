// tests/test_policy.js — 急停 / 撤回 / 过期 / 重试
"use strict";
const assert = require("assert");
const P = require("../daemon/lib/policy.js");
let n = 0; const t = (s, f) => { f(); n++; console.log("  ok  " + s); };
const NOW = Date.parse("2026-11-30T12:00:00Z");
const A = { task_id: "a", path: "a.js", sha256: "h1" };
const B = { task_id: "b", path: "b.js", sha256: "h2" };

t("急停：一条都不跑", () => {
  const r = P.filter([A, B], { enabled: true, reason: "手滑发错了" }, null, NOW);
  assert.strictEqual(r.stopped, true);
  assert.strictEqual(r.runnable.length, 0);
  assert.ok(r.skipped[0].why.indexOf("手滑") >= 0);
});
t("没 STOP 正常放行", () => assert.strictEqual(P.filter([A], null, null, NOW).runnable.length, 1));
t("撤回单条", () => {
  const r = P.filter([A, B], null, { task_ids: ["a"] }, NOW);
  assert.deepStrictEqual(r.runnable.map(x => x.task_id), ["b"]);
});
t("cancel.all 全撤", () => assert.strictEqual(P.filter([A, B], null, { all: true }, NOW).runnable.length, 0));
t("过期跳过", () => {
  const e = Object.assign({}, B, { expires_at: "2026-11-29T00:00:00Z" });
  assert.deepStrictEqual(P.filter([A, e], null, null, NOW).runnable.map(x => x.task_id), ["a"]);
});
t("没 expires_at / 非法日期不误杀", () => {
  assert.strictEqual(P.expired(A, NOW), false);
  assert.strictEqual(P.expired({ expires_at: "不是日期" }, NOW), false);
});
t("失败次数只数该 task 且未 abandoned 的", () => {
  const runs = [
    { task_id: "a", ok: false }, { task_id: "b", ok: false },
    { task_id: "a", ok: false, abandoned: true }, { task_id: "a", ok: true }
  ];
  assert.strictEqual(P.failures(runs, "a"), 1);
});
t("未到上限 → retry，attempt 递增", () => {
  const s = { runs: [{ task_id: "a", ok: false }] };
  const d = P.retryDecision(s, A, 2);
  assert.strictEqual(d.retry, true); assert.strictEqual(d.attempt, 2);
});
t("到上限 → abandon", () => {
  const s = { runs: [{ task_id: "a", ok: false }, { task_id: "a", ok: false }] };
  const d = P.retryDecision(s, A, 2);
  assert.strictEqual(d.retry, false); assert.ok(d.reason.indexOf("放弃") >= 0);
});
t("task 自带 max_retries 优先", () => {
  const s = { runs: [{ task_id: "a", ok: false }] };
  assert.strictEqual(P.retryDecision(s, Object.assign({}, A, { max_retries: 1 }), 5).retry, false);
});
console.log("test_policy: " + n + " passed");
