// =============================================================
// levels.js —— 200 个关卡（10 张地图 × 20 关）
// 每一关都是一条蜿蜒下山的雪道：
//   路线  由“弯道 + 连接段”串成，一路绕着往山下走。弯道半径有下限，路线也不会绕回来贴近自己；
//   地形  难度主要来自起伏——陡坡、凹地、上坡、连续大起伏、雪包、冰面、深雪、侧风；
//   内容  路上的障碍很少，只占一侧，另一侧永远留得出通路；金币沿滑行线排，鱼干放在要偏一点路的位置。
// 关卡由固定随机种子生成，所以每次打开都是同一张图；tools/check-levels.mjs 能批量自检并模拟通关。
// =============================================================
import { CHAPTERS, PER_CHAPTER } from './config.js';

/**
 * 可复现的伪随机数生成器（mulberry32）
 * @param {number} seed 随机种子
 * @returns {() => number} 返回 [0,1) 的随机数函数
 */
function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const TAU = Math.PI * 2;
const RAD = Math.PI / 180;
// 鱼干离地的高度：平缓段挂低一点，吃的时候贴地滑过就行；
// 雪包、大起伏、坡顶这些地方速度快时多半是腾空的，挂高一点，飞过去也吃得到
const FISH_H = 1.5;
const FISH_AIR = 2.3;

// -------------------------------------------------------------
// 关卡构建器：记录赛道分段 + 各类物体
// -------------------------------------------------------------
class LevelBuilder {
  /**
   * @param {number} id 关卡号
   * @param {object} opt { width 赛道宽, slope 默认坡度, roll 普通路段的缓起伏幅度,
   *                       macro { amp, period } 整关共用的长周期大缓坡 }
   */
  constructor(id, opt) {
    this.id = id;
    this.r = rng(id * 7919 + 13);
    this.s = 0; // 当前已铺到的赛道长度
    this.width = opt.width; // 默认宽度
    this.edge = 'fence';
    this.slope = opt.slope ?? 0.12;
    this.pieces = []; // 赛道分段
    this.obstacles = []; // 障碍物（石头、雪堆）
    this.coins = []; // 金币
    this.fishCand = []; // 鱼干候选位置（最后挑 3 个）
    this.boosts = []; // 加速带
    this.zones = []; // 区域：冰面 ice / 深雪 deep / 侧风 wind
    this.flags = []; // 旗门（现在的关卡不用）
    this.trees = []; // 装饰树（弯道外侧、林间段的路边），不会撞
    this.finishS = 0; // 终点线位置
    this.roll = opt.roll ?? 0.05;
    this.macro = opt.macro || { amp: 0, period: 200 };
  }

  /** 随机数 [a, b) */
  rand(a = 0, b = 1) {
    return a + (b - a) * this.r();
  }

  /** 随机取 -1 或 1 */
  sign() {
    return this.r() < 0.5 ? -1 : 1;
  }

  /**
   * 追加一段赛道
   * @param {number} len 长度
   * @param {object} o { turn 转角(度,右正), slope 坡度, width 宽度,
   *                     wave 波浪起伏 { amp 坡度幅度, period 周期(米), phase 相位, hop 冲过坡顶会不会腾空 }
   *                     （undefined = 叠加默认的缓起伏，null = 这一段不起伏） }
   * @returns {number} 本段起点 s
   */
  piece(len, o = {}) {
    const s0 = this.s;
    let wave = o.wave;
    if (wave === undefined) wave = this.roll > 0 ? { amp: this.roll, period: this.rand(34, 52), phase: this.rand(0, TAU) } : null;
    if (wave && this.macro.amp > 0) {
      // 长周期起伏的相位按赛道位置算，所以跨路段也连得起来
      wave = { ...wave, amp2: this.macro.amp, period2: this.macro.period, phase2: (TAU * s0) / this.macro.period };
    }
    this.pieces.push({
      len,
      turn: o.turn || 0,
      slope: o.slope ?? this.slope,
      width: o.width ?? this.width,
      gap: false,
      wave,
    });
    this.s += len;
    return s0;
  }

  /** 放一块石头（撞上掉速比较多） */
  rock(s, d, size = 1) {
    this.obstacles.push({ type: 'rock', s, d, r: 1.0 * size, top: 1.3 * size, size });
  }

