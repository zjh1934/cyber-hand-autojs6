# Cyber Hand for AutoJs6 · v1.1

在 **AutoJs6** 上加一层守护模块。上游 10396 个文件一行不改，编辑器、选择器、录制、打包、AI、插件、Compose 全保留。

## 下载 · v1.1

[Release 页面](https://github.com/zjh1934/cyber-hand-autojs6/releases/tag/autojs6-v1.1)

- `AutoJs6-official-universal.apk` — 官方宿主，包名 `org.autojs.autojs6` 固定
- `CyberHand-AutoJs6-Module-v1.1.zip` — 守护模块 + 协议文档 + 定制版脚本 + 固定 keystore

想用**我们自己的包名** `com.cyberhand.assistant`：跑 `custom-apk` 工作流，产出
`CyberHand-Custom-v1.1.apk`，签名用仓内 `cyberhand.jks`，覆盖安装不卸载。

## 一句话闭环

你发号施令 → 我写 `commands/` → 手机定时抓 → 比对出未执行 → 串行跑 → 回执 + 日志回仓 → 我读它继续改。

## 你问过的那些，答案都在这

| 问题 | 结论 |
|---|---|
| 包名固定吗 | 模块版 `org.autojs.autojs6`（官方固定）；定制版 `com.cyberhand.assistant` + 自有 keystore |
| 订阅链接 | 私有中继：`https://api.github.com/repos/zjh1934/cyber-hand-scripts/commits/main`（带 token） |
| 多久抓一次 | 启动立即；空闲 15 分钟 + 0–5 分错峰；失败退避 15→30→60；跑完 1.5 秒 catch-up |
| 中继仓私有吗 | **已设 private** |
| 要 token 吗 | 要，fine-grained PAT 单仓 Contents 读写，填手机 `config.json` |
| 抓到两条 | 排队，`priority` 小的先，同优先级按发布顺序，串行 FIFO |
| 正跑时又抓到 | single-flight，本轮跳过不并发；跑完立即补抓一次 |
| 要回执吗 | 要，`ack → running → done/fail` 四阶段 |
| 回执放哪 | `receipts/<task_id>.json`；我只写 `commands/`，手机只写 `receipts/ logs/ state/` |
| 回执有什么 | task_id / 阶段 / 时间戳 / 耗时 / exit / error / stack / 日志末 20 行 / 设备 / 版本 / 下次抓取 |

完整协议：[docs/protocol.md](docs/protocol.md) · 挂点说明：[docs/autojs6-integration.md](docs/autojs6-integration.md)

## 装

1. 装 `AutoJs6-official-universal.apk`
2. 解压模块到手机 `/sdcard/脚本/cyber-hand/`
3. `config.example.json` 复制成 `config.json`，填 `token`（私有仓必填）
4. AutoJs6 里运行 `daemon/daemon.js`，之后自动定时
5. 运行 `daemon/export.js` 导出日志

## 测试

`test-matrix` 9 个 job：JS 语法、7 组逻辑单测（未执行判定 / feed / 日志 / 队列 / 频率互斥 / 回执 / 私有仓）、
manifest 完整性、订阅源真出网对账、协议契约、上游零覆盖、上游自带单测与 gate。
每次 push 和每 6 小时自动跑。

## 仓库

- 二开模块：[zjh1934/cyber-hand-autojs6](https://github.com/zjh1934/cyber-hand-autojs6)
- 私有中继：[zjh1934/cyber-hand-scripts](https://github.com/zjh1934/cyber-hand-scripts)
- 旧版原生壳（留档）：[zjh1934/cyber-hand-app](https://github.com/zjh1934/cyber-hand-app)
