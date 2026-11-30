# 中继仓库协议 v1.1

把「谁写哪里」钉死，避免我和手机互相覆盖文件、PUT 撞 409。

```
zjh1934/cyber-hand-scripts   （私有仓）
│
├── commands/                ← 只有我写（你发号施令，我发布指令）
│   ├── manifest.json         任务清单：task_id / path / sha256 / priority / timeout_ms
│   └── scripts/*.js          任务脚本
│
├── receipts/                ← 只有手机写（回执，我读）
│   └── <task_id>.json        ack → running → done/fail，覆盖更新，git 历史留四阶段
│
├── logs/                    ← 只有手机写（执行日志，我查 bug）
│   └── YYYY-MM-DD.md
│
└── state/                   ← 只有手机写（状态，我读）
    ├── executed.json         已跑过的 sha256 集合，幂等去重
    └── runtime.json          running / poll_seq / last_poll / next_poll / 连续失败
```

**单向、单写者**：我读 `receipts/ logs/ state/`，不写；手机读 `commands/`，不写。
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

| 形态 | applicationId | 签名 | 覆盖安装 |
|---|---|---|---|
| 模块版（v1.1 默认） | `org.autojs.autojs6`（官方宿主） | 官方签名 | 同签名直接覆盖 |
| 定制版 | `com.cyberhand.assistant` | 自有 `cyberhand.jks` | 固定不卸载 |

模块版装的是官方 AutoJs6 APK + `daemon/` 模块，包名天然固定，不会变。
定制版由 `custom-apk.yml` 改 `globalApplicationId` 并换自有 keystore 编出，
从 `VERSION = 1.1` 起迭代，改 VERSION push 即出下一版。
