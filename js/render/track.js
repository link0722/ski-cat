// =============================================================
// track.js —— 无限雪山的 3D 场景（按 128 米分块流式加载）
// 山没有尽头，所以场景只保留“身边”的几块：身后 1 块、身前 4 块（雾最远三百多米，4 块 = 512 米）。
// 每滑进新的一块就补建一块，滑出去的就整块释放；切换雪场皮肤时原地重建。
// 每一块里有：地形网格（雪道 + 两侧雪堤；和另一段路并排的那一侧铺成半坡，中间补上接缝）、
// 冰面/深雪覆盖层、加速带、跳台、旗门与里程拱门、障碍物、金币、鱼干、路边树林、远山、夜间路灯、
// 雪村小屋、弹跳垫、半管压边，以及路段类型自己的样子（隧道、草坡、冰湖……见 biomes.js）。
// =============================================================
import * as THREE from '../../vendor/three.module.min.js';
import { SLING, PHYS, MILESTONES, slingTier } from '../core/config.js';
import { save } from '../core/storage.js';
import { CHUNK_LEN, sliceRange, ROUTE_LOOKAHEAD, placePeaks, hash, SOLID_BLOCKS } from '../core/levels.js';
import { BANK_WIDTH, CAP_LOOKAHEAD } from '../core/trackdata.js';
import { obstacleD } from '../core/physics.js';
import { buildScenery, createSceneryAssets, createSpray } from './adventure.js';
import {
  flatMat, InstancedSet, treeParts, rockParts, moundParts, mountainParts, coinParts, createFish, createSnowman,
  createSnowball, createSlingPosts, createFlag, createMarkerGate, boostTexture, trackTexture, flagParts as flagPartsOf, windsockParts, textTexture,
} from './models.js';
import { buildBiomes, buildFrozenTrail } from './biomes.js';
import { grassParts, reedParts, crystalParts, icicleParts, iceSpikeParts, seracParts, wideRockParts, poleParts } from './props.js';

/** 跳台最高点的高度（物理起跳也从这个高度开始） */
export const RAMP_H = PHYS.rampHeight;
/** 身后保留的分块数：相机在身后约 10 米，商店预览时会回头看 */
const BEHIND = 1;
/** 身前保留的分块数 */
const AHEAD = 4;
/** 雪道表面的横向顶点数（U 形槽的壁要有足够的点才画得圆），加上两侧雪堤各 4 个 */
const COLS = 15;
const P = COLS + 8;
/** 每 100 米一块里程牌 */
const MARK_SMALL = 100;
/** 远山要等路线生成到这一块末尾再往前这么远才摆：后面的路还会在弯心附近从这一块旁边经过，
 *  最多再过一个段落 + 让位的提前量。加上流式加载最多领先玩家 640 米，正好在 ROUTE_LOOKAHEAD 之内 */
const PEAK_LOOKAHEAD = ROUTE_LOOKAHEAD - (AHEAD + 1) * CHUNK_LEN - 60;
/** 平时每帧最多把路线往前生成这么多米（开局 / 换皮肤时一口气生成完，平时匀着来不卡帧） */
const GEN_PER_FRAME = 420;
/** 远山的山脚埋在路面下这么深（米） */
const PEAK_SINK = 32;
/** 雪堤 4 个点离雪道边缘的距离（米），以及它们相对路面的基础高度和随机起伏的幅度 */
const BANK_OFF = [1.2, 4, 12, BANK_WIDTH];
const BANK_BASE = [0.4, 1.5, 4.5, 11];
const BANK_NOISE = [0, 0.6, 2, 5];
/** 和另一段路并排时铺成半坡：4 个点在“雪道边缘 → 两路中间”方向上的比例 */
const SLOPE_AT = [0.07, 0.2, 0.5, 1];
/** 路面材质的着色（叠在雪道贴图上）：雪面不动，冰面偏冰蓝，草地偏枯黄 */
const TINT = { ice: 0xd2f1ff, lake: 0xc9ecff, grass: 0xd9dfa6, rime: 0xdcf5ee };
const TINTS = new Map();

/** 某一段路（展开后的路段对象）到哪里为止：下一段的起点，最后一段就到当前已生成的里程 */
export function bandEnd(mountain, band) {
  const next = mountain.bands.find((b) => b.from > band.from);
  return next ? next.from : mountain.s;
}

/**
 * 第 i 行（整数米）某一侧雪堤的 4 个点：离中心线的横向距离和相对路面的高度，从里往外。
 * 和另一段路并排的那一侧不堆雪堤，而是铺成半坡，最外面那个点落在两路的中间高度上
 * （谁算并排、离多远见 trackdata.sideSlopeAt）。
 * @param {import('../core/trackdata.js').TrackData} track
 * @param {number} side −1 左 / +1 右
 * @returns {{d:number[], h:number[], slope:object|null}}
 */
export function bankPoints(track, i, side) {
  const half = track.halfAt(i);
  const slope = track.sideSlopeAt(i, side);
  const d = [0, 0, 0, 0], h = [0, 0, 0, 0];
  for (let q = 0; q < 4; q++) {
    let off = BANK_OFF[q];
    let high = BANK_BASE[q] + (BANK_NOISE[q] ? hash(i * 13 + (side < 0 ? 4 - q : 4 + q)) - 0.5 : 0) * BANK_NOISE[q];
    if (slope) {
      const k = 1 - slope.blend;
      off += (SLOPE_AT[q] * (slope.reach - half) - off) * k;
      high += (slope.rise * SLOPE_AT[q] - high) * k;
    }
    d[q] = half + off;
    h[q] = high;
  }
  return { d, h, slope };
}

/** 路边某处（离中心线 d 米，在雪堤上）的雪堤相对路面多高：雪堤外面保持最外一点的高度 */
export function bankHeightAt(track, i, d) {
  const { d: off, h } = bankPoints(track, i, d < 0 ? -1 : 1);
  const x = Math.abs(d);
  const half = track.halfAt(i);
  if (x <= half) return 0;
  let prevOff = half, prevH = 0;
  for (let q = 0; q < 4; q++) {
    if (x <= off[q]) return prevH + ((h[q] - prevH) * (x - prevOff)) / Math.max(0.01, off[q] - prevOff);
    prevOff = off[q];
    prevH = h[q];
  }
  return prevH;
}

/** 路面材质的着色（THREE.Color，按材质缓存） */
function surfaceTint(kind) {
  if (!TINT[kind]) return null;
  if (!TINTS.has(kind)) TINTS.set(kind, new THREE.Color(TINT[kind]));
  return TINTS.get(kind);
}

/** 一条接缝的积攒器：pos / col / idx，prev 是上一行的起点下标 */
function seamStore() {
  return { pos: [], col: [], idx: [], prev: -2, start: 0 };
}

