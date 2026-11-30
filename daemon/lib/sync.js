// daemon/lib/sync.js — 「最新未执行」判定
// 规则：manifest.scripts 里，sha256 不在 executed.hashes 中的，按 manifest 顺序取；
// sha256 为空的跳过（防手动改脚本没跑 publish）；校验不过的丢弃。
// 纯函数，GitHub 上的 test_sync.py 用同一套用例验证。

"use strict";

function sha256Hex(bytes) {
  var md = java.security.MessageDigest.getInstance("SHA-256");
  md.update(bytes);
  var out = md.digest();
  var s = "";
  for (var i = 0; i < out.length; i++) {
    var v = out[i] & 0xff;
    s += (v < 16 ? "0" : "") + v.toString(16);
  }
  return s;
}

function loadState(cfg, files) {
  var p = files.path(cfg.state_file);
  if (!files.exists(p)) return { version: 1, hashes: [], last_sha: "", runs: [] };
  try {
    var d = JSON.parse(files.read(p));
    if (!d.hashes) d.hashes = [];
    if (!d.runs) d.runs = [];
    return d;
  } catch (e) {
    return { version: 1, hashes: [], last_sha: "", runs: [] };
  }
}

function saveState(cfg, files, state) {
  files.write(files.path(cfg.state_file), JSON.stringify(state, null, 2));
}

/** 返回待执行列表，每项 { path, sha256, desc } */
function pending(manifest, state) {
  var done = {};
  for (var i = 0; i < state.hashes.length; i++) done[state.hashes[i]] = true;
  var out = [];
  var list = manifest.scripts || [];
  for (var j = 0; j < list.length; j++) {
    var s = list[j];
    if (!s.path || !s.sha256) continue;      // 未验签的跳过
    if (done[s.sha256]) continue;            // 已执行过，不重跑
    out.push({ path: s.path, sha256: s.sha256, desc: s.desc || "" });
  }
  return out;
}

/** 执行完记账，返回新 state */
function markDone(state, item, commitSha, result) {
  var s = { version: 1, hashes: state.hashes.slice(), last_sha: commitSha, runs: state.runs.slice() };
  if (s.hashes.indexOf(item.sha256) < 0) s.hashes.push(item.sha256);
  s.runs.push({
    at: new Date().toISOString(),
    path: item.path,
    sha256: item.sha256,
    commit: commitSha,
    ok: !!result.ok,
    ms: result.ms || 0,
    error: result.error || ""
  });
  return s;
}

module.exports = {
  sha256Hex: sha256Hex,
  loadState: loadState,
  saveState: saveState,
  pending: pending,
  markDone: markDone
};
