// =============================================================
// build-minigame.mjs —— 把游戏打成小游戏包
// 用法：npm run build            两个平台都打
//       npm run build:weixin     只打微信
//       npm run build:douyin     只打抖音
//
// 做三件事：
//   1. 用 esbuild 把入口和全部依赖打成单个 game.js
//      - 把游戏代码里的 js/platform/index.js（网页实现）换成目标平台的实现
//      - 语法统一降到 ES2019：小游戏在 iPhone 上用的是系统自带的 JS 引擎，
//        老系统不认识新的语法（比如 three.js 里的 static 代码块）
//   2. 把 minigame/<平台>/ 里的 game.json、project.config.json 拷到产物目录
//   3. 产物放在 dist/<平台>/ —— 用对应的开发者工具“导入项目”，选这个目录
//
// 网页不需要这一步：index.html 直接加载源码，推上去就能玩。
// =============================================================
import * as esbuild from 'esbuild';
import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..'); // 仓库根目录
const MAIN_PACKAGE_LIMIT = 4 * 1024 * 1024; // 微信、抖音的主包上限都是 4MB

/** 支持的小游戏平台 */
const TARGETS = {
  weixin: { name: '微信小游戏', entry: 'js/entry/weixin.js', platform: 'js/platform/weixin.js', cfg: 'minigame/weixin' },
  douyin: { name: '抖音小游戏', entry: 'js/entry/douyin.js', platform: 'js/platform/douyin.js', cfg: 'minigame/douyin' },
};

/** 字节数 → MB，保留两位 */
const MB = (n) => `${(n / 1024 / 1024).toFixed(2)} MB`;

/**
 * esbuild 插件：把“对平台层入口的导入”改指向目标平台的实现
 * @param {string} platformFile 平台实现（相对仓库根目录）
 */
function platformSwap(platformFile) {
  const target = resolve(ROOT, platformFile);
  return {
    name: 'platform-swap',
    setup(build) {
      build.onResolve({ filter: /[/\\]platform[/\\]index\.js$/ }, () => ({ path: target }));
    },
  };
}

/**
 * 打一个平台
 * @param {string} key TARGETS 的键
 * @param {boolean} checkOnly true = 只检查能不能打包、产物合不合规，不写文件
 * @returns {number} game.js 的字节数（压缩后）
 */
async function buildOne(key, checkOnly) {
  const t = TARGETS[key];
  const result = await esbuild.build({
    entryPoints: [resolve(ROOT, t.entry)],
    outfile: resolve(ROOT, 'dist', key, 'game.js'),
    bundle: true, // 入口和所有依赖打成单个文件
    format: 'iife', // 小游戏加载的是普通脚本，不是 ES 模块
    target: 'es2019',
    minify: true,
    legalComments: 'none',
    write: false,
    logLevel: 'warning',
    plugins: [platformSwap(t.platform)],
  });
  const code = result.outputFiles[0].text;
  const size = Buffer.byteLength(code);

  // 自检：这些内容出现在小游戏包里就说明打包出了问题
  const problems = [];
  if (code.includes('querySelector(')) problems.push('混进了网页平台层（platform/web.js）');
  if (/\bstatic\s*\{/.test(code)) problems.push('语法降级失败：还剩 static 代码块');
  if (size > MAIN_PACKAGE_LIMIT) problems.push(`主包超过 4MB（现在 ${MB(size)}）`);
  if (problems.length) throw new Error(`${t.name}：\n  - ${problems.join('\n  - ')}`);

  if (checkOnly) {
    console.log(`${t.name} 检查通过：game.js 约 ${MB(size)}`);
    return size;
  }
  const out = resolve(ROOT, 'dist', key);
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  await writeFile(resolve(out, 'game.js'), code);
  await cp(resolve(ROOT, t.cfg), out, { recursive: true });
  console.log(`${t.name} 打包完成：dist/${key}/  （game.js ${MB(size)}）`);
  return size;
}

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const wanted = args.filter((a) => a in TARGETS);
for (const key of wanted.length ? wanted : Object.keys(TARGETS)) {
  await buildOne(key, checkOnly).catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
