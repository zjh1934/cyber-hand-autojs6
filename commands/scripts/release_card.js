// release_card.js — 可选下发指令。APP 抓到后：读「最新版 Release 模块」→
// 对比本机 config.version / 包名 → 回写 results/release-card-*.json。
//
// 用途：我随时想知道「真机装的是不是最新版」，就挂这一条；
// 默认不进 commands/manifest.json，避免干扰 diag + pick_shots 队列。
// 模块本身在 commands/module/latest_release.json，只有我写，设备只读。
"use strict";

(function () {
    var TID = task.task_id || "relay-release-card";
    var MODULE = "commands/module/latest_release.json";

    function maybe(fn, fb) {
        try { var v = fn(); return (v === undefined || v === null) ? fb : v; }
        catch (e) { return fb; }
    }

    // 本机版本：优先读 agent 用的 cfg，其次读 /sdcard/CyberHand/config.json
    var localVersion = maybe(function () { return String(cfg.version); }, "");
    var localCfg = null;
    if (!localVersion) {
        try {
            var p = "/sdcard/CyberHand/config.json";
            if (files.exists(p)) localCfg = JSON.parse(files.read(p));
            localVersion = String((localCfg || {}).version || "");
        } catch (e) {}
    }
    var localPackage = maybe(function () { return String(context.getPackageName()); }, "?");

    // 模块：按当前 commit SHA 钉版本读取
    var mod = null, modErr = "", online = null, onlineErr = "";
    try {
        mod = JSON.parse(Relay.getFile(cfg, task.commit, MODULE));
    } catch (e) { modErr = String(e.message || e); }

    // 在线解析（模块里存的是指针，永远指向最新）
    if (mod && mod.api_latest) {
        try {
            var r = Relay.request("GET", mod.api_latest, cfg, null, false);
            var rel = JSON.parse(r.text);
            var assets = [];
            for (var i = 0; i < (rel.assets || []).length; i++) {
                if (/\.apk$/i.test(rel.assets[i].name)) assets.push(rel.assets[i]);
            }
            var a = assets.length ? assets[0] : {};
            online = {
                tag: rel.tag_name,
                version: String(rel.tag_name || "").replace(/^v/, ""),
                published_at: rel.published_at,
                release_page: rel.html_url,
                apk_name: a.name || "",
                apk_size: a.size || 0,
                apk_download: a.browser_download_url || "",
                apk_sha256: String(a.digest || "").replace(/^sha256:/, "")
            };
        } catch (e) { onlineErr = String(e.message || e); }
    }

    var latest = online || (mod ? mod.known : null);
    var upToDate = !!(latest && localVersion &&
                      String(localVersion) === String(latest.version));

    var payload = {
        task_id: TID, kind: "release_card", ok: !!mod,
        at: new Date().toISOString(),
        runtime: typeof __RUNTIME__ !== "undefined" ? __RUNTIME__ : "autojs6-rhino",
        device: {
            model: maybe(function () { return String(device.model); }, "unknown"),
            android: maybe(function () { return String(device.release); }, "unknown")
        },
        local: { version: localVersion || "(读不到)", package: localPackage },
        latest: latest,
        up_to_date: upToDate,
        module_read: !!mod,
        module_error: modErr,
        online_source: online ? "api_latest" : "known(offline)",
        online_error: onlineErr,
        release_page: latest ? latest.release_page : (mod ? mod.latest_page : ""),
        note: "up_to_date=false 说明真机还是旧包，覆盖装最新版即可；本回执不含 token。"
    };

    Relay.putJson(cfg, "results/" + TID + ".json", payload, "result: " + TID);
    out("[release-card] 本机 " + (localVersion || "?") + " / 最新 "
        + (latest ? latest.version : "?") + " -> " + (upToDate ? "已是最新" : "需覆盖装"));
    out("[release-card] " + payload.release_page);
    out("[release-card] -> results/" + TID + ".json");
})();
