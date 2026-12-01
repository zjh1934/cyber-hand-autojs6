// diag.js — 真机一上线先跑的自检指令（priority 1，排在取图前面）。
//
// 目的：以前我分不清「没装 / 装了没开 / 开了没网 / PAT 错 / 后台被拦」，
// 只能靠猜。这条指令把设备侧的真实状态一次性写回 results/，
// 我 read_relay.py 一眼就能定位断点。
//
// 不泄 token：只写前缀、长度、形状，完整值绝不回传。
"use strict";

(function () {
    var TID = task.task_id || "relay-diag";

    function maybe(fn, fb) {
        try { var v = fn(); return (v === undefined || v === null) ? fb : v; }
        catch (e) { return fb; }
    }
    function safeKeys(o) {
        var out = {};
        try {
            for (var k in o) {
                if (!Object.prototype.hasOwnProperty.call(o, k)) continue;
                if (k === "token") continue;
                out[k] = o[k];
            }
        } catch (e) {}
        return out;
    }

    // 1) 本地 config（脱敏）
    var cfgText = maybe(function () {
        return files.exists("/sdcard/CyberHand/config.json")
            ? files.read("/sdcard/CyberHand/config.json") : "";
    }, "");
    var localCfg = null, cfgErr = "";
    try { localCfg = JSON.parse(cfgText); } catch (e) { cfgErr = String(e.message || e); }
    var tok = localCfg && localCfg.token ? String(localCfg.token) : "";

    // 2) 目录 / overlay 文件是否真的释放到位
    var overlay = {};
    ["/sdcard/CyberHand/agent.js", "/sdcard/CyberHand/pull_logs.js",
     "/sdcard/CyberHand/lib/relay.js", "/sdcard/CyberHand/lib/log.js",
     "/sdcard/CyberHand/lib/ticket.js", "/sdcard/CyberHand/config.json"].forEach(function (p) {
        overlay[p] = maybe(function () { return files.exists(p); }, false);
    });

    // 3) 运行时权限（Android 13+ 读相册要 READ_MEDIA_IMAGES）
    var perms = {};
    ["android.permission.READ_MEDIA_IMAGES",
     "android.permission.READ_EXTERNAL_STORAGE",
     "android.permission.MANAGE_EXTERNAL_STORAGE",
     "android.permission.POST_NOTIFICATIONS"].forEach(function (p) {
        perms[p] = maybe(function () {
            return context.checkSelfPermission(p) ===
                   android.content.pm.PackageManager.PERMISSION_GRANTED;
        }, "unknown");
    });

    // 4) 私有仓 API 是否真的可达（用当前 cfg 的 token）
    var apiStatus = "not-tested", apiCode = 0;
    try {
        var head = Relay.latestCommit(cfg);
        apiStatus = "ok"; apiCode = 200;
        cfg.head_commit = head;
    } catch (e) {
        apiStatus = String(e.message || e);
        var m = /HTTP (\d{3})/.exec(apiStatus);
        if (m) apiCode = parseInt(m[1], 10);
    }

    // 5) 本地日志（v2.1 起 APP Java 日志镜像在公共目录）
    var logSources = [], logText = "";
    try {
        logSources = Log.sources();
        logText = Log.readAll().slice(-4000);
    } catch (e) { logText = "Log 不可用: " + String(e.message || e); }

    var payload = {
        task_id: TID, ok: true, at: new Date().toISOString(),
        kind: "device_diag",
        runtime: typeof __RUNTIME__ !== "undefined" ? __RUNTIME__ : "autojs6-rhino",
        runtime_cfg: safeKeys(cfg),
        local_config: localCfg ? safeKeys(localCfg) : null,
        local_config_parse_error: cfgErr,
        token: { present: !!tok, prefix: tok.slice(0, 4),
                 length: tok.length,
                 shape: /^(ghp_|github_pat_|gho_|ghu_)/.test(tok) ? "recognized" : "unknown" },
        overlay: overlay,
        permissions: perms,
        api_status: apiStatus,
        http_code: apiCode,
        device: {
            model: maybe(function () { return String(device.model); }, "unknown"),
            android: maybe(function () { return String(device.release); }, "unknown"),
            app: maybe(function () { return String(context.getPackageName()); }, "unknown")
        },
        log_sources: logSources,
        local_log_tail: logText,
        note: "这条是设备自己 eval 出来的。api_status!=ok 或 token.present=false 就是断点；overlay 缺文件说明 assets 没释放。",
        next_suggestion: "若都正常 → 看紧随其后的 pick_shots 回执与 shots/；若异常 → 我按字段修，不用用户描述"
    };

    Relay.putJson(cfg, "results/" + TID + ".json", payload, "result: " + TID);
    out("[diag] api=" + apiStatus + " | token=" + (tok ? "有/" + tok.slice(0, 4) : "无")
        + " | overlay=" + Object.keys(overlay).filter(function (k) { return overlay[k]; }).length + "/6"
        + " | perms=" + JSON.stringify(perms));
    out("[diag] -> results/" + TID + ".json");
})();
