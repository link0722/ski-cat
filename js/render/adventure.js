// 路边雪村与赛道小景。坐标始终按 [沿程、横移、相对高度] 排列，最后一步才转换到世界空间。
// 山是无限的，所以一切按 128 米的分块现做现丢：每块各建一个 SceneryBatch，离开视野就整块释放。
import * as THREE from '../../vendor/three.module.min.js';
import { flatMat } from './models.js';

// 各雪场的外墙、檐口、路标、岩层；雪顶沿用本章雪色，灯火保持暖色以便在夜间辨路。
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

/** 同一个锚点的房子、雪团每次生成时位置都一样。 */
function variation(seed) {
  const value = Math.sin(seed * 91.37) * 31415.9;
  return value - Math.floor(value);
}

/** 按实际长度均分区间。 */
function span(start, end, step, visit) {
  const count = Math.ceil((end - start) / step);
  for (let index = 0; index < count; index++) {
    visit(start + ((end - start) * index) / count, start + ((end - start) * (index + 1)) / count, index);
  }
}

/** 每段合并曲面并按形状批量绘制零件，避免每块木板、每扇窗单独提交。 */
export class SceneryBatch {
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

  /** 把这一块上传给场景；几何体和材质由 World 持有，所有分块共用。 */
  commit(root, assets) {
    if (this.indices.length) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
      geometry.setIndex(this.indices);
      const mesh = new THREE.Mesh(geometry, assets.surface);
      mesh.geometry.computeBoundingSphere();
      root.add(mesh);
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
      mesh.computeBoundingSphere();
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

/** 路边木屋：山墙、窗格、雪檐和冒烟的烟囱。屋顶在滑行区域之外，不参与碰撞。 */
function chalet(batch, house, start, skin, snow, base) {
  const { s1: end, d: center, w: width, h: height } = house;
  const [wall, trim, accent] = skin;
  const half = width / 2;
  const top = (distance, offset) => base + height + 1.8 * (1 - Math.abs(offset - center) / half);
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
    // 两端封口。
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
    windowPane(batch, start, center + side * width * 0.27, base + height * 0.45, 0, size);
  }
  // 山墙上的菱形阁楼灯窗。
  batch.part('box', trim, start - 0.07, center, base + height - 0.15, 0.92, 0.92, 0.14, Math.PI / 4);
  batch.part('light', HONEY, start - 0.16, center, base + height - 0.15, 0.64, 0.64, 0.08, Math.PI / 4);
  batch.part('box', trim, start - 0.06, center, base + 1, 1.1, 2.3, 0.2);
  batch.part('light', HONEY, start - 0.18, center, base + 1.47, 0.55, 0.55, 0.08, Math.PI / 4);
  batch.part('box', accent, start - 0.12, center, base + 2.29, 1.52, 0.18, 0.57);
  const chimney = center + half * 0.54;
  batch.part('box', trim, end - 1.5, chimney, base + height + 1.2, 0.73, 2.3, 0.73);
  batch.part('puff', snow, end - 1.5, chimney, base + height + 2.38, 1.1, 0.39, 1.1);
  for (let index = 0; index < 3; index++) {
    const size = 0.48 + index * 0.24;
    batch.part('puff', 0xdae4f3, end - 1.5 + index * 0.45, chimney + index * 0.28, base + height + 3 + index * 0.72, size, size, size);
  }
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

function springPad(batch, spring, styleName) {
  const { s: center, d: offset, w: width } = spring;
  const st = SPRING_THEMES[styleName] || SPRING_THEMES.snow;
  const radius = width * 0.5;
  const point = (angle, scale, lift) => {
    const distance = center + Math.cos(angle) * radius * scale * 0.8;
    const lateral = offset + Math.sin(angle) * radius * scale;
    return [distance, lateral, batch.track.bankAt(distance, lateral) + lift];
  };
  const rings = st.rings;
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
  const topLift = rings[rings.length - 1][1] + 0.04;
  for (const shift of [-0.35, 0.22]) {
    for (const side of SIDES) {
      const lift = batch.track.bankAt(center, offset) + topLift;
      batch.quad(st.arrow, [center + shift, offset, lift], [center + shift - 0.32, offset + side * 0.72, lift],
        [center + shift - 0.11, offset + side * 0.72, lift], [center + shift + 0.21, offset, lift]);
    }
  }
}

/** 半管两翼的彩色压边与雪道同采样，前后淡入处也随 bankAt 降至地面。 */
function halfPipe(batch, section, from, to, skin) {
  span(Math.max(from, section.s0), Math.min(to, section.s1), 1, (near, far, index) => {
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

/** 所有分块共用的基础几何体和材质，由 World 持有并统一回收。 */
export function createSceneryAssets() {
  return {
    box: new THREE.BoxGeometry(), puff: new THREE.IcosahedronGeometry(0.5, 0),
    solid: flatMat(0xffffff),
    surface: new THREE.MeshLambertMaterial({ flatShading: true, side: THREE.DoubleSide, vertexColors: true }),
    light: new THREE.MeshBasicMaterial(),
  };
}

/**
 * 给一个分块铺小景：锚点落在这一块里的雪村、这一块里的弹跳垫、跨到这一块的半管压边。
 * @param {object} view 分块视图（body.root、s0、s1，由 render/track.js 提供）
 * @param {object} world 提供主题、装饰高度函数
 */
export function buildScenery(view, world) {
  const { track, theme } = world;
  const mountain = track.mountain;
  const palette = SKINS[theme.biome ?? 0];
  const batch = new SceneryBatch(track);
  for (const anchor of mountain.villages) {
    if (anchor.s < view.s0 - 20 || anchor.s >= view.s1 + 20) continue;
    for (const side of SIDES) {
      for (let index = 0; index < 3; index++) {
        const seed = anchor.s + side * 7 + index * 13;
        const distance = anchor.s + (index - 1) * 13 + variation(seed) * 5;
        // 小屋归它中心所在的那一块画，避免相邻两块各画一遍
        if (distance < view.s0 || distance >= view.s1) continue;
        // 屋子只能站在雪堤上：和另一段路并排的那一侧铺成了半坡，站不下，雪堤太窄的这一侧就不放
        const width = 5.7 + variation(seed + 2) * 2;
        const off = 7 + variation(seed + 1) * 7;
        const edge = view.edgeY(distance, side, off);
        if (track.bankReach(Math.floor(distance), side) - track.widthAt(distance) / 2 < off + width * 0.5 + 0.6) continue;
        const offset = side * (track.widthAt(distance) / 2 + off);
        const base = edge - 0.26;
        const house = { d: offset, w: width, h: 3.8 + variation(seed + 3) * 1.6, s1: distance + 3.5 };
        const skin = index === 1 ? [palette[3], palette[1], palette[0]] : [palette[0], palette[1], palette[3]];
        chalet(batch, house, distance - 3.5, skin, theme.snow, base);
      }
    }
  }
  for (const spring of mountain.springs) {
    if (spring.s >= view.s0 - 6 && spring.s < view.s1 + 6) springPad(batch, spring, theme.springStyle || 'snow');
  }
  for (const section of mountain.halves) {
    if (section.s1 > view.s0 && section.s0 < view.s1) halfPipe(batch, section, view.s0, view.s1, palette);
  }
  batch.commit(view.body, world.scenery);
}

/**
 * 这一块里弹跳垫的上升气雾：一团圆鼓鼓的低多边形雪团，跟着时间往上飘。
 * @returns {(run:object, time:number, visible:boolean)=>void} 每帧同步函数
 */
export function createSpray(view, world) {
  const springs = view.track.mountain.springs.filter((spring) => spring.s >= view.s0 && spring.s < view.s1);
  if (!springs.length) return null;
  const { track } = view;
  const assets = world.scenery;
  const count = springs.length * 6;
  const cloud = new THREE.InstancedMesh(assets.puff, assets.solid, count);
  const obj = new THREE.Object3D();
  const color = new THREE.Color();
  const st = SPRING_THEMES[world.theme.springStyle] || SPRING_THEMES.snow;
  cloud.frustumCulled = false;
  cloud.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  for (let index = 0; index < count; index++) cloud.setColorAt(index, color.setHex(index % 2 ? st.puff : st.knob));
  view.body.add(cloud);
  let cursor = 0;
  const puff = (distance, offset, lift, size, tall) => {
    track.toWorld(distance, offset, track.bankAt(distance, offset) + lift, obj.position);
    obj.rotation.set(0, -track.headingAt(distance), lift * 0.23);
    obj.scale.set(size, tall, size);
    obj.updateMatrix();
    cloud.setMatrixAt(cursor++, obj.matrix);
  };
  return (run, time, visible) => {
    cursor = 0;
    if (visible) {
      for (const spring of springs) {
        for (let index = 0; index < 6; index++) {
          const age = (time * 0.85 + index / 6) % 1;
          const size = 0.06 + Math.sin(age * Math.PI) * 0.32;
          const ang = index * 1.05 + time * 1.2;
          puff(spring.s + Math.cos(ang) * 0.6, spring.d + Math.sin(ang) * (0.7 + age * 0.4), 0.18 + age * 2.3, size, size * 1.35);
        }
      }
    }
    cloud.count = cursor;
    cloud.visible = cursor > 0;
    if (cursor) cloud.instanceMatrix.needsUpdate = true;
  };
}
