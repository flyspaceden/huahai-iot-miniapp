# 华海农业物联网 · 农户微信小程序

- 界面一律中文；改动只在分支 / 独立 worktree 上做，提交信息用 `type(scope): 描述`。
- `main` = 已上传微信的最新开发版：分支 → PR → CI → 合并 → 只从 `main` 上传，上传后打 `v<版本号>` 标签。
- 改动按风险分 L0 / L1 / L2 三档，审查力度、上传和回滚规则见 [docs/operations/release-tiers.md](docs/operations/release-tiers.md)。
- `git push`、上传微信、设体验版、提审、发布，每一步都先问用户；L2 合并和上传前须用户明确同意。
- 审查和测试只抓主要功能和安全，不过度测试。
- `miniprogram/config.js`（含 `apiBaseUrl` 和版本号）不进 git；小程序源码里不放任何服务端密钥。
- 未明确的业务规则先向用户核实，不自行决定。
