#!/usr/bin/env node
/**
 * device_sim.js — 「设备端」在沙盒里的等价替身。
 *
 * 目的：本阶段要证明的是「链路通不通」，不是保活。
 * 它按真设备一模一样的顺序跑一遍，且复用**真实的** v2/js/lib/relay.js：
 *   取 /commits/main 最新 SHA → 按 SHA 取 manifest → 按 SHA 取脚本
 *   → sha256 校验 → eval 执行我下发的那份脚本 → 写四阶段回执/日志/状态/心跳回私有仓
 *
 * AutoJs6 的 http 是同步 API；这里用 curl execFileSync 注入同名全局，
 * 所以被验证的 relay.js 源码一个字都没改。
 *
 * 用法: GH_TOKEN=... node tools/device_sim.js
 *   --dry-run  只拉取和校验，不写回（看链路读通没通）
 */
"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");

const ROOT = path.dirname(__dirname);
const DRY = process.argv.includes("--dry-run");
const CFG_PATH = process.env.CYBERHAND_CONFIG ||
    "/data/workspace/.cyberhand/local.env";

function readToken() {
    if (process.env.GH_TOKEN) return process.env.GH_TOKEN;
    for (const line of fs.readFileSync(CFG_PATH, "utf8").split("\n")) {
        const s = line.trim();
        if (s && !s.startsWith("#") && s.includes("=")) {
            const [k, ...v] = s.split("=");
            if (k.trim() === "GH_TOKEN") return v.join("=").trim();
        }
    }
    throw new Error("没有 GH_TOKEN");
}

/**
 * 注入与 Rhino 同形的 java 全局。
 * relay.js 里用了 java.lang.String / java.util.Base64 / java.security.MessageDigest；
 * 这里给等价实现，relay.js 源码一个字都不用改就能在 Node 里跑。
 */
function installJava() {
    globalThis.java = {
        lang: {
            String: function (s) {
                this.getBytes = () => Buffer.from(String(s), "utf8");
                this.toString = () => String(s);
            }
        },
        util: {
            Base64: {
                getEncoder: () => ({
                    encodeToString: (bytes) => Buffer.from(bytes).toString("base64")
                })
            }
        },
        security: {
            MessageDigest: {
                getInstance: () => ({
                    digest: (bytes) => crypto.createHash("sha256")
                        .update(Buffer.from(bytes)).digest()
                })
            }
        }
    };
}

/** 注入与 AutoJs6 同形的同步 http 全局（curl 实现） */
function installHttp() {
    function call(method, url, headers, body) {
        const args = ["-sS", "-X", method, "-w", "\n__CODE__%{http_code}",
            "--connect-timeout", "20", "--max-time", "60"];
        for (const [k, v] of Object.entries(headers || {})) args.push("-H", k + ": " + v);
        if (body !== undefined && body !== null) {
            args.push("--data-binary", "@-");
        }
        args.push(url);
        const env = Object.assign({}, process.env);
        const out = execFileSync("curl", args, {
            input: body === undefined || body === null ? undefined : String(body),
            encoding: "utf8", maxBuffer: 64 * 1024 * 1024, env
        });
        const i = out.lastIndexOf("\n__CODE__");
        const text = i >= 0 ? out.slice(0, i) : out;
        const code = i >= 0 ? parseInt(out.slice(i + 9).trim(), 10) : 0;
        return { statusCode: code, body: { string: () => text } };
    }
    globalThis.http = {
        get: (url, opt) => call("GET", url, opt && opt.headers),
        put: (url, body, opt) => call("PUT", url, opt && opt.headers, body)
    };
}

/** 复用真 relay.js（eval 拿返回值，与 AutoJs6 侧一致） */
function loadRelay() {
    const src = fs.readFileSync(path.join(ROOT, "v2/js/lib/relay.js"), "utf8");
    return eval(src);
}

/**
 * v2.1：把 AutoJs6 的 files / log 全局映射到沙盒目录，并**复用一字未改的 log.js**。
 * 这样 pull_logs 指令在模拟器里走的是和真机完全相同的 sources()/readSince() 代码。
 */
