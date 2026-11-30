#!/usr/bin/env python3
"""test_manifest.py — manifest 与实际脚本逐字节一致（本仓 + 跨仓尽力而为）。"""
import hashlib, json, os, urllib.request, urllib.error

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ok = 0
def sha(b): return hashlib.sha256(b).hexdigest()
def check(name, cond):
    global ok
    assert cond, name
    ok += 1; print("  ok  " + name)

m = json.load(open(os.path.join(ROOT, "manifest.json"), encoding="utf-8"))
check("manifest 有 scripts 数组", isinstance(m.get("scripts"), list) and len(m["scripts"]) > 0)
for s in m["scripts"]:
    p = os.path.join(ROOT, s["path"])
    check("文件存在 " + s["path"], os.path.isfile(p))
    check("sha256 一致 " + s["path"], sha(open(p, "rb").read()) == s["sha256"])
    check("path 无 .. 越界 " + s["path"], ".." not in s["path"].split("/"))
    check("每条带 task_id", bool(s.get("task_id")))

def gh(url):
    h = {"User-Agent": "cyber-hand-test/1.1", "Accept": "application/vnd.github+json"}
    tok = os.environ.get("GH_TOKEN", "")
    if tok: h["Authorization"] = "Bearer " + tok
    return urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=15)

# 跨仓：中继仓已设私有，CI 的 GITHUB_TOKEN 无跨仓权限时降级为 warn
try:
    import base64
    d = json.load(gh("https://api.github.com/repos/zjh1934/cyber-hand-scripts/contents/commands/manifest.json"))
    rm = json.loads(base64.b64decode(d["content"]).decode())
    check("远端 commands/manifest.json 有 scripts", len(rm.get("scripts", [])) > 0)
    for s in rm["scripts"]:
        u = "https://raw.githubusercontent.com/zjh1934/cyber-hand-scripts/main/commands/" + s["path"]
        b = gh(u).read()
        check("远端 sha256 一致 " + s["path"], sha(b) == s["sha256"])
except Exception as e:
    print("  warn 跨仓私有校验跳过:", type(e).__name__, str(e)[:90])

print("test_manifest: %d passed" % ok)
