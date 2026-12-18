// =============================================================
// physics.js —— 滑行物理（纯逻辑，不依赖 Three.js，120Hz 固定步长，热点零分配）
// 所有计算都在“赛道坐标”(s 沿赛道, d 横向, h 离地高度) 中进行。
//
// 玩家只做一件事：转向。速度全部交给物理：
//   地面   a = g·sinθ − μ·g·cosθ − k·v² − 压弯刮雪损失       θ = 顺运动方向的坡角（下坡为正）
//   空中   抛体：沿程速度只吃空气阻力，竖直方向是 g·(1 − 滑翔系数)
//   起跳   沿坡速度按切线分解成 (沿程, 竖直)，动能不变
//   落地   速度矢量投影到坡面切线：落在下坡上保得住速度，砸在平地上损失更多
//   结果   初速 → 动能 → 能爬多高的反坡，天然绑定；冲不上去就在坡上停下，本局结束
// =============================================================
import { PHYS, ITEM_FX, SURFACES, LAKE_GRIP } from './config.js';
import { CHUNK_LEN, sliceRange } from './levels.js';

/** 身后仍参与判定的范围（米）：被撞飞的障碍还要播一会儿动画 */
const WINDOW_BACK = 22;
/** 身前预载的范围（米）：磁铁、跳台提前量的上限 */
const WINDOW_FRONT = 24;

/** 二分取出 [lo, hi) 里程内的实体（生成器里的数组已按里程排好序） */
const inRange = (list, lo, hi, key) => (list.length ? sliceRange(list, lo, hi, key) : []);

/**
 * 创建一局滑行的状态
 * @param {import('./trackdata.js').TrackData} track 赛道数据
 * @param {object} stats 升级换算后的手感参数（config.getStats）
 * @param {{shield?:boolean}} gear 本局携带的被动道具
 * @param {import('./trail.js').SledTrails|null} trails 雪橇滑痕（同一座山所有局共用：这一局的 + 上一局冻硬的）
 */
export function createRun(track, stats, gear = {}, trails = null) {
  const run = {
    track,
    stats,
    trails,
    t: 0, // 本局已进行的时间
    s: 0, // 沿赛道位置
    d: 0, // 横向位置
    h: 0, // 离地高度
    vy: 0, // 竖直速度
    v: 0, // 滑行速度（贴地时沿坡面，腾空后沿程）
    a: 0, // 滑盆的朝向（相对赛道方向，右为正）
    m: 0, // 实际运动方向（冰面上会滞后于朝向，产生打滑）
    slip: 0, // 侧滑角 |a - m|
    airborne: false, // 是否在空中
    airTime: 0, // 本次腾空时长
    airTotal: 0, // 本局累计腾空时长（结算奖励）
    longestAir: 0, // 单次最长的腾空时长
    combos: 0, // 腾空次数
    gateCount: 0, // 本局累计穿过旗门次数
    perfectCount: 0, // 完美落地次数
    perfectLaunch: false, // 是否触发完美弹射
    combo: 0, // 当前连击数
    maxCombo: 0, // 本局最高连击
    comboT: 0, // 连击维持倒计时
    feverCharge: 0, // 心流能量
    feverT: 0, // 心流极速剩余时间
    stumble: 0, // 踉跄剩余时间（期间无敌）
    shield: !!gear.shield, // 护盾是否生效
    rocketT: 0, // 火箭剩余时间
    magnetT: 0, // 磁铁剩余时间
    ended: false, // 本局是否结束
    endReason: '', // 'stop'
    stopT: 0, // 低速持续时间
    maxS: 0, // 最远距离（沿赛道计，含起点）
    coinCount: 0, // 吃到的金币数
    fishCount: 0, // 吃到的鱼干数
    topSpeed: 0, // 本局最高速度
    acc: 0, // 最近一步的沿程加速度（停住判定用）
    wind: 0, // 当前所受侧风
    surface: 'snow', // 当前地面：snow / ice / grass / rime / lake / deep（见 config.SURFACES）
    grip: stats.grip, // 当前抓地力（跟着路面变；机器人估算打滑用）
    frozen: false, // 此刻是否压在冻住的滑痕上
    // 身边窗口内的实体：直接引用生成器里的对象（和渲染、重开时的清标记共用同一份状态）
    coins: [],
    fish: [],
    obstacles: [],
    gates: [],
    boosts: [],
    ramps: [],
    springs: [],
    markers: [],
    _zones: [],
    _c0: -1,
    _c1: -1,
    // 滑动游标与复用缓存，彻底消除 120Hz 步进分配
    _coinCur: 0,
    _obsCur: 0,
    _gateCur: 0,
    _boostCur: 0,
    _zoneCur: 0,
    _zoneRes: { ice: false, deep: false, wind: 0 },
    _prev: { s: 0, d: 0, h: 0 },
  };
  refreshWindow(run);
  return run;
}

