// echo.js — 链路自检任务。真机（AutoJs6 Rhino）与沙盒模拟器都能执行同一份文件。
// 不依赖任何手机 API，纯证明：我下发的脚本被执行了，且它能把任意结构回写给我。
"use strict";

(function () {
    var TID = task.task_id || "relay-echo-001";

    function maybe(fn, fallback) {
        try { var v = fn(); return v === undefined || v === null ? fallback : v; }
        catch (e) { return fallback; }
    }

    var hasDevice = (typeof device !== "undefined") && !!device;
    var deviceInfo = {
        model: hasDevice ? maybe(function () { return String(device.model); }, "unknown") : "unknown",
        release: hasDevice ? maybe(function () { return String(device.release); }, "unknown") : "unknown"
    };

    var visible = [];
    ["cfg", "Relay", "Log", "Ticket", "task", "out", "__RUNTIME__"].forEach(function (k) {
        try { if (typeof eval(k) !== "undefined") visible.push(k); } catch (e) {}
    });

    // 这份脚本自己决定回写什么：结果不限于预设字段，这就是「无限可能」的入口
    var payload = {
        task_id: TID,
        ok: true,
        at: new Date().toISOString(),
        runtime: typeof __RUNTIME__ !== "undefined" ? __RUNTIME__ : "autojs6-rhino",
        commit: task.commit || "",
        script_sha256: task.sha256 || "",
        device: deviceInfo,
        visible_globals: visible,
        relay: {
            owner: cfg.owner, repo: cfg.repo, branch: cfg.branch || "main",
            private: cfg.private_repo === true,
            feed_mode: cfg.feed_mode || "commits-sha"
        },
        proof: "这条 JSON 是由我下发的脚本执行后自己 PUT 回来的，不是预先写好的",
        data: {
            received_task_id: TID,
            received_priority: task.priority,
            received_desc: task.desc || "",
            note: "脚本里可以改用 Relay.putFile 写任意路径/任意内容，上行没有固定字段"
        },
        next_suggestion: "把 results/ 读回后，按 data 里的字段决定下一条指令；链路可一直转下去"
    };

    Relay.putJson(cfg, "results/" + TID + ".json", payload, "result: " + TID);
    out("[echo] 结果已写 results/" + TID + ".json");
    out("[echo] runtime=" + payload.runtime + " | visible=" + visible.join(","));
})();
