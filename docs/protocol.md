# 中继仓库协议 v1.3

把「谁写哪里」钉死，避免我和手机互相覆盖文件、PUT 撞 409。

```
zjh1934/cyber-hand-scripts   （私有仓）
│
├── commands/                ← 只有我写（你发号施令，我发布指令）
│   ├── manifest.json         任务清单：task_id / path / sha256 / priority / timeout_ms
│   └── scripts/*.js          任务脚本
│
├── commands/module/         ← 只有我写（守护模块自更新包：VERSION + 文件清单）
├── commands/STOP.json       ← 只有我写（急停）
├── commands/cancel.json     ← 只有我写（撤回单条 / 全部）
│
├── receipts/                ← 只有手机写（回执，我读）
│   └── <task_id>.json        ack → running → done/fail，覆盖更新，git 历史留四阶段
│
├── logs/                    ← 只有手机写（执行日志，我查 bug）
│   └── YYYY-MM-DD.md
│
├── state/                   ← 只有手机写（状态，我读）
│   ├── executed.json         已跑过的 sha256 集合，幂等去重
│   ├── runtime.json          running / poll_seq / last_poll / next_poll / 连续失败
│   └── heartbeat.json        存活心跳（节流写，我靠它知道手机还活着）
│
├── claims/                  ← 只有手机写（多设备认领）
│   └── <task_id>.json       先写先得，PUT 409 即让出；带 device_id / at / status
│
├── outbox/                  ← 只有手机写（写回仓失败时本地积压，补传后清空）
│   └── queue.json
│
└── assistant/               ← 只有我写（我的日记，与给手机的指令分离）
    ├── state.md               出厂设定 / 学会了什么 / 待确认
    └── journal/YYYY-MM-DD.md  当日回流摘要
```

**单向、单写者**：我读 `receipts/ logs/ state/ claims/`，只写 `commands/ assistant/`；
手机读 `commands/`，只写 `receipts/ logs/ state/ claims/ outbox/`。
所以不会出现「我改脚本把回执冲掉」或「两边同时 PUT 同一路径」。

## 为什么设私有

指令内容、设备型号、执行输出、异常堆栈都会落在里面。公开仓等于把这些全晾出去。
`cyber-hand-scripts` 已设为 **private**。

## token

要填。用 **fine-grained PAT**：只授权 `cyber-hand-scripts` 一个仓，权限 `Contents: read/write`
（回执/日志/状态要写回，所以是读写），设过期。填在手机的 `config.json` 里，不进仓库、不进日志、不进对话。

私有仓两个直接后果，代码里已经处理：

1. **Atom 订阅链接匿名 404** → `feed_mode` 强制 `api`，走
   `GET /repos/zjh1934/cyber-hand-scripts/commits/main`
2. **`raw.githubusercontent.com` 对私有文件不给** → 按 commit SHA 走
   `GET /repos/{o}/{r}/contents/{path}?ref={sha}` + `Accept: application/vnd.github.raw+json`

公开仓才用 `https://github.com/<owner>/<repo>/commits/main.atom`。

## 订阅链接（你要的那条）

| 用途 | 链接 |
|---|---|
| 私有中继（手机实际用） | `https://api.github.com/repos/zjh1934/cyber-hand-scripts/commits/main` |
| 需带 | `Authorization: Bearer <fine-grained PAT>` |
| 公开演示用的 Atom | `https://github.com/zjh1934/cyber-hand-autojs6/commits/main.atom` |
| 私有仓的 Atom | 匿名 404，别填 |

截图那个「新建订阅」里的「请求 Cookie / User-Agent / 独立代理」，对应到我们这里就是
`config.json` 的 `token / user_agent`；独立代理按需在 AutoJs6 网络层配，模块不碰。

## 抓到多条指令怎么办

- **队列**：`commands/manifest.json` 里几条就排几条，按 `priority` 升序（小的先），
  同优先级保持发布顺序，串行 **FIFO**，一条 `done` 才跑下一条。
