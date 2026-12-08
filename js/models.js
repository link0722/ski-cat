// =============================================================
// models.js —— 用代码拼出来的低多边形 3D 模型
// 不使用任何外部美术素材：猫、雪板、树、石头、雪人、弹弓、终点门……
// 都由球、圆锥、方块等基础几何体组合而成。
// =============================================================
import * as THREE from '../vendor/three.module.min.js';

/** 材质缓存：同色材质只创建一次，节省内存 */
const matCache = new Map();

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
  const c = document.createElement('canvas');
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
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 创建一块雪板（板头微微上翘）
 * @param {object} skin 雪板外观
 */
function createSki(skin) {
  const g = new THREE.Group();
  const tex = skiTexture(skin);
  const extra = skin.pattern === 'gold' || skin.pattern === 'ice' ? { emissive: skin.color, emissiveIntensity: 0.25 } : {};
  const mat = new THREE.MeshLambertMaterial({ map: tex, ...extra });
  const body = mk(new THREE.BoxGeometry(0.15, 0.04, 1.5), mat, [0, 0.02, 0.05]);
  const tip = mk(new THREE.BoxGeometry(0.15, 0.04, 0.28), mat, [0, 0.08, -0.79]);
  tip.rotation.x = 0.55; // 板头上翘
  g.add(body, tip);
  // 固定器（黑色小方块）
  g.add(mk(new THREE.BoxGeometry(0.17, 0.06, 0.26), flatMat(0x263238), [0, 0.06, 0.02]));
  return g;
}

// =============================================================
// 角色（多物种）构建
// 结构：公共骨架（雪板、腿、躯干、手臂+雪杖、围巾、道具特效）
//      + 物种定义（头部、耳朵、脸、尾巴、花纹、体型比例）
// =============================================================

/** 常用颜色：白色毛、粉色（内耳/鼻头/腮红） */
const FUR_WHITE = 0xffffff;
const PINK = 0xf8bbd0;
const PI = Math.PI;

/**
 * 默认体型参数（就是暹罗猫的体型，暹罗猫外观必须保持原样）
 * 所有 y 坐标都以暹罗猫为基准，再整体减去 dy（短腿物种上半身下移）。
 * scarfR / armX 为 null 时，按躯干椭球在对应高度的半径自动计算。
 */
