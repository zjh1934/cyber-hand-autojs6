// device_snapshot.js — 真正「让这只手干活」的第一条指令。
//
// 我（元宝）下发，手机抓到就执行，把设备里能拿到的东西一次性写回私有仓
// results/device-snapshot-*.json，我 read_relay.py 直接读。
// 不是开机、不是自启、不是心跳测试 —— 是拿数据、操作手机这件事本身。
//
// 全部 try/catch 兜底：某项权限没给就写 "error"，不中断其它项。
// ES5 / Rhino 兼容：只用 var / function，不用 const let 箭头 模板串。
"use strict";

(function () {
    var TID = task.task_id || "relay-device-snapshot";
    var doc = {
        task_id: TID, kind: "device_snapshot", ok: true,
        at: new Date().toISOString(),
        runtime: typeof __RUNTIME__ !== "undefined" ? __RUNTIME__ : "autojs6-rhino",
        note: "这条是手机执行真实指令后写回的数据，不是模拟器、不是自启上报"
    };

    function attempt(name, fn) {
        try { doc[name] = fn(); }
        catch (e) { doc[name] = { error: String(e && e.message ? e.message : e) }; }
    }

    // ---- 1) 设备身份 ----
    attempt("device", function () {
        var d = {};
        var keys = ["model", "brand", "product", "device", "release", "sdkInt",
                    "serial", "fingerprint", "display", "hardware", "manufacturer"];
        for (var i = 0; i < keys.length; i++) {
            try { d[keys[i]] = String(device[keys[i]] || ""); } catch (e) {}
        }
        return d;
    });

    // ---- 2) 电量 / 充电状态 ----
    attempt("battery", function () {
        var bm = context.getSystemService(android.content.Context.BATTERY_SERVICE);
        if (!bm) return { error: "拿不到 BatteryManager" };
        var lvl = bm.getIntProperty(android.os.BatteryManager.BATTERY_PROPERTY_CAPACITY);
        return { capacity: lvl };
    });

    // ---- 3) 内存 / 存储 ----
    attempt("memory", function () {
        var rt = java.lang.Runtime.getRuntime();
        return {
            max_mb: Math.round(rt.maxMemory() / 1048576),
            total_mb: Math.round(rt.totalMemory() / 1048576),
            free_mb: Math.round(rt.freeMemory() / 1048576)
        };
    });
    attempt("storage", function () {
        var f = new java.io.File("/sdcard");
        return { total_mb: Math.round(f.getTotalSpace() / 1048576),
                 free_mb: Math.round(f.getFreeSpace() / 1048576) };
    });

    // ---- 4) 前台应用 / 最近任务（这就是「操作手机」的入口）----
    attempt("foreground_app", function () {
        try { return { current_package: String(currentPackage()) }; }
        catch (e) { return { error: String(e.message || e) }; }
    });
    attempt("running_apps", function () {
        var am = context.getSystemService(android.content.Context.ACTIVITY_SERVICE);
        var list = am.getRunningAppProcesses();
        var out = [];
        if (list) {
            for (var i = 0; i < list.size() && i < 20; i++) {
                try { out.push(String(list.get(i).processName)); } catch (e) {}
            }
        }
        return { sample: out, count: list ? list.size() : 0 };
    });

    // ---- 5) 已装应用（用户「拿我手机里的东西」最直观的一项）----
    attempt("installed_packages", function () {
        var pm = context.getPackageManager();
        var list = pm.getInstalledPackages(0);
        var pkgs = [];
        for (var i = 0; i < list.size() && i < 300; i++) {
            try { pkgs.push(String(list.get(i).packageName)); } catch (e) {}
        }
        return { count: list.size(), sample: pkgs };
    });

    // ---- 6) 剪贴板 ----
    attempt("clipboard", function () {
        var cm = context.getSystemService(android.content.Context.CLIPBOARD_SERVICE);
        if (!cm || !cm.getPrimaryClip()) return { empty: true };
        var c = cm.getPrimaryClip();
        if (c.getItemCount() === 0) return { empty: true };
        var v = String(c.getItemAt(0).getText());
        return { chars: v.length, preview: v.slice(0, 200) };
    });

    // ---- 7) 屏幕 / 控件树（无障碍开了就能读屏）----
    attempt("screen", function () {
        var d = {};
        try { d.width = device.width; } catch (e) {}
        try { d.height = device.height; } catch (e) {}
        return d;
    });
    attempt("accessibility_root", function () {
        try {
            var r = auto.root;
            if (!r) return { available: false, hint: "无障碍服务未开或没有窗口" };
            return { available: true, package: String(r.packageName() || ""),
                     className: String(r.className() || ""),
                     childCount: r.childCount() };
        } catch (e) { return { available: false, error: String(e.message || e) }; }
    });

    // ---- 8) 本地文件（这手能读到的目录）----
    attempt("local_files", function () {
        var dirs = ["/sdcard/CyberHand", "/sdcard/DCIM", "/sdcard/Pictures",
                    "/sdcard/Download", "/sdcard/Documents"];
        var out = {};
        for (var i = 0; i < dirs.length; i++) {
            try {
                var f = new java.io.File(dirs[i]);
                var names = f.exists() ? f.list() : null;
                var arr = [];
                if (names) for (var k = 0; k < names.length && k < 25; k++) arr.push(String(names[k]));
                out[dirs[i]] = { exists: f.exists(), count: names ? names.length : 0, sample: arr };
            } catch (e) { out[dirs[i]] = { error: String(e.message || e) }; }
        }
        return out;
    });

    // ---- 9) APP 日志尾部（我排错用）----
    attempt("app_log_tail", function () {
        var p = "/sdcard/CyberHand/logs/";
        try {
            var d = new java.io.File(p);
            if (!d.exists()) return { empty: true };
            var names = d.list();
            if (!names || !names.length) return { empty: true };
            var last = names[names.length - 1];
            var txt = files.read(p + last);
            return { file: last, chars: txt.length, tail: String(txt).slice(-1500) };
        } catch (e) { return { error: String(e.message || e) }; }
    });

    // ---- 10) 网络 ----
    attempt("network", function () {
        var cm = context.getSystemService(android.content.Context.CONNECTIVITY_SERVICE);
        var ni = cm.getActiveNetworkInfo();
        return ni ? { type: String(ni.getTypeName()), connected: ni.isConnected() }
                  : { connected: false };
    });

    // ---- 回写 ----
    Relay.putJson(cfg, "results/" + TID + ".json", doc, "result: " + TID);
    out("[snapshot] 已回写 results/" + TID + ".json | 字段 " + Object.keys(doc).length + " 个");
})();
