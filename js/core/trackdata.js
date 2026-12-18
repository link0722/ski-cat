// =============================================================
// trackdata.js —— 赛道的“纯数据”部分（不依赖 Three.js）
// 把生成器给出的分段描述（长度/转弯/坡度/宽度）按 1 米采样，供物理和绘制共用。
// 山是无限的：采样数组随里程往前增长，靠近末端的一小段每次都会用完整的窗口重算，
// 所以任意时刻查到的曲线都和“一次生成到底”完全一致（tools/check-terrain.mjs 会验证）。
// 除了中心线，还按米记着：路面材质（新雪 / 冰 / 草地 …，见 config.SURFACES）和 U 形弯里 U 形槽的槽壁高度。
//
// 坐标约定（右手系，y 轴向上）：
//   - 沿赛道距离 s：从起点开始，单位米
//   - 横向偏移 d：赛道中心线为 0，向右为正
//   - heading θ：前进方向 = (sinθ, 0, -cosθ)，右方向 = (cosθ, 0, sinθ)
//   - 赛道一路向 -z 方向延伸，并随坡度向下
//   - 坡度：正 = 下坡（高度随里程下降），负 = 上坡
// =============================================================
import { PHYS, SURFACE_IDS, SURFACE_CODE } from './config.js';
import { CHUNK_LEN } from './levels.js';

/** 采样间隔（米） */
export const STEP = 1;
/** 末端留白：越靠近代数末尾，平滑窗口越不完整，这一段先不对外开放查询 */
const EDGE = 10;
/** 每次至少比调用方要查的位置多准备这么远 */
const LOOKAHEAD = 48;
/** 重新平滑时往回覆盖的距离（要盖住所有窗口半径） */
const REDO = 16;
/** U 形槽的槽壁在弯心前后各这么多米里从 0 升到全高 / 降回 0 */
export const TROUGH_BLEND = 14;
/** 中心线位置登记表的网格边长（米）：远山等大件装饰、两条路之间的“让位”都靠它找邻居 */
const ROUTE_CELL = 64;
/** 雪堤从雪道边缘往外伸这么多米 */
export const BANK_WIDTH = 34;
/** 两路中线相距不到 FACE_NEAR 米时算是“并排”：这一侧的雪堤改成半坡，在两路的中间高度和对面接上；
 *  间距从 FACE_NEAR 拉到 FACE_FAR 的过程中渐渐变回普通雪堤。半坡边缘离对面还留 FACE_RIM 米 */
const FACE_NEAR = 150;
const FACE_FAR = 230;
const FACE_FADE = FACE_FAR - FACE_NEAR;
const FACE_RIM = 3;
/** 沿路相隔不到这个里程的两点不算“并排”：自己这条路上的前后点当然离得近，所以并排还必须在侧面（FACE_SIDE 倍） */
const FACE_SKIP = 90;
/** U 形弯的鼻尖：弯心弧内侧的雪坡只伸到离弧心这么远（米），中间是它的扇面。capFace 记成 NOSE 表示“对面是鼻尖” */
export const NOSE_R = 10;
/** “对面是鼻尖”的记号：一个比任何行号都大的数（所以 seam 那边天然不会把鼻尖当成“身后的一行”） */
const NOSE = 0x3fffffff;
const FACE_SIDE = 1.1;
/** 一米的地形定不定得下来，要等后面至少这么多米的路线都生成出来才能定：
 *  出弯的路和进弯的路只在弯心附近并排（400 米以内），再多看一个段落（最多 440 米）。
 *  渲染层建到里程 s 的地形之前，要先确认路线已经生成过 s + CAP_LOOKAHEAD + FACE_SKIP */
