# 未竟事项清单 · v1.1 → v1.2

上一版只打通了「抓 → 排 → 跑 → 回执」主链路。这份把**真正要长期自己跑**还缺的东西全部摊开，标清状态。不粉饰：没做的就写没做。

## 状态记号

- ✅ 本轮已补（代码 + 测试 + 文档）
- 🟡 部分补（有骨架，还差真机/跨系统验证）
- ⬜ 未做（明确列出，不假装完成）

---

## 1. 保活 ⬜（最硬的一块，本轮只补了可观测，没补系统级常驻）

| 项 | 状态 | 说明 |
|---|---|---|
| 进程被厂商杀后台 | ⬜ | `setInterval` 随 AutoJs6 进程死，无自恢复 |
| Doze 冻结周期任务 | 🟡 | `runtime.last_poll_at` vs `next_poll_at` 能看出被推迟，但不能阻止 |
| 开机自启 | ⬜ | 需 AutoJs6 的 `BOOT_COMPLETED` 广播 + 自启动白名单，模块没挂 |
| 前台服务 / 常驻通知 | ⬜ | 没起，锁屏后优先级低 |
| 忽略电池优化引导 | ⬜ | 装机步骤里没写 |
| 崩溃后自动重拉守护 | ⬜ | 需要外部看门狗（Termux:Tasker / 系统闹钟 / 另一台设备） |
| 心跳让远端知道还活着 | ✅ | `state/heartbeat.json`，节流写，见 `lib/heartbeat.js` |

**结论**：这一组是本系统最接近「纸面能跑、真机跑不住」的地方。下一步应把守护从 `setInterval` 换成
**前台服务 + AlarmManager 精确闹钟 + 开机广播**，三者都要在 AutoJs6 里验证。本轮不冒充已解决。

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
| 依赖顺序 | ⬜ 目前只有 priority 排序，没有 `depends_on` 与「A 成功才跑 B」 |
| 周期任务 | ⬜ 没有 cron 型指令，全部是一次性 |
| 暂停/恢复 | 🟡 `auto_execute:false` 要手改 config，没有一键开关文件 |

## 4. 回执 / 仓库膨胀 ✅/🟡

| 项 | 状态 |
|---|---|
| 写失败本地积压补传 | ✅ `lib/outbox.js`，PUT 失败入 `outbox/queue.json`，下轮补传成功后移除 |
| token 过期 / 401 / 403 | ✅ 明确记 `last_error` 并写告警心跳，不再静默 |
| 四阶段四次 commit | 🟡 仍是四次，但加了 `[skip ci]`；下一步合并成「一天一个 jsonl」 |
| runtime 每轮一 commit | ✅ 节流：状态未变且未到 `heartbeat_min_interval` 就不写 |
| 日志轮转 / 保留天数 | ⬜ 没做，`logs/` 会一直长 |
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
| 自动重启生效 | ⬜ 需要 AutoJs6 重新运行 `daemon/daemon.js`，真机步骤待补 |
| 版本上报 | ✅ 回执与心跳都带 `module_version` |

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
| 逻辑单测 | ✅ 本轮新增 lease / outbox / policy / heartbeat / selfupdate 五组，累计 12 组 |
| 端到端 mock 一轮 tick | 🟡 `test_e2e.js` 串起「抓→认领→排队→执行→回执→去重→补传」 |
| 409 / 401 路径 | ✅ outbox 与 lease 测试覆盖 |
| AutoJs6 真机 / 模拟器跑守护 | ⬜ **没跑过**，所有 JS 只在 Node 与 `node --check` 下验证 |
| 定制 APK 编译 | 🟡 **编译过了，重签挂了**：`assembleRelease` 成功，但「用自有 keystore 重签」步骤失败。已加诊断日志回传分支 `ci-logs-custom` 重跑，截至本版仍在跑，定制 APK **未交付** |

## 9. 凭证与信任 ⬜（工程项，不是禁令）

| 项 | 状态 |
|---|---|
| 手机 `config.json` 明文 token | ⬜ 未加密；AutoJs6 里其他脚本可读 |
| sha256 与 manifest 同仓自证 | ⬜ 改 manifest 即可改校验值；下一步应验 commit 签名或独立密钥验签 |
| 细粒度 PAT 替换旧令牌 | ⬜ 当前用的还是对话里那把；替换步骤写在 `docs/token.md` |
| PAT 最小权限复核 | ⬜ 目前是单仓 Contents 读写，理论上能改 `commands/` |

---

## 下一轮优先级

1. **保活**（第 1 组）——不解决，前面全白搭
2. **真机跑一次**（第 8 组）——把 `daemon/daemon.js` 在 AutoJs6 里实跑，抓真实日志
3. **commit 合并写**（第 4 组）——压住仓库 commit 爆炸
4. **人格回写**（第 7 组）——把「赛博助手」从分发器变回养成的那个她
