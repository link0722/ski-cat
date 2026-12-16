// 先按玩法编排纵剖面，再叠加互不穿插的平面弯道，所有端使用同一份固定种子数据。
import { CHAPTERS, PER_CHAPTER } from './config.js';
import { deckHeight } from './trackdata.js';

export { PER_CHAPTER };
export const LEVEL_COUNT = CHAPTERS.length * PER_CHAPTER;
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

/** 按章节进度在两个设计值之间插值。 */
const lerp = (low, high, progress) => low + (high - low) * progress;
/** 将难度因子限定在设计范围内。 */
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const RAD = Math.PI / 180;

/**
 * 规划路线：弯道和直的连接段交替。净朝向始终在起始方向两边各 100 度以内，
 * 所以整条路一直是往山下走的，不会绕成一团。
 * @param {Mountain} b 构建器（用它的随机数）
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

// 每章的首选玩法、混合玩法与终章标志地形。教学关优先展示首选玩法。
const CHAPTER_ROUTES = [
  ['megaRollers', 'bridge', 'grove', 'ridge', 'valley'],
  ['bridge', 'grove', 'village', 'fork', 'tunnel'],
  ['iceFall', 'tunnel', 'halfPipe', 'ridge', 'canyon'],
  ['canyon', 'ridge', 'fork', 'megaRollers', 'bridge'],
  ['village', 'tunnel', 'grove', 'bridge', 'village'],
  ['iceFall', 'bridge', 'halfPipe', 'canyon', 'megaRollers'],
  ['village', 'fork', 'grove', 'tunnel', 'bridge'],
  ['mushroom', 'village', 'bridge', 'megaRollers', 'fork'],
  ['geyser', 'canyon', 'ridge', 'halfPipe', 'tunnel'],
  ['mushroom', 'canyon', 'fork', 'village', 'avalanche'],
];

/** 用一条不经过屋体或断崖的引导线串联地形。高层奖励线独立布置。 */
class Mountain {
  /** 每关持有自己的随机源、横向引导点、表面和奖励。 */
  constructor(id, chapter, difficulty, variant) {
    this.id = id;
    this.chapter = chapter;
    this.diff = difficulty;
    this.r = rng(id * 7919 + 13 + variant * 104729);
    this.width = lerp(18, 14.5, difficulty);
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

  /** 把长直下坡拆成蓄速与回升，保持总落差，不让林间、半管和连接段退化为平滑传送带。 */
  bowl(length, mean, grade) {
    const down = Math.round(length * 0.59);
    const up = length - down;
    this.piece(down, (mean * length + grade * up) / down);
    this.piece(up, -grade);
  }

  /** 记录安全线上的转向点。 */
  guide(distance, offset) {
    this.line.push({ s: distance, d: offset });
  }

  /** 记录屋体、桥梁或隧道，并沿可达的上层铺设高价值金币串。 */
  structure(type, start, end, center, width, height, rise = 0) {
    const deck = { id: this.structures.length + 1, type, s0: start, s1: end, d: center, w: width, h: height, rise, style: this.chapter.id };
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
      this.piece(length, 0.085, { edge: type === 'canyon' && this.diff > 0.45 ? 'cliff' : 'fence' });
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
    // 高级桥在风向袋之后迎来一股侧风，保留桥头的反应时间，不把站定玩家直接吹下去。
    if (this.diff > 0.32) this.zone('wind', this.s - 9, this.s + length - 5, -this.width / 2, this.width / 2, -side * (2.6 + 1.55 * this.diff));
    this.guide(this.s - 24, center);
    this.structure('bridge', this.s - 2, this.s + length + 2, center, width, 0.08);
    this.piece(length, 0.07, { gap: true });
    this.guide(this.s + 23, center);
    this.piece(38, 0.12);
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
      case 'halfPipe':
        this.bowl(94, 0.15, 0.16 + 0.12 * this.diff);
        this.guide(start + 28, side * 3.8);
        this.guide(start + 72, -side * 3.8);
        break;
      case 'geyser': case 'mushroom':
        this.piece(32, 0.17);
        this.springs.push({ type, s: this.s, d: side * 3.5, w: 4.6, vy: type === 'geyser' ? 8 : 9.5 });
        this.guide(this.s, -side * 2.7);
        this.piece(94, 0.055);
        break;
      case 'avalanche':
        this.avalanche = { start: -70, speed: 23 + 3 * this.diff };
        this.valley('ridge');
        break;
      case 'grove':
        this.bowl(83, 0.15, 0.14 + 0.12 * this.diff);
        this.guide(start + 35, side * 3);
        this.guide(start + 66, -side * 2.4);
        for (let pos = start; pos < this.s; pos += 6) {
          this.trees.push({ s: pos, d: this.sign() * (half + 2), size: this.rand(0.9, 1.35) });
        }
        break;
      default:
        throw new Error(`未知地形 ${type}`);
    }
    section.s1 = this.s;
    // 未指定走位的坡段保持一条可预测的飞行线，在空中不强迫玩家大幅变向。
    if (this.line[this.line.length - 1].s < start) {
      const target = side * this.rand(1.3, 3.1);
      this.guide(start + 14, target);
      this.guide(this.s - 6, target);
    }
  }
}

