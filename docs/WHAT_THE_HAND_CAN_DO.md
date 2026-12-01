# 这只手到底能干什么（v2.7）

> 用户原话：「你要让它干活，操作我的手机，这才是核心」「不是让你一直搞开机自启」。
> 所以这份文档只写**核心链路**和**能力边界**，不写保活。

## 一句话

我往私有仓 `commands/manifest.json` 写一条指令 → 手机上的 agent 抓到 →
按 commit SHA 取脚本、校验 sha256 → 在 AutoJs6 引擎里执行 →
结果写回 `results/ / shots/ / receipts/ / logs/ / state/` → 我读回来。

**中间不需要你点运行、不需要你导出、不需要服务器、不需要 ntfy。**
APP 打开一次，agent 就常驻抓指令；我换一次 manifest，它下一轮就干新活。

## 现阶段**不做**的事（已从默认链路移除）

- ❌ 开机自启 / BOOT_COMPLETED 广播 / MY_PACKAGE_REPLACED 自动拉起
- ❌ JobScheduler 15 分钟看门狗
- ❌ 8s/20s/40s 三段重试、兜底通知、前台常驻保活
- ❌ `setup_boot.js` 往 IntentTaskDatabase 登记开机任务
- ❌ probe / diag / 心跳自测脚本占用任务队列

这些不是能力，是「让进程活着」的运维。**等核心链路在真机上跑顺了再谈**，
现在它们只会把任务队列和日志淹掉，让你以为我一天到晚在跑没用的东西。

## 我给它什么（下行，开放集合）

任意 JavaScript，在 AutoJs6 引擎里执行，**不用改 APK、不用重装**：

- 读数据：相册/截图、剪贴板、通知、本地文件、设备信息、已装应用、
  前台 App、控件树、APP 日志、电量/存储/内存、网络状态
- 做动作：点击 / 滑动 / 输入、启动 App、发通知、读写文件、
  HTTP 请求、定时循环、截图、调用任意 Android Java API
- 配置：`poll_interval_minutes` 由我在 manifest 里改，抓多勤我说了算
- 控制字：`STOP.json` 急停、`cancel.json` 撤回、`expires_at` 过期

## 它给我什么（上行，开放集合）

`Relay.putJson(cfg, path, obj)` 写什么我就读什么，**没有固定字段**：

| 分区 | 写者 | 内容 |
|---|---|---|
| `commands/` | 只有我 | manifest + 脚本 |
| `results/` | 手机 | 任意结果 JSON（本次：`device_snapshot` / 图片元信息） |
| `shots/` | 手机 | base64 图片，我 `read_shot.py --all` 解码看 |
| `receipts/` | 手机 | ack → running → done/fail，带 error + stack |
| `logs/` | 手机 | 本地滚动日志 + APP Java 日志镜像 |
| `state/` | 手机 | 心跳、`executed.json` 去重、轮询游标 |

我按 `stack` 排错 → 改脚本 → 换 nonce 重发 → 它下一轮执行。**闭环。**

## 本次挂的两条真实指令（不是测试）

1. `relay-device-snapshot-001` — 把设备身份、电量、存储、前台 App、
   已装应用清单、剪贴板、控件树根节点、本地目录、APP 日志尾部、网络状态
   一次性写回 `results/`
2. `relay-pick-shots-002` — 从相册随机取 3 张截图，压到 1000px / JPEG 70%，
   逐张写 `shots/`，我解码直接看图

## 事实边界（不是我贴的禁令，是系统）

- 系统权限必须你在系统设置里授：无障碍、所有文件访问、截屏授权、
  通知读取、相册。**不授权 = 对应字段返回 `{error:...}`，脚本不中断**，
  我把原因写回 `results/`，据此发下一条指令或提示你开哪项
- 数据只回流到你自己的私有仓 `cyber-hand-scripts`，token 只存手机本机
- 发号施令在你：我按你这句话下发任务，不做隐蔽驻留

## 判据（不再用「我调用了」冒充「它跑了」）

- `results/agent_boot-*` 出现 = 脚本引擎真的执行到 agent.js 第一行
- `results/direct_run_*` = 三条启动路径哪条返回了非 null
- `receipts/relay-device-snapshot-001.json` = 我下发的真实任务被真机执行并回写
- `shots/relay-pick-shots-002-*.json` = 相册图真的回来了

**在这四条出现之前，不说「通了」。**

## v2.7 这次具体改了什么（对照你的批评）

| 你指出的 | 改动 |
|---|---|
| 「一天跑的都是开机自启脚本」 | 删掉 `BootService` 的 3s/12s/30s 三段重试；`FirstRun.kick` 不再调 `KeepAlive.schedule`；`agent.js` 不再 eval `setup_boot.js` 登记 BOOT_COMPLETED；自定义 `BootReceiver` 改为自闭合、不注册任何广播 action |
| 「让它干活、操作我的手机才是核心」 | 任务队列从 `probe` 换成两条真实指令：`device_snapshot`（拿设备/前台App/已装应用/剪贴板/控件树/本地文件/日志）与 `pick_shots`（相册取 3 张图回传） |
| 「花时间查资料、敲代码，别等编译」 | 读上游 `Scripts.kt / ScriptIntents.kt / PathChecker.java / ScriptShortcutIntentFactory.kt` 与真机跑通的二开 `dafeiyu-phone`，确认 Rhino 兼容写法；`javaHttp` 从反射创建 byte[] 改成 `InputStream.read()` 逐字节，避免各 Rhino 版本不稳；全部改动一次写完、本地 6 套回归一次跑完，只触发一次 CI |
| 「把新版本安装包打出来」 | v2.7 包由 `build-app` 编译，固定入口 `/releases/latest` |

**上游自带的开机广播不动**（AutoJs6 自身定时任务要用，且「上游 10396 文件零覆盖」是硬约束）——
不注册广播的是**我加的** `com.cyberhand.boot.BootReceiver`，所以这只手不会再被系统自动拉起来。
