// =============================================================
// hud.js —— 局内界面：距离、速度表、纪录进度条、拉弓力度（含甜点区）、
//          连击/心流能量槽、道具按钮、零重绘的左右转向圆环
// =============================================================
import { PHYS, REWARD, MILESTONES } from '../core/config.js';
import { save } from '../core/storage.js';
import { emoji, measure, pill, roundButton, rowWidth, text, box, circle, roundRect, TOAST_COLOR } from './draw.js';

/** 提示气泡从出现到消失的时间（秒） */
const TOAST_TIME = 1.2;
/** 局内可以点着用的道具 */
const ITEM_KEYS = ['rocket', 'magnet'];
/** 速度表圆弧的弧度：从左下起转 270°（半径 50），表满对应 220 千米/小时 */
const ARC_SPEED = Math.PI * 1.5;
const SPEED_MAX = 220;

/** 画一圈虚线（不用 setLineDash：小游戏上不一定支持） */
function dashRing(ctx, cx, cy, r, color, width) {
  const n = 14;
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(cx, cy, r, a0, a0 + ((Math.PI * 2) / n) * 0.66);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}

export class Hud {
  /** @param {import('./kit.js').Root} ui 界面根 */
  constructor(ui) {
    this.ui = ui;
    this.h = { onPause() {}, onRestart() {}, onItem() {} };
    this.shown = false;
    this.phase = 'aim';
    this.power = 0;
    this.prog = -1;
    this.beat = false;
    this.kmh = -1;
    this.dist = '';
    this.coins = 0;
    this.fish = 0;
    this.shield = false;
    this.statSig = '';
    this.combo = 0;
    this.feverPct = 0;
    this.feverLeft = 0;
    this.comboSig = '';
    this.items = {};
    for (const k of ITEM_KEYS) this.items[k] = { show: false, count: 0, active: 0, used: false };
    this.itemSig = '';
    this.msg = null;
    this.msgAnim = '';
    this.joying = false;
    this.toasts = [];
    this.L = {};
    this.build();
  }