  /** 放一个雪堆（矮矮的雪包，撞上掉速少一些） */
  mound(s, d, size = 1) {
    this.obstacles.push({ type: 'mound', s, d, r: 0.95 * size, top: 0.9 * size, size });
  }

  /** 放一枚金币（h=离地高度） */
  coin(s, d, h = 0.9) {
    this.coins.push({ s, d, h });
  }

  /**
   * 沿直线放一串金币
   * @param {number} s0 起点 @param {number} s1 终点 @param {number} d0 起点横向 @param {number} d1 终点横向 @param {number} step 间距
   */
  coinLine(s0, s1, d0, d1, step = 3.2) {
    const n = Math.max(1, Math.floor((s1 - s0) / step));
    for (let k = 0; k <= n; k++) this.coin(s0 + ((s1 - s0) * k) / n, lerp(d0, d1, k / n));
  }

  /** 登记一个鱼干候选位置 */
  fish(s, d, h = 0.9) {
    this.fishCand.push({ s, d, h });
  }

  /** 放加速带（w=宽度） */
  boost(s, d, w = 3) {
    this.boosts.push({ s, d, w, len: 4 });
  }

  /**
   * 添加区域
   * @param {'ice'|'deep'|'wind'} type 类型
   * @param {number} strength 侧风强度（m/s，正=向右吹）
   */
  zone(type, s0, s1, d0, d1, strength = 0) {
    this.zones.push({ type, s0, s1, d0: Math.min(d0, d1), d1: Math.max(d0, d1), strength });
  }

  /** 当前宽度的一半 */
  get half() {
    return this.width / 2;
  }
}

// -------------------------------------------------------------
// 路线游标：沿路线往前截取赛段
//   路线只决定“往哪儿拐”；截多长、坡度多少，由各地形报给游标。
//   一段地形跨过路线的分界点时会拆成几段赛段，转弯率保持不变。
// -------------------------------------------------------------
class Cursor {
  /**
   * @param {LevelBuilder} b 构建器
   * @param {Array<{s0:number,len:number,turn:number}>} route 路线（弯道和连接段）
   */
  constructor(b, route) {
    this.b = b;
    this.route = route;
    this.i = 0;
  }

  /** 路线上还剩多少米没铺 */
  get left() {
    const last = this.route[this.route.length - 1];
    return last.s0 + last.len - this.b.s;
  }

  /**
   * 截出 len 米，铺成赛段
   * @param {number} len 长度（米）
   * @param {object} o 地形参数：slope 坡度、width 宽度、wave（见 LevelBuilder.piece）
   * @returns {number} 这一段的起点 s
   */
  cut(len, o = {}) {
    const b = this.b, route = this.route;
    const sA = b.s, sB = b.s + len;
    const wave = o.wave;
    while (b.s < sB - 0.01 && this.i < route.length) {
      const seg = route[this.i];
      const take = Math.min(sB, seg.s0 + seg.len) - b.s;
      // 起伏的相位按离这一段地形起点的距离算，地形跨过路线分界点时波形接得上
      const w = wave && wave.amp ? { ...wave, phase: (wave.phase || 0) + (TAU * (b.s - sA)) / wave.period } : wave;
      b.piece(take, { ...o, wave: w, turn: (seg.turn * take) / seg.len });
      if (b.s >= seg.s0 + seg.len - 0.01) this.i++;
    }
    // 当前这段路线只剩一小截时并进刚铺的赛段，免得下一次截取切出一小截、转角被采样丢掉
    const seg = route[this.i];
    const rest = seg ? seg.s0 + seg.len - b.s : 0;
    if (rest > 0.01 && rest < 1.2) {
      const last = b.pieces[b.pieces.length - 1];
      last.len += rest;
      last.turn += (seg.turn * rest) / seg.len;
      b.s += rest;
      this.i++;
    }
    // 截取的终点落在路线分界点后一点点时，最后一小截也并进前一段
    const last = b.pieces[b.pieces.length - 1], prev = b.pieces[b.pieces.length - 2];
    if (prev && last.len < 1.2) {
      prev.len += last.len;
      prev.turn += last.turn;
      b.pieces.pop();
    }
    return sA;
  }
}

/**
 * 规划路线：弯道和直的连接段交替。净朝向始终在起始方向两边各 100 度以内，
 * 所以整条路一直是往山下走的，不会绕成一团。
 * @param {LevelBuilder} b 构建器（用它的随机数）
 * @param {number} df 难度（0~1）
 * @param {number} target 路线长度（米，不含起点段和终点段）
 * @param {number} s0 路线从赛道的哪个位置开始
 * @returns {Array<{s0:number,len:number,turn:number}>} 路线分段（s0 是赛道上的位置）
 */
