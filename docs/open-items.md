# 未竟事项清单 · v1.1 → v1.4

逐版把「真正要长期自己跑」还缺的东西全部摊开，标清状态。不粉饰：没做的就写没做。

当前版本 **v2.0（重新设计）**。v1.x 整条线作废：用户明确指出「不是让你在一坨屎上再改」，
要求参考已经跑在真机上的 AutoJs6 / AutoX.js AI 二开版本重新设计。见根目录 `REDESIGN.md`。

v2.0 借鉴清单（代码在 `v2/`）：
- 大肥鱼 `DafeiyuBoot`（MIT）：`BootService` 前台服务 + `ShortcutActivity + path` 启动脚本 +
  8/20/40s 重试 + MIUI 兜底通知；`setup_boot.js` 往宿主 `IntentTaskDatabase` 登记开机任务
- PokeClaw（Apache-2.0）：`AppLogStore` 滚动日志 + `KeepAlive` JobScheduler 看门狗
- 官方 `AutoJs6-Plugin-MCP-Server`（MPL-2.0）：调用→宿主执行→回结果模型，换成仓库文件版
- 指令源改为**私有中转仓主动轮询**，不接 ntfy / Webhook / 本地 HTTP server
- APP 内新增日志页（看 / 清空 / 导出分享），日志自动 PUT 回 `logs/`

**v1.4 及之前已修（历史，不是当前方案）**：

1. 收敛成「一个中转仓 + 一个软件仓 + 一个 APK」；多建的 `cyber-hand-app` 已删，模块版 Release/tag 全清
2. 修装不上的 -991（旧版挑中 32 位 inrt 分包）：只 `assembleAppRelease` + 精确 universal + 硬校验 `lib/arm64-v8a/`
3. **修「装完是哑的」**：旧版只把 JS 塞进 assets，没有任何东西运行它，我还让用户手动跑一个 js 文件——
   这是链路设计错误，不是用户操作问题。v1.4 在 AutoJs6 里编进
   `CyberHandBootstrap / CyberHandService / CyberHandReceiver` 三个原生类 + MainActivity 一行 hook，
   APP 一打开自动释放 overlay → 首次贴一次 PAT → 跑 setup.js；之后开机广播 / 原生闹钟 / JS tasks
   三条并行拉起服务，服务通过上游 `ScriptExecutionIntentService` 执行 once.js，
   once.js 自己抓指令、自己执行、自己回执。

**仍未在真设备验证**：Doze、厂商杀后台、精确闹钟权限、首次截屏授权、反射拿上游类是否成功。
编译期静态断言 27 项能证明自启层编进包里，但证明不了它在真机上醒得来。见第 8 组。

## 状态记号

- ✅ 本轮已补（代码 + 测试 + 文档）
- 🟡 部分补（有骨架，还差真机/跨系统验证）
- ⬜ 未做（明确列出，不假装完成）

---

## 1. 保活 ✅（v1.3 已改架构，不是补补丁）

查了上游 10396 个文件，AutoJs6 6.8.0 **自带整套后台能力**：
`timing/BootCompletedReceiver.kt`（开机恢复定时任务库）、`AlarmTimedTaskScheduler / JobTimedTaskScheduler /
WorkTimedTaskScheduler`、`@ScriptModule(name="tasks")` 的 `addDisposableTask / addIntentTask /
queryTimedTasks / removeTimedTask`，以及 Manifest 里的 `RECEIVE_BOOT_COMPLETED`、
`SCHEDULE_EXACT_ALARM`、`FOREGROUND_SERVICE`、`REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`、
`POST_NOTIFICATIONS`。所以不用自己造轮子。

**架构改动**：从「常驻 `setInterval`」改成「**系统闹钟拉起的单轮进程**」。
`setup.js` 挂首个闹钟 + 开机广播；`once.js` 跑一轮 → 清锁 → `clearPending` → `addDisposableTask` 排下一次 → 退出。

| 项 | 状态 | 说明 |
|---|---|---|
| 进程被厂商杀后台 | ✅ | 进程死了无所谓，闹钟到点由系统重新拉起 |
| Doze 冻结周期任务 | 🟡 | 调度引擎选 AlarmManager 精确闹钟可缓解；`heartbeat.last_poll_at` vs `next_poll_at` 记录真实推迟量，真机未验 |
| 开机自启 | ✅ | 上游 `BootCompletedReceiver` 恢复持久任务库；`setup.js` 另注册 `BOOT_COMPLETED` IntentTask 双保险 |
| 前台服务 / 常驻通知 | ✅ | **不再需要**：单轮跑完即退，不依赖前台服务 |
| 忽略电池优化引导 | 🟡 | `setup.js` 打印 6 步清单，仍需用户手动开（系统设置不能代开） |
| 崩溃后自动重拉 | ✅ | 每轮自排下一次；`state/round.lock` 僵死超 `task_timeout_ms` 可被接管 |
| 跨进程互斥 | ✅ | 本地 `round.lock` + 仓库 `claims` 先写先得；本地锁非原子，极端并发靠 claims 兜底 |
| 心跳让远端知道还活着 | ✅ | `state/heartbeat.json` 带 `mode / keepalive / paused`，节流写 |
| 降级 | ✅ | `tasks` 模块不可用时 `once.js` 自动退化为 `setInterval` 常驻，并写进心跳 |

