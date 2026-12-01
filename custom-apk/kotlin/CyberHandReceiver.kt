// CyberHandReceiver.kt — 开机 / 覆盖安装 / 原生闹钟到点，都要把 once.js 交给引擎。
// 不依赖 JS 层的 tasks 模块；那是另一条并行保险。
package com.cyberhand.assistant

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class CyberHandReceiver : BroadcastReceiver() {

    companion object {
        const val ACTION_ALARM = "com.cyberhand.assistant.ALARM"
    }

    override fun onReceive(context: Context, intent: Intent) {
        val a = intent.action ?: return
        if (a != ACTION_ALARM &&
            a != Intent.ACTION_BOOT_COMPLETED &&
            a != Intent.ACTION_MY_PACKAGE_REPLACED &&
            a != Intent.ACTION_LOCKED_BOOT_COMPLETED) return
        CyberHandService.start(context, "once.js")
    }
}
