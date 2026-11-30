// tests/test_e2e.js — 端到端 mock 一轮完整 tick（不含真 eval/网络）
// 串起：抓 → 控制文件 → 排队 → 认领 → 成功/失败 → 重试决策 → 心跳 → 补传 → 去重
"use strict";
const assert = require("assert");
const feedLib = require("../daemon/lib/feed.js");
const sync = require("../daemon/lib/sync.js");
const Q = require("../daemon/lib/queue.js");
const P = require("../daemon/lib/policy.js");
const L = require("../daemon/lib/lease.js");
const O = require("../daemon/lib/outbox.js");
const H = require("../daemon/lib/heartbeat.js");
let n = 0; const t = (s, f) => { f(); n++; console.log("  ok  " + s); };

const NOW = Date.parse("2026-11-30T12:00:00Z");
const cfg = { owner: "o", repo: "r", branch: "main", private_repo: true, token: "t",
  commands_dir: "commands", receipts_dir: "receipts", logs_dir: "logs",
  state_dir: "state", claims_dir: "claims", outbox_dir: "outbox",
  max_retries: 2, module_version: "1.2", alert_after_failures: 3 };

const M = { commit_sha: "sha-1", scripts: [
  { task_id: "t-high", path: "scripts/a.js", sha256: "h1", priority: 1 },
  { task_id: "t-norm", path: "scripts/b.js", sha256: "h2", priority: 10 },
  { task_id: "t-cancel", path: "scripts/c.js", sha256: "h3", priority: 5 }
] };

function mockFiles() {
  const s = {};
  return { path: p => "/v/" + p, exists: p => !!s[p], read: p => s[p],
    write: (p, v) => { s[p] = v; }, mkdir: () => {} };
}

t("一轮：高优先先跑，撤回的跳过，已执行不重跑", () => {
  const f = mockFiles();
  let state = sync.loadState(cfg, f);
  const q = Q.dedup(Q.build(M, state));
  assert.deepStrictEqual(q.map(x => x.task_id), ["t-high", "t-cancel", "t-norm"]);
  const filtered = P.filter(q, null, { task_ids: ["t-cancel"] }, NOW);
  assert.deepStrictEqual(filtered.runnable.map(x => x.task_id), ["t-high", "t-norm"]);
  assert.strictEqual(filtered.skipped[0].why, "cancelled");

  // 认领 + 执行（模拟）
  const claims = {};
  const feed = {
    readJson: (c, p) => { if (!claims[p]) throw new Error("404"); return claims[p]; },
    tryCreate: (c, p, o) => { if (claims[p]) return { ok: false, code: 409 };
                              claims[p] = o; return { ok: true, code: 201 }; },
    updateJson: (c, p, o) => { claims[p] = o; return { ok: true }; }
  };
  const dev = "dev-1";
  for (const task of filtered.runnable) {
    assert.strictEqual(L.acquire(cfg, f, feed, task, dev, "sha-1", 1, NOW).acquired, true);
    state = sync.markDone(state, task, "sha-1", { ok: true, ms: 10 });
    L.done(cfg, feed, task, dev, "sha-1", 1, claims[L.claimPath(cfg, task.task_id)]);
  }
  sync.saveState(cfg, f, state);
  assert.strictEqual(sync.loadState(cfg, f).hashes.length, 2);

  // 下一轮只剩撤回那条（已被 cancel 记过 fail，这里验证去重）
  const q2 = Q.dedup(Q.build(M, state));
  assert.deepStrictEqual(q2.map(x => x.task_id), ["t-cancel"]);
});

t("失败不吞掉：第一次 retry，第三次 abandon", () => {
  const f = mockFiles();
  let state = { version: 2, hashes: [], runs: [] };
  const task = { task_id: "t-flaky", path: "scripts/x.js", sha256: "hx" };
  for (let i = 1; i <= 3; i++) {
    const d = P.retryDecision(state, task, 2);
    if (d.retry) {
      state = sync.markFailed(state, task, "sha", { attempt: i, error: "boom" }, false);
      assert.ok(state.hashes.indexOf("hx") < 0, "第 " + i + " 次不应永久跳过");
    } else {
      state = sync.markFailed(state, task, "sha", { attempt: i, error: "boom" }, true);
      assert.ok(state.hashes.indexOf("hx") >= 0, "到上限应放弃");
    }
  }
  assert.strictEqual(state.runs.length, 3);
  assert.strictEqual(P.failures(state.runs, "t-flaky"), 2);
});

t("写失败 → outbox → 下轮补传 → 清空", () => {
  const f = mockFiles();
  let online = false;
  const feed = { putFile: () => { if (!online) throw new Error("403 rate limit"); return { ok: true }; } };
  const path = "receipts/t-high.json";
  try { feed.putFile(cfg, path, "{}", "m"); }
  catch (e) { O.enqueue(cfg, f, { path: path, content: "{}", message: "m", kind: "receipt" }); }
  assert.strictEqual(O.size(cfg, f), 1);
  online = true;
  assert.strictEqual(O.flush(cfg, f, feed).sent, 1);
  assert.strictEqual(O.size(cfg, f), 0);
});

t("心跳反映连续失败并出告警", () => {
  const rt = { running: false, poll_seq: 3, consecutive_failures: 4, last_error: "401 token expired" };
  const hb = H.make(cfg, rt, { device_id: "dev-1", outbox_pending: 1 });
  assert.ok(hb.alert.indexOf("401") >= 0);
  assert.strictEqual(hb.outbox_pending, 1);
});

t("私有仓必须 API 模式、按 SHA 取文件", () => {
  assert.ok(feedLib.apiUrl(cfg).indexOf("api.github.com") >= 0);
  assert.ok(feedLib.contentsUrl(cfg, "sha-1", "commands/manifest.json").indexOf("?ref=sha-1") >= 0);
  assert.strictEqual(feedLib.headers(cfg).Authorization, "Bearer t");
});

console.log("test_e2e: " + n + " passed");
