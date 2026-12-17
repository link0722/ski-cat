// =============================================================
// models.js —— 用代码拼出来的低多边形 3D 模型
// 不使用任何外部美术素材：猫、雪板、树、石头、雪人、弹弓、终点门……
// 都由球、圆锥、方块等基础几何体组合而成。
// =============================================================
import * as THREE from '../../vendor/three.module.min.js';
import { platform } from '../platform/index.js';

/** 材质与贴图缓存：同色材质/雪板贴图/雪道贴图只创建一次，防止显存泄漏 */
const matCache = new Map();
const skiTexCache = new Map();
const trackTexCache = new Map();
const dotTexCache = new Map();

/**
 * 合并多个带局部矩阵的 BufferGeometry 为单个几何体（减少 InstancedMesh 的 Draw Call）
 * @param {Array<{geo:THREE.BufferGeometry, matrix?:THREE.Matrix4}>} list
 * @returns {THREE.BufferGeometry}
 */
export function mergeGeos(list) {
  let totalVerts = 0;
  let totalIdx = 0;
  const prepared = list.map(({ geo, matrix }) => {
    const g = geo.index ? geo : geo.clone();
    const pos = g.attributes.position;
    const count = pos.count;
    const idx = g.index ? g.index.array : null;
    const iCount = idx ? idx.length : count;
    totalVerts += count;
    totalIdx += iCount;
    return { g, matrix, count, idx, iCount, owned: g !== geo };
  });
  const positions = new Float32Array(totalVerts * 3);
  const indices = new Uint32Array(totalIdx);
  const v = new THREE.Vector3();
  let vOff = 0, iOff = 0;
  for (const item of prepared) {
    const pos = item.g.attributes.position;
    for (let k = 0; k < item.count; k++) {
      v.fromBufferAttribute(pos, k);
      if (item.matrix) v.applyMatrix4(item.matrix);
      const o = (vOff + k) * 3;
      positions[o] = v.x;
      positions[o + 1] = v.y;
      positions[o + 2] = v.z;
    }
    if (item.idx) {
      for (let k = 0; k < item.iCount; k++) indices[iOff + k] = item.idx[k] + vOff;
    } else {
      for (let k = 0; k < item.count; k++) indices[iOff + k] = vOff + k;
    }
    vOff += item.count;
    iOff += item.iCount;
    if (item.owned) item.g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  out.setIndex(new THREE.BufferAttribute(indices, 1));
  out.computeVertexNormals();
  // 释放源临时几何体
  for (const { geo } of list) geo.dispose();
  return out;
}

/**
 * 获取一个平面着色（低多边形风格）的 Lambert 材质
 * @param {number} color 颜色
 * @param {object} extra 额外材质参数（如 emissive）
 */
export function flatMat(color, extra = {}) {
  const key = color + JSON.stringify(extra);
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshLambertMaterial({ color, flatShading: true, ...extra }));
  return matCache.get(key);
}

/**
 * 创建网格并设置位置/缩放的小工具
 * @param {THREE.BufferGeometry} geo 几何体
 * @param {THREE.Material} mat 材质
 * @param {number[]} pos 位置 [x,y,z]
 * @param {number[]} scale 缩放 [x,y,z]
 */
function mk(geo, mat, pos = [0, 0, 0], scale = [1, 1, 1]) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(...pos);
  m.scale.set(...scale);
  return m;
}

/**
 * 生成雪板表面的图案贴图
 * @param {object} skin 雪板外观配置（config.SKI_SKINS 的一项）
 */
function skiTexture(skin) {
  if (skiTexCache.has(skin.id)) return skiTexCache.get(skin.id);
  const c = platform.createCanvas();
  c.width = 32;
  c.height = 256;
  const g = c.getContext('2d');
  const hex = '#' + skin.color.toString(16).padStart(6, '0');
  g.fillStyle = hex;
  g.fillRect(0, 0, 32, 256);
  if (skin.pattern === 'wood') {
    // 木纹：几条深浅不一的竖线
    for (let i = 0; i < 9; i++) {
      g.strokeStyle = `rgba(90,50,20,${0.15 + (i % 3) * 0.1})`;
      g.lineWidth = 1 + (i % 2);
      g.beginPath();
      g.moveTo(3 + i * 3.2, 0);
      g.bezierCurveTo(8 + i * 3, 90, i * 3, 170, 4 + i * 3.1, 256);
      g.stroke();
    }
  } else if (skin.pattern === 'stripe') {
    g.fillStyle = '#ffffff';
    g.fillRect(12, 0, 8, 256);
    g.fillStyle = '#212121';
    g.fillRect(0, 0, 32, 20);
  } else if (skin.pattern === 'fish') {
    // 鱼骨：中间一根脊骨 + 斜刺
    g.strokeStyle = '#ffffff';
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(16, 30);
    g.lineTo(16, 230);
    g.stroke();
    for (let y = 50; y < 220; y += 22) {
      g.beginPath();
      g.moveTo(16, y);
      g.lineTo(4, y + 12);
      g.moveTo(16, y);
      g.lineTo(28, y + 12);
      g.stroke();
    }
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.arc(16, 22, 9, 0, Math.PI * 2);
    g.fill();
  } else if (skin.pattern === 'rainbow') {
    const cols = ['#ef5350', '#ffa726', '#ffee58', '#66bb6a', '#42a5f5', '#7e57c2'];
    cols.forEach((col, i) => {
      g.fillStyle = col;
      g.fillRect(0, (i * 256) / cols.length, 32, 256 / cols.length + 1);
    });
  } else if (skin.pattern === 'ice') {
    // 冰晶：随机白色雪花
    g.strokeStyle = 'rgba(255,255,255,0.9)';
    g.lineWidth = 1.5;
    for (let k = 0; k < 7; k++) {
      const x = 16, y = 20 + k * 34;
      for (let a = 0; a < 3; a++) {
        const ang = (a * Math.PI) / 3;
        g.beginPath();
        g.moveTo(x - Math.cos(ang) * 9, y - Math.sin(ang) * 9);
        g.lineTo(x + Math.cos(ang) * 9, y + Math.sin(ang) * 9);
        g.stroke();
      }
    }
  } else if (skin.pattern === 'gold') {
    const grd = g.createLinearGradient(0, 0, 32, 0);
    grd.addColorStop(0, '#ffb300');
    grd.addColorStop(0.5, '#fff59d');
    grd.addColorStop(1, '#ffb300');
    g.fillStyle = grd;
    g.fillRect(0, 0, 32, 256);
    g.fillStyle = '#e65100';
    for (let y = 30; y < 256; y += 60) g.fillRect(14, y, 4, 20);
  } else if (skin.pattern === 'bamboo') {
    const grd = g.createLinearGradient(0, 0, 32, 0);
    grd.addColorStop(0, '#2e7d32');
    grd.addColorStop(0.45, '#66bb6a');
    grd.addColorStop(1, '#2e7d32');
    g.fillStyle = grd;
    g.fillRect(0, 0, 32, 256);
    for (let y = 24; y < 256; y += 44) {
      g.fillStyle = '#1b5e20';
      g.fillRect(0, y, 32, 4);
      g.fillStyle = '#a5d6a7';
      g.fillRect(0, y + 4, 32, 2);
    }
    g.fillStyle = '#e8f5e9';
    for (let y = 10; y < 246; y += 44) {
      g.beginPath();
      g.ellipse(16, y + 12, 5, 2, 0.5, 0, Math.PI * 2);
      g.fill();
    }
  } else if (skin.pattern === 'sakura') {
    const grd = g.createLinearGradient(0, 0, 0, 256);
    grd.addColorStop(0, '#fff4f8');
    grd.addColorStop(0.5, '#ffd4e5');
    grd.addColorStop(1, '#f48fb1');
    g.fillStyle = grd;
    g.fillRect(0, 0, 32, 256);
    for (let k = 0; k < 7; k++) {
      const cx = k % 2 === 0 ? 11 : 21;
      const cy = 18 + k * 35;
      g.fillStyle = '#ec407a';
      for (let p = 0; p < 5; p++) {
        const a = (p * Math.PI * 2) / 5;
        g.beginPath();
        g.arc(cx + Math.cos(a) * 4, cy + Math.sin(a) * 4, 2.6, 0, Math.PI * 2);
        g.fill();
      }
      g.fillStyle = '#fff59d';
      g.beginPath();
      g.arc(cx, cy, 2, 0, Math.PI * 2);
      g.fill();
    }
  } else if (skin.pattern === 'cyber') {
    g.fillStyle = '#0d1424';
    g.fillRect(0, 0, 32, 256);
    g.fillStyle = '#00e5ff';
    g.fillRect(14, 0, 4, 256);
    g.fillStyle = '#ff17a8';
    g.fillRect(3, 0, 2, 256);
    g.fillRect(27, 0, 2, 256);
    g.strokeStyle = '#00e5ff';
    g.lineWidth = 1.6;
    for (let y = 16; y < 250; y += 32) {
      g.beginPath();
      g.moveTo(5, y);
      g.lineTo(14, y + 8);
      g.moveTo(27, y + 16);
      g.lineTo(18, y + 24);
      g.stroke();
    }
  } else if (skin.pattern === 'magma') {
    g.fillStyle = '#1f1414';
    g.fillRect(0, 0, 32, 256);
    g.strokeStyle = '#ff5722';
    g.lineWidth = 3.2;
    g.beginPath();
    for (let y = 0; y <= 256; y += 22) {
      const x = 16 + Math.sin(y * 0.08) * 9;
      if (y === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
    g.strokeStyle = '#ffca28';
    g.lineWidth = 1.4;
    g.stroke();
    g.fillStyle = '#ff7043';
    for (let y = 14; y < 250; y += 36) {
      g.fillRect(4, y, 6, 3);
      g.fillRect(22, y + 16, 6, 3);
    }
  } else if (skin.pattern === 'aurora') {
    const grd = g.createLinearGradient(0, 0, 0, 256);
    grd.addColorStop(0, '#071b33');
    grd.addColorStop(0.32, '#00bfa5');
    grd.addColorStop(0.62, '#40c4ff');
    grd.addColorStop(0.88, '#7c4dff');
    grd.addColorStop(1, '#0c1d3d');
    g.fillStyle = grd;
    g.fillRect(0, 0, 32, 256);
    g.fillStyle = 'rgba(255,255,255,0.85)';
    for (let k = 0; k < 14; k++) {
      g.fillRect((k * 19 + 5) % 28 + 2, (k * 37 + 9) % 244 + 4, 2, 2);
    }
  } else if (skin.pattern === 'dragon') {
    const grd = g.createLinearGradient(0, 0, 0, 256);
    grd.addColorStop(0, '#06283d');
    grd.addColorStop(0.5, '#0e5a7a');
    grd.addColorStop(1, '#06283d');
    g.fillStyle = grd;
    g.fillRect(0, 0, 32, 256);
    g.strokeStyle = '#ffd54f';
    g.lineWidth = 1.6;
    for (let y = 10; y < 252; y += 16) {
      for (const ox of [8, 24]) {
        g.beginPath();
        g.arc(ox, y, 7, 0.15 * Math.PI, 0.85 * Math.PI);
        g.stroke();
      }
    }
    g.fillStyle = '#80f4ff';
    g.fillRect(15, 0, 2, 256);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  skiTexCache.set(skin.id, tex);
  return tex;
}

/** 滑雪服里不通用的颜色：靴子、手套、提绳，以及角色没指定服装颜色时的缺省值 */
const BOOTS = 0x4e342e;
const GLOVES = 0x6d4c41;
const ROPE = 0xc8a26a;
const DEFAULT_OUTFIT = { jacket: 0xff8a65, pants: 0x456580, trim: 0xf5e8dc };

/** 滑盆的几个尺寸（所有角色共用）；game.js 摆提绳时要用到拖环的位置 */
export const SLED = {
  deckY: 0.25, // 盆内底面高度
  padY: 0.28, // 脚垫高度（靴底踩在这里）
  radius: 0.82, // 盆沿半径
  grip: [0, 0.37, -0.78], // 前端拖环的位置（提绳从这里连到手上）
};

/** 各外观的盆沿/饰条颜色（外观主色铺在盆体上，这里取一个对比色收边） */
const BASIN_TRIM = {
  wood: 0x8d5524, stripe: 0xffffff, fish: 0xe3f2fd, bamboo: 0x1b5e20, sakura: 0xfff4f8, gold: 0xfff59d,
  rainbow: 0xffffff, ice: 0xe0f7fa, cyber: 0xff17a8, magma: 0xffca28, aurora: 0xb388ff, dragon: 0xffd54f,
};

/**
 * 创建圆形滑盆：扁圆的盆体（盆底圆滑、盆沿外翻）+ 盆沿收边 + 盆内底板 + 脚垫 + 前端拖环，
 * 再按滑盆等级挂上已解锁的部件。角色站在盆里滑行；商店里买的“滑盆外观”决定盆体图案与配色。
 *   gear 为已解锁部件 id 的集合（config.SLED_GEAR），省略表示只有原型滑盆。
 * @param {object} skin 滑盆外观（config.SKI_SKINS 的一项）
 * @param {Set<string>|null} gear 已解锁的部件
 * @returns {{group:THREE.Group, gear:object}} 盆体节点（盆底贴地，y=0；前方是 -z）与部件引用
 */
function createBasin(skin, gear = null) {
  const group = new THREE.Group();
  const pat = skin.pattern;
  const on = (id) => !!gear && gear.has(id);
  const trim = flatMat(BASIN_TRIM[pat] ?? 0xffffff);
  const texture = skiTexture(skin);
  const glow = pat === 'gold' || pat === 'ice' || pat === 'cyber' || pat === 'magma' || pat === 'aurora' || pat === 'dragon' || pat === 'rainbow';
  const parts = { rail: null, fairing: null, wings: null, runners: null, pods: null, ring: null, phoenix: false };

  // —— 盆体：从盆底中心向外翻到盆沿，再往回收一点形成沿口。图案贴图沿剖面拉伸，木纹/彩虹环一目了然 ——
  const profile = [[0.16, 0], [0.46, 0.02], [0.66, 0.1], [0.77, 0.2], [0.82, 0.3], [0.79, 0.33], [0.7, 0.29]];
  const shell = new THREE.MeshLambertMaterial({
    map: texture, flatShading: true, side: THREE.DoubleSide,
    ...(glow ? { emissive: skin.color, emissiveIntensity: pat === 'cyber' || pat === 'magma' || pat === 'aurora' ? 0.3 : 0.18 } : {}),
  });
  group.add(new THREE.Mesh(new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y)), 18), shell));
  // —— 盆沿收边一圈 + 盆内底板 ——
  const rim = mk(new THREE.TorusGeometry(0.805, 0.04, 6, 20), trim, [0, 0.32, 0]);
  rim.rotation.x = PI / 2;
  group.add(rim);
  group.add(mk(new THREE.CylinderGeometry(0.7, 0.7, 0.03, 18), new THREE.MeshLambertMaterial({ map: texture, flatShading: true }), [0, SLED.deckY - 0.015, 0]));
  // —— 脚垫：两块深色橡胶垫，靴子踩在上面 ——
  for (const x of [-0.15, 0.15]) group.add(mk(new THREE.BoxGeometry(0.17, 0.02, 0.3), flatMat(0x263238), [x, SLED.padY - 0.01, 0.01]));
  // —— 前端拖环：提绳从这里连到手上 ——
  const ring = mk(new THREE.TorusGeometry(0.05, 0.014, 5, 10), trim, SLED.grip);
  ring.rotation.x = PI / 2;
  group.add(ring);
  group.add(mk(new THREE.BoxGeometry(0.05, 0.05, 0.12), trim, [0, 0.34, -0.74]));

  // —— 扶手：两侧各一副珊瑚色把手，转弯时抓得住 ——
  if (on('rail')) {
    const rail = new THREE.Group();
    const gripMat = flatMat(0xff5470);
    const postMat = flatMat(0xfafafa);
    for (const side of [-1, 1]) {
      for (const z of [-0.18, 0.18]) rail.add(mk(new THREE.CylinderGeometry(0.028, 0.034, 0.3, 6), postMat, [side * 0.64, 0.46, z]));
      const bar = mk(new THREE.CylinderGeometry(0.036, 0.036, 0.5, 6), gripMat, [side * 0.66, 0.61, 0]);
      bar.rotation.x = PI / 2;
      rail.add(bar);
      for (const z of [-0.25, 0.25]) rail.add(mk(new THREE.SphereGeometry(0.045, 6, 5), gripMat, [side * 0.66, 0.61, z]));
    }
    group.add(rail);
    parts.rail = rail;
  }

  // —— 导流罩：盆前半圆的挡风罩，顶上一道青色饰条 ——
  if (on('fairing')) {
    const fairing = new THREE.Group();
    const cowl = new THREE.Mesh(new THREE.SphereGeometry(0.5, 10, 6, 0, PI), new THREE.MeshLambertMaterial({ color: 0xf4fbff, flatShading: true, side: THREE.DoubleSide }));
    cowl.rotation.y = PI;
    const stripe = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.02, 4, 12, PI), flatMat(0x26c6da, { emissive: 0x00acc1, emissiveIntensity: 0.5 }));
    stripe.rotation.x = -PI / 2;
    fairing.add(cowl, stripe);
    fairing.position.set(0, 0.2, -0.44);
    fairing.scale.set(0.94, 0.5, 0.9);
    group.add(fairing);
    parts.fairing = fairing;
  }

  // —— 飞翼：盆沿两侧向后掠的两片翼，翼尖发光，腾空时提供滑翔。满级的凤凰之翼把它们染成金红并加长 ——
  if (on('wings')) {
    const phoenix = on('phoenix');
    const wingMat = phoenix
      ? flatMat(0xffb300, { emissive: 0xff6d00, emissiveIntensity: 0.55 })
      : flatMat(0xf4fbff, { emissive: 0x80deea, emissiveIntensity: 0.2 });
    const tipMat = phoenix ? flatMat(0xffe082, { emissive: 0xffab00, emissiveIntensity: 0.9 }) : flatMat(0xb2ebf2, { emissive: 0x26c6da, emissiveIntensity: 0.8 });
    const size = phoenix ? 1.35 : 1;
    const wings = [];
    for (const side of [-1, 1]) {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.72, 0.3, 0.06);
      const span = 0.92 * size;
      const panel = mk(new THREE.BoxGeometry(span, 0.03, 0.36 * size), wingMat, [side * span * 0.5, 0, 0]);
      panel.rotation.y = side * 0.42;
      pivot.add(panel);
      const tip = mk(new THREE.BoxGeometry(0.16, 0.018, 0.3 * size), tipMat, [side * (span - 0.02), 0.012, side * span * 0.22]);
      tip.rotation.y = side * 0.42;
      pivot.add(tip);
      pivot.rotation.z = side * 0.16;
      group.add(pivot);
      wings.push(pivot);
    }
    if (phoenix) {
      for (const x of [-0.2, 0, 0.2]) {
        const feather = mk(new THREE.BoxGeometry(0.07, 0.016, 0.7), wingMat, [x * 1.6, 0.3, 0.62]);
        feather.rotation.x = -0.16;
        group.add(feather);
      }
    }
    parts.wings = wings;
    parts.phoenix = phoenix;
  }

  // —— 钛合金滑刃：盆底三道细长刀刃 ——
  if (on('runners')) {
    const runners = new THREE.Group();
    for (const x of [-0.3, 0, 0.3]) runners.add(mk(new THREE.BoxGeometry(0.03, 0.03, 1.0), flatMat(0xcfd8dc, { emissive: 0x78909c, emissiveIntensity: 0.35 }), [x, 0.03, 0]));
    group.add(runners);
    parts.runners = runners;
  }

  // —— 推进挂架：盆尾两侧的两个小推进筒，火箭和加速带因此更猛 ——
  if (on('pods')) {
    const pods = new THREE.Group();
    for (const side of [-1, 1]) {
      const tube = mk(new THREE.CylinderGeometry(0.075, 0.085, 0.36, 8), flatMat(0x455a64), [side * 0.46, 0.3, 0.44]);
      tube.rotation.x = PI / 2;
      const nozzle = mk(new THREE.CylinderGeometry(0.09, 0.07, 0.07, 8), flatMat(0xff7043, { emissive: 0xff5722, emissiveIntensity: 0.5 }), [side * 0.46, 0.3, 0.64]);
      nozzle.rotation.x = PI / 2;
      pods.add(tube, nozzle);
    }
    group.add(pods);
    parts.pods = pods;
  }

  // —— 磁力护环：盆沿外一圈细光环，把金币鱼干往身边吸 ——
  if (on('ring')) {
    const ring2 = new THREE.Mesh(new THREE.TorusGeometry(0.93, 0.018, 5, 30), new THREE.MeshBasicMaterial({ color: 0xff4fd8, transparent: true, opacity: 0.85 }));
    ring2.rotation.x = PI / 2;
    ring2.position.y = 0.3;
    group.add(ring2);
    parts.ring = ring2;
  }

  return { group, gear: parts };
}

