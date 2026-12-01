// pick_shots.js — 我（元宝）下发：从相册里随便取 3 张截图，压成 JPEG 写回私有仓。
//
// 不需要用户挑图、不需要用户导出：这是 commands/ 里的一条普通指令，
// 设备下一轮抓到就 eval，结果进 shots/ 与 results/，我 read_shot.py 直接解码看图。
//
// 边界（我自己定的，不是限制用户）：
//   - 只扫截图常见目录 + MediaStore 最近图片，不遍历整个相册
//   - 随机取 3 张，最长边压到 1000px / JPEG 70%，单张通常 50–200KB
//   - 全部写进私有中转仓，不上任何公开地址
//   - 权限或目录缺失时把原因写进 results，我据此改脚本或发授权指令
"use strict";

(function () {
    var TID = task.task_id || "relay-pick-shots";
    var COUNT = task.count || 3;
    var MAX_EDGE = task.max_edge || 1000;
    var QUALITY = task.quality || 70;

    function maybe(fn, fb) {
        try { var v = fn(); return (v === undefined || v === null) ? fb : v; }
        catch (e) { return fb; }
    }
    function ext(p) { return (/\.(jpe?g|png|webp|bmp)$/i.test(p || "")); }
    function isShot(p) {
        return /screenshot|screencap|截屏|截图|\bshot\b/i.test(p || "");
    }

    // 运行时权限快照（Android 13+ 读相册要 READ_MEDIA_IMAGES）
    var perm = {};
    try {
        perm = {
            read_media_images: context.checkSelfPermission("android.permission.READ_MEDIA_IMAGES")
                === android.content.pm.PackageManager.PERMISSION_GRANTED,
            read_external_storage: context.checkSelfPermission("android.permission.READ_EXTERNAL_STORAGE")
                === android.content.pm.PackageManager.PERMISSION_GRANTED
        };
    } catch (e) { perm = { error: String(e.message || e) }; }

    // ---------- 1) 枚举候选（目录优先，MediaStore 兜底） ----------
    var DIRS = [
        "/sdcard/DCIM/Screenshots", "/sdcard/Pictures/Screenshots",
        "/sdcard/DCIM/Screenshot", "/sdcard/Pictures/Screenshot",
        "/sdcard/DCIM/Camera", "/sdcard/Pictures", "/sdcard/Download"
    ];
    var candidates = [], seen = {}, dirHits = [];

    function add(p) {
        if (!p || seen[p] || !ext(p)) return;
        seen[p] = true; candidates.push(p);
    }

    for (var d = 0; d < DIRS.length && candidates.length < 60; d++) {
        var dir = DIRS[d];
        try {
            if (!files.exists(dir)) continue;
            var names = files.listDir(dir) || [];
            var hit = 0;
            for (var i = 0; i < names.length && candidates.length < 60; i++) {
                var n = names[i];
                if (!ext(n)) continue;
                add(dir + "/" + n); hit++;
            }
            if (hit) dirHits.push({ dir: dir, files: hit });
        } catch (e) {}
    }

    // Android 10+ 分区存储下直接目录可能读不到，用 MediaStore 补
    var msNote = "未用";
    try {
        if (candidates.length < COUNT && typeof android !== "undefined"
                && android.provider && android.provider.MediaStore) {
            var cr = null;
            try { cr = context.getContentResolver(); } catch (e) {}
            if (!cr) { try { cr = activity.getContentResolver(); } catch (e2) {} }
            if (cr) {
                var M = android.provider.MediaStore.Images.Media;
                var cur = cr.query(M.EXTERNAL_CONTENT_URI,
                    [M._ID, M.DATA, M.DISPLAY_NAME], null, null, "date_added DESC");
                if (cur) {
                    var idx = cur.getColumnIndex(M.DATA);
                    var n2 = 0;
                    while (cur.moveToNext() && n2 < 40) {
                        var p2 = cur.getString(idx);
                        if (p2) { add(p2); n2++; }
                    }
                    cur.close();
                    msNote = "补全 " + n2 + " 条";
                }
            } else { msNote = "拿不到 ContentResolver"; }
        }
    } catch (e) { msNote = "失败: " + String(e.message || e); }

    // 模拟器里没有真实相册：注入的 __MOCK_SHOTS__ 直接给候选（验证链路用）
    var mock = (typeof __MOCK_SHOTS__ !== "undefined") ? __MOCK_SHOTS__ : null;
    if (mock && mock.paths) {
        candidates = mock.paths.slice();
        dirHits = [{ dir: "mock-album", files: candidates.length }];
        msNote = "mock";
    }

    // ---------- 2) 随便挑 COUNT 张 ----------
    var picked = [], pool = candidates.slice();
    // 优先截图目录里的（名字带 screenshot），再随机
    pool.sort(function (a, b) { return (isShot(b) ? 1 : 0) - (isShot(a) ? 1 : 0); });
    var takeFrom = pool.slice(0, Math.min(pool.length, Math.max(COUNT * 6, COUNT)));
    for (var k = takeFrom.length - 1; k > 0; k--) {
        var j = Math.floor(Math.random() * (k + 1));
        var tmp = takeFrom[k]; takeFrom[k] = takeFrom[j]; takeFrom[j] = tmp;
    }
    picked = takeFrom.slice(0, COUNT);

    if (!picked.length) {
        var miss = {
            task_id: TID, ok: false, at: new Date().toISOString(),
            runtime: typeof __RUNTIME__ !== "undefined" ? __RUNTIME__ : "autojs6-rhino",
            error: "没有找到任何图片",
            dirs_scanned: DIRS, dir_hits: dirHits, mediastore: msNote,
            permissions: perm,
            hint: "permissions.read_media_images=false 就是没授权；或截图不在上述目录。我下一条指令可弹权限申请 / 改目录"
        };
        Relay.putJson(cfg, "results/" + TID + ".json", miss, "result: " + TID);
        out("[shots] 未找到图片 | dirs=" + JSON.stringify(dirHits) + " | ms=" + msNote);
        return;
    }

    // ---------- 3) 缩放 + JPEG 压缩 + base64 ----------
    function encodeOne(p) {
        // 模拟器：mock 直接给 base64
        if (mock && mock.data && mock.data[p]) {
            var mb = mock.data[p];
            return { data: mb.data, w: mb.w || 720, h: mb.h || 1280,
                     bytes: mb.bytes || Math.floor(mb.data.length * 0.75), source: "mock" };
        }
        var BitmapFactory = android.graphics.BitmapFactory;
        var Bitmap = android.graphics.Bitmap;
        var bmp = BitmapFactory.decodeFile(p);
        if (!bmp) throw new Error("decodeFile 返回空: " + p);
        var w = bmp.getWidth(), h = bmp.getHeight(), scale = 1;
        var longest = w > h ? w : h;
        if (longest > MAX_EDGE) scale = MAX_EDGE / longest;
        var nw = Math.max(1, Math.round(w * scale)), nh = Math.max(1, Math.round(h * scale));
        var scaled = (nw === w && nh === h) ? bmp : Bitmap.createScaledBitmap(bmp, nw, nh, true);
        var bos = new java.io.ByteArrayOutputStream();
        scaled.compress(Bitmap.CompressFormat.JPEG, QUALITY, bos);
        var bytes = bos.toByteArray();
        var b64 = android.util.Base64.encodeToString(bytes, 2); // NO_WRAP
        if (scaled !== bmp) scaled.recycle();
        bmp.recycle();
        return { data: b64, w: nw, h: nh, bytes: bytes.length, source: "android-bitmap" };
    }

    var items = [], failures = [];
    for (var m = 0; m < picked.length; m++) {
        var path = picked[m], idxNo = m + 1;
        try {
            var e = encodeOne(path);
            // 每张单独写，单文件远小于 5MB 实测上限
            var fname = "shots/" + TID + "-" + idxNo + ".json";
            var doc = {
                task_id: TID, index: idxNo, at: new Date().toISOString(),
                source_path: path, mime: "image/jpeg",
                width: e.w, height: e.h, bytes: e.bytes,
                encoding: "base64", sha256: Relay.sha256Hex(e.data),
                max_edge: MAX_EDGE, quality: QUALITY, via: e.source,
                data: e.data
            };
            Relay.putJson(cfg, fname, doc, "shot: " + TID + "-" + idxNo);
            items.push({ index: idxNo, file: fname, source_path: path,
                         width: e.w, height: e.h, bytes: e.bytes, sha256: doc.sha256 });
            out("[shots] " + idxNo + "/" + picked.length + " -> " + fname
                + " (" + e.w + "x" + e.h + ", " + e.bytes + " B)");
        } catch (err) {
            failures.push({ path: path, error: String(err && err.message ? err.message : err) });
            out("[shots] 第 " + idxNo + " 张失败: " + failures[failures.length - 1].error);
        }
    }

    // 汇总不含 base64，避免 read_relay.py 把几 MB 文本全打印出来
    var payload = {
        task_id: TID, ok: items.length > 0, at: new Date().toISOString(),
        kind: "album_shots",
        runtime: typeof __RUNTIME__ !== "undefined" ? __RUNTIME__ : "autojs6-rhino",
        app_version: cfg.version,
        device: {
            model: maybe(function () { return String(device.model); }, "unknown"),
            android: maybe(function () { return String(device.release); }, "unknown")
        },
        requested: COUNT, found_candidates: candidates.length,
        dir_hits: dirHits, mediastore: msNote, permissions: perm,
        returned: items.length, items: items, failures: failures,
        note: "图片本体在 shots/<task-id>-N.json（base64 JPEG），本文件只放元信息；read_shot.py 解码落盘。",
        next_suggestion: "我跑 python3 tools/read_shot.py --all 就能看到图；要换一批就重发这条指令（换 nonce）"
    };
    Relay.putJson(cfg, "results/" + TID + ".json", payload, "result: " + TID);
    out("[shots] 汇总 -> results/" + TID + ".json | 成功 " + items.length + " / 失败 " + failures.length);
})();
