// =============================================================
// game.js —— 游戏核心：3D 渲染、相机、输入、单局流程
// 模式（mode）：
//   hub   主页：相机在猫正前方，猫在弹弓前待命
//   aim   拉弓：相机移到猫身后，按住向下拉，松手发射
//   slide 滑行：左右滑动控制方向
//   over  结束：等待结算弹窗
// 这个类不直接画界面：局内界面（hud）由外部传进来，这里只负责告诉它发生了什么。
// =============================================================
import * as THREE from '../../vendor/three.module.min.js';
import { SLING, runReward, CAT_SKINS, SKI_SKINS, JOY, getStats, deg, slingTier } from '../core/config.js';
import { getLevel, LEVEL_COUNT } from '../core/levels.js';
import { buildTrackData } from '../core/trackdata.js';
import { createRun, launch, stepRun, useRocket, useMagnet } from '../core/physics.js';
import { save, persist, addCoins } from '../core/storage.js';
import { track } from '../core/daily.js';
import { World } from '../render/track.js';
import { SLED, createCat, createRope, placeBetween, softDotTexture } from '../render/models.js';
import { Particles, Snowfall, SkiTrail } from '../render/effects.js';
import { sfx, updateSlide } from '../audio.js';
import { platform } from '../platform/index.js';

