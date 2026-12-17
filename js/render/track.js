// =============================================================
// track.js —— 无限雪山的 3D 场景（按 128 米分块流式加载）
// 山没有尽头，所以场景只保留“身边”的几块：身后 1 块、身前 4 块（雾最远三百多米，4 块 = 512 米）。
// 每滑进新的一块就补建一块，滑出去的就整块释放；回到起点或切换雪场皮肤时原地重建。
// 每一块里有：地形网格、冰面/深雪覆盖层、加速带、跳台、旗门与里程拱门、障碍物、金币、鱼干、
// 路边树林、远山、夜间路灯、雪村小屋、弹跳垫、半管压边。
// =============================================================
import * as THREE from '../../vendor/three.module.min.js';
import { SLING, PHYS, MILESTONES, slingTier } from '../core/config.js';
import { save } from '../core/storage.js';
import { CHUNK_LEN, sliceRange } from '../core/levels.js';
import { obstacleD } from '../core/physics.js';
import { buildScenery, createSceneryAssets, createSpray } from './adventure.js';
import {
  flatMat, InstancedSet, treeParts, rockParts, moundParts, mountainParts, coinParts, createFish, createSnowman,
  createSnowball, createSlingPosts, createMarkerGate, boostTexture, trackTexture, flagParts as flagPartsOf, windsockParts, textTexture,
} from './models.js';

/** 跳台最高点的高度（物理起跳也从这个高度开始） */
export const RAMP_H = PHYS.rampHeight;
/** 身后保留的分块数：相机在身后约 10 米，商店预览时会回头看 */
const BEHIND = 1;
/** 身前保留的分块数 */
const AHEAD = 4;
/** 雪道表面的横向顶点数，加上两侧雪堤各 4 个 */
const COLS = 9;
const P = COLS + 8;
/** 每 100 米一块里程牌 */
const MARK_SMALL = 100;

/** 简单的确定性随机数（用于装饰物摆放，保证每次一样） */
function hash(n) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/** 路边的树、屋子长在地形带上的高度：离路边越远地势越高（和 profile() 里的雪堤断面一致） */
function bankHeight(off) {
  return off < 4 ? 1.4 : off < 12 ? 1.4 + ((off - 4) / 8) * 3.1 : 4.5 + ((off - 12) / 22) * 6.5;
}

