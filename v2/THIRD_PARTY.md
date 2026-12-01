# 第三方来源与许可

v2.0 的自启层、日志层、看门狗是从下面几个真机跑过的项目改写而来。
改写方式：保留结构与关键逻辑，替换包名/路径/指令源，补进我们自己的日志与回执。

| 项目 | 用到 | 许可 | 原文件 |
|---|---|---|---|
| `Yihua666666/dafeiyu-phone` | 开机自启三件套、IntentTaskDatabase 登记、Ticket 队列与 `addLog` 思路 | MIT | `app/DafeiyuBoot/src/com/deepseek/dafeiyu/boot/{BootReceiver,BootService}.java`、`autox/{setup_boot,boot_on,boot_off,agent}.js` |
| `agents-io/PokeClaw` | 滚动日志（active/prev、512KB 轮转、带线程/PID/堆栈）、15 分钟 JobScheduler 看门狗 | Apache-2.0 | `app/src/main/java/io/agents/pokeclaw/utils/{AppLogStore.kt,XLog.java}`、`service/KeepAliveJobService.kt` |
| `SuperMonster003/AutoJs6-Plugin-MCP-Server` | 「调用 → 宿主执行 → 回结果」的桥接模型；`WakeActivity` 处理新装应用 stopped 状态 | MPL-2.0 | `.../WakeActivity.kt`、`bridge/HostBridgeClient.kt` |
| `SuperMonster003/AutoJs6` | 底座全部功能、脚本执行引擎、`ShortcutActivity`、`StaticBroadcastReceiver`、`IntentTaskDatabase`、`tasks` 模块 | GPL-3.0 | 上游 10396 个文件，一行未删 |

## 与原实现的差异

- 大肥鱼用 **ntfy 服务器**收发远程消息；我们**不接任何服务器**，指令源是 GitHub 私有仓，手机主动轮询。
- PokeClaw 的模型跑在手机本地（Gemma）；我们不跑模型，AI 在仓库这头写脚本。
- 官方 MCP 插件用 USB/局域网 HTTP 把设备暴露给 AI；我们把「一次调用」落成一个仓库文件、把「结果」落成回执文件，链路完全异步。
- 上游 AutoJs6 的 Kotlin/Java 源码保持原样，只加 `com.cyberhand.boot.*` 与一行 `MainActivity` hook。

## 许可兼容

本仓新增代码为 MIT。与 GPL-3.0 的 AutoJs6 一起编译分发时，整体按 GPL-3.0 履行义务；
Apache-2.0 / MPL-2.0 部分的版权声明与 NOTICE 保留在本文件与上表链接中。
