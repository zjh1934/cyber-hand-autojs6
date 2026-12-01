# 能力边界与双向协议

> **本阶段只解决一件事：我和设备之间的链路通不通、能互相给什么。**
> 保活 / Doze / 厂商杀后台 / 精确闹钟全部挪到最后一节，不在这个阶段讨论。
> 链路是「GitHub 私有仓 = 双向信箱」：我写下行区，设备写上行区，两边都主动读写，
> **不经过任何服务器、不需要公网 IP、不需要我方在线**。

## 一、我能给它什么（下行）

写 `commands/`，设备只读：

| 类型 | 位置 | 说明 |
|---|---|---|
| **任意 JS 脚本** | `commands/scripts/*.js` | eval 进 AutoJs6 Rhino 引擎，**AutoJs6 全部 API 可用**，这是「无限可能」的来源 |
| **任务清单** | `commands/manifest.json` | 每条带 `task_id / path / sha256 / priority / timeout_ms / max_retries / depends_on / desc` |
| **配置** | 下发脚本里改 `config.json` | 轮询间隔、人设、白名单、模型、任何开关 —— 不用重装 APP |
| **数据文件** | `commands/data/*` | JSON / Markdown / 文本 / 小图片，脚本按 SHA 取 |
| **控制字** | `STOP.json / PAUSE.json / cancel.json` | 急停、暂停、撤回指定任务 |
| **版本更新** | `commands/module/*` | 替换 `agent.js` 与 lib，设备自己更新自己 |
| **触发条件** | manifest 扩展字段 | cron 表达式、事件名、前置依赖，让脚本按条件跑 |

## 二、我能从它拿到什么（上行）

设备写，我只读：

| 类型 | 位置 | 我能用来做什么 |
|---|---|---|
| **四阶段回执** | `receipts/<task_id>.json` | `ack → running → done/fail`，带 `duration_ms / error / stack / log_excerpt` —— 直接定位 bug |
| **任意结构化结果** | `results/<task_id>.json` | **脚本自己决定回写什么**：控件树、OCR 文本、剪贴板、通知、电量、前台应用、HTTP 响应、计算结论…… |
| **截图 / 图片** | `shots/*.json`（JPEG base64） | `read_shot.py` 解码落盘，我直接看图 |
| **全量日志** | `logs/YYYY-MM-DD.md` + 本地滚动日志导出 | 排错；APP 内日志页还能分享给我 |
| **状态与心跳** | `state/heartbeat.json / executed.json / runtime.json` | 知道它活着、跑过什么、下次几点抓 |
| **任意文件** | `results/` 或脚本自定义路径 | 只要 `Relay.putFile(cfg, path, ...)`，路径由脚本定 |

**关键**：上行不限于我预设的字段。脚本里一句
`Relay.putJson(cfg, "results/" + task.task_id + ".json", 任意对象)` 就能把任何东西递回来。
所以能力边界不是「回执格式」，而是 **AutoJs6 能拿到什么 + GitHub 能装多少**。

## 三、脚本怎么设计（契约）

任务脚本被 `agent.js` 用 `eval` 执行，运行时可见这些全局：

```
cfg        配置（token/owner/repo/branch/间隔）
Relay      getFile / putFile / putJson / latestCommit / sha256Hex / optionalJson
Log        addLog / err / syncToRelay / rotate
Ticket     单 Executor 队列状态
task       本条任务（含 task_id / commit / priority / poll_seq）
out(s)     写进回执的 log_excerpt，同时进本地日志
__RUNTIME__  "autojs6-rhino" | "node-sim"（方便同一份脚本两边都能跑）
```

约定（不是禁令，是为了链路能闭环）：

- **UTF-8 纯文本**，`sha256` 按 UTF-8 字节算，manifest 里钉死；对不上直接拒绝执行
- 结果必须写 `results/<task_id>.json`（`ok / at / data`），否则我这边读不到东西
- 单轮语义：不假设自己一直活着，做完即退；长任务自己分段写进度
- 只读 `commands/`，不写（避免两边 commit 冲突）
- 异常不用自己吞：agent 捕获后写 `fail` 回执 + `stack` + 本地日志
- **SHA 边界（实测踩到）**：`commands/` 按「任务下发时的 commit SHA」钉版本防篡改；
  但要读**上行结果**（写回时间晚于那个 commit），必须自己 `Relay.latestCommit(cfg)` 拿当前 HEAD，
  否则按任务 SHA 去取 `results/` 会 404。`chain.js` 就是这么做的。

## 四、传输边界（实测，不是猜的）

