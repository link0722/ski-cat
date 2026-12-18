# 项目卡与自动化进度（ski-cat）

> 依据《从 Issue 到发布：GitHub 项目自动化实施手册》第 01 步建立。所有自动化脚本与工作流均以此处的真实命令、版本来源、权限边界和回退预案为准。

## 01｜项目卡

| 项目卡字段 | 当前配置 |
|---|---|
| 项目名称、仓库、产品一句话介绍 | **暹罗猫滑雪（ski-cat）** · `https://github.com/link0722/ski-cat` · 一套零外部素材的代码生成 3D 滑雪小游戏：没有关卡，前 1320 米是五座 U 型雪谷组成的固定赛道，之后是同一座按里程流式生成的无限雪山，靠升级弹弓与雪橇一道坡一道坡越滑越远，另有 10 套雪场地图与角色/雪橇部件技能体系。 |
| 产品类型、目标用户、可用环境 | Web PWA（GitHub Pages）+ 微信小游戏 + 抖音小游戏；面向休闲玩家；需支持 WebGL2 的现代移动/桌面浏览器或微信/抖音小游戏运行时。 |
| 默认分支 / PR 目标分支 / 正式发布来源 | 默认分支 `main`；PR 目标分支 `main`（`main + 短期任务分支`，如 `fix/42-xxx`、`feat/xxx`）；正式发布来源为通过全部 CI 的 `main` 提交。 |
| 运行时、包管理器、锁文件、支持平台 | Node.js `>=18`（CI 固定 Node `22`）、`npm`、`package-lock.json`；零运行时外部依赖（仅 `devDependencies: esbuild` 用于小游戏打包）；支持 Web / 微信 / 抖音。 |
| 安装依赖 / 启动开发环境 | 安装：`npm ci`（仅构建小游戏包时需要）；启动：`npm run serve`（`node tools/serve.mjs`，访问 `http://localhost:8787/`；本机打开 `?debug=1` 可显示开发环境的调试面板）。 |
| 静态检查 / 文档检查 / 单项测试 | 语法：`node --check`；离线清单：`npm run check:offline`；文档与版本一致：`npm run check:docs`；地形物理：`npm run check:terrain`；养成与迁移：`npm run check:progression`；无限雪山自检：`node tools/check-levels.mjs [起始块] [结束块]`（`--detail` 看各等级实跑，`--curve` 实跑出距离曲线）；渲染冒烟：`node tools/check-render.mjs`（不用浏览器和 WebGL，用 three.js 把流式分块和十张皮肤都建一遍）。 |
| 完整测试 / 构建或打包 / 最小冒烟测试 | 完整验证：`npm run check && npm run check:docs && npm run check:terrain && npm run check:progression && node tools/check-render.mjs && node tools/check-levels.mjs 1 1000`；打包：`npm run build`（生成 `dist/weixin/`、`dist/douyin/`）；最小冒烟：`node tools/check-levels.mjs` + 打开 `http://localhost:8787/` 确认 0 控制台报错。 |
| 版本来源 / 发布渠道 / 验证用户可用的方式 | 唯一版本来源：`js/version.js`（发版时与 `package.json`、`sw.js` `VERSION` 及 `CHANGELOG.md` 同步，由 `npm run check:docs` 强制校验）；网页发布渠道：GitHub Pages（`https://link0722.github.io/ski-cat/`）+ GitHub Releases（附小游戏 zip 包）；可用性验证：线上拉取 `/js/version.js` 校验目标版本号且 `/index.html` 返回 HTTP 200。 |
| 发布人 / 审查人 / 失败通知接收人 | 仓库维护者 `@link0722`（个人维护：确认需求、批准 AI 修复、审查并合并 PR、触发正式发布与失败处理）。 |
| 上一个可用版本 / 回退入口 / 数据兼容限制 | 上一基线提交 `352dda3`（v2.3.x），当前版本 `v2.7.0`（`skicat-v20`）；Web 回退方式：在 `main` 上通过 `git revert <sha>` 回滚并递增 `sw.js` 的 `VERSION` 重新部署（不可强推覆盖历史）；存档兼容限制：客户端 `localStorage['skicat.save.v1']` 迁移（`js/core/storage.js`）不可逆，升级存档结构时必须保留向后兼容迁移逻辑。 |
| AI 可处理目录 / 禁止修改范围 / 单次资源上限 | 允许目录（需维护者单次授权指定子集）：`js/core/`（不含 `storage.js` 迁移结构）、`js/game/`、`js/render/`、`js/ui/`、`css/`、`tools/`、`docs/`；禁止 AI 修改：`.github/`、`package.json`、`package-lock.json`、`vendor/`、`minigame/`、`js/core/storage.js` 迁移逻辑、任何发布/支付凭据配置；单次上限：超时 15 分钟、最多尝试 2 轮修复、只创建/更新 1 个草稿 PR、严禁自动合并或自动发版。 |