const TAU = Math.PI * 2;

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
    this.track.ensure(this.s1 + 2);
    this.body = new THREE.Group();
    this.awake = false;
    this.knock = new Map();
    this.buildTerrain();
    this.buildZones();
    this.buildBoosts();
    this.buildRamps();
    this.buildMarkers();
    this.buildGates();
    this.buildObstacles();
    this.buildPickups();
    this.buildDecor();
    buildScenery(this, world);
    this.spray = createSpray(this, world);
    world.root.add(this.body);
  }

  /** 某个采样点的横断面：中间 9 个点在雪道表面上，两侧各 4 个点描述逐渐抬高的雪堤 */
  profile(i) {
    const tr = this.track;
    const half = tr.wd[i] * 0.5;
    const n = (k) => hash(i * 13 + k) - 0.5;
    const pts = [
      [-(half + 34), 11 + n(1) * 5, 1], [-(half + 12), 4.5 + n(2) * 2, 1], [-(half + 4), 1.5 + n(3) * 0.6, 1], [-(half + 1.2), 0.4, 1],
    ];
    for (let k = 0; k < COLS; k++) pts.push([-half + (2 * half * k) / (COLS - 1), 0, 0]);
    pts.push([half + 1.2, 0.4, 1], [half + 4, 1.5 + n(4) * 0.6, 1], [half + 12, 4.5 + n(5) * 2, 1], [half + 34, 11 + n(6) * 5, 1]);
    if (tr.hasBanks || tr.hasCamber) {
      for (const p of pts) {
        const lift = tr.bankAt(i, p[0] < -half ? -half : p[0] > half ? half : p[0]);
        if (lift > 0) p[1] += lift;
      }
    }
    return pts;
  }

  /** 这一块的地形网格（每 2 米一行；首尾两行和相邻分块重合，接缝处不会裂开） */
  buildTerrain() {
    const tr = this.track;
    const world = this.world;
    const theme = world.theme;
    const rows = [];
    for (let i = this.s0; i < this.s1; i += 2) rows.push(i);
    rows.push(this.s1);
    const count = rows.length;
    const cSnow = new THREE.Color(theme.snow);
    const cBank = new THREE.Color(world.night ? 0xb3c3e0 : 0xffffff);
    const tmp = new THREE.Color();
    const pos = new Float32Array(count * P * 3);
    const col = new Float32Array(count * P * 3);
    const uv = new Float32Array(count * P * 2);
    for (let r = 0; r < count; r++) {
      const i = rows[r];
      const pts = this.profile(i);
      const half = tr.wd[i] * 0.5;
      for (let c = 0; c < P; c++) {
        const [d, h, type] = pts[c];
        const k3 = (r * P + c) * 3;
        const k2 = (r * P + c) * 2;
        tr.toWorld(i, d, h, world._v);
        pos[k3] = world._v.x;
        pos[k3 + 1] = world._v.y;
        pos[k3 + 2] = world._v.z;
        uv[k2] = (d / Math.max(4, half)) * 1.6;
        uv[k2 + 1] = i / 6.5;
        tmp.copy(type === 0 ? cSnow : cBank);
        if (type === 0 && h > 0.35) tmp.lerp(world.pipeTint, Math.min(0.42, h * 0.11));
        const shade = 0.94 + hash(i * 7 + c) * 0.08;
        col[k3] = tmp.r * shade;
        col[k3 + 1] = tmp.g * shade;
        col[k3 + 2] = tmp.b * shade;
      }
    }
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
  }

  /** 生成一条贴着雪道的带状网格（冰面、深雪、加速带），只画落在本块范围内的那一段 */
  ribbon(from, to, d0, d1, lift, bump = null) {
    const tr = this.track;
    const steps = Math.max(1, Math.ceil(to - from));
    const cols = Math.max(1, Math.min(14, Math.ceil((d1 - d0) / 2)));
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

  /** 冰面、深雪、侧风区域的视觉表现（风向袋实例化） */
  buildZones() {
    const world = this.world;
    const socks = [];
    for (const z of this.world.mountain.zones) {
      if (z.s1 <= this.s0 || z.s0 >= this.s1) continue;
      const from = Math.max(z.s0, this.s0), to = Math.min(z.s1, this.s1);
      if (z.type === 'ice') {
        this.body.add(new THREE.Mesh(this.ribbon(from, to, z.d0, z.d1, 0.03), world.assets.ice));
      } else if (z.type === 'deep') {
        const bump = (s, d) => 0.15 + hash(Math.round(s * 3) * 31 + Math.round(d * 3)) * 0.4;
        this.body.add(new THREE.Mesh(this.ribbon(from, to, z.d0, z.d1, 0.05, bump), world.assets.deep));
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

  /** 在赛道位置放一个实例 */
  place(set, slot, s, d, lift, scale, world) {
    this.track.toWorld(s, d, this.track.bankAt(s, d) + lift, world._v);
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
      const geo = this.ribbon(from, to, b.d - b.w * 0.5, b.d + b.w * 0.5, 0.06);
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

  /** 里程牌与拱门：每 100 米路边一块牌子，每 500 米横跨雪道一道拱门，里程碑换成金色 */
  buildMarkers() {
    const world = this.world;
    const tr = this.track;
    for (const m of sliceRange(this.world.mountain.markers, this.s0, this.s1)) {
      if (m.big) {
        const gold = MILESTONES.some((x) => x.at === m.s);
        const gate = createMarkerGate(tr.widthAt(m.s), `${m.s} 米`, gold ? 0xffb300 : 0x1e88e5, gold ? '#e0a000' : '#1e88e5');
        world.placeOnTrack(gate, m.s, 0, 0);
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
        world.placeOnTrack(sign, m.s, off, 0);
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
        this.track.toWorld(f.s, f.d, this.track.bankAt(f.s, f.d), world._v);
        world._q.setFromEuler(world._e.set(0, -this.track.headingAt(f.s), 0));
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

  /** 障碍物：树/石头/雪包按种类合批；雪人、滚雪球是单独的网格，每帧动 */
  buildObstacles() {
    const world = this.world;
    const tr = this.track;
    const obs = sliceRange(this.world.mountain.obstacles, this.s0, this.s1);
    const groups = { tree: [], rock: [], mound: [], mover: [] };
    for (const o of obs) groups[o.type === 'snowman' || o.type === 'snowball' ? 'mover' : o.type === 'tree' ? 'tree' : o.type === 'rock' ? 'rock' : 'mound'].push(o);
    this.statics = [];
    for (const kind of ['tree', 'rock', 'mound']) {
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

  /** 装饰：按空间分块实例化生态树林、远山、夜间路灯 */
  buildDecor() {
    const world = this.world;
    const tr = this.track;
    const m = this.world.mountain;
    const spots = [];
    const inVillage = (s) => m.villages.some((v) => Math.abs(s - v.s) < 26);
    for (let s = this.s0 + 4; s < this.s1; s += 4.8) {
      const i = Math.floor(s);
      const half = tr.wd[i] * 0.5;
      for (const side of [-1, 1]) {
        if (hash(s * 3 + side) < 0.36 || inVillage(s)) continue;
        const off = 3.5 + hash(s * 5 + side * 7) * 26;
        spots.push({ s, d: side * (half + off), h: bankHeight(off) - 0.2, sc: 0.8 + hash(s * 11 + side) * 0.9 });
      }
    }
    for (const t of sliceRange(m.trees, this.s0, this.s1)) {
      spots.push({ s: t.s, d: t.d, h: bankHeight(Math.abs(t.d) - tr.widthAt(t.s) * 0.5) - 0.2, sc: t.size });
    }
    if (spots.length) {
      const set = new InstancedSet(world.assets.tree, spots.length);
      spots.forEach((t, k) => {
        tr.toWorld(t.s, t.d, t.h + tr.bankAt(t.s, t.d), world._v);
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

    // —— 远山 ——
    const mts = [];
    for (const side of [-1, 1]) {
      for (let k = 0; k < 3; k++) {
        const n = this.ci * 31 + k * 7 + (side > 0 ? 3 : 0);
        mts.push({
          s: this.s0 + hash(n) * 128,
          d: side * (95 + hash(n + 1) * 110),
          r: 50 + hash(n + 2) * 55,
          hgt: 60 + hash(n + 3) * 95,
        });
      }
    }
    const mset = new InstancedSet(world.assets.mountain, mts.length);
    mts.forEach((mt, k) => {
      tr.toWorld(mt.s, mt.d, -32, world._v);
      world._q.setFromEuler(world._e.set(0, hash(k * 5 + this.ci) * 6, 0));
      world._s.set(mt.r, mt.hgt, mt.r);
      world._m.compose(world._v, world._q, world._s);
      mset.set(k, world._m);
    });
    mset.commit();
    this.body.add(mset.group);

    // —— 夜间路灯 ——
    if (world.night) {
      const lamps = [];
      for (let s = this.s0; s < this.s1; s += 28) {
        const side = Math.floor(s / 28) % 2 ? 1 : -1;
        const half = tr.widthAt(s) * 0.5;
        const off = side * (half + 1.6);
        lamps.push({ s, d: off, h: 0.6 });
      }
      const lset = new InstancedSet(world.assets.lamp, lamps.length);
      lamps.forEach((l, k) => this.place(lset, k, l.s, l.d, l.h, 1, world));
      lset.commit();
      for (const p of lset.parts) p.im.frustumCulled = true;
      this.body.add(lset.group);
    }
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
    this.body.traverse((object) => {
      if (object.isInstancedMesh) object.dispose();
      if (object.geometry && !world.sharedGeo.has(object.geometry)) resources.add(object.geometry);
      const mats = object.material ? (Array.isArray(object.material) ? object.material : [object.material]) : [];
      for (const material of mats) {
        if (world.sharedMat.has(material)) continue;
        if (material.map && !world.sharedTex.has(material.map)) resources.add(material.map);
        resources.add(material);
      }
    });
    for (const resource of resources) resource.dispose();
    this.body.clear();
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
    this._v = new THREE.Vector3();
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._s = new THREE.Vector3();
    scene.add(this.root);
    this.makeAssets(theme);
    this.slingTier = slingTier(save.upgrades.sling);
    this.addSling();
    this.stream(0, true);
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
    const terrainMap = trackTexture(theme.trackTex || 'corduroy');
    this.assets.terrain = new THREE.MeshLambertMaterial({ map: terrainMap, vertexColors: true, flatShading: true });
    this.assets.ice = new THREE.MeshPhongMaterial({
      color: this.night ? 0x5f8fc0 : 0x9fe0ff, shininess: 120, specular: 0xffffff, transparent: true, opacity: 0.84,
    });
    this.assets.deep = flatMat(this.night ? 0xdde6f7 : 0xffffff);
    const boostTex = boostTexture();
    boostTex.wrapS = boostTex.wrapT = THREE.RepeatWrapping;
    this.boostTex = boostTex;
    this.assets.boost = new THREE.MeshBasicMaterial({ map: boostTex });
    this.assets.rampTop = flatMat(this.night ? 0xc7d6f0 : 0xeaf6ff);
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
    this.scenery = createSceneryAssets();
    // 共享资源清单：分块释放时跳过它们，只有换皮肤或 World 销毁时才真正释放
    this.sharedGeo = new Set();
    this.sharedTex = new Set([terrainMap]);
    this.sharedMat = new Set();
    const register = (parts) => {
      for (const p of parts) {
        this.sharedGeo.add(p.geo);
        this.sharedMat.add(p.mat);
      }
    };
    for (const key of ['tree', 'rock', 'mound', 'mountain', 'coin', 'windsock', 'lamp']) register(this.assets[key]);
    this.sharedGeo.add(this.scenery.box);
    this.sharedGeo.add(this.scenery.puff);
    this.sharedMat.add(this.scenery.surface);
    this.sharedMat.add(this.scenery.light);
    // 地形、覆盖层、加速带、跳台的材质也是所有分块共用的
    for (const key of ['terrain', 'ice', 'boost', 'deep', 'rampTop', 'rampSide']) this.sharedMat.add(this.assets[key]);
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

  /** 把物体放到赛道坐标 (s, d, h) 上，并朝向赛道前进方向 */
  placeOnTrack(obj, s, d, h) {
    this.track.toWorld(s, d, h + this.track.bankAt(s, d), obj.position);
    obj.rotation.y = -this.track.headingAt(s);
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

  /** 路边的树、屋子长在雪堤上的高度 */
  bankHeight(off) {
    return bankHeight(off);
  }

  /** 脚下雪面的相对高度（影子贴地用） */
  groundHeight(s, d) {
    return this.track.bankAt(s, d) + this.track.rampHeightAt(s, d);
  }

  /**
   * 让“身边”的几块保持就位：缺的补上（异步时每帧最多新建一块），多余的控制释放。
   * @param {number} s 玩家位置 @param {boolean} sync 是否一次建完（回到起点、换皮肤时）
   */
  stream(s, sync = false) {
    this.track.ensure(s + 4);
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
      this.views.set(k, new ChunkView(this, k));
      built++;
      if (!sync && built >= 1) break;
    }
  }

  /** 重开一局：所有分块里的金币、障碍、旗门恢复原样 */
  resetVisuals() {
    for (const view of this.views.values()) view.reset();
  }

  /** 每帧：按需加载分块，再把物理状态同步到各块 */
  sync(run, t, dt) {
    this.stream(run.s);
    if (this.boostTex) this.boostTex.offset.y = -((t * 1.5) % 1);
    for (const view of this.views.values()) view.sync(run, t, dt);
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
    this.root.clear();
    this.scene.remove(this.root);
    this._flags?.clear();
  }

  disposeAssets() {
    for (const parts of Object.values(this.assets)) {
      if (!Array.isArray(parts)) continue;
      for (const p of parts) p.geo.dispose();
    }
    for (const key of ['terrain', 'ice', 'boost']) this.assets[key]?.dispose();
    this.boostTex?.dispose();
    for (const parts of this._flags?.values() || []) for (const p of parts) p.geo.dispose();
    this.scenery?.box.dispose();
    this.scenery?.puff.dispose();
  }
}