| 项 | 实测 / 结论 |
|---|---|
| contents API 单次 PUT | **5 MB 实测 201**（1.05 MB 也 201）；官方上限 100 MB，更大走 Git Blob API 或 Release asset |
| 截图体积 | 800px 宽 / JPEG 65% 通常 50–200 KB，直接 PUT 没问题；原图 base64 会超，脚本已缩放 |
| 认证限流 | 5000 req/h；15 分钟一轮 + 每任务 4 回执 + 日志 + 心跳，远用不完 |
| raw CDN 缓存 | 约 5 分钟 → **一律按 commit SHA 取文件**，绝不按分支名拉 |
| 409 冲突 | 单写者分区：我写 `commands/`，设备写 `receipts/ results/ logs/ state/ shots/`，互不覆盖 |
| 提交频率 | 每轮约 5–10 个 commit，`[skip ci]` 防自触发 |

系统层必须用户点一次的（Android 本身要求，不是我加的限制）：
截屏授权、无障碍、悬浮窗、后台启动 Activity。各点一次，之后脚本不用再问。

## 五、任务目录：同一条链路，无限种可能

下面每个都只是「换一份 `commands/scripts/*.js`」，不用改 APP、不用重新编译：

| # | 脚本做什么 | 回写什么 |
|---|---|---|
| 1 | `auto.root()` 遍历控件树 | `results/*.json` 整棵 UI 层级 |
| 2 | `images.captureScreen()` + OCR | 文字+坐标，或截图 base64 |
| 3 | 读 `getClip()` / `setClip()` | 剪贴板内容双向 |
| 4 | `notification()` / 通知监听 | 通知栏摘要 |
| 5 | `files.read/write` 任意路径 | 文件内容同步 |
| 6 | `http.get` 抓公开页 / 调 API | 响应体或解析结果 |
| 7 | `device` / 电量 / 网络 / 前台应用 | 设备快照 |
| 8 | 按 `new Date()` / cron 条件分支 | 只在满足条件时产出 |
| 9 | 写日记、把对话沉淀成记忆 | `memory/*.md` 回流，陪伴向 |
| 10 | 修改 `config.json` | 改它自己的行为（间隔/人设/白名单） |
| 11 | 下载新版 `agent.js` 到 `daemon.new/` | 自更新 |
| 12 | 把结果整理成「我下一轮该干什么」 | `assistant/inbox/*.md`，我读完接着发下一条 |

第 12 条是闭环的关键：**上行不只是给我看，是给我下一步的输入**。
`read_relay.py` 会把 `results/` 汇成摘要，我据此改脚本再推一条，链路就一直转下去。

## 六、闭环实证

`tools/device_sim.js` 在沙盒里**复用真实的 `v2/js/lib/relay.js`**，
注入一个 curl 实现的 `http` 全局（等价 AutoJs6 的同步 http），
按真设备一模一样的顺序跑一轮：取 SHA → 取 manifest → 取脚本 → 校验 sha256 →
eval 执行**我下发的那份脚本** → 写 receipts / results / logs / state / heartbeat 回私有仓。
然后 `tools/read_relay.py` 读回。

这一步证明的是：**除了「AutoJs6 引擎里 eval」那一段，整条 GitHub 双向链路是真通的**。
而那一段由 `tests/test_v2.py` 编译期断言保证已编进 APK。

**实跑结果（2026-12-01）**

| 轮 | 我下发 | 设备执行 | 上行回写 | 我读回 |
|---|---|---|---|---|
| 1 | `echo.js` sha256 `897f43b9…` | ✓ 校验通过、eval | `receipts/` 四阶段 + `results/relay-echo-001.json` 904 B + `logs/` + `state/` + 心跳 | ✓ `read_relay.py` 拿到 `ok:true / runtime / visible_globals / proof` |
| 2 | 读第 1 轮 results 后派发 `chain.js` | ✓ 读上一轮结果、`hop=2` | `results/relay-chain-001.json` 517 B + **预设分区之外的** `assistant/inbox/relay-chain-001.md` | ✓ 两条结果都在，`from_task=relay-echo-001` |

**两轮接力成立**：我发 → 它回 → 我读 → 据此再发 → 它再回。
第 2 轮还故意写到了我预设之外的路径，照样回流 —— 说明上行不受我定义的字段/目录限制。

上行产物现在真实存在：`receipts/`（2 条 done）、`results/`（2 条）、`logs/2026-12-01.md`、
`state/{heartbeat,runtime,executed}.json`、`assistant/inbox/`。不是嘴上说通。

## 七、保活（本阶段不做）

开机广播 / `IntentTaskDatabase` / JobScheduler 看门狗 / 前台服务都已在 v2 里编进包，
但那是**后面**让链路「一直活着」的工程问题。
现在先确认「能发、能收、能看懂、能接着发」。链路不通，保活做得再好也只是个不会说话的常驻进程。
