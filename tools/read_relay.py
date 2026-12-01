#!/usr/bin/env python3
"""read_relay.py — 我（元宝）读私有中继仓，把上行数据汇成「下一轮该干什么」。

一次读全：state/heartbeat.json · state/runtime.json · receipts/ · results/ · logs/ · shots/
重点不只是看回执，而是把 results/ 里脚本自己写回来的任意结构摊开给我看 ——
那才是我继续发下一条指令的输入。

用法:
  python3 tools/read_relay.py            # 打印摘要
  python3 tools/read_relay.py --json     # 额外吐一份机器可读 JSON（我直接 consume）
  python3 tools/read_relay.py --write    # 另写回 assistant/journal/YYYY-MM-DD.md

token 从 .cyberhand/local.env 或环境变量 GH_TOKEN 读，不写进任何产物。
"""
import base64
import datetime
import json
import os
import sys
import urllib.error
import urllib.request

OWNER, REPO, BRANCH = "zjh1934", "cyber-hand-scripts", "main"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def token():
    t = os.environ.get("GH_TOKEN", "")
    if t:
        return t
    for c in [os.path.join(ROOT, ".cyberhand", "local.env"),
              "/data/workspace/.cyberhand/local.env"]:
        if os.path.isfile(c):
            for l in open(c, encoding="utf-8"):
                l = l.strip()
                if l and not l.startswith("#") and "=" in l:
                    k, v = l.split("=", 1)
                    if k.strip() == "GH_TOKEN":
                        return v.strip()
    return ""


T = token()
H = {"User-Agent": "cyber-hand-reader/2.0",
     "Accept": "application/vnd.github+json",
     "X-GitHub-Api-Version": "2022-11-28"}
if T:
    H["Authorization"] = "Bearer " + T


def api(path):
    r = urllib.request.Request("https://api.github.com" + path, headers=H)
    return json.load(urllib.request.urlopen(r, timeout=25))


def ls(path):
    try:
        d = api("/repos/%s/%s/contents/%s?ref=%s" % (OWNER, REPO, path, BRANCH))
        return [x["name"] for x in d if x.get("type") == "file"]
    except urllib.error.HTTPError as e:
        return [] if e.code == 404 else (_ for _ in ()).throw(e)
    except Exception:
        return []


def read_text(path):
    try:
        d = api("/repos/%s/%s/contents/%s?ref=%s" % (OWNER, REPO, path, BRANCH))
        return base64.b64decode(d["content"]).decode("utf-8", "replace")
    except Exception:
        return ""


def read_json(path):
    try:
        return json.loads(read_text(path))
    except Exception:
        return {}


def put(path, text, msg):
    if not T:
        return False
    url = "/repos/%s/%s/contents/%s" % (OWNER, REPO, path)
    body = {"message": msg + " [skip ci]",
            "content": base64.b64encode(text.encode()).decode(), "branch": BRANCH}
    try:
        cur = api(url + "?ref=" + BRANCH)
        if cur.get("sha"):
            body["sha"] = cur["sha"]
    except urllib.error.HTTPError as e:
        if e.code != 404:
            raise
    d = json.dumps(body).encode()
    r = urllib.request.Request("https://api.github.com" + url,
                               data=d, method="PUT", headers=dict(H, Content_Type="application/json"))
    return urllib.request.urlopen(r, timeout=25).status in (200, 201)


def dev_str(hb):
    d = hb.get("device") or hb.get("device_id") or {}
    if isinstance(d, dict):
        return "%s / Android %s / %s" % (d.get("model", "?"), d.get("android", "?"),
                                        d.get("app", "?"))
    return str(d)


