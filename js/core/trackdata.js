// =============================================================
// trackdata.js —— 赛道的“纯数据”部分（不依赖 Three.js）
// 把生成器给出的分段描述（长度/转弯/坡度/宽度）按 1 米采样，供物理和绘制共用。
// 山是无限的：采样数组随里程往前增长，靠近末端的一小段每次都会用完整的窗口重算，
// 所以任意时刻查到的曲线都和“一次生成到底”完全一致（tools/check-terrain.mjs 会验证）。
//
// 坐标约定（右手系，y 轴向上）：
//   - 沿赛道距离 s：从起点开始，单位米
//   - 横向偏移 d：赛道中心线为 0，向右为正
//   - heading θ：前进方向 = (sinθ, 0, -cosθ)，右方向 = (cosθ, 0, sinθ)
//   - 赛道一路向 -z 方向延伸，并随坡度向下
//   - 坡度：正 = 下坡（高度随里程下降），负 = 上坡
// =============================================================
import { PHYS } from './config.js';
import { CHUNK_LEN } from './levels.js';

/** 采样间隔（米） */
export const STEP = 1;
/** 末端留白：越靠近代数末尾，平滑窗口越不完整，这一段先不对外开放查询 */
const EDGE = 10;
/** 每次至少比调用方要查的位置多准备这么远 */
const LOOKAHEAD = 48;
/** 重新平滑时往回覆盖的距离（要盖住所有窗口半径） */
const REDO = 16;

/** 根据无限雪山创建赛道采样
 * @param {import('./levels.js').Mountain} mountain
 * @returns {TrackData}
 */
export function buildTrackData(mountain) {
  return new TrackData(mountain);
}

export class TrackData {
  /** @param {import('./levels.js').Mountain} mountain 雪山生成器 */
  constructor(mountain) {
    this.mountain = mountain;
    this.length = 0; // 可查询的里程（米）
    this.count = 0; // 已写入的采样点数（可能比 length 多出一小段）
    this.maxIdx = 0;
    this.cap = 0;
    this.cx = null; // 中心线 x
    this.cz = null; // 中心线 z
    this.cy = null; // 中心线高度 y
    this.hd = null; // 朝向 heading
    this.wd = null; // 赛道宽度（全宽）
    this.sl = null; // 坡度（正=下坡）
    this.curvH = null; // 水平曲率 dθ/ds（正=向右弯）
    this.hop = null; // 只在具备安全落地区的坡顶允许惯性腾空
    this._rawSl = null; // 平滑前的坡度
    this._rawCurv = null;
    this.hasCamber = false;

    // 生成进度：几何只取决于已经生成出来的分段，随时可以继续往后接
    this._piece = 0;
    this._boundary = 0;
    this._x = 0;
    this._z = 0;
    this._heading = 0;
    this._bankCur = 0;

    // 复用查询输出对象，避免 120Hz 物理步进高频分配
    this._contact = { h: 0 };

    this.reserve(2048);
    this.grow(700);
  }

  /** 确保采样数组至少能装下 n 个点（容量翻倍增长） */
  reserve(n) {
    if (n <= this.cap) return;
    let cap = Math.max(this.cap, 1024);
    while (cap < n) cap *= 2;
    const grow = (old, Type) => {
      const arr = new Type(cap);
      if (old) arr.set(old.subarray(0, this.count));
      return arr;
    };
    this.cx = grow(this.cx, Float32Array);
    this.cz = grow(this.cz, Float32Array);
    this.cy = grow(this.cy, Float32Array);
    this.hd = grow(this.hd, Float32Array);
    this.wd = grow(this.wd, Float32Array);
    this.sl = grow(this.sl, Float32Array);
    this.curvH = grow(this.curvH, Float32Array);
    this.hop = grow(this.hop, Uint8Array);
    this._rawSl = grow(this._rawSl, Float32Array);
    this._rawCurv = grow(this._rawCurv, Float32Array);
    this.cap = cap;
  }

  /** 保证 s 之前的里程都已经可以查询（已经很远就不做任何事，物理每步都会调） */
  ensure(s) {
    const target = Math.ceil(s) + LOOKAHEAD;
    if (target <= this.length) return;
    this.grow(target);
  }

