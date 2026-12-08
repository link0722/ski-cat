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

    // —— 逐段积分出中心线 ——
    let x = 0, z = 0, y = 0, h = 0, i = 0;
    let prevW = pieces[0].width;
    for (const p of pieces) {
      const steps = Math.round(p.len / STEP);
      const turnPerStep = ((p.turn || 0) * Math.PI) / 180 / steps;
      for (let k = 0; k < steps; k++) {
        const t = (k + 0.5) / steps;
        this.cx[i] = x;
        this.cz[i] = z;
        this.cy[i] = y;
        this.hd[i] = h;
        // 宽度从上一段平滑过渡到本段（用 smoothstep 避免突变）
        const ws = t * t * (3 - 2 * t);
        this.wd[i] = prevW + (p.width - prevW) * Math.min(1, ws * 1.6);
        this.sl[i] = p.slope;
        this.edge[i] = p.edge === 'cliff' ? EDGE_CLIFF : EDGE_FENCE;
        this.gap[i] = p.gap ? 1 : 0;
        // 向前走一步
        h += turnPerStep;
        x += Math.sin(h) * STEP;
        z -= Math.cos(h) * STEP;
        y -= p.slope * STEP;
        i++;
      }
      prevW = p.width;
    }
    // 末尾补齐，防止越界
    for (; i < n; i++) {
      this.cx[i] = x;
      this.cz[i] = z;
      this.cy[i] = y;
      this.hd[i] = h;
      this.wd[i] = prevW;
      this.sl[i] = 0;
      this.edge[i] = EDGE_FENCE;
      this.gap[i] = 0;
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

  /** 取 s 处坡度 */
  slopeAt(s) {
    return this.sl[this._idx(s)[0]];
  }

  /** 取 s 处中心线高度 */
  heightAt(s) {
    const [i, t] = this._idx(s);
    return this.cy[i] + (this.cy[i + 1] - this.cy[i]) * t;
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

  /** s 处是否是冰谷（没有地面） */
  isGap(s) {
    return this.gap[this._idx(s)[0]] === 1;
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
    const cy = this.cy[i] + (this.cy[i + 1] - this.cy[i]) * t;
    const hd = this.hd[i] + (this.hd[i + 1] - this.hd[i]) * t;
    out.x = cx + Math.cos(hd) * d;
    out.z = cz + Math.sin(hd) * d;
    out.y = cy + h;
    return out;
  }
}
