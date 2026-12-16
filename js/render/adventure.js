// 雪村与立体赛道。坐标始终按 [沿程、横移、相对高度] 排列，最后一步才转换到世界空间。
import * as THREE from '../../vendor/three.module.min.js';
import { flatMat } from './models.js';

// 各章的外墙、檐口、路标、岩层；雪顶沿用本章雪色，灯火保持暖色以便在夜间辨路。
const SKINS = [
  [0xe99c62, 0xbd4149, 0x249fbd, 0x647a94], // 初雪
  [0xd89557, 0x176965, 0xffad41, 0x526c73], // 松林
  [0x69c8d8, 0x355d9c, 0x54e7ed, 0x4384b1], // 冰湖
  [0xf3ad69, 0x963f38, 0xffc64b, 0x9c5f51], // 峡谷
  [0x9684ce, 0x423878, 0xff8674, 0x495181], // 雪夜
  [0x37adac, 0x28487a, 0x6affc8, 0x297d9a], // 极光
  [0xffc5b0, 0xaf3c62, 0xff759d, 0x927292], // 樱谷
  [0xff98c3, 0x7f45b2, 0x49e5e3, 0x9772c6], // 糖果
  [0xc16b4a, 0x52374a, 0xff783e, 0x544351], // 温泉
  [0xffb971, 0xc33756, 0xac75ff, 0x6c529f], // 蘑菇
];
const TIMBER = 0x693e38;
const HONEY = 0xffc45a;
const SIDES = [-1, 1];

/** 同一关重开时，房屋和雪团的位置不变。 */
function variation(seed) {
  const value = Math.sin(seed * 91.37) * 31415.9;
  return value - Math.floor(value);
}

/** 按实际长度均分区间，精确保留引坡分界与断面端点。 */
function span(start, end, step, visit) {
  const count = Math.ceil((end - start) / step);
  for (let index = 0; index < count; index++) {
    visit(start + (end - start) * index / count, start + (end - start) * (index + 1) / count, index);
  }
}

/** 每段合并曲面并按形状批量绘制零件，避免每块木板、每扇窗单独提交。 */
class SceneryBatch {
  /** 只在建关时暂存顶点和实例矩阵。 */
  constructor(track) {
    this.track = track;
    this.positions = [];
    this.colors = [];
    this.indices = [];
    this.parts = { box: [], light: [], puff: [] };
    this.point = new THREE.Vector3();
    this.color = new THREE.Color();
    this.object = new THREE.Object3D();
  }

  /** 铺一块双面可见的四边形，平面法线由材质按三角形计算。 */
  quad(color, first, second, third, fourth) {
    const base = this.positions.length / 3;
    this.color.setHex(color);
    for (const [distance, offset, height] of [first, second, third, fourth]) {
      this.track.toWorld(distance, offset, height, this.point);
      this.positions.push(this.point.x, this.point.y, this.point.z);
      this.colors.push(this.color.r, this.color.g, this.color.b);
    }
    this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** 木料、发光玻璃、积雪共用单位模型；局部横轴跟随赛道朝向。 */
  part(shape, color, distance, offset, height, width, tall, depth, roll = 0) {
    const obj = this.object;
    this.track.toWorld(distance, offset, height, obj.position);
    obj.rotation.set(0, -this.track.headingAt(distance), roll);
    obj.scale.set(width, tall, depth);
    obj.updateMatrix();
    this.parts[shape].push({ matrix: obj.matrix.clone(), color });
  }

  /** 把静态段上传给场景；不同段共用基础几何和材质，但可以独立剔除。 */
  commit(root, assets) {
    if (this.indices.length) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
      geometry.setIndex(this.indices);
      root.add(new THREE.Mesh(geometry, assets.surface));
    }
    for (const [shape, parts] of Object.entries(this.parts)) {
      if (!parts.length) continue;
      const mesh = new THREE.InstancedMesh(shape === 'puff' ? assets.puff : assets.box,
        shape === 'light' ? assets.light : assets.solid, parts.length);
      // 颜色只在创建时上传一次，后续帧不再遍历静态实例。
      parts.forEach(({ matrix, color }, index) => {
        mesh.setMatrixAt(index, matrix);
        mesh.setColorAt(index, this.color.setHex(color));
      });
      root.add(mesh);
    }
  }
}

