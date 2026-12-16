// =============================================================
// kit.js —— 画布界面小工具：图层、点击、滚动、动画
//
// 界面被拆成一块块“图层”(Layer)：每块是一张离屏画布 + 它在屏幕上的位置，
// 画好之后由 render/overlay.js 贴到 3D 画面上方。哪块内容变了就只重画、
// 重传哪一块——滑行时每帧都在变的距离数字只是顶部一小条，不用整屏重传。
//
// 用法：
//   const L = ui.layer('hud.dist', { fit: (S) => [...], z: 30, paint: () => { ... } });
//   L.invalidate();                         // 内容变了，下一帧重画
//   paint 里调用 L.hot(x, y, w, h, onTap)   // 登记一块点击区
// =============================================================
import { platform } from '../platform/index.js';
import { sfx } from '../audio.js';

/** 指尖移动超过这个距离（像素）就当成拖动，松手时不再触发点击 */
const TAP_SLOP = 8;
/** 松手后的惯性速度低于这个值（像素/秒）就停下 */
const FLICK_MIN = 30;
/** 顺势一甩的速度上限（像素/秒）。正常滑动远远到不了，只是防止异常的时间间隔算出离谱的速度 */
const FLING_MAX = 4000;
/**
 * 两次拖动事件之间最短按多长时间算（毫秒）。卡顿之后几步拖动挤在一起处理时，
 * 实测的时间间隔会接近 0，速度 = 位移 ÷ 时间就大得离谱
 */
const MOVE_MIN_MS = 10;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** 登记点击区；量尺寸的那一遍没有图层（L 为空），什么都不做 */
export const hot = (L, ...a) => L && L.hot(...a);

/** 点按钮时的统一处理：响一声再执行 */
export const tap = (fn) => () => {
  sfx.click();
  fn();
};

/**
 * 图层：一张离屏画布 + 它在屏幕上的位置（CSS 像素）
 */
export class Layer {
  /**
   * @param {Root} ui 所属的界面根
   * @param {string} name 图层名（调试用）
   * @param {object} o
   *   fit    (S) => [x, y, w, h]   按屏幕信息（S.W / S.H / S.T …）算出位置和尺寸
   *   paint  () => void            画出整块内容
   *   tick   (dt, now) => void     每帧调用，用来驱动动画（需要时自己调 invalidate）
   *   z      叠放顺序，大的盖在上面
   *   solid  纯色图层的颜色（弹窗遮罩用）：不占画布，也不传贴图
   *   block  true = 图层的空白处也吃掉点击（弹窗不能点穿到游戏）
   */
  constructor(ui, name, o = {}) {
    this.ui = ui;
    this.name = name;
    this.z = o.z || 0;
    this.fit = o.fit || ((S) => [0, 0, S.W, S.H]);
    this.paint = o.paint || null;
    this.tick = o.tick || null;
    this.solid = o.solid || null;
    this.block = !!o.block;
    this.visible = true;
    this.alpha = 1;
    this.dx = 0; // 入场动画用的位移 / 缩放：只动贴图，不用重画
    this.dy = 0;
    this.zoom = 1;
    this.dirty = true; // 内容需要重画
    this.fresh = false; // 刚重画过，贴图需要重新上传
    this.hotspots = []; // 本块里的点击区（paint 时登记）
    this.scrollers = {}; // 本块里的滚动区：key → 状态（偏移量跨多次 paint 保留）
    this._scroller = null; // paint 过程中：之后登记的点击区属于哪个滚动区
    this.ox = 0; // 登记点击区时要补上的坐标偏移：画布平移了多少就设成多少
    this.oy = 0; //（比如弹窗卡片的内容是平移过内边距之后画的）
    if (!this.solid) {
      this.canvas = platform.createCanvas();
      this.ctx = this.canvas.getContext('2d');
    }
    this.layout(ui.size);
  }

