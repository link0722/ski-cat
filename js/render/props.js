// =============================================================
// props.js —— 路段类型用到的低多边形小模型
// 草丛、发光冰晶、洞顶冰锥、挡路冰锥、冰塔、芦苇：都由基础几何体拼出来，不依赖外部美术素材。
// 每个函数返回 InstancedSet 要的部件表 [{ geo, mat, matrix? }]，由 World 持有并统一回收。
// =============================================================
import * as THREE from '../../vendor/three.module.min.js';
import { flatMat, mergeGeos } from './models.js';

/** 平移 + 缩放矩阵 */
const T = (x, y, z, sx = 1, sy = 1, sz = 1) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(sx, sy, sz));
/** 绕 axis 转 angle 的矩阵（在 T 给出的位置 / 缩放之后应用） */
function R(x, y, z, sx, sy, sz, rx, rz) {
  const m = new THREE.Matrix4();
  m.compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, 0, rz)), new THREE.Vector3(sx, sy, sz));
  return m;
}

/**
 * 草丛：四五根细长的锥形草叶向外张开。frosty = 草上挂了冻雨（冻雨草坡）
 * @param {boolean} frosty
 */
export function grassParts(frosty) {
  const blades = [];
  const layout = [[0, 0, 0, 0, 0], [0.13, 0.02, 0.05, 0.5, -0.5], [-0.11, 0.01, -0.07, -0.45, 0.35], [0.03, -0.01, -0.13, 0.25, 0.7], [-0.06, 0.02, 0.12, -0.3, -0.6]];
  layout.forEach(([x, y, z, rx, rz], index) => {
    blades.push({ geo: new THREE.ConeGeometry(0.055, 0.95 + (index % 3) * 0.18, 4), matrix: R(x, y + 0.45, z, 1, 1, 1, rx, rz) });
  });
  const parts = [{ geo: mergeGeos(blades), mat: flatMat(frosty ? 0xc9d9b4 : 0xa9a85c) }];
  if (frosty) {
    // 冻雨在草尖上结的小冰珠
    const beads = [];
    layout.forEach(([x, , z], index) => beads.push({ geo: new THREE.IcosahedronGeometry(0.06, 0), matrix: T(x * 1.5, 0.9 + (index % 3) * 0.18, z * 1.5) }));
    parts.push({ geo: mergeGeos(beads), mat: flatMat(0xe4fbff, { emissive: 0xe4fbff, emissiveIntensity: 0.5 }) });
  }
  return parts;
}

/** 芦苇（冰湖边）：三根细高的枯茎顶着褐色穗子 */
export function reedParts() {
  const stems = [0, 0.16, -0.14].map((x, index) => ({
    geo: new THREE.CylinderGeometry(0.018, 0.03, 1.3 + index * 0.25, 4),
    matrix: R(x, (1.3 + index * 0.25) / 2, x * 0.6, 1, 1, 1, 0, x * 0.8),
  }));
  const tips = [0, 0.3, -0.3].map((x, index) => ({ geo: new THREE.CylinderGeometry(0.045, 0.045, 0.3, 5), matrix: T(x * 1.9, 1.36 + index * 0.25, x * 0.72) }));
  return [
    { geo: mergeGeos(stems), mat: flatMat(0x9c8a55) },
    { geo: mergeGeos(tips), mat: flatMat(0x6d4c2f) },
  ];
}

/** 发光的冰晶（冰隧道两壁、冰塔林）：自己发光，洞里也看得见 */
export function crystalParts(color = 0x9df1ff) {
  const geo = new THREE.OctahedronGeometry(0.42, 0);
  geo.scale(1, 2.1, 1);
  return [
    { geo, mat: flatMat(color, { emissive: color, emissiveIntensity: 0.85 }) },
    { geo: new THREE.OctahedronGeometry(0.24, 0), mat: flatMat(0xffffff, { emissive: 0xffffff, emissiveIntensity: 0.6 }), matrix: T(0.3, -0.1, 0.18, 1, 1.6, 1) },
  ];
}

