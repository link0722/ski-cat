// =============================================================
// entry/minigame.js —— 小游戏入口的公共部分：补垫片、启动、出错时给出提示
//
// 微信和抖音的入口各只有几行：把各自的全局对象（wx / tt）和平台层交给这里。
// 这里做的事和网页入口 main.js 对应：网页靠浏览器提供运行环境，
// 小游戏得先替 three.js 补上几个它用得到的浏览器接口。
// =============================================================
import { start } from '../app.js';

/**
 * three.js 是按浏览器写的，用到的几个接口小游戏里没有：补上最小的一套
 * （只补我们这种用法真正会碰到的，不求全）
 * @param {object} api 平台的全局对象（微信 wx、抖音 tt）
 * @param {object} platform 平台层
 */
function shim(api, platform) {
  const G = api.GameGlobal || (typeof GameGlobal !== 'undefined' ? GameGlobal : globalThis); // 小游戏的全局对象
  // three.js 偶尔会用 document.createElementNS('…', 'canvas') 拿画布
  if (!G.document) G.document = { createElementNS: () => platform.createCanvas() };
  // three.js 内部的计时器会调 performance.now()：没有就给一个毫秒时钟
  if (!G.performance || typeof G.performance.now !== 'function') G.performance = { now: () => Date.now() };
  // three.js 会给画布挂“WebGL 上下文丢失”的监听；小游戏的画布上没有这两个方法
  const c = platform.getScreenCanvas();
  if (c && typeof c.addEventListener !== 'function') c.addEventListener = () => {};
  if (c && typeof c.removeEventListener !== 'function') c.removeEventListener = () => {};
}

/**
 * 在画布正中写几行字（出错时给玩家看的提示）
 * @param {HTMLCanvasElement} canvas 上屏画布
 * @param {string[]} lines 每行一句
 */
function show(canvas, lines) {
  try {
    const c = canvas.getContext('2d'); // 前面拿不到 WebGL 上下文，这里改要一个 2D 的
    if (!c) return;
    const W = canvas.width, H = canvas.height;
    c.fillStyle = '#bfe3f7';
    c.fillRect(0, 0, W, H);
    c.fillStyle = '#2a5a8a';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `${Math.round(W / 20)}px sans-serif`;
    const lh = Math.round(W / 12);
    lines.forEach((s, i) => c.fillText(s, W / 2, H / 2 + (i - (lines.length - 1) / 2) * lh));
  } catch (e) {
    // 连 2D 上下文都拿不到：只能作罢
  }
}

/**
 * 启动小游戏
 * @param {object} api 平台的全局对象（微信 wx、抖音 tt）
 * @param {object} platform 平台层（js/platform/weixin.js 或 douyin.js）
 */
export function bootMinigame(api, platform) {
  const canvas = platform.getScreenCanvas();
  try {
    shim(api, platform);
    platform.setUp(); // 打开转发菜单
    // 游戏用的 three.js 只能跑在 WebGL2 上。拿不到 WebGL2 上下文时它会在创建渲染器时抛错，
    // 这里接住，给玩家一句看得懂的提示（不在上屏画布上提前试上下文：那会把上下文占掉）
    start(canvas);
  } catch (e) {
    console.error('启动失败', e);
    const msg = String((e && e.message) || e);
    const noWebGL2 = /WebGL/i.test(msg);
    show(canvas, noWebGL2 ? ['当前环境不支持 WebGL2', ...platform.hint] : ['启动失败', msg.slice(0, 60)]);
  }
}
