// custom-apk/kotlin/AlarmReceiver.kt
// 系统闹钟到点 → 拉起前台服务 → 服务重排下一次闹钟。进程被杀也能醒。
package com.cyberhand.assistant

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build

class AlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val i = Intent(context, CyberHandService::class.java)
            .setAction(CyberHandService.ACTION_TICK)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
            context.startForegroundService(i)
        else
            context.startService(i)
    }
}
