// =============================================================
// game.js —— 游戏核心：3D 渲染、相机、输入、单局流程
// 模式（mode）：
//   hub   主页：相机在猫正前方，猫在弹弓前待命
//   aim   拉弓：相机移到猫身后，按住向下拉，松手发射
//   slide 滑行：屏幕右侧左右拖动控制方向，速度全部交给物理
//   over  结束：等待结算弹窗
// 这个类不直接画界面：局内界面（hud）由外部传进来，这里只负责告诉它发生了什么。
// =============================================================
import * as THREE from '../../vendor/three.module.min.js';
import { SLING, PHYS, REWARD, MILESTONES, runReward, CAT_SKINS, SKI_SKINS, JOY, getStats, getMapSkin, deg, sledGear, slingTier, SURFACES, UPGRADES } from '../core/config.js';
import { createMountain, resetMountain, INTRO_VALLEYS } from '../core/levels.js';
import { SledTrails } from '../core/trail.js';
import { buildTrackData } from '../core/trackdata.js';
import { createRun, launch, stepRun, useRocket, useMagnet } from '../core/physics.js';
import { save, persist, addCoins, hasItem, consumeItem, recordRun } from '../core/storage.js';
import { track } from '../core/daily.js';
import { World } from '../render/track.js';
import { SkyBackdrop } from '../render/sky.js';
import { SLED, createCat, createRope, placeBetween, softDotTexture } from '../render/models.js';
import { Particles, Snowfall, SkiTrail } from '../render/effects.js';
import { sfx, updateSlide, setBgmMood, setBgmPaused } from '../audio.js';
import { platform } from '../platform/index.js';

/** 物理固定步长（120Hz，保证不同帧率下手感一致） */
const FIXED_DT = 1 / 120;
/** 摆提绳和弹弓绳时复用的临时向量（零每帧分配） */
const _ropeA = new THREE.Vector3();
const _ropeB = new THREE.Vector3();
const _ropeP = new THREE.Vector3();
const _ropeQ = new THREE.Vector3();
const _slingA = new THREE.Vector3();
const _slingB = new THREE.Vector3();
const _slingPouch = new THREE.Vector3();
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
/** 转弯时雪橇两侧溅起来的碎屑颜色：随路面变（冰是冰晶、草是草屑） */
const SPRAY = { ice: 0xc8f6ff, lake: 0xd6f8ff, rime: 0xdff8ff, grass: 0xb9b46e };

export class Game {
  /**
   * @param {HTMLCanvasElement} canvas 上屏画布（3D 画在这里）
   * @param {object} hud 局内界面：show / setPhase / setPower / joy / hint / update / setItems / toast
   */
  constructor(canvas, hud) {
    this.canvas = canvas;
    this.hud = hud;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(2, platform.getSize().pixelRatio || 1));
    this.scene = new THREE.Scene();
    // 近裁剪面不要太小：0.1 会让远处的深度精度变差，远山的雪顶和山体之间会闪烁
    this.camera = new THREE.PerspectiveCamera(60, 1, 0.3, 900);
    this.camLook = new THREE.Vector3();
    this.camPosTarget = new THREE.Vector3();
    this.camLookTarget = new THREE.Vector3();
    this.shake = 0; // 镜头震动强度

    // —— 天空穹顶与远景奇观 ——
    this.sky = new SkyBackdrop();
    this.scene.add(this.sky.root);
    this.scene.fog = new THREE.Fog(0xd6eefa, 60, 300);

