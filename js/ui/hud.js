// =============================================================
// hud.js —— 游戏进行中的界面：距离、速度表、进度条、拉弓力度、道具按钮、提示
// 只负责“显示”，数据由 game.js 每帧传进来。
// =============================================================

const $ = (id) => document.getElementById(id);

/** 缓存上一次写入的文本，避免每帧重复改 DOM */
const last = {};
/**
 * 仅当内容变化时才更新元素文本
 * @param {HTMLElement} el 元素
 * @param {string} key 缓存键
 * @param {string} text 新文本
 */
function setText(el, key, text) {
  if (last[key] === text) return;
  last[key] = text;
  el.textContent = text;
}

export const hud = {
  /**
   * 初始化：绑定按钮事件
   * @param {{onPause:Function, onRestart:Function, onItem:(key:string)=>void}} h 回调
   */
  init(h) {
    this.el = $('hud');
    this.dist = $('hudDist');
    this.speedNum = $('speedNum');
    this.speedArc = $('speedArc');
    this.progFill = $('progFill');
    this.progBubble = $('progBubble');
    this.powerArc = $('powerArc');
    this.powerFill = $('powerFill');
    this.powerText = $('powerText');
    this.coins = $('hudCoins');
    this.fish = $('hudFish');
    this.shieldBadge = $('shieldBadge');
    this.hintEl = $('hint');
    this.hintText = $('hintText');
    this.toasts = $('toasts');
    this.btnRocket = $('useRocket');
    this.btnMagnet = $('useMagnet');
    this.joyEl = $('joy'); // 滑行摇杆圆环
    this.joyKnob = $('joyKnob'); // 摇杆圆点
    // 速度表圆弧总长（用于 stroke-dasharray）
    this.arcLen = 2 * Math.PI * 50 * 0.75;
    $('btnPause').addEventListener('click', () => h.onPause());
    $('btnRestart').addEventListener('click', () => h.onRestart());
    // 道具按钮用 pointerdown：响应更快，也不会触发转向
    this.btnRocket.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      h.onItem('rocket');
    });
    this.btnMagnet.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      h.onItem('magnet');
    });
  },

  /** 显示/隐藏整个 HUD */
  show(on) {
    this.el.classList.toggle('show', on);
  },

  /**
   * 切换阶段：aim 拉弓阶段 / slide 滑行阶段 / over 结束
   * @param {'aim'|'slide'|'over'} phase
   */
  setPhase(phase) {
    this.el.dataset.phase = phase;
    if (phase === 'aim') this.hint('按住角色向下拉，松手发射！', 'pull');
    else if (phase === 'slide') this.hint('按住屏幕左右拖动控制方向', 'swipe');
    else this.hint(null);
    if (phase !== 'slide') this.joy(false);
  },

  /**
   * 显示/移动滑行摇杆
   * @param {boolean} on 是否显示（手指按着时显示）
   * @param {number} cx 圆环中心 x（屏幕像素） @param {number} cy 圆环中心 y
   * @param {number} kx 圆点相对中心的偏移 x @param {number} ky 圆点相对中心的偏移 y
   */
  joy(on, cx = 0, cy = 0, kx = 0, ky = 0) {
    if (!this.joyEl) return;
    this.el.classList.toggle('joying', on); // 按住时隐藏底部的“摇杆提示”
    this.joyEl.classList.toggle('show', on);
    if (!on) return;
    this.joyEl.style.transform = `translate(${cx}px, ${cy}px)`;
    this.joyKnob.style.transform = `translate(${kx}px, ${ky}px)`;
  },

  /**
   * 显示/隐藏操作提示
   * @param {string|null} text 文本，null 表示隐藏
   * @param {'pull'|'swipe'} anim 手势动画类型
   */
  hint(text, anim) {
    this.el.classList.toggle('hinting', !!text); // 显示提示时先隐藏底部的摇杆提示，避免重叠
    if (!text) {
      this.hintEl.classList.remove('show');
      return;
    }
    this.hintText.textContent = text;
    this.hintEl.dataset.anim = anim || '';
    this.hintEl.classList.add('show');
  },

  /**
   * 拉弓力度显示
   * @param {number} p 0~1
   */
  setPower(p) {
    const pct = Math.round(p * 100);
    setText(this.powerText, 'pow', pct + '%');
    this.powerFill.style.strokeDashoffset = String(157 * (1 - p));
    this.powerArc.classList.toggle('show', p > 0.01);
  },

  /**
   * 每帧更新数值
   * @param {object} run 本局物理状态
   * @param {number} startS 起点位置
   */
  update(run, startS) {
    const finishS = run.level.finishS;
    const dist = Math.max(0, Math.round(Math.min(run.maxS, finishS) - startS));
    setText(this.dist, 'dist', dist + '米');
    const kmh = Math.round(run.v * 3.6);
    setText(this.speedNum, 'spd', String(kmh));
    // 速度表：满刻度 160 km/h
    const k = Math.min(1, kmh / 160);
    this.speedArc.style.strokeDashoffset = String(this.arcLen * (1 - k));
    const prog = Math.max(0, Math.min(1, (run.s - startS) / (finishS - startS)));
    const pct = Math.round(prog * 100);
    this.progFill.style.height = pct + '%';
    this.progBubble.style.bottom = `calc(${pct}% - 18px)`;
    setText(this.progBubble, 'prog', pct + '%');
    setText(this.coins, 'coins', String(run.coinCount));
    setText(this.fish, 'fish', String(run.fishCount));
    this.shieldBadge.classList.toggle('show', run.shield);
  },

  /**
   * 更新道具按钮状态
   * @param {{rocket:object, magnet:object}} st 每个道具 { show 是否显示, count 库存, active 剩余时间, used 本局已用 }
   */
  setItems(st) {
    [['rocket', this.btnRocket], ['magnet', this.btnMagnet]].forEach(([k, btn]) => {
      const s = st[k];
      btn.classList.toggle('show', s.show);
      btn.classList.toggle('active', s.active > 0);
      btn.classList.toggle('used', s.used && !(s.active > 0));
      const badge = btn.querySelector('i');
      const txt = s.active > 0 ? Math.ceil(s.active) + 's' : s.used ? '✓' : '×' + s.count;
      setText(badge, 'item' + k, txt);
    });
  },

  /**
   * 弹出一条短提示（如“加速！”“护盾抵挡！”）
   * @param {string} text 文本
   * @param {string} cls 样式类：good / bad / gold
   */
  toast(text, cls = '') {
    if (!this.toasts) return; // 界面还没初始化
    const d = document.createElement('div');
    d.className = 'toast ' + cls;
    d.textContent = text;
    this.toasts.appendChild(d);
    setTimeout(() => d.remove(), 1200);
  },
};
