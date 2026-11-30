// daemon/once.js — 闹钟拉起的「单轮进程」入口（v1.3 保活正解）
//
// 不再常驻。执行一次完整轮次后退出，由 AutoJs6 持久化定时任务在 N 分钟后重新拉起。
// 进程被杀 / Doze 冻结 / 开机：闹钟和 BootCompletedReceiver 负责恢复。
//
// 跨进程互斥：state/round.lock 本地锁 + 仓库 claims 每任务先写先得。
// 本地锁写入不是原子的（files.write 无 CAS），极端并发下靠 claims 兜底，不重复执行同一任务。

"use strict";

var BASE = (typeof __dirname__ !== "undefined") ? __dirname__ : files.cwd();
function P(p) { return BASE + "/" + p; }
function req(n) { return require(P("lib/" + n + ".js")); }

var round = require(P("round.js"));
var sync = req("sync"), pollLib = req("poll"), logmod = req("logger");
var lease = req("lease"), keepalive = req("keepalive"), receiptLib = req("receipt"), feed = req("feed");

var LOCK = "round.lock";

function cfgRead() {
  var p = P("config.json");
  if (!files.exists(p)) p = P("../config.json");
  var c = JSON.parse(files.read(p));
  c.module_version = files.exists(P("../VERSION")) ? files.read(P("../VERSION")).trim() : "1.3";
  return c;
}

function seed() { try { return device.brand + device.model; } catch (e) { return "device"; } }

function lockPath(cfg) { return (cfg.state_dir || "state") + "/" + LOCK; }

function readLock(cfg) {
  var p = files.path(lockPath(cfg));
  if (!files.exists(p)) return null;
  try { return JSON.parse(files.read(p)); } catch (e) { return null; }
}

function writeLock(cfg, obj) {
  var p = files.path(lockPath(cfg));
  var dir = p.substring(0, p.lastIndexOf("/"));
  if (dir && !files.exists(dir)) files.mkdir(dir);
  files.write(p, JSON.stringify(obj));
}

/** 返回 { proceed, stale, reason } */
function acquireLock(cfg) {
  var cur = readLock(cfg);
  var ttl = cfg.task_timeout_ms || 600000;
  if (!cur || !cur.running) return { proceed: true, stale: false, reason: "" };
  var t = Date.parse(cur.at || "") || 0;
  if (t && (Date.now() - t) > ttl) {
    return { proceed: true, stale: true, reason: "上一轮锁僵死超时，接管" };
  }
  return { proceed: false, stale: false, reason: "另一进程正在跑（" + (cur.dev || "?") + "）" };
}

function log(s) { if (typeof globalThis.log === "function") globalThis.log("[cyber-hand] " + s); }
function toast_(s) { if (typeof toast !== "undefined") toast(s); }

function main() {
  var cfg = cfgRead();
  var dev = lease.deviceId(cfg, files);
  cfg.device_id = dev;          // 回执与心跳共用，回流时才能关联
  var oncePath = P("once.js");

  // 0) 能力自检：写进心跳，我读得到
  var caps = keepalive.capabilities();
  log("保活能力: " + JSON.stringify(caps));

  // 1) 跨进程锁
  var lk = acquireLock(cfg);
  if (!lk.proceed) {
    log("本轮跳过：" + lk.reason);
    // 不排下一次：正在跑的那个进程会排。它若挂了，锁超时后由新进程接手再排。
    return;
  }
  if (lk.stale) {
    log(lk.reason);
    var st = { task_id: "round-lock-stale", path: "", sha256: "", commit: "" };
    try {
      receiptLib.write(cfg, files, feed, st, "fail", {
        poll_seq: 0, exit: "timeout", error: "stale round.lock beyond task_timeout_ms"
      });
    } catch (e) { /* 本地记不下就算了 */ }
  }
  writeLock(cfg, { running: true, at: new Date().toISOString(), dev: dev });

  var state = sync.loadState(cfg, files);
  var runtime = sync.loadRuntime(cfg, files);
  var logger = new logmod.Logger(cfg, files);
  var out = null;

  try {
    // 2) runtime 层互斥（兼容旧 daemon.js 常驻模式同时在跑的情况）
    var d = pollLib.busyDecision(cfg, runtime, Date.now());
    if (d.skip) {
      log("本轮跳过：runtime.running=true（常驻模式或另一轮未清）");
      return;
    }
    if (d.stale) {
      var st2 = { task_id: runtime.running_task || "runtime-stale", path: "", sha256: "", commit: runtime.last_commit };
      try {
        receiptLib.write(cfg, files, feed, st2, "fail", {
          poll_seq: runtime.poll_seq, exit: "timeout", error: "stale runtime.running"
        });
      } catch (e) { /* ignore */ }
      runtime = pollLib.finish(runtime, false, "stale task", new Date().toISOString(), runtime.last_commit);
    }

    // 3) 完整一轮
    out = round.runRound(cfg, {
      files: files, state: state, runtime: runtime, logger: logger,
      dev: dev, seed: seed(), mode: "once", lastHeartbeat: null,
      keepalive: caps.persistent_tasks ? "alarm" : "loop-fallback"
    });
    if (out) sync.saveRuntime(cfg, files, out.runtime);
    log("本轮完成：任务 " + (out && out.hadWork ? "有执行" : "无新增") +
        "，跳过 " + (out ? out.skipped.length : 0) +
        "，下次 " + Math.round((out ? out.delay : 0) / 60000) + " 分钟");
  } finally {
    // 4) 无论如何清锁，否则下一轮全被挡住
    writeLock(cfg, { running: false, at: new Date().toISOString(), dev: dev });
  }

  // 5) 清旧闹钟 → 排下一次 → 退出
  var delay = out ? out.delay : (cfg.poll_interval_minutes || 15) * 60000;
  var cleared = keepalive.clearPending(cfg, oncePath);
  var next = keepalive.scheduleNext(cfg, oncePath, delay);
  log("闹钟: 清理旧任务 " + cleared.removed + " 个 → " + JSON.stringify(next));

  if (!next.ok) {
    // 降级：tasks 模块不可用，退化成进程内常驻，至少别断
    log("持久化闹钟不可用，降级为 setInterval 常驻（进程被杀即停）");
    setInterval(function () {
      var s = sync.loadState(cfg, files);
      var r = sync.loadRuntime(cfg, files);
      var lg = new logmod.Logger(cfg, files);
      round.runRound(cfg, {
        files: files, state: s, runtime: r, logger: lg, dev: dev,
        seed: seed(), mode: "loop-fallback", lastHeartbeat: null
      });
    }, Math.max(60000, delay));
  } else {
    toast_("Cyber Hand v" + cfg.module_version + " 单轮完成 · " +
           Math.round(delay / 60000) + " 分钟后自动再醒");
  }
}

main();