/**
 * 重新装载身边窗口内的实体。窗口跨到新的分块时才调用：单点元素按所在分块取，
 * 区域带可能从上一个分块延伸过来，多往前取一个分块再按重叠筛一遍。
 */
function refreshWindow(run) {
  const m = run.track.mountain;
  const c0 = Math.floor((run.s - WINDOW_BACK) / CHUNK_LEN);
  const c1 = Math.floor((run.s + WINDOW_FRONT) / CHUNK_LEN);
  const lo = c0 * CHUNK_LEN;
  const hi = (c1 + 1) * CHUNK_LEN;
  run._c0 = c0;
  run._c1 = c1;
  run.coins = inRange(m.coins, lo, hi);
  run.fish = inRange(m.fish, lo, hi);
  run.obstacles = inRange(m.obstacles, lo, hi);
  run.gates = inRange(m.gates, lo, hi);
  run.boosts = inRange(m.boosts, lo, hi);
  run.ramps = inRange(m.ramps, lo, hi);
  run.springs = inRange(m.springs, lo, hi);
  run.markers = inRange(m.markers, lo, hi);
  run._zones = inRange(m.zones, (c0 - 1) * CHUNK_LEN, hi, 's0').filter((z) => z.s1 > lo);
  run._coinCur = 0;
  run._obsCur = 0;
  run._gateCur = 0;
  run._boostCur = 0;
  run._zoneCur = 0;
}

/**
 * 弹弓发射：设置初速度和方向；落在甜点区时触发完美弹射
 * @param {object} run 本局状态
 * @param {number} power 力度 0~1
 * @param {number} aim 发射偏角（弧度，右为正）
 * @param {number} s 发射时所在的 s
 * @param {number} d 发射时所在的 d
 */
export function launch(run, power, aim, s, d) {
  run.s = s;
  run.d = d;
  const sweet = power >= PHYS.perfectLaunchLow && power <= PHYS.perfectLaunchHigh;
  run.perfectLaunch = sweet;
  run.v = run.stats.launchMax * power * (sweet ? PHYS.perfectLaunchBoost : 1);
  run.a = aim;
  run.m = aim;
}

/**
 * 计算动态障碍在 t 时刻的横向位置
 * @param {object} o 障碍
 * @param {number} t 时间
 */
export function obstacleD(o, t) {
  if (o.amp) return o.d + Math.sin(t * o.speed + o.phase) * o.amp; // 雪人/雪球：正弦摆动
  return o.d;
}

/** 叠加连击并推动心流能量槽（Fever） */
function addCombo(run, pts, ev) {
  const st = run.stats;
  run.combo += pts;
  if (run.combo > run.maxCombo) run.maxCombo = run.combo;
  run.comboT = 4.6 + (st.comboAdd || 0);
  if (run.feverT <= 0) {
    run.feverCharge += pts;
    const need = Math.max(3, PHYS.feverNeed - (st.feverStep || 0));
    if (run.feverCharge >= need) {
      run.feverCharge = 0;
      run.feverT = PHYS.feverTime + (st.feverAdd || 0);
      ev.push({ type: 'fever' });
    }
  }
}