function planRoute(b, df, target, s0) {
  let segs = [];
  let best = 0;
  for (let tries = 0; tries < 30; tries++) {
    const out = [];
    let s = s0, heading = 0, dir = b.sign();
    const link = (len) => {
      out.push({ s0: s, len, turn: 0 });
      s += len;
    };
    link(44 + b.rand(0, 34)); // 出发后的第一段直道：刚发射出来先稳一稳
    while (s < target) {
      let ang = lerp(36, 58, df) + b.rand(0, lerp(26, 44, df)); // 转角（度）
      const rad = lerp(92, 80, df) * b.rand(1, 1.3); // 弯道半径：再急也在 80 米左右
      if (b.r() < 0.74) dir = -dir; // 多数时候左右交替
      if (Math.abs(heading + dir * ang) > 100) dir = -dir;
      let len = rad * ang * RAD;
      if (s + len > target + 30 && ang > 22) {
        // 这个弯铺完会超出目标长度：把转角收小，路线长度贴近目标
        ang = Math.max(22, (target - s) / (rad * RAD));
        len = rad * ang * RAD;
      }
      out.push({ s0: s, len, turn: dir * ang });
      heading += dir * ang;
      s += len;
      link(lerp(46, 24, df) * b.rand(0.7, 1.7));
    }
    link(30); // 进终点前的直道
    // 超出目标长度的部分从倒数第二个连接段里扣掉，路线长度贴近目标
    const tail = out[out.length - 2];
    if (tail && tail.turn === 0) tail.len = Math.max(12, tail.len - (s - 30 - target));
    // 路线上相隔 110 米以上的两点不能离得太近，否则两侧的雪堤和树林会插到另一段路面上
    const clear = routeClearance(out);
    if (clear > best) {
      best = clear;
      segs = out;
    }
    if (best > 80) break;
  }
  return segs;
}

/**
 * 路线上相隔 110 米（沿路计）以上的两点，最近的有多远
 * @param {Array<{s0:number,len:number,turn:number}>} segs 路线分段
 * @returns {number} 最近距离（米）
 */
function routeClearance(segs) {
  const pts = [];
  let x = 0, z = 0, h = 0, s = 0;
  for (const g of segs) {
    const steps = Math.max(1, Math.round(g.len / 4));
    const ds = g.len / steps, dh = (g.turn * RAD) / steps;
    for (let k = 0; k < steps; k++) {
      h += dh / 2; // 走到一半再转向，弧线更准
      x += Math.sin(h) * ds;
      z -= Math.cos(h) * ds;
      h += dh / 2;
      s += ds;
      pts.push(x, z, s);
    }
  }
  let best = Infinity;
  for (let i = 0; i < pts.length; i += 3) {
    for (let j = i + 3; j < pts.length; j += 3) {
      if (pts[j + 2] - pts[i + 2] < 110) continue;
      const d = Math.hypot(pts[j] - pts[i], pts[j + 1] - pts[i + 1]);
      if (d < best) best = d;
    }
  }
  return best;
}

// -------------------------------------------------------------
// 地形：每个函数沿路线铺一段，并沿滑行线铺金币、放鱼干
//   ctx = { b 构建器, c 路线游标, df 难度(0~1), style 地图风格,
//           d 滑行线的横向位置(米), budget 还能放几个障碍, lastObs 上一个障碍的位置 }
// -------------------------------------------------------------

/** 滑行线横向挪一点，别超出雪道边 */
function drift(ctx, span) {
  const lim = ctx.b.half - 2.4;
  ctx.d = clamp(ctx.d + ctx.b.rand(-span, span), -lim, lim);
  return ctx.d;
}

/** 这里能不能放障碍：要有名额、离上一个够远、离起点够远 */
function canHazard(ctx, s) {
  return ctx.budget > 0 && s > 120 && s - ctx.lastObs > 55;
}

