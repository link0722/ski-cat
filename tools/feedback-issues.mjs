// =============================================================
// feedback-issues.mjs —— 发布验证成功后的 Issue 去重回访与受控关闭
// 用法：node tools/feedback-issues.mjs [--apply] [--version 2.5.0]
// 对应手册第 11 步：
//   - 默认 dry-run，仅传 --apply 才真正写评论/改标签/关闭
//   - 按 <!-- shipped:<issue>:v<version>:<channel> --> 去重，重跑不刷屏
//   - 先成功发评论，再仅对 status=resolved 且 closeOnRelease=true 的已打开 Issue 关闭
// =============================================================
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const apply = args.includes('--apply');
const verIdx = args.indexOf('--version');
const expectedVersion = verIdx >= 0 ? args[verIdx + 1].replace(/^v/, '') : null;

const manifest = JSON.parse(readFileSync(resolve(ROOT, 'docs/release-manifest.json'), 'utf8'));
const version = (manifest.version || '').replace(/^v/, '');
const channel = manifest.channel || 'web-pages';
const liveUrl = manifest.liveUrl || 'https://link0722.github.io/ski-cat/';

if (!version) {
  console.error('docs/release-manifest.json 缺少 version');
  process.exit(1);
}
if (expectedVersion && expectedVersion !== version) {
  console.error(`发布清单版本 (${version}) 与目标版本 (${expectedVersion}) 不一致，已中止回访`);
  process.exit(1);
}

const eligible = (manifest.items || []).filter((it) => it.status === 'resolved' || it.status === 'partial');
const skipped = (manifest.items || []).filter((it) => it.status !== 'resolved' && it.status !== 'partial');

console.log(`回访计划：v${version} (${channel}) | 模式=${apply ? 'APPLY' : 'DRY-RUN'} | 待处理=${eligible.length} | 过滤跳过=${skipped.length}`);
if (!eligible.length) {
  console.log('本次发布清单没有需要回访的用户 Issue。');
  process.exit(0);
}

const token = process.env.GITHUB_TOKEN;
const repo = process.env.GITHUB_REPOSITORY;

function buildComment(item, author) {
  const marker = `<!-- shipped:${item.issue}:v${version}:${channel} -->`;
  const lines = [
    marker,
    `@${author}，你反馈的问题已在 **v${version}**（${channel}）中处理并完成线上验证。`,
    '',
    `- **本次处理**：${item.summary}`,
  ];
  if (item.remaining) lines.push(`- **尚未覆盖**：${item.remaining}`);
  lines.push(`- **获取方式**：访问 ${liveUrl}（游戏内「设置」底部确认版本号为 \`v${version}\`，如仍是旧版请下拉刷新）`);
  if (item.verifySteps) lines.push(`- **验证方法**：${item.verifySteps}`);
  const refParts = [`版本 \`v${version}\``];
  if (item.pr) refParts.push(`PR #${item.pr}`);
  if (manifest.sha) refParts.push(`提交 \`${manifest.sha.slice(0, 7)}\``);
  lines.push(`- **依据**：${refParts.join(' · ')}`);
  lines.push('', '如果在新版本中仍能复现，请附上当前版本号与最小复现步骤，我们会继续跟进。');
  return lines.join('\n');
}

if (!apply) {
  for (const item of eligible) {
    const willClose = item.status === 'resolved' && item.closeOnRelease === true;
    console.log(`\n--- [DRY-RUN] Issue #${item.issue} (status=${item.status}, close=${willClose}) ---`);
    console.log(buildComment(item, '反馈用户'));
  }
  process.exit(0);
}

if (!token || !repo) {
  console.error('--apply 模式需要 GITHUB_TOKEN 与 GITHUB_REPOSITORY');
  process.exit(1);
}

const headers = {
  Authorization: `Bearer ${token}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'Content-Type': 'application/json',
};
const api = (path) => `https://api.github.com/repos/${repo}${path}`;

for (const item of eligible) {
  const issueRes = await fetch(api(`/issues/${item.issue}`), { headers });
  if (!issueRes.ok) {
    console.error(`读取 Issue #${item.issue} 失败：HTTP ${issueRes.status}`);
    process.exitCode = 1;
    continue;
  }
  const issue = await issueRes.json();
  if (issue.pull_request) {
    console.log(`跳过 #${item.issue}（这是 PR 而非 Issue）`);
    continue;
  }

  const marker = `<!-- shipped:${item.issue}:v${version}:${channel} -->`;
  const commentsRes = await fetch(api(`/issues/${item.issue}/comments?per_page=100`), { headers });
  const comments = commentsRes.ok ? await commentsRes.json() : [];
  const alreadyCommented = comments.some((c) => (c.body || '').includes(marker));

  if (!alreadyCommented) {
    if (issue.state === 'closed') {
      console.log(`跳过已关闭的 Issue #${item.issue}（避免重复打扰）`);
      continue;
    }
    const postRes = await fetch(api(`/issues/${item.issue}/comments`), {
      method: 'POST',
      headers,
      body: JSON.stringify({ body: buildComment(item, issue.user?.login || 'user') }),
    });
    if (!postRes.ok) {
      console.error(`向 Issue #${item.issue} 发送回访评论失败：HTTP ${postRes.status}`);
      process.exitCode = 1;
      continue;
    }
    const posted = await postRes.json();
    console.log(`已回访 Issue #${item.issue}（commentId=${posted.id}）`);
  } else {
    console.log(`Issue #${item.issue} 已存在 v${version} 回访评论，跳过重复发言`);
  }

  // 更新标签：移除 status:pending-release，标记 status:released
  const curLabels = (issue.labels || []).map((l) => (typeof l === 'string' ? l : l.name));
  const nextLabels = [...new Set(curLabels.filter((n) => n !== 'status:pending-release').concat('status:released'))];
  const shouldClose = item.status === 'resolved' && item.closeOnRelease === true && issue.state === 'open';
  const patchBody = shouldClose ? { labels: nextLabels, state: 'closed', state_reason: 'completed' } : { labels: nextLabels };

  const patchRes = await fetch(api(`/issues/${item.issue}`), {
    method: 'PATCH',
    headers,
    body: JSON.stringify(patchBody),
  });
  if (!patchRes.ok) {
    console.error(`更新 Issue #${item.issue} 状态/标签失败：HTTP ${patchRes.status}`);
    process.exitCode = 1;
  } else {
    console.log(`已更新 Issue #${item.issue}：labels=[${nextLabels.join(', ')}]${shouldClose ? '，并已关闭' : '（保持打开）'}`);
  }
}