/** 雪窗四格、深木框和积雪窗台。正面朝来路，两侧窗朝赛道。 */
function windowPane(batch, distance, offset, height, side, size) {
  /** 沿窗户外法线逐层铺设，避免玻璃与窗格共面闪烁。 */
  const layer = (shape, color, lift, out, width, tall, depth) => {
    batch.part(shape, color, distance - (side ? 0 : out), offset + side * out, height + lift * size,
      side ? depth : width * size, tall * size, side ? width * size : depth);
  };
  layer('box', TIMBER, 0, 0.04, 1.18, 1.24, 0.16);
  layer('light', 0xffdb77, 0, 0.13, 0.94, 1, 0.05);
  layer('box', TIMBER, 0, 0.17, 0.075, 1, 0.06);
  layer('box', TIMBER, 0.06, 0.17, 1, 0.075, 0.06);
  layer('puff', 0xfffafa, -0.62, 0.15, 1.38, 0.23, 0.44);
}

/** 实体木屋：可滑屋面由物理采样，路旁小屋复用同一套山墙、窗格和雪檐。 */
function chalet(batch, house, start, skin, snow, base = 0, roadside = false) {
  const { s1: end, d: center, w: width, h: height } = house;
  const [wall, trim, accent] = skin;
  const half = width / 2;
  /** 路旁屋顶加高起脊，滑行区域绝不额外垫高。 */
  const top = (distance, offset) => roadside ? base + height + 1.8 * (1 - Math.abs(offset - center) / half)
    : batch.track.deckHeight(house, distance, offset);
  for (const side of SIDES) {
    const edge = center + side * half;
    const face = edge - side * 0.28;
    // 雪帽、彩色檐板和下方木墙沿坡度一起弯曲。
    span(start, end, 1.5, (near, far) => {
      const low = top(near, edge), high = top(far, edge);
      batch.quad(snow, [near, center, top(near, center)], [near, edge, low], [far, edge, high], [far, center, top(far, center)]);
      batch.quad(snow, [near, edge, low], [far, edge, high], [far, edge, high - 0.19], [near, edge, low - 0.19]);
      batch.quad(trim, [near, edge, low - 0.19], [far, edge, high - 0.19], [far, face, high - 0.5], [near, face, low - 0.5]);
      batch.quad(wall, [near, face, low - 0.5], [far, face, high - 0.5], [far, face, base - 1.2], [near, face, base - 1.2]);
      // 深色墙脚与檐下横梁，把长屋面分成木构、墙体与积雪三层。
      const beam = face + side * 0.035;
      for (const lift of [0.34, height - 0.87]) {
        batch.quad(TIMBER, [near, beam, base + lift], [far, beam, base + lift],
          [far, beam, base + lift + 0.17], [near, beam, base + lift + 0.17]);
      }
    });
    // 两端均封口；引坡背后不再叠加可见的门窗。
    for (const cap of [start, end]) {
      const peak = top(cap, center), eave = top(cap, edge);
      batch.quad(wall, [cap, center, base - 1.2], [cap, face, base - 1.2], [cap, face, eave - 0.5], [cap, center, peak - 0.5]);
      batch.quad(trim, [cap, center, peak - 0.5], [cap, face, eave - 0.5], [cap, edge, eave - 0.18], [cap, center, peak - 0.18]);
      batch.quad(snow, [cap, center, peak], [cap, edge, eave], [cap, edge, eave - 0.18], [cap, center, peak - 0.18]);
      batch.part('box', TIMBER, cap, face, base + height * 0.43, 0.22, height - 0.28, 0.24);
    }
    const size = Math.min(1.12, height * 0.33, width * 0.18);
    for (let distance = start + 1.65; distance < end - 0.9; distance += 3.3) {
      windowPane(batch, distance, face, base + height * 0.46, side, size);
      for (const shutter of SIDES) {
        batch.part('box', trim, distance + shutter * 0.76 * size, face + side * 0.08, base + height * 0.46, 0.12, size * 1.15, size * 0.28);
      }
      if (distance + 1.9 < end) batch.part('box', TIMBER, distance + 1.65, face, base + height * 0.44, 0.18, height - 0.5, 0.19);
      batch.part('puff', snow, distance, edge, base + height - 0.14, 0.42, 0.36, 1.48);
    }
    if (roadside || !house.rise) windowPane(batch, start, center + side * width * 0.27, base + height * 0.45, 0, size);
  }
  if (roadside || !house.rise) {
    // 山墙上的菱形阁楼灯窗。
    batch.part('box', trim, start - 0.07, center, base + height - 0.15, 0.92, 0.92, 0.14, Math.PI / 4);
    batch.part('light', HONEY, start - 0.16, center, base + height - 0.15, 0.64, 0.64, 0.08, Math.PI / 4);
    batch.part('box', trim, start - 0.06, center, base + 1, 1.1, 2.3, 0.2);
    batch.part('light', HONEY, start - 0.18, center, base + 1.47, 0.55, 0.55, 0.08, Math.PI / 4);
    batch.part('box', accent, start - 0.12, center, base + 2.29, 1.52, 0.18, 0.57);
  }
  // 只有不可滑的路旁屋顶有烟囱，避免引入没有碰撞体的障碍物。
  if (roadside) {
    const chimney = center + half * 0.54;
    batch.part('box', trim, end - 1.5, chimney, base + height + 1.2, 0.73, 2.3, 0.73);
    batch.part('puff', snow, end - 1.5, chimney, base + height + 2.38, 1.1, 0.39, 1.1);
    for (let index = 0; index < 3; index++) {
      const size = 0.48 + index * 0.24;
      batch.part('puff', 0xdae4f3, end - 1.5 + index * 0.45, chimney + index * 0.28, base + height + 3 + index * 0.72, size, size, size);
    }
  }
}

