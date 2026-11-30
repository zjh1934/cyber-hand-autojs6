// tests/test_poll.js — 频率与互斥：执行中不抓、失败退避、僵死恢复
"use strict";
const assert = require("assert");
const p = require("../daemon/lib/poll.js");
let n = 0;
const t = (s, f) => { f(); n++; console.log("  ok  " + s); };
const cfg = { poll_interval_minutes: 15, poll_jitter_minutes: 0, backoff_cap_minutes: 60, task_timeout_ms: 600000 };

t("基准 15 分钟", () => assert.strictEqual(p.nextDelayMs(cfg, { consecutive_failures: 0 }, "dev"), 15 * 60000));
t("失败退避 15→30→60→60 封顶", () => {
  assert.strictEqual(p.nextDelayMs(cfg, { consecutive_failures: 1 }, "dev"), 30 * 60000);
  assert.strictEqual(p.nextDelayMs(cfg, { consecutive_failures: 2 }, "dev"), 60 * 60000);
  assert.strictEqual(p.nextDelayMs(cfg, { consecutive_failures: 5 }, "dev"), 60 * 60000);
});
t("错峰稳定且落在 0..cap", () => {
  const c = Object.assign({}, cfg, { poll_jitter_minutes: 5 });
  const a = p.jitter(c, "pixel-7"), b = p.jitter(c, "pixel-7");
  assert.strictEqual(a, b); assert.ok(a >= 0 && a <= 5);
  assert.ok(p.nextDelayMs(c, { consecutive_failures: 0 }, "pixel-7") >= 15 * 60000);
});
t("正在跑 → 跳过本轮", () => {
  const r = { running: true, running_since: new Date().toISOString(), running_task: "t1" };
  assert.strictEqual(p.busyDecision(cfg, r, Date.now()).skip, true);
});
t("跑超时 → 判定僵死，不跳过", () => {
  const r = { running: true, running_since: new Date(Date.now() - 900000).toISOString(), running_task: "t1" };
  const d = p.busyDecision(cfg, r, Date.now());
  assert.strictEqual(d.skip, false); assert.strictEqual(d.stale, true);
});
t("没在跑 → 正常抓", () => assert.strictEqual(p.busyDecision(cfg, { running: false }, Date.now()).skip, false));
t("start 置 running + poll_seq 自增", () => {
  const r = p.start({ running: false, poll_seq: 3 }, "t1", "2026-11-30T00:00:00Z");
  assert.strictEqual(r.running, true); assert.strictEqual(r.poll_seq, 4);
  assert.strictEqual(r.running_task, "t1");
});
t("finish 成功归零失败计数，失败累加", () => {
  let r = p.finish({ running: true, consecutive_failures: 2, poll_seq: 4 }, false, "net", "iso", "sha");
  assert.strictEqual(r.running, false); assert.strictEqual(r.consecutive_failures, 3);
  r = p.finish(r, true, "", "iso2", "sha2");
  assert.strictEqual(r.consecutive_failures, 0); assert.strictEqual(r.last_commit, "sha2");
});
console.log("test_poll: " + n + " passed");
