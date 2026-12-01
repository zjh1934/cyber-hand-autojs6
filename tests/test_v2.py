#!/usr/bin/env python3
"""test_v2.py — 本地演练 v2/patch.py，静态断言借鉴层真的挂进了源码树。

不依赖 Android SDK。证明「编译前具备自驱闭环」；真机 Doze/厂商杀后台仍需实机验。
"""
import os
import re
import shutil
import subprocess
import sys

MOD = "/data/workspace/cyber-hand-autojs6"
SRC = "/data/workspace/_aj6"
UP = "/data/workspace/_patchtest_v2"

FILES = ["app/build.gradle.kts",
         "app/src/main/java/org/autojs/autojs/ui/main/MainActivity.kt",
         "app/src/main/AndroidManifest.xml",
         "app/src/main/java/org/autojs/autojs/external/shortcut/ShortcutActivity.java",
         "app/src/main/java/org/autojs/autojs/external/receiver/StaticBroadcastReceiver.java",
         "app/src/main/java/org/autojs/autojs/storage/database/IntentTaskDatabase.java"]


def git_show(rel):
    # -c 直接在命令行给白名单，不依赖每次沙盒都重置的 ~/.gitconfig
    return subprocess.run(["git", "-C", SRC, "-c", "safe.directory=" + SRC,
                           "show", "HEAD:" + rel],
                          capture_output=True).stdout


def setup():
    shutil.rmtree(UP, ignore_errors=True)
    for rel in FILES:
        dst = os.path.join(UP, rel)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        open(dst, "wb").write(git_show(rel))


