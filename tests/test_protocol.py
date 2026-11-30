#!/usr/bin/env python3
"""test_protocol.py — 协议契约：目录分区、配置默认值、四阶段回执路径不冲突。"""
import json, os
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ok = 0
def check(name, cond):
    global ok
    assert cond, name
    ok += 1; print("  ok  " + name)

cfg = json.load(open(os.path.join(ROOT, "config.example.json"), encoding="utf-8"))
check("中继仓 owner/repo 固定", cfg["owner"] == "zjh1934" and cfg["repo"] == "cyber-hand-scripts")
check("中继仓标为私有", cfg["private_repo"] is True)
check("私有仓强制 api 模式", cfg["feed_mode"] == "api")
check("token 默认留空由用户填", cfg["token"] == "")
check("四个目录互不重叠", len({cfg[k] for k in
      ["commands_dir", "receipts_dir", "logs_dir", "state_dir"]}) == 4)
check("指令目录 = commands", cfg["commands_dir"] == "commands")
check("回执目录 = receipts", cfg["receipts_dir"] == "receipts")
check("抓取基准 15 分钟", cfg["poll_interval_minutes"] == 15)
check("错峰 5 分钟", cfg["poll_jitter_minutes"] == 5)
check("退避封顶 60 分钟", cfg["backoff_cap_minutes"] == 60)
check("任务超时 10 分钟", cfg["task_timeout_ms"] == 600000)
check("自动执行 / 写回执 / 写日志 / 写状态 全开",
      all(cfg[k] is True for k in ["auto_execute", "write_receipts", "write_logs", "write_state"]))

m = json.load(open(os.path.join(ROOT, "commands/manifest.json"), encoding="utf-8"))
check("commands/manifest.json 每条带 task_id", all(s.get("task_id") for s in m["scripts"]))
check("commands/manifest.json 每条带 priority", all("priority" in s for s in m["scripts"]))
check("commands/manifest.json 每条带 timeout_ms", all("timeout_ms" in s for s in m["scripts"]))

# 根 manifest 与 commands 下的一致（发布时用同一份）
root = json.load(open(os.path.join(ROOT, "manifest.json"), encoding="utf-8"))
check("根 manifest 与 commands 版一致", root == m)

# 文档里把关键问答都写到了
doc = open(os.path.join(ROOT, "docs/protocol.md"), encoding="utf-8").read()
for kw in ["私有", "token", "订阅链接", "队列", "single-flight", "回执", "频率",
           "commands/", "receipts/", "logs/", "state/", "包名"]:
    check("协议文档覆盖 " + kw, kw in doc)

print("test_protocol: %d passed" % ok)
