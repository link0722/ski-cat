// =============================================================
// physics.js —— 滑行物理（纯逻辑，不依赖 Three.js，120Hz 零 GC 热点）
// 所有计算都在“赛道坐标”(s 沿赛道, d 横向, h 离地高度) 中进行，
// 结合弯道曲率离心力、刻雪/侧滑力学、主动起跳、空中特技、旗门与心流连击。
// =============================================================
import { PHYS, ITEM_FX } from './config.js';

/**
 * 创建一局滑行的状态
 * @param {import('./trackdata.js').TrackData} track 赛道数据
 * @param {object} level 关卡数据
 * @param {object} stats 升级换算后的手感参数（config.getStats）
 * @param {{shield?:boolean}} gear 本局携带的被动道具
 */
export function createRun(track, level, stats, gear = {}) {
  const coins = level.coins.map((c) => ({ ...c, taken: false, pulled: false }));
  coins.sort((a, b) => a.s - b.s);
  const fish = level.fish.map((c) => ({ ...c, taken: false, pulled: false }));
  const obstacles = level.obstacles.map((o) => ({ ...o, knocked: false, nearMissed: false, cd: o.d }));
  obstacles.sort((a, b) => a.s - b.s);
  const gates = (level.gates || []).map((g) => ({ ...g, passed: false }));
  gates.sort((a, b) => a.s - b.s);
  const zones = (level.zones || []).slice().sort((a, b) => a.s0 - b.s0);

  return {
    track,
    level,
    stats,
    t: 0, // 本局已进行的时间
    s: 0, // 沿赛道位置
    d: 0, // 横向位置
    h: 0, // 离地高度
    vy: 0, // 竖直速度
    v: 0, // 滑行速度（标量）
    a: 0, // 猫的朝向（相对赛道方向，右为正）
    m: 0, // 实际运动方向（冰面上会滞后于朝向，产生打滑）
    slip: 0, // 侧滑角 |a - m|
    tuck: 0, // 抱团俯冲强度 0~1
    brake: 0, // 急刹刻雪强度 0~1
    airborne: false, // 是否在空中
    surfaceId: null, // null 为基础雪面，其他值为当前桥面或屋顶的编号
    airTime: 0,
    coyoteT: 0, // 离地宽容起跳时间
    jumpBufT: 0, // 落地前起跳输入缓冲
    trickSpin: 0, // 空中特技累计横向旋转弧度
    flipSpin: 0, // 空中空翻累计俯仰旋转弧度（长按跳跃键触发）
    airTricks: 0, // 本次腾空完成的完整特技/空翻次数
    trickCount: 0, // 本局累计空中特技次数
    gateCount: 0, // 本局累计穿过旗门次数
    perfectCount: 0, // 完美落地次数
    perfectLaunch: false, // 是否触发完美弹射
    combo: 0, // 当前连击数
    maxCombo: 0, // 本局最高连击
    comboT: 0, // 连击维持倒计时
    feverCharge: 0, // 心流能量
    feverT: 0, // 心流极速剩余时间
    avalancheS: level.avalanche?.start ?? -Infinity,
    springsUsed: new Set(),
    falling: false, // 是否正在坠落（掉下悬崖/冰谷）
    fallT: 0,
    stumble: 0, // 踉跄剩余时间（期间无敌）
    shield: !!gear.shield, // 护盾是否生效
    rocketT: 0, // 火箭剩余时间
    magnetT: 0, // 磁铁剩余时间
    finished: false, // 是否已冲过终点
    finishT: 0,
    stopT: 0, // 低速持续时间
    ended: false, // 本局是否结束
    endReason: '', // 'finish' | 'stop' | 'fall' | 'avalanche'
    maxS: 0, // 最远距离
    coinCount: 0, // 吃到的金币数
    fishCount: 0, // 吃到的鱼干数
    wind: 0, // 当前所受侧风
    surface: 'snow', // 当前地面：snow / ice / deep
    // 每局可变的物体状态（按 s 排序，配合游标 O(1) 扫描）
    coins,
    fish,
    obstacles,
    gates,
    _zones: zones,
    boostsUsed: new Set(),
    rampsUsed: new Set(),
    // 滑动游标与复用缓存，彻底消除 120Hz 步进分配
    _coinCur: 0,
    _obsCur: 0,
    _gateCur: 0,
    _zoneCur: 0,
    _zoneRes: { ice: false, deep: false, wind: 0 },
    _prev: { s: 0, d: 0, h: 0 },
  };
}