// =============================================================
// 角色（多物种）构建
// 结构：公共骨架（雪橇、靴子和裤腿、夹克、手臂、围巾、提绳、道具特效）
//      + 物种定义（头部、耳朵、脸、尾巴、体型比例）
// =============================================================

/** 常用颜色：白色毛、粉色（内耳/鼻头/腮红） */
const FUR_WHITE = 0xffffff;
const PINK = 0xf8bbd0;
const PI = Math.PI;

/**
 * 默认体型参数（猫科动物共用的体型，各个物种可以用 shape 覆盖其中任意一项）
 * 所有 y 坐标都从雪橇板面往上量；短腿物种把 dy 设成正数，腿变短、上半身随之下移。
 */
const BASE_SHAPE = {
  dy: 0, // 短腿物种：腿短多少
  build: 1, // 体型粗细（胖一点的物种大于 1）
  legX: 0.14, // 两腿间距的一半
  legLen: 0.42, // 裤腿长
  torsoH: 0.52, // 夹克高
  tailZ: 0.17, // 尾巴根部的 z
  flameZ: 0.24, // 火箭筒的 z
  headLift: 0, // 头部额外抬高
  accFit: null, // 配饰适配：{ s: 缩放, y: 上下偏移 }，null=原样
};

/**
 * 创建一个单次构建用的几何体缓存
 * 同一角色内相同参数的几何体只创建一次；换角色时 game.js 会整体 dispose，
 * 所以缓存只在这次构建内有效，不会跨角色复用已释放的几何体。
 * @returns {{G:Function, S:Function}} G(类型, ...参数) 取任意几何体；S(半径, 宽分段, 高分段) 取球体
 */
function makeGeoKit() {
  const cache = new Map();
  /** 按类型名 + 参数取几何体，例如 G('Cylinder', 0.1, 0.1, 0.3, 6) */
  const G = (type, ...args) => {
    const key = type + '|' + args.join(',');
    if (!cache.has(key)) cache.set(key, new THREE[type + 'Geometry'](...args));
    return cache.get(key);
  };
  /** 球体快捷方式（默认 10×8 分段，保持低多边形） */
  const S = (r, w = 10, h = 8) => G('Sphere', r, w, h);
  return { G, S };
}

/**
 * 球面“补丁”：贴在某个椭球表面上的一块花纹（斑块、条纹、面罩）
 * 用 SphereGeometry 的 phi/theta 范围截取球面的一部分，再按母体同样的缩放摆放，
 * 半径稍微放大一点浮在表面上，避免和母体互相穿插闪烁。
 * 角度约定（单位：π）：phi=0 朝 -x（左），0.5 朝 +z（后），1 朝 +x（右），1.5 朝 -z（前）；
 * theta=0 是顶部，1 是底部。
 * @param {THREE.Object3D} parent 挂载节点
 * @param {object} ctx 构建上下文
 * @param {number} color 颜色
 * @param {number} R 母体球半径
 * @param {number[]} pos 母体位置
 * @param {number[]} scale 母体缩放
 * @param {number[]} range [phiStart, phiLength, thetaStart, thetaLength]（单位 π）
 * @param {number} inflate 半径放大倍数（叠加多层花纹时外层用更大的值）
 */
function spherePatch(parent, ctx, color, R, pos, scale, range, inflate = 1.04) {
  const [ps, pl, ts, tl] = range;
  const geo = ctx.G('Sphere', R * inflate, 8, 5, ps * PI, pl * PI, ts * PI, tl * PI);
  parent.add(mk(geo, flatMat(color), pos, scale));
}

/**
 * 链式尾巴：若干节 Group 首尾相连，game.js 会改每节的 rotation.z 让尾巴摆动
 * @param {THREE.Group} tail 尾巴根节点
 * @param {number} n 节数
 * @param {number} step 每节之间的间距
 * @param {number} rot0 第一节向后翘起的角度（rotation.x）
 * @param {number} bend 后续每节的弯曲角度（rotation.x）
 * @param {Function} fill (seg, k) => void，往第 k 节里放网格
 * @returns {THREE.Group[]} 每一节的 Group（即 parts.tailSegs）
 */
function chainTail(tail, n, step, rot0, bend, fill) {
  let parent = tail;
  const segs = [];
  for (let k = 0; k < n; k++) {
    const seg = new THREE.Group();
    seg.position.set(0, k === 0 ? 0 : step, 0);
    fill(seg, k);
    seg.rotation.x = k === 0 ? rot0 : bend;
    parent.add(seg);
    segs.push(seg);
    parent = seg; // 下一节挂在这一节上，形成链条
  }
  return segs;
}

