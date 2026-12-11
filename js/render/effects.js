// =============================================================
// effects.js —— 视觉特效：粒子（雪花飞溅/金币闪光）、飘雪、雪板划痕
// =============================================================
import * as THREE from '../../vendor/three.module.min.js';
import { softDotTexture } from './models.js';

/**
 * 通用粒子系统：一个 Points 对象，最多 max 个粒子，CPU 更新
 * 每个粒子有：位置、速度、颜色、大小、寿命
 */
export class Particles {
  /** @param {number} max 最大粒子数 */
  constructor(max = 500) {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.life = new Float32Array(max); // 剩余寿命
    this.maxLife = new Float32Array(max);
    this.grav = new Float32Array(max); // 每个粒子受重力的程度
    this.cursor = 0;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('pcolor', new THREE.BufferAttribute(this.col, 3));
    geo.setAttribute('psize', new THREE.BufferAttribute(this.size, 1));
    geo.setAttribute('palpha', new THREE.BufferAttribute(this.alpha, 1));
    // 自定义着色器：支持每个粒子独立的颜色、大小、透明度
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uScale: { value: 300 } },
      vertexShader: `
        attribute vec3 pcolor; attribute float psize; attribute float palpha;
        varying vec3 vColor; varying float vAlpha; uniform float uScale;
        void main() {
          vColor = pcolor; vAlpha = palpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = psize * uScale / max(0.1, -mv.z);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        varying vec3 vColor; varying float vAlpha;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          if (d > 0.5) discard;
          gl_FragColor = vec4(vColor, vAlpha * smoothstep(0.5, 0.15, d));
        }`,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
  }

  /**
   * 发射一批粒子
   * @param {THREE.Vector3} p 发射位置
   * @param {object} o { n 数量, color 颜色, speed 速度, up 向上分量, size 大小, life 寿命, grav 重力系数, dir 偏向速度 }
   */
  emit(p, o = {}) {
    const n = o.n || 10;
    const c = new THREE.Color(o.color ?? 0xffffff);
    const sp = o.speed ?? 3;
    for (let k = 0; k < n; k++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % this.max;
      this.pos[i * 3] = p.x + (Math.random() - 0.5) * (o.spread || 0.3);
      this.pos[i * 3 + 1] = p.y + Math.random() * 0.2;
      this.pos[i * 3 + 2] = p.z + (Math.random() - 0.5) * (o.spread || 0.3);
      this.vel[i * 3] = (Math.random() - 0.5) * sp + (o.dir ? o.dir.x : 0);
      this.vel[i * 3 + 1] = Math.random() * (o.up ?? 3);
      this.vel[i * 3 + 2] = (Math.random() - 0.5) * sp + (o.dir ? o.dir.z : 0);
      this.col[i * 3] = c.r;
      this.col[i * 3 + 1] = c.g;
      this.col[i * 3 + 2] = c.b;
      this.size[i] = (o.size || 0.25) * (0.6 + Math.random() * 0.8);
      this.maxLife[i] = this.life[i] = (o.life || 0.8) * (0.6 + Math.random() * 0.6);
      this.grav[i] = o.grav ?? 1;
      this.alpha[i] = 1;
    }
  }

  /**
   * 推进粒子
   * @param {number} dt 帧间隔
   */
  update(dt) {
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) {
        this.alpha[i] = 0;
        continue;
      }
      this.life[i] -= dt;
      this.vel[i * 3 + 1] -= 9.8 * this.grav[i] * dt;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      this.alpha[i] = Math.max(0, this.life[i] / this.maxLife[i]);
    }
    const a = this.points.geometry.attributes;
    a.position.needsUpdate = a.palpha.needsUpdate = a.pcolor.needsUpdate = a.psize.needsUpdate = true;
  }

  /** 清空所有粒子 */
  clear() {
    this.life.fill(0);
    this.alpha.fill(0);
  }
}

