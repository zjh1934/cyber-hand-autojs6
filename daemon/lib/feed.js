// daemon/lib/feed.js — 订阅源 + 私有仓读写
// 公开仓可走 Atom（commits/main.atom）；私有仓必须走 API + token。
// 私有仓拉文件用 contents?ref=<SHA> + Accept: raw，不用 raw.githubusercontent.com。

"use strict";

function apiBase(cfg) {
  return "https://api.github.com/repos/" + cfg.owner + "/" + cfg.repo;
}

function apiUrl(cfg) {
  return apiBase(cfg) + "/commits/" + cfg.branch;
}

function atomUrl(cfg) {
  return "https://github.com/" + cfg.owner + "/" + cfg.repo + "/commits/" + cfg.branch + ".atom";
}

/** 私有仓按 SHA 取文件的正确地址 */
function contentsUrl(cfg, sha, path) {
  return apiBase(cfg) + "/contents/" + path + "?ref=" + sha;
}

function rawUrl(cfg, sha, path) {
  return "https://raw.githubusercontent.com/" + cfg.owner + "/" + cfg.repo + "/" + sha + "/" + path;
}

function headers(cfg, raw) {
  var h = {
    "User-Agent": cfg.user_agent || "cyber-hand-autojs6/1.1",
    "Accept": raw ? "application/vnd.github.raw+json" : "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28"
  };
  if (cfg.token) h["Authorization"] = "Bearer " + cfg.token;
  return h;
}

function httpText(url, cfg, method, body, raw, extraHeaders) {
  var h = headers(cfg, raw);
  if (extraHeaders) for (var k in extraHeaders) h[k] = extraHeaders[k];
  var opt = { headers: h, timeout: 20000 };
  var r;
  if (method === "PUT") r = http.put(url, body, opt);
  else if (method === "GET") r = http.get(url, opt);
  else r = http.get(url, opt);
  if (!r || r.statusCode < 200 || r.statusCode >= 300) {
    throw new Error("HTTP " + (r ? r.statusCode : "no response") + " @ " + url);
  }
  return r.body.string();
}

/** 最新 commit（私有仓只允许 api 模式） */
function latestFromApi(cfg) {
  var d = JSON.parse(httpText(apiUrl(cfg), cfg));
  return {
    sha: d.sha,
    url: d.html_url,
    date: (d.commit && d.commit.committer && d.commit.committer.date) || "",
    title: (d.commit && d.commit.message) || ""
  };
}

function latestFromAtom(cfg) {
  var xml = httpText(atomUrl(cfg), cfg);
  var entries = xml.split("<entry>").slice(1);
  if (!entries.length) throw new Error("atom feed 里没有 entry");
  var e = entries[0];
  var m = /\/commit\/([0-9a-f]{40})/i.exec(e) || /<id>[^<]*\/([0-9a-f]{40})/i.exec(e);
  if (!m) throw new Error("atom entry 里找不到 commit SHA");
  var t = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(e);
  var u = /<link[^>]*href="([^"]+)"/i.exec(e);
  var d = /<updated>([^<]+)<\/updated>/i.exec(e);
  return {
    sha: m[1], url: u ? u[1] : "", date: d ? d[1] : "",
    title: t ? t[1].replace(/\s+/g, " ").trim() : ""
  };
}

function latest(cfg) {
  if (cfg.private_repo || cfg.feed_mode === "api") return latestFromApi(cfg);
  return (cfg.feed_mode === "atom") ? latestFromAtom(cfg) : latestFromApi(cfg);
}

/** 取指令文件：私有仓走 contents API 按 SHA，公开仓走 raw 按 SHA */
function fetchRaw(cfg, sha, path) {
  if (cfg.private_repo) {
    return httpText(contentsUrl(cfg, sha, path), cfg, "GET", null, true);
  }
  return httpText(rawUrl(cfg, sha, path), cfg, "GET", null, false);
}

function base64(s) {
  return java.util.Base64.getEncoder().encodeToString(new java.lang.String(s).getBytes("UTF-8"));
}