## 进度与证据记录

| 步骤 | 状态 | 变更落点 | 验收证据 | 遗留问题 / 下一步 |
|---|---|---|---|---|
| 01 | ✅ 已完成 | `docs/PROJECT_CARD.md` | 本地命令与版本基线均已核对实测通过 | 随版本迭代更新“上一个可用版本” |
| 02 | ✅ 已完成 | `CONTRIBUTING.md`, `.github/PULL_REQUEST_TEMPLATE.md` | 模板含 `Refs #`、验证证据与回退清单 | 在 GitHub 仓库 Settings 中开启 `main` 分支保护 |
| 03 | ✅ 已完成 | `README.md` | 首屏入口、线上试玩地址、CI 徽章、反馈链接齐全 | 后续可补充 `assets/promo/` 实机宣传图 |
| 04 | ✅ 已完成 | `.github/ISSUE_TEMPLATE/*.yml`, `.github/labels.yml`, `tools/sync-labels.mjs` | 3 套结构化表单 + `config.yml` + 11 个标准标签定义 | 推送后手动执行一次 `Sync Labels` 工作流同步标签 |
| 05 | ✅ 已完成 | `.github/workflows/ci.yml` | 覆盖 `check`、`check:docs`、`check:terrain`、`check:progression`、`check-levels 1 1000`、`build` | 首次在 GitHub Actions 跑绿后设为分支保护必需检查 |
| 06 | ✅ 已完成 | `CHANGELOG.md`, `docs/release-manifest.json`, `tools/release-notes.mjs` | 本地 `node tools/release-notes.mjs 2.5.0` 提取验证通过 | 每次发版前维护 `Unreleased` 与 `release-manifest.json` |
| 07 | ✅ 进行中 | Issue #1 → PR #2 (`c6f0aac`) → `v2.5.1` | 已完成 PR 合并、短按跳/长按空翻回归用例与实机验收，待触发 `Release & Verify` 完成线上验证与回访 | 跑完 `v2.5.1` 发布后记录 Run 编号 |
| 08 | ✅ 已完成 | `.github/workflows/issue-triage.yml` | 纯规则分流、`<!-- intake:v1 -->` 幂等更新、受 `ENABLE_AUTO_TRIAGE` 控制 | 推送后建一条测试 Issue 验收 |
| 09 | ✅ 已完成 | `tools/check-docs.mjs` + `ci.yml` `docs-check` | 检查相对链接、图片存在性、多文件版本号同步与清单格式 | 已在本地验证退出码 `0` |
| 10 | ✅ 已完成 | `.github/workflows/release.yml` | 串行 `validate → test-and-package → publish → verify-live → feedback`，默认 `draft` | 首次使用 `mode=draft` 演练 |
| 11 | ✅ 已完成 | `tools/feedback-issues.mjs` + `release.yml` `feedback` | 默认 `dry-run`、`<!-- shipped:... -->` 去重、支持 `feedback-only` 单独补发 | 仅在 `verify-live` 成功后运行 |
| 12 | ✅ 已完成 | `.github/workflows/ai-analyze.yml`, `tools/ai-analyze.mjs` | 仅 `contents: read` / `issues: read`，脱敏、JSON Schema 校验、仅输出内部草稿 | 需配置 Secret `AI_API_KEY` 与变量 `ENABLE_AI_ANALYSIS=true` 后启用 |
| 13 | ✅ 已完成 | `.github/workflows/ai-fix.yml`, `tools/check-ai-scope.mjs` | 维护者权限校验、路径白名单/黑名单守卫、全量验证后才推隔离分支 | 默认关闭，需设 `ENABLE_AI_FIX=true` |
| 14 | ✅ 已完成 | `.github/workflows/ai-fix.yml`, `.github/workflows/pr-review.yml` | 草稿 PR 查重更新；只读审查永不自动批准/合并 | 合并始终由维护者人工决策 |
| 15 | ✅ 已完成 | `docs/AUTOMATION_RUNBOOK.md`, `.github/workflows/sync-labels.yml` | 5 个独立总开关变量、故障处置表与人工接管流程 | 定期复盘并补充回归用例 |
