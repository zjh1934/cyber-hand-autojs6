#!/usr/bin/env python3
"""read_relay.py — 我（元宝）读私有中继仓，把回执/心跳/日志汇成当日摘要。
用法:
  python3 tools/read_relay.py                 # 只打印摘要
  python3 tools/read_relay.py --write        # 另写回 assistant/journal/YYYY-MM-DD.md
token 从 .cyberhand/local.env 或环境变量 GH_TOKEN 读，不写进任何产物。
"""
import base64, datetime, json, os, sys, urllib.request, urllib.error

OWNER, REPO, BRANCH = "zjh1934", "cyber-hand-scripts", "main"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def token():
    t = os.environ.get("GH_TOKEN", "")
    if t: return t
    for c in [os.path.join(ROOT, ".cyberhand", "local.env"),
              "/data/workspace/.cyberhand/local.env"]:
        if os.path.isfile(c):
            for l in open(c, encoding="utf-8"):
                l = l.strip()
                if l and not l.startswith("#") and "=" in l:
                    k, v = l.split("=", 1)
                    if k.strip() == "GH_TOKEN": return v.strip()
    return ""

T = token()
H = {"User-Agent": "cyber-hand-reader/1.2", "Accept": "application/vnd.github+json",
     "X-GitHub-Api-Version": "2022-11-28"}
if T: H["Authorization"] = "Bearer " + T

def api(path):
    r = urllib.request.Request("https://api.github.com" + path, headers=H)
    return json.load(urllib.request.urlopen(r, timeout=25))

def ls(path):
    try:
        d = api("/repos/%s/%s/contents/%s?ref=%s" % (OWNER, REPO, path, BRANCH))
        return [x["name"] for x in d if x.get("type") == "file"]
    except urllib.error.HTTPError as e:
        return [] if e.code == 404 else (_ for _ in ()).throw(e)

def read(path):
    try:
        d = api("/repos/%s/%s/contents/%s?ref=%s" % (OWNER, REPO, path, BRANCH))
        return base64.b64decode(d["content"]).decode("utf-8", "replace")
    except Exception:
        return ""

def put(path, text, msg):
    if not T: return False
    url = "/repos/%s/%s/contents/%s" % (OWNER, REPO, path)
    body = {"message": msg + " [skip ci]",
            "content": base64.b64encode(text.encode()).decode(), "branch": BRANCH}
    try:
        cur = api(url + "?ref=" + BRANCH)
        if cur.get("sha"): body["sha"] = cur["sha"]
    except urllib.error.HTTPError as e:
        if e.code != 404: raise
    d = json.dumps(body).encode()
    r = urllib.request.Request("https://api.github.com" + url, data=d, method="PUT", headers=H)
    return urllib.request.urlopen(r, timeout=25).status in (200, 201)

def main():
    write = "--write" in sys.argv
    day = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).strftime("%Y-%m-%d")

    hb_raw = read("state/heartbeat.json")
    try: hb = json.loads(hb_raw)
    except Exception: hb = {}

    receipts = []
    for name in ls("receipts"):
        if not name.endswith(".json"): continue
        try: receipts.append(json.loads(read("receipts/" + name)))
        except Exception: pass
    # 同一 task 只留最后阶段
    latest = {}
    for r in receipts:
        latest[r.get("task_id", "?")] = r

    logs = [n for n in ls("logs") if n.endswith(".md")]
    todo = 0
    try: todo = len(json.loads(read("outbox/queue.json")))
    except Exception: pass

    ok = sum(1 for r in latest.values() if r.get("type") == "done")
    fail = sum(1 for r in latest.values() if r.get("type") == "fail")
    running = sum(1 for r in latest.values() if r.get("type") == "running")
    errors = [r for r in latest.values() if r.get("error")]
    devices = sorted(set(r.get("device_id", "?") for r in receipts))

    lines = ["# " + day + " · 中继仓回流摘要", "",
             "## 设备存活", "",
             "- 心跳: " + (hb.get("at", "**暂无**")),
             "- 设备: " + (hb.get("device_id", "?") or "?"),
             "- 模块: v" + str(hb.get("module_version", "?")),
             "- 上次抓取: " + (hb.get("last_poll_at", "?") or "?"),
             "- 下次抓取: " + (hb.get("next_poll_at", "?") or "?"),
             "- 连续失败: " + str(hb.get("consecutive_failures", 0)),
             "- 运行模式: " + (hb.get("mode", "?") or "?"),
             "- 保活方式: " + (hb.get("keepalive", "?") or "?"),
             "- 暂停: " + ("是" if hb.get("paused") else "否"),
             "- 积压待补传: " + str(todo),
             "- 告警: " + (hb.get("alert", "") or "无"), "",
             "## 指令回执", "",
             "- 共 " + str(len(latest)) + " 条任务 · done " + str(ok) +
             " · fail " + str(fail) + " · running " + str(running),
             "- 设备: " + (", ".join(devices) or "无"), ""]
    if latest:
        lines += ["| task_id | 阶段 | 耗时 | 结果 |", "|---|---|---|---|"]
        for k, r in sorted(latest.items()):
            lines.append("| %s | %s | %s ms | %s |" %
                         (k, r.get("type", "?"), r.get("duration_ms", 0),
                          (r.get("exit", "") or r.get("error", ""))[:40]))
        lines.append("")
    if errors:
        lines += ["## 异常（我查 bug 用）", ""]
        for r in errors[:10]:
            lines.append("- **%s**: %s" % (r.get("task_id"), r.get("error", "")[:160]))
            if r.get("stack"): lines.append("  ```\n  " + r["stack"][:300].replace("\n", "\n  ") + "\n  ```")
            if r.get("log_excerpt"): lines.append("  日志末段: " + r["log_excerpt"][:160].replace("\n", " / "))
        lines.append("")
    lines += ["## 日志与助手日记", "",
              "- 仓内日志: " + (", ".join(logs) or "暂无"),
              "- `assistant/state.md`: " + ("已建" if read("assistant/state.md") else "未建"), "",
              "> 由 tools/read_relay.py 生成。手机还没真机跑过之前，回执为空是正常的。", ""]
    out = "\n".join(lines)
    print(out)

    if write and T:
        okw = put("assistant/journal/" + day + ".md", out, "assistant: daily digest " + day)
        print("写回 assistant/journal/%s.md: %s" % (day, "OK" if okw else "FAILED"))
    elif write:
        print("未写回：没有 token")

if __name__ == "__main__":
    try: main()
    except Exception as e:
        print("read_relay 失败:", type(e).__name__, str(e)[:200]); sys.exit(1)