  /** 创建各个图层 */
  build() {
    const ui = this.ui;
    const L = this.L;

    // 高速掠过的雪丝（复用纹理，只改透明度和位移）
    for (const side of [-1, 1]) {
      const layer = ui.layer(`hud.rush${side}`, {
        z: 18,
        fit: (screen) => [side < 0 ? 0 : screen.W - 48, screen.H * 0.24, 48, Math.round(screen.H * 0.48)],
        paint: () => {
          const ctx = layer.ctx;
          for (let index = 0; index < 9; index++) {
            const start = (index * layer.h) / 9;
            const edge = side < 0 ? 0 : 48;
            ctx.beginPath();
            ctx.moveTo(edge, start);
            ctx.lineTo(edge - side * (20 + ((index * 13) % 27)), start + (layer.h * 0.45 - start) * 0.32);
            ctx.lineTo(edge, start + 2.6);
            ctx.fillStyle = 'rgba(255,255,255,.72)';
            ctx.fill();
          }
        },
        tick: (dt, now) => {
          layer.alpha = Math.max(0, Math.min(0.82, (this.kmh - 60) / 110));
          layer.dy = Math.sin(now * 0.013 + side) * 8;
        },
      });
      L[`rush${side}`] = layer;
    }

    // —— 顶部：暂停、重来 ——
    L.btns = ui.layer('hud.btns', {
      z: 30,
      fit: (s) => [s.L + 12, s.T + 8, s.W - s.L - s.R - 24, 46],
      paint: () => {
        const c = L.btns.ctx;
        const w = L.btns.w;
        roundButton(c, 23, 23, 23, '❚❚', { size: 15 });
        roundButton(c, w - 23, 23, 23, '↻', { size: 22 });
        L.btns.hot(0, 0, 46, 46, () => this.h.onPause());
        L.btns.hot(w - 46, 0, 46, 46, () => this.h.onRestart());
      },
    });

    // —— 顶部正中：滑行距离 ——
    L.dist = ui.layer('hud.dist', {
      z: 30,
      fit: (s) => [s.L, s.T + 2, s.W - s.L - s.R, 46],
      paint: () => text(L.dist.ctx, this.dist, L.dist.w / 2, 25, { size: 34 }),
    });

    // —— 距离下面一排小胶囊：金币、小鱼干、护盾 ——
    L.stats = ui.layer('hud.stats', {
      z: 30,
      fit: (s) => [s.L, s.T + 58, s.W - s.L - s.R, 28],
      paint: () => this.paintStats(),
    });

    // —— 连击与心流能量槽 ——
    L.combo = ui.layer('hud.combo', {
      z: 30,
      fit: (s) => [s.L + 14, s.T + 92, 148, 44],
      paint: () => this.paintCombo(),
    });

    // —— 拉弓力度半圆（含金色甜点区）——
    L.power = ui.layer('hud.power', {
      z: 30,
      fit: (s) => [s.W / 2 - 95, s.T + 94, 190, 112],
      paint: () => this.paintPower(),
    });

    // —— 右侧进度条：离最远纪录（或下一个里程碑）还有多远 ——
    L.progress = ui.layer('hud.progress', {
      z: 30,
      fit: (s) => [s.W - s.R - 56, s.T + 92, 52, Math.round(s.H * 0.36) + 54],
      paint: () => this.paintProgress(),
    });

    // —— 左下速度表 ——
    L.speedo = ui.layer('hud.speedo', {
      z: 30,
      fit: (s) => [s.L + 14, s.H - s.B - 136, 118, 118],
      paint: () => this.paintSpeedo(),
    });

    // —— 右下道具按钮（在转向圆环待机提示的上方）——
    L.items = ui.layer('hud.items', {
      z: 30,
      fit: (s) => [s.W - s.R - 14 - 156, s.H - s.B - 208, 156, 70],
      paint: () => this.paintItems(),
    });

    // —— 零重绘转向圆环：外环和圆点拆成两块静态贴图，拖动时只改 x 坐标，0 重绘 0 上传！——
    L.joyRing = ui.layer('hud.joyRing', {
      z: 25,
      fit: () => [-200, -200, 132, 132],
      paint: () => {
        const c = L.joyRing.ctx;
        circle(c, 66, 66, 60, 'rgba(160, 215, 255, .18)', { border: 4, borderColor: 'rgba(130, 205, 255, .9)' });
        text(c, '◀', 18, 72, { size: 12, outline: false, color: 'rgba(255,255,255,.75)' });
        text(c, '▶', 114, 72, { size: 12, outline: false, color: 'rgba(255,255,255,.75)' });
      },
    });
    L.joyKnob = ui.layer('hud.joyKnob', {
      z: 26,
      fit: () => [-200, -200, 60, 60],
      paint: () => {
        const c = L.joyKnob.ctx;
        circle(c, 30, 33, 25, 'rgba(0, 40, 90, .25)');
        const g = c.createRadialGradient(22, 22, 2, 30, 30, 25);
        g.addColorStop(0, '#a6dcff');
        g.addColorStop(1, '#2f9be8');
        circle(c, 30, 30, 25, g);
      },
    });

    // —— 零重绘待机提示：虚线圆静态绘制，圆点只改图层 dx 左右晃动 ——
    L.joyIdleRing = ui.layer('hud.joyIdleRing', {
      z: 25,
      fit: (s) => [s.W - s.R - 34 - 92, s.H - s.B - 34 - 92, 92, 92],
      paint: () => {
        const c = L.joyIdleRing.ctx;
        circle(c, 46, 46, 44, 'rgba(160, 215, 255, .15)');
        dashRing(c, 46, 46, 44, 'rgba(255, 255, 255, .7)', 3);
      },
    });
    L.joyIdleKnob = ui.layer('hud.joyIdleKnob', {
      z: 26,
      fit: (s) => [s.W - s.R - 34 - 92 + 26, s.H - s.B - 34 - 92 + 26, 40, 40],
      tick: (dt, now) => {
        L.joyIdleKnob.dx = Math.sin(((now % 1600) / 1600) * Math.PI * 2) * 20;
      },
      paint: () => {
        const c = L.joyIdleKnob.ctx;
        const g = c.createRadialGradient(14, 16, 1, 20, 20, 18);
        g.addColorStop(0, 'rgba(166, 220, 255, .78)');
        g.addColorStop(1, 'rgba(47, 155, 232, .78)');
        circle(c, 20, 20, 18, g);
      },
    });

    // —— 操作提示 ——
    L.hintText = ui.layer('hud.hintText', {
      z: 30,
      fit: (s) => [s.L, s.H - s.B - this.hintBottom() - 28, s.W - s.L - s.R, 28],
      paint: () => text(L.hintText.ctx, this.msg, L.hintText.w / 2, 15, { size: 19, shadow: 0 }),
    });
    L.hintHand = ui.layer('hud.hintHand', {
      z: 30,
      fit: (s) => [s.W / 2 - 50, s.H - s.B - this.hintBottom() - 92, 100, 64],
      paint: () => emoji(L.hintHand.ctx, '👆', 50, 32, 46),
      tick: (dt, now) => {
        const H = L.hintHand;
        const k = (now % 1400) / 1400;
        if (this.msgAnim === 'pull') {
          H.dx = 0;
          H.dy = -20 + 60 * k;
          H.alpha = k < 0.2 ? k / 0.2 : k > 0.8 ? (1 - k) / 0.2 : 1;
        } else {
          H.dx = -50 + 100 * (0.5 - 0.5 * Math.cos(k * Math.PI * 2));
          H.dy = 0;
          H.alpha = 1;
        }
      },
    });
  }

