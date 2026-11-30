// daemon/lib/keepalive.js — 保活
//
// 主路径（v1.3）：AutoJs6 6.8.0 自带 `tasks` 脚本模块与 BootCompletedReceiver。
//   setup.js 挂首个一次性闹钟 + BOOT_COMPLETED IntentTask；
//   once.js 跑一轮 → clearPending 清旧 → scheduleNext 排下一次 → 进程退出。
//   进程被杀 / Doze / 开机都由系统调度恢复，不需要前台服务、不需要常驻 setInterval。
//
// 备选路径（定制版 APK / 非 AutoJs6 宿主）：本文件下半段的 AlarmManager 纯函数与
//   custom-apk/kotlin 里的 CyberHandService 是一套，仅在宿主没有 tasks 模块时才用。
//
// 所有「算时间 / 计划」的部分抽成纯函数，tests/test_keepalive.js 在 Node 里验证；
// 端到端由 tests/test_once_runtime.js、test_setup_runtime.js 在 mock 运行时里跑主脚本。

"use strict";

var ACTION_BOOT = "android.intent.action.BOOT_COMPLETED";

/** 取宿主暴露的定时任务模块（AutoJs6 里是 tasks / $tasks） */
function tasksModule() {
  try {
    if (typeof tasks !== "undefined" && tasks &&
        typeof tasks.addDisposableTask === "function") return tasks;
  } catch (e) { /* ignore */ }
  try {
    if (typeof $tasks !== "undefined" && $tasks &&
        typeof $tasks.addDisposableTask === "function") return $tasks;
  } catch (e) { /* ignore */ }
  return null;
}

/** 能力自检：结果写进心跳与 setup.json，我读得到 */
function capabilities() {
  var t = tasksModule();
  var sdk = 33;
  try { sdk = (typeof device !== "undefined" && device.release) ? parseInt(device.release, 10) || 33 : 33; }
  catch (e) { sdk = 33; }
  return {
    persistent_tasks: !!t,
    timed_task_api: !!t ? ["addDisposableTask", "addIntentTask", "queryTimedTasks", "removeTimedTask"] : [],
    exact_alarm: !!t,
    boot_receiver: !!t,
    foreground_service_needed: false,     // 单轮跑完即退，不需要常驻
    sdk: sdk,
    fallback: !!t ? "none" : "setInterval-loop",
    strategy: "one-shot-process + system-alarm",
    note: "进程死了无所谓，闹钟到点由系统重新拉起"
  };
}

/** 装机后必须人工点一次的清单（系统设置不能代开） */
function guide(cfg) {
  return [
    "1. 忽略电池优化：设置 → 电池 → 忽略电池优化 → 允许本应用（Doze 下不被推迟）",
    "2. 精确闹钟：安卓 12+ → 设置 → 特殊权限 → 精确闹钟 → 允许",
    "3. 通知权限：安卓 13+ → 允许通知（宿主定时任务的通知渠道）",
    "4. 自启动白名单：小米/华为/OPPO/vivo 各自入口里允许开机自启",
    "5. 锁定后台：最近任务里把 AutoJs6 下拉锁定，避免一键清理",
    "6. 保持 AutoJs6 ≥ 6.8.0，并确认 config.json 里的 token 是有效的 fine-grained PAT"
  ];
}

/** 开机双保险：上游 BootCompletedReceiver 会恢复任务库，这里再注册一条 IntentTask */
function registerBoot(cfg, oncePath) {
  var t = tasksModule();
  if (!t) return { ok: false, reason: "tasks 模块不可用" };
  try {
    var r = t.addIntentTask({
      action: ACTION_BOOT,
      path: oncePath,
      desc: "cyber-hand 开机后重排首个闹钟"
    });
    return { ok: true, id: r && (r.id || r), action: ACTION_BOOT, path: oncePath };
  } catch (e) {
    return { ok: false, reason: e.message || String(e) };
  }
}

