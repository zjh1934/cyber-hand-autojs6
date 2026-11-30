// daemon/lib/export.js — 日志导出：本地分享 + 写回仓库给我查 bug
// 写回用 GitHub Contents API PUT；token 可选，不填就只本地导出。

"use strict";

function base64(s) {
  return java.util.Base64.getEncoder().encodeToString(new java.lang.String(s).getBytes("UTF-8"));
}

function toRepo(cfg, files, feed, mdText, day) {
  if (!cfg.log_to_repo || !cfg.token) return { pushed: false, reason: "未开启或未填 token" };
  var path = (cfg.log_repo_path || "logs") + "/" + day + ".md";
  var url = "https://api.github.com/repos/" + cfg.owner + "/" + cfg.repo + "/contents/" + path;
  var body = JSON.stringify({
    message: "chore: cyber-hand run log " + day + " [skip ci]",
    content: base64(mdText),
    branch: cfg.branch || "main"
  });
  // 已存在则先取 sha 再更新
  try {
    var cur = JSON.parse(feed.httpText(url, cfg));
    body = JSON.stringify({
      message: "chore: cyber-hand run log " + day + " [skip ci]",
      content: base64(mdText), sha: cur.sha, branch: cfg.branch || "main"
    });
  } catch (e) { /* 首次创建，404 正常 */ }
  var r = http.put(url, body, { headers: feed.headers(cfg), timeout: 20000 });
  return { pushed: !!(r && r.statusCode >= 200 && r.statusCode < 300), path: path };
}

/** 本地导出：把 logs 目录打成一个可分享的文件清单 */
function local(cfg, files, day) {
  var dir = files.path(cfg.logs_dir);
  var out = [];
  if (files.exists(dir)) {
    var names = files.listDir(dir);
    for (var i = 0; i < names.length; i++) out.push(cfg.logs_dir + "/" + names[i]);
  }
  return out;
}

module.exports = { toRepo: toRepo, local: local, base64: base64 };