/** 实心引坡只铺到 rise 的终点，后续区间由屋面或桥板独占。 */
function approach(batch, deck, end, snow) {
  const { d: center, w: width } = deck;
  span(deck.s0, end, 1, (near, far) => {
    for (const side of SIDES) {
      const edge = center + side * width / 2;
      const low = batch.track.deckHeight(deck, near, edge), high = batch.track.deckHeight(deck, far, edge);
      batch.quad(snow, [near, center, batch.track.deckHeight(deck, near, center)], [near, edge, low],
        [far, edge, high], [far, center, batch.track.deckHeight(deck, far, center)]);
      batch.quad(0xa1c4df, [near, edge, low], [far, edge, high], [far, edge, -0.15], [near, edge, -0.15]);
    }
  });
  if (deck.type !== 'roof') {
    const left = center - width / 2, right = center + width / 2;
    const ceiling = batch.track.deckHeight(deck, end, center) - 0.4;
    batch.quad(0x90b5d4, [end, left, ceiling], [end, right, ceiling], [end, right, -0.15], [end, left, -0.15]);
  }
}

/** 木桥、断裂高架、浮台与洞顶共享 0.4 米厚的板体；不跨越相邻结构之间的缺口。 */
function spanDeck(batch, deck, start, skin, snow) {
  const { s1: end, w: width, d: center, type } = deck;
  const left = center - width / 2, right = center + width / 2;
  const wood = type === 'bridge';
  const tunnel = type === 'tunnel';
  const trim = wood ? TIMBER : tunnel ? skin[3] : skin[1];
  // 横木的接缝也属于桥面，用深木色窄条代替镂空，低桥与雪岸仅相差数据指定的高度。
  span(start, end, wood ? 0.72 : 1.25, (near, far, index) => {
    /** 顶点只从物理面向下挤出，不能把冰谷的负高度或半管高度重复加进来。 */
    const point = (distance, offset, drop = 0) => [distance, offset, batch.track.deckHeight(deck, distance, offset) - drop];
    const seam = wood ? near + (far - near) * 0.06 : near;
    if (wood) batch.quad(trim, point(near, left), point(near, right), point(seam, right), point(seam, left));
    const plank = [0xc07946, 0xe59f59, 0xd68c50, 0xe2a66a][index % 4];
    batch.quad(wood ? plank : snow, point(seam, left), point(seam, right), point(far, right), point(far, left));
    batch.quad(trim, point(near, left, 0.4), point(near, right, 0.4), point(far, right, 0.4), point(far, left, 0.4));
    for (const edge of [left, right]) {
      batch.quad(trim, point(near, edge), point(far, edge), point(far, edge, 0.4), point(near, edge, 0.4));
      if (tunnel) continue;
      const inside = edge + (edge === left ? 1 : -1) * Math.min(0.26, width * 0.08);
      const band = wood ? TIMBER : index % 4 < 2 ? skin[2] : HONEY;
      batch.quad(band, point(near, edge, -0.018), point(far, edge, -0.018), point(far, inside, -0.018), point(near, inside, -0.018));
    }
  });
  for (const cap of [start, end]) {
    const top = batch.track.deckHeight(deck, cap, center);
    batch.quad(trim, [cap, left, top], [cap, right, top], [cap, right, top - 0.4], [cap, left, top - 0.4]);
  }
  if (tunnel) return;
  // 冰谷木桥用外沿短桩和缆索，不把桥墩插入深谷；普通高架把支撑留在通道外。
  const lowBridge = wood && deck.h < 0.5;
  // 断面前后用成对的金色短标记提示起跳和落地区，不用任何装饰跨越断口。
  if (type === 'fork' || type === 'platform') {
    for (const side of SIDES) {
      const edge = center + side * (width / 2 - 0.54);
      for (const distance of [start + 0.55, end - 0.55]) {
        batch.part('light', HONEY, distance, edge, batch.track.deckHeight(deck, distance, edge), 0.48, 0.14, 0.56);
      }
    }
  }
  span(start, end, lowBridge ? 3.2 : 5, (near, far, index) => {
    for (const side of SIDES) {
      const edge = center + side * (width / 2 + 0.09);
      const top = batch.track.deckHeight(deck, near, edge);
      if (wood) {
        for (const post of far >= end - 0.001 ? [near, end] : [near]) {
          batch.part('box', TIMBER, post, edge, top + 0.26, 0.26, 1.1, 0.27);
          batch.part('light', index % 2 ? HONEY : skin[2], post, edge, top + 0.76, 0.29, 0.15, 0.3);
          batch.part('puff', snow, post, edge, top + 0.89, 0.4, 0.22, 0.4);
        }
        batch.quad(0x99603d, [near, edge, top + 0.5], [far, edge, top + 0.5], [far, edge, top + 0.59], [near, edge, top + 0.59]);
      }
      if (!lowBridge && type !== 'platform' && !batch.track.isGap(near) && index % 2 === 0) {
        batch.part('box', trim, near, edge, top / 2 - 0.25, 0.38, top + 0.35, 0.55);
        batch.part('box', skin[2], near, edge, top - 0.55, 0.49, 0.3, 0.68);
      }
    }
  });
}