/** 在路上放一个障碍，只占一侧；另一侧留出通路，用金币引着玩家过去 */
function hazard(ctx, s) {
  const b = ctx.b;
  const side = b.sign();
  const hard = ctx.df > 0.25 && b.r() < lerp(0.3, 0.75, ctx.df);
  const d = side * b.rand(0.34, 0.6) * b.half;
  if (hard) b.rock(s, d, b.rand(0.8, 1.05));
  else b.mound(s, d, b.rand(0.9, 1.15));
  ctx.budget--;
  ctx.lastObs = s;
  ctx.d = -side * (b.half * 0.55); // 滑行线定到另一侧的通路上（金币由调用方沿这条线铺）
}

const TERRAIN = {
  /**
   * 平顺路段（带默认的缓起伏）：既是出发后的引导段、两段地形之间的缓冲，也是踩加速带冲线的收尾段
   * @param {object} ctx @param {number} len 长度
   * @param {object} o { safe 不放障碍也不放鱼干, to 滑行线终点, boost 放一个加速带 }
   */
  glide(ctx, len, o = {}) {
    const b = ctx.b;
    const from = o.from ?? ctx.d;
    const s0 = ctx.c.cut(Math.max(8, Math.min(len, ctx.c.left - 4)));
    len = b.s - s0; // 快到路线尽头时实际铺出的会短一些
    if (o.to != null) ctx.d = o.to;
    else ctx.d = drift(ctx, b.half * 0.32);
    if (o.safe) {
      b.coinLine(s0 + 5, s0 + len - 3, from, ctx.d, 3.6);
      if (o.boost) b.boost(s0 + Math.min(len * 0.4, 26), lerp(from, ctx.d, 0.45));
      return;
    }
    if (ctx.df > 0.12 && b.r() < 0.4 && canHazard(ctx, s0 + len * 0.6)) {
      const hs = s0 + len * 0.62;
      hazard(ctx, hs); // 滑行线拐到障碍另一侧的通路上，并且在障碍之前就并过去
      b.coinLine(s0 + 5, hs - 10, from, ctx.d, 3.6);
      b.coinLine(hs - 10, s0 + len - 3, ctx.d, ctx.d, 3.6);
    } else if (b.r() < 0.25 && !ctx.rough) {
      // 滑行线自己绕一个弯，从鱼干身上穿过去：顺着金币线走就吃得到，要主动去够的是那一下绕行。
      // 刚从大起伏、雪包里出来时还在腾空落地，这种时候不绕
      const pick = clamp(ctx.d + b.sign() * b.half * 0.55, -(b.half - 2.2), b.half - 2.2);
      const fs = s0 + len * 0.62;
      b.coinLine(s0 + 5, fs, from, pick, 3.6);
      b.coinLine(fs, s0 + len - 3, pick, ctx.d, 3.6);
      b.fish(fs, pick, FISH_H);
    } else {
      b.coinLine(s0 + 5, s0 + len - 3, from, ctx.d, 3.6);
    }
    if (o.boost) b.boost(s0 + Math.min(len * 0.4, 26), lerp(from, ctx.d, 0.45));
  },

  /** 陡坡 + 缓冲：先俯冲一段陡的，再接到一段缓坡上把速度收一收 */
  steep(ctx) {
    const b = ctx.b;
    const from = ctx.d;
    const s0 = ctx.c.cut(b.rand(34, 50), { slope: Math.min(0.3, lerp(0.2, 0.27, ctx.df) * ctx.style.amp), wave: null });
    const s1 = ctx.c.cut(lerp(34, 24, ctx.df) + b.rand(0, 10), { slope: 0.07, wave: null });
    drift(ctx, b.half * 0.35);
    // 缓冲段上偶尔有一块石头：先把滑行线定到通路上，再铺金币
    if (ctx.df > 0.3 && b.r() < 0.5 && canHazard(ctx, s1 + 12)) hazard(ctx, s1 + 12);
    b.coinLine(s0, s1 + 12, from, ctx.d, 3.2);
  },

  /** 凹地：冲下一个陡坡，对面是一段缓上坡，要带着足够的速度才爬得出去 */
  hollow(ctx) {
    const b = ctx.b;
    const from = ctx.d;
    const s0 = ctx.c.cut(b.rand(14, 22), { slope: 0.24, wave: null });
    const grade = lerp(0.038, 0.068, ctx.df);
    const up = (lerp(0.7, 2.6, ctx.df) * ctx.style.amp) / grade;
    const s1 = ctx.c.cut(up, { slope: -grade, wave: null });
    ctx.c.cut(12, { slope: 0.2, wave: null });
    drift(ctx, b.half * 0.25);
    b.coinLine(s0, s1 + up * 0.6, from, ctx.d, 3);
    b.fish(s1 + up * 0.5, ctx.d, FISH_H); // 鱼干放在爬坡的半路上
  },

  /** 上坡：先靠一段陡坡蓄速，再爬一段长的缓坡，坡顶挂着鱼干 */
  uphill(ctx) {
    const b = ctx.b;
    const from = ctx.d;
    const run = ctx.c.cut(b.rand(22, 30), { slope: 0.2, wave: null });
    const grade = lerp(0.04, 0.07, ctx.df);
    const len = (lerp(1.0, 3.4, ctx.df) * ctx.style.amp) / grade;
    const s1 = ctx.c.cut(len, { slope: -grade, wave: null });
    const out = ctx.c.cut(14, { slope: 0.15, wave: null });
    drift(ctx, b.half * 0.35);
    b.coinLine(run, s1 + len, from, ctx.d, 3.2);
    if (ctx.df < 0.75 && b.r() < 0.55) b.boost(run + 8, lerp(from, ctx.d, 0.25)); // 蓄速段上的加速带：难度高了就不一定有
    b.coinLine(out + 2, out + 13, -ctx.d * 0.3, ctx.d * 0.3, 2.6);
    b.fish(out + 5, ctx.d, 1.8); // 鱼干挂在上坡顶的滑行线上，爬上去就吃到
  },

  /**
   * 连续大起伏：冲过坡顶会腾空，坡顶上方挂着一串金币
   * 腾空的时候空中没法转向，所以整段的滑行线是一条直线
   */
  rollers(ctx) {
    const b = ctx.b;
    const n = 2 + (b.r() < 0.4 + 0.35 * ctx.df ? 1 : 0);
    // 周期短、坡度大：第一张图十七八米每秒的速度也能冲出坡顶腾空
    const period = lerp(29, 27, ctx.df);
    const amp = clamp(0.23 * ctx.style.amp, 0.17, 0.21);
    const d = ctx.d;
    const s0 = ctx.c.cut(n * period, { wave: { amp, period, phase: 0, hop: true } });
    for (let k = 0; k < n; k++) {
      const crest = s0 + k * period; // 坡顶在每个周期的起点
      for (let j = 0; j < 4; j++) b.coin(crest + 2 + j * 2.6, d, 1.3 + Math.sin((j / 3) * Math.PI) * 0.9);
      if (k < n - 1) b.coinLine(crest + period * 0.35, crest + period * 0.85, d, d, 3.2);
      else b.fish(crest + 5, d, FISH_AIR); // 鱼干挂在最后一个坡顶的滑行线上，贴地和飞过去都吃得到
    }
  },

  /** 雪包：短周期的小起伏，一个接一个。和连续大起伏一样，滑行线保持直线 */
  moguls(ctx) {
    const b = ctx.b;
    const len = Math.min(b.rand(70, 110), ctx.c.left - 50);
    const period = lerp(17, 12.5, ctx.df);
    const amp = lerp(0.09, 0.14, ctx.df) * ctx.style.amp;
    const d = ctx.d;
    const s0 = ctx.c.cut(len, { wave: { amp, period, phase: 0, hop: true } });
    b.coinLine(s0 + 6, s0 + len - 4, d, d, 3.2);
    b.fish(s0 + len * 0.5, d, FISH_AIR);
  },

  /** 冰湖：整段冰面，摩擦小、转向打滑；金币走一条大 S 线 */
  ice(ctx) {
    const b = ctx.b;
    const len = Math.min(b.rand(80, 130), ctx.c.left - 50);
    const s0 = ctx.c.cut(len);
    b.zone('ice', s0, s0 + len, -b.half - 2, b.half + 2);
    const from = ctx.d;
    const mid = (from >= 0 ? -1 : 1) * b.half * 0.3;
    ctx.d = -mid * 0.7;
    const fishHere = !(ctx.df > 0.4 && b.r() < 0.5 && canHazard(ctx, s0 + len * 0.5)); // 一半冰湖放鱼干，一半放石头
    if (fishHere) {
      b.coinLine(s0 + 6, s0 + len * 0.5, from, mid, 3.2);
      // 鱼干就挂在 S 线的末尾：冰面上抓不住地，能按住这条线走到头才吃得到
      b.coinLine(s0 + len * 0.5, s0 + len - 6, mid, ctx.d, 3.2);
      b.fish(s0 + len - 10, ctx.d, FISH_H);
    } else {
      hazard(ctx, s0 + len * 0.5); // 滑行线在石头之前并到通路上
      b.coinLine(s0 + 6, s0 + len * 0.5 - 10, from, ctx.d, 3.2);
      b.coinLine(s0 + len * 0.5 - 10, s0 + len - 6, ctx.d, ctx.d, 3.2);
    }
  },

  /** 深雪带：一排排深雪，每排留一条能走的通道 */
  deep(ctx) {
    const b = ctx.b;
    const len = Math.min(b.rand(80, 110), ctx.c.left - 50);
    const s0 = ctx.c.cut(len);
    const rowLen = lerp(15, 11, ctx.df);
    const lane = lerp(6.5, 4.2, ctx.df);
    const lim = b.half - lane / 2 - 0.8;
    let lane0 = clamp(ctx.d, -lim, lim);
    for (let s = s0 + 6; s < s0 + len - rowLen; s += rowLen + 6) {
      lane0 = clamp(b.rand(-lim, lim), lane0 - b.half * 0.5, lane0 + b.half * 0.5);
      b.zone('deep', s, s + rowLen, -b.half - 1, lane0 - lane / 2);
      b.zone('deep', s, s + rowLen, lane0 + lane / 2, b.half + 1);
      b.coinLine(s - 1, s + rowLen + 1, lane0, lane0, 2.8);
    }
    ctx.d = lane0;
  },

  /** 侧风：整段被风吹向一边，要顶着风滑 */
  wind(ctx) {
    const b = ctx.b;
    const len = Math.min(b.rand(70, 120), ctx.c.left - 50);
    const s0 = ctx.c.cut(len);
    const dir = b.sign();
    b.zone('wind', s0, s0 + len, -b.half - 5, b.half + 5, dir * lerp(2.2, 4.2, ctx.df));
    const from = ctx.d;
    const fish = b.r() >= 0.5 || ctx.df <= 0.5; // 一半风区放鱼干，一半放石头
    if (fish) ctx.d = -dir * b.half * 0.6; // 滑行线一路偏到上风一侧，鱼干就在线的末端：顶着风才吃得到
    else ctx.d = -dir * b.half * 0.35;
    b.coinLine(s0 + 6, s0 + len - 6, from, ctx.d, 3.4);
    if (!fish && canHazard(ctx, s0 + len * 0.6)) hazard(ctx, s0 + len * 0.6);
    if (fish) b.fish(s0 + len - 8, ctx.d, FISH_H);
  },

  /** 林间段：雪道收窄，两边紧贴着树。树在护栏外面，是装饰，撞不到 */
  grove(ctx) {
    const b = ctx.b;
    const len = Math.min(b.rand(60, 100), ctx.c.left - 60);
    const w = Math.max(8.5, b.width - lerp(1.6, 3.2, ctx.df));
    ctx.c.cut(14, { width: w }); // 慢慢变窄
    const s0 = ctx.c.cut(len, { width: w });
    ctx.c.cut(14, { width: b.width }); // 恢复宽度
    const from = ctx.d;
    ctx.d = clamp(drift(ctx, b.half * 0.3), -(w / 2 - 2.6), w / 2 - 2.6);
    b.coinLine(s0 - 10, s0 + len + 4, from, ctx.d, 3.6);
    for (let s = s0 - 4; s < s0 + len; s += b.rand(4.5, 7)) {
      for (const side of [-1, 1]) b.trees.push({ s: s + b.rand(-1, 1), d: side * (w / 2 + b.rand(0.9, 2.4)), size: b.rand(0.9, 1.35) });
    }
  },
};

