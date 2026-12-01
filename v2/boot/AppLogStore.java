// AppLogStore.java — 改写自 PokeClaw agents-io/PokeClaw (Apache-2.0)
//   原文件: utils/AppLogStore.kt + utils/XLog.java
// 保留：active/prev 双文件滚动、512KB 轮转、每条带时间/级别/线程/PID/堆栈。
// 改掉：Kotlin → Java 单文件；日志落 filesDir/app_logs/，供 LogViewActivity 导出。
// v2.1 新增：同一条日志同时镜像到 /sdcard/CyberHand/logs/app-YYYY-MM-DD.log。
//   原因：APP 私有 filesDir 里的 Java 日志，JS 引擎读起来不稳；镜像到公共目录后，
//   我下发一条 pull_logs 指令就能把「APP 自己写的日志」一起带回 GitHub，不再需要用户手动导出。
//
// 为什么需要它：Android 上 logcat 用户拿不到，出 bug 时只能靠猜。
// 这个文件让「排错」变成 APP 里能看、能导出、能被我远程指令读到的一等公民。
package com.cyberhand.boot;

import android.content.Context;
import android.os.Process;

import java.io.File;
import java.io.FileOutputStream;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

public final class AppLogStore {

    public static final String LOG_DIR = "app_logs";
    public static final String ACTIVE = "cyberhand-app.log";
    public static final String PREVIOUS = "cyberhand-app.prev.log";
    /** JS 侧 Log.sources() 会扫到这里，指令可读 */
    public static final String MIRROR_DIR = "/sdcard/CyberHand/logs";
    private static final long MAX_BYTES = 512L * 1024L;

    private static volatile Context ctx;
    private static final Object lock = new Object();

    private AppLogStore() {}

    public static void init(Context c) { ctx = c.getApplicationContext(); }

    public static File dir(Context c) {
        File d = new File(c.getFilesDir(), LOG_DIR);
        if (!d.exists()) d.mkdirs();
        return d;
    }

    public static File activeFile(Context c) { return new File(dir(c), ACTIVE); }
    public static File previousFile(Context c) { return new File(dir(c), PREVIOUS); }

    public static void i(String tag, String msg) { log("I", tag, msg, null); }
    public static void d(String tag, String msg) { log("D", tag, msg, null); }
    public static void w(String tag, String msg) { log("W", tag, msg, null); }
    public static void e(String tag, String msg) { log("E", tag, msg, null); }
    public static void e(String tag, String msg, Throwable t) { log("E", tag, msg, t); }

    public static void log(String level, String tag, String msg, Throwable tr) {
        Context c = ctx;
        if (c == null) return;
        String entry = build(level, tag, msg, tr);
        byte[] payload = entry.getBytes(java.nio.charset.StandardCharsets.UTF_8);
        synchronized (lock) {
            try {
                File active = activeFile(c);
                rotateIfNeeded(c, active, payload.length);
                try (FileOutputStream out = new FileOutputStream(active, true)) {
                    out.write(payload);
                    out.flush();
                }
                // v2.1：镜像一份到公共目录，供 JS 侧增量指令读取
                try {
                    File mdir = new File(MIRROR_DIR);
                    if (!mdir.exists()) mdir.mkdirs();
                    String d = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
                    try (FileOutputStream mo = new FileOutputStream(new File(mdir, "app-" + d + ".log"), true)) {
                        mo.write(payload);
                        mo.flush();
                    }
                } catch (Throwable ignored) {}
            } catch (Throwable ignored) {}
        }
        android.util.Log.println(levelToPriority(level), tag, entry.trim());
    }

    private static int levelToPriority(String l) {
        switch (l) {
            case "E": case "WTF": return android.util.Log.ERROR;
            case "W": return android.util.Log.WARN;
            case "D": return android.util.Log.DEBUG;
            case "V": return android.util.Log.VERBOSE;
            default: return android.util.Log.INFO;
        }
    }

    private static String build(String level, String tag, String msg, Throwable tr) {
        String ts = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss.SSS Z", Locale.US).format(new Date());
        StringBuilder b = new StringBuilder();
        b.append(ts).append(' ')
         .append(level).append('/').append(tag)
         .append(" [pid=").append(Process.myPid())
         .append(" tid=").append(Thread.currentThread().getName()).append("] ")
         .append(msg == null ? "" : msg).append('\n');
        if (tr != null) {
            StringWriter sw = new StringWriter();
            tr.printStackTrace(new PrintWriter(sw));
            b.append(sw.toString()).append('\n');
        }
        return b.toString();
    }

    /** PokeClaw 原逻辑：超过 512KB 就把 active 轮转成 prev。 */
    private static void rotateIfNeeded(Context c, File active, int incoming) {
        if (!active.exists() || active.length() + incoming <= MAX_BYTES) return;
        File prev = previousFile(c);
        if (prev.exists()) prev.delete();
        active.renameTo(prev);
    }

    /** 导出用：prev + active 拼成一份完整文本 */
    public static String readAll(Context c) {
        StringBuilder b = new StringBuilder();
        for (File f : new File[]{previousFile(c), activeFile(c)}) {
            if (!f.exists()) continue;
            try {
                b.append(new String(java.nio.file.Files.readAllBytes(f.toPath()),
                        java.nio.charset.StandardCharsets.UTF_8));
            } catch (Throwable ignored) {}
        }
        return b.toString();
    }

    public static void clear(Context c) {
        synchronized (lock) {
            File a = activeFile(c), p = previousFile(c);
            if (a.exists()) a.delete();
            if (p.exists()) p.delete();
        }
    }
}
