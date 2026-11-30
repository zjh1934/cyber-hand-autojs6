#!/usr/bin/env python3
"""patch_upstream.py — 定制版：固定 applicationId + 挂 JS overlay + keystore（默认）。

## 关键教训（2026-11-30 CI 实跑得出）

上游 `app/build.gradle.kts` 里：
  val globalApplicationId = "org.autojs.autojs6"
  android { namespace = globalApplicationId ... }       ← namespace 用的是同一个变量
  defaultConfig { applicationId = applicationId ... }
  javaCompileOptions { "resourcePackageName" to (this@defaultConfig.applicationId ?: globalApplicationId) }

源码 Kotlin/Java 的类包是 `org.autojs.autojs.*`，R / BuildConfig 由 **namespace** 决定。
之前把 `globalApplicationId` 整个改成 `com.cyberhand.assistant`，等于把 namespace 也改了，
生成类跑到新包下，源码里 `org.autojs.autojs6.R` / KSP 生成物全部 unresolved →
`CompilationErrorException`，2369 个 task 跑了 13 分钟后 BUILD FAILED。

## 现在的做法（最小改动）

1. `globalApplicationId` **保持原值**（namespace、R、BuildConfig、插件 action 字符串全不动）
2. 只在 `defaultConfig` 里把 applicationId 覆盖成 `com.cyberhand.assistant`
3. `resourcePackageName` 显式指回 namespace，避免 annotation processor 拿新 applicationId 去找 R
4. Manifest 只改 FileProvider 的 authority 前缀（避免与官方版同机冲突），
   **不动** `<action android:name="org.autojs.autojs6.action.*">` 等运行时字符串
5. overlay 用逐文件 copyfile（受限文件系统上 copytree 会 Operation not permitted）

可选：sys.argv[3] == "--keepalive" 才额外注入 custom-apk/kotlin 的前台服务/闹钟/开机
接收器。那是「非 AutoJs6 宿主 / 常驻模式」的备选，主路径用宿主自带 tasks 模块，
不需要前台服务。默认不注入，避免给已验证链路引入风险。
"""
import os, shutil, sys

UP = sys.argv[1] if len(sys.argv) > 1 else "/tmp/up"
MOD = sys.argv[2] if len(sys.argv) > 2 else "/workspace"
WITH_KEEPALIVE = len(sys.argv) > 3 and sys.argv[3] == "--keepalive"
APP_ID = "com.cyberhand.assistant"
NS = "org.autojs.autojs6"          # 上游 namespace，绝不改

# ---------- 1) 只覆盖 applicationId ----------
p = os.path.join(UP, "app/build.gradle.kts")
s = open(p, encoding="utf-8").read()

old_self = "        applicationId = applicationId\n"
if old_self not in s:
    raise SystemExit("找不到 defaultConfig 里的 applicationId 自赋值，上游结构变了，需人工核对")
s = s.replace(old_self, '        applicationId = "%s"\n' % APP_ID, 1)

# annotation processor 的 resourcePackageName 必须指向 namespace 对应的 R 包
old_rpn = '"resourcePackageName" to (this@defaultConfig.applicationId ?: globalApplicationId)'
if old_rpn in s:
    s = s.replace(old_rpn, '"resourcePackageName" to globalApplicationId', 1)

# 显式留一行注释，方便日后核对
s = s.replace('val globalApplicationId = "%s"' % NS,
              'val globalApplicationId = "%s"  // Cyber Hand: namespace 保持原值，勿改\n'
              '// Cyber Hand: 实际安装包名在 defaultConfig.applicationId 覆盖为 %s' % (NS, APP_ID), 1)
open(p, "w", encoding="utf-8").write(s)
print("applicationId ->", APP_ID, "| namespace ->", NS, "(未动)")

# ---------- 2) Manifest：只改 authority 前缀 ----------
mp = os.path.join(UP, "app/src/main/AndroidManifest.xml")
m = open(mp, encoding="utf-8").read()
old_auth = 'android:authorities="%s.agent.runtime"' % NS
new_auth = 'android:authorities="%s.agent.runtime"' % APP_ID
n_auth = m.count(old_auth)
m = m.replace(old_auth, new_auth)
print("manifest authority -> 替换 %d 处 (%s)" % (n_auth, new_auth))

# ---------- 3) 可选 Kotlin 保活组件 ----------
if WITH_KEEPALIVE:
    kt_dst = os.path.join(UP, "app/src/main/java", *APP_ID.split("."))
    os.makedirs(kt_dst, exist_ok=True)
    kt_src = os.path.join(MOD, "custom-apk", "kotlin")
    for f in ["CyberHandService.kt", "AlarmReceiver.kt", "BootReceiver.kt"]:
        shutil.copyfile(os.path.join(kt_src, f), os.path.join(kt_dst, f))
        print("kotlin ->", f)
    PERMS = """    <!-- Cyber Hand 保活（可选备选） -->
    <uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />
    <uses-permission android:name="android.permission.WAKE_LOCK" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <uses-permission android:name="android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS" />
    <uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" />

"""
    COMPONENTS = """        <!-- Cyber Hand 保活（可选备选） -->
        <service android:name=".CyberHandService" android:enabled="true"
                 android:exported="false" android:foregroundServiceType="dataSync" />
        <receiver android:name=".AlarmReceiver" android:enabled="true" android:exported="false" />
        <receiver android:name=".BootReceiver" android:enabled="true" android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />
            </intent-filter>
        </receiver>

"""
    if "CyberHandService" not in m:
        idx = m.find("<uses-permission")
        if idx < 0: idx = m.find("<application")
        m = m[:idx] + PERMS + m[idx:]
        idx = m.rfind("</application>")
        if idx < 0: raise SystemExit("找不到 </application>")
        m = m[:idx] + COMPONENTS + m[idx:]
        print("manifest -> 权限 6 条 + 组件 3 个")
else:
    print("kotlin 保活组件: 跳过（默认，主路径用宿主 tasks 模块）")
open(mp, "w", encoding="utf-8").write(m)

# ---------- 4) JS overlay（逐文件，避免 copytree 在受限 FS 失败）----------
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

# ---------- 5) 固定 keystore ----------
shutil.copyfile(os.path.join(MOD, "cyberhand.jks"), os.path.join(UP, "cyberhand.jks"))
print("keystore -> cyberhand.jks")
