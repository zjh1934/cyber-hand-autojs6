#!/usr/bin/env python3
"""debug_chain.py — 我（元宝）调试真机链路用：按顺序列出每个阶段的证据，直接给出断点。

不再靠猜、不再靠用户描述。真机每写一条 results/，这里就往前走一步。

用法:
    python3 tools/debug_chain.py           # 打印阶段诊断
    python3 tools/debug_chain.py --json    # 附机器可读 JSON
"""
import base64
import json
import os
import sys
import urllib.error
import urllib.request

OWNER, REPO, BRANCH = "zjh1934", "cyber-hand-scripts", "main"
ENV = "/data/workspace/.cyberhand/local.env"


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


T = token()
H = {"Authorization": "Bearer " + T,
     "Accept": "application/vnd.github+json",
     "X-GitHub-Api-Version": "2022-11-28",
     "User-Agent": "cyber-hand-debug/2.3"}


def api(path):
    return json.load(urllib.request.urlopen(
        urllib.request.Request("https://api.github.com" + path, headers=H), timeout=25))


def ls(path):
    try:
        d = api(f"/repos/{OWNER}/{REPO}/contents/{path}?ref={BRANCH}")
        return [x["name"] for x in d if x.get("type") == "file"] if isinstance(d, list) else []
    except urllib.error.HTTPError as e:
        return [] if e.code == 404 else []
    except Exception:
        return []


def doc(path):
    try:
        d = api(f"/repos/{OWNER}/{REPO}/contents/{path}?ref={BRANCH}")
        return json.loads(base64.b64decode(d["content"]).decode("utf-8", "replace"))
    except Exception:
        return {}


# (阶段, 匹配前缀, 通过判据说明, 断了该改什么)
STAGES = [
    (1, "APP 上线", ["device-online-"],
     "FirstRun 用 Java 层写回；看到真实机型 = 装了、开了、token 有效",
     "没覆盖装 / 没打开 APP / PAT 无效 / 无网络"),
    (2, "overlay 释放", ["boot_start"],
     "BootService 列出 agent.js 与 lib/*.js 是否存在、多大",
     "assets 释放失败 → 检查 /sdcard 写入权限"),
    (3, "启动请求发出（Java 层）", ["launch_direct_ok", "launch_activity_ok",
                    "launch_direct_fail", "launch_activity_fail", "launch_all_failed"],
     "宿主 handleIntent 或 Activity 前台 startActivity 已发出；注意这只是「发出」，不等于引擎执行",
     "全 fail → 看堆栈；all_failed 且无 ok → 启动路径仍被拦"),
    (3.5, "上游 prepareLaunch 诊断", ["prepare_launch", "prepare_launch_throw"],
     "v2.4：is_null=true 说明上游静默拒了（多半缺「所有文件访问权限」）",
     "缺 → 说明装的还不是 v2.4；is_null=true → 去开所有文件访问权限"),
    (4, "脚本引擎真执行", ["agent_boot", "agent_boot_fail", "agent_fatal_top",
                    "agent-start-", "agent-duplicate-", "agent-fatal-"],
     "v2.4 裸引导信标 = 引擎确实执行到 agent.js 第一行；fatal_top 带 stack",
     "只有 agent_boot 无后续 → 崩在 lib 加载或 main()，按 agent_fatal_top 的 stack 改；"
     "连 agent_boot 都没有 → 脚本根本没被执行，看第 3.5 步"),
    (5, "指令自检", ["relay-diag-001"],
     "权限 / API 可达性 / 本地日志 / config 脱敏字段全写回",
     "缺 → 看 receipts 里的 fail 回执与 stack"),
    (6, "取图执行", ["relay-pick-shots-002"],
     "pick_shots 跑完，结果带权限快照",
     "ok=false → 看 permissions.read_media_images 与 dir_hits"),
    (7, "真图回传", [],  # 特殊：查 shots/ 目录
     "shots/ 里出现真机相册图（非 mock）",
     "空 → 相册权限或目录问题，按 diag 结果修"),
]

