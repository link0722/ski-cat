// =============================================================
// vectors.js —— 用路径画出来的界面图标
//
// 这些图标原来用的是 Emoji（📅 🗺️ 🛒 …），靠系统字体来渲染：iPhone 的 Safari 上
// 有一部分画不出来，微信、抖音小游戏里有没有彩色 Emoji 也没有保证。
// 所以界面上的功能性图标全部改成直接用路径画：哪个平台、哪个系统都长一个样。
//
// 每个图标在 100×100 的方框里画，画的时候整体缩放到边长 size、居中到 (cx, cy)。
// 这里只用最原始的画布指令，不引用 draw.js（draw.js 反过来要查这里的图标表）。
// =============================================================

/** 描边深蓝，和界面文字的描边同色 */
const INK = '#1a2a44';
const TAU = Math.PI * 2;

/** 图标表：Emoji 字符 → 画法 */
const VEC = new Map();

/**
 * 登记一个矢量图标（同一种 Emoji 的几种写法可以共用一个画法）
 * @param {string[]} chars 这个图标对应的 Emoji 字符
 * @param {(c: CanvasRenderingContext2D) => void} draw 在 100×100 的方框里画
 */
function icon(chars, draw) {
  for (const ch of chars) VEC.set(ch, draw);
}

/** 圆角矩形路径 */
function rr(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

/** 多边形路径 */
function poly(c, pts) {
  c.beginPath();
  pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.closePath();
}

/** 圆 */
function dot(c, x, y, r) {
  c.beginPath();
  c.arc(x, y, r, 0, TAU);
}

/** 实心圆 + 描边 */
function disc(c, x, y, r, fill, lw = 6) {
  dot(c, x, y, r);
  c.fillStyle = fill;
  c.fill();
  if (lw) {
    c.lineWidth = lw;
    c.strokeStyle = INK;
    c.stroke();
  }
}

/** 填充 + 描边当前路径 */
function paint(c, fill, lw = 6) {
  c.fillStyle = fill;
  c.fill();
  if (lw) {
    c.lineWidth = lw;
    c.strokeStyle = INK;
    c.stroke();
  }
}

// —— 每日：日历 ——
icon(['📅'], (c) => {
  rr(c, 10, 16, 80, 76, 14);
  paint(c, '#ffffff');
  c.save(); // 红色抬头裁在卡片里
  rr(c, 10, 16, 80, 76, 14);
  c.clip();
  c.fillStyle = '#ff5252';
  c.fillRect(10, 16, 80, 24);
  c.restore();
  c.beginPath(); // 抬头下沿
  c.moveTo(10, 40);
  c.lineTo(90, 40);
  c.lineWidth = 4;
  c.strokeStyle = INK;
  c.stroke();
  for (const x of [30, 70]) {
    c.beginPath(); // 挂环
    c.moveTo(x, 17);
    c.lineTo(x, 6);
    c.stroke();
  }
  c.fillStyle = '#90a4ae'; // 日历格子
  for (let r = 0; r < 3; r++) {
    for (let i = 0; i < 4; i++) {
      dot(c, 25 + i * 17, 53 + r * 14, 4);
      c.fill();
    }
  }
});

// —— 选关：地图 ——
icon(['🗺', '🗺️'], (c) => {
  c.lineJoin = 'round';
  // 三折的地图：左、右两片往里折（颜色略深），中间一片摊开
  const panel = (x0, x1, col) => {
    poly(c, [[x0, 22], [x1, 12], [x1, 80], [x0, 90]]);
    paint(c, col);
  };
  panel(8, 38, '#a5d6a7');
  panel(38, 66, '#ffe082');
  panel(66, 92, '#90caf9');
  c.beginPath(); // 折痕
  c.moveTo(38, 18);
  c.lineTo(38, 86);
  c.moveTo(66, 13);
  c.lineTo(66, 81);
  c.lineWidth = 3;
  c.strokeStyle = INK;
  c.stroke();
  c.beginPath(); // 一条红色的路线
  c.lineWidth = 5;
  c.strokeStyle = '#e53935';
  c.moveTo(20, 72);
  c.quadraticCurveTo(44, 44, 60, 60);
  c.quadraticCurveTo(74, 72, 79, 36);
  c.stroke();
  disc(c, 80, 32, 7, '#e53935', 3); // 终点的大头针
});

// —— 商店：购物袋 ——
icon(['🛍', '🛍️'], (c) => {
  c.beginPath(); // 提手
  c.arc(50, 36, 15, Math.PI, 0);
  c.lineWidth = 10;
  c.strokeStyle = INK;
  c.stroke();
  rr(c, 18, 34, 64, 58, 12);
  paint(c, '#ffb74d');
  c.beginPath(); // 袋口一道
  c.moveTo(18, 50);
  c.lineTo(82, 50);
  c.lineWidth = 3;
  c.strokeStyle = 'rgba(26, 42, 68, .35)';
  c.stroke();
});

// —— 设置：齿轮 ——
icon(['⚙', '⚙️'], (c) => {
  c.lineCap = 'butt';
  const teeth = (r0, r1, w) => {
    c.lineWidth = w;
    for (let i = 0; i < 8; i++) {
      const a = (i * TAU) / 8;
      c.beginPath();
      c.moveTo(50 + Math.cos(a) * r0, 50 + Math.sin(a) * r0);
      c.lineTo(50 + Math.cos(a) * r1, 50 + Math.sin(a) * r1);
      c.stroke();
    }
  };
  disc(c, 50, 50, 35, INK, 0); // 描边层
  c.strokeStyle = INK;
  teeth(26, 48, 24);
  disc(c, 50, 50, 29, '#b0bec5', 0); // 本体
  c.strokeStyle = '#b0bec5';
  teeth(22, 42, 14);
  disc(c, 50, 50, 13, '#ffffff', 0); // 中间的孔
});

// —— 小鱼干 ——
icon(['🐟'], (c) => {
  c.lineJoin = 'round';
  poly(c, [[30, 50], [8, 30], [8, 70]]);
  paint(c, '#26a69a');
  c.beginPath();
  c.moveTo(26, 50);
  c.bezierCurveTo(36, 24, 74, 24, 90, 50);
  c.bezierCurveTo(74, 76, 36, 76, 26, 50);
  paint(c, '#4db6ac');
  c.beginPath(); // 鳃线
  c.arc(62, 50, 20, -0.9, 0.9);
  c.lineWidth = 3;
  c.strokeStyle = 'rgba(26, 42, 68, .35)';
  c.stroke();
  disc(c, 76, 44, 6, '#ffffff', 3); // 眼睛
  disc(c, 77, 44, 2.5, INK, 0);
});

// —— 护盾 ——
icon(['🛡', '🛡️'], (c) => {
  c.lineJoin = 'round';
  const shield = (k) => {
    c.beginPath();
    c.moveTo(50, 50 - 44 * k);
    c.lineTo(50 + 36 * k, 50 - 32 * k);
    c.lineTo(50 + 36 * k, 50 - 4 * k);
    c.bezierCurveTo(50 + 36 * k, 50 + 24 * k, 50 + 20 * k, 50 + 38 * k, 50, 50 + 44 * k);
    c.bezierCurveTo(50 - 20 * k, 50 + 38 * k, 50 - 36 * k, 50 + 24 * k, 50 - 36 * k, 50 - 4 * k);
    c.lineTo(50 - 36 * k, 50 - 32 * k);
    c.closePath();
  };
  shield(1);
  paint(c, '#42a5f5');
  shield(0.62);
  paint(c, '#e3f2fd', 0);
  c.beginPath(); // 中间一道勾
  c.moveTo(38, 50);
  c.lineTo(47, 60);
  c.lineTo(64, 39);
  c.lineWidth = 7;
  c.lineCap = 'round';
  c.strokeStyle = '#1e88e5';
  c.stroke();
});

// —— 磁铁 ——
icon(['🧲'], (c) => {
  c.lineCap = 'butt';
  const arm = (k) => {
    c.beginPath();
    c.moveTo(50 - 22 * k, 52 - 22 * k);
    c.lineTo(50 - 22 * k, 52);
    c.arc(50, 52, 22 * k, Math.PI, 0, true);
    c.lineTo(50 + 22 * k, 52 - 22 * k);
  };
  c.strokeStyle = INK; // 描边层
  c.lineWidth = 32;
  arm(1.25);
  c.stroke();
  c.strokeStyle = '#ef5350'; // 本体
  c.lineWidth = 18;
  arm(1);
  c.stroke();
  for (const x of [28, 72]) {
    // 两个银白色的磁极：先画描边，再画白色
    c.lineWidth = 32;
    c.strokeStyle = INK;
    c.beginPath();
    c.moveTo(x, 27);
    c.lineTo(x, 31);
    c.stroke();
    c.lineWidth = 18;
    c.strokeStyle = '#eceff1';
    c.beginPath();
    c.moveTo(x - 8, 31);
    c.lineTo(x + 8, 31);
    c.stroke();
  }
});

// —— 火箭：斜着朝右上飞 ——
icon(['🚀'], (c) => {
  c.save();
  c.translate(50, 52);
  c.rotate(-Math.PI / 4);
  c.lineJoin = 'round';
  poly(c, [[-7, 30], [0, 46], [7, 30]]); // 尾焰
  paint(c, '#ffca28', 3);
  poly(c, [[11, 10], [27, 31], [12, 27]]); // 尾翼
  paint(c, '#ef5350', 3);
  poly(c, [[-11, 10], [-27, 31], [-12, 27]]);
  paint(c, '#ef5350', 3);
  c.beginPath(); // 机身（竖着画，整个图标转了 45°）
  c.moveTo(0, -40);
  c.bezierCurveTo(17, -24, 17, 8, 12, 28);
  c.lineTo(-12, 28);
  c.bezierCurveTo(-17, 8, -17, -24, 0, -40);
  paint(c, '#eceff1');
  c.save(); // 红色的鼻锥，裁在机身里
  c.clip();
  c.fillStyle = '#ef5350';
  c.fillRect(-20, -42, 40, 16);
  c.restore();
  c.beginPath();
  c.moveTo(12, -26);
  c.lineTo(-12, -26);
  c.lineWidth = 3;
  c.strokeStyle = INK;
  c.stroke();
  disc(c, 0, -4, 8, '#4fc3f7', 4); // 舷窗
  c.restore();
});

// —— 终点旗 ——
icon(['🏁'], (c) => {
  c.lineJoin = 'round';
  c.beginPath(); // 旗杆
  c.moveTo(22, 6);
  c.lineTo(22, 94);
  c.lineWidth = 8;
  c.lineCap = 'round';
  c.strokeStyle = INK;
  c.stroke();
  c.beginPath();
  c.moveTo(22, 6);
  c.lineTo(22, 94);
  c.lineWidth = 3;
  c.strokeStyle = '#b0bec5';
  c.stroke();
  const s = 14;
  for (let r = 0; r < 3; r++) {
    for (let i = 0; i < 4; i++) {
      c.fillStyle = (r + i) % 2 ? '#eceff1' : '#263238';
      c.fillRect(26 + i * s, 10 + r * s, s, s);
    }
  }
  c.lineWidth = 4;
  c.strokeStyle = INK;
  c.strokeRect(26, 10, s * 4, s * 3);
});

// —— 操作提示里点按的小手 ——
icon(['👆'], (c) => {
  c.lineJoin = 'round';
  c.lineCap = 'round';
  c.strokeStyle = 'rgba(255, 255, 255, .85)'; // 两圈涟漪
  c.lineWidth = 5;
  for (const r of [27, 41]) {
    c.beginPath();
    c.arc(50, 20, r, 0.45, Math.PI - 0.45);
    c.stroke();
  }
  rr(c, 42, 8, 16, 52, 8); // 食指
  paint(c, '#ffffff', 5);
  rr(c, 32, 42, 48, 44, 16); // 手掌
  paint(c, '#ffffff', 5);
  c.beginPath(); // 三道指缝
  c.moveTo(48, 56);
  c.lineTo(48, 70);
  c.moveTo(58, 56);
  c.lineTo(58, 70);
  c.moveTo(68, 56);
  c.lineTo(68, 70);
  c.lineWidth = 3;
  c.strokeStyle = 'rgba(26, 42, 68, .35)';
  c.stroke();
});

// —— 没解锁的关卡：挂锁 ——
icon(['🔒'], (c) => {
  c.lineJoin = 'round';
  c.beginPath(); // 锁梁
  c.arc(50, 44, 19, Math.PI, 0);
  c.lineWidth = 16;
  c.strokeStyle = INK;
  c.stroke();
  c.lineWidth = 7;
  c.strokeStyle = '#b0bec5';
  c.stroke();
  rr(c, 20, 42, 60, 48, 13);
  paint(c, '#ffca28');
  disc(c, 50, 62, 7, INK, 0); // 锁孔
  c.fillStyle = INK;
  c.fillRect(46, 64, 8, 13);
});

/**
 * 查这个字符有没有矢量画法；有就画出来
 * @returns {boolean} 是否是矢量图标
 */
export function drawVector(ctx, ch, cx, cy, size) {
  const draw = VEC.get(ch);
  if (!draw) return false;
  const k = size / 100; // 100×100 的方框缩放到边长 size
  ctx.save();
  ctx.translate(cx - 50 * k, cy - 50 * k);
  ctx.scale(k, k);
  draw(ctx);
  ctx.restore();
  return true;
}