  /** 按屏幕信息重新摆放自己（转屏、窗口变化时由界面根调用） */
  layout(S) {
    const [x, y, w, h] = this.fit(S);
    this.x = x;
    this.y = y;
    this.w = Math.max(1, w);
    this.h = Math.max(1, h);
    if (this.canvas) {
      const d = this.ui.dpr;
      const cw = Math.max(1, Math.ceil(this.w * d));
      const ch = Math.max(1, Math.ceil(this.h * d));
      if (this.canvas.width !== cw || this.canvas.height !== ch) {
        this.canvas.width = cw;
        this.canvas.height = ch;
      }
    }
    this.invalidate();
  }

  /** 某个屏幕坐标是否落在本图层里 */
  has(px, py) {
    return px >= this.x && py >= this.y && px < this.x + this.w && py < this.y + this.h;
  }

  /** 内容变了：下一帧重画并重新上传 */
  invalidate() {
    this.dirty = true;
  }

  /**
   * 登记一块点击区（在 paint 里调用；坐标是本图层内的坐标，滚动区内是内容坐标）
   * @param {number} x @param {number} y @param {number} w @param {number} h
   * @param {Function} tap 点中时调用
   * @param {{fire?: 'up'|'down'}} o fire 'down' = 手指按下的瞬间就触发（道具按钮要快）
   */
  hot(x, y, w, h, tap, o = {}) {
    // 滚动区里的点击区是按内容坐标登记的，要补上滚动区自己在图层里的位置（内容的左上角 = 滚动区的左上角）；
    // 其它地方补的是 L.ox / L.oy
    const sc = this._scroller;
    const ox = sc ? sc.vx : this.ox, oy = sc ? sc.vy : this.oy;
    this.hotspots.push({ x: x + ox, y: y + oy, w, h, tap, up: o.up || null, fire: o.fire || 'up', sc });
  }

  /**
   * 登记一个滚动区（在 paint 里调用）。之后画出来的内容、登记的点击区都属于它，
   * 要自己负责裁剪和位移。内容的左上角就是滚动区的左上角 (vx, vy)：
   *   const sc = L.scroll('list', 0, top, W, H, contentH);
   *   ctx.save(); ctx.beginPath(); ctx.rect(0, top, W, H); ctx.clip(); ctx.translate(0, top - sc.offset);
   *   ……按内容坐标画（内容自己的左上角算 0, 0）……
   *   ctx.restore(); L.endScroll();
   * 这里面登记的点击区也用内容坐标：hot() 会自动补上滚动区的位置。
   * @returns {{offset:number, v:number, max:number}} sc.offset 当前滚动距离；v 惯性速度
   */
  scroll(key, vx, vy, vw, vh, contentH) {
    let sc = this.scrollers[key];
    if (!sc) sc = this.scrollers[key] = { offset: 0, v: 0 };
    Object.assign(sc, { vx, vy, vw, vh, max: Math.max(0, contentH - vh) });
    sc.offset = clamp(sc.offset, 0, sc.max);
    this._scroller = sc;
    return sc;
  }

  /** 滚动区的内容画完了（之后的点击区不再跟着滚动） */
  endScroll() {
    this._scroller = null;
  }

  /** 直接把某个滚动区滚到指定位置 */
  scrollTo(key, offset) {
    const sc = this.scrollers[key];
    if (!sc) return;
    sc.offset = clamp(offset, 0, sc.max);
    sc.v = 0;
    this.invalidate();
  }