- **去幂**：`state/executed.json` 记已跑 sha256；已跑过的不重跑，`task_id` 重复也去重。
- **未验签跳过**：sha256 为空或与文件不符 → 不执行，写 `fail` 回执。

## 正在跑时后台又抓到怎么办

**single-flight**：`busy` 进程锁 + `runtime.json.running` 双保险。
执行中到点触发的 tick 直接返回，日志记 `本轮跳过：正在跑任务`，不并发、不重入、不另起队列。
跑完立刻 **catch-up 再抓一次**（1.5 秒后），所以刚发布的新任务不用等下一个 15 分钟。
若 `running` 超过 `task_timeout_ms`（默认 10 分钟）没清，判为僵死，重置并补一条 `fail/timeout` 回执。

## 多久抓一次（频率怎么算）

| 情况 | 间隔 |
|---|---|
| 启动 | 立即抓一次 |
| 空闲 | `poll_interval_minutes = 15`，加设备错峰 0–5 分钟 |
| 执行中 | 不抓（single-flight），也不重排定时器 |
| 跑完 | 1.5 秒后 catch-up 一次，然后回 15 分钟 |
| 连续失败 | 15 → 30 → 60 分钟封顶，成功即归零 |
| 手动 | AutoJs6 里运行 `daemon/daemon.js` 或「立即拉一次」随时触发 |

安卓 Doze 下系统可能把周期任务拉长，所以 `runtime.json.next_poll_at` 记的是**计划时间**，
`last_poll_at` 记的是**实际时间**，两者差一眼就能看出被系统推迟了多少。

## 回执里有什么

`receipts/<task_id>.json` 覆盖写四次，git 历史里留完整轨迹：

```
ack      抓到了，还没跑
running  开始执行
done     跑完
fail     出错 / 校验不符 / 超时
```

字段：`task_id / type / at / module_version / device_id / android / app_version /
path / sha256 / commit / priority / poll_seq / started_at / finished_at /
duration_ms / exit / error / stack / log_excerpt / next_poll_at`。

`log_excerpt` 带最后 20 行输出，`stack` 带完整异常堆栈 —— 我靠这两样定位 bug，
改完往 `commands/` 发新 `task_id`，下一轮手机就拉到。

## 包名与签名

只有一个软件、一个包：

| 项 | 值 |
|---|---|
| applicationId | `com.cyberhand.assistant` |
| 签名 | 仓内 `cyberhand.jks`（固定） |
| ABI | universal，含 `arm64-v8a` |
| 迭代 | 改 `VERSION` push 即出下一版，直接覆盖安装 |

`build-app.yml` 用 `assembleAppRelease` 编出 app flavor 的 universal 包再重签。
上游 `namespace`（`org.autojs.autojs6`）、类包名、插件 action 字符串一律不动 ——
动 namespace 会让 R / KSP 生成物换包，Kotlin 编译直接失败。

## v1.2 增量（v1.1 只有主链路）

**急停**：`commands/STOP.json` 写 `{"enabled":true,"reason":"..."}`，手机下一轮全部不跑，
只写心跳。**撤回**：`commands/cancel.json` 的 `task_ids` 或 `all`，被撤的补一条 `fail/cancelled` 回执。
**过期**：manifest 每条可带 `expires_at`，过期跳过。**重试**：失败不再永久吞掉，
`markFailed` 不写 `executed.hashes`，按 `max_retries=2` 重试，到上限才写入 hashes 放弃。

**认领**：执行前先 PUT `claims/<task_id>.json`（不带 sha），成功才跑；409 或已存在即让出。
claim 带 `device_id / at / status`，超 `lease_ttl_ms=15min` 的 running 可被接管。

**补传**：回执/日志/状态/心跳的 PUT 失败（断网、401、403、409）→ 入 `outbox/queue.json`，
下轮先 `flush` 再干别的，成功移除、失败累加 `attempts`，队列上限 200 且优先保回执。

