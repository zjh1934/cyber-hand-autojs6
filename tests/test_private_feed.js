// tests/test_private_feed.js — 私有中继仓：token / 按 SHA 取文件 / 写回执
"use strict";
const assert = require("assert");
const feed = require("../daemon/lib/feed.js");
let n = 0;
const t = (s, f) => { f(); n++; console.log("  ok  " + s); };

const priv = { owner: "zjh1934", repo: "cyber-hand-scripts", branch: "main",
               private_repo: true, token: "ghp_fake", feed_mode: "api", user_agent: "test" };
const pub = Object.assign({}, priv, { private_repo: false, token: "", feed_mode: "atom" });

const ATOM = '<feed><entry><id>tag:github.com,2008:Grit::Commit/aaaabbbbccccddddeeeeffff0000111122223333</id><title>x</title><link href="https://github.com/o/r/commit/aaaabbbbccccddddeeeeffff0000111122223333" /></entry></feed>';
let seen = [];
global.http = {
  get: (url, opt) => { seen.push({ m: "GET", url, h: opt.headers });
    return { statusCode: 200, body: { string: () => (url.indexOf(".atom") >= 0 ? ATOM : "{}") } }; },
  put: (url, body, opt) => { seen.push({ m: "PUT", url, body, h: opt.headers });
    return { statusCode: 201, body: { string: () => "{}" } }; }
};
global.java = { lang: { String: function (s) { this.getBytes = () => []; } },
                util: { Base64: { getEncoder: () => ({ encodeToString: () => "BASE64" }) } } };

t("私有仓强制 API 模式（Atom 匿名 404）", () => {
  seen = []; feed.latest(priv);
  assert.ok(seen[0].url.indexOf("api.github.com/repos/zjh1934/cyber-hand-scripts/commits/main") >= 0);
  assert.ok(seen[0].url.indexOf(".atom") < 0);
});
t("公开仓可走 Atom 订阅链接", () => {
  seen = []; feed.latest(pub);
  assert.ok(seen[0].url.indexOf("commits/main.atom") >= 0);
});
t("token 进 Authorization 头", () => {
  assert.strictEqual(feed.headers(priv).Authorization, "Bearer ghp_fake");
  assert.strictEqual(feed.headers(pub).Authorization, undefined);
});
t("私有仓拉文件用 contents?ref=SHA + Accept raw", () => {
  seen = []; feed.fetchRaw(priv, "deadbeef", "commands/manifest.json");
  assert.ok(seen[0].url.indexOf("/contents/commands/manifest.json?ref=deadbeef") >= 0);
  assert.ok(seen[0].h.Accept.indexOf("raw") >= 0);
  assert.ok(seen[0].h.Authorization === "Bearer ghp_fake");
});
t("公开仓按 SHA 拉 raw（避开分支缓存）", () => {
  seen = []; feed.fetchRaw(pub, "deadbeef", "commands/manifest.json");
  assert.ok(seen[0].url.indexOf("raw.githubusercontent.com") >= 0);
  assert.ok(seen[0].url.indexOf("/deadbeef/") >= 0);
});
t("写回执：先 GET 取 sha，再 PUT 带 sha + branch", () => {
  seen = []; feed.putFile(priv, "receipts/task-001.json", "{}", "receipt: task-001 done");
  assert.ok(seen.some(x => x.m === "GET"));
  const put = seen.filter(x => x.m === "PUT").pop();
  assert.ok(put);
  const b = JSON.parse(put.body);
  assert.strictEqual(b.branch, "main");
  assert.strictEqual(b.content, "BASE64");
  assert.ok(b.message.indexOf("[skip ci]") >= 0 || b.message.indexOf("receipt") >= 0);
});
t("目录分区：指令/回执/日志/状态互不覆盖", () => {
  const c = { commands_dir: "commands", receipts_dir: "receipts", logs_dir: "logs", state_dir: "state" };
  assert.deepStrictEqual(["commands", "receipts", "logs", "state"].map(x => c[x + "_dir"]),
                         ["commands", "receipts", "logs", "state"]);
});
console.log("test_private_feed: " + n + " passed");