/** 清掉之前排的一次性任务，避免闹钟越堆越多 */
function clearPending(cfg, oncePath) {
  var t = tasksModule();
  if (!t || typeof t.queryTimedTasks !== "function") return { removed: 0, total: 0, ok: false };
  try {
    var list = t.queryTimedTasks() || [];
    var mine = list.filter(function (x) {
      if (!x) return false;
      var p = x.path || (x.opt && x.opt.path) || "";
      return p.indexOf("once.js") >= 0 || (x.desc || "").indexOf("cyber-hand") >= 0;
    });
    var removed = 0;
    for (var i = 0; i < mine.length; i++) {
      var id = mine[i].id != null ? mine[i].id : (mine[i].getId ? mine[i].getId() : null);
      if (id != null && typeof t.removeTimedTask === "function") {
        t.removeTimedTask(id); removed++;
      }
    }
    return { removed: removed, total: list.length, ok: true };
  } catch (e) {
    return { removed: 0, total: 0, ok: false, reason: e.message || String(e) };
  }
}

/** 排下一次一次性任务（这就是「闹钟」） */
function scheduleNext(cfg, oncePath, delayMs) {
  var t = tasksModule();
  if (!t) return { ok: false, reason: "tasks 模块不可用，once.js 会降级为 setInterval" };
  var d = Math.max(1000, delayMs || (cfg.poll_interval_minutes || 15) * 60000);
  try {
    var r = t.addDisposableTask({
      path: oncePath,
      delay: d,
      desc: "cyber-hand 下一轮抓取",
      disposable: true
    });
    return { ok: true, id: r && (r.id || r), delay: d, path: oncePath };
  } catch (e) {
    return { ok: false, reason: e.message || String(e) };
  }
}

// =====================================================================
// 以下为「定制版 / 非 AutoJs6 宿主」备选路径的纯函数。
// 主路径不调用它们；留着是为了宿主没有 tasks 模块时，能按同一套时间口径排系统闹钟。
// =====================================================================

var ALARM_SERVICE = "alarm";
var ACTION_RUN = "org.autojs.autojs6.action.RUN_SCRIPT";
var EXTRA_PATH = "path";

/** 兜底闹钟：至少 30 分钟，且不小于主间隔 2 倍（防止某轮崩在排闹钟之前） */
function watchdogDelayMs(cfg, mainDelayMs) {
  var main = mainDelayMs || (cfg.poll_interval_minutes || 15) * 60000;
  return Math.max(30 * 60000, main * 2);
}

function alarmPolicy(sdkInt) {
  return {
    exact: true,
    allowWhileIdle: sdkInt >= 23,
    method: sdkInt >= 23 ? "setExactAndAllowWhileIdle" : "setExact",
    note: sdkInt >= 23 ? "Doze 下也能唤醒" : "旧系统，Doze 不适用"
  };
}

function runIntent(cfg, scriptPath) {
  return {
    action: cfg.alarm_action || ACTION_RUN,
    path: scriptPath || (cfg.daemon_path || "daemon/once.js"),
    extra_key: EXTRA_PATH
  };
}

/** 双闹钟计划：主 tick + 长兜底，两个 requestCode 不互相覆盖 */
function plan(cfg, mainDelayMs, nowMs, sdkInt) {
  var wd = watchdogDelayMs(cfg, mainDelayMs);
  return {
    main: {
      request_code: cfg.alarm_request_code || 4101,
      at: nowMs + mainDelayMs, delay_ms: mainDelayMs,
      type: 0 /* ELAPSED_REALTIME_WAKEUP */,
      policy: alarmPolicy(sdkInt || 33), intent: runIntent(cfg)
    },
    watchdog: {
      request_code: (cfg.alarm_request_code || 4101) + 1,
      at: nowMs + wd, delay_ms: wd,
      type: 0, policy: alarmPolicy(sdkInt || 33), intent: runIntent(cfg),
      note: "主闹钟没排上也不至于永远不醒"
    }
  };
}