  /**
   * 把生成器往后接，并采样到 target 米
   * @param {number} target
   */
  grow(target) {
    const mountain = this.mountain;
    mountain.extend(target + EDGE + LOOKAHEAD);
    this.reserve(mountain.s + 8);
    const pieces = mountain.pieces;
    let i = this.count;
    for (; this._piece < pieces.length; this._piece++) {
      const p = pieces[this._piece];
      // 对累计里程取整，避免几十个分段各自四舍五入导致坡顶、奖励与模型逐渐错位。
      this._boundary += p.len;
      const steps = Math.round(this._boundary / STEP) - i;
      if (!steps) continue;
      const turnPerStep = ((p.turn || 0) * Math.PI) / 180 / steps;
      const wave = p.wave;
      const hopVal = p.hop ? 1 : 0;
      let prevW = i > 0 ? this.wd[i - 1] : p.width;
      for (let k = 0; k < steps; k++) {
        const t = (k + 0.5) / steps;
        this.cx[i] = this._x;
        this.cz[i] = this._z;
        this.hd[i] = this._heading;
        // 宽度从上一段平滑过渡到本段（用 smoothstep 避免突变）
        const ws = t * t * (3 - 2 * t);
        this.wd[i] = prevW + (p.width - prevW) * (ws * 1.6 > 1 ? 1 : ws * 1.6);
        // 坡度：基础坡度 + 波浪起伏（wave 让路面有上有下）
        let sl = p.slope;
        if (wave) sl += wave.amp * Math.sin((2 * Math.PI * k * STEP) / wave.period + (wave.phase || 0));
        this._rawSl[i] = sl;
        this.hop[i] = hopVal;
        // 向前走一步
        this._heading += turnPerStep;
        this._x += Math.sin(this._heading) * STEP;
        this._z -= Math.cos(this._heading) * STEP;
        i++;
      }
      prevW = p.width;
    }
    if (i < 3) return;
    const smooth = this.sl, raw = this._rawSl, hop = this.hop, curv = this.curvH, rawCurv = this._rawCurv, hd = this.hd;

    // —— 第二遍：坡度平滑（滑动平均）。出坡唇用窄窗口保留曲率，长坡谷底用宽窗口避免生硬折角 ——
    const lo = Math.max(0, this.length - REDO);
    for (let j = lo; j < i; j++) {
      const radius = hop[j] ? 2 : 4;
      const a = j - radius < 0 ? 0 : j - radius;
      const b = j + radius >= i ? i - 1 : j + radius;
      let sum = 0;
      for (let q = a; q <= b; q++) sum += raw[q];
      smooth[j] = sum / (b - a + 1);
    }
    for (let j = Math.max(1, lo - 2); j < i - 1; j++) rawCurv[j] = (hd[j + 1] - hd[j - 1]) / (2 * STEP);

    // 水平曲率平滑（窗口 ±5m），用于弯道离心力与温和弯道内倾
    for (let j = Math.max(0, this.length - REDO); j < i; j++) {
      const a = j - 5 < 1 ? 1 : j - 5;
      const b = j + 5 >= i - 1 ? i - 2 : j + 5;
      let sum = 0;
      for (let q = a; q <= b; q++) sum += rawCurv[q];
      const c = sum / Math.max(1, b - a + 1);
      curv[j] = c;
      if (Math.abs(c) > 0.002) this.hasCamber = true;
    }

    // —— 第三遍：按平滑后的坡度积分出高度。锚点取上一轮已定稿的位置，接缝处不会跳 ——
    for (let j = Math.max(1, lo); j < i; j++) this.cy[j] = this.cy[j - 1] - STEP * (smooth[j - 1] + smooth[j]) * 0.5;
    if (lo === 0) this.cy[0] = 0;

    this.count = i;
    this.length = Math.max(this.length, Math.min(i - EDGE, mountain.s));
    this.maxIdx = Math.max(0, this.length - 1.001);
  }

  /** 有没有半管碗池（碗壁会参与脚下高度与纵向坡度） */
  get hasBanks() {
    return this.mountain.halves.length > 0;
  }

  /** 取 s 处赛道宽度（全宽，零分配） */
  widthAt(s) {
    const f = s <= 0 ? 0 : s >= this.maxIdx ? this.maxIdx : s;
    const i = f | 0;
    return this.wd[i] + (this.wd[i + 1] - this.wd[i]) * (f - i);
  }

  /** 取 s 处坡度（正 = 下坡，负 = 上坡，线性插值保证连续，零分配） */
  slopeAt(s) {
    const f = s <= 0 ? 0 : s >= this.maxIdx ? this.maxIdx : s;
    const i = f | 0;
    return this.sl[i] + (this.sl[i + 1] - this.sl[i]) * (f - i);
  }

  /**
   * 取 s 处路面的竖向弯曲程度（坡度对距离的变化率）
   * 正值 = 坡顶（路面向下弯，速度快时会腾空），负值 = 坡底
   */
  curvAt(s) {
    return (this.slopeAt(s + 1) - this.slopeAt(s - 1)) * 0.5;
  }

  /** 取 s 处水平曲率 dθ/ds（正 = 右转，负 = 左转） */
  curvHAt(s) {
    const f = s <= 0 ? 0 : s >= this.maxIdx ? this.maxIdx : s;
    const i = f | 0;
    return this.curvH[i] + (this.curvH[i + 1] - this.curvH[i]) * (f - i);
  }

  /** 取 s 处中心线高度（零分配） */
  heightAt(s) {
    const f = s <= 0 ? 0 : s >= this.maxIdx ? this.maxIdx : s;
    const i = f | 0;
    const t = f - i;
    return this.cy[i] - STEP * t * (this.sl[i] + (this.sl[i + 1] - this.sl[i]) * t * 0.5);
  }

