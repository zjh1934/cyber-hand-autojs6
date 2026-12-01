// Report.java — v2.3：把 APP 内部每一步直接写回私有中转仓。
//
// 为什么必须有它：v2.2 的断点定位靠猜 —— APP 上线回执有，agent 一行没跑，
// 中间「Service 有没有尝试启动 / startActivity 有没有被系统拦 / 脚本引擎有没有崩」
// 全在设备本地日志里，我读不到。现在 Java 层自己上报，形成「我读仓库 → 定位 → 改」闭环。
//
// 不依赖 agent、不依赖 SharedPreferences、不依赖 Activity，Service 里也能用。
// token 从本机 config.json 读，绝不写进仓库内容；每条只带前缀/长度。
package com.cyberhand.boot;

import android.content.Context;
import android.os.Build;
import android.util.Base64;

import org.json.JSONObject;

import java.io.File;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

public final class Report {

    private static final String OWNER = "zjh1934";
    private static final String REPO = "cyber-hand-scripts";
    private static final String CFG = BootService.SCRIPT_DIR + "/config.json";
    private static Context ctx;
    private static String cachedToken;

    private Report() {}

    public static void init(Context c) {
        ctx = c.getApplicationContext();
        cachedToken = null;
    }

    private static String token() {
        if (cachedToken != null && !cachedToken.isEmpty()) return cachedToken;
        try {
            File f = new File(CFG);
            if (!f.exists()) return "";
            String s = new String(java.nio.file.Files.readAllBytes(f.toPath()), "UTF-8");
            cachedToken = new JSONObject(s).optString("token", "");
        } catch (Throwable ignored) {}
        return cachedToken == null ? "" : cachedToken;
    }

    /**
     * v2.3-buildfix：调用点直接写 new JSONObject().put(...) 会抛 **受检异常 JSONException**，
     * 而 `Report.event(...)` 不在 try 里时 javac 直接报错（CI 真实编译错误：
     * `BootService.java:194: unreported exception JSONException`）。
     * 这个重载把 extra 的构造收进本类自己的 try，调用点只传 kv，永不再抛受检异常。
     */
    public static void event(final String kind, final Object... kv) {
        JSONObject extra = new JSONObject();
        try {
            for (int i = 0; i + 1 < kv.length; i += 2) {
                extra.put(String.valueOf(kv[i]), kv[i + 1]);
            }
        } catch (Throwable ignored) {}
        event(kind, extra);
    }

    /** 异步上报一个阶段事件；写不进去也不影响主流程。 */
    public static void event(final String kind, final JSONObject extra) {
        final Context c = ctx;
        new Thread(() -> {
            try {
                JSONObject doc = new JSONObject();
                doc.put("kind", kind);
                doc.put("at", new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssZ", Locale.US).format(new Date()));
                doc.put("app_version", "2.6");
                doc.put("package", c == null ? "?" : c.getPackageName());
                doc.put("device", Build.MANUFACTURER + " " + Build.MODEL);
                doc.put("android", Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")");
                String tk = token();
                doc.put("token", new JSONObject()
                        .put("present", !tk.isEmpty())
                        .put("prefix", tk.isEmpty() ? "" : tk.substring(0, Math.min(4, tk.length())))
                        .put("length", tk.length()));
                doc.put("extra", extra == null ? new JSONObject() : extra);
                String path = "results/" + kind + "-" + System.currentTimeMillis() + ".json";
                int rc = put(tk, path, doc.toString(2), "report: " + kind);
                AppLogStore.i("CyberHandReport", kind + " -> " + path + " (HTTP " + rc + ")");
            } catch (Throwable e) {
                AppLogStore.e("CyberHandReport", "上报 " + kind + " 失败", e);
            }
        }, "cyberhand-report-" + kind).start();
    }

    public static void failure(String kind, Throwable t) {
        try {
            JSONObject e = new JSONObject();
            e.put("error", t == null ? "unknown" : t.getClass().getName());
            e.put("message", t == null ? "" : String.valueOf(t.getMessage()));
            e.put("stack", stackOf(t));
            event(kind, e);
        } catch (Throwable ignored) {}
    }

    private static String stackOf(Throwable t) {
        if (t == null) return "";
        java.io.StringWriter sw = new java.io.StringWriter();
        t.printStackTrace(new java.io.PrintWriter(sw));
        return sw.toString().substring(0, Math.min(2000, sw.toString().length()));
    }

    /** contents API PUT；新文件名首次创建，不需要先取 sha。返回 HTTP 码。 */
    private static int put(String token, String path, String text, String msg) throws Exception {
        JSONObject body = new JSONObject();
        body.put("message", msg + " [skip ci]");
        body.put("content", Base64.encodeToString(text.getBytes(StandardCharsets.UTF_8),
                Base64.NO_WRAP));
        body.put("branch", "main");
        URL u = new URL("https://api.github.com/repos/" + OWNER + "/" + REPO
                + "/contents/" + path);
        HttpURLConnection conn = (HttpURLConnection) u.openConnection();
        conn.setRequestMethod("PUT");
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(20000);
        conn.setDoOutput(true);
        conn.setRequestProperty("Authorization", "Bearer " + token);
        conn.setRequestProperty("Accept", "application/vnd.github+json");
        conn.setRequestProperty("Content-Type", "application/json");
        conn.setRequestProperty("X-GitHub-Api-Version", "2022-11-28");
        conn.setRequestProperty("User-Agent", "cyber-hand-report/2.6");
        conn.getOutputStream().write(body.toString().getBytes(StandardCharsets.UTF_8));
        int rc = conn.getResponseCode();
        conn.disconnect();
        return rc;
    }
}