/** 查询某位置所在的区域效果（复用 run._zoneRes，零分配 + 滑动游标） */
function zonesAt(run, s, d) {
  const res = run._zoneRes;
  res.ice = false;
  res.deep = false;
  res.wind = 0;
  const list = run._zones;
  const len = list.length;
  let cur = run._zoneCur;
  while (cur < len && list[cur].s1 < s - 2) cur++;
  run._zoneCur = cur;
  for (let i = cur; i < len; i++) {
    const z = list[i];
    if (z.s0 > s) break;
    if (s <= z.s1 && d >= z.d0 && d <= z.d1) {
      if (z.type === 'ice') res.ice = true;
      else if (z.type === 'deep') res.deep = true;
      else if (z.type === 'wind') res.wind += z.strength;
    }
  }
  return res;
}

/** 离地：v 从“沿坡”换成“沿程”，竖直分量来自坡面切线或弹跳装置，动能守恒。 */
function takeOff(run, slope, events, impulse = 0, kind = '') {
  const grade = slope * Math.cos(run.m);
  run.v /= Math.hypot(1, grade);
  run.vy = impulse || -grade * run.v;
  run.airTime = 0;
  run.airborne = true;
  run.combos++;
  events.push({ type: kind || (impulse ? 'jump' : 'hop') });
}

/** 落地时按相对坡面法向的冲击判定；顺着坡面落下来算完美落地，给一小口爆发加速。 */
function land(run, ground, events) {
  const slope = run.track.surfaceSlopeAt(run.s, run.d) * Math.cos(run.m);
  const normal = Math.hypot(1, slope);
  const impact = Math.abs(run.vy + slope * run.v) / normal;
  const sideways = Math.abs(run.a - run.m) > 0.38;
  const perfect = !sideways && impact < 7.8 && run.airTime > 0.32;
  if (perfect) run.perfectCount++;
  // 只保留沿坡面的动量（速度矢量点乘坡面切线）；横着落地会短暂打滑并损失一点速度
  const tangent = Math.max(run.v * 0.72, (run.v - slope * run.vy) / normal);
  let nextV = tangent * (sideways ? 0.9 : impact > 15 ? 0.94 : 1);
  if (perfect) nextV += PHYS.perfectBoost * (run.stats.perfMul || 1);
  run.v = nextV;
  if (sideways) {
    run.stumble = Math.max(run.stumble, 0.24);
    run.combo = 0;
  }
  run.h = ground;
  run.airborne = false;
  run.vy = 0;
  events.push({ type: 'land', v: impact, perfect, time: run.airTime });
}

/**
 * 竖直方向：贴地时跟着雪面/跳台/碗壁走，腾空时做抛体运动。
 * 坡顶弯离速度大于重力时自然腾空；弹跳垫直接给一份竖直速度。
 */
function advanceHeight(run, previous, slope, dt, events) {
  const track = run.track;
  const drop = track.heightAt(previous.s) - track.heightAt(run.s); // 路面基准在这两帧里下降了多少
  if (run.airborne) {
    const g = PHYS.G * (1 - (run.stats.glide || 0));
    run.airTime += dt;
    run.airTotal += dt;
    run.h += drop + run.vy * dt - g * dt * dt * 0.5;
    run.vy -= g * dt;
    const contact = track.landingAt(previous, run);
    if (contact) land(run, contact.h, events);
    return;
  }
  const rampH = track.rampHeightAt(run.s, run.d);
  run.h = track.bankAt(run.s, run.d) + rampH;

  // 弹跳垫（温泉泉眼 / 弹跳蘑菇）
  const springs = run.springs;
  for (let i = 0; i < springs.length; i++) {
    const spring = springs[i];
      if (spring.used) continue;
      if (previous.s < spring.s && run.s >= spring.s && Math.abs(run.d - spring.d) <= spring.w * 0.5) {
      spring.used = true;
      addCombo(run, 1, events);
      return takeOff(run, slope, events, spring.vy, 'jump');
    }
  }

  // 冲过坡顶：地面弯离速度大于重力时腾空。用即时切线，避免在陡坡上凭空增加动能。
  const forward = run.v * Math.cos(run.m) / Math.hypot(1, slope);
  if (rampH === 0 && track.canHop(run.s) && forward > PHYS.crestMinV && forward * forward * track.curvAt(run.s) > PHYS.crestK * PHYS.G) {
    const tangent = track.slopeAt(run.s);
    const next = run.s + forward * dt;
    // 分段插值中的局部斜率与两米平均曲率可能不同，确认下一步切线真的会离开雪面。
    if (track.heightAt(run.s) - tangent * forward * dt - PHYS.G * (1 - (run.stats.glide || 0)) * dt * dt * 0.5 > track.heightAt(next)) {
      takeOff(run, tangent, events);
    }
  }
}