/**
 * 猫科风格的眼睛：彩色虹膜 + 深色瞳孔 + 白色高光
 * 默认参数就是暹罗猫原来的眼睛，其它参数按半径等比缩放。
 * @param {THREE.Group} head 头部
 * @param {object} ctx 构建上下文
 * @param {object} o 选项 {x, y, z, r, iris, glow, pupil(瞳孔缩放，竖瞳用)}
 */
function catEyes(head, ctx, o = {}) {
  const { x = 0.095, y = 0.04, z = -0.285, r = 0.058, iris = 0x5ec8ff, glow = 0x1565c0, pupil = [1, 1, 1] } = o;
  const k = r / 0.058; // 相对暹罗猫眼睛的比例
  const irisMat = flatMat(iris, { emissive: glow, emissiveIntensity: 0.25 });
  [-1, 1].forEach((side) => {
    head.add(mk(ctx.S(r, 8, 6), irisMat, [side * x, y, z]));
    head.add(mk(ctx.S(0.032 * k, 6, 5), flatMat(0x0d1b2a), [side * x, y, z - 0.045 * k], pupil));
    head.add(mk(ctx.S(0.012 * k, 5, 4), flatMat(0xffffff, { emissive: 0xffffff }), [side * (x - 0.015 * k), y + 0.02 * k, z - 0.06 * k]));
  });
}

/**
 * 豆豆眼：椭圆形纯色眼睛 + 左上角小高光（狗、兔子、仓鼠、香菇仔用）
 * @param {THREE.Group} head 头部
 * @param {object} ctx 构建上下文
 * @param {object} o 选项 {x, y, z, r, color, sy(纵向拉长)}
 */
function beanEyes(head, ctx, o = {}) {
  const { x = 0.1, y = 0.04, z = -0.25, r = 0.045, color = 0x1b1b1b, sy = 1.25 } = o;
  [-1, 1].forEach((side) => {
    head.add(mk(ctx.S(r, 8, 6), flatMat(color), [side * x, y, z], [0.85, sy, 0.6]));
    head.add(mk(ctx.S(r * 0.32, 5, 4), flatMat(0xffffff, { emissive: 0xffffff }), [side * x - r * 0.3, y + r * 0.45, z - r * 0.45]));
  });
}

/**
 * 猫耳朵：外层圆锥 + 内层粉色小圆锥（默认参数 = 暹罗猫原耳朵）
 * @param {THREE.Group} head 头部
 * @param {object} ctx 构建上下文
 * @param {THREE.Material|THREE.Material[]} outer 外层材质；传数组 [左, 右] 可让两只耳朵颜色不同
 * @param {THREE.Material} inner 内耳材质
 * @param {object} o 选项 {x, y, z, r, h（外耳半径/高）, ir, ih（内耳半径/高）, tilt}
 */
function catEars(head, ctx, outer, inner, o = {}) {
  const { x = 0.17, y = 0.26, z = 0, r = 0.11, h = 0.22, ir = 0.06, ih = 0.13, tilt = 0.35 } = o;
  [-1, 1].forEach((side, i) => {
    const outerMat = Array.isArray(outer) ? outer[i] : outer;
    const ear = mk(ctx.G('Cone', r, h, 5), outerMat, [side * x, y, z]);
    ear.rotation.z = -side * tilt;
    head.add(ear);
    const inn = mk(ctx.G('Cone', ir, ih, 5), inner, [side * (x - 0.01), y - 0.02, z - 0.05]);
    inn.rotation.z = -side * tilt;
    head.add(inn);
  });
}

/**
 * 胡须：左右各两根细线（默认参数 = 暹罗猫原胡须）
 * @param {THREE.Group} head 头部
 * @param {object} ctx 构建上下文
 * @param {number} color 胡须颜色
 * @param {number} z 胡须所在的 z
 */
function whiskers(head, ctx, color = 0xffffff, z = -0.27) {
  const mat = flatMat(color);
  [-1, 1].forEach((side) => {
    for (let k = 0; k < 2; k++) {
      const w = mk(ctx.G('Box', 0.2, 0.006, 0.006), mat, [side * 0.2, -0.06 - k * 0.03, z]);
      w.rotation.z = side * (0.12 - k * 0.2);
      w.rotation.y = side * 0.35;
      head.add(w);
    }
  });
}

/** 斑点的“扁平面”朝向：压扁的局部 z 轴要对齐表面法线 */
const SPOT_AXIS = new THREE.Vector3(0, 0, 1);

/**
 * 椭圆斑点：在椭球表面某个角度处放一个压扁的小球，并让它贴着表面
 * 比 spherePatch 更圆润，适合香菇伞盖斑点、奶牛猫身上的斑块。
 * 角度约定与 spherePatch 相同（单位 π）：phi=1.5 朝前（-z），theta=0 在顶部。
 * @param {THREE.Object3D} parent 挂载节点
 * @param {object} ctx 构建上下文
 * @param {THREE.Material} mat 斑点材质
 * @param {number[]} center 椭球中心 [x,y,z]
 * @param {number[]} radii 椭球三个方向的半径 [a,b,c]
 * @param {number} th theta（单位 π）
 * @param {number} ph phi（单位 π）
 * @param {number} r 斑点半径
 * @param {number[]} scale 斑点自身缩放，最后一项是厚度（越小越扁）
 */
function surfaceSpot(parent, ctx, mat, center, radii, th, ph, r, scale = [1, 1, 0.35]) {
  const [a, b, c] = radii;
  const t = th * PI;
  const p = ph * PI;
  // 与 SphereGeometry 相同的参数化方式，得到椭球表面上的点
  const x = -Math.cos(p) * Math.sin(t) * a;
  const y = Math.cos(t) * b;
  const z = Math.sin(p) * Math.sin(t) * c;
  // 椭球表面法线 = (x/a², y/b², z/c²) 归一化
  const normal = new THREE.Vector3(x / (a * a), y / (b * b), z / (c * c)).normalize();
  const spot = mk(ctx.S(r, 8, 5), mat, [center[0] + x, center[1] + y, center[2] + z], scale);
  spot.quaternion.setFromUnitVectors(SPOT_AXIS, normal); // 压扁的那一面贴着表面
  parent.add(spot);
}

/**
 * 可整体旋转的耳朵组：先建一个 Group 放在耳根并旋转，再往里放网格
 * （长耳朵、尖耳朵这类由多层网格组成的耳朵用它，保证各层一起倾斜）
 * @param {THREE.Group} head 头部
 * @param {number[]} pos 耳根位置
 * @param {number} rz 左右外倾角度（rotation.z）
 * @param {number} rx 前后倾角度（rotation.x，正值向后仰）
 * @returns {THREE.Group} 耳朵组
 */
function earGroup(head, pos, rz, rx = 0) {
  const g = new THREE.Group();
  g.position.set(...pos);
  g.rotation.set(rx, 0, rz);
  head.add(g);
  return g;
}

/**
 * 物种定义表
 * 身材是所有物种共用的一副（都穿着滑雪服，见 createCat），
 * 每个物种只定义自己的特征，可以提供：
 *  - shape：覆盖 BASE_SHAPE 的体型参数（腿的长短、体型粗细、头和配饰的微调）
 *  - head(head, ctx)：头部（必需）
 *  - tail(tail, ctx)：尾巴，返回 tailSegs 数组（不提供 = 没有尾巴）
 * 毛色取自 skin（config.CAT_SKINS），滑雪服的颜色也在那里（jacket / pants）
 */
