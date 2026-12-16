// =============================================================
// trackdata.js —— 赛道的“纯数据”部分（不依赖 Three.js）
// 把关卡里的分段描述（长度/转弯/坡度/宽度/边缘）按 1 米采样，
// 供物理计算和绘制共同使用。
//
// 坐标约定（右手系，y 轴向上）：
//   - 沿赛道距离 s：从起点开始，单位米
//   - 横向偏移 d：赛道中心线为 0，向右为正
//   - heading θ：前进方向 = (sinθ, 0, -cosθ)，右方向 = (cosθ, 0, sinθ)
//   - 赛道一路向 -z 方向延伸，并随坡度向下
// =============================================================
import { PHYS } from './config.js';

/** 采样间隔（米） */
export const STEP = 1;

/** 边缘类型常量 */
export const EDGE_FENCE = 0; // 雪堆护栏：会被挡住
export const EDGE_CLIFF = 1; // 悬崖：冲出去会掉下去

/** 顶面相对雪道中心线的高度，生成奖励、物理碰撞与建筑网格必须使用相同的坡面。 */
export function deckHeight(deck, distance, offset) {
  const progress = deck.rise ? Math.min(1, Math.max(0, (distance - deck.s0) / deck.rise)) : 1;
  const ridge = deck.type === 'roof' ? Math.max(0, 1 - 2 * Math.abs(offset - deck.d) / deck.w) * 0.85 : 0;
  return (deck.h + ridge) * progress;
}

/**
 * 根据关卡数据构建赛道采样
 * @param {object} level 关卡数据（由 levels.js 生成）
 * @returns {TrackData}
 */
export function buildTrackData(level) {
  return new TrackData(level);
}

