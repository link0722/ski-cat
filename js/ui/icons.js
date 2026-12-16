// =============================================================
// icons.js —— 用画布画的小图标：升级卡片上的图标、雪橇小图
// 原来这些是内联 SVG 和 CSS 画出来的；换成画布版，小游戏里也能用。
// 角色（猫）的头像不走这里：那是 3D 模型渲染出来的小图，见 game.thumb。
// =============================================================
import { circle, roundRect } from './draw.js';

/** 十六进制颜色数字 → CSS 颜色 */
const hex = (n) => '#' + n.toString(16).padStart(6, '0');

/**
 * 在 48×48 的图标坐标系里画图：整体缩放到边长 size，居中到 (cx, cy)
 * @param {Function} draw (ctx) => void
 */
function icon(ctx, cx, cy, size, draw) {
  ctx.save();
  ctx.translate(cx - size / 2, cy - size / 2);
  ctx.scale(size / 48, size / 48);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  draw(ctx);
  ctx.restore();
}

/**
 * 弹弓图标：颜色跟随当前弹弓外观（升级后图标也会“进化”）
 * @param {object} t config.SLING_TIERS 的一项
 */
export function slingIcon(ctx, cx, cy, size, t) {
  icon(ctx, cx, cy, size, (c) => {
    if (t.glow) circle(c, 24, 24, 21, hex(t.cap) + '59'); // 发光款：背后一团光晕（约 35% 不透明）
    // 弹弓的叉：左右两根桩从顶部弯下来，在中间汇合成手柄
    c.strokeStyle = hex(t.post);
    c.lineWidth = 5;
    c.beginPath();
    c.moveTo(14, 6);
    c.lineTo(14, 20);
    c.bezierCurveTo(14, 26, 18, 30, 24, 30);
    c.bezierCurveTo(30, 30, 34, 26, 34, 20);
    c.lineTo(34, 6);
    c.stroke();
    // 手柄
    c.lineWidth = 6;
    c.beginPath();
    c.moveTo(24, 30);
    c.lineTo(24, 44);
    c.stroke();
    // 铁箍：两根桩上的加固箍
    if (t.band) {
      c.strokeStyle = hex(t.band);
      c.lineWidth = 4;
      c.beginPath();
      c.moveTo(11, 14);
      c.lineTo(17, 14);
      c.moveTo(31, 14);
      c.lineTo(37, 14);
      c.stroke();
    }
    // 桩顶的帽、中间垂下来的绳子
    circle(c, 14, 6, 3, hex(t.cap));
    circle(c, 34, 6, 3, hex(t.cap));
    c.strokeStyle = hex(t.rope);
    c.lineWidth = 2.5;
    c.beginPath();
    c.moveTo(14, 10);
    c.quadraticCurveTo(24, 20, 34, 10);
    c.stroke();
  });
}

/** 弹弓以外三项升级的图标（图标底色见 upgradeIcon） */
const UPG_ICON = {
  ski: (c) => {
    // 雪橇（侧面）：前端翘起的滑刀，上面用两根支柱架着木板条
    c.beginPath();
    c.moveTo(6, 31);
    c.lineTo(31, 31);
    c.quadraticCurveTo(41, 31, 42, 20);
    c.strokeStyle = '#546e7a';
    c.lineWidth = 7;
    c.stroke();
    c.strokeStyle = '#cfd8dc';
    c.lineWidth = 3.5;
    c.stroke();
    c.strokeStyle = '#546e7a';
    c.lineWidth = 4;
    c.beginPath();
    c.moveTo(16, 22);
    c.lineTo(16, 31);
    c.moveTo(32, 22);
    c.lineTo(32, 31);
    c.stroke();
    roundRect(c, 12, 14, 26, 9, 3.5);
    c.fillStyle = '#d7a86e';
    c.fill();
    c.strokeStyle = '#a0723c';
    c.lineWidth = 2.5;
    c.stroke();
    c.lineWidth = 1.5;
    c.strokeStyle = '#b98a50';
    c.beginPath();
    c.moveTo(15, 18.5);
    c.lineTo(35, 18.5);
    c.stroke();
  },
  handling: (c) => {
    c.strokeStyle = '#43a047';
    c.lineWidth = 5;
    c.beginPath();
    c.moveTo(8, 36);
    c.bezierCurveTo(12, 20, 20, 16, 28, 16);
    c.lineTo(36, 16);
    c.stroke();
    c.fillStyle = '#43a047';
    c.beginPath();
    c.moveTo(32, 8);
    c.lineTo(42, 16);
    c.lineTo(32, 24);
    c.closePath();
    c.fill();
  },
  income: (c) => {
    circle(c, 24, 24, 15.5, '#ffc107', { border: 1.5, borderColor: '#ff8f00' });
    c.fillStyle = '#fff59d';
    c.beginPath();
    [[24, 13], [27, 20], [34, 20.6], [28.7, 25.2], [30.4, 32.2], [24, 28.4], [17.6, 32.2], [19.3, 25.2], [14, 20.6], [20, 20]].forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
    c.closePath();
    c.fill();
  },
};

