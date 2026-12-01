// CyberHandService.kt — 软件自己的「手」。
//
// 2026-12-01 重新设计：旧版只保活、只排闹钟，注释写着「真正执行由引擎发起」，
// 但根本没人发起 —— 所以装完的 APP 是哑的，指令躺在仓库里没人抓。
// 现在这个服务每次被拉起都：
//   1) 起前台通知（Android 8+ 后台启动服务的合法前提，跑完就停，不常驻）
//   2) 显式启动上游 ScriptExecutionIntentService，把 once.js 交给 AutoJs6 引擎执行
//   3) once.js 自己抓私有仓 commands/ → 认领 → eval → 回执 → 日志 → 排下一次
//   4) 重排原生闹钟兜底（JS 层 tasks 模块失效/进程被杀也能醒）
//
// 用反射拿上游类，避免与上游源码产生编译期强耦合。
package com.cyberhand.assistant

import android.app.*
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import java.io.File

class CyberHandService : Service() {

    companion object {
        const val CHANNEL_ID = "cyber-hand"
        const val NOTIFICATION_ID = 4101
        const val ACTION_TICK = "com.cyberhand.assistant.TICK"
        const val ACTION_SETUP = "com.cyberhand.assistant.SETUP"
        const val PREF = "cyber-hand"
        const val KEY_BOOTED = "booted"
        const val DEFAULT_INTERVAL_MS = 15 * 60 * 1000L
        const val EXTRA_SCRIPT = "cyber_hand_script"

        fun start(context: Context, script: String) {
            val i = Intent(context, CyberHandService::class.java)
                .setAction(if (script == "setup.js") ACTION_SETUP else ACTION_TICK)
                .putExtra(EXTRA_SCRIPT, script)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
                context.startForegroundService(i)
            else
                context.startService(i)
        }
    }

    private var wakeLock: PowerManager.WakeLock? = null
    private val handler = Handler(Looper.getMainLooper())

    override fun onCreate() {
        super.onCreate()
        createChannel()
        startForeground(NOTIFICATION_ID, buildNotification("赛博助手 · 待命"))
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        scheduleNext()
        val script = intent?.getStringExtra(EXTRA_SCRIPT) ?: "once.js"
        acquireWake()
        updateNotification("赛博助手 · 执行 $script")
        val ok = launchScript(script)
        appendLog("launch $script -> $ok")
        updateNotification(if (ok) "赛博助手 · $script 已交给引擎" else "赛博助手 · 启动失败，见日志")

        // 不常驻：给引擎一点启动时间就退，前台通知随之消失。
        // 下一次由原生闹钟 / 开机广播 / APP 再次打开拉起。
        handler.postDelayed({
            releaseWake()
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
        }, 8000L)
        return START_NOT_STICKY
    }

    /** 把脚本交给 AutoJs6 自带的 ScriptExecutionIntentService（path extra） */
    private fun launchScript(script: String): Boolean {
        return try {
            val dir = File(filesDir, "cyber-hand")
            val file = File(dir, "daemon/$script")
            if (!file.exists()) {
                appendLog("MISSING ${file.absolutePath}")
                return false
            }
            val clazz = Class.forName("org.autojs.autojs.external.ScriptExecutionIntentService")
            val i = Intent(this, clazz).putExtra("path", file.absolutePath)
            startService(i)
            true
        } catch (e: Throwable) {
            appendLog("launchScript ERROR: ${e.javaClass.name}: ${e.message}")
            false
        }
    }

    private fun scheduleNext() {
        try {
            val am = getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val pi = PendingIntent.getBroadcast(
                this, 4102,
                Intent(this, CyberHandReceiver::class.java).setAction(CyberHandReceiver.ACTION_ALARM),
                PendingIntent.FLAG_UPDATE_CURRENT or
                    (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0)
            )
            val at = SystemClock.elapsedRealtime() + DEFAULT_INTERVAL_MS
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M)
                am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, pi)
            else
                am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, pi)
            appendLog("next tick in ${DEFAULT_INTERVAL_MS / 60000} min")
        } catch (e: Throwable) {
            appendLog("scheduleNext ERROR: ${e.message}")
        }
    }

    private fun acquireWake() {
        try {
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "cyberhand:tick")
            wakeLock?.acquire(30000L)
        } catch (e: Throwable) { /* 拿不到就算了，不阻断执行 */ }
    }

    private fun releaseWake() {
        try { if (wakeLock?.isHeld == true) wakeLock?.release() } catch (e: Throwable) {}
        wakeLock = null
    }

    private fun appendLog(s: String) {
        try {
            val f = File(filesDir, "cyber-hand/bootstrap.log")
            f.parentFile?.mkdirs()
            f.appendText("${System.currentTimeMillis()} $s\n")
        } catch (e: Throwable) {}
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(CHANNEL_ID, "赛博助手", NotificationManager.IMPORTANCE_LOW)
            ch.setShowBadge(false)
            (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager)
                .createNotificationChannel(ch)
        }
    }

    private fun buildNotification(text: String): Notification =
        NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download_done)
            .setContentTitle("赛博助手")
            .setContentText(text)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()

    private fun updateNotification(text: String) {
        try {
            (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager)
                .notify(NOTIFICATION_ID, buildNotification(text))
        } catch (e: Throwable) {}
    }

    override fun onBind(intent: Intent?): IBinder? = null
}
