// daemon/setup.js — 装机引导：只跑一次，把保活链路挂到 AutoJs6 的系统任务上。
// 在 AutoJs6 里运行它，然后按打印出来的清单手动开权限。

"use strict";

var BASE = (typeof __dirname__ !== "undefined") ? __dirname__ : files.cwd();
function P(p) { return BASE + "/" + p; }
function req(n) { return require(P("lib/" + n + ".js")); }

var keepalive = req("keepalive"), sync = req("sync"), lease = req("lease");

function out(s) { if (typeof log !== "undefined") log("[cyber-hand/setup] " + s); }
function toast_(s) { if (typeof toast !== "undefined") toast(s); }

function cfgRead() {
  var p = P("config.json");
  if (!files.exists(p)) p = P("../config.json");
  var c = JSON.parse(files.read(p));
  c.module_version = files.exists(P("../VERSION")) ? files.read(P("../VERSION")).trim() : "1.3";
  return c;
}

function main() {
  var cfg = cfgRead();
  var dev = lease.deviceId(cfg, files);
  var oncePath = P("once.js");
  var caps = keepalive.capabilities();

  out("=== Cyber Hand v" + cfg.module_version + " 装机 ===");
  out("设备: " + dev + " · 宿主: " +
      ((typeof app !== "undefined" && app.versionName) ? app.versionName : "autojs6"));
  out("包名: " + ((typeof app !== "undefined" && app.packageName) ? app.packageName : "org.autojs.autojs6"));
  out("保活能力: " + JSON.stringify(caps));

  var steps = keepalive.guide(cfg);
  for (var i = 0; i < steps.length; i++) out("  " + steps[i]);

  // 开机双保险
  var boot = keepalive.registerBoot(cfg, oncePath);
  out("开机广播任务: " + JSON.stringify(boot));

  // 清掉旧闹钟，排首个
  var cleared = keepalive.clearPending(cfg, oncePath);
  out("清理旧闹钟: " + cleared.removed + " / " + cleared.total);
  var first = keepalive.scheduleNext(cfg, oncePath, 60000);
  out("首个闹钟: " + JSON.stringify(first));

  // 记录装机会话
  var rec = {
    schema: 1,
    at: new Date().toISOString(),
    device_id: dev,
    module_version: cfg.module_version,
    once_path: oncePath,
    capabilities: caps,
    boot_task: boot,
    first_alarm: first,
    cleared: cleared,
    manual_steps: steps
  };
  var p = files.path((cfg.state_dir || "state") + "/setup.json");
  var dir = p.substring(0, p.lastIndexOf("/"));
  if (dir && !files.exists(dir)) files.mkdir(dir);
  files.write(p, JSON.stringify(rec, null, 2));

  if (!caps.persistent_tasks || !first.ok) {
    out("⚠ 持久化闹钟没挂上。请改用 daemon.js 常驻模式，并确认 AutoJs6 ≥ 6.8.0");
    toast_("保活未挂上，请运行 daemon.js");
  } else {
    out("✅ 已挂上。之后每轮 once.js 跑完会自己排下一次，进程被杀/开机都会自动恢复。");
    toast_("Cyber Hand 保活已配置");
  }
  out("=== 完成 ===");
}

main();
