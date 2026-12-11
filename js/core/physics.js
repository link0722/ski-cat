// =============================================================
// physics.js —— 滑行物理（纯逻辑，不依赖 Three.js）
// 所有计算都在“赛道坐标”(s 沿赛道, d 横向, h 离地高度) 中进行，
// 这样赛道怎么弯都不影响手感，碰撞和出界判断也很简单。
// =============================================================
import { PHYS, ITEM_FX } from './config.js';

/**
 * 创建一局滑行的状态
 * @param {import('./trackdata.js').TrackData} track 赛道数据
 * @param {object} level 关卡数据
 * @param {object} stats 升级换算后的手感参数（config.getStats）
 * @param {{shield:boolean}} gear 本局携带的被动道具
 */
export function createRun(track, level, stats, gear) {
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
    airborne: false, // 是否在空中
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
    endReason: '', // 'finish' | 'stop' | 'fall'
    maxS: 0, // 最远距离
    coinCount: 0, // 吃到的金币数
    fishCount: 0, // 吃到的鱼干数
    wind: 0, // 当前所受侧风
    surface: 'snow', // 当前地面：snow / ice / deep
    // 每局可变的物体状态（复制一份，避免污染关卡数据）
    coins: level.coins.map((c) => ({ ...c, taken: false, pulled: false })),
    fish: level.fish.map((c) => ({ ...c, taken: false, pulled: false })),
    obstacles: level.obstacles.map((o) => ({ ...o, knocked: false, cd: o.d })),
    boostsUsed: new Set(),
    rampsUsed: new Set(),
  };
}

/**
 * 弹弓发射：设置初速度和方向
 * @param {object} run 本局状态
 * @param {number} power 力度 0~1
 * @param {number} aim 发射偏角（弧度，右为正）
 * @param {number} s 发射时猫所在的 s
 * @param {number} d 发射时猫所在的 d
 */