/** 章节教学习惯先易后难，10、20 关安排标志性组合；首关单独设计为完整试玩路线。 */
function itinerary(level, stage) {
  if (level.id === 1) return ['valley', 'grove', 'tunnel', 'megaRollers', 'village'];
  const signature = CHAPTER_ROUTES[level.chapter.id - 1];
  const finale = stage === 20;
  const goal = 4 + Math.floor(level.diff * 4.8) + Number(stage >= 14) + Number(finale);
  const route = ['valley'];
  const pool = [...new Set([...signature.slice(0, 4), 'ridge', 'megaRollers', 'tunnel', 'bridge', 'grove'])];
  const feature = stage <= 3 ? signature[0] : signature[(stage - 1) % 4];
  route.push(feature);
  // 支线从一开始就可选，必经的偏侧栈桥在后续章节逐步加入。
  const needsBridge = level.id > 20 && (stage * 7 + level.chapter.id * 3) % 20 < Math.min(18, 1 + 20 * level.diff);
  while (route.length < goal - 1 - Number(needsBridge)) {
    const choices = pool.filter((type) => !route.slice(-2).includes(type));
    route.push(choices[Math.floor(level.r() * choices.length)]);
  }
  const last = finale ? signature[4] : stage === 10 ? signature[0] : signature[stage % 4];
  if (route[route.length - 1] === last) route.push(last === 'ridge' ? 'grove' : 'ridge');
  route.push(last);
  if (needsBridge) route.splice(2 + level.id % (route.length - 2), 0, 'crossing');
  // 熟悉主题后交换开场顺序，避免所有关卡都从同一个山谷开局；桥前始终留出教学段。
  if (stage > 3 && stage % 3 !== 0 && !['megaRollers', 'ridge'].includes(feature)) {
    [route[0], route[1]] = [route[1], route[0]];
  }
  return route;
}