/**
 * 弹弓发射：设置初速度和方向；落在甜点区时触发完美弹射
 * @param {object} run 本局状态
 * @param {number} power 力度 0~1
 * @param {number} aim 发射偏角（弧度，右为正）
 * @param {number} s 发射时猫所在的 s
 * @param {number} d 发射时猫所在的 d
 */
export function launch(run, power, aim, s, d) {
  run.s = s;
  run.d = d;
  const sweet = power >= PHYS.perfectLaunchLow && power <= PHYS.perfectLaunchHigh;
  run.perfectLaunch = sweet;
  run.v = run.stats.launchMax * power * (sweet ? PHYS.perfectLaunchBoost : 1);
  run.a = aim;
  run.m = aim;
  run.coyoteT = PHYS.coyoteTime;
}

/**
 * 计算动态障碍在 t 时刻的横向位置
 * @param {object} o 障碍
 * @param {number} t 时间
 */
export function obstacleD(o, t) {
  if (o.amp) return o.d + Math.sin(t * o.speed + o.phase) * o.amp; // 雪人：正弦摆动
  if (o.roll) {
    // 雪球：从一侧滚到另一侧，然后从起点重新滚出
    const span = o.span * 2;
    const p = ((o.phase * span + t * Math.abs(o.roll)) % span) - o.span;
    return o.roll > 0 ? p : -p;
  }
  return o.d;
}

