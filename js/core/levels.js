// =============================================================
// levels.js —— 无限雪山生成器（纯逻辑，不依赖 Three.js）
// 没有关卡：整座山由固定种子按里程逐段生成，滑到哪里生成到哪里。
// 所有玩家滑的是同一座山（换雪场皮肤只换外观），这样“最远纪录”才有可比性，
// 升级弹弓/滑盆之后能明显感觉到“上次停住的那段缓坡，这次滑过去了”。
//
// 山的骨架：
//   越往下滑坡越缓。起点约 7.7°，到四千多米处只剩 1.6° —— 雪道一路通向山脚。
//   距离因此是三个物理量的直接函数：
//     初速（弹弓）给的是动能；摩擦（滑盆）每米都在吃动能；坡度（走到哪了）在补动能。
//   木盆摩擦大，坡一缓到 5° 就滑不动了；满级滑盆到 1.6° 还能保持速度。
//
// 每一段 = [俯冲] + [引道] + 花式主体 + [缓坡助跑] + [收尾反坡]
//   主体轮流是：缓坡巡航、连续起伏、跳台、半管碗池、台地加速带、回转旗门、弹跳垫、滑翔长坡、林间穿行。
//   引道 30 米：上一段坡顶腾空之后要飞 20 多米才落地，落地稳住之后跳台、旗门这些“要瞄准的东西”才开始出现。
//   助跑 100~170 米：升级价值在这里兑现 —— 同样的缓坡，木盆越滑越慢，好盆越滑越快。
//   反坡 6~16 米：吃掉两三成动能，坡脚铺一条 24 米的加速跑道；滑到坡脚时动能不够，这一局就停在这儿。
//   俯冲只在“反坡高过这一段的自然落差”时才补，保证整座山一直在往下走。
//   平面：每段带一点弯道，净朝向始终夹在 ±62° 以内 —— 整条路一路向前，不会绕回来贴到自己
//
// 实体（金币、障碍、加速带……）直接带着“本局状态”字段（taken / knocked / used），
// 物理和渲染共用同一批对象；重开一局只要调 resetMountain() 清掉标记。
// =============================================================
import { PHYS, MILESTONES, getMapSkin } from './config.js';

/** 渲染与流式加载的分块长度（米）；物理只看身边 1~2 个分块里的东西 */
export const CHUNK_LEN = 128;
/** 山体种子。换一个数字 = 换一座山 */
export const SEED = 7413;
/** 收尾反坡的坡顶长度（米）：速度够快会从这里腾空飞出去 */
const CREST = 4;
/** 每段主体开头的引道长度（米） */
const LEAD = 30;
/** 高处反坡前补的俯冲坡度 */
const DIVE_SLOPE = 0.4;

/**
 * 目标曲线：弹弓/滑盆/操控三项同步升级的玩家，等级 L 大约能滑到 TARGET_START + TARGET_PER_LEVEL × L 米。
 * 0 级约 300 米（二十秒一局），满级约 4500 米（三分多钟一局）。PROFILE 按它解算。
 */
export const TARGET_START = 300;
export const TARGET_PER_LEVEL = 42;

/**
 * 山的可调参数
 *   grade  缓坡的基础坡度表（坡脚里程 → 坡度，分段线性）。node tools/check-levels.mjs --calibrate 会实测解算这张表。
 *   climb  收尾反坡的高度表（坡脚里程 → 相对坡脚要爬升的米数，分段线性）。
 */
export const PROFILE = {
  grade: [
    [0, 0.135], [300, 0.0931], [720, 0.0884], [1140, 0.0797], [1560, 0.0732], [1980, 0.0697], [2400, 0.0619],
    [2820, 0.0587], [3240, 0.0523], [3660, 0.0478], [4080, 0.0437], [4500, 0.0355], [8000, 0.0248], [30000, 0.0142],
  ],
  climb: [[0, 2.5], [150, 4.5], [300, 6], [1000, 8], [2000, 10.5], [3000, 13], [4500, 16], [8000, 20], [30000, 30]],
  /** 山脚的位置：过了这里坡度就基本不再变缓（留一点上涨空间给皮肤、道具和操作） */
  footAt: 8000,
};

/** 收尾反坡的坡度：起点附近 0.21，山脚附近 0.28（越深的坡越高，加陡一些免得动辄几百米长） */
export const CLIMB_NEAR = 0.21;
export const CLIMB_FAR = 0.28;