  /**
   * 找屏幕坐标下点中了什么
   * @returns {{hotspot?:object, scroller?:object}|null} 什么都没点中时返回 null
   */
  pick(px, py) {
    const lx = px - this.x;
    const ly = py - this.y;
    const inRect = (r, x, y) => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;
    let loose = null;
    for (const sc of Object.values(this.scrollers)) {
      // 滚动区记录的是 vx / vy / vw / vh（滚动过程中的可视范围）
      if (!(lx >= sc.vx && ly >= sc.vy && lx < sc.vx + sc.vw && ly < sc.vy + sc.vh)) continue;
      const cy = ly + sc.offset; // 换算成内容坐标
      for (let i = this.hotspots.length - 1; i >= 0; i--) {
        const h = this.hotspots[i];
        if (h.sc === sc && inRect(h, lx, cy)) return { hotspot: h, scroller: sc };
      }
      // 滚动区里的空白处：可以拖着滚
      loose = sc.max > 0 ? { scroller: sc } : loose;
    }
    for (let i = this.hotspots.length - 1; i >= 0; i--) {
      const h = this.hotspots[i];
      if (!h.sc && inRect(h, lx, ly)) return { hotspot: h };
    }
    return loose;
  }

  /** 重画整块内容 */
  repaint() {
    this.dirty = false;
    if (!this.ctx || !this.paint) return;
    const c = this.ctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.canvas.width, this.canvas.height);
    c.setTransform(this.ui.dpr, 0, 0, this.ui.dpr, 0, 0);
    this.hotspots = [];
    this._scroller = null;
    this.paint();
    this.fresh = true;
  }
}

/**
 * 界面根：管理全部图层，以及指针怎么在图层之间分发
 */
export class Root {
  constructor() {
    this.layers = [];
    this.size = { W: 1, H: 1, T: 0, B: 0, L: 0, R: 0 }; // 宽高 + 四个方向的安全区（CSS 像素）
    this.dpr = 1;
    this.touches = new Map(); // 正按着的手指：pointerId → 按下时记下的信息
    this.anims = []; // 进行中的动画
    this.timers = []; // 定时回调
    this.onRelayout = null; // 屏幕变了、各图层重新摆放之后调用
    this.onChange = null; // 图层增减时调用：(layer, isAdded)
  }

  /**
   * 更新屏幕信息
   * @param {number} W @param {number} H 宽高 @param {number} pixelRatio 像素比
   * @param {{T:number,B:number,L:number,R:number}} safe 上/下/左/右安全区
   */
  setSize(W, H, pixelRatio, safe = {}) {
    Object.assign(this.size, { W, H }, safe);
    this.dpr = Math.min(2, pixelRatio || 1);
    for (const L of this.layers) L.layout(this.size);
    if (this.onRelayout) this.onRelayout(this.size);
  }

  /** 新建一个图层并放进去 */
  layer(name, o) {
    const L = new Layer(this, name, o);
    this.layers.push(L);
    this.layers.sort((a, b) => a.z - b.z); // 稳定排序：同层级按创建先后
    if (this.onChange) this.onChange(L, true);
    return L;
  }

  /** 移除一个图层 */
  remove(L) {
    const i = this.layers.indexOf(L);
    if (i >= 0) this.layers.splice(i, 1);
    for (const [id, t] of this.touches) {
      if (t.layer === L) {
        if (t.hot && t.hot.up) t.hot.up();
        this.touches.delete(id);
      }
    }
    if (this.onChange) this.onChange(L, false);
  }

  /**
   * 入场动画：每帧把进度 k（0 → 1）交给 step。建议只用它改图层的 zoom / alpha / dx / dy，
   * 这样不用重画。
   * @param {number} dur 时长（秒）
   */
  tween(dur, step, done) {
    this.anims.push({ t: 0, dur, step, done });
  }

  /** 过一段时间再调用（不用 setTimeout：这样切到后台时会跟着游戏一起停） */
  after(delay, fn) {
    this.timers.push({ t: delay, fn });
  }

