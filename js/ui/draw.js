// =============================================================
// draw.js —— 画布界面的绘图积木
// 界面不再用 HTML + CSS，而是全部用 Canvas 2D 画出来，这样网页、
// 微信小游戏、抖音小游戏共用同一份界面代码。
// 配色、圆角、字号都沿用原来 style.css 里的设定，观感保持一致。
// =============================================================
import { platform } from '../platform/index.js';
import { drawVector } from './vectors.js';

/** 字体族（和原来 CSS 的 font-family 一致，最后兜底到系统无衬线字体） */
export const FONT = '-apple-system, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

/**
 * 画 Emoji 时用的字体：把系统的彩色表情字体排在最前面。
 * 不能直接沿用 FONT——那样会先经过别的字体回退，iPhone 的 Safari 上
 * 有一部分 Emoji 会变成一个几乎看不见的单色轮廓。
 */
const EMOJI_FONT = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", "Twemoji Mozilla", sans-serif';

/** 常用颜色 */
export const COLOR = {
  ink: '#1a2a44', // 描边深蓝
  inkPanel: 'rgba(20, 35, 60, .55)', // 半透明深色胶囊底
  white: '#ffffff',
  gold: '#ffd54f',
};

/** 提示气泡的文字配色 */
export const TOAST_COLOR = { gold: '#ffe082', good: '#a7ffeb', bad: '#ff8a80' };

/**
 * 把“填充色”变成 ctx 能直接用的样式
 * @param {string|string[]} c 纯色，或竖直渐变 [上, 下]
 * @param {number} y @param {number} h 渐变的范围
 */
function fillOf(ctx, c, y, h) {
  if (!Array.isArray(c)) return c;
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  const n = c.length - 1;
  c.forEach((col, i) => g.addColorStop(n ? i / n : 0, col));
  return g;
}

/**
 * 斜向渐变（左上 → 右下，相当于 CSS 的 135deg）
 * @param {string[]} c [起, 止]
 */
export function diagOf(ctx, c, x, y, w, h) {
  const g = ctx.createLinearGradient(x, y, x + w, y + h);
  g.addColorStop(0, c[0]);
  g.addColorStop(1, c[1]);
  return g;
}

/** 圆角矩形路径（圆角超过宽高一半时自动收成胶囊形） */
export function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/**
 * 圆角矩形盒子（和 CSS 一样，描边算在盒子自己的尺寸里）
 * @param {object} o
 *   border      描边宽度（px）
 *   borderColor 描边颜色
 *   shadow      底部投影颜色（原来 box-shadow 的 0 4px 0）
 */
export function box(ctx, x, y, w, h, r, fill, o = {}) {
  const b = o.border || 0;
  if (o.shadow) {
    roundRect(ctx, x, y + 4, w, h, r);
    ctx.fillStyle = o.shadow;
    ctx.fill();
  }
  roundRect(ctx, x, y, w, h, r);
  ctx.fillStyle = fillOf(ctx, fill, y, h);
  ctx.fill();
  if (b) {
    roundRect(ctx, x + b / 2, y + b / 2, w - b, h - b, Math.max(0, r - b / 2));
    ctx.lineWidth = b;
    ctx.strokeStyle = o.borderColor || COLOR.white;
    ctx.stroke();
  }
}

/** 实心圆 */
export function circle(ctx, cx, cy, r, fill, o = {}) {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = fillOf(ctx, fill, cy - r, r * 2);
  ctx.fill();
  if (o.border) {
    ctx.lineWidth = o.border * 2; // 和 box 一样：描边不超出盒子
    ctx.strokeStyle = o.borderColor || COLOR.white;
    ctx.stroke();
  }
}

/** 金币小图标：外圈橙色内沿 + 黄色 radial 渐变 */
export function coin(ctx, cx, cy, r) {
  const g = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.35, 0, cx, cy, r);
  g.addColorStop(0, '#fff59d');
  g.addColorStop(0.55, '#ffca28');
  g.addColorStop(1, '#ff8f00');
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = '#e65100';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.82, 0, Math.PI * 2);
  ctx.fillStyle = g;
  ctx.fill();
}

/** 钻石小图标：多面切工晶蓝渐变宝石 */
export function diamond(ctx, cx, cy, r) {
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx + r * 0.92, cy - r * 0.22);
  ctx.lineTo(cx, cy + r);
  ctx.lineTo(cx - r * 0.92, cy - r * 0.22);
  ctx.closePath();
  const g = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
  g.addColorStop(0, '#e0f7fa');
  g.addColorStop(0.45, '#29b6f6');
  g.addColorStop(1, '#0277bd');
  ctx.fillStyle = g;
  ctx.fill();
  ctx.lineWidth = Math.max(1.2, r * 0.16);
  ctx.strokeStyle = '#01579b';
  ctx.stroke();
  // 顶面高光切面
  ctx.beginPath();
  ctx.moveTo(cx, cy - r * 0.85);
  ctx.lineTo(cx + r * 0.42, cy - r * 0.22);
  ctx.lineTo(cx, cy + r * 0.25);
  ctx.lineTo(cx - r * 0.42, cy - r * 0.22);
  ctx.closePath();
  ctx.fillStyle = 'rgba(255,255,255,0.48)';
  ctx.fill();
  ctx.restore();
}

