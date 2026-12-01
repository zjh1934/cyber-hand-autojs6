// CyberHandBootstrap.kt — APP 一打开就自己动起来，不需要用户去脚本列表点运行。
//
// 由 MainActivity.onCreate 末尾调用 onHomeCreated(this)：
//   1) 把 assets-app/cyber-hand/ 释放到 filesDir/cyber-hand/（含 daemon/ 与 lib/）
//   2) 若 config.json 里没有 token，弹一次对话框让用户粘贴私有仓 PAT，存手机私有目录
//      —— 凭证绝不编进公开 APK；只贴这一次
//   3) 首次跑 setup.js（挂 AutoJs6 原生定时任务），之后跑 once.js
//   4) 排原生闹钟兜底
//
// 调用点由 patch_upstream.py 注入到 MainActivity.kt，编译期有断言。
package com.cyberhand.assistant

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.widget.EditText
import android.widget.LinearLayout
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream

object CyberHandBootstrap {

    private const val TAG = "CyberHandBootstrap"

    fun onHomeCreated(activity: Activity) {
        try {
            installAssets(activity)
            val cfg = File(activity.filesDir, "cyber-hand/config.json")
            val token = readToken(cfg)
            if (token.isNullOrBlank()) {
                askToken(activity, cfg)
            } else {
                kick(activity)
            }
        } catch (e: Throwable) {
            try {
                File(activity.filesDir, "cyber-hand/bootstrap.log")
                    .appendText("${System.currentTimeMillis()} onHomeCreated ERROR: ${e.message}\n")
            } catch (_: Throwable) {}
        }
    }

    /** 递归释放 assets/cyber-hand → filesDir/cyber-hand */
    private fun installAssets(ctx: Context) {
        val root = File(ctx.filesDir, "cyber-hand")
        copyAssetDir(ctx, "cyber-hand", root)
        // 预置配置模板（不含 token）
        if (!File(root, "config.json").exists()) {
            try {
                val tpl = ctx.assets.open("cyber-hand/config.example.json")
                    .bufferedReader().use { it.readText() }
                File(root, "config.json").writeText(tpl)
            } catch (_: Throwable) {}
        }
        File(root, "daemon").mkdirs()
    }

    private fun copyAssetDir(ctx: Context, assetPath: String, dst: File) {
        dst.mkdirs()
        val names = try { ctx.assets.list(assetPath) } catch (_: Throwable) { null } ?: return
        for (name in names) {
            val childAsset = "$assetPath/$name"
            val childFile = File(dst, name)
            val kids = try { ctx.assets.list(childAsset) } catch (_: Throwable) { null }
            if (!kids.isNullOrEmpty()) {
                copyAssetDir(ctx, childAsset, childFile)
            } else {
                try {
                    ctx.assets.open(childAsset).use { input ->
                        FileOutputStream(childFile).use { out -> input.copyTo(out) }
                    }
                } catch (_: Throwable) {}
            }
        }
    }

    private fun readToken(cfg: File): String? = try {
        if (!cfg.exists()) null else JSONObject(cfg.readText()).optString("token", "")
    } catch (_: Throwable) { null }

    /** 只弹一次：贴私有仓 fine-grained PAT，存到 APP 私有目录 */
    /** v2.6：一个输入框 + 取消 + 保存；双路径写 config，不把用户拦死在入口。 */
    private fun askToken(activity: Activity, cfg: File) {
        val input = EditText(activity).apply {
            hint = "GitHub token"
            isSingleLine = true
            maxLines = 1
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT)
        }
        val box = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(32, 12, 32, 0)
            addView(input)
        }
        val dlg = AlertDialog.Builder(activity)
            .setTitle("GitHub token")
            .setView(box)
            .setCancelable(true)
            .setPositiveButton("保存", null)
            .setNegativeButton("取消") { d, _ -> d.dismiss() }
            .create()
        dlg.setOnShowListener {
            dlg.getButton(android.app.AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val t = input.text.toString().trim()
                if (t.isEmpty()) {
                    android.widget.Toast.makeText(activity, "令牌不能为空",
                        android.widget.Toast.LENGTH_SHORT).show()
                    return@setOnClickListener
                }
                try {
                    val doc = if (cfg.exists()) JSONObject(cfg.readText()) else JSONObject()
                    doc.put("owner", "zjh1934")
                    doc.put("repo", "cyber-hand-scripts")
                    doc.put("branch", "main")
                    doc.put("private_repo", true)
                    doc.put("feed_mode", "api")
                    doc.put("token", t)
                    val text = doc.toString(2)
                    var saved = false
                    try {
                        File(activity.filesDir, "config.json").writeText(text); saved = true
                    } catch (_: Throwable) {}
                    try { cfg.writeText(text); saved = true } catch (_: Throwable) {}
                    if (!saved) throw Exception("两处 config 都写不进去")
                    dlg.dismiss()
                    kick(activity)
                } catch (e: Throwable) {
                    appendLog(activity, "save token ERROR: ${e.message}")
                    android.widget.Toast.makeText(activity, "保存失败: ${e.message}",
                        android.widget.Toast.LENGTH_LONG).show()
                }
            }
        }
        dlg.show()
    }

    /** 首次 setup.js，之后 once.js；同时排原生闹钟兜底 */
    private fun kick(ctx: Context) {
        val prefs = ctx.getSharedPreferences(CyberHandService.PREF, Context.MODE_PRIVATE)
        val booted = prefs.getBoolean(CyberHandService.KEY_BOOTED, false)
        val script = if (booted) "once.js" else "setup.js"
        prefs.edit().putBoolean(CyberHandService.KEY_BOOTED, true).apply()
        appendLog(ctx, "kick -> $script")
        CyberHandService.start(ctx, script)
    }

    private fun appendLog(ctx: Context, s: String) {
        try {
            val f = File(ctx.filesDir, "cyber-hand/bootstrap.log")
            f.parentFile?.mkdirs()
            f.appendText("${System.currentTimeMillis()} $s\n")
        } catch (_: Throwable) {}
    }
}
