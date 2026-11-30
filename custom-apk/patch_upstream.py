#!/usr/bin/env python3
"""patch_upstream.py — 定制版固定包名：改 applicationId + 挂 overlay + 自有签名。
只做三处文本替换，不改上游任何逻辑；编译后由 CI 用 cyberhand.jks 重签。"""
import os, shutil, sys

UP = sys.argv[1] if len(sys.argv) > 1 else "/tmp/up"
MOD = sys.argv[2] if len(sys.argv) > 2 else "/workspace"
APP_ID = "com.cyberhand.assistant"

p = os.path.join(UP, "app/build.gradle.kts")
s = open(p, encoding="utf-8").read()
s = s.replace('val globalApplicationId = "org.autojs.autojs6"',
              'val globalApplicationId = "%s"' % APP_ID)
s = s.replace('"org.autojs.autojs6.compose.spike.fileprovider"',
              '"%s.compose.spike.fileprovider"' % APP_ID)
open(p, "w", encoding="utf-8").write(s)
print("applicationId ->", APP_ID)

# manifest 里的 permission / authority 前缀同步换掉，避免装不上
mp = os.path.join(UP, "app/src/main/AndroidManifest.xml")
m = open(mp, encoding="utf-8").read()
m = m.replace("org.autojs.autojs6", APP_ID)
open(mp, "w", encoding="utf-8").write(m)
print("manifest 前缀同步")

# overlay：守护模块进 assets，AutoJs6 里能直接看到并运行
dst = os.path.join(UP, "app/src/main/assets-app/cyber-hand")
os.makedirs(dst, exist_ok=True)
for item in ["daemon", "scripts", "commands", "config.example.json", "VERSION", "docs"]:
    src = os.path.join(MOD, item)
    if os.path.isdir(src):
        shutil.copytree(src, os.path.join(dst, item), dirs_exist_ok=True)
    elif os.path.isfile(src):
        shutil.copy(src, os.path.join(dst, item))
print("overlay ->", dst)

# 自有 keystore 放进工程，CI 编译后用它重签
shutil.copy(os.path.join(MOD, "cyberhand.jks"), os.path.join(UP, "cyberhand.jks"))
print("keystore -> cyberhand.jks")
