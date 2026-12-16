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
    this.structures = level.structures || [];
    this.decks = new Map(this.structures.map((deck) => [deck.id, deck]));
    this.banks = (level.sections || []).filter((part) => part.type === 'halfPipe');
    const pieces = level.pieces;
    const total = pieces.reduce((a, p) => a + p.len, 0);
    const n = Math.ceil(total / STEP) + 2; // 采样点数量
    this.length = total;
    this.n = n;
    this.cx = new Float32Array(n); // 中心线 x
    this.cz = new Float32Array(n); // 中心线 z
    this.cy = new Float32Array(n); // 中心线高度 y
    this.hd = new Float32Array(n); // 朝向 heading
    this.wd = new Float32Array(n); // 赛道宽度（全宽）
    this.sl = new Float32Array(n); // 坡度（正=下坡）
    this.edge = new Uint8Array(n); // 边缘类型
    this.gap = new Uint8Array(n); // 1=此处是悬空的冰谷
    this.hop = new Uint8Array(n); // 只在具备安全落地区的坡顶开放惯性起跳

    // —— 第一遍：逐段积分出中心线的水平位置，并记录每个采样点的原始坡度 ——
    let x = 0, z = 0, h = 0, i = 0;
    let prevW = pieces[0].width;
    let boundary = 0;
    for (const p of pieces) {
      // 对累计里程取整，避免几十个分段各自四舍五入导致坡顶、奖励与模型逐渐错位。
      boundary += p.len;
      const steps = Math.round(boundary / STEP) - i;
      if (!steps) continue;
      const turnPerStep = ((p.turn || 0) * Math.PI) / 180 / steps;
      for (let k = 0; k < steps; k++) {
        const t = (k + 0.5) / steps;
        this.cx[i] = x;
        this.cz[i] = z;
        this.hd[i] = h;
        // 宽度从上一段平滑过渡到本段（用 smoothstep 避免突变）
        const ws = t * t * (3 - 2 * t);
        this.wd[i] = prevW + (p.width - prevW) * Math.min(1, ws * 1.6);
        // 坡度：基础坡度 + 波浪起伏（wave 让路面有上有下）
        let sl = p.slope;
        if (p.wave) {
          sl += p.wave.amp * Math.sin((2 * Math.PI * k * STEP) / p.wave.period + (p.wave.phase || 0));
          // 叠一道长周期的大缓坡（amp2），路面除了近处的起伏，还有整座山那样的起落
          if (p.wave.amp2) sl += p.wave.amp2 * Math.sin((2 * Math.PI * k * STEP) / p.wave.period2 + (p.wave.phase2 || 0));
        }
        this.sl[i] = sl;
        this.edge[i] = p.edge === 'cliff' ? EDGE_CLIFF : EDGE_FENCE;
        this.gap[i] = p.gap ? 1 : 0;
        this.hop[i] = p.hop || p.wave?.hop ? 1 : 0;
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

    // —— 第二遍：坡度平滑（滑动平均），让分段交界处变成圆滑的过渡，
    //    否则坡度突变会在路面上形成“折角”，猫一冲过去就被弹飞 ——
    const raw = Float32Array.from(this.sl);
    for (let j = 0; j < n; j++) {
      // 出坡唇保留足够曲率；长陡坡的谷底仍用宽窗口，避免生硬折角。
      const radius = this.hop[j] ? 2 : 4;
      let sum = 0, cnt = 0;
      for (let q = j - radius; q <= j + radius; q++) {
        if (q < 0 || q >= n) continue;
        sum += raw[q];
        cnt++;
      }
      this.sl[j] = sum / cnt;
    }

    // —— 第三遍：按平滑后的坡度积分出高度 ——
    let y = 0;
    for (let j = 0; j < n; j++) {
      this.cy[j] = y;
      // 与 slopeAt 的线性插值使用同一条曲线，否则离地后第一帧就可能重新穿入地面。
      if (j + 1 < n) y -= (this.sl[j] + this.sl[j + 1]) * STEP / 2;
    }
  }

  /**
   * 把 s 换算成采样下标和插值系数
   * @param {number} s 沿赛道距离
   */
  _idx(s) {
    const f = Math.max(0, Math.min(this.n - 1.001, s / STEP));
    const i = Math.floor(f);
    return [i, f - i];
  }

  /** 取 s 处赛道宽度（全宽） */
  widthAt(s) {
    const [i, t] = this._idx(s);
    return this.wd[i] + (this.wd[i + 1] - this.wd[i]) * t;
  }

  /** 取 s 处坡度（正 = 下坡，负 = 上坡，线性插值保证连续） */
  slopeAt(s) {
    const [i, t] = this._idx(s);
    return this.sl[i] + (this.sl[i + 1] - this.sl[i]) * t;
  }

  /**
   * 取 s 处路面的弯曲程度（坡度对距离的变化率）
   * 正值 = 坡顶（路面向下弯，速度快时会腾空），负值 = 坡底
   */
  curvAt(s) {
    return (this.slopeAt(s + 1) - this.slopeAt(s - 1)) / 2;
  }

  /** 取 s 处中心线高度 */
  heightAt(s) {
    const [i, t] = this._idx(s);
    return this.cy[i] - STEP * t * (this.sl[i] + (this.sl[i + 1] - this.sl[i]) * t / 2);
  }

  /** 取 s 处朝向 */
  headingAt(s) {
    const [i, t] = this._idx(s);
    return this.hd[i] + (this.hd[i + 1] - this.hd[i]) * t;
  }

  /** s 处是否是悬崖边缘 */
  isCliffEdge(s) {
    return this.edge[this._idx(s)[0]] === EDGE_CLIFF;
  }

  /** s 处是否允许冲坡顶腾空 */
  canHop(s) {
    return this.hop[this._idx(s)[0]] === 1;
  }

  /** s 处是否是冰谷（没有地面） */
  isGap(s) {
    return this.gap[this._idx(s)[0]] === 1;
  }

  /** 半管的两翼随横向距离抬高，前后各留一段渐变，不在入口制造台阶。 */
  bankAt(distance, offset) {
    for (const part of this.banks) {
      if (distance < part.s0 || distance > part.s1) continue;
      const blend = Math.min(1, (distance - part.s0) / 14, (part.s1 - distance) / 14);
      return 3.6 * blend * Math.min(1, 2 * Math.abs(offset) / this.widthAt(distance)) ** 2;
    }
    return 0;
  }

  /** 返回相对高度；这里不重复计算建筑轮廓。 */
  deckHeight(deck, distance, offset) {
    return deckHeight(deck, distance, offset);
  }

  /** 查询当前位置覆盖的建筑。生成器保证高架截面不相交。 */
  deckAt(distance, offset) {
    for (const deck of this.structures) {
      if (distance >= deck.s0 && distance <= deck.s1 && Math.abs(offset - deck.d) <= deck.w / 2) return deck;
    }
    return null;
  }

  /** 屋体和引坡是实体；桥面、涵洞与悬浮平台下方留有通道。 */
  solidAt(deck, distance) {
    return deck.type === 'roof' || distance < deck.s0 + deck.rise;
  }

  /** 查询某条滑行面相对中心线的高度；地面层用 null 标记。 */
  surfaceHeight(distance, offset, surfaceId) {
    const deck = this.decks.get(surfaceId);
    return deck ? deckHeight(deck, distance, offset) : this.bankAt(distance, offset);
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

  /** 只选择脚下最高的一层，不把桥下角色吸上桥。 */
  groundAt(distance, offset, height) {
    const surfaces = this.surfacesAt(distance, offset);
    for (let index = surfaces.length - 1; index >= 0; index--) {
      if (surfaces[index].h <= height + 0.001) return surfaces[index];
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
    if (surfaceId == null && !this.banks.length) return base;
    return base + this.surfaceHeight(distance - 0.5, offset, surfaceId) - this.surfaceHeight(distance + 0.5, offset, surfaceId);
  }

  /** 扫过前后两帧的相对高度，只在从表面上方穿过时落地，先检测上层。 */
  landingAt(previous, current) {
    const deck = this.deckAt(current.s, current.d);
    if (deck) {
      const top = deckHeight(deck, current.s, current.d);
      if (current.h <= top && previous.h >= deckHeight(deck, previous.s, previous.d) - 0.001) {
        return { id: deck.id, h: top };
      }
      if (this.solidAt(deck, current.s)) return null;
    }
    const bank = this.bankAt(current.s, current.d);
    return current.h <= bank && !this.isGap(current.s) ? { id: null, h: bank } : null;
  }

  /**
   * 赛道坐标 → 世界坐标
   * @param {number} s 沿赛道距离
   * @param {number} d 横向偏移
   * @param {number} h 离地高度
   * @param {{x:number,y:number,z:number}} out 输出对象（可传 THREE.Vector3）
   */
  toWorld(s, d, h, out) {
    const [i, t] = this._idx(s);
    const cx = this.cx[i] + (this.cx[i + 1] - this.cx[i]) * t;
    const cz = this.cz[i] + (this.cz[i + 1] - this.cz[i]) * t;
    const cy = this.heightAt(s);
    const hd = this.hd[i] + (this.hd[i + 1] - this.hd[i]) * t;
    out.x = cx + Math.cos(hd) * d;
    out.z = cz + Math.sin(hd) * d;
    out.y = cy + h;
    return out;
  }
}