/** 一块 128 米的场景：建好后自己负责每帧同步和释放 */
class ChunkView {
  /**
   * @param {World} world
   * @param {number} ci 分块序号
   */
  constructor(world, ci) {
    this.world = world;
    this.ci = ci;
    this.track = world.track;
    this.s0 = ci * CHUNK_LEN;
    this.s1 = this.s0 + CHUNK_LEN;
    this.track.ensure(this.s1 + 2); // 雪堤往哪边让、路面长什么样都已经定下来了（World.stream 只在定下来之后才建这一块）
    this.body = new THREE.Group();
    this.awake = false;
    this.knock = new Map();
    this.peaked = false;
    this.trailMesh = null;
    this.buildTerrain();
    this.buildZones();
    this.buildBoosts();
    this.buildRamps();
    this.buildMarkers();
    this.buildGates();
    this.buildObstacles();
    this.buildPickups();
    this.buildDecor();
    this.buildTrail();
    buildBiomes(this, world);
    buildScenery(this, world);
    this.spray = createSpray(this, world);
    world.root.add(this.body);
  }

  /** 这一行雪道边缘被抬高了多少（槽壁 / 内倾）：整排雪堤都跟着抬 */
  edgeLift(i, side) {
    return this.track.bankAt(i, side * this.track.halfAt(i));
  }

  /** 某个采样行的横断面：中间 COLS 个点在雪道表面上，两侧各 4 个点描述雪堤 */
  profile(i) {
    const tr = this.track;
    const half = tr.halfAt(i);
    const left = bankPoints(tr, i, -1), right = bankPoints(tr, i, 1);
    const liftL = this.edgeLift(i, -1), liftR = this.edgeLift(i, 1);
    const pts = [];
    for (let q = 3; q >= 0; q--) pts.push({ d: -left.d[q], h: left.h[q], lift: liftL, bank: 1 });
    for (let k = 0; k < COLS; k++) {
      const d = -half + (2 * half * k) / (COLS - 1);
      pts.push({ d, h: 0, lift: tr.bankAt(i, d), bank: 0 });
    }
    for (let q = 0; q < 4; q++) pts.push({ d: right.d[q], h: right.h[q], lift: liftR, bank: 1 });
    return pts;
  }

  /** (s, d) 处的地形比中心线高多少：雪道里的槽壁 / 内倾，加上雪堤 */
  groundY(s, d) {
    const tr = this.track;
    const x = Math.min(this.s1, Math.max(this.s0, s));
    const half = tr.widthAt(x) * 0.5;
    const edge = d < -half ? -half : d > half ? half : d;
    return tr.bankAt(x, edge) + (d === edge ? 0 : bankHeightAt(tr, Math.round(x), d));
  }

  /** 路边（离雪道边缘 off 米）某处的地形比中心线高多少 */
  edgeY(s, side, off) {
    return this.groundY(s, side * (this.track.widthAt(s) * 0.5 + off));
  }

  /** 把物体贴着地形放到赛道坐标 (s, d) 上，再抬高 lift，朝向赛道前进方向 */
  placeOnGround(obj, s, d, lift = 0) {
    this.track.toWorld(s, d, this.groundY(s, d) + lift, obj.position);
    obj.rotation.y = -this.track.headingAt(s);
  }

