// =============================================================
// check-ai-scope.mjs —— AI 隔离修复路径守卫（对应手册第 13 步）
// 用法：
//   node tools/check-ai-scope.mjs --allowed "js/core/physics.js,js/ui/" --base origin/main
//   node tools/check-ai-scope.mjs --allowed "js/core/physics.js" --files "js/core/physics.js"
// 强制拦截任何对工作流、依赖锁、第三方库、小游戏配置与存档迁移结构的修改。
// =============================================================
import { execFileSync } from 'node:child_process';

const FORBIDDEN = [
  '.github/',
  'package.json',
  'package-lock.json',
  'vendor/',
  'minigame/',
  'js/core/storage.js',
  'tools/check-ai-scope.mjs',
  'tools/check-offline.mjs',
  'tools/check-terrain.mjs',
  'tools/check-progression.mjs',
  'tools/check-levels.mjs',
];

const args = process.argv.slice(2);
const argVal = (flag) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : '';
};

const allowedRaw = argVal('--allowed');
const baseRef = argVal('--base') || 'HEAD~1';
const filesRaw = argVal('--files');

const allowed = allowedRaw
  .split(',')
  .map((s) => s.trim().replace(/\\/g, '/').replace(/^\.\//, ''))
  .filter(Boolean);

if (!allowed.length) {
  console.error('必须通过 --allowed 指定允许修改的路径或目录前缀（逗号分隔）');
  process.exit(1);
}

let changed = [];
if (filesRaw) {
  changed = filesRaw.split(',').map((s) => s.trim().replace(/\\/g, '/')).filter(Boolean);
} else {
  const out = execFileSync('git', ['diff', '--name-only', `${baseRef}...HEAD`], { encoding: 'utf8' });
  changed = out.split(/\r?\n/).map((s) => s.trim().replace(/\\/g, '/')).filter(Boolean);
}

if (!changed.length) {
  console.error('未检测到任何文件改动');
  process.exit(1);
}

const violations = [];
for (const file of changed) {
  for (const ban of FORBIDDEN) {
    if (ban.endsWith('/') ? file.startsWith(ban) : file === ban) {
      violations.push(`命中禁止修改范围 (${ban})：${file}`);
    }
  }
  const ok = allowed.some((prefix) => (prefix.endsWith('/') ? file.startsWith(prefix) : file === prefix));
  if (!ok) {
    violations.push(`超出本次授权范围 [${allowed.join(', ')}]：${file}`);
  }
}

if (violations.length) {
  console.error('AI 路径守卫拦截：');
  for (const v of violations) console.error(`  - ${v}`);
  process.exit(1);
}

console.log(`AI 路径守卫通过：共 ${changed.length} 个变更文件均在授权范围内（${changed.join(', ')}）`);
