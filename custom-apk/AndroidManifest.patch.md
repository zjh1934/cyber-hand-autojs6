# AndroidManifest 补丁（定制版保活 · 可选备选）

> **这不是主路径。** v1.3 的保活靠 AutoJs6 自带的 `tasks` 模块：
> `setup.js` 挂一次性闹钟 + `BOOT_COMPLETED` IntentTask，`once.js` 单轮跑完即退、自排下一次。
> **不需要前台服务**（open-items 第 1 组已标 ✅）。
>
> 这套 Kotlin 组件只在「宿主不是 AutoJs6 / 必须常驻进程」时才有意义。
> `patch_upstream.py` 默认**不注入**，要显式传 `--keepalive` 才加，且**尚未编译验证**。

把下面这几段插进上游 `app/src/main/AndroidManifest.xml` 的 `<manifest>` / `<application>` 里。
这里留一份人可读的清单，便于核对。

## 权限

```xml
<uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />
<uses-permission android:name="android.permission.WAKE_LOCK" />
<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />   <!-- 安卓 13+ -->
<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />    <!-- 安卓 8+ -->
<uses-permission android:name="android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS" />
<uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" />  <!-- 安卓 12+，需用户授权 -->
```

## application 内声明

```xml
<service
    android:name=".CyberHandService"
    android:enabled="true"
    android:exported="false"
    android:foregroundServiceType="dataSync" />

<receiver
    android:name=".AlarmReceiver"
    android:enabled="true"
    android:exported="false" />

<receiver
    android:name=".BootReceiver"
    android:enabled="true"
    android:exported="true">
    <intent-filter>
        <action android:name="android.intent.action.BOOT_COMPLETED" />
        <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />
    </intent-filter>
</receiver>
```

## 装机后必须人工点一次的三件事

脚本硬来不了，只能引导：

1. 设置 → 电池 → 忽略电池优化 → 允许（`batteryIntent()`）
2. 安卓 12+：设置 → 特殊权限 → 精确闹钟 → 允许（`SCHEDULE_EXACT_ALARM`）
3. 厂商自启动白名单（小米/华为/OPPO/vivo 各有各的入口）→ 允许开机自启

少点第 1 项：Doze 下抓取会被推迟，`runtime.json` 的 `last_poll_at` vs `next_poll_at` 会拉大。
少点第 2 项：`setExactAndAllowWhileIdle` 在部分 ROM 上被降级成非精确。
少点第 3 项：重启后到用户手动打开 App 之前不会醒。

## 依赖

`NotificationCompat` 来自 `androidx.core:core-ktx`。上游 AutoJs6 已带 AndroidX
（`gradle.properties` 里有 `android.useAndroidX=true`），无需新增依赖；
若编译报缺 `core-ktx`，在 `app/build.gradle.kts` 的 dependencies 里加一行
`implementation("androidx.core:core-ktx:1.13.1")`。

## 状态

**未编译验证**。沙盒没有 Android SDK，且当前凭证已失效、无法触发 CI。
这三个 Kotlin 文件与 manifest 声明是确定路径的代码，但「能不能一次编过」要等下一轮
`custom-apk` 工作流真跑一遍才知道。