  /** 这一块的地形网格（每 2 米一行；首尾两行和相邻分块重合，接缝处不会裂开），外加并排两路之间的接缝 */
  buildTerrain() {
    const tr = this.track;
    const world = this.world;
    const rows = [];
    for (let i = this.s0; i < this.s1; i += 2) rows.push(i);
    rows.push(this.s1);
    const count = rows.length;
    const cSnow = new THREE.Color(world.theme.snow);
    const cBank = new THREE.Color(world.night ? 0xb3c3e0 : 0xffffff);
    const tmp = new THREE.Color();
    const pos = new Float32Array(count * P * 3);
    const col = new Float32Array(count * P * 3);
    const uv = new Float32Array(count * P * 2);
    const seams = { '-1': seamStore(), 1: seamStore() };
    const nose = seamStore(); // U 形弯的鼻尖
    for (let r = 0; r < count; r++) {
      const i = rows[r];
      const pts = this.profile(i);
      const half = tr.halfAt(i);
      const tint = surfaceTint(tr.surfaceAt(i));
      for (let c = 0; c < P; c++) {
        const p = pts[c];
        const k3 = (r * P + c) * 3;
        const k2 = (r * P + c) * 2;
        tr.toWorld(i, p.d, p.h + p.lift, world._v);
        pos[k3] = world._v.x;
        pos[k3 + 1] = world._v.y;
        pos[k3 + 2] = world._v.z;
        uv[k2] = (p.d / Math.max(4, half)) * 1.6;
        uv[k2 + 1] = i / 6.5;
        tmp.copy(p.bank ? cBank : cSnow);
        if (!p.bank && tint) tmp.lerp(tint, 0.5);
        if (!p.bank && p.lift > 0.35) tmp.lerp(world.pipeTint, Math.min(0.42, p.lift * 0.11));
        const shade = 0.94 + hash(i * 7 + c) * 0.08;
        col[k3] = tmp.r * shade;
        col[k3 + 1] = tmp.g * shade;
        col[k3 + 2] = tmp.b * shade;
      }
      this.seamRow(seams[-1], -1, i, cBank);
      this.seamRow(seams[1], 1, i, cBank);
    }
    this.nose(nose, cBank);
    const idx = new Uint32Array((count - 1) * (P - 1) * 6);
    let p = 0;
    for (let r = 0; r < count - 1; r++) {
      for (let c = 0; c < P - 1; c++) {
        const a = r * P + c, b = a + 1, d = a + P, e = d + 1;
        idx[p++] = a; idx[p++] = b; idx[p++] = d;
        idx[p++] = b; idx[p++] = e; idx[p++] = d;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    this.body.add(new THREE.Mesh(geo, world.assets.terrain));
    this.seamMesh([seams[-1], seams[1], nose], world);
  }

  /**
   * 第 i 行要是和身后某一段路并排（对面那一行的里程更小），就在两段路之间补一截接缝。
   * 两边的雪坡最外一点都落在两路的中间高度上，这里把它们连起来，中间再鼓起一点做成圆脊。
   * 对面在身后的那一行负责补，所以每一段接缝只补一次。弯心弧上的行对面是鼻尖，不在这里补。
   */
  seamRow(seam, side, i, color) {
    const tr = this.track;
    const world = this.world;
    const slope = tr.sideSlopeAt(i, side);
    if (!slope || slope.face < 0 || slope.face >= i) return; // 鼻尖那一圈由扇面盖住；对面在身后（里程更小）的那一行才负责铺接缝
    const near = bankPoints(tr, i, side);
    const j = slope.face;
    const sideJ = sideOf(tr, j, tr.cx[i], tr.cz[i]) || -side; // 对面那一行朝向这一行的方向
    const far = bankPoints(tr, j, sideJ);
    tr.toWorld(i, side * near.d[3], near.h[3] + this.edgeLift(i, side), world._v);
    const ax = world._v.x, ay = world._v.y, az = world._v.z;
    tr.toWorld(j, sideJ * far.d[3], far.h[3] + this.edgeLift(j, sideJ), world._v);
    const bx = world._v.x, by = world._v.y, bz = world._v.z;
    const gap = Math.hypot(ax - bx, az - bz);
    if (gap < 0.2) return; // 两边已经贴上了
    const base = seam.pos.length / 3;
    seam.pos.push(ax, ay, az, (ax + bx) / 2, (ay + by) / 2 + Math.min(1.6, gap * 0.14), (az + bz) / 2, bx, by, bz);
    for (let k = 0; k < 3; k++) seam.col.push(color.r, color.g, color.b);
    // 上一行（2 米前）也补过接缝才连成面
    if (i - seam.prev === 2) {
      const q = seam.start;
      seam.idx.push(q, base, q + 1, base, base + 1, q + 1, q + 1, base + 1, q + 2, base + 1, base + 2, q + 2);
    }
    seam.prev = i;
    seam.start = base;
  }

  /**
   * U 形弯的鼻尖：弯心弧每一行内侧的雪坡最外一点围成一个小圆（离弧心 r − reach 米），
   * 中间用一把扇面盖住。弧的中点落在哪一块，就由那一块来画。
   */
  nose(store, color) {
    const tr = this.track;
    const world = this.world;
    for (const h of this.world.mountain.hairpins) {
      const mid = (h.s0 + h.s1) >> 1;
      if (mid < this.s0 || mid >= this.s1) continue;
      const inner = h.side; // 弯心在弧的哪一侧，那一侧就是内侧
      const base = store.pos.length / 3;
      let sum = 0, ring = 0;
      for (let i = (h.s0 + 1) & ~1; i <= h.s1; i += 2) {
        const slope = tr.sideSlopeAt(i, inner);
        if (!slope) continue;
        const bank = bankPoints(tr, i, inner);
        tr.toWorld(i, inner * bank.d[3], bank.h[3] + this.edgeLift(i, inner), world._v);
        store.pos.push(world._v.x, world._v.y, world._v.z);
        store.col.push(color.r, color.g, color.b);
        sum += world._v.y;
        ring++;
      }
      if (ring < 3) continue;
      tr.toWorld(mid, h.side * h.r, 0, world._v);
      store.pos.push(world._v.x, sum / ring, world._v.z); // 弧心：高度取圆周的平均
      store.col.push(color.r, color.g, color.b);
      for (let k = 0; k < ring - 1; k++) store.idx.push(base + ring, base + k, base + k + 1);
    }
  }

  /** 把接缝和鼻尖拼成一个网格（双面、平滑着色：三角扇按平面着色会显出一排褶皱） */
  seamMesh(seams, world) {
    const pos = [], col = [], idx = [];
    for (const seam of seams) {
      if (!seam.idx.length) continue;
      const offset = pos.length / 3;
      pos.push(...seam.pos);
      col.push(...seam.col);
      for (const index of seam.idx) idx.push(index + offset);
    }
    if (!idx.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    this.body.add(new THREE.Mesh(geo, world.seamMat));
  }

  /** 生成一条贴着雪道的带状网格（冰面、深雪、加速带），只画落在本块范围内的那一段 */
  ribbon(from, to, d0, d1, lift, bump = null) {
    const tr = this.track;
    const steps = Math.max(1, Math.ceil(to - from));
    const cols = Math.max(1, Math.min(26, Math.ceil((d1 - d0) / 1.5)));
    const pos = [];
    const uv = [];
    for (let r = 0; r <= steps; r++) {
      const s = from + ((to - from) * r) / steps;
      const half = tr.widthAt(s) * 0.5 + 0.8;
      const a = Math.max(d0, -half), b = Math.min(d1, half);
      for (let c = 0; c <= cols; c++) {
        const d = a + ((b - a) * c) / cols;
        const edge = c === 0 || c === cols || r === 0 || r === steps;
        tr.toWorld(s, d, tr.bankAt(s, d) + lift + (bump && !edge ? bump(s, d) : 0), this.world._v);
        pos.push(this.world._v.x, this.world._v.y, this.world._v.z);
        uv.push(c / cols, (s - from) / 4);
      }
    }
    const idx = [];
    for (let r = 0; r < steps; r++) {
      for (let c = 0; c < cols; c++) {
        const a = r * (cols + 1) + c, b = a + 1, d = a + cols + 1, e = d + 1;
        idx.push(a, b, d, b, e, d);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
  }

  /** 冰面、压实雪道、深雪 / 粉雪、侧风区域的视觉表现（风向袋实例化） */
  buildZones() {
    const world = this.world;
    const socks = [];
    for (const z of this.world.mountain.zones) {
      if (z.s1 <= this.s0 || z.s0 >= this.s1) continue;
      const from = Math.max(z.s0, this.s0), to = Math.min(z.s1, this.s1);
      if (z.type === 'ice') {
        this.body.add(new THREE.Mesh(this.ribbon(from, to, z.d0, z.d1, 0.07), world.assets.ice));
      } else if (z.type === 'deep' || z.type === 'powder') {
        // 深雪和粉雪堆：一条乳白色的带，表面有隆起（粉雪更高更蓬松）；这些都是画上去的，物理碰撞不受影响
        const powder = z.type === 'powder';
        const bump = (s, d) => (powder ? 0.22 : 0.15) + hash(Math.round(s * 3) * 31 + Math.round(d * 3)) * (powder ? 0.5 : 0.4);
        this.body.add(new THREE.Mesh(this.ribbon(from, to, z.d0, z.d1, 0.06, bump), powder ? world.assets.powder : world.assets.deep));
      } else if (z.type === 'packed') {
        // 压实的灯芯绒雪道：一条压出纹路的浅蓝灰色带，比两边的松雪看起来更硬、更快
        this.body.add(new THREE.Mesh(this.ribbon(from, to, z.d0, z.d1, 0.05), world.assets.packed));
      } else {
        for (let s = from; s < to; s += 36) {
          socks.push([Math.max(s, this.s0), -1, Math.sign(z.strength)], [Math.min(s + 18, this.s1), 1, Math.sign(z.strength)]);
        }
      }
    }
    if (socks.length) {
      const wset = new InstancedSet(world.assets.windsock, socks.length);
      socks.forEach(([s, side], k) => {
        const off = side * (this.track.widthAt(s) * 0.5 + 1.5);
        this.place(wset, k, s, off, 0.3, 1, world);
      });
      wset.commit();
      this.body.add(wset.group);
    }
  }

  /** 在赛道位置放一个实例（落在地形上：雪堤上的东西也贴着雪堤） */
  place(set, slot, s, d, lift, scale, world) {
    this.track.toWorld(s, d, this.groundY(s, d) + lift, world._v);
    world._q.setFromEuler(world._e.set(0, -this.track.headingAt(s), 0));
    world._s.setScalar(scale);
    world._m.compose(world._v, world._q, world._s);
    set.set(slot, world._m);
  }

  /** 加速带（含坡脚 24 米的加速跑道） */
  buildBoosts() {
    const world = this.world;
    for (const b of sliceRange(this.world.mountain.boosts, this.s0 - 24, this.s1)) {
      if (b.s + b.len <= this.s0 || b.s >= this.s1) continue;
      const from = Math.max(b.s, this.s0), to = Math.min(b.s + b.len, this.s1);
      const geo = this.ribbon(from, to, b.d - b.w * 0.5, b.d + b.w * 0.5, 0.09);
      this.body.add(new THREE.Mesh(geo, world.assets.boost));
    }
  }

  /** 跳台：顶面 + 橙色侧面 */
  buildRamps() {
    const world = this.world;
    const ramps = this.world.mountain.ramps.filter((r) => r.s < this.s1 && r.s + r.len > this.s0);
    if (!ramps.length) return;
    const tr = this.track;
    const topPos = [], topIdx = [], sidePos = [], sideIdx = [];
    const P3 = (s, d, h) => {
      tr.toWorld(s, d, h + tr.bankAt(s, d), world._v);
      return [world._v.x, world._v.y, world._v.z];
    };
    const addQuad = (p1, p2, p3, p4) => {
      const base = sidePos.length / 3;
      sidePos.push(...p1, ...p2, ...p3, ...p4);
      sideIdx.push(base, base + 1, base + 2, base, base + 2, base + 3, base, base + 2, base + 1, base, base + 3, base + 2);
    };
    for (const r of ramps) {
      const N = 8;
      const baseTop = topPos.length / 3;
      for (let k = 0; k <= N; k++) {
        const t = k / N;
        const s = r.s + r.len * t;
        for (const sd of [-1, 1]) topPos.push(...P3(s, r.d + sd * r.w * 0.5, RAMP_H * t));
      }
      for (let k = 0; k < N; k++) {
        const a = baseTop + k * 2, b = a + 1, c = a + 2, d = a + 3;
        topIdx.push(a, b, c, b, d, c);
      }
      for (let k = 0; k < N; k++) {
        const sA = r.s + (r.len * k) / N, sB = r.s + (r.len * (k + 1)) / N;
        const hA = (RAMP_H * k) / N, hB = (RAMP_H * (k + 1)) / N;
        for (const sd of [-1, 1]) {
          const d = r.d + sd * r.w * 0.5;
          addQuad(P3(sA, d, 0), P3(sB, d, 0), P3(sB, d, hB), P3(sA, d, hA));
        }
      }
      const sE = r.s + r.len;
      addQuad(P3(sE, r.d - r.w * 0.5, 0), P3(sE, r.d + r.w * 0.5, 0), P3(sE, r.d + r.w * 0.5, RAMP_H), P3(sE, r.d - r.w * 0.5, RAMP_H));
    }
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.Float32BufferAttribute(topPos, 3));
    tg.setIndex(topIdx);
    tg.computeVertexNormals();
    this.body.add(new THREE.Mesh(tg, world.assets.rampTop));
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(sidePos, 3));
    sg.setIndex(sideIdx);
    sg.computeVertexNormals();
    this.body.add(new THREE.Mesh(sg, world.assets.rampSide));
  }

  /** 里程牌与拱门：每 100 米路边一块牌子，每 500 米横跨雪道一道拱门，里程碑换成金色，路段开头写着路段的名字 */
  buildMarkers() {
    const world = this.world;
    const tr = this.track;
    for (const m of sliceRange(this.world.mountain.markers, this.s0, this.s1)) {
      if (m.big) {
        const band = m.biome != null ? this.world.mountain.bands.find((b) => b.index === m.biome) : null;
        const gold = !band && MILESTONES.some((x) => x.at === m.s);
        // 固定赛道五道坡顶的地标（写着名字）比一般的拱门更高大：停下的时候一抬头就能看见下一次要翻过的坡顶
        const crest = !!m.name;
        const label = band ? band.name : m.name || `${m.s} 米`;
        const ink = band ? band.ink : m.ink || (gold ? '#e0a000' : '#1e88e5');
        const gate = createMarkerGate(tr.widthAt(m.s) + (band || crest ? 1.2 : 0) + (crest ? 1.6 : 0), label, band ? band.color : m.color || (gold ? 0xffb300 : 0x1e88e5), ink);
        if (crest) {
          gate.scale.set(1, 1.3, 1);
          for (const side of [-1, 1]) {
            const flag = createFlag(m.color);
            flag.scale.setScalar(1.5);
            const half = tr.widthAt(m.s) * 0.5 + 2.6;
            this.placeOnGround(flag, m.s, side * half, 0);
            this.body.add(flag);
          }
        }
        this.placeOnGround(gate, m.s, 0);
        this.body.add(gate);
      } else {
        const half = tr.widthAt(m.s) * 0.5;
        const off = (Math.floor(m.s / MARK_SMALL) % 2 ? 1 : -1) * (half + 1.8);
        const sign = new THREE.Group();
        sign.add(
          new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 1.5, 6), flatMat(0x90a4ae)).translateY(0.75),
          new THREE.Mesh(
            new THREE.BoxGeometry(1.5, 0.72, 0.08),
            [flatMat(0xffffff), flatMat(0xffffff), flatMat(0xffffff), flatMat(0xffffff),
              new THREE.MeshBasicMaterial({ map: textTexture(String(m.s), 128, 64, '#ffffff', '#1b4a80') }),
              new THREE.MeshBasicMaterial({ map: textTexture(String(m.s), 128, 64, '#ffffff', '#1b4a80') })]
          ).translateY(1.5)
        );
        this.placeOnGround(sign, m.s, off);
        this.body.add(sign);
      }
    }
  }

  /** 旗门回转与小旗 */
  buildGates() {
    const world = this.world;
    const tr = this.track;
    this.gateRibbons = [];
    this.gates = sliceRange(this.world.mountain.gates, this.s0, this.s1);
    for (let i = 0; i < this.gates.length; i++) {
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(this.gates[i].w, 0.32),
        new THREE.MeshBasicMaterial({ color: this.gates[i].color, transparent: true, opacity: 0.48, side: THREE.DoubleSide, depthWrite: false })
      );
      world.placeOnTrack(mesh, this.gates[i].s, this.gates[i].d, 1.55);
      this.body.add(mesh);
      this.gateRibbons.push({ gate: this.gates[i], mesh });
    }
    const byColor = new Map();
    for (const f of sliceRange(this.world.mountain.flags, this.s0 - 1, this.s1)) {
      if (f.s < this.s0 || f.s >= this.s1) continue;
      let arr = byColor.get(f.color);
      if (!arr) byColor.set(f.color, (arr = []));
      arr.push(f);
    }
    for (const [color, list] of byColor) {
      const fset = new InstancedSet(world.flagParts(color), list.length);
      list.forEach((f, k) => {
        tr.toWorld(f.s, f.d, this.groundY(f.s, f.d), world._v);
        world._q.setFromEuler(world._e.set(0, -tr.headingAt(f.s), 0));
        world._s.setScalar(1);
        world._m.compose(world._v, world._q, world._s);
        fset.set(k, world._m);
      });
      fset.commit();
      for (const p of fset.parts) {
        p.im.computeBoundingSphere();
        p.im.frustumCulled = true;
      }
      this.body.add(fset.group);
    }
  }

