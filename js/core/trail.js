// =============================================================
// trail.js —— 雪橇滑痕（纯逻辑，不依赖 Three.js）
// 滑盆压过的雪会留下一道压痕，落在身后 TRAIL.freeze 米开外冻硬，压上去比松雪滑一点（config.SURFACES.trail）：
//   · 同一局里绕回来压到自己的滑痕（比如冲上 U 形弯的外壁又滑下来）；
//   · 下一局再来，上一局留下的整条滑痕还在。只留最近一局的。
// 查询按“整数米”索引：每一米只记滑痕最左 / 最右到了哪里，查一次是 O(1)，物理每步调用也不分配内存。
// =============================================================
import { TRAIL } from './config.js';

/** 一条滑痕的索引：lo[m] / hi[m] = 第 m 米这一段里滑痕横向最左 / 最右的位置 */
export class TrailIndex {
  /** @param {number} maxMeters 最多记住多少米 */
  constructor(maxMeters = TRAIL.maxMeters) {
    this.maxMeters = maxMeters;
    this.lo = new Float32Array(maxMeters + 2).fill(Infinity);
    this.hi = new Float32Array(maxMeters + 2).fill(-Infinity);
    this.furthest = -1; // 最远滑到过哪一米（没有滑痕时为 -1）
  }

  /** 记一笔：滑痕经过 (s, d) */
  mark(s, d) {
    const m = Math.floor(s);
    if (m < 0 || m > this.maxMeters) return;
    if (d < this.lo[m]) this.lo[m] = d;
    if (d > this.hi[m]) this.hi[m] = d;
    if (m > this.furthest) this.furthest = m;
  }

  /** 第 m 米有没有滑痕 */
  has(m) {
    return m >= 0 && m <= this.maxMeters && this.lo[m] <= this.hi[m]; // 没记过的米：lo = +∞、hi = −∞
  }

  /**
   * (s, d) 是否压在这条滑痕上
   * @param {number} before 只算比它小的那几米的滑痕（Infinity = 全算；同一局里传 run.s − freeze，刚压过的不算冻上）
   * @param {number} width 滑痕左右各放宽多少米
   * @returns {boolean}
   */
  on(s, d, before = Infinity, width = TRAIL.width) {
    const m = Math.floor(s);
    if (m < 0 || m >= before || m > this.maxMeters) return false;
    return this.lo[m] <= this.hi[m] && d >= this.lo[m] - width && d <= this.hi[m] + width;
  }
}

/** 保存着的滑痕：this.cur 是这一局的，this.old 是上一局留下的（已经冻硬） */
export class SledTrails {
  /** @param {number} maxMeters 最多记住多少米 */
  constructor(maxMeters = TRAIL.maxMeters) {
    this.maxMeters = maxMeters;
    this.cur = new TrailIndex(maxMeters);
    this.old = null;
  }

  /** 滑行途中贴地时每一步调用：把压过的地方记下来 */
  mark(s, d) {
    this.cur.mark(s, d);
  }

  /** 这一局自己压过的滑痕，在 (s, d) 这里冻上了没有（只算落在身后的） */
  frozenVisited(runS, d) {
    return this.cur.on(runS, d, runS - TRAIL.freeze);
  }

  /** 上一局留下的滑痕在 (s, d) 这里有没有 */
  frozenOld(s, d) {
    return !!this.old && this.old.on(s, d);
  }

  /** (s, d) 处是不是冻住的滑痕（自己留下的或上一局留下的） */
  frozen(runS, d) {
    return this.frozenOld(runS, d) || this.frozenVisited(runS, d);
  }

  /** 新开一局：这一局的滑痕留下来冻硬，替掉更早的那一条 */
  rotate() {
    if (this.cur.furthest >= 0) this.old = this.cur;
    this.cur = new TrailIndex(this.maxMeters);
  }

  /** 换一座山：清空 */
  clear() {
    this.old = null;
    this.cur = new TrailIndex(this.maxMeters);
  }
}
