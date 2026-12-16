// =============================================================
// track.js —— 根据关卡数据搭建 3D 场景
// 包括：雪道地形、冰面/深雪覆盖层、加速带、跳台、终点门、
//       障碍物、金币、鱼干、装饰树、远山、夜间路灯等。
// 每局开始时调用 sync() 把物理状态同步到画面上。
// =============================================================
import * as THREE from '../../vendor/three.module.min.js';
import { SLING, PHYS, slingTier } from '../core/config.js';
import { save } from '../core/storage.js';
import { obstacleD } from '../core/physics.js';
import { buildAdventure } from './adventure.js';
import {
  flatMat, InstancedSet, treeParts, rockParts, mountainParts, coinParts, createFish, createSnowman,
  createSnowball, createSlingPosts, createFinishGate, boostTexture, moundParts, createFlag,
} from './models.js';

/** 跳台最高点的高度（物理起跳也从这个高度开始） */
export const RAMP_H = PHYS.rampHeight;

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
   * @param {import('./trackdata.js').TrackData} track 赛道数据
   */
  constructor(scene, level, track) {
    this.scene = scene;
    this.level = level;
    this.track = track;
    this.root = new THREE.Group();
    this.night = !!level.chapter.night;
    this.theme = level.chapter; // 章节主题（树、石头、远山的配色）
    this.hasBanks = level.sections?.some((section) => section.type === 'halfPipe');
    this._v = new THREE.Vector3();
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._s = new THREE.Vector3();
    this.knockAnim = new Map(); // 被撞障碍的倒下动画进度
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
    this.buildDecor();
    // 终点门
    const gate = createFinishGate(this.track.widthAt(this.level.finishS));
    this.placeOnTrack(gate, this.level.finishS, 0, 0);
    this.root.add(gate);
    // 弹弓木桩（样式随弹弓升级等级变化）
    this.slingSpan = 6.4;
    this.setSlingTier(slingTier(save.upgrades.sling));
    // 旗门小旗（纯装饰）
    for (const f of this.level.flags || []) {
      const flag = createFlag(f.color);
      this.placeOnTrack(flag, f.s, f.d, 0);
      this.root.add(flag);
    }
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

  /**
   * 把物体放到赛道的 (s, d, h) 位置，并朝向赛道前进方向
   * @param {THREE.Object3D} obj 物体
   */
  placeOnTrack(obj, s, d, h) {
    this.track.toWorld(s, d, h + this.track.bankAt(s, d), obj.position);
    obj.rotation.y = -this.track.headingAt(s);
  }

  /**
   * 计算某个采样点的横截面（从左到右的若干个点）
   * @param {number} i 采样下标
   * @returns {Array<[number, number, number]>} [横向d, 高度h, 颜色类型]
   *   颜色类型：0 雪道 1 雪堤 2 岩壁 3 冰谷底
   */
  profile(i, gap = this.track.gap[i] === 1) {
    const tr = this.track;
    const half = tr.wd[i] / 2;
    const cliff = tr.edge[i] === 1;
    const n = (k) => (hash(i * 13 + k) - 0.5); // 地形噪声
    let pts;
    if (cliff) {
      pts = [
        [-(half + 34), -38 + n(1) * 4, 2], [-(half + 10), -36 + n(2) * 3, 2], [-(half + 2.2), -24 + n(3) * 3, 2], [-(half + 0.5), -0.6, 2],
        [-half, 0, 1], [-half / 2, 0, 0], [0, 0, 0], [half / 2, 0, 0], [half, 0, 1],
        [half + 0.5, -0.6, 2], [half + 2.2, -24 + n(4) * 3, 2], [half + 10, -36 + n(5) * 3, 2], [half + 34, -38 + n(6) * 4, 2],
      ];
    } else {
      pts = [
        [-(half + 34), 11 + n(1) * 5, 1], [-(half + 12), 4.5 + n(2) * 2, 1], [-(half + 4), 1.5 + n(3) * 0.6, 1], [-(half + 1.2), 0.4, 1],
        [-half, 0, 0], [-half / 2, 0, 0], [0, 0, 0], [half / 2, 0, 0], [half, 0, 0],
        [half + 1.2, 0.4, 1], [half + 4, 1.5 + n(4) * 0.6, 1], [half + 12, 4.5 + n(5) * 2, 1], [half + 34, 11 + n(6) * 5, 1],
      ];
    }
    // 半管横向细分为 16 段；外侧雪堤与地面共用边缘高差，避免在管口断开。
    if (this.hasBanks) {
      const surface = [];
      for (let column = -8; column <= 8; column++) surface.push([half * column / 8, 0, 0]);
      pts.splice(4, 5, ...surface);
    }
    const right = pts.length - 5;
    if (gap) {
      // 谷底覆盖整个可滑宽度，近乎垂直的岩壁与深蓝谷底突出窄木桥的轮廓。
      pts[3] = [-half - 0.55, -0.85, 2];
      pts[right + 1] = [half + 0.55, -0.85, 2];
      for (let column = 4; column <= right; column++) pts[column] = [pts[column][0], -34 + n(10 + column) * 2, 3];
    } else if (this.hasBanks) {
      for (const point of pts) point[1] += tr.bankAt(i, point[0]);
    }
    return pts;
  }

  /** 生成雪道地形网格（含两侧雪堤或悬崖） */
  buildTerrain() {
    const tr = this.track;
    const rows = [];
    // 在谷口同一里程先收尾旧截面，再起新截面。两排之间直接连成竖壁，不生成通向谷底的斜坡。
    for (let index = 0; index < tr.n; index++) {
      const gap = tr.gap[index] === 1;
      if (index && tr.gap[index] !== tr.gap[index - 1]) {
        rows.push([index, !gap], [index, gap]);
      } else if (index % 2 === 0 || index === tr.n - 1 || (this.hasBanks && tr.bankAt(index, tr.wd[index]))) {
        rows.push([index, gap]);
      }
    }
    const P = this.hasBanks ? 25 : 13;
    const pos = new Float32Array(rows.length * P * 3);
    const col = new Float32Array(rows.length * P * 3);
    const theme = this.level.chapter;
    const cSnow = new THREE.Color(theme.snow);
    const cBank = new THREE.Color(this.night ? 0xb3c3e0 : 0xffffff);
    const cRock = new THREE.Color(theme.rock ?? (this.night ? 0x3c4660 : 0x647797));
    const cDeep = new THREE.Color(this.night ? 0x08122d : 0x143361);
    const tmp = new THREE.Color();
    // 同一截面的颜色和高度必须使用相同采样点，半管侧壁略带章节点缀色。
    const pipeTint = new THREE.Color(theme.card?.[0] ?? theme.sky);
    const shadow = new THREE.Color(this.night ? 0x495880 : 0x7594c2);
    rows.forEach(([i, gap], r) => {
      const pts = this.profile(i, gap);
      // 用顶点色烘焙固定阴影，洞口渐暗、出口渐亮，不额外开实时阴影贴图。
      const cover = this.level.structures?.find((deck) => i >= deck.s0 && i <= deck.s1 && deck.h > 0.5);
      const darkness = cover ? Math.min(1, (i - cover.s0) / 4, (cover.s1 - i) / 4) : 0;
      pts.forEach(([d, h, type], c) => {
        const k = (r * P + c) * 3;
        tr.toWorld(i, d, h, this._v).toArray(pos, k);
        tmp.copy(type === 0 ? cSnow : type === 1 ? cBank : type === 2 ? cRock : cDeep);
        if (type === 0 && h > 0) tmp.lerp(pipeTint, Math.min(0.46, h * 0.13));
        if (cover && type === 0) {
          const inside = cover.w / 2 - Math.abs(d - cover.d);
          const strength = cover.type === 'tunnel' ? 0.83 : 0.36;
          tmp.lerp(shadow, darkness * strength * Math.max(0, Math.min(1, (inside + 1) / 1.5)));
        }
        const shade = 0.94 + hash(i * 7 + c) * 0.08; // 轻微明暗变化
        col[k] = tmp.r * shade;
        col[k + 1] = tmp.g * shade;
        col[k + 2] = tmp.b * shade;
      });
    });
    const idx = [];
    for (let r = 0; r < rows.length - 1; r++) {
      for (let c = 0; c < P - 1; c++) {
        const a = r * P + c, b = a + 1, d = a + P, e = d + 1;
        idx.push(a, b, d, b, e, d);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
    this.root.add(mesh);
  }

  /**
   * 生成一条贴着赛道的带状网格（用于冰面、深雪、加速带等覆盖层）
   * @param {number} s0 起点 @param {number} s1 终点 @param {number} d0 左边界 @param {number} d1 右边界
   * @param {number} lift 抬高量（防止和地面闪烁）
   * @param {(s:number,d:number)=>number} bump 额外高度函数（深雪的起伏）
   * @param {number} cols 横向分段数
   */
  ribbon(s0, s1, d0, d1, lift, bump = null, cols = 1) {
    const tr = this.track;
    const step = 1;
    if (this.hasBanks) cols = Math.max(cols, Math.min(16, Math.ceil(d1 - d0)));
    const rows = Math.max(1, Math.ceil((s1 - s0) / step));
    const pos = [];
    const uv = [];
    for (let r = 0; r <= rows; r++) {
      const s = s0 + ((s1 - s0) * r) / rows;
      const half = tr.widthAt(s) / 2 + 0.8;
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

  /** 冰面、深雪、侧风区域的视觉表现 */
  buildZones() {
    const iceMat = new THREE.MeshPhongMaterial({
      color: this.night ? 0x5f8fc0 : 0x9fe0ff, shininess: 120, specular: 0xffffff, transparent: true, opacity: 0.85,
    });
    const deepMat = flatMat(this.night ? 0xdde6f7 : 0xffffff);
    for (const z of this.level.zones) {
      if (z.type === 'ice') {
        this.root.add(new THREE.Mesh(this.ribbon(z.s0, z.s1, z.d0, z.d1, 0.03), iceMat));
      } else if (z.type === 'deep') {
        // 深雪：凹凸不平的厚雪堆
        const bump = (s, d) => 0.15 + hash(Math.round(s * 3) * 31 + Math.round(d * 3)) * 0.4;
        const cols = Math.max(2, Math.round((z.d1 - z.d0) / 1.2));
        this.root.add(new THREE.Mesh(this.ribbon(z.s0, z.s1, z.d0, z.d1, 0.05, bump, cols), deepMat));
      } else if (z.type === 'wind') {
        // 侧风：赛道两边插风向袋，指向风吹的方向
        for (let s = z.s0; s < z.s1; s += 36) {
          [-1, 1].forEach((side) => this.root.add(this.windsock(s + (side > 0 ? 18 : 0), side, Math.sign(z.strength))));
        }
      }
    }
  }

  /**
   * 创建一个风向袋
   * @param {number} s 位置 @param {number} side 哪一侧 @param {number} dir 风向（正=向右）
   */
  windsock(s, side, dir) {
    const g = new THREE.Group();
    const half = this.track.widthAt(s) / 2;
    g.add(new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 3.2, 6), flatMat(0x90a4ae)));
    g.children[0].position.y = 1.6;
    const sock = new THREE.Mesh(new THREE.ConeGeometry(0.32, 1.5, 8, 1, true), flatMat(0xff5722, { side: THREE.DoubleSide }));
    sock.rotation.z = dir > 0 ? Math.PI / 2 : -Math.PI / 2; // 圆锥尖指向下风处
    sock.position.set(dir * 0.75, 3.0, 0);
    g.add(sock);
    this.placeOnTrack(g, s, side * (half + 1.5), 0.3);
    return g;
  }

  /** 加速带 */
  buildBoosts() {
    if (!this.level.boosts.length) return;
    const tex = boostTexture();
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    this.boostTex = tex;
    const mat = new THREE.MeshBasicMaterial({ map: tex });
    for (const b of this.level.boosts) {
      // 加速箭头也贴合纵坡，不能用水平矩形穿进陡坡。
      const geo = this.ribbon(b.s, b.s + b.len, b.d - b.w / 2, b.d + b.w / 2, 0.06);
      this.root.add(new THREE.Mesh(geo, mat));
    }
  }

  /** 跳台：一个从地面升起的雪坡，侧面橙色警示 */
  buildRamps() {
    const topMat = flatMat(this.night ? 0xc7d6f0 : 0xeaf6ff);
    const sideMat = flatMat(0xff7043);
    for (const r of this.level.ramps) {
      const N = 8;
      const top = [], side = [];
      for (let k = 0; k <= N; k++) {
        const t = k / N;
        const s = r.s + r.len * t;
        const h = RAMP_H * t;
        [-1, 1].forEach((sd) => {
          const offset = r.d + (sd * r.w) / 2;
          this.track.toWorld(s, offset, h + this.track.bankAt(s, offset), this._v);
          top.push(this._v.x, this._v.y, this._v.z);
        });
      }
      const idx = [];
      for (let k = 0; k < N; k++) {
        const a = k * 2, b = a + 1, c = a + 2, d = a + 3;
        idx.push(a, b, c, b, d, c);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(top, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      this.root.add(new THREE.Mesh(g, topMat));
      // 侧面 + 正面：用竖直的面把跳台“包”起来
      const sIdx = [];
      const addQuad = (p1, p2, p3, p4) => {
        const base = side.length / 3;
        side.push(...p1, ...p2, ...p3, ...p4);
        sIdx.push(base, base + 1, base + 2, base, base + 2, base + 3, base, base + 2, base + 1, base, base + 3, base + 2);
      };
      const P = (s, d, h) => {
        this.track.toWorld(s, d, h + this.track.bankAt(s, d), this._v);
        return [this._v.x, this._v.y, this._v.z];
      };
      for (let k = 0; k < N; k++) {
        const sA = r.s + (r.len * k) / N, sB = r.s + (r.len * (k + 1)) / N;
        const hA = (RAMP_H * k) / N, hB = (RAMP_H * (k + 1)) / N;
        [-1, 1].forEach((sd) => {
          const d = r.d + (sd * r.w) / 2;
          addQuad(P(sA, d, 0), P(sB, d, 0), P(sB, d, hB), P(sA, d, hA));
        });
      }
      const sE = r.s + r.len;
      addQuad(P(sE, r.d - r.w / 2, 0), P(sE, r.d + r.w / 2, 0), P(sE, r.d + r.w / 2, RAMP_H), P(sE, r.d - r.w / 2, RAMP_H));
      const sg = new THREE.BufferGeometry();
      sg.setAttribute('position', new THREE.Float32BufferAttribute(side, 3));
      sg.setIndex(sIdx);
      sg.computeVertexNormals();
      this.root.add(new THREE.Mesh(sg, sideMat));
    }
  }

  /**
   * 某位置的跳台视觉高度（猫在跳台上滑行时要抬高）
   * @param {number} s @param {number} d
   */
  rampOffset(s, d) {
    for (const r of this.level.ramps) {
      if (s >= r.s && s <= r.s + r.len && Math.abs(d - r.d) <= r.w / 2) return (RAMP_H * (s - r.s)) / r.len;
    }
    return 0;
  }

  /** 障碍物：树、石头用实例化绘制，雪人、雪球单独创建 */
  buildObstacles() {
    const obs = this.level.obstacles;
    this.treeIdx = [];
    this.rockIdx = [];
    this.moundIdx = [];
    obs.forEach((o, i) => {
      if (o.type === 'tree') this.treeIdx.push(i);
      else if (o.type === 'rock') this.rockIdx.push(i);
      else if (o.type === 'mound') this.moundIdx.push(i);
    });
    this.trees = new InstancedSet(treeParts(this.theme), this.treeIdx.length);
    this.rocks = new InstancedSet(rockParts(this.theme), this.rockIdx.length);
    this.mounds = new InstancedSet(moundParts(this.theme), this.moundIdx.length);
    this.root.add(this.trees.group, this.rocks.group, this.mounds.group);
    this.movers = []; // [{i, obj}]
    obs.forEach((o, i) => {
      if (o.type === 'snowman' || o.type === 'snowball') {
        const obj = o.type === 'snowman' ? createSnowman() : createSnowball();
        this.root.add(obj);
        this.movers.push({ i, obj });
      }
    });
  }

  /** 金币（实例化）和鱼干 */
  buildCoins() {
    this.coinSet = new InstancedSet(coinParts(), this.level.coins.length);
    this.root.add(this.coinSet.group);
    this.fishObjs = this.level.fish.map(() => {
      const f = createFish();
      this.root.add(f);
      return f;
    });
  }

  /** 装饰：两侧树林、远山、悬崖警示杆、夜间路灯 */
  buildDecor() {
    const tr = this.track;
    /**
     * 别的路段会不会经过某个点的附近。“别的路段”指沿路相隔 110 米以上的——紧挨着的自然就是脚下这条路。
     * 路线绕回来时会离自己不远，树和山要是种到另一段路面上就很穿帮，所以种之前先问一下它。
     */
    const clear = (x, z, s, pad) => {
      for (let i = 0; i < tr.n; i += 3) {
        if (Math.abs(i - s) < 110) continue;
        if (Math.hypot(tr.cx[i] - x, tr.cz[i] - z) < tr.wd[i] / 2 + pad) return false;
      }
      return true;
    };

    // 村落先选址，树木避开屋顶和洞口。仅保留动态效果的更新入口。
    const { cabins, sync } = buildAdventure(this, clear, bankHeight);
    this.syncAdventure = sync;
    // —— 两侧树林：随机的散树，加上关卡指定的树（弯道外侧一排、林间段两旁） ——
    const spots = [];
    for (let s = 4; s < tr.length; s += 4.5) {
      const i = Math.floor(s);
      const half = tr.wd[i] / 2;
      for (const side of [-1, 1]) {
        if (hash(s * 3 + side) < 0.35) continue;
        const off = 3.5 + hash(s * 5 + side * 7) * 26;
        // 悬崖路段：树长在下面的山谷里
        const h = tr.edge[i] === 1 ? -36 : bankHeight(off);
        spots.push({ s, d: side * (half + off), h: h - 0.2, sc: 0.8 + hash(s * 11 + side) * 0.9 });
      }
    }
    for (const t of this.level.trees || []) {
      spots.push({ s: t.s, d: t.d, h: bankHeight(Math.abs(t.d) - tr.widthAt(t.s) / 2) - 0.2, sc: t.size });
    }
    const deco = [];
    for (const t of spots) {
      if (tr.isGap(t.s)) continue;
      if (this.level.structures?.some((deck) => deck.type === 'tunnel' && t.s >= deck.s0 - 2 && t.s <= deck.s1 + 2 && Math.abs(t.d - deck.d) < deck.w / 2 + 5)) continue;
      tr.toWorld(t.s, t.d, t.h + tr.bankAt(t.s, t.d), this._v);
      if (cabins.some((cabin) => Math.hypot(cabin.x - this._v.x, cabin.z - this._v.z) < 5.6)) continue;
      if (clear(this._v.x, this._v.z, t.s, 1.5)) deco.push({ ...t, x: this._v.x, y: this._v.y, z: this._v.z });
    }
    const set = new InstancedSet(treeParts(this.theme), deco.length);
    deco.forEach((t, k) => {
      this._v.set(t.x, t.y, t.z);
      this._q.setFromEuler(this._e.set(0, hash(k) * 6, 0));
      this._s.setScalar(t.sc);
      this._m.compose(this._v, this._q, this._s);
      set.set(k, this._m);
    });
    set.commit();
    this.root.add(set.group);

    // —— 远山 ——
    const cand = [];
    const count = Math.ceil(tr.length / 60) + 4;
    for (let k = 0; k < count; k++) {
      const s = (k / count) * (tr.length + 200) - 60;
      for (const side of [-1, 1]) {
        cand.push({ s: Math.max(0, Math.min(tr.length, s)), d: side * (90 + hash(k * 3 + side) * 110), r: 45 + hash(k * 7 + side) * 50, hgt: 55 + hash(k * 9 + side) * 85 });
      }
    }
    // 终点后方再放一排大山作为背景
    const endHd = tr.headingAt(tr.length);
    for (let k = -3; k <= 3; k++) cand.push({ s: tr.length, d: k * 70, r: 70, hgt: 110 + hash(k + 50) * 60, ahead: 120, hd: endHd });
    // 同理：另一段路面会经过的地方不放山
    const mts = cand
      .map((m) => {
        tr.toWorld(m.s, m.d, -30, this._v);
        if (m.ahead) {
          // 终点后面这排山：沿最后的方向往前推
          this._v.x += Math.sin(m.hd) * m.ahead;
          this._v.z -= Math.cos(m.hd) * m.ahead;
          this._v.y -= 30;
        }
        return { ...m, x: this._v.x, y: this._v.y, z: this._v.z };
      })
      .filter((m) => clear(m.x, m.z, m.s + (m.ahead || 0), m.r + 14));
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
        const offset = side * (tr.widthAt(s) / 2 + 0.15);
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
        const offset = side * (tr.widthAt(s) / 2 + 1.6);
        tr.toWorld(s, offset, h + tr.bankAt(s, offset), this._v);
        this._m.makeTranslation(this._v.x, this._v.y, this._v.z);
        lset.set(k, this._m);
      });
      lset.commit();
      this.root.add(lset.group);
    }
  }

  /**
   * 每帧把物理状态同步到画面
   * @param {object} run 本局状态（physics.createRun）
   * @param {number} t 全局时间（用于旋转、浮动动画）
   * @param {number} dt 帧间隔
   */
  sync(run, t, dt) {
    const tr = this.track;
    this.syncAdventure?.(run, t);
    // —— 树和石头（被撞后倒下/碎掉） ——
    const place = (set, list, isTree) => {
      list.forEach((oi, k) => {
        const o = run.obstacles[oi];
        let tilt = 0, scale = o.size;
        if (o.knocked) {
          const p = Math.min(1, (this.knockAnim.get(oi) || 0) + dt * 2.5);
          this.knockAnim.set(oi, p);
          if (isTree) tilt = p * 1.35 * (o.d >= run.d ? 1 : -1);
          else scale = o.size * (1 - p);
        }
        tr.toWorld(o.s, o.d, tr.bankAt(o.s, o.d), this._v);
        this._q.setFromEuler(this._e.set(0, -tr.headingAt(o.s) + oi, isTree ? -tilt : 0));
        this._s.setScalar(Math.max(0.0001, scale));
        this._m.compose(this._v, this._q, this._s);
        set.set(k, this._m);
      });
      set.commit();
    };
    place(this.trees, this.treeIdx, true);
    place(this.rocks, this.rockIdx, false);
    place(this.mounds, this.moundIdx, false);

    // —— 雪人、雪球 ——
    for (const { i, obj } of this.movers) {
      const o = run.obstacles[i];
      const d = obstacleD(o, run.t);
      if (o.knocked) {
        // 被撞飞：向上抛起并缩小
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
      if (o.type === 'snowball') obj.userData.ball.rotation.z = -d / 1.25; // 滚动
      else obj.rotation.z = Math.sin(run.t * o.speed * 2) * 0.08; // 雪人走路摇摆
    }

    // —— 金币：旋转，吃掉后隐藏 ——
    run.coins.forEach((c, k) => {
      const show = !c.taken && Math.abs(c.s - run.s) < 160;
      tr.toWorld(c.s, c.d, c.h + Math.sin(t * 3 + k) * 0.1, this._v);
      this._q.setFromEuler(this._e.set(0, t * 3 + k * 0.3 - tr.headingAt(c.s), 0));
      this._s.setScalar(show ? 1 : 0.0001);
      this._m.compose(this._v, this._q, this._s);
      this.coinSet.set(k, this._m);
    });
    this.coinSet.commit();

    // —— 鱼干 ——
    run.fish.forEach((f, k) => {
      const obj = this.fishObjs[k];
      obj.visible = !f.taken;
      tr.toWorld(f.s, f.d, f.h + 0.2 + Math.sin(t * 2.5 + k) * 0.18, obj.position);
      obj.rotation.y = t * 2 + k;
    });

    // —— 加速带箭头流动 ——
    if (this.boostTex) this.boostTex.offset.y = -((t * 1.5) % 1);
  }

  /** 移除并释放本关所有资源 */
  dispose() {
    this.scene.remove(this.root);
    this.syncAdventure = null;
    const resources = new Set();
    // 实例共享几何体和材质，逐一释放实例缓冲，共享资源只释放一次。不要销毁 models.flatMat 的全局缓存。
    this.root.traverse((object) => {
      if (object.isInstancedMesh) object.dispose();
      if (object.geometry) resources.add(object.geometry);
      if (!object.material) return;
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        if (material.isMeshLambertMaterial && !material.vertexColors) continue;
        if (material.map) resources.add(material.map);
        resources.add(material);
      }
    });
    for (const resource of resources) resource.dispose();
    this.root.clear();
  }
}

