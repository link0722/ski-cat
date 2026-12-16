// =============================================================
// track.js —— 根据关卡数据搭建 3D 场景（分块视锥剔除 + 程序化雪道纹理 + 增量同步）
// 包括：128m 分块雪道地形、主题表面贴图、冰面/深雪覆盖层、加速带、合批跳台、
//       旗门回转拱门、终点门、障碍物、金币、鱼干、生态树林、远山、夜间路灯等。
// =============================================================
import * as THREE from '../../vendor/three.module.min.js';
import { SLING, PHYS, slingTier } from '../core/config.js';
import { save } from '../core/storage.js';
import { obstacleD } from '../core/physics.js';
import { buildAdventure } from './adventure.js';
import {
  flatMat, InstancedSet, treeParts, rockParts, mountainParts, coinParts, createFish, createSnowman,
  createSnowball, createSlingPosts, createFinishGate, boostTexture, moundParts, trackTexture,
  flagParts, windsockParts,
} from './models.js';

/** 跳台最高点的高度（物理起跳也从这个高度开始） */
export const RAMP_H = PHYS.rampHeight;
/** 地形与树林空间分块长度（米），开启视锥剔除只渲染屏幕可见区块 */
const CHUNK_LEN = 128;

/** 简单的确定性随机数（用于装饰物摆放，保证每次一样） */
function hash(n) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/** 路边的树长在地形带上的高度：离路边越远地势越高（和 profile() 里的雪堤断面一致） */
function bankHeight(off) {
  return off < 4 ? 1.4 : off < 12 ? 1.4 + ((off - 4) / 8) * 3.1 : 4.5 + ((off - 12) / 22) * 6.5;
}

export class World {
  /**
   * @param {THREE.Scene} scene 场景
   * @param {object} level 关卡数据
   * @param {import('../core/trackdata.js').TrackData} track 赛道数据
   */
  constructor(scene, level, track) {
    this.scene = scene;
    this.level = level;
    this.track = track;
    this.root = new THREE.Group();
    this.night = !!level.chapter.night;
    this.theme = level.chapter;
    this.hasBanks = track.hasBanks;
    this._v = new THREE.Vector3();
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._s = new THREE.Vector3();
    this.knockAnim = new Map();
    this._obsReady = false;
    this._coinHidden = null;
    this._lastCoinRange = [-1, -1];
    this.build();
    scene.add(this.root);
  }

  /** 搭建整关场景 */
  build() {
    this.buildTerrain();
    this.buildZones();
    this.buildBoosts();
    this.buildRamps();
    this.buildObstacles();
    this.buildCoins();
    this.buildGatesAndFlags();
    this.buildDecor();
    // 终点门
    const gate = createFinishGate(this.track.widthAt(this.level.finishS));
    this.placeOnTrack(gate, this.level.finishS, 0, 0);
    this.root.add(gate);
    // 弹弓木桩（样式随弹弓升级等级变化）
    this.slingSpan = 6.4;
    this.setSlingTier(slingTier(save.upgrades.sling));
  }

  /**
   * 更换弹弓外观（升级弹弓后立刻换成新样式）
   * @param {object} tier config.SLING_TIERS 的一项
   */
  setSlingTier(tier) {
    if (this.slingPosts) {
      this.root.remove(this.slingPosts);
      this.slingPosts.traverse((o) => o.geometry && o.geometry.dispose());
    }
    this.slingTier = tier;
    this.slingPosts = createSlingPosts(this.slingSpan, tier);
    this.placeOnTrack(this.slingPosts, SLING.startS, 0, 0);
    this.root.add(this.slingPosts);
  }

  /** 把物体放到赛道的 (s, d, h) 位置，并朝向赛道前进方向 */
  placeOnTrack(obj, s, d, h) {
    this.track.toWorld(s, d, h + this.track.bankAt(s, d), obj.position);
    obj.rotation.y = -this.track.headingAt(s);
  }

