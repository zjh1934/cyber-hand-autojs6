// daemon/lib/selfupdate.js — 模块自更新：发现新版本 → 下载到 daemon.new/ → 提示重启
// 关键：绝不 eval / 热替换正在跑的自己。只落盘 + 写 update-pending.json。

"use strict";

function versionGt(a, b) {
  function parts(v) { return String(v || "0").split(".").map(function (x) { return parseInt(x, 10) || 0; }); }
  var x = parts(a), y = parts(b);
  for (var i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] || 0) > (y[i] || 0)) return true;
    if ((x[i] || 0) < (y[i] || 0)) return false;
  }
  return false;
}

/** remote: { version, files: ["lib/feed.js", ...] }；返回待更新清单或 null */
function plan(remote, localVersion) {
  if (!remote || !remote.version) return null;
  if (!versionGt(remote.version, localVersion)) return null;
  var files = remote.files || [];
  return { from: localVersion, to: remote.version, files: files, at: new Date().toISOString() };
}

/** 下载到 daemon.new/，不碰 daemon/ 本体 */
function apply(cfg, files, feed, sha, p) {
  var base = (cfg.selfupdate_dir || "daemon.new");
  var got = [], missed = [];
  for (var i = 0; i < p.files.length; i++) {
    var rel = p.files[i];
    try {
      var src = feed.fetchRaw(cfg, sha, "commands/module/" + rel);
      var full = files.path(base + "/" + rel);
      var dir = full.substring(0, full.lastIndexOf("/"));
      if (dir && !files.exists(dir)) files.mkdir(dir);
      files.write(full, src);
      got.push(rel);
    } catch (e) { missed.push(rel); }
  }
  var marker = {
    version: p.to, from: p.from, at: p.at,
    downloaded: got, missing: missed,
    dir: base,
    hint: "把 " + base + "/ 里的文件覆盖到 daemon/ 对应位置，再重新运行 setup.js + once.js 生效；守护进程不会热替换正在跑的自己"
  };
  var mp = files.path((cfg.state_dir || "state") + "/update-pending.json");
  var md = mp.substring(0, mp.lastIndexOf("/"));
  if (md && !files.exists(md)) files.mkdir(md);
  files.write(mp, JSON.stringify(marker, null, 2));
  return marker;
}

function pending(cfg, files) {
  var p = files.path((cfg.state_dir || "state") + "/update-pending.json");
  if (!files.exists(p)) return null;
  try { return JSON.parse(files.read(p)); } catch (e) { return null; }
}

module.exports = { versionGt: versionGt, plan: plan, apply: apply, pending: pending };