**心跳**：`state/heartbeat.json` 带 `at / device_id / module_version / last_poll / next_poll /
连续失败 / 积压 / update_pending / alert`。状态没变时按 30 分钟节流写，压住 commit 数量。

**自更新**：`commands/module/manifest.json` 的 version 比本地 `VERSION` 高 → 下载文件到
`daemon.new/` → 写 `state/update-pending.json` → **只提示重启，绝不 eval 或热替换正在跑的自己**。

**回流**：`tools/read_relay.py` 读 `receipts/ state/heartbeat.json logs/` → 生成当日摘要 →
写 `assistant/journal/YYYY-MM-DD.md`。手机还没真机跑过时回执为空是正常的。

## v1.3 增量：保活换架构（不是补补丁）

**从「常驻 `setInterval`」改成「系统闹钟拉起的单轮进程」。** 依据上游 6.8.0 实测能力：
`timing/BootCompletedReceiver.kt`（开机恢复定时任务库）、`AlarmTimedTaskScheduler`、
`@ScriptModule(name="tasks")` 的 `addDisposableTask / addIntentTask / queryTimedTasks / removeTimedTask`，
以及 Manifest 里的 `RECEIVE_BOOT_COMPLETED / SCHEDULE_EXACT_ALARM / FOREGROUND_SERVICE /
REQUEST_IGNORE_BATTERY_OPTIMIZATIONS / POST_NOTIFICATIONS`。

```
setup.js（装机一次）
  ├─ 打印 6 步权限清单（电池优化 / 自启动 / 通知 / 调度引擎 / 精确闹钟 / Doze 观测）
  ├─ tasks.addIntentTask({ path: once.js, action: BOOT_COMPLETED })   开机双保险
  ├─ tasks.queryTimedTasks({path}) → removeTimedTask 清旧闹钟
  └─ tasks.addDisposableTask({ path: once.js, delay: 60s })           首个闹钟
                    ↓ 系统到点拉起
once.js（单轮，跑完退出）
  ├─ state/round.lock 抢锁（另一进程在跑 → 直接退出，不排闹钟）
  ├─ round.runRound()  ← 与 daemon.js 共用同一份核心
  ├─ 清锁
  └─ clearPending + addDisposableTask({ delay: 本轮算出的间隔 })
                    ↓ 进程死了也没关系，闹钟会再拉起
```

- `daemon.js` 保留为常驻兼容模式，与 `once.js` 共用 `round.js`，行为一致
- `tasks` 模块不可用 → `once.js` 自动降级为 `setInterval` 常驻，心跳写 `keepalive=loop-fallback`
- 心跳新增 `mode / keepalive / paused`；回执与心跳统一 `device_id`，型号另存 `hardware`
- 本地 `round.lock` 写入非原子，极端并发靠仓库 `claims` 先写先得兜底，不会重复执行同一任务

**装机步骤（v1.4 起）**：装 `CyberHand-v1.4.apk` → 第一次打开弹一次「粘贴 PAT」→ 完事。
APP 自己在 `MainActivity.onCreate` 里调 `CyberHandBootstrap.onHomeCreated()`：释放 assets、
写 config、跑 setup.js 排定时任务；之后由开机广播 / 原生闹钟 / JS tasks 三条并行拉起 once.js。
**不需要用户去脚本列表点运行，也不需要手动跑任何 js 文件。**
`daemon.js` 保留为常驻兼容模式，主路径是单轮 `once.js`。

**新增控制项**：`commands/PAUSE.json`（`enabled=true` 暂停，拉长到 60 分钟再醒）、
manifest 每条可带 `depends_on: ["task_id"]`（前置失败则下游跳过并写 `fail/skipped`）。
本地日志按 `log_retention_days=14` 轮转。

**仍未解决**：真机实跑、commit 合并写、人格回写、commit 签名验真。
逐项状态见 [open-items.md](open-items.md)。
