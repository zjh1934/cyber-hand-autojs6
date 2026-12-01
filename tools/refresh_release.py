#!/usr/bin/env python3
"""refresh_release.py — 发版后刷新「最新版 Release」两个固定文件。

本地能直接跑（真验证），CI 里由 build-app 调用同一份代码，不复制粘贴。

用法:
    GITHUB_REPOSITORY=zjh1934/cyber-hand-autojs6 GH_TOKEN=xxx \
        python3 tools/refresh_release.py <输出目录>

产出（路径永远不变，任何时候读都是最新版）:
    latest-release.json   机器可读快照
    release-latest.md     给人看的卡片
"""
import json
import os
import sys
import time
import urllib.request

OUT = sys.argv[1] if len(sys.argv) > 1 else "."
REPO = os.environ.get("GITHUB_REPOSITORY", "zjh1934/cyber-hand-autojs6")
TOK = os.environ.get("GH_TOKEN", "")
H = {"Authorization": "Bearer " + TOK,
     "Accept": "application/vnd.github+json",
     "X-GitHub-Api-Version": "2022-11-28",
     "User-Agent": "cyber-hand-release-card/1.0"}


def latest():
    url = "https://api.github.com/repos/%s/releases/latest" % REPO
    last = None
    for _ in range(8):
        try:
            d = json.load(urllib.request.urlopen(
                urllib.request.Request(url, headers=H), timeout=20))
            if d.get("assets"):
                return d
            last = "Release 已建但资产还没挂上"
        except Exception as e:
            last = str(e)[:100]
        time.sleep(8)
    raise SystemExit("拿不到最新 Release: " + str(last))


def main():
    rel = latest()
    assets = [a for a in rel["assets"] if a["name"].endswith(".apk")]
    a = assets[0] if assets else {}
    v = rel["tag_name"].lstrip("v")
    owner, name = REPO.split("/")

    d = {
        "module": "latest_release", "kind": "release_card_snapshot", "version": 1,
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "tag": rel["tag_name"], "version": v,
        "published_at": rel["published_at"],
        "release_page": rel["html_url"],
        "latest_page": "https://github.com/%s/%s/releases/latest" % (owner, name),
        "apk_name": a.get("name", ""), "apk_size": a.get("size", 0),
        "apk_sha256": (a.get("digest") or "").replace("sha256:", ""),
        "apk_download": a.get("browser_download_url", ""),
        "apk_direct": "https://raw.githubusercontent.com/%s/%s/dist/CyberHand-v%s.apk"
                      % (owner, name, v),
        "feed": "https://cdn.jsdelivr.net/gh/%s/%s@main/feed-v9.json" % (owner, name),
        "package": "com.cyberhand.assistant",
        "signing": "cyberhand.jks（仓内固定，覆盖安装不卸载）",
        "source_module": "https://github.com/%s/cyber-hand-scripts/blob/main/commands/module/latest_release.json" % owner,
        "note": "由 build-app 发版后自动写出；路径固定，永远指向最新版。"
    }
    fp = os.path.join(OUT, "latest-release.json")
    open(fp, "w", encoding="utf-8").write(
        json.dumps(d, ensure_ascii=False, indent=2) + "\n")

    md = """# 最新版 Release（自动生成，别手改）

> 由 `build-app` 发版后自动写出。事实源：`commands/module/latest_release.json`（私有中转仓模块）。
> **链接一律单独成块，块内只有纯 URL，方便一键复制。**

## Cyber Hand {version}

{size} B · sha256 `{sha}` · 包名 `{pkg}` · {signing} · universal 四架构 · 发布于 {pub}

固定入口（存这一条就够，永远指向最新）
```
{latest_page}
```

Release 页
```
{release_page}
```

APK 直链
```
{apk_direct}
```

Release 下载
```
{apk_download}
```

订阅
```
{feed}
```

覆盖装即可，不用卸载（签名固定）。
""".format(latest_page=d["latest_page"], version=v,
           release_page=d["release_page"], apk_direct=d["apk_direct"],
           apk_download=d["apk_download"], feed=d["feed"],
           size=format(d["apk_size"], ","), sha=d["apk_sha256"],
           pkg=d["package"], signing=d["signing"],
           pub=d["published_at"][:19].replace("T", " "))
    open(os.path.join(OUT, "release-latest.md"), "w", encoding="utf-8").write(md)

    print("✅ 已刷新 -> %s / release-latest.md | %s (%s B)"
          % (fp, d["tag"], d["apk_size"]))
    print("   Release 页:", d["release_page"])
    return d


if __name__ == "__main__":
    main()
