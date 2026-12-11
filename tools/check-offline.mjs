// =============================================================
// check-offline.mjs —— 网页版离线缓存清单自检
// 用法：npm run check:offline（npm run check 也会连带跑）
//
// 网页版靠 Service Worker 预先缓存一批文件（sw.js 里的 FILES），才能离线玩。
// 那份清单是手写的：新增一个 js 文件却忘了加进去，在线时看不出来（缓存里没有就走网络），
// 离线打开却会整个起不来。这个脚本从 index.html 出发把实际引用到的文件逐个找出来，和清单核对。
//   清单里缺了文件，或者列了磁盘上不存在的文件 → 不达标，退出码为 1；
//   清单里列了却没有任何地方引用 → 只是提醒。
// =============================================================
import { existsSync, readFileSync } from 'node:fs';
import { dirname, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..'); // 仓库根目录
/** 读一个文本文件，换行统一成 \n；文件读不到就结束程序 */
const read = (file) => {
  try {
    return readFileSync(resolve(ROOT, file), 'utf8').replace(/\r\n/g, '\n');
  } catch (e) {
    console.error(`读不到 ${file}`);
    process.exit(1);
  }
};
/** 把注释去掉：块注释（含 JSDoc 里的 {@import ...}）整段删，行首的 // 注释整行删 */
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');

// —— sw.js 里的清单 ——
const block = /const FILES = \[([\s\S]*?)\];/.exec(read('sw.js'));
if (!block) {
  console.error('sw.js 里找不到 FILES 清单');
  process.exit(1);
}
const listed = [...block[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);

// —— 从 index.html 出发，把实际用到的文件都找出来（含网页清单里声明的图标）——
const needed = new Set(['./index.html']);
const queue = [];
/** 登记一个用到的文件：'./xxx' 形式；是 js 就接着往下找它引用了谁 */
const visit = (file) => {
  const key = './' + posix.normalize(file);
  if (needed.has(key)) return;
  needed.add(key);
  if (key.endsWith('.js')) queue.push(key.slice(2));
};
for (const m of read('index.html').matchAll(/(?:src|href)="([^"]+)"/g)) {
  if (!/^(https?:|\/\/|data:|#)/.test(m[1])) visit(m[1]);
}
// 网页清单（manifest）里声明的图标也要能离线拿到
for (const key of [...needed]) {
  if (!key.endsWith('.webmanifest')) continue;
  let icons = [];
  try {
    icons = JSON.parse(read(key.slice(2))).icons || [];
  } catch (e) {
    console.error(`${key} 不是合法的 JSON`);
    process.exit(1);
  }
  for (const ic of icons) visit(ic.src);
}
const str = `['"]([^'"]+)['"]`;
const patterns = [
  new RegExp(`\\b(?:import|export)\\b[^'"\\\`;]*?\\bfrom\\s*${str}`, 'g'), // import … from 'x' / export … from 'x'
  new RegExp(`\\bimport\\s*${str}`, 'g'), // import 'x'
  new RegExp(`\\bimport\\s*\\(\\s*${str}\\s*\\)`, 'g'), // import('x')
];
const bare = [];
while (queue.length) {
  const file = queue.pop();
  const src = stripComments(read(file));
  const dir = posix.dirname(file);
  for (const re of patterns) {
    for (const m of src.matchAll(re)) {
      const spec = m[1];
      if (!spec.startsWith('.')) {
        bare.push(`${file} 引用了 ${spec}`);
        continue;
      }
      visit(posix.join(dir, spec));
    }
  }
}

// —— 核对 ——
const missing = [...needed].filter((k) => !listed.includes(k));
const ghost = listed.filter((k) => k !== './' && !existsSync(resolve(ROOT, k)));
const unused = listed.filter((k) => k !== './' && !needed.has(k));
console.log(`离线缓存清单：sw.js 列了 ${listed.length} 项，index.html 实际引用到 ${needed.size} 个文件`);
if (unused.length) console.log(`提醒：清单里这些文件没有任何地方引用（${unused.join('、')}）`);
for (const b of bare) console.error(`不达标：${b} —— 不是相对路径的引用在网页版里加载不了`);
for (const k of missing) console.error(`不达标：${k} 被引用了，但没有写进 sw.js 的 FILES 清单，离线时加载不到`);
for (const k of ghost) console.error(`不达标：清单里的 ${k} 在磁盘上不存在`);
if (missing.length || ghost.length || bare.length) process.exit(1);
console.log('全部达标。');
