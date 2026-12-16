// =============================================================
// effects.js —— 高性能视觉特效：
//   1. Particles：脏区间追踪 + 零 GC 发射（无活跃粒子时跳过 GPU 上传）
//   2. Snowfall：纯 GPU Vertex Shader 飘雪/樱花花瓣/火山火星/荧光孢子/冰晶，CPU 0 循环 0 上传
//   3. SkiTrail：雪板划痕（支持高速/心流变色）
// =============================================================
import * as THREE from '../../vendor/three.module.min.js';

const _tmpColor = new THREE.Color();

/**
 * 通用粒子系统：一个 Points 对象，最多 max 个粒子，CPU 增量更新 + 脏标记上传
 */
export class Particles {
  /** @param {number} max 最大粒子数 */
  constructor(max = 560) {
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
    this.activeCount = 0;
    this._metaDirty = false;
    const geo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(this.pos, 3);
    const colAttr = new THREE.BufferAttribute(this.col, 3);
    const sizeAttr = new THREE.BufferAttribute(this.size, 1);
    const alphaAttr = new THREE.BufferAttribute(this.alpha, 1);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    alphaAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', posAttr);
    geo.setAttribute('pcolor', colAttr);
    geo.setAttribute('psize', sizeAttr);
    geo.setAttribute('palpha', alphaAttr);
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uScale: { value: 300 } },
      vertexShader: `
        attribute vec3 pcolor; attribute float psize; attribute float palpha;
        varying vec3 vColor; varying float vAlpha; uniform float uScale;
        void main() {
          vColor = pcolor; vAlpha = palpha;
          if (palpha <= 0.001) {
            gl_PointSize = 0.0;
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = psize * uScale / max(0.1, -mv.z);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        varying vec3 vColor; varying float vAlpha;
        void main() {
          if (vAlpha <= 0.001) discard;
          float d = length(gl_PointCoord - 0.5);
          if (d > 0.5) discard;
          gl_FragColor = vec4(vColor, vAlpha * smoothstep(0.5, 0.15, d));
        }`,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.visible = false;
  }

  /**
   * 发射一批粒子（零对象分配）
   * @param {THREE.Vector3} p 发射位置
   * @param {object} o { n, color, speed, up, size, life, grav, dir, spread }
   */
  emit(p, o = {}) {
    const n = o.n || 10;
    _tmpColor.setHex(o.color ?? 0xffffff);
    const sp = o.speed ?? 3;
    const spread = o.spread || 0.3;
    const up = o.up ?? 3;
    const baseSize = o.size || 0.25;
    const baseLife = o.life || 0.8;
    const grav = o.grav ?? 1;
    const dx = o.dir ? o.dir.x : 0;
    const dz = o.dir ? o.dir.z : 0;
    for (let k = 0; k < n; k++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % this.max;
      if (this.life[i] <= 0) this.activeCount++;
      const i3 = i * 3;
      this.pos[i3] = p.x + (Math.random() - 0.5) * spread;
      this.pos[i3 + 1] = p.y + Math.random() * 0.2;
      this.pos[i3 + 2] = p.z + (Math.random() - 0.5) * spread;
      this.vel[i3] = (Math.random() - 0.5) * sp + dx;
      this.vel[i3 + 1] = Math.random() * up;
      this.vel[i3 + 2] = (Math.random() - 0.5) * sp + dz;
      this.col[i3] = _tmpColor.r;
      this.col[i3 + 1] = _tmpColor.g;
      this.col[i3 + 2] = _tmpColor.b;
      this.size[i] = baseSize * (0.6 + Math.random() * 0.8);
      this.maxLife[i] = this.life[i] = baseLife * (0.6 + Math.random() * 0.6);
      this.grav[i] = grav;
      this.alpha[i] = 1;
    }
    this._metaDirty = true;
    this.points.visible = true;
  }

  /**
   * 推进粒子（无活跃粒子时直接跳过遍历与 GPU 上传）
   * @param {number} dt 帧间隔
   */
  update(dt) {
    if (this.activeCount <= 0 && !this._metaDirty) {
      this.points.visible = false;
      return;
    }
    let alive = 0;
    const max = this.max;
    for (let i = 0; i < max; i++) {
      const lf = this.life[i];
      if (lf <= 0) {
        if (this.alpha[i] > 0) this.alpha[i] = 0;
        continue;
      }
      const next = lf - dt;
      this.life[i] = next;
      if (next <= 0) {
        this.alpha[i] = 0;
        continue;
      }
      alive++;
      const i3 = i * 3;
      this.vel[i3 + 1] -= 9.8 * this.grav[i] * dt;
      this.pos[i3] += this.vel[i3] * dt;
      this.pos[i3 + 1] += this.vel[i3 + 1] * dt;
      this.pos[i3 + 2] += this.vel[i3 + 2] * dt;
      this.alpha[i] = next / this.maxLife[i];
    }
    this.activeCount = alive;
    const a = this.points.geometry.attributes;
    a.position.needsUpdate = true;
    a.palpha.needsUpdate = true;
    if (this._metaDirty) {
      a.pcolor.needsUpdate = true;
      a.psize.needsUpdate = true;
      this._metaDirty = false;
    }
    if (alive === 0) this.points.visible = false;
  }

  /** 清空所有粒子 */
  clear() {
    this.life.fill(0);
    this.alpha.fill(0);
    this.activeCount = 0;
    this._metaDirty = false;
    this.points.geometry.attributes.palpha.needsUpdate = true;
    this.points.visible = false;
  }
}

