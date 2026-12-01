// KeepAlive.java — 改写自 PokeClaw service/KeepAliveJobService.kt (Apache-2.0)
// 15 分钟看门狗：agent.js 每轮写心跳时间戳，超时就重新拉起 BootService。
// setPersisted(true) 让它在重启后依然注册。
package com.cyberhand.boot;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;

public class KeepAlive extends JobService {

    private static final int JOB_ID = 10086;
    private static final long INTERVAL_MS = 15 * 60 * 1000L;
    public static final String PREF = "cyberhand";
    public static final String KEY_HEARTBEAT = "agent_heartbeat_ms";
    /** 超过 35 分钟没有心跳就认为 agent 死了 */
    private static final long STALE_MS = 35 * 60 * 1000L;

    public static void schedule(Context c) {
        try {
            JobScheduler js = (JobScheduler) c.getSystemService(Context.JOB_SCHEDULER_SERVICE);
            if (js == null) return;
            if (js.getPendingJob(JOB_ID) != null) return;
            JobInfo info = new JobInfo.Builder(JOB_ID,
                    new ComponentName(c, KeepAlive.class))
                    .setPeriodic(INTERVAL_MS)
                    .setPersisted(true)
                    .build();
            int r = js.schedule(info);
            AppLogStore.i("CyberHandKeepAlive", "schedule -> " + r);
        } catch (Throwable e) {
            AppLogStore.e("CyberHandKeepAlive", "schedule 失败", e);
        }
    }

    public static void cancel(Context c) {
        try {
            JobScheduler js = (JobScheduler) c.getSystemService(Context.JOB_SCHEDULER_SERVICE);
            if (js != null) js.cancel(JOB_ID);
        } catch (Throwable ignored) {}
    }

    /** agent.js 通过 config 里的 bridge 或写共享文件更新；这里读的是 APP 私有 pref */
    public static void markAlive(Context c) {
        SharedPreferences p = c.getSharedPreferences(PREF, Context.MODE_PRIVATE);
        p.edit().putLong(KEY_HEARTBEAT, System.currentTimeMillis()).apply();
    }

    @Override
    public boolean onStartJob(JobParameters params) {
        AppLogStore.init(this);
        SharedPreferences p = getSharedPreferences(PREF, Context.MODE_PRIVATE);
        long last = p.getLong(KEY_HEARTBEAT, 0L);
        long age = System.currentTimeMillis() - last;
        AppLogStore.i("CyberHandKeepAlive", "tick, 心跳年龄 " + (age / 1000) + "s");
        if (last == 0 || age > STALE_MS) {
            AppLogStore.w("CyberHandKeepAlive", "agent 疑似已死，重新拉起");
            try { BootService.start(this); }
            catch (Throwable e) { AppLogStore.e("CyberHandKeepAlive", "拉起失败", e); }
        }
        return false;
    }

    @Override
    public boolean onStopJob(JobParameters params) { return true; }
}
