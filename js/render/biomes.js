// =============================================================
// biomes.js —— 每一种路段类型长什么样（按 128 米的分块现做现丢）
//   冰川隧道：封顶的冰洞（两壁 + 拱顶 + 洞口加厚），壁上嵌发光冰晶，洞顶垂冰锥
//   冰湖：    整片湖面盖一层亮冰，冰面上拉出裂纹，岸边长芦苇
//   草坡 / 冻雨草坡：雪里探出的草丛（后者草尖挂冰珠）
//   风雪峡谷：两壁的大石头夹着窄道，路边插警示杆
//   冰塔林：  路边歪斜的冰塔，冰面上嵌冰晶
// 上一局留下的滑痕也在这里画：冻硬之后每块按米铺一条半透明的冰带（压上去按冰面算，见 core/trail.js）
// =============================================================
import * as THREE from '../../vendor/three.module.min.js';
import { hash } from '../core/levels.js';
import { TRAIL } from '../core/config.js';
import { SceneryBatch } from './adventure.js';
import { InstancedSet } from './models.js';

/** 冰隧道：直壁高（米）、拱顶再抬高（米）。镜头最高在路面上方约 12 米，洞顶必须高过它 */
const TUNNEL_WALL = 6.4;
const TUNNEL_RISE = 9.2;
/** 洞壁离雪道边缘多远（米） */
const TUNNEL_SKIRT = 2.6;

/** 和这一块重叠的几段路：[{ ...路段, from, to }] */
export function bandsInView(mountain, s0, s1) {
  const out = [];
  const list = mountain.bands;
  for (let k = 0; k < list.length; k++) {
    const to = k + 1 < list.length ? list[k + 1].from : mountain.s;
    if (list[k].from < s1 && to > s0) out.push({ band: list[k], from: list[k].from, to });
  }
  return out;
}

/** 冰隧道的拱顶在横向 offset 处有多高（相对路面） */
function tunnelRoof(offset, radius) {
  const u = Math.min(1, Math.abs(offset) / radius);
  return TUNNEL_WALL + TUNNEL_RISE * Math.sqrt(1 - u * u);
}

/**
 * 冰隧道的壳：从左山脚起 → 左壁 → 拱顶 → 右壁 → 右山脚，按 2 米一行放样。两头各 4 米向外张开成洞口。
 * 每一块只画落在本块里的那一段，相邻两块共用接缝上的一行。
 */
function buildTunnel(view, world, from, to) {
  const track = view.track;
  const batch = new SceneryBatch(track);
  const night = world.night;
  const wall = night ? 0x6f9fc4 : 0xa8dcee;
  const top = night ? 0xbfe0f5 : 0xeafcff;
  const rim = night ? 0xd7ecff : 0xffffff;
  const start = Math.max(from, view.s0), end = Math.min(to, view.s1);
  const steps = Math.ceil((end - start) / 2);
  /** 一行的横断面：[横移, 相对高度]，从左山脚到右山脚 */
  const section = (s) => {
    const radius = track.widthAt(s) * 0.5 + TUNNEL_SKIRT;
    const lip = Math.max(0, 1 - Math.min(s - from, to - s) / 5); // 离洞口多近：0~1
    const grow = 1 + lip * 0.42;
    const pts = [[-radius - 1.6, 0.2], [-radius * grow, TUNNEL_WALL * 0.35 * (grow - 1)], [-radius * grow, TUNNEL_WALL * grow]];
    for (let k = 1; k < 8; k++) {
      const a = Math.PI - (Math.PI * k) / 8;
      pts.push([Math.cos(a) * radius * grow, TUNNEL_WALL * grow + TUNNEL_RISE * grow * Math.sin(a)]);
    }
    pts.push([radius * grow, TUNNEL_WALL * grow], [radius * grow, TUNNEL_WALL * 0.35 * (grow - 1)], [radius + 1.6, 0.2]);
    return pts;
  };
  let prev = section(start);
  for (let r = 1; r <= steps; r++) {
    const far = r === steps ? end : start + r * 2;
    const next = section(far);
    const lip = Math.min(far - from, to - far) < 6;
    for (let k = 0; k < prev.length - 1; k++) {
      const high = k < 2 || k >= prev.length - 3; // 洞口那几圈和着地的两条边
      const tone = 0.92 + hash(Math.round(far) * 7 + k) * 0.16;
      const color = lip || high ? rim : k < 4 || k > prev.length - 5 ? wall : top;
      batch.quad(shade(color, tone), [start + (r - 1) * 2, prev[k][0], prev[k][1]], [start + (r - 1) * 2, prev[k + 1][0], prev[k + 1][1]],
        [far, next[k + 1][0], next[k + 1][1]], [far, next[k][0], next[k][1]]);
    }
    prev = next;
  }
  batch.commit(view.body, world.scenery);
}