/** 洞顶垂下来的冰锥：三根长短不一、尖朝下（原点在三根冰锥的根部挂着的地方） */
export function icicleParts() {
  const down = new THREE.Matrix4().makeRotationX(Math.PI);
  const spikes = [[0, 0, 1.1, 0.13], [0.22, 0.08, 0.7, 0.09], [-0.2, -0.06, 0.9, 0.1]].map(([x, z, len, r]) => ({
    geo: new THREE.ConeGeometry(r, len, 5),
    matrix: T(x, -len / 2, z).multiply(down),
  }));
  return [{ geo: mergeGeos(spikes), mat: flatMat(0xdcf6ff, { transparent: true, opacity: 0.92 }) }];
}

/** 挡路的冰锥（冰隧道障碍）：两三根从地面立起来的冰刺 */
export function iceSpikeParts() {
  const spikes = [
    { geo: new THREE.ConeGeometry(0.42, 3.3, 5), matrix: T(0, 1.65, 0) },
    { geo: new THREE.ConeGeometry(0.26, 1.9, 5), matrix: R(0.42, 0.95, 0.12, 1, 1, 1, 0.12, -0.22) },
    { geo: new THREE.ConeGeometry(0.2, 1.3, 5), matrix: R(-0.36, 0.65, -0.1, 1, 1, 1, -0.1, 0.3) },
  ];
  return [
    { geo: mergeGeos(spikes), mat: flatMat(0xcfefff) },
    { geo: new THREE.CylinderGeometry(0.8, 0.95, 0.25, 7), mat: flatMat(0xeafbff), matrix: T(0, 0.12, 0) },
  ];
}

/** 冰塔（冰塔林的路边和路上）：歪斜叠起的冰块 */
export function seracParts() {
  const blocks = mergeGeos([
    { geo: new THREE.BoxGeometry(1.7, 1.5, 1.4), matrix: R(0, 0.75, 0, 1, 1, 1, 0.04, 0.1) },
    { geo: new THREE.BoxGeometry(1.25, 1.2, 1.05), matrix: R(0.14, 1.78, -0.1, 1, 1, 1, -0.08, -0.22) },
    { geo: new THREE.BoxGeometry(0.8, 0.7, 0.75), matrix: R(-0.1, 2.62, 0.06, 1, 1, 1, 0.12, 0.3) },
  ]);
  return [{ geo: blocks, mat: flatMat(0xbfeaff, { emissive: 0x2f6f90, emissiveIntensity: 0.22 }) }];
}

/** 峡谷岩壁用的大石头：和路上普通的石头是同一个模型，只是按主题色重新上色 */
export function wideRockParts(color) {
  const geo = mergeGeos([
    { geo: new THREE.DodecahedronGeometry(1, 0), matrix: T(0, 0.75, 0, 1.25, 1.1, 1) },
    { geo: new THREE.DodecahedronGeometry(0.62, 0), matrix: T(0.9, 0.42, 0.3, 1.25, 0.9, 0.8) },
    { geo: new THREE.DodecahedronGeometry(0.5, 0), matrix: T(-0.7, 0.34, -0.4, 1, 0.85, 1.1) },
  ]);
  const cap = mergeGeos([
    { geo: new THREE.DodecahedronGeometry(0.55, 0), matrix: T(0, 1.45, 0, 1.25, 0.5, 1) },
    { geo: new THREE.DodecahedronGeometry(0.3, 0), matrix: T(0.9, 0.95, 0.3, 1, 0.5, 1) },
  ]);
  return [
    { geo, mat: flatMat(color) },
    { geo: cap, mat: flatMat(0xffffff) },
  ];
}

/** 雪道边的警示杆（峡谷、U 形弯外侧）：红白相间的细杆顶一个小球 */
export function poleParts(color = 0xff5252) {
  return [
    { geo: new THREE.CylinderGeometry(0.05, 0.06, 1.7, 5), mat: flatMat(0xffffff), matrix: T(0, 0.85, 0) },
    { geo: new THREE.CylinderGeometry(0.055, 0.055, 0.36, 5), mat: flatMat(color), matrix: T(0, 0.95, 0) },
    { geo: new THREE.SphereGeometry(0.085, 6, 5), mat: flatMat(color), matrix: T(0, 1.74, 0) },
  ];
}
