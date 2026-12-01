// setup_boot.js — 开机自启登记
// 改写自 大肥鱼 Yihua666666/dafeiyu-phone (MIT) 的 autox/setup_boot.js / boot_on.js。
//
// 大肥鱼直接写 AutoX 的 IntentTaskDatabase.db，让宿主的 StaticBroadcastReceiver
// 开机跑 agent.js。AutoJs6 上游也有同一张表（storage/database/IntentTaskDatabase.java）
// 和同一个 StaticBroadcastReceiver，但列更多（source_kind / project_root / extras）。
// 这里两条路都走：优先用宿主原生 tasks 模块，失败再直接写表。
"use strict";

var AGENT = "/sdcard/CyberHand/agent.js";
var ACTION = "android.intent.action.BOOT_COMPLETED";

function viaTasks() {
    try {
        if (typeof tasks === "undefined" || !tasks.addIntentTask) return false;
        tasks.addIntentTask({ path: AGENT, action: ACTION });
        if (typeof Log !== "undefined") Log.addLog("开机自启：tasks.addIntentTask 已登记");
        return true;
    } catch (e) { return false; }
}

function viaDatabase() {
    try {
        var db = context.openOrCreateDatabase("IntentTaskDatabase.db", 0, null);
        // 与上游 IntentTaskDatabase.asContentValues 的列对齐；多出的列允许 NULL
        db.execSQL("CREATE TABLE IF NOT EXISTS `IntentTask`(" +
            "`id` INTEGER PRIMARY KEY AUTOINCREMENT, " +
            "`script_path` TEXT NOT NULL ON CONFLICT FAIL, " +
            "`source_kind` TEXT, `project_root` TEXT, " +
            "`action` TEXT, `category` TEXT, `data_type` TEXT, " +
            "`local` INT, `extras` TEXT);");
        db.execSQL("DELETE FROM `IntentTask` WHERE `action`='" + ACTION + "'");
        var cv = new android.content.ContentValues();
        cv.put("script_path", AGENT);
        cv.put("action", ACTION);
        cv.put("local", java.lang.Integer.valueOf(1));
        var id = db.insert("IntentTask", null, cv);
        db.close();
        if (typeof Log !== "undefined") Log.addLog("开机自启：数据库登记 id=" + id);
        return true;
    } catch (e) {
        if (typeof Log !== "undefined") Log.err("开机自启：数据库登记失败", e);
        return false;
    }
}

(function () {
    if (!viaTasks()) viaDatabase();
    try { files.write("/sdcard/CyberHand/boot_setup.txt",
                      "boot registered at " + new Date().toISOString() + "\n"); } catch (e) {}
})();
