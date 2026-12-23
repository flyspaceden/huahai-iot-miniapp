# 小程序改动分档与发布规则

与平台仓库 `docs/operations/release-tiers.md` 同一套规则，这里只写小程序的差异。

## 基本约定

- `main` = 已上传微信的最新开发版。改动一律在分支上做 → 开 PR → CI 通过 → 合并 → **只从 `main` 上传**。
- **与平台不同：任何档位（含 L0）上传微信都要用户同意**；设体验版、提审、发布也一样。`git push`（含标签）同样先问。
- 审查和测试只抓主要功能和安全，不为文案、像素、罕见边界补测试或反复审查。

## 三个档位

按改动里风险最高的那一项定档；**拿不准就往高一档**。

| 档位 | 范围 | 审查 |
|---|---|---|
| **L0** | 只改文档、文案、样式（`.wxss`）、图片；合计 ≤10 个文件；不新增代码文件（`.js`/`.wxml`/`.json`） | 不审查，CI 通过即可合并 |
| **L1** | 其余普通改动（页面逻辑、新页面、服务函数等） | 一轮审查 |
| **L2** | 见下表 | 深度审查 + 安全审查，最多 3 轮；**合并前、上传前都要用户明确同意** |

L2 范围：

| 类别 | 小程序里的位置 |
|---|---|
| 登录 / 授权 / 手机号 | `pages/login`、`pages/qrLogin`、`pages/bindPhone`、`pages/account`、`services/session.js`、`services/admin-auth.js`、`services/qr-login.js`、`services/oa-binding.js`，以及任何调用 `wx.login` / `getPhoneNumber` 的改动 |
| 支付、订阅消息 | 目前没有支付。订阅消息（`requestSubscribeMessage`）现在在 `services/alert-center.js`、`insurer/me/index.js`；以后新增支付或订阅消息调用同样算 L2 |
| 工程配置 | 根目录 `project.config.json`（AppID、编译设置） |
| 权限 / 域名 | `miniprogram/app.json` 的 `permission`、`requiredPrivateInfos`、插件等；公众平台合法域名的增改 |
| 请求层 | `services/api.js`；`services/farm.js`、`services/files.js` 等处凡涉及 API 基址、鉴权头、上传鉴权的改动；`config.example.js` 的字段 |
| 依赖 | `miniprogram/package.json`、`miniprogram/package-lock.json` |
| 流程与规则 | `.github/`、`scripts/verify.js`、`scripts/ci-test.js`、`tests/legacy-known-failures.txt`、`AGENTS.md`、`CLAUDE.md`、`REVIEW.md`、本文件 |

`services/permissions.js`、`services/roles.js` 只根据服务端返回的权限和职责决定显示哪些入口、列出哪些职责名（真正的权限由服务端判定），按 L1 处理；如果改成在客户端放行写操作，就算 L2。

CI 碰到上述大部分路径会打一条 L2 警告，只是提醒，定档以本文为准。

**热修复**：线上急需修的问题同样走分支 → PR → CI → 合并 → 从 `main` 上传，档位和审查不降；只是优先处理。

## 流程

1. 从最新 `main` 开分支（建议独立 worktree），按档位开发。
2. 本地跑和改动相关的测试。需要和 CI 完全一样的全量检查时，在仓库根目录：
   ```bash
   (cd miniprogram && npm ci) && TZ=Asia/Shanghai node scripts/ci-test.js && (cd miniprogram && npm run check)
   ```
   本机装了微信开发者工具时，`npm run check` 会额外做 WXML/WXSS 原生编译（CI 上没有，会打印 SKIP）。
3. 开 PR，按模板写清档位；CI 通过；按档位审查；L2 取得用户同意后合并。
4. 合并后从 `main` 上传（见下节）。

关于测试：`tests/legacy-known-failures.txt` 是旧主线测试在当前代码上的已知失败用例清单（按“文件名::用例名”逐条列出）。CI 只豁免清单里的用例：这些文件里出现清单外的失败就判失败，清单内用例变成通过会提示删除。其余测试必须全部通过。不要往清单里加行来绕过新失败。

## 版本号、上传与打标签

- 版本号格式 `<主>.<次>.<修>-rc.<YYYYMMDD>`，例如 `0.6.8-rc.20261203`。每次上传递增，不复用。
- **真正的版本号以上传命令的 `-v` 和 git 标签为准。** `miniprogram/config.js` 的 `version` 字段只是本地记录：这个文件被 `.gitignore` 忽略（里面还有 `apiBaseUrl`），不进 git；请保持它与 `-v` 一致。`config.example.js` 里的 `0.2.0` 只是占位，不用改。
- 上传步骤（用户同意后）：
  1. 在 `main` 的待上传提交上新建干净的 worktree。
  2. 从上一次上传用的目录复制 `miniprogram/config.js`，把 `version` 改成新版本号；确认 `apiBaseUrl` 是正式 HTTPS 地址、`localTest` 为 `false`。
  3. 确认 `miniprogram/` 下没有 `miniprogram_npm/`（旧目录里可能还留着已删掉的组件库，会一起传上去），再在 `miniprogram/` 跑一次 `npm run check`。没有第三方运行依赖，不用安装或构建 npm 包。
  4. 用微信开发者工具命令行上传：
     ```bash
     /Applications/wechatwebdevtools.app/Contents/MacOS/cli upload --project <worktree> \
       -v '<版本号>' -d '<说明>' --info-output <worktree外的文件>.json
     ```
     看到 `✔ upload` 才算成功；包大小从 `--info-output` 写出的文件里读，主包超过 2 MB 就停下报告。没用到的文件也会传上去、算进包里（`project.config.json` 没开 `ignoreUploadUnusedFiles`），所以不要引入整套组件库。
  5. 打标签：`git tag v<版本号> <上传的提交SHA>`（沿用现有轻量标签），经用户同意后 `git push origin v<版本号>`。
  6. 在发布记录或 runbook 里记下：版本号、提交 SHA、上传时间、包大小。
- 只上传为开发版。设体验版、提审、发布由用户在公众平台操作或单独授权。

## 回滚

主路径（用户同意后）：

1. 在上一个标签 `v<上一版本>` 的提交上新建 worktree，**用新版本号**按上面步骤重新上传（`-d` 注明“回退到 <上一版本>”），需要时由用户把体验版指向它。
2. 给这个旧 SHA 打新标签 `v<新版本号>`，标签和上传版本一一对应。
3. 随后在 `main` 上 `git revert` 出问题的提交，走正常 PR，让 `main` 的代码重新等于已上传版本。

补充：

- 公众平台「版本管理」里直接把体验版切回上一个开发版，只在有多人上传、上一版还留在列表里时才可能做到；单人上传会互相覆盖，通常没有这个选项。
- 线上正式版：公众平台「版本管理」提供版本回退，需用户本人操作。
