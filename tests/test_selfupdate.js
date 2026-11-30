// tests/test_selfupdate.js — 模块自更新：只下载不热替换
"use strict";
const assert = require("assert");
const S = require("../daemon/lib/selfupdate.js");
let n = 0; const t = (s, f) => { f(); n++; console.log("  ok  " + s); };

t("版本号比较", () => {
  assert.strictEqual(S.versionGt("1.2", "1.1"), true);
  assert.strictEqual(S.versionGt("1.10", "1.9"), true);
  assert.strictEqual(S.versionGt("1.1", "1.1"), false);
  assert.strictEqual(S.versionGt("1.0", "1.2"), false);
});
t("无新版返回 null", () => {
  assert.strictEqual(S.plan({ version: "1.1", files: [] }, "1.1"), null);
  assert.strictEqual(S.plan(null, "1.1"), null);
});
t("有新版给出文件清单", () => {
  const p = S.plan({ version: "1.3", files: ["daemon.js", "lib/feed.js"] }, "1.2");
  assert.strictEqual(p.to, "1.3"); assert.deepStrictEqual(p.files.length, 2);
});

function mockFiles() {
  const s = {};
  return { _s: s, path: p => "/v/" + p, exists: p => !!s[p],
    read: p => s[p], write: (p, v) => { s[p] = v; }, mkdir: () => {} };
}
t("下载到 daemon.new/，写 update-pending.json，不碰 daemon/", () => {
  const f = mockFiles();
  const feed = { fetchRaw: (c, sha, path) => "CONTENT_OF_" + path };
  const p = S.plan({ version: "1.3", files: ["daemon.js", "lib/feed.js"] }, "1.2");
  const mk = S.apply({ selfupdate_dir: "daemon.new", state_dir: "state" }, f, feed, "sha1", p);
  assert.strictEqual(mk.downloaded.length, 2);
  assert.ok(f._s["/v/daemon.new/daemon.js"]);
  assert.ok(f._s["/v/state/update-pending.json"]);
  assert.ok(!Object.keys(f._s).some(k => k.indexOf("/daemon/") >= 0));
  assert.ok(mk.hint.indexOf("覆盖") >= 0);
  assert.ok(mk.hint.indexOf("setup.js") >= 0);
  assert.ok(mk.hint.indexOf("不会热替换") >= 0);
});
t("部分文件拉不到如实记 missing", () => {
  const f = mockFiles();
  const feed = { fetchRaw: (c, sha, path) => {
    if (path.indexOf("missing") >= 0) throw new Error("404");
    return "OK"; } };
  const mk = S.apply({ selfupdate_dir: "daemon.new", state_dir: "state" }, f, feed, "sha",
    { from: "1.2", to: "1.3", at: "t", files: ["ok.js", "missing.js"] });
  assert.deepStrictEqual(mk.downloaded, ["ok.js"]);
  assert.deepStrictEqual(mk.missing, ["missing.js"]);
});
t("pending 读得到", () => {
  const f = mockFiles();
  const feed = { fetchRaw: () => "X" };
  S.apply({ selfupdate_dir: "daemon.new", state_dir: "state" }, f, feed, "sha",
    { from: "1.2", to: "1.3", at: "t", files: ["a.js"] });
  assert.strictEqual(S.pending({ state_dir: "state" }, f).version, "1.3");
});
t("没更新时 pending 为 null", () => assert.strictEqual(S.pending({}, mockFiles()), null));
console.log("test_selfupdate: " + n + " passed");
