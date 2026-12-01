#!/usr/bin/env python3
"""release_card.py — 我（元宝）随时把「最新版 Release 页」发给你。

事实源只有一个：私有中转仓 commands/module/latest_release.json（模块）。
模块里存的是**指针**，不是写死的版本 —— 每次运行都实时打 api_latest，
所以任何时候跑都是最新版，发新版不用改任何文件。

用法:
    python3 tools/release_card.py                 # 生成卡片，直接打印（我贴给你）
    python3 tools/release_card.py --json         # 附完整机器可读 JSON
    python3 tools/release_card.py --publish      # 另外写进私有仓 assistant/cards/latest_release.md
    python3 tools/release_card.py --sync         # 把最新快照回写模块的 known 字段
    python3 tools/release_card.py --offline      # 不联网，只用模块里的 known 快照
"""
import base64
import json
import os
import sys
import urllib.error
import urllib.request

OWNER, PUB = "zjh1934", "cyber-hand-autojs6"
RELAY = "cyber-hand-scripts"
MODULE = "commands/module/latest_release.json"
CARD = "assistant/cards/latest_release.md"
ENV = "/data/workspace/.cyberhand/local.env"


def token():
    t = os.environ.get("GH_TOKEN", "")
    if t:
        return t
    if os.path.isfile(ENV):
        for line in open(ENV, encoding="utf-8"):
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                if k.strip() == "GH_TOKEN":
                    return v.strip()
    return ""   # 公开信息匿名也能读；CI 里 import 不会炸


T = token()
H = {"Authorization": "Bearer " + T,
     "Accept": "application/vnd.github+json",
     "X-GitHub-Api-Version": "2022-11-28",
     "User-Agent": "cyber-hand-release-card/1.0"}


def api(url):
    return json.load(urllib.request.urlopen(
        urllib.request.Request(url, headers=H), timeout=25))


def contents(repo, path, ref="main"):
    u = f"https://api.github.com/repos/{OWNER}/{repo}/contents/{path}?ref={ref}"
    d = api(u)
    return json.loads(base64.b64decode(d["content"]).decode("utf-8", "replace")) \
        if "content" in d else None


def put(repo, path, text, msg):
    u = f"https://api.github.com/repos/{OWNER}/{repo}/contents/{path}"
    body = {"message": msg + " [skip ci]", "branch": "main",
            "content": base64.b64encode(text.encode("utf-8")).decode()}
    try:
        cur = api(u + "?ref=main")
        if cur.get("sha"):
            body["sha"] = cur["sha"]
    except urllib.error.HTTPError:
        pass
    hdr = dict(H)
    hdr["Content-Type"] = "application/json"
    r = urllib.request.Request(u, data=json.dumps(body).encode(),
                               method="PUT", headers=hdr)
    return urllib.request.urlopen(r, timeout=30).status


def resolve(mod, offline=False):
    """实时解析最新版；失败退回模块里的 known。"""
    known = dict(mod["known"])
    if offline:
        return known, "offline-known"
    try:
        rel = api(mod["api_latest"])
        assets = [a for a in rel.get("assets", []) if a["name"].endswith(".apk")]
        a = assets[0] if assets else {}
        version = rel["tag_name"].lstrip("v")
        digest = (a.get("digest") or "").replace("sha256:", "")
        out = {
            "tag": rel["tag_name"], "version": version,
            "published_at": rel.get("published_at", ""),
            "release_page": rel.get("html_url", ""),
            "apk_name": a.get("name", ""),
            "apk_size": a.get("size", 0),
            "apk_sha256": digest or known.get("apk_sha256", ""),
            "apk_download": a.get("browser_download_url", ""),
            "apk_direct": mod["dist_apk_pattern"].format(version=version),
            "package": known.get("package", "com.cyberhand.assistant"),
            "signing": known.get("signing", ""),
            "abi": known.get("abi", []),
            "base": known.get("base", ""),
        }
        return out, "online:" + rel["tag_name"]
    except Exception as e:
        print("  （在线解析失败，退回 known：%s）" % str(e)[:90])
        return known, "fallback-known"


def render(mod, d):
    v = {
        "version": d["version"], "published_at": d["published_at"][:16].replace("T", " "),
        "release_page": d["release_page"], "apk_direct": d["apk_direct"],
        "feed": mod["feed"], "apk_size": f"{d['apk_size']:,}",
        "apk_sha256_short": d["apk_sha256"][:16] + "…",
        "package": d["package"],
        "latest_page": mod["latest_page"],
        "module_url": "https://github.com/" + OWNER + "/" + RELAY + "/blob/main/" + MODULE,
        "mirror": mod["mirror"],
    }
    # 链接一律由 card_template 里的独立 fenced code block 承载；
    # 这里不再追加任何行内 URL，否则手机端复制会带上中文。
    return "\n".join(s.format(**v) for s in mod["card_template"])


def main():
    args = sys.argv[1:]
    offline = "--offline" in args
    mod = contents(RELAY, MODULE)
    if not mod:
        raise SystemExit("读不到模块 " + MODULE)

    d, source = resolve(mod, offline)
    card = render(mod, d)
    print("\n" + card + "\n")
    print("解析来源：" + source)

    if "--json" in args:
        print("\n=== JSON ===")
        print(json.dumps({"source": source, "module": MODULE, "latest": d},
                         ensure_ascii=False, indent=2))

    if "--publish" in args:
        body = ("# 最新版 Release（模块自动生成的卡片）\n\n"
                "> 由 `tools/release_card.py --publish` 写出，事实源："
                "`commands/module/latest_release.json`。\n\n" + card
                + "\n\n生成时间见 commit；解析来源：" + source + "\n")
        print("publish ->", put(RELAY, CARD, body, "card: latest release"))

    if "--sync" in args:
        mod["known"] = {k: d.get(k, mod["known"].get(k))
                        for k in mod["known"]}
        txt = json.dumps(mod, ensure_ascii=False, indent=2) + "\n"
        print("sync module ->", put(RELAY, MODULE, txt, "module: sync known to " + d["tag"]))


if __name__ == "__main__":
    main()