  hintBottom() {
    const s = this.ui.size;
    return this.phase === 'slide' ? 160 : Math.round(s.H * 0.09);
  }

  paintStats() {
    const L = this.L;
    const c = L.stats.ctx;
    const pills = [
      [{ t: 'coin', size: 14 }, { t: 'gap', size: 4 }, { t: 'text', s: String(this.coins), size: 15 }],
      [{ t: 'emoji', s: '🐟', size: 17 }, { t: 'gap', size: 4 }, { t: 'text', s: String(this.fish), size: 15 }],
    ];
    if (this.shield) pills.push([{ t: 'emoji', s: '🛡️', size: 17 }]);
    const widths = pills.map((p) => rowWidth(c, p) + 20);
    const total = widths.reduce((a, b) => a + b, 0) + 8 * (pills.length - 1);
    let x = (L.stats.w - total) / 2;
    pills.forEach((p, i) => {
      pill(c, x + widths[i] / 2, 14, p, { h: 26, padX: 10, padL: 10, bg: 'rgba(20, 35, 60, .45)' });
      x += widths[i] + 8;
    });
  }

  paintCombo() {
    const c = this.L.combo.ctx;
    const fever = this.feverLeft > 0;
    const bg = fever ? 'rgba(255, 143, 0, .86)' : 'rgba(20, 35, 60, .62)';
    box(c, 0, 0, 146, 42, 12, bg, fever ? { border: 2, borderColor: '#fff59d' } : {});
    const label = fever ? `🔥 零摩擦 ${this.feverLeft}s` : `连击 ×${this.combo}`;
    text(c, label, 10, 15, { size: 14, outline: false, align: 'left', color: fever ? '#ffffff' : '#ffe082' });
    // 心流能量条
    box(c, 10, 28, 126, 7, 3.5, 'rgba(255,255,255,.22)');
    const ratio = fever ? Math.min(1, this.feverLeft / PHYS.feverTime) : this.feverPct;
    if (ratio > 0.01) {
      box(c, 10, 28, Math.max(7, 126 * ratio), 7, 3.5, fever ? '#fff59d' : ['#4fc3f7', '#ffd54f']);
    }
  }

