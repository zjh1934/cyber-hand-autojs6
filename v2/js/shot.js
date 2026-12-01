// shot.js — 示例任务：截一张图，JPEG base64 写回私有仓 shots/<task_id>.json
// 任务脚本由 agent.js eval 执行，可见全局：cfg / Relay / Log / task / out()
"use strict";

(function () {
    var TID = task.task_id || "relay-shot-001";
    var OUT = "shots/" + TID + ".json";

    function put(obj) {
        Relay.putJson(cfg, OUT, obj, "shot: " + TID);
    }
    function die(msg) {
        Log.err("[shot] " + msg, new Error(msg));
        put({ task_id: TID, ok: false, at: new Date().toISOString(), error: msg });
        throw new Error(msg);
    }

    out("[shot] 开始 " + TID);
    try { if (typeof auto !== "undefined") auto.waitFor(); } catch (e) {}

    var granted = false;
    try {
        granted = (typeof requestScreenCapture !== "undefined")
            ? requestScreenCapture(false) : images.requestScreenCapture(false);
    } catch (e) { out("[shot] requestScreenCapture: " + e.message); }
    if (!granted) die("截屏未授权：系统弹窗点允许后重跑");

    var img = null;
    try {
        img = (typeof captureScreen !== "undefined") ? captureScreen() : images.captureScreen();
    } catch (e) { die("captureScreen: " + e.message); }
    if (!img) die("captureScreen 返回空");

    var w = img.getWidth(), h = img.getHeight();
    out("[shot] 已截 " + w + "x" + h);
    var tw = w, th = h;
    if (w > 800) {
        try {
            tw = 800; th = Math.round(h * 800 / w);
            var small = images.resize(img, [tw, th]);
            if (small) { try { img.recycle(); } catch (e) {} img = small; }
        } catch (e) { tw = w; th = h; }
    }

    var b64 = "";
    try {
        var bm = img.getBitmap();
        if (bm) {
            var bos = new java.io.ByteArrayOutputStream();
            bm.compress(android.graphics.Bitmap.CompressFormat.JPEG, 65, bos);
            b64 = String(java.util.Base64.getEncoder().encodeToString(bos.toByteArray()));
        }
    } catch (e) { out("[shot] bitmap 路径失败，改存文件: " + e.message); }
    if (!b64) {
        try {
            var tmp = "/sdcard/CyberHand/_shot_tmp.jpg";
            images.save(img, tmp, "jpeg", 65);
            var bytes = files.readBytes(tmp);
            b64 = String(java.util.Base64.getEncoder().encodeToString(bytes));
        } catch (e) { die("JPEG 编码失败: " + e.message); }
    }
    try { img.recycle(); } catch (e) {}
    if (!b64) die("base64 为空");

    var model = "";
    try { model = String(device.model || ""); } catch (e) {}
    put({
        task_id: TID, ok: true, at: new Date().toISOString(),
        mime: "image/jpeg", encoding: "base64",
        width: tw, height: th, chars: b64.length, device: model,
        data: b64
    });
    out("[shot] OK " + b64.length + " 字符 -> " + OUT);
})();