/** 颜色按比例调亮 / 调暗（保持一个数字颜色） */
function shade(color, k) {
  const r = Math.min(255, Math.round(((color >> 16) & 255) * k));
  const g = Math.min(255, Math.round(((color >> 8) & 255) * k));
  const b = Math.min(255, Math.round((color & 255) * k));
  return (r << 16) | (g << 8) | b;
}

/** 把一组实例摆好：spots = [{ s, d, lift, scale, tilt?, spin? }] */
function placeAll(view, world, parts, spots) {
  if (!spots.length) return null;
  const set = new InstancedSet(parts, spots.length);
  const e = new THREE.Euler();
  spots.forEach((spot, k) => {
    const y = view.groundY(spot.s, spot.d) + (spot.lift || 0);
    view.track.toWorld(spot.s, spot.d, y, world._v);
    world._q.setFromEuler(e.set(spot.tilt || 0, -(spot.spin ?? view.track.headingAt(spot.s) + hash(spot.s * 3 + k) * 6.28), 0, 'YXZ'));
    world._s.set(spot.scale * (spot.wide || 1), spot.scale * (spot.tall || 1), spot.scale * (spot.wide || 1));
    world._m.compose(world._v, world._q, world._s);
    set.set(k, world._m);
  });
  set.commit();
  for (const p of set.parts) p.im.frustumCulled = false;
  view.body.add(set.group);
  return set;
}

/** 冰湖面上的裂纹：从一点出发、边走边拐的一条折线，每段是一条窄窄的四边形 */
function buildCracks(view, world, from, to) {
  const track = view.track;
  const batch = new SceneryBatch(track);
  const start = Math.max(from, view.s0), end = Math.min(to, view.s1);
  const ink = world.night ? 0x2a5570 : 0x4f93bd;
  for (let n = Math.floor(start / 9); n < Math.ceil(end / 9); n++) {
    if (hash(n * 17.3) < 0.3) continue;
    const x0 = n * 9 + hash(n * 3.1) * 6;
    if (x0 < view.s0 || x0 >= view.s1) continue;
    const half = track.widthAt(x0) * 0.5;
    let s = x0, d = (hash(n * 5.7) * 2 - 1) * (half - 4);
    let ang = (hash(n * 9.4) * 2 - 1) * 0.6;
    for (let seg = 0; seg < 4; seg++) {
      const len = 2.4 + hash(n * 13.7 + seg) * 2.6;
      const s1 = s + Math.cos(ang) * len, d1 = d + Math.sin(ang) * len;
      if (Math.abs(s1 - x0) > 5 || Math.abs(d1) > half - 1.2) break;
      const w = 0.09 + 0.05 * (4 - seg);
      const nx = -Math.sin(ang) * w, nz = Math.cos(ang) * w;
      batch.quad(ink, [s, d - nz, 0.075], [s, d + nz, 0.075], [s1, d1 + nz, 0.075], [s1, d1 - nz, 0.075]);
      s = s1; d = d1;
      ang += (hash(n * 23.1 + seg) - 0.5) * 0.7;
    }
  }
  batch.commit(view.body, world.scenery);
}

/** 上一局留下的滑痕：冻硬了，按米铺一条半透明的冰带 */
export function buildFrozenTrail(view, world) {
  const trail = world.trails && world.trails.old;
  if (!trail) return null;
  const track = view.track;
  const width = TRAIL.width * 0.62;
  const pos = [], idx = [];
  let rows = 0;
  for (let m = Math.max(0, Math.floor(view.s0)); m < view.s1; m++) {
    if (!trail.has(m)) continue;
    const lo = trail.lo[m] - width, hi = trail.hi[m] + width;
    for (const d of [lo, (lo + hi) / 2, hi]) {
      track.toWorld(m + 0.5, d, track.bankAt(m + 0.5, d) + 0.045, world._v);
      pos.push(world._v.x, world._v.y, world._v.z);
    }
    if (rows) {
      const a = (rows - 1) * 3, b = rows * 3;
      idx.push(a, b, a + 1, b, b + 1, a + 1, a + 1, b + 1, a + 2, b + 1, b + 2, a + 2);
    }
    rows++;
  }
  if (rows < 2) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, world.sheen.trail);
  mesh.renderOrder = 1;
  view.body.add(mesh);
  return mesh;
}

