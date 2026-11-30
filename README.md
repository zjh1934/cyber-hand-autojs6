# Cyber Hand for AutoJs6 · v1.3

在 **AutoJs6** 上加一层守护模块。上游 10396 个文件一行不改，编辑器、选择器、录制、打包、AI、插件、Compose 全保留。

## 当前状态：v1.3 全链路已跑通

换新令牌后三条工作流全绿，`custom-apk` 的 `assembleRelease → 自有 keystore 重签 → 发独立 Release` 每一步 success。

- ✅ [autojs6-v1.3 Release](https://github.com/zjh1934/cyber-hand-autojs6/releases/tag/autojs6-v1.3)：官方宿主 APK 37.7 MB + `CyberHand-AutoJs6-Module-v1.3.zip`
- ✅ [custom-v1.3 Release](https://github.com/zjh1934/cyber-hand-autojs6/releases/tag/custom-v1.3)：**`CyberHand-Custom-v1.3.apk` 36.3 MB**，包名 `com.cyberhand.assistant`、自有 `cyberhand.jks` 重签，覆盖安装不卸载
- ✅ 源码包 `cyber-hand-autojs6.zip`（62 文件，凭证扫描干净）
- ⬜ 仍没在真 AutoJs6 设备上跑过；见 [open-items.md](docs/open-items.md) 第 8 组

## 下载

| 包 | 包名 | 用途 |
|---|---|---|
| `AutoJs6-official-universal.apk` + 模块 zip | `org.autojs.autojs6` | 官方宿主 + 守护模块，功能全保留 |
| `CyberHand-Custom-v1.3.apk` | `com.cyberhand.assistant` | 定制版，固定签名，版本迭代直接覆盖装 |

**定制版编译踩过的坑**：上游 `globalApplicationId` 同时被当 `namespace` 用，整变量替换会让 R / KSP 生成物换包、编译 13 分钟后报 `CompilationErrorException`。现只覆盖 `defaultConfig.applicationId`，namespace、类包名、插件 action 字符串一律不动。

## v1.3 做了什么：**保活换架构**

查上游发现 AutoJs6 6.8.0 自带整套后台能力（`BootCompletedReceiver`、`AlarmTimedTaskScheduler`、
`@ScriptModule(name="tasks")`、精确闹钟/开机/电池优化权限）。所以不再自己造轮子：

**从「常驻 `setInterval`」改成「系统闹钟拉起的单轮进程」**。

```
setup.js（装机一次）→ 挂开机广播 + 首个闹钟
        ↓ 系统到点拉起
once.js  抢锁 → 抓 → 认领 → 执行 → 回执 → 心跳 → 清锁 → 排下一次闹钟 → 退出
        ↑ 进程被杀 / Doze / 开机，都由系统闹钟与 BootCompletedReceiver 恢复
```

`daemon.js` 保留为常驻兼容模式，两者共用 `daemon/round.js`。`tasks` 模块不可用时自动降级。

**这轮还抓出两个真机级 bug 并修掉**：
- `logger.out` 调全局 `log`，与 `capture` 互相递归 → 每个任务 `Maximum call stack size exceeded`
- 回执与心跳用两套 `device_id` → 回流时关联不上，现统一并另存 `hardware`

**新增**：`PAUSE.json` 一键暂停、`depends_on` 依赖顺序、本地日志按 14 天轮转、
回执/心跳统一 device_id、心跳带 `mode / keepalive / paused`。

**本轮（继续）又补的**：
- `keepalive.js` 补回主路径契约（`capabilities / guide / registerBoot / clearPending / scheduleNext`），
  并把 AlarmManager 双闹钟、Doze 策略、WakeLock 保留为**非 AutoJs6 宿主的备选纯函数**
- `custom-apk/` 三个 Kotlin 保活组件 + manifest 补丁，标为**可选备选**：
  `patch_upstream.py` 默认不注入（主路径不需要前台服务），要 `--keepalive` 才加，避免弄坏已跑通的编译
- `patch_upstream.py` 的 overlay 改逐文件 `copyfile`，修掉受限文件系统上 `copytree` 报
  `Operation not permitted`；本地对上游副本演练两种模式均通过
- 定制 APK 重签：`zipalign -f`、显式 `--v1/v2-signing-enabled`、
  `if: always()` 上传 `custom-apk-diagnostics`（build.log + sign.log），不再靠 git 推分支回传日志
- `tools/publish.py`：换新令牌后验有效性 → push → 触发三条工作流 → 抹掉 `.git/config` 里的 token

## 装（步骤变了）

1. 装 `AutoJs6-official-universal.apk`
2. 解压模块到手机 `/sdcard/脚本/cyber-hand/`
3. `config.example.json` → `config.json`，填 `token`（私有仓必填）
4. 在 AutoJs6 里运行 **`daemon/setup.js` 一次**
5. 按它打印的 6 步清单开权限（忽略电池优化 / 自启动 / 通知 / 调度引擎选 AlarmManager / 精确闹钟）
6. 之后不用手动点，闹钟会自己拉起 `once.js`

`daemon/daemon.js` = 常驻兼容模式；`daemon/export.js` = 手动导出日志。

## 你问过的那些

| 问题 | 结论 |
|---|---|
| 包名固定吗 | 模块版 `org.autojs.autojs6`（官方固定）；定制版 `com.cyberhand.assistant` + 自有 keystore |
| 订阅链接 | 私有中继：`https://api.github.com/repos/zjh1934/cyber-hand-scripts/commits/main`（带 token） |
| 多久抓一次 | 启动立即；空闲 15 分钟 + 错峰；失败 15→30→60；跑完 catch-up；暂停时 60 分钟 |
| 保活怎么做 | **系统闹钟单轮进程**，不靠常驻；开机由上游 `BootCompletedReceiver` 恢复 |
| 中继仓私有吗 | **已设 private** |
| 要 token 吗 | 要，fine-grained PAT 单仓 Contents 读写；见 [docs/token.md](docs/token.md) |
| 抓到两条 | `priority` 升序、同优先级按发布顺序，串行 FIFO；`depends_on` 可设前后依赖 |
| 正跑又抓到 | `round.lock` + `runtime.running` + 仓库 `claims` 三层互斥 |
| 要回执吗 | 要，`ack → running → done/fail`，`receipts/<task_id>.json` |
| 回执放哪 | 我写 `commands/ assistant/`；手机写 `receipts/ logs/ state/ claims/ outbox/` |

完整协议：[docs/protocol.md](docs/protocol.md) · 挂点：[docs/autojs6-integration.md](docs/autojs6-integration.md) ·
养成：[docs/assistant-growth.md](docs/assistant-growth.md) ·
**还没做的**：[docs/open-items.md](docs/open-items.md)

## 测试

本地全量回归（v1.3）：**16 组 JS 单测 139 例 + 3 组契约 77 项 = 216 例全过**，
JS/Python 语法检查、三份 workflow YAML 解析、定制版 patch 脚本双模式演练均通过。

其中 `tests/harness/autojs6-runtime.js` 模拟 AutoJs6 全部全局 API：
- `test_once_runtime.js` **直接跑主脚本 25 例**（含幂等 / 持锁跳过 / 失败 / PAUSE / 写失败补传）
- `test_setup_runtime.js` 跑装机脚本 5 例
- `test_keepalive.js` 20 例（主路径契约 + 备选 AlarmManager 纯函数）

**诚实口径**：这些是 mock 运行时，**真机仍没跑过**。GitHub 上 v1.3 的
`test-matrix` 8 个 job 全绿（`feed-contract` 用新令牌真出网对账通过），
`release` 与 `custom-apk` 也都是 success。见 `open-items.md` 第 8 组。

## 仓库

- 二开模块：[zjh1934/cyber-hand-autojs6](https://github.com/zjh1934/cyber-hand-autojs6)
- 私有中继：[zjh1934/cyber-hand-scripts](https://github.com/zjh1934/cyber-hand-scripts)