/** 沿里程线性插值一张 [里程, 值] 表；表尾按最后一段的斜率继续延伸 */
function tableAt(table, s) {
  if (s <= table[0][0]) return table[0][1];
  for (let i = 1; i < table.length; i++) {
    if (s <= table[i][0]) return lerp(table[i - 1][1], table[i][1], (s - table[i - 1][0]) / (table[i][0] - table[i - 1][0]));
  }
  const n = table.length;
  return table[n - 1][1] + ((s - table[n - 1][0]) * (table[n - 1][1] - table[n - 2][1])) / (table[n - 1][0] - table[n - 2][0]);
}

/** 里程 s 处缓坡的基础坡度（正 = 下坡） */
export const gradeAt = (s) => Math.max(0.004, tableAt(PROFILE.grade, s));
/** 收尾反坡的高度（米） */
export const climbHeightAt = (s) => tableAt(PROFILE.climb, s);
/** 收尾反坡的坡度 */
export const climbSlopeAt = (s) => CLIMB_NEAR + (CLIMB_FAR - CLIMB_NEAR) * Math.min(1, s / PROFILE.footAt);

/** 障碍的碰撞半径与高度（top：跳得比它高就能越过） */
const OBSTACLES = {
  mound: { r: 1.0, top: 0.85 },
  tree: { r: 0.85, top: 3.2 },
  rock: { r: 1.0, top: 1.3 },
  snowman: { r: 0.85, top: 2.6, amp: 1.15 },
  snowball: { r: 0.95, top: 1.5, amp: 1.1 },
};

/** 各类路段最早出现的里程（米）：先用缓坡和起伏教会玩家，再逐个上新东西 */
const AVAILABLE = {
  cruise: 0, rollers: 0, forest: 240, kicker: 300, halfPipe: 440, spring: 500, slalom: 640, plateau: 820, glide: 980,
};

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

/** 创建一座山
 * @param {string} mapId 雪场皮肤 ID（只影响外观主题，几何对每张皮肤都一样）
 */
export function createMountain(mapId = 'snow') {
  return new Mountain(mapId);
}

/** 清空整座山上的本局状态：金币回到原位、扶正被撞倒的障碍、加速带重新可用 */
export function resetMountain(mountain) {
  for (const list of [mountain.coins, mountain.fish]) {
    for (const c of list) {
      c.taken = false;
      c.pulled = false;
      if (c.src) {
        c.s = c.src.s;
        c.d = c.src.d;
        c.h = c.src.h;
      }
    }
  }
  for (const o of mountain.obstacles) {
    o.knocked = false;
    o.nearMissed = false;
    o.cd = o.d;
  }
  for (const g of mountain.gates) g.passed = false;
  for (const b of mountain.boosts) b.used = false;
  for (const r of mountain.ramps) r.used = false;
  for (const p of mountain.springs) p.used = false;
  for (const m of mountain.markers) m.hit = false;
}

/**
 * 里程引导线上的横向位置：金币、旗门、加速带都沿着它摆，机器人沿着它开
 * @param {Mountain} mountain
 * @param {number} s 里程
 */
export function laneAt(mountain, s) {
  const line = mountain.line;
  let lo = 0, hi = line.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if (line[mid].s <= s) lo = mid;
    else hi = mid;
  }
  const from = line[lo], to = line[hi];
  return lerp(from.d, to.d, clamp((s - from.s) / Math.max(0.001, to.s - from.s), 0, 1));
}

/**
 * 取出按 key 升序排列的数组里，key 落在 [lo, hi) 的那一段（二分查找）
 * @param {Array<object>} list
 * @param {number} lo @param {number} hi
 * @param {string} key
 * @returns {Array<object>} 新数组，元素是原对象的引用
 */
export function sliceRange(list, lo, hi, key = 's') {
  let a = 0, b = list.length;
  while (a < b) {
    const mid = (a + b) >>> 1;
    if (list[mid][key] < lo) a = mid + 1;
    else b = mid;
  }
  let end = a;
  while (end < list.length && list[end][key] < hi) end++;
  return list.slice(a, end);
}

