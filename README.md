# Cyber Hand · v1.3

**两个仓，一个软件。**

| 仓 | 作用 | 可见性 |
|---|---|---|
| [cyber-hand-autojs6](https://github.com/zjh1934/cyber-hand-autojs6)（本仓） | 软件：以 AutoJs6 为底座二开，CI 出唯一一个 APK | 公开 |
| [cyber-hand-scripts](https://github.com/zjh1934/cyber-hand-scripts) | 中继：`commands/` 我写指令，`receipts/ logs/ state/` 手机写回执 | **私有** |

没有第二个 APP，没有「官方宿主 + 模块包」那套，没有 inrt 变体。
**就一个 APK**，装上一次，之后靠系统闹钟自己拉起。

---

## 下载

[v1.3 Release 页](https://github.com/zjh1934/cyber-hand-autojs6/releases/tag/v1.3) → `CyberHand-v1.3.apk`

- 包名 `com.cyberhand.assistant`（固定，覆盖安装不卸载）
- 签名 `cyberhand.jks`（固定，版本迭代直接覆盖）
- **universal 包，含 arm64-v8a / armeabi-v7a / x86 / x86_64**，64 位手机直接装
- 底座 AutoJs6 6.8.0：编辑器、选择器、录制、打包、AI、插件、Compose 全保留

> 2026-12-01 修过一次装不上的问题：旧版 `assembleRelease` 后按文件名排序随便挑了一个包，
> 结果挑中 `AutoJs6.inrt` 的 32 位分包，64 位机器报 **-991 未适配**。
> 现在只 `assembleAppRelease`，精确取 `*-universal.apk`，并在 CI 里硬校验
> `lib/arm64-v8a/` 存在，缺了直接失败不发版。

## 订阅地址

**软件版本订阅**（公开、免 token，粘进 RSS 阅读器即可）：

| 地址 | 格式 | 说明 |
|---|---|---|
| `https://github.com/zjh1934/cyber-hand-autojs6/releases.atom` | Atom | **最稳**，GitHub 官方生成，任何阅读器都认 |
| `https://raw.githubusercontent.com/zjh1934/cyber-hand-autojs6/main/update.json` | JSON Feed 1.1 | 带 `title` / `items` / `attachments`，APK 作附件 |
| `https://cdn.jsdelivr.net/gh/zjh1934/cyber-hand-autojs6@main/feed.json` | 同上 | **推荐**：新文件名无 CDN 缓存，改完立刻生效；`update.json` 是同源主文件 |

- `update.json` 是合规 **JSON Feed 1.1**（不是自定义清单）：顶层有 `version: https://jsonfeed.org/version/1.1` 与 `title`，每条 item 带 `id / title / url / date_published / content_text`，安装包放在 `attachments[].url`；机器字段放 `_cyber_hand` 扩展里
- raw 有约 5 分钟 CDN 缓存，刚 push 完稍等再「验证」，或地址后加 `?v=2` 破缓存
- 别把 `commits/main` 填进阅读器：那是私有仓指令接口，要 PAT 且不是 feed

### 点条目下载报「返回 HTML 页」怎么办

`releases/tag/v1.3` 是**网页**（`Content-Type: text/html`），`releases/download/...` 会 302 跳到
CDN，部分下载器落地成 HTML 中转页 —— 两者被当成文件抓就会报
`server returned HTML page ... instead of the expected file`。

**已改**：`update.json` 里 `items[].url` 直接指向 APK 二进制（raw，无 302、非 HTML），
`external_url` 才放 Release 页。点条目即下载。

**或者直接把这条粘进下载器「新建任务」**：
```
https://raw.githubusercontent.com/zjh1934/cyber-hand-autojs6/dist/CyberHand-v1.3.apk
```
（由 `mirror-apk.yml` 把 Release 的 APK 原样镜像到独立 `dist` 分支；不污染 main、不触发重编译）

官方直链作备用：`https://github.com/zjh1934/cyber-hand-autojs6/releases/download/v1.3/CyberHand-v1.3.apk`

> 别用 jsDelivr 托管 APK 本体：它对单个文件限 20 MB，38 MB 的包会返回
> `403 File size exceeded`。jsDelivr 只用来放几 KB 的订阅 JSON。

**指令订阅**（私有中继，手机 `config.json` 里填 `owner / repo / branch / token`，代码拼成）：
`https://api.github.com/repos/zjh1934/cyber-hand-scripts/commits/main`

- 匿名 404 是正常的，私有仓必须带 fine-grained PAT
- 拉具体脚本按 commit SHA 走 `contents/<path>?ref=<sha>` + `Accept: raw`，不按分支名拉

## 装

1. 装 `CyberHand-v1.3.apk`
2. 把 `config.example.json` 复制成 `config.json`，填 fine-grained PAT（私有中继仓必填）
3. 在 AutoJs6 里跑一次 **`daemon/setup.js`**
4. 按它打印的 6 步清单开权限（忽略电池优化 / 自启动 / 通知 / 精确闹钟 / 调度引擎 / 锁定后台）
5. 之后不用点，`once.js` 由系统闹钟自己拉起

`daemon/daemon.js` 是常驻兼容模式，`daemon/export.js` 手动导出日志。

## 它怎么自己干活

```
setup.js（装机一次）→ 挂开机广播 + 首个闹钟
        ↓ 系统到点拉起
once.js  抢锁 → 抓中继仓 → 认领 → 执行 → 回执 → 心跳 → 清锁 → 排下一次 → 退出
        ↑ 进程被杀 / Doze / 开机，都由系统闹钟恢复
```

用的是 AutoJs6 6.8.0 自带的 `tasks` 模块与 `BootCompletedReceiver`，不需要前台服务。

## 你问过的那些

| 问题 | 结论 |
|---|---|
| 多久抓一次 | 启动立即；空闲 15 分钟 + 错峰；失败 15→30→60 退避；跑完 catch-up；暂停时 60 分钟 |
| 抓到两条指令 | `priority` 升序、同优先级按发布顺序，串行 FIFO；`depends_on` 可设依赖 |
| 正跑又抓到 | `round.lock` + `runtime.running` + 仓内 `claims` 三层互斥，不并发不重入 |
| 要回执吗 | 要，`ack → running → done/fail`，写 `receipts/<task_id>.json`，含堆栈与末 20 行日志 |
| 回执放哪 | 我写 `commands/ assistant/`；手机写 `receipts/ logs/ state/ claims/ outbox/` |
| 日志怎么导出 | `logs/YYYY-MM-DD.md` 回流中继仓 + `daemon/export.js` 手动分享 |
| 中继仓要 token 吗 | 要，fine-grained PAT 单仓 Contents 读写，填手机 `config.json` |

完整协议 [docs/protocol.md](docs/protocol.md) · 挂点 [docs/autojs6-integration.md](docs/autojs6-integration.md) ·
**还没做的** [docs/open-items.md](docs/open-items.md)

## 测试

本地 16 组 JS 单测 139 例 + 3 组契约 77 项 = **216 例全过**；
GitHub `test-matrix` 8 个 job 全绿（含真出网对账、上游零覆盖）。
`tests/harness/autojs6-runtime.js` 模拟 AutoJs6 全部全局 API，直接跑主脚本 25 例。

**诚实口径**：mock 运行时，**真机仍没跑过**。见 `open-items.md` 第 8 组。

## 版本迭代

改 `VERSION` + 提 versionCode → push → `build-app.yml` 自动出 `v1.4` 页和新 APK。
包名与签名都固定，直接覆盖安装，不用卸载。