  /**
   * 计算某个采样点的横截面（从左到右的若干个点）
   * @param {number} i 采样下标
   * @returns {Array<[number, number, number]>} [横向d, 高度h, 颜色类型]
   */
  profile(i, gap = this.track.gap[i] === 1) {
    const tr = this.track;
    const half = tr.wd[i] * 0.5;
    const cliff = tr.edge[i] === 1;
    const n = (k) => hash(i * 13 + k) - 0.5;
    let pts;
    if (cliff) {
      pts = [
        [-(half + 34), -38 + n(1) * 4, 2], [-(half + 10), -36 + n(2) * 3, 2], [-(half + 2.2), -24 + n(3) * 3, 2], [-(half + 0.5), -0.6, 2],
        [-half, 0, 1], [-half * 0.5, 0, 0], [0, 0, 0], [half * 0.5, 0, 0], [half, 0, 1],
        [half + 0.5, -0.6, 2], [half + 2.2, -24 + n(4) * 3, 2], [half + 10, -36 + n(5) * 3, 2], [half + 34, -38 + n(6) * 4, 2],
      ];
    } else {
      pts = [
        [-(half + 34), 11 + n(1) * 5, 1], [-(half + 12), 4.5 + n(2) * 2, 1], [-(half + 4), 1.5 + n(3) * 0.6, 1], [-(half + 1.2), 0.4, 1],
        [-half, 0, 0], [-half * 0.5, 0, 0], [0, 0, 0], [half * 0.5, 0, 0], [half, 0, 0],
        [half + 1.2, 0.4, 1], [half + 4, 1.5 + n(4) * 0.6, 1], [half + 12, 4.5 + n(5) * 2, 1], [half + 34, 11 + n(6) * 5, 1],
      ];
    }
    if (this.hasBanks) {
      const surface = [];
      for (let column = -8; column <= 8; column++) surface.push([(half * column) / 8, 0, 0]);
      pts.splice(4, 5, ...surface);
    }
    const right = pts.length - 5;
    if (gap) {
      pts[3] = [-half - 0.55, -0.85, 2];
      pts[right + 1] = [half + 0.55, -0.85, 2];
      for (let column = 4; column <= right; column++) pts[column] = [pts[column][0], -34 + n(10 + column) * 2, 3];
    } else if (this.hasBanks || tr.hasCamber) {
      for (let k = 0; k < pts.length; k++) {
        const point = pts[k];
        const lift = tr.bankAt(i, Math.max(-half, Math.min(half, point[0])));
        if (lift > 0) point[1] += lift;
      }
    }
    return pts;
  }

