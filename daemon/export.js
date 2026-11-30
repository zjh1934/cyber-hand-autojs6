// daemon/export.js — 手动导出日志入口（在 AutoJs6 里单独运行这个）
// 把日志目录打成一个 zip 分享出来，或再推一次仓库。

"use strict";

var BASE = (typeof __dirname__ !== "undefined") ? __dirname__ : files.cwd();
function load(n) { return require(BASE + "/lib/" + n + ".js"); }
var exporter = load("export");
var cfg = JSON.parse(files.read(BASE + "/config.json"));
var day = new Date().toISOString().slice(0, 10);
var list = exporter.local(cfg, files, day);
var md = files.exists(files.path(cfg.logs_dir + "/" + day + ".md"))
  ? files.read(files.path(cfg.logs_dir + "/" + day + ".md")) : "";

if (md && cfg.log_to_repo && cfg.token) {
  var feed = load("feed");
  toast("日志回流: " + JSON.stringify(exporter.toRepo(cfg, files, feed, md, day)));
}

// 分享当日日志
var target = files.path(cfg.logs_dir + "/" + day + ".md");
if (files.exists(target) && typeof app !== "undefined") {
  app.viewFile(target);
}
toast("日志: " + list.join(", "));
