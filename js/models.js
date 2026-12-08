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

/**
 * 创建暹罗猫（带双板、雪杖、围巾和配饰）
 * 猫的“前方”是局部 -z 方向。
 * @param {object} skin 猫咪皮肤（config.CAT_SKINS 的一项）
 * @param {object} skiSkin 雪板外观（config.SKI_SKINS 的一项）
 * @returns {{root:THREE.Group, lean:THREE.Group, parts:object}}
 */
export function createCat(skin, skiSkin) {
  const root = new THREE.Group(); // 根节点：位置 + 朝向
  const lean = new THREE.Group(); // 倾斜节点：转弯时侧身、踉跄时摇晃
  root.add(lean);
  const body = flatMat(skin.body);
  const point = flatMat(skin.point);
  const S = (r, w = 10, h = 8) => new THREE.SphereGeometry(r, w, h);

  // —— 雪板 ——
  const skiL = createSki(skiSkin);
  const skiR = createSki(skiSkin);
  skiL.position.x = -0.17;
  skiR.position.x = 0.17;
  lean.add(skiL, skiR);

  // —— 腿：奶油色腿 + 深色爪子（暹罗猫重点色） ——
  const legGeo = new THREE.CylinderGeometry(0.075, 0.09, 0.36, 7);
  [-0.17, 0.17].forEach((x) => {
    lean.add(mk(legGeo, body, [x, 0.27, 0.02]));
    lean.add(mk(S(0.1, 8, 6), point, [x, 0.1, -0.04], [1, 0.7, 1.4]));
    if (skin.stripes) lean.add(mk(new THREE.CylinderGeometry(0.082, 0.082, 0.05, 7), point, [x, 0.32, 0.02]));
  });

  // —— 身体 ——
  const torso = mk(S(0.33, 12, 9), body, [0, 0.66, 0.02], [1, 1.18, 0.92]);
  lean.add(torso);
  // 胸口浅色
  lean.add(mk(S(0.22, 10, 8), flatMat(0xfff8ec), [0, 0.68, -0.18], [1, 1.2, 0.6]));

  // —— 手臂 + 雪杖 ——
  const armGeo = new THREE.CylinderGeometry(0.06, 0.07, 0.36, 6);
  const arms = [];
  [-1, 1].forEach((side) => {
    const arm = new THREE.Group();
    arm.position.set(side * 0.3, 0.86, -0.02);
    const a = mk(armGeo, body, [0, -0.15, 0]);
    arm.add(a);
    arm.add(mk(S(0.075, 7, 5), point, [0, -0.33, 0])); // 爪子
    // 雪杖：细长灰色圆柱 + 底部小圆盘
    const pole = new THREE.Group();
    pole.position.set(0, -0.33, 0);
    pole.add(mk(new THREE.CylinderGeometry(0.015, 0.015, 1.0, 5), flatMat(0x90a4ae), [0, -0.42, 0]));
    pole.add(mk(new THREE.CylinderGeometry(0.06, 0.06, 0.015, 8), flatMat(0x37474f), [0, -0.82, 0]));
    pole.rotation.x = -0.8; // 杖尖朝后
    arm.add(pole);
    arm.rotation.z = side * 0.55;
    arm.rotation.x = 0.3; // 手臂略微前伸
    lean.add(arm);
    arms.push(arm);
  });

  // —— 头部 ——
  const head = new THREE.Group();
  head.position.set(0, 1.13, -0.02);
  lean.add(head);
  head.add(mk(S(0.29, 12, 10), body, [0, 0, 0], [1.08, 0.95, 1]));
  // 暹罗猫标志性的深色脸部面罩
  head.add(mk(S(0.2, 10, 8), point, [0, -0.04, -0.17], [1.05, 0.95, 0.62]));
  // 眼睛：蓝色 + 黑色瞳孔 + 白色高光
  [-1, 1].forEach((side) => {
    head.add(mk(S(0.058, 8, 6), flatMat(0x5ec8ff, { emissive: 0x1565c0, emissiveIntensity: 0.25 }), [side * 0.095, 0.04, -0.285]));
    head.add(mk(S(0.032, 6, 5), flatMat(0x0d1b2a), [side * 0.095, 0.04, -0.33]));
    head.add(mk(S(0.012, 5, 4), flatMat(0xffffff, { emissive: 0xffffff }), [side * 0.08, 0.06, -0.345]));
  });
  head.add(mk(S(0.03, 6, 5), flatMat(0xf48fb1), [0, -0.05, -0.335])); // 粉色鼻头
  // 耳朵：深色圆锥，里面一层粉色
  [-1, 1].forEach((side) => {
    const ear = mk(new THREE.ConeGeometry(0.11, 0.22, 5), point, [side * 0.17, 0.26, 0.0]);
    ear.rotation.z = -side * 0.35;
    head.add(ear);
    const inner = mk(new THREE.ConeGeometry(0.06, 0.13, 5), flatMat(0xf8bbd0), [side * 0.16, 0.24, -0.05]);
    inner.rotation.z = -side * 0.35;
    head.add(inner);
  });
  // 胡须：几根细白线
  const whiskerMat = flatMat(0xffffff);
  [-1, 1].forEach((side) => {
    for (let k = 0; k < 2; k++) {
      const w = mk(new THREE.BoxGeometry(0.2, 0.006, 0.006), whiskerMat, [side * 0.2, -0.06 - k * 0.03, -0.27]);
      w.rotation.z = side * (0.12 - k * 0.2);
      w.rotation.y = side * 0.35;
      head.add(w);
    }
  });

  // —— 尾巴：深色，由几节组成，会摆动 ——
  const tail = new THREE.Group();
  tail.position.set(0, 0.45, 0.3);
  lean.add(tail);
  let parent = tail;
  const tailSegs = [];
  for (let k = 0; k < 5; k++) {
    const seg = new THREE.Group();
    seg.position.set(0, k === 0 ? 0 : 0.13, 0);
    const isRing = skin.stripes && k % 2 === 1;
    seg.add(mk(new THREE.CylinderGeometry(0.05, 0.06, 0.15, 6), isRing ? body : point, [0, 0.06, 0]));
    seg.rotation.x = k === 0 ? 0.9 : -0.18;
    parent.add(seg);
    tailSegs.push(seg);
    parent = seg;
  }

  // —— 围巾 ——
  const scarfMat = flatMat(skin.scarf);
  const scarf = mk(new THREE.TorusGeometry(0.23, 0.065, 6, 12), scarfMat, [0, 0.93, 0]);
  scarf.rotation.x = Math.PI / 2;
  lean.add(scarf);
  const scarfTail = new THREE.Group();
  scarfTail.position.set(0.1, 0.92, 0.2);
  scarfTail.add(mk(new THREE.BoxGeometry(0.12, 0.03, 0.4), scarfMat, [0, 0, 0.2]));
  lean.add(scarfTail);

  // —— 配饰 ——
  addAccessory(head, skin);

  // —— 道具特效：火箭火焰 + 护盾泡泡 + 磁铁光环 ——
  const flame = new THREE.Group();
  flame.position.set(0, 0.65, 0.42);
  const flameCore = mk(new THREE.ConeGeometry(0.16, 0.9, 8), new THREE.MeshBasicMaterial({ color: 0xffeb3b }), [0, 0, 0.45]);
  flameCore.rotation.x = Math.PI / 2;
  const flameOuter = mk(new THREE.ConeGeometry(0.24, 1.3, 8), new THREE.MeshBasicMaterial({ color: 0xff6d00, transparent: true, opacity: 0.75 }), [0, 0, 0.62]);
  flameOuter.rotation.x = Math.PI / 2;
  // 火箭筒本体
  const tube = mk(new THREE.CylinderGeometry(0.13, 0.13, 0.5, 10), flatMat(0xd32f2f), [0, 0, -0.05]);
  tube.rotation.x = Math.PI / 2;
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
  magnetRing.rotation.x = Math.PI / 2;
  magnetRing.visible = false;
  root.add(magnetRing);

  return { root, lean, parts: { head, tail, tailSegs, arms, scarfTail, flame, flameCore, flameOuter, shield, magnetRing, skiL, skiR } };
}