  /** 障碍物：树/石头/雪包/冰锥/冰塔按种类合批；雪人、滚雪球是单独的网格，每帧动 */
  buildObstacles() {
    const world = this.world;
    const obs = sliceRange(this.world.mountain.obstacles, this.s0, this.s1);
    const groups = { mover: [] };
    for (const kind of SOLID_BLOCKS) groups[kind] = [];
    for (const o of obs) {
      groups[o.type === 'snowman' || o.type === 'snowball' ? 'mover' : SOLID_BLOCKS.includes(o.type) ? o.type : 'mound'].push(o);
    }
    this.statics = [];
    for (const kind of SOLID_BLOCKS) {
      const list = groups[kind];
      if (!list.length) continue;
      const set = new InstancedSet(world.assets[kind], list.length);
      list.forEach((o, k) => this.place(set, k, o.s, o.d, 0, o.size || 1, world));
      set.commit();
      for (const p of set.parts) {
        p.im.computeBoundingSphere();
        p.im.frustumCulled = true;
      }
      this.body.add(set.group);
      this.statics.push({ set, list, tree: kind === 'tree' });
    }
    this.movers = groups.mover.map((o) => {
      const obj = o.type === 'snowman' ? createSnowman() : createSnowball();
      this.body.add(obj);
      return { obj, o };
    });
    // 合批里每个实例对应哪个障碍：被撞倒的动画只动这一个槽位
    for (const g of this.statics) g.slots = new Map(g.list.map((o, k) => [o, k]));
  }

