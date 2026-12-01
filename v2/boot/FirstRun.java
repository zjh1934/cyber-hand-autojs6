// FirstRun.java — APP 一打开就检查配置；没有 PAT 弹一次对话框，填完自动拉起守护。
//
// v2.3 修的三个真 bug（都是「装上了却不连仓库」的根因）：
//   1) 旧版手写 8 个字段生成 config.json，缺 feed_mode / commands_dir 等一堆字段；
//      现在从 assets 里的完整模板合并，只覆盖 token。
//   2) 弹窗说「fine-grained PAT（ghp_…）」自相矛盾：fine-grained 是 github_pat_ 开头，
//      而 agent.js 只认 ghp_ 开头 —— 用户按提示填就必被拒。现在两边都放宽。
//   3) 旧版保存完 PAT 就结束，没有任何「设备上线」信号，我这边永远分不清
//      没装 / 装了没开 / 开了没网 / PAT 填错。现在**保存那一刻用 Java 层直接写一条
//      results/device-online-<ts>.json 回私有仓**，不依赖 agent 是否已经起来。
//      这条回执就是我判断真机链路的唯一可靠信号。
//
// 凭证只写本机 /sdcard/CyberHand/config.json，绝不编进 APK / 公开仓。
package com.cyberhand.boot;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.util.Base64;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.File;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

public final class FirstRun {

    private static final String CFG = BootService.SCRIPT_DIR + "/config.json";
    private static final String TAG = "CyberHandFirstRun";
    private static final String OWNER = "zjh1934";
    private static final String REPO = "cyber-hand-scripts";

    private FirstRun() {}

    public static void check(Activity a) {
        AppLogStore.init(a);
        Report.init(a);
        try {
            String token = readToken(a);
            if (token != null && looksLikeToken(token)) {
                AppLogStore.i(TAG, "配置已存在，直接拉起");
                kick(a, token, "existing");
                return;
            }
            if (token != null && !token.isEmpty()) {
                AppLogStore.w(TAG, "已有 token 但前缀不认识，仍尝试拉起并自检");
                kick(a, token, "unknown-prefix");
                return;
            }
            ask(a);
        } catch (Throwable e) {
            AppLogStore.e(TAG, "check 失败", e);
        }
    }

    /** 启动 + 自检三处共用，避免改弹窗时漏掉某条路径。 */
    private static void kick(Activity a, String token, String phase) {
        BootService.start(a);          // 释放 overlay + 一次拉起 agent
        launchFromActivity(a);         // Activity 前台兜底再拉一次（agent 本地锁去重）
        selfCheck(a, token, phase);    // 上线自检回执
    }

    /** 接受 classic(ghp_) / fine-grained(github_pat_) / OAuth(gho_) / 用户级(ghu_) */
    private static boolean looksLikeToken(String t) {
        return t.startsWith("ghp_") || t.startsWith("github_pat_")
                || t.startsWith("gho_") || t.startsWith("ghu_");
    }

    /** 两处候选：/sdcard（agent.js 优先）与 APP 私有目录（永远可写）。 */
    private static File[] cfgCandidates(Context c) {
        return new File[]{
            new File(BootService.SCRIPT_DIR + "/config.json"),
            new File(c.getFilesDir(), "config.json")
        };
    }

    private static String readToken(Context c) throws Exception {
        for (File f : cfgCandidates(c)) {
            if (!f.exists()) continue;
            String s = new String(java.nio.file.Files.readAllBytes(f.toPath()), "UTF-8");
            String t = new JSONObject(s).optString("token", "");
            if (!t.isEmpty()) return t;
        }
        return null;
    }

    /**
     * v2.6 根因修复：Android 11+ 没开「所有文件访问权限」时 /sdcard 可能写不进去，
     * 旧版只写那一处、失败就 Toast → 下次打开又弹窗 → 用户被死死拦在入口。
     * 现在两处都写（至少私有目录必成功），保存一次就再也不会反复弹。
     */
    private static String writeConfig(Context c, String text) throws Exception {
        String ok = null;
        for (File f : cfgCandidates(c)) {
            try {
                File parent = f.getParentFile();
                if (parent != null && !parent.exists()) parent.mkdirs();
                java.nio.file.Files.write(f.toPath(), text.getBytes("UTF-8"));
                ok = f.getAbsolutePath();
            } catch (Throwable ignored) {}
        }
        if (ok == null) throw new Exception("两处 config 都写不进去");
        return ok;
    }