/** 直接调 Android AlarmManager（仅定制版且无 tasks 模块时用） */
function schedule(cfg, mainDelayMs, sdkInt) {
  var ctx = (typeof context !== "undefined") ? context
          : (typeof getContext !== "undefined" ? getContext() : null);
  if (!ctx) return { ok: false, reason: "no-android-context（Node/测试环境）" };
  try {
    var PendingIntent = Packages.android.app.PendingIntent;
    var Intent = Packages.android.content.Intent;
    var SystemClock = Packages.android.os.SystemClock;
    var am = ctx.getSystemService(ALARM_SERVICE);
    var p = plan(cfg, mainDelayMs, SystemClock.elapsedRealtime() + Date.now(), sdkInt);
    function one(item) {
      var i = new Intent(item.intent.action);
      i.putExtra(item.intent.extra_key, item.intent.path);
      var flags = PendingIntent.FLAG_UPDATE_CURRENT;
      try { flags = flags | PendingIntent.FLAG_IMMUTABLE; } catch (e) { /* 老 SDK */ }
      var pi = PendingIntent.getBroadcast(ctx, item.request_code, i, flags);
      var trigger = SystemClock.elapsedRealtime() + item.delay_ms;
      if (item.policy.allowWhileIdle) am.setExactAndAllowWhileIdle(item.type, trigger, pi);
      else am.setExact(item.type, trigger, pi);
      return { request_code: item.request_code, delay_ms: item.delay_ms };
    }
    return { ok: true, main: one(p.main), watchdog: one(p.watchdog) };
  } catch (e) {
    return { ok: false, reason: e.message || String(e) };
  }
}

/** tick 期间持 WakeLock，跑完释放 */
function wake(cfg) {
  try {
    var pm = context.getSystemService("power");
    var wl = pm.newWakeLock(Packages.android.os.PowerManager.PARTIAL_WAKE_LOCK,
                            "cyber-hand:tick");
    wl.acquire(Math.max(1000, cfg.task_timeout_ms || 600000));
    return { ok: true, release: function () { try { wl.release(); } catch (e) {} } };
  } catch (e) { return { ok: false, release: function () {} }; }
}

function batteryIntent(cfg) {
  var pkg = (typeof context !== "undefined") ? context.getPackageName()
          : (cfg.application_id || "org.autojs.autojs6");
  return {
    action: "android.settings.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",
    data: "package:" + pkg,
    hint: "弹一次系统设置，用户点允许；不点也能跑，但 Doze 下会被推迟"
  };
}

function bootHint(cfg) {
  return {
    receiver: "com.cyberhand.assistant.BootReceiver",
    action: ACTION_BOOT,
    module_version: "模块版用宿主 BootCompletedReceiver；定制版已在 AndroidManifest 声明",
    after_boot: "重新调用 scheduleNext() 排首个闹钟"
  };
}

function foregroundPolicy(cfg) {
  return {
    available: !!cfg.custom_build,
    needed: false,
    service: "com.cyberhand.assistant.CyberHandService",
    notification_channel: "cyber-hand-keepalive",
    why: "主路径单轮即退不需要前台服务；仅定制版常驻时安卓 8+ 需 startForegroundService"
  };
}

module.exports = {
  // 主路径（AutoJs6 tasks 模块）
  capabilities: capabilities, guide: guide, registerBoot: registerBoot,
  clearPending: clearPending, scheduleNext: scheduleNext, tasksModule: tasksModule,
  // 备选路径（定制版 / AlarmManager）
  watchdogDelayMs: watchdogDelayMs, alarmPolicy: alarmPolicy,
  runIntent: runIntent, plan: plan, schedule: schedule,
  wake: wake, batteryIntent: batteryIntent,
  bootHint: bootHint, foregroundPolicy: foregroundPolicy,
  ACTION_BOOT: ACTION_BOOT, ACTION_RUN: ACTION_RUN
};