  paintPower() {
    const c = this.L.power.ctx;
    const sweet = this.power >= PHYS.perfectLaunchLow && this.power <= PHYS.perfectLaunchHigh;
    c.save();
    c.scale(190 / 120, 190 / 120);
    c.lineCap = 'round';
    c.lineWidth = 14;
    // 底槽
    c.beginPath();
    c.arc(60, 60, 50, Math.PI, Math.PI * 2);
    c.strokeStyle = 'rgba(20, 35, 60, .45)';
    c.stroke();
    // 完美弹射甜点区（85%~98% 金色提示弧）
    c.beginPath();
    c.arc(60, 60, 50, Math.PI * (1 + PHYS.perfectLaunchLow), Math.PI * (1 + PHYS.perfectLaunchHigh));
    c.strokeStyle = 'rgba(255, 213, 79, .65)';
    c.stroke();
    if (this.power > 0.01) {
      c.beginPath();
      c.arc(60, 60, 50, Math.PI, Math.PI * (1 + Math.min(1, this.power)));
      c.strokeStyle = sweet ? '#ffd54f' : '#4dd0e1';
      c.stroke();
    }
    c.restore();
    text(c, sweet ? '完美区!' : `${Math.round(this.power * 100)}%`, 95, 90, {
      size: sweet ? 24 : 30,
      color: sweet ? '#ffe082' : '#ffffff',
      shadow: 0,
    });
  }

  /** 进度条：目标是自己的最远纪录（还没有纪录时是第一个里程碑）；滑过目标之后变成金色“新纪录” */
  progressTarget() {
    return save.best > 0 ? save.best : MILESTONES[0].at;
  }

  paintProgress() {
    const L = this.L;
    const c = L.progress.ctx;
    const x = 8;
    const top = 32;
    const th = L.progress.h - top - 22;
    emoji(c, this.beat ? '🏆' : '🎯', x + 15, 12, 20);
    box(c, x, top, 30, th, 15, 'rgba(255, 255, 255, .55)', { border: 3, borderColor: '#3a6ea8' });
    const fh = (th - 6) * Math.max(0, Math.min(1, this.prog));
    if (fh > 0.5) {
      c.save();
      roundRect(c, x + 3, top + 3, 24, th - 6, 12);
      c.clip();
      const g = c.createLinearGradient(0, top, 0, top + th);
      if (this.beat) {
        g.addColorStop(0, '#ffe082');
        g.addColorStop(1, '#ffa000');
      } else {
        g.addColorStop(0, '#80deea');
        g.addColorStop(1, '#26c6da');
      }
      c.fillStyle = g;
      c.fillRect(x + 3, top + 3 + (th - 6 - Math.min(fh, th - 6)), 24, Math.min(fh, th - 6));
      c.restore();
    }
    const by = top + th - 18 - th * Math.max(0, Math.min(1, this.prog));
    box(c, 0, by, 46, 36, 18, this.beat ? '#ffb300' : '#4fa8e8', { border: 3, borderColor: '#fff' });
    const label = this.beat ? '新' : `${Math.round(Math.max(0, Math.min(1, this.prog)) * 100)}%`;
    text(c, label, 23, by + 19, { size: label.length > 2 ? 14 : 18, outline: false, shadow: 0 });
  }

  paintSpeedo() {
    const c = this.L.speedo.ctx;
    const a0 = Math.PI * 0.75;
    c.save();
    c.translate(59, 59);
    circle(c, 0, 0, 50, 'rgba(20, 35, 60, .25)');
    c.lineCap = 'round';
    c.lineWidth = 12;
    c.beginPath();
    c.arc(0, 0, 50, a0, a0 + ARC_SPEED);
    c.strokeStyle = 'rgba(20, 35, 60, .45)';
    c.stroke();
    const k = Math.min(1, Math.max(0, this.kmh) / SPEED_MAX);
    if (k > 0.005) {
      c.beginPath();
      c.arc(0, 0, 50, a0, a0 + ARC_SPEED * k);
      c.strokeStyle = this.feverLeft > 0 ? '#ffd54f' : '#4dd0e1';
      c.stroke();
    }
    c.restore();
    text(c, String(Math.max(0, this.kmh)), 59, 54, { size: 32, shadow: 0 });
    text(c, '千米/小时', 59, 82, { size: 11, outline: false, shadow: 0 });
  }