export class Mountain {
  /** @param {string} mapId 雪场皮肤 ID */
  constructor(mapId = 'snow') {
    this.mapId = getMapSkin(mapId).id;
    this.r = rng(SEED);
    this.s = 0; // 已生成的里程
    this.heading = 0; // 当前平面朝向（度，右为正）
    this.lastTurn = 1;
    this.width = 34; // 当前雪道全宽
    this.pieces = [];
    this.sections = [];
    this.halves = []; // 半管碗池段（两侧抬高的碗壁）
    this.climbs = []; // 每一道收尾反坡：坡脚、坡顶里程与高度（自检和校准用）
    this.coins = [];
    this.fish = [];
    this.obstacles = [];
    this.boosts = [];
    this.ramps = [];
    this.springs = [];
    this.gates = [];
    this.flags = [];
    this.zones = [];
    this.markers = []; // 里程牌：每 100 米路边一块牌子，每 500 米和每个里程碑处横跨雪道一道拱门
    this.villages = []; // 路边雪村的锚点
    this.trees = []; // 靠近雪道的生态树（纯装饰，在护栏之外）
    this.line = [{ s: 0, d: 0 }];
    this._s0 = 0;
    this._len = 1;
    this._lanePrev = 0;
    this._laneNext = 0;
    this._laneStop = 0.6;
    this._laneFn = null;
    this._climb = null;
    this._bowl = null;
    this.lastType = '';
    this.nextMarker = 100;
    this.nextFish = 220;
    this.nextVillage = 620;
    this.start();
  }

  /** 取指定范围随机数。 */
  rand(min, max) {
    return lerp(min, max, this.r());
  }

  /** 随机取正负一。 */
  sign() {
    return this.r() < 0.5 ? -1 : 1;
  }

  /** 里程 → 山的深处程度 0~1（山脚处为 1） */
  get far() {
    return Math.min(1, this.s / PROFILE.footAt);
  }

  /** 当前里程处缓坡的基础坡度 */
  get grade() {
    return gradeAt(this.s);
  }

  /** 半宽 */
  get half() {
    return this.width * 0.5;
  }

  /** 一直生成到 target 米（含） */
  extend(target) {
    if (this.s >= target) return;
    const sorted = [this.coins, this.obstacles, this.flags, this.trees].map((list) => [list, list.length]);
    while (this.s < target) this.next();
    // 一个段落里各元素是边算边放的，落点不一定按里程递增：把这一轮新加的部分原地排好序
    for (const [list, from] of sorted) {
      const tail = list.slice(from).sort((a, b) => a.s - b.s);
      for (let i = 0; i < tail.length; i++) list[from + i] = tail[i];
    }
  }

  // -------------------------------------------------------------
  // 基础操作
  // -------------------------------------------------------------

  /** 追加一段坡面。len 取整，保证 1 米采样恰好落在分段边界上；转角记入当前朝向，bend() 靠它守住 ±62°。 */
  piece(len, slope, o = {}) {
    len = Math.max(1, Math.round(len));
    const turn = o.turn || 0;
    this.pieces.push({ len, slope, width: o.width ?? this.width, turn, wave: o.wave || null, hop: !!o.hop });
    this.heading += turn;
    this.s += len;
  }

  /**
   * 为一段长 len 的坡段挑一个水平弯道：角度与方向随机，半径不小于约 76 米，
   * 净朝向始终夹在 ±62° 以内。
   * @param {number} len 这段坡的长度 @param {number} limit 最大转角（度）
   * @returns {number} 转角（度，右为正）
   */
  bend(len, limit = 34) {
    if (this.r() < 0.14) return 0;
    const max = Math.min(limit, len * 0.75);
    let dir = this.r() < 0.74 ? -this.lastTurn : this.lastTurn;
    let ang = max * this.rand(0.45, 1);
    if (Math.abs(this.heading + dir * ang) > 62) dir = -dir;
    if (Math.abs(this.heading + dir * ang) > 62) ang = Math.min(ang, Math.max(0, 62 - Math.abs(this.heading)));
    this.lastTurn = dir;
    return Math.round(dir * ang * 10) / 10;
  }

  /**
   * 开始一个新段落：记下里程、定宽度，引导线从上一段的落点出发。
   * 默认引导线在前 settle 米里平移到新位置（左右最多 ±(半宽−7) 米），之后走直线。
   * @param {number} width 雪道全宽 @param {number} len 整段长度 @param {number} settle 引导线走完横移的距离
   */
  begin(width, len, settle) {
    this._s0 = this.s;
    this._len = Math.max(1, len);
    this.width = width;
    this._lanePrev = this._laneNext;
    this._laneNext = (this.r() * 2 - 1) * (this.width * 0.5 - 7);
    this._laneStop = clamp(settle / this._len, 0.1, 0.9);
    this._laneFn = null;
  }

