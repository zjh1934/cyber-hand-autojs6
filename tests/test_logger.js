// tests/test_logger.js — 日志格式契约：导出的 markdown 必须带齐我查 bug 要的字段
"use strict";
const assert = require("assert");
const logmod = require("../daemon/lib/logger.js");

let pass = 0;
function t(name, fn) { fn(); pass++; console.log("  ok  " + name); }

function mockFiles() {
  const store = {};
  return {
    _store: store,
    path: p => "/virtual/" + p,
    exists: () => true,
    mkdir: () => {},
    write: (p, s) => { store[p] = s; },
    read: p => store[p] || ""
  };
}

t("OK 记录：字段齐全", () => {
  const f = mockFiles();
  const l = new logmod.Logger({ logs_dir: "logs", module_version: "1.0" }, f);
  const r = l.begin({ path: "scripts/a.js", sha256: "h1" }, "abc123");
  l.start(r); l.out(r, "step one"); l.out(r, "step two"); l.end(r, null);
  const md = l.flush();
  assert.ok(md.indexOf("## OK scripts/a.js") >= 0);
  assert.ok(md.indexOf("`h1`") >= 0);
  assert.ok(md.indexOf("`abc123`") >= 0);
  assert.ok(md.indexOf("step one") >= 0);
  assert.ok(md.indexOf("耗时") >= 0);
  assert.ok(md.indexOf("模块 v1.0") >= 0);
  const j = JSON.parse(f._store["/virtual/logs/last-run.json"]);
  assert.strictEqual(j.total, 1);
  assert.strictEqual(j.failed, 0);
  assert.strictEqual(j.records[0].ok, true);
});

t("FAIL 记录：异常单独成块，failed 计数 +1", () => {
  const f = mockFiles();
  const l = new logmod.Logger({ logs_dir: "logs" }, f);
  const r = l.begin({ path: "scripts/b.js", sha256: "h2" }, "def456");
  l.start(r); l.end(r, new Error("Unresolved reference: ScriptRunner"));
  const md = l.flush();
  assert.ok(md.indexOf("## FAIL scripts/b.js") >= 0);
  assert.ok(md.indexOf("**异常**") >= 0);
  assert.ok(md.indexOf("Unresolved reference") >= 0);
  const j = JSON.parse(f._store["/virtual/logs/last-run.json"]);
  assert.strictEqual(j.failed, 1);
  assert.strictEqual(j.records[0].error, "Unresolved reference: ScriptRunner");
});

t("多次执行按天汇总，flush 后清空可复用", () => {
  const f = mockFiles();
  const l = new logmod.Logger({ logs_dir: "logs" }, f);
  for (const p of ["a.js", "b.js"]) {
    const r = l.begin({ path: p, sha256: "x" }, "c");
    l.start(r); l.end(r, null);
  }
  const md = l.flush();
  assert.strictEqual((md.match(/## OK/g) || []).length, 2);
  l.records = [];
  assert.strictEqual(l.flush().indexOf("共 0 次执行") >= 0, true);
});

console.log("test_logger: " + pass + " passed");