export const CAP_LOOKAHEAD = 600;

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
    this.sfc = null; // 路面材质编号（config.SURFACE_IDS 的下标）
    this.trO = null; // U 形槽：外侧槽壁在这一米有多高（0 = 没有槽）
    this.trI = null; // 内侧槽壁高度
    this.trF = null; // 平底的半宽（米）
    this.trS = null; // 槽壁方向：+1 = 外壁在右
    this.arcId = null; // 这一行在第几个弯心弧上（0 = 不在弧上）
    this._trCur = 0; // 槽的游标
    this.capSide = null; // 让位的一侧：−1 左 / +1 右
    this.capFace = null; // 对面那一段路最近的一行的下标（−1 = 没有）
    this.capGap = null; // 和对面那一行相距多少米（鼻尖行：内侧雪坡伸到离中心线多远）
    this.capRise = null; // 鼻尖行：雪坡最外一点相对本行路面的高度
    this.capDone = 0; // 让位已经定到哪一米（不含）
    this._route = new Map(); // 中心线位置登记（每 4 米一个点，按网格分桶）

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
    this.sfc = grow(this.sfc, Uint8Array);
    this.trO = grow(this.trO, Float32Array);
    this.trI = grow(this.trI, Float32Array);
    this.trF = grow(this.trF, Float32Array);
    this.trS = grow(this.trS, Int8Array);
    this.capSide = grow(this.capSide, Int8Array);
    this.capFace = grow(this.capFace, Int32Array);
    this.capFace.fill(-1, this.count); // 新扩出来的部分还没有对面
    this.capGap = grow(this.capGap, Float32Array);
    this.capRise = grow(this.capRise, Float32Array);
    this.arcId = grow(this.arcId, Int16Array);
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
    const troughs = mountain.troughs;
    const route = this._route;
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
        this.sfc[i] = SURFACE_CODE[mountain.bandAt(i).surface]; // 路段分界落在段落起点上，生成器过了这里就不会再变
        // U 形槽：一段弯心弧对应一个槽；固定赛道的冰管也是一圈槽（两头一样高，hairpin 记着它属于第几个 U 形弯，冰管的槽没有）
        while (this._trCur < troughs.length && troughs[this._trCur].s1 + TROUGH_BLEND < i) this._trCur++;
        const trough = troughs[this._trCur];
        if (trough && i >= trough.s0 - TROUGH_BLEND) {
          const blend = Math.min(1, (i - trough.s0 + TROUGH_BLEND) / TROUGH_BLEND, (trough.s1 + TROUGH_BLEND - i) / TROUGH_BLEND);
          this.trO[i] = trough.out * blend;
          this.trI[i] = trough.inn * blend;
          this.trF[i] = trough.floor;
          this.trS[i] = trough.side;
          if (trough.hairpin != null && i >= trough.s0 && i <= trough.s1) this.arcId[i] = trough.hairpin + 1; // 弯心弧上：这一行的内侧对着鼻尖
        }
        // 中心线每 4 米登记一个点
        if ((i & 3) === 0) {
          const cellX = Math.floor(this._x / ROUTE_CELL), cellZ = Math.floor(this._z / ROUTE_CELL);
          const bucket = route.get(cellX + ',' + cellZ);
          if (bucket) bucket.push(i);
          else route.set(cellX + ',' + cellZ, [i]);
        }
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
    const bStart = Math.max(0, this.length - REDO);
    for (let j = bStart; j < i; j++) {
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
    this.settleCaps();
  }

  /** 把地形让位往前算：只定那些“后面 CAP_LOOKAHEAD 米的路线都已经生成出来”的米 */
  settleCaps() {
    const limit = Math.min(this.count - 1, this.mountain.s - CAP_LOOKAHEAD) | 0;
    for (let m = this.capDone; m < limit; m++) {
      if (this.arcId[m]) this.noseAt(m);
      else this.faceAt(m);
    }
    this.capDone = Math.max(this.capDone, limit);
  }

  /**
   * 弯心弧上的一行：内侧（朝弧心那一面）的雪坡伸到离弧心 NOSE_R 米为止，最外一点的高度取弧起点和终点路面的中间值 ——
   * 进弯那条路高、出弯那条路低，鼻尖正好骑在两者的中间高度上，和两条路之间的半坡接得上。
   */
  noseAt(m) {
    const h = this.mountain.hairpins[this.arcId[m] - 1];
    this.capSide[m] = h.side;
    this.capFace[m] = NOSE;
    this.capGap[m] = h.r - NOSE_R;
    this.capRise[m] = (this.cy[h.s0] + this.cy[h.s1]) * 0.5 - this.cy[m];
  }

  /**
   * 第 m 米旁边有没有另一段路：沿路相隔 ≥ FACE_SKIP 米、离得比 FACE_FAR 近、在侧面而不在前后方、
   * 而且不在弯心弧上（弯心弧自己那一圈是鼻尖，见 noseAt）的中心线点。
   * 找到了就记下是谁、离多远 —— 这一段的地形在这一侧要铺成半坡，和对面那段在中间高度接上。
   */
  faceAt(m) {
    const x = this.cx[m], z = this.cz[m];
    const reach = Math.ceil(FACE_FAR / ROUTE_CELL);
    const gx = Math.floor(x / ROUTE_CELL), gz = Math.floor(z / ROUTE_CELL);
    const fx = Math.sin(this.hd[m]), fz = -Math.cos(this.hd[m]); // 前方向
    const rx = Math.cos(this.hd[m]), rz = Math.sin(this.hd[m]); // 右方向
    let best = FACE_FAR * FACE_FAR, near = -1;
    for (let ox = -reach; ox <= reach; ox++) {
      for (let oz = -reach; oz <= reach; oz++) {
        const bucket = this._route.get(gx + ox + ',' + (gz + oz));
        if (!bucket) continue;
        for (let k = 0; k < bucket.length; k++) {
          const j = bucket[k];
          if (Math.abs(j - m) < FACE_SKIP || this.arcId[j]) continue;
          const dx = this.cx[j] - x, dz = this.cz[j] - z;
          const d2 = dx * dx + dz * dz;
          if (d2 >= best) continue;
          const lon = dx * fx + dz * fz, lat = dx * rx + dz * rz;
          if (Math.abs(lon) * FACE_SIDE > Math.abs(lat)) continue; // 在前方或后方，不算并排
          best = d2;
          near = j;
        }
      }
    }
    if (near < 0) return;
    const gap = Math.sqrt(best);
    this.setCap(m, near, gap);
    this.setCap(near, m, gap); // 对面那一行对称地让出同样的宽度
  }

  /** 把“第 i 米往哪一侧让、让多少、对面是谁”记下来：只记离得最近的那个邻居 */
  setCap(i, other, gap) {
    const dx = this.cx[other] - this.cx[i], dz = this.cz[other] - this.cz[i];
    const side = Math.sign(dx * Math.cos(this.hd[i]) + dz * Math.sin(this.hd[i]));
    if (!side) return;
    const face = this.capFace[i];
    if (face >= 0 && this.capSide[i] === side) {
      const fx = this.cx[face] - this.cx[i], fz = this.cz[face] - this.cz[i];
      if (fx * fx + fz * fz <= gap * gap) return; // 已经记着一个更近的
    }
    this.capSide[i] = side;
    this.capFace[i] = other;
    this.capGap[i] = gap;
  }

  /**
   * 并排两路之间这一侧的地形怎么铺：铺成半坡、在两路的中间高度和对面接上。
   * @param {number} i 里程（整数米） @param {number} side −1 左 / +1 右
   * @returns {{face:number, gap:number, reach:number, blend:number, rise:number}|null} 没有并排的路时为 null
   *   face 对面那一行的下标；reach 半坡边缘离中心线多远；blend 0 = 纯半坡，1 = 已经变回普通雪堤；
   *   rise 半坡边缘相对本行路面的高度（对面比自己低就是负的）
   */
  sideSlopeAt(i, side) {
    const face = this.capFace[i];
    if (face < 0 || this.capSide[i] !== side) return null;
    if (face === NOSE) return { face, gap: 0, reach: this.capGap[i], blend: 0, rise: this.capRise[i] };
    const gap = this.capGap[i];
    return {
      face,
      gap,
      reach: Math.max(this.halfAt(i) + 4, gap * 0.5 - FACE_RIM),
      blend: Math.max(0, Math.min(1, (gap - FACE_NEAR) / FACE_FADE)),
      rise: (this.cy[face] - this.cy[i]) * 0.5,
    };
  }

  /** 第 i 米的半宽（左右两米的平均） */
  halfAt(i) {
    return (this.wd[i] + this.wd[i + 1]) * 0.25;
  }

  /**
   * 第 i 米某一侧的地形（雪堤）最多伸到离中心线多远（米）。路边的树、屋子只能落在这个范围之内。
   * @param {number} i 里程（整数米） @param {number} side −1 左 / +1 右
   */
  bankReach(i, side) {
    const slope = this.sideSlopeAt(i, side);
    return slope ? slope.reach + (this.halfAt(i) + BANK_WIDTH - slope.reach) * slope.blend : this.halfAt(i) + BANK_WIDTH;
  }

  /** 里程 s 之前（含）每一米的雪堤让位是不是都定下来了：渲染层建地形前先问一句 */
  capsFinalThrough(s) {
    return this.mountain.s >= s + CAP_LOOKAHEAD + FACE_SKIP;
  }

  /** 有没有半管碗池 / U 形槽（槽壁会参与脚下高度与纵向坡度） */
  get hasBanks() {
    return this.mountain.halves.length > 0 || this.mountain.troughs.length > 0;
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

  /** s 处的路面材质（config.SURFACES 的键） */
  surfaceAt(s) {
    const f = s <= 0 ? 0 : s >= this.maxIdx ? this.maxIdx : s;
    return SURFACE_IDS[this.sfc[f | 0]];
  }

  /**
   * 世界位置 (x, z) 周围 margin 米内有没有路面（任意一段路线的中心线）。
   * 远山、岩壁这类大件装饰摆放前先问一句 —— 盘山道一路横着走，别的路段可能就从旁边经过。
   * @returns {boolean} true = 让得开
   */
  routeClear(x, z, margin) {
    const reach = Math.ceil(margin / ROUTE_CELL);
    const gx = Math.floor(x / ROUTE_CELL), gz = Math.floor(z / ROUTE_CELL);
    const m2 = margin * margin;
    for (let ox = -reach; ox <= reach; ox++) {
      for (let oz = -reach; oz <= reach; oz++) {
        const bucket = this._route.get(gx + ox + ',' + (gz + oz));
        if (!bucket) continue;
        for (let k = 0; k < bucket.length; k++) {
          const dx = this.cx[bucket[k]] - x, dz = this.cz[bucket[k]] - z;
          if (dx * dx + dz * dz < m2) return false;
        }
      }
    }
    return true;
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

  /**
   * 脚下雪面相对中心线抬高了多少：半管的两翼、U 形弯里的 U 形槽、弯道外侧的内倾，各项前后都留一段渐变。
   * @param {number} distance 里程 @param {number} offset 横向位置（右为正）
   */
  bankAt(distance, offset) {
    let height = 0;
    const halves = this.mountain.halves;
    if (halves.length) {
      let i = this._bankCur;
      while (i > 0 && halves[i - 1].s1 >= distance) i--; // 兼容往回的查询
      while (i < halves.length && halves[i].s1 < distance) i++;
      this._bankCur = i;
      const part = halves[i];
      if (part && distance >= part.s0) {
        const blend = Math.min(1, (distance - part.s0) / 14, (part.s1 - distance) / 14);
        const u = Math.min(1, (2 * Math.abs(offset)) / this.widthAt(distance));
        height += 3.6 * blend * u * u;
      }
    }
    // U 形槽：正中是平底，往外按 u² 升起（越靠外越陡），外壁比内壁高
    if (this.mountain.troughs.length) {
      const f = distance <= 0 ? 0 : distance >= this.maxIdx ? this.maxIdx : distance;
      const i = f | 0;
      const outer = this.trO[i], inner = this.trI[i];
      if (outer || inner || this.trO[i + 1] || this.trI[i + 1]) {
        const t = f - i;
        const wall = offset * this.trS[i] > 0
          ? outer + (this.trO[i + 1] - outer) * t
          : inner + (this.trI[i + 1] - inner) * t;
        if (wall > 0) {
          const half = (this.wd[i] + this.wd[i + 1]) * 0.25; // 两米雪道全宽的平均，再取一半
          const u = (Math.abs(offset) - this.trF[i]) / Math.max(1, half - this.trF[i]);
          if (u > 0) height += wall * Math.min(1, u) * Math.min(1, u);
        }
      }
    }
    return height + this.camberAt(distance, offset);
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

  /** 把基础坡度与碗壁/内倾/槽壁的纵向坡度相加。 */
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
