# Cyber Hand v2.0 · 重新设计

> 这一版**不是**在 v1.x 的 Kotlin 自启层上打补丁。v1.0–v1.4 那条线作废：
> 我自己造了一层 AlarmManager + 反射调 `ScriptExecutionIntentService`，
> 既没用宿主原生能力，也没经过真机验证，装完还是哑的。
> v2.0 推倒，从已经跑在真机上的 AutoJs6 / AutoX.js 二开项目里搬代码。

## 一、借鉴了谁、搬了什么

| 来源 | 具体文件 | 搬过来的东西 | 许可 |
|---|---|---|---|
| **大肥鱼** `Yihua666666/dafeiyu-phone` | `app/DafeiyuBoot/.../BootService.java` | 开机前台服务、`8s/20s/40s` 三次重试、`ShortcutActivity + path` 启动脚本、MIUI 拦截后台启动时给一条**可点击的兜底通知** | MIT |
| 大肥鱼 | `autox/setup_boot.js` / `boot_on.js` | 往宿主 `IntentTaskDatabase.db` 登记 `BOOT_COMPLETED`，让 **AutoJs6 自己的 `StaticBroadcastReceiver`** 开机跑脚本 | MIT |
| 大肥鱼 2.0 | `autox/agent.js` | Ticket / 单 Executor / 失败重试 / 重启恢复；`addLog()` 同时写文件 + 悬浮窗末 8 行 | MIT |
| **PokeClaw** `agents-io/PokeClaw` | `utils/AppLogStore.kt`、`utils/XLog.java` | 滚动日志：active/prev 双文件、512 KB 轮转、每条带时间/级别/线程/PID/堆栈，供「导出排错包」 | Apache-2.0 |
| PokeClaw | `service/KeepAliveJobService.kt` | 15 分钟 `JobScheduler` 看门狗，`setPersisted(true)`，进程被杀后拉回来 | Apache-2.0 |
| **官方插件** `SuperMonster003/AutoJs6-Plugin-MCP-Server` | `WakeActivity.kt` / `HostBridgeClient.kt` | 调用模型：**AI 下发一次调用 → 宿主执行 → 回传结果**。我们把「调用」换成中转仓里的任务文件、「结果」换成回执文件，**不跑任何本地 HTTP server** | MPL-2.0 |
| **AutoJs6 上游** | `ShortcutActivity` / `StaticBroadcastReceiver` / `IntentTaskDatabase` / `@ScriptModule("tasks")` | 用宿主原生引擎跑 JS，不重写 Kotlin 引擎 | GPL-3.0 |

许可与致谢见 [v2/THIRD_PARTY.md](v2/THIRD_PARTY.md)。全部是加法：上游 10396 个源码文件一行不删。

## 二、为什么旧设计是错的

| | v1.x（作废） | v2.0 |
|---|---|---|
| 谁启动脚本 | 我写的 Kotlin 服务反射调 `ScriptExecutionIntentService` | 宿主原生 `ShortcutActivity`（大肥鱼真机验证过）+ `IntentTaskDatabase` 开机登记 |
| 保活 | 自己写 AlarmManager + 前台服务 | 宿主 `tasks` + `StaticBroadcastReceiver` + PokeClaw 式 JobScheduler 看门狗 |
| 进程被杀 | 只能等下一个闹钟 | 开机广播 / 定时广播 / JobScheduler 三条并行 |
| 指令从哪来 | 我发指令后**还要用户手动跑 js** | 软件自己抓中转仓，用户一次都不用点 |
| 日志 | 只有回写仓库的 markdown，APP 里看不见 | 本地滚动日志 + APP 内日志页 + 一键导出 + 自动回传仓库 |
| 排错 | 靠我猜 | 日志带 PID/线程/堆栈，导出后我按行定位 |

## 三、v2.0 链路（指令不经过任何服务器）

```
我：写 commands/manifest.json + commands/scripts/*.js  → 私有中转仓
                          ↓  手机定时拉 /commits/main（不是服务器推送）
手机 agent.js（AutoJs6 引擎常驻）
   ├─ relay.js   按 commit SHA 取文件，sha256 校验
   ├─ ticket.js  单 Executor 串行队列，重启从 state 恢复
   ├─ eval       执行（AutoJs6 全部 API 可用）
   ├─ 回执 receipts/<task_id>.json  ack → running → done/fail（带 stack）
   ├─ 日志 logs/YYYY-MM-DD.md + 本地滚动日志 + APP 日志页
   ├─ 心跳 state/heartbeat.json
   └─ 截图/附件 shots/
                          ↓
我：read_relay.py / read_shot.py 读回来 → 按 stack 定位 → 改脚本 → 再发一条
```

**没有 ntfy、没有 Webhook、没有常驻服务器、没有本地 HTTP 端口。**
GitHub 私有仓就是信箱：手机主动轮询，我不主动连手机。

## 四、软件里有什么

- **打开即自启**：`BootService` 释放 assets 里的 `agent.js` → `ShortcutActivity` 拉起 → 常驻循环
- **脚本能力完整**：底座是官方 AutoJs6 v6.8.0 universal，编辑器/选择器/录制/打包/AI/插件/Compose 全在；脚本列表里也能手动运行任意 js
- **日志排错**：`设置 → 赛博助手日志` 看滚动日志（带级别/线程/PID/堆栈），一键导出分享，同时自动 PUT 回私有仓 `logs/`
- **兜底**：MIUI/厂商拦截后台启动时，发一条高优先级通知，点一下就把 `agent.js` 拉起来
- **凭证**：PAT 只存本机，不进 APK、不进公开仓

## 五、编译期与运行期验证分离

- 编译期断言（CI）：3 个 Java 自启类存在、Manifest 注册、`ShortcutActivity` 类存在、assets 里 `agent.js`/`setup_boot.js`/config 模板齐全、凭证未编进源码
- **真机才能验**：Doze、厂商杀后台、后台启动 Activity 限制、首次截屏授权。
  这些我不装作已经通过，逐项在 [docs/open-items.md](docs/open-items.md) 标着。