/** 一块里的路段外观。view.track.capsDone 必须已经盖过这一块（World.stream 保证） */
export function buildBiomes(view, world) {
  const { track, s0, s1 } = view;
  const inView = bandsInView(world.mountain, s0, s1);
  for (const { band, from, to } of inView) {
    const a = Math.max(from, s0), b = Math.min(to, s1);
    // 路面：冰面 / 湖面盖一层亮冰，冻雨草坡只挂一层薄薄的冰光
    const sheen = band.lake ? world.sheen.lake : band.surface === 'ice' ? world.sheen.ice : band.surface === 'rime' ? world.sheen.rime : null;
    if (sheen) view.body.add(new THREE.Mesh(view.ribbon(a, b, -40, 40, band.lake ? 0.035 : 0.03), sheen));
    if (band.tunnel) buildTunnel(view, world, from, to);
    if (band.lake) buildCracks(view, world, from, to);
    if (band.grass) buildGrass(view, world, a, b, !!band.wind);
    if (band.lake) buildReeds(view, world, a, b);
    if (band.rocks) buildCanyon(view, world, a, b);
    if (band.seracs) buildSeracs(view, world, a, b);
    if (band.tube) buildTube(view, world, a, b);
    if (band.tunnel) buildTunnelLights(view, world, from, to);
  }
}

/**
 * 冰晶管道：两侧槽壁外面各一排发光的冰晶，管子里每隔 RIB_EVERY 米横着一道半透明的冰肋 ——
 * 远远就能看出前面是一根管子；冰肋的拱顶比镜头高得多，不会挡住视线。
 */
const RIB_EVERY = 18;
function buildTube(view, world, a, b) {
  const track = view.track;
  const crystals = [];
  const ribs = [];
  for (let s = a + 1.6; s < b; s += 4.4) {
    const half = track.widthAt(s) * 0.5;
    for (const side of [-1, 1]) {
      if (hash(s * 3.3 + side) < 0.22 || track.bankAt(s, side * half) < 0.5) continue; // 槽壁还没升起来的地方不摆
      crystals.push({
        s: s + hash(s * 5.1 + side) * 2, d: side * (half + 0.7 + hash(s * 9.7 + side) * 1.2), tilt: side * 0.3,
        scale: (0.45 + hash(s * 7.9 + side) * 0.6) * Math.min(1, track.bankAt(s, side * half) / 3.8),
      });
    }
  }
  const first = Math.ceil((a + 10) / RIB_EVERY) * RIB_EVERY;
  for (let s = first; s < b - 6; s += RIB_EVERY) {
    if (track.bankAt(s, track.widthAt(s) * 0.5) > 3.4) ribs.push({ s, d: 0, spin: track.headingAt(s), scale: 1 }); // 只在槽壁快升到顶的地方立
  }
  placeAll(view, world, world.assets.crystal, crystals);
  placeAll(view, world, world.assets.rib, ribs);
}

/** 草坡：雪里探出来的草丛。雪道中间只有小株，两侧雪堤上长得更密更高。frosty = 冻雨草坡 */
function buildGrass(view, world, from, to, frosty) {
  const track = view.track;
  const spots = [];
  for (let s = from + 0.9; s < to; s += 1.7) {
    for (let k = 0; k < 2; k++) {
      const r = hash(s * 5.1 + k * 11);
      if (r < 0.2) continue;
      const i = Math.floor(s);
      const half = track.halfAt(i);
      const side = hash(s * 3.3 + k) < 0.5 ? -1 : 1;
      const reach = track.bankReach(i, side);
      // 三成落在雪道上，其余落在雪堤上
      const off = r < 0.48 ? hash(s * 7.7 + k) * (half - 2) : half + 0.5 + hash(s * 9.9 + k) * Math.max(0.5, reach - half - 1);
      spots.push({ s: s + hash(s * 2.2 + k) * 1.2, d: side * off, scale: (off > half ? 0.9 : 0.55) * (0.7 + hash(s * 4.4 + k) * 0.6) });
    }
  }
  placeAll(view, world, frosty ? world.assets.grassFrost : world.assets.grass, spots);
}