  /** 金币（实例化）和鱼干 */
  buildPickups() {
    const world = this.world;
    this.coins = sliceRange(this.world.mountain.coins, this.s0, this.s1);
    this.coinSet = new InstancedSet(world.assets.coin, this.coins.length);
    this.coinHidden = new Uint8Array(this.coins.length);
    world._m.compose(world._v.set(0, -999, 0), world._q.identity(), world._s.setScalar(0.0001));
    for (let k = 0; k < this.coins.length; k++) this.coinSet.set(k, world._m);
    for (const p of this.coinSet.parts) p.im.frustumCulled = true;
    this.body.add(this.coinSet.group);
    this.fish = sliceRange(this.world.mountain.fish, this.s0, this.s1).map((f) => {
      const obj = createFish();
      obj.visible = false;
      this.body.add(obj);
      return { f, obj };
    });
  }

  /** 装饰：按空间分块实例化生态树林、夜间路灯。隧道那几段不种树，冰湖岸边只留稀疏几棵 */
  buildDecor() {
    const world = this.world;
    const tr = this.track;
    const m = this.world.mountain;
    const spots = [];
    const inVillage = (s) => m.villages.some((v) => Math.abs(s - v.s) < 26);
    /** s 处的路段是不是某种类型（tunnel / lake） */
    const kindAt = (s, flag) => m.bands.some((b) => b[flag] && s >= b.from - 6 && s < bandEnd(m, b) + 6);
    /** 一棵树：只能落在雪堤上，不能越过雪堤的外沿（和另一段路并排的那一侧是半坡，站不住） */
    const addTree = (s, d, sc) => {
      const i = Math.floor(s);
      const half = tr.halfAt(i);
      const side = d < 0 ? -1 : 1;
      const edge = Math.min(Math.abs(d), tr.bankReach(i, side) - 0.9);
      if (edge < half + 1.5) return;
      spots.push({ s, d: side * edge, lift: tr.bankAt(s, side * half) + bankHeightAt(tr, i, side * edge) - 0.2, sc });
    };
    for (let s = this.s0 + 4; s < this.s1; s += 4.8) {
      const i = Math.floor(s);
      for (const side of [-1, 1]) {
        if (hash(s * 3 + side) < 0.36 || inVillage(s) || kindAt(s, 'tunnel')) continue;
        if (kindAt(s, 'lake') && hash(s * 5 + side * 7) < 0.7) continue;
        const half = tr.halfAt(i);
        const off = Math.min(3.5 + hash(s * 5 + side * 7) * 26, tr.bankReach(i, side) - half - 0.9);
        if (off < 2.6) continue;
        addTree(s + hash(s * 2.3 + side) * 2, side * (half + off), 0.8 + hash(s * 11 + side) * 0.9);
      }
    }
    for (const t of sliceRange(m.trees, this.s0, this.s1)) addTree(t.s, t.d, t.size);
    if (spots.length) {
      const set = new InstancedSet(world.assets.tree, spots.length);
      spots.forEach((t, k) => {
        tr.toWorld(t.s, t.d, t.lift, world._v);
        world._q.setFromEuler(world._e.set(0, hash(k + t.s) * 6, 0));
        world._s.setScalar(t.sc);
        world._m.compose(world._v, world._q, world._s);
        set.set(k, world._m);
      });
      set.commit();
      for (const p of set.parts) {
        p.im.computeBoundingSphere();
        p.im.frustumCulled = true;
      }
      this.body.add(set.group);
    }

    // —— 夜间路灯 ——
    if (world.night) {
      const lamps = [];
      for (let s = this.s0; s < this.s1; s += 28) {
        const side = Math.floor(s / 28) % 2 ? 1 : -1;
        lamps.push({ s, d: side * (tr.widthAt(s) * 0.5 + 1.6) });
      }
      const lset = new InstancedSet(world.assets.lamp, lamps.length);
      lamps.forEach((l, k) => this.place(lset, k, l.s, l.d, 0.6, 1, world));
      lset.commit();
      for (const p of lset.parts) p.im.frustumCulled = true;
      this.body.add(lset.group);
    }
  }

  /**
   * 远山：一块左右各 3 座。落点由 placePeaks 按“离所有路段都足够远”挑好 —— 盘山道一路往前，
   * 后面的路还会从这一块旁边经过，所以要等路线生成到前面足够远（World.sync 到时候才调用这里）。
   */
  buildPeaks(world) {
    this.peaked = true;
    const tr = this.track;
    const peaks = placePeaks(tr, this.ci).filter(Boolean);
    if (!peaks.length) return;
    const mset = new InstancedSet(world.assets.mountain, peaks.length);
    peaks.forEach((mt, k) => {
      tr.toWorld(mt.s, mt.d, -PEAK_SINK, world._v);
      world._q.setFromEuler(world._e.set(0, hash(k * 5 + this.ci) * 6, 0));
      world._s.set(mt.r, mt.h, mt.r);
      world._m.compose(world._v, world._q, world._s);
      mset.set(k, world._m);
    });
    mset.commit();
    this.body.add(mset.group);
  }

  /** 上一局留下、已经冻硬的滑痕（每换一局重画一次） */
  buildTrail() {
    if (this.trailMesh) {
      this.body.remove(this.trailMesh);
      this.trailMesh.geometry.dispose();
      this.trailMesh = null;
    }
    this.trailMesh = buildFrozenTrail(this, this.world);
  }

  /** 重开一局：金币归位、扶正被撞倒的障碍、旗门光带重新出现 */
  reset() {
    this.knock.clear();
    this.coinHidden.fill(0);
    for (const r of this.gateRibbons) {
      r.mesh.visible = true;
    }
    for (const { obj } of this.movers) {
      obj.visible = false;
      obj.scale.setScalar(1);
    }
    for (const g of this.statics) g.slots.forEach((slot, o) => this.staticMatrix(g.set, g.tree, slot, o, 0));
    for (const g of this.statics) g.set.commit();
    this.awake = false;
  }

