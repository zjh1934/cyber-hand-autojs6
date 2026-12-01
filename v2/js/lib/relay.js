// relay.js — 私有中转仓读写。
// 指令源只有一个：GitHub 私有仓。没有 ntfy / Webhook / 本地 HTTP server。
// 所有读取按 commit SHA 钉版本，避免 raw 的 5 分钟 CDN 缓存拿到旧脚本。
"use strict";

(function (root) {
    var api = "https://api.github.com/repos/";

    function base(cfg) { return api + cfg.owner + "/" + cfg.repo; }

    function headers(cfg, raw) {
        return {
            "Authorization": "Bearer " + cfg.token,
            "Accept": raw ? "application/vnd.github.raw" : "application/vnd.github+json",
            "User-Agent": "cyber-hand/" + (cfg.version || "2.0"),
            "X-GitHub-Api-Version": "2022-11-28"
        };
    }

    function request(method, url, cfg, body, raw) {
        var opt = { headers: headers(cfg, raw), timeout: cfg.http_timeout_ms || 25000 };
        var r = method === "GET" ? http.get(url, opt)
            : http.put(url, body, opt);
        var code = r && r.statusCode ? r.statusCode : 0;
        var text = "";
        try { text = r.body.string(); } catch (e) {}
        if (code < 200 || code >= 300) {
            throw new Error(method + " " + url.replace(api, "") + " -> HTTP " + code + " " + text.slice(0, 200));
        }
        return { code: code, text: text };
    }

    /** 取分支最新 commit SHA（订阅源就是 /commits/main） */
    function latestCommit(cfg) {
        var u = base(cfg) + "/commits/" + (cfg.branch || "main");
        var d = JSON.parse(request("GET", u, cfg, null, false).text);
        if (!d || !d.sha) throw new Error("commits 响应里没有 sha");
        return d.sha;
    }

    /** 按 SHA 取文件原文。私有仓用 contents API + Accept raw，不走 raw.githubusercontent.com */
    function getFile(cfg, sha, path) {
        var u = base(cfg) + "/contents/" + path + "?ref=" + sha;
        return request("GET", u, cfg, null, true).text;
    }

    function optionalJson(cfg, sha, path, fallback) {
        try { return JSON.parse(getFile(cfg, sha, path)); }
        catch (e) { return fallback; }
    }

    /** 写回执/日志/状态。已存在先取 sha，避免 409。 */
    function putFile(cfg, path, content, message) {
        var u = base(cfg) + "/contents/" + path;
        var sha = null;
        try {
            var cur = JSON.parse(request("GET", u + "?ref=" + (cfg.branch || "main"), cfg, null, false).text);
            if (cur && cur.sha) sha = cur.sha;
        } catch (e) { /* 404 = 首次创建 */ }
        var doc = {
            message: (message || ("chore: " + path)) + " [skip ci]",
            content: java.util.Base64.getEncoder().encodeToString(
                new java.lang.String(content).getBytes("UTF-8")),
            branch: cfg.branch || "main"
        };
        if (sha) doc.sha = sha;
        return JSON.parse(request("PUT", u, cfg, JSON.stringify(doc), false).text);
    }

    function putJson(cfg, path, obj, message) {
        return putFile(cfg, path, JSON.stringify(obj, null, 2) + "\n", message);
    }

    function sha256Hex(text) {
        var md = java.security.MessageDigest.getInstance("SHA-256");
        var bytes = md.digest(new java.lang.String(text).getBytes("UTF-8"));
        var hex = "";
        for (var i = 0; i < bytes.length; i++) {
            var h = (bytes[i] & 0xff).toString(16);
            if (h.length === 1) h = "0" + h;
            hex += h;
        }
        return hex;
    }

    var mod = {
        api: api, base: base, request: request,
        latestCommit: latestCommit, getFile: getFile, optionalJson: optionalJson,
        putFile: putFile, putJson: putJson, sha256Hex: sha256Hex
    };
    if (typeof module !== "undefined" && module.exports) module.exports = mod;
    if (root) root.Relay = mod;
    return mod;
})(typeof globalThis !== "undefined" ? globalThis : (typeof self !== "undefined" ? self : this));