**仍诚实留白**：整组是**基于上游真实 API + mock 运行时验证**，没有在真 AutoJs6 设备上跑过（见第 8 组）。

## 2. 多设备 ✅/🟡

| 项 | 状态 |
|---|---|
| 抢任务 | ✅ `lib/lease.js`：`claims/<task_id>.json` 先写先得，PUT 409 / 已存在即让出 |
| 回执同名覆盖 | ✅ 认领后只有赢家写回执；回执带 `device_id` 与 `writer` |
| `executed.json` 全局 | 🟡 仍是单活跃设备模型；并行多设备需拆 `state/<device>/executed.json` |
| 租约过期 / 僵死释放 | ✅ claim 带 `at` 与 `status`，超 `lease_ttl_ms` 可被同设备或其他设备接管 |
| 409 重试 | ✅ 交给 `lib/outbox.js` 补传 |

## 3. 指令生命周期 ✅

| 项 | 状态 |
|---|---|
| 撤回单条 | ✅ `commands/cancel.json` 列 task_id，抓到即跳过并写 `fail/cancelled` 回执 |
| 急停 | ✅ `commands/STOP.json` 的 `enabled=true` → 本轮全部不跑，只写心跳 |
| 过期 | ✅ manifest 每条可带 `expires_at`，过期跳过 |
| 失败不永久吞掉 | ✅ 改成 `markFailed` 不写 hashes，按 `max_retries` 重试；到上限才 `markDone(放弃)` |
| 依赖顺序 | ✅ manifest 可带 `depends_on: ["task_id"]`，前置失败则下游写 `fail/skipped` 回执，不执行 |
| 周期任务 | ⬜ 没有 cron 型指令，全部是一次性（与 15 分钟轮询语义重叠，先不做） |
| 暂停/恢复 | ✅ `commands/PAUSE.json` 一键开关；暂停时拉长到 `paused_interval_minutes=60` 再醒，心跳标 `paused` |

## 4. 回执 / 仓库膨胀 ✅/🟡

| 项 | 状态 |
|---|---|
| 写失败本地积压补传 | ✅ `lib/outbox.js`，PUT 失败入 `outbox/queue.json`，下轮补传成功后移除 |
| token 过期 / 401 / 403 | ✅ 明确记 `last_error` 并写告警心跳，不再静默 |
| 四阶段四次 commit | 🟡 仍是四次，但加了 `[skip ci]`；下一步合并成「一天一个 jsonl」 |
| runtime 每轮一 commit | ✅ 节流：状态未变且未到 `heartbeat_min_interval` 就不写 |
| 日志轮转 / 保留天数 | ✅ 本地按 `log_retention_days=14` 清理旧 `.md`（`files.remove` 不存在时静默跳过，不动仓库） |
| 回执按设备分目录 | ⬜ 单活跃设备模型下不需要，列在这里备查 |

## 5. 回流到我这一侧 ✅/🟡

| 项 | 状态 |
|---|---|
| 谁定时读回执 | ✅ `tools/read_relay.py`：用中继仓 token 拉 `receipts/ state/heartbeat.json logs/`，生成摘要给我 |
| 心跳 / 存活 | ✅ `state/heartbeat.json` 带 `at / device_id / module_version / 连续失败 / 下次抓取` |
| 连续失败告警 | ✅ 心跳里 `alert` 字段 + `tools/read_relay.py` 打出告警 |
| 我主动被触发 | 🟡 依赖我在会话里跑 `read_relay.py`；没有独立于会话的定时唤醒（那是另一层调度） |
| 健康看板 | ⬜ 没有 UI |

## 6. 模块自更新 🟡

| 项 | 状态 |
|---|---|
| 发现新版本 | ✅ `lib/selfupdate.js` 拉 `commands/module/VERSION` 与清单比对本地 `VERSION` |
| 下载新文件 | ✅ 落到 `daemon.new/`，写 `state/update-pending.json` |
| 不覆盖正在跑的自己 | ✅ 只下载 + 提示，不 `eval` 自身、不热替换 |
| 自动重启生效 | 🟡 `update-pending.json` 的 hint 已写清「把 `daemon.new/` 覆盖到 `daemon/` 再重跑 setup.js + once.js」；**不会自动覆盖自己**，仍需人工一步，真机步骤未验 |
| 版本上报 | ✅ 回执与心跳都带 `module_version`；`commands/module/` 已上传 v1.3 全套文件 |

## 7. 养成那条线（最初的目标）✅/🟡

| 项 | 状态 |
|---|---|
| `assistant/state.md` | ✅ 私有中继仓已建，记出厂设定 / 当前配置 / 学会了什么 |
| `assistant/journal/` | ✅ 每日摘要目录 |
| 执行经历沉淀 | 🟡 `tools/read_relay.py` 会把当日回执汇成一段写回 `assistant/journal/YYYY-MM-DD.md` |
| 人格回写 | ⬜ 目前只是「记规矩」，没做到「日记改写口吻」；这是产品层下一版 |
| 与陪伴项目对齐 | ⬜ 前面聊的 Everthine / 大肥鱼那套「日记→自画像→回写身份」还没接 |

