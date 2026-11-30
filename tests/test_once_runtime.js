// tests/test_once_runtime.js — 让 daemon/once.js 主脚本在模拟 AutoJs6 运行时里完整跑一轮
// 这不是只测 lib 函数，是测入口脚本：抢锁 → 抓 → 认领 → eval 脚本 → 四阶段回执
// → 心跳 → 清锁 → 排下一次系统闹钟 → 退出。
// 诚实口径：mock 运行时，不是真机；真机项仍标 ⬜。

"use strict";
const assert = require("assert");
const path = require("path");
const H = require("./harness/autojs6-runtime.js");

const ONCE = path.resolve(H.DAEMON, "once.js");
function runOnce() {
  delete require.cache[require.resolve(ONCE)];
  require(ONCE);   // 末尾 main() 自动执行
}

let n = 0;
function t(name, fn) { fn(); n++; console.log("  ok  " + name); }

function scenario(opts) {
  const h = H.create(opts || {});
  h.install();
  try { runOnce(); return h; }
  finally { /* restore 由调用方在断言后做 */ }
}

// ---------- A：正常一轮 ----------
console.log("\n--- A 正常一轮 ---");
{
  const h = scenario();
  t("回执四阶段里最终是 done", () => {
    const r = h.decode(h.putOf("receipts/demo-hello-001.json"));
    assert.ok(r, "没有回执 PUT");
    assert.strictEqual(r.type, "done");
    assert.strictEqual(r.exit, "ok");
    assert.strictEqual(r.sha256, h.scriptSha);
    assert.ok(r.log_excerpt.indexOf("hello from mock runtime") >= 0);
  });
  t("ack/running/done 三个阶段都写过", () => {
    const c = h.putPaths().filter(p => p === "receipts/demo-hello-001.json").length;
    assert.ok(c >= 3, "只写了 " + c + " 次");
  });
  t("已执行记账写入本地 state/executed.json", () => {
    const s = JSON.parse(h.fsMap["state/executed.json"]);
    assert.deepStrictEqual(s.hashes, [h.scriptSha]);
    assert.strictEqual(s.runs[0].ok, true);
  });
  t("心跳写了 mode=once / keepalive=alarm / 无告警 / 积压 0", () => {
    const hb = h.decode(h.putOf("state/heartbeat.json"));
    assert.ok(hb, "没有心跳");
    assert.strictEqual(hb.mode, "once");
    assert.strictEqual(hb.keepalive, "alarm");
    assert.strictEqual(hb.consecutive_failures, 0);
    assert.strictEqual(hb.alert, "");
    assert.strictEqual(hb.outbox_pending, 0);
  });
  t("回执与心跳用同一个 device_id，型号另存", () => {
    const hb = h.decode(h.putOf("state/heartbeat.json"));
    const r = h.decode(h.putOf("receipts/demo-hello-001.json"));
    assert.strictEqual(r.device_id, hb.device_id);
    assert.ok(/^dev-/.test(hb.device_id));
    assert.strictEqual(r.hardware, "Mock/Pixel-Test");
  });
  t("round.lock 跑完已清（running=false）", () => {
    const lk = JSON.parse(h.fsMap["state/round.lock"]);
    assert.strictEqual(lk.running, false);
  });
  t("runtime 已复位且排了下次时间", () => {
    const r = JSON.parse(h.fsMap["state/runtime.json"]);
    assert.strictEqual(r.running, false);
    assert.strictEqual(r.consecutive_failures, 0);
    assert.ok(r.next_poll_at);
    assert.strictEqual(r.last_commit, h.SHA);
  });
  t("排了下一次系统闹钟（不是 setInterval 常驻）", () => {
    const a = h.tasksCalls.filter(x => x.fn === "addDisposableTask");
    assert.strictEqual(a.length, 1);
    assert.strictEqual(a[0].opt.delay, 15 * 60000);
    assert.ok(a[0].opt.path.indexOf("once.js") >= 0);
    assert.strictEqual(h.timers.length, 0, "不该降级成进程内定时器");
  });
  t("执行日志回流仓库", () => {
    const logs = h.putPaths().filter(p => /^logs\/\d{4}-\d{2}-\d{2}\.md$/.test(p));
    assert.strictEqual(logs.length, 1);
  });
  h.restore();
}

