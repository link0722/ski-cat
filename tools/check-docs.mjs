// =============================================================
// check-docs.mjs —— 文档链接、版本号同步、更新日志与发布清单自检
// 用法：npm run check:docs
// 对应《GitHub 项目自动化实施手册》第 06 / 09 步：本地与 CI 共用一套规则。
// =============================================================
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];

/** 校验磁盘路径真实存在且文件名大小写一致（避免 Windows 通过、Linux CI 报错） */
function existsExactCase(absPath) {
  if (!existsSync(absPath)) return false;
  const rel = relative(ROOT, absPath);
  if (rel.startsWith('..')) return false;
  let cur = ROOT;
  for (const part of rel.split(/[\\/]/).filter(Boolean)) {
    const entries = readdirSync(cur);
    if (!entries.includes(part)) return false;
    cur = join(cur, part);
  }
  return true;
}

/** 递归收集指定目录的 Markdown 文件 */
function collectMarkdown(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git' || name === 'dist') continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) collectMarkdown(full, out);
    else if (name.endsWith('.md')) out.push(full);
  }
  return out;
}

const mdFiles = [
  ...['README.md', 'README.en.md', 'CONTRIBUTING.md', 'CHANGELOG.md']
    .map((f) => resolve(ROOT, f))
    .filter((f) => existsSync(f)),
  ...collectMarkdown(resolve(ROOT, 'docs')),
  ...collectMarkdown(resolve(ROOT, '.github')),
];

// 1. 相对链接与图片引用校验（忽略代码块内部与外链/锚点）
for (const file of mdFiles) {
  const raw = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const stripped = raw.replace(/```[\s\S]*?```/g, '');
  const relFile = relative(ROOT, file).replace(/\\/g, '/');
  const baseDir = dirname(file);

  const linkRe = /!?\[[^\]]*\]\(([^)]+)\)/g;
  for (const m of stripped.matchAll(linkRe)) {
    let target = m[1].trim().split(/\s+/)[0].replace(/^<|>$/g, '');
    if (!target || /^(https?:|mailto:|tel:|data:|#)/i.test(target)) continue;
    target = decodeURIComponent(target.split('#')[0].split('?')[0]);
    if (!target) continue;
    const resolved = normalize(resolve(baseDir, target));
    if (!existsExactCase(resolved)) {
      errors.push(`[断链或大小写不匹配] ${relFile} -> ${m[1]}`);
    }
  }

  const imgSrcRe = /\b(?:src|srcset)="([^"]+)"/g;
  for (const m of stripped.matchAll(imgSrcRe)) {
    const target = m[1].trim();
    if (!target || /^(https?:|data:)/i.test(target)) continue;
    const resolved = normalize(resolve(baseDir, target.split('?')[0]));
    if (!existsExactCase(resolved)) {
      errors.push(`[缺失图片] ${relFile} -> ${target}`);
    }
  }
}

// 2. 版本号唯一源一致性核对（js/version.js ↔ package.json ↔ sw.js ↔ CHANGELOG.md ↔ README.md）
const versionSrc = readFileSync(resolve(ROOT, 'js/version.js'), 'utf8');
const verMatch = /export\s+const\s+VERSION\s*=\s*['"]([^'"]+)['"]/.exec(versionSrc);
if (!verMatch) {
  errors.push('js/version.js 中未找到 export const VERSION');
}
const version = verMatch ? verMatch[1] : '';
const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'));
if (version && pkg.version !== version) {
  errors.push(`版本号不一致：js/version.js=${version}，package.json=${pkg.version}`);
}

const swSrc = readFileSync(resolve(ROOT, 'sw.js'), 'utf8');
if (!/const\s+VERSION\s*=\s*'skicat-v\d+';/.test(swSrc)) {
  errors.push("sw.js 中的 VERSION 格式应为 'skicat-v<数字>'");
}

const changelog = readFileSync(resolve(ROOT, 'CHANGELOG.md'), 'utf8').replace(/\r\n/g, '\n');
const headingRe = /^## \[([^\]]+)\]/gm;
const seenVersions = new Set();
for (const m of changelog.matchAll(headingRe)) {
  const v = m[1];
  if (seenVersions.has(v)) errors.push(`CHANGELOG.md 存在重复版本章节：[${v}]`);
  seenVersions.add(v);
}
if (!seenVersions.has('Unreleased')) {
  errors.push('CHANGELOG.md 缺少 ## [Unreleased] 章节');
}
if (version && !seenVersions.has(version)) {
  errors.push(`CHANGELOG.md 缺少当前版本章节：## [${version}]`);
}

const readme = readFileSync(resolve(ROOT, 'README.md'), 'utf8');
if (version && !readme.includes(version)) {
  errors.push(`README.md 中未体现当前版本号 ${version}`);
}

// 3. 发布清单 Schema 校验（docs/release-manifest.json）
const manifestPath = resolve(ROOT, 'docs/release-manifest.json');
if (existsSync(manifestPath)) {
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (typeof manifest.version !== 'string' || !manifest.version) {
      errors.push('docs/release-manifest.json 缺少有效的 version 字段');
    }
    if (!Array.isArray(manifest.items)) {
      errors.push('docs/release-manifest.json 的 items 必须是数组');
    } else {
      const validStatus = new Set(['resolved', 'partial', 'reverted', 'dropped', 'internal']);
      for (const [idx, it] of manifest.items.entries()) {
        if (!Number.isInteger(it.issue) || it.issue <= 0) {
          errors.push(`docs/release-manifest.json items[${idx}] 缺少合法正整数 issue`);
        }
        if (!validStatus.has(it.status)) {
          errors.push(`docs/release-manifest.json items[${idx}] 的 status 非法：${it.status}`);
        }
        if (typeof it.summary !== 'string' || !it.summary.trim()) {
          errors.push(`docs/release-manifest.json items[${idx}] 缺少 summary`);
        }
      }
    }
  } catch (e) {
    errors.push(`docs/release-manifest.json 解析失败：${e.message}`);
  }
}

console.log(`文档与版本检查：共检查 ${mdFiles.length} 个 Markdown 文件，当前版本 v${version}`);
if (errors.length) {
  for (const err of errors) console.error(`不达标：${err}`);
  process.exit(1);
}
console.log('文档链接、版本号同步与发布清单全部达标。');