/** 冰湖岸边的芦苇 */
function buildReeds(view, world, from, to) {
  const track = view.track;
  const spots = [];
  for (let s = from + 1.3; s < to; s += 2.6) {
    if (hash(s * 6.6) < 0.35) continue;
    const i = Math.floor(s);
    const side = hash(s * 8.1) < 0.5 ? -1 : 1;
    const reach = track.bankReach(i, side);
    const off = track.halfAt(i) + 1.4 + hash(s * 2.9) * Math.max(0.6, reach - track.halfAt(i) - 2.5);
    spots.push({ s, d: side * off, scale: 0.9 + hash(s * 5.3) * 0.7, tilt: (hash(s * 4.1) - 0.5) * 0.3 });
  }
  placeAll(view, world, world.assets.reed, spots);
}

/** 风雪峡谷：两壁的大石头 + 路边的红白警示杆 */
function buildCanyon(view, world, from, to) {
  const track = view.track;
  const rocks = [], poles = [];
  for (let s = from + 1.1; s < to; s += 4.2) {
    for (const side of [-1, 1]) {
      const i = Math.floor(s);
      const reach = track.bankReach(i, side);
      const half = track.halfAt(i);
      const gap = Math.max(1.5, 4 + hash(s * 3.7 + side) * 5);
      if (half + gap < reach + 14) rocks.push({ s: s + hash(s * 5.5 + side) * 2, d: side * (half + gap), scale: 3.4 + hash(s * 7.3 + side) * 3.6, wide: 1.1, tall: 0.8 + hash(s * 2.6 + side) * 0.7, lift: -0.6 });
    }
    if (hash(Math.floor(s / 4.2) * 9.7) < 0.62) {
      const side = Math.floor(s / 4.2) % 2 ? 1 : -1;
      poles.push({ s, d: side * (track.halfAt(Math.floor(s)) + 0.9), scale: 1 });
    }
  }
  placeAll(view, world, world.assets.crag, rocks);
  placeAll(view, world, world.assets.pole, poles);
}

/** 冰塔林：路两边歪斜的冰塔，越大越靠外 */
function buildSeracs(view, world, from, to) {
  const track = view.track;
  const towers = [], sparks = [];
  for (let s = from + 1.4; s < to; s += 5.2) {
    for (const side of [-1, 1]) {
      if (hash(s * 4.4 + side * 3) < 0.22) continue;
      const i = Math.floor(s);
      const reach = track.bankReach(i, side);
      const half = track.halfAt(i);
      const off = half + 2.2 + hash(s * 6.1 + side) * Math.max(0.5, reach - half - 3);
      towers.push({ s: s + hash(s * 8.3 + side) * 3, d: side * off, scale: 0.8 + hash(s * 3.9 + side) * 1.5, tall: 1.1 + hash(s * 5.2 + side) * 0.9, tilt: (hash(s * 7.7 + side) - 0.5) * 0.3, lift: -0.3 });
    }
    if (hash(s * 9.3) < 0.7) {
      const side = hash(s * 2.4) < 0.5 ? -1 : 1;
      sparks.push({ s: s + 2, d: side * (hash(s * 6.8) * (track.halfAt(Math.floor(s)) - 3)), scale: 0.35 + hash(s * 3.1) * 0.3 });
    }
  }
  placeAll(view, world, world.assets.serac, towers);
  placeAll(view, world, world.assets.crystal, sparks);
}

/** 冰隧道里：两壁的发光冰晶 + 洞顶垂下来的冰锥 */
function buildTunnelLights(view, world, from, to) {
  const track = view.track;
  const crystals = [], icicles = [];
  for (let s = Math.max(from + 3, view.s0); s < Math.min(to - 1, view.s1); s += 5.5) {
    const radius = track.widthAt(s) * 0.5 + TUNNEL_SKIRT;
    for (const side of [-1, 1]) {
      crystals.push({ s: s + hash(s * 3.3 + side) * 2.5, d: side * (radius - 0.5), lift: 3.2 + hash(s * 5.1 + side) * 2.6, scale: 0.55 + hash(s * 7.9 + side) * 0.75, tilt: side * -0.5 });
    }
    const d = (hash(s * 9.7) * 2 - 1) * radius * 0.62;
    if (hash(s * 4.2) < 0.72) icicles.push({ s: s + 2.4, d, lift: tunnelRoof(d, radius) - 0.05, scale: 0.7 + hash(s * 6.3) * 1.1 });
  }
  placeAll(view, world, world.assets.crystal, crystals);
  placeAll(view, world, world.assets.stalactite, icicles);
}