  /**
   * 自定义引导线：knots 为 [[段落进度 0~1, 横向位置]…] 的折线。
   * 给了 straight（离段落起点的米数）时，引导线到那里就落到 endD 并走直线直到坡顶 —— 助跑段总是直的。
   */
  route(knots, endD, straight = null) {
    const pts = straight == null
      ? [[0, this._lanePrev], ...knots, [1, endD]]
      : [[0, this._lanePrev], ...knots, [straight / this._len, endD], [1, endD]];
    this._laneFn = (t) => {
      for (let i = 1; i < pts.length; i++) {
        if (t <= pts[i][0]) return lerp(pts[i - 1][1], pts[i][1], (t - pts[i - 1][0]) / Math.max(0.0001, pts[i][0] - pts[i - 1][0]));
      }
      return pts[pts.length - 1][1];
    };
    this._laneNext = endD;
  }

  /** 引导线在里程 s 处的横向位置 */
  lane(s) {
    const t = clamp((s - this._s0) / this._len, 0, 1);
    if (this._laneFn) return this._laneFn(t);
    const u = Math.min(1, t / this._laneStop);
    const k = u * u * (3 - 2 * u);
    return lerp(this._lanePrev, this._laneNext, k);
  }

  /** 收尾：登记段落、记录引导线、摆鱼干/里程牌/雪村 */
  end(type) {
    const s1 = this.s;
    this.sections.push({ type, s0: this._s0, s1 });
    this.lastType = type;
    // 里程引导线：默认引导线登记“横移结束”的拐点；自定义折线的拐点已经直接按 lane() 摆放，只登记终点
    if (!this._laneFn) this.line.push({ s: this._s0 + this._laneStop * this._len, d: this._laneNext });
    this.line.push({ s: s1, d: this._laneNext });
    if (this._bowl) {
      this.halves.push(this._bowl);
      this._bowl = null;
    }
    while (this.nextMarker <= s1) {
      if (this.nextMarker > this._s0) {
        const big = this.nextMarker % 500 === 0 || MILESTONES.some((m) => m.at === this.nextMarker);
        this.markers.push({ s: this.nextMarker, big, hit: false });
      }
      this.nextMarker += 100;
    }
    if (s1 >= this.nextFish) {
      const s = Math.round(this._s0 + this._len * (this._laneFn ? 0.22 : 0.42));
      this.fish.push({ s, d: this.lane(s), h: 1.35, taken: false, pulled: false });
      this.nextFish = s1 + this.rand(230, 380);
    }
    if ((type === 'cruise' || type === 'forest') && s1 >= this.nextVillage) {
      this.villages.push({ s: Math.round(this._s0 + this._len * 0.3) });
      this.nextVillage = s1 + this.rand(520, 760);
    }
  }

  // -------------------------------------------------------------
  // 摆放东西的小工具（横向位置都以引导线为基准）
  // -------------------------------------------------------------

  /** 一枚金币 */
  coin(s, off = 0, h = 0.95) {
    s = Math.round(s);
    const lane = this.lane(s);
    this.coins.push({ s, d: clamp(lane + off, -this.half + 2.5, this.half - 2.5), h, taken: false, pulled: false });
  }

  /** 沿引导线铺一串金币 */
  coinLine(from, to, step) {
    for (let s = Math.round(from); s <= to; s += step) this.coin(s);
  }

  /** 一道抛物线金币弧（腾空时吃） */
  coinArc(from, off, count, step, high) {
    for (let k = 1; k <= count; k++) this.coin(from + k * step, off, 1.5 + Math.sin((k / (count + 1)) * Math.PI) * high);
  }

  /** 加速带：add 省略时用默认力度；坡脚的跑道给得少一些，留给花式段的奖励带更猛 */
  boost(s, off = 0, w = 5, len = 6, add) {
    s = Math.round(s);
    const lane = this.lane(s);
    this.boosts.push({
      s, d: clamp(lane + off, -this.half + w * 0.5 + 1, this.half - w * 0.5 - 1), w, len, used: false,
      ...(add == null ? {} : { add }),
    });
  }

  /** 旗门：两根小旗 + 门顶的引导光带 */
  gate(s, off, w) {
    s = Math.round(s);
    const d = this.lane(s) + off;
    const color = this.gates.length % 2 === 0 ? 0xe53935 : 0x1e88e5;
    this.gates.push({ s, d, w, color, passed: false });
    this.flags.push({ s, d: d - w * 0.5, color }, { s, d: d + w * 0.5, color });
  }

