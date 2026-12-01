#!/usr/bin/env python3
"""read_shot.py — 读回手机截图并解码落盘。

手机把 JPEG 以 base64 写进 shots/<task_id>.json，本工具从私有中继仓取回、
解出图片存到 /data/workspace/shots/，我就能直接看。

用法:
    python3 tools/read_shot.py                 # 列出所有 shot
    python3 tools/read_shot.py relay-shot-001 # 取指定一张并落盘
"""
import base64
import json
import os
import sys
import urllib.error
import urllib.request

ENV = "/data/workspace/.cyberhand/local.env"
OWNER = "zjh1934"
REPO = "cyber-hand-scripts"
OUT = "/data/workspace/shots"


def token():
    for line in open(ENV, encoding="utf-8"):
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            if k.strip() == "GH_TOKEN":
                return v.strip()
    raise SystemExit("no GH_TOKEN in " + ENV)


def api(path, t):
    hdr = {"Authorization": "Bearer " + t,
           "Accept": "application/vnd.github+json",
           "X-GitHub-Api-Version": "2022-11-28",
           "User-Agent": "cyber-hand/1.3"}
    r = urllib.request.urlopen(urllib.request.Request(
        "https://api.github.com" + path, headers=hdr), timeout=25)
    return json.load(r)


def main():
    t = token()
    tid = sys.argv[1] if len(sys.argv) > 1 else None
    if tid:
        files = [{"name": tid + ".json", "path": "shots/" + tid + ".json"}]
    else:
        try:
            files = api(f"/repos/{OWNER}/{REPO}/contents/shots?ref=main", t)
        except urllib.error.HTTPError as e:
            print("shots/ 目录还不存在（手机还没回传）:", e.code)
            return 0
        if isinstance(files, dict):
            files = [files]

    os.makedirs(OUT, exist_ok=True)
    found = 0
    for f in files:
        name = f["name"]
        if not name.endswith(".json"):
            continue
        d = api(f"/repos/{OWNER}/{REPO}/contents/{f['path']}?ref=main", t)
        doc = json.loads(base64.b64decode(d["content"]).decode("utf-8"))
        print(f"\n--- {name} ---")
        print("  task_id :", doc.get("task_id"))
        print("  at      :", doc.get("at"))
        print("  ok      :", doc.get("ok"))
        print("  size    :", doc.get("width"), "x", doc.get("height"),
              "| base64 chars:", doc.get("chars"))
        print("  device  :", doc.get("device") or "?")
        if not doc.get("ok"):
            print("  error   :", doc.get("error"))
            print("  stack   :", (doc.get("stack") or "")[:500])
            continue
        data = doc.get("data")
        if not data:
            print("  (没有 data 字段)")
            continue
        p = os.path.join(OUT, name[:-5] + ".jpg")
        open(p, "wb").write(base64.b64decode(data))
        print("  -> 落盘:", p, os.path.getsize(p), "bytes")
        found += 1
    print(f"\n共解码 {found} 张。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