/**
 * 按权重挑下一段地形，不和上一段相同
 * @param {object} ctx @param {string} last 上一段地形的名字
 */
function pickTerrain(ctx, last) {
  const wt = ctx.style.wt;
  const total = Object.values(wt).reduce((a, b) => a + b, 0);
  let name = last;
  for (let tries = 0; tries < 20 && name === last; tries++) {
    let x = ctx.b.r() * total;
    name = 'glide';
    for (const k of Object.keys(wt)) {
      x -= wt[k];
      if (x < 0) {
        name = k;
        break;
      }
    }
  }
  return name;
}

/**
 * 铺完一关：沿路线依次铺引导段、各段地形、缓冲段、收尾段
 * @returns {number} 终点前滑行线的横向位置
 */
function lay(b, route, style, df) {
  const c = new Cursor(b, route);
  // 障碍名额：前几十关一个都没有，之后慢慢多起来，到最后一关也只有六七个
  const ctx = { b, c, df, style, d: 0, budget: Math.max(0, Math.round(lerp(-1.6, 5.2, df) + b.r() * 1.6)), lastObs: 0 };
  TERRAIN.glide(ctx, Math.min(64, c.left * 0.22), { safe: true, to: b.rand(-0.2, 0.2) * b.half });
  let last = '';
  ctx.rough = false; // 上一段地形是不是会一路腾空的（大起伏、雪包）
  while (c.left > 150) {
    last = pickTerrain(ctx, last);
    TERRAIN[last](ctx);
    ctx.rough = last === 'rollers' || last === 'moguls';
    // 两段地形之间留一段缓冲：难度越高越短，但高速时也要有一秒钟左右走位的时间
    TERRAIN.glide(ctx, Math.min(lerp(46, 34, df) * b.rand(0.8, 1.25), c.left * 0.6));
  }
  TERRAIN.glide(ctx, c.left - 6, { safe: true, boost: true }); // 收尾：踩上加速带冲进终点
  // 弯道外侧种一排树，一眼就能看出转弯
  for (const seg of route) {
    if (Math.abs(seg.turn) < 30) continue;
    const side = Math.sign(seg.turn);
    for (let s = seg.s0 + 8; s < seg.s0 + seg.len - 4; s += b.rand(6, 10)) {
      b.trees.push({ s, d: side * (b.half + b.rand(1.8, 3.4)), size: b.rand(0.85, 1.25) });
    }
  }
  return ctx.d;
}