/** 涵洞的圆肩开在通行宽度以外，净高与物理顶板一致；冰洞有晶簇，矿洞有木框与矿灯。 */
function tunnelWalls(batch, deck, start, skin, snow, style) {
  const { d: center, w: width, s1: end } = deck;
  const ice = style === 3 || style === 6;
  const mine = style === 4 || style === 9;
  const rock = skin[3], rim = ice ? 0x9df9ff : mine ? 0xc07845 : 0xabb9ca;
  const top = batch.track.deckHeight(deck, start, center);
  const ceiling = top - 0.4;
  const half = width / 2;
  // 侧壁外扩并沉入两侧雪堤。分层的倒角从洞顶连续过渡到竖墙。
  const profile = [[0, ceiling], [0.48, ceiling - 0.27], [0.82, ceiling - 1], [0.82, -0.6],
    [3.5, -0.6], [3.1, top - 0.75], [1.6, top + 0.23], [0, top]];
  for (const side of SIDES) {
    const edge = center + side * half;
    /** 沿截面向两侧镜像，不改变中心通道。 */
    const vertex = (distance, index) => [distance, edge + side * profile[index][0], profile[index][1]];
    span(start, end, 2.2, (near, far, step) => {
      for (let index = 0; index < profile.length - 1; index++) {
        const color = index >= 5 ? snow : ice && (step + index) % 3 === 0 ? 0x61cce4 : rock;
        batch.quad(color, vertex(near, index), vertex(near, index + 1), vertex(far, index + 1), vertex(far, index));
      }
    });
    for (const cap of [start, end]) {
      for (let index = 0; index < 3; index++) {
        batch.quad(index === 1 ? rim : rock, vertex(cap, index), vertex(cap, index + 1), vertex(cap, 6 - index), vertex(cap, 7 - index));
      }
      // 大块岩肩向雪堤逐级收低；入口单独做厚度，不能只剩一块平板悬在路面上。
      for (let index = 0; index < 4; index++) {
        const offset = edge + side * (2.45 + index * 1.68);
        const crest = top + 1.6 - index * 0.88;
        batch.part('puff', rock, cap, offset, crest * 0.45, 4.36, crest * 1.3, 5.1);
        batch.part('puff', snow, cap, offset, crest * 0.93, 4.54, 2.25, 5.36);
      }
      if (mine) {
        batch.part('box', rim, cap, edge + side * 0.79, ceiling / 2, 1.13, top + 0.3, 1.26);
        for (const lift of [0.95, ceiling - 0.72]) {
          batch.part('box', 0x473847, cap, edge + side * 0.79, lift, 1.29, 0.46, 1.41);
          batch.part('light', HONEY, cap, edge + side * 0.79, lift, 0.52, 0.17, 1.46);
        }
      } else if (ice) {
        // 发光晶柱沿两侧向外展开，顶端用切面形成尖峰。
        for (let index = 0; index < 4; index++) {
          const offset = edge + side * (0.77 + index * 0.84);
          const height = top * (0.74 + 0.52 * variation(index + 5));
          const tint = index % 2 ? 0x6adce8 : 0x428cd8;
          batch.part('box', tint, cap - 0.9, offset, height * 0.44, 0.87, height, 0.93, -side * index * 0.06);
          batch.part('box', 0xb8ffff, cap - 0.91, offset + side * index * 0.03 * height, height * 0.94, 0.62, 0.62, 0.88, Math.PI / 4);
          batch.part('light', 0x94ffff, cap - 1.38, offset, height * 0.44, 0.12, height * 0.75, 0.07, -side * index * 0.06);
        }
      } else {
        for (let course = 0; course < 6; course++) {
          batch.part('box', course % 2 ? rim : 0x899eb8, cap, edge + side * 0.94, (course + 0.5) * top / 6, 1.69, top / 6 - 0.06, 1.4);
        }
      }
    }
    // 重复的明暗框架形成速度参照，灯槽避开滑行净空。
    span(start, end, 5.4, (near, far, index) => {
      const post = edge + side * 0.59;
      const frame = mine ? TIMBER : rim;
      batch.part('box', frame, near, post, ceiling * 0.42, 0.7, ceiling, 0.62);
      batch.part('box', mine ? rim : rock, near, edge + side * 0.45, ceiling - 0.34, 0.45, 1.14, 0.69, side * 0.66);
      batch.part('box', frame, near, center + side * half / 2, top - 0.22, half + 0.32, 0.32, 0.64);
      batch.part('light', ice ? 0x71fff0 : HONEY, near, edge + side * 0.14, ceiling * 0.56, 0.27, 0.62, 0.37);
      batch.part('box', TIMBER, near, edge + side * 0.14, ceiling * 0.56 + 0.34, 0.32, 0.11, 0.47);
      if (ice) {
        for (let shard = 0; shard < 3; shard++) {
          const size = 0.7 + variation(index + shard * 13) * 1.25;
          batch.part('box', shard === 1 ? 0x6be6ef : 0xc6fbff, near + (far - near) * 0.55,
            edge + side * (0.52 + shard * 0.4), top - 0.15, 0.46, size, 0.61, side * (1 - shard) * 0.44);
        }
      } else if (!mine) {
        batch.part('puff', rock, near, edge + side * 1.64, top - 0.45, 2.25, 1.96, 2.8);
        batch.part('puff', snow, near, edge + side * 1.64, top + 0.24, 2.55, 1.04, 2.68);
      }
    });
  }
  // 入口石楣上交替的楔形砖与中央锁石，矿洞则用铆钉横梁。
  span(-half, half, 1.15, (left, right, index) => {
    const inset = (left + right) * 0.022;
    const color = mine ? TIMBER : index % 2 ? rim : rock;
    batch.quad(color, [start - 0.34, center + left, top], [start - 0.34, center + right, top],
      [start - 0.34, center + right - inset, ceiling], [start - 0.34, center + left - inset, ceiling]);
    if (mine) batch.part('box', 0xd5b290, start - 0.36, center + (left + right) / 2, top - 0.2, 0.13, 0.13, 0.08);
  });
  batch.part('light', ice ? skin[2] : HONEY, start - 0.39, center, top - 0.2, 0.26, 0.26, 0.08, Math.PI / 4);
}

