// tests/test_keepalive.js — 保活模块：上游 tasks 能力探测与闹钟注册
"use strict";
const assert = require("assert");
const K = require("../daemon/lib/keepalive.js");
let n = 0; const t = (s, f) => { f(); n++; console.log("  ok  " + s); };
const G = globalThis;
const saved = {};
for (const k of ["tasks", "$tasks", "workManager", "$work_manager", "work_manager"]) saved[k] = G[k];

function mock(over) {
  const calls = [];
  const api = Object.assign({
    addDisposableTask: o => { calls.push({ fn: "addDisposableTask", o }); return { id: 1 }; },
    addIntentTask: o => { calls.push({ fn: "addIntentTask", o }); return { id: 2 }; },
    queryTimedTasks: () => { calls.push({ fn: "queryTimedTasks" }); return []; },
    removeTimedTask: id => { calls.push({ fn: "removeTimedTask", id }); return true; }
  }, over || {});
  G.tasks = api; G.$tasks = api;
  return { calls, api };
}
function clean() { for (const k in saved) G[k] = saved[k]; G.tasks = undefined; }

t("无 tasks 模块 → 明确降级", () => {
  clean();
  const c = K.capabilities();
  assert.strictEqual(c.persistent_tasks, false);
  assert.ok(c.note.indexOf("setInterval") >= 0);
  assert.strictEqual(K.scheduleNext({}, "/p/once.js", 900000).ok, false);
});

t("探测到 tasks（6.8.0 @ScriptModule name=tasks）", () => {
  clean(); mock();
  const c = K.capabilities();
  assert.strictEqual(c.persistent_tasks, true);
  assert.strictEqual(c.module_name, "tasks");
  assert.strictEqual(c.can_query, true);
  assert.strictEqual(c.can_intent, true);
});

t("$work_manager 别名也能探测到", () => {
  clean();
  const api = { addDisposableTask: () => ({}) };
  G.$work_manager = api;
  assert.strictEqual(K.capabilities().module_name, "$work_manager");
});

t("排下一次：delay 用轮次算出的值，且不小于 60 秒", () => {
  clean(); const m = mock();
  const r = K.scheduleNext({ poll_interval_minutes: 15 }, "/p/once.js", 900000);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(m.calls[0].fn, "addDisposableTask");
  assert.strictEqual(m.calls[0].o.delay, 900000);
  assert.strictEqual(m.calls[0].o.path, "/p/once.js");
  assert.strictEqual(m.calls[0].o.loopTimes, 1);
  K.scheduleNext({}, "/p/once.js", 100);
  assert.strictEqual(m.calls[1].o.delay, 60000);
});

t("清旧闹钟：按 path 查出后逐个 remove", () => {
  clean();
  const m = mock({
    queryTimedTasks: () => [{ id: 11 }, { getId: () => 12 }, { id: 13 }]
  });
  const r = K.clearPending({}, "/p/once.js");
  assert.strictEqual(r.total, 3);
  assert.strictEqual(r.removed, 3);
  assert.deepStrictEqual(m.calls.filter(x => x.fn === "removeTimedTask").map(x => x.id), [11, 12, 13]);
});

t("开机双保险用系统 BOOT_COMPLETED", () => {
  clean(); const m = mock();
  const r = K.registerBoot({}, "/p/once.js");
  assert.strictEqual(r.ok, true);
  assert.strictEqual(m.calls[0].o.action, "android.intent.action.BOOT_COMPLETED");
  assert.strictEqual(m.calls[0].o.isLocal, false);
});

t("tasks 抛错时不炸，返回 ok=false + 原因", () => {
  clean();
  mock({ addDisposableTask: () => { throw new Error("exact alarm denied"); } });
  const r = K.scheduleNext({}, "/p/once.js", 900000);
  assert.strictEqual(r.ok, false);
  assert.ok(r.reason.indexOf("exact alarm") >= 0);
});

t("装机引导覆盖电池/自启/通知/调度引擎/精确闹钟", () => {
  const g = K.guide({});
  assert.strictEqual(g.length, 6);
  const all = g.join(" ");
  for (const k of ["电池", "自启动", "通知", "调度引擎", "精确闹钟", "heartbeat"]) {
    assert.ok(all.indexOf(k) >= 0, "缺 " + k);
  }
});

clean();
console.log("test_keepalive: " + n + " passed");