/**
 * 给猫头加上皮肤对应的配饰
 * @param {THREE.Group} head 头部节点
 * @param {object} skin 皮肤配置
 */
function addAccessory(head, skin) {
  const hat = flatMat(skin.hat || 0xd32f2f);
  const white = flatMat(0xffffff);
  if (skin.acc === 'beanie') {
    // 毛线帽：半球 + 帽檐 + 绒球
    head.add(mk(new THREE.SphereGeometry(0.3, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), hat, [0, 0.06, 0.02], [1.05, 0.9, 1.05]));
    const brim = mk(new THREE.TorusGeometry(0.29, 0.05, 6, 14), flatMat(0xffffff), [0, 0.08, 0.02]);
    brim.rotation.x = Math.PI / 2;
    head.add(brim);
    head.add(mk(new THREE.SphereGeometry(0.09, 8, 6), white, [0, 0.37, 0.02]));
  } else if (skin.acc === 'goggles') {
    // 护目镜：头带 + 两片橙色镜片（推在额头上）
    const band = mk(new THREE.TorusGeometry(0.29, 0.035, 5, 16), flatMat(0x263238), [0, 0.12, 0]);
    band.rotation.x = Math.PI / 2 - 0.25;
    head.add(band);
    [-1, 1].forEach((side) => {
      const lens = mk(new THREE.CylinderGeometry(0.085, 0.085, 0.05, 10), flatMat(0xff9800, { emissive: 0xff6f00, emissiveIntensity: 0.3 }), [side * 0.1, 0.17, -0.25]);
      lens.rotation.x = Math.PI / 2 - 0.4;
      head.add(lens);
    });
  } else if (skin.acc === 'earmuffs') {
    // 耳罩：两侧毛球 + 头顶弧形带
    [-1, 1].forEach((side) => head.add(mk(new THREE.SphereGeometry(0.11, 8, 6), hat, [side * 0.3, 0.02, 0])));
    const arc = mk(new THREE.TorusGeometry(0.31, 0.025, 5, 14, Math.PI), flatMat(0x37474f), [0, 0.02, 0]);
    head.add(arc);
  } else if (skin.acc === 'santa') {
    // 圣诞帽：红色圆锥 + 白色帽檐 + 白色绒球
    const cone = mk(new THREE.ConeGeometry(0.27, 0.5, 10), flatMat(0xd32f2f), [0.03, 0.38, 0.05]);
    cone.rotation.z = -0.35;
    head.add(cone);
    const brim = mk(new THREE.TorusGeometry(0.26, 0.07, 6, 14), white, [0, 0.16, 0.02]);
    brim.rotation.x = Math.PI / 2;
    head.add(brim);
    head.add(mk(new THREE.SphereGeometry(0.08, 8, 6), white, [0.2, 0.58, 0.05]));
  } else if (skin.acc === 'helmet') {
    // 冠军金色头盔 + 中间条纹
    const gold = flatMat(0xffc107, { emissive: 0xff8f00, emissiveIntensity: 0.25 });
    head.add(mk(new THREE.SphereGeometry(0.32, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), gold, [0, 0.04, 0.02]));
    head.add(mk(new THREE.BoxGeometry(0.07, 0.04, 0.62), flatMat(0xffffff), [0, 0.35, 0.02]));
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
 * 松树的部件：树干 + 三层树冠 + 积雪
 * @param {boolean} night 是否夜间配色
 */
export function treeParts(night) {
  const green = night ? 0x1f5f4a : 0x2e8b57;
  const green2 = night ? 0x2a7058 : 0x3aa66a;
  return [
    { geo: new THREE.CylinderGeometry(0.18, 0.24, 1.2, 6), mat: flatMat(0x8d5a3b), matrix: T(0, 0.6, 0) },
    { geo: new THREE.ConeGeometry(1.25, 1.7, 7), mat: flatMat(green), matrix: T(0, 1.7, 0) },
    { geo: new THREE.ConeGeometry(1.0, 1.5, 7), mat: flatMat(green2), matrix: T(0, 2.6, 0) },
    { geo: new THREE.ConeGeometry(0.72, 1.3, 7), mat: flatMat(green), matrix: T(0, 3.4, 0) },
    { geo: new THREE.ConeGeometry(0.34, 0.5, 7), mat: flatMat(0xffffff), matrix: T(0, 3.85, 0) },
  ];
}

/** 石头的部件：灰蓝色多面体 + 顶部积雪 */
export function rockParts() {
  return [
    { geo: new THREE.DodecahedronGeometry(1, 0), mat: flatMat(0x7d8b99), matrix: T(0, 0.45, 0, 1.1, 0.8, 1) },
    { geo: new THREE.DodecahedronGeometry(0.75, 0), mat: flatMat(0xffffff), matrix: T(0, 0.85, 0, 1.1, 0.45, 1) },
  ];
}

/** 远山的部件：棕色山体 + 雪顶 */
export function mountainParts(night) {
  return [
    { geo: new THREE.ConeGeometry(1, 1, 6), mat: flatMat(night ? 0x34405e : 0x9c7a62), matrix: T(0, 0.5, 0) },
    { geo: new THREE.ConeGeometry(0.42, 0.42, 6), mat: flatMat(night ? 0xb8c6e0 : 0xffffff), matrix: T(0, 0.79, 0) },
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
 * 创建弹弓：两根木桩（绳子另外动态绘制）
 * @param {number} span 两根桩之间的距离
 */
export function createSlingPosts(span) {
  const g = new THREE.Group();
  const wood = flatMat(0xe0a050);
  [-1, 1].forEach((s) => {
    g.add(mk(new THREE.CylinderGeometry(0.11, 0.13, 1.3, 7), wood, [s * span / 2, 0.65, 0]));
    g.add(mk(new THREE.CylinderGeometry(0.15, 0.15, 0.1, 7), flatMat(0xbf7f30), [s * span / 2, 1.3, 0]));
  });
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