const SPECIES = {
  // —— 暹罗猫：默认造型（霜爪）——
  siamese: {
    /** 暹罗猫头：奶油色头 + 深色面罩 + 蓝眼睛 + 深色耳朵 + 胡须 */
    head(head, ctx) {
      const { S, C } = ctx;
      head.add(mk(S(0.29, 12, 10), flatMat(C.body), [0, 0, 0], [1.08, 0.95, 1]));
      // 暹罗猫标志性的深色脸部面罩
      head.add(mk(S(0.2, 10, 8), flatMat(C.point), [0, -0.04, -0.17], [1.05, 0.95, 0.62]));
      catEyes(head, ctx);
      head.add(mk(S(0.03, 6, 5), flatMat(0xf48fb1), [0, -0.05, -0.335])); // 粉色鼻头
      catEars(head, ctx, flatMat(C.point), flatMat(PINK));
      whiskers(head, ctx);
    },
    /** 暹罗猫尾巴：深色 5 节；山猫纹皮肤时深浅相间 */
    tail(tail, ctx) {
      const { G, C, skin } = ctx;
      return chainTail(tail, 5, 0.13, 0.9, -0.18, (seg, k) => {
        const isRing = skin.stripes && k % 2 === 1;
        seg.add(mk(G('Cylinder', 0.05, 0.06, 0.15, 6), flatMat(isRing ? C.body : C.point), [0, 0.06, 0]));
      });
    },
  },

  // —— 橘猫：圆脸胖一圈，白色口鼻 ——
  tabby: {
    shape: { build: 1.1, accFit: { s: 1.05, y: 0 } }, // 胖一圈    /** 橘猫头：圆脸 + 白口鼻 + 额头 M 字纹 + 脸颊条纹 + 黄绿眼 */
    head(head, ctx) {
      const { S, G, C } = ctx;
      const cream = flatMat(0xfff3e0);
      const stripe = flatMat(C.point);
      head.add(mk(S(0.29, 12, 10), flatMat(C.body), [0, 0, 0], [1.12, 0.95, 1]));
      // 白色口鼻：左右两团 + 下巴
      [-1, 1].forEach((side) => head.add(mk(S(0.085, 8, 6), cream, [side * 0.06, -0.08, -0.24], [1, 0.8, 0.85])));
      head.add(mk(S(0.06, 8, 6), cream, [0, -0.13, -0.22]));
      // 额头三道竖纹（M 字纹），顶部向后贴着头皮
      [-0.07, 0, 0.07].forEach((x) => {
        const b = mk(G('Box', 0.028, 0.11, 0.03), stripe, [x, 0.15, x === 0 ? -0.245 : -0.235]);
        b.rotation.x = 0.6;
        b.rotation.z = -x * 2.5;
        head.add(b);
      });
      // 脸颊两侧各两道横纹
      [-1, 1].forEach((side) => {
        for (let k = 0; k < 2; k++) {
          const b = mk(G('Box', 0.03, 0.022, 0.12), stripe, [side * 0.3, 0.04 - k * 0.06, -0.07]);
          b.rotation.y = side * 0.35;
          head.add(b);
        }
      });
      catEyes(head, ctx, { iris: 0xc6dc3c, glow: 0x689f38, pupil: [0.5, 1.15, 1] });
      head.add(mk(S(0.03, 6, 5), flatMat(0xf48fb1), [0, -0.05, -0.335])); // 粉鼻头
      catEars(head, ctx, flatMat(C.body), flatMat(PINK), { x: 0.18 });
      whiskers(head, ctx, 0xffffff, -0.29);
    },
    /** 橘猫尾巴：粗一点，橙/深橙相间 */
    tail(tail, ctx) {
      const { G, C } = ctx;
      return chainTail(tail, 5, 0.13, 0.9, -0.18, (seg, k) => {
        seg.add(mk(G('Cylinder', 0.06, 0.07, 0.15, 6), flatMat(k % 2 ? C.point : C.body), [0, 0.06, 0]));
      });
    },
  },

  // —— 奶牛猫：白底黑斑，一只眼睛有黑色眼罩斑 ——
  cowcat: {    /** 奶牛猫头：白头 + 左上头顶黑斑 + 右眼黑眼罩 + 金色眼睛 + 小黑胡子斑 */
    head(head, ctx) {
      const { S, C } = ctx;
      const black = flatMat(C.point);
      const hs = [1.08, 0.95, 1];
      head.add(mk(S(0.29, 12, 10), flatMat(C.body), [0, 0, 0], hs));
      spherePatch(head, ctx, C.point, 0.29, [0, 0, 0], hs, [1.62, 0.62, 0, 0.42]); // 头顶左侧黑斑
      spherePatch(head, ctx, C.point, 0.29, [0, 0, 0], hs, [1.2, 0.26, 0.33, 0.25]); // 右眼眼罩斑
      // 白色口鼻 + 小黑胡子斑
      const white = flatMat(FUR_WHITE);
      [-1, 1].forEach((side) => head.add(mk(S(0.08, 8, 6), white, [side * 0.058, -0.08, -0.245], [1, 0.8, 0.85])));
      head.add(mk(S(0.03, 6, 5), black, [-0.07, -0.095, -0.305], [1.2, 0.7, 0.6]));
      catEyes(head, ctx, { iris: 0xf2c12e, glow: 0xc77700, pupil: [0.55, 1.1, 1] });
      head.add(mk(S(0.03, 6, 5), flatMat(0xf48fb1), [0, -0.05, -0.33])); // 粉鼻头
      // 左耳黑、右耳白，内耳都是粉色
      catEars(head, ctx, [black, flatMat(C.body)], flatMat(PINK));
      whiskers(head, ctx, 0x9e9e9e, -0.29);
    },
    /** 奶牛猫尾巴：黑色，尾尖一节白色 */
    tail(tail, ctx) {
      const { G, C } = ctx;
      return chainTail(tail, 5, 0.13, 0.9, -0.18, (seg, k) => {
        seg.add(mk(G('Cylinder', 0.05, 0.06, 0.15, 6), flatMat(k === 4 ? C.body : C.point), [0, 0.06, 0]));
      });
    },
  },

  // —— 布偶猫：白色 + 浅灰褐重点色，蓝眼睛，蓬松大尾巴 ——
  ragdoll: {
    shape: { headLift: 0.01, accFit: { s: 1.06, y: 0 } },    /** 布偶猫头：大圆头 + 蓬松腮毛 + 重点色面罩 + 白色倒 V + 大蓝眼 */
    head(head, ctx) {
      const { S, C } = ctx;
      const hs = [1.12, 0.97, 1.02];
      const white = flatMat(FUR_WHITE);
      head.add(mk(S(0.3, 12, 10), flatMat(C.body), [0, 0, 0], hs));
      // 两腮蓬松的毛
      [-1, 1].forEach((side) => head.add(mk(S(0.13, 8, 6), flatMat(C.body), [side * 0.25, -0.1, -0.05], [1, 0.85, 0.9])));
      // 重点色面罩（眼睛一圈）+ 额头中间白色倒 V
      spherePatch(head, ctx, C.point, 0.3, [0, 0, 0], hs, [1.28, 0.44, 0.2, 0.34]);
      spherePatch(head, ctx, FUR_WHITE, 0.3, [0, 0, 0], hs, [1.46, 0.08, 0.34, 0.22], 1.07);
      // 白色口鼻
      [-1, 1].forEach((side) => head.add(mk(S(0.085, 8, 6), white, [side * 0.06, -0.085, -0.255], [1, 0.8, 0.85])));
      catEyes(head, ctx, { x: 0.1, z: -0.29, r: 0.066, iris: 0x4fc3f7, glow: 0x1565c0 });
      head.add(mk(S(0.03, 6, 5), flatMat(0xf48fb1), [0, -0.05, -0.345])); // 粉鼻头
      catEars(head, ctx, flatMat(C.point), flatMat(PINK), { x: 0.18, y: 0.27, r: 0.115, ir: 0.063 });
      whiskers(head, ctx, 0xffffff, -0.3);
    },
    /** 布偶猫尾巴：一串越来越大的毛球，蓬松粗大 */
    tail(tail, ctx) {
      const { S, C } = ctx;
      return chainTail(tail, 5, 0.14, 0.85, -0.16, (seg, k) => {
        seg.add(mk(S(0.1 + k * 0.012, 8, 6), flatMat(C.point), [0, 0.06, 0], [1, 1.3, 1]));
      });
    },
  },

  // —— 柯基：橙白双色，大立耳，短腿，小短尾，伸舌头 ——
  corgi: {
    shape: { dy: 0.14 }, // 小短腿
    /** 柯基头：橙色头 + 白色鼻梁条 + 白色长嘴 + 黑鼻头 + 粉舌头 + 大立耳 */
    head(head, ctx) {
      const { S, G, C } = ctx;
      const hs = [1.06, 0.95, 1];
      const white = flatMat(C.point);
      head.add(mk(S(0.28, 12, 10), flatMat(C.body), [0, 0, 0], hs));
      spherePatch(head, ctx, C.point, 0.28, [0, 0, 0], hs, [1.44, 0.12, 0, 0.42]); // 额头白色竖条
      // 白色脸颊 + 往前伸的嘴筒
      [-1, 1].forEach((side) => head.add(mk(S(0.1, 8, 6), white, [side * 0.12, -0.09, -0.19], [1, 0.85, 0.9])));
      head.add(mk(S(0.12, 10, 8), white, [0, -0.08, -0.26], [1, 0.72, 1.15]));
      head.add(mk(S(0.045, 8, 6), flatMat(0x1b1b1b), [0, -0.04, -0.395], [1.2, 0.8, 0.9])); // 黑鼻头
      head.add(mk(S(0.045, 8, 6), flatMat(0xff7a9a), [0.025, -0.155, -0.35], [0.9, 0.35, 1.3])); // 伸出来的粉舌头
      beanEyes(head, ctx, { x: 0.11, y: 0.05, z: -0.245, r: 0.042, color: 0x2a1a12 });
      // 大立耳：压扁的圆锥 + 粉色内耳（内耳放在前面一点，保证正面能看到）
      [-1, 1].forEach((side) => {
        const ear = earGroup(head, [side * 0.15, 0.17, 0.03], -side * 0.32);
        ear.add(mk(G('Cone', 0.13, 0.34, 5), flatMat(C.body), [0, 0.15, 0], [1, 1, 0.55]));
        ear.add(mk(G('Cone', 0.075, 0.22, 5), flatMat(PINK), [0, 0.12, -0.04], [1, 1, 0.4]));
      });
    },
    /** 柯基尾巴：一小团橙色短尾 + 白色毛尖（只有一节，也会轻轻摆） */
    tail(tail, ctx) {
      const { S, C } = ctx;
      return chainTail(tail, 1, 0, 0.9, 0, (seg) => {
        seg.add(mk(S(0.1, 8, 6), flatMat(C.body), [0, 0.03, 0], [1, 0.8, 1]));
        seg.add(mk(S(0.065, 8, 6), flatMat(C.point), [0, 0.1, 0]));
      });
    },
  },

  // —— 小熊猫：红棕色，白脸颊白耳缘，红白相间的粗环纹尾巴 ——
  redpanda: {
    shape: { build: 1.06 },
    /** 小熊猫头：宽脸 + 白脸颊 + 白口鼻 + 白眉点 + 泪痕 + 白边圆耳 */
    head(head, ctx) {
      const { S, G, C } = ctx;
      const white = flatMat(FUR_WHITE);
      head.add(mk(S(0.29, 12, 10), flatMat(C.body), [0, 0, 0], [1.14, 0.92, 1]));
      [-1, 1].forEach((side) => {
        head.add(mk(S(0.11, 8, 6), white, [side * 0.18, -0.07, -0.19], [1, 0.85, 0.75])); // 白脸颊
        head.add(mk(S(0.075, 8, 6), white, [side * 0.055, -0.09, -0.25], [1, 0.8, 0.9])); // 白口鼻
        head.add(mk(S(0.04, 6, 5), white, [side * 0.11, 0.13, -0.235], [1, 0.7, 0.5])); // 白眉点
        head.add(mk(S(0.035, 6, 5), flatMat(0x8a2e10), [side * 0.125, -0.04, -0.262], [0.7, 1.5, 0.5])); // 泪痕
      });
      beanEyes(head, ctx, { x: 0.11, y: 0.04, z: -0.255, r: 0.042, color: 0x2b1a12 });
      head.add(mk(S(0.035, 6, 5), flatMat(0x1b1b1b), [0, -0.05, -0.33], [1.3, 0.9, 1])); // 黑鼻头
      // 耳朵：白色外缘 + 红棕色内耳
      [-1, 1].forEach((side) => {
        const ear = earGroup(head, [side * 0.19, 0.17, 0.02], -side * 0.45);
        ear.add(mk(G('Cone', 0.12, 0.2, 5), white, [0, 0.08, 0], [1, 1, 0.6]));
        ear.add(mk(G('Cone', 0.08, 0.14, 5), flatMat(C.body), [0, 0.06, -0.035], [1, 1, 0.5]));
      });
    },
    /** 小熊猫尾巴：6 节粗圆柱，红棕 / 浅米色相间 */
    tail(tail, ctx) {
      const { G, C } = ctx;
      return chainTail(tail, 6, 0.12, 0.85, -0.12, (seg, k) => {
        seg.add(mk(G('Cylinder', 0.085, 0.095, 0.14, 7), flatMat(k % 2 ? 0xf2cf9e : C.body), [0, 0.06, 0]));
      });
    },
  },

  // —— 兔子：白色，长竖耳 + 粉内耳，豆豆眼，腮红，门牙，圆球尾巴 ——
  bunny: {
    shape: { dy: 0.04 },
    /** 兔子头：圆头 + 鼓鼓的嘴边 + 腮红 + 粉鼻头 + 门牙 + 一竖一歪的长耳朵 */
    head(head, ctx) {
      const { S, G, C } = ctx;
      const fur = flatMat(C.body);
      head.add(mk(S(0.28, 12, 10), fur, [0, 0, 0], [1.06, 0.98, 1]));
      [-1, 1].forEach((side) => {
        head.add(mk(S(0.085, 8, 6), fur, [side * 0.07, -0.1, -0.22], [1, 0.8, 0.9])); // 嘴边鼓包
        head.add(mk(S(0.05, 8, 6), flatMat(0xffb3c6), [side * 0.165, -0.04, -0.226], [1, 0.6, 0.35])); // 腮红
        head.add(mk(G('Box', 0.03, 0.045, 0.012), flatMat(0xffffff), [side * 0.017, -0.155, -0.276])); // 门牙
      });
      beanEyes(head, ctx, { x: 0.11, y: 0.05, z: -0.235, r: 0.045, color: 0x3b2420 });
      head.add(mk(S(0.028, 6, 5), flatMat(C.point), [0, -0.06, -0.29], [1.3, 0.9, 0.8])); // 粉鼻头
      // 长耳朵：左耳竖直，右耳歪一点更俏皮
      [[-1, 0.12, 0.12], [1, 0.32, 0.25]].forEach(([side, rz, rx]) => {
        const ear = earGroup(head, [side * 0.1, 0.2, 0.03], -side * rz, rx);
        ear.add(mk(S(0.09, 8, 6), fur, [0, 0.17, 0], [0.75, 2.0, 0.45]));
        ear.add(mk(S(0.09, 8, 6), flatMat(C.point), [0, 0.16, -0.025], [0.45, 1.65, 0.25]));
      });
    },
    /** 兔子尾巴：一个圆滚滚的白色毛球 */
    tail(tail, ctx) {
      const { S } = ctx;
      return chainTail(tail, 1, 0, 0.9, 0, (seg) => seg.add(mk(S(0.11, 8, 6), flatMat(FUR_WHITE), [0, 0.05, 0])));
    },
  },

  // —— 仓鼠：金黄 + 白色下半脸，圆滚滚，小圆耳，鼓腮帮 ——
  hamster: {
    shape: { dy: 0.1, build: 1.16, headLift: 0.02, accFit: { s: 1.08, y: 0 } },
    /** 仓鼠头：大圆头 + 白色下半脸 + 鼓鼓的腮帮子 + 小黑豆眼 + 小圆耳 */
    head(head, ctx) {
      const { S, C } = ctx;
      const white = flatMat(C.point);
      head.add(mk(S(0.3, 12, 10), flatMat(C.body), [0, 0, 0], [1.12, 0.95, 1]));
      head.add(mk(S(0.2, 10, 8), white, [0, -0.09, -0.13], [1.25, 0.75, 0.9])); // 白色下半脸
      [-1, 1].forEach((side) => {
        head.add(mk(S(0.13, 8, 6), white, [side * 0.17, -0.08, -0.15], [1, 0.9, 0.95])); // 鼓腮帮
        head.add(mk(S(0.045, 8, 6), flatMat(0xffa8bf), [side * 0.2, -0.06, -0.265], [1, 0.6, 0.35])); // 腮红
        head.add(mk(S(0.085, 8, 6), flatMat(C.body), [side * 0.2, 0.22, 0.02], [1, 1, 0.45])); // 小圆耳
        head.add(mk(S(0.055, 8, 6), flatMat(PINK), [side * 0.2, 0.215, -0.012], [1, 1, 0.3])); // 粉内耳
      });
      beanEyes(head, ctx, { x: 0.12, y: 0.06, z: -0.258, r: 0.045, color: 0x111111, sy: 1.1 });
      head.add(mk(S(0.025, 6, 5), flatMat(0xf48fb1), [0, -0.04, -0.31], [1.3, 0.9, 1])); // 粉鼻头
    },
    /** 仓鼠尾巴：几乎看不到的小肉球 */
    tail(tail, ctx) {
      const { S, C } = ctx;
      return chainTail(tail, 1, 0, 0.9, 0, (seg) => seg.add(mk(S(0.055, 8, 6), flatMat(C.body), [0, 0.02, 0])));
    },
  },

  // —— 小狐狸：橙色，白嘴尖，黑耳尖，大蓬尾 + 白尾尖 ——
  fox: {
    shape: { accFit: { s: 1, y: 0.035 } }, // 狐狸头矮一点，护目镜上移避免压住眼睛
    /** 狐狸头：尖嘴 + 白脸颊白下巴 + 琥珀色竖瞳 + 大尖耳（黑耳尖、白内耳） */
    head(head, ctx) {
      const { S, G, C } = ctx;
      const fur = flatMat(C.body);
      const white = flatMat(0xfffaf2);
      head.add(mk(S(0.28, 12, 10), fur, [0, 0, 0], [1.1, 0.92, 1]));
      // 尖嘴：圆锥尖朝前（-z）
      const snout = mk(G('Cone', 0.11, 0.2, 6), fur, [0, -0.06, -0.3]);
      snout.rotation.x = -PI / 2;
      head.add(snout);
      [-1, 1].forEach((side) => head.add(mk(S(0.1, 8, 6), white, [side * 0.12, -0.1, -0.18], [1.05, 0.8, 0.9]))); // 白脸颊
      head.add(mk(S(0.07, 8, 6), white, [0, -0.13, -0.27], [1, 0.6, 1.3])); // 白下巴
      head.add(mk(S(0.033, 6, 5), flatMat(C.point), [0, -0.06, -0.4])); // 黑鼻尖
      catEyes(head, ctx, { x: 0.1, y: 0.05, z: -0.25, r: 0.05, iris: 0xffb300, glow: 0xe65100, pupil: [0.45, 1.15, 1] });
      // 大尖耳
      [-1, 1].forEach((side) => {
        const ear = earGroup(head, [side * 0.16, 0.12, 0.03], -side * 0.28);
        ear.add(mk(G('Cone', 0.12, 0.3, 5), fur, [0, 0.15, 0], [1, 1, 0.6]));
        ear.add(mk(G('Cone', 0.06, 0.12, 5), flatMat(C.point), [0, 0.25, 0], [1, 1, 0.65])); // 黑耳尖
        ear.add(mk(G('Cone', 0.07, 0.17, 5), white, [0, 0.1, -0.04], [1, 1, 0.45])); // 白内耳
      });
      whiskers(head, ctx, 0x3e2723, -0.3);
    },
    /** 狐狸尾巴：一串先变粗再收尖的毛球，尾尖白色 */
    tail(tail, ctx) {
      const { S, C } = ctx;
      const radii = [0.09, 0.12, 0.14, 0.13, 0.1];
      return chainTail(tail, 5, 0.15, 0.8, -0.2, (seg, k) => {
        seg.add(mk(S(radii[k], 8, 6), flatMat(k === 4 ? 0xfffaf2 : C.body), [0, 0.07, 0], [1, 1.35, 1]));
      });
    },
  },

  // —— 香菇仔：原创吉祥物。大香菇伞盖头 + 米白圆脸，没有尾巴 ——
  mushroom: {
    shape: { dy: 0.08 },    /** 香菇头：米白圆脸（豆豆眼、腮红、微笑）+ 深棕伞盖（菌褶、圆边、浅色斑点） */
    head(head, ctx) {
      const { S, G, C } = ctx;
      // —— 圆脸 ——
      head.add(mk(S(0.27, 12, 10), flatMat(C.body), [0, 0, 0], [1.1, 0.92, 1]));
      beanEyes(head, ctx, { x: 0.1, y: 0, z: -0.24, r: 0.042, color: 0x2b1d16, sy: 1.35 });
      [-1, 1].forEach((side) => head.add(mk(S(0.05, 8, 6), flatMat(0xff9eb5), [side * 0.175, -0.075, -0.2], [1, 0.55, 0.35]))); // 腮红
      // 微笑：半圆环，转 180° 让弧线朝下
      const smile = mk(G('Torus', 0.035, 0.011, 4, 8, PI), flatMat(0x5d4037), [0, -0.07, -0.262]);
      smile.rotation.z = PI;
      head.add(smile);

      // —— 伞盖 ——
      const capY = 0.12; // 伞盖底边所在高度
      const capA = 0.44; // 伞盖水平半径
      const capB = 0.3; // 伞盖竖直半径
      const capMat = flatMat(C.point);
      head.add(mk(G('Cylinder', 0.42, 0.2, 0.08, 12), flatMat(0xead7b7), [0, capY - 0.04, 0])); // 伞盖下面的菌褶
      head.add(mk(G('Sphere', capA, 12, 6, 0, PI * 2, 0, PI / 2), capMat, [0, capY, 0], [1, capB / capA, 1])); // 半球伞盖
      const rim = mk(G('Torus', 0.42, 0.04, 5, 16), capMat, [0, capY, 0]); // 圆润的伞盖边缘
      rim.rotation.x = PI / 2;
      head.add(rim);
      // 伞盖上的浅色斑点：按椭球面坐标摆放，并让斑点朝向表面法线
      const spotMat = flatMat(0xf3e2c3);
      const spots = [
        // [theta(π), phi(π), 半径]
        [0.06, 0, 0.075],
        [0.3, 1.5, 0.08],
        [0.32, 1.22, 0.06],
        [0.3, 1.8, 0.065],
        [0.24, 0.3, 0.07],
        [0.3, 0.8, 0.075],
        [0.38, 0.55, 0.05],
        [0.18, 1.0, 0.05],
        [0.2, 1.65, 0.045],
        [0.4, 1.05, 0.05],
      ];
      spots.forEach(([th, ph, r]) => surfaceSpot(head, ctx, spotMat, [0, capY, 0], [capA, capB, capA], th, ph, r));
    },
    // 没有尾巴：不提供 tail
  },
};

