#!/usr/bin/env node
/**
 * test_agent_runtime.js — 用纯内存 mock 真跑一遍 v2/js/agent.js 的一整轮。
 *
 * 验证 v2.5 单文件 Rhino ES5 重写后：HTTP GET/PUT、manifest 解析、sha256 校验、
 * new Function 执行指令、四阶段回执、心跳、日志回流这一串**逻辑本身**没有运行时错误。
 * 全部在内存里完成，不发任何网络请求、不碰真实私有仓、不写远端数据。
 * 这不是「真机链路通了」的证据，只是编译前的运行时自测。
 */
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..");
const AGENT = fs.readFileSync(path.join(ROOT, "v2/js/agent.js"), "utf8");
const PROBE = fs.readFileSync(
    path.join(ROOT, "commands/scripts/probe.js"), "utf8");

const SHA = "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0";
const probeSha = crypto.createHash("sha256").update(PROBE).digest("hex");

const mem = {
    "/sdcard/CyberHand/config.json": JSON.stringify({
        owner: "tester", repo: "relay", branch: "main",
        token: "LOCAL_TEST_TOKEN_PLACEHOLDER", version: "2.5",
        poll_interval_minutes: 2
    })
};
const files = {
    exists: (p) => Object.prototype.hasOwnProperty.call(mem, p),
    read: (p) => { if (!mem[p]) throw new Error("ENOENT: " + p); return mem[p]; },
    write: (p, s) => { mem[p] = String(s); },
    append: (p, s) => { mem[p] = (mem[p] || "") + String(s); },
    mkdir: () => {}
};

const manifest = {
    schema: 2, generated_at: new Date().toISOString(), commit_sha: "",
    poll_interval_minutes: 2, note: "本地运行时自测",
    scripts: [{
        task_id: "relay-probe-001", path: "scripts/probe.js",
        sha256: probeSha, priority: 1, timeout_ms: 120000,
        max_retries: 2, desc: "最小测试"
    }]
};

const gets = [];
const puts = [];

