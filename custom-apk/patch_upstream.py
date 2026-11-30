#!/usr/bin/env python3
"""patch_upstream.py — 定制版：固定包名 + 挂 JS overlay + keystore（默认，已验证能编译）。

可选：sys.argv[3] == "--keepalive" 时额外注入 custom-apk/kotlin 的前台服务/闹钟/开机
接收器与 manifest 声明。这套是「非 AutoJs6 宿主 / 常驻模式」的备选，主路径用的是
宿主自带 tasks 模块（setup.js + once.js），不需要前台服务。Kotlin 组件尚未编译验证，
默认不注入，避免把已跑通的编译链路弄坏。

只做文本插入，不改上游任何逻辑；编译后由 CI 用 cyberhand.jks 重签。
"""
import os, shutil, sys

UP = sys.argv[1] if len(sys.argv) > 1 else "/tmp/up"
MOD = sys.argv[2] if len(sys.argv) > 2 else "/workspace"
WITH_KEEPALIVE = len(sys.argv) > 3 and sys.argv[3] == "--keepalive"
APP_ID = "com.cyberhand.assistant"

# ---------- 1) 固定 applicationId ----------
p = os.path.join(UP, "app/build.gradle.kts")
s = open(p, encoding="utf-8").read()
s = s.replace('val globalApplicationId = "org.autojs.autojs6"',
              'val globalApplicationId = "%s"' % APP_ID)
s = s.replace('"org.autojs.autojs6.compose.spike.fileprovider"',
              '"%s.compose.spike.fileprovider"' % APP_ID)
open(p, "w", encoding="utf-8").write(s)
print("applicationId ->", APP_ID)

# ---------- 2) AndroidManifest 包名前缀 ----------
mp = os.path.join(UP, "app/src/main/AndroidManifest.xml")
m = open(mp, encoding="utf-8").read()
m = m.replace("org.autojs.autojs6", APP_ID)

# ---------- 3) 可选：Kotlin 保活组件（默认关闭，未编译验证）----------
if WITH_KEEPALIVE:
    kt_dst = os.path.join(UP, "app/src/main/java", *APP_ID.split("."))
    os.makedirs(kt_dst, exist_ok=True)
    kt_src = os.path.join(MOD, "custom-apk", "kotlin")
    for f in ["CyberHandService.kt", "AlarmReceiver.kt", "BootReceiver.kt"]:
        shutil.copy(os.path.join(kt_src, f), os.path.join(kt_dst, f))
        print("kotlin ->", f)
else:
    print("kotlin 保活组件: 跳过（默认，主路径用宿主 tasks 模块）")

PERMS = """    <!-- Cyber Hand 保活 -->
    <uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />
    <uses-permission android:name="android.permission.WAKE_LOCK" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <uses-permission android:name="android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS" />
    <uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" />

"""
COMPONENTS = """        <!-- Cyber Hand 保活：前台服务 + 系统闹钟 + 开机自启 -->
        <service
            android:name=".CyberHandService"
            android:enabled="true"
            android:exported="false"
            android:foregroundServiceType="dataSync" />

        <receiver
            android:name=".AlarmReceiver"
            android:enabled="true"
            android:exported="false" />

        <receiver
            android:name=".BootReceiver"
            android:enabled="true"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />
            </intent-filter>
        </receiver>

"""
if WITH_KEEPALIVE and "CyberHandService" not in m:
    # 权限插在第一个 <uses-permission> 之前；组件插在 </application> 之前
    idx = m.find("<uses-permission")
    if idx < 0: idx = m.find("<application")
    m = m[:idx] + PERMS + m[idx:]
    idx = m.rfind("</application>")
    if idx < 0: raise SystemExit("找不到 </application>")
    m = m[:idx] + COMPONENTS + m[idx:]
    print("manifest -> 权限 6 条 + 组件 3 个")
else:
    print("manifest -> 仅包名前缀")
open(mp, "w", encoding="utf-8").write(m)

# ---------- 4) JS overlay ----------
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
        # 逐文件拷贝：不复制目录时间戳/权限位，避免在受限文件系统上 copytree 失败
        for base, _, names in os.walk(src):
            rel = os.path.relpath(base, src)
            target = os.path.join(dst, item) if rel == "." else os.path.join(dst, item, rel)
            os.makedirs(target, exist_ok=True)
            for name in names:
                s = os.path.join(base, name)
                if os.path.isfile(s):
                    shutil.copyfile(s, os.path.join(target, name))
                    count += 1
print("overlay -> %s (%d 个文件)" % (dst, count))

# ---------- 5) 固定 keystore ----------
shutil.copy(os.path.join(MOD, "cyberhand.jks"), os.path.join(UP, "cyberhand.jks"))
print("keystore -> cyberhand.jks")
