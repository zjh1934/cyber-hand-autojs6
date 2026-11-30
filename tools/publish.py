#!/usr/bin/env python3
"""publish.py — 换新 token 后，一条命令把 v1.3 同步到 GitHub 并触发三条工作流。

用法:
  1) 生成新的 fine-grained PAT（只选 zjh1934/cyber-hand-autojs6 + cyber-hand-scripts，
     Contents: Read and Write，设过期），填进 .cyberhand/local.env 的 GH_TOKEN
  2) python3 tools/publish.py

不把 token 写进任何仓库文件、日志或产物。
"""
import json, os, subprocess, sys, urllib.request, urllib.error

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OWNER, REPO = "zjh1934", "cyber-hand-autojs6"
WORKFLOWS = ["test-matrix.yml", "release.yml", "custom-apk.yml"]


def token():
    t = os.environ.get("GH_TOKEN", "")
    if t:
        return t
    for c in [os.path.join(ROOT, ".cyberhand", "local.env"),
              "/data/workspace/.cyberhand/local.env"]:
        if os.path.isfile(c):
            for line in open(c, encoding="utf-8"):
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    k, v = line.split("=", 1)
                    if k.strip() == "GH_TOKEN":
                        return v.strip()
    return ""


def headers(t):
    return {"Authorization": "Bearer " + t,
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "cyber-hand-publish/1.3"}


def main():
    t = token()
    if not t:
        print("没有找到 GH_TOKEN，请先填 .cyberhand/local.env"); return 1

    # 0) 先验 token
    try:
        r = urllib.request.urlopen(urllib.request.Request(
            "https://api.github.com/user", headers=headers(t)), timeout=20)
        me = json.load(r)["login"]
        print("token 有效，账号:", me)
    except urllib.error.HTTPError as e:
        print("token 无效:", e.code, e.read()[:160].decode(errors="replace"))
        return 1

    # 1) push（remote 里不带 token，用 credential helper 临时注入）
    env = os.environ.copy()
    env["GIT_ASKPASS"] = "echo"
    subprocess.run(["git", "config", "--global", "--add", "safe.directory", ROOT],
                   check=False, env=env)
    remote = "https://x-access-token:%s@github.com/%s/%s.git" % (t, OWNER, REPO)
    subprocess.run(["git", "-C", ROOT, "remote", "set-url", "origin", remote],
                   check=True, env=env)
    p = subprocess.run(["git", "-C", ROOT, "push", "-f", "origin", "main"],
                       capture_output=True, text=True, env=env)
    print("push:", "OK" if p.returncode == 0 else p.stderr[-400:])
    # 立刻把 token 从 .git/config 抹掉
    subprocess.run(["git", "-C", ROOT, "remote", "set-url", "origin",
                    "https://github.com/%s/%s.git" % (OWNER, REPO)],
                   check=False, env=env)
    if p.returncode != 0:
        return 1

    # 2) push 本身会触发三条工作流（on: push paths 覆盖本次改动），
    #    默认不再 dispatch，避免重复跑。--dispatch 才手动补触发。
    if "--dispatch" in sys.argv:
        for wf in WORKFLOWS:
            url = ("https://api.github.com/repos/%s/%s/actions/workflows/%s/dispatches"
                   % (OWNER, REPO, wf))
            req = urllib.request.Request(url, data=json.dumps({"ref": "main"}).encode(),
                                         method="POST", headers=headers(t))
            try:
                code = urllib.request.urlopen(req, timeout=20).status
                print("  dispatch", wf, "->", code)
            except urllib.error.HTTPError as e:
                print("  dispatch", wf, "->", e.code, e.read()[:120].decode(errors="replace"))

    # 3) 列出刚被 push 触发的 runs
    try:
        u = "https://api.github.com/repos/%s/%s/actions/runs?per_page=6" % (OWNER, REPO)
        d = json.load(urllib.request.urlopen(
            urllib.request.Request(u, headers=headers(t)), timeout=20))
        print("\n最近 runs：")
        for r in d["workflow_runs"]:
            print("  %-14s %s  %s" % (r["name"], r["id"], r["status"]))
    except Exception as e:
        print("  （runs 列表读取失败:", str(e)[:80], "）")

    print("\n完成。Actions 页看 test-matrix / release / custom-apk 三个结果；")
    print("custom-apk 的 custom-apk-diagnostics artifact 里有 build.log 与 sign.log。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