/**
 * 创建滑雪角色：穿着滑雪服、围着围巾，站在一只圆形滑盆里，右手牵着拖环上的提绳
 * 根据 skin.species 选择物种（缺省为暹罗猫）。角色的“前方”是局部 -z 方向，盆底贴地（y=0）。
 * 节点结构：root ├─ lean（靴子、裤腿、夹克、手臂、头、尾巴、围巾、火箭）
 *                ├─ sled（滑盆，不随 lean 侧倾，避免转弯时盆沿插进雪里）
 *                ├─ rope（提绳：一头在滑盆上、一头在右手上，所以直接挂在 root 下）
 *                ├─ shield、magnetRing
 * 所有物种共用一副身材（见 BASE_SHAPE），各自保留头、耳朵、脸、尾巴和配饰。
 * @param {object} skin 角色外观（config.CAT_SKINS 的一项）
 * @param {object} skiSkin 滑盆外观（config.SKI_SKINS 的一项，决定盆体的图案）
 * @param {Iterable<string>|null} gear 已解锁的滑盆部件 id（config.sledGear(...).ids）；省略时只有原型滑盆
 * @returns {{root:THREE.Group, lean:THREE.Group, parts:object}}
 */
export function createCat(skin, skiSkin, gear = null) {
  const spec = SPECIES[skin.species] || SPECIES.siamese;
  const root = new THREE.Group(); // 根节点：位置 + 朝向
  const lean = new THREE.Group(); // 倾斜节点：转弯时侧身、踉跄时摇晃
  const sled = new THREE.Group(); // 滑盆节点：与 lean 平级，始终贴地
  root.add(lean, sled);

  // —— 构建上下文：体型、配色、几何体缓存 ——
  const sh = { ...BASE_SHAPE, ...(spec.shape || {}) };
  const C = {
    body: skin.body, // 主毛色
    point: skin.point, // 第二配色（重点色/斑纹色）
    jacket: skin.jacket ?? DEFAULT_OUTFIT.jacket, // 夹克
    pants: skin.pants ?? DEFAULT_OUTFIT.pants, // 裤子
    trim: skin.trim ?? DEFAULT_OUTFIT.trim, // 夹克的下摆、前襟、袖口
  };
  const { G, S } = makeGeoKit();
  const g = sh.build; // 体型粗细
  const ctx = { skin, sh, C, G, S };

  // —— 滑盆（含部件） ——
  const basin = createBasin(skiSkin, gear ? new Set(gear) : null);
  sled.add(basin.group);

  // —— 各部位的高度：从雪橇板面一路往上量，短腿物种只会让裤腿变短 ——
  const legLen = sh.legLen - sh.dy; // 裤腿长
  const legBottom = SLED.padY + 0.09; // 裤腿下沿
  const hipY = legBottom + legLen + 0.02; // 裤腰
  const jacketBottom = hipY - 0.11; // 夹克下摆盖住裤腰
  const jacketY = jacketBottom + sh.torsoH / 2; // 夹克中点
  const shoulderY = jacketBottom + sh.torsoH; // 肩线
  const headY = shoulderY + 0.31; // 头部中心（各物种的头都是半径 0.28 左右的球）
  const pantsMat = flatMat(C.pants);
  const jacketMat = flatMat(C.jacket);
  const trimMat = flatMat(C.trim);

  // —— 腿：圆头靴 + 裤腿 ——
  const bootMat = flatMat(BOOTS);
  const soleMat = flatMat(0x263238);
  const legGeo = G('Cylinder', 0.085, 0.078, legLen + 0.04, 8);
  for (const side of [-1, 1]) {
    const x = side * sh.legX * g;
    lean.add(mk(legGeo, pantsMat, [x, legBottom + legLen / 2, 0.01], [g, 1, g]));
    // 靴子：深棕色的圆头靴、脚尖朝前，下面一层深色鞋底
    lean.add(mk(S(0.1, 8, 6), bootMat, [x, SLED.padY + 0.068, -0.01], [0.95 * g, 0.62, 1.45]));
    lean.add(mk(G('Box', 0.19, 0.025, 0.29), soleMat, [x, SLED.padY + 0.014, -0.01], [g, 1, 1]));
  }

  // —— 裤腰 ——
  lean.add(mk(G('Cylinder', 0.185, 0.195, 0.14, 10), pantsMat, [0, hipY - 0.02, 0], [g, 1, 0.85 * g]));

  // —— 夹克：上宽下略窄的圆柱（前后压扁一点）+ 圆润的肩膀 ——
  lean.add(mk(G('Cylinder', 0.235, 0.215, sh.torsoH, 10), jacketMat, [0, jacketY, 0], [g, 1, 0.84 * g]));
  lean.add(mk(S(0.235, 12, 8), jacketMat, [0, shoulderY - 0.01, 0], [1.03 * g, 0.55, 0.86 * g]));
  // 下摆一圈奶油色的滚边
  lean.add(mk(G('Cylinder', 0.222, 0.222, 0.035, 10), trimMat, [0, jacketBottom + 0.018, 0], [g, 1, 0.84 * g]));
  // 前襟：一条竖着的滚边，旁边一排横着的小扣子
  const frontZ = -0.215 * 0.84 * g - 0.006; // 夹克正面
  lean.add(mk(G('Box', 0.05, sh.torsoH - 0.08, 0.02), trimMat, [0, jacketY - 0.01, frontZ]));
  for (const y of [0.12, 0.24, 0.36]) {
    const button = mk(G('Cylinder', 0.014, 0.014, 0.075, 6), bootMat, [0.045, shoulderY - y, frontZ - 0.008]);
    button.rotation.z = PI / 2;
    lean.add(button);
  }

  // —— 手臂：夹克的袖子、袖口滚边、手套 ——
  const armGeo = G('Cylinder', 0.07, 0.062, 0.36, 7);
  const gloveMat = flatMat(GLOVES);
  const arms = [];
  for (const side of [-1, 1]) {
    const arm = new THREE.Group();
    arm.position.set(side * (0.235 * g + 0.02), shoulderY - 0.04, -0.01);
    arm.add(mk(armGeo, jacketMat, [0, -0.18, 0], [g, 1, g]));
    arm.add(mk(G('Cylinder', 0.068, 0.068, 0.04, 7), trimMat, [0, -0.36, 0], [g, 1, g])); // 袖口
    arm.add(mk(S(0.085, 8, 6), gloveMat, [0, -0.435, 0], [g, 0.85, 1.05 * g])); // 手套
    arm.rotation.z = side * 0.55;
    arm.rotation.x = 0.3; // 手臂略微前伸
    lean.add(arm);
    arms.push(arm);
  }

  // —— 头部（物种决定） ——
  const head = new THREE.Group();
  head.position.set(0, headY + sh.headLift, -0.02);
  lean.add(head);
  spec.head(head, ctx);

  // —— 尾巴（没有尾巴的物种返回空数组） ——
  const tail = new THREE.Group();
  tail.position.set(0, hipY + 0.04, sh.tailZ);
  lean.add(tail);
  const tailSegs = spec.tail ? spec.tail(tail, ctx) : [];

  // —— 围巾：脖子上绕两圈，再垂一条尾巴在身后（靠近末端两道奶油色条纹） ——
  const scarfMat = flatMat(skin.scarf);
  const scarfY = shoulderY + 0.13;
  const scarf = mk(G('Torus', 0.165, 0.075, 6, 12), scarfMat, [0, scarfY, 0]);
  scarf.rotation.x = PI / 2;
  const scarf2 = mk(G('Torus', 0.155, 0.065, 6, 12), scarfMat, [0, scarfY + 0.075, 0]);
  scarf2.rotation.x = PI / 2;
  lean.add(scarf, scarf2);
  const scarfTail = new THREE.Group();
  scarfTail.position.set(0.11, scarfY - 0.04, 0.15);
  scarfTail.add(mk(G('Box', 0.15, 0.035, 0.5), scarfMat, [0, 0, 0.25]));
  for (const z of [0.4, 0.47]) scarfTail.add(mk(G('Box', 0.16, 0.045, 0.04), trimMat, [0, 0, z]));
  lean.add(scarfTail);

  // —— 配饰 ——
  addAccessory(head, skin, sh.accFit);

  // —— 道具特效：火箭火焰 + 护盾泡泡 + 磁铁光环 ——
  const flame = new THREE.Group();
  flame.position.set(0, jacketY, sh.flameZ);
  const flameCore = mk(new THREE.ConeGeometry(0.16, 0.9, 8), new THREE.MeshBasicMaterial({ color: 0xffeb3b }), [0, 0, 0.45]);
  flameCore.rotation.x = PI / 2;
  const flameOuter = mk(new THREE.ConeGeometry(0.24, 1.3, 8), new THREE.MeshBasicMaterial({ color: 0xff6d00, transparent: true, opacity: 0.75 }), [0, 0, 0.62]);
  flameOuter.rotation.x = PI / 2;
  // 火箭筒本体
  const tube = mk(new THREE.CylinderGeometry(0.13, 0.13, 0.5, 10), flatMat(0xd32f2f), [0, 0, -0.05]);
  tube.rotation.x = PI / 2;
  flame.add(tube, flameCore, flameOuter);
  flame.visible = false;
  lean.add(flame);

  const shield = mk(
    new THREE.SphereGeometry(0.95, 16, 12),
    new THREE.MeshBasicMaterial({ color: 0x4fc3f7, transparent: true, opacity: 0.22, depthWrite: false }),
    [0, hipY + 0.45, 0]
  );
  shield.visible = false;
  root.add(shield);

  const magnetRing = mk(
    new THREE.TorusGeometry(1.1, 0.05, 6, 24),
    new THREE.MeshBasicMaterial({ color: 0xff5252, transparent: true, opacity: 0.7 }),
    [0, 0.1, 0]
  );
  magnetRing.rotation.x = PI / 2;
  magnetRing.visible = false;
  root.add(magnetRing);

  // —— 提绳：几节细绳，每一帧由 game.js 摆到提绳环和右手之间 ——
  const rope = new THREE.Group();
  const ropeSegs = [];
  for (let k = 0; k < 6; k++) {
    const seg = new THREE.Mesh(G('Cylinder', 0.013, 0.013, 1, 5), flatMat(ROPE));
    ropeSegs.push(seg);
    rope.add(seg);
  }
  rope.visible = false; // 摆好位置之前先藏着（game.js 每帧摆完会显示出来）
  root.add(rope);

  return {
    root,
    lean,
    parts: { head, tail, tailSegs, arms, scarfTail, flame, flameCore, flameOuter, shield, magnetRing, sled, rope, ropeSegs, gear: basin.gear },
  };
}