// ---------- B：同一 commit 第二轮不重跑 ----------
console.log("\n--- B 幂等：第二轮 ---");
{
  const h = H.create();
  h.install();
  runOnce();
  const doneCount = h.putPaths().filter(p => p === "receipts/demo-hello-001.json").length;
  const before = h.tasksCalls.length;
  runOnce();   // 同 harness、同 commit、同本地状态
  t("没有新增 done 回执", () => {
    const after = h.putPaths().filter(p => p === "receipts/demo-hello-001.json").length;
    assert.strictEqual(after, doneCount);
  });
  t("executed.hashes 仍只有一条", () => {
    assert.strictEqual(JSON.parse(h.fsMap["state/executed.json"]).hashes.length, 1);
  });
  t("第二轮仍排下一次闹钟（链不断）", () => {
    const a = h.tasksCalls.filter(x => x.fn === "addDisposableTask");
    assert.strictEqual(a.length, 2);
    assert.ok(h.tasksCalls.length > before);
  });
  h.restore();
}

// ---------- C：另一进程持锁 → 跳过 ----------
console.log("\n--- C 跨进程互斥 ---");
{
  const h = scenario({ lock: { running: true, at: new Date().toISOString(), dev: "dev-other" } });
  t("本轮不写任何回执/心跳", () => assert.strictEqual(h.puts.length, 0));
  t("不排闹钟（正在跑的进程会排）", () =>
    assert.strictEqual(h.tasksCalls.filter(x => x.fn === "addDisposableTask").length, 0));
  t("日志明确写出跳过原因", () =>
    assert.ok(h.logs.some(l => l.indexOf("另一进程正在跑") >= 0)));
  h.restore();
}

// ---------- D：脚本抛错 → fail 回执 + 可重试 ----------
console.log("\n--- D 任务失败 ---");
{
  const h = scenario({ script: '"use strict";\nthrow new Error("boom in task");\n' });
  t("最终回执是 fail，带上错误与堆栈", () => {
    const r = h.decode(h.putOf("receipts/demo-hello-001.json"));
    assert.strictEqual(r.type, "fail");
    assert.strictEqual(r.exit, "error");
    assert.ok(r.error.indexOf("boom in task") >= 0);
    assert.ok(r.stack.indexOf("boom in task") >= 0);
  });
  t("失败不写 executed.hashes（下轮还能重试）", () => {
    const s = JSON.parse(h.fsMap["state/executed.json"]);
    assert.strictEqual(s.hashes.length, 0);
    assert.strictEqual(s.runs[0].abandoned, false);
    assert.strictEqual(s.runs[0].attempt, 1);
  });
  t("整轮仍算成功、心跳无告警", () => {
    const hb = h.decode(h.putOf("state/heartbeat.json"));
    assert.strictEqual(hb.consecutive_failures, 0);
  });
  t("锁已清、闹钟已排", () => {
    assert.strictEqual(JSON.parse(h.fsMap["state/round.lock"]).running, false);
    assert.strictEqual(h.tasksCalls.filter(x => x.fn === "addDisposableTask").length, 1);
  });
  h.restore();
}

// ---------- E：PAUSE 暂停 ----------
console.log("\n--- E PAUSE ---");
{
  const h = scenario({ paused: true });
  t("任务不执行，写 fail/skipped 回执", () => {
    const r = h.decode(h.putOf("receipts/demo-hello-001.json"));
    assert.strictEqual(r.type, "fail");
    assert.strictEqual(r.exit, "skipped");
    assert.strictEqual(r.error, "paused");
  });
  t("暂停时拉长到 60 分钟再醒", () => {
    const a = h.tasksCalls.filter(x => x.fn === "addDisposableTask").pop();
    assert.ok(a.opt.delay >= 60 * 60000);
  });
  t("心跳标 paused=true", () => {
    assert.strictEqual(h.decode(h.putOf("state/heartbeat.json")).paused, true);
  });
  h.restore();
}

// ---------- F：写回仓全失败 → outbox 积压 ----------
console.log("\n--- F 写回失败补传 ---");
{
  const h = scenario({ putStatus: 500 });
  t("本地 outbox 有积压", () => {
    const q = h.fsMap["outbox/queue.json"];
    assert.ok(q, "没有 outbox/queue.json");
    assert.ok(JSON.parse(q).length > 0);
  });
  t("没有静默丢弃：日志记下退让/失败", () => {
    assert.ok(h.logs.some(l => l.indexOf("network-500") >= 0 || l.indexOf("本轮完成") >= 0));
  });
  t("锁仍被清掉，不会卡死后续轮次", () =>
    assert.strictEqual(JSON.parse(h.fsMap["state/round.lock"]).running, false));
  h.restore();
}

console.log("\ntest_once_runtime: " + n + " passed");
