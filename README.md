# Cyber Hand · v1.4

**两个仓，一个软件，装完自己动。**

| 仓 | 作用 | 可见性 |
|---|---|---|
| [cyber-hand-autojs6](https://github.com/zjh1934/cyber-hand-autojs6)（本仓） | 软件：AutoJs6 底座 + 自启层，CI 出唯一一个 APK | 公开 |
| [cyber-hand-scripts](https://github.com/zjh1934/cyber-hand-scripts) | 中继：`commands/` 我写指令，`receipts/ logs/ state/ shots/` 手机写 | **私有** |

没有第二个 APP，没有模块包，没有 inrt 变体。**就一个 APK。**

---

## v1.4 修了什么

之前装完的 APP 是**哑的**：JS 守护脚本塞进了 assets，但没有任何东西去运行它 →
指令躺在私有仓，手机不抓、不跑、不回执，我还让你手动跑一个 js 文件。链路是断的，不是你操作的问题。

现在在 AutoJs6 里编进 3 个原生类，把闭环补上：

```
APP 第一次打开（前台，合法）
   └─ CyberHandBootstrap.onHomeCreated()
        ├─ 释放 assets/cyber-hand/ → filesDir/cyber-hand/
        ├─ 弹一次「粘贴 PAT」→ 存手机私有目录（凭证绝不进 APK / 仓库）
        └─ 跑 setup.js（挂 AutoJs6 原生定时任务）

之后三条并行保险，谁活谁来拉：
   开机 / 覆盖安装  → CyberHandReceiver
   原生 AlarmManager 15 分钟 → CyberHandReceiver
   AutoJs6 tasks 模块        → once.js 自己排的下一次
        ↓
   CyberHandService（前台服务，跑完 8 秒即退，不常驻）
        └─ 显式启动上游 ScriptExecutionIntentService 执行 once.js
              ↓
   once.js：抓 commands/ → 认领 → eval → 四阶段回执 → 日志 → 清锁 → 排下一次
```

**不需要你去脚本列表点运行，也不需要手动跑任何 js 文件。**
我往 `commands/` 发一条任务，手机下一轮自己抓到、自己执行、自己把结果写回仓。

## 包是不是被阉割了

不是。**就是官方 AutoJs6 v6.8.0 universal 原包（37,708,838 字节）重签**，
上游 10396 个源码文件一行未删，编辑器、选择器、录制、打包、AI、插件、Compose 全在。

| 项 | 值 |
|---|---|
| 官方 universal | 37,708,838 B |
| 我们 v1.3 | 38,081,941 B（+373 KB = overlay + 3 个类 + 重签） |
| ABI | arm64-v8a / armeabi-v7a / x86 / x86_64 四架构 |
| 包名 | `com.cyberhand.assistant`（固定，覆盖安装不卸载） |
| 签名 | 仓内 `cyberhand.jks`（固定） |

CI 里每一步都打印 dex 数、四架构 lib、assets overlay 文件数，并去查官方 release 资产大小当场对账。
「上百兆」多半是记成了源码/SDK/多拆包合计，安装包本体一直是这个量级。

> 2026-12-01 还修过一次装不上：旧 workflow `assembleRelease` 会顺带产 inrt 32 位分包，
> 按路径 `sort | tail -1` 挑中了它，64 位机报 -991。现只 `assembleAppRelease` +
> 精确取 `*-universal.apk` + 硬校验 `lib/arm64-v8a/`。

## 下载与订阅

[v1.4 Release 页](https://github.com/zjh1934/cyber-hand-autojs6/releases/tag/v1.4) → `CyberHand-v1.4.apk`

| 用途 | 地址 |
|---|---|
| **直接下载 APK**（无 302、非 HTML） | `https://raw.githubusercontent.com/zjh1934/cyber-hand-autojs6/dist/CyberHand-v1.4.apk` |
| JSON Feed 订阅（推荐，条目即 APK） | `https://cdn.jsdelivr.net/gh/zjh1934/cyber-hand-autojs6@main/feed.json` |
| Atom 订阅（看更新用，别点条目下载） | `https://github.com/zjh1934/cyber-hand-autojs6/releases.atom` |
| 指令订阅（私有，手机填 config 用） | `https://api.github.com/repos/zjh1934/cyber-hand-scripts/commits/main` |

私有仓匿名 404 是正常的；`commits/main` 不是 feed，别贴进 RSS 阅读器。
jsDelivr 单文件限 20 MB，放不了 38 MB 的 APK，只放几 KB 的订阅 JSON。

## 装完只做两件事

1. 第一次打开 APP，弹「粘贴 PAT」时填一次私有仓 fine-grained PAT（只存本机）
2. 系统弹截屏授权时点「允许」（Android 强制，绕不过）

之后到「设置 → 应用 → 电池」把本应用设为**不受限制**，保活才不会被厂商杀掉。
APP 会在 `filesDir/cyber-hand/bootstrap.log` 留自启日志，回执和截图回流到私有仓，
我用 `tools/read_shot.py` / `tools/read_relay.py` 读回来查 bug 继续改。

## 测试

本地 16 组 JS 单测 139 例 + 协议契约 68 项 + 自启注入静态断言 27 项；
GitHub `test-matrix` 8 job 全绿，`build-app` 编译期逐项断言自启层真的进去了。

**诚实口径**：编译和静态断言能证明「自启层编进包里」，但 Doze、厂商杀后台、
精确闹钟权限、首次截屏授权这些**只能真机验**。见 [open-items.md](docs/open-items.md)。

## 迭代

改 overlay 或自启类 → 改 `VERSION` 与 `versionCode` → push →
`build-app.yml` 自动出 `v<VERSION>` 页和新 APK，`mirror-apk.yml` 自动更新 dist 直链。
包名与签名固定，直接覆盖安装。