  /**
   * 指针事件。界面先接：点中了按钮、滚动区或者弹窗就吃掉这次事件，
   * 没点中任何界面内容才交给游戏。
   * @param {'down'|'move'|'up'|'cancel'} type
   * @param {{id:number, x:number, y:number}} p
   * @returns {boolean} 界面是否吃掉了这次事件
   */
  pointer(type, p) {
    const { x, y } = p;
    if (type === 'down') {
      // 从最上面的图层往下找
      for (let i = this.layers.length - 1; i >= 0; i--) {
        const L = this.layers[i];
        if (!L.visible || !L.has(x, y)) continue;
        const hit = L.pick(x, y);
        if (!hit) {
          if (!L.block) continue; // 透明图层（比如遮罩）的空白处：继续往下找
          this.touches.set(p.id, { layer: L, x0: x, y0: y, moved: true }); // 弹窗：吃掉点击，不响应
          return true;
        }
        const t = { layer: L, x0: x, y0: y, moved: false, hot: hit.hotspot || null, sc: null, lastY: y, v: 0, lastT: platform.now() };
        // 只要点在能滚动的区域里，就允许拖着滚（哪怕正好按在按钮上）
        if (hit.scroller && hit.scroller.max > 0) {
          t.sc = hit.scroller;
          t.sc.v = 0;
        }
        if (t.hot && t.hot.fire === 'down') t.hot.tap();
        this.touches.set(p.id, t);
        return true;
      }
      return false;
    }
    const t = this.touches.get(p.id);
    if (!t) return false;
    if (type === 'move') {
      if (!t.moved && Math.hypot(x - t.x0, y - t.y0) > TAP_SLOP) t.moved = true;
      if (t.sc && t.moved) {
        const now = platform.now();
        const dy = y - t.lastY;
        t.lastY = y;
        if (now > t.lastT) t.v = clamp(-dy / (Math.max(MOVE_MIN_MS, now - t.lastT) / 1000), -FLING_MAX, FLING_MAX);
        t.lastT = now;
        const before = t.sc.offset;
        t.sc.offset = clamp(before - dy, 0, t.sc.max);
        if (t.sc.offset !== before) t.layer.invalidate();
      }
      return true;
    }
    // up / cancel：按住型按钮始终通知松手回调；普通点击没拖动过才触发 tap（fire:'down' 不重复触发）
    this.touches.delete(p.id);
    if (t.hot && t.hot.up) t.hot.up();
    if (type === 'up') {
      if (!t.moved && t.hot && t.hot.fire !== 'down') t.hot.tap();
      if (t.sc && t.moved && platform.now() - t.lastT < 80) t.sc.v = t.v; // 顺势一甩：交给惯性
    }
    return true;
  }

  /** 每帧调用：跑定时器和动画、惯性滚动，然后重画内容变了的图层 */
  frame(dt) {
    // 到期的定时回调按登记顺序触发（同一帧里一起到期时，先登记的先执行）
    if (this.timers.length) {
      const due = [];
      for (const tm of this.timers) {
        tm.t -= dt;
        if (tm.t <= 0) due.push(tm);
      }
      if (due.length) {
        this.timers = this.timers.filter((tm) => tm.t > 0);
        for (const tm of due) tm.fn();
      }
    }
    for (let i = this.anims.length - 1; i >= 0; i--) {
      const a = this.anims[i];
      a.t += dt;
      const k = Math.min(1, a.t / a.dur);
      a.step(k);
      if (k >= 1) {
        this.anims.splice(i, 1);
        if (a.done) a.done();
      }
    }
    const now = platform.now();
    for (const L of this.layers) {
      if (!L.visible) continue;
      if (L.tick) L.tick(dt, now);
      for (const sc of Object.values(L.scrollers)) {
        if (!(Math.abs(sc.v) > FLICK_MIN)) continue;
        const next = clamp(sc.offset + sc.v * dt, 0, sc.max);
        sc.v = next === sc.offset ? 0 : sc.v * Math.exp(-4 * dt);
        sc.offset = next;
        L.invalidate();
      }
    }
    for (const L of this.layers) if (L.visible && L.dirty && L.paint) L.repaint();
  }
}

/** 弹一下的缓动：先超过 1 再回到 1（弹窗出场用） */
export const popEase = (k) => 1 + 2.70158 * Math.pow(k - 1, 3) + 1.70158 * Math.pow(k - 1, 2);

/** 0 → 1 的平滑过渡 */
export const easeOut = (k) => 1 - Math.pow(1 - k, 3);