    // —— 灯光 ——
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x8fa6bf, 1.3);
    this.sun = new THREE.DirectionalLight(0xffffff, 1.7);
    this.catLight = new THREE.PointLight(0xffd59a, 0, 22, 1.6); // 夜间跟随猫的暖光
    this.scene.add(this.hemi, this.sun, this.sun.target, this.catLight);

    // —— 特效 ——
    this.particles = new Particles(600);
    this.snow = new Snowfall(900);
    this.trail = new SkiTrail();
    this.scene.add(this.particles.points, this.snow.points, this.trail.mesh);

    // —— 猫脚下的圆形影子 ——
    this.shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1.9, 1.9).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: softDotTexture('rgba(30,50,80,0.45)', 'rgba(30,50,80,0)'), transparent: true, depthWrite: false })
    );
    this.scene.add(this.shadow);

    // —— 弹弓绳子 + 瞄准虚线 ——
    this.ropeL = createRope();
    this.ropeR = createRope();
    this.scene.add(this.ropeL, this.ropeR);
    this.aimDots = [];
    const dotMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 });
    for (let k = 0; k < 10; k++) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), dotMat);
      this.aimDots.push(m);
      this.scene.add(m);
    }

    this.mode = 'hub';
    this.paused = false;
    this.time = 0;
    this.acc = 0; // 物理步长累积
    this.input = { steer: 0 }; // 滑行只有一个输入：横向转向 -1~1
    this.keys = { left: false, right: false };
    this.debug = false; // 调试信息面板（只在开发环境里能打开，见 platform.dev）
    this.debugLevels = null; // 调试时临时试用的三项等级（只存在于内存里，不写进存档）
    this.debugClock = 0;
    this.recordS = 0; // 上一局最远纪录立着的旗子在赛道坐标的哪里（0 = 还没有纪录）
    this.recordHit = false; // 这一局有没有滑过那面旗
    this.viewKick = 0; // 发射 / 翻过坡顶时视野的一下子张开
    this.pull = { active: false, x0: 0, y0: 0, power: 0, aimX: 0, lastBeep: 0 };
    // 转向摇杆：按下的位置作为圆环中心，只有左右两个方向
    this.steerTouch = { id: null, cx: 0, cy: 0 };
    this.camRoll = 0;
    this.landSquash = 0;
    this.jumpStretch = 0;
    this.mapId = 'snow';
    this.previewSpin = false; // 商店预览：猫原地转圈
    this.tmp = new THREE.Vector3();
    this.tmp2 = new THREE.Vector3();
    this._ev = [];
    this.onEnd = null; // 结算回调（ui.js 设置）

    this.bindInput();
    this.resize();
  }

  // -----------------------------------------------------------
  // 雪山与角色
  // -----------------------------------------------------------

  /**
   * 载入整座无限雪山（换雪场皮肤时重建场景外观；山的形状对所有皮肤都一样）
   * @param {string} mapId 雪场皮肤 ID
   */
  loadMountain(mapId = save.equipped.map || 'snow') {
    if (this.world) this.world.dispose();
    this.mapId = mapId;
    this.mountain = createMountain(mapId);
    this.track = buildTrackData(this.mountain);
    this.trails = new SledTrails(); // 这座山上的雪橇滑痕：这一局的 + 上一局冻硬的
    const theme = getMapSkin(mapId);
    this.world = new World(this.scene, this.track, theme);
    this.world.setTrails(this.trails);
    this.applyTheme(theme);
    this.rebuildCat();
    this.resetRun();
  }

  /** 商城预览或装备新地图时实时切换场景外观 */
  applyMap(mapId) {
    if (this.mapId === mapId && this.world) return;
    this.mapId = mapId;
    const theme = getMapSkin(mapId);
    this.world.setTheme(theme);
    this.applyTheme(theme);
  }

  /** 目前的雪场主题 */
  get theme() {
    return getMapSkin(this.mapId);
  }

  /**
   * 根据地图主题设置天空、雾、灯光、飘雪
   * @param {object} ch 地图配置
   */
  applyTheme(ch) {
    if (!this.scene.background) this.scene.background = new THREE.Color(ch.sky);
    else this.scene.background.setHex(ch.sky);
    this.scene.fog.color.setHex(ch.fog);
    this.scene.fog.near = ch.night ? 32 : 64;
    this.scene.fog.far = ch.night ? 185 : 330;
    // 基准氛围（雾、灯、飘雪），每帧再按所在的路段类型往上叠（见 ambience）
    this.look = {
      fogNear: ch.night ? 32 : 64,
      fogFar: ch.night ? 185 : 330,
      flakes: ch.flakes ?? (ch.night ? 1 : 0.25),
      hemi: ch.night ? 1.15 : 1.8,
      sun: ch.night ? 0.75 : 2.0,
      lamp: ch.night ? 30 : 0,
    };
    this.fogColor = new THREE.Color(ch.fog);
    this.skyColor = new THREE.Color(ch.sky);
    this.tunnelFog = new THREE.Color(ch.night ? 0x0b1626 : 0x163b55);
    this.tunnelK = 0; // 在隧道里的程度 0~1
    this.snowK = this.look.flakes; // 飘雪浓度 0~1
    this.sky.applyTheme(ch);
    this.snow.setTheme(ch);
    setBgmMood(ch.bgmMood || 'bright');
    // 弹弓外观随升级等级变化
    this.refreshSling();
    if (ch.night) {
      this.hemi.color.set(0x8fa3d9);
      this.hemi.groundColor.set(0x1c2640);
      this.hemi.intensity = 1.15;
      this.sun.color.set(0xb0c0ff);
    } else {
      this.hemi.color.set(0xffffff);
      this.hemi.groundColor.set(ch.ground ?? 0x8fa6bf);
      this.sun.color.set(ch.sun ?? 0xffffff);
    }
    this.ambience(1);
  }

  /**
   * 氛围跟着路段类型走（每帧）：雪下得越大雾越厚越近、飘雪越密；进了冰川隧道天光暗下来、
   * 雾变成短短的一段蓝黑色，雪橇自带一圈暖光照路。变化都按时间平滑过渡。
   * @param {number} dt 帧间隔（秒）；传 0 就保持现状
   */
  ambience(dt) {
    const look = this.look;
    if (!look) return;
    const s = this.run ? Math.max(0, this.run.s) : 0;
    const band = this.track.mountain.bandAt(s);
    const tunnel = band.tunnel && this.mode !== 'hub' ? 1 : 0;
    const k0 = this.tunnelK, snowy0 = this.snowK;
    this.tunnelK += (tunnel - this.tunnelK) * Math.min(1, dt * 2.2);
    this.snowK += (band.snow - this.snowK) * Math.min(1, dt * 1.2);
    const k = this.tunnelK, snowy = this.snowK;
    if (dt === 0 && k === k0 && snowy === snowy0) return;
    this.snow.active = (1 - k) * Math.min(1, look.flakes * (0.4 + snowy * 2.6));
    this.scene.fog.near = look.fogNear * (1 - snowy * 0.45) * (1 - k) + 6 * k;
    this.scene.fog.far = look.fogFar * (1 - snowy * 0.3) * (1 - k) + 95 * k;
    this.scene.fog.color.copy(this.fogColor).lerp(this.tunnelFog, k);
    this.scene.background.copy(this.skyColor).lerp(this.tunnelFog, k);
    this.hemi.intensity = look.hemi * (1 - 0.72 * k);
    this.sun.intensity = look.sun * (1 - 0.75 * k);
    this.catLight.intensity = look.lamp + k * 36;
  }

  /** 按弹弓升级等级刷新弹弓外观（木桩样式 + 绳子颜色） */
  refreshSling() {
    const tier = slingTier(save.upgrades.sling);
    if (this.world && this.world.slingTier !== tier) this.world.setSlingTier(tier);
    if (this.ropeMat) this.ropeMat.dispose();
    this.ropeMat = new THREE.MeshLambertMaterial({ color: tier.rope, flatShading: true });
    this.ropeL.material = this.ropeR.material = this.ropeMat;
  }

  /**
   * 重建猫和雪橇模型（换皮肤、雪橇解锁新部件后调用）
   * @param {string} catId 猫咪皮肤 id（默认用已装备的）
   * @param {string} skiId 雪橇外观 id
   */
  rebuildCat(catId = save.equipped.cat, skiId = save.equipped.ski) {
    if (this.cat) {
      this.scene.remove(this.cat.root);
      const disposedGeo = new Set();
      const disposedMat = new Set();
      this.cat.root.traverse((o) => {
        if (o.geometry && !disposedGeo.has(o.geometry)) {
          disposedGeo.add(o.geometry);
          o.geometry.dispose();
        }
        // 只销毁带贴图或自发光的独立材质（盆体贴图、导流罩、光环、护盾等），保留 flatMat 缓存
        if (o.material && !disposedMat.has(o.material)) {
          const m = o.material;
          const mats = Array.isArray(m) ? m : [m];
          for (const one of mats) {
            if (one.isMeshLambertMaterial && !one.map && !one.emissiveIntensity) continue;
            disposedMat.add(one);
            one.dispose();
          }
        }
      });
    }
    const cs = CAT_SKINS.find((s) => s.id === catId) || CAT_SKINS[0];
    const ks = SKI_SKINS.find((s) => s.id === skiId) || SKI_SKINS[0];
    // 雪橇部件跟着“雪橇”升级等级走
    this.cat = createCat(cs, ks, sledGear(save.upgrades.ski).ids);
    this.scene.add(this.cat.root);
  }

  /**
   * 取已经生成好的角色头像（没有则返回 null）
   * @param {string} id 角色 id
   * @returns {HTMLCanvasElement|null} 头像画布
   */
  thumbCached(id) {
    return this.thumbCache ? this.thumbCache.get(id) || null : null;
  }

  /**
   * 生成角色头像（商店列表用）：把 3D 模型画到一张离屏小画布上，结果会缓存。
   * 小游戏里只有上屏画布能开 WebGL 上下文，所以不能另开一个渲染器；
   * 这里借主渲染器画到一个渲染目标里，再把像素读出来。
   * @param {string} id 角色 id
   * @returns {HTMLCanvasElement} 头像画布（正方形，透明底）
   */
  thumb(id) {
    if (!this.thumbCache) this.thumbCache = new Map();
    if (this.thumbCache.has(id)) return this.thumbCache.get(id);
    const SIZE = 160;
    // 第一次调用时准备好渲染目标、场景、相机和灯光
    if (!this.thumbRT) {
      this.thumbRT = new THREE.WebGLRenderTarget(SIZE, SIZE, { samples: 4 });
      this.thumbRT.texture.colorSpace = THREE.SRGBColorSpace; // 读出来就是屏幕上的颜色
      this.thumbScene = new THREE.Scene();
      this.thumbScene.add(new THREE.HemisphereLight(0xffffff, 0x8fa6bf, 2.0));
      const sun = new THREE.DirectionalLight(0xffffff, 1.8);
      sun.position.set(-2, 4, -3);
      this.thumbScene.add(sun);
      this.thumbBuf = new Uint8Array(SIZE * SIZE * 4);
      // 从角色正前方偏右上方拍（角色前方是 -z）；拍上半身（头 + 围巾），小格子里也能看清脸
      this.thumbCam = new THREE.PerspectiveCamera(30, 1, 0.1, 20);
      this.thumbCam.position.set(0.8, 1.5, -2.0);
      this.thumbCam.lookAt(0, 1.25, 0);
    }
    const cs = CAT_SKINS.find((s) => s.id === id) || CAT_SKINS[0];
    const model = createCat(cs, SKI_SKINS[0]);
    model.parts.arms[1].rotation.z = 1.6; // 举起右手打招呼
    model.parts.scarfTail.rotation.x = 1.25; // 围巾尾巴垂在背后（不然在小图里横着伸出去像多出一条胳膊）
    this.thumbScene.add(model.root);
    // 画到渲染目标（透明底），再把像素读出来；画完把清屏颜色恢复原样
    const oldColor = this.renderer.getClearColor(new THREE.Color());
    const oldAlpha = this.renderer.getClearAlpha();
    this.renderer.setRenderTarget(this.thumbRT);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.render(this.thumbScene, this.thumbCam);
    this.renderer.readRenderTargetPixels(this.thumbRT, 0, 0, SIZE, SIZE, this.thumbBuf);
    this.renderer.setRenderTarget(null);
    this.renderer.setClearColor(oldColor, oldAlpha);
    this.thumbScene.remove(model.root);
    model.root.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) for (const one of Array.isArray(o.material) ? o.material : [o.material]) if (one.map) one.map.dispose();
    });
    // 读出来的像素是上下颠倒的（WebGL 的原点在左下角）：翻过来放进一张 2D 画布
    const canvas = platform.createCanvas();
    canvas.width = SIZE;
    canvas.height = SIZE;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(SIZE, SIZE);
    const row = SIZE * 4;
    for (let y = 0; y < SIZE; y++) img.data.set(this.thumbBuf.subarray((SIZE - 1 - y) * row, (SIZE - y) * row), y * row);
    ctx.putImageData(img, 0, 0);
    this.thumbCache.set(id, canvas);
    return canvas;
  }

  /** 重置一局：整座山的金币/障碍恢复原样，猫回到弹弓处（套用当前装备角色与雪橇的被动技能） */
  resetRun() {
    this.stats = getStats(this.upgradeLevels(), save.equipped.cat, save.equipped.ski);
    this.trails.rotate(); // 上一局压出的滑痕留在这座山上冻硬，这一局压上去又快又滑
    resetMountain(this.mountain);
    this.run = createRun(this.track, this.stats, { shield: false }, this.trails);
    this.run.s = SLING.startS;
    this.run.d = 0;
    this.milestones = [];
    this.itemState = {
      rocket: { show: false, count: 0, active: 0, used: false },
      magnet: { show: false, count: 0, active: 0, used: false },
    };
    this.pull.active = false;
    this.pull.power = 0;
    this.pull.aimX = 0;
    this.input.steer = 0;
    this.steerTouch.id = null;
    this.camRoll = 0;
    this.landSquash = 0;
    this.jumpStretch = 0;
    this.endTimer = 0;
    this.endResult = null;
    this.camInit = false; // 相机直接回到起点，不要从山的深处一路飞回来
    this.trail.reset();
    this.trail.setFever(false);
    this.particles.clear();
    this.world.resetVisuals();
    this.world.stream(SLING.startS);
    this.world.setTrails(this.trails);
    // 上一局停在哪里，路边就立着一面上局纪录旗：这一局滑过它就是新纪录
    this.recordS = save.best > 0 ? save.best + SLING.startS : 0;
    this.recordHit = !this.recordS;
    this.world.setRecord(save.best);
    this.hud.setPower(0);
  }

  // -----------------------------------------------------------
  // 模式切换（由 ui.js 调用）
  // -----------------------------------------------------------

  /** 进入主页模式 */
  toHub() {
    this.mode = 'hub';
    this.paused = false;
    this.resetRun();
    this.hud.show(false);
    updateSlide(0);
  }

  /** 从主页进入拉弓阶段 */
  startAim() {
    this.stats = getStats(this.upgradeLevels(), save.equipped.cat, save.equipped.ski);
    this.run.stats = this.stats;
    this.mode = 'aim';
    this.paused = false;
    this.previewSpin = false;
    this.hud.show(true);
    this.hud.setPhase('aim');
    this.hud.update(this.run, SLING.startS); // 清掉上一局留下的距离、金币数字
    this.refreshItems();
  }

  /** 重新出发（直接进入拉弓阶段） */
  restart() {
    this.resetRun();
    this.startAim();
  }

  /** 暂停/继续 */
  setPaused(p) {
    this.paused = p;
    setBgmPaused(p);
    if (p) {
      this.input.steer = 0;
      this.steerTouch.id = null;
      this.hud.joy(false);
      updateSlide(0);
    }
  }

  // -----------------------------------------------------------
  // 输入
  // -----------------------------------------------------------

  /**
   * 处理一次没被界面接住的指针事件。界面先接（见 app.js 里的分发）：
   * 点中了按钮、滚动区或弹窗的事件到不了这里。
   * @param {'down'|'move'|'up'|'cancel'} type
   * @param {{id:number, x:number, y:number}} p 指针（x/y 为屏幕像素）
   */
  pointer(type, p) {
    if (type === 'down') this.onDown(p);
    else if (type === 'move') this.onMove(p);
    else this.onUp(p); // up / cancel
  }

  /** 绑定键盘输入（电脑端：←/→ 转向，空格发射）。开发环境里还有调试快捷键，见 toggleDebug */
  bindInput() {
    if (!platform.onKey) return;
    platform.onKey((key, down) => {
      if (key === 'ArrowLeft' || key === 'a' || key === 'A') this.keys.left = down;
      if (key === 'ArrowRight' || key === 'd' || key === 'D') this.keys.right = down;
      if (key === ' ') {
        // 电脑空格默认落在甜点区，体验爽快弹射
        if (down && !this.spaceDown && !this.paused && this.mode === 'aim') {
          this.pull.power = 0.92;
          this.doLaunch();
        }
        this.spaceDown = down;
      }
      if (down && platform.dev && this.debugKey(key)) return;
    });
  }

  /**
   * 开发环境的调试快捷键（调试面板打开时才响应改等级的键）
   *   ` 或 F3 开关调试面板；F5 / F6 弹弓减一级 / 加一级；F7 / F8 雪橇减一级 / 加一级；R 重新出发
   * @returns {boolean} 这个按键有没有被调试功能用掉
   */
  debugKey(key) {
    if (key === '`' || key === 'F3') {
      this.debug = !this.debug;
      if (!this.debug) this.hud.setDebug(null);
      return true;
    }
    if (!this.debug) return false;
    const lv = this.debugLevels || { ...save.upgrades };
    /** 临时改一项等级（只在内存里）：正在瞄准的话立刻按新等级重开一局 */
    const shift = (name, by) => {
      lv[name] = Math.max(0, Math.min(UPGRADES[name].max, lv[name] + by));
      this.debugLevels = lv;
      this.hud.toast(`调试：弹弓 ${lv.sling} 级 / 雪橇 ${lv.ski} 级`, 'good');
      const aiming = this.mode === 'aim';
      this.resetRun();
      if (aiming) this.startAim();
      return true;
    };
    if (key === 'F5' || key === 'F6') return shift('sling', key === 'F6' ? 1 : -1);
    if (key === 'F7' || key === 'F8') return shift('ski', key === 'F8' ? 1 : -1);
    if (key === 'r' || key === 'R') {
      this.restart();
      return true;
    }
    return false;
  }

  /** 这一局用的三项等级：调试时可以用临时等级试跑，不写进存档 */
  upgradeLevels() {
    return this.debugLevels || save.upgrades;
  }

  /**
   * 记一笔每日任务；有任务刚好达标时弹提示
   * @param {string} key 统计口径（见 config.DAILY_TASKS 的 key） @param {number} n 增加量
   */
  task(key, n = 1) {
    if (track(key, n)) this.hud.toast('每日任务完成！去主页领奖', 'good');
  }

  /**
   * 手指按下
   * @param {{id:number, x:number, y:number}} p 指针（x/y 为屏幕像素）
   */
  onDown(p) {
    if (this.paused) return;
    if (this.mode === 'aim') {
      this.pull.active = true;
      this.pull.id = p.id;
      this.pull.x0 = p.x;
      this.pull.y0 = p.y;
      this.hud.hint(null);
    } else if (this.mode === 'slide' && this.steerTouch.id === null) {
      // 按下的位置作为转向圆环的中心：左右拖动 = 转向
      this.steerTouch.id = p.id;
      this.steerTouch.cx = p.x;
      this.steerTouch.cy = p.y;
      this.input.steer = 0;
      this.hud.joy(true, p.x, p.y, 0, 0);
      this.hud.hint(null);
    }
  }

  /** 手指移动 */
  onMove(p) {
    if (this.paused) return;
    const W = this.viewW, H = this.viewH;
    if (this.mode === 'aim' && this.pull.active && p.id === this.pull.id) {
      // 向下拉 = 往后拉弓；左右偏移 = 瞄准（往左拉向右飞）
      const pw = Math.max(0, Math.min(1, (p.y - this.pull.y0) / (H * 0.28)));
      const ax = Math.max(-1, Math.min(1, (p.x - this.pull.x0) / (W * 0.35)));
      // 力度每变化一档发出一声“吱”
      if (Math.abs(pw - this.pull.lastBeep) > 0.08) {
        sfx.pull(pw);
        this.pull.lastBeep = pw;
      }
      this.pull.power = pw;
      this.pull.aimX = ax;
      this.hud.setPower(pw);
    } else if (this.mode === 'slide' && this.steerTouch.id === p.id) {
      this.moveJoy(p.x);
    }
  }

  /** 手指抬起 */
  onUp(p) {
    if (this.mode === 'aim' && this.pull.active && p.id === this.pull.id) {
      this.pull.active = false;
      if (this.pull.power >= SLING.minPower && !this.paused) this.doLaunch();
      else {
        this.pull.power = 0;
        this.hud.setPower(0);
        this.hud.setPhase('aim');
      }
    }
    if (this.steerTouch.id === p.id) {
      this.steerTouch.id = null;
      this.input.steer = 0;
      this.hud.joy(false);
    }
  }

  /**
   * 一维转向圆环：只有横向。拖出圆环时圆环跟着手指走，圆点始终贴在环沿上。
   * @param {number} x 手指的屏幕横坐标
   */
  moveJoy(x) {
    const st = this.steerTouch;
    const R = JOY.radius;
    let dx = x - st.cx;
    if (Math.abs(dx) > R) {
      st.cx += dx - Math.sign(dx) * R;
      dx = Math.sign(dx) * R;
    }
    const raw = dx / R;
    const mag = Math.max(0, Math.abs(raw) - JOY.dead) / (1 - JOY.dead);
    this.input.steer = Math.sign(raw) * Math.min(1, mag);
    this.hud.joy(true, st.cx, st.cy, dx, 0);
  }

  /** 松手发射 */
  doLaunch() {
    const { s, d } = this.slingCatPos();
    // 护盾：若角色自带开局护盾则免费生效；否则按携带道具消耗库存
    if (this.stats.startShield) {
      this.run.shield = true;
    } else if (save.carry.shield && consumeItem('shield')) {
      this.run.shield = true;
      persist();
    }
    launch(this.run, this.pull.power, -this.pull.aimX * SLING.maxAim, s, d);
    this.task('play', 1);
    this.mode = 'slide';
    this.pull.power = 0;
    this.hud.setPower(0);
    this.hud.setPhase('slide');
    if (this.run.perfectLaunch) {
      this.hud.toast('完美弹射！+12% 初速', 'gold');
      this.shake = 0.25;
    }
    this.viewKick = 0.55; // 弹出去的一瞬间视野稍微张开，体现弹射的力度
    this.refreshItems();
    sfx.launch(this.run.perfectLaunch);
    // 发射时扬起一阵雪
    this.track.toWorld(s, d, 0.2, this.tmp);
    this.particles.emit(this.tmp, {
      n: this.run.perfectLaunch ? 42 : 30,
      color: this.run.perfectLaunch ? 0xffe082 : 0xffffff,
      speed: 5.5, up: 3.2, size: 0.35, life: 0.9,
    });
    // 3 秒后自动收起操作提示
    clearTimeout(this.hintTimer);
    this.hintTimer = setTimeout(() => this.mode === 'slide' && this.hud.hint(null), 3000);
  }

  /** 拉弓时所在的赛道坐标 */
  slingCatPos() {
    const p = this.pull.power;
    return { s: SLING.startS - p * SLING.maxPullBack, d: this.pull.aimX * p * 2.2 };
  }

  // -----------------------------------------------------------
  // 道具
  // -----------------------------------------------------------

  /** 刷新道具按钮状态（支持无限道具模式） */
  refreshItems() {
    const st = this.itemState;
    for (const k of ['rocket', 'magnet']) {
      st[k].count = save.infiniteItems ? -1 : save.items[k];
      st[k].show = this.mode === 'slide' && save.carry[k] && (hasItem(k) || st[k].used);
      st[k].active = k === 'rocket' ? this.run.rocketT : this.run.magnetT;
    }
    this.hud.setItems(st);
  }

  /**
   * 使用道具（HUD 按钮回调，无限道具时不扣库存且冷却结束后可复用）
   * @param {'rocket'|'magnet'} key 道具
   */
  useItem(key) {
    const st = this.itemState[key];
    if (this.mode !== 'slide' || this.paused || this.run.ended) return;
    if (!save.infiniteItems && st.used) return;
    if (save.infiniteItems && st.active > 0) return;
    if (!consumeItem(key)) return;
    persist();
    if (!save.infiniteItems) st.used = true;
    if (key === 'rocket') {
      useRocket(this.run);
      this.task('rocket', 1);
      sfx.rocket();
      this.hud.toast('火箭助推！', 'gold');
    } else {
      useMagnet(this.run);
      sfx.magnet();
      this.hud.toast('磁铁吸附！', 'good');
    }
    this.refreshItems();
  }

  // -----------------------------------------------------------
  // 主循环
  // -----------------------------------------------------------

  /**
   * 每帧调用
   * @param {number} dt 帧间隔（秒）
   */
  frame(dt) {
    dt = Math.min(dt, 1 / 20);
    this.time += dt;
    if (!this.paused) {
      if (this.mode === 'slide' || this.mode === 'over') this.stepPhysics(dt);
      this.particles.update(dt);
    }
    this.updateCat(dt);
    this.updateRope();
    this.updateSling();
    this.updateCamera(dt);
    // 调试面板 8 次 / 秒刷新一次就够（只在开发环境打开它才有内容）
    this.debugClock += dt;
    if (this.debug && !this.paused && this.debugClock > 0.12) {
      this.debugClock = 0;
      this.showDebug();
    }
    this.sky.update(this.camera, this.time, this.paused ? 0 : dt);
    this.world.sync(this.run, this.time, this.paused ? 0 : dt);
    this.ambience(this.paused ? 0 : dt);
    this.snow.wind = this.run.wind * 0.8;
    this.snow.update(this.camera, this.paused ? 0 : dt);
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * 推进物理并处理事件
   * @param {number} dt 帧间隔
   */
  stepPhysics(dt) {
    if (this.steerTouch.id === null) this.input.steer = (this.keys.right ? 1 : 0) - (this.keys.left ? 1 : 0);
    const ev = this._ev;
    ev.length = 0;
    this.acc += dt;
    while (this.acc >= FIXED_DT) {
      stepRun(this.run, this.input, FIXED_DT, ev);
      this.acc -= FIXED_DT;
    }
    for (let i = 0; i < ev.length; i++) this.handleEvent(ev[i]);
    const r = this.run;
    // 滑过了上一局的纪录旗（旗子只是路边的装饰，不参与碰撞）
    if (!this.recordHit && r.s >= this.recordS) {
      this.recordHit = true;
      this.handleEvent({ type: 'record' });
    }
    if (this.mode === 'slide') {
      this.hud.update(r, SLING.startS);
      this.refreshItems();
      this.trail.setFever(r.feverT > 0);
      updateSlide(r.ended ? 0 : r.v, r.surface === 'lake' ? 'ice' : r.surface === 'powder' ? 'deep' : r.surface, r.slip, r.airborne, 0);
    }
    // 结束后稍等片刻再弹出结算，让玩家看清结果
    if (this.mode === 'over') {
      this.endTimer += dt;
      if (this.endTimer > 1.0 && this.endResult && this.onEnd) {
        const res = this.endResult;
        this.endResult = null;
        this.onEnd(res);
      }
    }
  }

  /**
   * 处理物理事件：音效、特效、提示
   * @param {object} e 事件
   */
  handleEvent(e) {
    const r = this.run;
    const catPos = this.track.toWorld(r.s, r.d, r.h + 0.6, this.tmp);
    switch (e.type) {
      case 'coin':
        sfx.coin();
        this.particles.emit(catPos, { n: 6, color: 0xffd54f, speed: 2, up: 2, size: 0.22, life: 0.4, grav: 0.3 });
        break;
      case 'fish':
        sfx.fish();
        this.hud.toast(`小鱼干 +${REWARD.fishValue}`, 'gold');
        this.particles.emit(catPos, { n: 20, color: 0xffb74d, speed: 4, up: 4, size: 0.3, life: 0.8, grav: 0.4 });
        break;
      case 'hit':
        sfx.hit();
        this.shake = 0.6;
        this.hud.toast('哎呀！', 'bad');
        this.particles.emit(catPos, { n: 28, speed: 5, up: 4, size: 0.4, life: 0.9 });
        platform.vibrate(60);
        break;
      case 'glance':
        sfx.glance();
        this.shake = Math.max(this.shake, 0.22);
        this.hud.toast('擦边蹭雪！', 'good');
        this.particles.emit(catPos, { n: 14, speed: 4, up: 3, size: 0.3, life: 0.55 });
        break;
      case 'nearmiss':
        sfx.nearmiss();
        this.hud.toast(`极限擦身！连击 ×${r.combo}`, 'gold');
        this.particles.emit(catPos, { n: 10, color: 0xffe082, speed: 3.5, up: 2, size: 0.24, life: 0.45, grav: 0.2 });
        break;
      case 'gate':
        sfx.gate(r.combo);
        this.hud.toast(`旗门连穿 ×${r.combo}！`, 'good');
        this.particles.emit(catPos, { n: 16, color: e.gate?.color || 0x4fc3f7, speed: 5, up: 4, size: 0.28, life: 0.6, grav: 0.35 });
        break;
      case 'fever':
        sfx.fever();
        this.shake = 0.28;
        this.hud.toast('🔥 心流极速！雪面零摩擦，金币 ×2', 'gold');
        this.particles.emit(catPos, { n: 32, color: 0xffca28, speed: 7, up: 5, size: 0.34, life: 0.85, grav: 0.25 });
        break;
      case 'shield':
        sfx.shield();
        this.hud.toast('护盾抵挡！', 'good');
        this.particles.emit(catPos, { n: 24, color: 0x4fc3f7, speed: 6, up: 3, size: 0.3, life: 0.6, grav: 0.2 });
        break;
      case 'boost':
        sfx.boost();
        this.hud.toast('加速！', 'gold');
        break;
      case 'jump':
        sfx.jump();
        this.jumpStretch = 0.26;
        this.task('air', 1);
        this.particles.emit(this.track.toWorld(r.s, r.d, r.h + 0.15, this.tmp2), { n: 18, speed: 4.5, up: 3.2, size: 0.32, life: 0.55 });
        break;
      case 'hop':
        sfx.jump(0.5);
        this.jumpStretch = 0.14;
        this.task('air', 1);
        break;
      case 'land': {
        if (e.time > r.longestAir) r.longestAir = e.time;
        const k = Math.min(1, (e.v || 0) / 8);
        this.landSquash = Math.min(0.32, 0.12 + k * 0.2);
        if (k > 0.12 || e.perfect) sfx.land(e.v || 4, e.perfect);
        this.shake = Math.max(this.shake, 0.3 * k);
        if (e.perfect) this.hud.toast('完美落地加速！', 'gold');
        const landPos = this.track.toWorld(r.s, r.d, r.h + 0.1, this.tmp2);
        this.particles.emit(landPos, {
          n: Math.round(10 + 22 * k),
          color: e.perfect ? 0xfff176 : 0xffffff,
          speed: 5 + 3 * k, up: 2.2 + k, size: 0.34, life: 0.72, spread: 0.9,
        });
        break;
      }
      case 'marker':
        this.onMarker(e);
        break;
      case 'record':
        sfx.win(true);
        this.hud.toast(`🏆 超过上局纪录 ${save.best} 米！`, 'gold');
        this.shake = Math.max(this.shake, 0.2);
        this.viewKick = 1;
        this.particles.emit(catPos, { n: 40, speed: 8, up: 7, size: 0.34, life: 1.4, grav: 0.5, spread: 3 });
        break;
      case 'fence':
        if (Math.random() < 0.3) this.particles.emit(this.track.toWorld(r.s, r.d, 0.2, this.tmp2), { n: 2, speed: 2, up: 2, size: 0.3, life: 0.5 });
        break;
      case 'end':
        this.mode = 'over';
        this.endTimer = 0;
        this.hud.setPhase('over');
        this.hud.joy(false);
        updateSlide(0);
        this.endResult = this.settle();
        break;
    }
  }

  /**
   * 滑过一道里程拱门：里程碑第一次到达时发放一次性金币奖励
   * @param {{at:number, big:boolean}} e
   */
  onMarker(e) {
    if (!e.big) return;
    if (e.name) {
      // 固定赛道的坡顶地标：翻过了第几道坡，前面是什么
      sfx.star();
      this.viewKick = 1; // 视野张开一下：翻过山脊，前面的新赛道一下子铺开
      this.hud.toast(`${e.name}：翻过第 ${e.crest} 道坡顶！`, 'gold');
      const catPos = this.track.toWorld(this.run.s, this.run.d, this.run.h + 2, this.tmp);
      for (const c of [0x5ff199, 0x69f0ae, 0xb9f6ca]) this.particles.emit(catPos, { n: 8, color: c, speed: 6, up: 6, size: 0.3, life: 1.3, grav: 0.5, spread: 3 });
      return;
    }
    if (e.biome != null) {
      // 路段开头的拱门：报一下进了哪一段、路面什么脾气
      const band = this.mountain.bands.find((b) => b.index === e.biome);
      if (!band) return;
      sfx.gate(1);
      this.hud.toast(band.tip ? `${band.name}：${band.tip}` : band.name, 'good');
      return;
    }
    const mile = MILESTONES.find((m) => m.at === e.at);
    const first = mile && !save.milestones.includes(mile.at);
    const catPos = this.track.toWorld(this.run.s, this.run.d, this.run.h + 2.2, this.tmp);
    if (first) {
      save.milestones.push(mile.at);
      addCoins(mile.coins);
      persist();
      this.milestones.push({ at: mile.at, coins: mile.coins });
    }
    sfx.win(first);
    this.hud.toast(first ? `🏁 ${mile.at} 米！里程碑 +${mile.coins} 金币` : `🏁 ${e.at} 米`, first ? 'gold' : 'good');
    [0xff5252, 0xffd740, 0x69f0ae, 0x40c4ff, 0xe040fb].forEach((c) =>
      this.particles.emit(catPos, { n: first ? 16 : 8, color: c, speed: 9, up: 8, size: 0.3, life: 1.6, grav: 0.5, spread: 3 })
    );
  }

  /**
   * 结算本局：距离入账、刷新纪录、里程碑之外的金币奖励，写入存档
   * @returns {object} 结算结果（给结算弹窗显示）
   */
  settle() {
    const r = this.run;
    const dist = Math.max(0, Math.round(r.maxS - SLING.startS));
    // 停在固定赛道的哪一道坡顶前（结算时告诉玩家升到几级能翻过去）
    const wall = INTRO_VALLEYS.find((v) => r.maxS < SLING.startS + v.crest + 12);
    const crest = wall ? { name: wall.name, tier: wall.tier, tip: wall.tip } : null;
    const oldBest = save.best;
    const record = recordRun(dist, r.topSpeed, r.longestAir);
    const coins = runReward({
      dist, record, coinCount: r.coinCount, fishCount: r.fishCount, perfectCount: r.perfectCount,
      gateCount: r.gateCount, maxCombo: r.maxCombo, airTime: r.airTotal,
      coinMul: this.stats.coinMul, skillCoinMul: this.stats.skillCoinMul,
    });
    addCoins(coins);
    // 每日任务统计
    this.task('coins', r.coinCount);
    this.task('fish', r.fishCount);
    this.task('dist', dist);
    this.task('gate', r.gateCount);
    if (dist >= 500) this.task('far', 1);
    if (record && oldBest > 0) this.task('record', 1);
    persist();
    return {
      dist,
      record,
      best: save.best,
      prevBest: oldBest,
      coinCount: r.coinCount,
      fishCount: r.fishCount,
      perfectCount: r.perfectCount,
      gateCount: r.gateCount,
      maxCombo: r.maxCombo,
      airTime: r.airTotal,
      topSpeed: r.topSpeed,
      coins,
      milestones: this.milestones,
      crest, // 停在固定赛道的哪一道坡顶前（不在固定赛道里停下来时是 null）
    };
  }

  /**
   * 开发环境的调试面板（由 frame 每 0.12 秒调一次；调试面板关着的时候不算）：
   * 里程、所在的段、相对高度、路面、坡度、速度、这一步受到的各个加速度、下一道坡顶还有多远，底下是赛道的纵向剖面
   */
  showDebug() {
    const r = this.run;
    const tr = this.track;
    const s = Math.max(0, r.s);
    const slope = tr.surfaceSlopeAt(s, r.d);
    const st = r.stats;
    const surface = SURFACES[r.surface] || SURFACES.snow;
    // 和 stepRun 同一套公式里的几项（米/秒²）：重力沿坡的分量、雪面摩擦、空气阻力
    const scale = r.airborne ? 1 : 1 / Math.hypot(1, slope);
    const mu = st.mu * surface.mu + (r.surface === 'deep' ? PHYS.deepSnowMu * (st.deepScale ?? 1) : 0);
    const upg = this.upgradeLevels();
    const next = this.mountain.climbs.find((c) => c.s > s - 2);
    const signed = (value, digits = 1) => (value >= 0 ? '+' : '') + value.toFixed(digits);
    const lines = [
      `里程 ${Math.round(s - SLING.startS)} 米   ${this.mountain.bandAt(s).name}${r.airborne ? '（腾空）' : ''}`,
      `相对发射台 ${signed(tr.heightAt(SLING.startS) - tr.heightAt(s))} 米   纵向坡度 ${(Math.atan(slope) * 180) / Math.PI >= 0 ? '下坡' : '上坡'} ${Math.abs((Math.atan(slope) * 180) / Math.PI).toFixed(1)}°`,
      `速度 ${r.v.toFixed(1)} 米/秒（${Math.round(r.v * 3.6)} 千米/时）   横向 ${(r.v * Math.sin(r.m)).toFixed(1)}`,
      `路面 ${surface.name}   摩擦系数 ${mu.toFixed(3)}（雪橇 ${st.mu.toFixed(3)} × 路面 ${surface.mu.toFixed(2)}${r.feverT > 0 ? '，心流极速零摩擦' : ''}）`,
      `重力沿坡 ${signed(PHYS.G * slope * scale)}   摩擦 ${signed(-PHYS.G * mu * scale)}   风阻 ${signed(-st.dragK * r.v * r.v)} 米/秒²`,
      `这一步的加速度 ${signed(r.acc)} 米/秒²${r.airborne ? '（腾空时只有风阻）' : ''}`,
      `弹弓 ${upg.sling} 级（满力初速 ${st.launchMax.toFixed(1)}）  雪橇 ${upg.ski} 级  操控 ${upg.handling} 级`,
      next ? `下一道坡${next.name ? `顶「${next.name}」` : `（${next.s} 米处）`}还有 ${Math.max(0, Math.round(next.s - s))} 米${next.tier ? `，三项同级约 ${next.tier} 级翻过` : ''}` : '这一片没有登记坡顶',
      `已加载分块 ${this.world.views.size} 块 / 路线已生成到 ${this.mountain.s} 米   纪录 ${save.best} 米`,
      'F5/F6 弹弓 − / +   F7/F8 雪橇 − / +   R 重新发射   ` 或 F3 关闭',
    ];
    // 赛道的纵向剖面：玩家身后 400 多米到前方 600 多米
    const from = Math.max(0, s - 420);
    const to = Math.max(from + 50, Math.min(tr.length - 2, s + 680));
    const heights = [];
    for (let k = 0; k <= 72; k++) heights.push(tr.heightAt(from + ((to - from) * k) / 72));
    this.hud.setDebug(lines, { from, to, heights, s, crests: this.mountain.climbs.filter((c) => c.s >= from && c.s <= to).map((c) => c.s) });
  }

  // -----------------------------------------------------------
  // 画面更新
  // -----------------------------------------------------------

  /**
   * 更新猫的位置、姿态和小动画
   * @param {number} dt 帧间隔
   */
  updateCat(dt) {
    const r = this.run;
    const { root, lean, parts } = this.cat;
    const t = this.time;
    let s = r.s, d = r.d, h = r.h;
    if (this.mode === 'hub' || this.mode === 'aim') {
      const p = this.slingCatPos();
      s = p.s;
      d = p.d;
      h = 0;
    }
    const grounded = !r.airborne;
    const vis = h + (grounded ? this.world.groundHeight(s, d) : 0);
    this.track.toWorld(s, d, vis, root.position);
    const heading = this.track.headingAt(s);
    const rel = this.mode === 'slide' || this.mode === 'over' ? r.a : -this.pull.aimX * SLING.maxAim * this.pull.power;
    const yaw = -(heading + rel);

    // —— 贴合路面的前后倾角 ——
    const ca = Math.cos(rel), sa = Math.sin(rel);
    const groundY = (ss, dd) => this.track.heightAt(ss) + this.world.groundHeight(ss, dd);
    const terrainPitch = Math.atan2(groundY(s + ca * 0.7, d + sa * 0.7) - groundY(s - ca * 0.7, d - sa * 0.7), 1.4);
    const airPitch = Math.atan2(Math.max(-12, r.vy), Math.max(4, r.v));
    const targetPitch = grounded ? terrainPitch : clamp(airPitch * 0.55, -0.35, 0.45);
    this.catPitch = (this.catPitch || 0) + (targetPitch - (this.catPitch || 0)) * Math.min(1, dt * (grounded ? 18 : 4));
    root.rotation.order = 'YXZ';
    root.rotation.set(this.catPitch, yaw, 0);

    // 商店预览：原地转圈展示
    if (this.mode === 'hub' && this.previewSpin) root.rotation.y = yaw + t * 1.2;

    // —— 姿态与生动滑雪动作（头部随弯道望向、落地缓冲、起跳伸展、“滑不动了”的瘫坐） ——
    const speedK = Math.min(1, r.v / 30);
    this.landSquash = Math.max(0, this.landSquash - dt * 1.45);
    this.jumpStretch = Math.max(0, this.jumpStretch - dt * 1.35);
    const squash = this.landSquash;
    const stretch = this.jumpStretch;
    // 停下来之后身体一点一点松下来
    this.tired = (this.tired || 0) + ((r.ended ? 1 : 0) - (this.tired || 0)) * Math.min(1, dt * 2.2);

    if (this.mode === 'hub') {
      lean.rotation.set(0, 0, Math.sin(t * 1.4) * 0.03);
      lean.position.y = Math.sin(t * 2.2) * 0.025;
      lean.scale.set(1, 1, 1);
      parts.head.rotation.set(Math.sin(t * 1.6) * 0.05, Math.sin(t * 1.1) * 0.22, 0);
      parts.arms[1].rotation.z = 0.55 + Math.max(0, Math.sin(t * 2.5)) * 1.6;
      parts.arms[0].rotation.z = -0.55;
    } else if (this.mode === 'aim') {
      lean.rotation.set(this.pull.power * 0.22, 0, -this.pull.aimX * 0.14);
      lean.position.y = -this.pull.power * 0.06;
      lean.scale.set(1 + this.pull.power * 0.06, 1 - this.pull.power * 0.08, 1);
      parts.head.rotation.set(-this.pull.power * 0.14, this.pull.aimX * 0.35, 0);
      parts.arms[0].rotation.z = -0.95 - this.pull.power * 0.25;
      parts.arms[1].rotation.z = 0.95 + this.pull.power * 0.25;
    } else {
      const carvePump = !r.airborne && r.v > 4 ? Math.sin(t * (7 + speedK * 6)) * 0.025 * (0.3 + Math.abs(r.a) * 1.4) : 0;
      const roll = clamp(-r.a * 0.6, -0.5, 0.5) * (1 - this.tired);
      let pitch = -0.16 * speedK + squash * 0.4 + this.tired * 0.14;
      if (r.airborne && !r.ended) pitch += clamp(airPitch * 0.18, -0.12, 0.1);
      if (r.stumble > 0) {
        lean.rotation.set(pitch + Math.sin(t * 28) * 0.22 * r.stumble, 0, roll + Math.sin(t * 35) * 0.38 * r.stumble);
      } else {
        lean.rotation.set(pitch, 0, roll);
      }
      const sy = Math.max(0.74, Math.min(1.18, 1 - squash * 0.72 + stretch * 0.45 - this.tired * 0.2));
      const sxz = 1 / Math.sqrt(sy);
      lean.scale.set(sxz, sy, sxz);
      lean.position.y = Math.abs(Math.sin(roll)) * 0.16 + (r.airborne ? 0.04 : -0.04 * speedK + carvePump - squash * 0.12);

      // 头部随弯道望向；飞起来时低头看落点
      const headYaw = clamp(-r.a * 0.5, -0.55, 0.55);
      parts.head.rotation.set(r.airborne ? 0.22 : this.tired * 0.3, headYaw * (1 - this.tired), roll * 0.25);

      // 装了扶手之后双手攥着扶手；没有扶手就张开保持平衡，飞起来时举高
      const holding = !!parts.gear.rail;
      const armOpen = r.airborne ? (holding ? 1.1 : 1.5) : holding ? 0.34 : 0.55 + Math.abs(r.a) * 0.32 + this.tired * 0.3;
      const k = Math.min(1, dt * 10);
      parts.arms[0].rotation.z += (-armOpen - parts.arms[0].rotation.z) * k;
      parts.arms[1].rotation.z += (armOpen - parts.arms[1].rotation.z) * k;
      const reach = r.airborne ? 0.35 : holding ? 0.18 : 0.85;
      parts.arms[1].rotation.x += (reach - parts.arms[1].rotation.x) * Math.min(1, dt * 8);
    }
    if (this.mode === 'hub' || this.mode === 'aim') {
      parts.arms[1].rotation.x += (0.3 - parts.arms[1].rotation.x) * Math.min(1, dt * 8);
      this.tired = 0;
    }
    if (parts.sled) {
      const sliding = this.mode === 'slide' || this.mode === 'over';
      // 雪橇不随上半身侧倾（不然盆沿会插进雪里），只跟着运动方向微微偏转、腾空时抬头
      const crabYaw = sliding ? (r.a - r.m) * 0.6 : 0;
      const noseLift = sliding && r.airborne ? 0.12 : 0;
      parts.sled.rotation.set(noseLift, crabYaw, 0);
    }
    // 雪橇部件的小动画：飞翼腾空时张开扇动、落地时收拢；磁力护环缓缓转
    const gear = parts.gear;
    if (gear.wings) {
      const fold = r.airborne ? 0 : 1;
      this.wingFold = (this.wingFold ?? 1) + (fold - (this.wingFold ?? 1)) * Math.min(1, dt * 6);
      gear.wings.forEach((wing, index) => {
        const side = index === 0 ? -1 : 1;
        const flap = r.airborne ? Math.sin(t * 2.4) * 0.05 + clamp(-r.vy * 0.012, -0.1, 0.14) : 0;
        wing.rotation.z = side * (0.16 + this.wingFold * 0.5 + flap);
        wing.rotation.y = side * this.wingFold * 0.5;
      });
    }
    if (gear.ring) {
      gear.ring.rotation.z = t * 1.2;
      gear.ring.material.opacity = 0.6 + Math.sin(t * 3) * 0.2 + (r.magnetT > 0 ? 0.2 : 0);
    }

    // 尾巴摆动、围巾随速度飘起
    parts.tailSegs.forEach((seg, k) => (seg.rotation.z = Math.sin(t * 3 + k * 0.6) * (0.12 + speedK * 0.1)));
    parts.scarfTail.rotation.x = -0.2 - speedK * 0.9 + Math.sin(t * 18) * 0.08 * speedK;
    parts.scarfTail.rotation.y = Math.sin(t * 7) * 0.2;

    // —— 道具特效 ——
    parts.flame.visible = r.rocketT > 0;
    if (r.rocketT > 0) {
      const f = 0.8 + Math.random() * 0.5;
      parts.flameCore.scale.set(1, f, 1);
      parts.flameOuter.scale.set(1, f * 1.1, 1);
    }
    parts.shield.visible = r.shield && this.mode !== 'hub';
    if (parts.shield.visible) parts.shield.material.opacity = 0.18 + Math.sin(t * 5) * 0.06;
    parts.magnetRing.visible = r.magnetT > 0;
    if (r.magnetT > 0) {
      parts.magnetRing.rotation.z = t * 4;
      parts.magnetRing.scale.setScalar(1 + Math.sin(t * 8) * 0.1);
    }

    // —— 影子：贴地，离地越高越淡越小 ——
    const groundH = this.world.groundHeight(s, d);
    this.track.toWorld(s, d, groundH + 0.05, this.shadow.position);
    const sh = Math.max(0.3, 1 - (h - groundH) * 0.12);
    this.shadow.scale.setScalar(sh);
    this.shadow.material.opacity = sh;
    this.shadow.rotation.order = 'YXZ';
    this.shadow.rotation.set(terrainPitch, yaw, 0); // 影子也顺着坡面倾斜，避免半截埋进雪里

    // —— 真实滑雪特效：定向刻雪雪浪、冰面冰晶碎屑、深雪粉浪、高速气流尾迹 ——
    if (this.mode === 'slide' && !this.paused && !r.ended) {
      if (grounded) {
        this.trail.push(this.track.toWorld(s, d, groundH, this.tmp2), yaw, s);
        const carvePower = Math.abs(r.a) + r.slip * 1.4;
        if (carvePower > 0.22 && r.v > 4.5 && Math.random() < Math.min(0.95, 0.35 + carvePower * 0.65)) {
          const outSide = r.a === 0 ? (Math.random() < 0.5 ? -1 : 1) : -Math.sign(r.a);
          const hd = this.track.headingAt(s);
          const sprayV = Math.min(9, 2.4 + r.v * 0.16);
          this.track.toWorld(s - 0.25, d + outSide * 0.45, groundH + 0.12, this.tmp2);
          this.particles.emit(this.tmp2, {
            n: 3,
            color: SPRAY[r.surface] || 0xffffff,
            speed: 1.8,
            up: 2.0 + r.v * 0.06,
            size: r.surface === 'ice' ? 0.22 : 0.34,
            life: 0.55,
            dir: { x: Math.cos(hd) * outSide * sprayV, z: Math.sin(hd) * outSide * sprayV },
          });
        }
        if (r.v > 20 && Math.random() < 0.45) {
          this.track.toWorld(s - 0.7, d + (Math.random() - 0.5) * 0.4, groundH + 0.08, this.tmp2);
          this.particles.emit(this.tmp2, { n: 2, color: 0xf4f9ff, speed: 1.5, up: 1.4, size: 0.24, life: 0.4, grav: 0.5 });
        }
        if (r.surface === 'deep' && r.v > 2 && Math.random() < 0.65) {
          this.particles.emit(this.track.toWorld(s, d, 0.3, this.tmp2), { n: 4, speed: 3.4, up: 3.4, size: 0.44, life: 0.65 });
        }
      }
      if (r.feverT > 0 && Math.random() < 0.65) {
        this.track.toWorld(s - 0.5, d, vis + 0.45, this.tmp2);
        this.particles.emit(this.tmp2, { n: 2, color: 0xffd54f, speed: 2, up: 1.5, size: 0.24, life: 0.45, grav: 0.1 });
      }
      if (r.rocketT > 0) {
        this.track.toWorld(s - 0.9, d, vis + 0.65, this.tmp2);
        this.particles.emit(this.tmp2, { n: 3, color: Math.random() < 0.5 ? 0xff9100 : 0xffd740, speed: 1.5, up: 1, size: 0.35, life: 0.35, grav: -0.3 });
      }
      if (r.wind && Math.random() < 0.5) {
        this.track.toWorld(s + 6 + Math.random() * 10, d - Math.sign(r.wind) * 8, 0.5 + Math.random() * 2, this.tmp2);
        this.particles.emit(this.tmp2, { n: 1, speed: 0.5, up: 0.3, size: 0.25, life: 1.2, grav: 0, dir: this.windDir(s, r.wind) });
      }
    }
    // 夜间暖光跟随猫
    if (this.catLight.intensity > 0) this.track.toWorld(s + 2, d, vis + 3, this.catLight.position);
  }

  /**
   * 侧风方向向量（世界坐标），用于雪雾粒子
   * @param {number} s 位置 @param {number} wind 风速
   */
  windDir(s, wind) {
    const hd = this.track.headingAt(s);
    return { x: Math.cos(hd) * wind * 3, z: Math.sin(hd) * wind * 3 };
  }

  /**
   * 摆放提绳：滑行时从雪橇前端的拖环连到右手，中间自然下垂；站在弹弓前时绕成一圈收在盆沿上。
   * 绳子一头在雪橇上、一头在身体上，所以按整体（root）的坐标来算
   */
  updateRope() {
    const { lean, parts } = this.cat;
    const { sled, rope, ropeSegs, arms } = parts;
    rope.visible = true;
    // 拖环的位置
    _ropeA.set(SLED.grip[0], SLED.grip[1], SLED.grip[2]).applyEuler(sled.rotation).add(sled.position);
    if (this.mode === 'slide' || this.mode === 'over') {
      // 右手的位置：手臂自身的姿态，再跟着上半身一起侧倾
      _ropeB.set(0, -0.435, 0).applyEuler(arms[1].rotation).add(arms[1].position).applyEuler(lean.rotation).add(lean.position);
      const sag = this.run.airborne ? 0.22 : 0.08; // 腾空时绳子松，垂得多
      const n = ropeSegs.length;
      for (let k = 0; k < n; k++) {
        _ropeP.lerpVectors(_ropeA, _ropeB, k / n);
        _ropeQ.lerpVectors(_ropeA, _ropeB, (k + 1) / n);
        _ropeP.y -= Math.sin((Math.PI * k) / n) * sag;
        _ropeQ.y -= Math.sin((Math.PI * (k + 1)) / n) * sag;
        placeBetween(ropeSegs[k], _ropeP, _ropeQ);
      }
      return;
    }
    // 收在盆沿前：从拖环出发，沿一个小圆绕一圈
    const n = ropeSegs.length;
    const coil = (f, out) =>
      out.set(0.05 + Math.sin(f * Math.PI * 2) * 0.08, SLED.grip[1] + 0.02 + f * 0.02, -0.62 + Math.cos(f * Math.PI * 2) * 0.07)
        .applyEuler(sled.rotation)
        .add(sled.position);
    _ropeP.copy(_ropeA);
    for (let k = 0; k < n; k++) {
      coil((k + 1) / n, _ropeQ);
      placeBetween(ropeSegs[k], _ropeP, _ropeQ);
      _ropeP.copy(_ropeQ);
    }
  }

  /** 更新弹弓绳子和瞄准虚线（零每帧分配；滑离起点 45 米后自动跳过） */
  updateSling() {
    const aiming = this.mode === 'hub' || this.mode === 'aim';
    if (!aiming && this.run.s > 45) return;
    for (const o of this.world.slingPosts.children) if (o.name === 'slingGem') o.rotation.y = this.time * 1.5;
    const span = this.world.slingSpan * 0.5;
    this.track.toWorld(SLING.startS, -span, 1.25, _slingA);
    this.track.toWorld(SLING.startS, span, 1.25, _slingB);
    if (aiming) {
      const p = this.slingCatPos();
      this.track.toWorld(p.s - 0.35, p.d, 1.0, _slingPouch);
    } else {
      const wob = Math.sin(this.run.t * 40) * Math.exp(-this.run.t * 4) * 0.6;
      this.track.toWorld(SLING.startS + wob, 0, 1.0, _slingPouch);
    }
    placeBetween(this.ropeL, _slingA, _slingPouch);
    placeBetween(this.ropeR, _slingB, _slingPouch);

    const show = this.mode === 'aim' && this.pull.power > 0.05;
    const p = this.slingCatPos();
    const ang = -this.pull.aimX * SLING.maxAim;
    const sweet = this.pull.power >= PHYS.perfectLaunchLow && this.pull.power <= PHYS.perfectLaunchHigh;
    for (let k = 0; k < this.aimDots.length; k++) {
      const dot = this.aimDots[k];
      dot.visible = show && k < 3 + this.pull.power * 7;
      if (!dot.visible) continue;
      const dist = 2.5 + k * 2.2;
      this.track.toWorld(p.s + Math.cos(ang) * dist, p.d + Math.sin(ang) * dist, 0.25, dot.position);
      dot.scale.setScalar((1 - k * 0.06) * (sweet ? 1.2 : 1));
    }
    if (show && this.aimDots[0]) this.aimDots[0].material.color.setHex(sweet ? 0xffd54f : 0xffffff);
  }

  /**
   * 相机跟随
   * @param {number} dt 帧间隔
   */
  updateCamera(dt) {
    const r = this.run;
    const tr = this.track;
    let k = 4; // 跟随灵敏度
    if (this.mode === 'hub') {
      if (this.previewSpin) {
        // 商店预览：下半屏被商店面板挡住，所以把视线压低，让猫出现在屏幕上半部分
        tr.toWorld(SLING.startS + 4.6, 0, 1.8, this.camPosTarget);
        tr.toWorld(SLING.startS, 0, -1.3, this.camLookTarget);
      } else {
        // 站在猫前方，回头看猫的脸
        tr.toWorld(SLING.startS + 4.4, 1.1, 2.0, this.camPosTarget);
        tr.toWorld(SLING.startS, -0.2, 1.2, this.camLookTarget);
      }
      k = 3;
    } else if (this.mode === 'aim') {
      // 相机固定在弹弓后方：往后拉时猫会靠近镜头，更有“蓄力”的感觉
      const p = this.slingCatPos();
      tr.toWorld(SLING.startS - 9, p.d * 0.3, 3.4, this.camPosTarget);
      tr.toWorld(SLING.startS + 16, p.d * 0.2, 0.2, this.camLookTarget);
      k = 3;
    } else {
      // 速度越快镜头拉得越远、看得越远；飞起来时跟着一起抬升
      const speed = Math.min(1, r.v / 40);
      const back = 7.2 + 3.4 * speed;
      const look = 9 + 9 * speed;
      const lift = 4.2 + 1.6 * speed;
      const height = Math.max(-3, r.h);
      tr.toWorld(r.s - back, r.d * 0.76, lift, this.camPosTarget);
      tr.toWorld(r.s + look, r.d * 0.88, 0.45, this.camLookTarget);
      const feet = tr.heightAt(r.s) + height;
      const behind = tr.heightAt(r.s - back);
      // 按世界高度跟随：身后陡坡抬高镜头，飞过洼地时镜头跟着离地高度走
      this.camPosTarget.y = Math.min(behind + lift + 6, Math.max(behind + lift, feet + lift));
      // 上坡的时候视线往上抬，看得见坡顶还有多远（最多再抬 5 米，免得镜头仰得发晕）
      const rise = Math.min(5, Math.max(0, tr.heightAt(r.s + look) - tr.heightAt(r.s)) * 0.6);
      this.camLookTarget.y = Math.min(feet + 4.5 + rise, Math.max(feet - 5.5, this.camLookTarget.y + (Math.max(0, height) * 0.6)));
      k = 6.5 + 4 * speed; // 谷底、坡顶这些坡度变化快的地方，镜头跟得稍微慢一点，不会绕着猫上下翻
    }
    const f = 1 - Math.exp(-k * dt);
    this.camera.position.lerp(this.camPosTarget, f);
    this.camLook.lerp(this.camLookTarget, f);
    // 首帧直接就位，避免从原点飞过来
    if (!this.camInit) {
      this.camera.position.copy(this.camPosTarget);
      this.camLook.copy(this.camLookTarget);
      this.camInit = true;
    }
    this.camera.lookAt(this.camLook);
    // 压弯镜头轻微侧倾（Camera Roll），增强贴弯沉浸感
    const targetRoll = this.mode === 'slide' && !r.ended ? -r.a * 0.075 : 0;
    this.camRoll += (targetRoll - this.camRoll) * Math.min(1, dt * 6);
    if (Math.abs(this.camRoll) > 0.0005) this.camera.rotateZ(this.camRoll);
    // 镜头震动
    if (this.shake > 0) {
      this.camera.position.x += (Math.random() - 0.5) * this.shake * 0.5;
      this.camera.position.y += (Math.random() - 0.5) * this.shake * 0.5;
      this.shake = Math.max(0, this.shake - dt * 2);
    }
    // 视野：竖屏时适当加宽；速度、火箭、心流越强视野越大；发射和翻过坡顶时再一下子张开一点，
    // 一秒左右退回去（越退越慢，像一口长气呼出去）
    this.viewKick = Math.max(0, this.viewKick - dt * 1.1);
    const speedFov = this.mode === 'slide' ? Math.min(14, r.v * 0.26) + (r.rocketT > 0 ? 6 : 0) + (r.feverT > 0 ? 4 : 0) : 0;
    const kick = Math.min(1, this.viewKick);
    const fov = this.baseFov + speedFov + kick * kick * 7;
    if (Math.abs(this.camera.fov - fov) > 0.05) {
      this.camera.fov += (fov - this.camera.fov) * Math.min(1, dt * 4);
      this.camera.updateProjectionMatrix();
    }
    // 阳光跟随相机，保证光照方向一致
    this.sun.position.copy(this.camera.position).add(this.tmp2.set(-30, 60, 20));
    this.sun.target.position.copy(this.camLook);
  }

  /** 窗口尺寸变化 */
  resize() {
    // 用画布的实际显示尺寸（CSS 已按 --app-h 修正过 iPhone 全屏高度）
    const { width: w, height: h } = platform.getSize();
    this.viewW = w;
    this.viewH = h; // 拉弓、摇杆的位移都按它换算
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // 竖屏手机：根据宽高比计算一个合适的竖直视野
    const v = (2 * Math.atan(Math.tan(deg(24)) / this.camera.aspect) * 180) / Math.PI;
    this.baseFov = Math.max(55, Math.min(80, v));
    this.camera.fov = this.baseFov;
    this.camera.updateProjectionMatrix();
    // 粒子大小换算：屏幕像素高度 / (2·tan(视野/2))，再乘像素比
    this.particles.points.material.uniforms.uScale.value = (h * this.renderer.getPixelRatio()) / (2 * Math.tan(deg(this.baseFov / 2)));
  }
}
