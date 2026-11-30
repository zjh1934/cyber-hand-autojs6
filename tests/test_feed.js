// tests/test_feed.js — feed 订阅解析，mock http 后跑真实模块
"use strict";
const assert = require("assert");
const feed = require("../daemon/lib/feed.js");

let pass = 0;
function t(name, fn) { fn(); pass++; console.log("  ok  " + name); }

const ATOM = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
 <id>tag:github.com,2008:/zjh1934/cyber-hand-scripts/commits/main</id>
 <entry>
  <id>tag:github.com,2008:Grit::Commit/aaaabbbbccccddddeeeeffff0000111122223333</id>
  <updated>2026-11-30T05:47:13Z</updated>
  <title>chore: add hello script</title>
  <link type="text/html" href="https://github.com/zjh1934/cyber-hand-scripts/commit/aaaabbbbccccddddeeeeffff0000111122223333" />
 </entry>
 <entry>
  <id>tag:github.com,2008:Grit::Commit/9999999999999999999999999999999999999999</id>
  <title>older</title>
  <link href="https://github.com/zjh1934/cyber-hand-scripts/commit/9999999999999999999999999999999999999999" />
 </entry>
</feed>`;

const API = JSON.stringify({
  sha: "aaaabbbbccccddddeeeeffff0000111122223333",
  html_url: "https://github.com/o/r/commit/aaaabbbbccccddddeeeeffff0000111122223333",
  commit: { message: "chore: add hello script\n", committer: { date: "2026-11-30T05:47:13Z" } }
});

const cfg = { owner: "zjh1934", repo: "cyber-hand-scripts", branch: "main", token: "", user_agent: "test" };

global.http = {
  get: (url, opt) => ({ statusCode: 200, body: { string: () => (url.indexOf(".atom") >= 0 ? ATOM : API) } })
};

t("atom 地址拼得对", () => {
  assert.strictEqual(feed.atomUrl(cfg), "https://github.com/zjh1934/cyber-hand-scripts/commits/main.atom");
  assert.strictEqual(feed.apiUrl(cfg), "https://api.github.com/repos/zjh1934/cyber-hand-scripts/commits/main");
});

t("atom 模式：取第一条 entry 的 40 位 SHA", () => {
  const r = feed.latestFromAtom(cfg);
  assert.strictEqual(r.sha, "aaaabbbbccccddddeeeeffff0000111122223333");
  assert.ok(r.title.indexOf("add hello") >= 0);
  assert.strictEqual(r.date, "2026-11-30T05:47:13Z");
});

t("api 模式：解析 sha / 时间 / 标题", () => {
  const r = feed.latestFromApi(cfg);
  assert.strictEqual(r.sha, "aaaabbbbccccddddeeeeffff0000111122223333");
  assert.ok(r.title.indexOf("add hello") >= 0);
});

t("feed_mode 切换生效", () => {
  assert.strictEqual(feed.latest(Object.assign({}, cfg, { feed_mode: "atom" })).sha,
                     feed.latest(Object.assign({}, cfg, { feed_mode: "api" })).sha);
});

t("raw 按 SHA 钉版本（不按分支名）", () => {
  assert.strictEqual(feed.rawUrl(cfg, "deadbeef", "manifest.json"),
    "https://raw.githubusercontent.com/zjh1934/cyber-hand-scripts/deadbeef/manifest.json");
});

t("token 会进 Authorization 头", () => {
  assert.strictEqual(feed.headers(Object.assign({}, cfg, { token: "ghp_test" })).Authorization, "Bearer ghp_test");
  assert.strictEqual(feed.headers(cfg).Authorization, undefined);
});

t("非 2xx 抛错", () => {
  global.http.get = () => ({ statusCode: 404, body: { string: () => "" } });
  assert.throws(() => feed.latestFromApi(cfg), /HTTP 404/);
});

console.log("test_feed: " + pass + " passed");
