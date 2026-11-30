// daemon/lib/keepalive.js — 用 AutoJs6 上游自带的持久化定时任务做「保活」
//
// 上游 6.8.0 实测具备（不是我们加的）：
//   app/src/main/java/org/autojs/autojs/timing/BootCompletedReceiver.kt  开机恢复定时任务库
//   .../timing/{AlarmTimedTaskScheduler,JobTimedTaskScheduler,WorkTimedTaskScheduler}.kt
//   runtime/api/modules/tasks/TasksModule.kt   @ScriptModule(name = "tasks")
//   AndroidManifest: RECEIVE_BOOT_COMPLETED / SCHEDULE_EXACT_ALARM / FOREGROUND_SERVICE
//                    / REQUEST_IGNORE_BATTERY_OPTIMIZATIONS / POST_NOTIFICATIONS
//
// 策略：不常驻进程。每轮单跑一次，跑完用 tasks.addDisposableTask 排下一次闹钟。
// 进程被杀 → 闹钟到点由系统重新拉起；开机 → BootCompletedReceiver 恢复数据库里挂着的任务。
// tasks 模块不可用时降级为「调用方用 setInterval 常驻」，由 once.js/daemon.js 决定。

"use strict";

var TASK_TAG = "cyber-hand-once";

/** 探测可用的任务模块（6.8.0 有 tasks / workManager / $work_manager 多种名字） */
function pickTasks() {
  var names = ["tasks", "$tasks", "workManager", "$work_manager", "work_manager"];
  for (var i = 0; i < names.length; i++) {
    var m = null;
    try { m = globalThis[names[i]]; } catch (e) { m = null; }
    if (m && typeof m.addDisposableTask === "function") return { name: names[i], api: m };
  }
  return null;
}

function capabilities() {
  var t = pickTasks();
  return {
    persistent_tasks: !!t,
    module_name: t ? t.name : "",
    can_query: !!(t && typeof t.api.queryTimedTasks === "function"),
    can_remove: !!(t && typeof t.api.removeTimedTask === "function"),
    can_intent: !!(t && typeof t.api.addIntentTask === "function"),
    note: t
      ? "闹钟拉起单轮进程；开机由上游 BootCompletedReceiver 恢复"
      : "tasks 模块不可用，退化到 setInterval 常驻（进程被杀即停）"
  };
}

/** 清掉本脚本已排的待触发闹钟，避免每轮叠加出一堆任务 */
function clearPending(cfg, oncePath) {
  var t = pickTasks();
  if (!t || !t.api.queryTimedTasks) return { removed: 0, reason: "no-query-api" };
  var list = [];
  try { list = t.api.queryTimedTasks({ path: oncePath }) || []; }
  catch (e) { return { removed: 0, reason: e.message || String(e) }; }
  var n = 0;
  for (var i = 0; i < list.length; i++) {
    var id = list[i].id || list[i].getId && list[i].getId();
    if (id === undefined || id === null || !t.api.removeTimedTask) continue;
    try { t.api.removeTimedTask(id); n++; } catch (e) { /* 单个失败不影响 */ }
  }
  return { removed: n, total: list.length };
}

/**
 * 排下一次闹钟。
 * addDisposableTask({ path, delay }) —— delay 进 ExecutionConfig，上游把它塞进
 * PendingIntent 的 EXTRA_KEY_DELAY；不给 time/date 时 parseLocalDateTime 取 now()。
 */
function scheduleNext(cfg, oncePath, delayMs) {
  var t = pickTasks();
  if (!t) return { ok: false, reason: "tasks-module-missing" };
  var delay = Math.max(60000, delayMs || (cfg.poll_interval_minutes || 15) * 60000);
  try {
    var res = t.api.addDisposableTask({
      path: oncePath,
      delay: delay,
      interval: 0,
      loopTimes: 1
    });
    return { ok: true, module: t.name, delay_ms: delay, task: res || null };
  } catch (e) {
    return { ok: false, reason: e.message || String(e) };
  }
}

/**
 * 开机双保险：注册一个「开机广播 → 跑 once.js」的 IntentTask。
 * 主路径其实是 BootCompletedReceiver 恢复持久任务；这条是额外兜底。
 */
function registerBoot(cfg, oncePath) {
  var t = pickTasks();
  if (!t || !t.api.addIntentTask) return { ok: false, reason: "no-intent-api" };
  try {
    var res = t.api.addIntentTask({
      path: oncePath,
      action: "android.intent.action.BOOT_COMPLETED",
      isLocal: false
    });
    return { ok: true, module: t.name, task: res || null };
  } catch (e) {
    return { ok: false, reason: e.message || String(e) };
  }
}

/** 装机引导：电池优化 / 通知权限。只给指引，不强行改系统设置。 */
function guide(cfg) {
  var out = [];
  out.push("1) 设置 → 应用 → AutoJs6 → 电池 → 选「无限制/忽略电池优化」");
  out.push("2) 允许「自启动」与「后台运行」（各家 ROM 位置不同）");
  out.push("3) 允许通知（Android 13+ 需要 POST_NOTIFICATIONS）");
  out.push("4) 设置 → 定时任务调度引擎：优先 AlarmManager（精确），其次 WorkManager");
  out.push("5) 如系统有「精确闹钟」开关，给 AutoJs6 打开（SCHEDULE_EXACT_ALARM）");
  out.push("6) 锁屏/省电模式下仍被推迟属正常，heartbeat.last_poll_at vs next_poll_at 能看出差多少");
  return out;
}

module.exports = {
  TASK_TAG: TASK_TAG,
  pickTasks: pickTasks, capabilities: capabilities,
  clearPending: clearPending, scheduleNext: scheduleNext,
  registerBoot: registerBoot, guide: guide
};
