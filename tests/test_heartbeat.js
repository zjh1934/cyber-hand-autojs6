// tests/test_heartbeat.js — 存活心跳与节流
"use strict";
const assert = require("assert");
const H = require("../daemon/lib/heartbeat.js");
let n = 0; const t = (s, f) => { f(); n++; console.log("  ok  " + s); };
const cfg = { module_version: "1.2", state_dir: "state", alert_after_failures: 3 };
const rt = { running: false, running_task: "", last_poll_at: "t1", next_poll_at: "t2",
             poll_seq: 9, last_commit: "abc", consecutive_failures: 0, last_error: "" };

t("字段齐全", () => {
  const h = H.make(cfg, rt, { device_id: "dev-1", app_version: "6.8.0", outbox_pending: 2, queue_len: 3 });
  for (const k of ["at", "device_id", "module_version", "app_version", "running",
                   "last_poll_at", "next_poll_at", "poll_seq", "last_commit",
                   "consecutive_failures", "outbox_pending", "queue_len", "alert"]) {
    assert.ok(h[k] !== undefined, "缺 " + k);
  }
});
t("连续失败到阈值出 alert", () => {
  const r = Object.assign({}, rt, { consecutive_failures: 4, last_error: "401" });
  assert.ok(H.make(cfg, r, {}).alert.indexOf("401") >= 0);
});
t("未到阈值无告警", () => assert.strictEqual(H.make(cfg, rt, {}).alert, ""));
t("首次必写", () => assert.strictEqual(H.shouldWrite(null, H.make(cfg, rt, {}), 1800000, Date.now()), true));
t("状态没变且没到间隔 → 不写", () => {
  const a = H.make(cfg, rt, {}); const b = H.make(cfg, rt, {});
  assert.strictEqual(H.shouldWrite(a, b, 1800000, Date.parse(a.at) + 60000), false);
});
t("状态变化立即写", () => {
  const a = H.make(cfg, rt, {});
  const b = H.make(cfg, Object.assign({}, rt, { consecutive_failures: 1 }), {});
  assert.strictEqual(H.shouldWrite(a, b, 1800000, Date.parse(a.at) + 1000), true);
});
t("超过最小间隔即使没变化也写", () => {
  const a = H.make(cfg, rt, {}); const b = H.make(cfg, rt, {});
  assert.strictEqual(H.shouldWrite(a, b, 1800000, Date.parse(a.at) + 1800001), true);
});
t("PUT 失败落 outbox", () => {
  const files = { path: p => "/v/" + p, exists: () => true, read: () => "", write: () => {}, mkdir: () => {} };
  const feed = { putFile: () => { throw new Error("403"); } };
  const enq = []; const outbox = { enqueue: (c, f, i) => enq.push(i) };
  const r = H.write(cfg, files, feed, H.make(cfg, rt, {}), outbox);
  assert.strictEqual(r.ok, false); assert.strictEqual(r.queued, true);
  assert.strictEqual(enq[0].path, "state/heartbeat.json");
});
console.log("test_heartbeat: " + n + " passed");