/** 物理固定步长（120Hz，保证不同帧率下手感一致） */
const FIXED_DT = 1 / 120;
/** 摆提绳时用的临时向量 */
const _ropeA = new THREE.Vector3();
const _ropeB = new THREE.Vector3();
const _ropeP = new THREE.Vector3();
const _ropeQ = new THREE.Vector3();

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
      new THREE.PlaneGeometry(1.6, 1.6).rotateX(-Math.PI / 2),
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
    this.input = { steer: 0 };
    this.keys = { left: false, right: false };
    this.pull = { active: false, x0: 0, y0: 0, power: 0, aimX: 0, lastBeep: 0 };
    // 滑行摇杆：cx/cy = 圆环中心（屏幕像素），手指拖出圆环时圆环跟着手指走
    this.steerTouch = { id: null, cx: 0, cy: 0 };
    this.previewSpin = false; // 商店预览：猫原地转圈
    this.tmp = new THREE.Vector3();
    this.tmp2 = new THREE.Vector3();
    this.onEnd = null; // 结算回调（ui.js 设置）

    this.bindInput();
    this.resize();
  }

  // -----------------------------------------------------------
  // 关卡与角色
  // -----------------------------------------------------------

  /**
   * 加载关卡：重建场景
   * @param {number} id 关卡号
   */
  loadLevel(id) {
    if (this.world) this.world.dispose();
    this.levelId = id;
    this.level = getLevel(id);
    this.track = buildTrackData(this.level);
    this.world = new World(this.scene, this.level, this.track);
    this.applyTheme(this.level.chapter);
    this.rebuildCat();
    this.resetRun();
  }

  /**
   * 根据地图主题设置天空、雾、灯光、飘雪
   * @param {object} ch 地图配置
   */
  applyTheme(ch) {
    this.scene.background = new THREE.Color(ch.sky);
    this.scene.fog = new THREE.Fog(ch.fog, ch.night ? 30 : 60, ch.night ? 170 : 300);
    // 弹弓外观随升级等级变化
    this.refreshSling();
    if (ch.night) {
      this.hemi.color.set(0x8fa3d9);
      this.hemi.groundColor.set(0x1c2640);
      this.hemi.intensity = 1.1;
      this.sun.color.set(0xb0c0ff);
      this.sun.intensity = 0.7;
      this.catLight.intensity = 30;
      this.snow.active = ch.flakes ?? 1;
    } else {
      this.hemi.color.set(0xffffff);
      this.hemi.groundColor.set(ch.ground ?? 0x8fa6bf);
      this.hemi.intensity = 1.8;
      this.sun.color.set(ch.sun ?? 0xffffff);
      this.sun.intensity = 2.0;
      this.catLight.intensity = 0;
      this.snow.active = ch.flakes ?? 0.2;
    }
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
   * 重建猫模型（换皮肤后调用）
   * @param {string} catId 猫咪皮肤 id（默认用已装备的）
   * @param {string} skiId 雪橇外观 id
   */
  rebuildCat(catId = save.equipped.cat, skiId = save.equipped.ski) {
    if (this.cat) {
      this.scene.remove(this.cat.root);
      this.cat.root.traverse((o) => o.geometry && o.geometry.dispose());
    }
    const cs = CAT_SKINS.find((s) => s.id === catId) || CAT_SKINS[0];
    const ks = SKI_SKINS.find((s) => s.id === skiId) || SKI_SKINS[0];
    this.cat = createCat(cs, ks);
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
      if (o.material && o.material.map) o.material.map.dispose();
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

  /** 重置一局：猫回到弹弓处 */
  resetRun() {
    this.stats = getStats(save.upgrades);
    this.run = createRun(this.track, this.level, this.stats, { shield: false });
    this.run.s = SLING.startS;
    this.run.d = 0;
    this.nextSign = 0;
    this.underCover = 0;
    this.itemState = {
      rocket: { show: false, count: 0, active: 0, used: false },
      magnet: { show: false, count: 0, active: 0, used: false },
    };
    this.pull.active = false;
    this.pull.power = 0;
    this.pull.aimX = 0;
    this.input.steer = 0;
    this.endTimer = 0;
    this.endResult = null;
    this.trail.reset();
    this.particles.clear();
    this.world.knockAnim.clear();
    this.hud.setPower(0);
  }

  // -----------------------------------------------------------
  // 模式切换（由 ui.js 调用）
  // -----------------------------------------------------------

  /** 进入主页模式 */
  toHub() {
    this.mode = 'hub';
    this.paused = false;
    this.camInit = false; // 相机直接切回起点，不要从终点一路飞回来
    this.resetRun();
    this.hud.show(false);
    updateSlide(0);
  }

  /** 从主页进入拉弓阶段 */
  startAim() {
    this.mode = 'aim';
    this.paused = false;
    this.previewSpin = false;
    this.hud.show(true);
    this.hud.setPhase('aim');
    this.hud.update(this.run, SLING.startS); // 清掉上一局留下的距离、金币、进度数字
    this.refreshItems();
  }

  /** 重新开始本关（直接进入拉弓阶段） */
  restart() {
    this.resetRun();
    this.startAim();
  }

  /** 暂停/继续 */
  setPaused(p) {
    this.paused = p;
    if (p) updateSlide(0);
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

  /** 绑定键盘输入（电脑上调试用：←/→ 转向，空格发射）。只有网页平台有 onKey */
  bindInput() {
    if (!platform.onKey) return;
    platform.onKey((key, down) => {
      if (key === 'ArrowLeft' || key === 'a') this.keys.left = down;
      if (key === 'ArrowRight' || key === 'd') this.keys.right = down;
      if (down && key === ' ' && this.mode === 'aim' && !this.paused) {
        this.pull.power = 1;
        this.doLaunch();
      }
    });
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
    } else if (this.mode === 'slide') {
      // 手指按下的位置就是摇杆圆环的中心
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
      this.moveJoy(p.x, p.y);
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
   * 圆形摇杆：手指相对圆环中心的横向偏移直接决定转向量（-1~1），做到“跟手”
   *   - 圆点跟着手指走，超出圆环就贴在圆环边上
   *   - 手指拖得比圆环还远时，圆环整体跟过去，这样往反方向一拨就能立刻转向
   * @param {number} x 手指屏幕坐标 x @param {number} y 手指屏幕坐标 y
   */
  moveJoy(x, y) {
    const st = this.steerTouch;
    const R = JOY.radius;
    let dx = x - st.cx, dy = y - st.cy;
    const dist = Math.hypot(dx, dy);
    if (dist > R) {
      // 圆环中心沿着手指方向拖过去，让手指正好停在圆环边上
      const k = (dist - R) / dist;
      st.cx += dx * k;
      st.cy += dy * k;
      dx = x - st.cx;
      dy = y - st.cy;
    }
    // 死区之外线性映射：推多少转多少
    const raw = dx / R;
    const mag = Math.max(0, Math.abs(raw) - JOY.dead) / (1 - JOY.dead);
    this.input.steer = Math.sign(raw) * Math.min(1, mag);
    this.hud.joy(true, st.cx, st.cy, dx, dy);
  }

  /** 松手发射 */
  doLaunch() {
    const { s, d } = this.slingCatPos();
    // 护盾：开局携带且有库存则消耗一个
    if (save.carry.shield && save.items.shield > 0) {
      save.items.shield--;
      this.run.shield = true;
      persist();
    }
    launch(this.run, this.pull.power, -this.pull.aimX * SLING.maxAim, s, d);
    this.task('play', 1); // 每日任务：出发滑雪次数
    this.mode = 'slide';
    this.pull.power = 0;
    this.hud.setPower(0);
    this.hud.setPhase('slide');
    if (this.level.avalanche) this.hud.toast('雪崩来了，保持速度！', 'bad');
    this.refreshItems();
    sfx.launch();
    // 发射时扬起一阵雪
    this.track.toWorld(s, d, 0.2, this.tmp);
    this.particles.emit(this.tmp, { n: 30, speed: 5, up: 3, size: 0.35, life: 0.9 });
    // 3 秒后自动收起操作提示
    clearTimeout(this.hintTimer);
    this.hintTimer = setTimeout(() => this.mode === 'slide' && this.hud.hint(null), 3000);
  }

  /** 拉弓时猫所在的赛道坐标 */
  slingCatPos() {
    const p = this.pull.power;
    return { s: SLING.startS - p * SLING.maxPullBack, d: this.pull.aimX * p * 2.2 };
  }

  // -----------------------------------------------------------
  // 道具
  // -----------------------------------------------------------

  /** 刷新道具按钮状态 */
  refreshItems() {
    const st = this.itemState;
    for (const k of ['rocket', 'magnet']) {
      st[k].count = save.items[k];
      st[k].show = this.mode === 'slide' && save.carry[k] && (save.items[k] > 0 || st[k].used);
      st[k].active = k === 'rocket' ? this.run.rocketT : this.run.magnetT;
    }
    this.hud.setItems(st);
  }

  /**
   * 使用道具（HUD 按钮回调）
   * @param {'rocket'|'magnet'} key 道具
   */
  useItem(key) {
    const st = this.itemState[key];
    if (this.mode !== 'slide' || this.paused || st.used || save.items[key] <= 0 || this.run.ended) return;
    save.items[key]--;
    persist();
    st.used = true;
    if (key === 'rocket') {
      useRocket(this.run);
      this.task('rocket', 1); // 每日任务：使用火箭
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
    this.world.sync(this.run, this.time, this.paused ? 0 : dt);
    this.snow.wind = this.run.wind * 0.8;
    this.snow.update(this.camera, this.paused ? 0 : dt);
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * 推进物理并处理事件
   * @param {number} dt 帧间隔
   */
  stepPhysics(dt) {
    // 键盘转向（电脑调试）
    if (this.keys.left || this.keys.right) this.input.steer = (this.keys.right ? 1 : 0) - (this.keys.left ? 1 : 0);
    else if (this.steerTouch.id === null) this.input.steer = 0;
    const ev = [];
    this.acc += dt;
    while (this.acc >= FIXED_DT) {
      stepRun(this.run, this.input, FIXED_DT, ev);
      this.acc -= FIXED_DT;
    }
    ev.forEach((e) => this.handleEvent(e));
    const r = this.run;
    if (this.mode === 'slide') {
      this.hud.update(r, SLING.startS);
      this.showRouteSign();
      this.refreshItems();
      updateSlide(r.airborne || r.ended ? 0 : r.v, r.surface);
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

  /** 按行进速度预告分岔；离开关卡、重开或倒计时结束后不残留异步提示。 */
  showRouteSign() {
    const run = this.run;
    const deck = this.level.structures[this.nextSign];
    if (!deck || deck.s0 - run.s > Math.max(40, run.v * 1.9)) return;
    this.nextSign++;
    const side = deck.d < 0 ? '左' : '右';
    if (deck.h < 0.12) this.hud.toast(`靠${side}走木桥！`, 'gold');
    else if (deck.rise && deck.type === 'roof') this.hud.toast(`${side}侧雪坡可上屋顶`, 'good');
    else if (deck.rise) this.hud.toast(`${side}侧高道 · 另一侧缓行`, 'good');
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
        this.hud.toast(`小鱼干 ${r.fishCount}/3`, 'gold');
        this.particles.emit(catPos, { n: 20, color: 0xffb74d, speed: 4, up: 4, size: 0.3, life: 0.8, grav: 0.4 });
        break;
      case 'hit':
        sfx.hit();
        this.shake = 0.6;
        this.hud.toast('哎呀！', 'bad');
        this.particles.emit(catPos, { n: 28, speed: 5, up: 4, size: 0.4, life: 0.9 });
        platform.vibrate(60);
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
        this.task('air', 1); // 每日任务：腾空次数
        break;
      case 'hop':
        // 冲过坡顶腾空：小跳，不播放大跳台音效
        sfx.jump(0.5);
        this.task('air', 1);
        break;
      case 'land': {
        // 冲击越大，震屏和扬雪越明显；轻轻落地几乎没有震动
        this.trail.reset();
        const k = Math.min(1, (e.v || 0) / 8);
        if (k > 0.15) sfx.land();
        this.shake = Math.max(this.shake, 0.3 * k);
        if (e.perfect) this.hud.toast('完美落地！', 'gold');
        this.particles.emit(this.track.toWorld(r.s, r.d, r.h + 0.1, this.tmp2), { n: Math.round(4 + 16 * k), speed: 4, up: 2, size: 0.35, life: 0.7 });
        break;
      }
      case 'avalanche':
        this.shake = 0.65;
        this.hud.toast('被雪崩追上了！', 'bad');
        this.particles.emit(catPos, { n: 55, speed: 8, up: 5, size: 1.1, life: 1 });
        break;
      case 'fall':
        sfx.fall();
        this.hud.toast('掉下去了！', 'bad');
        break;
      case 'fence':
        if (Math.random() < 0.3) this.particles.emit(this.track.toWorld(r.s, r.d, 0.2, this.tmp2), { n: 2, speed: 2, up: 2, size: 0.3, life: 0.5 });
        break;
      case 'finish':
        sfx.win();
        this.hud.toast('冲过终点！', 'gold');
        // 彩色纸屑
        [0xff5252, 0xffd740, 0x69f0ae, 0x40c4ff, 0xe040fb].forEach((c) =>
          this.particles.emit(catPos, { n: 14, color: c, speed: 9, up: 8, size: 0.3, life: 1.6, grav: 0.5, spread: 3 })
        );
        break;
      case 'end':
        this.mode = 'over';
        this.endTimer = 0;
        this.hud.setPhase('over');
        updateSlide(0);
        if (e.reason !== 'finish') sfx.lose();
        this.endResult = this.settle();
        break;
    }
  }

  /**
   * 结算本局：计算金币、星星，写入存档
   * @returns {object} 结算结果（给结算弹窗显示）
   */
  settle() {
    const r = this.run;
    const id = this.levelId;
    const finished = r.endReason === 'finish';
    const total = this.level.finishS - SLING.startS;
    const dist = Math.max(0, Math.round(Math.min(r.maxS, this.level.finishS) - SLING.startS));
    const stars = finished ? r.fishCount : 0;
    const prev = save.stars[id] || 0;
    const newStars = Math.max(0, stars - prev);
    // 实际结算与金币平衡模拟共用同一个计价函数。
    const coins = runReward({ dist, id, finished, newStars, coinCount: r.coinCount, fishCount: r.fishCount,
      perfectCount: r.perfectCount, coinMul: this.stats.coinMul });
    addCoins(coins);
    // 每日任务统计
    this.task('coins', r.coinCount);
    this.task('fish', r.fishCount);
    this.task('dist', dist);
    if (finished) this.task('finish', 1);
    if (finished && stars === 3) this.task('stars3', 1);
    if (finished) {
      save.stars[id] = Math.max(prev, stars);
      if (id >= save.unlocked && id < LEVEL_COUNT) save.unlocked = id + 1;
    }
    persist();
    return {
      levelId: id,
      finished,
      reason: r.endReason,
      dist,
      total: Math.round(total),
      coinCount: r.coinCount,
      fishCount: r.fishCount,
      perfectCount: r.perfectCount,
      stars,
      newStars,
      coins,
      isLast: id >= LEVEL_COUNT,
    };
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
    const vis = h + (grounded ? this.world.rampOffset(s, d) : 0);
    this.track.toWorld(s, d, vis, root.position);
    const heading = this.track.headingAt(s);
    const rel = this.mode === 'slide' || this.mode === 'over' ? r.a : -this.pull.aimX * SLING.maxAim * this.pull.power;
    const yaw = -(heading + rel);

    // —— 贴合路面的前后倾角：雪橇要顺着坡面，否则在起伏路上板头/板尾会插进雪里 ——
    //   在猫前后各 0.7 米处取路面高度，算出坡面倾角（正 = 前方高、抬头）
    const ca = Math.cos(rel), sa = Math.sin(rel);
    // 雪板与影子使用角色真正站立的那一层，不跨屋檐去采样下方的街道。
    const contact = grounded ? { id: r.surfaceId, h: vis } : this.track.groundAt(s, d, h);
    const groundY = (ss, dd) => this.track.heightAt(ss) + this.track.surfaceHeight(ss, dd, contact?.id) + this.world.rampOffset(ss, dd);
    const terrainPitch = Math.atan2(groundY(s + ca * 0.7, d + sa * 0.7) - groundY(s - ca * 0.7, d - sa * 0.7), 1.4);
    // 空中：身体顺着飞行轨迹微微抬头/低头
    const targetPitch = grounded ? terrainPitch : Math.max(-0.5, Math.min(0.5, Math.atan2(r.vy, Math.max(4, r.v)) * 0.6));
    this.catPitch = (this.catPitch || 0) + (targetPitch - (this.catPitch || 0)) * Math.min(1, dt * (grounded ? 18 : 5));
    root.rotation.order = 'YXZ'; // 先转朝向，再沿自身前后方向俯仰
    root.rotation.set(this.catPitch, yaw, 0);

    // 商店预览：原地转圈展示
    if (this.mode === 'hub' && this.previewSpin) root.rotation.y = yaw + t * 1.2;

    // —— 姿态 ——
    const speedK = Math.min(1, r.v / 25);
    if (this.mode === 'hub') {
      // 待机：轻轻上下呼吸，挥动右手
      lean.rotation.set(0, 0, 0);
      lean.position.y = Math.sin(t * 2.2) * 0.02;
      parts.arms[1].rotation.z = 0.55 + Math.max(0, Math.sin(t * 2.5)) * 1.6;
      parts.arms[0].rotation.z = -0.55;
    } else if (this.mode === 'aim') {
      // 拉弓：身体后仰
      lean.rotation.set(this.pull.power * 0.15, 0, 0);
      lean.position.y = 0;
      parts.arms[0].rotation.z = -0.9;
      parts.arms[1].rotation.z = 0.9;
    } else {
      // 滑行：向转弯方向侧身，速度越快身体越压低
      //   侧身只作用在上半身（lean），雪橇单独贴地，所以滑刀不会插进雪里
      let roll = Math.max(-0.4, Math.min(0.4, -r.a * 0.6));
      let pitch = -0.15 * speedK;
      if (r.stumble > 0) {
        roll += Math.sin(t * 35) * 0.35 * r.stumble;
        pitch += Math.sin(t * 28) * 0.2 * r.stumble;
      }
      if (r.falling) {
        roll += t * 8;
        pitch += t * 5;
      }
      lean.rotation.set(pitch, 0, roll);
      // 侧倾时以脚底为轴，外侧的脚会往下压；把身体抬高一点，保证脚始终踩在板面上而不是陷进雪里
      lean.position.y = Math.abs(Math.sin(roll)) * 0.17 + (r.airborne ? 0 : -0.04 * speedK);
      // 空中张开双臂
      const armOpen = r.airborne ? 1.4 : 0.55;
      parts.arms[0].rotation.z += (-armOpen - parts.arms[0].rotation.z) * Math.min(1, dt * 8);
      parts.arms[1].rotation.z += (armOpen - parts.arms[1].rotation.z) * Math.min(1, dt * 8);
    }
    // 右手向前伸出去握雪橇的提绳（腾空时收回一些）
    const reach = this.mode === 'slide' || this.mode === 'over' ? (r.airborne ? 0.35 : 0.85) : 0.3;
    parts.arms[1].rotation.x += (reach - parts.arms[1].rotation.x) * Math.min(1, dt * 8);
    // 雪橇：只做很小的立刃角，并稍微抬高避免滑刀穿进地面
    if (parts.sled) {
      if (r.falling) {
        // 掉下悬崖：雪橇跟着身体一起翻滚
        parts.sled.rotation.copy(lean.rotation);
      } else {
        const edge = this.mode === 'slide' || this.mode === 'over' ? lean.rotation.z * 0.18 : 0;
        parts.sled.rotation.set(0, 0, edge);
        parts.sled.position.y = Math.abs(Math.sin(edge)) * 0.2;
      }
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

    // —— 影子：贴地，跳得越高越淡越小 ——
    const groundH = contact?.h ?? 0;
    this.track.toWorld(s, d, groundH + 0.05, this.shadow.position);
    const sh = Math.max(0.3, 1 - (h - groundH) * 0.12);
    this.shadow.scale.setScalar(sh);
    this.shadow.material.opacity = r.falling || !contact ? 0 : sh;
    this.shadow.rotation.order = 'YXZ';
    this.shadow.rotation.set(terrainPitch, yaw, 0); // 影子也顺着坡面倾斜，避免半截埋进雪里

    // —— 滑行特效：雪橇划痕、转弯扬雪、火箭尾焰粒子、侧风雪雾 ——
    if (this.mode === 'slide' && !this.paused) {
      if (grounded && !r.falling) {
        this.trail.push(this.track.toWorld(s, d, groundH, this.tmp2), yaw);
        if (Math.abs(r.a) > 0.25 && r.v > 6 && Math.random() < 0.6) {
          const side = Math.sign(r.a);
          this.track.toWorld(s, d + side * 0.4, groundH + 0.1, this.tmp2);
          this.particles.emit(this.tmp2, { n: 2, speed: 2.5, up: 2.5, size: 0.3, life: 0.5 });
        }
        if (r.surface === 'deep' && r.v > 2 && Math.random() < 0.5) {
          this.particles.emit(this.track.toWorld(s, d, 0.3, this.tmp2), { n: 3, speed: 3, up: 3, size: 0.4, life: 0.6 });
        }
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
   * 摆放提绳：滑行时从雪橇前端的提绳环连到右手，中间自然下垂；站在弹弓前时盘在板面前端。
   * 绳子一头在雪橇上、一头在身体上，所以按整体（root）的坐标来算
   */
  updateRope() {
    const { lean, parts } = this.cat;
    const { sled, rope, ropeSegs, arms } = parts;
    rope.visible = true;
    // 提绳环的位置（雪橇可能略有倾斜和抬升）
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
    // 盘在板面前端：从提绳环出发，沿一个小圆绕一圈
    const n = ropeSegs.length;
    const coil = (f, out) =>
      out.set(0.05 + Math.sin(f * Math.PI * 2) * 0.08, SLED.grip[1] + 0.02 + f * 0.02, -0.44 + Math.cos(f * Math.PI * 2) * 0.07)
        .applyEuler(sled.rotation)
        .add(sled.position);
    _ropeP.copy(_ropeA);
    for (let k = 0; k < n; k++) {
      coil((k + 1) / n, _ropeQ);
      placeBetween(ropeSegs[k], _ropeP, _ropeQ);
      _ropeP.copy(_ropeQ);
    }
  }

  /** 更新弹弓绳子和瞄准虚线 */
  updateSling() {
    // 传说级弹弓：桩顶宝石缓缓旋转
    for (const o of this.world.slingPosts.children) if (o.name === 'slingGem') o.rotation.y = this.time * 1.5;
    const span = this.world.slingSpan / 2;
    const a = this.track.toWorld(SLING.startS, -span, 1.25, new THREE.Vector3());
    const b = this.track.toWorld(SLING.startS, span, 1.25, new THREE.Vector3());
    const pouch = new THREE.Vector3();
    const aiming = this.mode === 'hub' || this.mode === 'aim';
    if (aiming) {
      // 绳子勾在猫背后
      const p = this.slingCatPos();
      this.track.toWorld(p.s - 0.35, p.d, 1.0, pouch); // 挂在夹克背后
    } else {
      // 发射后绳子弹回并抖动
      const wob = Math.sin(this.run.t * 40) * Math.exp(-this.run.t * 4) * 0.6;
      this.track.toWorld(SLING.startS + wob, 0, 1.0, pouch);
    }
    placeBetween(this.ropeL, a, pouch);
    placeBetween(this.ropeR, b, pouch);

    // 瞄准虚线：显示发射方向，长度随力度变化
    const show = this.mode === 'aim' && this.pull.power > 0.05;
    const p = this.slingCatPos();
    const ang = -this.pull.aimX * SLING.maxAim;
    this.aimDots.forEach((dot, k) => {
      dot.visible = show && k < 3 + this.pull.power * 7;
      if (!dot.visible) return;
      const dist = 2.5 + k * 2.2;
      this.track.toWorld(p.s + Math.cos(ang) * dist, p.d + Math.sin(ang) * dist, 0.25, dot.position);
      dot.scale.setScalar(1 - k * 0.06);
    });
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
      // 提前收近镜头，直到镜头本身离开洞口才拉远。房屋旁保持同侧，避免视线穿墙。
      const speed = Math.min(1, r.v / 46);
      const cover = this.level.structures.find((deck) => deck.s0 < r.s + 12 + r.v * 0.35 && deck.s1 > r.s - 16 &&
        deck.h > 2 && r.h < deck.h - 0.5 && Math.abs(r.d - deck.d) < deck.w / 2 + 1.5);
      this.underCover += (Number(!!cover) - this.underCover) * (1 - Math.exp(-dt * 8));
      const back = 6.6 + 3.1 * speed - 3.4 * this.underCover;
      const look = 8 + 8 * speed - 4 * this.underCover;
      const height = Math.max(-3, r.h);
      const cameraD = r.d * (0.76 + this.underCover * 0.24);
      const lift = 3.6 + 1.45 * speed - 2.2 * this.underCover;
      tr.toWorld(r.s - back, cameraD, lift, this.camPosTarget);
      tr.toWorld(r.s + look, r.d * 0.88, 0.45, this.camLookTarget);
      // 飞过山谷时按世界高度跟随，不让身后陡坡或脚下突然变深的山谷把镜头拉走。
      const feet = tr.heightAt(r.s) + height;
      const ceiling = tr.ceilingAt(r.s - back, cameraD, height);
      const behind = tr.heightAt(r.s - back);
      this.camPosTarget.y = Math.min(behind + ceiling - 0.55, Math.max(behind + lift, feet + lift));
      if (r.surfaceId != null) this.camPosTarget.y = Math.max(this.camPosTarget.y, behind + height + lift);
      const horizon = this.camLookTarget.y + (r.surfaceId != null ? height : 0);
      this.camLookTarget.y = Math.min(feet + 4.5, Math.max(feet - 5.5, horizon));
      k = 7 + 4 * speed + 4 * this.underCover;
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
    // 镜头震动
    if (this.shake > 0) {
      this.camera.position.x += (Math.random() - 0.5) * this.shake * 0.5;
      this.camera.position.y += (Math.random() - 0.5) * this.shake * 0.5;
      this.shake = Math.max(0, this.shake - dt * 2);
    }
    // 视野：竖屏时适当加宽；速度越快视野越大，产生速度感
    const speedFov = this.mode === 'slide' ? Math.min(12, r.v * 0.3) + (r.rocketT > 0 ? 6 : 0) : 0;
    const fov = this.baseFov + speedFov;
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
