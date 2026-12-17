// =============================================================
// icons.js —— 用画布画的小图标：升级卡片上的图标、滑盆小图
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
const TRIM = {
  wood: '#8d5524', stripe: '#ffffff', fish: '#e3f2fd', bamboo: '#1b5e20', sakura: '#fff4f8', gold: '#fff59d',
  rainbow: '#ffffff', ice: '#e0f7fa', cyber: '#ff17a8', magma: '#ffca28', aurora: '#b388ff', dragon: '#ffd54f',
};
const UPG_ICON = {
  ski: (c) => {
    // 圆形滑盆（略带透视的俯视）：青色盆体 + 浅色盆底 + 两个脚垫
    const g = c.createLinearGradient(0, 10, 0, 40);
    g.addColorStop(0, '#b3ecf8');
    g.addColorStop(1, '#2a9fd6');
    c.beginPath();
    c.ellipse(24, 26, 20, 14, 0, 0, Math.PI * 2);
    c.fillStyle = g;
    c.fill();
    c.strokeStyle = '#1b6fa8';
    c.lineWidth = 2.5;
    c.stroke();
    c.beginPath();
    c.ellipse(24, 25, 14, 9, 0, 0, Math.PI * 2);
    c.fillStyle = '#eaf8ff';
    c.fill();
    c.fillStyle = '#37474f';
    for (const x of [18, 30]) {
      c.beginPath();
      c.ellipse(x, 25.5, 2.6, 1.8, 0, 0, Math.PI * 2);
      c.fill();
    }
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
 * 滑盆小图：略带透视的圆形滑盆，颜色跟着外观走（对应 models.js 的 createBasin）
 * @param {object} s config.SKI_SKINS 的一项
 */
export function skiSwatch(ctx, cx, cy, size, s) {
  const k = size / 58;
  const base = hex(s.color);
  const glow = /^(rainbow|ice|cyber|magma|aurora|dragon|gold)$/.test(s.pattern);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(k, k);
  // 影子
  ctx.beginPath();
  ctx.ellipse(0, 16, 25, 8, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0, 0, 0, .16)';
  ctx.fill();
  // 盆体：彩虹款是渐变环，其余从上白到下主色
  const g = ctx.createLinearGradient(0, -18, 0, 18);
  if (s.pattern === 'rainbow') ['#ef5350', '#ffee58', '#42a5f5', '#7e57c2'].forEach((col, i) => g.addColorStop(i / 3, col));
  else {
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.45, base);
    g.addColorStop(1, base);
  }
  ctx.beginPath();
  ctx.ellipse(0, 0, 26, 17, 0, 0, Math.PI * 2);
  ctx.fillStyle = g;
  ctx.fill();
  // 下半部分压暗一点，显出盆的立体感
  ctx.save();
  ctx.clip();
  ctx.fillStyle = 'rgba(0, 0, 0, .18)';
  ctx.fillRect(-27, 3, 54, 16);
  ctx.restore();
  // 发光款外面一圈光晕
  if (glow) {
    ctx.beginPath();
    ctx.ellipse(0, 0, 29, 20, 0, 0, Math.PI * 2);
    ctx.strokeStyle = base;
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  // 盆沿收边 + 盆内底板
  ctx.beginPath();
  ctx.ellipse(0, 0, 26, 17, 0, 0, Math.PI * 2);
  ctx.strokeStyle = TRIM[s.pattern] ?? '#ffffff';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(0, -2, 17, 10, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, .6)';
  ctx.fill();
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
