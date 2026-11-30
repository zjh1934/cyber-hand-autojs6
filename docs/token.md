# 凭证与信任：还欠的账

这几项都是工程事实，不是使用限制。列出来是为了别把「能跑」误当成「能长期托付」。

## 1. 手机端 token 明文

`config.json` 里 `token` 是明文。AutoJs6 里其他脚本能读同一目录，等于同机任何脚本都拿得到。
**没做**：加密存储 / Android Keystore / 按指纹解锁后才注入。

## 2. sha256 自证

`commands/manifest.json` 里的 `sha256` 和脚本在**同一个仓**。能改仓的人改 manifest 就能改校验值，
手机照跑。校验只能防传输损坏和 CDN 拿到旧版，防不了「仓被改」。

**没做**：验 commit 的 GPG/SSH 签名，或用仓外一把独立公钥对 manifest 签名、手机只认那把钥匙。

## 3. 细粒度 PAT（已生效）

已换成 **fine-grained PAT**（`GET /user` 无 `scopes` 字段，账号 `zjh1934`）：
两个仓都 200、`cyber-hand-scripts` 确认 `private=true`，用它完成了 v1.3 的 push、
测试矩阵与唯一一条发版线（一个 Release 页、一个 APK）。沙盒侧存在 `.cyberhand/local.env`（权限 600），
**不进仓库、不进交付包、不进任何日志**；`publish.py` 用完后立刻把 token 从 `.git/config` 抹掉。

- 手机端 `config.json` 需要填同一把（或另发一把只给手机的），私有仓必填
- 旧的两把凭证（`sk-` 与第一把 `ghp_`）都曾在对话里明文出现过，请在平台**撤销**
- 建议给 PAT 设过期（90 天），到期换新的填回 `local.env` 即可，代码不用改

**仍没做**：手机端加密存储、目录级权限隔离（GitHub 的 Contents 权限是整仓粒度）。

## 4. PAT 权限复核

`Contents: write` 理论上也能改 `commands/`。更紧的做法是分成两把钥匙：
手机只读 `commands/` + 只写 `receipts/ logs/ state/ claims/`，但 GitHub 的 Contents 权限是**整仓粒度**，
做不到目录级。真要隔离得把指令仓和回流仓拆成两个仓。

**没做**：拆仓。目前靠「单向单写者约定 + git 历史可审计」，不是硬隔离。

## 5. `eval(src)` 的执行面

手机对拉下来的脚本做 `eval`。配合上面的 sha256 自证，仓 = 手机的执行权。
条款写清楚：只执行 `commands/scripts/` 下、manifest 登记过、sha256 对得上的文件；
`STOP.json` 能一键停；`cancel.json` 能撤回。但**没有沙箱隔离**，脚本能用到 AutoJs6 的全部 JS API。

**没做**：给脚本单独限权运行时。这是 AutoJs6 本身的模型决定的，要改得动宿主。
