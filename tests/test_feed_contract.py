#!/usr/bin/env python3
"""test_feed_contract.py — 关键测试 ②：commit feed 真的能当订阅源。
校验 Atom 可达、合法、抽得出 40 位 SHA，且与 GitHub API 的最新 SHA 一致。"""
import json, os, re, urllib.request

UA = {"User-Agent": "cyber-hand-test/1.0", "Accept": "application/vnd.github+json"}
if os.environ.get("GH_TOKEN"):
    UA["Authorization"] = "Bearer " + os.environ["GH_TOKEN"]
ATOM = "https://github.com/zjh1934/cyber-hand-scripts/commits/main.atom"
API = "https://api.github.com/repos/zjh1934/cyber-hand-scripts/commits/main"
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
check("Content-Type 是 atom+xml", "atom+xml" in ct or "xml" in ct)
check("根元素是 <feed>", b"<feed" in body[:600])
check("含 <entry>", b"<entry>" in body or b"<entry " in body)
shas = re.findall(rb"/commit/([0-9a-f]{40})", body)
check("能抽出 40 位 commit SHA", len(shas) > 0)
print("  info feed 最新 SHA =", shas[0].decode()[:12] if shas else "none")

s2, _, body2 = get(API)
check("API 返回 200", s2 == 200)
api_sha = json.loads(body2)["sha"]
check("feed 与 API 的最新 SHA 一致", shas and shas[0].decode() == api_sha)

# raw 按 SHA 钉版本：同一路径不同 SHA 内容可区分
print("test_feed_contract: %d passed" % ok)