  paintItems() {
    const L = this.L;
    const c = L.items.ctx;
    let x = 0;
    for (const k of ['magnet', 'rocket']) {
      const st = this.items[k];
      if (st.show) {
        const cx = x + 33, cy = 37;
        c.save();
        if (st.used && !(st.active > 0)) c.globalAlpha = 0.45;
        if (st.active > 0) circle(c, cx, cy, 37, 'rgba(255, 235, 59, .55)');
        circle(c, cx, cy, 33, k === 'rocket' ? '#ff9800' : '#e53935');
        const g = c.createRadialGradient(cx - 7, cy - 9, 2, cx, cy, 29);
        g.addColorStop(0, '#ffffff');
        g.addColorStop(1, k === 'rocket' ? '#ffe0b2' : '#ffcdd2');
        circle(c, cx, cy, 29, g);
        emoji(c, k === 'rocket' ? '🚀' : '🧲', cx, cy + 2, 32);
        const badge = st.active > 0 ? `${Math.ceil(st.active)}s` : st.count < 0 ? '∞' : st.used ? '✓' : `×${st.count}`;
        const bw = Math.max(26, measure(c, badge, 12) + 10);
        const bx = x + 64 - bw, by = 40;
        box(c, bx, by, bw, 22, 11, '#1a2a44');
        text(c, badge, bx + bw / 2, by + 12, { size: 12, outline: false, shadow: 0 });
        c.restore();
        L.items.hot(x, 4, 66, 66, () => this.h.onItem(k), { fire: 'down' });
      }
      x += 66 + 12;
    }
  }

  init(h) {
    Object.assign(this.h, h);
  }

  show(on) {
    this.shown = on;
    this.refresh();
  }

  setPhase(phase) {
    this.phase = phase;
    if (phase !== 'slide') {
      this.combo = 0;
      this.feverLeft = 0;
      this.feverPct = 0;
      this.comboSig = '';
    }
    if (phase === 'aim') this.hint('按住向下拉，拉进金色完美区松手发射！', 'pull');
    else if (phase === 'slide') this.hint('左右拖动转向 · 贴着压实的雪道滑，躲开发白的粉雪', 'swipe');
    else this.hint(null);
    if (phase !== 'slide') this.joy(false);
    if (phase !== 'aim') this.setPower(0);
    this.refitHint();
    this.refresh();
  }

  hint(msg, anim) {
    this.msg = msg || null;
    this.msgAnim = anim || '';
    this.L.hintText.invalidate();
    this.refitHint();
    this.refresh();
  }

  refitHint() {
    this.L.hintText.layout(this.ui.size);
    this.L.hintHand.layout(this.ui.size);
  }

  setPower(p) {
    this.power = p;
    this.L.power.alpha = p > 0.01 ? 1 : 0;
    this.L.power.invalidate();
  }