/** 小屋沿起终点和可滑屋顶形成村落，避开冰谷、急弯回头路与半管边沿。 */
function village(level, track, clear, batchAt, bankHeight) {
  const cabins = [];
  const centers = [32, level.finishS - 15];
  for (const deck of level.structures || []) {
    if (deck.type === 'roof') centers.push((deck.s0 + deck.s1) / 2);
  }
  const point = new THREE.Vector3();
  for (const anchor of centers) {
    for (const side of SIDES) {
      for (let index = 0; index < 3; index++) {
        const seed = anchor + side * 7 + index * 13;
        const distance = anchor + (index - 1) * 13 + variation(seed) * 5;
        if (distance < 9 || distance > track.length - 6) continue;
        if (track.isCliffEdge(distance) || track.isGap(distance) || track.bankAt(distance, 10)) continue;
        const off = 7 + variation(seed + 1) * 7;
        const offset = side * (track.widthAt(distance) / 2 + off);
        const base = bankHeight(off) - 0.26;
        track.toWorld(distance, offset, base, point);
        if (!clear(point.x, point.z, distance, 6)) continue;
        // 相邻村落共享占地检查，后续树林也会让出这些位置。
        if (cabins.some((cabin) => Math.hypot(cabin.x - point.x, cabin.z - point.z) < 10)) continue;
        cabins.push({ x: point.x, z: point.z });
        const house = { d: offset, w: 5.7 + variation(seed + 2) * 2, h: 3.8 + variation(seed + 3) * 1.6, s1: distance + 3.5 };
        const [wall, trim, accent] = SKINS[level.chapter.biome ?? ((level.chapter.id - 1) % SKINS.length)];
        const skin = index === 1 ? [accent, trim, wall] : [wall, trim, accent];
        chalet(batchAt(distance), house, distance - 3.5, skin, level.chapter.snow, base, true);
      }
    }
  }
  return cabins;
}

