// custom-apk/kotlin/CyberHandService.kt
// 定制版前台服务：常驻通知 + WakeLock + 双闹钟。由 BootReceiver 或启动入口拉起。
// 状态：代码已写，未编译验证（沙盒无 Android SDK，且当前凭证已失效无法触发 CI）。

package com.cyberhand.assistant

import android.app.*
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.os.SystemClock
import androidx.core.app.NotificationCompat

class CyberHandService : Service() {

    companion object {
        const val CHANNEL_ID = "cyber-hand-keepalive"
        const val NOTIFICATION_ID = 4101
        const val ACTION_TICK = "com.cyberhand.assistant.TICK"
        const val REQUEST_MAIN = 4101
        const val REQUEST_WATCHDOG = 4102
        const val DEFAULT_INTERVAL_MS = 15 * 60 * 1000L
        const val WATCHDOG_MS = 30 * 60 * 1000L
        const val PREF = "cyber-hand"
        const val KEY_INTERVAL = "interval_ms"
    }

    private var wakeLock: PowerManager.WakeLock? = null

    override fun onCreate() {
        super.onCreate()
        createChannel()
        startForeground(NOTIFICATION_ID, buildNotification("待命中"))
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // 每次被闹钟拉起都重排下一次，进程被杀也不丢节奏
        scheduleBoth()
        if (intent?.action == ACTION_TICK) {
            acquireWake()
            // 真正执行由 AutoJs6 的脚本引擎发起；这里只保活与排程。
            // 守护脚本 daemon/daemon.js 由 AlarmReceiver 或启动入口运行。
            updateNotification("抓取中 · ${System.currentTimeMillis()}")
            releaseWake()
        }
        return START_STICKY   // 被系统杀掉后尽量重启
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        // 服务被销毁也留一个兜底闹钟，避免彻底不醒
        schedule(WATCHDOG_MS, REQUEST_WATCHDOG, ACTION_TICK)
        releaseWake()
        super.onDestroy()
    }

    private fun interval(): Long =
        getSharedPreferences(PREF, MODE_PRIVATE).getLong(KEY_INTERVAL, DEFAULT_INTERVAL_MS)

    fun scheduleBoth() {
        schedule(interval(), REQUEST_MAIN, ACTION_TICK)
        schedule(WATCHDOG_MS, REQUEST_WATCHDOG, ACTION_TICK)
    }

    private fun schedule(delayMs: Long, requestCode: Int, action: String) {
        val am = getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val intent = Intent(this, AlarmReceiver::class.java).setAction(action)
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M)
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        else PendingIntent.FLAG_UPDATE_CURRENT
        val pi = PendingIntent.getBroadcast(this, requestCode, intent, flags)
        val trigger = SystemClock.elapsedRealtime() + delayMs
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M)
            am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, trigger, pi)
        else
            am.setExact(AlarmManager.ELAPSED_REALTIME_WAKEUP, trigger, pi)
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(
                CHANNEL_ID, "赛博助手保活", NotificationManager.IMPORTANCE_LOW
            ).apply { description = "常驻通知，用于保持抓取服务存活" }
            getSystemService(NotificationManager::class.java).createNotificationChannel(ch)
        }
    }

    private fun buildNotification(text: String): Notification =
        NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle("赛博助手")
            .setContentText(text)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()

    private fun updateNotification(text: String) {
        getSystemService(NotificationManager::class.java)
            .notify(NOTIFICATION_ID, buildNotification(text))
    }

    private fun acquireWake() {
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "cyber-hand:tick")
            .also { it.acquire(10 * 60 * 1000L) }
    }

    private fun releaseWake() {
        wakeLock?.let { if (it.isHeld) it.release() }
        wakeLock = null
    }
}