  /** 取 s 处朝向（零分配） */
  headingAt(s) {
    const f = s <= 0 ? 0 : s >= this.maxIdx ? this.maxIdx : s;
    const i = f | 0;
    return this.hd[i] + (this.hd[i + 1] - this.hd[i]) * (f - i);
  }

  /** s 处是否允许冲坡顶腾空 */
  canHop(s) {
    const f = s <= 0 ? 0 : s >= this.maxIdx ? this.maxIdx : s;
    return this.hop[f | 0] === 1;
  }

  /**
   * 弯道外侧自然抬高（真实滑雪场碗面内倾）：
   * 右弯（curvH > 0）时左侧（d < 0）为外侧；左弯（curvH < 0）时右侧（d > 0）为外侧。
   * 起点段内平滑衰减为 0，保证起跑区平整。
   */
  camberAt(distance, offset) {
    if (!this.hasCamber || distance < 22) return 0;
    const curv = this.curvHAt(distance);
    // 外侧方向：-curv * offset > 0 表示处于弯道外侧
    const outer = -curv * offset;
    if (outer <= 0.002) return 0;
    const half = this.widthAt(distance) * 0.5;
    const u = Math.min(1, Math.abs(offset) / Math.max(1, half));
    return Math.min(PHYS.camberMax, Math.abs(curv) * 48) * u * u * Math.min(1, (distance - 22) / 12);
  }

  /** 半管的两翼随横向距离抬高 + 弯道外侧自然内倾，前后各留一段渐变。 */
  bankAt(distance, offset) {
    const halves = this.mountain.halves;
    if (halves.length) {
      let i = this._bankCur;
      while (i < halves.length && halves[i].s1 < distance) i++;
      // 兼容 (s - 0.5) 这类略往回的查询
      if (i > 0 && halves[i - 1].s1 >= distance) i--;
      this._bankCur = i;
      const part = halves[i];
      if (part && distance >= part.s0) {
        const blend = Math.min(1, (distance - part.s0) / 14, (part.s1 - distance) / 14);
        const u = Math.min(1, (2 * Math.abs(offset)) / this.widthAt(distance));
        return 3.6 * blend * u * u;
      }
    }
    return this.camberAt(distance, offset);
  }

  /** 查询跳台表面的相对高度（与物理起跳及视觉跳台共享同一斜坡） */
  rampHeightAt(distance, offset) {
    const ramps = this.mountain.ramps;
    let lo = 0, hi = ramps.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (ramps[mid].s < distance - 10) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < ramps.length; i++) {
      const r = ramps[i];
      if (r.s > distance) break;
      if (distance <= r.s + r.len && Math.abs(offset - r.d) <= r.w * 0.5 + 0.3) {
        return PHYS.rampHeight * ((distance - r.s) / r.len);
      }
    }
    return 0;
  }

  /** 脚下雪面的相对高度：基础为 0，碗壁/内倾处抬高，跳台上再叠一层 */
  groundAt(distance, offset) {
    return this.bankAt(distance, offset) + this.rampHeightAt(distance, offset);
  }

  /** 把基础坡度与碗壁/内倾的纵向坡度相加。 */
  surfaceSlopeAt(distance, offset) {
    const base = this.slopeAt(distance);
    if (!this.hasBanks && !this.hasCamber) return base;
    const rel = (d) => {
      const half = this.widthAt(d) * 0.5;
      const off = offset < -half ? -half : offset > half ? half : offset;
      return this.bankAt(d, off);
    };
    return base + rel(distance - 0.5) - rel(distance + 0.5);
  }

  /** 扫过前后两帧的相对高度：从上方穿过雪面时落地（支持复用 out）。 */
  landingAt(previous, current, out = this._contact) {
    const bank = this.bankAt(current.s, current.d);
    if (current.h <= bank) {
      out.h = bank;
      return out;
    }
    return null;
  }

  /**
   * 赛道坐标 → 世界坐标（零分配）
   * @param {number} s 沿赛道距离
   * @param {number} d 横向偏移
   * @param {number} h 离地高度
   * @param {{x:number,y:number,z:number}} out 输出对象（可传 THREE.Vector3）
   */
  toWorld(s, d, h, out) {
    const f = s <= 0 ? 0 : s >= this.maxIdx ? this.maxIdx : s;
    const i = f | 0;
    const t = f - i;
    const cx = this.cx[i] + (this.cx[i + 1] - this.cx[i]) * t;
    const cz = this.cz[i] + (this.cz[i + 1] - this.cz[i]) * t;
    const cy = this.cy[i] - STEP * t * (this.sl[i] + (this.sl[i + 1] - this.sl[i]) * t * 0.5);
    const hd = this.hd[i] + (this.hd[i + 1] - this.hd[i]) * t;
    out.x = cx + Math.cos(hd) * d;
    out.z = cz + Math.sin(hd) * d;
    out.y = cy + h;
    return out;
  }
}
