// FirstRun.java — APP 一打开就检查配置；没有 PAT 弹一次对话框，填完自动拉起守护。
// 用户不需要去脚本列表点运行，也不需要手动编辑 /sdcard 里的文件。
// 凭证只写本机 /sdcard/CyberHand/config.json，绝不编进 APK / 公开仓。
package com.cyberhand.boot;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.File;

public final class FirstRun {

    private static final String CFG = BootService.SCRIPT_DIR + "/config.json";

    private FirstRun() {}

    public static void check(Activity a) {
        AppLogStore.init(a);
        try {
            String token = readToken();
            if (token != null && !token.isEmpty()) {
                AppLogStore.i("CyberHandFirstRun", "配置已存在，直接拉起");
                BootService.start(a);
                KeepAlive.schedule(a);
                return;
            }
            ask(a);
        } catch (Throwable e) {
            AppLogStore.e("CyberHandFirstRun", "check 失败", e);
        }
    }

    private static String readToken() throws Exception {
        File f = new File(CFG);
        if (!f.exists()) return null;
        String s = new String(java.nio.file.Files.readAllBytes(f.toPath()), "UTF-8");
        return new JSONObject(s).optString("token", "");
    }

    private static void ask(Activity a) {
        final EditText input = new EditText(a);
        input.setHint("粘贴 cyber-hand-scripts 私有仓的 fine-grained PAT（ghp_…）");
        input.setSingleLine(true);
        LinearLayout box = new LinearLayout(a);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(48, 24, 48, 8);
        box.addView(input);

        new AlertDialog.Builder(a)
                .setTitle("赛博助手 · 首次连接")
                .setMessage("填一次私有中转仓令牌。之后软件自己抓指令、自己执行、自己回执，\n你不用再点任何东西。\n凭证只存在本机。")
                .setView(box)
                .setCancelable(false)
                .setPositiveButton("保存并启动", (d, w) -> {
                    String t = input.getText().toString().trim();
                    if (t.isEmpty()) {
                        Toast.makeText(a, "令牌不能为空", Toast.LENGTH_SHORT).show();
                        return;
                    }
                    try {
                        File dir = new File(BootService.SCRIPT_DIR);
                        if (!dir.exists()) dir.mkdirs();
                        JSONObject c = new JSONObject();
                        c.put("version", "2.0");
                        c.put("owner", "zjh1934");
                        c.put("repo", "cyber-hand-scripts");
                        c.put("branch", "main");
                        c.put("private_repo", true);
                        c.put("token", t);
                        c.put("poll_interval_minutes", 15);
                        c.put("http_timeout_ms", 25000);
                        c.put("script_dir", BootService.SCRIPT_DIR);
                        java.nio.file.Files.write(new File(CFG).toPath(),
                                c.toString(2).getBytes("UTF-8"));
                        AppLogStore.i("CyberHandFirstRun", "配置已保存");
                        BootService.start(a);
                        KeepAlive.schedule(a);
                    } catch (Throwable e) {
                        AppLogStore.e("CyberHandFirstRun", "保存配置失败", e);
                        Toast.makeText(a, "保存失败: " + e.getMessage(), Toast.LENGTH_LONG).show();
                    }
                })
                .setNegativeButton("稍后", (d, w) -> { })
                .show();
    }

    /** 日志页里「重置令牌」用 */
    public static void reset(Context c) {
        try { new File(CFG).delete(); } catch (Throwable ignored) {}
        AppLogStore.i("CyberHandFirstRun", "配置已重置");
    }
}