  /** 静态障碍的当前姿态（被撞倒时倒下并缩小） */
  staticMatrix(set, isTree, slot, o, progress) {
    const world = this.world;
    const tr = this.track;
    const tilt = isTree ? progress * 1.35 * (o.d >= 0 ? 1 : -1) : 0;
    const scale = isTree ? o.size : o.size * (1 - progress);
    tr.toWorld(o.s, o.d, tr.bankAt(o.s, o.d), world._v);
    world._q.setFromEuler(world._e.set(0, -tr.headingAt(o.s) + slot, -tilt));
    world._s.setScalar(Math.max(0.0001, scale));
    world._m.compose(world._v, world._q, world._s);
    set.set(slot, world._m);
  }

  /**
   * 每帧：把物理状态同步到画面。离玩家很远的分块只做一次“收起”，不再逐帧计算。
   * @param {object} run
   * @param {number} t 时间
   * @param {number} dt
   */
  sync(run, t, dt) {
    const near = this.s1 > run.s - 34 && this.s0 < run.s + 190;
    if (!near) {
      if (this.awake) this.sleep();
      return;
    }
    this.awake = true;
    const world = this.world;
    const tr = this.track;

    // —— 静态障碍：只更新正在倒下的那几个实例 ——
    for (const g of this.statics) {
      let dirty = false;
      for (const o of g.list) {
        if (!o.knocked) continue;
        const prev = this.knock.get(o) || 0;
        if (prev >= 1) continue;
        const p = Math.min(1, prev + dt * 2.5);
        this.knock.set(o, p);
        this.staticMatrix(g.set, g.tree, g.slots.get(o), o, p);
        dirty = true;
      }
      if (dirty) g.set.commit();
    }

    // —— 动态障碍（雪人、滚雪球）——
    for (const { obj, o } of this.movers) {
      const ds = o.s - run.s;
      if (ds < -24 || ds > 185) {
        obj.visible = false;
        continue;
      }
      const d = obstacleD(o, run.t);
      if (o.knocked) {
        const p = Math.min(1, (this.knock.get(o) || 0) + dt * 1.8);
        this.knock.set(o, p);
        tr.toWorld(o.s + p * 6, d, tr.bankAt(o.s, d) + p * 4, obj.position);
        obj.scale.setScalar(Math.max(0.001, 1 - p));
        obj.rotation.z += dt * 8;
        continue;
      }
      obj.visible = true;
      obj.scale.setScalar(1);
      tr.toWorld(o.s, d, tr.bankAt(o.s, d), obj.position);
      obj.rotation.set(0, -tr.headingAt(o.s) + Math.PI, 0);
      if (o.type === 'snowball') obj.userData.ball.rotation.z = -d / 1.25;
      else obj.rotation.z = Math.sin(run.t * o.speed * 2) * 0.08;
    }

    // —— 金币：转圈 + 上下浮动，被吃掉的缩没 ——
    const lo = run.s - 24, hi = run.s + 180;
    for (let k = 0; k < this.coins.length; k++) {
      const c = this.coins[k];
      if (c.taken) {
        if (!this.coinHidden[k]) this.hideCoin(k);
        continue;
      }
      if (c.s < lo || c.s > hi) continue;
      tr.toWorld(c.s, c.d, c.h + Math.sin(t * 3 + k) * 0.1, world._v);
      world._q.setFromEuler(world._e.set(0, t * 3 + k * 0.3 - tr.headingAt(c.s), 0));
      world._s.setScalar(1);
      world._m.compose(world._v, world._q, world._s);
      this.coinSet.set(k, world._m);
      if (this.coinHidden[k]) this.coinHidden[k] = 0;
    }
    this.coinSet.commit();

    // —— 鱼干 ——
    for (const { f, obj } of this.fish) {
      obj.visible = !f.taken;
      if (!obj.visible) continue;
      tr.toWorld(f.s, f.d, f.h + 0.2 + Math.sin(t * 2.5 + f.s) * 0.18, obj.position);
      obj.rotation.y = t * 2 + f.s;
    }

    // —— 旗门穿越反馈 ——
    for (const r of this.gateRibbons) if (r.mesh.visible && r.gate.passed) r.mesh.visible = false;

    if (this.spray) this.spray(run, t, true);
  }

  /** 离开可视窗口：金币、雪球、气雾一次性收起，之后再不为这块花时间 */
  sleep() {
    this.awake = false;
    for (let k = 0; k < this.coins.length; k++) this.hideCoin(k);
    this.coinSet.commit();
    for (const { obj } of this.movers) obj.visible = false;
    for (const { obj } of this.fish) obj.visible = false;
    if (this.spray) this.spray(null, 0, false);
  }

  hideCoin(k) {
    this.coinHidden[k] = 1;
    this.world._m.compose(this.world._v.set(0, -999, 0), this.world._q.identity(), this.world._s.setScalar(0.0001));
    this.coinSet.set(k, this.world._m);
  }

  /** 移出场景并释放这一块独占的资源（共享的几何体和缓存材质不动） */
  dispose() {
    const world = this.world;
    world.root.remove(this.body);
    const resources = new Set();
    this.body.traverse((object) => fromObject(object, world, resources));
    for (const resource of resources) resource.dispose();
    this.body.clear();
  }
}

/** 第 j 行朝第 i 行的那一侧：−1 左 / +1 右 */
function sideOf(track, j, x, z) {
  const dot = (x - track.cx[j]) * Math.cos(track.hd[j]) + (z - track.cz[j]) * Math.sin(track.hd[j]);
  return dot < 0 ? -1 : 1;
}

/** 把一个物体独占的几何体 / 材质 / 贴图收进 set（共享资源清单里的不算） */
function fromObject(object, world, set) {
  if (object.isInstancedMesh) object.dispose();
  if (object.geometry && !world.sharedGeo.has(object.geometry)) set.add(object.geometry);
  const mats = object.material ? (Array.isArray(object.material) ? object.material : [object.material]) : [];
  for (const material of mats) {
    if (world.sharedMat.has(material)) continue;
    if (material.map && !world.sharedTex.has(material.map)) set.add(material.map);
    set.add(material);
  }
}

export class World {
  /**
   * @param {THREE.Scene} scene 场景
   * @param {import('../core/trackdata.js').TrackData} track 赛道数据（无限雪山）
   * @param {object} theme 雪场皮肤（config.MAP_SKINS 的一项）
   */
  constructor(scene, track, theme) {
    this.scene = scene;
    this.track = track;
    this.mountain = track.mountain;
    this.theme = theme;
    this.night = !!theme.night;
    this.pipeTint = new THREE.Color(theme.card?.[0] ?? theme.sky);
    this.root = new THREE.Group();
    this.views = new Map();
    this.slingSpan = 6.4;
    this.lastS = 0;
    this.trails = null; // 雪橇滑痕（core/trail.SledTrails）：上一局冻硬的那一条会画在地形上
    this._v = new THREE.Vector3();
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._s = new THREE.Vector3();
    scene.add(this.root);
    this.makeAssets(theme);
    this.slingTier = slingTier(save.upgrades.sling);
    this.addSling();
    this.stream(0);
  }

