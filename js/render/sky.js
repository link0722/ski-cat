// =============================================================
// sky.js —— 多主题程序化天空穹顶与远景奇观（零外部贴图、极低 Draw Call）
// 单个 Shader 穹顶统一渲染：三段渐变天空 + 太阳/弯月光晕 + 闪烁星空 +
// 极光动态飘带 + 糖果彩虹拱 + 火山余晖，再叠加轻量章节远景地标（云海/火山/浮空岛/冰山）。
// =============================================================
import * as THREE from '../../vendor/three.module.min.js';

const SKY_VERT = `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SKY_FRAG = `
uniform vec3 uTop;
uniform vec3 uMid;
uniform vec3 uHorizon;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uTime;
uniform float uNight;
uniform float uAurora;
uniform float uRainbow;
uniform float uVolcano;
varying vec3 vDir;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main() {
  vec3 d = normalize(vDir);
  float h = clamp(d.y, 0.0, 1.0);
  // 三段柔和天空渐变，地平线以下融入雾色，消除远山底部断层
  vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.28, h));
  col = mix(col, uTop, smoothstep(0.22, 0.85, h));
  if (d.y < 0.0) col = mix(uHorizon, uHorizon * 0.82, clamp(-d.y * 3.0, 0.0, 1.0));

  // 太阳或弯月光盘与大气散射光晕
  float sunDot = max(0.0, dot(d, normalize(uSunDir)));
  float glow = pow(sunDot, mix(7.0, 18.0, uNight)) * mix(0.42, 0.25, uNight);
  float disk = smoothstep(mix(0.9965, 0.9978, uNight), mix(0.9985, 0.999, uNight), sunDot);
  col += uSunColor * (glow + disk * 0.95);

  // 夜间闪烁星空
  if (uNight > 0.05 && d.y > 0.06) {
    vec2 sp = d.xz / (d.y + 0.35) * 42.0;
    vec2 cell = floor(sp);
    vec2 f = fract(sp) - 0.5;
    float rnd = hash21(cell);
    if (rnd > 0.91) {
      float twinkle = 0.55 + 0.45 * sin(uTime * (2.0 + rnd * 4.0) + rnd * 40.0);
      float star = smoothstep(0.18, 0.02, length(f)) * twinkle * smoothstep(0.06, 0.26, d.y);
      col += vec3(0.88, 0.94, 1.0) * star * uNight;
    }
  }

  // 极光动态飘带（极光冰原 / 传奇极光）
  if (uAurora > 0.05 && d.y > 0.05) {
    float wave1 = sin(d.x * 5.2 + d.z * 2.1 + uTime * 0.45) * 0.12 + sin(d.x * 11.0 - uTime * 0.7) * 0.04;
    float band1 = exp(-pow((d.y - 0.34 - wave1) * 9.5, 2.0));
    float wave2 = cos(d.x * 4.1 - d.z * 3.2 - uTime * 0.35) * 0.1;
    float band2 = exp(-pow((d.y - 0.46 - wave2) * 11.0, 2.0));
    float curtain = 0.6 + 0.4 * sin(d.x * 22.0 + uTime * 1.1);
    vec3 aurCol = mix(vec3(0.15, 0.95, 0.68), vec3(0.45, 0.52, 1.0), smoothstep(0.25, 0.58, d.y));
    col += aurCol * (band1 * 0.65 + band2 * 0.42) * curtain * uAurora;
  }

  // 糖果雪乡彩虹拱门
  if (uRainbow > 0.05 && d.y > 0.01) {
    float r = length(vec2(d.x * 1.15, d.y - 0.04));
    float arc = smoothstep(0.48, 0.52, r) * (1.0 - smoothstep(0.62, 0.66, r));
    float t = clamp((r - 0.50) / 0.14, 0.0, 1.0);
    vec3 rb = 0.55 + 0.45 * cos(6.28318 * (t * 0.85 + vec3(0.0, 0.33, 0.67)));
    float fade = smoothstep(0.01, 0.12, d.y) * smoothstep(-0.2, 0.4, -d.z);
    col = mix(col, mix(col, rb, 0.45), arc * fade * uRainbow);
  }

  // 火山余晖热浪
  if (uVolcano > 0.05) {
    float ember = exp(-abs(d.y - 0.04) * 7.5) * (0.65 + 0.35 * sin(d.x * 4.0 + uTime * 0.5));
    col += vec3(0.95, 0.32, 0.1) * ember * 0.38 * uVolcano;
  }

  gl_FragColor = vec4(col, 1.0);
}
`;

/** 确定性伪随机 */
function sHash(n) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

export class SkyBackdrop {
  constructor() {
    this.root = new THREE.Group();
    this.domeGeo = new THREE.SphereGeometry(720, 20, 12);
    this.uniforms = {
      uTop: { value: new THREE.Color(0x4ca6e8) },
      uMid: { value: new THREE.Color(0xbfe3f7) },
      uHorizon: { value: new THREE.Color(0xd6eefa) },
      uSunDir: { value: new THREE.Vector3(-0.35, 0.48, -0.8).normalize() },
      uSunColor: { value: new THREE.Color(0xfff7dc) },
      uTime: { value: 0 },
      uNight: { value: 0 },
      uAurora: { value: 0 },
      uRainbow: { value: 0 },
      uVolcano: { value: 0 },
    };
    this.domeMat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.dome = new THREE.Mesh(this.domeGeo, this.domeMat);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -100;
    this.root.add(this.dome);

    // 远景奇观容器（按章节动态切换，每次切换释放旧资源）
    this.decor = new THREE.Group();
    this.root.add(this.decor);
    this.featureKey = '';
    this.drifters = [];
  }

  /** 应用章节主题天空与远景奇观 */
  applyTheme(ch) {
    const u = this.uniforms;
    u.uTop.value.setHex(ch.skyTop ?? ch.sky);
    u.uMid.value.setHex(ch.sky);
    u.uHorizon.value.setHex(ch.skyHorizon ?? ch.fog);
    u.uNight.value = ch.night ? 1 : 0;
    u.uAurora.value = ch.skyFeature === 'aurora' ? 1 : ch.cycle === 4 && ch.night ? 0.65 : 0;
    u.uRainbow.value = ch.skyFeature === 'rainbow' ? 1 : 0;
    u.uVolcano.value = ch.skyFeature === 'volcano' ? 1 : 0;
    u.uSunColor.value.setHex(ch.night ? 0xdbe8ff : (ch.sun ?? 0xfff8e1));
    if (ch.skyFeature === 'sunset' || ch.skyFeature === 'volcano') {
      u.uSunDir.value.set(-0.22, 0.24, -0.94).normalize();
    } else if (ch.night) {
      u.uSunDir.value.set(0.32, 0.56, -0.76).normalize();
    } else {
      u.uSunDir.value.set(-0.34, 0.48, -0.8).normalize();
    }

    const key = `${ch.id}|${ch.skyFeature || 'clouds'}|${ch.night ? 1 : 0}|${ch.skyHorizon ?? ch.fog}`;
    if (key === this.featureKey) return;
    this.featureKey = key;
    this._clearDecor();
    this._buildAlpinePanorama(ch);
    this._buildFeature(ch);
  }

  /**
   * 生成两层 360° 真实感多脊雪山远景环（远层高耸冰峰 + 中层陡峭山脊），
   * 用分形脊线噪声雕刻峰谷，并按海拔与坡向烘焙岩壁阴影、积雪脊线与山脚雾霭，仅 2 次 Draw Call！
   */
  _buildAlpinePanorama(ch) {
    const rockHex = ch.mtn ? ch.mtn[0] : ch.night ? 0x2c3959 : 0x6c829e;
    const snowHex = ch.mtn ? ch.mtn[1] : ch.night ? 0xb8cae8 : 0xf7fbff;
    const fogHex = ch.skyHorizon ?? ch.fog;
    const cRock = new THREE.Color(rockHex);
    const cShadow = cRock.clone().multiplyScalar(ch.night ? 0.65 : 0.72);
    const cSnow = new THREE.Color(snowHex);
    const cFog = new THREE.Color(fogHex);
    const tmp = new THREE.Color();

    /** 构造单圈连续起伏雪山山脉网格 */
    const buildRing = (radius, baseY, peakScale, segs, seed, hazeMix) => {
      // 每圈 4 条等高带：山脚雾底 → 山腰岩壁 → 雪线过渡 → 尖锐峰脊
      const bands = 4;
      const pos = new Float32Array((segs + 1) * bands * 3);
      const col = new Float32Array((segs + 1) * bands * 3);
      const idx = [];
      for (let i = 0; i <= segs; i++) {
        const u = i / segs;
        const ang = u * Math.PI * 2;
        const ca = Math.cos(ang), sa = Math.sin(ang);
        // 多频脊线函数（ridged noise）刻画尖锐雪峰与山坳
        const w1 = 1 - Math.abs(Math.sin(ang * 4 + seed));
        const w2 = 1 - Math.abs(Math.sin(ang * 9 - seed * 1.7));
        const w3 = 1 - Math.abs(Math.sin(ang * 17 + seed * 2.3));
        const w4 = 0.5 + 0.5 * Math.cos(ang * 29 + seed * 0.8);
        const hNorm = Math.pow(w1 * 0.52 + w2 * 0.28 + w3 * 0.14 + w4 * 0.06, 1.35);
        const peakH = (0.25 + hNorm * 0.95) * peakScale;
        // 阳光方向明暗：左侧迎光、右侧背阴，增强真实立体山脊感
        const sunSide = 0.5 + 0.5 * Math.sin(ang * 9 + 0.9 + seed);

        const rSteps = [radius * 0.92, radius * 0.955, radius * 0.985, radius];
        const ySteps = [baseY - 45, baseY + peakH * 0.36, baseY + peakH * 0.7, baseY + peakH];
        for (let b = 0; b < bands; b++) {
          const k = (i * bands + b) * 3;
          const jitter = b === 1 || b === 2 ? (sHash(i * 19 + b * 7 + seed) - 0.5) * 14 : 0;
          pos[k] = ca * (rSteps[b] + jitter);
          pos[k + 1] = ySteps[b];
          pos[k + 2] = sa * (rSteps[b] + jitter);

          if (b === 0) {
            tmp.copy(cFog);
          } else if (b === 1) {
            tmp.copy(cRock).lerp(cShadow, 0.45 * (1 - sunSide)).lerp(cFog, hazeMix + 0.28);
          } else if (b === 2) {
            // 雪线位置随山体高度自然起伏
            const snowAmt = Math.max(0, Math.min(1, (hNorm - 0.22) * 1.35 + sunSide * 0.25));
            tmp.copy(cRock).lerp(cShadow, 0.35 * (1 - sunSide)).lerp(cSnow, snowAmt).lerp(cFog, hazeMix);
          } else {
            // 山顶纯白积雪脊线（迎光面明亮，背光面偏冷蓝）
            tmp.copy(cSnow).lerp(cRock, 0.18 * (1 - sunSide)).lerp(cFog, hazeMix * 0.72);
          }
          col[k] = tmp.r;
          col[k + 1] = tmp.g;
          col[k + 2] = tmp.b;
        }
      }
      for (let i = 0; i < segs; i++) {
        for (let b = 0; b < bands - 1; b++) {
          const a = i * bands + b, c = a + 1, d = (i + 1) * bands + b, e = d + 1;
          idx.push(a, d, c, c, d, e);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      geo.setIndex(idx);
      const mat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false, depthWrite: false });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = -80;
      this.decor.add(mesh);
    };

    // 远景主雪峰群 + 中景叠嶂山脊
    buildRing(590, -24, 155, 72, 1.3, 0.36);
    buildRing(485, -36, 98, 64, 4.1, 0.2);
  }

  _clearDecor() {
    this.drifters.length = 0;
    const geos = new Set();
    const mats = new Set();
    this.decor.traverse((o) => {
      if (o.isInstancedMesh) o.dispose();
      if (o.geometry) geos.add(o.geometry);
      if (o.material) mats.add(o.material);
    });
    for (const g of geos) g.dispose();
    for (const m of mats) m.dispose();
    this.decor.clear();
  }

  /** 构建章节专属远景奇观（仅 1~3 个 Draw Call） */
  _buildFeature(ch) {
    const feat = ch.skyFeature || 'clouds';
    // 1) 高空云海（晴雪 / 樱花 / 糖果 / 落日）
    if (['clouds', 'sakura', 'rainbow', 'sunset'].includes(feat)) {
      const count = 26;
      const geo = new THREE.IcosahedronGeometry(1, 0);
      const col = feat === 'sunset' ? 0xffd2b3 : feat === 'sakura' ? 0xffe4ee : feat === 'rainbow' ? 0xfff3fb : 0xffffff;
      const mat = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: feat === 'sunset' ? 0.72 : 0.82, fog: false, depthWrite: false });
      const im = new THREE.InstancedMesh(geo, mat, count * 3);
      im.frustumCulled = false;
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const p = new THREE.Vector3();
      const s = new THREE.Vector3();
      let idx = 0;
      for (let i = 0; i < count; i++) {
        const ang = (i / count) * Math.PI * 2 + sHash(i * 3) * 0.3;
        const dist = 340 + sHash(i * 7) * 180;
        const cy = 95 + sHash(i * 11) * 115;
        const cx = Math.cos(ang) * dist;
        const cz = Math.sin(ang) * dist;
        const base = 18 + sHash(i * 13) * 20;
        for (let k = -1; k <= 1; k++) {
          const r = k === 0 ? base : base * 0.72;
          p.set(cx + k * base * 0.75, cy + (k === 0 ? 3 : -2), cz + k * base * 0.25);
          s.set(r * 1.45, r * 0.55, r * 0.95);
          m.compose(p, q, s);
          im.setMatrixAt(idx++, m);
        }
      }
      im.instanceMatrix.needsUpdate = true;
      this.decor.add(im);
      this.drifters.push({ obj: im, speed: 0.008 });
    }

    // 2) 冰湖远景冰山尖峰环
    if (feat === 'glacier' || feat === 'aurora') {
      const count = 18;
      const geo = new THREE.ConeGeometry(1, 1, 5);
      const mat = new THREE.MeshBasicMaterial({ color: feat === 'aurora' ? 0x1d4d68 : 0xbde8ff, transparent: true, opacity: 0.65, fog: false, depthWrite: false });
      const im = new THREE.InstancedMesh(geo, mat, count);
      im.frustumCulled = false;
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
      for (let i = 0; i < count; i++) {
        const ang = (i / count) * Math.PI * 2;
        const dist = 470 + sHash(i * 17) * 80;
        const h = 70 + sHash(i * 19) * 110;
        p.set(Math.cos(ang) * dist, h * 0.32 - 35, Math.sin(ang) * dist);
        s.set(42 + sHash(i * 23) * 40, h, 42 + sHash(i * 29) * 40);
        m.compose(p, q, s);
        im.setMatrixAt(i, m);
      }
      im.instanceMatrix.needsUpdate = true;
      this.decor.add(im);
    }

    // 3) 火山远景喷烟巨峰
    if (feat === 'volcano') {
      const group = new THREE.Group();
      const cone = new THREE.Mesh(
        new THREE.CylinderGeometry(36, 155, 190, 9),
        new THREE.MeshBasicMaterial({ color: 0x3b2626, fog: false })
      );
      cone.position.set(-80, 45, -520);
      const glow = new THREE.Mesh(
        new THREE.CylinderGeometry(33, 28, 12, 9),
        new THREE.MeshBasicMaterial({ color: 0xff6d24, fog: false })
      );
      glow.position.set(-80, 141, -520);
      const smokeGeo = new THREE.IcosahedronGeometry(1, 0);
      const smokeMat = new THREE.MeshBasicMaterial({ color: 0x6b4c47, transparent: true, opacity: 0.5, fog: false, depthWrite: false });
      const smoke = new THREE.InstancedMesh(smokeGeo, smokeMat, 7);
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
      for (let i = 0; i < 7; i++) {
        p.set(-80 + i * 18, 160 + i * 24, -520 + i * 6);
        const r = 18 + i * 9;
        s.set(r * 1.4, r * 0.85, r);
        m.compose(p, q, s);
        smoke.setMatrixAt(i, m);
      }
      smoke.instanceMatrix.needsUpdate = true;
      group.add(cone, glow, smoke);
      this.decor.add(group);
    }

    // 4) 香菇仔之巅远空浮空岛
    if (feat === 'islands') {
      const count = 9;
      const baseGeo = new THREE.ConeGeometry(1, 1, 6);
      baseGeo.rotateX(Math.PI);
      const capGeo = new THREE.SphereGeometry(1, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2);
      const baseMat = new THREE.MeshBasicMaterial({ color: 0x7c63c4, fog: false });
      const capMat = new THREE.MeshBasicMaterial({ color: 0xd980fa, fog: false });
      const bases = new THREE.InstancedMesh(baseGeo, baseMat, count);
      const caps = new THREE.InstancedMesh(capGeo, capMat, count);
      bases.frustumCulled = caps.frustumCulled = false;
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
      for (let i = 0; i < count; i++) {
        const ang = (i / count) * Math.PI * 2 + 0.4;
        const dist = 390 + sHash(i * 31) * 140;
        const y = 75 + sHash(i * 37) * 95;
        const r = 20 + sHash(i * 41) * 18;
        p.set(Math.cos(ang) * dist, y, Math.sin(ang) * dist);
        s.set(r, r * 1.1, r);
        m.compose(p, q, s);
        bases.setMatrixAt(i, m);
        p.y += r * 0.55;
        s.set(r * 0.85, r * 0.55, r * 0.85);
        m.compose(p, q, s);
        caps.setMatrixAt(i, m);
      }
      bases.instanceMatrix.needsUpdate = caps.instanceMatrix.needsUpdate = true;
      this.decor.add(bases, caps);
      this.drifters.push({ obj: bases, speed: 0.005 }, { obj: caps, speed: 0.005 });
    }
  }

  /** 每帧跟随相机位置并推进天空动态效果 */
  update(camera, time, dt) {
    this.root.position.copy(camera.position);
    this.uniforms.uTime.value = time;
    for (let i = 0; i < this.drifters.length; i++) {
      this.drifters[i].obj.rotation.y += this.drifters[i].speed * dt;
    }
  }
}
