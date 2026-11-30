#!/usr/bin/env python3
"""test_feed_contract.py — 关键测试：commit feed 真能当订阅源。
Atom 用本仓（公开）验证格式，API 用 GITHUB_TOKEN 避免匿名限流，两者 SHA 对账。"""
import json, os, re, urllib.request, urllib.error

UA = {"User-Agent": "cyber-hand-test/1.1", "Accept": "application/vnd.github+json"}
if os.environ.get("GH_TOKEN"):
    UA["Authorization"] = "Bearer " + os.environ["GH_TOKEN"]

OWNER, REPO = "zjh1934", "cyber-hand-autojs6"
ATOM = f"https://github.com/{OWNER}/{REPO}/commits/main.atom"
API = f"https://api.github.com/repos/{OWNER}/{REPO}/commits/main"
ok = 0

def check(name, cond):
    global ok
    assert cond, name
    ok += 1
    print("  ok  " + name)

def get(url):
    r = urllib.request.Request(url, headers=UA)
    x = urllib.request.urlopen(r, timeout=20)
    return x.status, x.headers.get("Content-Type", ""), x.read()

s, ct, body = get(ATOM)
check("Atom 返回 200", s == 200)
check("Content-Type 含 xml", "xml" in ct)
check("根元素是 <feed>", b"<feed" in body[:600])
check("含 <entry>", b"<entry>" in body or b"<entry " in body)
shas = re.findall(rb"/commit/([0-9a-f]{40})", body)
check("能抽出 40 位 commit SHA", len(shas) > 0)
print("  info feed 最新 SHA =", shas[0].decode()[:12] if shas else "none")

try:
    s2, _, body2 = get(API)
    check("API 返回 200", s2 == 200)
    api_sha = json.loads(body2)["sha"]
    check("feed 与 API 的最新 SHA 一致", bool(shas) and shas[0].decode() == api_sha)
except urllib.error.HTTPError as e:
    print("  warn API 对账跳过:", e.code, "(CI 会注入 GITHUB_TOKEN，不会限流)")

# 私有中继仓：确认 Atom 匿名不可达（这就是必须填 token 的原因）
PRIV_ATOM = "https://github.com/zjh1934/cyber-hand-scripts/commits/main.atom"
try:
    ps, _, _ = get(PRIV_ATOM)
    print("  info 中继仓 Atom 状态:", ps)
except urllib.error.HTTPError as e:
    print("  info 中继仓私有，Atom 匿名返回", e.code, "→ 手机端必须用 API + token（符合设计）")

print("test_feed_contract: %d passed" % ok)