/**
 * 升级卡片上的图标，画在边长 size 的方格里
 * @param {string} k 'sling' | 'ski' | 'handling' | 'income'
 * @param {object} tier 弹弓当前外观（k === 'sling' 时用）
 */
export function upgradeIcon(ctx, k, cx, cy, size, tier) {
  if (k === 'sling') return slingIcon(ctx, cx, cy, size * 1.25, tier);
  icon(ctx, cx, cy, size, UPG_ICON[k]);
}

/**
 * 雪橇板面小图：画两条斜放的木板条，图案随外观而变（对应原来 CSS 里的 .sw-ski）
 * @param {object} s config.SKI_SKINS 的一项
 */
export function skiSwatch(ctx, cx, cy, size, s) {
  const k = size / 58;
  const base = hex(s.color);
  ctx.save();
  // 把原点放到方格正中：下面两条木板条的坐标都以 58×58 方格的中心为原点
  ctx.translate(cx, cy);
  ctx.scale(k, k);
  ctx.rotate((-20 * Math.PI) / 180);
  for (const left of [-13, 3]) {
    ctx.save();
    roundRect(ctx, left, -25, 12, 50, 5);
    ctx.fillStyle = 'rgba(0, 0, 0, .2)'; // 底下的一层淡影
    ctx.fillRect(left - 1, -22, 14, 50);
    ctx.clip();
    if (s.pattern === 'wood') {
      ctx.fillStyle = base;
      ctx.fillRect(left, -30, 12, 60);
      ctx.fillStyle = '#9a6233';
      for (let x = left + 3; x < left + 12; x += 5) ctx.fillRect(x, -30, 2, 60);
    } else if (s.pattern === 'stripe') {
      const g = ctx.createLinearGradient(left, 0, left + 12, 0);
      g.addColorStop(0.35, base);
      g.addColorStop(0.35, '#ffffff');
      g.addColorStop(0.65, '#ffffff');
      g.addColorStop(0.65, base);
      ctx.fillStyle = g;
      ctx.fillRect(left, -30, 12, 60);
    } else if (s.pattern === 'fish') {
      ctx.fillStyle = base;
      ctx.fillRect(left, -30, 12, 60);
      ctx.fillStyle = '#ffffff';
      for (let y = -24; y < 30; y += 8) ctx.fillRect(left, y, 12, 2);
    } else if (s.pattern === 'rainbow') {
      const cols = ['#ef5350', '#ffa726', '#ffee58', '#66bb6a', '#42a5f5', '#7e57c2'];
      const g = ctx.createLinearGradient(0, -30, 0, 30);
      cols.forEach((col, i) => g.addColorStop(i / (cols.length - 1), col));
      ctx.fillStyle = g;
      ctx.fillRect(left, -30, 12, 60);
    } else if (s.pattern === 'ice') {
      const g = ctx.createLinearGradient(0, -30, 0, 30);
      g.addColorStop(0, '#d9f3f8');
      g.addColorStop(1, '#6fd3e2');
      ctx.fillStyle = g;
      ctx.fillRect(left, -30, 12, 60);
    } else if (s.pattern === 'gold') {
      const g = ctx.createLinearGradient(left, 0, left + 12, 0);
      g.addColorStop(0, '#ffb300');
      g.addColorStop(0.5, '#fff59d');
      g.addColorStop(1, '#ffb300');
      ctx.fillStyle = g;
      ctx.fillRect(left, -30, 12, 60);
    } else if (s.pattern === 'bamboo') {
      const g = ctx.createLinearGradient(left, 0, left + 12, 0);
      g.addColorStop(0, '#2e7d32');
      g.addColorStop(0.5, '#66bb6a');
      g.addColorStop(1, '#2e7d32');
      ctx.fillStyle = g;
      ctx.fillRect(left, -30, 12, 60);
      ctx.fillStyle = '#1b5e20';
      for (let y = -16; y <= 18; y += 16) ctx.fillRect(left, y, 12, 2.2);
    } else if (s.pattern === 'sakura') {
      const g = ctx.createLinearGradient(0, -25, 0, 25);
      g.addColorStop(0, '#fff4f8');
      g.addColorStop(1, '#f48fb1');
      ctx.fillStyle = g;
      ctx.fillRect(left, -30, 12, 60);
      ctx.fillStyle = '#ec407a';
      for (const y of [-14, 2, 16]) circle(ctx, left + 6, y, 2.6, '#ec407a');
    } else if (s.pattern === 'cyber') {
      ctx.fillStyle = '#0d1424';
      ctx.fillRect(left, -30, 12, 60);
      ctx.fillStyle = '#00e5ff';
      ctx.fillRect(left + 5, -30, 2, 60);
      ctx.fillStyle = '#ff17a8';
      ctx.fillRect(left + 1, -30, 1.5, 60);
      ctx.fillRect(left + 9.5, -30, 1.5, 60);
    } else if (s.pattern === 'magma') {
      ctx.fillStyle = '#231414';
      ctx.fillRect(left, -30, 12, 60);
      ctx.strokeStyle = '#ff5722';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(left + 3, -24);
      ctx.lineTo(left + 9, -8);
      ctx.lineTo(left + 3, 8);
      ctx.lineTo(left + 9, 24);
      ctx.stroke();
      ctx.strokeStyle = '#ffca28';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else if (s.pattern === 'aurora') {
      const g = ctx.createLinearGradient(0, -25, 0, 25);
      g.addColorStop(0, '#071b33');
      g.addColorStop(0.35, '#00bfa5');
      g.addColorStop(0.68, '#40c4ff');
      g.addColorStop(1, '#7c4dff');
      ctx.fillStyle = g;
      ctx.fillRect(left, -30, 12, 60);
    } else if (s.pattern === 'dragon') {
      const g = ctx.createLinearGradient(0, -25, 0, 25);
      g.addColorStop(0, '#06283d');
      g.addColorStop(0.5, '#0e5a7a');
      g.addColorStop(1, '#06283d');
      ctx.fillStyle = g;
      ctx.fillRect(left, -30, 12, 60);
      ctx.fillStyle = '#ffd54f';
      for (let y = -18; y <= 18; y += 9) ctx.fillRect(left + 2, y, 8, 1.6);
      ctx.fillStyle = '#80f4ff';
      ctx.fillRect(left + 5.2, -26, 1.6, 52);
    } else {
      ctx.fillStyle = base;
      ctx.fillRect(left, -30, 12, 60);
    }
    ctx.restore();
  }
  ctx.restore();
}

/**
 * 外观小图的底：圆角方格 + 从上到下变淡的底色。角色头像（3D 渲染出的小画布）画在上面
 * @param {HTMLCanvasElement|null} thumb 头像画布；还没渲染出来时先空着
 */
export function swatch(ctx, thumb, x, y, size) {
  const g = ctx.createRadialGradient(x + size / 2, y + size * 0.38, 0, x + size / 2, y + size * 0.38, size * 0.75);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(1, '#d4eaff');
  ctx.save();
  roundRect(ctx, x, y, size, size, 16);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.clip();
  if (thumb) ctx.drawImage(thumb, x, y, size, size);
  ctx.restore();
}