  /** 障碍：默认贴着一侧边放；离引导线太近就挪到另一侧，保证路中间始终留得出通路 */
  block(s, type, side) {
    s = Math.round(s);
    const spec = OBSTACLES[type];
    let d = side * (this.half - 3.4);
    if (Math.abs(d - this.lane(s)) < spec.r + 5.5) d = -d;
    const o = { type, s, d, r: spec.r, top: spec.top, size: 1, knocked: false, nearMissed: false, cd: d };
    if (spec.amp) {
      o.amp = spec.amp;
      o.speed = 1.8 + this.far * 0.9;
      o.phase = this.rand(0, 6.28);
    }
    this.obstacles.push(o);
  }

  /** 按里程挑一种障碍：近处是雪包/石头，往深处才出现树、雪人、滚雪球 */
  pickBlock() {
    const roll = this.r();
    if (this.s > 1500 && roll < 0.14) return 'snowball';
    if (this.s > 900 && roll < 0.3) return 'snowman';
    if (this.s > 420 && roll < 0.55) return 'tree';
    return roll < 0.78 ? 'mound' : 'rock';
  }

  /** 区域带：长度压在 100 米以内，保证最多跨两个分块 */
  zone(type, s0, s1, d0, d1, strength = 0) {
    this.zones.push({ type, s0: Math.round(s0), s1: Math.round(Math.min(s1, s0 + 100)), d0, d1, strength });
  }

  /** 缓坡段的花样：冰面快线 / 深雪 / 侧风 */
  sprinkleZone(s0, len) {
    const roll = this.r();
    const at = s0 + 10 + this.rand(0, Math.max(1, len - 48));
    const half = this.half;
    if (roll < 0.28) {
      // 冰面：摆在引导线这一侧，贴上去更滑更快
      const side = Math.sign(this.lane(at + 12)) || 1;
      const a = side * 1.5, b = side * (half - 0.5);
      this.zone('ice', at, at + this.rand(24, 34), Math.min(a, b), Math.max(a, b));
    } else if (roll < 0.42) {
      // 深雪：摆在引导线另一侧，飘过去会陷
      const side = -(Math.sign(this.lane(at + 12)) || 1);
      this.zone('deep', at, at + this.rand(20, 30), side > 0 ? 5 : -half, side > 0 ? half : -5);
    } else if (roll < 0.5 && s0 > 900) {
      this.zone('wind', s0 + 6, s0 + len - 8, -half, half, this.sign() * this.rand(1.0, 2.0));
    }
  }

  // -------------------------------------------------------------
  // 每一段的骨架：引道 + 主体 + 助跑 + 收尾反坡
  // -------------------------------------------------------------

  /**
   * 算出这一段收尾反坡的尺寸（引导线要用整段长度，所以先算后画）。
   * @param {number} feature 俯冲 + 引道 + 主体 + 助跑的总长
   * @returns {number} 反坡 + 坡顶的总长度
   */
  exitClimb(feature) {
    const at = this.s + feature;
    const height = climbHeightAt(at) * this.rand(0.97, 1.03);
    const up = climbSlopeAt(at);
    const climb = Math.max(6, Math.round(height / up));
    this._climb = { at, climb, height, up };
    return climb + CREST;
  }

  /**
   * 开一段：[俯冲] + [引道]，主体由调用方接着画。
   * 俯冲只在反坡高过“引道 + 主体 + 助跑”的自然落差时才补，保证整段净下坡。
   * @param {number} width 这一段的雪道全宽
   * @param {number} rest 主体的长度
   * @param {number} approachLength 主体之后缓坡助跑的长度
   * @param {number} drop 引道 + 主体 + 助跑的自然落差（米）
   * @param {number} leadSlope 引道的坡度
   * @returns {{off:number, feature:number}} off = 主体起点相对段落起点的偏移；feature = 俯冲 + 引道 + 主体 + 助跑的总长
   */
  open(width, rest, approachLength, drop, leadSlope = this.grade) {
    const need = climbHeightAt(this.s + LEAD + rest + approachLength * 0.6) * 1.03 + 2 - drop;
    const dive = Math.max(0, Math.round(need / DIVE_SLOPE));
    const first = this.s < 230; // 头两段不补俯冲：刚出发先平稳地滑一会儿
    const feature = (first ? 0 : dive) + LEAD + rest + approachLength;
    // 引导线：落地稳住之后才横移到新位置，主体后半段和整条助跑都走直线，正对坡脚的加速跑道
    this.begin(width, feature + this.exitClimb(feature), (first ? 0 : dive) + 30 + rest * 0.5);
    if (dive && !first) this.piece(dive, DIVE_SLOPE);
    this.piece(LEAD, leadSlope, { turn: this.bend(LEAD, 12) });
    return { off: (dive && !first ? dive : 0) + LEAD, feature };
  }

