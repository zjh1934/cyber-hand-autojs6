// pull_logs.js — 我（元宝）想读设备数据时，就下发这一条。
//
// 不需要用户甩日志：我把它写进 commands/，设备下一轮抓到就执行，
// 只把「新增的那一段」写回 results/<task_id>.json，我 read_relay.py 直接看到。
//
// 游标由设备自己维护在 state/log_cursor.json（按文件路径 + 偏移），
// 所以同一条指令我可以反复发，每次拿到的都是新内容。
// task.paths 可以指定任意文件 → 读「所有数据」不只是日志。
"use strict";

(function () {
    var TID = task.task_id || "relay-pull-logs";
    var CURSOR_PATH = "state/log_cursor.json";

    function maybe(fn, fb) {
        try { var v = fn(); return (v === undefined || v === null) ? fb : v; }
        catch (e) { return fb; }
    }

    // 上行文件写回时间晚于「任务下发时的 commit」，必须取当前 HEAD。
    // 按任务 SHA 去取 results/ / state/ 会 404 —— v2 两轮接力时踩过。
    var head = Relay.latestCommit(cfg);
    var cursor = {};
    try { cursor = JSON.parse(Relay.getFile(cfg, head, CURSOR_PATH)); }
    catch (e) { out("[pull] 无历史游标，本轮读全量"); }

    var chunks = [], nextCursor = {};
    if (task.paths && task.paths.length) {
        // 我指定任意路径：读设备上的任何文件（配置、状态、导出、截图 json…）
        for (var i = 0; i < task.paths.length; i++) {
            var p = String(task.paths[i]);
            var full = maybe(function () { return files.exists(p) ? files.read(p) : ""; }, "");
            var off = cursor[p] || 0;
            if (off > full.length) off = 0;
            chunks.push({ path: p, kind: "explicit", from: off, to: full.length,
                          bytes: full.length - off, text: full.slice(off) });
            nextCursor[p] = full.length;
        }
    } else {
        // 默认：扫全部日志源（agent-js 的 md + v2.1 起 AppLogStore 镜像的 app-java log）
        var snap = Log.readSince(cursor);
        chunks = snap.chunks;
        nextCursor = snap.cursor;
    }

    var total = 0, resets = 0;
    for (var j = 0; j < chunks.length; j++) {
        total += chunks[j].bytes;
        if (chunks[j].reset) resets++;
    }

    var model = maybe(function () { return String(device.model); }, "unknown");
    var release = maybe(function () { return String(device.release); }, "unknown");
    var pkg = maybe(function () { return String(context.getPackageName()); },
                    "com.cyberhand.assistant");

    var payload = {
        task_id: TID,
        ok: true,
        at: new Date().toISOString(),
        kind: "incremental_logs",
        runtime: typeof __RUNTIME__ !== "undefined" ? __RUNTIME__ : "autojs6-rhino",
        app_version: cfg.version,
        package: pkg,
        device: { model: model, android: release, app: cfg.version },
        head_commit: head,
        cursor_before: cursor,
        cursor_after: nextCursor,
        sources: chunks.length,
        total_new_bytes: total,
        reset_sources: resets,
        chunks: chunks,
        note: "只返回新增；下次再发同一条指令，游标自动接着走。task.paths 可指定任意文件读全设备数据。",
        next_suggestion: "把 chunks[].text 拼起来看；出现 [E]/STACK 就按它改脚本再发一条"
    };

    Relay.putJson(cfg, "results/" + TID + ".json", payload, "result: " + TID);
    Relay.putJson(cfg, CURSOR_PATH, nextCursor, "cursor: after " + TID);

    out("[pull] 新增 " + total + " 字符 / " + chunks.length + " 个源 -> results/" + TID + ".json");
    if (resets) out("[pull] 有 " + resets + " 个源文件被重置，已从头读");
})();

// pull nonce: ab3a11cf  (第二次下发，sha256 变化，不会被去重跳过)
