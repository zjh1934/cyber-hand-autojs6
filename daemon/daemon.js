// daemon/daemon.js — 常驻兼容模式（v1.3 起不再是主推方案）
//
// 主推：setup.js 装机 + once.js（系统闹钟拉起的单轮进程）。
// 这里保留给「tasks 模块不可用 / 想手动常驻」的场景，与 once.js 共用 round.js，
// 保证两条路径行为完全一致。

"use strict";

var BASE = (typeof __dirname__ !== "undefined") ? __dirname__ : files.cwd();
function P(p) { return BASE + "/" + p; }
function req(n) { return require(P("lib/" + n + ".js")); }

var round = require(P("round.js"));
var sync = req("sync"), pollLib = req("poll"), logmod = req("logger");
var lease = req("lease"), keepalive = req("keepalive");

var busy = false, timer = null, lastHeartbeat = null;

function cfgRead() {
  var p = P("config.json");
  if (!files.exists(p)) p = P("../config.json");
  var c = JSON.parse(files.read(p));
  c.module_version = files.exists(P("../VERSION")) ? files.read(P("../VERSION")).trim() : "1.3";
  return c;
}
function seed() { try { return device.brand + device.model; } catch (e) { return "device"; } }

function tick(cfg, state, runtime, logger, dev) {
  if (busy) return;
  var d = pollLib.busyDecision(cfg, runtime, Date.now());
  if (d.skip) return;
  busy = true;
  var out = null;
  try {
    out = round.runRound(cfg, {
      files: files, state: state, runtime: runtime, logger: logger,
      dev: dev, seed: seed(), mode: "loop", lastHeartbeat: lastHeartbeat
    });
    state = out.state; runtime = out.runtime; lastHeartbeat = out.lastHeartbeat;
    sync.saveRuntime(cfg, files, runtime);
  } finally { busy = false; }

  var delay = (out && out.hadWork && out.success) ? 1500 : ((out && out.delay) || 900000);
  timer = setTimeout(function () { tick(cfg, state, runtime, logger, dev); }, delay);
  if (typeof log !== "undefined") {
    log("[cyber-hand] 常驻模式 · 下次 " + Math.round(delay / 60000) + " 分钟");
  }
}

function main() {
  var cfg = cfgRead();
  if (!cfg.private_repo || !cfg.token) {
    if (typeof log !== "undefined") log("[cyber-hand] 私有中继仓必须在 config.json 填 fine-grained token");
  }
  var caps = keepalive.capabilities();
  if (caps.persistent_tasks && typeof log !== "undefined") {
    log("[cyber-hand] 检测到持久化定时任务，建议改用 setup.js + once.js（更抗杀后台）");
  }
  var dev = lease.deviceId(cfg, files);
  cfg.device_id = dev;
  var state = sync.loadState(cfg, files);
  var runtime = sync.loadRuntime(cfg, files);
  var logger = new logmod.Logger(cfg, files);
  if (!cfg.auto_execute) {
    if (typeof log !== "undefined") log("[cyber-hand] auto_execute=false");
    return;
  }
  tick(cfg, state, runtime, logger, dev);
  if (typeof toast !== "undefined") {
    toast("Cyber Hand v" + cfg.module_version + " 常驻模式启动");
  }
}

main();
