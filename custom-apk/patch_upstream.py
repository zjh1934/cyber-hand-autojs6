#!/usr/bin/env python3
"""patch_upstream.py — 把 Cyber Hand 自启层编进 AutoJs6，出唯一一个 APK。

2026-12-01 重新设计（修「装完是哑的」）：
  旧版只把 JS overlay 放进 assets，没有任何东西会去运行它 —— 指令躺在私有仓，
  手机不会抓、不会跑、不会回执。用户装完还得手动跑一个 js 文件，等于链路断了。

现在默认注入 3 个 Kotlin 文件 + MainActivity 一行 hook：
  CyberHandBootstrap  APP 一打开 → 释放 assets → 首次贴一次 PAT → 跑 setup.js
  CyberHandService    前台服务 → 显式启动上游 ScriptExecutionIntentService 跑 once.js
  CyberHandReceiver   开机 / 覆盖安装 / 原生闹钟 → 拉起服务再跑 once.js
  once.js 本身负责：抓 commands/ → 认领 → eval → 回执 → 日志 → 排下一次

铁律（踩过的坑，别再犯）：
  * 上游 globalApplicationId 同时是 namespace；整变量替换会让 R/KSP 换包 →
    Kotlin CompilationErrorException。只覆盖 defaultConfig.applicationId。
  * resourcePackageName 必须指回 namespace。
  * 只 assembleAppRelease；assembleRelease 会顺带产 inrt 32 位分包，
    按路径 sort|tail -1 会挑中它 → 64 位手机 -991 装不上。
  * 逐文件 copyfile，受限 FS 上 copytree 会 Operation not permitted。
"""
import os
import shutil
import sys

UP = sys.argv[1] if len(sys.argv) > 1 else "/tmp/up"
MOD = sys.argv[2] if len(sys.argv) > 2 else "/workspace"
APP_ID = "com.cyberhand.assistant"
NS = "org.autojs.autojs6"
VERSION = open(os.path.join(MOD, "VERSION"), encoding="utf-8").read().strip()
VERSION_CODE = 4

# ---------- 1) 只覆盖 applicationId / 版本，绝不动 namespace ----------
p = os.path.join(UP, "app/build.gradle.kts")
s = open(p, encoding="utf-8").read()
old_self = "        applicationId = applicationId\n"
if old_self not in s:
    raise SystemExit("找不到 defaultConfig 的 applicationId 自赋值，上游结构变了")
s = s.replace(old_self, '        applicationId = "%s"\n' % APP_ID, 1)

s = s.replace(
    '"resourcePackageName" to (this@defaultConfig.applicationId ?: globalApplicationId)',
    '"resourcePackageName" to globalApplicationId', 1)

vc = "        versionCode = versions.appVersionCode\n"
vn = "        versionName = versions.appVersionName\n"
if vc in s:
    s = s.replace(vc, "        versionCode = %d\n" % VERSION_CODE, 1)
if vn in s:
    s = s.replace(vn, '        versionName = "%s"\n' % VERSION, 1)

s = s.replace(
    'val globalApplicationId = "%s"' % NS,
    'val globalApplicationId = "%s"  // Cyber Hand: namespace 保持原值，勿改\n'
    '// Cyber Hand: 安装包名在 defaultConfig.applicationId 覆盖为 %s' % (NS, APP_ID), 1)
open(p, "w", encoding="utf-8").write(s)
print("applicationId ->", APP_ID, "| namespace ->", NS, "(未动) | version ->", VERSION)

