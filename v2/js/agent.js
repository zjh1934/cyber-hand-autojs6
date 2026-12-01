// agent.js — Cyber Hand v2.7 主循环（只干一件事：抓指令 → 执行 → 回写）（单文件 Rhino ES5，按真机跑过的二开重写）
//
// 为什么重写（v2.4 真机全静默的根因，读上游与大肥鱼源码后确认，不是猜）：
//   1) v2.x relay.js 用 http.put(url, body, opt) —— AutoJs6 的 http 模块没有 put，
//      一回执就抛 TypeError，而所有上报都走它 → 一条证据都写不出来。
//   2) v2.x 主循环用 setInterval(tick, ms)。大肥鱼 agent.js 第 3186 行原话：
//      「开机广播上下文里 setInterval / threads.start 可能不执行，Java 线程可以稳定跑」，
//      它用 while(true) + java.lang.Thread.sleep()，周期任务全在脚本主线程。
//   3) v2.x 用 eval() 加载三个 lib，lib 里 globalThis / module.exports / 严格模式 this
//      在 Rhino 里都不稳；大肥鱼是**单文件**，只用 var / function / ES5。
//
// 所以本版：单文件；HTTP 全用 java.net.URL.openConnection()；主循环 while(true)+Java sleep；
// 不用 http.*、不用 eval 加载、不用 globalThis、不用 const/let/箭头/模板串。
// 第一行就是裸信标：脚本一旦被引擎执行，立刻写回私有仓，不依赖后面任何代码。
//
// 链路：私有仓 commands/manifest.json ← 我写 → 手机抓 → 按 SHA 取脚本 → new Function 执行
//       → receipts/results/logs/state 回流。全程无服务器、无 ntfy、无本地 HTTP 端口。
"use strict";

var DIR = "/sdcard/CyberHand";
var CONFIG = DIR + "/config.json";
var LOCK = DIR + "/agent.lock";
var API = "https://api.github.com/repos/";
var VERSION = "2.7";

// ===========================================================================
// 0) 裸引导信标：必须在任何其它逻辑之前，只用 java.* 与 files.read。
//    它证明「脚本引擎真的执行到第一行」。崩在后面也能区分。
// ===========================================================================
var CFG = null;

function javaHttp(method, url, token, bodyText, rawAccept) {
    var conn = new java.net.URL(url).openConnection();
    conn.setRequestMethod(method);
    conn.setConnectTimeout(20000);
    conn.setReadTimeout(25000);
    conn.setRequestProperty("Authorization", "Bearer " + token);
    conn.setRequestProperty("Accept", rawAccept
        ? "application/vnd.github.raw" : "application/vnd.github+json");
    conn.setRequestProperty("X-GitHub-Api-Version", "2022-11-28");
    conn.setRequestProperty("User-Agent", "cyber-hand/" + VERSION);
    if (method === "PUT") {
        conn.setDoOutput(true);
        conn.setRequestProperty("Content-Type", "application/json");
        var os = conn.getOutputStream();
        os.write(new java.lang.String(bodyText).getBytes("UTF-8"));
        os.close();
    }
    var code = conn.getResponseCode();
    var stream;
    try { stream = conn.getInputStream(); }
    catch (e) { try { stream = conn.getErrorStream(); } catch (x) { stream = null; } }
    var text = "";
    if (stream) {
        // 必须按**原始字节**读：BufferedReader 逐行再拼 "\n" 会给内容末尾多补换行、
        // 把 CRLF 变 LF，导致 sha256Hex(下载内容) 与 manifest 钉的值不符 →
        // 所有指令都会被「sha256 不符」拒绝。这个坑是本地运行时自测抓出来的。
        var bos = new java.io.ByteArrayOutputStream();
        // 逐字节读：不用反射创建 byte[]，Rhino 各版本对 Java 反射数组访问不稳，
        // InputStream.read() 无参版最保守，且不会破坏下载内容的原始字节。
        var n;
        while ((n = stream.read()) != -1) bos.write(n);
        text = String(new java.lang.String(bos.toByteArray(), "UTF-8"));
        try { bos.close(); } catch (x) {}
    }
    try { conn.disconnect(); } catch (x) {}
    return { code: code, text: text };
}

function b64(s) {
    return java.util.Base64.getEncoder().encodeToString(
        new java.lang.String(s).getBytes("UTF-8"));
}

function sha256Hex(s) {
    var md = java.security.MessageDigest.getInstance("SHA-256");
    var bytes = md.digest(new java.lang.String(s).getBytes("UTF-8"));
    var hex = "";
    for (var i = 0; i < bytes.length; i++) {
        var h = (bytes[i] & 0xff).toString(16);
        if (h.length === 1) h = "0" + h;
        hex += h;
    }
    return hex;
}

