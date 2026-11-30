# Cyber Hand for AutoJs6 · v1.2

在 **AutoJs6** 上加一层守护模块。上游 10396 个文件一行不改，编辑器、选择器、录制、打包、AI、插件、Compose 全保留。

## 下载

[v1.2 Release 页](https://github.com/zjh1934/cyber-hand-autojs6/releases/tag/autojs6-v1.2) ·
[v1.1 存档](https://github.com/zjh1934/cyber-hand-autojs6/releases/tag/autojs6-v1.1)

- `AutoJs6-official-universal.apk` — 官方宿主，包名 `org.autojs.autojs6` 固定
- `CyberHand-AutoJs6-Module-v1.2.zip` — 守护模块 + 协议 + 未竟清单 + 回流工具 + 固定 keystore

想用我们自己的包名 `com.cyberhand.assistant`：跑 `custom-apk` 工作流，产出
`CyberHand-Custom-v1.2.apk`，用仓内 `cyberhand.jks` 重签，覆盖安装不卸载。

## v1.2 补了什么（v1.1 只到「抓→排→跑→回执」）

| 组 | 新增 |
|---|---|
| 多设备 | `claims/<task_id>.json` 先写先得，409 让出；租约超时可接管 |
| 指令生命周期 | `STOP.json` 急停 / `cancel.json` 撤回 / `expires_at` 过期 / 失败按 `max_retries=2` 重试，到上限才放弃 |
| 写失败 | `outbox/queue.json` 本地积压，下轮补传成功后移除 |
| 可观测 | `state/heartbeat.json` 节流心跳，连续 3 次失败出 alert |
| 自更新 | `commands/module/` 发现新版 → 下载到 `daemon.new/` → 提示重启，**不热替换自己** |
| 回流 | `tools/read_relay.py` 读回执/心跳/日志 → 写 `assistant/journal/` |
| 养成 | `assistant/state.md` + 每日摘要，把「执行记录」接回最初的目标 |

**还没做的、和为什么没做**：[docs/open-items.md](docs/open-items.md) — 9 组、逐项标 ✅/🟡/⬜。
最硬的一块是**保活**：AutoJs6 进程被杀、Doze、开机自启、前台服务全都没解决，本轮只补了可观测，没冒充解决。

## 一句话闭环

你发号施令 → 我写 `commands/` → 手机定时抓 → 认领 → 串行跑 → 回执/日志/心跳回仓 → `read_relay.py` 汇进 `assistant/` → 我读它继续改。

## 你问过的那些

| 问题 | 结论 |
|---|---|
| 包名固定吗 | 模块版 `org.autojs.autojs6`（官方固定）；定制版 `com.cyberhand.assistant` + 自有 keystore |
| 订阅链接 | 私有中继：`https://api.github.com/repos/zjh1934/cyber-hand-scripts/commits/main`（带 token） |
| 多久抓一次 | 启动立即；空闲 15 分钟 + 0–5 分错峰；失败 15→30→60；跑完 1.5 秒 catch-up |
| 中继仓私有吗 | **已设 private** |
| 要 token 吗 | 要，fine-grained PAT 单仓 Contents 读写；替换步骤见 [docs/token.md](docs/token.md) |
| 抓到两条 | `priority` 升序、同优先级按发布顺序，串行 FIFO |
| 正跑又抓到 | single-flight 跳过，不并发；跑完立刻补抓 |
| 要回执吗 | 要，`ack → running → done/fail`，`receipts/<task_id>.json` |
| 回执放哪 | 我写 `commands/ assistant/`；手机写 `receipts/ logs/ state/ claims/ outbox/` |
| 回执有什么 | task_id / 阶段 / 时间戳 / 耗时 / exit / error / stack / 日志末 20 行 / 设备 / 版本 / 下次抓取 |

完整协议：[docs/protocol.md](docs/protocol.md) · 挂点：[docs/autojs6-integration.md](docs/autojs6-integration.md) ·
养成：[docs/assistant-growth.md](docs/assistant-growth.md)

## 装

1. 装 `AutoJs6-official-universal.apk`
2. 解压模块到手机 `/sdcard/脚本/cyber-hand/`
3. `config.example.json` → `config.json`，填 `token`（私有仓必填）
4. AutoJs6 里运行 `daemon/daemon.js`
5. 运行 `daemon/export.js` 导出日志

## 测试

`test-matrix` 9 个 job 全绿：JS 语法、13 组 JS 单测 **89 例**（含端到端一轮 tick）、
3 组契约测试 **58 项**（manifest 完整性 / 订阅源真出网对账 / 协议契约）、
上游零覆盖、上游自带单测与 gate。每次 push 和每 6 小时自动跑。

## 仓库

- 二开模块：[zjh1934/cyber-hand-autojs6](https://github.com/zjh1934/cyber-hand-autojs6)
- 私有中继：[zjh1934/cyber-hand-scripts](https://github.com/zjh1934/cyber-hand-scripts)
