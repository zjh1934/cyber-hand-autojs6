// LogViewActivity.java — APP 内日志页（排错功能）
// 借鉴 PokeClaw「in-app debug report flow」：用户能自己看到日志并导出，
// 而不是只有 logcat / 只有远端仓库里的 markdown。
package com.cyberhand.boot;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.view.Gravity;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.io.File;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

public class LogViewActivity extends Activity {

    private TextView body;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        AppLogStore.init(this);
        setTitle("赛博助手 · 运行日志");

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(16, 16, 16, 16);

        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);

        Button refresh = new Button(this); refresh.setText("刷新");
        Button export = new Button(this); export.setText("导出 / 分享");
        Button clear = new Button(this); clear.setText("清空");
        Button boot = new Button(this); boot.setText("立即拉起守护");
        bar.addView(refresh); bar.addView(export); bar.addView(clear); bar.addView(boot);

        body = new TextView(this);
        body.setTextIsSelectable(true);
        body.setTextSize(11f);
        ScrollView sv = new ScrollView(this);
        sv.addView(body);

        root.addView(bar);
        root.addView(sv, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));
        setContentView(root);

        refresh.setOnClickListener(v -> render());
        clear.setOnClickListener(v -> { AppLogStore.clear(this); render(); });
        export.setOnClickListener(v -> doExport());
        boot.setOnClickListener(v -> {
            try { BootService.start(this); Toast.makeText(this, "已发出启动请求", Toast.LENGTH_SHORT).show(); }
            catch (Throwable e) { AppLogStore.e("LogView", "手动拉起失败", e); }
        });
        render();
    }

    private void render() {
        String s = AppLogStore.readAll(this);
        body.setText(s.isEmpty() ? "(还没有日志)" : s);
    }

    /** 导出到 /sdcard/CyberHand/logs/ 并调起系统分享，方便直接发给我 */
    private void doExport() {
        try {
            File dir = new File(BootService.SCRIPT_DIR, "logs");
            if (!dir.exists()) dir.mkdirs();
            String name = "cyberhand-" +
                    new SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(new Date()) + ".log";
            File f = new File(dir, name);
            java.nio.file.Files.write(f.toPath(),
                    AppLogStore.readAll(this).getBytes(java.nio.charset.StandardCharsets.UTF_8));
            AppLogStore.i("LogView", "导出 -> " + f.getAbsolutePath());

            Intent i = new Intent(Intent.ACTION_SEND);
            i.setType("text/plain");
            i.putExtra(Intent.EXTRA_STREAM, android.net.Uri.parse("file://" + f.getAbsolutePath()));
            i.putExtra(Intent.EXTRA_TEXT, "赛博助手运行日志 " + name);
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivity(Intent.createChooser(i, "分享日志"));
        } catch (Throwable e) {
            AppLogStore.e("LogView", "导出失败", e);
            Toast.makeText(this, "导出失败: " + e.getMessage(), Toast.LENGTH_LONG).show();
        }
    }
}
