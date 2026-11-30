# 凭证与信任：还欠的账

这几项都是工程事实，不是使用限制。列出来是为了别把「能跑」误当成「能长期托付」。

## 1. 手机端 token 明文

`config.json` 里 `token` 是明文。AutoJs6 里其他脚本能读同一目录，等于同机任何脚本都拿得到。
**没做**：加密存储 / Android Keystore / 按指纹解锁后才注入。

## 2. sha256 自证

`commands/manifest.json` 里的 `sha256` 和脚本在**同一个仓**。能改仓的人改 manifest 就能改校验值，
手机照跑。校验只能防传输损坏和 CDN 拿到旧版，防不了「仓被改」。

**没做**：验 commit 的 GPG/SSH 签名，或用仓外一把独立公钥对 manifest 签名、手机只认那把钥匙。

## 3. 替换成细粒度 PAT

当前链路用的还是早前对话里那把 classic `ghp_`（全仓 scope 很宽）。
该换成 **fine-grained PAT**：

- 只选 `zjh1934/cyber-hand-scripts` 一个仓
- Permissions → `Contents: Read and Write`（回执/日志/状态要写回）
- 设过期（建议 90 天）
- 生成后填进手机 `config.json`，同时替换沙盒 `.cyberhand/local.env` 的 `GH_TOKEN`
- GitHub → Settings → Developer settings → Personal access tokens → 旧的那把删掉

**没做**：替换动作本身。填完不用改任何代码，`config.json` 一个字段的事。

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
