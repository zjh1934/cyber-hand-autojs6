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
check("八个目录互不重叠", len({cfg[k] for k in
      ["commands_dir", "receipts_dir", "logs_dir", "state_dir",
       "claims_dir", "outbox_dir", "selfupdate_dir", "scripts_dir"]}) == 8)
check("指令目录 = commands", cfg["commands_dir"] == "commands")
check("回执目录 = receipts", cfg["receipts_dir"] == "receipts")
check("认领目录 = claims", cfg["claims_dir"] == "claims")
check("积压目录 = outbox", cfg["outbox_dir"] == "outbox")
check("自更新落 daemon.new（不覆盖自己）", cfg["selfupdate_dir"] == "daemon.new")
check("抓取基准 2 分钟（v2.1：我随时发指令，设备尽快抓）", cfg["poll_interval_minutes"] == 2)
check("错峰 5 分钟", cfg["poll_jitter_minutes"] == 5)
check("退避封顶 60 分钟", cfg["backoff_cap_minutes"] == 60)
check("任务超时 10 分钟", cfg["task_timeout_ms"] == 600000)
check("租约 15 分钟", cfg["lease_ttl_ms"] == 900000)
check("最大重试 2 次", cfg["max_retries"] == 2)
check("连续 3 次失败告警", cfg["alert_after_failures"] == 3)
check("心跳节流 30 分钟", cfg["heartbeat_min_interval_ms"] == 1800000)
check("自更新开启", cfg["self_update"] is True)
check("暂停间隔 60 分钟", cfg["paused_interval_minutes"] == 60)
check("本地日志保留 14 天", cfg["log_retention_days"] == 14)
check("自动执行 / 写回执 / 写日志 / 写状态 全开",
      all(cfg[k] is True for k in ["auto_execute", "write_receipts", "write_logs", "write_state"]))
V = open(os.path.join(ROOT, "VERSION"), encoding="utf-8").read().strip()
check("版本是语义化 x.y", len(V.split(".")) == 2 and all(p.isdigit() for p in V.split(".")))
check("UA 版本与 VERSION 一致", cfg["user_agent"].endswith(V))
check("订阅源版本与 VERSION 一致",
      json.load(open(os.path.join(ROOT, "feed.json"), encoding="utf-8"))
      ["items"][0]["_cyber_hand"]["version"] == V)

m = json.load(open(os.path.join(ROOT, "commands/manifest.json"), encoding="utf-8"))
check("commands/manifest.json 每条带 task_id", all(s.get("task_id") for s in m["scripts"]))
check("commands/manifest.json 每条带 priority", all("priority" in s for s in m["scripts"]))
check("commands/manifest.json 每条带 timeout_ms", all("timeout_ms" in s for s in m["scripts"]))
root = json.load(open(os.path.join(ROOT, "manifest.json"), encoding="utf-8"))
check("根 manifest 与 commands 版一致", root == m)

doc = open(os.path.join(ROOT, "docs/protocol.md"), encoding="utf-8").read()
for kw in ["私有", "token", "订阅链接", "队列", "single-flight", "回执", "频率",
           "commands/", "receipts/", "logs/", "state/", "claims/", "outbox/",
           "assistant/", "包名", "STOP.json", "PAUSE.json", "depends_on",
           "setup.js", "once.js", "round.lock", "BootCompletedReceiver",
           "addDisposableTask"]:
    check("协议文档覆盖 " + kw, kw in doc)

for f in ["daemon/once.js", "daemon/setup.js", "daemon/round.js",
          "daemon/daemon.js", "daemon/lib/keepalive.js",
          "tests/harness/autojs6-runtime.js", "tests/test_once_runtime.js",
          "tests/test_setup_runtime.js", "tests/test_keepalive.js"]:
    check("文件存在 " + f, os.path.isfile(os.path.join(ROOT, f)))

# 未竟清单必须诚实存在，且标了未做项
oi = open(os.path.join(ROOT, "docs/open-items.md"), encoding="utf-8").read()
check("未竟清单存在", "未竟事项清单" in oi)
check("未竟清单标了未做项", "⬜" in oi)
check("未竟清单写明保活已改架构", "系统闹钟拉起的单轮进程" in oi)
check("未竟清单仍诚实写真机没跑", "真机" in oi and "⬜" in oi)
check("未竟清单记录两个真 bug", "Maximum call stack" in oi and "device_id" in oi)
check("养成文档存在", os.path.isfile(os.path.join(ROOT, "docs/assistant-growth.md")))
check("回流工具存在", os.path.isfile(os.path.join(ROOT, "tools/read_relay.py")))

print("test_protocol: %d passed" % ok)