  /**
   * 收掉一段：主体后面接一段缓坡助跑，再上收尾反坡。
   * 助跑是升级价值兑现的地方 —— 同样的缓坡，木盆越滑越慢、好盆越滑越快。
   */
  close(approachLength) {
    const grade = this.grade;
    const start = this.s;
    this.piece(approachLength, grade * this.rand(0.94, 1.06), { wave: { amp: 0.014, period: 46, phase: this.rand(0, 6) } });
    this.coinLine(start + 8, start + approachLength - 30, 5);
    const { at, climb, height, up } = this._climb;
    if (this.s !== at) throw new Error(`段落主体长度与计划不符：${this.s} ≠ ${at}`);
    this.climbs.push({ s: at, top: at + climb, h: height });
    // 坡脚铺一条加速跑道：刚从远处飞下来、落地压在上面也算踩到
    this.boost(at - 24, 0, 6, 24, PHYS.boostAdd * 0.7);
    if (height >= 5) {
      for (const side of [-1, 1]) this.flags.push({ s: at - 1, d: side * (this.half - 1.2), color: 0xe53935 });
    }
    this.piece(climb, -up, { turn: this.bend(climb, 8) });
    this.piece(CREST, 0.03, { hop: true });
    this.coinLine(at + 3, at + climb - 3, 4);
  }

  // -------------------------------------------------------------
  // 段落
  // -------------------------------------------------------------

  /** 出发区：弹弓前面留出一段平缓的宽雪道 */
  start() {
    this.width = 34;
    this.piece(46, 0.04);
    this.villages.push({ s: 26 });
  }

  /** 生成下一段 */
  next() {
    const near = this.s < 230;
    const pool = near ? ['cruise', 'rollers'] : Object.keys(AVAILABLE).filter((k) => k !== this.lastType && this.s >= AVAILABLE[k]);
    this[pool[Math.floor(this.r() * pool.length)]]();
  }

  /** 缓坡巡航：最常见的一段，花样靠路面上的冰面/深雪和路边的障碍 */
  cruise() {
    const s0 = this.s;
    const far = this.far;
    const g = this.grade;
    const first = s0 < 240;
    const rest = Math.round(this.rand(50, 80));
    const approachLength = Math.round(this.rand(100, 170));
    const { off } = this.open(this.rand(29, 35), rest, approachLength, (LEAD + rest + approachLength) * g);
    const a = s0 + off;
    this.piece(rest, g * this.rand(0.94, 1.06), { wave: { amp: 0.014, period: 44, phase: this.rand(0, 6) } });
    this.coinLine(a + 8, a + rest - 8, 5);
    if (!first) {
      // 路旁一块力度更大的奖励加速带：愿意拐过去就有得赚
      if (this.r() < 0.5) this.boost(a + 6 + this.rand(0, rest - 26), this.sign() * this.rand(4, 8), 5, 6, PHYS.boostAdd * 1.5);
      this.sprinkleZone(a, rest);
      if (far > 0.15 && this.r() < 0.5) {
        const s = a + 10 + this.rand(0, rest - 24);
        this.block(s, this.pickBlock(), this.lane(s) >= 0 ? -1 : 1);
      }
    }
    this.close(approachLength);
    this.end('cruise');
  }

  /** 连续起伏：俯冲再反爬的雪包串，速度够快就贴着坡顶一路飞 */
  rollers() {
    const s0 = this.s;
    const far = this.far;
    const g = this.grade;
    const count = 1 + Number(this.r() < 0.55) + Number(far > 0.3 && this.r() < 0.4);
    const down = 16 + Math.round(6 * far), up = 12 + Math.round(5 * far);
    const steep = g + 0.26 + 0.1 * far, rise = 0.11 + 0.04 * far;
    const tail = 10;
    const rest = count * (down + up + 17) + tail;
    const approachLength = Math.round(this.rand(100, 140));
    const drop = count * (down * steep - up * rise) + tail * g + (LEAD + approachLength) * g;
    const { off } = this.open(this.rand(30, 34), rest, approachLength, drop);
    this.boost(s0 + off - 4, 0, 5, 5, PHYS.boostAdd * 1.5);
    for (let k = 0; k < count; k++) {
      this.piece(down, steep);
      this.piece(up, -rise);
      this.piece(4, -0.06);
      this.piece(4, -0.05, { hop: true });
      this.piece(9, g + 0.2, { hop: true });
      this.coinArc(this.s - 9, 0, 4, 4, 1.4 + 1.4 * far);
    }
    this.piece(tail, g);
    this.close(approachLength);
    this.end('rollers');
  }

