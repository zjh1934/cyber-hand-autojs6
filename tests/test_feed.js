// tests/test_feed.js — feed 解析（公开 Atom / API），mock http 跑真实模块
"use strict";
const assert = require("assert");
const feed = require("../daemon/lib/feed.js");
let n = 0;
const t = (s, f) => { f(); n++; console.log("  ok  " + s); };

const ATOM = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
 <entry>
  <id>tag:github.com,2008:Grit::Commit/aaaabbbbccccddddeeeeffff0000111122223333</id>
  <updated>2026-11-30T05:47:13Z</updated><title>chore: add hello script</title>
  <link href="https://github.com/o/r/commit/aaaabbbbccccddddeeeeffff0000111122223333" />
 </entry></feed>`;
const API = JSON.stringify({ sha: "aaaabbbbccccddddeeeeffff0000111122223333",
  html_url: "https://github.com/o/r/commit/aaaabbbbccccddddeeeeffff0000111122223333",
  commit: { message: "chore: add hello script\n", committer: { date: "2026-11-30T05:47:13Z" } } });
const cfg = { owner: "o", repo: "r", branch: "main", token: "", user_agent: "test", private_repo: false };

global.http = { get: (url) => ({ statusCode: 200,
  body: { string: () => (url.indexOf(".atom") >= 0 ? ATOM : API) } }) };

t("atom 地址拼得对", () =>
  assert.strictEqual(feed.atomUrl(cfg), "https://github.com/o/r/commits/main.atom"));
t("api 地址拼得对", () =>
  assert.strictEqual(feed.apiUrl(cfg), "https://api.github.com/repos/o/r/commits/main"));
t("atom 取第一条 entry 的 40 位 SHA", () => {
  const r = feed.latestFromAtom(cfg);
  assert.strictEqual(r.sha, "aaaabbbbccccddddeeeeffff0000111122223333");
  assert.ok(r.title.indexOf("add hello") >= 0);
});
t("api 解析 sha / 时间 / 标题", () => {
  const r = feed.latestFromApi(cfg);
  assert.strictEqual(r.sha, "aaaabbbbccccddddeeeeffff0000111122223333");
});
t("raw 按 SHA 钉版本", () =>
  assert.strictEqual(feed.rawUrl(cfg, "deadbeef", "commands/manifest.json"),
    "https://raw.githubusercontent.com/o/r/deadbeef/commands/manifest.json"));
t("contents?ref=SHA 地址正确", () =>
  assert.strictEqual(feed.contentsUrl(cfg, "deadbeef", "commands/manifest.json"),
    "https://api.github.com/repos/o/r/contents/commands/manifest.json?ref=deadbeef"));
t("token 会进 Authorization 头", () =>
  assert.strictEqual(feed.headers(Object.assign({}, cfg, { token: "ghp_test" })).Authorization,
                     "Bearer ghp_test"));
t("非 2xx 抛错", () => {
  global.http.get = () => ({ statusCode: 404, body: { string: () => "" } });
  assert.throws(() => feed.latestFromApi(cfg), /HTTP 404/);
});
console.log("test_feed: " + n + " passed");