// -------------------------------------------------------------
// 每张地图的雪道风格（顺序和 config.CHAPTERS 一致）
//   w      这张图起点的雪道宽度（米），图内越往后越窄
//   len    路线长度倍率；amp 地形剧烈程度的倍率
//   wt     各地形的出现权重（越大越常见）
// -------------------------------------------------------------
const MAP_STYLE = [
  { w: 16, len: 1.0, amp: 0.8, wt: { steep: 3, rollers: 3, moguls: 1 } }, // 初雪坡
  { w: 14, len: 1.0, amp: 0.9, wt: { rollers: 3, grove: 3, moguls: 2, steep: 2, hollow: 1 } }, // 松林小径
  { w: 16, len: 1.05, amp: 0.9, wt: { ice: 4, deep: 3, rollers: 2, moguls: 1, steep: 1 } }, // 冰湖
  { w: 13, len: 1.05, amp: 1.15, wt: { steep: 4, hollow: 3, uphill: 2, rollers: 3, moguls: 1 } }, // 跳台峡谷
  { w: 14, len: 1.05, amp: 1.0, wt: { wind: 4, moguls: 2, deep: 2, steep: 2, rollers: 1 } }, // 暴风雪之夜
  { w: 14, len: 1.1, amp: 1.1, wt: { moguls: 4, ice: 2, hollow: 2, rollers: 2, steep: 1 } }, // 极光冰原
  { w: 14, len: 1.1, amp: 1.0, wt: { rollers: 4, hollow: 2, uphill: 2, moguls: 2, grove: 2 } }, // 樱花雪谷
  { w: 14, len: 1.1, amp: 1.15, wt: { moguls: 3, rollers: 3, steep: 2, hollow: 2, grove: 1 } }, // 糖果雪乡
  { w: 13, len: 1.05, amp: 1.2, wt: { uphill: 3, steep: 3, hollow: 2, moguls: 2, wind: 1 } }, // 火山温泉
  { w: 13, len: 1.15, amp: 1.2, wt: { steep: 2, hollow: 2, uphill: 2, rollers: 3, moguls: 3, ice: 2, deep: 2, wind: 2, grove: 1 } }, // 香菇仔之巅
];