export function launch(run, power, aim, s, d) {
  run.s = s;
  run.d = d;
  run.v = run.stats.launchMax * power;
  run.a = aim;
  run.m = aim;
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

/**
 * 查询某位置所在的区域效果
 * @param {object} level 关卡数据
 * @param {number} s
 * @param {number} d
 * @returns {{ice:boolean, deep:boolean, wind:number}}
 */
function zonesAt(level, s, d) {
  const res = { ice: false, deep: false, wind: 0 };
  for (const z of level.zones) {
    if (s < z.s0 || s > z.s1 || d < z.d0 || d > z.d1) continue;
    if (z.type === 'ice') res.ice = true;
    else if (z.type === 'deep') res.deep = true;
    else if (z.type === 'wind') res.wind += z.strength;
  }
  return res;
}

/**
 * 前方是否快到跳台或冰谷：这一带不允许“冲坡顶腾空”，
 * 否则高速时会直接飞过跳台、掉进冰谷，跳台就失去作用了
 * @param {object} run 本局状态
 */
function nearJump(run) {
  if (run.level.ramps.some((r) => r.s + r.len > run.s - 2 && r.s < run.s + 60)) return true;
  for (let k = 5; k <= 60; k += 5) if (run.track.isGap(run.s + k)) return true;
  return false;
}

/**
 * 推进一步物理
 * @param {object} run 本局状态
 * @param {{steer:number}} input steer: -1(左) ~ 1(右)
 * @param {number} dt 时间步长
 * @param {Array<object>} ev 事件输出数组（用于播放音效/特效）
 */
export function stepRun(run, input, dt, ev) {
  if (run.ended) return;
  const st = run.stats;
  const tr = run.track;
  const G = PHYS.G;
  run.t += dt;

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

  // ---------- 计时器 ----------
  run.stumble = Math.max(0, run.stumble - dt);
  run.rocketT = Math.max(0, run.rocketT - dt);
  run.magnetT = Math.max(0, run.magnetT - dt);

  // ---------- 区域与地面 ----------
  const zn = zonesAt(run.level, run.s, run.d);
  const onIce = zn.ice && !run.airborne;
  const inDeep = zn.deep && !run.airborne;
  run.surface = onIce ? 'ice' : inDeep ? 'deep' : 'snow';
  run.wind = zn.wind;

  // ---------- 转向 ----------
  let steer = Math.max(-1, Math.min(1, input.steer || 0));
  if (run.finished) steer = -run.d * 0.15; // 过终点后自动回正
  if (run.stumble > 0) steer *= 0.2; // 踉跄时几乎不能控制
  let turnRate = st.turnRate;
  if (onIce) turnRate *= PHYS.iceTurnScale;
  if (run.airborne) turnRate *= PHYS.airSteer;
  const target = steer * st.maxAngle;
  const da = target - run.a;
  run.a += Math.sign(da) * Math.min(Math.abs(da), turnRate * dt);
  // 运动方向追随朝向（抓地力越小，滞后越明显 = 打滑）
  const grip = run.airborne ? 0 : onIce ? st.iceGrip : st.grip;
  run.m += (run.a - run.m) * Math.min(1, grip * dt);

  // ---------- 速度 ----------
  const slope = tr.slopeAt(run.s);
  let acc;
  if (run.airborne) {
    acc = -st.dragK * run.v * run.v; // 空中只有空气阻力
  } else {
    let mu = st.mu;
    if (onIce) mu *= PHYS.iceMuScale;
    if (inDeep) mu += PHYS.deepSnowMu;
    if (run.finished) mu += PHYS.finishBrake;
    const sa = Math.sin(run.a);
    acc =
      G * slope * Math.cos(run.m) - // 坡度带来的加速（上坡为负）
      G * mu - // 雪面摩擦
      st.dragK * run.v * run.v - // 空气阻力
      PHYS.carveK * sa * sa * run.v; // 侧身转弯的刻雪减速
  }
  // 火箭助推
  if (run.rocketT > 0 && run.v < st.vCap * ITEM_FX.rocketCapScale) acc += ITEM_FX.rocketAccel;
  run.v = Math.max(0, run.v + acc * dt);

  // ---------- 位移 ----------
  const prevS = run.s;
  const ds = run.v * Math.cos(run.m) * dt;
  run.s += ds;
  // 侧风：速度越快受风影响越明显（低速时减弱，避免被风钉死在护栏边）
  const windK = Math.max(0.25, Math.min(1, run.v / 16));
  run.d += (run.v * Math.sin(run.m) + run.wind * windK) * dt;
  run.maxS = Math.max(run.maxS, run.s);

  // ---------- 竖直方向（跳跃） ----------
  if (run.airborne) {
    run.vy -= G * dt;
    // 赛道在脚下继续下降，所以离地高度要加上这段下降量
    run.h += run.vy * dt + slope * ds;
    if (run.h <= 0) {
      run.h = 0;
      run.airborne = false;
      if (tr.isGap(run.s)) return startFall(run, ev);
      // 落地冲击 = 竖直速度相对路面的分量（用于决定震屏和扬雪的强弱）
      const impact = Math.abs(run.vy + slope * run.v * Math.cos(run.m));
      ev.push({ type: 'land', v: impact });
      run.vy = 0;
    }
  } else if (tr.isGap(run.s)) {
    // 在地面上滑进了冰谷
    return startFall(run, ev);
  } else {
    // 冲过坡顶：路面向下弯得比抛物线还快时，猫会自然离地腾空
    //   离地条件：向心加速度 v²·κ 超过重力
    const vf = run.v * Math.cos(run.m);
    if (vf > PHYS.crestMinV && vf * vf * tr.curvAt(run.s) > PHYS.crestK * G && tr.canHop(run.s) && !nearJump(run)) {
      run.airborne = true;
      run.vy = -slope * vf; // 离地瞬间的竖直速度 = 沿原坡面方向的速度
      run.h = 0.001;
      ev.push({ type: 'hop' });
    }
  }

  // ---------- 跳台 ----------
  if (!run.airborne) {
    run.level.ramps.forEach((r, i) => {
      if (run.rampsUsed.has(i)) return;
      const rEnd = r.s + r.len;
      if (prevS < rEnd && run.s >= rEnd && Math.abs(run.d - r.d) <= r.w / 2 + 0.3) {
        run.rampsUsed.add(i);
        run.airborne = true;
        run.vy = Math.min(PHYS.rampVyMax, run.v * PHYS.rampVyScale + PHYS.rampVyBase);
        run.h = PHYS.rampHeight; // 从跳台顶端起飞
        ev.push({ type: 'jump' });
      }
    });
  }

  // ---------- 加速带 ----------
  if (!run.airborne) {
    run.level.boosts.forEach((b, i) => {
      if (run.boostsUsed.has(i)) return;
      if (run.s > b.s && run.s < b.s + b.len && Math.abs(run.d - b.d) < b.w / 2 + 0.4) {
        run.boostsUsed.add(i);
        run.v = Math.max(run.v, Math.min(run.v + PHYS.boostAdd, st.vCap * PHYS.boostCapScale));
        ev.push({ type: 'boost' });
      }
    });
  }

  // ---------- 赛道边缘 ----------
  const half = tr.widthAt(run.s) / 2;
  if (!run.airborne && Math.abs(run.d) > half - PHYS.catRadius) {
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

  // ---------- 障碍碰撞 ----------
  for (const o of run.obstacles) {
    if (o.knocked || Math.abs(o.s - run.s) > 3) continue;
    o.cd = obstacleD(o, run.t);
    if (run.h > o.top) continue; // 跳得够高，从上面飞过去
    const dd = run.d - o.cd;
    const dsx = run.s - o.s;
    const rr = o.r + PHYS.catRadius;
    if (dd * dd + dsx * dsx > rr * rr) continue;
    if (run.stumble > 0) continue; // 踉跄无敌期
    o.knocked = true;
    if (run.shield) {
      run.shield = false;
      ev.push({ type: 'shield', o });
    } else {
      run.v *= PHYS.hitSlow;
      run.stumble = PHYS.stumbleTime;
      run.a *= 0.3;
      run.m *= 0.3;
      run.d += (dd >= 0 ? 1 : -1) * 0.6; // 被弹开一点
      ev.push({ type: 'hit', o });
    }
  }
  // 更新附近动态障碍的位置（供绘制使用）
  for (const o of run.obstacles) if (o.amp || o.roll) o.cd = obstacleD(o, run.t);

  // ---------- 金币与鱼干 ----------
  collect(run, run.coins, 'coin', ev, dt);
  collect(run, run.fish, 'fish', ev, dt);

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

/**
 * 拾取金币/鱼干（含磁铁吸附）
 * @param {object} run 本局状态
 * @param {Array} list 金币或鱼干列表
 * @param {'coin'|'fish'} kind 类型
 * @param {Array} ev 事件
 * @param {number} dt 时间步长
 */
function collect(run, list, kind, ev, dt) {
  const R = kind === 'fish' ? PHYS.fishRadius : PHYS.coinRadius;
  const catH = run.h + 0.8;
  for (const c of list) {
    if (c.taken) continue;
    const ds = c.s - run.s;
    if (ds < -4 || ds > PHYS.magnetRadius + 2) continue;
    const dd = c.d - run.d;
    // 磁铁：范围内的物品被吸过来
    if (run.magnetT > 0 && !c.pulled && ds * ds + dd * dd < PHYS.magnetRadius * PHYS.magnetRadius) c.pulled = true;
    if (c.pulled) {
      const k = Math.min(1, dt * 10);
      c.s += (run.s + 0.5 - c.s) * k;
      c.d += (run.d - c.d) * k;
      c.h += (catH - c.h) * k;
    }
    if (Math.abs(c.s - run.s) < R && Math.abs(c.d - run.d) < R && Math.abs(c.h - catH) < 1.9) {
      c.taken = true;
      if (kind === 'coin') run.coinCount++;
      else run.fishCount++;
      ev.push({ type: kind, item: c });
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