  update(run, startS) {
    const L = this.L;
    // 滑行距离
    const dist = Math.max(0, Math.round(run.maxS - startS)) + '米';
    if (dist !== this.dist) {
      this.dist = dist;
      L.dist.invalidate();
    }
    // 速度表（变化 >= 2 km/h 或归零时才重画，减轻纹理上传压力）
    const kmh = Math.round(run.v * 3.6);
    if (Math.abs(kmh - this.kmh) >= 2 || (kmh === 0 && this.kmh !== 0)) {
      this.kmh = kmh;
      L.speedo.invalidate();
    }
    // 纪录进度条：超过最远纪录后一直显示金色
    const prog = Math.max(0, Math.round(run.maxS) - startS) / this.progressTarget();
    const beat = prog > 1;
    if (Math.abs(prog - this.prog) >= 0.01 || beat !== this.beat) {
      this.prog = prog;
      this.beat = beat;
      L.progress.invalidate();
    }
    // 金币 / 小鱼干 / 护盾
    const sig = `${run.coinCount}|${run.fishCount}|${run.shield}`;
    if (sig !== this.statSig) {
      this.statSig = sig;
      this.coins = run.coinCount;
      this.fish = run.fishCount;
      this.shield = run.shield;
      L.stats.invalidate();
    }
    // 连击与心流能量槽
    const fLeft = run.feverT > 0 ? Math.ceil(run.feverT) : 0;
    const fPct = Math.min(1, run.feverCharge / PHYS.feverNeed);
    const cSig = `${run.combo}|${fLeft}|${Math.round(fPct * 20)}`;
    if (cSig !== this.comboSig) {
      this.comboSig = cSig;
      this.combo = run.combo;
      this.feverLeft = fLeft;
      this.feverPct = fPct;
      L.combo.visible = this.shown && this.phase === 'slide' && (this.combo > 0 || this.feverLeft > 0);
      L.combo.invalidate();
    }
  }

  setItems(st) {
    const sig = ITEM_KEYS.map((k) => {
      const s = st[k];
      return `${+!!s.show}|${s.active > 0 ? Math.ceil(s.active) : 0}|${+!!s.used}|${s.count}`;
    }).join(',');
    if (sig === this.itemSig) return;
    this.itemSig = sig;
    for (const k of ITEM_KEYS) Object.assign(this.items[k], st[k]);
    this.L.items.invalidate();
    this.refresh();
  }

  /**
   * 调试面板：只能在开发环境里打开（game.debugKey），正式环境里没人调它。
   * 左上角贴着一行行的物理状态，底下一条赛道纵向剖面：粗线是高度，竖线是坡顶，亮点是雪橇现在的位置。
   * @param {string[]|null} lines 要显示的文字行（null = 收起来）
   * @param {{from:number,to:number,heights:number[],s:number,crests:number[]}} [chart] 赛道剖面
   */
  setDebug(lines, chart) {
    const L = this.L;
    if (!lines) {
      if (L.debug) L.debug.visible = false;
      return;
    }
    if (!L.debug) {
      L.debug = this.ui.layer('hud.debug', {
        z: 90,
        fit: (s) => [s.L + 10, s.T + 148, 440, 268],
        paint: () => this.paintDebug(),
      });
    }
    this.debugLines = lines;
    this.debugChart = chart;
    L.debug.visible = true;
    L.debug.invalidate();
  }