/** 量一段文字的宽度 */
export function measure(ctx, str, size, weight = 900) {
  ctx.font = `${weight} ${size}px ${FONT}`;
  return ctx.measureText(str).width;
}

/**
 * 把一句话按宽度拆成几行（逐字累加，适合中英混排）
 * @param {number} maxW 一行最宽多少 @param {number} size 字号
 */
export function wrap(ctx, str, maxW, size, weight = 700) {
  const lines = [];
  let line = '';
  for (const ch of str) {
    if (line && measure(ctx, line + ch, size, weight) > maxW) {
      lines.push(line);
      line = '';
    }
    line += ch;
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * 文字（默认是原来 CSS 的卡通样式：白字 + 深蓝描边 + 底下一层阴影）
 * @param {object} o
 *   size     字号
 *   weight   字重（默认 900）
 *   color    颜色（默认白色）
 *   align    'left' | 'center' | 'right'
 *   baseline 'top' | 'middle' | 'bottom'
 *   outline  是否描边（默认 true）
 *   shadow   底部阴影的偏移（默认：描边的大字带 3px 阴影，其余不带）
 */
export function text(ctx, str, x, y, o = {}) {
  const size = o.size || 16;
  const outline = o.outline !== false;
  const shadow = o.shadow ?? (outline && size >= 24 ? 3 : 0);
  ctx.font = `${o.weight || 900} ${size}px ${FONT}`;
  ctx.textAlign = o.align || 'center';
  ctx.textBaseline = o.baseline || 'middle';
  if (shadow) {
    ctx.fillStyle = COLOR.ink;
    ctx.fillText(str, x, y + shadow);
  }
  if (outline) {
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(3, size * 0.17);
    ctx.strokeStyle = COLOR.ink;
    ctx.strokeText(str, x, y);
  }
  ctx.fillStyle = o.color || COLOR.white;
  ctx.fillText(str, x, y);
}

/** Emoji 的位图缓存：字符@字号 → { canvas, color, blank } */
const EMOJI_CACHE = new Map();

/**
 * 把一个 Emoji 预先画到一张小画布上，顺便看看画出来的是什么样子
 * @returns {{canvas: HTMLCanvasElement|null, color: boolean, blank: boolean}}
 *   canvas 画好的位图（什么都没画出来时为 null）
 *   color  是不是彩色的（单色说明平台没有彩色 Emoji，要换成看得见的画法）
 *   blank  什么都没画出来（平台没有这个字符）
 */
function renderEmoji(ch, size) {
  const px = Math.ceil(size * 2); // 按两倍像素画，高分屏上也清楚
  const canvas = platform.createCanvas();
  canvas.width = px;
  canvas.height = px;
  const c = canvas.getContext('2d');
  c.font = `${size}px ${EMOJI_FONT}`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const info = { canvas, color: true, blank: false };
  try {
    c.fillText(ch, size, size);
    const data = c.getImageData(0, 0, px, px).data;
    let solid = 0, colorful = 0;
    for (let i = 0; i < data.length; i += 16) { // 每隔 4 个像素抽一个
      if (data[i + 3] < 40) continue;
      solid++;
      if (Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]) > 40) colorful++;
    }
    info.blank = solid < (px * px) / 200; // 几乎没有不透明的像素：没画出来
    info.color = colorful > solid * 0.2;
  } catch (e) {
    // 读不到像素（个别平台不让读）：就当它画出来了、而且是彩色的
  }
  return info;
}

/**
 * 画一个 Emoji 图标。
 * 界面上的功能性图标有自己的矢量画法（见 vectors.js），优先用矢量；
 * 其余（章节图标这类装饰用的）才交给系统的表情字体，画一次缓存起来反复用。
 * @param {number} x @param {number} y 中心 @param {number} size 边长
 * @returns {'vector'|'color'|'mono'|'missing'} 这个图标是怎么画出来的
 */
export function emoji(ctx, ch, x, y, size) {
  if (drawVector(ctx, ch, x, y, size)) return 'vector';
  const key = `${ch}@${Math.round(size)}`;
  let b = EMOJI_CACHE.get(key);
  if (!b) EMOJI_CACHE.set(key, (b = renderEmoji(ch, Math.round(size))));
  if (b.canvas && b.color && !b.blank) {
    ctx.drawImage(b.canvas, x - size / 2, y - size / 2, size, size);
    return 'color';
  }
  // 没有彩色 Emoji：还是用文字画，但画成“白色 + 深色描边”，深色、浅色背景上都能看见
  ctx.save();
  ctx.font = `${size}px ${EMOJI_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(2, size * 0.14);
  ctx.strokeStyle = COLOR.ink;
  ctx.strokeText(ch, x, y);
  ctx.fillStyle = COLOR.white;
  ctx.fillText(ch, x, y);
  ctx.restore();
  return b.blank ? 'missing' : 'mono';
}

/** 一颗星（亮/灰两种状态） */
export function star(ctx, x, y, size, on) {
  if (on) {
    ctx.font = `900 ${size}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#b26a00';
    ctx.fillText('★', x, y + 1);
  }
  text(ctx, '★', x, y, { size, outline: false, color: on ? '#ffc107' : 'rgba(0, 0, 0, .2)' });
}

