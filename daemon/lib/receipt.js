// daemon/lib/receipt.js — 回执：抓到 / 开始 / 完成 / 失败，四阶段都写回仓库
// 路径 receipts/<task_id>.json，单写者（只有手机写），我读它继续改指令。

"use strict";

function deviceInfo() {
  return {
    device_id: (typeof device !== "undefined") ? (device.brand + "/" + device.model) : "unknown",
    android: (typeof device !== "undefined") ? String(device.release) : "unknown",
    app_version: (typeof app !== "undefined" && app.versionName) ? app.versionName : "autojs6"
  };
}

/**
 * type: ack | running | done | fail
 * 必带字段：task_id / type / sha256 / commit / module_version / 时间戳 / 设备 /
 *          耗时 / 结果 / 错误与堆栈 / 日志摘录 / 轮询序号 / 下次抓取时间
 */
function make(cfg, task, type, extra) {
  var d = deviceInfo();
  var r = {
    schema: 2,
    task_id: task.task_id || task.sha256.slice(0, 12),
    type: type,
    at: new Date().toISOString(),
    module_version: cfg.module_version || "1.3",
    // 与心跳用同一个稳定标识（由 once.js 注入 cfg.device_id），否则回流时关联不上
    device_id: (extra && extra.device_id) || cfg.device_id || d.device_id,
    hardware: d.device_id,
    android: d.android,
    app_version: d.app_version,
    path: task.path || "",
    sha256: task.sha256 || "",
    commit: task.commit || "",
    priority: task.priority,
    poll_seq: extra.poll_seq || 0,
    started_at: extra.started_at || "",
    finished_at: extra.finished_at || "",
    duration_ms: extra.duration_ms || 0,
    exit: extra.exit || (type === "fail" ? "error" : "pending"),
    error: extra.error || "",
    stack: extra.stack || "",
    log_excerpt: extra.log_excerpt || "",
    next_poll_at: extra.next_poll_at || ""
  };
  return r;
}

/** 写 receipts/<task_id>.json；cfg.write_receipts 关掉就只落本地 */
function write(cfg, files, feed, task, type, extra, localStore) {
  var r = make(cfg, task, type, extra || {});
  var text = JSON.stringify(r, null, 2);
  var path = (cfg.receipts_dir || "receipts") + "/" + r.task_id + ".json";
  if (localStore) localStore[path] = text;
  try {
    sync_write(files, cfg.receipts_dir || "receipts", r.task_id + ".json", text);
  } catch (e) { /* 本地写失败不阻断 */ }
  var pushed = { ok: false, reason: "disabled" };
  if (cfg.write_receipts && cfg.token) {
    try {
      pushed = feed.putFile(cfg, path, text,
        "receipt: " + r.task_id + " " + type + " [skip ci]");
    } catch (e) {
      pushed = { ok: false, reason: e.message || String(e) };
    }
  }
  return { receipt: r, pushed: pushed, path: path };
}

function sync_write(files, dir, name, text) {
  var p = files.path(dir + "/" + name);
  var parent = p.substring(0, p.lastIndexOf("/"));
  if (parent && !files.exists(parent)) files.mkdir(parent);
  files.write(p, text);
}

module.exports = { make: make, write: write, deviceInfo: deviceInfo };
