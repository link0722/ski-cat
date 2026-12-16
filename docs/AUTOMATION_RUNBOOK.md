# 自动化运维、开关与应急手册（Runbook）

> 对应手册第 15 步：确保任何时候都能一键关闭机器人、安全恢复人工流程，并追踪每次自动化动作。

## 1. 仓库变量总开关（Repository Variables）

在 GitHub 仓库进入 **Settings → Secrets and variables → Actions → Variables** 配置以下开关：

| 变量名 | 默认行为（未设置时） | 作用范围 | 暂停方式 |
|---|---|---|---|
| `ENABLE_AUTO_TRIAGE` | **开启**（`!= 'false'`） | Issue 自动分类、首次确认与缺项追问（`issue-triage.yml`） | 设为 `false` |
| `ENABLE_AUTO_FEEDBACK` | **开启**（`!= 'false'`） | 发布验证成功后的 Issue 自动回访（`release.yml` 的 `feedback`） | 设为 `false` |
| `ENABLE_AI_ANALYSIS` | **关闭**（需显式设为 `true`） | Issue 只读 AI 分析草稿（`ai-analyze.yml`） | 设为 `false` 或删除 |
| `ENABLE_AI_FIX` | **关闭**（需显式设为 `true`） | 维护者授权后的受控 AI 隔离修复（`ai-fix.yml`） | 设为 `false` 或删除 |
| `ENABLE_AI_REVIEW` | **关闭**（需显式设为 `true`） | PR 只读证据审查（`pr-review.yml`） | 设为 `false` 或删除 |

## 2. 启用 AI 能力所需的 Secrets 与可选变量

在 **Settings → Secrets and variables → Actions → Secrets** 配置：

- `AI_API_KEY`：OpenAI 兼容接口（或兼容端点如 Gemini OpenAI 兼容层 / DeepSeek / OpenAI）的 API Key。
- 可选 Variables：
  - `AI_BASE_URL`：接口基地址（默认 `https://api.openai.com/v1`）。
  - `AI_MODEL`：模型名称（默认 `gpt-4o-mini`，可在单次触发时或变量里覆盖）。
  - `AI_MAX_TOKENS`：单次回复最大 Token（默认 `2000`，用于成本上限控制）。

> **安全边界**：`ci.yml`（外部 PR）绝不读取任何 `AI_API_KEY` 或发布凭据；`ai-analyze.yml` 只有只读权限；`ai-fix.yml` 强制校验触发者拥有 `admin`/`maintain`/`write` 权限，且禁止修改 `.github/`、`package*.json`、`vendor/`、`minigame/` 和 `js/core/storage.js`。

## 3. 首次初始化清单（推送后只需做一次）

1. 在 GitHub Actions 手动运行 **`Sync Labels`**，自动创建全部 11 个标准标签（类型标签 + 状态流转标签 + AI 标记）。
2. 打开 **Settings → Branches**，为 `main` 添加分支保护规则：
   - 勾选 **Require a pull request before merging**（个人维护时不要勾选强制他人审批）。
   - 首次 `CI` 工作流跑绿后，勾选 **Require status checks to pass before merging**，并选择 `Verify (Checks, Levels & Build)` 和 `Docs & Version Check`。
3. 如需启用 AI 分析/修复/审查，再添加 `AI_API_KEY` 并将对应 `ENABLE_AI_*` 变量设为 `true`。

## 4. 常见故障处置矩阵

| 故障现象 | 第一动作 | 恢复步骤与验收标准 |
|---|---|---|
| 自动回复重复刷屏 | 将 `ENABLE_AUTO_TRIAGE` 设为 `false`，取消运行中的 triage 任务 | 检查 `<!-- intake:v1 -->` 标记与 `concurrency` 组；修复后用测试 Issue 连续编辑两次确认仅 1 条回复 |
| AI 连续修复失败或越界 | 保持草稿 PR 关闭或停用，将 `ENABLE_AI_FIX` 设为 `false` | 查看 Job Summary 中的 `check-ai-scope.mjs` 与测试日志，由维护者人工缩小范围或手修 |
| CI 未执行或停留在旧提交 | 暂停合并 PR | 核对触发事件与最新 commit SHA；若是机器人创建的 PR，手动触发一次 `CI`（`workflow_dispatch`）或使用 PAT/GitHub App |
| 发布后线上版本未更新或不可用 | **不要**运行 `feedback`；在 `main` 上执行 `git revert <sha>` 并递增 `sw.js` `VERSION` 重新推送 | 确认 `https://link0722.github.io/ski-cat/js/version.js` 恢复可用版本后再继续 |
| 线上发布已成功，但回访通知失败 | **不要重新发版**；保留 Release 与 `docs/release-manifest.json` | 在 Actions 运行 `Release` 工作流，选 `mode=feedback-only`、`dry_run_feedback=false` 补发，去重标记 `<!-- shipped:... -->` 会跳过已通知的 Issue |
| 通知后用户反馈回归 | 在对应 Issue 补充回归说明，移除 `status:released` 并重新打开，改标 `status:confirmed` | 明确影响版本与修复排期，纳入下一版本清单 |

## 5. 关闭全部自动化后的人工交付路径

即便把以上 5 个变量全部设为 `false`，仍可完全靠本地命令交付：

```bash
npm ci
npm run check:docs
npm run check
npm run check:terrain
npm run check:progression
node tools/check-levels.mjs 1 1000
npm run build
node tools/release-notes.mjs 2.5.0
```

确认无误后通过 PR 合并至 `main`，等待 GitHub Pages 部署完成并核对线上 `js/version.js` 版本号，再人工回访关联 Issue。