/**
 * 给角色头部加上皮肤对应的配饰
 * 配饰按暹罗猫头部尺寸设计；头更大的物种通过 fit 整体放大/上下挪动来对齐。
 * @param {THREE.Group} head 头部节点
 * @param {object} skin 皮肤配置
 * @param {{s?:number, y?:number}|null} fit 配饰适配参数，null 表示原样直接挂在头上
 */
function addAccessory(head, skin, fit = null) {
  // 有适配参数时，先套一层 Group 统一缩放和偏移
  let host = head;
  if (fit) {
    host = new THREE.Group();
    host.position.y = fit.y || 0;
    host.scale.setScalar(fit.s || 1);
    head.add(host);
  }
  const hat = flatMat(skin.hat || 0xd32f2f);
  const white = flatMat(0xffffff);
  if (skin.acc === 'beanie') {
    // 毛线帽：半球 + 帽檐 + 绒球
    host.add(mk(new THREE.SphereGeometry(0.3, 12, 8, 0, PI * 2, 0, PI / 2), hat, [0, 0.06, 0.02], [1.05, 0.9, 1.05]));
    const brim = mk(new THREE.TorusGeometry(0.29, 0.05, 6, 14), flatMat(0xffffff), [0, 0.08, 0.02]);
    brim.rotation.x = PI / 2;
    host.add(brim);
    host.add(mk(new THREE.SphereGeometry(0.09, 8, 6), white, [0, 0.37, 0.02]));
  } else if (skin.acc === 'goggles') {
    // 护目镜：头带 + 两片橙色镜片（推在额头上）
    const band = mk(new THREE.TorusGeometry(0.29, 0.035, 5, 16), flatMat(0x263238), [0, 0.12, 0]);
    band.rotation.x = PI / 2 - 0.25;
    host.add(band);
    [-1, 1].forEach((side) => {
      const lens = mk(new THREE.CylinderGeometry(0.085, 0.085, 0.05, 10), flatMat(0xff9800, { emissive: 0xff6f00, emissiveIntensity: 0.3 }), [side * 0.1, 0.17, -0.25]);
      lens.rotation.x = PI / 2 - 0.4;
      host.add(lens);
    });
  } else if (skin.acc === 'earmuffs') {
    // 耳罩：两侧毛球 + 头顶弧形带
    [-1, 1].forEach((side) => host.add(mk(new THREE.SphereGeometry(0.11, 8, 6), hat, [side * 0.3, 0.02, 0])));
    const arc = mk(new THREE.TorusGeometry(0.31, 0.025, 5, 14, PI), flatMat(0x37474f), [0, 0.02, 0]);
    host.add(arc);
  } else if (skin.acc === 'santa') {
    // 圣诞帽：红色圆锥 + 白色帽檐 + 白色绒球
    const cone = mk(new THREE.ConeGeometry(0.27, 0.5, 10), flatMat(0xd32f2f), [0.03, 0.38, 0.05]);
    cone.rotation.z = -0.35;
    host.add(cone);
    const brim = mk(new THREE.TorusGeometry(0.26, 0.07, 6, 14), white, [0, 0.16, 0.02]);
    brim.rotation.x = PI / 2;
    host.add(brim);
    host.add(mk(new THREE.SphereGeometry(0.08, 8, 6), white, [0.2, 0.58, 0.05]));
  } else if (skin.acc === 'helmet') {
    // 冠军金色头盔 + 中间条纹
    const gold = flatMat(0xffc107, { emissive: 0xff8f00, emissiveIntensity: 0.25 });
    host.add(mk(new THREE.SphereGeometry(0.32, 12, 8, 0, PI * 2, 0, PI / 2), gold, [0, 0.04, 0.02]));
    host.add(mk(new THREE.BoxGeometry(0.07, 0.04, 0.62), flatMat(0xffffff), [0, 0.35, 0.02]));
  }
}

// -------------------------------------------------------------
// 场景物体
// -------------------------------------------------------------

/**
 * 实例化物体集合：一个物体由多个部件组成，每个部件一个 InstancedMesh
 * 用于大量重复的树、石头、金币，绘制开销很低。
 */
export class InstancedSet {
  /**
   * @param {Array<{geo:THREE.BufferGeometry, mat:THREE.Material, matrix?:THREE.Matrix4}>} parts 部件列表
   * @param {number} count 实例数量
   */
  constructor(parts, count) {
    this.group = new THREE.Group();
    this.count = count;
    this.parts = parts.map((p) => {
      const im = new THREE.InstancedMesh(p.geo, p.mat, Math.max(1, count));
      im.count = count;
      im.frustumCulled = false; // 实例分布很广，关掉整体剔除避免误剔
      this.group.add(im);
      return { im, local: p.matrix || new THREE.Matrix4() };
    });
    this._m = new THREE.Matrix4();
  }

  /**
   * 设置第 i 个实例的变换
   * @param {number} i 下标
   * @param {THREE.Matrix4} m 世界变换
   */
  set(i, m) {
    for (const p of this.parts) {
      this._m.multiplyMatrices(m, p.local);
      p.im.setMatrixAt(i, this._m);
    }
  }

  /** 通知 GPU 实例矩阵已更新 */
  commit() {
    for (const p of this.parts) p.im.instanceMatrix.needsUpdate = true;
  }

  /** 释放资源 */
  dispose() {
    for (const p of this.parts) p.im.dispose();
  }
}

/** 构造局部平移矩阵（部件相对物体原点的偏移） */
const T = (x, y, z, sx = 1, sy = 1, sz = 1) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(sx, sy, sz));

/**
 * 解析主题参数：兼容旧写法（直接传 night 布尔值）和新写法（传章节配置对象）
 * @param {boolean|object} theme
 */
function themeOf(theme) {
  return typeof theme === 'object' && theme ? theme : { night: !!theme };
}

/**
 * 树的部件：按章节主题生态差异化建模，并用 mergeGeos 合批同材质部件降低 Draw Call：
 *   pine(积雪松树) / crystal(极地冰晶柱) / canyon(峡谷红岩柱) / sakura(樱花树) /
 *   candy(棒棒糖树) / basalt(火山玄武岩柱) / mushroom(发光巨蘑菇)
 * @param {boolean|object} theme 夜间布尔值，或章节配置（config.CHAPTERS 的一项）
 */
export function treeParts(theme) {
  const th = themeOf(theme);
  const style = th.tree || 'pine';
  if (style === 'mushroom') return mushroomTreeParts();
  if (style === 'crystal') return crystalTreeParts(th);
  if (style === 'canyon') return canyonTreeParts(th);
  if (style === 'sakura') return sakuraTreeParts(th);
  if (style === 'candy') return candyTreeParts(th);
  if (style === 'basalt') return basaltTreeParts(th);
  const green = th.leaf ? th.leaf[0] : th.night ? 0x1f5f4a : 0x2e8b57;
  const green2 = th.leaf ? th.leaf[1] : th.night ? 0x2a7058 : 0x3aa66a;
  return [
    { geo: new THREE.CylinderGeometry(0.18, 0.24, 1.2, 6), mat: flatMat(0x8d5a3b), matrix: T(0, 0.6, 0) },
    {
      geo: mergeGeos([
        { geo: new THREE.ConeGeometry(1.25, 1.7, 7), matrix: T(0, 1.7, 0) },
        { geo: new THREE.ConeGeometry(0.72, 1.3, 7), matrix: T(0, 3.4, 0) },
      ]),
      mat: flatMat(green),
    },
    { geo: new THREE.ConeGeometry(1.0, 1.5, 7), mat: flatMat(green2), matrix: T(0, 2.6, 0) },
    { geo: new THREE.ConeGeometry(0.34, 0.5, 7), mat: flatMat(0xffffff), matrix: T(0, 3.85, 0) },
  ];
}

/** 极地冰晶簇（冰湖 / 极光冰原）：2 个 Draw Call */
function crystalTreeParts(th) {
  const mainCol = th.night ? 0x3ec8e8 : 0x72dcf8;
  const hiCol = th.night ? 0x9cfff8 : 0xdff9ff;
  return [
    {
      geo: mergeGeos([
        { geo: new THREE.ConeGeometry(0.62, 3.6, 5), matrix: T(0, 1.8, 0) },
        { geo: new THREE.ConeGeometry(0.45, 2.3, 5), matrix: T(0.55, 1.1, 0.25) },
        { geo: new THREE.ConeGeometry(0.42, 2.0, 5), matrix: T(-0.48, 0.95, -0.3) },
      ]),
      mat: flatMat(mainCol, th.night ? { emissive: 0x166880, emissiveIntensity: 0.45 } : {}),
    },
    {
      geo: mergeGeos([
        { geo: new THREE.OctahedronGeometry(0.45, 0), matrix: T(0, 3.35, 0, 0.7, 1.2, 0.7) },
        { geo: new THREE.OctahedronGeometry(0.32, 0), matrix: T(0.55, 2.1, 0.25, 0.7, 1.1, 0.7) },
      ]),
      mat: flatMat(hiCol, { emissive: 0x62efff, emissiveIntensity: 0.3 }),
    },
  ];
}

/** 跳台峡谷红岩柱与雪松（2 个 Draw Call） */
function canyonTreeParts(th) {
  return [
    {
      geo: mergeGeos([
        { geo: new THREE.CylinderGeometry(0.55, 0.9, 2.8, 6), matrix: T(0, 1.4, 0) },
        { geo: new THREE.CylinderGeometry(0.75, 0.65, 0.85, 6), matrix: T(0.4, 2.9, 0.1) },
      ]),
      mat: flatMat(th.rock ?? 0xb86b4b),
    },
    {
      geo: mergeGeos([
        { geo: new THREE.CylinderGeometry(0.72, 0.76, 0.22, 6), matrix: T(0.4, 3.38, 0.1) },
        { geo: new THREE.DodecahedronGeometry(0.45, 0), matrix: T(-0.35, 2.8, -0.1, 1.2, 0.4, 1.1) },
      ]),
      mat: flatMat(0xf7eee6),
    },
  ];
}

