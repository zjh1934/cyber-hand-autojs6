# Cyber Hand · AutoJs6 二开模块

在 **AutoJs6（`org.autojs.autojs6`）** 基础上加功能。上游源码一行不改、一个功能不删 —— 二开成果就是一个装进 AutoJs6 的 JS 守护脚本，AutoJs6 原有的编辑器、选择器、录制、打包、插件、AI、Compose 全部原样保留。

## 它多做三件事

1. **自动抓**：把 GitHub 仓库的 commit feed 当成订阅源（就是截图那个「新建订阅」的思路，只不过订阅的是脚本仓），定时取最新 commit → 按 SHA 拉 `manifest.json` 和脚本。
2. **自动跑**：本地 `executed.json` 记已跑过的脚本 sha256，比对出「最新未执行」的那些，直接 `engines.execScriptFile()` 执行，不用人点。跑完记账，下次不重跑。
3. **导出日志**：每次执行的输出、异常、耗时、脚本版本写进 `logs/`，一键导出 / 写回仓库 `logs/`，我读它查 bug 继续改模块。

```
我 push 脚本 → 仓库 commit feed 多一条
      ↓
AutoJs6 守护脚本每 N 分钟读一次
      ↓
manifest + executed.json 比对 → 未执行的那些
      ↓
自动执行 → 日志落盘 → 导出回流
      ↓
我读日志 → 修模块 → 发 v1.1
```

## 版本

`VERSION` 从 **1.0** 起。模块本身不带 Android 包名，装的是 AutoJs6 官方 APK（`org.autojs.autojs6`），所以包名天然固定，覆盖安装 / 升级模块都不用卸载。

迭代：改 `VERSION` → push → CI 重新出模块包与 Release 页。

## 装

1. 装 AutoJs6（Release 页里附了官方 APK）。
2. 把 `daemon/` 整个目录拷到手机，比如 `/sdcard/脚本/cyber-hand/`。
3. 复制 `config.example.json` 为 `config.json`，填 `owner` / `repo`；脚本仓私有就填只读 token。
4. 在 AutoJs6 里运行 `daemon/daemon.js` 一次，它自己挂定时，之后后台跑。
5. 想立刻看日志：运行 `daemon/export.js`，或点「导出日志」。

## 目录

| 路径 | 是什么 |
|---|---|
| `daemon/daemon.js` | 守护主循环：抓 → 判 → 跑 → 记 |
| `daemon/lib/*.js` | feed 解析、未执行判定、日志、导出 |
| `scripts/` | 示例脚本（也可直接用 `cyber-hand-scripts` 仓） |
| `tests/` | 6 套可在 GitHub 上跑的关键测试 |
| `docs/autojs6-integration.md` | 挂点、原功能为何全保留、API 对照 |
| `.github/workflows/` | `test.yml` 测试矩阵 + `release.yml` 出包 |