/**
 * 飘雪：围绕相机的一团雪花，不断下落并循环
 */
export class Snowfall {
  /** @param {number} count 雪花数量 */
  constructor(count = 600) {
    this.count = count;
    this.box = 40; // 雪花分布范围（立方体边长）
    this.pos = new Float32Array(count * 3);
    for (let i = 0; i < count * 3; i++) this.pos[i] = (Math.random() - 0.5) * this.box;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.mat = new THREE.PointsMaterial({
      size: 0.22, map: softDotTexture(), transparent: true, depthWrite: false, color: 0xffffff, opacity: 0.9,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.active = 0.3; // 当前显示比例（0~1），白天少量，夜间暴风雪更多
    this.wind = 0;
  }

  /**
   * 更新雪花位置（跟随相机）
   * @param {THREE.Camera} cam 相机
   * @param {number} dt 帧间隔
   */
  update(cam, dt) {
    const B = this.box;
    this.points.position.copy(cam.position);
    const n = Math.floor(this.count * this.active);
    this.points.geometry.setDrawRange(0, n);
    for (let i = 0; i < n; i++) {
      const k = i * 3;
      this.pos[k] += (this.wind + Math.sin(i + performance.now() * 0.001) * 0.4) * dt;
      this.pos[k + 1] -= (1.5 + (i % 5) * 0.4) * dt;
      // 超出范围就从另一侧绕回来
      for (let a = 0; a < 3; a++) {
        if (this.pos[k + a] < -B / 2) this.pos[k + a] += B;
        else if (this.pos[k + a] > B / 2) this.pos[k + a] -= B;
      }
    }
    this.points.geometry.attributes.position.needsUpdate = true;
  }
}

/**
 * 雪板在雪地上留下的两道划痕
 */
export class SkiTrail {
  /** @param {number} max 每道划痕最多保留的点数 */
  constructor(max = 220) {
    this.max = max;
    this.n = 0; // 当前点数
    // 每个采样点 4 个顶点：左板左右边 + 右板左右边
    this.posArr = new Float32Array(max * 4 * 3);
    const idx = [];
    for (let i = 0; i < max - 1; i++) {
      for (const ski of [0, 2]) {
        const a = i * 4 + ski, b = a + 1, c = a + 4, d = a + 5;
        idx.push(a, c, b, b, c, d);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.posArr, 3));
    geo.setIndex(idx);
    this.mesh = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({ color: 0xa9c9e8, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide })
    );
    this.mesh.frustumCulled = false;
    this.last = new THREE.Vector3(1e9, 0, 0);
  }

  /** 清空划痕 */
  reset() {
    this.n = 0;
    this.last.set(1e9, 0, 0);
    this.mesh.geometry.setDrawRange(0, 0);
  }

  /**
   * 添加一个采样点
   * @param {THREE.Vector3} center 猫脚下的位置（地面）
   * @param {number} yaw 猫的世界朝向（用于计算左右方向）
   */
  push(center, yaw) {
    if (center.distanceToSquared(this.last) < 0.16) return; // 移动太少不记录
    this.last.copy(center);
    // 数组满了就整体前移一个点
    if (this.n >= this.max) {
      this.posArr.copyWithin(0, 12);
      this.n = this.max - 1;
    }
    const rx = Math.cos(yaw), rz = -Math.sin(yaw); // 猫的右方向
    const k = this.n * 12;
    const offs = [-0.21, -0.14, 0.14, 0.21];
    offs.forEach((o, j) => {
      this.posArr[k + j * 3] = center.x + rx * o;
      this.posArr[k + j * 3 + 1] = center.y + 0.04;
      this.posArr[k + j * 3 + 2] = center.z + rz * o;
    });
    this.n++;
    this.mesh.geometry.attributes.position.needsUpdate = true;
    this.mesh.geometry.setDrawRange(0, Math.max(0, (this.n - 1) * 12));
  }
}