/**
 * 地图主题适配弹跳垫：随玩家所选地图的 springStyle 切换完全对应的造型与配色！
 *   snow(冰蓝雪垫) / forest(苔藓木桩) / ice(冰晶棱阵) / canyon(峡谷气流口) / night(暖灯跳环) /
 *   aurora(极光符文阵) / sakura(巨型粉樱花垫) / candy(马卡龙软糖垫) / volcano(沸腾温泉) / mushroom(弹跳蘑菇)
 */
const SPRING_THEMES = {
  snow:     { rings: [[1, 0.04, 0x90caf9], [0.9, 0.2, 0x29b6f6], [0.74, 0.28, 0xe1f5fe], [0.46, 0.34, 0xffffff], [0, 0.36]], knob: 0xffffff, arrow: 0x0288d1, puff: 0xe1f5fe, shape: 'puff' },
  forest:   { rings: [[1, 0.04, 0x5d4037], [0.92, 0.22, 0x8d6e63], [0.78, 0.28, 0x66bb6a], [0.48, 0.32, 0xa5d6a7], [0, 0.34]], knob: 0x43a047, arrow: 0xfff59d, puff: 0xc8e6c9, shape: 'puff' },
  ice:      { rings: [[1, 0.04, 0x29b6f6], [0.88, 0.22, 0x4dd0e1], [0.72, 0.25, 0x84ffff], [0.44, 0.3, 0xe0f7fa], [0, 0.34]], knob: 0xb2ebf2, arrow: 0x006064, puff: 0xa7f5ff, shape: 'box' },
  canyon:   { rings: [[1, 0.04, 0x8d4e38], [0.9, 0.2, 0xd87a4a], [0.76, 0.14, 0xffb74d], [0.48, 0.18, 0xffe082], [0, 0.22]], knob: 0xa16045, arrow: 0xffffff, puff: 0xffe0b2, shape: 'puff' },
  night:    { rings: [[1, 0.04, 0x3949ab], [0.9, 0.22, 0x5c6bc0], [0.76, 0.26, 0xffca28], [0.46, 0.3, 0xfff59d], [0, 0.32]], knob: 0xffe082, arrow: 0x283593, puff: 0xffe082, shape: 'light' },
  aurora:   { rings: [[1, 0.04, 0x1b5e7a], [0.88, 0.2, 0x26c6da], [0.72, 0.24, 0x64ffda], [0.42, 0.28, 0xb388ff], [0, 0.32]], knob: 0x64ffda, arrow: 0xffffff, puff: 0x64ffda, shape: 'light' },
  sakura:   { rings: [[1, 0.04, 0xf48fb1], [0.92, 0.22, 0xf8bbd0], [0.76, 0.28, 0xffcdd2], [0.42, 0.34, 0xfff176], [0, 0.36]], knob: 0xff80ab, arrow: 0xc2185b, puff: 0xffb7d5, shape: 'puff' },
  candy:    { rings: [[1, 0.04, 0xba68c8], [0.92, 0.24, 0xff80ab], [0.74, 0.32, 0x80d8ff], [0.44, 0.38, 0xfff59d], [0, 0.42]], knob: 0xffffff, arrow: 0xe91e63, puff: 0xffd1ec, shape: 'puff' },
  volcano:  { rings: [[1, 0.04, 0x5d4a44], [0.88, 0.19, 0xff7043], [0.76, 0.12, 0x16b8cc], [0.5, 0.13, 0x89fff4], [0, 0.15]], knob: 0x4a3b38, arrow: 0xffffff, puff: 0xffe0d0, shape: 'puff' },
  mushroom: { rings: [[1, 0.04, 0xffe7a2], [0.95, 0.19, 0xb82c5a], [0.88, 0.26, 0xff4858], [0.52, 0.36, 0xff7052], [0, 0.4]], knob: 0xfff5ce, arrow: 0xffefab, puff: 0xfff5ce, shape: 'puff' },
};

