// daemon/lib/lease.js — 多设备认领：先写先得，避免两台手机抢同一条指令
// claims/<task_id>.json 单写者竞争：PUT 不带 sha 成功=拿到；已存在/409=让出。
// 租约带 at/status，超 lease_ttl_ms 的 running 视为僵死，可被接管。

"use strict";

function deviceId(cfg, files) {
  var p = files.path((cfg.state_dir || "state") + "/device_id.txt");
  if (files.exists(p)) {
    var v = String(files.read(p)).trim().replace(/[^A-Za-z0-9_-]/g, "_");
    if (v) return v;
  }
  var id = "dev-" + Date.now().toString(36) + "-" + Math.floor(Math.random() * 1e6).toString(36);
  var dir = p.substring(0, p.lastIndexOf("/"));
  if (dir && !files.exists(dir)) files.mkdir(dir);
  files.write(p, id);
  return id;
}

function claimPath(cfg, taskId) {
  return (cfg.claims_dir || "claims") + "/" + taskId + ".json";
}

function claimBody(task, dev, commitSha, attempt, status) {
  return {
    schema: 1, task_id: task.task_id, device_id: dev, writer: dev,
    commit: commitSha || "", attempt: attempt || 1, status: status || "running",
    at: new Date().toISOString()
  };
}

function isStale(claim, ttlMs, nowMs) {
  if (!claim || claim.status === "done") return false;
  var t = Date.parse(claim.at || "") || 0;
  return !t || (nowMs - t) > ttlMs;
}

/**
 * 尝试认领。返回 { acquired, reason, claim }
 * feed.tryCreate(path, content, message) -> { ok:true } | { ok:false, code:409|422|... }
 */
function acquire(cfg, files, feed, task, dev, commitSha, attempt, nowMs) {
  var ttl = cfg.lease_ttl_ms || 900000;
  var path = claimPath(cfg, task.task_id);
  var body = claimBody(task, dev, commitSha, attempt, "running");

  // 先看已有 claim
  try {
    var cur = feed.readJson(cfg, path);
    if (cur && !isStale(cur, ttl, nowMs)) {
      if (cur.device_id === dev && cur.status !== "done") {
        // 同一设备重跑（失败重试），覆盖续租
        var res = feed.updateJson(cfg, path, body, cur);
        return { acquired: !!res.ok, reason: "renew-self", claim: body };
      }
      return { acquired: false, reason: "held-by-" + (cur.device_id || "other"), claim: cur };
    }
  } catch (e) { /* 404 = 还没有 claim，往下走 */ }

  var r = feed.tryCreate(cfg, path, body, "claim: " + task.task_id + " [skip ci]");
  if (r && r.ok) return { acquired: true, reason: "created", claim: body };
  if (r && (r.code === 409 || r.code === 422)) {
    return { acquired: false, reason: "race-lost", claim: null };
  }
  return { acquired: false, reason: "network-" + ((r && r.code) || "unknown"), claim: null };
}

function done(cfg, feed, task, dev, commitSha, attempt, prev) {
  var path = claimPath(cfg, task.task_id);
  var body = claimBody(task, dev, commitSha, attempt, "done");
  try { return feed.updateJson(cfg, path, body, prev || null).ok; }
  catch (e) { return false; }
}

module.exports = {
  deviceId: deviceId, claimPath: claimPath, claimBody: claimBody,
  isStale: isStale, acquire: acquire, done: done
};