    private static String configPathUsed(Context c) {
        for (File f : cfgCandidates(c)) if (f.exists()) return f.getAbsolutePath();
        return "(无)";
    }

    /** 从 assets 的完整模板生成 config，只覆盖 token / 版本 / 轮询间隔 */
    private static String buildConfig(Activity a, String token) throws Exception {
        JSONObject c;
        try (InputStream in = a.getAssets().open("cyber-hand/config.json")) {
            java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
            c = new JSONObject(new String(bos.toByteArray(), "UTF-8"));
        }
        c.put("token", token);
        c.put("version", "2.7");
        c.put("owner", OWNER);
        c.put("repo", REPO);
        c.put("branch", "main");
        c.put("private_repo", true);
        c.put("feed_mode", "api");
        c.put("poll_interval_minutes", 2);
        c.put("http_timeout_ms", 25000);
        c.put("script_dir", BootService.SCRIPT_DIR);
        return c.toString(2);
    }

    /**
     * v2.5：用户「打开 APP」这一刻是合法前台交互，也是三条启动路径最可能全部生效的时机。
     * 交给 DirectRunner：主路径反射上游 Scripts.run（绕开 prepareLaunch/PathChecker），
     * 再加 handleIntent 与 ShortcutActivity 兜底；agent.js 本地锁负责去重。
     */
    private static void launchFromActivity(Activity a) {
        DirectRunner.runAll(a, BootService.SCRIPT_DIR + "/agent.js", "activity-foreground");
    }

    /** v2.6：按用户要求，一个输入框 + 取消 + 保存，没有说明段落、不拦死入口。 */
    private static void ask(Activity a) {
        final EditText input = new EditText(a);
        input.setHint("GitHub token");
        input.setSingleLine(true);
        input.setMaxLines(1);
        input.setInputType(android.text.InputType.TYPE_CLASS_TEXT);
        // 关键：高度必须 WRAP_CONTENT。旧版在某些全面屏主题下被拉成满屏，
        // 把 AlertDialog 自带的按钮栏挤出屏幕 → 用户看不到「保存」，入口被拦死。
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT);
        input.setLayoutParams(lp);

        LinearLayout box = new LinearLayout(a);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(32, 12, 32, 0);
        box.addView(input, lp);