## 8. 测试与真机 🟡

| 项 | 状态 |
|---|---|
| 逻辑单测 | ✅ 16 组 JS（139 例）+ 3 组契约（77 项）= **216 例全过**，含 keepalive / 主脚本实跑 / 装机脚本实跑 |
| 自启注入演练 | ✅ `patch_upstream.py` 对本地上游副本跑通，静态断言 27 项（`tests/test_bootstrap.py`）：MainActivity hook 在 onCreate 内、3 个 Kotlin 存在、服务引用 `ScriptExecutionIntentService`、Manifest 有 BOOT_COMPLETED、assets 含 setup.js/once.js/config 模板、凭证未编进源码。顺手修了 `copytree` 在受限文件系统报 `Operation not permitted`（改逐文件 copyfile） |ted`，改逐文件 `copyfile` |
| 端到端 mock 一轮 tick | ✅ `test_e2e.js` 串起主链路 |
| **主脚本完整实跑** | ✅ `tests/harness/autojs6-runtime.js` 模拟 AutoJs6 全部全局 API，直接 `require("daemon/once.js")` 跑 25 例：抢锁→抓→认领→eval 脚本→四阶段回执→心跳→清锁→排闹钟；另含幂等/持锁跳过/失败/PAUSE/写失败补传 6 个场景 |
| **装机脚本实跑** | ✅ `test_setup_runtime.js` 5 例，验证开机广播 + 首个闹钟 + `state/setup.json` |
| 409 / 401 / 500 路径 | ✅ outbox、lease、主脚本 F 场景覆盖 |
| 真机抓到的 bug（mock 也复现） | ✅ ① `logger.out` 调全局 log 与 `capture` 互相递归 → `Maximum call stack size exceeded`；② 回执与心跳用了两套 device_id → 回流关联不上。都已修 |
| AutoJs6 真机 / 模拟器跑守护 | ⬜ **仍没跑过**。mock 运行时再像也不是真机：无障碍、Doze、厂商杀后台、精确闹钟权限都验不了 |
| 定制 APK 编译 | ✅ 编译链路已跑通（run `46455057567`）：根因是 `globalApplicationId` 被当 namespace 用，整变量替换导致 R/KSP 换包、Kotlin `CompilationErrorException`。改为只覆盖 `defaultConfig.applicationId` + `resourcePackageName` 指回 namespace 后通过。<br>⚠️ **但那一轮产出的包挑错了**（`AutoJs6.inrt` 32 位分包，64 位机 -991 装不上），已删掉全部旧 Release。<br>✅ **已修并验证**：`build-app` run `46471168577` 全步 success → 唯一 `v1.3` Release 挂 `CyberHand-v1.3.apk` 38.1 MB；只 `assembleAppRelease`、精确取 `*-universal.apk`、CI 内硬校验 `lib/arm64-v8a/`（含重签后二次校验） |

## 9. 凭证与信任 ⬜（工程项，不是禁令）

| 项 | 状态 |
|---|---|
| 手机 `config.json` 明文 token | ⬜ 未加密；AutoJs6 里其他脚本可读 |
| sha256 与 manifest 同仓自证 | ⬜ 改 manifest 即可改校验值；下一步应验 commit 签名或独立密钥验签 |
| 细粒度 PAT 替换 | ✅ 已换成有效的 fine-grained PAT（无 `scopes` 字段），`GET /user` → `zjh1934`、两个仓都 200、私有仓 `private=true`。旧的两把（明文出现过的 `sk-` 与第一把 `ghp_`）请在平台撤销 |
| 一键同步 | ✅ `tools/publish.py` 实跑通过：验有效性 → push → 触发 `test-matrix` 与 `build-app` 两条工作流 → 抹掉 `.git/config` 里的 token |
| PAT 最小权限复核 | ⬜ 目前是单仓 Contents 读写，理论上能改 `commands/` |

---

## 下一轮优先级

1. ✅ **包与自启层已出**：`v1.4` 唯一 Release，CI 内校验 `lib/arm64-v8a/`
   与自启层编译期断言。**剩下的是真机装一次**，确认不再报 -991
2. **真机验自启闭环**（第 8 组）——覆盖安装 v1.4 → 打开 APP → 填一次 PAT →
   看 `state/heartbeat.json` 是否出现、`receipts/` 是否有 `relay-shot-001`、
   `shots/` 是否回传了图。这是唯一剩下的硬骨头：mock 和静态断言都验不了
   Doze、厂商杀后台、精确闹钟权限、反射拿上游类、首次截屏授权
3. **人格回写**（第 7 组）——把「赛博助手」从分发器变回养成的那个她
4. **commit 合并写**（第 4 组）——四阶段四次 commit 压成一天一个 jsonl
5. **commit 签名验真**（第 9 组）——目前 sha256 与 manifest 同仓自证
6. **撤销旧的两把凭证**——`sk-` 与第一把 `ghp_` 都曾在对话里明文出现，用完即弃
