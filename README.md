# Cyber Hand · v2.0

**两个仓，一个软件，装完自己动。** v1.x 整条线作废，这一版是重新设计的。

| 仓 | 作用 | 可见性 |
|---|---|---|
| [cyber-hand-autojs6](https://github.com/zjh1934/cyber-hand-autojs6)（本仓） | 软件：AutoJs6 底座 + 借鉴来的自启/日志层 | 公开 |
| [cyber-hand-scripts](https://github.com/zjh1934/cyber-hand-scripts) | 中继：`commands/` 我写，`receipts/ logs/ state/ shots/` 手机写 | **私有** |

## 为什么推倒

v1.x 我自己造了一层 Kotlin AlarmManager + 反射调 `ScriptExecutionIntentService`，
**没用宿主原生能力、没在真机验证过、装完还是哑的**，还让你手动跑 js 文件。链路是断的。

v2.0 从真机跑过的二开项目搬代码，详见 **[REDESIGN.md](REDESIGN.md)** 与 [v2/THIRD_PARTY.md](v2/THIRD_PARTY.md)：

| 借鉴 | 搬了什么 |
|---|---|
| **大肥鱼**（MIT） | `BootService` 开机前台服务、`ShortcutActivity + path` 启动脚本、8/20/40s 重试、MIUI 兜底通知；`setup_boot.js` 往宿主 `IntentTaskDatabase` 登记开机任务 |
| **PokeClaw**（Apache-2.0） | 滚动日志（active/prev、512KB、带 PID/线程/堆栈）、15 分钟 JobScheduler 看门狗 |
| **官方 MCP 插件**（MPL-2.0） | 「调用 → 宿主执行 → 回结果」模型，换成仓库文件版，**不跑服务器** |
| **AutoJs6 上游** | 脚本引擎、`StaticBroadcastReceiver`、`tasks` 模块全部原生保留 |

## 链路（指令不经过任何服务器）

```
我写 commands/manifest.json + scripts/*.js → 私有中转仓
      ↓ 手机 agent.js 主动拉 /commits/main（不是服务器推送）
单 Executor 串行队列（重启恢复）→ eval（AutoJs6 全部 API）
      ↓
receipts/ ack→running→done/fail（带 stack）
logs/YYYY-MM-DD.md（本地滚动 + 回传仓库）
state/heartbeat.json · shots/
      ↓
我 read_relay.py / read_shot.py 读回来，按 stack 改脚本，再发一条
```

**没有 ntfy、没有 Webhook、没有本地 HTTP 端口、没有第二个 APP。**

## 软件里有什么

- **打开即自启**：`FirstRun` 首次弹一次 PAT → `BootService` 释放 assets → `ShortcutActivity` 拉起 `agent.js` → 立刻抓一轮
- **脚本能力完整**：官方 AutoJs6 v6.8.0 universal 原包重签，上游 10396 文件一行未删；编辑器/选择器/录制/打包/AI/插件/Compose 全在，脚本列表也能手动跑任意 js
- **日志排错**：APP 内「赛博助手日志」页可看、清空、导出分享；本地滚动日志自动 PUT 回私有仓 `logs/`
- **保活**：开机广播 / 宿主 `IntentTaskDatabase` / JobScheduler 看门狗三条并行
- **兜底**：厂商拦后台启动时发一条可点击通知，点一下拉起

## 下载

[v2.0 Release 页](https://github.com/zjh1934/cyber-hand-autojs6/releases/tag/v2.0)

| 用途 | 地址 |
|---|---|
| **APK 直链**（无 302、非 HTML） | `https://raw.githubusercontent.com/zjh1934/cyber-hand-autojs6/dist/CyberHand-v2.0.apk` |
| JSON Feed 订阅（**实测已刷新到 2.0**） | `https://raw.githubusercontent.com/zjh1934/cyber-hand-autojs6/main/feed-v2.json` |
| 同上备用（新文件名，无 CDN 缓存） | `https://cdn.jsdelivr.net/gh/zjh1934/cyber-hand-autojs6@main/feed-v2.json` |
| Atom 订阅 | `https://github.com/zjh1934/cyber-hand-autojs6/releases.atom` |
| 指令订阅（私有，手机填 config 用） | `https://api.github.com/repos/zjh1934/cyber-hand-scripts/commits/main` |

包名 `com.cyberhand.assistant`、固定 `cyberhand.jks` 签名、universal 含 arm64-v8a，覆盖安装不卸载。

## 装完

1. 打开 APP，弹「粘贴 PAT」时填一次（只存本机）
2. 到「设置 → 应用 → 电池」设为**不受限制**
3. 系统弹截屏授权时点允许（首次执行截图任务时）

之后一次都不用点。出问题去「赛博助手日志」页导出，或直接看私有仓 `logs/` + `receipts/` 里的 `stack`。

## 测试

本地 16 组 JS 单测 139 例 + 协议 68 项 + **v2 编译前静态断言 30 项**（`tests/test_v2.py`），
GitHub `test-matrix` 8 job 全绿；`build-app` 编译期逐项断言借鉴层真的进包了。

**诚实口径**：编译与静态断言证明「自启层编进去了」，但 Doze、厂商杀后台、
后台启动 Activity 限制、首次截屏授权**只能真机验**，见 [docs/open-items.md](docs/open-items.md)。
