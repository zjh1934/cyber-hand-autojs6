#!/usr/bin/env python3
"""read_shot.py — 我（元宝）把设备回传的相册截图取回、解码落盘，然后直接看图。

设备把每张 JPEG 以 base64 写进 shots/<task_id>-N.json，
本工具从私有中继仓列出全部、解出图片存到 /data/workspace/shots/。

用法:
    python3 tools/read_shot.py                 # 列出全部
    python3 tools/read_shot.py --all          # 解码全部并落盘（默认）
    python3 tools/read_shot.py <task_id>      # 只取某个任务的那几张
    python3 tools/read_shot.py --list         # 只列不落盘
"""
import base64
import hashlib
import json
import os
import sys
import urllib.error
import urllib.request

ENV = "/data/workspace/.cyberhand/local.env"
OWNER, REPO, BRANCH = "zjh1934", "cyber-hand-scripts", "main"
OUT = "/data/workspace/shots"


def token():
    t = os.environ.get("GH_TOKEN", "")
    if t:
        return t
    for line in open(ENV, encoding="utf-8"):
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            if k.strip() == "GH_TOKEN":
                return v.strip()
    raise SystemExit("没有 GH_TOKEN")


def api(path, t):
    hdr = {"Authorization": "Bearer " + t,
           "Accept": "application/vnd.github+json",
           "X-GitHub-Api-Version": "2022-11-28",
           "User-Agent": "cyber-hand-reader/2.1"}
    return json.load(urllib.request.urlopen(
        urllib.request.Request("https://api.github.com" + path, headers=hdr), timeout=25))


def get_text(path, t):
    try:
        d = api(f"/repos/{OWNER}/{REPO}/contents/{path}?ref={BRANCH}", t)
        return base64.b64decode(d["content"]).decode("utf-8", "replace")
    except Exception:
        return ""


def main():
    t = token()
    args = sys.argv[1:]
    only_list = "--list" in args
    prefix = next((a for a in args if not a.startswith("--")), None)

    try:
        entries = api(f"/repos/{OWNER}/{REPO}/contents/shots?ref={BRANCH}", t)
        names = [x["name"] for x in entries if x.get("type") == "file"
                 and x["name"].endswith(".json")]
    except urllib.error.HTTPError as e:
        print("shots/ 读取失败:", e.code)
        return

    if prefix:
        names = [n for n in names if n.startswith(prefix)]
    names.sort()

    if not names:
        print("shots/ 暂无回传图片 —— 设备还没跑过取图指令")
        return

    print(f"shots/ 共 {len(names)} 张：")
    os.makedirs(OUT, exist_ok=True)
    saved = []
    for n in names:
        doc = json.loads(get_text("shots/" + n, t))
        data = doc.get("data", "")
        if not data:
            print("  ", n, "-> 无 data 字段，跳过")
            continue
        raw = base64.b64decode(data)
        digest = hashlib.sha256(data.encode()).hexdigest()
        ok = (not doc.get("sha256")) or digest == doc["sha256"]
        print("  ", n, "->", doc.get("width"), "x", doc.get("height"),
              "|", doc.get("bytes"), "B |", doc.get("source_path", "?"),
              "| sha256", "OK" if ok else "不符")
        if only_list:
            continue
        ext = ".jpg" if doc.get("mime") == "image/jpeg" else ".png"
        fp = os.path.join(OUT, n[:-5] + ext)
        with open(fp, "wb") as f:
            f.write(raw)
        saved.append(fp)
        print("      落盘:", fp, len(raw), "B")

    if saved:
        print(f"\n共落盘 {len(saved)} 张到 {OUT}/ —— 我接下来直接 read 这些路径看图。")


if __name__ == "__main__":
    main()
