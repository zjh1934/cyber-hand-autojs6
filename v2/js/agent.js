// agent.js — Cyber Hand v2.0 主循环。由 AutoJs6 原生 ShortcutActivity 拉起，常驻。
//
// 链路（全程不经过任何服务器）：
//   私有仓 commands/manifest.json  ← 我写
//        ↓ 手机主动拉 /commits/main，按 SHA 取文件
//   Ticket 单 Executor 串行队列（重启恢复）
//        ↓ eval（AutoJs6 全部 JS API 可用）
//   receipts/<task_id>.json  ack → running → done/fail（带 stack）
//   logs/YYYY-MM-DD.md       本地滚动日志 + 回传仓库
//   state/heartbeat.json     心跳
//        ↓
//   我 read_relay.py 读回来，按 stack 改脚本，再发一条
//
// 借鉴：大肥鱼 2.0 的 Ticket/单 Executor/重启恢复、addLog；
//       官方 MCP 插件的「调用→宿主执行→回结果」模型（换成文件版）。
"use strict";

var DIR = "/sdcard/CyberHand";
var LIB = DIR + "/lib";
var CONFIG = DIR + "/config.json";

// ============================================================
// v2.4 裸引导信标：必须在任何 eval / lib 加载之前。
// 只用 Rhino 原生 + Java 标准类，不依赖 Relay/Log/Ticket。
// 目的：区分「宿主根本没执行脚本」和「脚本执行后崩在第一行」。
// 之前 v2.3 只有 Java 层 launch_*_ok，脚本一崩就全静默，我无从定位。
// ============================================================
var __BOOT_CFG = null;
var __BOOT_PUT = null;
(function () {
    function put(kind, extra) {
        var cfg = __BOOT_CFG;
        if (!cfg || !cfg.token) return;
        try {
            var doc = { kind: kind, at: new Date().toISOString(),
                        runtime: "autojs6-rhino", stage: "top-of-agent-js",
                        device: String(device.model) + " / API " + String(device.sdkInt),
                        extra: extra };
            var body = {
                message: "agent: " + kind + " [skip ci]",
                content: java.util.Base64.getEncoder().encodeToString(
                    new java.lang.String(JSON.stringify(doc)).getBytes("UTF-8")),
                branch: cfg.branch || "main"
            };
            var u = new java.net.URL("https://api.github.com/repos/" + cfg.owner + "/"
                    + cfg.repo + "/contents/results/" + kind + "-" + Date.now() + ".json");
            var conn = u.openConnection();
            conn.setRequestMethod("PUT");
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(20000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Authorization", "Bearer " + cfg.token);
            conn.setRequestProperty("Content-Type", "application/json");
            conn.setRequestProperty("Accept", "application/vnd.github+json");
            conn.setRequestProperty("User-Agent", "cyber-hand-agent/2.4");
            var os = conn.getOutputStream();
            os.write(new java.lang.String(JSON.stringify(body)).getBytes("UTF-8"));
            os.close();
            var code = conn.getResponseCode();
            conn.disconnect();
            if (code < 200 || code >= 300) {
                try { toast("赛博助手引导信标 HTTP " + code); } catch (x) {}
            }
        } catch (e) {
            try { toast("赛博助手引导信标失败: " + String(e.message || e)); } catch (x) {}
        }
    }
    __BOOT_PUT = put;
    try {
        __BOOT_CFG = JSON.parse(files.read(CONFIG));
        put("agent_boot", { config_ok: true, agent_bytes: files.read(DIR + "/agent.js").length });
    } catch (e) {
        var err = String(e && e.message ? e.message : e);
        var stk = "";
        try { stk = String(e.stack || "").slice(0, 1500); } catch (x) {}
        put("agent_boot_fail", { error: err, stack: stk });
        try { toast("赛博助手 config 读取失败: " + err); } catch (x) {}
    }
})();

function readJS(p) { return files.read(p); }

// 三个模块既能在 Node 里 require，也能在 Rhino 里 eval 拿返回值
var Relay, Log, Ticket;
try {
    Relay = eval(readJS(LIB + "/relay.js"));
    Log = eval(readJS(LIB + "/log.js"));
    Ticket = eval(readJS(LIB + "/ticket.js"));
} catch (e) {
    // Rhino 与 Node 差异最可能崩在这三行；裸信道把真实 stack 写回仓
    try {
        if (__BOOT_PUT) __BOOT_PUT("agent_fatal_top", {
            stage: "lib-load", error: String(e && e.message ? e.message : e),
            stack: String((e && e.stack) || "").slice(0, 3000),
            note: "relay/log/ticket 加载失败，按 stack 改 lib"
        });
    } catch (x) {}
    throw e;
}

function loadCfg() {
    var cfg = JSON.parse(files.read(CONFIG));
    cfg.version = cfg.version || "2.2";
    // v2.2：classic(ghp_) / fine-grained(github_pat_) / OAuth(gho_) / 用户级(ghu_) 都收。
    // 旧版只认 ghp_，而 FirstRun 弹窗却提示填 fine-grained —— 用户按提示填必被拒，
    // 表现就是「装上了、填了、但永远没有心跳」。这是真断点，两边一起修。
    var t = String(cfg.token || "");
    var ok = /^(ghp_|github_pat_|gho_|ghu_)/.test(t);
    if (!ok) throw new Error("config.json 里没有有效 PAT（只存本机，不进 APK）：" +
                             (t ? "前缀=" + t.slice(0, 8) : "空"));
    return cfg;
}

function deviceInfo() {
    var d = { model: "", android: "", app: "2.2" };
    try { d.model = String(device.model || ""); } catch (e) {}
    try { d.android = String(device.release || ""); } catch (e) {}
    return d;
}

/** 同时喂给仓内回执与 APP 侧 JobScheduler 看门狗 */
function heartbeat(cfg, extra) {
    var doc = {
        at: new Date().toISOString(), device: deviceInfo(),
        module_version: cfg.version, mode: "v2-agent",
        last_error: extra && extra.error ? String(extra.error) : "",
        next_poll_in_minutes: cfg.poll_interval_minutes || 15
    };
    try { Relay.putJson(cfg, "state/heartbeat.json", doc, "heartbeat"); }
    catch (e) { Log.err("心跳写仓失败", e); }
    try {
        // 与 com.cyberhand.boot.KeepAlive 共用的 SharedPreferences
        var sp = context.getSharedPreferences("cyberhand", 0);
        sp.edit().putLong("agent_heartbeat_ms", java.lang.System.currentTimeMillis()).commit();
    } catch (e) {}
    return doc;
}

function receipt(cfg, task, type, extra) {
    var doc = {
        task_id: task.task_id, type: type,
        at: new Date().toISOString(),
        module_version: cfg.version, device: deviceInfo(),
        path: task.path, sha256: task.sha256, commit: task.commit || "",
        priority: task.priority, poll_seq: task.poll_seq || 0
    };
    for (var k in extra) if (extra.hasOwnProperty(k)) doc[k] = extra[k];
    try { Relay.putJson(cfg, "receipts/" + task.task_id + ".json", doc,
                       "receipt: " + task.task_id + " " + type); }
    catch (e) { Log.err("回执写入失败 " + task.task_id + "/" + type, e); }
}

/** 取脚本并按 sha256 校验；任务脚本里可见 cfg / Relay / Log / task / out() */
function runTask(cfg, task, state) {
    var t0 = Date.now();
    receipt(cfg, task, "ack", { next_poll_at: "" });
    receipt(cfg, task, "running", { started_at: new Date().toISOString() });
    Log.addLog("开始 " + task.task_id + " (" + task.desc + ")");

    var ok = false, error = "", stack = "", output = [];
    try {
        var name = task.path.substring(task.path.lastIndexOf("/") + 1);
        var src = Relay.getFile(cfg, task.commit, "commands/scripts/" + name);
        if (Relay.sha256Hex(src) !== task.sha256)
            throw new Error("sha256 不符，拒绝执行: " + name);

        var local = DIR + "/scripts/" + name;
        if (!files.exists(DIR + "/scripts")) files.mkdir(DIR + "/scripts");
        files.write(local, src);

        var out = function (s) { output.push(String(s)); Log.addLog("[task] " + s); };

        // v2.3 Rhino 兼容：不再用 globalThis（部分 Rhino 版本没有，v2.2 很可能就崩在这）。
        // 用 new Function 显式注入运行时；脚本里照样能访问 AutoJs6 的
        // files / device / context / android / java 等全局 API。
        var fn = new Function("cfg", "Relay", "Log", "Ticket",
                              "task", "out", "__RUNTIME__", src);
        fn(cfg, Relay, Log, Ticket, task, out, "autojs6-rhino");
        ok = true;
    } catch (e) {
        error = String(e && e.message ? e.message : e);
        try { stack = String(e.stack || ""); } catch (x) {}
        Log.err("任务失败 " + task.task_id, e);
    }

    var dur = Date.now() - t0;
    receipt(cfg, task, ok ? "done" : "fail", {
        finished_at: new Date().toISOString(), duration_ms: dur,
        exit: ok ? "ok" : (stack.indexOf("timeout") >= 0 ? "timeout" : "error"),
        error: error, stack: stack.slice(0, 4000),
        log_excerpt: output.slice(-20).join("\n").slice(0, 4000),
        output_lines: output.length
    });

    if (ok) {
        Ticket.markDone(state, task, { ms: dur });
        Log.addLog("完成 " + task.task_id + " " + dur + "ms");
    } else {
        var attempts = (task.attempt || 0) + 1;
        var abandon = attempts > (task.max_retries || 2);
        Ticket.markFailed(state, task, error, abandon);
        Log.addLog("失败 " + task.task_id + " 第 " + attempts + " 次"
                   + (abandon ? "（已达上限，放弃）" : "（下轮重试）"));
    }
    return { ok: ok, ms: dur, error: error };
}

/** 一轮：抓 → 排队 → 串行执行 → 同步日志 */
function round(cfg, state, seq) {
    var sha = Relay.latestCommit(cfg);
    Log.addLog("第 " + seq + " 轮，commit=" + sha.slice(0, 10));

    var stop = Relay.optionalJson(cfg, sha, "commands/STOP.json", { enabled: false });
    if (stop && stop.enabled) { Log.addLog("STOP 生效，跳过本轮", "W"); return; }

    var manifest = JSON.parse(Relay.getFile(cfg, sha, "commands/manifest.json"));
    if (manifest.commit_sha && manifest.commit_sha !== sha)
        throw new Error("manifest 钉的 SHA 与 feed 不一致，跳过本轮");

    var q = Ticket.dedup(Ticket.build(manifest, state));
    Log.addLog("待执行 " + q.length + " 条");

    var failedIds = [];
    for (var i = 0; i < q.length; i++) {
        var t = q[i];
        t.commit = sha; t.poll_seq = seq;
        var blocked = false;
        for (var k = 0; k < failedIds.length; k++)
            if (t.depends_on.indexOf(failedIds[k]) >= 0) blocked = true;
        if (blocked) {
            receipt(cfg, t, "fail", { exit: "skipped", error: "depends-on-failed" });
            Log.addLog("跳过 " + t.task_id + "（前置失败）", "W");
            continue;
        }
        var r = runTask(cfg, t, state);
        if (!r.ok) failedIds.push(t.task_id);   // 单 Executor：一条跑完才下一条
    }

    Log.syncToRelay(cfg, Relay);
    Log.rotate();
    heartbeat(cfg, {});
    touchLock();       // v2.3：常驻实例持续刷新锁，阻止 Activity/Service 双拉起产生第二个实例
    Log.addLog("第 " + seq + " 轮结束");
    return manifest;   // v2.1：manifest 可带 poll_interval_minutes，由我远程改抓取频率
}

var LOCK = DIR + "/agent.lock";
var __CFG = null;   // 供最外层 catch 写 fatal 回执

/** 本地锁：Activity 与 Service 双路径都会拉起 agent，只让一个实例常驻。 */
function lockFresh() {
    try {
        if (!files.exists(LOCK)) return false;
        return (Date.now() - new java.io.File(LOCK).lastModified()) < 90000;
    } catch (e) { return false; }
}
function touchLock() {
    try { files.write(LOCK, String(Date.now())); } catch (e) {}
}

function main() {
    var cfg;
    try { cfg = loadCfg(); __CFG = cfg; }
    catch (e) {
        try { toast("赛博助手：先在 /sdcard/CyberHand/config.json 填 PAT"); } catch (x) {}
        Log.err("配置读取失败", e);
        return;
    }

    // v2.3 关键：agent 一被拉起就写「启动信标」到仓库。
    // 以前 loadCfg 之后任何一步崩掉都只写本地日志，我这边永远看不到，
    // 分不清「脚本没被启动」还是「启动后崩了」。现在一眼定位。
    try {
        Relay.putJson(cfg, "results/agent-start-" + Date.now() + ".json", {
            kind: "agent_start", at: new Date().toISOString(),
            runtime: "autojs6-rhino", app_version: cfg.version,
            device: deviceInfo(), cfg_keys: Object.keys(cfg || {}),
            note: "脚本引擎已成功执行到 main()；若后续无 diag/回执，看本地日志与 fatal 回执"
        }, "agent: start");
    } catch (e) { Log.err("启动信标写仓失败（不阻断）", e); }

    if (lockFresh()) {
        try {
            Relay.putJson(cfg, "results/agent-duplicate-" + Date.now() + ".json", {
                kind: "agent_duplicate", at: new Date().toISOString(),
                device: deviceInfo(), note: "已有实例在 90 秒内刷新过锁，本次退出"
            }, "agent: duplicate");
        } catch (e) {}
        return;
    }
    touchLock();

    Log.addLog("agent v" + cfg.version + " 启动 | 设备 " + deviceInfo().model
               + " | 间隔 " + (cfg.poll_interval_minutes || 2) + " 分钟");

    // 首次运行登记开机自启（借鉴大肥鱼 setup_boot.js）
    try {
        var setupSrc = files.read(DIR + "/setup_boot.js");
        (function () { eval(setupSrc); })();
    } catch (e) { Log.err("开机登记失败（不阻断主循环）", e); }

    var state = Ticket.load();
    var seq = 0;
    var timer = null;
    var currentMinutes = cfg.poll_interval_minutes || 2;

    /** v2.1：清掉旧定时器重排。我在 manifest 里写多少分钟，它就按多少分钟抓。 */
    function arm(minutes) {
        currentMinutes = Math.max(1, minutes);
        cfg.poll_interval_minutes = currentMinutes;   // 心跳里也反映真实频率
        var ms = currentMinutes * 60 * 1000;
        try { if (timer) clearInterval(timer); } catch (e) {}
        try { timer = setInterval(tick, ms); }
        catch (e) { Log.err("setInterval 不可用", e); }
        return ms;
    }

    function tick() {
        seq++;
        var m = null;
        try { m = round(cfg, state, seq); }
        catch (e) {
            Log.err("第 " + seq + " 轮异常", e);
            try { heartbeat(cfg, { error: String(e.message || e) }); } catch (x) {}
        }
        if (m && typeof m.poll_interval_minutes === "number"
                && m.poll_interval_minutes !== currentMinutes) {
            arm(m.poll_interval_minutes);
            Log.addLog("轮询间隔按我下发的指令改为 " + currentMinutes + " 分钟");
        }
    }

    tick();   // 启动立刻抓一次
    var intervalMs = arm(currentMinutes);   // 主保险：常驻循环

    // 双保险：宿主 tasks 模块排下一次（进程被杀也能被系统闹钟拉起）
    try {
        if (typeof tasks !== "undefined" && tasks.addDisposableTask) {
            tasks.addDisposableTask({ path: DIR + "/agent.js", delay: intervalMs });
        }
    } catch (e) { Log.addLog("tasks 模块不可用，仅靠常驻循环", "W"); }

    Log.addLog("常驻就绪，等待下一轮（间隔 " + currentMinutes + " 分钟，可由我远程改）");
}

try { main(); }
catch (e) {
    Log.err("agent 启动级异常", e);
    // v2.3：以前这里只写本地日志，我永远看不到 → 现在把堆栈写回仓
    try {
        var __fatalCfg = __CFG || __BOOT_CFG;
        if (__fatalCfg) Relay.putJson(__fatalCfg, "results/agent-fatal-" + Date.now() + ".json", {
            kind: "agent_fatal", at: new Date().toISOString(),
            runtime: "autojs6-rhino", device: deviceInfo(),
            error: String(e && e.message ? e.message : e),
            stack: String((e && e.stack) || "").slice(0, 4000),
            note: "脚本已启动但 main() 抛异常，按 stack 定位"
        }, "agent: fatal");
    } catch (x) {
        // Relay 可能在加载阶段就崩了（lib/*.js 在 Rhino 里不兼容），
        // 此时只有裸信标的 put 还能把堆栈写回仓。
        try {
            if (__BOOT_PUT) __BOOT_PUT("agent_fatal_top", {
                error: String(e && e.message ? e.message : e),
                stack: String((e && e.stack) || "").slice(0, 3000),
                note: "崩在文件顶层（lib 加载或 main() 之前），按 stack 定位"
            });
        } catch (y) {}
    }
}