export class TrackData {
  /** @param {object} level 关卡数据 */
  constructor(level) {
    this.level = level;
    this.structures = (level.structures || []).slice().sort((a, b) => a.s0 - b.s0);
    this.ramps = (level.ramps || []).slice().sort((a, b) => a.s - b.s);
    this.decks = new Map(this.structures.map((deck) => [deck.id, deck]));
    this.banks = (level.sections || []).filter((part) => part.type === 'halfPipe');
    this.hasBanks = this.banks.length > 0;
    const pieces = level.pieces;
    const total = pieces.reduce((a, p) => a + p.len, 0);
    const n = Math.ceil(total / STEP) + 2; // 采样点数量
    this.length = total;
    this.n = n;
    this.maxIdx = n - 1.001;
    this.cx = new Float32Array(n); // 中心线 x
    this.cz = new Float32Array(n); // 中心线 z
    this.cy = new Float32Array(n); // 中心线高度 y
    this.hd = new Float32Array(n); // 朝向 heading
    this.wd = new Float32Array(n); // 赛道宽度（全宽）
    this.sl = new Float32Array(n); // 坡度（正=下坡）
    this.curvH = new Float32Array(n); // 水平曲率 dθ/ds（正=向右弯）
    this.edge = new Uint8Array(n); // 边缘类型
    this.gap = new Uint8Array(n); // 1=此处是悬空的冰谷
    this.hop = new Uint8Array(n); // 只在具备安全落地区的坡顶开放惯性起跳
    this.hasCamber = false;

    // 复用查询输出对象，避免 120Hz 物理步进高频分配
    this._contact = { id: null, h: 0 };

    // —— 第一遍：逐段积分出中心线的水平位置，并记录每个采样点的原始坡度 ——
    let x = 0, z = 0, h = 0, i = 0;
    let prevW = pieces[0].width;
    let boundary = 0;
    for (let pi = 0; pi < pieces.length; pi++) {
      const p = pieces[pi];
      // 对累计里程取整，避免几十个分段各自四舍五入导致坡顶、奖励与模型逐渐错位。
      boundary += p.len;
      const steps = Math.round(boundary / STEP) - i;
      if (!steps) continue;
      const turnPerStep = ((p.turn || 0) * Math.PI) / 180 / steps;
      const wave = p.wave;
      const edgeVal = p.edge === 'cliff' ? EDGE_CLIFF : EDGE_FENCE;
      const gapVal = p.gap ? 1 : 0;
      const hopVal = p.hop || wave?.hop ? 1 : 0;
      for (let k = 0; k < steps; k++) {
        const t = (k + 0.5) / steps;
        this.cx[i] = x;
        this.cz[i] = z;
        this.hd[i] = h;
        // 宽度从上一段平滑过渡到本段（用 smoothstep 避免突变）
        const ws = t * t * (3 - 2 * t);
        this.wd[i] = prevW + (p.width - prevW) * (ws * 1.6 > 1 ? 1 : ws * 1.6);
        // 坡度：基础坡度 + 波浪起伏（wave 让路面有上有下）
        let sl = p.slope;
        if (wave) {
          sl += wave.amp * Math.sin((2 * Math.PI * k * STEP) / wave.period + (wave.phase || 0));
          if (wave.amp2) sl += wave.amp2 * Math.sin((2 * Math.PI * k * STEP) / wave.period2 + (wave.phase2 || 0));
        }
        this.sl[i] = sl;
        this.edge[i] = edgeVal;
        this.gap[i] = gapVal;
        this.hop[i] = hopVal;
        // 向前走一步
        h += turnPerStep;
        x += Math.sin(h) * STEP;
        z -= Math.cos(h) * STEP;
        i++;
      }
      prevW = p.width;
    }
    // 末尾补齐，防止越界
    for (; i < n; i++) {
      this.cx[i] = x;
      this.cz[i] = z;
      this.hd[i] = h;
      this.wd[i] = prevW;
      this.sl[i] = 0;
      this.edge[i] = EDGE_FENCE;
      this.gap[i] = 0;
    }

    // —— 第二遍：坡度平滑（滑动平均）+ 水平曲率计算 ——
    const raw = Float32Array.from(this.sl);
    for (let j = 0; j < n; j++) {
      // 出坡唇保留足够曲率；长陡坡的谷底仍用宽窗口，避免生硬折角。
      const radius = this.hop[j] ? 2 : 4;
      let sum = 0, cnt = 0;
      const lo = j - radius < 0 ? 0 : j - radius;
      const hi = j + radius >= n ? n - 1 : j + radius;
      for (let q = lo; q <= hi; q++) {
        sum += raw[q];
        cnt++;
      }
      this.sl[j] = sum / cnt;
    }

    // 水平曲率平滑（窗口 ±5m），用于弯道离心力与温和弯道内倾
    const rawCurv = new Float32Array(n);
    for (let j = 1; j < n - 1; j++) {
      rawCurv[j] = (this.hd[j + 1] - this.hd[j - 1]) / (2 * STEP);
    }
    for (let j = 0; j < n; j++) {
      const lo = j - 5 < 0 ? 0 : j - 5;
      const hi = j + 5 >= n ? n - 1 : j + 5;
      let sum = 0;
      for (let q = lo; q <= hi; q++) sum += rawCurv[q];
      const c = sum / (hi - lo + 1);
      this.curvH[j] = c;
      if (Math.abs(c) > 0.002) this.hasCamber = true;
    }

    // —— 第三遍：按平滑后的坡度积分出高度 ——
    let y = 0;
    for (let j = 0; j < n; j++) {
      this.cy[j] = y;
      // 与 slopeAt 的线性插值使用同一条曲线，否则离地后第一帧就可能重新穿入地面。
      if (j + 1 < n) y -= (this.sl[j] + this.sl[j + 1]) * STEP * 0.5;
    }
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

  /** s 处是否是悬崖边缘 */
  isCliffEdge(s) {
    const f = s <= 0 ? 0 : s >= this.maxIdx ? this.maxIdx : s;
    return this.edge[f | 0] === EDGE_CLIFF;
  }

  /** s 处是否允许冲坡顶腾空 */
  canHop(s) {
    const f = s <= 0 ? 0 : s >= this.maxIdx ? this.maxIdx : s;
    return this.hop[f | 0] === 1;
  }

  /** s 处是否是冰谷（没有地面） */
  isGap(s) {
    const f = s <= 0 ? 0 : s >= this.maxIdx ? this.maxIdx : s;
    return this.gap[f | 0] === 1;
  }

  /**
   * 弯道外侧自然抬高（真实滑雪场碗面内倾）：
   * 右弯（curvH > 0）时左侧（d < 0）为外侧；左弯（curvH < 0）时右侧（d > 0）为外侧。
   * 起点段、冰谷及建筑覆盖区间内平滑衰减为 0，确保起跑区和桥面平整。
   */
  camberAt(distance, offset) {
    if (!this.hasCamber || distance < 22 || distance > (this.level.finishS || this.length) - 14) return 0;
    if (this.isGap(distance)) return 0;
    const curv = this.curvHAt(distance);
    // 外侧方向：-curv * offset > 0 表示处于弯道外侧
    const outer = -curv * offset;
    if (outer <= 0.002) return 0;
    const half = this.widthAt(distance) * 0.5;
    const u = Math.min(1, Math.abs(offset) / Math.max(1, half));
    // 避开建筑物下方/附近，避免与屋墙或桥墩交错
    const structures = this.structures;
    for (let i = 0; i < structures.length; i++) {
      const deck = structures[i];
      if (deck.s0 > distance + 8) break;
      if (distance >= deck.s0 - 8 && distance <= deck.s1 + 8) return 0;
    }
    const edgeFade = Math.min(1, (distance - 22) / 12, ((this.level.finishS || this.length) - 14 - distance) / 12);
    return Math.min(PHYS.camberMax, Math.abs(curv) * 48) * u * u * edgeFade;
  }

  /** 半管的两翼随横向距离抬高 + 弯道外侧自然内倾，前后各留一段渐变。 */
  bankAt(distance, offset) {
    if (this.hasBanks) {
      const banks = this.banks;
      for (let i = 0; i < banks.length; i++) {
        const part = banks[i];
        if (distance < part.s0 || distance > part.s1) continue;
        const blend = Math.min(1, (distance - part.s0) / 14, (part.s1 - distance) / 14);
        const u = Math.min(1, 2 * Math.abs(offset) / this.widthAt(distance));
        return 3.6 * blend * u * u;
      }
    }
    return this.camberAt(distance, offset);
  }

  /** 查询跳台表面的相对高度（与物理起跳及视觉跳台共享同一斜坡） */
  rampHeightAt(distance, offset) {
    const ramps = this.ramps;
    for (let i = 0; i < ramps.length; i++) {
      const r = ramps[i];
      if (r.s > distance) break;
      if (distance <= r.s + r.len && Math.abs(offset - r.d) <= r.w * 0.5 + 0.3) {
        const t = (distance - r.s) / r.len;
        return PHYS.rampHeight * t;
      }
    }
    return 0;
  }

  /** 返回相对高度；这里不重复计算建筑轮廓。 */
  deckHeight(deck, distance, offset) {
    return deckHeight(deck, distance, offset);
  }

  /** 查询当前位置覆盖的建筑。生成器保证高架截面不相交。 */
  deckAt(distance, offset) {
    const structures = this.structures;
    for (let i = 0; i < structures.length; i++) {
      const deck = structures[i];
      if (deck.s0 > distance) break;
      if (distance <= deck.s1 && Math.abs(offset - deck.d) <= deck.w * 0.5) return deck;
    }
    return null;
  }

  /** 屋体和引坡是实体；桥面、涵洞与悬浮平台下方留有通道。 */
  solidAt(deck, distance) {
    return deck.type === 'roof' || distance < deck.s0 + deck.rise;
  }

  /** 查询某条滑行面相对中心线的高度；地面层用 null 标记。 */
  surfaceHeight(distance, offset, surfaceId) {
    if (surfaceId != null) {
      const deck = this.decks.get(surfaceId);
      if (deck) return deckHeight(deck, distance, offset);
    }
    return this.bankAt(distance, offset);
  }

  /** 按从低到高列出可接触的面；高度与 run.h 一样相对当地中心线。 */
  surfacesAt(distance, offset) {
    const deck = this.deckAt(distance, offset);
    const result = [];
    if (!this.isGap(distance) && !(deck && this.solidAt(deck, distance))) {
      result.push({ id: null, h: this.bankAt(distance, offset) });
    }
    if (deck) result.push({ id: deck.id, h: deckHeight(deck, distance, offset) });
    return result;
  }

  /** 只选择脚下最高的一层，不把桥下角色吸上桥（支持传 out 复用避免分配）。 */
  groundAt(distance, offset, height, out = null) {
    const deck = this.deckAt(distance, offset);
    if (deck) {
      const top = deckHeight(deck, distance, offset);
      if (top <= height + 0.001) {
        if (out) {
          out.id = deck.id;
          out.h = top;
          return out;
        }
        return { id: deck.id, h: top };
      }
      if (this.solidAt(deck, distance)) return null;
    }
    if (!this.isGap(distance)) {
      const b = this.bankAt(distance, offset);
      if (b <= height + 0.001) {
        if (out) {
          out.id = null;
          out.h = b;
          return out;
        }
        return { id: null, h: b };
      }
    }
    return null;
  }

  /** 查询头顶结构的底面，供上升碰撞和跟随镜头共同使用。 */
  ceilingAt(distance, offset, height) {
    const deck = this.deckAt(distance, offset);
    if (!deck || deck.h < 0.12 || this.solidAt(deck, distance)) return Infinity;
    const top = deckHeight(deck, distance, offset);
    return height < top ? top - 0.4 : Infinity;
  }

  /** 把基础坡度与局部屋顶/半管的纵向坡度相加。 */
  surfaceSlopeAt(distance, offset, surfaceId) {
    const base = this.slopeAt(distance);
    if (surfaceId == null && !this.hasBanks && !this.hasCamber) return base;
    return base + this.surfaceHeight(distance - 0.5, offset, surfaceId) - this.surfaceHeight(distance + 0.5, offset, surfaceId);
  }

  /** 扫过前后两帧的相对高度，只在从表面上方穿过时落地，先检测上层（支持复用 out）。 */
  landingAt(previous, current, out = this._contact) {
    const deck = this.deckAt(current.s, current.d);
    if (deck) {
      const top = deckHeight(deck, current.s, current.d);
      if (current.h <= top && previous.h >= deckHeight(deck, previous.s, previous.d) - 0.001) {
        out.id = deck.id;
        out.h = top;
        return out;
      }
      if (this.solidAt(deck, current.s)) return null;
    }
    const bank = this.bankAt(current.s, current.d);
    if (current.h <= bank && !this.isGap(current.s)) {
      out.id = null;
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