/** 分段按转弯边界切开，纵剖面长度保持不变；坡顶、桥面和奖励都按原里程采样。 */
function bendRoute(level) {
  const route = planRoute(level, level.diff, level.finishS, 0);
  const pieces = [];
  let distance = 0, index = 0;
  for (const piece of level.pieces) {
    const end = distance + piece.len;
    while (distance < end) {
      const bend = route[index];
      const boundary = bend ? Math.round(bend.s0 + bend.len) : end;
      const len = Math.min(end, boundary) - distance;
      if (len > 0) {
        pieces.push({ ...piece, len, turn: bend ? bend.turn * len / bend.len : 0 });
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
    if (distance <= to.s) return lerp(from.d, to.d, (distance - from.s) / (to.s - from.s));
  }
  return line[line.length - 1].d;
}

/** 把金币抬到起跳轨迹附近；鱼干放在俯冲、分岔和终点前的独立收集窗口。 */
function rewards(level) {
  const crests = [];
  let position = 0, wasLip = false;
  for (const part of level.pieces) {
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
  const candidates = level.sections.slice(1, -1).filter((part) => ['tunnel', 'grove', 'village', 'bridge', 'fork', 'canyon', 'crossing'].includes(part.type));
  const middle = candidates.sort((first, second) => Math.abs(first.s0 - level.finishS / 2) - Math.abs(second.s0 - level.finishS / 2))[0];
  const slot = middle || level.sections[Math.floor(level.sections.length / 2)];
  const middlePos = slot.type === 'crossing' ? slot.s1 - 47 : slot.s0 + (middle ? 45 : 14);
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
  // 同一反坡可能跨多个弯道分界；连续爬升累加，起跳和跨谷只计一次。
  let climb = 0, rise = 0, jumps = level.springs.length, onLip = false;
  for (const piece of level.pieces) {
    climb = piece.slope < 0 ? climb - piece.slope * piece.len : 0;
    rise = Math.max(rise, climb);
    if (piece.hop && !onLip) jumps++;
    onLip = piece.hop;
  }
  const bends = level.pieces.reduce((sum, piece) => sum + Math.abs(piece.turn), 0);
  const bridges = level.sections.filter((part) => part.type === 'crossing').length;
  const last = level.line.length - 1;
  const moves = level.line.slice(1).reduce((sum, point, index) => sum + Math.abs(point.d - level.line[index].d), 0);
  const factors = [rise / 21, (jumps + 2 * bridges) / 9, bends / 740, (level.structures.length + bridges) / 8,
    moves / (last * 4) + bridges * 0.23, level.obstacles.length / 6, (level.zones.length + (level.avalanche ? 3 : 0)) / 5];
  const weights = [25, 20, 15, 15, 10, 10, 5];
  return Math.round(factors.reduce((total, factor, index) => total + weights[index] * clamp(factor, 0, 1), 0));
}

/** 生成一条候选路线；种子只取决于关号和候选序号。 */
function buildCourse(id, map, stage, difficulty, variant) {
  const level = new Mountain(id, CHAPTERS[map], difficulty, variant);
  level.piece(39, 0.1);
  for (const type of itinerary(level, stage)) {
    if (level.sections.length && id !== 1) {
      const start = level.s;
      const side = level.sign();
      level.bowl(Math.round(26 + 14 * difficulty), 0.135, 0.13 + 0.07 * difficulty);
      if (level.r() < 0.9 * difficulty && type !== 'crossing') {
        level.obstacles.push({ type: 'rock', s: start + 14, d: side * (level.width / 2 - 2.2), r: 1, top: 1.3, size: 1 });
      }
      if (type === 'valley' || type === 'ridge') level.boosts.push({ s: start + 9, d: 0, w: 4.5, len: 5 });
      if (map === 4 || (map >= 5 && level.r() < 0.27)) {
        level.zone('wind', start + 1, level.s, -level.width / 2, level.width / 2, side * level.rand(1.3, 2.7));
      } else if (map > 0 && level.r() < 0.4) {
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
  // 除终章外，先在整十关体验短时追逐；雪崩只在对应关卡启用。
  if (map >= 7 && stage === 10) level.avalanche = { start: -90, speed: 15 + map * 0.8 };
  return level;
}

/** 用几何评分筛选超出章节区间的组合，不在玩家设备上跑物理模拟。 */
export function getLevel(id) {
  const map = Math.floor((id - 1) / PER_CHAPTER);
  const stage = (id - 1) % PER_CHAPTER + 1;
  const progress = (stage - 1) / (PER_CHAPTER - 1);
  const difficulty = clamp((map + progress) / CHAPTERS.length - 0.035 * (1 - progress), 0, 1);
  // 基础山谷和起跳本身就有操作成本，终章保留综合挑战的余量。
  const target = Math.round(22 + 68 * difficulty + (stage % 10 === 0 ? 4 : 0));
  let best;
  for (let variant = 0; variant < 4; variant++) {
    const level = buildCourse(id, map, stage, difficulty, variant);
    bendRoute(level);
    level.rating = measureDifficulty(level);
    if (!best || Math.abs(level.rating - target) < Math.abs(best.rating - target)) best = level;
    if (Math.abs(best.rating - target) <= 10 || id === 1) break;
  }
  best.targetRating = target;
  rewards(best);
  return best;
}