/** 写回执/日志/状态到仓库。已存在先取 sha 再 PUT，避免 409。 */
function putFile(cfg, path, content, message) {
  var url = apiBase(cfg) + "/contents/" + path;
  var body = {
    message: message || ("chore: cyber-hand " + path + " [skip ci]"),
    content: base64(content),
    branch: cfg.branch || "main"
  };
  try {
    var cur = JSON.parse(httpText(url + "?ref=" + (cfg.branch || "main"), cfg));
    if (cur && cur.sha) body.sha = cur.sha;
  } catch (e) { /* 404 = 首次创建 */ }
  var r = http.put(url, JSON.stringify(body), { headers: headers(cfg, false), timeout: 20000 });
  if (!r || r.statusCode < 200 || r.statusCode >= 300) {
    throw new Error("PUT " + path + " -> HTTP " + (r ? r.statusCode : "no response"));
  }
  return { ok: true, path: path };
}

/** 读仓库里的 JSON（私有仓用 Accept raw，直接是文件文本，不用解 base64） */
function readJson(cfg, path) {
  var url = apiBase(cfg) + "/contents/" + path + "?ref=" + (cfg.branch || "main");
  var txt = httpText(url, cfg, "GET", null, true);
  return JSON.parse(txt);
}

/** 原子创建：不带 sha。已存在会 409/422，正好用来做「先写先得」 */
function tryCreate(cfg, path, obj, message) {
  var url = apiBase(cfg) + "/contents/" + path;
  var body = {
    message: message || ("chore: create " + path + " [skip ci]"),
    content: base64(JSON.stringify(obj)),
    branch: cfg.branch || "main"
  };
  var r = http.put(url, JSON.stringify(body), { headers: headers(cfg, false), timeout: 20000 });
  if (r && r.statusCode >= 200 && r.statusCode < 300) return { ok: true, code: r.statusCode };
  return { ok: false, code: r ? r.statusCode : 0 };
}

/** 带 sha 覆盖更新。prev 可传 readJson 结果省一次 GET */
function updateJson(cfg, path, obj, prev, message) {
  var url = apiBase(cfg) + "/contents/" + path;
  var cur = prev;
  if (!cur) {
    try { cur = readJson(cfg, path); } catch (e) { /* 拿不到就按创建走 */ }
  }
  var body = {
    message: message || ("chore: update " + path + " [skip ci]"),
    content: base64(JSON.stringify(obj)),
    branch: cfg.branch || "main"
  };
  // contents API 的 GET 返回的是 metadata，sha 在顶层；若走 raw 读则拿不到，退回 GET metadata
  if (cur && cur.sha) body.sha = cur.sha;
  else {
    try {
      var meta = JSON.parse(httpText(url + "?ref=" + (cfg.branch || "main"), cfg, "GET", null, false));
      if (meta && meta.sha) body.sha = meta.sha;
    } catch (e) { /* 忽略 */ }
  }
  var r = http.put(url, JSON.stringify(body), { headers: headers(cfg, false), timeout: 20000 });
  if (r && r.statusCode >= 200 && r.statusCode < 300) return { ok: true, code: r.statusCode };
  return { ok: false, code: r ? r.statusCode : 0 };
}

/** 可选控制文件：STOP / cancel / module 清单，不存在返回 null */
function optionalJson(cfg, sha, path) {
  try { return JSON.parse(fetchRaw(cfg, sha, path)); }
  catch (e) { return null; }
}

module.exports = {
  apiBase: apiBase, apiUrl: apiUrl, atomUrl: atomUrl,
  contentsUrl: contentsUrl, rawUrl: rawUrl,
  headers: headers, httpText: httpText,
  latest: latest, latestFromApi: latestFromApi, latestFromAtom: latestFromAtom,
  fetchRaw: fetchRaw, putFile: putFile, base64: base64,
  readJson: readJson, tryCreate: tryCreate, updateJson: updateJson,
  optionalJson: optionalJson
};