FIX = {
    1: "→ 覆盖装 v2.3（唯一包），打开 APP 一次；PHASE=existing 也会重写上线回执",
    2: "→ 修 BootService.installOverlay()，或让 APP 申请 MANAGE_EXTERNAL_STORAGE",
    3: "→ 换启动方式；Report 的 launch_*_fail 带完整堆栈",
    4: "→ 修 agent.js；Rhino 不支持的语法（globalThis 等）会写进 agent-fatal",
    5: "→ 按 diag 的 api_status / token / permissions 字段定位",
    6: "→ 按 pick_shots 结果里的 permissions / dir_hits / failures 修",
    7: "→ 用 tools/read_shot.py --all 解码看图",
    3.5: "→ 装的还不是 v2.4（没这个诊断能力）；覆盖装 v2.4 打开一次。"
         "is_null=true → 系统设置里给 Cyber Hand 开「所有文件访问权限」",
}


def main():
    names = ls("results")
    shots = [n for n in ls("shots") if n.endswith(".json")]
    receipts = [n for n in ls("receipts") if n.endswith(".json")]

    print("# 真机链路阶段诊断\n")
    reached = 0
    evidence = {}
    next_label = ""
    for no, label, prefixes, okdesc, faildesc in STAGES:
        if label == "真图回传":
            hit = shots
            detail = f"{len(shots)} 张" if shots else "无"
        else:
            hit = [n for n in names if any(p in n for p in prefixes)]
            detail = hit[-1] if hit else "无"
        ok = bool(hit)
        if ok:
            reached = no
        evidence[label] = hit
        mark = "✅" if ok else "⬜"
        print(f"{mark} **{no}. {label}** — {detail}")
        print(f"    {'通过：'+okdesc if ok else '断了：'+faildesc}")
        if not ok:
            if not next_label:
                next_label = label
            print("   " + FIX[no])
            print()

    print("\n## 结论\n")
    has_report = any(any(k in n for k in ["boot_start", "launch_", "agent-start",
                                          "agent-fatal"]) for n in names)
    if reached == 0:
        print("**真机一条都没写。** `results/` 为空 → 设备没装 / 没打开 / token 无效 / 没网。")
    elif reached == 1 and not has_report:
        print("**装的是不带上报能力的旧包（v2.2 或更早）。** 只有 `device-online` 是 FirstRun 写的，"
              "2–4 步的『无』不是真的失败，是旧包根本没装 `Report.java`。\n"
              "→ 覆盖装 v2.3 并打开一次，之后 `boot_start / launch_* / agent-start` 会自己出现。")
    elif reached >= 7:
        print("**全链路通了**，三张真图在 `shots/`，跑 `python3 tools/read_shot.py --all` 看图。")
    else:
        print(f"**卡在「{next_label}」。** 按上面那条改，不用问用户。")

    # 附上最近几条关键回执，方便直接看 stack
    print("\n## 最近回执\n")
    for n in sorted(receipts)[-6:]:
        d = doc("receipts/" + n)
        print(f"- `{n}` — {d.get('type','?')} / {d.get('exit','?')} / "
              f"{str(d.get('error',''))[:100]}")

    # 附上非回执类上报的要点
    print("\n## 上报要点（boot / launch / agent）\n")
    for n in sorted(names):
        if n.endswith(".json") and any(k in n for k in
                ["boot_start", "launch_", "agent-start", "agent-fatal",
                 "agent-duplicate", "device-online"]):
            d = doc("results/" + n)
            extra = d.get("extra", {})
            bits = [f"{k}={str(v)[:80]}" for k, v in extra.items()
                    if k in ("api_status", "http_code", "error", "message",
                             "method", "attempt", "overlay_root", "hint", "phase")]
            print(f"- `{n}` — {d.get('kind','?')} | {d.get('device','?')} | "
                  f"{'; '.join(bits) if bits else str(d)[:110]}")

    if "--json" in sys.argv:
        print("\n=== JSON ===")
        print(json.dumps({"reached_stage": reached, "evidence": evidence,
                          "results": names, "shots": shots}, ensure_ascii=False, indent=2)[:4000])


if __name__ == "__main__":
    main()
