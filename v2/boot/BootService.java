// BootService.java — 改写自 大肥鱼 Yihua666666/dafeiyu-phone (MIT)
//   原文件: app/DafeiyuBoot/src/com/deepseek/dafeiyu/boot/BootService.java
//   https://github.com/Yihua666666/dafeiyu-phone
//
// v2.7：只保留两件事 —— ① 从 assets 释放 agent.js/config.json 到 /sdcard，
// ② 调一次 DirectRunner 把脚本跑起来。开机自启、三次重试、看门狗全部移除。
// 这类保活不是现阶段目标；核心是「我下发指令 → 手机执行 → 结果回写私有仓」。
package com.cyberhand.boot;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.IBinder;
import android.provider.Settings;
import android.util.Log;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;

public class BootService extends Service {

    private static final String TAG = "CyberHandBoot";
    private static final String CHANNEL = "cyber_hand_boot";
    private static final String CHANNEL_ALERT = "cyber_hand_boot_alert";
    private static final int NOTIFY_ID = 6021;
    private static final int FALLBACK_ID = 6022;

    /** 与 v2/js/config.example.json 里的 script_dir 一致 */
    public static final String SCRIPT_DIR = "/sdcard/CyberHand";
    public static final String AGENT = SCRIPT_DIR + "/agent.js";

    @Override
    public void onCreate() {
        super.onCreate();
        AppLogStore.init(this);
        Report.init(this);
        AppLogStore.i(TAG, "BootService.onCreate");
        createChannel();
        startForeground(NOTIFY_ID, notification("赛博助手启动中", "正在释放守护脚本"));
        new Thread(this::boot, "cyberhand-boot-launch").start();
    }

    private void boot() {
        String path = installOverlay();
        AppLogStore.i(TAG, "overlay -> " + path);
        try {
            org.json.JSONObject files = new org.json.JSONObject();
            for (String n : new String[]{"agent.js", "lib/relay.js", "lib/log.js",
                    "lib/ticket.js", "config.json", "pull_logs.js"}) {
                File f = new File(path, n);
                files.put(n, new org.json.JSONObject()
                        .put("exists", f.exists()).put("bytes", f.length()));
            }
            Report.event("boot_start", "overlay_root", path, "files", files);
        } catch (Throwable ignored) {}
        // v2.7：现阶段不做开机自启 / JobScheduler 看门狗 / 三次延迟重试。
        // 用户要的是「这条手去干活」，不是让手机一天到晚跑保活脚本。
        // APP 打开 → 释放 overlay → 一次拉起 agent → agent 抓指令执行，仅此而已。
        DirectRunner.runAll(this, path + "/agent.js", "open-app");
        stopSelf();
    }

    /** assets/cyber-hand/ 递归释放到 /sdcard/CyberHand/（失败则退回 getExternalFilesDir） */
    private String installOverlay() {
        File root = new File(SCRIPT_DIR);
        try {
            if (!root.exists() && !root.mkdirs()) throw new IllegalStateException("mkdirs failed");
            copyAssetDir("cyber-hand", root);
            if (new File(root, "agent.js").exists()) return SCRIPT_DIR;
        } catch (Throwable e) {
            AppLogStore.e(TAG, "sdcard 释放失败，改用外部私有目录", e);
        }
        try {
            File alt = new File(getExternalFilesDir(null), "CyberHand");
            if (!alt.exists()) alt.mkdirs();
            copyAssetDir("cyber-hand", alt);
            return alt.getAbsolutePath();
        } catch (Throwable e) {
            AppLogStore.e(TAG, "备用目录也失败", e);
            return SCRIPT_DIR;
        }
    }

    private void copyAssetDir(String assetPath, File dst) throws Exception {
        if (!dst.exists() && !dst.mkdirs()) throw new IllegalStateException("mkdirs " + dst);
        String[] names = getAssets().list(assetPath);
        if (names == null) return;
        for (String name : names) {
            String childAsset = assetPath + "/" + name;
            File childFile = new File(dst, name);
            String[] kids = getAssets().list(childAsset);
            if (kids != null && kids.length > 0) {
                copyAssetDir(childAsset, childFile);
            } else {
                // v2.1：config.json 绝不整体覆盖 —— 否则每次开机都把用户填的 PAT 冲掉，
                // agent 会读不到 token，表现就是「装上了但不连仓库」。
                if (name.equals("config.json")) { mergeConfig(childAsset, childFile); continue; }
                try (InputStream in = getAssets().open(childAsset);
                     FileOutputStream out = new FileOutputStream(childFile)) {
                    byte[] buf = new byte[8192];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                }
            }
        }
    }

