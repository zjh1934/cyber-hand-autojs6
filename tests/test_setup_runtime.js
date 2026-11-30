// tests/test_setup_runtime.js — 让 daemon/setup.js 装机脚本在模拟运行时里真跑一次
"use strict";
const assert = require("assert");
const path = require("path");
const H = require("./harness/autojs6-runtime.js");
let n = 0; const t = (s, f) => { f(); n++; console.log("  ok  " + s); };

const SETUP = path.resolve(H.DAEMON, "setup.js");
const h = H.create();
h.install();
delete require.cache[require.resolve(SETUP)];
require(SETUP);

t("注册开机广播任务", () => {
  const a = h.tasksCalls.filter(x => x.fn === "addIntentTask");
  assert.strictEqual(a.length, 1);
  assert.strictEqual(a[0].opt.action, "android.intent.action.BOOT_COMPLETED");
  assert.ok(a[0].opt.path.indexOf("once.js") >= 0);
});
t("排了首个闹钟（60 秒后）", () => {
  const a = h.tasksCalls.filter(x => x.fn === "addDisposableTask");
  assert.strictEqual(a.length, 1);
  assert.strictEqual(a[0].opt.delay, 60000);
});
t("写了 state/setup.json 且记录能力与手动步骤", () => {
  const s = JSON.parse(h.fsMap["state/setup.json"]);
  assert.strictEqual(s.module_version, "1.3");
  assert.strictEqual(s.capabilities.persistent_tasks, true);
  assert.strictEqual(s.manual_steps.length, 6);
  assert.strictEqual(s.boot_task.ok, true);
  assert.strictEqual(s.first_alarm.ok, true);
});
t("控制台打印出逐条权限清单", () => {
  assert.ok(h.logs.some(l => l.indexOf("忽略电池优化") >= 0));
  assert.ok(h.logs.some(l => l.indexOf("✅ 已挂上") >= 0));
});
t("toast 提示保活已配置", () => {
  assert.ok(h.toasts.some(s => s.indexOf("保活已配置") >= 0));
});
h.restore();
console.log("test_setup_runtime: " + n + " passed");