/** 樱花树：深棕枝干 + 蓬松圆润粉红花冠（3 个 Draw Call） */
function sakuraTreeParts(th) {
  const p1 = th.leaf ? th.leaf[0] : 0xf06292;
  const p2 = th.leaf ? th.leaf[1] : 0xf8bbd0;
  return [
    {
      geo: mergeGeos([
        { geo: new THREE.CylinderGeometry(0.18, 0.28, 1.8, 6), matrix: T(0, 0.9, 0) },
        { geo: new THREE.CylinderGeometry(0.1, 0.14, 0.9, 5), matrix: T(0.32, 1.75, 0.1) },
      ]),
      mat: flatMat(0x5d4037),
    },
    {
      geo: mergeGeos([
        { geo: new THREE.IcosahedronGeometry(1.05, 0), matrix: T(0, 2.55, 0, 1.15, 0.82, 1.1) },
        { geo: new THREE.IcosahedronGeometry(0.75, 0), matrix: T(-0.68, 2.25, 0.25) },
      ]),
      mat: flatMat(p1),
    },
    {
      geo: mergeGeos([
        { geo: new THREE.IcosahedronGeometry(0.82, 0), matrix: T(0.62, 2.35, -0.2) },
        { geo: new THREE.IcosahedronGeometry(0.62, 0), matrix: T(0.1, 3.25, 0.15, 1.1, 0.7, 1.1) },
      ]),
      mat: flatMat(p2),
    },
  ];
}

/** 糖果棒棒糖树：奶油棍 + 彩色糖球 + 糖霜环（3 个 Draw Call） */
function candyTreeParts(th) {
  const c1 = th.leaf ? th.leaf[0] : 0xba68c8;
  const c2 = th.leaf ? th.leaf[1] : 0x4fc3f7;
  return [
    { geo: new THREE.CylinderGeometry(0.14, 0.16, 2.2, 7), mat: flatMat(0xfff8f0), matrix: T(0, 1.1, 0) },
    { geo: new THREE.SphereGeometry(1.05, 10, 7), mat: flatMat(c1), matrix: T(0, 2.75, 0, 1, 1, 0.55) },
    {
      geo: mergeGeos([
        { geo: new THREE.TorusGeometry(0.68, 0.15, 6, 12), matrix: T(0, 2.75, 0.36) },
        { geo: new THREE.TorusGeometry(0.68, 0.15, 6, 12), matrix: T(0, 2.75, -0.36) },
      ]),
      mat: flatMat(c2),
    },
  ];
}

/** 火山玄武岩柱群 + 熔岩微光（2 个 Draw Call） */
function basaltTreeParts() {
  return [
    {
      geo: mergeGeos([
        { geo: new THREE.CylinderGeometry(0.5, 0.55, 3.3, 6), matrix: T(0, 1.65, 0) },
        { geo: new THREE.CylinderGeometry(0.45, 0.48, 2.2, 6), matrix: T(0.72, 1.1, 0.28) },
        { geo: new THREE.CylinderGeometry(0.42, 0.46, 1.6, 6), matrix: T(-0.62, 0.8, -0.32) },
      ]),
      mat: flatMat(0x4a3b38),
    },
    {
      geo: mergeGeos([
        { geo: new THREE.CylinderGeometry(0.46, 0.46, 0.14, 6), matrix: T(0, 3.32, 0) },
        { geo: new THREE.CylinderGeometry(0.4, 0.4, 0.12, 6), matrix: T(0.72, 2.22, 0.28) },
      ]),
      mat: flatMat(0xff6d24, { emissive: 0xff5722, emissiveIntensity: 0.65 }),
    },
  ];
}

/** 大蘑菇（代替松树）：合并全部白斑与雪顶，从 9 个 Draw Call 降为 3 个！ */
function mushroomTreeParts() {
  const whitePieces = [
    { geo: new THREE.SphereGeometry(0.55, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), matrix: T(0, 3.25, 0, 1, 0.45, 1) },
  ];
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    whitePieces.push({
      geo: new THREE.SphereGeometry(0.2, 6, 4),
      matrix: T(Math.cos(a) * 0.95, 2.95, Math.sin(a) * 0.95, 1, 0.5, 1),
    });
  }
  return [
    {
      geo: mergeGeos([
        { geo: new THREE.CylinderGeometry(0.36, 0.5, 2.3, 8), matrix: T(0, 1.15, 0) },
        { geo: new THREE.CylinderGeometry(1.38, 1.1, 0.22, 10), matrix: T(0, 2.25, 0) },
      ]),
      mat: flatMat(0xf8e8d4),
    },
    {
      geo: new THREE.SphereGeometry(1.45, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2),
      mat: flatMat(0xb0418f, { emissive: 0x5c1a50, emissiveIntensity: 0.25 }),
      matrix: T(0, 2.3, 0, 1, 0.72, 1),
    },
    { geo: mergeGeos(whitePieces), mat: flatMat(0xffffff) },
  ];
}

/**
 * 石头的部件：多面体 + 顶部积雪
 * @param {boolean|object} theme 章节主题（rock 字段可以换石头颜色）
 */
export function rockParts(theme) {
  const th = themeOf(theme);
  return [
    { geo: new THREE.DodecahedronGeometry(1, 0), mat: flatMat(th.rock ?? 0x7d8b99), matrix: T(0, 0.45, 0, 1.1, 0.8, 1) },
    { geo: new THREE.DodecahedronGeometry(0.75, 0), mat: flatMat(0xffffff), matrix: T(0, 0.85, 0, 1.1, 0.45, 1) },
  ];
}

/**
 * 雪堆的部件：低矮的半球雪包，旁边露出一小块石头
 * @param {boolean|object} theme 章节主题
 */
export function moundParts(theme) {
  const th = themeOf(theme);
  const snow = th.night ? 0xc9d6ef : 0xf6fbff;
  return [
    { geo: new THREE.SphereGeometry(1, 9, 5, 0, Math.PI * 2, 0, Math.PI / 2), mat: flatMat(snow), matrix: T(0, 0, 0, 1.15, 0.85, 1.05) },
    { geo: new THREE.SphereGeometry(0.55, 7, 4, 0, Math.PI * 2, 0, Math.PI / 2), mat: flatMat(snow), matrix: T(0.45, 0.35, -0.2, 1, 0.9, 1) },
    { geo: new THREE.DodecahedronGeometry(0.32, 0), mat: flatMat(th.rock ?? 0x7d8b99), matrix: T(-0.7, 0.12, 0.45) },
  ];
}

/**
 * 真实感多脊雪山部件：主峰 + 两侧错落副峰 + 锯齿雪线冰帽（2 个 Draw Call 合批，告别单调圆锥）
 * @param {boolean|object} theme 地图主题（mtn 字段指定 [岩体色, 雪顶色]）
 */
export function mountainParts(theme) {
  const th = themeOf(theme);
  const body = th.mtn ? th.mtn[0] : th.night ? 0x34405e : 0x6e85a1;
  const cap = th.mtn ? th.mtn[1] : th.night ? 0xb8c6e0 : 0xf7fbff;

  // 对圆锥顶点施加确定性山脊起伏，生成棱角分明的真实阿尔卑斯峰体
  const sculptPeak = (r, h, segs, seed) => {
    const geo = new THREE.ConeGeometry(r, h, segs, 3);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const t = (y + h * 0.5) / h; // 0=山脚, 1=山顶
      if (t > 0.04 && t < 0.96) {
        const ang = Math.atan2(z, x);
        const ridge = 1 + Math.sin(ang * 3 + seed) * 0.16 + Math.cos(ang * 5 - seed * 1.4) * 0.09;
        pos.setX(i, x * ridge);
        pos.setZ(i, z * ridge);
      }
    }
    geo.computeVertexNormals();
    return geo;
  };

  const rockGeo = mergeGeos([
    { geo: sculptPeak(1.02, 1.0, 8, 1.1), matrix: T(0, 0.5, 0) },
    { geo: sculptPeak(0.74, 0.72, 7, 2.7), matrix: T(0.56, 0.36, 0.22) },
    { geo: sculptPeak(0.68, 0.64, 7, 4.3), matrix: T(-0.54, 0.32, -0.18) },
  ]);
  const snowGeo = mergeGeos([
    { geo: sculptPeak(0.56, 0.5, 8, 1.1), matrix: T(0, 0.78, 0) },
    { geo: sculptPeak(0.42, 0.38, 7, 2.7), matrix: T(0.56, 0.56, 0.22) },
    { geo: sculptPeak(0.38, 0.34, 7, 4.3), matrix: T(-0.54, 0.5, -0.18) },
  ]);
  return [
    { geo: rockGeo, mat: flatMat(body) },
    { geo: snowGeo, mat: flatMat(cap) },
  ];
}

/** 金币的部件：金色扁圆柱 + 中间星星凸起 */
export function coinParts() {
  const geo = new THREE.CylinderGeometry(0.42, 0.42, 0.09, 16);
  geo.rotateX(Math.PI / 2);
  const inner = new THREE.CylinderGeometry(0.26, 0.26, 0.12, 5);
  inner.rotateX(Math.PI / 2);
  return [
    { geo, mat: flatMat(0xffc107, { emissive: 0xffa000, emissiveIntensity: 0.45 }) },
    { geo: inner, mat: flatMat(0xffe082, { emissive: 0xffb300, emissiveIntensity: 0.4 }) },
  ];
}

/** 创建小鱼干（奖励物，决定星级） */
export function createFish() {
  const g = new THREE.Group();
  const m = flatMat(0xffa94d, { emissive: 0xff7043, emissiveIntensity: 0.35 });
  g.add(mk(new THREE.SphereGeometry(0.32, 10, 6), m, [0, 0, 0], [1.6, 0.8, 0.5]));
  const tail = mk(new THREE.ConeGeometry(0.25, 0.35, 4), m, [0.6, 0, 0]);
  tail.rotation.z = Math.PI / 2;
  g.add(tail);
  g.add(mk(new THREE.SphereGeometry(0.06, 6, 4), flatMat(0x212121), [-0.3, 0.08, 0.14]));
  // 光晕：让鱼干在雪地里更显眼
  g.add(mk(new THREE.SphereGeometry(0.75, 12, 8), new THREE.MeshBasicMaterial({ color: 0xfff176, transparent: true, opacity: 0.22, depthWrite: false })));
  return g;
}

/** 创建雪人（移动障碍） */
export function createSnowman() {
  const g = new THREE.Group();
  const w = flatMat(0xffffff);
  g.add(mk(new THREE.IcosahedronGeometry(0.75, 1), w, [0, 0.7, 0]));
  g.add(mk(new THREE.IcosahedronGeometry(0.55, 1), w, [0, 1.6, 0]));
  g.add(mk(new THREE.IcosahedronGeometry(0.4, 1), w, [0, 2.25, 0]));
  const nose = mk(new THREE.ConeGeometry(0.07, 0.35, 6), flatMat(0xff7043), [0, 2.25, -0.5]);
  nose.rotation.x = -Math.PI / 2;
  g.add(nose);
  [-1, 1].forEach((s) => g.add(mk(new THREE.SphereGeometry(0.05, 5, 4), flatMat(0x212121), [s * 0.14, 2.38, -0.35])));
  const scarf = mk(new THREE.TorusGeometry(0.42, 0.09, 5, 12), flatMat(0x1e88e5), [0, 1.95, 0]);
  scarf.rotation.x = Math.PI / 2;
  g.add(scarf);
  // 红色水桶帽
  g.add(mk(new THREE.CylinderGeometry(0.25, 0.32, 0.35, 8), flatMat(0xe53935), [0, 2.75, 0]));
  // 树枝手臂
  [-1, 1].forEach((s) => {
    const arm = mk(new THREE.CylinderGeometry(0.03, 0.04, 0.9, 4), flatMat(0x6d4c41), [s * 0.85, 1.75, 0]);
    arm.rotation.z = s * 1.0;
    g.add(arm);
  });
  return g;
}

/** 创建大雪球（滚动障碍） */
export function createSnowball() {
  const g = new THREE.Group();
  const ball = mk(new THREE.IcosahedronGeometry(1.25, 1), flatMat(0xf5f9ff), [0, 1.25, 0]);
  // 粘在雪球上的小石子，让滚动看得出来
  [[0.9, 0.4, 0.6], [-0.7, -0.6, 0.8], [0.2, 0.9, -0.85]].forEach((p) => ball.add(mk(new THREE.DodecahedronGeometry(0.16, 0), flatMat(0x78909c), p)));
  g.add(ball);
  g.userData.ball = ball;
  return g;
}