  paintDebug() {
    const c = this.L.debug.ctx;
    const w = this.L.debug.w;
    const h = this.L.debug.h;
    c.clearRect(0, 0, w, h);
    box(c, 0, 0, w, h, 10, 'rgba(8, 20, 40, .74)');
    c.font = '600 12px Consolas, Menlo, monospace';
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    c.fillStyle = '#dff3ff';
    (this.debugLines || []).forEach((line, index) => c.fillText(line, 10, 16 + index * 17));
    const chart = this.debugChart;
    if (!chart || chart.heights.length < 2) return;
    const top = h - 86;
    const left = 12;
    const wide = w - 24;
    let lo = Infinity;
    let hi = -Infinity;
    for (const value of chart.heights) {
      lo = Math.min(lo, value);
      hi = Math.max(hi, value);
    }
    // 世界高度向上为正；画的时候上下各留 8 像素
    const span = Math.max(4, hi - lo);
    const n = chart.heights.length;
    const x = (at) => left + (wide * (at - chart.from)) / (chart.to - chart.from);
    const heightAt = (at) => {
      const f = ((at - chart.from) / (chart.to - chart.from)) * (n - 1);
      const i = Math.min(n - 2, Math.max(0, Math.floor(f)));
      return chart.heights[i] + (chart.heights[i + 1] - chart.heights[i]) * (f - i);
    };
    const y = (height) => h - 8 - ((height - lo) * 58) / span;
    c.strokeStyle = 'rgba(255, 255, 255, .35)';
    c.lineWidth = 1;
    for (const crest of chart.crests) {
      c.beginPath();
      c.moveTo(x(crest), top + 30);
      c.lineTo(x(crest), h - 8);
      c.stroke();
    }
    c.strokeStyle = '#ffe082';
    c.lineWidth = 2;
    c.beginPath();
    chart.heights.forEach((height, index) => {
      const at = chart.from + ((chart.to - chart.from) * index) / (n - 1);
      if (index) c.lineTo(x(at), y(height));
      else c.moveTo(x(at), y(height));
    });
    c.stroke();
    c.fillStyle = '#69f0ae';
    c.beginPath();
    c.arc(x(chart.s), y(heightAt(chart.s)), 3.5, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = 'rgba(223, 243, 255, .8)';
    c.font = '11px Consolas, Menlo, monospace';
    c.fillText(`纵向剖面 ${Math.round(chart.from - 12)} ~ ${Math.round(chart.to - 12)} 米`, left, top + 12);
  }

  /**
   * 显示/移动转向圆环（纯改图层位置，拖动过程 0 重绘 0 纹理上传）
   */
  joy(on, cx = 0, cy = 0, kx = 0) {
    const changed = this.joying !== on;
    this.joying = on;
    if (on) {
      this.L.joyRing.x = cx - 66;
      this.L.joyRing.y = cy - 66;
      this.L.joyKnob.x = cx + kx - 30;
      this.L.joyKnob.y = cy - 30;
    }
    if (changed) this.refresh();
  }

  toast(msg, cls = '') {
    const ui = this.ui;
    const s = ui.size;
    const size = Math.min(28, Math.floor((28 * (s.W - 48)) / Math.max(1, measure(this.L.dist.ctx, msg, 28))));
    const w = measure(this.L.dist.ctx, msg, size) + 32;
    const top = s.T + s.H * 0.22 + this.toasts.length * 46;
    const T = ui.layer('hud.toast', {
      z: 60,
      fit: () => [s.W / 2 - w / 2, top, w, 44],
      paint: () => text(T.ctx, msg, w / 2, 24, { size, color: TOAST_COLOR[cls] || '#ffffff' }),
    });
    this.toasts.push(T);
    T.alpha = 0;
    ui.tween(
      TOAST_TIME,
      (k) => {
        if (k < 0.15) {
          T.zoom = 0.5 + 0.65 * (k / 0.15);
          T.alpha = k / 0.15;
        } else if (k < 0.3) {
          T.zoom = 1.15 - 0.15 * ((k - 0.15) / 0.15);
          T.alpha = 1;
        } else if (k < 0.8) {
          T.dy = -10 * ((k - 0.3) / 0.5);
        } else {
          T.dy = -10 - 20 * ((k - 0.8) / 0.2);
          T.alpha = 1 - (k - 0.8) / 0.2;
        }
      },
      () => {
        ui.remove(T);
        this.toasts = this.toasts.filter((t) => t !== T);
      }
    );
  }

  refresh() {
    const L = this.L;
    const on = this.shown;
    const aim = this.phase === 'aim';
    const slide = this.phase === 'slide';
    const hinting = !!this.msg;
    L.btns.visible = on;
    L['rush-1'].visible = L.rush1.visible = on && slide;
    L.dist.visible = on;
    L.stats.visible = on;
    L.combo.visible = on && slide && (this.combo > 0 || this.feverLeft > 0);
    L.progress.visible = on;
    L.power.visible = on && aim;
    L.speedo.visible = on && !aim;
    L.items.visible = on && ITEM_KEYS.some((k) => this.items[k].show);
    L.joyRing.visible = L.joyKnob.visible = on && this.joying;
    L.hintText.visible = on && hinting;
    L.hintHand.visible = on && hinting;
    L.joyIdleRing.visible = L.joyIdleKnob.visible = on && slide && !this.joying && !hinting;
  }
}
