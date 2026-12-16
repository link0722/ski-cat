// =============================================================
// hud.js —— 局内界面：距离、速度表、进度条、拉弓力度、道具按钮、摇杆、提示
// 只负责“显示”，数据由 game.js 传进来（和以前一样）。
//
// 界面由很多小块图层拼成（见 kit.js），而不是一整张：滑行时每帧都在变的
// 距离、速度只是顶部一小条，重画、重传都便宜。各块的可见性统一在
// refresh() 里按当前阶段计算。
// =============================================================
import { emoji, measure, pill, roundButton, rowWidth, text, box, circle, roundRect, TOAST_COLOR } from './draw.js';

/** 提示气泡从出现到消失的时间（秒） */
const TOAST_TIME = 1.2;
/** 局内可以点着用的道具 */
const ITEM_KEYS = ['rocket', 'magnet'];
/** 速度表圆弧的弧度：从左下起转 270°（半径 50） */
const ARC_SPEED = Math.PI * 1.5;

/** 画一圈虚线（不用 setLineDash：小游戏上不一定支持） */
function dashRing(ctx, cx, cy, r, color, width) {
  const n = 14;
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(cx, cy, r, a0, a0 + (Math.PI * 2 / n) * 0.66);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}

export class Hud {
  /**
   * @param {import('./kit.js').Root} ui 界面根
   */
  constructor(ui) {
    this.ui = ui;
    this.h = { onPause() {}, onRestart() {}, onItem() {} }; // 按钮回调，由界面在 init 里设置
    this.shown = false; // 整个 HUD 是否显示
    this.phase = 'aim'; // 'aim' 拉弓 / 'slide' 滑行 / 'over' 结束
    this.power = 0; // 拉弓力度 0~1
    this.prog = 0; // 赛道进度 0~1
    this.pct = -1; // 进度的整数百分比（变了才重画）
    this.kmh = -1; // 速度（千米/小时）
    this.dist = ''; // 距离文字
    this.chaseGap = null; // 追逐关显示与雪崩前沿的距离，其他关卡不占用位置
    this.coins = 0; // 本局吃到的金币
    this.fish = 0; // 本局吃到的小鱼干
    this.shield = false; // 护盾是否生效
    this.statSig = ''; // 金币 / 小鱼干 / 护盾的简要状态（变了才重画）
    this.items = {}; // 道具按钮状态
    for (const k of ITEM_KEYS) this.items[k] = { show: false, count: 0, active: 0, used: false };
    this.itemSig = '';
    this.msg = null; // 操作提示文字
    this.msgAnim = ''; // 'pull' | 'swipe'：提示小手的动作
    this.joying = false; // 手指是否正按着摇杆
    this.joyPos = { x: 0, y: 0, kx: 0, ky: 0 }; // 摇杆圆环中心和圆点偏移
    this.idleKx = 0; // 没按住时摇杆提示里圆点的左右位置
    this.toasts = []; // 正在飘的提示气泡
    this.L = {}; // 所有图层
    this.build();
  }

  // -----------------------------------------------------------
  // 图层
  // -----------------------------------------------------------