function springPad(batch, spring, skin, styleName) {
  const { s: center, d: offset, w: width } = spring;
  const st = SPRING_THEMES[styleName] || SPRING_THEMES[spring.type === 'geyser' ? 'volcano' : 'mushroom'];
  const radius = width * 0.5;
  const point = (angle, scale, lift) => {
    const distance = center + Math.cos(angle) * radius * scale * 0.8;
    const lateral = offset + Math.sin(angle) * radius * scale;
    return [distance, lateral, batch.track.bankAt(distance, lateral) + lift];
  };
  const rings = st.rings;
  const topLift = rings[rings.length - 1][1] + 0.04;
  span(0, Math.PI * 2, Math.PI / 10, (first, last, index) => {
    for (let ring = 0; ring < rings.length - 1; ring++) {
      const [outer, high, color] = rings[ring], [inner, low] = rings[ring + 1];
      batch.quad(color, point(first, outer, high), point(last, outer, high), point(last, inner, low), point(first, inner, low));
    }
    if (index % 2) return;
    const p = point(first, styleName === 'mushroom' ? 0.68 : 0.88, styleName === 'mushroom' ? 0.32 : 0.18);
    if (st.shape === 'light') batch.part('light', st.knob, ...p, 0.32, 0.38, 0.32);
    else if (st.shape === 'box') batch.part('box', st.knob, ...p, 0.36, 0.65, 0.36, 0.25);
    else batch.part('puff', st.knob, ...p, 0.46, styleName === 'mushroom' ? 0.12 : 0.32, 0.42);
  });
  for (const shift of [-0.35, 0.22]) {
    for (const side of SIDES) {
      const lift = batch.track.bankAt(center, offset) + topLift;
      batch.quad(st.arrow, [center + shift, offset, lift], [center + shift - 0.32, offset + side * 0.72, lift],
        [center + shift - 0.11, offset + side * 0.72, lift], [center + shift + 0.21, offset, lift]);
    }
  }
}

/** 半管两翼的彩色压边与雪道同采样，前后淡入处也随 bankAt 降至地面。 */
function halfPipe(batch, section, skin) {
  span(section.s0, section.s1, 1, (near, far, index) => {
    for (const side of SIDES) {
      /** 用边缘内缩量定位压边，不假定半管前后等宽。 */
      const point = (distance, inset) => {
        const offset = side * (batch.track.widthAt(distance) / 2 - inset);
        return [distance, offset, batch.track.bankAt(distance, offset) + 0.048];
      };
      batch.quad(index % 8 < 6 ? skin[2] : skin[1], point(near, 0), point(near, 0.34), point(far, 0.34), point(far, 0));
      if (index % 8 < 3) batch.quad(skin[3], point(near, 1.12), point(near, 1.29), point(far, 1.29), point(far, 1.12));
    }
  });
}