/**
 * 推进一步物理（120Hz 固定步长调用，零对象分配）
 * @param {object} run 本局状态
 * @param {{steer?:number}} input 只有一项：steer 横向转向 -1~1
 * @param {number} dt 时间步长
 * @param {Array<object>} ev 事件输出数组（用于播放音效/特效）
 */
export function stepRun(run, input, dt, ev) {
  if (run.ended) return;
  const st = run.stats;
  const tr = run.track;
  const G = PHYS.G;
  run.t += dt;

  // 身边的实体窗口：跨分块才重新装载
  if (Math.floor((run.s - WINDOW_BACK) / CHUNK_LEN) !== run._c0 || Math.floor((run.s + WINDOW_FRONT) / CHUNK_LEN) !== run._c1) {
    tr.ensure(run.s + WINDOW_FRONT + 2);
    refreshWindow(run);
  } else if (tr.length < run.s + 3) tr.ensure(run.s);

  // ---------- 计时器 ----------
  if (run.stumble > 0) run.stumble = Math.max(0, run.stumble - dt);
  if (run.rocketT > 0) run.rocketT = Math.max(0, run.rocketT - dt);
  if (run.magnetT > 0) run.magnetT = Math.max(0, run.magnetT - dt);
  if (run.feverT > 0) run.feverT = Math.max(0, run.feverT - dt);
  if (run.comboT > 0) {
    run.comboT -= dt;
    if (run.comboT <= 0) {
      run.comboT = 0;
      run.combo = 0;
    }
  }

  // ---------- 区域与地面：路段给的路面 → 路面上的冰面 / 深雪带 → 冻住的滑痕 ----------
  const grounded = !run.airborne; // 这一步开始时是否贴地（起跳 / 落地在后面才结算）
  const zn = zonesAt(run, run.s, run.d);
  let kind = tr.surfaceAt(run.s);
  if (zn.ice) kind = 'ice';
  else if (zn.deep) kind = 'deep';
  // 雪面和草地上压到冻住的滑痕就按“冻住的滑痕”算（冰面、冻雨草坡本来就滑，深雪盖不住冰）
  run.frozen = grounded && (kind === 'snow' || kind === 'grass') && !!run.trails && run.trails.frozen(run.s, run.d);
  if (run.frozen) kind = 'trail';
  const surface = SURFACES[kind];
  run.surface = kind;
  run.wind = zn.wind;

  // ---------- 转向 ----------
  let steer = Math.max(-1, Math.min(1, input.steer || 0));
  if (run.stumble > 0) steer *= 0.2; // 踉跄时几乎不能控制
  let turnRate = st.turnRate * (grounded ? surface.turn : 1); // 冰面转不动，草地转得更狠
  if (run.airborne) turnRate *= PHYS.airSteer;
  const da = steer * st.maxAngle - run.a;
  run.a += Math.sign(da) * Math.min(Math.abs(da), turnRate * dt);
  // 运动方向追随朝向（抓地力越小，滞后越明显 = 打滑）：冰面 / 湖面用滑盆的冰面抓地力
  let grip = st.grip;
  if (run.airborne) grip *= PHYS.airGripScale;
  else if (surface.grip === 'ice') grip = st.iceGrip;
  else if (surface.grip === 'lake') grip = st.iceGrip * LAKE_GRIP;
  else grip *= surface.grip;
  run.grip = grip;
  run.m += (run.a - run.m) * Math.min(1, grip * dt);
  const slip = Math.abs(run.a - run.m);
  run.slip = slip;

  // ---------- 速度：重力沿坡分量、雪面摩擦、空气阻力、压弯刮雪 ----------
  const slope = tr.surfaceSlopeAt(run.s, run.d);
  // 横向爬上半管碗壁、U 形槽壁或弯道外侧坡时会受到向心回滑分力
  const ground = grounded;
  const crossSlope = ground && (tr.hasBanks || tr.hasCamber) ? tr.bankAt(run.s, run.d - 0.5) - tr.bankAt(run.s, run.d + 0.5) : 0;
  if (crossSlope) run.m += crossSlope * G * dt / Math.max(4, run.v);
  // 柔和弯道离心力：高速弯道给外侧离心趋势
  if (ground && tr.hasCamber && run.v > 7) {
    const curvH = tr.curvHAt(run.s);
    if (Math.abs(curvH) > 0.002) {
      const cent = Math.max(-PHYS.centrifugalMax, Math.min(PHYS.centrifugalMax, curvH * run.v * run.v * PHYS.centrifugalK));
      run.m -= (cent * dt) / Math.max(8, run.v);
    }
  }

  const grade = slope * Math.cos(run.m) + crossSlope * Math.sin(run.m);
  const scale = run.airborne ? 1 : 1 / Math.hypot(1, grade);
  let acc;
  if (run.airborne) {
    acc = -st.dragK * (st.airDragMul || 1) * run.v * run.v; // 空中只有空气阻力
  } else {
    let mu = st.mu * surface.mu; // 路面摩擦倍率：冰湖最滑，草地最涩
    if (kind === 'deep') mu += PHYS.deepSnowMu * (st.deepScale ?? 1);
    // 心流极速：雪面零摩擦。速度仍然只由重力和空气阻力决定，不会凭空加速。
    if (run.feverT > 0) mu = 0;
    const sa = Math.sin(run.a);
    const carveLoss = PHYS.carveK * 0.55 * sa * sa * run.v;
    const skidLoss = PHYS.skidK * slip * slip * run.v;
    acc =
      G * grade * scale - // 沿切线方向的重力分量
      G * mu * scale - // 雪面摩擦
      st.dragK * run.v * run.v - // 空气阻力
      carveLoss -
      skidLoss;
  }
  // 火箭助推（推进挂架使其更强）
  if (run.rocketT > 0 && run.v < st.vCap * ITEM_FX.rocketCapScale) acc += ITEM_FX.rocketAccel * (st.boostMul || 1);
  run.acc = acc;
  run.v = Math.max(0, Math.min(PHYS.vLimit, run.v + acc * dt));
  if (run.v > run.topSpeed) run.topSpeed = run.v;

  // ---------- 位移 ----------
  const prevS = run.s;
  const previous = run._prev;
  previous.s = prevS;
  previous.d = run.d;
  previous.h = run.h;
  run.s += run.v * scale * Math.cos(run.m) * dt;
  // 侧风：速度越快受风影响越明显（低速时减弱，避免被风钉死在护栏边）
  const windK = Math.max(0.25, Math.min(1, run.v / 16));
  run.d += (run.v * scale * Math.sin(run.m) + run.wind * windK) * dt;
  if (run.s > run.maxS) run.maxS = run.s;
  if (grounded && run.trails) run.trails.mark(run.s, run.d); // 贴地滑过的地方留下滑痕

  // ---------- 竖直方向（腾空 / 落地 / 跳台） ----------
  advanceHeight(run, previous, slope, dt, ev);

  // ---------- 跳台起飞（斜坡已连续抬升，过台唇自然腾空） ----------
  if (!run.airborne) {
    const ramps = run.ramps;
    for (let i = 0; i < ramps.length; i++) {
      const r = ramps[i];
      if (r.used) continue;
      const rEnd = r.s + r.len;
      if (prevS < rEnd && run.s >= rEnd && Math.abs(run.d - r.d) <= r.w * 0.5 + 0.35) {
        r.used = true;
        run.h = Math.max(run.h, tr.bankAt(run.s, run.d) + PHYS.rampHeight);
        takeOff(run, slope, ev, Math.min(PHYS.rampVyMax, run.v * PHYS.rampVyScale + PHYS.rampVyBase), 'jump');
        break;
      }
    }
  }

  // ---------- 加速带 ----------
  if (!run.airborne) {
    const boosts = run.boosts;
    for (let i = 0; i < boosts.length; i++) {
      const b = boosts[i];
      if (b.used) continue;
      if (run.s > b.s && run.s < b.s + b.len && Math.abs(run.d - b.d) < b.w * 0.5 + 0.4) {
        b.used = true;
        // 加速带只补一小口：能冲多高的坡，主要还是看滑盆自己的极速（升级给的动能）
        const add = Math.max(b.add ?? PHYS.boostAdd, run.v * PHYS.boostPct) * (st.boostMul || 1);
        run.v = Math.max(run.v, Math.min(run.v + add, st.vCap * PHYS.boostCapScale));
        ev.push({ type: 'boost' });
      }
    }
  }

  // ---------- 旗门回转（滑动游标） ----------
  const gates = run.gates;
  if (gates.length) {
    let gCur = run._gateCur;
    while (gCur < gates.length && gates[gCur].s < prevS - 2) gCur++;
    run._gateCur = gCur;
    for (let i = gCur; i < gates.length; i++) {
      const g = gates[i];
      if (g.s > run.s) break;
      if (!g.passed && prevS < g.s && run.s >= g.s && Math.abs(run.d - g.d) <= g.w * 0.5 + 0.45) {
        g.passed = true;
        run.gateCount++;
        run.v = Math.min(Math.max(run.v, st.vCap * 1.12), run.v + PHYS.gateBoost);
        addCombo(run, 1, ev);
        ev.push({ type: 'gate', gate: g });
      }
    }
  }

  // ---------- 里程牌：每 100 米报一次，里程碑拱门另行结算奖励 ----------
  const markers = run.markers;
  for (let i = 0; i < markers.length; i++) {
    const mk = markers[i];
    if (!mk.hit && prevS < mk.s && run.s >= mk.s) {
      mk.hit = true;
      ev.push({ type: 'marker', at: mk.at ?? mk.s, big: mk.big, biome: mk.biome });
    }
  }

  // ---------- 赛道边缘：雪堆护栏，挡住并减速，朝向被推回 ----------
  const half = tr.widthAt(run.s) * 0.5;
  if (Math.abs(run.d) > half - PHYS.catRadius) {
    run.d = Math.sign(run.d) * (half - PHYS.catRadius);
    if (Math.sign(run.m) === Math.sign(run.d)) {
      run.m *= -0.3;
      run.a *= 0.4;
    }
    if (!run.airborne) {
      run.v *= Math.pow(st.fenceKeep ?? PHYS.fenceSlow, dt); // 按时间衰减，和帧率无关
      ev.push({ type: 'fence' });
    }
  }

  // ---------- 障碍碰撞与擦边闪避（滑动游标） ----------
  const obsList = run.obstacles;
  const obsLen = obsList.length;
  let oCur = run._obsCur;
  while (oCur < obsLen && obsList[oCur].s < run.s - 5) oCur++;
  run._obsCur = oCur;
  for (let i = oCur; i < obsLen; i++) {
    const o = obsList[i];
    if (o.s > run.s + 5) break;
    if (o.knocked) continue;
    o.cd = obstacleD(o, run.t);
    const dd = run.d - o.cd;
    const dsx = run.s - o.s;
    const rr = o.r + PHYS.catRadius;
    if (run.h <= o.top && dd * dd + dsx * dsx <= rr * rr) {
      if (run.stumble > 0) continue; // 踉跄无敌期
      o.knocked = true;
      const ratio = Math.abs(dd) / Math.max(0.01, rr);
      if (run.shield) {
        run.shield = false;
        ev.push({ type: 'shield', o });
      } else if (ratio > PHYS.glanceRatio) {
        // 擦边蹭雪：只轻微减速并弹开，保留节奏不打断手感
        run.v *= st.glanceKeep || PHYS.glanceSlow;
        run.stumble = 0.2;
        run.d += (dd >= 0 ? 1 : -1) * 0.45;
        ev.push({ type: 'glance', o });
      } else {
        run.v *= st.hitKeep ?? PHYS.hitSlow;
        run.stumble = PHYS.stumbleTime;
        run.a *= 0.3;
        run.m *= 0.3;
        run.d += (dd >= 0 ? 1 : -1) * 0.6;
        run.combo = 0;
        ev.push({ type: 'hit', o });
      }
    } else if (!o.nearMissed && prevS < o.s && run.s >= o.s && run.v >= PHYS.nearMissSpeed && run.h <= o.top + 1.2) {
      const clearance = Math.abs(dd) - rr;
      if (clearance > 0 && clearance < PHYS.nearMissDist) {
        o.nearMissed = true;
        addCombo(run, 1, ev);
        ev.push({ type: 'nearmiss', o });
      }
    }
  }

  // ---------- 金币与鱼干 ----------
  collect(run, run.coins, PHYS.coinRadius, 'coin', ev, dt);
  collect(run, run.fish, PHYS.fishRadius, 'fish', ev, dt);

  // ---------- 停下判定：速度见底，而且重力接下来也带不动它（趴在反坡上，或者坡缓得抵不过摩擦） ----------
  if (!run.airborne && run.v < PHYS.stopSpeed) {
    if (run.acc <= 0.25) {
      run.stopT += dt;
      if (run.stopT > PHYS.stopHold) end(run, 'stop', ev);
    } else run.stopT = 0;
  } else run.stopT = 0;
}

