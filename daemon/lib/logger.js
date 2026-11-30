// daemon/lib/logger.js — 执行日志。导出给我查 bug 用的就是这份。
// 每次 run 一条记录：脚本、版本、commit、开始结束、耗时、输出、异常、设备信息。

"use strict";

function now() { return new Date().toISOString(); }
function day() { return now().slice(0, 10); }

function Logger(cfg, files) {
  this.cfg = cfg;
  this.files = files;
  this.records = [];
}

Logger.prototype.begin = function (item, commitSha) {
  var r = {
    at: now(), path: item.path, sha256: item.sha256, commit: commitSha,
    device: (typeof device !== "undefined") ? (device.model + " / Android " + device.release) : "unknown",
    app_version: (typeof app !== "undefined" && app.versionName) ? app.versionName : "autojs6",
    output: [], error: "", ok: false, ms: 0
  };
  this.records.push(r);
  return r;
};

Logger.prototype.out = function (r, line) {
  r.output.push(String(line));
  if (typeof log !== "undefined") log("[cyber-hand] " + line);
};

Logger.prototype.end = function (r, err) {
  r.ok = !err;
  r.error = err ? (err.message || String(err)) : "";
  r.ms = r._t ? (Date.now() - r._t) : 0;
};

Logger.prototype.start = function (r) { r._t = Date.now(); };

/** 落盘：logs/YYYY-MM-DD.md + logs/last-run.json */
Logger.prototype.flush = function () {
  var dir = this.files.path(this.cfg.logs_dir);
  if (!this.files.exists(dir)) this.files.mkdir(dir);
  var md = "# " + day() + " · Cyber Hand 执行日志\n\n";
  md += "模块 v" + (this.cfg.module_version || "1.0") + " · 共 " + this.records.length + " 次执行\n\n";
  for (var i = 0; i < this.records.length; i++) {
    var r = this.records[i];
    md += "## " + (r.ok ? "OK" : "FAIL") + " " + r.path + "\n\n";
    md += "- 时间: " + r.at + "\n- 耗时: " + r.ms + " ms\n";
    md += "- 脚本 sha256: `" + r.sha256 + "`\n- commit: `" + r.commit + "`\n";
    md += "- 设备: " + r.device + " · 宿主: " + r.app_version + "\n\n";
    if (r.error) md += "**异常**\n\n```\n" + r.error + "\n```\n\n";
    if (r.output.length) md += "**输出**\n\n```\n" + r.output.join("\n") + "\n```\n\n";
  }
  this.files.write(this.files.path(this.cfg.logs_dir + "/" + day() + ".md"), md);
  this.files.write(this.files.path(this.cfg.logs_dir + "/last-run.json"), JSON.stringify({
    module_version: this.cfg.module_version || "1.0",
    at: now(),
    total: this.records.length,
    failed: this.records.filter(function (x) { return !x.ok; }).length,
    records: this.records
  }, null, 2));
  return md;
};

module.exports = { Logger: Logger, now: now, day: day };
