// probe.js — 链路最小测试：设备执行后写回 results/probe-*.json
// 不依赖截图/相册权限，只证明「我下发 → 手机执行 → 数据回仓」三步通。
"use strict";
(function () {
    var TID = task.task_id || "relay-probe-001";
    var payload = {
        task_id: TID, kind: "probe", ok: true,
        at: new Date().toISOString(),
        runtime: typeof __RUNTIME__ !== "undefined" ? __RUNTIME__ : "autojs6-rhino",
        device: {
            model: String(device.model), brand: String(device.brand),
            release: String(device.release), sdk: String(device.sdkInt)
        },
        package: String(context.getPackageName()),
        java_vm: String(java.lang.System.getProperty("java.vm.name")),
        note: "这条是 AutoJs6 脚本引擎真机执行的证据；看到它 = 我能控制这台手机并拿到数据。"
    };
    // 顺手把 APP 本地日志尾部带回来（证明能读设备里的文件）
    try {
        var f = "/sdcard/CyberHand/logs/" + new Date().toISOString().slice(0, 10) + ".md";
        payload.local_log_exists = files.exists(f);
        if (files.exists(f)) payload.local_log_tail = files.read(f).slice(-1500);
    } catch (e) { payload.local_log_error = String(e.message || e); }
    Relay.putJson(cfg, "results/" + TID + ".json", payload, "result: " + TID);
    out("[probe] 已回写 results/" + TID + ".json | " + payload.device.model);
})();