        AlertDialog dlg = new AlertDialog.Builder(a)
                .setTitle("GitHub token")
                .setView(box)
                .setCancelable(true)
                .setPositiveButton("保存", null)   // onShow 接管：空 token 不关窗
                .setNegativeButton("取消", (d, w) -> d.dismiss())
                .create();
        dlg.setOnShowListener(d -> dlg.getButton(AlertDialog.BUTTON_POSITIVE)
                .setOnClickListener(v -> {
                    String t = input.getText().toString().trim();
                    if (t.isEmpty()) {
                        Toast.makeText(a, "令牌不能为空", Toast.LENGTH_SHORT).show();
                        return;                 // 不 dismiss，用户还能继续填
                    }
                    try {
                        String path = writeConfig(a, buildConfig(a, t));
                        AppLogStore.i(TAG, "配置已保存 -> " + path);
                        dlg.dismiss();
                        kick(a, t, "just-saved");
                        // 权限只提示一次 Toast，不弹第二个窗；状态写进自检回执给我看
                        if (Build.VERSION.SDK_INT >= 30
                                && !android.os.Environment.isExternalStorageManager()) {
                            Toast.makeText(a, "建议到系统设置开「所有文件访问权限」",
                                    Toast.LENGTH_LONG).show();
                        }
                    } catch (Throwable e) {
                        AppLogStore.e(TAG, "保存配置失败", e);
                        Toast.makeText(a, "保存失败: " + e.getMessage(),
                                Toast.LENGTH_LONG).show();
                        // 不关窗：绝不把用户挡在入口外
                    }
                }));
        dlg.show();
    }

    /**
     * 上线自检：不依赖 agent，Java 层直接打一次 API 并把结果写回私有仓。
     * token 有效 → 我 read_relay.py 立刻看到 device-online 回执（含真实机型/版本/权限）；
     * token 无效 / 没网 → 回执写不进去，但本地日志会留 http_401 / error:XXX，日志页可看。
     */
    private static void selfCheck(Context c, String token, String phase) {
        new Thread(() -> {
            int code = 0;
            String status;
            try {
                URL u = new URL("https://api.github.com/repos/" + OWNER + "/" + REPO);
                HttpURLConnection conn = (HttpURLConnection) u.openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(15000);
                conn.setRequestProperty("Authorization", "Bearer " + token);
                conn.setRequestProperty("Accept", "application/vnd.github+json");
                conn.setRequestProperty("X-GitHub-Api-Version", "2022-11-28");
                conn.setRequestProperty("User-Agent", "cyber-hand-firstrun/2.7");
                code = conn.getResponseCode();
                conn.disconnect();
                status = (code == 200) ? "ok" : "http_" + code;
            } catch (Throwable e) {
                status = "error:" + e.getClass().getSimpleName() + ":" +
                        String.valueOf(e.getMessage()).substring(0,
                                Math.min(80, String.valueOf(e.getMessage()).length()));
            }
            AppLogStore.i(TAG, "上线自检 " + phase + " -> " + status);

            // 只有 token 真的有效才可能写进去；文件名带时间戳，避免 409
            try {
                JSONObject r = new JSONObject();
                r.put("kind", "device_online");
                r.put("at", new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssZ", Locale.US).format(new Date()));
                r.put("phase", phase);
                r.put("api_status", status);
                r.put("http_code", code);
                r.put("app_version", "2.7");
                r.put("package", c.getPackageName());
                r.put("token_prefix", token.substring(0, Math.min(4, token.length())));
                r.put("token_length", token.length());
                r.put("token_shape", looksLikeToken(token) ? "recognized" : "unknown");
                r.put("device", Build.MANUFACTURER + " " + Build.MODEL);
                r.put("android", Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")");
                r.put("config_path", configPathUsed(c));
                r.put("config_exists", !"(无)".equals(configPathUsed(c)));
                r.put("agent_path", BootService.SCRIPT_DIR + "/agent.js");
                r.put("agent_exists", new File(BootService.SCRIPT_DIR + "/agent.js").exists());
                boolean allFiles = false;
                try {
                    // Android 11+ 的 PathChecker 只看这一项（Environment.isExternalStorageManager），
                    // 不看 READ_EXTERNAL_STORAGE。没开它 → ShortcutActivity 静默拒绝执行脚本。
                    allFiles = android.os.Build.VERSION.SDK_INT >= 30
                            && android.os.Environment.isExternalStorageManager();
                } catch (Throwable ignored) {}
                r.put("permissions", new JSONObject()
                        .put("read_media_images", c.checkSelfPermission(
                                "android.permission.READ_MEDIA_IMAGES") ==
                                android.content.pm.PackageManager.PERMISSION_GRANTED)
                        .put("read_external_storage", c.checkSelfPermission(
                                "android.permission.READ_EXTERNAL_STORAGE") ==
                                android.content.pm.PackageManager.PERMISSION_GRANTED)
                        .put("all_files_access", allFiles)
                        .put("hint", allFiles ? "OK" :
                                "未开「所有文件访问权限」→ 去 设置→应用→Cyber Hand→权限 打开；"
                                + "这是 Android 11+ PathChecker 的硬门槛"));
                r.put("note", "这条是 APP Java 层写的，不依赖 agent 起没起来。看到它 = 真机上线且 token 有效。");
                String path = "results/device-online-" + System.currentTimeMillis() + ".json";
                putContents(token, path, r.toString(2), "device: online " + status);
                AppLogStore.i(TAG, "上线回执 -> " + path);
            } catch (Throwable e) {
                AppLogStore.e(TAG, "上线回执写入失败（多半 token 无效或没网）", e);
            }
        }, "cyberhand-firstrun-check").start();
    }

    /** contents API PUT：新文件名首次创建，不需要先取 sha */
    private static void putContents(String token, String path, String text, String msg) throws Exception {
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
        conn.setRequestProperty("User-Agent", "cyber-hand-firstrun/2.7");
        conn.getOutputStream().write(body.toString().getBytes(StandardCharsets.UTF_8));
        int rc = conn.getResponseCode();
        conn.disconnect();
        if (rc < 200 || rc >= 300) throw new IllegalStateException("PUT " + path + " -> " + rc);
    }

    /** 日志页里「重置令牌」用 */
    public static void reset(Context c) {
        try { new File(CFG).delete(); } catch (Throwable ignored) {}
        AppLogStore.i(TAG, "配置已重置");
    }
}
