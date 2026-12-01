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
    return subprocess.run(["git", "-C", SRC, "show", "HEAD:" + rel],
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

    checks = [
        ("applicationId 覆盖", 'applicationId = "com.cyberhand.assistant"' in g),
        ("namespace 未动", 'val globalApplicationId = "org.autojs.autojs6"' in g
                           and "namespace = globalApplicationId" in g),
        ("resourcePackageName 指回 namespace", '"resourcePackageName" to globalApplicationId' in g),
        ("versionName 2.0", 'versionName = "2.0"' in g),
        ("MainActivity 打开即自启 hook", "com.cyberhand.boot.FirstRun.check(this)" in mk),
        ("hook 在 onCreate 内", mk.find("FirstRun.check") < mk.find("override fun onNewIntent")),
        ("上游 ShortcutActivity 未被改", "class ShortcutActivity" in
         open(UP + "/" + FILES[3], encoding="utf-8").read()),
        ("6 个 Java 自启/日志类", len(java) == 6),
        ("BootService 用 ShortcutActivity+path", "ShortcutActivity" in java.get("BootService.java", "")
                                                    and 'putExtra("path"' in java.get("BootService.java", "")),
        ("大肥鱼三次重试节奏", "8000, 20000, 40000" in java.get("BootService.java", "")),
        ("MIUI 兜底通知", "showFallback" in java.get("BootService.java", "")),
        ("开机登记宿主编排", "IntentTaskDatabase.db" in
         open(assets + "/setup_boot.js", encoding="utf-8").read()),
        ("PokeClaw 滚动日志", "PREVIOUS" in java.get("AppLogStore.java", "")
                              and "MAX_BYTES" in java.get("AppLogStore.java", "")),
        ("PokeClaw 看门狗", "setPeriodic" in java.get("KeepAlive.java", "")
                            and "setPersisted" in java.get("KeepAlive.java", "")),
        ("APP 内日志页可导出", "ACTION_SEND" in java.get("LogViewActivity.java", "")),
        ("首次弹窗自动落盘 PAT", 'put("token", t)' in java.get("FirstRun.java", "")),
        ("Manifest service", "com.cyberhand.boot.BootService" in x),
        ("Manifest JobService", "BIND_JOB_SERVICE" in x),
        ("Manifest BOOT_COMPLETED", "android.intent.action.BOOT_COMPLETED" in x),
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
        ("agent 不接服务器", not re.search(r"ntfy|webhook|HttpServer|ServerSocket",
                                          open(assets + "/agent.js", encoding="utf-8").read(),
                                          re.I)),
        ("凭证未编进源码", not re.search(r"(ghp_|gho_|github_pat_|sk-)[A-Za-z0-9_-]{20,}",
                                       g + mk + x + alljava)),
        ("keystore", os.path.isfile(UP + "/cyberhand.jks")),
    ]
    bad = [n for n, ok in checks if not ok]
    for n, ok in checks:
        print("  ", "OK  " if ok else "FAIL", n)
    print("\n%d/%d passed" % (len(checks) - len(bad), len(checks)))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