function apiBase(cfg) { return API + cfg.owner + "/" + cfg.repo; }

/** 把任意 JSON 写回私有仓（先取 sha 避免 409；404 视为首次创建） */
function putJson(cfg, path, obj, message) {
    var url = apiBase(cfg) + "/contents/" + path;
    var sha = null;
    try {
        var cur = javaHttp("GET", url + "?ref=" + (cfg.branch || "main"),
                           cfg.token, null, false);
        if (cur.code === 200) {
            var j = JSON.parse(cur.text);
            if (j && j.sha) sha = j.sha;
        }
    } catch (e) { /* 404 = 首次 */ }
    var doc = {
        message: (message || ("chore: " + path)) + " [skip ci]",
        content: b64(JSON.stringify(obj, null, 2) + "\n"),
        branch: cfg.branch || "main"
    };
    if (sha) doc.sha = sha;
    var r = javaHttp("PUT", url, cfg.token, JSON.stringify(doc), false);
    if (r.code < 200 || r.code >= 300)
        throw new Error("PUT " + path + " -> HTTP " + r.code + " " + r.text.slice(0, 200));
    return r;
}

function getFile(cfg, sha, path) {
    var url = apiBase(cfg) + "/contents/" + path + "?ref=" + sha;
    var r = javaHttp("GET", url, cfg.token, null, true);
    if (r.code < 200 || r.code >= 300)
        throw new Error("GET " + path + " -> HTTP " + r.code + " " + r.text.slice(0, 200));
    return r.text;
}

function latestCommit(cfg) {
    var r = javaHttp("GET", apiBase(cfg) + "/commits/" + (cfg.branch || "main"),
                     cfg.token, null, false);
    if (r.code < 200 || r.code >= 300)
        throw new Error("commits -> HTTP " + r.code);
    var d = JSON.parse(r.text);
    if (!d || !d.sha) throw new Error("commits 响应里没有 sha");
    return d.sha;
}

function optionalJson(cfg, sha, path, fallback) {
    try { return JSON.parse(getFile(cfg, sha, path)); }
    catch (e) { return fallback; }
}

/** 裸信标专用：不依赖上面任何封装之外的东西（但仍复用 javaHttp） */
function beacon(kind, extra) {
    if (!CFG || !CFG.token) return;
    try {
        putJson(CFG, "results/" + kind + "-" + Date.now() + ".json", {
            kind: kind, at: new Date().toISOString(),
            runtime: "autojs6-rhino-single-file", app_version: VERSION,
            device: deviceInfo(), extra: extra
        }, "agent: " + kind);
    } catch (e) {
        try { toast("赛博助手信标失败: " + String(e.message || e)); } catch (x) {}
    }
}

function deviceInfo() {
    var d = { model: "", android: "", sdk: "" };
    try { d.model = String(device.model || ""); } catch (e) {}
    try { d.android = String(device.release || ""); } catch (e) {}
    try { d.sdk = String(device.sdkInt || ""); } catch (e) {}
    return d;
}

try {
    var cfgPath = CONFIG;
    try {
        if (!files.exists(cfgPath)) {
            cfgPath = context.getFilesDir().getAbsolutePath() + "/config.json";
        }
    } catch (e) {}
    CFG = JSON.parse(files.read(cfgPath));
    CFG.version = CFG.version || VERSION;
    beacon("agent_boot", {
        config_ok: true, owner: CFG.owner, repo: CFG.repo,
        note: "脚本引擎已执行到 agent.js 第一行；这是 v2.7 单文件 Rhino ES5 版"
    });
} catch (e) {
    var msg = String(e && e.message ? e.message : e);
    try {
        // 即便 config 读不到，也尝试用空 token 留个本地文件，供日志页导出
        files.write(DIR + "/boot-error.txt", msg + "\n" + String((e && e.stack) || ""));
    } catch (x) {}
    try { toast("赛博助手 config 读取失败: " + msg); } catch (x) {}
}

