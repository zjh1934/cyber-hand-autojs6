// log.js — 日志排错（借鉴 大肥鱼 agent.js 的 addLog + PokeClaw AppLogStore）
// 三重落地：
//   1) 内存末 8 行，悬浮窗实时可见（大肥鱼思路）
//   2) 本地 /sdcard/CyberHand/logs/YYYY-MM-DD.md，按天，保留 14 天
//   3) 每轮结束 PUT 回私有仓 logs/，我这边 read_relay.py 直接读到，按 stack 定位
"use strict";

(function (root) {
    var lines = [];
    var LOG_DIR = "/sdcard/CyberHand/logs";
    var RETENTION_DAYS = 14;

    function ts() {
        var d = new Date();
        function p(n) { return n < 10 ? "0" + n : "" + n; }
        return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate())
            + " " + p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
    }
    function day() { return ts().slice(0, 10); }
    function localPath() { return LOG_DIR + "/" + day() + ".md"; }

    function ensure() {
        try { if (!files.exists(LOG_DIR)) files.mkdir(LOG_DIR); } catch (e) {}
    }

    /** 写本地文件（append，绝不覆盖当天已有日志） */
    function fileLog(line) {
        ensure();
        try { files.append(localPath(), line + "\n"); }
        catch (e) { try { files.write(localPath(), line + "\n"); } catch (e2) {} }
    }

    /** 大肥鱼 addLog：内存滚动 8 行 + 悬浮窗 + 文件 */
    function addLog(text, level) {
        var line = "[" + ts() + "] [" + (level || "I") + "] " + text;
        lines.push(line);
        while (lines.length > 8) lines.shift();
        try { log(line); } catch (e) {}
        fileLog(line);
        try {
            if (typeof win !== "undefined" && win && win.log) win.log.setText(lines.join("\n"));
        } catch (e) {}
        return line;
    }

    function err(text, e) {
        var st = "";
        try { st = String(e && e.stack ? e.stack : e); } catch (x) {}
        addLog(text + " | " + String(e && e.message ? e.message : e), "E");
        if (st) addLog("STACK: " + st.slice(0, 2000), "E");
    }

    /** 每轮把当天日志回传仓库；失败不抛，落本地下轮再试 */
    function syncToRelay(cfg, Relay) {
        try {
            var p = localPath();
            if (!files.exists(p)) return { ok: false, reason: "no local log" };
            var text = files.read(p);
            Relay.putFile(cfg, "logs/" + day() + ".md", text,
                "log: " + day() + " from device");
            return { ok: true, bytes: text.length };
        } catch (e) {
            err("日志回传失败", e);
            return { ok: false, reason: String(e.message || e) };
        }
    }

    /** 清理 14 天前的本地日志 */
    function rotate() {
        try {
            var list = files.listDir(LOG_DIR) || [];
            for (var i = 0; i < list.length; i++) {
                var n = list[i];
                if (!/\.md$/.test(n)) continue;
                var age = (Date.now() - new Date(n.slice(0, 10) + "T00:00:00").getTime()) / 86400000;
                if (age > RETENTION_DAYS) files.remove(LOG_DIR + "/" + n);
            }
        } catch (e) {}
    }

    function readAll() {
        try { return files.exists(localPath()) ? files.read(localPath()) : ""; }
        catch (e) { return ""; }
    }

    /**
     * v2.1：列出所有能被指令读回的日志源。
     * 含 agent 自己的 md，也含 v2.1 起 AppLogStore 镜像过来的 app-*.log（APP Java 层日志）。
     */
    function sources() {
        var out = [];
        try {
            var list = files.listDir(LOG_DIR) || [];
            for (var i = 0; i < list.length; i++) {
                var n = list[i];
                if (/\.md$/.test(n) || /^app-.*\.log$/.test(n)) {
                    out.push({ path: LOG_DIR + "/" + n,
                               kind: /^app-/.test(n) ? "app-java" : "agent-js" });
                }
            }
        } catch (e) {}
        out.sort(function (a, b) { return a.path < b.path ? -1 : (a.path > b.path ? 1 : 0); });
        return out;
    }

    /**
     * v2.1：按字节/字符偏移做增量读取。cursor = { "文件绝对路径": 上次读到的位置 }。
     * 文件被清空或轮转（off > 当前长度）时从头重读并标 reset，不会静默丢日志。
     * 我随时发一条 pull_logs 指令，就只拿到「新增的那一段」。
     */
    function readSince(cursor) {
        cursor = cursor || {};
        var chunks = [], next = {}, total = 0;
        var list = sources();
        for (var i = 0; i < list.length; i++) {
            var p = list[i].path, full = "";
            try { full = files.exists(p) ? files.read(p) : ""; } catch (e) {}
            var off = cursor[p] || 0, reset = false;
            if (off > full.length) { off = 0; reset = true; }
            var delta = full.slice(off);
            chunks.push({ path: p, kind: list[i].kind, from: off, to: full.length,
                          bytes: delta.length, reset: reset, text: delta });
            next[p] = full.length;
            total += delta.length;
        }
        return { chunks: chunks, cursor: next, total_new_bytes: total, sources: list.length };
    }

    var mod = {
        addLog: addLog, err: err, fileLog: fileLog, syncToRelay: syncToRelay,
        rotate: rotate, readAll: readAll, sources: sources, readSince: readSince,
        tail: function () { return lines.slice(); },
        LOG_DIR: LOG_DIR, localPath: localPath
    };
    if (typeof module !== "undefined" && module.exports) module.exports = mod;
    if (root) root.Log = mod;
    return mod;
})(typeof globalThis !== "undefined" ? globalThis : (typeof self !== "undefined" ? self : this));