/** 叠加连击并推动心流能量槽（Fever） */
function addCombo(run, pts, ev) {
  if (run.finished || run.falling) return;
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

/** 离地后 v 表示水平速度，初始竖直分量来自坡面切线或弹跳装置。 */
function takeOff(run, slope, events, impulse = 0, kind = '') {
  const grade = slope * Math.cos(run.m);
  run.v /= Math.hypot(1, grade);
  run.vy = impulse || -grade * run.v;
  run.surfaceId = null;
  run.airTime = 0;
  run.airborne = true;
  run.coyoteT = 0;
  run.trickSpin = 0;
  run.flipSpin = 0;
  run.airTricks = 0;
  events.push({ type: kind || (impulse ? 'jump' : 'hop') });
}

/** 落地时按相对坡面法向的冲击判定，支持完美落地与特技落地爆发加速。 */
function land(run, contact, events) {
  const slope = run.track.surfaceSlopeAt(run.s, run.d, contact.id) * Math.cos(run.m);
  const normal = Math.hypot(1, slope);
  const impact = Math.abs(run.vy + slope * run.v) / normal;
  const sideways = Math.abs(run.a - run.m) > 0.38;
  const spinErr = Math.abs(Math.sin(run.trickSpin * 0.5));
  const flipErr = Math.abs(Math.sin(run.flipSpin * 0.5));
  const badSpin = Math.abs(run.trickSpin) > 0.85 && spinErr > 0.45;
  const badFlip = Math.abs(run.flipSpin) > 0.85 && flipErr > 0.48;
  const badTrick = badSpin || badFlip;
  const trickOk = run.airTricks > 0 && !badTrick;
  const perfect = !sideways && !badTrick && impact < 7.8 && run.airTime > 0.32 && !run.finished;
  if (perfect) {
    run.perfectCount++;
    addCombo(run, 1, events);
  }
  // 只保留沿坡面的动量，横着落地会短暂打滑，完美落地与空中特技给予爆发加速。
  const tangent = Math.max(run.v * 0.72, (run.v - slope * run.vy) / normal);
  let nextV = tangent * (sideways || badTrick ? 0.9 : impact > 15 ? 0.94 : 1);
  if (perfect) nextV += PHYS.perfectBoost * (run.stats.perfMul || 1);
  if (trickOk) nextV += PHYS.trickBoost * (run.stats.trickMul || 1) * Math.min(2, run.airTricks);
  run.v = nextV;
  if (sideways || badTrick) {
    run.stumble = Math.max(run.stumble, 0.24);
    run.combo = 0;
  }
  run.h = contact.h;
  run.surfaceId = contact.id;
  run.airborne = false;
  run.vy = 0;
  run.coyoteT = PHYS.coyoteTime;
  const tricks = trickOk ? run.airTricks : 0;
  const hadFlip = run.flipSpin > 0.85;
  run.trickSpin = 0;
  run.flipSpin = 0;
  run.airTricks = 0;
  events.push({ type: 'land', v: impact, perfect, tricks, badTrick, flipped: trickOk && hadFlip });
}

/** 雪屋侧墙和引坡不能从侧面穿入；桥下净空足够则不拦截。 */
function blockWall(run, previous, deck, events) {
  const side = previous.d < deck.d ? -1 : 1;
  run.d = deck.d + side * (deck.w * 0.5 + 0.02);
  if (run.m * side < 0) run.m *= -0.18;
  if (run.stumble > 0) return;
  run.stumble = 0.32;
  run.v *= 0.83;
  run.combo = 0;
  events.push({ type: 'hit' });
}

/** 统一处理地面、引坡、跳台斜坡、上层承接面及头顶碰撞，离开屋檐时保持原有高度。 */
function advanceHeight(run, previous, slope, dt, events) {
  const track = run.track;
  const drop = track.heightAt(previous.s) - track.heightAt(run.s);
  const deck = track.deckAt(run.s, run.d);
  if (run.airborne) {
    run.airTime += dt;
    run.h += drop + run.vy * dt - PHYS.G * dt * dt * 0.5;
    run.vy -= PHYS.G * dt;
    const landing = track.landingAt(previous, run);
    if (landing) return land(run, landing, events);
    if (deck && previous.h < track.deckHeight(deck, previous.s, previous.d)) {
      const ceiling = track.ceilingAt(run.s, run.d, previous.h);
      if (track.solidAt(deck, run.s)) {
        blockWall(run, previous, deck, events);
        const ground = track.landingAt(previous, run);
        if (ground) land(run, ground, events);
      } else if (run.h + 1.5 > ceiling) {
        run.h = ceiling - 1.5;
        run.vy = Math.min(0, run.vy);
      }
    }
    if (run.h < -0.1 && track.isGap(run.s)) startFall(run, events);
    return;
  }

  // 紧贴雪面的栈桥可以从两端直接滑入；横向离开它时下方可能是真正的冰谷。
  if (deck && deck.h < 0.12) run.surfaceId = deck.id;
  if (run.surfaceId != null && deck?.id !== run.surfaceId) {
    if (run.h < 0.12 && !track.isGap(run.s)) {
      run.surfaceId = null;
      run.h = 0;
      return;
    }
    run.h += drop;
    return takeOff(run, slope, events);
  }
  if (deck && run.surfaceId == null && track.solidAt(deck, run.s)) {
    // 只有沿着雪坡接近才能踏上高层；从侧墙贴进来不能瞬移上屋顶。
    if (track.deckHeight(deck, run.s, run.d) <= run.h + 0.32) run.surfaceId = deck.id;
    else blockWall(run, previous, deck, events);
  }
  const baseH = track.surfaceHeight(run.s, run.d, run.surfaceId);
  const rampH = run.surfaceId == null ? track.rampHeightAt(run.s, run.d) : 0;
  run.h = baseH + rampH;
  if (run.surfaceId != null) return;
  if (track.isGap(run.s)) return startFall(run, events);

  // 弹跳装置（温泉泉眼 / 弹跳蘑菇）
  const springs = run.level.springs;
  if (springs && springs.length) {
    for (let i = 0; i < springs.length; i++) {
      const spring = springs[i];
      if (previous.s < spring.s && run.s >= spring.s && Math.abs(run.d - spring.d) <= spring.w * 0.5 && !run.springsUsed.has(spring)) {
        run.springsUsed.add(spring);
        addCombo(run, 1, events);
        return takeOff(run, slope, events, spring.vy, 'jump');
      }
    }
  }

  // 主动起跳（Ollie，带提前输入缓冲与角色/雪橇起跳加成）
  if (run.jumpBufT > 0 && !run.finished && !run.falling) {
    run.jumpBufT = 0;
    return takeOff(run, slope, events, PHYS.ollieVy * (run.stats.jumpMul || 1), 'ollie');
  }

  // 地面弯离速度大于重力时自然腾空。用即时切线，避免在陡坡上凭空增加动能。
  const forward = run.v * Math.cos(run.m) / Math.hypot(1, slope);
  if (rampH === 0 && track.canHop(run.s) && forward > PHYS.crestMinV && forward * forward * track.curvAt(run.s) > PHYS.crestK * PHYS.G) {
    const tangent = track.slopeAt(run.s);
    const next = run.s + forward * dt;
    // 分段插值中的局部斜率与两米平均曲率可能不同，确认下一步切线真的会离开雪面。
    if (track.heightAt(run.s) - tangent * forward * dt - PHYS.G * dt * dt * 0.5 > track.heightAt(next)) {
      takeOff(run, tangent, events);
    }
  }
}

/**
 * 推进一步物理（120Hz 固定步长调用，零对象分配）
 * @param {object} run 本局状态
 * @param {{steer?:number, tuck?:number, brake?:number, jump?:boolean, trick?:number}} input
 * @param {number} dt 时间步长
 * @param {Array<object>} ev 事件输出数组（用于播放音效/特效）
 */
export function stepRun(run, input, dt, ev) {
  if (run.ended) return;
  const st = run.stats;
  const tr = run.track;
  const G = PHYS.G;
  run.t += dt;
  if (run.level.avalanche && !run.finished && !run.falling) {
    run.avalancheS += run.level.avalanche.speed * dt;
    if (run.avalancheS >= run.s) {
      ev.push({ type: 'avalanche' });
      end(run, 'avalanche', ev);
      return;
    }
  }

  // ---------- 坠落中：只做下落动画，然后结束 ----------
  if (run.falling) {
    run.fallT += dt;
    run.vy -= G * dt * 1.4;
    run.h += run.vy * dt;
    run.s += run.v * Math.cos(run.m) * dt * 0.6;
    run.d += run.v * Math.sin(run.m) * dt * 0.6;
    if (run.fallT > 1.3) end(run, 'fall', ev);
    return;
  }

  // ---------- 计时器与起跳缓冲 ----------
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
  if (input.jump) run.jumpBufT = PHYS.jumpBuffer;
  else if (run.jumpBufT > 0) run.jumpBufT = Math.max(0, run.jumpBufT - dt);

  if (!run.airborne) run.coyoteT = PHYS.coyoteTime;
  else if (run.coyoteT > 0) {
    run.coyoteT = Math.max(0, run.coyoteT - dt);
    // 离地极短时间内允许补跳（Coyote Time）
    if (run.jumpBufT > 0 && !run.finished && run.vy < 1.5) {
      run.jumpBufT = 0;
      run.coyoteT = 0;
      run.vy = Math.max(run.vy, PHYS.ollieVy * (st.jumpMul || 1));
      ev.push({ type: 'ollie' });
    }
  }

  // ---------- 区域与地面 ----------
  const zn = zonesAt(run, run.s, run.d);
  const onIce = zn.ice && !run.airborne && run.surfaceId == null;
  const inDeep = zn.deep && !run.airborne && run.surfaceId == null;
  run.surface = onIce ? 'ice' : inDeep ? 'deep' : 'snow';
  run.wind = zn.wind;

  // ---------- 姿态输入：抱团俯冲 / 急刹刻雪 ----------
  const rawTuck = run.finished || run.stumble > 0 || run.airborne ? 0 : Math.max(0, Math.min(1, input.tuck || 0));
  const rawBrake = run.finished || run.stumble > 0 || run.airborne ? 0 : Math.max(0, Math.min(1, input.brake || 0));
  const stanceK = Math.min(1, dt * 12);
  run.tuck += (rawTuck - run.tuck) * stanceK;
  run.brake += (rawBrake - run.brake) * stanceK;

  // ---------- 转向与空中特技 ----------
  let steer = Math.max(-1, Math.min(1, input.steer || 0));
  if (run.finished) steer = -run.d * 0.15; // 过终点后自动回正
  if (run.stumble > 0) steer *= 0.2; // 踉跄时几乎不能控制

  // 空中特技：长按跳跃触发后空翻（flip），或大幅推杆触发 360° 旋体（trick）
  if (run.airborne && !run.finished && run.stumble <= 0) {
    if (input.flip) {
      const prevFlips = Math.floor(run.flipSpin / 5.75);
      run.flipSpin += PHYS.flipSpinRate * dt;
      const nextFlips = Math.floor(run.flipSpin / 5.75);
      if (nextFlips > prevFlips) {
        run.airTricks++;
        run.trickCount++;
        addCombo(run, 1, ev);
        ev.push({ type: 'flip', count: nextFlips });
      }
    } else if (Math.abs(run.flipSpin) > 0.01) {
      // 松手时平滑对齐最近的整圈，落地顺手不卡顿
      const targetFlip = Math.round(run.flipSpin / (Math.PI * 2)) * Math.PI * 2;
      run.flipSpin += (targetFlip - run.flipSpin) * Math.min(1, dt * 11);
    }

    const explicitTrick = input.trick || 0;
    const autoTrick = !input.flip && run.h > 1.3 && run.airTime > 0.1 && Math.abs(steer) > 0.55 ? Math.sign(steer) : 0;
    const spinInput = explicitTrick || autoTrick;
    if (spinInput) {
      const prevTurns = Math.floor(Math.abs(run.trickSpin) / 5.75);
      run.trickSpin += spinInput * PHYS.trickSpinRate * dt;
      const nextTurns = Math.floor(Math.abs(run.trickSpin) / 5.75);
      if (nextTurns > prevTurns) {
        run.airTricks++;
        run.trickCount++;
        addCombo(run, 1, ev);
        ev.push({ type: 'trick', count: run.airTricks });
      }
    } else if (Math.abs(run.trickSpin) > 0.01) {
      // 松手时自动向最近的整圈对齐，提升落地爽感
      const targetSpin = Math.round(run.trickSpin / (Math.PI * 2)) * Math.PI * 2;
      run.trickSpin += (targetSpin - run.trickSpin) * Math.min(1, dt * 10);
    }
  }

  let turnRate = st.turnRate;
  let maxAngle = st.maxAngle;
  if (run.tuck > 0.05) {
    const ts = 1 - run.tuck * (1 - PHYS.tuckTurnScale);
    maxAngle *= ts;
    turnRate *= 0.85 + 0.15 * ts;
  }
  if (onIce) turnRate *= PHYS.iceTurnScale;
  if (run.airborne) turnRate *= PHYS.airSteer;
  const target = steer * maxAngle;
  const da = target - run.a;
  run.a += Math.sign(da) * Math.min(Math.abs(da), turnRate * dt);
  // 运动方向追随朝向（抓地力越小，滞后越明显 = 打滑）
  const grip = run.airborne ? st.grip * 0.055 : onIce ? st.iceGrip : st.grip * (1 - run.brake * 0.35);
  run.m += (run.a - run.m) * Math.min(1, grip * dt);
  const slip = Math.abs(run.a - run.m);
  run.slip = slip;

  // ---------- 速度与弯道离心/内倾力学 ----------
  const slope = tr.surfaceSlopeAt(run.s, run.d, run.surfaceId);
  // 横向爬上半管或弯道外侧坡时会受到向心回滑分力
  const crossSlope = !run.airborne && (tr.hasBanks || tr.hasCamber) && run.surfaceId == null
    ? tr.bankAt(run.s, run.d - 0.5) - tr.bankAt(run.s, run.d + 0.5) : 0;
  if (crossSlope) run.m += crossSlope * G * dt / Math.max(4, run.v);

  // 柔和弯道离心力：在高速弯道给外侧离心趋势（窄桥和冰谷附近关闭，避免不公平推落）
  if (!run.airborne && run.surfaceId == null && tr.hasCamber && run.v > 7 && !tr.isGap(run.s)) {
    const curvH = tr.curvHAt(run.s);
    if (Math.abs(curvH) > 0.002) {
      const cent = Math.max(-PHYS.centrifugalMax, Math.min(PHYS.centrifugalMax, curvH * run.v * run.v * PHYS.centrifugalK));
      const diffScale = 0.35 + 0.65 * (run.level.diff ?? 1);
      run.m -= (cent * diffScale * dt) / Math.max(8, run.v);
    }
  }

  const grade = slope * Math.cos(run.m) + crossSlope * Math.sin(run.m);
  const scale = run.airborne ? 1 : 1 / Math.hypot(1, grade);
  let acc;
  if (run.airborne) {
    acc = -st.dragK * run.v * run.v; // 空中只有空气阻力
  } else {
    let mu = st.mu;
    if (onIce) mu *= PHYS.iceMuScale;
    if (inDeep) mu += PHYS.deepSnowMu * (st.deepScale ?? 1);
    if (run.brake > 0.02) mu += run.brake * PHYS.brakeMu;
    if (run.finished) mu += PHYS.finishBrake;
    const sa = Math.sin(run.a);
    const dragMul = 1 - run.tuck * (1 - PHYS.tuckDragScale);
    const diffTol = 0.24 + 0.76 * (run.level.diff ?? 1);
    const carveLoss = PHYS.carveK * 0.55 * sa * sa * run.v * diffTol;
    const skidLoss = PHYS.skidK * slip * slip * run.v * (1 + run.brake * PHYS.brakeCarveMul) * diffTol;
    acc =
      G * grade * scale - // 沿切线方向的重力分量
      G * mu * scale - // 雪面摩擦
      st.dragK * dragMul * run.v * run.v - // 空气阻力（俯冲减阻）
      carveLoss -
      skidLoss;
    if (run.tuck > 0.02 && run.v < st.vCap * 1.15) {
      acc += run.tuck * PHYS.tuckAccel * (st.tuckMul || 1) * (slope > 0.02 ? 1 : 0.45);
    }
  }
  // 火箭助推与心流极速
  if (run.rocketT > 0 && run.v < st.vCap * ITEM_FX.rocketCapScale) acc += ITEM_FX.rocketAccel;
  if (run.feverT > 0 && run.v < st.vCap * PHYS.feverCapScale) acc += PHYS.feverAccel;
  run.v = Math.max(0, run.v + acc * dt);

  // ---------- 位移 ----------
  const prevS = run.s;
  const previous = run._prev;
  previous.s = prevS;
  previous.d = run.d;
  previous.h = run.h;
  const ds = run.v * scale * Math.cos(run.m) * dt;
  run.s += ds;
  // 侧风：速度越快受风影响越明显（低速时减弱，避免被风钉死在护栏边）
  const windK = Math.max(0.25, Math.min(1, run.v / 16));
  run.d += (run.v * scale * Math.sin(run.m) + run.wind * windK) * dt;
  if (run.s > run.maxS) run.maxS = run.s;

  // ---------- 竖直方向（跳跃 / 落地 / 多层路面） ----------
  advanceHeight(run, previous, slope, dt, ev);
  if (run.falling) return;

  // ---------- 跳台起飞（斜坡已在 advanceHeight 连续抬升，过台唇自然腾空） ----------
  const ramps = run.level.ramps;
  if (!run.airborne && ramps && ramps.length) {
    for (let i = 0; i < ramps.length; i++) {
      if (run.rampsUsed.has(i)) continue;
      const r = ramps[i];
      const rEnd = r.s + r.len;
      if (prevS < rEnd && run.s >= rEnd && Math.abs(run.d - r.d) <= r.w * 0.5 + 0.35) {
        run.rampsUsed.add(i);
        run.h = Math.max(run.h, tr.bankAt(run.s, run.d) + PHYS.rampHeight);
        const vy = Math.min(PHYS.rampVyMax, run.v * PHYS.rampVyScale + PHYS.rampVyBase);
        takeOff(run, slope, ev, vy, 'jump');
        break;
      }
    }
  }

  // ---------- 加速带 ----------
  const boosts = run.level.boosts;
  if (!run.airborne && run.surfaceId == null && boosts && boosts.length) {
    for (let i = 0; i < boosts.length; i++) {
      if (run.boostsUsed.has(i)) continue;
      const b = boosts[i];
      if (run.s > b.s && run.s < b.s + b.len && Math.abs(run.d - b.d) < b.w * 0.5 + 0.4) {
        run.boostsUsed.add(i);
        run.v = Math.max(run.v, Math.min(run.v + PHYS.boostAdd, st.vCap * PHYS.boostCapScale));
        ev.push({ type: 'boost' });
      }
    }
  }

  // ---------- 旗门回转（Slalom Gates，滑动游标） ----------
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
        run.v = Math.min(st.vCap * 1.28, run.v + PHYS.gateBoost);
        addCombo(run, 1, ev);
        ev.push({ type: 'gate', gate: g });
      }
    }
  }

  // ---------- 赛道边缘 ----------
  const half = tr.widthAt(run.s) * 0.5;
  if (Math.abs(run.d) > half - PHYS.catRadius && (!run.airborne || !tr.isCliffEdge(run.s))) {
    if (tr.isCliffEdge(run.s)) {
      // 悬崖边：超出一点点就掉下去
      if (Math.abs(run.d) > half + 0.2) return startFall(run, ev);
    } else {
      // 护栏：挡住并减速，朝向被推回
      run.d = Math.sign(run.d) * (half - PHYS.catRadius);
      if (Math.sign(run.m) === Math.sign(run.d)) {
        run.m *= -0.3;
        run.a *= 0.4;
      }
      run.v *= Math.pow(PHYS.fenceSlow, dt); // 按时间衰减，和帧率无关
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
      } else if (ratio > PHYS.glanceRatio && !o.roll) {
        // 擦边蹭雪：只轻微减速并弹开，保留节奏不打断手感
        run.v *= st.glanceKeep || PHYS.glanceSlow;
        run.stumble = 0.2;
        run.d += (dd >= 0 ? 1 : -1) * 0.45;
        ev.push({ type: 'glance', o });
      } else {
        run.v *= PHYS.hitSlow;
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

  // ---------- 金币与鱼干（滑动游标） ----------
  collectCoins(run, ev, dt);
  collectFish(run, ev, dt);

  // ---------- 终点 ----------
  if (!run.finished && run.s >= run.level.finishS) {
    run.finished = true;
    ev.push({ type: 'finish' });
  }
  if (run.finished) {
    run.finishT += dt;
    if (run.v < 1.5 || run.finishT > 3) end(run, 'finish', ev);
    return;
  }

  // ---------- 停下判定 ----------
  if (run.v < PHYS.stopSpeed && !run.airborne) {
    run.stopT += dt;
    if (run.stopT > PHYS.stopHold) end(run, 'stop', ev);
  } else run.stopT = 0;

  // 兜底：滑出赛道末端
  if (run.s > tr.length - 4) end(run, run.finished ? 'finish' : 'stop', ev);
}

/** 拾取金币（按 s 排序的滑动游标，避免每帧扫描 400+ 金币） */
function collectCoins(run, ev, dt) {
  const list = run.coins;
  const len = list.length;
  const R = PHYS.coinRadius;
  const catH = run.h + 0.8;
  const baseMag = run.stats.magnetAdd || 0;
  const magR = run.magnetT > 0 ? PHYS.magnetRadius + baseMag * 0.5 : run.feverT > 0 ? Math.max(4.8, baseMag) : baseMag;
  const magR2 = magR * magR;
  const maxAhead = Math.max(PHYS.magnetRadius + baseMag + 2, 10);
  let cur = run._coinCur;
  while (cur < len && (list[cur].taken || list[cur].s < run.s - 5)) cur++;
  run._coinCur = cur;
  for (let i = cur; i < len; i++) {
    const c = list[i];
    if (c.taken) continue;
    const ds = c.s - run.s;
    if (ds > maxAhead) break;
    if (ds < -4) continue;
    const dd = c.d - run.d;
    const deck = run.track.deckAt(c.s, c.d) || run.track.deckAt(run.s, run.d);
    if (deck && (catH < run.track.deckHeight(deck, run.s, run.d) - 0.4) !== (c.h < run.track.deckHeight(deck, c.s, c.d) - 0.4)) {
      c.pulled = false;
      continue;
    }
    if (magR > 0 && !c.pulled) {
      const dh = c.h - catH;
      if (ds * ds + dd * dd + dh * dh < magR2) c.pulled = true;
    }
    if (c.pulled) {
      const k = dt * 10 > 1 ? 1 : dt * 10;
      c.s += (run.s + 0.5 - c.s) * k;
      c.d += (run.d - c.d) * k;
      c.h += (catH - c.h) * k;
    }
    if (Math.abs(c.s - run.s) < R && Math.abs(c.d - run.d) < R && Math.abs(c.h - catH) < 1.9) {
      c.taken = true;
      run.coinCount += run.feverT > 0 ? 2 : 1;
      ev.push({ type: 'coin', item: c });
    }
  }
}

/** 拾取鱼干（每关仅 3 条，单独扫描） */
function collectFish(run, ev, dt) {
  const list = run.fish;
  const R = PHYS.fishRadius;
  const catH = run.h + 0.8;
  const baseMag = run.stats.magnetAdd || 0;
  const magR = run.magnetT > 0 ? PHYS.magnetRadius + baseMag * 0.5 : run.feverT > 0 ? Math.max(5.2, baseMag) : baseMag;
  const magR2 = magR * magR;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (c.taken) continue;
    const ds = c.s - run.s;
    if (ds < -4 || ds > PHYS.magnetRadius + baseMag + 2) continue;
    const dd = c.d - run.d;
    const deck = run.track.deckAt(c.s, c.d) || run.track.deckAt(run.s, run.d);
    if (deck && (catH < run.track.deckHeight(deck, run.s, run.d) - 0.4) !== (c.h < run.track.deckHeight(deck, c.s, c.d) - 0.4)) {
      c.pulled = false;
      continue;
    }
    if (magR > 0 && !c.pulled) {
      const dh = c.h - catH;
      if (ds * ds + dd * dd + dh * dh < magR2) c.pulled = true;
    }
    if (c.pulled) {
      const k = dt * 10 > 1 ? 1 : dt * 10;
      c.s += (run.s + 0.5 - c.s) * k;
      c.d += (run.d - c.d) * k;
      c.h += (catH - c.h) * k;
    }
    if (Math.abs(c.s - run.s) < R && Math.abs(c.d - run.d) < R && Math.abs(c.h - catH) < 1.9) {
      c.taken = true;
      run.fishCount++;
      addCombo(run, 1, ev);
      ev.push({ type: 'fish', item: c });
    }
  }
}

/** 开始坠落 */
function startFall(run, ev) {
  run.falling = true;
  run.airborne = true;
  run.vy = Math.min(run.vy, 0);
  ev.push({ type: 'fall' });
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
