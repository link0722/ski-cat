// =============================================================
// levels.js —— 90 个关卡（15 章 × 6 关）
// 关卡不是逐个坐标手写的，而是由“路段模板”拼接而成：
//   每个模板（slalom 绕桩、rockField 乱石阵、jump 跳台……）
//   负责追加一段赛道，并在这段里摆放障碍/金币/机关。
// 同一个模板配合不同的难度 diff(0~1)、长度、转向，就能拼出风格各异的路线。
// 关卡用固定随机种子生成，所以每次打开都是同一张图。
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

/** 线性插值 */
const lerp = (a, b, t) => a + (b - a) * t;

// -------------------------------------------------------------
// 关卡构建器：记录赛道分段 + 各类物体
// -------------------------------------------------------------
class LevelBuilder {
  /**
   * @param {number} id 关卡号
   * @param {object} opt { width 默认赛道宽, edge 默认边缘, slope 默认坡度 }
   */
  constructor(id, opt) {
    this.id = id;
    this.r = rng(id * 7919 + 13);
    this.s = 0; // 当前已铺到的赛道长度
    this.width = opt.width; // 默认宽度
    this.edge = opt.edge || 'fence';
    this.slope = opt.slope ?? 0.12;
    this.pieces = []; // 赛道分段
    this.obstacles = []; // 障碍物（树、石头、雪人、雪球）
    this.coins = []; // 金币
    this.fishCand = []; // 鱼干候选位置（最后挑 3 个）
    this.boosts = []; // 加速带
    this.ramps = []; // 跳台
    this.zones = []; // 区域：冰面 ice / 深雪 deep / 侧风 wind
    this.flags = []; // 旗门（纯装饰，不会撞）
    this.finishS = 0; // 终点线位置
    // 默认的路面缓起伏：普通路段都会叠加一点波浪，让赛道有上有下
    //   amp 坡度起伏幅度（0 = 平直的一路下坡）
    this.roll = opt.roll ?? 0.05;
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
   * @param {object} o { turn 转角(度,右正), slope 坡度, width 宽度, edge 边缘, gap 是否冰谷,
   *                     wave 波浪起伏 {amp 坡度幅度, period 周期(米), phase 相位}（null=不起伏） }
   * @returns {number} 本段起点 s
   */
  piece(len, o = {}) {
    const s0 = this.s;
    // 没有指定坡度的普通路段，自动叠加默认的缓起伏；
    // 指定了坡度（起点/终点/跳台/上坡）或悬崖、冰谷，保持平直，保证机关手感稳定
    let wave = o.wave;
    if (wave === undefined) {
      const plain = o.slope === undefined && !o.gap && (o.edge ?? this.edge) !== 'cliff';
      wave = plain && this.roll > 0 ? { amp: this.roll, period: this.rand(34, 52), phase: this.rand(0, 6.28) } : null;
    }
    this.pieces.push({
      len,
      turn: o.turn || 0,
      slope: o.slope ?? this.slope,
      width: o.width ?? this.width,
      edge: o.edge ?? this.edge,
      gap: !!o.gap,
      wave,
    });
    this.s += len;
    return s0;
  }

  /** 放一棵树（会被撞） */
  tree(s, d, size = 1) {
    this.obstacles.push({ type: 'tree', s, d, r: 0.85 * size, top: 4 * size, size });
  }

  /** 放一块石头 */
  rock(s, d, size = 1) {
    this.obstacles.push({ type: 'rock', s, d, r: 1.0 * size, top: 1.3 * size, size });
  }

  /**
   * 放一个左右移动的雪人
   * @param {number} amp 摆动幅度  @param {number} speed 摆动角速度
   */
  snowman(s, d, amp, speed) {
    this.obstacles.push({ type: 'snowman', s, d, r: 0.9, top: 2.3, size: 1, amp, speed, phase: this.rand(0, 6.28) });
  }

  /**
   * 放一个横穿赛道滚动的大雪球
   * @param {number} speed 横向滚动速度（正=向右）  @param {number} span 来回范围（半宽）
   */
  snowball(s, speed, span) {
    this.obstacles.push({ type: 'snowball', s, d: 0, r: 1.25, top: 2.5, size: 1, roll: speed, span, phase: this.rand(0, 1) });
  }

  /**
   * 放一面旗门小旗（纯装饰，标出推荐路线）
   * @param {number} color 旗子颜色
   */
  flag(s, d, color) {
    this.flags.push({ s, d, color });
  }

  /** 放一个雪堆（矮矮的雪包，会被撞） */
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

  /** 放跳台（w=宽度） */
  ramp(s, d, w) {
    this.ramps.push({ s, d, w, len: 5 });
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
// 路段模板：每个函数追加一段赛道并摆放内容
//   b = LevelBuilder，df = 难度(0~1)，o = 额外参数
// -------------------------------------------------------------
const SEC = {
  /** 起点：弹弓区域，平缓、无障碍 */
  start(b) {
    b.piece(34, { slope: 0.1 });
  },

  /** 平稳滑行段：中间一串金币，左右轻微摆动 */
  cruise(b, df, o = {}) {
    const len = o.len || 60;
    const s0 = b.piece(len, { turn: o.turn || 0 });
    const off = b.rand(-0.25, 0.25) * b.width;
    b.coinLine(s0 + 6, s0 + len - 6, off * 0.3, off);
  },

  /** 弯道：金币沿内侧排列 */
  curve(b, df, o = {}) {
    const len = o.len || 70;
    const turn = o.turn ?? b.sign() * lerp(25, 50, df);
    const s0 = b.piece(len, { turn });
    const inside = Math.sign(turn) * b.half * 0.45;
    b.coinLine(s0 + 8, s0 + len - 8, 0, inside);
    // 弯道外侧放几棵树，增加压迫感
    for (let k = 0; k < 3; k++) b.tree(s0 + 15 + k * 18, -Math.sign(turn) * (b.half - 1.5), 1.1);
  },

  /** S 弯：一左一右两个弯，内侧拐角各有树 */
  sbend(b, df, o = {}) {
    const len = o.len || 100;
    const dir = b.sign();
    const ang = lerp(30, 55, df);
    const s0 = b.piece(len / 2, { turn: dir * ang });
    const s1 = b.piece(len / 2, { turn: -dir * ang });
    b.tree(s0 + len * 0.25, dir * (b.half - 2.2), 1.2);
    b.tree(s1 + len * 0.25, -dir * (b.half - 2.2), 1.2);
    b.coinLine(s0 + 5, s0 + len / 2, 0, dir * b.half * 0.35);
    b.coinLine(s1, s1 + len / 2 - 5, -dir * b.half * 0.35, 0);
    b.fish(s1 + len * 0.25, dir * (b.half - 2.2)); // 鱼干放在外侧，需要冒险
  },

  /**
   * 旗门绕桩：每个旗门一侧被一小簇雪堆/石头/小树挡住，必须左右交替穿过。
   * 障碍错落摆放（前后、大小都有变化），不再是整齐的一排“树墙”。
   */
  slalom(b, df, o = {}) {
    const n = o.n || 5;
    const spacing = lerp(28, 16, df);
    const len = n * spacing + 16;
    const s0 = b.piece(len, { turn: o.turn || 0 });
    let side = b.sign();
    const colors = [0xe53935, 0x1e88e5];
    for (let k = 0; k < n; k++) {
      const s = s0 + 12 + k * spacing;
      const openW = lerp(5.8, 3.8, df); // 留给猫的通道宽度
      // 通道在 -side 一侧的赛道边上，宽 openW；其余部分是挡路区
      const inner = -side * (b.half - openW); // 挡路区靠近通道的边界
      // 旗门小旗：插在通道和挡路区的交界处，红蓝交替
      b.flag(s, inner, colors[k % 2]);
      // 挡路区：一簇大小不一、前后错开的障碍，从交界处一直排到另一侧赛道边
      let d = inner + side * 0.8;
      while (side * d < b.half + 0.5) {
        const ds = b.rand(-2.2, 2.2); // 前后错开
        const pick = b.r();
        if (pick < 0.45) b.mound(s + ds, d, b.rand(0.9, 1.25));
        else if (pick < 0.8) b.rock(s + ds, d, b.rand(0.75, 1.05));
        else b.tree(s + ds, d, b.rand(0.7, 0.9));
        d += side * b.rand(1.6, 2.0);
      }
      // 通道里放金币
      b.coin(s, -side * (b.half - openW / 2));
      if (k === Math.floor(n / 2)) b.fish(s, -side * (b.half - openW / 2));
      side = -side;
    }
  },

  /**
   * 大波浪：连续的坡顶和坡底，有上有下。
   * 速度够快时冲过坡顶会腾空，坡顶上方挂着一串高处的金币奖励飞跃。
   */
  waves(b, df, o = {}) {
    const n = o.n || 3; // 波浪个数
    const period = o.period || lerp(48, 36, df);
    const amp = o.amp || lerp(0.13, 0.22, df);
    const s0 = b.piece(n * period, { turn: o.turn || 0, wave: { amp, period, phase: 0, hop: true } });
    for (let k = 0; k < n; k++) {
      // 坡顶（路面向下弯得最厉害）在每个周期的起点附近
      const crest = s0 + k * period + 4;
      const d = b.rand(-0.25, 0.25) * b.width;
      for (let j = 0; j < 4; j++) b.coin(crest + 3 + j * 2.6, d, 1.4 + Math.sin((j / 3) * Math.PI) * 0.9);
      // 坡底放障碍（难度越高越多）
      const trough = s0 + k * period + period * 0.55;
      if (df > 0.25) b.rock(trough, b.rand(-b.half + 1.5, b.half - 1.5), b.rand(0.8, 1.1));
      if (df > 0.6 && b.r() < 0.6) b.mound(trough + 6, b.rand(-b.half + 1.5, b.half - 1.5), 1);
      b.coinLine(trough - 8, trough + 2, -d * 0.5, 0, 3);
    }
    b.fish(s0 + period * Math.floor(n / 2) + 9, 0, 2.2); // 鱼干挂在坡顶高处，需要飞起来吃
  },

  /** 小雪包连跳：短周期的小起伏，金币沿 S 形摆放 */
  moguls(b, df, o = {}) {
    const len = o.len || 80;
    const period = lerp(16, 12, df);
    const amp = lerp(0.1, 0.15, df);
    const s0 = b.piece(len, { turn: o.turn || 0, wave: { amp, period, phase: 0, hop: true } });
    const ph = b.rand(0, 6.28);
    for (let s = s0 + 6; s < s0 + len - 4; s += 3.2) b.coin(s, Math.sin((s - s0) * 0.09 + ph) * b.half * 0.55);
    // 两侧点缀雪堆
    for (let s = s0 + 10; s < s0 + len - 6; s += lerp(18, 11, df)) b.mound(s, b.sign() * b.rand(b.half * 0.5, b.half - 1), b.rand(0.8, 1.1));
    b.fish(s0 + len * 0.5, Math.sin(len * 0.5 * 0.09 + ph) * b.half * 0.55);
  },

  /** 乱石阵/密林：一条蜿蜒的安全通道，两边随机摆放石头（或树） */
  rockField(b, df, o = {}) {
    const len = o.len || 100;
    const s0 = b.piece(len, { turn: o.turn || 0 });
    const corridor = lerp(7, 3.8, df); // 通道宽度
    const freq = lerp(0.04, 0.08, df);
    const ph = b.rand(0, 6.28);
    const amp = b.half - corridor / 2 - 0.5;
    const center = (s) => Math.sin((s - s0) * freq + ph) * amp * 0.8;
    const rowGap = lerp(10, 5.5, df);
    for (let s = s0 + 8; s < s0 + len - 6; s += rowGap) {
      const c = center(s);
      const count = Math.round(lerp(1.5, 3.5, df) + b.rand(0, 1));
      for (let k = 0; k < count; k++) {
        const d = b.rand(-b.half + 0.6, b.half - 0.6);
        if (Math.abs(d - c) < corridor / 2 + 1.1) continue; // 不堵通道
        if (o.trees) b.tree(s + b.rand(-1.5, 1.5), d, b.rand(0.8, 1.2));
        else b.rock(s + b.rand(-1.5, 1.5), d, b.rand(0.7, 1.25));
      }
      b.coin(s + rowGap / 2, center(s + rowGap / 2));
    }
    b.fish(s0 + len * 0.6, center(s0 + len * 0.6));
  },

  /** 窄道：赛道收窄，两边贴着树 */
  narrow(b, df, o = {}) {
    const len = o.len || 70;
    const w = o.w || lerp(11, 8.5, df);
    const s0 = b.piece(len, { width: w, turn: o.turn || 0 });
    b.piece(14); // 恢复宽度的过渡段
    for (let s = s0 + 10; s < s0 + len; s += 9) {
      b.tree(s, -(w / 2 - 0.4), 0.9);
      b.tree(s + 4.5, w / 2 - 0.4, 0.9);
    }
    // 难度高时，窄道中间交错放石头
    if (df > 0.45) {
      for (let s = s0 + 20, k = 0; s < s0 + len - 10; s += 22, k++) b.rock(s, (k % 2 ? 1 : -1) * w * 0.18, 0.8);
    }
    b.coinLine(s0 + 6, s0 + len - 6, 0, 0, 4);
    b.fish(s0 + len * 0.5, (b.r() < 0.5 ? -1 : 1) * (w * 0.3));
  },

  /** 加速带直道 */
  boostRun(b, df, o = {}) {
    const len = o.len || 60;
    const s0 = b.piece(len, { slope: b.slope + 0.03 });
    const d = b.rand(-0.25, 0.25) * b.width;
    b.boost(s0 + 10, d);
    b.boost(s0 + 32, -d * 0.5);
    b.coinLine(s0 + 15, s0 + 30, d, -d * 0.5, 2.5);
    if (df > 0.35) b.rock(s0 + 44, d, 1);
  },

  /** 上坡：先给一段陡坡蓄速，再爬坡，坡顶有金币 */
  uphill(b, df, o = {}) {
    const len = o.len || lerp(22, 45, df);
    const grade = o.grade || lerp(0.04, 0.09, df);
    const s0 = b.piece(30, { slope: 0.2 });
    const s1 = b.piece(len, { slope: -grade });
    b.piece(16, { slope: 0.14 });
    b.coinLine(s0 + 5, s0 + 28, 0, 0, 3);
    b.coinLine(s1 + len - 8, s1 + len + 6, -1.5, 1.5, 2.5);
    b.fish(s1 + len, 0, 1.4);
  },

  /** 冰湖：整段冰面，稀疏石头 */
  ice(b, df, o = {}) {
    const len = o.len || 100;
    const s0 = b.piece(len, { turn: o.turn || 0 });
    b.zone('ice', s0, s0 + len, -b.half - 2, b.half + 2);
    const rows = Math.floor(len / lerp(22, 13, df));
    for (let k = 0; k < rows; k++) {
      const s = s0 + 12 + (k * (len - 20)) / rows;
      const d = b.rand(-b.half + 1.5, b.half - 1.5);
      b.rock(s, d, b.rand(0.8, 1.3));
      b.coin(s, d + (d > 0 ? -3 : 3));
      if (df > 0.5 && b.r() < 0.5) b.rock(s + 5, -d * 0.6, 0.9);
    }
    const fs = s0 + len * 0.5;
    b.fish(fs, b.sign() * (b.half - 1.2));
  },

  /** 深雪带：一排排深雪，每排留一条可走的通道 */
  deep(b, df, o = {}) {
    const len = o.len || 90;
    const s0 = b.piece(len, { turn: o.turn || 0 });
    const rowLen = lerp(16, 11, df);
    const lane = lerp(6, 3.4, df);
    for (let s = s0 + 6; s < s0 + len - rowLen; s += rowLen + 4) {
      const c = b.rand(-b.half + lane / 2 + 0.5, b.half - lane / 2 - 0.5);
      b.zone('deep', s, s + rowLen, -b.half - 2, c - lane / 2);
      b.zone('deep', s, s + rowLen, c + lane / 2, b.half + 2);
      b.coinLine(s + 2, s + rowLen - 2, c, c, 3);
    }
    b.fish(s0 + len * 0.5, 0);
  },

  /** 分岔路：中间一座小树林把赛道分成两条——险路有鱼干，稳路走深雪 */
  fork(b, df, o = {}) {
    const len = o.len || 140;
    const wide = b.width + 10;
    b.piece(26, { width: wide }); // 加宽的引导段：留足时间选择走哪条路
    const s0 = b.piece(len - 32, { width: wide, turn: o.turn || 0 });
    b.piece(16, { width: b.width });
    const mid = len - 32;
    const islandHalf = 2.6;
    // 中央小树林
    for (let s = s0 + 4; s < s0 + mid - 4; s += 5) {
      b.tree(s, -islandHalf + 1, 1.1);
      b.tree(s + 2.5, islandHalf - 1, 1.1);
    }
    const risky = b.sign(); // 险路在哪一侧
    const pathC = (side) => side * (islandHalf + (wide / 2 - islandHalf) / 2); // 该侧路线中心
    // 险路：石头 + 金币 + 鱼干
    const rc = pathC(risky);
    for (let s = s0 + 10, k = 0; s < s0 + mid - 8; s += lerp(14, 9, df), k++) {
      b.rock(s, rc + (k % 2 ? 1.6 : -1.6), 0.9);
      b.coin(s + 3, rc + (k % 2 ? -1.4 : 1.4));
    }
    b.fish(s0 + mid * 0.55, rc);
    // 稳路：深雪拖慢速度，但没有障碍
    const sc = pathC(-risky);
    // 深雪铺满整条稳路（从小树林边缘一直到赛道外侧）
    // 深雪最长 60 米：稳路会慢一些，但不至于把猫困死在里面
    b.zone('deep', s0 + 12, Math.min(s0 + mid - 12, s0 + 72), -risky * islandHalf, -risky * (wide / 2 + 2));
    b.coinLine(s0 + 6, s0 + 10, sc, sc, 2);
  },

  /** 跳台 + 冰谷：速度不够就会掉下去 */
  jump(b, df, o = {}) {
    const gapLen = o.gap || lerp(8, 14, df);
    const run = b.piece(34, { slope: 0.16 });
    if (o.boost !== false && df < 0.6) b.boost(run + 8, 0, b.width - 2);
    b.coinLine(run + 14, run + 26, 0, 0, 3);
    b.ramp(run + 28, 0, b.width);
    const g0 = b.piece(gapLen, { gap: true, edge: 'cliff' });
    b.piece(30, { slope: 0.14 });
    // 空中一条弧形金币，正中间放鱼干
    for (let k = 1; k < 4; k++) b.coin(g0 + (gapLen * k) / 4, 0, 2.5 + Math.sin((k / 4) * Math.PI) * 1.2);
    b.fish(g0 + gapLen / 2 + 3, 0, 3.6);
  },

  /** 移动雪人：左右来回走动 */
  movers(b, df, o = {}) {
    const n = o.n || 4;
    const spacing = lerp(26, 17, df);
    const len = n * spacing + 16;
    const s0 = b.piece(len, { turn: o.turn || 0 });
    for (let k = 0; k < n; k++) {
      const s = s0 + 12 + k * spacing;
      b.snowman(s, 0, b.half * lerp(0.55, 0.75, df), lerp(0.9, 1.9, df));
      b.coin(s + spacing / 2, b.rand(-2, 2));
    }
    b.fish(s0 + len * 0.5, b.sign() * (b.half - 1.5));
  },

  /** 滚雪球：大雪球横穿赛道 */
  rollers(b, df, o = {}) {
    const n = o.n || 4;
    const spacing = lerp(30, 20, df);
    const len = n * spacing + 16;
    const s0 = b.piece(len, { turn: o.turn || 0 });
    for (let k = 0; k < n; k++) {
      const s = s0 + 14 + k * spacing;
      b.snowball(s, (k % 2 ? 1 : -1) * lerp(4, 7.5, df), b.half + 4);
      b.coinLine(s - 6, s + 6, 0, 0, 3);
    }
    b.fish(s0 + 14 + Math.floor(n / 2) * spacing, 0);
  },

  /** 侧风区：持续把猫吹向一边，下风处有石头 */
  wind(b, df, o = {}) {
    const len = o.len || 120;
    const dir = o.dir || b.sign();
    const s0 = b.piece(len, { turn: o.turn || 0 });
    b.zone('wind', s0, s0 + len, -b.half - 5, b.half + 5, dir * lerp(2.5, 5, df));
    for (let s = s0 + 12; s < s0 + len - 8; s += lerp(16, 10, df)) {
      b.rock(s, dir * b.rand(b.half * 0.35, b.half - 0.8), b.rand(0.8, 1.2));
      if (b.r() < df) b.rock(s + 6, b.rand(-b.half * 0.4, b.half * 0.4), 0.8);
      b.coin(s + 4, -dir * b.rand(0, b.half * 0.6));
    }
    b.fish(s0 + len * 0.6, -dir * (b.half - 1.2)); // 鱼干在上风处，需要顶风
  },

  /** 悬崖栈道：两侧是悬崖，赛道变窄并有 S 弯 */
  cliffs(b, df, o = {}) {
    const len = o.len || 120;
    const w = lerp(12, 8.5, df);
    const dir = b.sign();
    const ang = lerp(25, 45, df);
    b.piece(12, { width: w, edge: 'cliff' });
    const s0 = b.piece(len / 2, { width: w, edge: 'cliff', turn: dir * ang });
    const s1 = b.piece(len / 2, { width: w, edge: 'cliff', turn: -dir * ang });
    b.piece(12, { width: b.width });
    b.coinLine(s0, s0 + len / 2 - 4, 0, -dir * w * 0.25);
    b.coinLine(s1 + 4, s1 + len / 2, dir * w * 0.25, 0);
    if (df > 0.6) {
      b.rock(s0 + len * 0.3, dir * w * 0.15, 0.8);
      b.rock(s1 + len * 0.25, -dir * w * 0.15, 0.8);
    }
    b.fish(s0 + len * 0.4, -dir * (w / 2 - 1));
  },

  /** 终点：终点门 + 平缓的缓冲区 */
  finish(b) {
    const s0 = b.piece(26, { slope: 0.08 });
    b.finishS = s0 + 8;
    b.piece(70, { slope: 0.01 });
    b.coinLine(s0 - 10, s0 + 6, 0, 0, 2.2);
  },
};

// -------------------------------------------------------------
// 前 5 章（30 关）手工编排
//   每项：[模板名, 参数]；diff 为该关难度（0~1，是在全部 90 关里的相对难度）
// -------------------------------------------------------------
const HAND_PLANS = [
  // ===== 第 1 章 初雪坡：教学，宽道，缓起伏 =====
  { w: 16, diff: 0.0, plan: [['cruise', { len: 60 }], ['waves', { n: 2, amp: 0.1 }], ['curve', { turn: 25 }], ['cruise', { len: 40 }]] },
  { w: 16, diff: 0.03, plan: [['cruise', { len: 40 }], ['curve', { turn: -30 }], ['slalom', { n: 3 }], ['waves', { n: 2 }]] },
  { w: 16, diff: 0.06, plan: [['waves', { n: 2 }], ['rockField', { len: 80 }], ['curve', { turn: -35 }], ['slalom', { n: 4 }]] },
  { w: 16, diff: 0.09, plan: [['sbend', { len: 100 }], ['moguls', { len: 60 }], ['slalom', { n: 4 }], ['curve', {}]] },
  { w: 15, diff: 0.12, plan: [['waves', { n: 3 }], ['uphill', { len: 22, grade: 0.04 }], ['rockField', { len: 100 }], ['sbend', { len: 90 }]] },
  { w: 15, diff: 0.16, plan: [['slalom', { n: 5 }], ['waves', { n: 2 }], ['rockField', { len: 110 }], ['narrow', { len: 60, w: 11 }], ['sbend', {}]] },

  // ===== 第 2 章 松林小径：密林、窄道、加速带 =====
  { w: 14, diff: 0.15, plan: [['boostRun', {}], ['waves', { n: 3 }], ['curve', { turn: -40 }], ['narrow', { len: 70 }]] },
  { w: 14, diff: 0.18, plan: [['sbend', {}], ['rockField', { len: 120, trees: true }], ['boostRun', {}], ['moguls', { len: 70 }]] },
  { w: 14, diff: 0.21, plan: [['narrow', { len: 80, w: 10 }], ['waves', { n: 3 }], ['slalom', { n: 5 }], ['boostRun', {}], ['sbend', {}]] },
  { w: 14, diff: 0.24, plan: [['rockField', { len: 130, trees: true }], ['uphill', { len: 30, grade: 0.06 }], ['waves', { n: 3 }], ['slalom', { n: 5 }]] },
  { w: 14, diff: 0.27, plan: [['sbend', {}], ['narrow', { len: 90, w: 9 }], ['moguls', { len: 80 }], ['curve', {}], ['boostRun', {}]] },
  { w: 14, diff: 0.3, plan: [['slalom', { n: 6 }], ['waves', { n: 3 }], ['rockField', { len: 140, trees: true }], ['narrow', { len: 90, w: 9 }], ['sbend', {}]] },

  // ===== 第 3 章 冰湖：冰面、深雪、分岔 =====
  { w: 16, diff: 0.24, plan: [['waves', { n: 2 }], ['ice', { len: 100 }], ['curve', {}], ['deep', { len: 80 }]] },
  { w: 16, diff: 0.27, plan: [['deep', { len: 100 }], ['sbend', {}], ['ice', { len: 120 }], ['waves', { n: 3 }]] },
  { w: 16, diff: 0.29, plan: [['fork', { len: 140 }], ['ice', { len: 100 }], ['uphill', {}], ['moguls', { len: 70 }]] },
  { w: 16, diff: 0.31, plan: [['ice', { len: 140, turn: 30 }], ['waves', { n: 3 }], ['deep', { len: 100 }], ['fork', { len: 140 }]] },
  { w: 16, diff: 0.34, plan: [['deep', { len: 120 }], ['curve', {}], ['fork', { len: 150 }], ['ice', { len: 120 }], ['rockField', { len: 100 }]] },
  { w: 16, diff: 0.36, plan: [['fork', { len: 150 }], ['ice', { len: 140, turn: -35 }], ['waves', { n: 3 }], ['deep', { len: 110 }], ['slalom', { n: 6 }], ['sbend', {}]] },

  // ===== 第 4 章 跳台峡谷：跳台、悬崖、移动雪人 =====
  { w: 14, diff: 0.3, plan: [['waves', { n: 2 }], ['jump', { gap: 8 }], ['cruise', { len: 40 }], ['movers', { n: 3 }]] },
  { w: 14, diff: 0.33, plan: [['cliffs', { len: 120 }], ['jump', { gap: 10 }], ['waves', { n: 2 }], ['movers', { n: 4 }]] },
  { w: 14, diff: 0.36, plan: [['movers', { n: 4 }], ['jump', { gap: 11 }], ['cliffs', { len: 140 }], ['moguls', { len: 80 }]] },
  { w: 14, diff: 0.39, plan: [['jump', { gap: 10 }], ['slalom', { n: 5 }], ['jump', { gap: 12, boost: false }], ['cliffs', { len: 140 }], ['movers', { n: 5 }]] },
  { w: 14, diff: 0.42, plan: [['cliffs', { len: 150 }], ['waves', { n: 3 }], ['fork', { len: 140 }], ['jump', { gap: 13 }], ['movers', { n: 5 }]] },
  { w: 14, diff: 0.45, plan: [['jump', { gap: 12 }], ['movers', { n: 5 }], ['cliffs', { len: 160 }], ['jump', { gap: 14, boost: false }], ['rockField', { len: 120 }], ['fork', {}]] },

  // ===== 第 5 章 暴风雪之夜：侧风、滚雪球、综合 =====
  { w: 13, diff: 0.42, plan: [['wind', { len: 120 }], ['rollers', { n: 4 }], ['waves', { n: 3 }], ['rockField', { len: 100 }]] },
  { w: 13, diff: 0.44, plan: [['rollers', { n: 5 }], ['wind', { len: 140, dir: -1 }], ['jump', { gap: 12 }], ['cliffs', { len: 120 }]] },
  { w: 13, diff: 0.47, plan: [['ice', { len: 120 }], ['wind', { len: 120 }], ['rollers', { n: 5 }], ['fork', { len: 150 }], ['movers', { n: 5 }]] },
  { w: 13, diff: 0.5, plan: [['wind', { len: 150 }], ['jump', { gap: 13 }], ['moguls', { len: 90 }], ['rollers', { n: 6 }], ['cliffs', { len: 150 }]] },
  { w: 13, diff: 0.54, plan: [['fork', { len: 160 }], ['wind', { len: 150 }], ['ice', { len: 120 }], ['jump', { gap: 14 }], ['movers', { n: 6 }], ['slalom', { n: 6 }]] },
  { w: 13, diff: 0.58, plan: [['slalom', { n: 6 }], ['wind', { len: 160 }], ['rollers', { n: 6 }], ['jump', { gap: 14 }], ['waves', { n: 3 }], ['deep', { len: 100 }], ['cliffs', { len: 160 }], ['fork', { len: 160 }], ['movers', { n: 6 }]] },
];

// -------------------------------------------------------------
// 第 6~15 章：按章节主题的“路段池”自动编排
//   pool  该章常用的路段（越靠前出现得越多）
//   must  该章每关至少出现一次的招牌路段
//   w     赛道宽度
// -------------------------------------------------------------
const CHAPTER_POOLS = {
  6: { w: 14, must: 'ice', pool: ['waves', 'ice', 'wind', 'slalom', 'curve', 'moguls', 'deep'] }, // 极光冰原
  7: { w: 14, must: 'waves', pool: ['waves', 'sbend', 'rockField', 'slalom', 'boostRun', 'moguls', 'curve'] }, // 樱花雪谷
  8: { w: 14, must: 'moguls', pool: ['moguls', 'boostRun', 'slalom', 'movers', 'waves', 'curve', 'rollers'] }, // 糖果雪乡
  9: { w: 13, must: 'jump', pool: ['jump', 'cliffs', 'rockField', 'deep', 'uphill', 'waves', 'movers'] }, // 火山温泉
  10: { w: 13, must: 'fork', pool: ['fork', 'narrow', 'ice', 'sbend', 'cliffs', 'slalom', 'waves'] }, // 冰川迷宫
  11: { w: 13, must: 'wind', pool: ['wind', 'rollers', 'jump', 'waves', 'movers', 'ice', 'cliffs'] }, // 星空雪顶
  12: { w: 13, must: 'rockField', pool: ['rockField', 'narrow', 'slalom', 'moguls', 'sbend', 'waves', 'boostRun'] }, // 竹林雪道
  13: { w: 13, must: 'waves', pool: ['waves', 'boostRun', 'uphill', 'jump', 'curve', 'rollers', 'moguls'] }, // 黄昏长坡
  14: { w: 12, must: 'rollers', pool: ['rollers', 'cliffs', 'deep', 'wind', 'movers', 'jump', 'waves'] }, // 雪崩峡谷
  15: { w: 12, must: 'waves', pool: ['waves', 'jump', 'cliffs', 'wind', 'rollers', 'movers', 'fork', 'ice', 'slalom', 'moguls', 'rockField'] }, // 香菇仔之巅
};

/**
 * 自动生成第 6 章以后某一关的路段编排
 * @param {number} id 关卡号（31~90）
 * @returns {{w:number, diff:number, plan:Array}}
 */
function autoPlan(id) {
  const ch = Math.floor((id - 1) / PER_CHAPTER) + 1; // 章节号
  const k = (id - 1) % PER_CHAPTER; // 章内第几关（0~5）
  const cfg = CHAPTER_POOLS[ch];
  const r = rng(id * 104729 + 7);
  // 难度：从第 31 关的 0.55 平滑上升到第 90 关的 1.0
  const diff = Math.min(1, 0.55 + (0.45 * (id - 31)) / 59);
  // 路段数：章内越往后越多，后期章节整体更长
  const count = Math.min(8, 4 + Math.floor(k / 2) + Math.floor((ch - 6) / 4));
  const plan = [];
  const mustAt = Math.floor(r() * count); // 招牌路段放在随机位置
  let last = '';
  for (let i = 0; i < count; i++) {
    let name;
    if (i === mustAt) name = cfg.must;
    else {
      // 偏向池子前面的路段；避免和上一段重复
      do name = cfg.pool[Math.floor(Math.pow(r(), 1.4) * cfg.pool.length)];
      while (name === last);
    }
    // 两个跳台不能紧挨着：高速飞出去可能越过下一个跳台直接掉进冰谷
    if (name === 'jump' && last === 'jump') name = 'waves';
    last = name;
    plan.push([name, sectionOpt(name, diff, r)]);
  }
  return { w: cfg.w - (k >= 4 ? 0.5 : 0), diff, plan };
}

/**
 * 给自动编排的路段生成参数（长度、数量随难度增加）
 * @param {string} name 模板名 @param {number} diff 难度 @param {() => number} r 随机数
 */
function sectionOpt(name, diff, r) {
  const L = (a, b) => Math.round(lerp(a, b, diff) + r() * 20);
  switch (name) {
    case 'waves':
      return { n: 2 + Math.floor(r() * 3) };
    case 'moguls':
      return { len: L(70, 100) };
    case 'slalom':
      return { n: 5 + Math.floor(r() * 3) };
    case 'movers':
    case 'rollers':
      return { n: 4 + Math.floor(r() * 3) };
    case 'jump':
      return { gap: Math.round(lerp(10, 15, diff)), boost: r() < 0.5 };
    case 'rockField':
      return { len: L(100, 150), trees: r() < 0.5 };
    case 'narrow':
      return { len: L(70, 100) };
    case 'cliffs':
    case 'wind':
    case 'ice':
    case 'deep':
    case 'fork':
    case 'sbend':
      return { len: L(110, 160) };
    default:
      return {};
  }
}

/** 关卡总数（15 章 × 6 关 = 90） */
export const LEVEL_COUNT = CHAPTERS.length * PER_CHAPTER;

/** 每章关卡数（从 config.js 转出，方便其他模块沿用原来的导入路径） */
export { PER_CHAPTER };

/**
 * 取某一关的编排（前 30 关手工，之后自动）
 * @param {number} id 关卡号
 */
function planOf(id) {
  return id <= HAND_PLANS.length ? HAND_PLANS[id - 1] : autoPlan(id);
}

/**
 * 生成指定关卡的完整数据
 * @param {number} id 关卡号（1 开始）
 * @returns {object} 关卡数据
 */
export function getLevel(id) {
  const plan = planOf(id);
  const chapter = CHAPTERS[Math.floor((id - 1) / PER_CHAPTER)];
  // 默认缓起伏：第 1 关很轻，越往后越明显
  const roll = lerp(0.035, 0.08, plan.diff);
  const b = new LevelBuilder(id, { width: plan.w, slope: 0.12, roll });
  SEC.start(b);
  for (const [name, opt] of plan.plan) SEC[name](b, plan.diff, opt);
  SEC.finish(b);
  cleanup(b);
  return {
    id,
    chapter,
    diff: plan.diff,
    pieces: b.pieces,
    obstacles: b.obstacles,
    coins: b.coins,
    fish: pickFish(b),
    boosts: b.boosts,
    ramps: b.ramps,
    zones: b.zones,
    flags: b.flags,
    finishS: b.finishS,
  };
}

/**
 * 清理：删掉起点附近、跳台附近的障碍；删掉和障碍重叠的金币
 * @param {LevelBuilder} b
 */
function cleanup(b) {
  const near = (o, x, r) => Math.abs(o.s - x.s) < r && Math.abs(o.d - x.d) < r;
  b.obstacles = b.obstacles.filter(
    (o) => o.s > 40 && !b.ramps.some((r) => o.s > r.s - 14 && o.s < r.s + 34) && !b.boosts.some((x) => near(o, x, 2.5))
  );
  b.coins = b.coins.filter((c) => !b.obstacles.some((o) => !o.amp && !o.roll && near(c, o, o.r + 0.9)));
  b.fishCand = b.fishCand.filter((c) => !b.obstacles.some((o) => !o.amp && !o.roll && near(c, o, o.r + 0.9)));
}

/**
 * 从候选点里挑 3 条鱼干：前/中/后三段各一条，保证分布均匀
 * @param {LevelBuilder} b
 */
function pickFish(b) {
  const end = b.finishS;
  const res = [];
  for (let k = 0; k < 3; k++) {
    const a = (end * k) / 3, z = (end * (k + 1)) / 3;
    const pool = b.fishCand.filter((f) => f.s >= a && f.s < z && !res.includes(f));
    if (pool.length) res.push(pool[Math.floor(b.r() * pool.length)]);
  }
  // 不够 3 条时，从剩余候选里补；再不够就沿中线补
  const rest = b.fishCand.filter((f) => !res.includes(f));
  while (res.length < 3 && rest.length) res.push(rest.splice(Math.floor(b.r() * rest.length), 1)[0]);
  while (res.length < 3) res.push({ s: 60 + (end - 80) * (res.length / 3 + 0.15), d: 0, h: 0.9 });
  return res.sort((a, b2) => a.s - b2.s).map((f) => ({ ...f }));
}
