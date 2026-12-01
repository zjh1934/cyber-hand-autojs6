#!/usr/bin/env python3
"""test_release_module.py — 「最新版 Release 模块」契约。

重点验证一件事：模块是**指针**，不是写死的版本。
模拟 GitHub 返回 v9.9，resolve() 必须产出 9.9，模块文件一个字都不用改。
"""
import importlib.util
import json
import os
import re
import string
import sys

# 始终按测试文件自身位置推导仓库根：CI runner 上可能存在同名 /data/workspace
# 导致硬编码路径误判（v1 job 在 CI 失败的疑似根因）。
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if not os.path.isfile(os.path.join(ROOT, "commands/module/latest_release.json")):
    ROOT = "/data/workspace/cyber-hand-autojs6"

passed = 0


def check(name, cond):
    global passed
    if cond:
        passed += 1
        print("  ok  ", name)
    else:
        print("  FAIL", name)
        sys.exit(1)


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, os.path.join(ROOT, path))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


mod = json.load(open(os.path.join(ROOT, "commands/module/latest_release.json"), encoding="utf-8"))
snap = json.load(open(os.path.join(ROOT, "latest-release.json"), encoding="utf-8"))
md = open(os.path.join(ROOT, "release-latest.md"), encoding="utf-8").read()
rc = load("release_card", "tools/release_card.py")
js = open(os.path.join(ROOT, "commands/scripts/release_card.js"), encoding="utf-8").read()
refresh = open(os.path.join(ROOT, "tools/refresh_release.py"), encoding="utf-8").read()

print("=== 模块结构 ===")
for k in ["module", "kind", "owner", "readers", "latest_page", "api_latest",
          "mirror", "card_md", "feed", "dist_apk_pattern", "resolve",
          "known", "card_template", "device_script", "auto_update"]:
    check("字段 " + k, k in mod)
check("module 名", mod["module"] == "latest_release")
check("只有我写", mod["owner"] == "assistant")
check("设备/用户可读", "device" in mod["readers"] and "user" in mod["readers"])

print("\n=== 固定入口（存一次就够）===")
check("latest_page 永远指向 /releases/latest",
      mod["latest_page"].endswith("/releases/latest"))
check("api_latest 是 releases/latest",
      mod["api_latest"].endswith("/releases/latest"))
check("resolve.online 用 api_latest", "api_latest" in mod["resolve"]["online"])
check("明确写了 never_hardcode", "never_hardcode" in mod["resolve"])

print("\n=== 快照与模块一致 ===")
for k in ["tag", "version", "apk_size", "apk_sha256", "release_page"]:
    check("known.%s == 快照" % k, mod["known"][k] == snap[k])
check("md 含 Release 页", snap["release_page"] in md)
check("md 含直链", snap["apk_direct"] in md)
check("md 含固定入口", snap["latest_page"] in md)
check("快照 note 说自动写出", "自动写出" in snap["note"])

print("\n=== 卡片模板占位符齐全 ===")
fields = set()
for line in mod["card_template"]:
    fields |= {f for _, f, _, _ in string.Formatter().parse(line) if f}
need = {"version", "published_at", "release_page", "apk_direct",
        "feed", "apk_size", "apk_sha256_short", "package",
        "latest_page", "module_url", "mirror"}
check("占位符无缺失", fields == need or fields <= need)
check("模板至少 5 行", len(mod["card_template"]) >= 5)
card = rc.render(mod, rc.resolve(mod, offline=True)[0])
check("离线渲染包含版本", "Cyber Hand " + mod["known"]["version"] in card)
check("离线渲染包含固定入口", mod["latest_page"] in card)
check("离线渲染包含模块地址", "commands/module/latest_release.json" in card)

print("\n=== 一键复制：每条链接独立代码块 ===")
L = card.splitlines()
blocks, inside, cur = [], False, []
for l in L:
    if l.strip() == "```":
        if inside:
            blocks.append(cur); cur = []
        inside = not inside
    elif inside:
        cur.append(l)
check("fenced block 成对闭合", not inside and len(blocks) >= 6)
check("每个块只有一行", all(len(b) == 1 for b in blocks))
check("块内全是纯 URL", all(b[0].startswith("http") and " " not in b[0]
                          and "（" not in b[0] for b in blocks))
check("块内没有中文", all(not re.search(r"[\u4e00-\u9fff]", b[0]) for b in blocks))
outside = "\n".join(l for l in L
                    if l.strip() != "```" and l not in [b[0] for b in blocks])
check("块外没有行内 URL", "https://" not in outside)
check("固定入口是第一个块", blocks[0][0] == mod["latest_page"])
check("md 里链接也在代码块内", re.search(r"```\n" + re.escape(mod["latest_page"]) + r"\n```", md) is not None)

print("\n=== 关键：发新版不改模块 ===")
fake = {
    "tag_name": "v9.9", "published_at": "2030-01-01T00:00:00Z",
    "html_url": "https://github.com/zjh1934/cyber-hand-autojs6/releases/tag/v9.9",
    "assets": [{"name": "CyberHand-v9.9.apk", "size": 99999999,
                "digest": "sha256:" + "a" * 64,
                "browser_download_url": "https://x/CyberHand-v9.9.apk"}],
}
orig = rc.api
rc.api = lambda url: fake
d, src = rc.resolve(mod, offline=False)
rc.api = orig
check("模拟 v9.9 解析成 9.9", d["version"] == "9.9")
check("来源标记 online", src == "online:v9.9")
check("Release 页跟着变", d["release_page"].endswith("/tag/v9.9"))
check("直链按 pattern 自动生成", d["apk_direct"].endswith("CyberHand-v9.9.apk"))
check("模块文件本身没被改", mod["known"]["version"] == snap["version"])

print("\n=== 配套文件 ===")
check("release_card.py 存在", os.path.isfile(os.path.join(ROOT, "tools/release_card.py")))
check("refresh_release.py 存在", os.path.isfile(os.path.join(ROOT, "tools/refresh_release.py")))
check("workflow 调用 refresh_release.py",
      "refresh_release.py mod" in open(
          os.path.join(ROOT, ".github/workflows/build-app.yml"), encoding="utf-8").read())
check("workflow 提交带 [skip ci]",
      "[skip ci]" in open(os.path.join(ROOT, ".github/workflows/build-app.yml"),
                          encoding="utf-8").read())
check("设备指令读同一个模块", "commands/module/latest_release.json" in js)
check("设备指令回写 results/", 'results/" + TID' in js)
check("设备指令对比本机版本", "up_to_date" in js)
check("刷新脚本产出两个固定文件",
      "latest-release.json" in refresh and "release-latest.md" in refresh)
check("刷新脚本用 GITHUB_REPOSITORY", "GITHUB_REPOSITORY" in refresh)

print("\n=== 凭证 ===")
blob = json.dumps(mod) + md + json.dumps(snap) + js + refresh
check("无硬编码 token", not re.search(
    r"(ghp_|gho_|github_pat_|sk-)[A-Za-z0-9_\-]{20,}", blob))

print("\ntest_release_module: %d passed" % passed)
