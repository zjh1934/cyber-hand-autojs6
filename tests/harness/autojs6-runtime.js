// tests/harness/autojs6-runtime.js — 模拟 AutoJs6 的全局运行时（用于跑主脚本，不是真机）
// 提供 files / http / java / device / app / log / toast / tasks / timers，
// 让 daemon/once.js 与 daemon/daemon.js 能在 Node 里完整执行一轮。

"use strict";
const crypto = require("crypto");
const path = require("path");

const DAEMON = path.resolve(__dirname, "../../daemon");
const ROOT = path.resolve(DAEMON, "..");

function create(opts) {
  const o = opts || {};
  const SHA = "aaaabbbbccccddddeeeeffff0000111122223333";
  const script = o.script || '"use strict";\nlog("hello from mock runtime");\n';
  const scriptSha = crypto.createHash("sha256").update(Buffer.from(script, "utf8")).digest("hex");
  const taskId = o.taskId || "demo-hello-001";

  const manifest = {
    schema: 2,
    generated_at: "2026-11-30T00:00:00Z",
    commit_sha: SHA,
    note: "mock runtime",
    scripts: [{
      task_id: taskId,
      path: "scripts/hello.js",
      sha256: scriptSha,
      priority: 10,
      timeout_ms: 120000,
      desc: "端到端实跑用"
    }]
  };

  const fsMap = {};
  const puts = [];        // 所有写回仓的 PUT
  const gets = [];        // 所有 GET
  const logs = [];
  const toasts = [];
  const timers = [];
  const tasksCalls = [];
  const queryResults = o.queryResults || [];
  const putStatus = o.putStatus || 201;

  // ---- 初始本地文件 ----
  const cfg = Object.assign({
    owner: "zjh1934", repo: "cyber-hand-scripts", branch: "main",
    private_repo: true, token: "ghp_mock", feed_mode: "api",
    commands_dir: "commands", receipts_dir: "receipts", logs_dir: "logs",
    state_dir: "state", scripts_dir: "scripts", claims_dir: "claims",
    outbox_dir: "outbox", selfupdate_dir: "daemon.new",
    poll_interval_minutes: 15, poll_jitter_minutes: 0,
    backoff_cap_minutes: 60, task_timeout_ms: 600000, lease_ttl_ms: 900000,
    max_retries: 2, alert_after_failures: 3,
    heartbeat_min_interval_ms: 0, log_retention_days: 14,
    paused_interval_minutes: 60,
    auto_execute: true, write_receipts: true, write_logs: true,
    write_state: true, self_update: true,
    user_agent: "cyber-hand-autojs6/1.3"
  }, o.config || {});
  fsMap[DAEMON + "/config.json"] = JSON.stringify(cfg);
  fsMap[DAEMON + "/../VERSION"] = "1.3";
  if (o.lock) fsMap["state/round.lock"] = JSON.stringify(o.lock);

  // ---- files ----
  const files = {
    cwd: () => DAEMON,
    path: p => p,
    exists: p => Object.prototype.hasOwnProperty.call(fsMap, p),
    read: p => {
      if (!Object.prototype.hasOwnProperty.call(fsMap, p)) throw new Error("ENOENT " + p);
      return fsMap[p];
    },
    write: (p, v) => { fsMap[p] = String(v); },
    mkdir: () => {},
    listDir: dir => {
      const prefix = dir.endsWith("/") ? dir : dir + "/";
      return Object.keys(fsMap).filter(k => k.startsWith(prefix) && !k.slice(prefix.length).includes("/"))
        .map(k => k.slice(prefix.length));
    },
    remove: p => { delete fsMap[p]; },
    _map: fsMap
  };

  // ---- http ----
  function contentFor(pathname, ref) {
    if (ref === "main") {
      // putFile / readJson 查仓库现状
      if (pathname.indexOf("claims/") >= 0) return null;
      return null;
    }
    if (pathname === "commands/manifest.json") return JSON.stringify(manifest);
    if (pathname === "commands/scripts/hello.js") return script;
    if (pathname === "commands/STOP.json") return JSON.stringify({ enabled: false, reason: "" });
    if (pathname === "commands/cancel.json") return JSON.stringify({ task_ids: [], all: false });
    if (pathname === "commands/PAUSE.json") return JSON.stringify({ enabled: !!o.paused, reason: "mock pause" });
    if (pathname === "commands/module/manifest.json") return JSON.stringify({ version: "1.3", files: [] });
    return null;
  }

  const http = {
    get: (url, opt) => {
      gets.push(url);
      if (url.indexOf("/commits/main") >= 0 && url.indexOf("/contents/") < 0) {
        return { statusCode: 200, body: { string: () => JSON.stringify({
          sha: SHA, html_url: "https://github.com/o/r/commit/" + SHA,
          commit: { message: "chore: mock", committer: { date: "2026-11-30T00:00:00Z" } }
        }) } };
      }
      const m = /\/contents\/(.+?)\?ref=([^&]+)/.exec(url);
      if (m) {
        const txt = contentFor(decodeURIComponent(m[1]), m[2]);
        if (txt !== null) return { statusCode: 200, body: { string: () => txt } };
        return { statusCode: 404, body: { string: () => "{}" } };
      }
      return { statusCode: 404, body: { string: () => "{}" } };
    },
    put: (url, body, opt) => {
      let parsed = null;
      try { parsed = JSON.parse(body); } catch (e) { /* ignore */ }
      const pm = /\/contents\/(.+)$/.exec(url);
      const p = pm ? decodeURIComponent(pm[1]) : url;
      puts.push({ path: p, body: parsed, message: parsed && parsed.message, content: parsed && parsed.content });
      return { statusCode: putStatus, body: { string: () => "{}" } };
    }
  };

  // ---- java ----
  const java = {
    lang: {
      String: function (s) { this.getBytes = () => Buffer.from(String(s), "utf8"); }
    },
    security: {
      MessageDigest: {
        getInstance: () => {
          let buf = Buffer.alloc(0);
          return {
            update: b => { buf = Buffer.from(b); },
            digest: () => crypto.createHash("sha256").update(buf).digest()
          };
        }
      }
    },
    util: {
      Base64: { getEncoder: () => ({ encodeToString: b => Buffer.from(b).toString("base64") }) }
    }
  };

  // ---- tasks（上游持久化定时任务）----
  const tasks = {
    addDisposableTask: opt => {
      tasksCalls.push({ fn: "addDisposableTask", opt });
      return { id: 100 + tasksCalls.length };
    },
    addIntentTask: opt => { tasksCalls.push({ fn: "addIntentTask", opt }); return { id: 900 }; },
    queryTimedTasks: () => { tasksCalls.push({ fn: "queryTimedTasks" }); return queryResults; },
    removeTimedTask: id => { tasksCalls.push({ fn: "removeTimedTask", id }); return true; }
  };

  const saved = {};
  const G = globalThis;
  const keys = ["files", "http", "java", "device", "app", "log", "toast",
                "tasks", "setTimeout", "setInterval", "$tasks"];
  keys.forEach(k => { saved[k] = G[k]; });

  function install() {
    G.files = files;
    G.http = http;
    G.java = java;
    G.device = { brand: "Mock", model: "Pixel-Test", release: "14", brandAndModel: "Mock/Pixel-Test" };
    G.app = { versionName: "6.8.0", packageName: "org.autojs.autojs6", viewFile: () => {} };
    G.log = s => logs.push(String(s));
    G.toast = s => toasts.push(String(s));
    G.tasks = tasks;
    G.$tasks = tasks;
    G.setTimeout = (fn, ms) => { timers.push({ kind: "timeout", ms }); return timers.length; };
    G.setInterval = (fn, ms) => { timers.push({ kind: "interval", ms }); return timers.length; };
  }
  function restore() { keys.forEach(k => { G[k] = saved[k]; }); }

  function putPaths() { return puts.map(x => x.path); }
  function putOf(p) { return puts.filter(x => x.path === p).pop(); }
  function decode(put) {
    if (!put || !put.content) return null;
    try { return JSON.parse(Buffer.from(put.content, "base64").toString("utf8")); }
    catch (e) { return null; }
  }

  return {
    install, restore, DAEMON, ROOT, SHA, script, scriptSha, taskId, manifest,
    files, http, java, tasks, fsMap, puts, gets, logs, toasts, timers, tasksCalls,
    putPaths, putOf, decode, cfg
  };
}

module.exports = { create, DAEMON, ROOT };