  /** 跳台：引导线直接从跳台上过，台前有加速带，空中一条金币弧 */
  kicker() {
    const s0 = this.s;
    const far = this.far;
    const g = this.grade;
    const run = 34, tail = 8;
    const rest = 9 + run + tail;
    const approachLength = Math.round(this.rand(100, 150));
    const { off } = this.open(this.rand(32, 36), rest, approachLength, (LEAD + rest + approachLength) * g, g + 0.02);
    const len = this._len;
    const side = this.sign();
    const rampD = side * Math.min(4.5, this.half - 6);
    const endD = (this.r() * 2 - 1) * (this.half - 7);
    this.route([[(off + 8.5) / len, rampD], [(off + 26) / len, rampD * 0.4]], endD, off + rest + 16);
    this.ramps.push({ s: s0 + off + 3, d: rampD, w: 5, len: 9, used: false });
    this.boost(s0 + off - 3, rampD - this.lane(s0 + off - 3), 4.5, 5, PHYS.boostAdd * 1.5);
    this.piece(9, g * 0.8);
    this.piece(run, g, { turn: this.bend(run, 16) });
    this.piece(tail, g * 0.9);
    this.coinArc(s0 + off + 12, 0, 6, 4.2, 2.6 + 1.6 * far);
    this.close(approachLength);
    this.end('kicker');
  }

  /** 半管碗池：两侧碗壁抬高，引导线在碗里左右摆，金币顺壁而上 */
  halfPipe() {
    const s0 = this.s;
    const far = this.far;
    const g = this.grade;
    const bowl = 72, tail = 12;
    const rest = bowl + tail;
    const approachLength = Math.round(this.rand(100, 140));
    const drop = bowl * 0.62 * (g + 0.05) - bowl * 0.38 * 0.05 + tail * g + (LEAD + approachLength) * g;
    const { off } = this.open(36, rest, approachLength, drop);
    const len = this._len;
    const amp = this.half * 0.78;
    const side = this.sign();
    const endD = (this.r() * 2 - 1) * (this.half - 7);
    this.route([[(off + 22) / len, side * amp], [(off + 44) / len, -side * amp], [(off + 62) / len, side * amp * 0.8]], endD, off + bowl + 8);
    const down = Math.round(bowl * 0.62);
    this.piece(down, g + 0.05);
    this.piece(bowl - down, -0.05);
    for (let s = s0 + off + 6; s <= s0 + off + bowl - 6; s += 5) {
      const d = this.lane(s);
      const blend = Math.min(1, (s - s0 - off) / 14, (s0 + off + bowl - s) / 14);
      const u = Math.min(1, (2 * Math.abs(d)) / this.width);
      this.coins.push({ s, d, h: 0.95 + 3.6 * blend * u * u, taken: false, pulled: false });
    }
    this.piece(tail, g);
    this._bowl = { s0: s0 + off, s1: s0 + off + bowl };
    this.close(approachLength);
    this.end('halfPipe');
  }

  /** 台地：近乎水平的路面，靠一串交替出现的加速带和一个旗门把速度续下去 */
  plateau() {
    const s0 = this.s;
    const far = this.far;
    const g = this.grade;
    const flat = Math.round(this.rand(44, 54));
    const approachLength = Math.round(this.rand(110, 160));
    const { off } = this.open(28, flat, approachLength, LEAD * g + flat * 0.018 + approachLength * g);
    const a = s0 + off;
    this.piece(flat, 0.012 + this.rand(0, 0.008), { wave: { amp: 0.01, period: 40, phase: 0 } });
    this.boost(a + 10, -3.5, 5.5, 6, PHYS.boostAdd * 1.5);
    this.boost(a + 24, 3.5, 5.5, 6, PHYS.boostAdd * 1.5);
    this.gate(a + 36, 0, 8);
    if (far > 0.1) this.block(a + 16, 'mound', -Math.sign(this.lane(a + 16)) || 1);
    this.coinLine(a - 22, a + flat - 6, 6);
    this.close(approachLength);
    this.end('plateau');
  }