    /** 合并默认配置：保留用户已填的 token，只补新增/缺失字段 */
    private void mergeConfig(String assetPath, File dst) {
        try {
            org.json.JSONObject merged = new org.json.JSONObject(readAsset(assetPath));
            if (dst.exists()) {
                String old = new String(java.nio.file.Files.readAllBytes(dst.toPath()), "UTF-8");
                org.json.JSONObject existing = new org.json.JSONObject(old);
                java.util.Iterator<String> it = existing.keys();
                while (it.hasNext()) {
                    String k = it.next();
                    merged.put(k, existing.get(k));
                }
            }
            java.nio.file.Files.write(dst.toPath(), merged.toString(2).getBytes("UTF-8"));
            AppLogStore.i(TAG, "config 合并完成（token 保留）");
        } catch (Throwable e) {
            AppLogStore.e(TAG, "config 合并失败", e);
        }
    }

    private String readAsset(String assetPath) throws Exception {
        try (InputStream in = getAssets().open(assetPath)) {
            java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
            return new String(bos.toByteArray(), "UTF-8");
        }
    }

    /** 关键：用上游原生 ShortcutActivity 跑脚本，不自己造引擎、不反射 Service。 */
    private Intent agentIntent(String dir) {
        Intent intent = new Intent();
        intent.setClassName(getPackageName(),
                "org.autojs.autojs.external.shortcut.ShortcutActivity");
        intent.putExtra("path", dir + "/agent.js");
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_CLEAR_TOP
                | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
        return intent;
    }

    /**
     * v2.3 根因修复：v2.2 在这里从**前台 Service** 调 startActivity(ShortcutActivity)。
     * Android 10+（真机是 Android 17 / 小米）对后台启动 Activity 是**静默拒绝**，
     * startActivity 不抛异常 → catch 永远不进 → 连 showFallback 通知都不会发，
     * 于是「APP 上线回执有、agent 一行没跑、用户也看不到任何提示」。
     *
     * 现在主路径改成：直接调宿主公开的 ScriptIntents.handleIntent()，
     * 由 AutoJs6 自己在 Service 上下文里执行脚本，**完全不开 Activity**。
     * 每一步上报回私有仓；失败才退回通知兜底。
     */
    /** MIUI 等拦截后台启动 Activity 时，给用户一个一发即中的通知，而不是静默失败。 */
    private void showFallback(String dir) {
        try {
            PendingIntent pi = PendingIntent.getActivity(this, 1, agentIntent(dir),
                    PendingIntent.FLAG_UPDATE_CURRENT | pendingFlags());
            Notification.Builder b = Build.VERSION.SDK_INT >= 26
                    ? new Notification.Builder(this, CHANNEL_ALERT)
                    : new Notification.Builder(this);
            b.setSmallIcon(android.R.drawable.ic_menu_compass)
                    .setContentTitle("赛博助手还没起来")
                    .setContentText("系统拦住了后台启动，点一下把它拉起来")
                    .setContentIntent(pi)
                    .setAutoCancel(true);
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(FALLBACK_ID, b.build());
        } catch (Throwable e) {
            AppLogStore.e(TAG, "兜底通知失败", e);
        }
    }

    private int pendingFlags() {
        return Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0;
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm == null) return;
            NotificationChannel low = new NotificationChannel(
                    CHANNEL, "赛博助手启动", NotificationManager.IMPORTANCE_LOW);
            low.setDescription("开机后拉起守护脚本");
            low.enableVibration(false);
            nm.createNotificationChannel(low);
            NotificationChannel alert = new NotificationChannel(
                    CHANNEL_ALERT, "赛博助手启动提醒", NotificationManager.IMPORTANCE_HIGH);
            alert.setDescription("系统拦截后台启动时点一下手动启动");
            nm.createNotificationChannel(alert);
        }
    }

    private Notification notification(String title, String text) {
        Intent open = new Intent(this, LogViewActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open,
                PendingIntent.FLAG_UPDATE_CURRENT | pendingFlags());
        Notification.Builder b = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(this, CHANNEL)
                : new Notification.Builder(this);
        return b.setSmallIcon(android.R.drawable.ic_menu_compass)
                .setContentTitle(title).setContentText(text)
                .setContentIntent(pi).setOngoing(true).setOnlyAlertOnce(true).build();
    }

    private void updateNotification(String title, String text) {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(NOTIFY_ID, notification(title, text));
        } catch (Throwable e) {
            AppLogStore.e(TAG, "通知更新失败", e);
        }
    }

    private void sleep(long ms) {
        try { Thread.sleep(ms); } catch (InterruptedException ignored) {}
    }

    public static void start(Context c) {
        Intent i = new Intent(c, BootService.class);
        if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i);
        else c.startService(i);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        return START_NOT_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }
}
