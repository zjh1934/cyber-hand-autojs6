# Cyber Hand · v2.5

**两个仓，一个软件；APP 自己把每一步写回仓，我在仓库里调试，不用问你。**
v1.x 整条线作废；v2.0 重新设计，v2.1 把「我主动读设备数据」编译进 APP，v2.2 修掉让真机根本连不上仓库的三个断点。

> **v2.2 修的真断点**：① 旧版开机释放 assets 会整体覆盖 config.json、冲掉你填的 PAT；
> ② 弹窗写「fine-grained PAT」但 agent 只认 `ghp_` 开头，按提示填必被拒；
> ③ 保存完没有任何「设备上线」信号，我分不清没装/没开/没网/令牌错。
> 现在**保存令牌那一刻 APP 就用 Java 层写一条 `results/device-online-*.json` 回私有仓**，
> 不依赖 agent 起没起来；我看到它 = 真机上线且令牌有效。
> 另外模拟器写入全部隔离到 `sim/`，不再覆盖真机的 `state/heartbeat.json`。
> 详见 [v2/CAPABILITIES.md](v2/CAPABILITIES.md)。
>
> **v2.3 根因修复**：真机（小米 / Android 17）上线回执有了，但 agent 一行没跑 ——
> v2.2 从前台 Service `startActivity` 拉脚本被系统**静默拒绝且不抛异常**，连兜底通知都没发。
> 现改为宿主 `ScriptIntents.handleIntent` 直接执行 + Activity 前台双保险，
> 并新增 `Report.java` 把 `boot_start / launch_* / agent-start / agent-fatal` 每步写回私有仓，
> 我在仓库里就能定位断点，不用你描述。详见 [v2/CAPABILITIES.md](v2/CAPABILITIES.md)。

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

## 先看清链路，再谈保活

**本阶段的重点是「我能给它什么、它能回我什么」**，见 **[v2/CAPABILITIES.md](v2/CAPABILITIES.md)**：
下行任意 JS / 配置 / 数据 / 控制字，上行四阶段回执 / 任意 `results/` / 截图 / 日志 / 心跳。
脚本 eval 进 AutoJs6，全部 API 可用，所以能力不是一张固定表，是无限种可能。

链路已用 `tools/device_sim.js` 跑过**两轮接力实证**（我发→它回→我读→再发→它再回），
`tools/read_relay.py` 能把 `results/` 摊开成我下一步的输入。

- **脚本能力完整**：官方 AutoJs6 v6.8.0 universal 原包重签，上游 10396 文件一行未删；编辑器/选择器/录制/打包/AI/插件/Compose 全在
- **日志排错**：APP 内日志页可看、清空、导出分享；本地滚动日志自动 PUT 回 `logs/`
- **打开即自启**：`FirstRun` 首次弹一次 PAT → `ShortcutActivity` 拉起 `agent.js` → 立刻抓一轮

保活（开机广播 / `IntentTaskDatabase` / JobScheduler / 兜底通知）已在包里，但那是**后面**
让链路一直活着的工程问题，不在这个阶段反复折腾。链路不通，常驻进程也只是不会说话。

## 下载

[v2.5 Release 页](https://github.com/zjh1934/cyber-hand-autojs6/releases/tag/v2.5)

| 用途 | 地址 |
|---|---|
| **APK 直链**（无 302、非 HTML） | `https://raw.githubusercontent.com/zjh1934/cyber-hand-autojs6/dist/CyberHand-v2.5.apk` |
| JSON Feed 订阅（订阅源，已刷新到 2.2） | `https://raw.githubusercontent.com/zjh1934/cyber-hand-autojs6/main/feed-v7.json` |
| 同上备用 | `https://cdn.jsdelivr.net/gh/zjh1934/cyber-hand-autojs6@main/feed-v7.json` |
| Atom 订阅 | `https://github.com/zjh1934/cyber-hand-autojs6/releases.atom` |
| 指令订阅（私有，手机填 config 用） | `https://api.github.com/repos/zjh1934/cyber-hand-scripts/commits/main` |

包名 `com.cyberhand.assistant`、固定 `cyberhand.jks` 签名、universal 含 arm64-v8a，覆盖安装不卸载。

## 装完

1. 打开 APP，弹「粘贴 PAT」时填一次（只存本机）
2. 到「设置 → 应用 → 电池」设为**不受限制**
3. 系统弹截屏授权时点允许（首次执行截图任务时）

之后一次都不用点。出问题去「赛博助手日志」页导出，或直接看私有仓 `logs/` + `receipts/` 里的 `stack`。

## 最新版 Release（模块，随时发）

不用每次翻 GitHub。`commands/module/latest_release.json` 是一个**指针模块**，路径固定不变：

- 固定入口 `https://github.com/zjh1934/cyber-hand-autojs6/releases/latest` 永远重定向到最新 tag，存一次就够
- 我跑 `python3 tools/release_card.py` → 读模块 → 实时打 `api_latest` → 生成卡片发给你；`--publish` 还会写进私有仓 `assistant/cards/latest_release.md`，`--offline` 用快照，`--sync` 刷新 known
- 发版后 `build-app` 自动调用 `tools/refresh_release.py`，刷新公开仓 `latest-release.json` + `release-latest.md`（免 token 可读，`[skip ci]` 防循环）
- **发新版不改模块**：`tests/test_release_module.py` 会模拟 GitHub 返回 `v9.9`，断言解析结果跟着变而模块文件一字未动
- APP 侧可选指令 `commands/scripts/release_card.js`：对比本机版本与最新，回写 `results/release-card-*.json`（默认不挂 manifest，我要查真机是不是最新时临时挂）

## 测试

本地 16 组 JS 单测 139 例 + 协议 68 项 + **v2 编译前静态断言 30 项**（`tests/test_v2.py`），
GitHub `test-matrix` 8 job 全绿；`build-app` 编译期逐项断言借鉴层真的进包了。

**诚实口径**：编译与静态断言证明「自启层编进去了」，但 Doze、厂商杀后台、
后台启动 Activity 限制、首次截屏授权**只能真机验**，见 [docs/open-items.md](docs/open-items.md)。