def main():
    setup()
    r = subprocess.run([sys.executable, MOD + "/v2/patch.py", UP, MOD],
                       capture_output=True, text=True)
    if r.returncode != 0:
        print("FAIL patch:", r.stdout[-500:], r.stderr[-500:])
        return 1
    print(r.stdout.strip())

    g = open(UP + "/app/build.gradle.kts", encoding="utf-8").read()
    mk = open(UP + "/" + FILES[1], encoding="utf-8").read()
    x = open(UP + "/" + FILES[2], encoding="utf-8").read()
    jd = UP + "/app/src/main/java/com/cyberhand/boot"
    assets = UP + "/app/src/main/assets-app/cyber-hand"
    java = {f: open(jd + "/" + f, encoding="utf-8").read()
            for f in os.listdir(jd) if f.endswith(".java")}
    alljava = "".join(java.values())
    agent_src = open(assets + "/agent.js", encoding="utf-8").read()
    # 只扫代码行：注释里为了说明根因会提到 http.put / setInterval / globalThis 等字面词
    agent_code = "\n".join(l.split("//")[0] for l in agent_src.splitlines())
    logjs = open(assets + "/lib/log.js", encoding="utf-8").read()
    cfgjs = open(assets + "/config.json", encoding="utf-8").read()

    checks = [
        ("applicationId 覆盖", 'applicationId = "com.cyberhand.assistant"' in g),
        ("namespace 未动", 'val globalApplicationId = "org.autojs.autojs6"' in g
                           and "namespace = globalApplicationId" in g),
        ("resourcePackageName 指回 namespace", '"resourcePackageName" to globalApplicationId' in g),
        ("versionName 2.7", 'versionName = "2.7"' in g),
        ("MainActivity 打开即自启 hook", "com.cyberhand.boot.FirstRun.check(this)" in mk),
        ("hook 在 onCreate 内", mk.find("FirstRun.check") < mk.find("override fun onNewIntent")),
        ("上游 ShortcutActivity 未被改", "class ShortcutActivity" in
         open(UP + "/" + FILES[3], encoding="utf-8").read()),
        ("8 个 Java 启动/日志/上报/直启类", len(java) == 8),
        ("BootService 用 ShortcutActivity+path", "ShortcutActivity" in java.get("BootService.java", "")
                                                    and 'putExtra("path"' in java.get("BootService.java", "")),
        ("v2.7 无三段延迟重试", "3000, 12000, 30000" not in java.get("BootService.java", "")),
        ("MIUI 兜底通知", "showFallback" in java.get("BootService.java", "")),
        ("开机登记宿主编排", "IntentTaskDatabase.db" in
         open(assets + "/setup_boot.js", encoding="utf-8").read()),
        ("PokeClaw 滚动日志", "PREVIOUS" in java.get("AppLogStore.java", "")
                              and "MAX_BYTES" in java.get("AppLogStore.java", "")),
        ("PokeClaw 看门狗", "setPeriodic" in java.get("KeepAlive.java", "")
                            and "setPersisted" in java.get("KeepAlive.java", "")),
        ("APP 内日志页可导出", "ACTION_SEND" in java.get("LogViewActivity.java", "")),
        ("首次弹窗自动落盘 PAT（模板合并）",
         'put("token", token)' in java.get("FirstRun.java", "")
         and "buildConfig(a, t)" in java.get("FirstRun.java", "")),
        ("Manifest service", "com.cyberhand.boot.BootService" in x),
        ("Manifest JobService", "BIND_JOB_SERVICE" in x),
        ("v2.7 自定义 BootReceiver 不注册自启广播",
         "com.cyberhand.boot.BootReceiver" in x
         and not re.search(r'<receiver[^>]*com\.cyberhand\.boot\.BootReceiver[^>]*>\s*<intent-filter',
                           x, re.S)),
        ("Manifest 日志 Activity", "com.cyberhand.boot.LogViewActivity" in x),
        ("authority 已改", "com.cyberhand.assistant.agent.runtime" in x),
        ("类包名保留", "org.autojs.autojs.ui.main.MainActivity" in x),
        ("assets agent.js", os.path.isfile(assets + "/agent.js")),
        ("assets 三个 lib", all(os.path.isfile(assets + "/lib/" + f)
                                for f in ["relay.js", "log.js", "ticket.js"])),
        ("assets config 模板 token 为空", '"token": ""' in
         open(assets + "/config.json", encoding="utf-8").read()),
        ("agent 主动抓中转仓", "commands/manifest.json" in
         open(assets + "/agent.js", encoding="utf-8").read()),
        ("agent 回执四阶段", all(k in open(assets + "/agent.js", encoding="utf-8").read()
                                for k in ['"ack"', '"running"', '"done"', '"fail"'])),
        ("agent 不接服务器（只扫代码）", not re.search(r"ntfy|webhook|HttpServer|ServerSocket",
                                          agent_code, re.I)),
        ("v2.1 Java 日志镜像到公共目录", "MIRROR_DIR" in java.get("AppLogStore.java", "")
                                        and "app-" in java.get("AppLogStore.java", "")),
        ("v2.1 开机不覆盖用户 PAT", "mergeConfig" in java.get("BootService.java", "")),
        ("v2.1 log.js 支持枚举源+增量", "function sources" in logjs and "function readSince" in logjs),
        ("v2.3 Rhino 兼容：不再用 globalThis", "globalThis." not in agent_src),
        ("v2.3 用 new Function 显式注入运行时", "new Function(\"cfg\", \"Relay\"" in agent_src),
        ("v2.5 agent 第一行裸信标", "agent_boot" in agent_code
                                    and agent_code.find("agent_boot") < agent_code.find("function main")),
        ("v2.3 本地锁防双实例", "function lockFresh" in agent_src
                                and "function touchLock" in agent_src),
        ("v2.3 fatal 异常写回仓", "agent_fatal" in agent_src),
        ("v2.5 轮询频率由我下发指令控制（主循环内动态改）", "m.poll_interval_minutes" in agent_code
                                        and "poll_interval_minutes" in agent_code),
        ("默认 2 分钟", '"poll_interval_minutes": 2' in cfgjs),
        ("v2.7 agent 不再登记开机自启", "setup_boot" not in agent_code
                                        and "BOOT_COMPLETED" not in agent_code),
        ("v2.1 pull_logs 按 HEAD 读上行游标", "latestCommit" in
         open(assets + "/pull_logs.js", encoding="utf-8").read()),
        ("v2.2 FirstRun 从完整模板合并 config", "buildConfig" in
         java.get("FirstRun.java", "") and "cyber-hand/config.json" in
         java.get("FirstRun.java", "")),
        ("v2.2 FirstRun 写上线自检回执", "device_online" in
         java.get("FirstRun.java", "") and "putContents" in
         java.get("FirstRun.java", "")),
        ("v2.2 FirstRun token 形状放宽", "github_pat_" in
         java.get("FirstRun.java", "")),
        ("v2.5 FirstRun 前台走 DirectRunner", "launchFromActivity" in
         java.get("FirstRun.java", "") and "DirectRunner.runAll" in
         java.get("FirstRun.java", "")),
        ("v2.5 BootService 不再自己赌 handleIntent",
         "DirectRunner.runAll" in java.get("BootService.java", "")
         and 'getMethod("handleIntent"' in java.get("DirectRunner.java", "")),
        ("v2.3 Java 层每步上报", "Report.event" in java.get("BootService.java", "")
                              and os.path.isfile(jd + "/Report.java")
                              and "device_online" in java.get("FirstRun.java", "")),
        ("v2.5 agent 单文件 Rhino ES5（不 eval 加载 lib）", "eval(readJS" not in agent_code
                            and "globalThis" not in agent_code
                            and "module.exports" not in agent_code),
        ("v2.5 不用 http.put / http.get（AutoJs6 无 put）", "http.put(" not in agent_code
                            and "http.get(" not in agent_code),
        ("v2.5 HTTP 全用 java.net.URL.openConnection", "java.net.URL(" in agent_src
                            and "openConnection()" in agent_src),
        ("v2.5 不用 setInterval（后台上下文不执行）", "setInterval(" not in agent_code
                            and "clearInterval(" not in agent_code),
        ("v2.5 主循环 while(true)+java.lang.Thread.sleep", "while (true)" in agent_src
                            and "java.lang.Thread.sleep" in agent_src),
        ("v2.5 第一行裸信标 agent_boot", agent_src.find("agent_boot") < agent_src.find("function main")),
        ("v2.5 DirectRunner 反射上游 Scripts.run", "getMethod(\"run\", Context.class, sf)" in
                            java.get("DirectRunner.java", "")),
        ("v2.5 DirectRunner 三条路径全试", all(k in java.get("DirectRunner.java", "")
                            for k in ["direct_run_scripts", "direct_run_intents", "direct_run_activity"])),
        ("v2.5 FirstRun 走 DirectRunner", "DirectRunner.runAll" in java.get("FirstRun.java", "")),
        ("v2.5 BootService 走 DirectRunner", "DirectRunner.runAll" in java.get("BootService.java", "")),
        ("v2.5 裸引导信标（纯 Java HTTP，不依赖任何 lib）", "agent_boot" in agent_code
                            and "java.net.URL(" in agent_code
                            and "java.util.Base64" in agent_code
                            and "function beacon(" in agent_code),
        ("v2.5 顶层异常把 stack 写回仓", "agent_fatal_top" in agent_code
                            and "String(e.stack" in agent_code),
        ("v2.5 启动层绕开 prepareLaunch/PathChecker", "prepareLaunch" in
         java.get("DirectRunner.java", "") and "Scripts.run" in
         java.get("DirectRunner.java", "")),
        ("v2.4 上报 MANAGE_EXTERNAL_STORAGE", "isExternalStorageManager" in java.get("FirstRun.java", "")
                            and "all_files_access" in java.get("FirstRun.java", "")),
        ("v2.3-buildfix Report 提供 kv 重载", "Object... kv" in
         java.get("Report.java", "") and "extra.put(String.valueOf(kv[i])" in
         java.get("Report.java", "")),
        ("v2.3-buildfix 调用点不抛 JSONException", all(
            "new org.json.JSONObject().put" not in (java[f].splitlines()[i] +
                " " + " ".join(java[f].splitlines()[i+1:i+3]))
            and "new JSONObject().put" not in (java[f].splitlines()[i] +
                " " + " ".join(java[f].splitlines()[i+1:i+3]))
            for f in ("BootService.java", "FirstRun.java")
            for i, l in enumerate(java[f].splitlines())
            if "Report.event(" in l)),
        ("v2.5 任务脚本注入运行时", 'new Function("cfg", "Relay", "task", "out"' in agent_code),
        ("v2.5 按 sha256 校验指令再执行", "sha256Hex(src) !== task.sha256" in agent_code),
        ("凭证未编进源码", not re.search(r"(ghp_|gho_|github_pat_|sk-)[A-Za-z0-9_-]{20,}",
                                       g + mk + x + alljava + agent_src + logjs + cfgjs)),
        ("keystore", os.path.isfile(UP + "/cyberhand.jks")),
    ]
    bad = [n for n, ok in checks if not ok]
    for n, ok in checks:
        print("  ", "OK  " if ok else "FAIL", n)
    print("\n%d/%d passed" % (len(checks) - len(bad), len(checks)))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