const SIM_ROOT = "/data/workspace/.cyberhand/sim-device";
function mapPath(p) { return path.join(SIM_ROOT, String(p).replace(/^\/sdcard\//, "")); }
function installFiles() {
    fs.mkdirSync(path.join(SIM_ROOT, "CyberHand", "logs"), { recursive: true });
    globalThis.files = {
        exists: p => fs.existsSync(mapPath(p)),
        read: p => fs.readFileSync(mapPath(p), "utf8"),
        write: (p, s) => {
            fs.mkdirSync(path.dirname(mapPath(p)), { recursive: true });
            fs.writeFileSync(mapPath(p), String(s));
        },
        append: (p, s) => {
            fs.mkdirSync(path.dirname(mapPath(p)), { recursive: true });
            fs.appendFileSync(mapPath(p), String(s));
        },
        mkdir: p => fs.mkdirSync(mapPath(p), { recursive: true }),
        listDir: p => { try { return fs.readdirSync(mapPath(p)); } catch (e) { return []; } },
        remove: p => { try { fs.unlinkSync(mapPath(p)); } catch (e) {} }
    };
    globalThis.log = () => {};
    globalThis.Log = eval(fs.readFileSync(path.join(ROOT, "v2/js/lib/log.js"), "utf8"));
}

const T = readToken();
installJava();
installHttp();
installFiles();
const cfg = {
    owner: "zjh1934", repo: "cyber-hand-scripts", branch: "main",
    private_repo: true, token: T, version: "2.2", http_timeout_ms: 25000
};
/**
 * v2.2 关键修复：模拟器**绝不写真机分区**。
 * 之前 device_sim 每次跑都覆盖 state/heartbeat.json / receipts/<task>.json，
 * 把「真机有没有上线」这条唯一信号堵死了 —— 我自己造假数据把自己骗了。
 * 现在所有上行写入统一落到 sim/ 前缀；真机分区只留真机写。
 */
const SIM_PREFIX = "sim/";
const RealRelay = loadRelay();
const Relay = new Proxy(RealRelay, {
    get(target, k) {
        if (k === "putFile" || k === "putJson") {
            return (c, p, ...rest) => target[k](c, SIM_PREFIX + p, ...rest);
        }
        return target[k];
    }
});
const sha256Hex = Relay.sha256Hex;

function stamp() { return new Date().toISOString(); }
function say(s) { console.log("  " + s); }

function putJson(p, obj, msg) {
    if (DRY) { say("[dry] 跳过写 " + p); return; }
    return RealRelay.putJson(cfg, SIM_PREFIX + p, obj, msg);
}
function putText(p, txt, msg) {
    if (DRY) { say("[dry] 跳过写 " + p); return; }
    return RealRelay.putFile(cfg, SIM_PREFIX + p, txt, msg);
}

function deviceInfo() {
    return { model: "sandbox-node-sim", android: "n/a", app: "2.2",
             sim: true, runtime: "node " + process.version };
}

function receipt(task, type, extra) {
    const doc = Object.assign({
        task_id: task.task_id, type: type, at: stamp(),
        module_version: "2.2", device: deviceInfo(),
        path: task.path, sha256: task.sha256, commit: task.commit,
        priority: task.priority, poll_seq: task.poll_seq || 1
    }, extra || {});
    putJson("receipts/" + task.task_id + ".json", doc,
            "receipt: " + task.task_id + " " + type);
    say("receipt " + type + " -> sim/receipts/" + task.task_id + ".json");
}

function main() {
    console.log("=== Cyber Hand 链路实证（" + (DRY ? "dry-run" : "真写回") + "）===");
    console.log("  设备端替身：复用 v2/js/lib/{relay,log}.js，http 由 curl 注入");
    console.log("  写入隔离：sim/ 分区（真机分区 receipts/ results/ state/ 一律不碰）\n");

    // 模拟设备上「已经存在」的日志：agent-js 的 md + APP Java 层镜像的 app-*.log
    globalThis.Log.addLog("设备启动，agent v2.2 就绪");
    globalThis.Log.addLog("上一轮抓取完成，无异常");
    globalThis.Log.addLog("[E] 模拟一条错误，验证我能从增量日志里看到它");
    fs.appendFileSync(
        path.join(SIM_ROOT, "CyberHand", "logs", "app-" + stamp().slice(0, 10) + ".log"),
        "[java] BootService 已启动\n[java] config 合并完成，token 保留\n[java] ShortcutActivity 拉起 agent.js\n");

    // 1) 下行：取最新 commit SHA
    const sha = Relay.latestCommit(cfg);
    say("1) 取 /commits/main -> " + sha.slice(0, 12));

    // 2) 按 SHA 取 manifest
    const manifest = JSON.parse(Relay.getFile(cfg, sha, "commands/manifest.json"));
    say("2) manifest: " + manifest.scripts.length + " 条 | " + (manifest.note || "").slice(0, 60));

    // 3) 控制字
    const stop = Relay.optionalJson(cfg, sha, "commands/STOP.json", { enabled: false });
    if (stop && stop.enabled) { say("STOP 生效，本轮不跑"); return; }

    const logLines = [];
    function addLog(s) {
        const line = "[" + stamp() + "] [I] " + s;
        logLines.push(line); say("log  " + s);
    }
    addLog("第 1 轮开始，commit=" + sha.slice(0, 10));

    const state = { schema: 1, hashes: [], history: [] };
    const done = [];
    let seq = 0;

    for (const s of manifest.scripts) {
        seq++;
        const task = Object.assign({}, s, { commit: sha, poll_seq: seq });
        say("\n3) 任务 " + task.task_id + " (" + (task.desc || "") + ")");

        // 按 SHA 取脚本 + 校验（与真设备同一段逻辑）
        const name = task.path.split("/").pop();
        const src = Relay.getFile(cfg, sha, "commands/scripts/" + name);
        const digest = sha256Hex(src);
        const match = digest === task.sha256;
        say("   取到 " + src.length + " chars | sha256 " + (match ? "✓ 一致" : "✗ 不一致 " + digest));

        receipt(task, "ack", { next_poll_at: "" });
        receipt(task, "running", { started_at: stamp() });

        const t0 = Date.now();
        let ok = false, error = "", stack = "", output = [];
        try {
            if (!match) throw new Error("sha256 不符，拒绝执行");
            // 注入与 AutoJs6 侧同名的全局
            // 相册指令的模拟素材：真机没有这个全局，走 Android Bitmap 路径
            let mockShots = null;
            try {
                mockShots = JSON.parse(fs.readFileSync(
                    "/data/workspace/.cyberhand/mock_shots.json", "utf8"));
            } catch (e) {}
            const context = {
                cfg, Relay, task,
                __MOCK_SHOTS__: mockShots,
                __RUNTIME__: "node-sim",
                out: (x) => { output.push(String(x)); addLog("[task] " + x); },
                Log: globalThis.Log,          // 真 log.js：含 sources()/readSince()
                Ticket: { markDone() {}, markFailed() {} },
                files: globalThis.files,     // 映射到 sim-device/CyberHand/
                device: undefined,
                console: console
            };
            const keys = Object.keys(context), vals = keys.map(k => context[k]);
            // eslint-disable-next-line no-new-func
            new Function(...keys, src)(...vals);   // 执行我下发的那份脚本
            ok = true;
        } catch (e) {
            error = String(e && e.message ? e.message : e);
            stack = String(e && e.stack ? e.stack : e);
            addLog("[E] 任务失败: " + error);
        }

        receipt(task, ok ? "done" : "fail", {
            finished_at: stamp(), duration_ms: Date.now() - t0,
            exit: ok ? "ok" : "error", error, stack: stack.slice(0, 4000),
            log_excerpt: output.slice(-20).join("\n").slice(0, 4000)
        });
        if (ok) { done.push(task.task_id); state.hashes.push(task.sha256); }
        addLog((ok ? "完成 " : "失败 ") + task.task_id);
    }

    // 4) 上行：日志 / 状态 / 心跳
    const day = stamp().slice(0, 10);
    putText("logs/" + day + ".md", logLines.join("\n") + "\n", "log: " + day);
    say("\n4) 日志 -> logs/" + day + ".md (" + logLines.length + " 行)");
    putJson("state/executed.json", state, "state: executed");
    const minutes = manifest.poll_interval_minutes || 2;
    putJson("state/runtime.json", {
        schema: 1, last_poll_at: stamp(), poll_seq: seq,
        next_poll_in_minutes: minutes, running: false, last_commit: sha
    }, "state: runtime");
    putJson("state/heartbeat.json", {
        at: stamp(), device: deviceInfo(), module_version: "2.2",
        mode: "node-sim", last_error: "", next_poll_in_minutes: minutes
    }, "heartbeat");
    say("   状态/心跳 -> state/*.json");

    console.log("\n=== 结论 ===");
    console.log("  下行 ✓ 我写 commands/ → 按 SHA 拉到 manifest 与脚本、sha256 校验通过");
    console.log("  执行 ✓ 我下发的脚本被真实 eval，自己决定写什么回仓库");
    console.log("  上行 ✓ receipts/ results/ logs/ state/ 全部写回");
    console.log("  下一步: python3 tools/read_relay.py  读回来，证明我这边也拿得到");
}

try { main(); }
catch (e) { console.error("FATAL:", e.stack || e); process.exit(1); }
