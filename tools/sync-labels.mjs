// =============================================================
// sync-labels.mjs —— 将 .github/labels.yml 幂等同步到 GitHub 仓库
// 用法：node tools/sync-labels.mjs [--dry-run]
// 依赖环境变量：GITHUB_TOKEN, GITHUB_REPOSITORY (owner/repo)
// =============================================================
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dryRun = process.argv.includes('--dry-run');

/** 解析简单的两级 YAML 标签列表 */
function parseLabels(src) {
  const list = [];
  let cur = null;
  for (const raw of src.replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('- ')) {
      cur = {};
      list.push(cur);
      const rest = line.slice(2).trim();
      if (rest) {
        const idx = rest.indexOf(':');
        if (idx > 0) cur[rest.slice(0, idx).trim()] = rest.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
      }
    } else if (cur) {
      const idx = line.indexOf(':');
      if (idx > 0) cur[line.slice(0, idx).trim()] = line.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
    }
  }
  return list;
}

const labels = parseLabels(readFileSync(resolve(ROOT, '.github/labels.yml'), 'utf8'));
if (!labels.length) {
  console.error('.github/labels.yml 未解析出任何标签');
  process.exit(1);
}

for (const l of labels) {
  if (!l.name || !/^[0-9a-fA-F]{6}$/.test(l.color || '')) {
    console.error(`标签配置无效：${JSON.stringify(l)}`);
    process.exit(1);
  }
}

if (dryRun) {
  console.log(`[dry-run] 解析到 ${labels.length} 个标准标签：${labels.map((l) => l.name).join(', ')}`);
  process.exit(0);
}

const token = process.env.GITHUB_TOKEN;
const repo = process.env.GITHUB_REPOSITORY;
if (!token || !repo) {
  console.error('缺少 GITHUB_TOKEN 或 GITHUB_REPOSITORY 环境变量');
  process.exit(1);
}

const headers = {
  Authorization: `Bearer ${token}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'Content-Type': 'application/json',
};

const apiBase = `https://api.github.com/repos/${repo}/labels`;
const existingRes = await fetch(`${apiBase}?per_page=100`, { headers });
if (!existingRes.ok) {
  console.error(`获取现有标签失败：HTTP ${existingRes.status}`);
  process.exit(1);
}
const existing = new Map((await existingRes.json()).map((l) => [l.name.toLowerCase(), l]));

let created = 0;
let updated = 0;
let unchanged = 0;

for (const l of labels) {
  const prev = existing.get(l.name.toLowerCase());
  const payload = JSON.stringify({ name: l.name, color: l.color, description: l.description || '' });
  if (!prev) {
    const r = await fetch(apiBase, { method: 'POST', headers, body: payload });
    if (!r.ok) throw new Error(`创建标签 ${l.name} 失败：HTTP ${r.status}`);
    created++;
  } else if (prev.color.toLowerCase() !== l.color.toLowerCase() || (prev.description || '') !== (l.description || '')) {
    const r = await fetch(`${apiBase}/${encodeURIComponent(prev.name)}`, { method: 'PATCH', headers, body: payload });
    if (!r.ok) throw new Error(`更新标签 ${l.name} 失败：HTTP ${r.status}`);
    updated++;
  } else {
    unchanged++;
  }
}

console.log(`标签同步完成：新增 ${created}，更新 ${updated}，未变化 ${unchanged}（共 ${labels.length} 个）`);