// ===========================================================================
// 1) 日志：本地按天文件 + 回传私有仓（不用 AppLogStore，脚本侧自洽）
// ===========================================================================
var LOGS = [];
function addLog(msg, level) {
    var line = "[" + new Date().toISOString() + "] [" + (level || "I") + "] " + msg;
    LOGS.push(line);
    if (LOGS.length > 300) LOGS.shift();
    try {
        var p = DIR + "/logs/" + new Date().toISOString().slice(0, 10) + ".md";
        if (!files.exists(DIR + "/logs")) files.mkdir(DIR + "/logs");
        files.append(p, line + "\n");
    } catch (e) {}
}
function syncLogs(cfg) {
    if (!LOGS.length) return;
    try {
        var p = "logs/" + new Date().toISOString().slice(0, 10) + ".md";
        var body = "";
        for (var i = 0; i < LOGS.length; i++) body += LOGS[i] + "\n";
        // putJson 会覆盖；用文件名带轮次避免丢历史
        putJson(cfg, "logs/agent-" + new Date().toISOString().slice(0, 10)
                + "-" + (Date.now() % 100000) + ".json",
                { at: new Date().toISOString(), device: deviceInfo(),
                  lines: LOGS.slice(-120) }, "log: agent");
        LOGS = [];
    } catch (e) { addLog("日志回传失败: " + String(e.message || e), "W"); }
}

// ===========================================================================
// 2) 回执 / 心跳
// ===========================================================================
function receipt(cfg, task, type, extra) {
    var doc = {
        task_id: task.task_id, type: type, at: new Date().toISOString(),
        module_version: VERSION, device: deviceInfo(),
        path: task.path, sha256: task.sha256, commit: task.commit || "",
        priority: task.priority, poll_seq: task.poll_seq || 0
    };
    for (var k in extra) if (extra.hasOwnProperty(k)) doc[k] = extra[k];
    try { putJson(cfg, "receipts/" + task.task_id + ".json", doc,
                  "receipt: " + task.task_id + " " + type); }
    catch (e) { addLog("回执写入失败 " + task.task_id + "/" + type + ": "
                        + String(e.message || e), "W"); }
}

function heartbeat(cfg, extra) {
    var doc = {
        at: new Date().toISOString(), device: deviceInfo(),
        module_version: VERSION, mode: "v2.7-single-file",
        last_error: extra && extra.error ? String(extra.error) : "",
        next_poll_in_minutes: cfg.poll_interval_minutes || 2
    };
    try { putJson(cfg, "state/heartbeat.json", doc, "heartbeat"); }
    catch (e) { addLog("心跳写仓失败: " + String(e.message || e), "W"); }
    try {
        var sp = context.getSharedPreferences("cyberhand", 0);
        sp.edit().putLong("agent_heartbeat_ms", java.lang.System.currentTimeMillis()).commit();
    } catch (e) {}
}

// ===========================================================================
// 3) 任务执行：按 SHA 取脚本、校验、new Function 注入运行时
// ===========================================================================
var Relay = {
    putJson: putJson, getFile: getFile, latestCommit: latestCommit,
    optionalJson: optionalJson, sha256Hex: sha256Hex, javaHttp: javaHttp
};

function loadState() {
    try {
        if (files.exists(DIR + "/state/executed.json"))
            return JSON.parse(files.read(DIR + "/state/executed.json"));
    } catch (e) {}
    return { done: {}, failed: {} };
}
function saveState(st) {
    try {
        if (!files.exists(DIR + "/state")) files.mkdir(DIR + "/state");
        files.write(DIR + "/state/executed.json", JSON.stringify(st));
    } catch (e) {}
}

function runTask(cfg, task, state) {
    var t0 = Date.now();
    receipt(cfg, task, "ack", {});
    receipt(cfg, task, "running", { started_at: new Date().toISOString() });
    addLog("开始 " + task.task_id + " (" + (task.desc || "") + ")");

    var ok = false, error = "", stack = "", output = [];
    try {
        var name = task.path.substring(task.path.lastIndexOf("/") + 1);
        var src = getFile(cfg, task.commit, "commands/scripts/" + name);
        if (sha256Hex(src) !== task.sha256)
            throw new Error("sha256 不符，拒绝执行: " + name);
        if (!files.exists(DIR + "/scripts")) files.mkdir(DIR + "/scripts");
        files.write(DIR + "/scripts/" + name, src);

        var out = function (s) { output.push(String(s)); addLog("[task] " + s); };
        // 任务脚本里可见 cfg / Relay / task / out / files / device / context / java
        var fn = new Function("cfg", "Relay", "task", "out", "__RUNTIME__", src);
        fn(cfg, Relay, task, out, "autojs6-rhino-single-file");
        ok = true;
    } catch (e) {
        error = String(e && e.message ? e.message : e);
        try { stack = String(e.stack || ""); } catch (x) {}
        addLog("任务失败 " + task.task_id + ": " + error, "E");
    }

    var dur = Date.now() - t0;
    receipt(cfg, task, ok ? "done" : "fail", {
        finished_at: new Date().toISOString(), duration_ms: dur,
        exit: ok ? "ok" : "error", error: error,
        stack: stack.slice(0, 4000),
        log_excerpt: output.slice(-20).join("\n").slice(0, 4000),
        output_lines: output.length
    });
    var key = task.task_id + ":" + task.sha256;
    if (ok) {
        state.done[key] = { at: new Date().toISOString(), ms: dur };
        delete state.failed[task.task_id];
    } else {
        var n = ((state.failed[task.task_id] || 0) + 1);
        state.failed[task.task_id] = n;
        if (n <= (task.max_retries || 2)) delete state.done[key];
        addLog("失败第 " + n + " 次");
    }
    saveState(state);
    return { ok: ok };
}