/**
 * 拾取金币 / 鱼干：滑动游标只扫身边的一小段，磁铁范围内先吸过来再吃。
 * 被吸动的元素把原位记在 src 上，重开时 resetMountain() 会放回去。
 */
function collect(run, list, radius, kind, ev, dt) {
  const len = list.length;
  const catH = run.h + 0.8;
  const baseMag = run.stats.magnetAdd || 0;
  const magR = run.magnetT > 0 ? PHYS.magnetRadius + baseMag * 0.5 : run.feverT > 0 ? Math.max(4.8, baseMag) : baseMag;
  const magR2 = magR * magR;
  const maxAhead = Math.max(PHYS.magnetRadius + baseMag + 2, 10);
  for (let i = 0; i < len; i++) {
    const c = list[i];
    if (c.taken) continue;
    const ds = c.s - run.s;
    if (ds < -4) continue;
    if (ds > maxAhead) break; // 列表按里程排好序，后面的只会更远
    const dd = c.d - run.d;
    if (magR > 0 && !c.pulled) {
      const dh = c.h - catH;
      if (ds * ds + dd * dd + dh * dh < magR2) {
        c.pulled = true;
        c.src = { s: c.s, d: c.d, h: c.h };
      }
    }
    if (c.pulled) {
      const k = dt * 10 > 1 ? 1 : dt * 10;
      c.s += (run.s + 0.5 - c.s) * k;
      c.d += (run.d - c.d) * k;
      c.h += (catH - c.h) * k;
    }
    if (Math.abs(c.s - run.s) < radius && Math.abs(c.d - run.d) < radius && Math.abs(c.h - catH) < radius + 0.6) {
      c.taken = true;
      if (kind === 'coin') {
        run.coinCount += run.feverT > 0 ? 2 : 1;
        ev.push({ type: 'coin', item: c });
      } else {
        run.fishCount++;
        addCombo(run, 1, ev);
        ev.push({ type: 'fish', item: c });
      }
    }
  }
}

/** 结束本局 */
function end(run, reason, ev) {
  if (run.ended) return;
  run.ended = true;
  run.endReason = reason;
  ev.push({ type: 'end', reason });
}

/** 使用火箭 */
export function useRocket(run) {
  run.rocketT = ITEM_FX.rocketTime;
}

/** 使用磁铁 */
export function useMagnet(run) {
  run.magnetT = ITEM_FX.magnetTime;
}
