// daemon/lib/feed.js — 把仓库 commit feed 当订阅源
// 两种取法：api 模式走 GitHub JSON 接口；atom 模式解析 commits/<branch>.atom。
// Rhino 兼容语法，不依赖 Node 特性。

"use strict";

function apiUrl(cfg) {
  return "https://api.github.com/repos/" + cfg.owner + "/" + cfg.repo + "/commits/" + cfg.branch;
}

function atomUrl(cfg) {
  return "https://github.com/" + cfg.owner + "/" + cfg.repo + "/commits/" + cfg.branch + ".atom";
}

function headers(cfg) {
  var h = { "Accept": "application/vnd.github+json", "User-Agent": cfg.user_agent || "cyber-hand-autojs6/1.0" };
  if (cfg.token) h["Authorization"] = "Bearer " + cfg.token;
  return h;
}

function httpText(url, cfg, method, body) {
  var opt = { headers: headers(cfg), timeout: 15000 };
  var r = method === "PUT" ? http.put(url, body, opt) : http.get(url, opt);
  if (!r || r.statusCode < 200 || r.statusCode >= 300) {
    throw new Error("HTTP " + (r ? r.statusCode : "no response") + " @ " + url);
  }
  return r.body.string();
}

/** 返回 { sha, url, date, title }，取最新一条 */
function latestFromApi(cfg) {
  var d = JSON.parse(httpText(apiUrl(cfg), cfg));
  return { sha: d.sha, url: d.html_url, date: (d.commit && d.commit.committer && d.commit.committer.date) || "", title: (d.commit && d.commit.message) || "" };
}

/** Atom 解析：抽 <entry> 里的 commit SHA，取第一条 */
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
    sha: m[1],
    url: u ? u[1] : "",
    date: d ? d[1] : "",
    title: t ? t[1].replace(/\s+/g, " ").trim() : ""
  };
}

function latest(cfg) {
  return cfg.feed_mode === "atom" ? latestFromAtom(cfg) : latestFromApi(cfg);
}

function rawUrl(cfg, sha, path) {
  return "https://raw.githubusercontent.com/" + cfg.owner + "/" + cfg.repo + "/" + sha + "/" + path;
}

function fetchRaw(cfg, sha, path) {
  return httpText(rawUrl(cfg, sha, path), cfg);
}

module.exports = {
  latest: latest,
  latestFromApi: latestFromApi,
  latestFromAtom: latestFromAtom,
  fetchRaw: fetchRaw,
  rawUrl: rawUrl,
  atomUrl: atomUrl,
  apiUrl: apiUrl,
  httpText: httpText,
  headers: headers
};
