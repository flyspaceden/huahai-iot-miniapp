# 小程序改动分档与发布规则

与平台仓库 `docs/operations/release-tiers.md` 同一套规则，这里只写小程序的差异。

## 基本约定

- `main` = 已上传微信的最新开发版。改动一律在分支上做 → 开 PR → CI 通过 → 合并 → **只从 `main` 上传**。
- 上传、设体验版、提审、发布，每一步都要用户点头；`git push`（含标签）同样先问。
- 审查和测试只抓主要功能和安全，不为文案、像素、罕见边界补测试或反复审查。

## 三个档位

按改动里风险最高的那一项定档。

| 档位 | 范围 | 审查 |
|---|---|---|
| **L0** | 只改文案、样式（`.wxss`）、图片；合计 ≤10 个文件；不新增代码文件（`.js`/`.wxml`/`.json`） | 不审查，CI 通过即可合并 |
| **L1** | 其余普通改动（页面逻辑、新页面、服务函数等） | 一轮审查 |
| **L2** | 见下表 | 深度审查 + 安全审查，最多 3 轮；**合并前、上传前都要用户明确同意** |

L2 范围：

| 类别 | 小程序里的位置 |
|---|---|
| 登录 / 授权 / 手机号 | `pages/login`、`pages/qrLogin`、`pages/bindPhone`、`pages/account`、`services/session.js`、`services/admin-auth.js`、`services/qr-login.js`、`services/oa-binding.js`，以及任何调用 `wx.login` / `getPhoneNumber` 的改动 |
| 支付、订阅消息 | `requestPayment`、`requestSubscribeMessage`（现在在 `services/alert-center.js`、`insurer/me/index.js`） |
| 工程配置 | 根目录 `project.config.json`（AppID、编译设置） |
| 权限 / 域名 | `miniprogram/app.json` 的 `permission`、`requiredPrivateInfos`、插件等；公众平台合法域名的增改 |
| 请求层 | `services/api.js`；`services/farm.js`、`services/files.js` 等处凡涉及 API 基址、鉴权头、上传鉴权的改动；`config.example.js` 的字段 |
| 依赖 | `miniprogram/package.json`、`miniprogram/package-lock.json` |
| 流程与规则 | `.github/`、`AGENTS.md`、`CLAUDE.md`、`REVIEW.md`、本文件 |

CI 碰到上述大部分路径会打一条 L2 警告，只是提醒，定档以本文为准。

## 流程

1. 从最新 `main` 开分支（建议独立 worktree），按档位开发。
2. 本地跑和改动相关的测试；需要全量时在 `miniprogram/` 下：
   - 测试：`node --test --test-concurrency=1 <文件>`（CI 的跑法见 `.github/workflows/ci.yml`）
   - 静态检查：`npm run check`（本机装了微信开发者工具时会额外做 WXML/WXSS 原生编译）
3. 开 PR，按模板写清档位；CI 通过；按档位审查；L2 取得用户同意后合并。
4. 合并后从 `main` 上传（见下节）。

关于测试：`tests/legacy-known-failures.txt` 列的 20 个旧主线测试在当前代码上已知失败，CI 照跑、只报告不阻断；其余测试必须全部通过。不要往这个清单里加新文件来绕过失败。

## 版本号、上传与打标签

- 版本号格式 `<主>.<次>.<修>-rc.<YYYYMMDD>`，例如 `0.6.8-rc.20261203`。每次上传递增，不复用。
- 版本号写在 `miniprogram/config.js` 的 `version` 字段。这个文件被 `.gitignore` 忽略（里面还有 `apiBaseUrl`），**不进 git**；`config.example.js` 里的 `0.2.0` 只是占位，不用改。所以 git 里的版本记录就是标签名。
- 上传步骤（用户同意后）：
  1. 在 `main` 的待上传提交上新建干净的 worktree。
  2. 从上一次上传用的目录复制 `miniprogram/config.js`，只把 `version` 改成新版本号；确认 `apiBaseUrl` 是正式 HTTPS 地址、`localTest` 为 `false`。
  3. `cd miniprogram && npm ci && npm run build:ui`，再跑一次 `npm run check`。
  4. 用微信开发者工具命令行上传：`/Applications/wechatwebdevtools.app/Contents/MacOS/cli upload --project <worktree> -v '<版本号>' -d '<说明>'`。看到 `✔ upload` 才算成功；主包超过 2 MB 就停下报告。
  5. 打标签：`git tag v<版本号> <上传的提交SHA>`（沿用现有轻量标签），经用户同意后 `git push origin v<版本号>`。
  6. 在发布记录或 runbook 里记下：版本号、提交 SHA、上传时间、包大小。
- 只上传为开发版。设体验版、提审、发布由用户在公众平台操作或单独授权。

## 回滚

- **体验版出问题**：在公众平台「版本管理」把体验版切回上一个开发版（如果它还在列表里）。
- **上一个开发版已被覆盖**：在上一个标签 `v<上一版本>` 上新建 worktree，按上面步骤重新上传（`-d` 注明“回退”），再把体验版指向它。
- **代码层面**：在 `main` 上 `git revert <SHA>`，走正常 PR 流程，之后用新版本号重新上传。
- **线上正式版**：公众平台「版本管理」提供版本回退，需用户本人操作。