const BASE_SHAPE = {
  dy: 0, // 上半身整体下移量（短腿物种用）
  legLen: 0.36, // 腿长
  legR: [0.075, 0.09], // 腿的上/下半径
  torsoR: 0.33, // 躯干球半径
  torsoScale: [1, 1.18, 0.92], // 躯干椭球缩放
  chestR: 0.22, // 胸口浅色块半径
  chestScale: [1, 1.2, 0.6], // 胸口浅色块缩放
  armX: null, // 手臂挂点的 x（null=自动）
  scarfR: null, // 围巾半径（null=自动）
  headLift: 0, // 头部额外抬高
  tailZ: 0.3, // 尾巴根部的 z
  flameZ: 0.42, // 火箭筒的 z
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
 * 每个物种可以提供：
 *  - shape：覆盖 BASE_SHAPE 的体型参数
 *  - colors(skin)：覆盖默认配色（腿、爪、手臂、手、肚皮等）
 *  - torso(lean, ctx)：自定义躯干（不提供则用默认椭球躯干 + 胸口浅色）
 *  - decorate(lean, ctx)：躯干上的额外花纹/毛球
 *  - head(head, ctx)：头部（必需）
 *  - tail(tail, ctx)：尾巴，返回 tailSegs 数组（不提供 = 没有尾巴）
 */
const SPECIES = {
  // —— 暹罗猫：原版造型，一点都不能改 ——
  siamese: {
    shape: { armX: 0.3, scarfR: 0.23 },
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

  // —— 橘猫：橙色 + 深橙条纹，胖一圈，白手套白口鼻 ——
  tabby: {
    shape: { torsoR: 0.34, torsoScale: [1.12, 1.12, 1.06], chestR: 0.23, tailZ: 0.34, flameZ: 0.47, accFit: { s: 1.05, y: 0 } },
    colors: () => ({ belly: 0xfff3e0, paw: 0xfff3e0, hand: 0xfff3e0 }),
    /** 背上三道横向条纹 */
    decorate(lean, ctx) {
      const { sh, C } = ctx;
      [0.28, 0.42, 0.56].forEach((t) => spherePatch(lean, ctx, C.point, sh.torsoR, [0, ctx.torsoY, 0.02], sh.torsoScale, [0.05, 0.9, t, 0.06]));
    },
    /** 橘猫头：圆脸 + 白口鼻 + 额头 M 字纹 + 脸颊条纹 + 黄绿眼 */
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
  cowcat: {
    shape: { armX: 0.3, scarfR: 0.23 },
    colors: () => ({ belly: FUR_WHITE, paw: FUR_WHITE, hand: FUR_WHITE }),
    /** 身上的黑色椭圆斑块：后背两块（一大一小）+ 左侧一块 + 右肩一块 */
    decorate(lean, ctx) {
      const { sh, C } = ctx;
      const black = flatMat(C.point);
      const center = [0, ctx.torsoY, 0.02];
      const radii = sh.torsoScale.map((s) => s * sh.torsoR); // 躯干椭球三个方向的半径
      // [theta(π), phi(π), 斑块半径, 横向拉伸]
      [
        [0.35, 0.68, 0.17, 1.3],
        [0.62, 0.45, 0.1, 1.1],
        [0.62, 0.12, 0.13, 1.2],
        [0.28, 1.12, 0.09, 1.0],
      ].forEach(([th, ph, r, sx]) => surfaceSpot(lean, ctx, black, center, radii, th, ph, r, [sx, 1, 0.3]));
    },
    /** 奶牛猫头：白头 + 左上头顶黑斑 + 右眼黑眼罩 + 金色眼睛 + 小黑胡子斑 */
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

  // —— 布偶猫：长毛蓬松，白色 + 浅灰褐重点色，蓝眼睛，蓬松大尾巴 ——
  ragdoll: {
    shape: { torsoR: 0.34, torsoScale: [1.05, 1.15, 0.98], chestR: 0.24, headLift: 0.01, accFit: { s: 1.06, y: 0 } },
    colors: () => ({ belly: FUR_WHITE, paw: FUR_WHITE, hand: FUR_WHITE }),
    /** 胸前蓬松的白色毛领（藏在围巾下方的两团）+ 身体两侧的毛团 */
    decorate(lean, ctx) {
      const { S, C, torsoY } = ctx;
      const white = flatMat(FUR_WHITE);
      [[-0.1, 0.18, -0.22], [0.1, 0.18, -0.22]].forEach(([x, y, z]) => lean.add(mk(S(0.12, 8, 6), white, [x, torsoY + y, z])));
      [-1, 1].forEach((side) => lean.add(mk(S(0.12, 8, 6), flatMat(C.body), [side * 0.3, torsoY - 0.1, 0.05], [0.8, 1, 0.9])));
    },
    /** 布偶猫头：大圆头 + 蓬松腮毛 + 重点色面罩 + 白色倒 V + 大蓝眼 */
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
    shape: { dy: 0.16, legLen: 0.2, legR: [0.08, 0.095], torsoR: 0.34, torsoScale: [1.08, 1.06, 1.0], tailZ: 0.33, flameZ: 0.45 },
    colors: (skin) => ({ belly: skin.point, paw: skin.point, hand: skin.point }),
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

  // —— 小熊猫：红棕色，白脸颊白耳缘，深色四肢，红白相间的粗环纹尾巴 ——
  redpanda: {
    shape: { torsoScale: [1.04, 1.16, 0.95], tailZ: 0.31 },
    colors: (skin) => ({ belly: skin.point, leg: skin.point, paw: skin.point, arm: skin.point, hand: skin.point }),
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
    shape: { dy: 0.06, legLen: 0.3, torsoR: 0.32, torsoScale: [1.02, 1.12, 0.95] },
    colors: (skin) => ({ belly: FUR_WHITE, paw: skin.body, hand: skin.body }),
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

  // —— 仓鼠：金黄 + 白肚皮，圆滚滚，小圆耳，鼓腮帮，粉爪子 ——
  hamster: {
    shape: { dy: 0.1, legLen: 0.24, torsoR: 0.36, torsoScale: [1.15, 1.08, 1.08], chestR: 0.26, headLift: 0.02, tailZ: 0.38, flameZ: 0.5, accFit: { s: 1.08, y: 0 } },
    colors: (skin) => ({ belly: skin.point, paw: 0xf8bbd0, hand: 0xf8bbd0 }),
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

  // —— 小狐狸：橙色，白嘴尖白胸，黑耳尖黑爪，大蓬尾 + 白尾尖 ——
  fox: {
    shape: { torsoR: 0.32, tailZ: 0.3, accFit: { s: 1, y: 0.035 } }, // 狐狸头矮一点，护目镜上移避免压住眼睛
    colors: (skin) => ({ belly: 0xfffaf2, leg: skin.point, paw: skin.point, hand: skin.point }),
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

  // —— 香菇仔：原创吉祥物。大香菇伞盖头 + 米白圆脸 + 菌柄身体，没有尾巴 ——
  mushroom: {
    shape: { dy: 0.08, legLen: 0.26, armX: 0.27, scarfR: 0.25, headLift: 0.02, tailZ: 0.28 },
    colors: (skin) => ({ leg: skin.body, paw: 0x6d4c41, arm: skin.body, hand: skin.body }),
    /** 菌柄身体：上细下粗的米白圆柱 */
    torso(lean, ctx) {
      const { G, C, torsoY } = ctx;
      lean.add(mk(G('Cylinder', 0.22, 0.28, 0.62, 10), flatMat(C.body), [0, torsoY - 0.02, 0.02]));
    },
    /** 香菇头：米白圆脸（豆豆眼、腮红、微笑）+ 深棕伞盖（菌褶、圆边、浅色斑点） */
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
 * 创建滑雪角色（带双板、雪杖、围巾和配饰）
 * 根据 skin.species 选择物种（缺省为暹罗猫）。角色的“前方”是局部 -z 方向，脚底在 y=0。
 * 节点结构：root ├─ lean（腿、身体、手臂、头、尾巴、围巾、火箭）
 *                ├─ skis（左右雪板，不随 lean 侧倾，避免转弯时雪板插进雪里）
 *                ├─ shield、magnetRing
 * @param {object} skin 角色外观（config.CAT_SKINS 的一项）
 * @param {object} skiSkin 雪板外观（config.SKI_SKINS 的一项）
 * @returns {{root:THREE.Group, lean:THREE.Group, parts:object}}
 */
export function createCat(skin, skiSkin) {
  const spec = SPECIES[skin.species] || SPECIES.siamese;
  const root = new THREE.Group(); // 根节点：位置 + 朝向
  const lean = new THREE.Group(); // 倾斜节点：转弯时侧身、踉跄时摇晃
  const skis = new THREE.Group(); // 雪板节点：与 lean 平级，始终贴地
  root.add(lean, skis);

  // —— 构建上下文：体型、配色、几何体缓存 ——
  const sh = { ...BASE_SHAPE, ...(spec.shape || {}) };
  const C = {
    body: skin.body, // 主毛色
    point: skin.point, // 第二配色（重点色/斑纹色）
    belly: 0xfff8ec, // 胸口浅色
    leg: skin.body, // 腿
    paw: skin.point, // 脚爪
    arm: skin.body, // 手臂
    hand: skin.point, // 手爪
    ...(spec.colors ? spec.colors(skin) : {}),
  };
  const { G, S } = makeGeoKit();
  const torsoY = 0.66 - sh.dy; // 躯干中心高度
  // 躯干椭球在“躯干中心以上 h 处”的水平半径，用来自动算手臂挂点和围巾大小
  const rxAt = (h) => sh.torsoR * sh.torsoScale[0] * Math.sqrt(Math.max(0, 1 - (h / (sh.torsoR * sh.torsoScale[1])) ** 2));
  if (sh.armX == null) sh.armX = rxAt(0.2) + 0.017;
  if (sh.scarfR == null) sh.scarfR = rxAt(0.27);
  const ctx = { skin, sh, C, G, S, torsoY };

  // —— 雪板（挂在 skis 下，固定器位置 x=±0.17） ——
  const skiL = createSki(skiSkin);
  const skiR = createSki(skiSkin);
  skiL.position.x = -0.17;
  skiR.position.x = 0.17;
  skis.add(skiL, skiR);

  // —— 腿 + 脚爪（仍在 lean 里） ——
  const legY = 0.09 + sh.legLen / 2; // 腿的中心高度：底部固定在 0.09
  const legGeo = G('Cylinder', sh.legR[0], sh.legR[1], sh.legLen, 7);
  [-0.17, 0.17].forEach((x) => {
    lean.add(mk(legGeo, flatMat(C.leg), [x, legY, 0.02]));
    lean.add(mk(S(0.1, 8, 6), flatMat(C.paw), [x, 0.1, -0.04], [1, 0.7, 1.4]));
    // 山猫纹皮肤：腿上一道深色环纹
    if (skin.stripes) lean.add(mk(G('Cylinder', 0.082, 0.082, 0.05, 7), flatMat(C.point), [x, legY + 0.05, 0.02]));
  });

  // —— 躯干 ——
  if (spec.torso) {
    spec.torso(lean, ctx);
  } else {
    lean.add(mk(S(sh.torsoR, 12, 9), flatMat(C.body), [0, torsoY, 0.02], sh.torsoScale));
    // 胸口浅色块：贴在躯干正面（躯干越厚越往前放）
    const chestZ = 0.02 - sh.torsoR * sh.torsoScale[2] + 0.1036;
    lean.add(mk(S(sh.chestR, 10, 8), flatMat(C.belly), [0, torsoY + 0.02, chestZ], sh.chestScale));
  }
  if (spec.decorate) spec.decorate(lean, ctx);

  // —— 手臂 + 雪杖 ——
  const armGeo = G('Cylinder', 0.06, 0.07, 0.36, 6);
  const arms = [];
  [-1, 1].forEach((side) => {
    const arm = new THREE.Group();
    arm.position.set(side * sh.armX, 0.86 - sh.dy, -0.02);
    arm.add(mk(armGeo, flatMat(C.arm), [0, -0.15, 0]));
    arm.add(mk(S(0.075, 7, 5), flatMat(C.hand), [0, -0.33, 0])); // 手爪
    // 雪杖：细长灰色圆柱 + 底部小圆盘
    const pole = new THREE.Group();
    pole.position.set(0, -0.33, 0);
    pole.add(mk(G('Cylinder', 0.015, 0.015, 1.0, 5), flatMat(0x90a4ae), [0, -0.42, 0]));
    pole.add(mk(G('Cylinder', 0.06, 0.06, 0.015, 8), flatMat(0x37474f), [0, -0.82, 0]));
    pole.rotation.x = -0.8; // 杖尖朝后
    arm.add(pole);
    arm.rotation.z = side * 0.55;
    arm.rotation.x = 0.3; // 手臂略微前伸
    lean.add(arm);
    arms.push(arm);
  });

  // —— 头部（物种决定） ——
  const head = new THREE.Group();
  head.position.set(0, 1.13 - sh.dy + sh.headLift, -0.02);
  lean.add(head);
  spec.head(head, ctx);

  // —— 尾巴（没有尾巴的物种返回空 Group + 空数组） ——
  const tail = new THREE.Group();
  tail.position.set(0, 0.45 - sh.dy, sh.tailZ);
  lean.add(tail);
  const tailSegs = spec.tail ? spec.tail(tail, ctx) : [];

  // —— 围巾 ——
  const scarfMat = flatMat(skin.scarf);
  const scarf = mk(G('Torus', sh.scarfR, 0.065, 6, 12), scarfMat, [0, 0.93 - sh.dy, 0]);
  scarf.rotation.x = PI / 2;
  lean.add(scarf);
  const scarfTail = new THREE.Group();
  scarfTail.position.set(0.1, 0.92 - sh.dy, sh.scarfR - 0.03);
  scarfTail.add(mk(G('Box', 0.12, 0.03, 0.4), scarfMat, [0, 0, 0.2]));
  lean.add(scarfTail);

  // —— 配饰 ——
  addAccessory(head, skin, sh.accFit);

  // —— 道具特效：火箭火焰 + 护盾泡泡 + 磁铁光环 ——
  const flame = new THREE.Group();
  flame.position.set(0, 0.65 - sh.dy, sh.flameZ);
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
    [0, 0.7, 0]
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

  return { root, lean, parts: { head, tail, tailSegs, arms, scarfTail, flame, flameCore, flameOuter, shield, magnetRing, skiL, skiR, skis } };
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
 * 树的部件：默认是松树（树干 + 三层树冠 + 积雪）；
 * 章节主题可以换树冠颜色（樱花、竹林、秋叶…），或者整个换成大蘑菇（香菇仔之巅）
 * @param {boolean|object} theme 夜间布尔值，或章节配置（config.CHAPTERS 的一项）
 */
export function treeParts(theme) {
  const th = themeOf(theme);
  if (th.tree === 'mushroom') return mushroomTreeParts();
  const green = th.leaf ? th.leaf[0] : th.night ? 0x1f5f4a : 0x2e8b57;
  const green2 = th.leaf ? th.leaf[1] : th.night ? 0x2a7058 : 0x3aa66a;
  return [
    { geo: new THREE.CylinderGeometry(0.18, 0.24, 1.2, 6), mat: flatMat(0x8d5a3b), matrix: T(0, 0.6, 0) },
    { geo: new THREE.ConeGeometry(1.25, 1.7, 7), mat: flatMat(green), matrix: T(0, 1.7, 0) },
    { geo: new THREE.ConeGeometry(1.0, 1.5, 7), mat: flatMat(green2), matrix: T(0, 2.6, 0) },
    { geo: new THREE.ConeGeometry(0.72, 1.3, 7), mat: flatMat(green), matrix: T(0, 3.4, 0) },
    { geo: new THREE.ConeGeometry(0.34, 0.5, 7), mat: flatMat(0xffffff), matrix: T(0, 3.85, 0) },
  ];
}

/** 大蘑菇（代替松树）：米白菌柄 + 紫红伞盖 + 白色斑点 + 盖顶积雪 */
function mushroomTreeParts() {
  const cap = new THREE.SphereGeometry(1.45, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2);
  const spot = new THREE.SphereGeometry(0.2, 6, 4);
  const parts = [
    { geo: new THREE.CylinderGeometry(0.36, 0.5, 2.3, 8), mat: flatMat(0xfff3e0), matrix: T(0, 1.15, 0) },
    { geo: new THREE.CylinderGeometry(1.38, 1.1, 0.22, 10), mat: flatMat(0xf3dfc8), matrix: T(0, 2.25, 0) },
    { geo: cap, mat: flatMat(0xb0418f), matrix: T(0, 2.3, 0, 1, 0.72, 1) },
    { geo: new THREE.SphereGeometry(0.55, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), mat: flatMat(0xffffff), matrix: T(0, 3.25, 0, 1, 0.45, 1) },
  ];
  // 伞盖上的白色斑点：围成一圈，稍微嵌进伞盖表面
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    parts.push({ geo: spot, mat: flatMat(0xffffff), matrix: T(Math.cos(a) * 0.95, 2.95, Math.sin(a) * 0.95, 1, 0.5, 1) });
  }
  return parts;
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
 * 远山的部件：山体 + 雪顶
 * 注意：雪顶圆锥要比山体同高度处略“胖”一点。如果两个圆锥斜率完全相同，
 * 表面会重合在一起，GPU 分不清谁在前面，远处的雪山就会一闪一闪（z-fighting）。
 * @param {boolean|object} theme 章节主题（mtn 字段可以换山的颜色）
 */
export function mountainParts(theme) {
  const th = themeOf(theme);
  const body = th.mtn ? th.mtn[0] : th.night ? 0x34405e : 0x9c7a62;
  const cap = th.mtn ? th.mtn[1] : th.night ? 0xb8c6e0 : 0xffffff;
  return [
    { geo: new THREE.ConeGeometry(1, 1, 6), mat: flatMat(body), matrix: T(0, 0.5, 0) },
    // 雪顶：底半径 0.5、高 0.45，底部在 y=0.57（山体此处半径只有 0.43），整体包在山体外面
    { geo: new THREE.ConeGeometry(0.5, 0.45, 6), mat: flatMat(cap), matrix: T(0, 0.795, 0) },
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
 *   木头 → 绑绳 → 铁箍（加石头底座）→ 竞速（红白条纹）→ 黄金（发光宝珠）→ 彩虹传说（旋转宝石）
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
      const rings = tier.min >= 6 && tier.min < 8 ? [0.3, 0.55, 0.8, 1.05] : [0.4, 0.95];
      rings.forEach((y) => g.add(mk(new THREE.CylinderGeometry(0.135 * thick, 0.135 * thick, 0.09, 8), flatMat(tier.band), [x, y, 0])));
    }
    // 桩顶：普通款是圆帽，黄金及以上是发光宝珠/宝石
    if (tier.min >= 10) {
      const gem = mk(new THREE.OctahedronGeometry(0.22, 0), capMat, [x, 1.5, 0]);
      gem.name = 'slingGem'; // game.js 会让它旋转
      g.add(gem);
      g.add(mk(new THREE.CylinderGeometry(0.17, 0.17, 0.08, 8), flatMat(tier.band), [x, 1.32, 0]));
    } else if (tier.min >= 8) {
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
  const c = document.createElement('canvas');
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
 * 创建终点拱门
 * @param {number} width 赛道宽度
 */
export function createFinishGate(width) {
  const g = new THREE.Group();
  const half = width / 2 + 0.6;
  const postMat = flatMat(0x1e88e5);
  [-1, 1].forEach((s) => {
    g.add(mk(new THREE.CylinderGeometry(0.28, 0.32, 5.2, 8), postMat, [s * half, 2.6, 0]));
    g.add(mk(new THREE.SphereGeometry(0.42, 8, 6), flatMat(0xffc107), [s * half, 5.3, 0]));
  });
  // 横幅：正反两面都贴“终点”字样
  const tex = textTexture('终点 FINISH', 512, 96, '#ffffff', '#ff7043');
  const banner = new THREE.Mesh(new THREE.BoxGeometry(half * 2, 1.2, 0.15), [
    flatMat(0x1e88e5), flatMat(0x1e88e5), flatMat(0x1e88e5), flatMat(0x1e88e5),
    new THREE.MeshBasicMaterial({ map: tex }), new THREE.MeshBasicMaterial({ map: tex }),
  ]);
  banner.position.set(0, 4.5, 0);
  g.add(banner);
  // 地上的黑白格终点线
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 32;
  const cg = c.getContext('2d');
  for (let x = 0; x < 16; x++) for (let y = 0; y < 2; y++) {
    cg.fillStyle = (x + y) % 2 ? '#222' : '#fff';
    cg.fillRect(x * 16, y * 16, 16, 16);
  }
  const lineTex = new THREE.CanvasTexture(c);
  lineTex.colorSpace = THREE.SRGBColorSpace;
  const line = new THREE.Mesh(new THREE.PlaneGeometry(width, 1.2), new THREE.MeshBasicMaterial({ map: lineTex }));
  line.rotation.x = -Math.PI / 2;
  line.position.y = 0.04;
  g.add(line);
  return g;
}

/** 加速带贴图（黄色箭头） */
export function boostTexture() {
  const c = document.createElement('canvas');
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

/** 圆形柔光贴图（雪花粒子、影子用） */
export function softDotTexture(inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)') {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, inner);
  grd.addColorStop(1, outer);
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
