// 先按四幕节奏编排纵剖面与特色玩法段，再叠加互不穿插的平面弯道；1~1000 关全端同种子确定性生成。
import { LEVEL_COUNT, PER_CHAPTER, getMapSkin } from './config.js';
import { deckHeight } from './trackdata.js';

export { LEVEL_COUNT, PER_CHAPTER };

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
const lerp = (low, high, progress) => low + (high - low) * progress;
/** 限幅 */
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const RAD = Math.PI / 180;

/**
 * 规划路线：弯道和直的连接段交替。净朝向始终在起始方向两边各 100 度以内，
 * 所以整条路一直是往山下走的，不会绕成一团。
 * @param {Mountain} b 构建器（用它的随机数）
 * @param {number} df 难度（0~1）
 * @param {number} target 路线长度（米，不含起点段和终点段）
 * @param {number} s0 路线从赛道的哪个位置开始
 * @returns {Array<{s0:number,len:number,turn:number}>} 路线分段
 */
function planRoute(b, df, target, s0) {
  let segs = [];
  let best = 0;
  for (let tries = 0; tries < 28; tries++) {
    const out = [];
    let s = s0, heading = 0, dir = b.sign();
    const link = (len) => {
      out.push({ s0: s, len, turn: 0 });
      s += len;
    };
    link(44 + b.rand(0, 34)); // 出发后的第一段直道：刚发射出来先稳一稳
    while (s < target) {
      let ang = lerp(34, 58, df) + b.rand(0, lerp(24, 42, df)); // 转角（度）
      const rad = lerp(94, 80, df) * b.rand(1, 1.3); // 弯道半径
      if (b.r() < 0.74) dir = -dir; // 多数时候左右交替
      if (Math.abs(heading + dir * ang) > 100) dir = -dir;
      let len = rad * ang * RAD;
      if (s + len > target + 30 && ang > 22) {
        ang = Math.max(22, (target - s) / (rad * RAD));
        len = rad * ang * RAD;
      }
      out.push({ s0: s, len, turn: dir * ang });
      heading += dir * ang;
      s += len;
      link(lerp(46, 24, df) * b.rand(0.7, 1.7));
    }
    link(30); // 进终点前的直道
    const tail = out[out.length - 2];
    if (tail && tail.turn === 0) tail.len = Math.max(12, tail.len - (s - 30 - target));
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
 * 空间哈希加速版路线自间距检查 O(N)：
 * 单元格边长 60m，检查 5×5 邻域保证 120m 以内的所有非邻近点对精确命中。
 * 相比旧版 O(N²) 嵌套开方提速 50 倍以上，1000 关即时生成无卡顿。
 * @param {Array<{s0:number,len:number,turn:number}>} segs 路线分段
 * @returns {number} 沿路相隔 >= 110 米的两点最近平面距离（米）
 */
function routeClearance(segs) {
  const CELL = 60;
  const grid = new Map();
  const xs = [];
  const zs = [];
  const ss = [];
  let x = 0, z = 0, h = 0, s = 0;
  let bestSq = 120 * 120;
  let idx = 0;

  for (let gi = 0; gi < segs.length; gi++) {
    const g = segs[gi];
    const steps = Math.max(1, Math.round(g.len / 4));
    const ds = g.len / steps;
    const dh = (g.turn * RAD) / steps;
    for (let k = 0; k < steps; k++) {
      h += dh * 0.5;
      x += Math.sin(h) * ds;
      z -= Math.cos(h) * ds;
      h += dh * 0.5;
      s += ds;

      const gx = Math.floor(x / CELL);
      const gz = Math.floor(z / CELL);
      // 检查周围 5×5 网格，仅对比沿路相距 >= 110m 的已采样点
      for (let ox = -2; ox <= 2; ox++) {
        for (let oz = -2; oz <= 2; oz++) {
          const bucket = grid.get((gx + ox + 2048) * 4096 + (gz + oz + 2048));
          if (!bucket) continue;
          for (let b = 0; b < bucket.length; b++) {
            const j = bucket[b];
            if (s - ss[j] < 110) continue;
            const dx = x - xs[j];
            const dz = z - zs[j];
            const d2 = dx * dx + dz * dz;
            if (d2 < bestSq) bestSq = d2;
          }
        }
      }
      xs.push(x);
      zs.push(z);
      ss.push(s);
      const key = (gx + 2048) * 4096 + (gz + 2048);
      let bucket = grid.get(key);
      if (!bucket) {
        bucket = [];
        grid.set(key, bucket);
      }
      bucket.push(idx++);
    }
  }
  return Math.sqrt(bestSq);
}

/**
 * 10 套核心生态地貌对应的招牌玩法组合（覆盖全部 17 种地形）
 * 每套地貌有 [首选教学玩法, 次选玩法, 混合玩法1, 混合玩法2, 高潮终局玩法]
 */
const BIOME_ROUTES = [
  ['megaRollers', 'slalom', 'bridge', 'grove', 'jumpPark'],      // 0 初雪坡
  ['slalom', 'grove', 'bridge', 'village', 'tunnel'],            // 1 松林小径
  ['iceFall', 'tunnel', 'halfPipe', 'jumpPark', 'canyon'],       // 2 冰湖
  ['jumpPark', 'canyon', 'ridge', 'fork', 'bridge'],             // 3 跳台峡谷
  ['village', 'tunnel', 'slalom', 'grove', 'bridge'],            // 4 暴风雪之夜
  ['iceFall', 'halfPipe', 'jumpPark', 'bridge', 'megaRollers'],  // 5 极光冰原
  ['slalom', 'village', 'fork', 'grove', 'tunnel'],              // 6 樱花雪谷
  ['mushroom', 'megaRollers', 'slalom', 'jumpPark', 'village'],  // 7 糖果雪乡
  ['geyser', 'canyon', 'jumpPark', 'halfPipe', 'tunnel'],        // 8 火山温泉
  ['mushroom', 'jumpPark', 'canyon', 'village', 'avalanche'],    // 9 香菇仔之巅
];

/** 用一条不经过屋体或断崖的引导线串联地形。高层奖励线与跳台特技线独立布置。 */
class Mountain {
  /** 每关持有自己的随机源、横向引导点、表面和奖励。gameplayBiome 仅用于关卡机关多样性，视觉外观由玩家所选地图 theme 决定。 */
  constructor(id, theme, gameplayBiome, difficulty, variant) {
    this.id = id;
    this.chapter = theme;
    this.gameplayBiome = gameplayBiome;
    this.diff = difficulty;
    this.r = rng(id * 7919 + 13 + variant * 104729);
    this.width = lerp(18.2, 14.5, difficulty);
    this.s = 0;
    this.pieces = [];
    this.sections = [];
    this.structures = [];
    this.springs = [];
    this.line = [{ s: 0, d: 0 }];
    this.obstacles = [];
    this.coins = [];
    this.fish = [];
    this.boosts = [];
    this.zones = [];
    this.ramps = [];
    this.flags = [];
    this.gates = [];
    this.trees = [];
    this.avalanche = null;
  }

  /** 取指定范围随机数。 */
  rand(min, max) {
    return lerp(min, max, this.r());
  }

  /** 决定本段分岔在雪道哪侧。 */
  sign() {
    return this.r() < 0.5 ? -1 : 1;
  }

  /** 距离按水平投影计，坡度为落差除以水平距离。 */
  piece(length, slope = 0.11, options = {}) {
    const len = Math.round(length);
    this.pieces.push({ len, slope, width: this.width, turn: 0, ...options });
    this.s += len;
  }

  /** 把长直下坡拆成蓄速与回升，保持总落差，并可叠加自然波浪起伏。 */
  bowl(length, mean, grade, wave = null) {
    const down = Math.round(length * 0.59);
    const up = length - down;
    this.piece(down, (mean * length + grade * up) / down, wave ? { wave } : {});
    this.piece(up, -grade);
  }

  /** 记录安全线上的转向点。 */
  guide(distance, offset) {
    const last = this.line[this.line.length - 1];
    const safeS = Math.max(distance, last.s + 1);
    this.line.push({ s: safeS, d: offset });
  }

  /** 记录屋体、桥梁或隧道，并沿可达的上层铺设高价值金币串。 */
  structure(type, start, end, center, width, height, rise = 0) {
    const style = (this.chapter.biome ?? 0) + 1;
    const deck = { id: this.structures.length + 1, type, s0: start, s1: end, d: center, w: width, h: height, rise, style };
    this.structures.push(deck);
    if (type === 'tunnel' || height < 0.12) return;
    for (let pos = start + 2; pos < end; pos += 2.3) {
      this.coins.push({ s: pos, d: center, h: deckHeight(deck, pos, center) + 0.95 });
    }
  }

  /** 记录危险区或加速区，宽度由当前雪道决定。 */
  zone(type, start, end, left, right, strength = 0) {
    this.zones.push({ type, s0: start, s1: end, d0: left, d1: right, strength });
  }

  /** 先俯冲后反爬；坡顶收缓再出坡，避免高速玩家直接跳过下一整段。 */
  valley(type) {
    const big = type === 'valley' || type === 'iceFall';
    const depth = (big ? 16 + 34 * this.diff : 10 + 15 * this.diff) * this.rand(0.93, 1.08);
    const rise = (big ? 4.8 + 15.5 * this.diff : 3.6 + 7 * this.diff) * this.rand(0.94, 1.06);
    const descent = Math.ceil(depth / (0.38 + 0.49 * this.diff));
    const climb = Math.ceil(rise / (0.24 + 0.36 * this.diff));
    if (type === 'iceFall') this.zone('ice', this.s, this.s + descent + 8, -this.width / 2, this.width / 2);
    this.piece(descent, depth / descent);
    this.piece(6, 0.03);
    this.piece(climb, -rise / climb);
    this.piece(7, -0.105);
    this.piece(5, -0.105, { hop: true });
    this.piece(15, 0.29, { hop: true });
    this.piece(25 + 14 * this.diff, 0.065);
  }

  /** 连续反坡：低速玩家能贴地通过，高速玩家沿坡顶切线飞跃。 */
  rollers() {
    const count = this.diff > 0.44 ? 3 : 2;
    for (let index = 0; index < count; index++) {
      this.piece(22 + this.diff * 9, 0.38 + 0.27 * this.diff);
      this.piece(16 + this.diff * 7, -0.24 - 0.15 * this.diff);
      this.piece(4, -0.095);
      this.piece(4, -0.095, { hop: true });
      this.piece(9, 0.27, { hop: true });
    }
    this.piece(24, 0.055);
  }

  /** 同一侧排列雪屋或高台。首段有引坡，后续屋檐逐级降低，街道始终留在另一侧。 */
  highRoad(type, side) {
    const start = this.s;
    const center = side * this.width * 0.245;
    const width = this.width * 0.415;
    const roof = type === 'village';
    const count = roof ? (this.diff < 0.2 ? 1 : 3) : type === 'canyon' ? 2 : 1;
    const span = roof ? 32 : 44;
    const gap = roof ? 6 : 10 + Math.round(this.diff * 8);
    this.piece(16, 0.18);
    for (let index = 0; index < count; index++) {
      const kind = roof ? 'roof' : index ? 'platform' : type === 'bridge' ? 'bridge' : 'fork';
      const length = span + (index ? 0 : 18);
      this.structure(kind, this.s, this.s + length, center, width, 5.2 - index * 0.75, index ? 0 : 20);
      this.piece(length, 0.085, { edge: type === 'canyon' && this.diff > 0.42 ? 'cliff' : 'fence' });
      if (index + 1 < count) this.piece(gap, 0.12);
    }
    this.guide(start + 14, -side * 2.8);
    this.guide(this.s + 2, -side * 2.8);
    this.piece(26, 0.13);
  }

  /** 偏侧木桥：提前给出金币引导和走位空间，桥后留足直路再转弯。 */
  crossing(side) {
    const center = side * 3.45;
    const width = Math.max(3.85, 6.4 - 3.65 * this.diff);
    this.bowl(Math.round(45 + 32 * this.diff), 0.095, 0.16);
    const length = 21 + Math.round(16 * this.diff);
    if (this.diff > 0.3) this.zone('wind', this.s - 9, this.s + length - 5, -this.width / 2, this.width / 2, -side * (2.5 + 1.5 * this.diff));
    this.guide(this.s - 24, center);
    this.structure('bridge', this.s - 2, this.s + length + 2, center, width, 0.08);
    this.piece(length, 0.07, { gap: true });
    this.guide(this.s + 23, center);
    this.piece(38, 0.12);
  }

  /** 回转旗门段：红蓝交替旗门构成流畅压弯节奏，穿过可叠加连击并加速。 */
  slalom(side) {
    const start = this.s;
    const gates = 4 + (this.diff > 0.45 ? 1 : 0);
    const spacing = 22;
    const totalLen = gates * spacing + 26;
    const wave = { amp: 0.055, period: 36, phase: 0 };
    this.bowl(totalLen, 0.145, 0.13 + 0.08 * this.diff, wave);
    let curSide = side;
    const sway = Math.min(3.4, this.width * 0.21);
    for (let k = 0; k < gates; k++) {
      const gs = start + 16 + k * spacing;
      const gd = curSide * sway;
      const gw = Math.max(4.4, 5.8 - this.diff * 1.1);
      const color = k % 2 === 0 ? 0xe53935 : 0x1e88e5;
      this.gates.push({ s: gs, d: gd, w: gw, color });
      // 旗门两侧的小旗杆（纯视觉装饰，由 track.js 批量渲染）
      this.flags.push({ s: gs, d: gd - gw * 0.5, color }, { s: gs, d: gd + gw * 0.5, color });
      this.guide(gs, gd);
      curSide = -curSide;
    }
  }

  /** 大跳台公园：激活物理跳台 ramps，提供空中特技窗口与高空奖励弧线，旁侧保留绕行安全线。 */
  jumpPark(side) {
    const start = this.s;
    const count = this.diff > 0.52 ? 2 : 1;
    const rampD = side * Math.min(3.1, this.width * 0.2);
    const safeD = -side * Math.min(2.8, this.width * 0.18);
    this.piece(18, 0.2);
    for (let k = 0; k < count; k++) {
      const rs = this.s + 6;
      const rLen = 9;
      const rW = 4.6;
      this.ramps.push({ s: rs, d: rampD, w: rW, len: rLen });
      // 跳台前的助推带与空中奖励金币弧
      this.boosts.push({ s: rs - 5, d: rampD, w: 4.2, len: 5 });
      for (let step = 1; step <= 6; step++) {
        const arcS = rs + rLen + step * 3.6;
        const arcH = 1.6 + Math.sin((step / 7) * Math.PI) * (3.2 + this.diff * 1.6);
        this.coins.push({ s: arcS, d: rampD, h: arcH });
      }
      this.piece(54 + Math.round(this.diff * 12), 0.115);
    }
    // 引导线走平缓旁道，高手可主动切向跳台做 360° 特技吃空中大串金币
    this.guide(start + 12, safeD);
    this.guide(this.s - 8, safeD);
    this.piece(20, 0.08);
  }

  /** 拼装一个完整玩法段，并给下一段留出落地、转向或恢复速度的时间。 */
  section(type) {
    const start = this.s;
    const side = this.sign();
    const half = this.width / 2;
    const section = { type, s0: start };
    this.sections.push(section);
    switch (type) {
      case 'valley': case 'iceFall': case 'ridge':
        this.valley(type);
        break;
      case 'megaRollers':
        this.rollers();
        break;
      case 'tunnel': {
        const length = 38 + Math.round(this.diff * 32);
        this.piece(16, 0.08);
        this.structure('tunnel', this.s, this.s + length, 0, this.width + 1, 6.2);
        this.piece(length, 0.14);
        this.piece(16, 0.075);
        break;
      }
      case 'bridge': case 'fork': case 'village': case 'canyon':
        this.highRoad(type, side);
        break;
      case 'crossing':
        this.crossing(side);
        break;
      case 'slalom':
        this.slalom(side);
        break;
      case 'jumpPark':
        this.jumpPark(side);
        break;
      case 'halfPipe':
        this.bowl(94, 0.15, 0.16 + 0.12 * this.diff);
        this.guide(start + 28, side * 3.8);
        this.guide(start + 72, -side * 3.8);
        break;
      case 'geyser': case 'mushroom': {
        this.piece(30, 0.17);
        const s1 = this.s;
        const d1 = side * 3.4;
        const vy = type === 'geyser' ? 8.2 : 9.4;
        this.springs.push({ type, s: s1, d: d1, w: 4.6, vy });
        // 弹跳点上方空中金币弧
        for (let step = 1; step <= 5; step++) {
          this.coins.push({ s: s1 + step * 4.2, d: d1, h: 1.5 + Math.sin((step / 6) * Math.PI) * 3.4 });
        }
        // 中后期在同侧串联第二个弹跳点，形成专属连跳快线，不干扰安全绕行线
        if (this.diff > 0.38) {
          const s2 = s1 + 42;
          const d2 = side * 3.4;
          this.springs.push({ type, s: s2, d: d2, w: 4.6, vy });
          for (let step = 1; step <= 4; step++) {
            this.coins.push({ s: s2 + step * 4.2, d: d2, h: 1.5 + Math.sin((step / 5) * Math.PI) * 3.0 });
          }
        }
        this.guide(s1, -side * 2.6);
        this.piece(94, 0.055);
        break;
      }
      case 'avalanche':
        this.avalanche = { start: -85, speed: 14.5 + 11.5 * this.diff };
        this.valley('ridge');
        break;
      case 'grove': {
        const wave = { amp: 0.045, period: 34, phase: 1.1 };
        this.bowl(84, 0.15, 0.14 + 0.12 * this.diff, wave);
        this.guide(start + 32, side * 3.0);
        this.guide(start + 64, -side * 2.4);
        // 在引导线对侧点缀路内松树和可跃过雪包，确保安全通路宽敞
        if (this.id > 3) {
          this.obstacles.push({
            type: 'tree', s: start + 28, d: -side * (half - 2.3), r: 0.9, top: 3.4, size: 0.95,
          });
          if (this.diff > 0.22) {
            this.obstacles.push({
              type: 'mound', s: start + 58, d: side * (half - 2.4), r: 1.0, top: 0.85, size: 1.0,
            });
          }
        }
        for (let pos = start; pos < this.s; pos += 6) {
          this.trees.push({ s: pos, d: this.sign() * (half + 2), size: this.rand(0.9, 1.35) });
        }
        break;
      }
      default:
        throw new Error(`未知地形 ${type}`);
    }
    section.s1 = this.s;
    // 未指定走位的坡段保持一条可预测的飞行线，在空中不强迫玩家大幅变向。
    if (this.line[this.line.length - 1].s < start) {
      const target = side * this.rand(1.3, 3.0);
      this.guide(start + 14, target);
      this.guide(this.s - 6, target);
    }
  }
}

/**
 * 1~1000 关平铺四幕编排器：
 * 第 1 关保留完整教学体验；其余关卡按当前地貌风格 + 里程碑节奏动态组合成四幕。
 */
function itinerary(level) {
  const id = level.id;
  if (id === 1) return ['valley', 'grove', 'tunnel', 'megaRollers', 'village'];
  if (id === 2) return ['valley', 'slalom', 'jumpPark', 'bridge'];
  const biome = level.gameplayBiome;
  const signature = BIOME_ROUTES[biome];
  const milestone = id % 10 === 0;
  const grandMilestone = id % 50 === 0;
  const goal = 4 + Math.floor(level.diff * 4.6) + Number(milestone) + Number(grandMilestone);
  const route = ['valley'];
  const pool = [...new Set([...signature.slice(0, 4), 'ridge', 'megaRollers', 'tunnel', 'bridge', 'grove', 'slalom', 'jumpPark'])];

  // 第二幕主题招牌段
  const feature = signature[(id - 1) % 4];
  route.push(feature);

  // 20 关之后逐步引入跨谷窄桥
  const needsBridge = id > 20 && (id * 7 + biome * 3) % 20 < Math.min(16, 2 + 16 * level.diff);
  while (route.length < goal - 1 - Number(needsBridge)) {
    const choices = pool.filter((type) => !route.slice(-2).includes(type));
    route.push(choices[Math.floor(level.r() * choices.length)]);
  }

  // 第四幕收官标志段
  let last = grandMilestone ? 'avalanche' : milestone ? signature[4] : signature[id % 4];
  if (last === 'avalanche' && id < 90) last = signature[4];
  if (route[route.length - 1] === last) route.push(last === 'ridge' ? 'slalom' : 'ridge');
  route.push(last);

  if (needsBridge) route.splice(2 + (id % (route.length - 2)), 0, 'crossing');
  // 交替开场节奏，避免所有关卡都从同一个山谷起跑
  if (id > 5 && id % 3 !== 0 && !['megaRollers', 'ridge'].includes(feature)) {
    [route[0], route[1]] = [route[1], route[0]];
  }
  return route;
}

/** 分段按转弯边界切开，纵剖面长度保持不变；坡顶、桥面和奖励都按原里程采样。 */
function bendRoute(level) {
  const route = planRoute(level, level.diff, level.finishS, 0);
  const pieces = [];
  let distance = 0, index = 0;
  for (let pi = 0; pi < level.pieces.length; pi++) {
    const piece = level.pieces[pi];
    const end = distance + piece.len;
    while (distance < end) {
      const bend = route[index];
      const boundary = bend ? Math.round(bend.s0 + bend.len) : end;
      const len = Math.min(end, boundary) - distance;
      if (len > 0) {
        pieces.push({ ...piece, len, turn: bend ? (bend.turn * len) / bend.len : 0 });
        distance += len;
      }
      if (distance >= boundary) index++;
    }
  }
  level.pieces = pieces;
}

/** 用相邻引导点插值得到金币线和障碍留出的通路。 */
function laneAt(level, distance) {
  const line = level.line;
  for (let index = 1; index < line.length; index++) {
    const from = line[index - 1], to = line[index];
    if (distance <= to.s) return lerp(from.d, to.d, (distance - from.s) / Math.max(0.001, to.s - from.s));
  }
  return line[line.length - 1].d;
}

/** 把金币抬到起跳轨迹附近；鱼干放在俯冲、分岔和终点前的独立收集窗口。 */
function rewards(level) {
  const crests = [];
  let position = 0, wasLip = false;
  for (let i = 0; i < level.pieces.length; i++) {
    const part = level.pieces[i];
    if (part.hop && !wasLip) crests.push(position + part.len - 3);
    wasLip = part.hop;
    position += part.len;
  }
  for (let pos = 26; pos < level.finishS; pos += 5) {
    const offset = laneAt(level, pos);
    const lip = crests.find((start) => pos > start && pos - start < 28);
    const bank = level.sections.find((part) => part.type === 'halfPipe' && pos >= part.s0 && pos <= part.s1);
    const bankH = bank ? 3.6 * (2 * offset / level.width) ** 2 * Math.min(1, (pos - bank.s0) / 14, (bank.s1 - pos) / 14) : 0;
    const height = lip ? Math.sin((pos - lip) * Math.PI / 28) * (1.35 + level.diff * 1.8) : bankH;
    level.coins.push({ s: pos, d: offset, h: 0.95 + height });
  }
  // 优先选稳定的落地区：高速玩家可能从前一个坡顶一直飞到下一段中部。
  const candidates = level.sections.slice(1, -1).filter((part) =>
    ['tunnel', 'grove', 'village', 'bridge', 'fork', 'canyon', 'crossing', 'slalom'].includes(part.type)
  );
  const middle = candidates.sort((first, second) => Math.abs(first.s0 - level.finishS / 2) - Math.abs(second.s0 - level.finishS / 2))[0];
  const slot = middle || level.sections[Math.floor(level.sections.length / 2)];
  const middlePos = slot.type === 'crossing' ? slot.s1 - 47 : slot.type === 'slalom' ? slot.s0 + 58 : slot.s0 + (middle ? 45 : 14);
  const places = [level.sections[0].s0 + 25, middlePos, level.finishS - (level.id === 1 ? 35 : 12)];
  for (const pos of places) {
    const offset = laneAt(level, pos);
    level.fish.push({ s: pos, d: offset, h: 1.35 });
  }
  // 部分村庄的第二颗星需要主动选择雪屋引坡，但不影响走街道通关。
  const roof = level.structures.find((deck) => deck.type === 'roof' && deck.rise && deck.s0 > 180 && deck.s0 < level.finishS - 130);
  if (roof && level.id % 3 === 0) {
    const pos = roof.s0 + roof.rise + 5;
    level.fish[1] = { s: pos, d: roof.d, h: deckHeight(roof, pos, roof.d) + 1.1 };
  }
  level.coins.sort((left, right) => left.s - right.s);
}

/** 从实际反坡、起跳、转弯、结构、反应窗口、路障及环境七项计算难度。 */
function measureDifficulty(level) {
  let climb = 0, rise = 0, jumps = level.springs.length + level.ramps.length, onLip = false;
  for (let i = 0; i < level.pieces.length; i++) {
    const piece = level.pieces[i];
    climb = piece.slope < 0 ? climb - piece.slope * piece.len : 0;
    rise = Math.max(rise, climb);
    if (piece.hop && !onLip) jumps++;
    onLip = piece.hop;
  }
  const bends = level.pieces.reduce((sum, piece) => sum + Math.abs(piece.turn), 0);
  const bridges = level.sections.filter((part) => part.type === 'crossing').length;
  const last = Math.max(1, level.line.length - 1);
  const moves = level.line.slice(1).reduce((sum, point, index) => sum + Math.abs(point.d - level.line[index].d), 0);
  const factors = [
    rise / 21,
    (jumps + 2 * bridges) / 10,
    bends / 740,
    (level.structures.length + bridges) / 8,
    moves / (last * 4) + bridges * 0.23,
    (level.obstacles.length + level.gates.length * 0.25) / 8,
    (level.zones.length + (level.avalanche ? 3 : 0)) / 5,
  ];
  const weights = [25, 20, 15, 15, 10, 10, 5];
  return Math.round(factors.reduce((total, factor, index) => total + weights[index] * clamp(factor, 0, 1), 0));
}

/** 生成一条候选路线；几何与机关仅取决于关号，视觉外观完全跟随玩家所选地图。 */
function buildCourse(id, theme, gameplayBiome, difficulty, variant) {
  const level = new Mountain(id, theme, gameplayBiome, difficulty, variant);
  const biome = gameplayBiome;
  const cycle = Math.floor(((id - 1) / PER_CHAPTER) / 10);
  level.piece(39, 0.1);
  for (const type of itinerary(level)) {
    if (level.sections.length && id !== 1) {
      const start = level.s;
      const side = level.sign();
      const connLen = Math.round(26 + 14 * difficulty);
      level.bowl(connLen, 0.135, 0.13 + 0.07 * difficulty);

      // 激活丰富障碍类型（岩石 / 雪包 / 树 / 摇摆雪人 / 滚动雪球），全部避开安全线留宽裕通路
      if (type !== 'crossing') {
        const half = level.width / 2;
        const obsS = start + 14;
        const roll = level.r();
        if (id >= 40 && roll < 0.22 * difficulty && (biome === 4 || biome === 6 || biome === 0 || biome === 1)) {
          const anchor = side * (half - 2.6);
          level.obstacles.push({
            type: 'snowman', s: obsS, d: anchor, r: 0.85, top: 2.6, size: 1,
            amp: 1.15, speed: 1.8 + difficulty * 0.9, phase: level.rand(0, 6.28),
          });
        } else if (id >= 80 && roll < 0.36 * difficulty && (biome === 5 || biome === 7 || biome === 8 || biome === 9)) {
          const edgeBase = side * (half - 2.3);
          level.obstacles.push({
            type: 'snowball', s: obsS, d: edgeBase, r: 0.95, top: 1.5, size: 1,
            amp: 1.1, speed: 2.0 + difficulty * 1.0, phase: level.rand(0, 6.28),
          });
        } else if (roll < 0.88 * difficulty) {
          const kind = roll < 0.32 * difficulty ? 'mound' : roll < 0.55 * difficulty ? 'tree' : 'rock';
          level.obstacles.push({
            type: kind,
            s: obsS,
            d: side * (half - 2.2),
            r: kind === 'tree' ? 0.85 : 1.0,
            top: kind === 'mound' ? 0.85 : kind === 'tree' ? 3.2 : 1.3,
            size: 1,
          });
        }
      }

      if (type === 'valley' || type === 'ridge') level.boosts.push({ s: start + 9, d: 0, w: 4.5, len: 5 });
      if (biome === 4 || (cycle >= 2 && level.r() < 0.26)) {
        level.zone('wind', start + 1, level.s, -level.width / 2, level.width / 2, side * level.rand(1.3, 2.7));
      } else if (id > 10 && level.r() < 0.36) {
        level.zone('deep', start + 3, level.s - 3, side > 0 ? 3.8 : -level.width / 2, side > 0 ? level.width / 2 : -3.8);
      }
    }
    level.section(type);
  }
  if (id === 1) {
    // 教学关在收集完第三条鱼干后飞过终点，不要求手动跳跃。
    level.piece(16, 0.24);
    level.piece(8, -0.17);
    level.piece(5, -0.14, { hop: true });
    level.piece(9, 0.27, { hop: true });
  } else {
    // 最后一段先收住飞行再上缓坡，避免高速越过终点前的鱼干。
    level.piece(34, 0.04);
    level.piece(18, -0.08);
    level.piece(11, 0.08);
  }
  level.finishS = level.s;
  level.guide(level.finishS - 30, 0);
  level.piece(84, 0.012);
  // 每隔 25 关在 150 关之后体验雪崩追逐
  if (id >= 150 && id % 25 === 0 && !level.avalanche) {
    level.avalanche = { start: -88, speed: 17 + difficulty * 8.5 };
  }
  return level;
}

/** 用几何评分筛选超出难度区间的组合，1~1000 关全程确定性可复现，外观跟随玩家在商城所选地图。 */
export function getLevel(id, mapId = 'snow') {
  const safeId = Math.max(1, Math.min(LEVEL_COUNT, Math.floor(id)));
  const theme = getMapSkin(mapId);
  const gameplayBiome = Math.floor((safeId - 1) / PER_CHAPTER) % BIOME_ROUTES.length;
  // 1~1000 关平滑难度曲线，叠加每 10 关的轻微起伏节奏
  const baseProgress = (safeId - 1) / (LEVEL_COUNT - 1);
  const wave = Math.sin(((safeId - 1) % 10) / 9 * Math.PI) * 0.025;
  const difficulty = clamp(baseProgress * 0.96 + wave, 0, 1);
  const target = Math.round(22 + 68 * difficulty + (safeId % 10 === 0 ? 4 : 0));
  let best;
  for (let variant = 0; variant < 4; variant++) {
    const level = buildCourse(safeId, theme, gameplayBiome, difficulty, variant);
    bendRoute(level);
    level.rating = measureDifficulty(level);
    if (!best || Math.abs(level.rating - target) < Math.abs(best.rating - target)) best = level;
    if (Math.abs(best.rating - target) <= 10 || safeId === 1) break;
  }
  best.targetRating = target;
  rewards(best);
  return best;
}
