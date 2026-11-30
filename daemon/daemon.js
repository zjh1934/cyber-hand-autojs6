// daemon/daemon.js — Cyber Hand 守护脚本，装进 AutoJs6 直接运行
// 不改 AutoJs6 任何一行：原有编辑器 / 选择器 / 录制 / 打包 / 插件 / AI / Compose 全部保留。
//
// 流程：订阅仓库 commit feed → 取最新 SHA → 按 SHA 拉 manifest 与脚本
//       → 比对 executed.json 找出「最新未执行」→ 自动执行 → 日志落盘 → 导出回流。

"use strict";

var BASE = (typeof __dirname__ !== "undefined") ? __dirname__ : files.cwd();
function pathTo(p) { return BASE + "/" + p; }

// AutoJs6 的 Rhino 自带 CommonJS require
var feed = require(pathTo("lib/feed.js"));
var sync = require(pathTo("lib/sync.js"));
var logmod = require(pathTo("lib/logger.js"));
var exporter = require(pathTo("lib/export.js"));

function readConfig() {
  var p = pathTo("config.json");
  if (!files.exists(p)) p = pathTo("../config.json");
  var cfg = JSON.parse(files.read(p));
  cfg.module_version = files.exists(pathTo("../VERSION")) ? files.read(pathTo("../VERSION")).trim() : "1.0";
  return cfg;
}

// 把脚本里的 log/console 输出收进本次记录，方便我查 bug
function capture(runRecord, logger, fn) {
  var oldLog = (typeof log !== "undefined") ? log : null;
  var oldPrint = (typeof console !== "undefined" && console.log) ? console.log : null;
  var collect = function (s) { logger.out(runRecord, s); };
  try {
    if (typeof log !== "undefined") globalThis.log = collect;
    if (typeof console !== "undefined") console.log = collect;
    logger.start(runRecord);
    fn();
    logger.end(runRecord, null);
  } catch (err) {
    logger.end(runRecord, err);
  } finally {
    if (oldLog) globalThis.log = oldLog;
    if (oldPrint && typeof console !== "undefined") console.log = oldPrint;
  }
}

function runOnce(cfg, logger, state) {
  var latestInfo = feed.latest(cfg);
  var commitSha = latestInfo.sha;
  var manifest;
  try {
    manifest = JSON.parse(feed.fetchRaw(cfg, commitSha, "manifest.json"));
  } catch (e) {
    logger.out({ output: [] }, "manifest 拉取失败: " + e.message);
    return state;
  }
  if (manifest.commit_sha && manifest.commit_sha !== commitSha) {
    throw new Error("manifest 钉的 SHA(" + manifest.commit_sha.slice(0, 8) + ") 与 feed(" + commitSha.slice(0, 8) + ") 不一致，跳过本轮");
  }

  var todo = sync.pending(manifest, state);
  if (!todo.length) {
    if (typeof log !== "undefined") log("[cyber-hand] 无未执行脚本 @ " + commitSha.slice(0, 8));
    return state;
  }

  var dir = files.path(cfg.scripts_dir);
  if (!files.exists(dir)) files.mkdir(dir);

  for (var i = 0; i < todo.length; i++) {
    var item = todo[i];
    var rec = logger.begin(item, commitSha);
    var src = null;
    try {
      src = feed.fetchRaw(cfg, commitSha, item.path);
      var bytes = new java.lang.String(src).getBytes("UTF-8");
      if (sync.sha256Hex(bytes) !== item.sha256) {
        throw new Error("sha256 不符，丢弃不执行: " + item.path);
      }
      var local = files.path(cfg.scripts_dir + "/" + item.path.substring(item.path.lastIndexOf("/") + 1));
      files.write(local, src);
      capture(rec, logger, function () {
        // 同一引擎 eval：异常堆栈完整，日志能直接拿来查 bug。
        eval(src);
      });
      if (!rec.ok) throw new Error(rec.error);
    } catch (err) {
      rec.ok = false;
      rec.error = err.message || String(err);
    }
    state = sync.markDone(state, item, commitSha, { ok: rec.ok, ms: rec.ms, error: rec.error });
    sync.saveState(cfg, files, state);
  }
  return state;
}

function main() {
  var cfg = readConfig();
  var state = sync.loadState(cfg, files);
  var logger = new logmod.Logger(cfg, files);

  function tick() {
    try {
      state = runOnce(cfg, logger, state);
      var md = logger.flush();
      var day = logmod.day();
      if (cfg.log_to_repo) {
        var res = exporter.toRepo(cfg, files, feed, md, day);
        if (typeof log !== "undefined") log("[cyber-hand] 日志回流: " + JSON.stringify(res));
      }
      if (typeof log !== "undefined") log("[cyber-hand] 本地日志: " + exporter.local(cfg, files, day).join(", "));
      logger.records = [];
    } catch (e) {
      if (typeof log !== "undefined") log("[cyber-hand] 本轮异常: " + (e.stack || e.message || e));
    }
  }

  if (!cfg.auto_execute) {
    if (typeof log !== "undefined") log("[cyber-hand] auto_execute=false，仅手动");
    return;
  }
  tick();
  var ms = Math.max(1, cfg.interval_minutes || 15) * 60 * 1000;
  setInterval(tick, ms);
  if (typeof toast !== "undefined") toast("Cyber Hand 已启动，每 " + (cfg.interval_minutes || 15) + " 分钟抓一次");
}

main();
