// BootReceiver.java — 改写自 大肥鱼 DafeiyuBoot/BootReceiver.java (MIT)
// 补了 MY_PACKAGE_REPLACED（覆盖安装后重新拉起）与 QUICKBOOT。
package com.cyberhand.boot;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String a = intent == null ? null : intent.getAction();
        if (a == null) return;
        if (a.equals(Intent.ACTION_BOOT_COMPLETED)
                || a.equals("android.intent.action.QUICKBOOT_POWERON")
                || a.equals(Intent.ACTION_MY_PACKAGE_REPLACED)
                || a.equals(Intent.ACTION_LOCKED_BOOT_COMPLETED)
                || a.equals("com.cyberhand.assistant.ALARM")) {
            AppLogStore.init(context);
            AppLogStore.i("CyberHandBoot", "received " + a);
            try {
                BootService.start(context);
            } catch (Throwable e) {
                AppLogStore.e("CyberHandBoot", "startForegroundService 失败", e);
            }
        }
    }
}
