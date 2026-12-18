# 贡献与开发指南（CONTRIBUTING）

欢迎为 **暹罗猫滑雪（ski-cat）** 提交反馈、修复或改进！本项目遵循「先复现验证、再最小修改、发布验证通过后再关闭 Issue」的交付规范。

## 1. 本地开发环境

- 运行时：Node.js `>=18`（推荐 Node 22）
- 启动网页版（零依赖）：

```bash
npm run serve
# 浏览器打开 http://localhost:8787/
```

- 如需验证或打包微信 / 抖音小游戏，先安装唯一开发依赖 `esbuild`：

```bash
npm ci
npm run build
```

## 2. 分支与提交规范

- **分支策略**：采用 `main + 短期任务分支`，每个分支只处理一个明确意图：
  - 修复 Bug：`fix/<issue号>-<简短英文描述>`（例如 `fix/42-ice-grip`）
  - 新增功能：`feat/<issue号>-<简短英文描述>`
  - 文档/配置：`docs/<简短描述>` 或 `chore/<简短描述>`
- **提交信息**：推荐使用 `类型(范围): 中文说明`（如 `fix(physics): 修正冰面落地后的侧滑衰减`），AI 协助提交在末尾保留 `Co-Authored-By`。
- **关联 Issue 规则（重要）**：
  - 统一在 PR 正文和提交中使用 **`Refs #<编号>`**。
  - **禁止**在 PR 中使用 `Fixes #` / `Closes #` / `Resolves #` 自动关闭 Issue——Issue 应保持打开直到目标版本真正上线并完成线上可用性验证后，再由发布回访流程或维护者关闭。
## 3. 提交 PR 前的本地必跑检查

修改完成后，请在本地执行与 CI 相同的校验命令，并将结果摘要填入 PR 模板：

```bash
# 1. 文档链接、版本同步与发布清单检查
npm run check:docs

# 2. 离线缓存清单（sw.js）与小游戏打包合规检查（需 npm ci）
npm run check

# 3. 地形物理 / 养成经济与存档迁移检查
npm run check:terrain
npm run check:progression

# 4. 无限雪山自检（默认前 240 块约 30 公里，全量 1 1000 约 128 公里）
node tools/check-levels.mjs 1 100
node tools/check-levels.mjs --curve       # 改了数值后，实跑出新的距离曲线 TARGET_CURVE，填回 js/core/levels.js 再跑一遍自检
```

## 4. 版本号与更新日志约定

- `js/version.js` 是唯一版本源。发版时需同步更新以下四处（`npm run check:docs` 会自动校验）：
  1. `js/version.js`（`VERSION`）
  2. `package.json`（`version`）
  3. `sw.js`（`VERSION` 递增，如 `skicat-v15` → `skicat-v16`，确保手机端离线缓存自动更新）
  4. `CHANGELOG.md`（日常 PR 先写入 `## [Unreleased]`，发版时归入 `## [x.y.z] - YYYY-MM-DD`）
- 新增网页端加载的 `.js` 文件时，必须同步加入 `sw.js` 的 `FILES` 清单。

## 5. AI 协助开发边界

- 未经维护者明确授权，AI 仅可进行只读分析，不得直接改代码、发版或关闭 Issue。
- 获授权的隔离修复只生成 **Draft PR**，且严禁为通过 CI 放宽测试断言、删除用例或改动 `.github/` 与 `js/core/storage.js` 存档迁移逻辑。
- 更多自动化运维与开关说明见 [docs/AUTOMATION_RUNBOOK.md](docs/AUTOMATION_RUNBOOK.md) 与 [docs/PROJECT_CARD.md](docs/PROJECT_CARD.md)。