/** 关卡总数（10 张地图 × 20 关 = 200） */
export const LEVEL_COUNT = CHAPTERS.length * PER_CHAPTER;

/** 每张地图的关卡数（从 config.js 转出，方便其他模块沿用原来的导入路径） */
export { PER_CHAPTER };

/**
 * 生成指定关卡的完整数据
 * @param {number} id 关卡号（1 开始）
 * @returns {object} 关卡数据
 */
export function getLevel(id) {
  const map = Math.floor((id - 1) / PER_CHAPTER); // 第几张地图（0 开始）
  const q = ((id - 1) % PER_CHAPTER) / (PER_CHAPTER - 1); // 图内进度 0~1
  const chapter = CHAPTERS[map];
  const style = MAP_STYLE[map];
  // 难度：每张地图占 0.1，图内从低到高；每张图的第一关再低 0.06（刚换地图先缓一缓）
  const df = clamp(map / 10 + q * 0.1 - 0.06 * (1 - q), 0, 1);
  const rm = rng(id * 131 + 5);
  const b = new LevelBuilder(id, {
    width: style.w - lerp(0, 3.2, q),
    slope: 0.12,
    roll: lerp(0.035, 0.075, df), // 普通路段的缓起伏：越往后越明显
    macro: { amp: lerp(0.02, 0.045, df), period: 120 + rm() * 120 },
  });
  const target = Math.round(lerp(330, 880, (id - 1) / (LEVEL_COUNT - 1)) * style.len);

  b.piece(34, { slope: 0.1, wave: null }); // 起点：弹弓区域
  const route = planRoute(b, df, target, b.s);
  const line = lay(b, route, style, df);
  b.piece(26, { slope: 0.08, wave: null }); // 终点门
  b.finishS = b.s + 8;
  b.piece(70, { slope: 0.01, wave: null }); // 终点后的缓冲区
  b.coinLine(b.finishS - 14, b.finishS + 6, line, 0, 2.2);
  cleanup(b);
  return {
    id,
    chapter,
    diff: df,
    pieces: b.pieces,
    obstacles: b.obstacles,
    coins: b.coins,
    fish: pickFish(b),
    boosts: b.boosts,
    ramps: [],
    zones: b.zones,
    flags: [],
    trees: b.trees,
    finishS: b.finishS,
  };
}

