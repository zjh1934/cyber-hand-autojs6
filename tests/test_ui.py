#!/usr/bin/env python3
"""test_ui.py — 极简 token 弹窗契约（本地秒跑，不用等 13 分钟编译）。

用户原话：「直接就是一个输入 token、一个输入框、一个取消、一个保存」；
旧版三行说明 + 满屏输入框把 AlertDialog 按钮栏挤出屏幕 + setCancelable(false)
+ 「稍后」空 listener + 空 token 点保存就 dismiss → 用户被死死拦在 APP 入口。

这里把 UI 约束写成静态断言：以后改弹窗不用装真机、不用跑 CI 就能发现回归。
"""
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
J = open(os.path.join(ROOT, "v2/boot/FirstRun.java"), encoding="utf-8").read()
K = open(os.path.join(ROOT, "custom-apk/kotlin/CyberHandBootstrap.kt"),
         encoding="utf-8").read()
A = open(os.path.join(ROOT, "v2/js/agent.js"), encoding="utf-8").read()

passed = 0


def ok(name, cond):
    global passed
    if cond:
        passed += 1
        print("  ok  ", name)
    else:
        print("  FAIL", name)
        sys.exit(1)


print("=== Java 弹窗：极简 ===")
ok("无 setMessage 说明段落", ".setMessage(" not in J)
ok("标题只有 GitHub token", '.setTitle("GitHub token")' in J)
ok("可取消", ".setCancelable(true)" in J and ".setCancelable(false)" not in J)
ok("保存按钮叫「保存」", '.setPositiveButton("保存"' in J)
ok("没有「保存并启动」", "保存并启动" not in J)
ok("取消按钮叫「取消」", '.setNegativeButton("取消"' in J)
ok("取消真的 dismiss", '.setNegativeButton("取消", (d, w) -> d.dismiss())' in J)
ok("没有「稍后」空 listener", '"稍后"' not in J)
ok("输入框单行", "input.setSingleLine(true)" in J and "input.setMaxLines(1)" in J)
ok("EditText 高度 WRAP_CONTENT",
   "LinearLayout.LayoutParams.WRAP_CONTENT" in J
   and "LinearLayout.LayoutParams.MATCH_PARENT,\n" in J)
ok("box 用 addView(input, lp) 带明确 lp", "box.addView(input, lp)" in J)
ok("padding 收紧", "box.setPadding(32, 12, 32, 0)" in J)

print("\n=== 不拦死入口 ===")
ok("onShow 接管保存按钮", ".setOnShowListener" in J and "AlertDialog.BUTTON_POSITIVE" in J)
ok("空 token 只 Toast 不关窗",
   'Toast.makeText(a, "令牌不能为空"' in J
   and "return;                 // 不 dismiss，用户还能继续填" in J)
ok("保存失败也不关窗", "保存失败: " in J and "// 不关窗：绝不把用户挡在入口外" in J)
ok("成功才 dismiss", "dlg.dismiss();" in J and "kick(a, t, \"just-saved\")" in J)

print("\n=== config 双路径（保存一次就不再反复弹）===")
ok("候选含 APP 私有目录", "new File(c.getFilesDir(), \"config.json\")" in J)
ok("readToken 遍历两处", "for (File f : cfgCandidates(c))" in J)
ok("writeConfig 两处都写", "private static String writeConfig" in J
   and "java.nio.file.Files.write(f.toPath()" in J)
ok("两处都失败才抛", 'throw new Exception("两处 config 都写不进去")' in J)
ok("回执上报实际路径", 'r.put("config_path", configPathUsed(c))' in J)
ok("已有配置直接拉起不弹窗", 'kick(a, token, "existing")' in J
   and J.index('kick(a, token, "existing")') < J.index("ask(a);"))
ok("kick 统一启动与自检", "private static void kick(" in J
   and "BootService.start(a);" in J and "selfCheck(a, token, phase);" in J)

print("\n=== 权限不弹第二个窗 ===")
ok("只 Toast 提示权限", "建议到系统设置开「所有文件访问权限」" in J)
ok("没有第二个 AlertDialog", J.count("new AlertDialog.Builder(a)") == 1)

print("\n=== Kotlin 备用线一致 ===")
ok("Kotlin 无 setMessage", ".setMessage(" not in K)
ok("Kotlin 可取消", ".setCancelable(true)" in K and ".setCancelable(false)" not in K)
ok("Kotlin 取消/保存两个按钮", '.setNegativeButton("取消")' in K
   and '.setPositiveButton("保存", null)' in K)
ok("Kotlin 输入框 WRAP_CONTENT", "LinearLayout.LayoutParams.WRAP_CONTENT" in K)
ok("Kotlin 空 token 不关窗", "令牌不能为空" in K and "return@setOnClickListener" in K)
ok("Kotlin 也双写 config", "activity.filesDir" in K and "cfg.writeText(text)" in K)
ok("Kotlin 无残留语法错", ".setPositiveButton(\"保存\", null) { _, _ ->" not in K
   and '"稍后"' not in K)

print("\n=== agent.js 回退读私有目录 ===")
ok("config 不存在时回退", "context.getFilesDir().getAbsolutePath()" in A)
ok("回退发生在 beacon 之前",
   A.index("context.getFilesDir().getAbsolutePath()") < A.index('beacon("agent_boot"'))
ok("beacon 仍是第一证据", 'beacon("agent_boot"' in A)

print("\n=== 版本一致 ===")
ok("VERSION 2.6", open(os.path.join(ROOT, "VERSION")).read().strip() == "2.6")
ok("FirstRun app_version 2.6", 'r.put("app_version", "2.6")' in J)
ok("agent VERSION 2.6", 'var VERSION = "2.6";' in A)

print("\ntest_ui: %d passed（本地秒级，无需编译）" % passed)
