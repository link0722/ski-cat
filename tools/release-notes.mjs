// =============================================================
// release-notes.mjs —— 从 CHANGELOG.md 提取指定版本的发布说明
// 用法：node tools/release-notes.mjs <version> [--out path/to/notes.md]
// 不手写第二份发布说明；缺章节或内容为空时返回退出码 1。
// =============================================================
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const version = (args[0] || '').replace(/^v/, '').trim();
const outIdx = args.indexOf('--out');
const outFile = outIdx >= 0 ? args[outIdx + 1] : null;

if (!version) {
  console.error('用法：node tools/release-notes.mjs <version> [--out notes.md]');
  process.exit(1);
}

const changelog = readFileSync(resolve(ROOT, 'CHANGELOG.md'), 'utf8').replace(/\r\n/g, '\n');
const lines = changelog.split('\n');
const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const startRe = new RegExp(`^## \\[${escaped}\\](?:\\s*-\\s*(.+))?$`);

let start = -1;
let end = lines.length;
for (let i = 0; i < lines.length; i++) {
  if (start === -1) {
    if (startRe.test(lines[i])) start = i;
  } else if (/^## \[/.test(lines[i])) {
    end = i;
    break;
  }
}

if (start === -1) {
  console.error(`CHANGELOG.md 中未找到版本章节：## [${version}]`);
  process.exit(1);
}

const body = lines.slice(start + 1, end).join('\n').trim();
if (!body) {
  console.error(`CHANGELOG.md 中版本 [${version}] 章节内容为空`);
  process.exit(1);
}

const output = `${lines[start]}\n\n${body}\n\n---\n在线体验：https://link0722.github.io/ski-cat/\n`;
if (outFile) {
  writeFileSync(resolve(process.cwd(), outFile), output, 'utf8');
  console.log(`已提取 v${version} 发布说明到 ${outFile}`);
} else {
  process.stdout.write(output);
}