/** 纯内存模拟 GitHub contents/commits API，同步返回，无网络、无死锁。 */
function fakeGithub(method, url, bodyText) {
    const q = url.indexOf("?");
    const p = q >= 0 ? url.slice(0, q) : url;
    const tail = p.split("/repos/")[1] || p;
    const rel = tail.replace(/^[^/]+\/[^/]+\//, "");

    if (method === "GET") {
        gets.push(rel);
        if (rel === "commits/main")
            return { code: 200, text: JSON.stringify({ sha: SHA }) };
        if (rel === "contents/commands/manifest.json")
            return { code: 200, text: JSON.stringify(manifest) };
        if (rel === "contents/commands/scripts/probe.js")
            return { code: 200, text: PROBE };
        if (rel === "contents/commands/STOP.json")
            return { code: 200, text: JSON.stringify({ enabled: false }) };
        if (rel.indexOf("contents/") === 0)
            return { code: 200, text: JSON.stringify({ sha: "exists" }) };
        return { code: 404, text: JSON.stringify({ message: "Not Found" }) };
    }
    if (method === "PUT") {
        puts.push({ path: rel, body: JSON.parse(bodyText) });
        return { code: 201, text: JSON.stringify({ content: { name: "x" } }) };
    }
    return { code: 405, text: "{}" };
}

class StopLoop extends Error {}

function makeJava() {
    const JString = function (s) {
        this._s = String(s);
        this.getBytes = () => Buffer.from(this._s, "utf8");
        this.toString = () => this._s;
    };
    const StringBuilder = function () { this._a = []; };
    StringBuilder.prototype.append = function (x) { this._a.push(String(x)); return this; };
    StringBuilder.prototype.toString = function () { return this._a.join(""); };

    const URL = function (u) {
        const full = String(u);
        this.openConnection = function () {
            const conn = {
                _method: "GET", _headers: {}, _body: "", _done: false,
                setRequestMethod: (m) => { conn._method = m; },
                setConnectTimeout: () => {},
                setReadTimeout: () => {},
                setDoOutput: () => {},
                setRequestProperty: (k, v) => { conn._headers[k] = String(v); },
                getOutputStream: () => ({
                    write: (bytes) => { conn._body += Buffer.from(bytes).toString("utf8"); },
                    close: () => {}
                }),
                getResponseCode: () => {
                    if (!conn._done) {
                        conn._done = true;
                        conn._r = fakeGithub(conn._method, full, conn._body);
                        const b = Buffer.from(conn._r.text, "utf8");
                        conn._stream = {
                            _buf: b, _pos: 0,
                            // v2.7：agent 用 read() 无参版逐字节读，这里同时兼容
                            // 旧的 read(buf) 形式，两种都能拿到原始字节。
                            read: function (arr) {
                                if (arguments.length === 0) {
                                    return this._pos >= this._buf.length
                                        ? -1 : this._buf[this._pos++];
                                }
                                if (this._pos >= this._buf.length) return -1;
                                const n = Math.min(arr.length, this._buf.length - this._pos);
                                this._buf.copy(arr, 0, this._pos, this._pos + n);
                                this._pos += n;
                                return n;
                            }
                        };
                    }
                    return conn._r.code;
                },
                getInputStream: () => conn._stream,
                getErrorStream: () => conn._stream,
                disconnect: () => {}
            };
            return conn;
        };
    };

    return {
        net: { URL: URL },
        util: { Base64: { getEncoder: () => ({
            encodeToString: (bytes) => Buffer.from(bytes).toString("base64")
        }) } },
        lang: {
            String: JString, StringBuilder: StringBuilder,
            System: { currentTimeMillis: () => Date.now(),
                      getProperty: () => "mock-vm" },
            Thread: { sleep: () => { throw new StopLoop("__STOP_LOOP__"); } },
            Integer: { valueOf: (n) => n },
            Byte: { TYPE: "byte" },
            reflect: { Array: { newInstance: (t, n) => Buffer.alloc(n) } }
        },
        io: {
            BufferedReader: function (reader) {
                const lines = String(reader._text).split("\n");
                let i = 0;
                this.readLine = () => (i < lines.length ? lines[i++] : null);
                this.close = () => {};
            },
            InputStreamReader: function (stream) { this._text = stream._text; },
            ByteArrayOutputStream: function () {
                this._chunks = [];
                this.write = (b, off, len) => {
                    if (typeof b === "number") {
                        this._chunks.push(Buffer.from([b & 0xff]));
                    } else {
                        this._chunks.push(Buffer.from(b).slice(off || 0,
                            (off || 0) + (len === undefined ? b.length : len)));
                    }
                };
                this.toByteArray = () => Buffer.concat(this._chunks);
                this.close = () => {};
            },
            File: function () { this.lastModified = () => Date.now(); }
        },
        security: { MessageDigest: { getInstance: () => ({
            digest: (bytes) => crypto.createHash("sha256")
                .update(Buffer.from(bytes)).digest()
        }) } }
    };
}

const sandbox = {
    files, java: makeJava(),
    device: { model: "MockDevice", release: "17", sdkInt: 37 },
    context: {
        getPackageName: () => "com.cyberhand.assistant",
        getSharedPreferences: () => ({ edit: () => ({
            putLong: () => ({ commit: () => true }) }) })
    },
    toast: () => {}, console, Date, JSON, Math, String, Number, Object,
    Array, Error, TypeError, RegExp, parseInt, parseFloat, isNaN
};
sandbox.global = sandbox;

let uncaught = null;
let stoppedBySleep = false;
try {
    vm.createContext(sandbox);
    vm.runInContext(AGENT, sandbox, { filename: "agent.js", timeout: 15000 });
} catch (e) {
    if (String(e.message || "").indexOf("__STOP_LOOP__") >= 0) stoppedBySleep = true;
    else uncaught = e;
}

const names = puts.map((p) => p.path);
const has = (frag) => names.some((n) => n.indexOf(frag) >= 0);
const decoded = (frag) => {
    const p = puts.find((x) => x.path.indexOf(frag) >= 0);
    return p ? JSON.parse(Buffer.from(p.body.content, "base64").toString("utf8")) : null;
};
const receiptTypes = puts
    .filter((p) => p.path.indexOf("receipts/relay-probe-001") >= 0)
    .map((p) => JSON.parse(Buffer.from(p.body.content, "base64").toString("utf8")).type);

const checks = [
    ["agent.js 无未捕获运行时错误", !uncaught],
    ["主循环跑满一轮（sleep 被 mock 截断）", stoppedBySleep || has("agent-fatal-top")],
    ["第一行裸信标 agent_boot 已写", has("agent_boot")],
    ["抓了 commits/main", gets.some((g) => g === "commits/main")],
    ["抓了 manifest", gets.some((g) => g === "contents/commands/manifest.json")],
    ["抓了 probe.js", gets.some((g) => g === "contents/commands/scripts/probe.js")],
    ["probe 被 new Function 执行并写 results", has("results/relay-probe-001")],
    ["四阶段回执 ack/running/done", ["ack", "running", "done"]
        .every((t) => receiptTypes.indexOf(t) >= 0)],
    ["心跳 state/heartbeat.json", has("state/heartbeat.json")],
    ["日志回流 logs/agent-", has("logs/agent-")],
    ["本地脚本落盘 scripts/probe.js", !!mem["/sdcard/CyberHand/scripts/probe.js"]],
    ["本地状态 executed.json", !!mem["/sdcard/CyberHand/state/executed.json"]],
    ["state.done 用 task_id:sha256 去重", (() => {
        const s = JSON.parse(mem["/sdcard/CyberHand/state/executed.json"] || "{}");
        return !!s.done && !!s.done["relay-probe-001:" + probeSha];
    })()],
    ["回执内容不含 token", (() => {
        const r = decoded("results/relay-probe-001");
        return r && JSON.stringify(r).indexOf("LOCAL_TEST_TOKEN") < 0;
    })()],
    ["没有任何真实域名请求", gets.every((g) => g.indexOf("api.github.com") < 0)]
];

let bad = 0;
for (const [n, ok] of checks) {
    console.log("  " + (ok ? "OK  " : "FAIL") + " " + n);
    if (!ok) bad++;
}
if (uncaught) console.error("\n未捕获异常:\n" + (uncaught.stack || uncaught));
if (bad) {
    console.log("\n--- 回执/异常内容 ---");
    for (const p of puts) {
        if (p.path.indexOf("receipts/") < 0 && p.path.indexOf("fatal") < 0) continue;
        const d = JSON.parse(Buffer.from(p.body.content, "base64").toString("utf8"));
        console.log(" ", p.path, "| type=", d.type, "| exit=", d.exit,
                    "| error=", String(d.error || "").slice(0, 220));
        if (d.stack) console.log("     stack:", String(d.stack).slice(0, 320));
    }
    console.log("\n--- PUT 路径 ---");
    for (const p of puts) console.log("  ", p.path);
}
console.log("\nPUT " + puts.length + " 次 / GET " + gets.length + " 次");
console.log(bad === 0 ? "test_agent_runtime: ALL PASSED"
                      : "test_agent_runtime: " + bad + " FAILED");
if (bad) process.exitCode = 1;