/**
 * 纯 GPU Vertex Shader 环境粒子（飘雪 / 樱花花瓣 / 火山火星 / 荧光孢子 / 冰晶）：
 * 所有粒子运动与盒内环绕均在 GPU 顶点着色器完成，CPU 每帧 0 循环、0 字节上传！
 */
export class Snowfall {
  /** @param {number} count 最大粒子数量 */
  constructor(count = 900) {
    this.count = count;
    this.box = 42;
    const seedPos = new Float32Array(count * 3);
    const seedRnd = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      seedPos[i * 3] = (Math.random() - 0.5) * this.box;
      seedPos[i * 3 + 1] = (Math.random() - 0.5) * this.box;
      seedPos[i * 3 + 2] = (Math.random() - 0.5) * this.box;
      seedRnd[i * 2] = Math.random(); // 速度与相位扰动
      seedRnd[i * 2 + 1] = 0.65 + Math.random() * 0.75; // 尺寸倍率
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(seedPos, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seedRnd, 2));

    this.uniforms = {
      uTime: { value: 0 },
      uBox: { value: this.box },
      uCamPos: { value: new THREE.Vector3() },
      uWind: { value: 0 },
      uFallSpeed: { value: 2.2 }, // 负值=向上飘（火星/孢子）
      uSize: { value: 78 },
      uColor: { value: new THREE.Color(0xffffff) },
      uShape: { value: 0 }, // 0=圆雪花 1=椭圆花瓣 2=发光星尘/火星
    };
    this.mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: `
        attribute vec2 aSeed;
        uniform float uTime;
        uniform float uBox;
        uniform vec3 uCamPos;
        uniform float uWind;
        uniform float uFallSpeed;
        uniform float uSize;
        varying float vRnd;
        varying float vAngle;
        void main() {
          vRnd = aSeed.x;
          float speed = (0.75 + aSeed.x * 0.7);
          float driftX = uWind * uTime * 0.7 + sin(uTime * (1.2 + aSeed.x) + aSeed.x * 31.4) * 1.1;
          float driftY = -uFallSpeed * speed * uTime;
          float driftZ = cos(uTime * (0.9 + aSeed.x) + aSeed.x * 19.7) * 0.7;
          // 相对于相机在 uBox 立方体内无缝环绕，不会因相机高速移动产生滑移
          vec3 worldOffset = position + vec3(driftX, driftY, driftZ) - uCamPos;
          vec3 wrapped = mod(worldOffset + uBox * 0.5, uBox) - uBox * 0.5;
          vec3 finalPos = uCamPos + wrapped;
          vec4 mv = modelViewMatrix * vec4(finalPos, 1.0);
          vAngle = uTime * (1.5 + aSeed.x * 2.0) + aSeed.x * 6.28;
          gl_PointSize = clamp(uSize * aSeed.y / max(1.5, -mv.z), 1.5, 22.0);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uShape;
        varying float vRnd;
        varying float vAngle;
        void main() {
          vec2 uv = gl_PointCoord - 0.5;
          float alpha = 0.0;
          if (uShape > 0.5 && uShape < 1.5) {
            // 旋转樱花花瓣
            float c = cos(vAngle), s = sin(vAngle);
            vec2 r = vec2(uv.x * c - uv.y * s, uv.x * s + uv.y * c);
            r.x *= 1.55;
            float d = length(r);
            if (d > 0.48) discard;
            alpha = smoothstep(0.48, 0.14, d) * 0.92;
          } else if (uShape >= 1.5) {
            // 发光火星 / 孢子 / 冰晶星芒
            float d = length(uv);
            if (d > 0.5) discard;
            float core = smoothstep(0.5, 0.05, d);
            alpha = core * (0.65 + 0.35 * sin(vAngle * 2.5));
          } else {
            // 柔和雪花
            float d = length(uv);
            if (d > 0.5) discard;
            alpha = smoothstep(0.5, 0.12, d) * 0.88;
          }
          gl_FragColor = vec4(uColor, alpha);
        }`,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.active = 0.3;
    this.wind = 0;
    this._t = 0;
  }

  /** 根据章节主题切换环境粒子形态（雪 / 暴雪 / 樱瓣 / 火星 / 孢子 / 冰晶） */
  setTheme(ch) {
    const mode = ch.ambient || 'snow';
    this.uniforms.uColor.value.setHex(ch.ambientColor ?? 0xffffff);
    if (mode === 'petals') {
      this.uniforms.uFallSpeed.value = 1.65;
      this.uniforms.uSize.value = 118;
      this.uniforms.uShape.value = 1;
    } else if (mode === 'embers') {
      this.uniforms.uFallSpeed.value = -2.2; // 火星缓慢向上飘升
      this.uniforms.uSize.value = 92;
      this.uniforms.uShape.value = 2;
    } else if (mode === 'spores') {
      this.uniforms.uFallSpeed.value = -0.75; // 荧光孢子轻盈悬浮上浮
      this.uniforms.uSize.value = 104;
      this.uniforms.uShape.value = 2;
    } else if (mode === 'crystal') {
      this.uniforms.uFallSpeed.value = 1.8;
      this.uniforms.uSize.value = 84;
      this.uniforms.uShape.value = 2;
    } else if (mode === 'blizzard') {
      this.uniforms.uFallSpeed.value = 3.8;
      this.uniforms.uSize.value = 84;
      this.uniforms.uShape.value = 0;
    } else {
      this.uniforms.uFallSpeed.value = 2.2;
      this.uniforms.uSize.value = 78;
      this.uniforms.uShape.value = 0;
    }
  }

  /** 更新 uniform（纯 GPU 驱动，CPU 零遍历） */
  update(cam, dt) {
    this._t += dt;
    this.uniforms.uTime.value = this._t;
    this.uniforms.uCamPos.value.copy(cam.position);
    this.uniforms.uWind.value = this.wind;
    const n = Math.floor(this.count * this.active);
    this.points.geometry.setDrawRange(0, n);
    this.points.visible = n > 0;
  }
}