def main():
    want_json = "--json" in sys.argv
    write = "--write" in sys.argv
    day = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).strftime("%Y-%m-%d")

    hb = read_json("state/heartbeat.json")
    rt = read_json("state/runtime.json")
    executed = read_json("state/executed.json")

    # 回执：同一 task 只留最后阶段
    latest = {}
    for name in ls("receipts"):
        if not name.endswith(".json"):
            continue
        r = read_json("receipts/" + name)
        if r.get("task_id"):
            latest[r["task_id"]] = r

    # 结果：脚本自己决定写什么，这里全部摊开
    results = {}
    for name in ls("results"):
        if not name.endswith(".json"):
            continue
        d = read_json("results/" + name)
        key = d.get("task_id") or name[:-5]
        results[key] = {"file": name, "doc": d, "bytes": len(read_text("results/" + name))}

    logs = [n for n in ls("logs") if n.endswith(".md")]
    shots = [n for n in ls("shots") if n.endswith(".json")]
    todo = 0
    try:
        todo = len(json.loads(read_text("outbox/queue.json")))
    except Exception:
        pass

    ok = sum(1 for r in latest.values() if r.get("type") == "done")
    fail = sum(1 for r in latest.values() if r.get("type") == "fail")
    running = sum(1 for r in latest.values() if r.get("type") == "running")

    lines = ["# " + day + " · 中继仓回流摘要", "",
             "## 链路状态", "",
             "- 心跳: " + (hb.get("at") or "**暂无**"),
             "- 设备: " + dev_str(hb),
             "- 运行模式: " + (hb.get("mode") or "?"),
             "- 模块: v" + str(hb.get("module_version", "?")),
             "- 上次抓取: " + (rt.get("last_poll_at") or "?"),
             "- 抓取轮次: " + str(rt.get("poll_seq", "?")),
             "- 已执行 sha256: " + str(len(executed.get("hashes", []))),
             "- 下次抓取: " + str(rt.get("next_poll_in_minutes", hb.get("next_poll_in_minutes", "?"))) + " 分钟后",
             "- 积压待补传: " + str(todo), "",
             "## 指令回执", "",
             "- 共 %d 条 · done %d · fail %d · running %d" % (len(latest), ok, fail, running), ""]
    if latest:
        lines += ["| task_id | 阶段 | 耗时 | 结果 |", "|---|---|---|---|"]
        for k, r in sorted(latest.items()):
            lines.append("| %s | %s | %s ms | %s |" %
                         (k, r.get("type", "?"), r.get("duration_ms", 0),
                          (r.get("exit", "") or r.get("error", ""))[:40]))
        lines.append("")

    errors = [r for r in latest.values() if r.get("error")]
    if errors:
        lines += ["## 异常（按 stack 定位）", ""]
        for r in errors[:10]:
            lines.append("- **%s**: %s" % (r.get("task_id"), str(r.get("error", ""))[:160]))
            if r.get("stack"):
                lines.append("  ```\n  " + str(r["stack"])[:300].replace("\n", "\n  ") + "\n  ```")
            if r.get("log_excerpt"):
                lines.append("  日志末段: " + str(r["log_excerpt"])[:160].replace("\n", " / "))
        lines.append("")

    lines += ["## 上行结果（脚本自己写回来的，字段不固定）", ""]
    if not results:
        lines += ["- 暂无 results/ —— 设备还没跑过任务", ""]
    else:
        for k, v in sorted(results.items()):
            d = v["doc"]
            lines += ["### " + k + "  (" + v["file"] + ", " + str(v["bytes"]) + " B)", "",
                      "- ok: `%s` | at: `%s` | runtime: `%s`" %
                      (d.get("ok"), d.get("at"), d.get("runtime", "?")),
                      "- proof: " + str(d.get("proof", "?"))[:120], ""]
            # 摊开 data / 顶层自定义字段，让我能直接接着用
            flat = dict(d)
            flat.pop("data", None)
            for kk in ["task_id", "ok", "at", "runtime", "commit", "script_sha256",
                       "proof", "visible_globals", "relay", "device"]:
                flat.pop(kk, None)
            payload = dict(d.get("data") or {})
            payload.update(flat)
            if payload:
                lines.append("```json")
                lines.append(json.dumps(payload, ensure_ascii=False, indent=2)[:1800])
                lines.append("```")
                lines.append("")
            # v2.1：我发一条 pull_logs 指令，日志正文就直接出现在这里，不需要用户甩给我
            if d.get("kind") == "incremental_logs" and isinstance(d.get("chunks"), list):
                lines += ["**新增日志正文（我主动读回来的）**：", "", "```text"]
                for ch in d["chunks"]:
                    t = str(ch.get("text", ""))
                    if t.strip():
                        lines.append("--- %s [%s] %s→%s ---" %
                                     (ch.get("path", "?"), ch.get("kind", "?"),
                                      ch.get("from", 0), ch.get("to", 0)))
                        lines.append(t.rstrip()[:3000])
                lines += ["```", ""]
            if d.get("next_suggestion"):
                lines.append("> 设备建议下一步: " + str(d["next_suggestion"])[:200])
                lines.append("")

    lines += ["## 日志 / 截图 / 日记", "",
              "- 仓内日志: " + (", ".join(logs) or "暂无"),
              "- 截图: " + (str(len(shots)) + " 张" if shots else "暂无")
              + "（取回解码：`python3 tools/read_shot.py --all`）", ""]
    if shots:
        for n in sorted(shots):
            try:
                d = json.loads(read_text("shots/" + n))
                lines.append("- `%s` — %sx%s, %s B, %s" %
                             (n, d.get("width", "?"), d.get("height", "?"),
                              d.get("bytes", "?"), d.get("source_path", "?")))
            except Exception:
                lines.append("- `" + n + "`")
        lines.append("")
    lines += ["- `assistant/state.md`: " + ("已建" if read_text("assistant/state.md") else "未建"),
              "",
              "## 我下一轮该干什么", "",
              "1. 读上面的 `results/` —— 脚本回写什么就用什么，不受预设字段限制",
              "2. 有 `fail` 就照 `stack` + `log_excerpt` 改脚本，重新推 `commands/`",
              "3. 想让它做新事：写一份 `commands/scripts/*.js`，更新 manifest 的 sha256，推上去即可",
              "4. 大结果（截图/文件）走 `shots/` 或 `results/`，单次 PUT 实测 5 MB 可用", ""]
    out = "\n".join(lines)
    print(out)

    if want_json:
        print("\n=== MACHINE-READABLE ===")
        print(json.dumps({
            "heartbeat_at": hb.get("at"), "device": dev_str(hb),
            "poll_seq": rt.get("poll_seq"),
            "receipts": {k: {"type": v.get("type"), "exit": v.get("exit"),
                             "error": v.get("error"), "duration_ms": v.get("duration_ms")}
                         for k, v in latest.items()},
            "results": {k: v["doc"] for k, v in results.items()},
            "logs": logs, "shots": shots
        }, ensure_ascii=False, indent=2)[:6000])

    if write and T:
        okw = put("assistant/journal/" + day + ".md", out, "assistant: daily digest " + day)
        print("写回 assistant/journal/%s.md: %s" % (day, "OK" if okw else "FAILED"))
    elif write:
        print("未写回：没有 token")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        print("read_relay 失败:", type(e).__name__, str(e)[:200])
        sys.exit(1)