  /** 生成 128m 分块雪道地形网格（含程序化主题雪道贴图 + 烘焙阴影 + 视锥剔除） */
  buildTerrain() {
    const tr = this.track;
    const rows = [];
    for (let index = 0; index < tr.n; index++) {
      const gap = tr.gap[index] === 1;
      if (index && tr.gap[index] !== tr.gap[index - 1]) {
        rows.push([index, !gap], [index, gap]);
      } else if (index % 2 === 0 || index === tr.n - 1 || (this.hasBanks && tr.bankAt(index, tr.wd[index]))) {
        rows.push([index, gap]);
      }
    }
    const P = this.hasBanks ? 25 : 13;
    const theme = this.level.chapter;
    const cSnow = new THREE.Color(theme.snow);
    const cBank = new THREE.Color(this.night ? 0xb3c3e0 : 0xffffff);
    const cRock = new THREE.Color(theme.rock ?? (this.night ? 0x3c4660 : 0x647797));
    const cDeep = new THREE.Color(this.night ? 0x08122d : 0x143361);
    const pipeTint = new THREE.Color(theme.card?.[0] ?? theme.sky);
    const shadow = new THREE.Color(this.night ? 0x495880 : 0x7594c2);
    const tmp = new THREE.Color();

    // 共享带主题雪道纹理的材质（不销毁缓存贴图）
    const tex = trackTexture(theme.trackTex || 'corduroy');
    const terrainMat = new THREE.MeshLambertMaterial({
      map: tex,
      vertexColors: true,
      flatShading: true,
    });
    terrainMat.userData.sharedMap = true;

    // 按 CHUNK_LEN 分块生成独立 Mesh，GPU 可对视野外路段执行完整视锥剔除
    let startR = 0;
    while (startR < rows.length - 1) {
      const startS = rows[startR][0];
      let endR = startR + 1;
      while (endR < rows.length - 1 && rows[endR][0] - startS < CHUNK_LEN) endR++;
      const countR = endR - startR + 1;
      const pos = new Float32Array(countR * P * 3);
      const col = new Float32Array(countR * P * 3);
      const uv = new Float32Array(countR * P * 2);

      for (let localR = 0; localR < countR; localR++) {
        const [i, gap] = rows[startR + localR];
        const pts = this.profile(i, gap);
        const half = tr.wd[i] * 0.5;
        const cover = this.level.structures?.find((deck) => i >= deck.s0 && i <= deck.s1 && deck.h > 0.5);
        const darkness = cover ? Math.min(1, (i - cover.s0) / 4, (cover.s1 - i) / 4) : 0;
        for (let c = 0; c < P; c++) {
          const [d, h, type] = pts[c];
          const k3 = (localR * P + c) * 3;
          const k2 = (localR * P + c) * 2;
          tr.toWorld(i, d, h, this._v);
          pos[k3] = this._v.x;
          pos[k3 + 1] = this._v.y;
          pos[k3 + 2] = this._v.z;
          uv[k2] = (d / Math.max(4, half)) * 1.6;
          uv[k2 + 1] = i / 6.5;

          tmp.copy(type === 0 ? cSnow : type === 1 ? cBank : type === 2 ? cRock : cDeep);
          if (type === 0 && h > 0.35) tmp.lerp(pipeTint, Math.min(0.42, h * 0.11));
          if (cover && type === 0) {
            const inside = cover.w * 0.5 - Math.abs(d - cover.d);
            const strength = cover.type === 'tunnel' ? 0.83 : 0.36;
            tmp.lerp(shadow, darkness * strength * Math.max(0, Math.min(1, (inside + 1) / 1.5)));
          }
          const shade = 0.94 + hash(i * 7 + c) * 0.08;
          col[k3] = tmp.r * shade;
          col[k3 + 1] = tmp.g * shade;
          col[k3 + 2] = tmp.b * shade;
        }
      }

      const idx = new Uint32Array((countR - 1) * (P - 1) * 6);
      let p = 0;
      for (let r = 0; r < countR - 1; r++) {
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
      const mesh = new THREE.Mesh(geo, terrainMat);
      mesh.frustumCulled = true;
      this.root.add(mesh);

      startR = endR;
    }
  }

  /** 生成一条贴着赛道的带状网格（用于冰面、深雪、加速带等覆盖层） */
  ribbon(s0, s1, d0, d1, lift, bump = null, cols = 1) {
    const tr = this.track;
    const step = 1;
    if (this.hasBanks) cols = Math.max(cols, Math.min(16, Math.ceil(d1 - d0)));
    const rows = Math.max(1, Math.ceil((s1 - s0) / step));
    const pos = [];
    const uv = [];
    for (let r = 0; r <= rows; r++) {
      const s = s0 + ((s1 - s0) * r) / rows;
      const half = tr.widthAt(s) * 0.5 + 0.8;
      const a = Math.max(d0, -half), b = Math.min(d1, half);
      for (let c = 0; c <= cols; c++) {
        const d = a + ((b - a) * c) / cols;
        const edge = c === 0 || c === cols || r === 0 || r === rows;
        tr.toWorld(s, d, tr.bankAt(s, d) + lift + (bump && !edge ? bump(s, d) : 0), this._v);
        pos.push(this._v.x, this._v.y, this._v.z);
        uv.push(c / cols, (s - s0) / 4);
      }
    }
    const idx = [];
    for (let r = 0; r < rows; r++) {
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
    return geo;
  }

  /** 冰面、深雪、侧风区域的视觉表现（风向袋全量实例化，仅 2 Draw Call） */
  buildZones() {
    const iceMat = new THREE.MeshPhongMaterial({
      color: this.night ? 0x5f8fc0 : 0x9fe0ff, shininess: 120, specular: 0xffffff, transparent: true, opacity: 0.84,
    });
    const deepMat = flatMat(this.night ? 0xdde6f7 : 0xffffff);
    const socks = [];
    for (const z of this.level.zones) {
      if (z.type === 'ice') {
        this.root.add(new THREE.Mesh(this.ribbon(z.s0, z.s1, z.d0, z.d1, 0.03), iceMat));
      } else if (z.type === 'deep') {
        const bump = (s, d) => 0.15 + hash(Math.round(s * 3) * 31 + Math.round(d * 3)) * 0.4;
        const cols = Math.max(2, Math.round((z.d1 - z.d0) / 1.2));
        this.root.add(new THREE.Mesh(this.ribbon(z.s0, z.s1, z.d0, z.d1, 0.05, bump, cols), deepMat));
      } else if (z.type === 'wind') {
        for (let s = z.s0; s < z.s1; s += 36) {
          socks.push([s, -1, Math.sign(z.strength)], [s + 18, 1, Math.sign(z.strength)]);
        }
      }
    }
    if (socks.length) {
      const wset = new InstancedSet(windsockParts(), socks.length);
      for (let k = 0; k < socks.length; k++) {
        const [s, side, dir] = socks[k];
        if (s > this.track.length - 4) {
          this._s.setScalar(0.0001);
          this._m.compose(this._v.set(0, -999, 0), this._q.identity(), this._s);
          wset.set(k, this._m);
          continue;
        }
        const half = this.track.widthAt(s) * 0.5;
        const off = side * (half + 1.5);
        this.track.toWorld(s, off, 0.3 + this.track.bankAt(s, off), this._v);
        const yaw = -this.track.headingAt(s) + (dir < 0 ? Math.PI : 0);
        this._q.setFromEuler(this._e.set(0, yaw, 0));
        this._s.setScalar(1);
        this._m.compose(this._v, this._q, this._s);
        wset.set(k, this._m);
      }
      wset.commit();
      this.root.add(wset.group);
    }
  }

  /** 加速带 */
  buildBoosts() {
    if (!this.level.boosts.length) return;
    const tex = boostTexture();
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    this.boostTex = tex;
    const mat = new THREE.MeshBasicMaterial({ map: tex });
    for (const b of this.level.boosts) {
      const geo = this.ribbon(b.s, b.s + b.len, b.d - b.w * 0.5, b.d + b.w * 0.5, 0.06);
      this.root.add(new THREE.Mesh(geo, mat));
    }
  }

  /** 跳台合批：将整关所有跳台合并为 2 个 Mesh（顶面 + 橙色警示侧面） */
  buildRamps() {
    if (!this.level.ramps.length) return;
    const topMat = flatMat(this.night ? 0xc7d6f0 : 0xeaf6ff);
    const sideMat = flatMat(0xff7043);
    const topPos = [], topIdx = [];
    const sidePos = [], sideIdx = [];
    const P = (s, d, h) => {
      this.track.toWorld(s, d, h + this.track.bankAt(s, d), this._v);
      return [this._v.x, this._v.y, this._v.z];
    };
    const addQuad = (p1, p2, p3, p4) => {
      const base = sidePos.length / 3;
      sidePos.push(...p1, ...p2, ...p3, ...p4);
      sideIdx.push(base, base + 1, base + 2, base, base + 2, base + 3, base, base + 2, base + 1, base, base + 3, base + 2);
    };

    for (const r of this.level.ramps) {
      const N = 8;
      const baseTop = topPos.length / 3;
      for (let k = 0; k <= N; k++) {
        const t = k / N;
        const s = r.s + r.len * t;
        const h = RAMP_H * t;
        for (const sd of [-1, 1]) {
          const offset = r.d + sd * r.w * 0.5;
          this.track.toWorld(s, offset, h + this.track.bankAt(s, offset), this._v);
          topPos.push(this._v.x, this._v.y, this._v.z);
        }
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
          addQuad(P(sA, d, 0), P(sB, d, 0), P(sB, d, hB), P(sA, d, hA));
        }
      }
      const sE = r.s + r.len;
      addQuad(P(sE, r.d - r.w * 0.5, 0), P(sE, r.d + r.w * 0.5, 0), P(sE, r.d + r.w * 0.5, RAMP_H), P(sE, r.d - r.w * 0.5, RAMP_H));
    }

    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.Float32BufferAttribute(topPos, 3));
    tg.setIndex(topIdx);
    tg.computeVertexNormals();
    this.root.add(new THREE.Mesh(tg, topMat));

    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(sidePos, 3));
    sg.setIndex(sideIdx);
    sg.computeVertexNormals();
    this.root.add(new THREE.Mesh(sg, sideMat));
  }

  /** 某位置的跳台视觉高度 */
  rampOffset(s, d) {
    return this.track.rampHeightAt(s, d);
  }

  /** 旗门回转与小旗（按红/蓝两色 InstancedSet 合批 + 顶部指引横带） */
  buildGatesAndFlags() {
    const flags = this.level.flags || [];
    const byColor = new Map();
    for (const f of flags) {
      let arr = byColor.get(f.color);
      if (!arr) {
        arr = [];
        byColor.set(f.color, arr);
      }
      arr.push(f);
    }
    for (const [color, list] of byColor) {
      const fset = new InstancedSet(flagParts(color), list.length);
      for (let k = 0; k < list.length; k++) {
        const f = list[k];
        this.track.toWorld(f.s, f.d, this.track.bankAt(f.s, f.d), this._v);
        this._q.setFromEuler(this._e.set(0, -this.track.headingAt(f.s), 0));
        this._s.setScalar(1);
        this._m.compose(this._v, this._q, this._s);
        fset.set(k, this._m);
      }
      fset.commit();
      this.root.add(fset.group);
    }

    // 回转门顶部发光引导丝带，便于高速提前读线
    this.gateRibbons = [];
    const gates = this.level.gates || [];
    for (let i = 0; i < gates.length; i++) {
      const g = gates[i];
      const geo = new THREE.PlaneGeometry(g.w, 0.32);
      const mat = new THREE.MeshBasicMaterial({
        color: g.color, transparent: true, opacity: 0.48, side: THREE.DoubleSide, depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      this.placeOnTrack(mesh, g.s, g.d, 1.55);
      this.root.add(mesh);
      this.gateRibbons.push({ gateIdx: i, mesh, passed: false });
    }
  }

  /** 障碍物：静态树/石头/雪包在建关时一次性上传，运行时仅更新被撞倒的障碍 */
  buildObstacles() {
    const obs = this.level.obstacles;
    this.treeIdx = [];
    this.rockIdx = [];
    this.moundIdx = [];
    this.staticLookup = new Map(); // obsIndex -> { set, slot, isTree }
    obs.forEach((o, i) => {
      if (o.type === 'tree') this.treeIdx.push(i);
      else if (o.type === 'rock') this.rockIdx.push(i);
      else if (o.type === 'mound') this.moundIdx.push(i);
    });
    this.trees = new InstancedSet(treeParts(this.theme), this.treeIdx.length);
    this.rocks = new InstancedSet(rockParts(this.theme), this.rockIdx.length);
    this.mounds = new InstancedSet(moundParts(this.theme), this.moundIdx.length);
    this.root.add(this.trees.group, this.rocks.group, this.mounds.group);
    this.movers = [];
    obs.forEach((o, i) => {
      if (o.type === 'snowman' || o.type === 'snowball') {
        const obj = o.type === 'snowman' ? createSnowman() : createSnowball();
        this.root.add(obj);
        this.movers.push({ i, obj, s: o.s });
      }
    });
    // 建立索引（注意 physics.createRun 会按 s 排序 obstacles，sync 首次按 run.obstacles 对齐）
    this._obsReady = false;
  }

  /** 一次性初始化静态障碍矩阵 */
  _initStaticObstacles(run) {
    this.treeIdx = [];
    this.rockIdx = [];
    this.moundIdx = [];
    this.moverMap = [];
    let moverSlot = 0;
    for (let i = 0; i < run.obstacles.length; i++) {
      const o = run.obstacles[i];
      if (o.type === 'tree') this.treeIdx.push(i);
      else if (o.type === 'rock') this.rockIdx.push(i);
      else if (o.type === 'mound') this.moundIdx.push(i);
      else if (o.type === 'snowman' || o.type === 'snowball') {
        if (this.movers[moverSlot]) {
          this.moverMap.push({ i, obj: this.movers[moverSlot].obj, s: o.s });
          moverSlot++;
        }
      }
    }
    const initSet = (set, list) => {
      for (let k = 0; k < list.length; k++) {
        const oi = list[k];
        const o = run.obstacles[oi];
        this.track.toWorld(o.s, o.d, this.track.bankAt(o.s, o.d), this._v);
        this._q.setFromEuler(this._e.set(0, -this.track.headingAt(o.s) + oi, 0));
        this._s.setScalar(o.size);
        this._m.compose(this._v, this._q, this._s);
        set.set(k, this._m);
      }
      if (list.length) set.commit();
    };
    initSet(this.trees, this.treeIdx);
    initSet(this.rocks, this.rockIdx);
    initSet(this.mounds, this.moundIdx);
    this._obsReady = true;
  }

  /** 重置局内静态障碍与门丝带状态（重开本关时调用） */
  resetVisuals() {
    this.knockAnim.clear();
    this._obsReady = false;
    this._lastCoinRange = [-1, -1];
    if (this._coinHidden) this._coinHidden.fill(0);
    for (const r of this.gateRibbons) {
      r.passed = false;
      r.mesh.visible = true;
      r.mesh.material.opacity = 0.48;
    }
  }

  /** 金币（实例化）和鱼干 */
  buildCoins() {
    this.coinSet = new InstancedSet(coinParts(), this.level.coins.length);
    this.root.add(this.coinSet.group);
    this._coinHidden = new Uint8Array(this.level.coins.length);
    // 先将所有金币隐藏到视界外，进入可视窗口再增量更新
    this._s.setScalar(0.0001);
    this._m.compose(this._v.set(0, -999, 0), this._q.identity(), this._s);
    for (let k = 0; k < this.level.coins.length; k++) this.coinSet.set(k, this._m);
    this.coinSet.commit();

    this.fishObjs = this.level.fish.map(() => {
      const f = createFish();
      this.root.add(f);
      return f;
    });
  }

  /** 装饰：按空间分块实例化生态树林、远山、悬崖警示杆、夜间路灯 */
  buildDecor() {
    const tr = this.track;
    const clear = (x, z, s, pad) => {
      for (let i = 0; i < tr.n; i += 4) {
        if (Math.abs(i - s) < 110) continue;
        const dx = tr.cx[i] - x, dz = tr.cz[i] - z;
        const r = tr.wd[i] * 0.5 + pad;
        if (dx * dx + dz * dz < r * r) return false;
      }
      return true;
    };

    const { cabins, sync } = buildAdventure(this, clear, bankHeight);
    this.syncAdventure = sync;

    // —— 两侧生态树林（按 180m 空间分块以启用视锥剔除） ——
    const spots = [];
    for (let s = 4; s < tr.length; s += 4.8) {
      const i = Math.floor(s);
      const half = tr.wd[i] * 0.5;
      for (const side of [-1, 1]) {
        if (hash(s * 3 + side) < 0.36) continue;
        const off = 3.5 + hash(s * 5 + side * 7) * 26;
        const h = tr.edge[i] === 1 ? -36 : bankHeight(off);
        spots.push({ s, d: side * (half + off), h: h - 0.2, sc: 0.8 + hash(s * 11 + side) * 0.9 });
      }
    }
    for (const t of this.level.trees || []) {
      spots.push({ s: t.s, d: t.d, h: bankHeight(Math.abs(t.d) - tr.widthAt(t.s) * 0.5) - 0.2, sc: t.size });
    }
    const treeChunks = new Map();
    for (const t of spots) {
      if (tr.isGap(t.s)) continue;
      if (this.level.structures?.some((deck) => deck.type === 'tunnel' && t.s >= deck.s0 - 2 && t.s <= deck.s1 + 2 && Math.abs(t.d - deck.d) < deck.w * 0.5 + 5)) continue;
      tr.toWorld(t.s, t.d, t.h + tr.bankAt(t.s, t.d), this._v);
      if (cabins.some((cabin) => (cabin.x - this._v.x) ** 2 + (cabin.z - this._v.z) ** 2 < 31.36)) continue;
      if (!clear(this._v.x, this._v.z, t.s, 1.5)) continue;
      const ck = Math.floor(t.s / 180);
      let list = treeChunks.get(ck);
      if (!list) {
        list = [];
        treeChunks.set(ck, list);
      }
      list.push({ x: this._v.x, y: this._v.y, z: this._v.z, sc: t.sc, s: t.s });
    }
    // 同套树部件几何体与材质被所有分块共享，dispose 时按 Set 去重释放
    const sharedTreeParts = treeParts(this.theme);
    for (const list of treeChunks.values()) {
      const set = new InstancedSet(sharedTreeParts, list.length);
      for (let k = 0; k < list.length; k++) {
        const t = list[k];
        this._v.set(t.x, t.y, t.z);
        this._q.setFromEuler(this._e.set(0, hash(k + t.s) * 6, 0));
        this._s.setScalar(t.sc);
        this._m.compose(this._v, this._q, this._s);
        set.set(k, this._m);
      }
      set.commit();
      for (const p of set.parts) {
        p.im.computeBoundingSphere();
        p.im.frustumCulled = true;
      }
      this.root.add(set.group);
    }

    // —— 远山 ——
    const cand = [];
    const count = Math.ceil(tr.length / 64) + 4;
    for (let k = 0; k < count; k++) {
      const s = (k / count) * (tr.length + 200) - 60;
      for (const side of [-1, 1]) {
        cand.push({ s: Math.max(0, Math.min(tr.length, s)), d: side * (90 + hash(k * 3 + side) * 110), r: 45 + hash(k * 7 + side) * 50, hgt: 55 + hash(k * 9 + side) * 85 });
      }
    }
    const endHd = tr.headingAt(tr.length);
    for (let k = -3; k <= 3; k++) cand.push({ s: tr.length, d: k * 70, r: 70, hgt: 110 + hash(k + 50) * 60, ahead: 120, hd: endHd });
    const mts = [];
    for (let k = 0; k < cand.length; k++) {
      const m = cand[k];
      tr.toWorld(m.s, m.d, -30, this._v);
      if (m.ahead) {
        this._v.x += Math.sin(m.hd) * m.ahead;
        this._v.z -= Math.cos(m.hd) * m.ahead;
        this._v.y -= 30;
      }
      if (clear(this._v.x, this._v.z, m.s + (m.ahead || 0), m.r + 14)) {
        mts.push({ ...m, x: this._v.x, y: this._v.y, z: this._v.z });
      }
    }
    if (mts.length) {
      const mset = new InstancedSet(mountainParts(this.theme), mts.length);
      mts.forEach((m, k) => {
        this._v.set(m.x, m.y, m.z);
        this._q.setFromEuler(this._e.set(0, hash(k * 5) * 6, 0));
        this._s.set(m.r, m.hgt, m.r);
        this._m.compose(this._v, this._q, this._s);
        mset.set(k, this._m);
      });
      mset.commit();
      this.root.add(mset.group);
    }

    // —— 悬崖边红白警示杆 ——
    const poles = [];
    for (let s = 0; s < tr.length; s += 5) {
      const i = Math.floor(s);
      if (tr.edge[i] !== 1 || tr.gap[i]) continue;
      poles.push([s, -1], [s, 1]);
    }
    if (poles.length) {
      const pset = new InstancedSet(
        [
          { geo: new THREE.CylinderGeometry(0.07, 0.07, 1.2, 6), mat: flatMat(0xe53935), matrix: new THREE.Matrix4().makeTranslation(0, 0.6, 0) },
          { geo: new THREE.CylinderGeometry(0.075, 0.075, 0.3, 6), mat: flatMat(0xffffff), matrix: new THREE.Matrix4().makeTranslation(0, 0.75, 0) },
        ],
        poles.length
      );
      poles.forEach(([s, side], k) => {
        const offset = side * (tr.widthAt(s) * 0.5 + 0.15);
        tr.toWorld(s, offset, tr.bankAt(s, offset), this._v);
        this._m.makeTranslation(this._v.x, this._v.y, this._v.z);
        pset.set(k, this._m);
      });
      pset.commit();
      this.root.add(pset.group);
    }

    // —— 夜间路灯 ——
    if (this.night) {
      const lamps = [];
      for (let distance = 20; distance < tr.length; distance += 28) {
        if (tr.isGap(distance) || this.level.structures?.some((deck) => deck.type === 'tunnel' && distance >= deck.s0 && distance <= deck.s1)) continue;
        lamps.push([distance, Math.floor(distance / 28) % 2 ? 1 : -1]);
      }
      if (lamps.length) {
        const lset = new InstancedSet(
          [
            { geo: new THREE.CylinderGeometry(0.08, 0.1, 3.4, 6), mat: flatMat(0x263238), matrix: new THREE.Matrix4().makeTranslation(0, 1.7, 0) },
            { geo: new THREE.SphereGeometry(0.32, 8, 6), mat: new THREE.MeshBasicMaterial({ color: 0xffe082 }), matrix: new THREE.Matrix4().makeTranslation(0, 3.5, 0) },
            { geo: new THREE.SphereGeometry(0.8, 10, 8), mat: new THREE.MeshBasicMaterial({ color: 0xffd54f, transparent: true, opacity: 0.18, depthWrite: false }), matrix: new THREE.Matrix4().makeTranslation(0, 3.5, 0) },
          ],
          lamps.length
        );
        lamps.forEach(([s, side], k) => {
          const i = Math.floor(s);
          const h = tr.edge[i] === 1 ? -0.4 : 0.6;
          const offset = side * (tr.widthAt(s) * 0.5 + 1.6);
          tr.toWorld(s, offset, h + tr.bankAt(s, offset), this._v);
          this._m.makeTranslation(this._v.x, this._v.y, this._v.z);
          lset.set(k, this._m);
        });
        lset.commit();
        this.root.add(lset.group);
      }
    }
  }

  /**
   * 每帧把物理状态增量同步到画面（只更新视野内及动画中的元素，CPU 开销降低 85%+）
   */
  sync(run, t, dt) {
    const tr = this.track;
    this.syncAdventure?.(run, t);
    if (!this._obsReady) this._initStaticObstacles(run);

    // —— 静态障碍：只更新被撞倒动画中的极少数实例 ——
    const updateKnocked = (set, list, isTree) => {
      let dirty = false;
      for (let k = 0; k < list.length; k++) {
        const oi = list[k];
        const o = run.obstacles[oi];
        if (!o.knocked) continue;
        const prevP = this.knockAnim.get(oi) || 0;
        if (prevP >= 1) continue;
        const p = Math.min(1, prevP + dt * 2.5);
        this.knockAnim.set(oi, p);
        const tilt = isTree ? p * 1.35 * (o.d >= run.d ? 1 : -1) : 0;
        const scale = isTree ? o.size : o.size * (1 - p);
        tr.toWorld(o.s, o.d, tr.bankAt(o.s, o.d), this._v);
        this._q.setFromEuler(this._e.set(0, -tr.headingAt(o.s) + oi, -tilt));
        this._s.setScalar(Math.max(0.0001, scale));
        this._m.compose(this._v, this._q, this._s);
        set.set(k, this._m);
        dirty = true;
      }
      if (dirty) set.commit();
    };
    updateKnocked(this.trees, this.treeIdx, true);
    updateKnocked(this.rocks, this.rockIdx, false);
    updateKnocked(this.mounds, this.moundIdx, false);

    // —— 动态障碍（雪人、雪球）：仅更新可视窗口 [s - 20, s + 175] ——
    const movers = this.moverMap || [];
    for (let m = 0; m < movers.length; m++) {
      const { i, obj } = movers[m];
      const o = run.obstacles[i];
      const ds = o.s - run.s;
      if (ds < -20 || ds > 175) {
        obj.visible = false;
        continue;
      }
      obj.visible = true;
      const d = obstacleD(o, run.t);
      if (o.knocked) {
        const p = Math.min(1, (this.knockAnim.get(i) || 0) + dt * 1.8);
        this.knockAnim.set(i, p);
        tr.toWorld(o.s + p * 6, d, tr.bankAt(o.s, d) + p * 4, obj.position);
        obj.scale.setScalar(Math.max(0.001, 1 - p));
        obj.rotation.z += dt * 8;
        continue;
      }
      obj.scale.setScalar(1);
      tr.toWorld(o.s, d, tr.bankAt(o.s, d), obj.position);
      obj.rotation.set(0, -tr.headingAt(o.s) + Math.PI, 0);
      if (o.type === 'snowball') obj.userData.ball.rotation.z = -d / 1.25;
      else obj.rotation.z = Math.sin(run.t * o.speed * 2) * 0.08;
    }

    // —— 金币：二分定位可视窗口 [s - 18, s + 165]，窗口外零计算 ——
    const coins = run.coins;
    const clen = coins.length;
    if (clen > 0) {
      const minS = run.s - 18;
      const maxS = run.s + 165;
      let lo = 0, hi = clen;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (coins[mid].s < minS) lo = mid + 1;
        else hi = mid;
      }
      let end = lo;
      while (end < clen && coins[end].s <= maxS) end++;

      // 把上一帧滚出窗口的金币隐藏
      const [prevLo, prevEnd] = this._lastCoinRange;
      if (prevLo >= 0) {
        this._s.setScalar(0.0001);
        this._m.compose(this._v.set(0, -999, 0), this._q.identity(), this._s);
        for (let k = prevLo; k < Math.min(prevEnd, lo); k++) {
          if (!this._coinHidden[k]) {
            this.coinSet.set(k, this._m);
            this._coinHidden[k] = 1;
          }
        }
      }
      // 更新当前窗口内的金币旋转与浮动
      for (let k = lo; k < end; k++) {
        const c = coins[k];
        if (c.taken) {
          if (!this._coinHidden[k]) {
            this._s.setScalar(0.0001);
            this._m.compose(this._v.set(0, -999, 0), this._q.identity(), this._s);
            this.coinSet.set(k, this._m);
            this._coinHidden[k] = 1;
          }
          continue;
        }
        this._coinHidden[k] = 0;
        tr.toWorld(c.s, c.d, c.h + Math.sin(t * 3 + k) * 0.1, this._v);
        this._q.setFromEuler(this._e.set(0, t * 3 + k * 0.3 - tr.headingAt(c.s), 0));
        this._s.setScalar(1);
        this._m.compose(this._v, this._q, this._s);
        this.coinSet.set(k, this._m);
      }
      this._lastCoinRange[0] = lo;
      this._lastCoinRange[1] = end;
      if (end > lo || prevLo >= 0) this.coinSet.commit();
    }

    // —— 旗门穿越状态反馈 ——
    for (let i = 0; i < this.gateRibbons.length; i++) {
      const r = this.gateRibbons[i];
      if (!r.passed && run.gates[r.gateIdx]?.passed) {
        r.passed = true;
        r.mesh.visible = false;
      }
    }

    // —— 鱼干（每关仅 3 条） ——
    for (let k = 0; k < run.fish.length; k++) {
      const f = run.fish[k];
      const obj = this.fishObjs[k];
      obj.visible = !f.taken;
      if (!obj.visible) continue;
      tr.toWorld(f.s, f.d, f.h + 0.2 + Math.sin(t * 2.5 + k) * 0.18, obj.position);
      obj.rotation.y = t * 2 + k;
    }

    // —— 加速带箭头流动 ——
    if (this.boostTex) this.boostTex.offset.y = -((t * 1.5) % 1);
  }

  /** 移除并释放本关所有非共享资源 */
  dispose() {
    this.scene.remove(this.root);
    this.syncAdventure = null;
    const resources = new Set();
    this.root.traverse((object) => {
      if (object.isInstancedMesh) object.dispose();
      if (object.geometry) resources.add(object.geometry);
      if (!object.material) return;
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        if (material.isMeshLambertMaterial && !material.vertexColors) continue;
        if (material.map && !material.userData?.sharedMap) resources.add(material.map);
        resources.add(material);
      }
    });
    for (const resource of resources) resource.dispose();
    this.root.clear();
  }
}
