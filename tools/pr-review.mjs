// =============================================================
// pr-review.mjs —— PR 只读证据审查脚本（对应手册第 14 步）
// 只报告有代码证据的问题（位置、影响、复现/建议），绝不自动批准或合并。
// =============================================================
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const prNumber = Number(process.env.PR_NUMBER);
const headSha = process.env.HEAD_SHA || '';
const baseRef = process.env.BASE_REF || 'origin/main';
const apiKey = process.env.AI_API_KEY;
const baseUrl = (process.env.AI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
const model = process.env.AI_MODEL || 'gpt-4o-mini';

if (!apiKey) {
  console.log('未配置 AI_API_KEY，跳过 AI PR 审查。');
  process.exit(0);
}

const diff = execFileSync('git', ['diff', `${baseRef}...HEAD`, '--', 'js/', 'tools/', 'sw.js', 'index.html', 'package.json'], {
  encoding: 'utf8',
  maxBuffer: 4 * 1024 * 1024,
}).slice(0, 18000);

if (!diff.trim()) {
  writeFileSync('pr-review.md', `<!-- ai-review:${headSha.slice(0, 12)} -->\n本次 PR 未涉及核心代码变更，无代码审查意见。\n`, 'utf8');
  process.exit(0);
}

const sys = [
  '你是 ski-cat 项目的只读代码审查员。',
  '规则：只指出有明确 diff 证据的问题（潜在 bug、内存/材质泄漏、物理回归、离线缓存遗漏、存档兼容风险、安全问题）。',
  '不要做无关风格吹毛求疵，绝不假装拥有批准或合并权限。',
  '用简洁中文 Markdown 输出，每条含：位置、风险等级（高/中/低）、影响与具体修复建议；若无明显问题直接写「未发现高/中风险问题，请维护者完成最终人工审阅」。',
].join('\n');

const res = await fetch(`${baseUrl}/chat/completions`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({
    model,
    temperature: 0.2,
    max_tokens: 1400,
    messages: [
      { role: 'system', content: sys },
      { role: 'user', content: `PR #${prNumber} (${headSha.slice(0, 7)})\n\n\`\`\`diff\n${diff}\n\`\`\`` },
    ],
  }),
});

if (!res.ok) throw new Error(`AI PR 审查请求失败：HTTP ${res.status}`);
const data = await res.json();
const body = (data.choices?.[0]?.message?.content || '未生成审查意见。').trim();

const out = [
  `<!-- ai-review:${headSha.slice(0, 12)} -->`,
  `### AI 只读审查建议（提交 \`${headSha.slice(0, 7)}\`）`,
  '',
  '> 仅供参考，不代表批准合并；最终审查与合并决定由维护者作出。',
  '',
  body,
  '',
].join('\n');

writeFileSync('pr-review.md', out, 'utf8');
console.log('已生成 pr-review.md');