/**
 * 清理：删掉起点附近的障碍；删掉和障碍重叠的金币和鱼干
 * @param {LevelBuilder} b
 */
function cleanup(b) {
  const near = (o, x, r) => Math.abs(o.s - x.s) < r && Math.abs(o.d - x.d) < r;
  b.obstacles = b.obstacles.filter((o) => o.s > 120 && !b.boosts.some((x) => near(o, x, 2.5)));
  b.coins = b.coins.filter((c) => !b.obstacles.some((o) => near(c, o, o.r + 0.9)));
  b.fishCand = b.fishCand.filter((c) => !b.obstacles.some((o) => near(c, o, o.r + 0.9)));
}

/**
 * 从候选点里挑 3 条鱼干：前/中/后三段各一条，保证分布均匀
 *   哪一段没有候选，就在这一段中间的金币线上补一个；
 *   相邻两条尽量放在同一侧——两条鱼干又近又分列雪道两边的话，根本来不及横过去
 * @param {LevelBuilder} b
 */
function pickFish(b) {
  const end = b.finishS;
  for (let k = 0; k < 3; k++) {
    const a = (end * k) / 3, z = (end * (k + 1)) / 3;
    if (b.fishCand.some((f) => f.s >= a && f.s < z)) continue;
    const mid = (a + z) / 2;
    let best = null;
    for (const c of b.coins) if (c.s > a + 20 && c.s < z - 20 && (!best || Math.abs(c.s - mid) < Math.abs(best.s - mid))) best = c;
    if (best) b.fishCand.push({ s: best.s, d: best.d, h: FISH_H });
  }
  const res = [];
  let lastD = 0;
  for (let k = 0; k < 3; k++) {
    const a = (end * k) / 3, z = (end * (k + 1)) / 3;
    const pool = b.fishCand.filter((f) => f.s >= a && f.s < z && !res.includes(f));
    if (pool.length) {
      // 离上一条鱼干的横向位置越近越优先
      pool.sort((x, y) => Math.abs(x.d - lastD) - Math.abs(y.d - lastD));
      const f = pool[Math.floor(b.r() * b.r() * pool.length)];
      lastD = f.d;
      res.push(f);
    }
  }
  // 不够 3 条时（整关连一枚金币都没有），沿中线补
  while (res.length < 3) res.push({ s: 90 + (end - 130) * (res.length / 3 + 0.15), d: 0, h: FISH_H });
  return res.sort((x, y) => x.s - y.s).map((f) => ({ ...f }));
}
