// daemon/lib/sync.js — 已执行记账 + 运行时状态（互斥/退避/僵死恢复）
"use strict";

function sha256Hex(bytes) {
  var md = java.security.MessageDigest.getInstance("SHA-256");
  md.update(bytes);
  var out = md.digest(), s = "";
  for (var i = 0; i < out.length; i++) {
    var v = out[i] & 0xff;
    s += (v < 16 ? "0" : "") + v.toString(16);
  }
  return s;
}

function readJson(files, path, fallback) {
  var p = files.path(path);
  if (!files.exists(p)) return JSON.parse(JSON.stringify(fallback));
  try { return JSON.parse(files.read(p)); }
  catch (e) { return JSON.parse(JSON.stringify(fallback)); }
}

function writeJson(files, path, obj) {
  var p = files.path(path);
  var dir = p.substring(0, p.lastIndexOf("/"));
  if (dir && !files.exists(dir)) files.mkdir(dir);
  files.write(p, JSON.stringify(obj, null, 2));
}

var EMPTY_STATE = { version: 2, hashes: [], runs: [] };
var EMPTY_RUNTIME = {
  version: 2, running: false, running_task: "", running_since: "",
  last_poll_at: "", next_poll_at: "", poll_seq: 0,
  consecutive_failures: 0, last_error: "", last_commit: ""
};

function loadState(cfg, files) {
  var d = readJson(files, (cfg.state_dir || "state") + "/executed.json", EMPTY_STATE);
  if (!d.hashes) d.hashes = [];
  if (!d.runs) d.runs = [];
  return d;
}
function saveState(cfg, files, s) {
  writeJson(files, (cfg.state_dir || "state") + "/executed.json", s);
}
function loadRuntime(cfg, files) {
  var d = readJson(files, (cfg.state_dir || "state") + "/runtime.json", EMPTY_RUNTIME);
  for (var k in EMPTY_RUNTIME) if (d[k] === undefined) d[k] = EMPTY_RUNTIME[k];
  return d;
}
function saveRuntime(cfg, files, r) {
  writeJson(files, (cfg.state_dir || "state") + "/runtime.json", r);
}

function taskId(item) {
  return item.task_id || item.id || (item.sha256 || "").slice(0, 12);
}

/** 待执行（保留旧契约供 test_sync 用） */
function pending(manifest, state) {
  var done = {};
  for (var i = 0; i < state.hashes.length; i++) done[state.hashes[i]] = true;
  var out = [], list = manifest.scripts || [];
  for (var j = 0; j < list.length; j++) {
    var s = list[j];
    if (!s.path || !s.sha256) continue;
    if (done[s.sha256]) continue;
    out.push({ path: s.path, sha256: s.sha256, desc: s.desc || "" });
  }
  return out;
}

function markDone(state, item, commitSha, result) {
  var s = { version: 2, hashes: state.hashes.slice(), runs: state.runs.slice(), last_sha: commitSha };
  if (s.hashes.indexOf(item.sha256) < 0) s.hashes.push(item.sha256);
  s.runs.push({
    at: new Date().toISOString(), task_id: taskId(item), path: item.path,
    sha256: item.sha256, commit: commitSha,
    ok: !!result.ok, ms: result.ms || 0, error: result.error || ""
  });
  return s;
}

/** 失败记账：默认不写 hashes（下轮还会被 pending 挑出来重试）；abandon=true 才永久跳过 */
function markFailed(state, item, commitSha, result, abandoned) {
  var s = {
    version: 2,
    hashes: state.hashes.slice(),
    runs: state.runs.slice(),
    last_sha: commitSha
  };
  if (abandoned && s.hashes.indexOf(item.sha256) < 0) s.hashes.push(item.sha256);
  s.runs.push({
    at: new Date().toISOString(), task_id: taskId(item), path: item.path,
    sha256: item.sha256, commit: commitSha,
    ok: false, abandoned: !!abandoned,
    attempt: result.attempt || 1,
    ms: result.ms || 0, error: result.error || ""
  });
  return s;
}

module.exports = {
  sha256Hex: sha256Hex, readJson: readJson, writeJson: writeJson,
  markFailed: markFailed,
  EMPTY_STATE: EMPTY_STATE, EMPTY_RUNTIME: EMPTY_RUNTIME,
  loadState: loadState, saveState: saveState,
  loadRuntime: loadRuntime, saveRuntime: saveRuntime,
  taskId: taskId, pending: pending, markDone: markDone
};