# ---------- 2) MainActivity 注入启动 hook ----------
mp = os.path.join(UP, "app/src/main/java/org/autojs/autojs/ui/main/MainActivity.kt")
m = open(mp, encoding="utf-8").read()
anchor = "threeStoveAgentGuide = org.autojs.autojs.ui.settings.ThreeStoveAgentGuide(this).also { it.handleForegroundRequest(intent) }"
if "CyberHandBootstrap" not in m:
    if anchor not in m:
        raise SystemExit("MainActivity 注入锚点找不到，需人工核对上游版本")
    m = m.replace(
        anchor,
        anchor + "\n        // Cyber Hand: 一打开就自己抓指令、自己执行，不需要用户去脚本列表点运行\n"
        "        com.cyberhand.assistant.CyberHandBootstrap.onHomeCreated(this)", 1)
    open(mp, "w", encoding="utf-8").write(m)
    print("MainActivity -> onHomeCreated hook 已注入")
else:
    print("MainActivity -> hook 已存在")

# ---------- 3) 注入 3 个 Kotlin 自启组件 ----------
kt_dst = os.path.join(UP, "app/src/main/java", *APP_ID.split("."))
os.makedirs(kt_dst, exist_ok=True)
kt_src = os.path.join(MOD, "custom-apk", "kotlin")
for f in ["CyberHandService.kt", "CyberHandReceiver.kt", "CyberHandBootstrap.kt"]:
    shutil.copyfile(os.path.join(kt_src, f), os.path.join(kt_dst, f))
    print("kotlin ->", f)

# ---------- 4) Manifest：权限 + service + receiver ----------
xm = os.path.join(UP, "app/src/main/AndroidManifest.xml")
x = open(xm, encoding="utf-8").read()
old_auth = 'android:authorities="%s.agent.runtime"' % NS
x = x.replace(old_auth, 'android:authorities="%s.agent.runtime"' % APP_ID)

PERMS = """    <!-- Cyber Hand 自启/保活 -->
    <uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />
    <uses-permission android:name="android.permission.WAKE_LOCK" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_DATA_SYNC" />
    <uses-permission android:name="android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS" />
    <uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" />

"""
COMPONENTS = """        <!-- Cyber Hand：软件自己的手 -->
        <service android:name="com.cyberhand.assistant.CyberHandService"
                 android:enabled="true" android:exported="false"
                 android:foregroundServiceType="dataSync" />
        <receiver android:name="com.cyberhand.assistant.CyberHandReceiver"
                  android:enabled="true" android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="android.intent.action.LOCKED_BOOT_COMPLETED" />
                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />
                <action android:name="com.cyberhand.assistant.ALARM" />
            </intent-filter>
        </receiver>

"""
if "com.cyberhand.assistant.CyberHandService" not in x:
    idx = x.find("<uses-permission")
    if idx < 0:
        idx = x.find("<application")
    x = x[:idx] + PERMS + x[idx:]
    idx = x.rfind("</application>")
    if idx < 0:
        raise SystemExit("找不到 </application>")
    x = x[:idx] + COMPONENTS + x[idx:]
    print("manifest -> 7 权限 + service + receiver")
open(xm, "w", encoding="utf-8").write(x)

# ---------- 5) JS overlay（逐文件，避免 copytree 在受限 FS 失败）----------
dst = os.path.join(UP, "app/src/main/assets-app/cyber-hand")
os.makedirs(dst, exist_ok=True)
count = 0
for item in ["daemon", "scripts", "commands", "docs", "tools",
             "config.example.json", "VERSION"]:
    src = os.path.join(MOD, item)
    if os.path.isfile(src):
        shutil.copyfile(src, os.path.join(dst, item))
        count += 1
    elif os.path.isdir(src):
        for base, _, names in os.walk(src):
            rel = os.path.relpath(base, src)
            target = os.path.join(dst, item) if rel == "." else os.path.join(dst, item, rel)
            os.makedirs(target, exist_ok=True)
            for name in names:
                sp = os.path.join(base, name)
                if os.path.isfile(sp):
                    shutil.copyfile(sp, os.path.join(target, name))
                    count += 1
print("overlay -> %s (%d 个文件)" % (dst, count))

shutil.copyfile(os.path.join(MOD, "cyberhand.jks"), os.path.join(UP, "cyberhand.jks"))
print("keystore -> cyberhand.jks")