/** 雪崩和主题弹簧上升气雾共用低多边形粒子，单帧只提交一次更新。 */
function movingSnow(root, track, assets, springs, avalanche, springStyle) {
  const waveCount = 84, sprayCount = 28;
  const snowCount = avalanche ? waveCount + sprayCount : 0;
  const count = snowCount + springs.length * 6;
  if (!count) return null;
  const cloud = new THREE.InstancedMesh(assets.puff, assets.solid, count);
  const obj = new THREE.Object3D();
  const color = new THREE.Color();
  cloud.frustumCulled = false;
  cloud.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  cloud.visible = false;
  root.add(cloud);
  const st = SPRING_THEMES[springStyle] || SPRING_THEMES.snow;
  for (let index = 0; index < count; index++) {
    const hex = index < snowCount
      ? [0xc0e5fa, 0xf4fdff, 0x91bfe6, 0xffffff][index % 4]
      : (index % 2 ? st.puff : st.knob);
    cloud.setColorAt(index, color.setHex(hex));
  }
  let cursor;
  const puff = (distance, offset, lift, size, tall, depth) => {
    track.toWorld(distance, offset, track.bankAt(distance, offset) + lift, obj.position);
    obj.rotation.set(0, -track.headingAt(distance), lift * 0.23);
    obj.scale.set(size, tall, depth);
    obj.updateMatrix();
    cloud.setMatrixAt(cursor++, obj.matrix);
  };
  return (run, time) => {
    cursor = 0;
    const front = run.avalancheS, gap = run.s - front;
    if (avalanche && front >= 0 && gap < 100) {
      const half = track.widthAt(front) / 2;
      for (let index = 0; index < waveCount; index++) {
        const phase = time * 3 + index * 1.9;
        const lane = (index % 21) / 10 - 1;
        const offset = lane * (half + 1.6) + Math.sin(phase) * 0.48;
        const size = 2.3 + 1.6 * variation(index);
        const side = Math.min(1, Math.abs(offset - run.d * 0.83) / 5);
        const height = Math.max(0.13, Math.min(1, Math.max((gap - 7) / 6, side * side)));
        if (index < 42) {
          const back = index < 21 ? 0 : 3.2;
          puff(front - back - size * 0.5, offset, height * (1.3 + back + 0.6 * Math.sin(phase)), size, size * height * 1.8, size);
        } else {
          const age = (time * 1.3 + variation(index)) % 1;
          const radius = (1 - age) * (index < 63 ? 1.7 : 0.48);
          puff(front + age * (2 + side * 7), offset, height * (0.5 + 5 * Math.sin(age * Math.PI)), radius, radius, radius);
        }
      }
      const pressure = Math.min(1, (24 - gap) / 16);
      if (pressure > 0) {
        for (let index = 0; index < sprayCount; index++) {
          const age = (time * 1.26 + variation(index + 91)) % 1;
          const side = index % 2 ? 1 : -1;
          const drift = 2.4 + variation(index + 42) * 2.6 + age * 1.8;
          const offset = run.d + side * drift;
          const size = (0.16 + variation(index) * 0.68) * pressure * Math.sin(age * Math.PI);
          puff(run.s - 5 + age * 11, offset, 0.6 + variation(index + 34) * 3 + age * 1.4, size, size, size * 1.4);
        }
      }
    }
    for (const spring of springs) {
      if (Math.abs(spring.s - run.s) > 130) continue;
      for (let index = 0; index < 6; index++) {
        const age = (time * 0.85 + index / 6) % 1;
        const size = 0.06 + Math.sin(age * Math.PI) * 0.32;
        const ang = index * 1.05 + time * 1.2;
        puff(spring.s + Math.cos(ang) * 0.6, spring.d + Math.sin(ang) * (0.7 + age * 0.4),
          0.18 + age * 2.3, size, size * 1.35, size);
      }
    }
    cloud.count = cursor;
    cloud.visible = cursor > 0;
    if (cursor) cloud.instanceMatrix.needsUpdate = true;
  };
}

/** 建关入口。几何体和实例挂在 World.root，材质由 World 统一持有及回收。 */
export function buildAdventure(world, clear, bankHeight) {
  const { level, track, root } = world;
  const { chapter, structures = [], sections = [], springs = [] } = level;
  const biomeIdx = chapter.biome ?? ((chapter.id - 1) % SKINS.length);
  const skin = SKINS[biomeIdx];
  const batches = new Map();
  /** 同一区间的村落、洞口和弹跳点共用静态批次。 */
  const batchAt = (distance) => {
    const key = Math.floor(distance / 96);
    if (!batches.has(key)) batches.set(key, new SceneryBatch(track));
    return batches.get(key);
  };
  const cabins = village(level, track, clear, batchAt, bankHeight);
  for (const deck of structures) {
    const batch = batchAt(deck.s0);
    const style = deck.style ?? (biomeIdx + 1);
    const palette = SKINS[((style - 1) % SKINS.length + SKINS.length) % SKINS.length];
    const start = Math.min(deck.s1, deck.s0 + (deck.rise || 0));
    if (start > deck.s0) approach(batch, deck, start, chapter.snow);
    if (start >= deck.s1) continue;
    if (deck.type === 'roof') chalet(batch, deck, start, palette, chapter.snow);
    else spanDeck(batch, deck, start, palette, chapter.snow);
    if (deck.type === 'tunnel') tunnelWalls(batch, deck, start, palette, chapter.snow, style);
  }
  const springStyle = chapter.springStyle || chapter.id;
  for (const spring of springs) springPad(batchAt(spring.s), spring, skin, springStyle);
  for (const section of sections) {
    if (section.type === 'halfPipe') halfPipe(batchAt(section.s0), section, skin);
  }
  const assets = {
    box: new THREE.BoxGeometry(), puff: new THREE.IcosahedronGeometry(0.5, 0),
    solid: flatMat(0xffffff),
    surface: new THREE.MeshLambertMaterial({ flatShading: true, side: THREE.DoubleSide, vertexColors: true }),
    light: new THREE.MeshBasicMaterial(),
  };
  for (const batch of batches.values()) batch.commit(root, assets);
  return { cabins, sync: movingSnow(root, track, assets, springs, level.avalanche, springStyle) };
}
