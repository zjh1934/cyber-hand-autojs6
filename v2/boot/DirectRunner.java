package com.cyberhand.boot;

import android.content.Context;
import android.content.Intent;

/**
 * DirectRunner — v2.5 启动层重写。
 *
 * 为什么不再用 v2.3/v2.4 的 ScriptIntents.handleIntent 单一路：
 *   读上游源码确认 handleIntent = `prepareLaunch(context, intent)?.let { Scripts.executeLaunch(...) }`。
 *   prepareLaunch 里有 PathChecker / Intent 形状校验 / persistedContext 判定，任一不过就返回 null，
 *   `?.let` 静默跳过；而 Scripts.executeLaunch 自己 catch 所有 Exception 只打印 + toast
 *   （Android 11+ 后台 toast 不显示）→ 调用方拿到「没抛异常」却完全不知道脚本没跑。
 *   这正是真机「device-online / boot_start / launch_*_ok 全有，脚本一行证据没有」的原因。
 *
 * 改法：直接调上游**公开**的 `Scripts.run(Context, ScriptFile)`（@JvmStatic）。
 * 它内部自己 createPersistedPathLaunch + executeLaunch，**不经过 prepareLaunch / PathChecker /
 * Intent 形状 / 任何权限检查**，是上游给「运行一个脚本文件」的标准入口。
 * 上游源码注释也写了 "Background callers must keep using executeLaunch"，即后台可用。
 *
 * 三条路径全试（agent.js 里有 90 秒本地锁去重，重复拉起会写 agent_duplicate 后退出）：
 *   1) Scripts.run(context, ScriptFile)        —— 主路径，绕开所有 Intent/权限判定
 *   2) ScriptIntents.handleIntent              —— 次路径，保留旧行为
 *   3) startActivity(ShortcutActivity)         —— 第三路径，仅 Activity 前台时系统允许
 * 每条都把返回值 / 异常写回私有仓，我读 results/direct_run-* 就知道哪条真的成了。
 */
public class DirectRunner {

    private static final String TAG = "DirectRunner";

    /** 反射调用 Scripts.run；返回非 null 的 ScriptExecution 即视为调用成功。 */
    private static Object scriptsRun(Context c, String path) throws Throwable {
        Class<?> sf = Class.forName("org.autojs.autojs.model.script.ScriptFile");
        Object file = sf.getConstructor(String.class).newInstance(path);
        Class<?> sc = Class.forName("org.autojs.autojs.model.script.Scripts");
        // companion object 的 @JvmStatic -> Scripts 类上的静态方法
        java.lang.reflect.Method m = sc.getMethod("run", Context.class, sf);
        return m.invoke(null, c, file);
    }

    private static Intent shortcutIntent(Context c, String path) {
        Intent i = new Intent();
        i.setClassName(c.getPackageName(),
                "org.autojs.autojs.external.shortcut.ShortcutActivity");
        i.putExtra("path", path);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_CLEAR_TOP
                | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
        return i;
    }

    /** 在给定上下文里把 agent.js 拉起来；三条路径全试，结果全部回写私有仓。 */
    public static void runAll(final Context c, final String path, final String reason) {
        AppLogStore.init(c);
        Report.init(c);

        // ---- 路径 1：Scripts.run（核心修复）----
        try {
            Object exec = scriptsRun(c, path);
            boolean ok = exec != null;
            Report.event("direct_run_scripts",
                    "ok", ok,
                    "returned", exec == null ? "null" : exec.getClass().getName(),
                    "path", path, "reason", reason,
                    "context", c.getClass().getSimpleName(),
                    "hint", ok ? "Scripts.run 返回 ScriptExecution；看 results/agent_boot-* 确认引擎真的执行"
                               : "Scripts.run 返回 null：上游 executeLaunch 吞了异常，看本地日志/agent_boot");
            AppLogStore.i(TAG, "Scripts.run -> " + (ok ? "ScriptExecution" : "null"));
        } catch (Throwable e) {
            Report.failure("direct_run_scripts_fail", e);
            AppLogStore.e(TAG, "Scripts.run 反射失败", e);
        }

        // ---- 路径 2：ScriptIntents.handleIntent（旧路径，保留作兜底）----
        try {
            Class<?> si = Class.forName("org.autojs.autojs.external.ScriptIntents");
            java.lang.reflect.Method m = si.getMethod("handleIntent",
                    Context.class, Intent.class);
            Intent it = new Intent();
            it.putExtra("path", path);
            m.invoke(null, c, it);
            Report.event("direct_run_intents",
                    "ok", true, "method", "ScriptIntents.handleIntent",
                    "path", path, "reason", reason);
        } catch (Throwable e) {
            Report.failure("direct_run_intents_fail", e);
        }

        // ---- 路径 3：ShortcutActivity（仅 Activity 前台有效；后台会被系统静默拒）----
        try {
            if (c instanceof android.app.Activity) {
                c.startActivity(shortcutIntent(c, path));
                Report.event("direct_run_activity",
                        "ok", true, "path", path, "reason", reason,
                        "hint", "用户打开 APP 的这一刻是合法前台时机");
            } else {
                Report.event("direct_run_activity",
                        "ok", false, "skipped", true,
                        "reason", "Service 上下文，Android 10+ 后台启动 Activity 会被静默拒");
            }
        } catch (Throwable e) {
            Report.failure("direct_run_activity_fail", e);
        }

        Report.event("direct_run_done",
                "path", path, "reason", reason,
                "hint", "三条都试过；判据是 results/agent_boot-* 是否出现（agent.js 第一行裸信标）");
    }
}
