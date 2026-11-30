// custom-apk/kotlin/BootReceiver.kt
// 开机 / 更新后重新排闹钟。模块版没有这个接收器，只能靠宿主的自启动设置。
package com.cyberhand.assistant

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED ||
            intent.action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            val i = Intent(context, CyberHandService::class.java)
                .setAction(CyberHandService.ACTION_TICK)
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O)
                context.startForegroundService(i)
            else
                context.startService(i)
        }
    }
}