/**
 * 一行内容里的一项（用来拼胶囊、标签）
 *   { t:'text', s:'文字', size, color }  { t:'coin', size }  { t:'emoji', s:'🚀', size }
 *   { t:'gap', size }  { t:'check', size, on 勾选小圆点 }
 */
function itemWidth(ctx, it) {
  if (it.t === 'text') return measure(ctx, it.s, it.size, it.weight || 900);
  if (it.t === 'gap') return it.size;
  return it.size; // coin / emoji / check：占一个方块
}

/** 画一项（x 是这一项的左边） */
function drawItem(ctx, it, x, cy) {
  if (it.t === 'text') text(ctx, it.s, x, cy, { size: it.size, color: it.color, outline: false, weight: it.weight || 900, align: 'left' });
  else if (it.t === 'coin') coin(ctx, x + it.size / 2, cy, it.size / 2);
  else if (it.t === 'diamond') diamond(ctx, x + it.size / 2, cy, it.size / 2);
  else if (it.t === 'emoji') emoji(ctx, it.s, x + it.size / 2, cy, it.size);
  else if (it.t === 'check') {
    circle(ctx, x + it.size / 2, cy, it.size / 2, it.on ? '#00c853' : 'rgba(255, 255, 255, .25)');
    if (it.on) text(ctx, '✓', x + it.size / 2, cy, { size: it.size * 0.7, outline: false, shadow: 0 });
  }
}

/** 一行内容的总宽度 */
export function rowWidth(ctx, items) {
  return items.reduce((w, it) => w + itemWidth(ctx, it), 0);
}

/**
 * 画一行内容，居中到 cx；返回这一行的宽度
 */
export function row(ctx, items, cx, cy) {
  const w = rowWidth(ctx, items);
  let x = cx - w / 2;
  for (const it of items) {
    drawItem(ctx, it, x, cy);
    x += itemWidth(ctx, it);
  }
  return w;
}

/**
 * 胶囊：圆角全弧的底 + 居中的一行内容
 * @returns {number} 胶囊宽度
 */
export function pill(ctx, cx, cy, items, o = {}) {
  const h = o.h || 30;
  const padX = o.padX ?? 14, padL = o.padL ?? 8;
  const w = rowWidth(ctx, items) + padX + padL;
  const x = o.align === 'left' ? cx : cx - w / 2;
  box(ctx, x, cy - h / 2, w, h, h / 2, o.bg || COLOR.inkPanel, o.border ? { border: o.border, borderColor: o.borderColor } : {});
  row(ctx, items, x + padL + (w - padL - padX) / 2, cy);
  return w;
}

/**
 * 圆形小按钮（主页的每日/纪录等、局内的暂停/重来）
 */
export function roundButton(ctx, cx, cy, r, label, o = {}) {
  if (!o.flat) circle(ctx, cx, cy, r, o.bg || 'rgba(20, 35, 60, .6)');
  text(ctx, label, cx, cy, { size: o.size || r * 0.87, color: o.color || COLOR.white });
}

/** 主按钮的四种配色：[上, 下, 底边] */
const BTN = {
  '': { top: '#5bb6ff', bottom: '#2f7fe0', edge: '#1b5bb0' },
  primary: { top: '#ffc65c', bottom: '#ff9800', edge: '#d65f00' },
  ghost: { top: '#9fb6d4', bottom: '#7690b4', edge: '#536b8e', size: 17 },
  danger: { top: '#ff7a7a', bottom: '#e53935', edge: '#a51f1c' },
};

/**
 * 主按钮：上面一层彩色主体，下面垫一条深色“底边”，看起来是立体的
 * @param {string} kind '' 普通蓝 / primary 橙 / ghost 灰蓝 / danger 红
 * @param {object} o { small 小号, size 字号, off 整体变淡（禁用、买不起） }
 * @param {number} labelY 文字中心的 y（默认是主体部分的正中；给需要文字偏上的场合用）
 */
export function button(ctx, x, y, w, h, label, kind = '', o = {}) {
  const s = BTN[kind] || BTN[''];
  const edge = o.small ? 3 : 5;
  const small = !!o.small;
  ctx.save();
  if (o.off) ctx.globalAlpha *= 0.82;
  box(ctx, x, y, w, h, small ? 11 : 16, s.edge);
  box(ctx, x, y, w, h - edge, small ? 11 : 16, [s.top, s.bottom]);
  text(ctx, label, x + w / 2, o.labelY ?? y + (h - edge) / 2 + 1, { size: o.size || s.size || (small ? 15 : 20) });
  ctx.restore();
}

/** 小按钮的宽度和位置：按内边距量出文字宽度，画在以 cx 为中心的位置上 */
export function smallButtonRect(ctx, cx, y, label, padX = 14) {
  const w = measure(ctx, label, 15) + padX * 2;
  return { x: cx - w / 2, y, w, h: 31 };
}