  /** 回转旗门：红蓝旗门交替出现，门穿得越准，速度奖励越多 */
  slalom() {
    const s0 = this.s;
    const far = this.far;
    const g = this.grade;
    const count = 3 + Number(far > 0.25);
    const spacing = 18;
    const tail = 10;
    const rest = count * spacing + tail;
    const approachLength = Math.round(this.rand(100, 150));
    const { off } = this.open(28, rest, approachLength, (LEAD + rest + approachLength) * g + rest * 0.02);
    const len = this._len;
    const sway = Math.min(6, this.half - 7);
    const knots = [];
    let side = this.sign();
    for (let k = 0; k < count; k++) {
      knots.push([(off + k * spacing) / len, side * sway]);
      side = -side;
    }
    this.route(knots, (side * sway) / 2, off + rest + 4);
    this.piece(rest, g + 0.02, { wave: { amp: 0.025, period: 36, phase: 0 } });
    for (let k = 0; k < count; k++) this.gate(s0 + off + k * spacing, 0, Math.max(6, 8 - 2 * far));
    this.close(approachLength);
    this.end('slalom');
  }

  /** 弹跳垫：一脚踩上去直接弹上天，头顶一条金币弧 */
  spring() {
    const s0 = this.s;
    const far = this.far;
    const g = this.grade;
    const rest = 44;
    const approachLength = Math.round(this.rand(100, 150));
    const { off } = this.open(32, rest, approachLength, (LEAD + rest * 0.6 + approachLength) * g, g + 0.012);
    const len = this._len;
    const padD = this.sign() * Math.min(5, this.half - 8);
    this.route([[(off - 5) / len, padD], [(off + 30) / len, padD * 0.5]], (this.r() * 2 - 1) * (this.half - 7), off + rest + 6);
    this.springs.push({ s: s0 + off, d: padD, w: 4.6, vy: 7.5 + 2 * far, used: false });
    this.piece(rest, g * 0.6);
    this.coinArc(s0 + off, 0, 5, 4.4, 3.2);
    this.close(approachLength);
    this.end('spring');
  }

  /** 滑翔长坡：一个陡降加坡顶，接着是一段又长又缓的落脚坡 —— 装了飞翼在这里能飞很远 */
  glide() {
    const s0 = this.s;
    const far = this.far;
    const g = this.grade;
    const rest = 20 + 6 + 70;
    const approachLength = Math.round(this.rand(110, 160));
    const run = Math.max(g * 0.7, 0.035);
    const { off } = this.open(34, rest, approachLength, 20 * 0.42 + 70 * run + approachLength * g, g + 0.01);
    const a = s0 + off;
    this.piece(20, 0.42);
    this.piece(6, 0.02, { hop: true });
    this.boost(a + 4, 0, 5, 5, PHYS.boostAdd * 1.5);
    this.piece(70, run, { turn: this.bend(70) });
    this.coinArc(a + 26, 0, 9, 5, 4.5 + 2 * far);
    this.close(approachLength);
    this.end('glide');
  }

  /** 林间穿行：树贴着两侧护栏长，路里也散落几个雪包和石头 */
  forest() {
    const s0 = this.s;
    const far = this.far;
    const g = this.grade;
    const rest = Math.round(this.rand(50, 80));
    const approachLength = Math.round(this.rand(100, 160));
    const { off } = this.open(30, rest, approachLength, (LEAD + rest + approachLength) * g, g);
    const a = s0 + off;
    this.piece(rest, g * this.rand(0.95, 1.05));
    for (let s = a - 14; s < a + rest + 6; s += 7.5) {
      for (const side of [-1, 1]) {
        if (this.r() < 0.22) continue;
        this.trees.push({ s: Math.round(s + this.rand(-1.5, 1.5)), d: side * (this.half + 2 + this.rand(0, 3.5)), size: this.rand(0.9, 1.3) });
      }
    }
    const s = a + 8 + this.rand(0, rest - 22);
    this.block(s, this.r() < 0.6 ? 'mound' : 'rock', this.lane(s) >= 0 ? -1 : 1);
    this.coinLine(a - 8, a + rest - 6, 6);
    this.close(approachLength);
    this.end('forest');
  }
}
