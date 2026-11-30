// tests/test_lease.js — 多设备认领
"use strict";
const assert = require("assert");
const L = require("../daemon/lib/lease.js");
let n = 0; const t = (s, f) => { f(); n++; console.log("  ok  " + s); };

function mockFiles() {
  const s = {};
  return { _s: s, path: p => "/v/" + p, exists: p => !!s[p],
    read: p => s[p], write: (p, v) => { s[p] = v; }, mkdir: () => {} };
}
function mockFeed(init) {
  const store = Object.assign({}, init || {});
  return {
    _s: store,
    readJson: (c, p) => { if (!store[p]) throw new Error("404"); return store[p]; },
    tryCreate: (c, p, o) => { if (store[p]) return { ok: false, code: 409 };
                              store[p] = o; return { ok: true, code: 201 }; },
    updateJson: (c, p, o) => { store[p] = o; return { ok: true, code: 200 }; }
  };
}
const cfg = { claims_dir: "claims", state_dir: "state", lease_ttl_ms: 900000 };
const task = { task_id: "t1", path: "scripts/a.js", sha256: "h1" };
const NOW = Date.parse("2026-11-30T12:00:00Z");

t("deviceId 稳定且可复现", () => {
  const f = mockFiles(); const a = L.deviceId(cfg, f), b = L.deviceId(cfg, f);
  assert.strictEqual(a, b); assert.ok(/^dev-/.test(a));
});
t("claim 路径按 task_id", () => assert.strictEqual(L.claimPath(cfg, "t1"), "claims/t1.json"));
t("先写先得", () => {
  const f = mockFeed();
  assert.strictEqual(L.acquire(cfg, {}, f, task, "dev-A", "sha1", 1, NOW).acquired, true);
  assert.strictEqual(L.acquire(cfg, {}, f, task, "dev-B", "sha1", 1, NOW).acquired, false);
});
t("他人持有 → 让出，理由带 device", () => {
  const f = mockFeed({ "claims/t1.json": { device_id: "dev-X", status: "running", at: new Date(NOW).toISOString() } });
  const r = L.acquire(cfg, {}, f, task, "dev-A", "sha1", 1, NOW);
  assert.strictEqual(r.acquired, false);
  assert.ok(r.reason.indexOf("dev-X") >= 0);
});
t("租约超时可被接管", () => {
  const f = mockFeed({ "claims/t1.json": { device_id: "dev-X", status: "running", at: new Date(NOW - 1000000).toISOString() } });
  assert.strictEqual(L.isStale(f._s["claims/t1.json"], 900000, NOW), true);
});
t("done 的 claim 不算僵死", () => {
  assert.strictEqual(L.isStale({ status: "done", at: new Date(NOW - 9999999).toISOString() }, 900000, NOW), false);
});
t("同一设备失败重试可续租", () => {
  const f = mockFeed({ "claims/t1.json": { device_id: "dev-A", status: "running", at: new Date(NOW).toISOString() } });
  const r = L.acquire(cfg, {}, f, task, "dev-A", "sha1", 2, NOW);
  assert.strictEqual(r.acquired, true); assert.strictEqual(r.reason, "renew-self");
});
t("done 写入 status=done", () => {
  const f = mockFeed(); L.done(cfg, f, task, "dev-A", "sha1", 1, null);
  assert.strictEqual(f._s["claims/t1.json"].status, "done");
});
console.log("test_lease: " + n + " passed");