  /** 换一张雪场皮肤：原地重建所有分块 */
  setTheme(theme) {
    for (const view of this.views.values()) view.dispose();
    this.views.clear();
    this.root.remove(this.slingPosts);
    this.slingPosts.traverse((o) => o.geometry && o.geometry.dispose());
    this.disposeAssets();
    this._flags?.clear();
    this.night = !!theme.night;
    this.pipeTint = new THREE.Color(theme.card?.[0] ?? theme.sky);
    this.theme = theme;
    this.makeAssets(theme);
    this.addSling();
    this.stream(this.lastS || 0, true);
  }

  /** 本世界独占的几何体 / 材质 / 贴图（销毁时释放；flatMat 缓存和通用贴图缓存不在其中） */
  makeAssets(theme) {
    this.assets = {};
    this.ownMats = []; // 自己 new 出来的材质（不在 flatMat 缓存里），换皮肤时要释放
    const dark = this.night;
    const terrainMap = trackTexture(theme.trackTex || 'corduroy');
    this.assets.terrain = new THREE.MeshLambertMaterial({ map: terrainMap, vertexColors: true, flatShading: true });
    // 冰面覆盖层：淡蓝、半透明、强镜面高光（speculative 是旧版里的拼写错误，three.js 不认，一直没有高光）
    this.assets.ice = new THREE.MeshPhongMaterial({
      color: dark ? 0x5f8fc0 : 0x9fe0ff, shininess: 120, specular: 0xffffff, transparent: true, opacity: 0.84,
    });
    this.assets.deep = flatMat(dark ? 0xdde6f7 : 0xffffff);
    // 压实的灯芯绒雪道：半透明的浅蓝灰，带着和雪道同一套的压纹；粉雪堆比深雪更乳白
    const packedMap = trackTexture('corduroy').clone();
    packedMap.needsUpdate = true;
    packedMap.repeat.set(1, 2.5);
    this.packedTex = packedMap;
    this.assets.packed = new THREE.MeshLambertMaterial({ map: packedMap, color: dark ? 0x8fa6c8 : 0xc3d4ea, transparent: true, opacity: 0.55, depthWrite: false });
    this.assets.powder = flatMat(dark ? 0xe4ecfb : 0xfdfaf4);
    // 冰晶管道的冰肋：一道半透明的拱，隔一段一道，远远就能看出是一根管子
    this.assets.rib = [{ geo: new THREE.TorusGeometry(14.6, 0.26, 5, 16, Math.PI), mat: flatMat(dark ? 0x9fc4e8 : 0xd6f4ff, { transparent: true, opacity: 0.6 }) }];
    this.seamMat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, vertexColors: true }); // 并排两路之间的接缝、U 形弯的鼻尖
    // 路段路面的冰光：整片湖面最亮最厚，冰川 / 隧道的冰面次之，冻雨草坡只是一层薄光，冻住的滑痕再淡一些
    const gloss = (color, opacity) => {
      const mat = new THREE.MeshPhongMaterial({ color, shininess: 150, specular: 0xffffff, transparent: true, opacity, depthWrite: false });
      this.ownMats.push(mat);
      return mat;
    };
    this.sheen = {
      ice: gloss(dark ? 0x5d90bb : 0x9fdcff, 0.5),
      lake: gloss(dark ? 0x6aa6d6 : 0x8fd3f5, 0.62),
      rime: gloss(dark ? 0x86b4cc : 0xc4ecff, 0.24),
      trail: gloss(dark ? 0x7fb8e6 : 0x8fe0ff, 0.55),
    };
    const boostTex = boostTexture();
    boostTex.wrapS = boostTex.wrapT = THREE.RepeatWrapping;
    this.boostTex = boostTex;
    this.assets.boost = new THREE.MeshBasicMaterial({ map: boostTex });
    this.assets.rampTop = flatMat(dark ? 0xc7d6f0 : 0xeaf6ff);
    this.assets.rampSide = flatMat(0xff7043);
    this.assets.tree = treeParts(theme);
    this.assets.rock = rockParts(theme);
    this.assets.mound = moundParts(theme);
    this.assets.mountain = mountainParts(theme);
    this.assets.coin = coinParts();
    this.assets.windsock = windsockParts();
    this.assets.lamp = [
      { geo: new THREE.CylinderGeometry(0.08, 0.1, 3.4, 6), mat: flatMat(0x263238), matrix: new THREE.Matrix4().makeTranslation(0, 1.7, 0) },
      { geo: new THREE.SphereGeometry(0.32, 8, 6), mat: flatMat(0xffe082), matrix: new THREE.Matrix4().makeTranslation(0, 3.5, 0) },
    ];
    // 路段类型的小模型（props.js）。icicle / serac 是路上的障碍，和 SOLID_BLOCKS 同名
    this.assets.icicle = iceSpikeParts();
    this.assets.serac = seracParts();
    this.assets.stalactite = icicleParts(); // 隧道洞顶垂下来的冰锥
    this.assets.crystal = crystalParts(dark ? 0x7fe4ff : 0x9df1ff);
    this.assets.grass = grassParts(false);
    this.assets.grassFrost = grassParts(true);
    this.assets.reed = reedParts();
    this.assets.pole = poleParts();
    this.assets.crag = wideRockParts(theme.rock ?? 0x6f8296);
    this.scenery = createSceneryAssets();
    // 共享资源清单：分块释放时跳过它们，只有换皮肤或 World 销毁时才真正释放
    this.sharedGeo = new Set();
    this.sharedTex = new Set([terrainMap]);
    this.sharedMat = new Set(this.ownMats);
    this.sharedMat.add(this.seamMat);
    const register = (parts) => {
      for (const p of parts) {
        this.sharedGeo.add(p.geo);
        this.sharedMat.add(p.mat);
      }
    };
    const shared = ['tree', 'rock', 'mound', 'mountain', 'coin', 'windsock', 'lamp', 'icicle', 'serac', 'stalactite', 'crystal', 'grass', 'grassFrost', 'reed', 'pole', 'crag', 'rib'];
    for (const key of shared) register(this.assets[key]);
    this.sharedTex.add(packedMap);
    this.sharedGeo.add(this.scenery.box);
    this.sharedGeo.add(this.scenery.puff);
    this.sharedMat.add(this.scenery.surface);
    this.sharedMat.add(this.scenery.light);
    // 地形、覆盖层、加速带、跳台的材质也是所有分块共用的
    for (const key of ['terrain', 'ice', 'boost', 'deep', 'powder', 'packed', 'rampTop', 'rampSide']) this.sharedMat.add(this.assets[key]);
  }

  /** 接上雪橇滑痕（进游戏时调用一次；新开一局后再调一次让上一局的滑痕显形） */
  setTrails(trails) {
    this.trails = trails;
    for (const view of this.views.values()) view.buildTrail();
  }

  /** 某种颜色的小旗部件（同色共享几何体） */
  flagParts(color) {
    this._flags ??= new Map();
    if (!this._flags.has(color)) {
      const parts = flagPartsOf(color);
      for (const p of parts) {
        this.sharedGeo.add(p.geo);
        this.sharedMat.add(p.mat);
      }
      this._flags.set(color, parts);
    }
    return this._flags.get(color);
  }

  /** 把物体放到赛道坐标 (s, d, h) 上，并朝向赛道前进方向（h 从雪道表面算，不含雪堤） */
  placeOnTrack(obj, s, d, h) {
    this.track.toWorld(s, d, h + this.track.bankAt(s, d), obj.position);
    obj.rotation.y = -this.track.headingAt(s);
  }

  /**
   * 上局纪录旗：立在雪道右边的雪堤上、上一局停下的地方（mile 是局内显示的距离；0 = 还没有纪录，收起来）。
   * 它只是路边的装饰，不参与碰撞；每一局开始时 Game.resetRun 摆一次，滑过它的时候游戏会报“超过上局纪录”
   */
  setRecord(mile) {
    if (!mile) {
      if (this.recordFlag) this.recordFlag.visible = false;
      return;
    }
    if (!this.recordFlag) {
      const flag = createFlag(0xffb300);
      flag.scale.setScalar(2.4);
      const plain = flatMat(0xffffff);
      const board = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.96, 0.08), [plain, plain, plain, plain, new THREE.MeshBasicMaterial(), new THREE.MeshBasicMaterial()]);
      board.name = 'recordBoard';
      board.position.y = 3.5;
      flag.add(board);
      this.recordFlag = flag;
      this.root.add(flag);
    }
    const board = this.recordFlag.getObjectByName('recordBoard');
    this.recordTex?.dispose();
    this.recordTex = textTexture(`上次纪录 ${mile} 米`, 512, 112, '#ffffff', '#e0a000');
    for (const face of board.material) {
      if (!face.isMeshBasicMaterial) continue;
      face.map = this.recordTex;
      face.needsUpdate = true;
    }
    const s = mile + SLING.startS;
    const d = this.track.widthAt(s) * 0.5 + 2.8;
    this.track.ensure(s + 4);
    this.track.toWorld(s, d, 0.15 + bankHeightAt(this.track, Math.floor(s), d), this.recordFlag.position);
    this.recordFlag.rotation.y = -this.track.headingAt(s);
    this.recordFlag.visible = true;
  }

  /** 换弹弓外观（升级弹弓后立刻换新样式） */
  setSlingTier(tier) {
    this.slingTier = tier;
    if (this.slingPosts) {
      this.root.remove(this.slingPosts);
      this.slingPosts.traverse((o) => o.geometry && o.geometry.dispose());
    }
    this.addSling();
  }

  addSling() {
    this.slingPosts = createSlingPosts(this.slingSpan, this.slingTier || slingTier(save.upgrades.sling));
    this.placeOnTrack(this.slingPosts, SLING.startS, 0, 0);
    this.root.add(this.slingPosts);
  }

  /** 脚下雪面的相对高度（影子贴地用，只管雪道内） */
  groundHeight(s, d) {
    return this.track.bankAt(s, d) + this.track.rampHeightAt(s, d);
  }

  /**
   * 让“身边”的几块保持就位：缺的补上（异步时每帧最多新建一块），多余的控制释放。
   * 路线会提前生成到前方 ROUTE_LOOKAHEAD 米 —— 地形让位和远山落点都要看那么远才定得下来，
   * 所以一块地形要等“它后面 690 米的路线已经生成出来”才建（否则就等下一帧）。
   * @param {number} s 玩家位置 @param {boolean} sync 是否一次生成完、一次建完（换皮肤时）
   */
  stream(s, sync = false) {
    const track = this.track;
    const want = s + ROUTE_LOOKAHEAD;
    if (track.mountain.s < want) {
      if (sync) track.ensure(want);
      else track.grow(track.mountain.s - 56 + GEN_PER_FRAME); // 匀着往前生成：每帧最多 GEN_PER_FRAME 米
    }
    const ci = Math.max(0, Math.floor(s / CHUNK_LEN));
    this.lastS = s;
    const lo = Math.max(0, ci - BEHIND), hi = ci + AHEAD;
    for (const [k, view] of this.views) {
      if (k < lo || k > hi) {
        view.dispose();
        this.views.delete(k);
      }
    }
    // 离玩家最近的那一块最先建，保证视野里永远是完整的
    const order = [];
    for (let k = lo; k <= hi; k++) if (!this.views.has(k)) order.push(k);
    order.sort((a, b) => Math.abs(a - ci) - Math.abs(b - ci));
    let built = 0;
    for (const k of order) {
      if (!track.capsFinalThrough((k + 1) * CHUNK_LEN)) continue; // 后面的路线还没生成到：下一帧再看
      this.views.set(k, new ChunkView(this, k));
      built++;
      if (!sync && built >= 1) break;
    }
  }

  /** 重开一局：所有分块里的金币、障碍、旗门恢复原样 */
  resetVisuals() {
    for (const view of this.views.values()) view.reset();
  }

  /** 每帧：按需加载分块、到时候了补摆远山，再把物理状态同步到各块 */
  sync(run, t, dt) {
    this.stream(run.s);
    const ready = this.mountain.s - PEAK_LOOKAHEAD;
    for (const view of this.views.values()) {
      if (!view.peaked && view.s1 <= ready) view.buildPeaks(this);
      view.sync(run, t, dt);
    }
    if (this.boostTex) this.boostTex.offset.y = -((t * 1.5) % 1);
  }

  /** 释放本世界的一切（离开这一关/换皮肤前调用） */
  dispose() {
    for (const view of this.views.values()) view.dispose();
    this.views.clear();
    this.root.traverse((object) => {
      if (object.isInstancedMesh) object.dispose();
      if (object.geometry) object.geometry.dispose();
      const mats = object.material ? (Array.isArray(object.material) ? object.material : [object.material]) : [];
      for (const material of mats) {
        if (material.isMeshLambertMaterial && !material.map && !material.emissiveIntensity) continue;
        if (material.map && !this.sharedTex.has(material.map)) material.map.dispose();
        material.dispose();
      }
    });
    this.disposeAssets();
    this.recordTex?.dispose();
    this.root.clear();
    this.scene.remove(this.root);
    this._flags?.clear();
  }

  disposeAssets() {
    for (const parts of Object.values(this.assets)) {
      if (Array.isArray(parts)) for (const p of parts) p.geo.dispose();
    }
    for (const key of ['terrain', 'ice', 'boost', 'packed', 'powder']) this.assets[key]?.dispose();
    this.ownMats?.forEach((mat) => mat.dispose());
    this.boostTex?.dispose();
    this.packedTex?.dispose();
    for (const parts of this._flags?.values() || []) for (const p of parts) p.geo.dispose();
    this.scenery?.box.dispose();
    this.scenery?.puff.dispose();
  }
}