/**
 * 创建弹弓的两根桩，外观随弹弓升级等级变化（见 config.SLING_TIERS）：
 *   木头 → 绑绳 → 铁箍（加石头底座）→ 黄金（发光宝珠）→ 钻石（旋转水晶）→ 彩虹传说（旋转宝石）
 * @param {number} span 两根桩之间的距离
 * @param {object} tier 外观分级配置；不传则是最初的木桩
 */
export function createSlingPosts(span, tier = { min: 0, post: 0xe0a050, cap: 0xbf7f30, band: null, glow: false }) {
  const g = new THREE.Group();
  const postMat = flatMat(tier.post, tier.glow ? { emissive: tier.post, emissiveIntensity: 0.25 } : {});
  const capMat = flatMat(tier.cap, tier.glow ? { emissive: tier.cap, emissiveIntensity: 0.6 } : {});
  const thick = tier.min >= 6 ? 1.25 : 1; // 高级弹弓更粗壮
  [-1, 1].forEach((s) => {
    const x = (s * span) / 2;
    // 石头底座（铁箍及以上）
    if (tier.min >= 4) g.add(mk(new THREE.CylinderGeometry(0.26, 0.32, 0.22, 7), flatMat(0x78909c), [x, 0.11, 0]));
    // 桩身
    g.add(mk(new THREE.CylinderGeometry(0.11 * thick, 0.13 * thick, 1.3, 8), postMat, [x, 0.65, 0]));
    // 加固箍：两道（竞速款是多道红白条纹）
    if (tier.band != null) {
      const rings = tier.min >= 6 ? [0.3, 0.55, 0.8, 1.05] : [0.4, 0.95];
      rings.forEach((y) => g.add(mk(new THREE.CylinderGeometry(0.135 * thick, 0.135 * thick, 0.09, 8), flatMat(tier.band), [x, y, 0])));
    }
    // 桩顶：普通款是圆帽，黄金是发光宝珠，钻石及以上是旋转的水晶/宝石
    if (tier.min >= 8) {
      const gem = mk(new THREE.OctahedronGeometry(0.22, 0), capMat, [x, 1.5, 0]);
      gem.name = 'slingGem'; // game.js 会让它旋转
      g.add(gem);
      g.add(mk(new THREE.CylinderGeometry(0.17, 0.17, 0.08, 8), flatMat(tier.band), [x, 1.32, 0]));
    } else if (tier.min >= 6) {
      g.add(mk(new THREE.SphereGeometry(0.19, 10, 8), capMat, [x, 1.42, 0]));
      g.add(mk(new THREE.CylinderGeometry(0.17, 0.17, 0.08, 8), flatMat(tier.band), [x, 1.3, 0]));
    } else {
      g.add(mk(new THREE.CylinderGeometry(0.15 * thick, 0.15 * thick, 0.1, 8), capMat, [x, 1.3, 0]));
    }
  });
  return g;
}

/**
 * 旗门小旗：细杆 + 三角旗（纯装饰）
 * @param {number} color 旗子颜色
 */
export function createFlag(color) {
  const g = new THREE.Group();
  g.add(mk(new THREE.CylinderGeometry(0.045, 0.05, 1.8, 6), flatMat(0xffffff), [0, 0.9, 0]));
  // 三角旗：用一个只有一个三角形的面片
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 1.75, 0, 0, 1.25, 0, 0, 1.5, 0.75], 3));
  geo.computeVertexNormals();
  g.add(new THREE.Mesh(geo, flatMat(color, { side: THREE.DoubleSide })));
  return g;
}

/**
 * 在两点之间放置一根圆柱（用于弹弓的绳子）
 * @param {THREE.Mesh} mesh 高度为 1、沿 y 轴的圆柱
 * @param {THREE.Vector3} a 起点
 * @param {THREE.Vector3} b 终点
 */
const _up = new THREE.Vector3(0, 1, 0);
const _dir = new THREE.Vector3();
export function placeBetween(mesh, a, b) {
  _dir.subVectors(b, a);
  const len = _dir.length();
  mesh.position.copy(a).addScaledVector(_dir, 0.5);
  mesh.scale.set(1, Math.max(0.001, len), 1);
  mesh.quaternion.setFromUnitVectors(_up, _dir.normalize());
}

/** 创建一根绳子（高度为 1 的细圆柱，用 placeBetween 摆放） */
export function createRope() {
  return new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 1, 6), flatMat(0xc8a26a));
}

/**
 * 生成带文字的贴图
 * @param {string} text 文字
 * @param {number} w 宽 @param {number} h 高
 * @param {string} bg 背景色 @param {string} fg 文字色
 */
export function textTexture(text, w, h, bg, fg) {
  const c = platform.createCanvas();
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  g.font = `900 ${Math.floor(h * 0.62)}px "PingFang SC","Microsoft YaHei",sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineWidth = h * 0.08;
  g.strokeStyle = '#1a2a44';
  g.strokeText(text, w / 2, h / 2 + 2);
  g.fillStyle = fg;
  g.fillText(text, w / 2, h / 2 + 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 创建里程拱门：每 500 米横跨雪道的一道门，横幅上写着“500 米”；里程碑换成金色
 * @param {number} width 赛道宽度
 * @param {string} label 横幅文字
 * @param {number} color 立柱颜色
 * @param {string} ink 横幅文字颜色（CSS 颜色）
 */
export function createMarkerGate(width, label, color = 0x1e88e5, ink = '#1e88e5') {
  const g = new THREE.Group();
  const half = width / 2 + 0.6;
  const postMat = flatMat(color);
  for (const s of [-1, 1]) {
    g.add(mk(new THREE.CylinderGeometry(0.28, 0.32, 5.2, 8), postMat, [s * half, 2.6, 0]));
    g.add(mk(new THREE.SphereGeometry(0.42, 8, 6), flatMat(0xffc107), [s * half, 5.3, 0]));
  }
  // 横幅：正反两面都贴着字
  const tex = textTexture(label, 512, 96, '#ffffff', ink);
  const side = new THREE.MeshBasicMaterial({ map: tex });
  const banner = new THREE.Mesh(new THREE.BoxGeometry(half * 2, 1.2, 0.15), [postMat, postMat, postMat, postMat, side, side]);
  banner.position.set(0, 4.5, 0);
  g.add(banner);
  return g;
}

/** 加速带贴图（黄色箭头） */
export function boostTexture() {
  const c = platform.createCanvas();
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#ff9100';
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#ffee58';
  for (let k = 0; k < 2; k++) {
    const y = 20 + k * 56;
    g.beginPath();
    g.moveTo(14, y + 40);
    g.lineTo(64, y);
    g.lineTo(114, y + 40);
    g.lineTo(96, y + 50);
    g.lineTo(64, y + 24);
    g.lineTo(32, y + 50);
    g.closePath();
    g.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 圆形柔光贴图（雪花粒子、影子用，带缓存复用）
 */
export function softDotTexture(inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)') {
  const key = `${inner}|${outer}`;
  if (dotTexCache.has(key)) return dotTexCache.get(key);
  const c = platform.createCanvas();
  c.width = 64;
  c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, inner);
  grd.addColorStop(1, outer);
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  dotTexCache.set(key, tex);
  return tex;
}

/**
 * 程序化多主题雪道表面贴图（128×128 无缝平铺，与顶点烘焙阴影与主题色叠加）
 * 支持：corduroy(压雪灯芯绒) / ice(冰面晶纹) / canyon(峡谷砂雪) / sakura(落樱粉雪) /
 *       candy(糖果霜纹) / volcano(火山灰纹) / mushroom(菌丝星尘)
 * @param {string} style
 */
export function trackTexture(style = 'corduroy') {
  if (trackTexCache.has(style)) return trackTexCache.get(style);
  const c = platform.createCanvas();
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 128, 128);

  if (style === 'ice') {
    // 冰晶折光条与浅蓝裂隙纹理
    for (let x = 0; x < 128; x += 16) {
      g.fillStyle = x % 32 === 0 ? 'rgba(180,235,255,0.22)' : 'rgba(255,255,255,0.12)';
      g.fillRect(x, 0, 8, 128);
    }
    g.strokeStyle = 'rgba(120,205,245,0.34)';
    g.lineWidth = 1.5;
    for (let k = 0; k < 10; k++) {
      const x = (k * 37) % 128, y = (k * 53) % 128;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + 22, y + 14);
      g.lineTo(x + 12, y + 34);
      g.stroke();
    }
  } else if (style === 'canyon') {
    // 风蚀横向沙雪纹理
    for (let y = 0; y < 128; y += 8) {
      g.fillStyle = y % 16 === 0 ? 'rgba(195,140,105,0.16)' : 'rgba(255,235,215,0.1)';
      g.fillRect(0, y, 128, 3);
    }
  } else if (style === 'sakura') {
    // 细腻压雪纹 + 散落粉樱花瓣
    for (let x = 0; x < 128; x += 8) {
      g.fillStyle = 'rgba(230,175,200,0.1)';
      g.fillRect(x, 0, 3, 128);
    }
    for (let k = 0; k < 18; k++) {
      const px = (k * 43 + 11) % 120 + 4;
      const py = (k * 67 + 19) % 120 + 4;
      g.save();
      g.translate(px, py);
      g.rotate(k * 0.9);
      g.fillStyle = k % 2 ? 'rgba(244,143,177,0.48)' : 'rgba(255,193,217,0.52)';
      g.beginPath();
      g.ellipse(0, 0, 4.2, 2.2, 0, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
  } else if (style === 'candy') {
    // 梦幻糖霜彩点 + 柔和条纹
    for (let x = 0; x < 128; x += 16) {
      g.fillStyle = x % 32 === 0 ? 'rgba(255,182,225,0.16)' : 'rgba(165,230,255,0.15)';
      g.fillRect(x, 0, 8, 128);
    }
    const cols = ['#ff80ab', '#80d8ff', '#ffe57f', '#b9f6ca'];
    for (let k = 0; k < 16; k++) {
      g.fillStyle = cols[k % cols.length];
      g.globalAlpha = 0.42;
      g.fillRect((k * 31 + 7) % 122, (k * 59 + 13) % 122, 5, 2.5);
    }
    g.globalAlpha = 1;
  } else if (style === 'volcano') {
    // 火山灰纹与微暖岩脉
    for (let x = 0; x < 128; x += 10) {
      g.fillStyle = 'rgba(95,70,65,0.16)';
      g.fillRect(x, 0, 4, 128);
    }
    g.strokeStyle = 'rgba(255,120,60,0.22)';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(8, 0);
    g.lineTo(18, 64);
    g.lineTo(8, 128);
    g.stroke();
  } else if (style === 'mushroom') {
    // 奇幻荧光孢子星尘纹
    for (let x = 0; x < 128; x += 12) {
      g.fillStyle = 'rgba(170,145,235,0.13)';
      g.fillRect(x, 0, 5, 128);
    }
    for (let k = 0; k < 14; k++) {
      g.fillStyle = k % 2 ? 'rgba(195,155,255,0.42)' : 'rgba(255,230,140,0.45)';
      g.beginPath();
      g.arc((k * 47 + 9) % 120 + 4, (k * 73 + 5) % 120 + 4, 2.2, 0, Math.PI * 2);
      g.fill();
    }
  } else {
    // 经典压雪车灯芯绒（Corduroy）纵向纹理，高速下提供极佳速度感
    for (let x = 0; x < 128; x += 8) {
      g.fillStyle = 'rgba(165,195,225,0.19)';
      g.fillRect(x, 0, 3, 128);
      g.fillStyle = 'rgba(255,255,255,0.14)';
      g.fillRect(x + 3, 0, 2, 128);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 1);
  trackTexCache.set(style, tex);
  return tex;
}

/** 旗门部件（用于 InstancedMesh 合批绘制） */
export function flagParts(color) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 1.78, 0, 0, 1.24, 0, 0, 1.52, 0.8], 3));
  geo.computeVertexNormals();
  return [
    { geo: new THREE.CylinderGeometry(0.045, 0.055, 1.85, 6), mat: flatMat(0xffffff), matrix: T(0, 0.92, 0) },
    { geo, mat: flatMat(color, { side: THREE.DoubleSide }) },
  ];
}

/** 风向袋部件（用于 InstancedMesh 合批绘制） */
export function windsockParts() {
  const sockGeo = new THREE.ConeGeometry(0.32, 1.5, 8, 1, true);
  sockGeo.rotateZ(Math.PI / 2);
  return [
    { geo: new THREE.CylinderGeometry(0.06, 0.08, 3.2, 6), mat: flatMat(0x90a4ae), matrix: T(0, 1.6, 0) },
    { geo: sockGeo, mat: flatMat(0xff5722, { side: THREE.DoubleSide }), matrix: T(0.75, 3.0, 0) },
  ];
}
