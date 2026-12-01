#!/usr/bin/env python3
"""patch.py — v2.0 重新设计：把借鉴来的自启层/日志层挂进 AutoJs6，出唯一一个 APK。

与 v1.x 的区别：v1 的 custom-apk/patch_upstream.py 作废，不再使用。
v2 用大肥鱼验证过的 ShortcutActivity 启动脚本 + 宿主的 IntentTaskDatabase 开机登记，
PokeClaw 的滚动日志与 JobScheduler 看门狗，指令源是私有中转仓。

铁律（都是踩过的坑）：
  * globalApplicationId 同时是 namespace，整变量替换会让 R/KSP 换包 → 编译失败。
    只覆盖 defaultConfig.applicationId，resourcePackageName 指回 namespace。
  * 只 assembleAppRelease；assembleRelease 会顺带产 inrt 32 位分包 → 64 位机 -991。
  * 逐文件 copyfile，受限 FS 上 copytree 会 Operation not permitted。
"""
import os
import shutil
import sys

UP = sys.argv[1] if len(sys.argv) > 1 else "/tmp/up"
MOD = sys.argv[2] if len(sys.argv) > 2 else "/workspace"
V2 = os.path.join(MOD, "v2")
APP_ID = "com.cyberhand.assistant"
NS = "org.autojs.autojs6"
VERSION = open(os.path.join(MOD, "VERSION"), encoding="utf-8").read().strip()
VCODE = 12

# ---------- 1) applicationId / 版本 ----------
p = os.path.join(UP, "app/build.gradle.kts")
s = open(p, encoding="utf-8").read()
anchor = "        applicationId = applicationId\n"
if anchor not in s:
    raise SystemExit("找不到 defaultConfig 的 applicationId 自赋值")
s = s.replace(anchor, '        applicationId = "%s"\n' % APP_ID, 1)
s = s.replace(
    '"resourcePackageName" to (this@defaultConfig.applicationId ?: globalApplicationId)',
    '"resourcePackageName" to globalApplicationId', 1)
s = s.replace("        versionCode = versions.appVersionCode\n",
              "        versionCode = %d\n" % VCODE, 1)
s = s.replace("        versionName = versions.appVersionName\n",
              '        versionName = "%s"\n' % VERSION, 1)
open(p, "w", encoding="utf-8").write(s)
print("applicationId ->", APP_ID, "| namespace ->", NS, "(未动) | version ->", VERSION)

# ---------- 2) MainActivity hook：打开 APP 即自动连接并拉起守护 ----------
mp = os.path.join(UP, "app/src/main/java/org/autojs/autojs/ui/main/MainActivity.kt")
m = open(mp, encoding="utf-8").read()
a = ("threeStoveAgentGuide = org.autojs.autojs.ui.settings.ThreeStoveAgentGuide(this)"
     ".also { it.handleForegroundRequest(intent) }")
if "com.cyberhand.boot.FirstRun" not in m:
    if a not in m:
        raise SystemExit("MainActivity 注入锚点找不到")
    m = m.replace(a, a + "\n        // Cyber Hand v2: 打开即自启（借鉴大肥鱼 DafeiyuBoot）\n"
                  "        com.cyberhand.boot.FirstRun.check(this)", 1)
    open(mp, "w", encoding="utf-8").write(m)
    print("MainActivity -> FirstRun.check hook 已注入")

# ---------- 3) 注入 5 个 Java 类 ----------
kt = os.path.join(UP, "app/src/main/java/com/cyberhand/boot")
os.makedirs(kt, exist_ok=True)
for f in sorted(os.listdir(os.path.join(V2, "boot"))):
    if not f.endswith(".java"):
        continue
    shutil.copyfile(os.path.join(V2, "boot", f), os.path.join(kt, f))
    print("  java ->", f)

# ---------- 4) Manifest ----------
xm = os.path.join(UP, "app/src/main/AndroidManifest.xml")
x = open(xm, encoding="utf-8").read()
x = x.replace('android:authorities="%s.agent.runtime"' % NS,
              'android:authorities="%s.agent.runtime"' % APP_ID)
PERMS = """    <!-- Cyber Hand v2 自启/保活 -->
    <uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />
    <uses-permission android:name="android.permission.WAKE_LOCK" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_DATA_SYNC" />
    <uses-permission android:name="android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS" />
    <uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" />

"""
COMP = """        <!-- Cyber Hand v2：开机拉起 + 看门狗 + 日志页 -->
        <service android:name="com.cyberhand.boot.BootService"
                 android:enabled="true" android:exported="false"
                 android:foregroundServiceType="dataSync" />
        <service android:name="com.cyberhand.boot.KeepAlive"
                 android:enabled="true" android:exported="false"
                 android:permission="android.permission.BIND_JOB_SERVICE" />
        <!-- v2.7：不注册任何开机/替换/闹钟自动触发。这条手只在用户打开 APP 时干活。 -->
        <receiver android:name="com.cyberhand.boot.BootReceiver"
                  android:enabled="true" android:exported="false" />
        <activity android:name="com.cyberhand.boot.LogViewActivity"
                  android:exported="false" android:label="赛博助手日志" />

"""
if "com.cyberhand.boot.BootService" not in x:
    idx = x.find("<uses-permission")
    if idx < 0: idx = x.find("<application")
    x = x[:idx] + PERMS + x[idx:]
    idx = x.rfind("</application>")
    if idx < 0: raise SystemExit("找不到 </application>")
    x = x[:idx] + COMP + x[idx:]
    print("manifest -> 权限 + 2 service + 无自启 receiver + 日志 Activity")
# v2.7：幂等清理历史版本残留的开机/替换/闹钟广播。
# 本地 _patchtest_v2 是持久目录，旧 Manifest 里可能还留着 BOOT_COMPLETED filter；
# CI 是全新 clone 不受影响，但这条保证「无论跑过几次 patch 都不会再自动自启」。
import re as _re
x = _re.sub(
    r'<receiver android:name="com\.cyberhand\.boot\.BootReceiver".*?</receiver>',
    '<receiver android:name="com.cyberhand.boot.BootReceiver"\n'
    '                  android:enabled="true" android:exported="false" />',
    x, flags=_re.S)
open(xm, "w", encoding="utf-8").write(x)

# ---------- 5) assets overlay ----------
dst = os.path.join(UP, "app/src/main/assets-app/cyber-hand")
os.makedirs(dst, exist_ok=True)
count = 0
for rel in ["agent.js", "lib/relay.js", "lib/log.js", "lib/ticket.js",
            "setup_boot.js", "shot.js", "config.example.json"]:
    src = os.path.join(V2, "js", rel)
    out = os.path.join(dst, rel)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    shutil.copyfile(src, out)
    count += 1
# v2.1：把我主动读日志的指令脚本也放进 assets（下发以私有仓为准）
shutil.copyfile(os.path.join(MOD, "commands", "pull_logs.js"),
                os.path.join(dst, "pull_logs.js"))
count += 1
# 预置空 token 配置，FirstRun 检测到为空会弹窗
shutil.copyfile(os.path.join(V2, "js", "config.example.json"),
                os.path.join(dst, "config.json"))
count += 1
print("overlay -> %s (%d 个文件)" % (dst, count))

shutil.copyfile(os.path.join(MOD, "cyberhand.jks"), os.path.join(UP, "cyberhand.jks"))
print("keystore -> cyberhand.jks")
