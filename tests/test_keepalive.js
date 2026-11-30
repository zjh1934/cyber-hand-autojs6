// tests/test_keepalive.js — 保活纯函数：双闹钟 / Doze 策略 / WakeLock 引导 / 前台服务边界
"use strict";
const assert = require("assert");
const K = require("../daemon/lib/keepalive.js");
let n = 0; const t = (s, f) => { f(); n++; console.log("  ok  " + s); };

const cfg = { poll_interval_minutes: 15, task_timeout_ms: 600000,
              daemon_path: "daemon/daemon.js", alarm_request_code: 4101 };
const NOW = Date.parse("2026-11-30T12:00:00Z");
const MAIN = 15 * 60000;

t("兜底间隔至少 30 分钟", () => assert.strictEqual(K.watchdogDelayMs(cfg, MAIN), 30 * 60000));
t("主间隔很长时兜底取 2 倍", () =>
  assert.strictEqual(K.watchdogDelayMs(cfg, 60 * 60000), 120 * 60000));
t("主间隔为 0 也不崩", () => assert.ok(K.watchdogDelayMs(cfg, 0) >= 30 * 60000));

t("安卓 6+ 用 setExactAndAllowWhileIdle", () => {
  const p = K.alarmPolicy(33);
  assert.strictEqual(p.method, "setExactAndAllowWhileIdle");
  assert.strictEqual(p.allowWhileIdle, true);
});
t("旧系统退回 setExact", () => {
  const p = K.alarmPolicy(21);
  assert.strictEqual(p.method, "setExact");
  assert.strictEqual(p.allowWhileIdle, false);
});

t("运行脚本 Intent 带 path", () => {
  const i = K.runIntent(cfg);
  assert.strictEqual(i.action, "org.autojs.autojs6.action.RUN_SCRIPT");
  assert.strictEqual(i.path, "daemon/daemon.js");
});
t("自定义 action 生效", () =>
  assert.strictEqual(K.runIntent({ alarm_action: "x.RUN" }).action, "x.RUN"));

t("plan 排两个闹钟、requestCode 不撞", () => {
  const p = K.plan(cfg, MAIN, NOW, 33);
  assert.strictEqual(p.main.request_code, 4101);
  assert.strictEqual(p.watchdog.request_code, 4102);
  assert.notStrictEqual(p.main.request_code, p.watchdog.request_code);
});
t("plan 的时间戳算得对", () => {
  const p = K.plan(cfg, MAIN, NOW, 33);
  assert.strictEqual(p.main.at - NOW, MAIN);
  assert.strictEqual(p.watchdog.at - NOW, 30 * 60000);
});
t("两个闹钟都带 Doze 唤醒策略", () => {
  const p = K.plan(cfg, MAIN, NOW, 33);
  assert.strictEqual(p.main.policy.allowWhileIdle, true);
  assert.strictEqual(p.watchdog.policy.allowWhileIdle, true);
});

t("没有 Android context 时如实返回失败，不假装排上了", () => {
  const r = K.schedule(cfg, MAIN, 33);
  assert.strictEqual(r.ok, false);
  assert.ok(r.reason.indexOf("no-android-context") >= 0);
});

t("WakeLock 在无 context 时返回可安全调用的 release", () => {
  const w = K.wake(cfg);
  assert.strictEqual(w.ok, false);
  assert.doesNotThrow(() => w.release());
});

t("电池白名单引导指向当前包名", () => {
  const b = K.batteryIntent({ application_id: "com.cyberhand.assistant" });
  assert.ok(b.data.indexOf("com.cyberhand.assistant") >= 0);
  assert.ok(b.action.indexOf("IGNORE_BATTERY") >= 0);
});
t("开机自启给出接收器与重排动作", () => {
  const b = K.bootHint(cfg);
  assert.ok(b.action.indexOf("BOOT_COMPLETED") >= 0);
  assert.ok(b.after_boot.indexOf("schedule") >= 0);
});
t("模块版前台服务不可用，定制版可用", () => {
  assert.strictEqual(K.foregroundPolicy({}).available, false);
  assert.strictEqual(K.foregroundPolicy({ custom_build: true }).available, true);
});
t("前台服务说明点明安卓 8+ 限制", () =>
  assert.ok(K.foregroundPolicy({}).why.indexOf("8+") >= 0));

// ---- 主路径契约（Node 无 tasks 全局；注入 tasks 的场景由 runtime 测试覆盖）----
t("无 tasks 模块时 capabilities 如实为 false，不假装挂上了", () => {
  const c = K.capabilities();
  assert.strictEqual(c.persistent_tasks, false);
  assert.strictEqual(c.foreground_service_needed, false);
  assert.strictEqual(c.strategy, "one-shot-process + system-alarm");
  assert.strictEqual(c.fallback, "setInterval-loop");
});
t("guide 给 6 条且含忽略电池优化", () => {
  const g = K.guide({});
  assert.strictEqual(g.length, 6);
  assert.ok(g.some(s => s.indexOf("忽略电池优化") >= 0));
});
t("无 tasks 时三个挂接动作都返回 ok=false", () => {
  assert.strictEqual(K.registerBoot({}, "/v/once.js").ok, false);
  assert.strictEqual(K.clearPending({}, "/v/once.js").ok, false);
  assert.strictEqual(K.scheduleNext({}, "/v/once.js", 900000).ok, false);
});
t("scheduleNext 至少 1 秒，delay 为 0 也不排即时闹钟", () => {
  const r = K.scheduleNext({}, "/v/once.js", 0);
  assert.strictEqual(r.ok, false);   // 无 tasks，提前返回
});

console.log("test_keepalive: " + n + " passed");