// ===========================================================================
// 4) 一轮：抓 manifest → 去重 → 串行执行 → 同步日志/心跳
// ===========================================================================
function round(cfg, state, seq) {
    var sha = latestCommit(cfg);
    addLog("第 " + seq + " 轮，commit=" + sha.slice(0, 10));

    var stop = optionalJson(cfg, sha, "commands/STOP.json", { enabled: false });
    if (stop && stop.enabled) { addLog("STOP 生效，跳过本轮", "W"); return null; }

    var manifest = JSON.parse(getFile(cfg, sha, "commands/manifest.json"));
    var scripts = manifest.scripts || [];
    var queue = [];
    for (var i = 0; i < scripts.length; i++) {
        var t = scripts[i];
        var key = t.task_id + ":" + t.sha256;
        if (state.done[key]) continue;
        queue.push(t);
    }
    queue.sort(function (a, b) { return (a.priority || 99) - (b.priority || 99); });
    addLog("待执行 " + queue.length + " 条");

    for (var k = 0; k < queue.length; k++) {
        var t2 = queue[k];
        t2.commit = sha; t2.poll_seq = seq;
        var r = runTask(cfg, t2, state);
        if (r.ok) state.done[t2.task_id + ":" + t2.sha256] = true;
    }

    syncLogs(cfg);
    heartbeat(cfg, {});
    touchLock();
    addLog("第 " + seq + " 轮结束");
    return manifest;
}

// ===========================================================================
// 5) 主循环：while(true) + java.lang.Thread.sleep()（大肥鱼真机验证的做法）
//    **不用 setInterval / threads.start** —— 后台上下文里它们可能不执行。
// ===========================================================================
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
    if (!CFG || !CFG.token) {
        addLog("config 不可用，退出（看 boot-error.txt）", "E");
        return;
    }
    if (lockFresh()) {
        beacon("agent_duplicate", { note: "已有实例在 90 秒内刷新过锁，本次退出" });
        return;
    }
    touchLock();
    addLog("agent v" + VERSION + " 启动 | " + deviceInfo().model
           + " | 单文件 Rhino ES5 | Java HTTP | 主线程 while(true)");

    var state = loadState();
    var seq = 0;
    var minutes = CFG.poll_interval_minutes || 2;
    var ms = Math.max(1, minutes) * 60 * 1000;

    while (true) {
        seq++;
        var m = null;
        try { m = round(CFG, state, seq); }
        catch (e) {
            addLog("第 " + seq + " 轮异常: " + String(e.message || e), "E");
            try { heartbeat(CFG, { error: String(e.message || e) }); } catch (x) {}
            try {
                putJson(CFG, "results/agent-fatal-" + Date.now() + ".json", {
                    kind: "agent_round_fatal", at: new Date().toISOString(),
                    error: String(e.message || e),
                    stack: String(e.stack || "").slice(0, 4000),
                    device: deviceInfo()
                }, "agent: round fatal");
            } catch (x) {}
        }
        if (m && typeof m.poll_interval_minutes === "number"
                && m.poll_interval_minutes !== minutes) {
            minutes = Math.max(1, m.poll_interval_minutes);
            ms = minutes * 60 * 1000;
            addLog("轮询间隔改为 " + minutes + " 分钟");
        }
        java.lang.Thread.sleep(ms);
    }
}

try {
    main();
} catch (e) {
    var em = String(e && e.message ? e.message : e);
    addLog("agent 顶层异常: " + em, "E");
    try {
        putJson(CFG, "results/agent-fatal-top-" + Date.now() + ".json", {
            kind: "agent_fatal_top", at: new Date().toISOString(),
            error: em, stack: String((e && e.stack) || "").slice(0, 4000),
            device: deviceInfo(),
            note: "崩在 main() 或主循环；按 stack 改 agent.js"
        }, "agent: fatal top");
    } catch (x) {}
    try { toast("赛博助手异常: " + em); } catch (x) {}
}
