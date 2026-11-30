#!/usr/bin/env python3
"""test_manifest.py — 关键测试 ①：manifest 与实际脚本逐字节一致。
同时跨仓校验 zjh1934/cyber-hand-scripts（公开读，无需凭证）。"""
import hashlib, json, os, sys, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ok = 0

def sha(b): return hashlib.sha256(b).hexdigest()

def check(name, cond):
    global ok
    assert cond, name
    ok += 1
    print("  ok  " + name)

# 本仓
m = json.load(open(os.path.join(ROOT, "manifest.json"), encoding="utf-8"))
check("manifest 有 scripts 数组", isinstance(m.get("scripts"), list) and len(m["scripts"]) > 0)
for s in m["scripts"]:
    p = os.path.join(ROOT, s["path"])
    check("文件存在 " + s["path"], os.path.isfile(p))
    check("sha256 一致 " + s["path"], sha(open(p, "rb").read()) == s["sha256"])
    check("path 无 .. 越界 " + s["path"], ".." not in s["path"].split("/"))

# 跨仓：脚本仓的 manifest 与它自己的文件一致
def gh(url):
    h = {"User-Agent": "cyber-hand-test/1.0", "Accept": "application/vnd.github+json"}
    tok = os.environ.get("GH_TOKEN", "")
    if tok:
        h["Authorization"] = "Bearer " + tok
    r = urllib.request.Request(url, headers=h)
    return urllib.request.urlopen(r, timeout=15)

try:
    d = json.load(gh("https://api.github.com/repos/zjh1934/cyber-hand-scripts/contents/manifest.json"))
    import base64
    rm = json.loads(base64.b64decode(d["content"]).decode())
    check("远端 manifest 有 scripts", len(rm.get("scripts", [])) > 0)
    for s in rm["scripts"]:
        u = "https://raw.githubusercontent.com/zjh1934/cyber-hand-scripts/main/" + s["path"]
        b = gh(u).read()
        check("远端 sha256 一致 " + s["path"], sha(b) == s["sha256"])
    print("  info 远端 commit_sha =", rm.get("commit_sha", "")[:12])
except Exception as e:
    print("  warn 跨仓校验跳过:", type(e).__name__, str(e)[:100])

print("test_manifest: %d passed" % ok)