  /** 创建各个图层 */
  build() {
    const ui = this.ui;
    const L = this.L;

    // 用两条窄贴图表现高速掠过的雪丝，复用纹理，只改变透明度和位置。
    for (const side of [-1, 1]) {
      const layer = ui.layer(`hud.rush${side}`, {
        z: 18,
        fit: (screen) => [side < 0 ? 0 : screen.W - 48, screen.H * 0.24, 48, Math.round(screen.H * 0.48)],
        paint: () => {
          const ctx = layer.ctx;
          for (let index = 0; index < 9; index++) {
            const start = index * layer.h / 9;
            const edge = side < 0 ? 0 : 48;
            ctx.beginPath();
            ctx.moveTo(edge, start);
            ctx.lineTo(edge - side * (20 + index * 13 % 27), start + (layer.h * 0.45 - start) * 0.32);
            ctx.lineTo(edge, start + 2.6);
            ctx.fillStyle = 'rgba(255,255,255,.72)';
            ctx.fill();
          }
        },
        tick: (dt, now) => {
          layer.alpha = Math.max(0, Math.min(0.8, (this.kmh - 90) / 110));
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

    // 雪崩在身后，不能让玩家靠回头看才能判断危险程度。
    L.chase = ui.layer('hud.chase', {
      z: 30,
      fit: (screen) => [screen.W / 2 - 76, screen.T + 91, 152, 26],
      paint: () => {
        const ctx = L.chase.ctx;
        box(ctx, 0, 0, 152, 26, 13, this.chaseGap <= 35 ? '#ad3928' : 'rgba(20,35,60,.8)');
        text(ctx, `雪崩距你 ${this.chaseGap} 米`, 76, 13, { size: 14, outline: false, shadow: 0 });
      },
    });

    // —— 拉弓力度半圆（只在拉弓阶段出现）——
    L.power = ui.layer('hud.power', {
      z: 30,
      fit: (s) => [s.W / 2 - 95, s.T + 94, 190, 112],
      paint: () => this.paintPower(),
    });

    // —— 右侧进度条：旗子、轨道、气泡 ——
    L.progress = ui.layer('hud.progress', {
      z: 30,
      fit: (s) => [s.W - s.R - 56, s.T + 92, 52, Math.round(s.H * 0.36) + 54],
      paint: () => this.paintProgress(),
    });

    // —— 左下速度表（滑行阶段）——
    L.speedo = ui.layer('hud.speedo', {
      z: 30,
      fit: (s) => [s.L + 14, s.H - s.B - 136, 118, 118],
      paint: () => this.paintSpeedo(),
    });

    // —— 右下道具按钮（滑行阶段，带了道具才出现）——
    L.items = ui.layer('hud.items', {
      z: 30,
      fit: (s) => [s.W - s.R - 14 - 156, s.H - s.B - 92, 156, 70],
      paint: () => this.paintItems(),
    });

    // —— 滑行摇杆：手指按下处出现圆环，圆点跟着手指走 ——
    L.joy = ui.layer('hud.joy', {
      z: 25,
      fit: () => [this.joyPos.x - 82, this.joyPos.y - 82, 164, 164],
      paint: () => {
        const c = L.joy.ctx;
        const p = this.joyPos;
        circle(c, 82, 82, 60, 'rgba(160, 215, 255, .2)', { border: 4, borderColor: 'rgba(130, 205, 255, .9)' });
        // 圆点：底下垫一层略偏下的暗色当投影，上面是亮色渐变
        const kx = 82 + p.kx, ky = 82 + p.ky;
        circle(c, kx, ky + 3, 26, 'rgba(0, 40, 90, .25)');
        const g = c.createRadialGradient(kx - 8, ky - 8, 2, kx, ky, 26);
        g.addColorStop(0, '#a6dcff');
        g.addColorStop(1, '#2f9be8');
        circle(c, kx, ky, 26, g);
      },
    });

    // —— 没按住时的摇杆提示：虚线圆 + 来回晃的圆点 ——
    L.joyIdle = ui.layer('hud.joyIdle', {
      z: 25,
      fit: (s) => [s.W / 2 - 46, s.H - s.B - 34 - 92, 92, 92],
      tick: (dt, now) => {
        this.idleKx = Math.sin(((now % 1600) / 1600) * Math.PI * 2) * 18;
        L.joyIdle.invalidate();
      },
      paint: () => {
        const c = L.joyIdle.ctx;
        circle(c, 46, 46, 44, 'rgba(160, 215, 255, .15)');
        dashRing(c, 46, 46, 44, 'rgba(255, 255, 255, .7)', 3);
        const kx = 46 + this.idleKx;
        const g = c.createRadialGradient(kx - 6, 42, 1, kx, 46, 18);
        g.addColorStop(0, 'rgba(166, 220, 255, .75)');
        g.addColorStop(1, 'rgba(47, 155, 232, .75)');
        circle(c, kx, 46, 18, g);
      },
    });

    // —— 操作提示：一行字 + 一只会动的小手（各占一块，小手动的时候不用重画字）——
    L.hintText = ui.layer('hud.hintText', {
      z: 30,
      fit: (s) => [s.L, s.H - s.B - this.hintBottom() - 28, s.W - s.L - s.R, 28],
      paint: () => text(L.hintText.ctx, this.msg, L.hintText.w / 2, 15, { size: 20, shadow: 0 }),
    });
    L.hintHand = ui.layer('hud.hintHand', {
      z: 30,
      fit: (s) => [s.W / 2 - 50, s.H - s.B - this.hintBottom() - 92, 100, 64],
      paint: () => emoji(L.hintHand.ctx, '👆', 50, 32, 46),
      tick: (dt, now) => {
        const H = L.hintHand;
        const k = (now % 1400) / 1400; // 一个来回 1.4 秒
        if (this.msgAnim === 'pull') {
          // 向下拉：从上面滑到下面，头尾淡出
          H.dx = 0;
          H.dy = -20 + 60 * k;
          H.alpha = k < 0.2 ? k / 0.2 : k > 0.8 ? (1 - k) / 0.2 : 1;
        } else {
          // 左右滑：来回移动
          H.dx = -50 + 100 * (0.5 - 0.5 * Math.cos(k * Math.PI * 2));
          H.dy = 0;
          H.alpha = 1;
        }
      },
    });
  }

  /** 提示离屏幕底部的距离：滑行阶段要抬高一些，免得压住左下角的速度表 */
  hintBottom() {
    const s = this.ui.size;
    return this.phase === 'slide' ? 150 : Math.round(s.H * 0.09);
  }

  // -----------------------------------------------------------
  // 各小块的内容
  // -----------------------------------------------------------

  paintStats() {
    const L = this.L;
    const c = L.stats.ctx;
    const pills = [
      [{ t: 'coin', size: 14 }, { t: 'gap', size: 4 }, { t: 'text', s: String(this.coins), size: 15 }],
      [{ t: 'emoji', s: '🐟', size: 17 }, { t: 'gap', size: 4 }, { t: 'text', s: `${this.fish}/3`, size: 15 }],
    ];
    if (this.shield) pills.push([{ t: 'emoji', s: '🛡️', size: 17 }]);
    const widths = pills.map((p) => rowWidth(c, p) + 20);
    const total = widths.reduce((a, b) => a + b, 0) + 8 * (pills.length - 1);
    let x = (L.stats.w - total) / 2;
    pills.forEach((p, i) => {
      pill(c, x + widths[i] / 2, 14, p, { h: 26, padX: 10, padL: 10, bg: i === 2 ? 'rgba(2, 136, 209, .7)' : 'rgba(20, 35, 60, .45)' });
      x += widths[i] + 8;
    });
  }

  paintPower() {
    const c = this.L.power.ctx;
    c.save();
    c.scale(190 / 120, 190 / 120); // 原来是 120 宽的 SVG，放大到 190
    c.lineCap = 'round';
    c.lineWidth = 14;
    c.beginPath();
    c.arc(60, 60, 50, Math.PI, Math.PI * 2);
    c.strokeStyle = 'rgba(20, 35, 60, .45)';
    c.stroke();
    if (this.power > 0.01) {
      c.beginPath();
      c.arc(60, 60, 50, Math.PI, Math.PI * (1 + Math.min(1, this.power)));
      c.strokeStyle = '#4dd0e1';
      c.stroke();
    }
    c.restore();
    text(c, `${Math.round(this.power * 100)}%`, 95, 90, { size: 30, shadow: 0 });
  }

  paintProgress() {
    const L = this.L;
    const c = L.progress.ctx;
    const x = 8; // 轨道左边缘（两边各留一点给比轨道宽的旗子和气泡）
    const top = 32; // 上面留给旗子
    const th = L.progress.h - top - 22; // 轨道高度（下面留给气泡探出去的部分）
    emoji(c, '🏁', x + 15, 12, 20);
    box(c, x, top, 30, th, 15, 'rgba(255, 255, 255, .55)', { border: 3, borderColor: '#3a6ea8' });
    const fh = (th - 6) * this.prog;
    if (fh > 0.5) {
      // 进度从下往上灌满：裁进轨道内壁，圆角处不会溢出
      c.save();
      roundRect(c, x + 3, top + 3, 24, th - 6, 12);
      c.clip();
      const g = c.createLinearGradient(0, top, 0, top + th);
      g.addColorStop(0, '#80deea');
      g.addColorStop(1, '#26c6da');
      c.fillStyle = g;
      c.fillRect(x + 3, top + 3 + (th - 6 - fh), 24, fh);
      c.restore();
    }
    const by = top + th - 18 - th * this.prog; // 气泡顶边
    box(c, 0, by, 46, 36, 18, '#4fa8e8', { border: 3, borderColor: '#fff' });
    text(c, `${Math.round(this.prog * 100)}%`, 23, by + 19, { size: 14, outline: false, shadow: 0 });
  }

  paintSpeedo() {
    const c = this.L.speedo.ctx;
    const a0 = Math.PI * 0.75; // 从左下角起
    c.save();
    c.translate(59, 59);
    circle(c, 0, 0, 50, 'rgba(20, 35, 60, .25)');
    c.lineCap = 'round';
    c.lineWidth = 12;
    c.beginPath();
    c.arc(0, 0, 50, a0, a0 + ARC_SPEED);
    c.strokeStyle = 'rgba(20, 35, 60, .45)';
    c.stroke();
    const k = Math.min(1, Math.max(0, this.kmh) / 200); // 为满级雪橇和陡坡加速留出刻度
    if (k > 0.005) {
      c.beginPath();
      c.arc(0, 0, 50, a0, a0 + ARC_SPEED * k);
      c.strokeStyle = '#4dd0e1';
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
    // 磁铁在左、火箭在右（和原来 DOM 里的排列一致）
    for (const k of ['magnet', 'rocket']) {
      const st = this.items[k];
      if (st.show) {
        const cx = x + 33, cy = 37;
        c.save();
        if (st.used && !(st.active > 0)) c.globalAlpha = 0.45; // 用过了：变淡
        if (st.active > 0) circle(c, cx, cy, 37, 'rgba(255, 235, 59, .55)'); // 生效中：外圈发光
        circle(c, cx, cy, 33, k === 'rocket' ? '#ff9800' : '#e53935');
        const g = c.createRadialGradient(cx - 7, cy - 9, 2, cx, cy, 29);
        g.addColorStop(0, '#ffffff');
        g.addColorStop(1, k === 'rocket' ? '#ffe0b2' : '#ffcdd2');
        circle(c, cx, cy, 29, g);
        emoji(c, k === 'rocket' ? '🚀' : '🧲', cx, cy + 2, 32);
        // 右下角的角标：剩余秒数 / 已用 / 库存
        const badge = st.active > 0 ? `${Math.ceil(st.active)}s` : st.used ? '✓' : `×${st.count}`;
        const bw = Math.max(26, measure(c, badge, 12) + 10);
        const bx = x + 64 - bw, by = 40;
        box(c, bx, by, bw, 22, 11, '#1a2a44');
        text(c, badge, bx + bw / 2, by + 12, { size: 12, outline: false, shadow: 0 });
        c.restore();
        L.items.hot(x, 4, 66, 66, () => this.h.onItem(k), { fire: 'down' }); // 按下立刻生效，也不会被当成转向
      }
      x += 66 + 12;
    }
  }

  // -----------------------------------------------------------
  // game.js 调用的接口（名字和原来保持一致）
  // -----------------------------------------------------------

  /**
   * 绑定按钮回调
   * @param {{onPause:Function, onRestart:Function, onItem:(key:string)=>void}} h 回调
   */
  init(h) {
    Object.assign(this.h, h);
  }

  /** 显示/隐藏整个 HUD */
  show(on) {
    this.shown = on;
    this.refresh();
  }

  /**
   * 切换阶段
   * @param {'aim'|'slide'|'over'} phase 拉弓 / 滑行 / 结束
   */
  setPhase(phase) {
    this.phase = phase;
    if (phase !== 'slide') this.chaseGap = null;
    if (phase === 'aim') this.hint('按住角色向下拉，松手发射！', 'pull');
    else if (phase === 'slide') this.hint('按住屏幕左右拖动控制方向', 'swipe');
    else this.hint(null);
    if (phase !== 'slide') this.joy(false);
    if (phase !== 'aim') this.setPower(0);
    this.refitHint();
    this.refresh();
  }

  /**
   * 显示/隐藏操作提示
   * @param {string|null} msg 文字，null 表示隐藏
   * @param {'pull'|'swipe'} anim 手势动画类型
   */
  hint(msg, anim) {
    this.msg = msg || null;
    this.msgAnim = anim || '';
    this.L.hintText.invalidate();
    this.refitHint();
    this.refresh();
  }

  /** 提示的位置和阶段有关（滑行阶段要抬高），阶段切换后重新摆一次 */
  refitHint() {
    this.L.hintText.layout(this.ui.size);
    this.L.hintHand.layout(this.ui.size);
  }

  /**
   * 拉弓力度
   * @param {number} p 0~1
   */
  setPower(p) {
    this.power = p;
    this.L.power.alpha = p > 0.01 ? 1 : 0; // 几乎没拉出力度时不显示
    this.L.power.invalidate();
  }

  /**
   * 每帧更新数值（内容没变就不会重画）
   * @param {object} run 本局物理状态
   * @param {number} startS 起点位置
   */
  update(run, startS) {
    const L = this.L;
    const finishS = run.level.finishS;
    const gap = run.level.avalanche && !run.finished ? Math.max(0, Math.round(run.s - run.avalancheS)) : null;
    if (this.chaseGap !== gap) {
      this.chaseGap = gap;
      L.chase.visible = this.shown && this.phase === 'slide' && gap !== null;
      L.chase.invalidate();
    }
    // 滑行距离
    const dist = Math.max(0, Math.round(Math.min(run.maxS, finishS) - startS)) + '米';
    if (dist !== this.dist) {
      this.dist = dist;
      L.dist.invalidate();
    }
    // 速度表
    const kmh = Math.round(run.v * 3.6);
    if (kmh !== this.kmh) {
      this.kmh = kmh;
      L.speedo.invalidate();
    }
    // 进度条：整数百分比变了才重画
    const prog = Math.max(0, Math.min(1, (run.s - startS) / (finishS - startS)));
    const pct = Math.round(prog * 100);
    if (pct !== this.pct) {
      this.pct = pct;
      this.prog = prog;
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
  }

  /**
   * 更新道具按钮（状态没变就不会重画）
   * @param {object} st 每个道具 { show, count, active, used }
   */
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
   * 显示/移动滑行摇杆
   * @param {boolean} on 是否显示（手指按着时显示）
   * @param {number} cx 圆环中心 x @param {number} cy 圆环中心 y
   * @param {number} kx 圆点相对中心的偏移 x @param {number} ky 圆点相对中心的偏移 y
   */
  joy(on, cx = 0, cy = 0, kx = 0, ky = 0) {
    this.joying = on;
    if (on) {
      Object.assign(this.joyPos, { x: cx, y: cy, kx, ky });
      this.L.joy.layout(this.ui.size); // 圆环跟着手指走：整块图层都要挪位置
    }
    this.refresh();
  }

  /**
   * 弹出一条短提示（如“加速！”“护盾抵挡！”）
   * @param {string} msg 文字
   * @param {string} cls 样式：good / bad / gold
   */
  toast(msg, cls = '') {
    const ui = this.ui;
    const s = ui.size;
    const size = Math.min(28, Math.floor(28 * (s.W - 48) / Math.max(1, measure(this.L.dist.ctx, msg, 28))));
    const w = measure(this.L.dist.ctx, msg, size) + 32;
    const top = s.T + s.H * 0.22 + this.toasts.length * 46;
    const T = ui.layer('hud.toast', {
      z: 60,
      fit: () => [s.W / 2 - w / 2, top, w, 44],
      paint: () => text(T.ctx, msg, w / 2, 24, { size, color: TOAST_COLOR[cls] || '#ffffff' }),
    });
    this.toasts.push(T);
    // 出场放大 → 停留 → 上飘淡出：只动贴图，不重画
    T.alpha = 0;
    ui.tween(TOAST_TIME, (k) => {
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
    }, () => {
      ui.remove(T);
      this.toasts = this.toasts.filter((t) => t !== T);
    });
  }

  // -----------------------------------------------------------
  // 可见性
  // -----------------------------------------------------------

  /** 按当前阶段重新计算每一块显示还是隐藏 */
  refresh() {
    const L = this.L;
    const on = this.shown;
    const aim = this.phase === 'aim';
    const hinting = !!this.msg;
    L.btns.visible = on;
    L['rush-1'].visible = L.rush1.visible = on && this.phase === 'slide';
    L.dist.visible = on;
    L.stats.visible = on;
    L.chase.visible = on && this.phase === 'slide' && this.chaseGap !== null;
    L.progress.visible = on;
    L.power.visible = on && aim;
    L.speedo.visible = on && !aim; // 拉弓阶段不显示速度表
    L.items.visible = on && ITEM_KEYS.some((k) => this.items[k].show);
    L.joy.visible = on && this.joying;
    L.hintText.visible = on && hinting;
    L.hintHand.visible = on && hinting;
    L.joyIdle.visible = on && this.phase === 'slide' && !this.joying && !hinting;
  }
}
