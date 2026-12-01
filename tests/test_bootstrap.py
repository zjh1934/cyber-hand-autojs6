#!/usr/bin/env python3
"""test_bootstrap.py — 在本地上游副本上演练 patch，静态断言自启层真的进去了。

不依赖 Android SDK：证明的是「编译前的源码树具备自驱闭环」，
真机上的 Doze / 厂商杀后台 / 精确闹钟权限仍只能实机验。
"""
import os
import re
import shutil
import subprocess
import sys

MOD = "/data/workspace/cyber-hand-autojs6"
SRC = "/data/workspace/_aj6"
UP = "/data/workspace/_patchtest_boot"

FILES = ["app/build.gradle.kts",
         "app/src/main/java/org/autojs/autojs/ui/main/MainActivity.kt",
         "app/src/main/AndroidManifest.xml"]


def git_show(rel):
    r = subprocess.run(["git", "-C", SRC, "show", "HEAD:" + rel],
                       capture_output=True)
    return r.stdout


def setup():
    shutil.rmtree(UP, ignore_errors=True)
    for rel in FILES:
        dst = os.path.join(UP, rel)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        open(dst, "wb").write(git_show(rel))


def main():
    setup()
    r = subprocess.run([sys.executable, MOD + "/custom-apk/patch_upstream.py", UP, MOD],
                       capture_output=True, text=True)
    if r.returncode != 0:
        print("FAIL: patch 退出码", r.returncode, r.stdout[-600:], r.stderr[-600:])
        return 1
    print(r.stdout.strip())

    g = open(UP + "/app/build.gradle.kts", encoding="utf-8").read()
    main_kt = open(UP + "/" + FILES[1], encoding="utf-8").read()
    x = open(UP + "/" + FILES[2], encoding="utf-8").read()
    kt_dir = UP + "/app/src/main/java/com/cyberhand/assistant"
    assets = UP + "/app/src/main/assets-app/cyber-hand"

    checks = [
        ("applicationId 覆盖", 'applicationId = "com.cyberhand.assistant"' in g),
        ("namespace 未动", 'val globalApplicationId = "org.autojs.autojs6"' in g
                          and "namespace = globalApplicationId" in g),
        ("resourcePackageName 指回 namespace", '"resourcePackageName" to globalApplicationId' in g),
        ("versionName=1.4", 'versionName = "1.4"' in g),
        ("versionCode=4", "versionCode = 4" in g),
        ("MainActivity 启动 hook", "CyberHandBootstrap.onHomeCreated(this)" in main_kt),
        ("hook 在 onCreate 内", main_kt.find("CyberHandBootstrap.onHomeCreated") <
                                main_kt.find("override fun onNewIntent")),
        ("Bootstrap.kt", os.path.isfile(kt_dir + "/CyberHandBootstrap.kt")),
        ("Service.kt", os.path.isfile(kt_dir + "/CyberHandService.kt")),
        ("Receiver.kt", os.path.isfile(kt_dir + "/CyberHandReceiver.kt")),
        ("不再注入旧 AlarmReceiver", not os.path.isfile(kt_dir + "/AlarmReceiver.kt")),
        ("服务真的调引擎", "ScriptExecutionIntentService" in
                          open(kt_dir + "/CyberHandService.kt", encoding="utf-8").read()),
        ("服务 launch once.js", 'EXTRA_SCRIPT) ?: "once.js"' in
                               open(kt_dir + "/CyberHandService.kt", encoding="utf-8").read()),
        ("Manifest service", "com.cyberhand.assistant.CyberHandService" in x),
        ("Manifest receiver", "com.cyberhand.assistant.CyberHandReceiver" in x),
        ("BOOT_COMPLETED", "android.intent.action.BOOT_COMPLETED" in x),
        ("MY_PACKAGE_REPLACED", "android.intent.action.MY_PACKAGE_REPLACED" in x),
        ("前台服务权限", "android.permission.FOREGROUND_SERVICE" in x),
        ("authority 已改", "com.cyberhand.assistant.agent.runtime" in x),
        ("插件 action 字符串保留", "org.autojs.autojs6.action.RENAME_HISTORY" in x),
        ("类包名保留", "org.autojs.autojs.ui.main.MainActivity" in x),
        ("assets: once.js", os.path.isfile(assets + "/daemon/once.js")),
        ("assets: setup.js", os.path.isfile(assets + "/daemon/setup.js")),
        ("assets: config 模板", os.path.isfile(assets + "/config.example.json")),
        ("assets: lib/feed.js", os.path.isfile(assets + "/daemon/lib/feed.js")),
        ("keystore", os.path.isfile(UP + "/cyberhand.jks")),
        ("凭证未编进源码", not re.search(
            r"(ghp_|gho_|github_pat_|sk-)[A-Za-z0-9_\-]{20,}",
            g + main_kt + x +
            "".join(open(kt_dir + "/" + f, encoding="utf-8").read()
                    for f in os.listdir(kt_dir)))),
    ]
    bad = [n for n, ok in checks if not ok]
    for n, ok in checks:
        print("  ", "OK " if ok else "FAIL", n)
    print("\n%d/%d passed" % (len(checks) - len(bad), len(checks)))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