/**
 * 雪板在雪地上留下的两道划痕（支持心流模式流光变色）
 */
export class SkiTrail {
  /** @param {number} max 每道划痕最多保留的点数 */
  constructor(max = 220) {
    this.max = max;
    this.n = 0;
    this.posArr = new Float32Array(max * 4 * 3);
    const idx = [];
    for (let i = 0; i < max - 1; i++) {
      for (const ski of [0, 2]) {
        const a = i * 4 + ski, b = a + 1, c = a + 4, d = a + 5;
        idx.push(a, c, b, b, c, d);
      }
    }
    const geo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(this.posArr, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', posAttr);
    geo.setIndex(idx);
    this.mat = new THREE.MeshBasicMaterial({ color: 0xa9c9e8, transparent: true, opacity: 0.36, depthWrite: false, side: THREE.DoubleSide });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.last = new THREE.Vector3(1e9, 0, 0);
  }

  /** 根据是否处于心流极速状态切换划痕色调 */
  setFever(on) {
    this.mat.color.setHex(on ? 0xffd54f : 0xa9c9e8);
    this.mat.opacity = on ? 0.62 : 0.36;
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
    if (center.distanceToSquared(this.last) < 0.16) return;
    this.last.copy(center);
    if (this.n >= this.max) {
      this.posArr.copyWithin(0, 12);
      this.n = this.max - 1;
    }
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const k = this.n * 12;
    this.posArr[k] = center.x - rx * 0.21;
    this.posArr[k + 1] = center.y + 0.04;
    this.posArr[k + 2] = center.z - rz * 0.21;
    this.posArr[k + 3] = center.x - rx * 0.14;
    this.posArr[k + 4] = center.y + 0.04;
    this.posArr[k + 5] = center.z - rz * 0.14;
    this.posArr[k + 6] = center.x + rx * 0.14;
    this.posArr[k + 7] = center.y + 0.04;
    this.posArr[k + 8] = center.z + rz * 0.14;
    this.posArr[k + 9] = center.x + rx * 0.21;
    this.posArr[k + 10] = center.y + 0.04;
    this.posArr[k + 11] = center.z + rz * 0.21;
    this.n++;
    this.mesh.geometry.attributes.position.needsUpdate = true;
    this.mesh.geometry.setDrawRange(0, Math.max(0, (this.n - 1) * 12));
  }
}
