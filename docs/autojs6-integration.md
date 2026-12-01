# AutoJs6 二开挂点说明

## 为什么「原有功能全部保留」是可验证的

上游 `SuperMonster003/AutoJs6` 是 `org.autojs.autojs6`，master 分支，约 **1.04 万个文件**（4587 个 Kotlin、850 个 Java），
包含 `build-logic`、KSP 处理器、OpenCV / R8 / apk-signer 等子模块、 Compose UI、AI runtime、插件 API、录制回放、打包 APK。

本次二开**不删上游任何文件**，只做加法：

```
上游 10396 个源码文件（一行不删、不阉割）
   + app/src/main/assets-app/cyber-hand/        ← JS overlay：daemon/ scripts/ config 模板
   + app/src/main/java/com/cyberhand/assistant/ ← 3 个原生自启类
   + MainActivity.onCreate 末尾一行 hook        ← APP 一打开就自己动
   + Manifest：7 权限 + service + receiver
   + defaultConfig.applicationId = com.cyberhand.assistant（namespace 不动）
   + 固定 keystore 重签
    = CyberHand-v1.4.apk   ← 唯一一个软件
```

> v1.4 之前这里只写了「加一个纯 JS 模块」，那就是缺陷：JS 塞进 assets 却没人运行它，
> 装完的 APP 是哑的。现在补的是**谁去运行**这一层，用上游公开的
> `ScriptExecutionIntentService`（`path` extra）把 `once.js` 交给引擎执行。

CI 里的 `test_upstream_unchanged.py` 会 clone 上游、列出全部 tree，
断言我们挂载的路径**没有一条与上游已有文件重合**，并打印上游规模作为证据。
所以不是「我保证没阉割」，是测试跑出来给你看。

## 为什么用 JS 模块而不是重写 Kotlin

AutoJs6 的扩展生态本来就建在 JS 上：`engines`、`timers`、`files`、`http`、`dialogs`、
`app`、`device`、`auto.waitFor()`、选择器、悬浮窗、打包 APK 全都是它暴露给脚本的运行时 API。
在它上面加功能，最自然的方式就是再加一个脚本 —— 这样：

- 宿主所有功能原样可用；只改 `defaultConfig.applicationId` 与签名，`namespace` 与类包名一律不动
- 守护脚本坏了只影响守护层，AutoJs6 本体照常用
- overlay 已编进 assets，改 JS → 改 `VERSION` → push → CI 重编出唯一 APK

## 用到的上游 API 对照

| 我们的用途 | AutoJs6 API |
|---|---|
| 定时抓 | `setInterval(tick, ms)` |
| 拉订阅源 / raw | `http.get(url, { headers, timeout })` |
| 日志回流仓库 | `http.put(url, body, { headers })` |
| 读写本地状态 | `files.read / write / exists / mkdir / path` |
| 模块加载 | `require()`（Rhino CommonJS） |
| 校验脚本完整性 | `java.security.MessageDigest`（Rhino 直接调 Java） |
| Base64 上传 | `java.util.Base64` |
| 设备信息 | `device.model / device.release` |
| 提示 / 打开文件 | `toast()` / `app.viewFile()` |
| 原样保留的 | `auto.waitFor()`、选择器、录制、打包、`ai.agent`、插件、`compose.*` |

上游示例里 `ai/agent-input.js` 的 `dialogs.*` 三件套与 `budget.maxSteps` 思路，
对应到我们 `config.json` 里的 `interval_minutes` 与单次执行记录，没搬它的 UI 部分。

## 订阅源

GitHub 每个分支自带 Atom：`https://github.com/<owner>/<repo>/commits/main.atom`，
Content-Type `application/atom+xml`，实测 200、含 `<feed>` / `<entry>`、能抽出 40 位 SHA。
`config.feed_mode` 可选 `atom`（走订阅源）或 `api`（走 `api.github.com` 的 commits 接口），
两者在 `test_feed_contract.py` 里被断言返回同一个最新 SHA。

按 **commit SHA** 拉 raw，不按分支名 —— 实测 `raw.githubusercontent.com` 对分支名有约 5 分钟 CDN 缓存，
按分支会拿到上一版。

## 自动执行与「未执行」判定

`executed.json` 记已跑过的脚本 sha256。`pending(manifest, state)` 挑出 manifest 里 sha256 不在集合中的项，
按 manifest 顺序执行，跑完 `markDone()` 记账。所以：

- 我 push 一个新脚本 → 下一轮自动跑
- 已跑过的不会重跑（幂等，出 bug 重放时也安全）
- 改了脚本但没更新 sha256 → 跳过并写日志，不执行来路不对的内容

日志每条带 `path / sha256 / commit / 设备 / 宿主版本 / 耗时 / 输出 / 异常堆栈`，
落 `logs/YYYY-MM-DD.md` 与 `last-run.json`，可一键分享，也可 PUT 回仓库让我读。

## 版本迭代

`VERSION` 从 1.0 起。改 overlay → 改 `VERSION` → push → CI 重跑测试矩阵 + 重编唯一 APK 发 `v<VERSION>` 页。
宿主包名固定 `org.autojs.autojs6`（官方 APK），模块覆盖更新不用卸载重装。
