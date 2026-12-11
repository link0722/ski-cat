// =============================================================
// check-levels.mjs —— 关卡自检：不用开游戏，把关卡逐个过一遍
// 用法：node tools/check-levels.mjs              全部关卡
//       node tools/check-levels.mjs 61 80       只查第 61~80 关
//       末尾加 --detail：吃不满鱼干的关，逐条写出鱼干是在什么情况下错过的
//
// 先做两项静态检查：
//   1. 路线：沿路相隔 110 米以上的两段路面，中心线不能离得太近
//      （否则两侧的雪堤、树林会插到另一段路面上）
//   2. 障碍：每个障碍所在的位置，都要留得出一条至少 4 米宽的通路
// 再让三种机器人各玩一局（用的就是游戏里的物理代码）：
//   高手  满力发射、看着前方顺着金币线走、按这一关的推荐等级  → 必须到终点
//   新手  推荐等级低 3 级、力度随意、傻乎乎地左右乱晃          → 每张地图至少 95% 到终点
//   收集  平时顺着金币线走，远远看见鱼干就提前对准             → 三条鱼干都要吃得到
// 有任何一项不达标时，退出码为 1。
// =============================================================
import { getLevel, LEVEL_COUNT, PER_CHAPTER } from '../js/core/levels.js';
import { buildTrackData } from '../js/core/trackdata.js';
import { createRun, launch, stepRun } from '../js/core/physics.js';
import { getStats, SLING, PHYS, CHAPTERS } from '../js/core/config.js';

const args = process.argv.slice(2).filter((a) => /^\d+$/.test(a)).map(Number); // 只取数字参数，--detail 之类的开关不算
const from = args.length >= 2 ? Math.max(1, args[0]) : 1;
const to = args.length >= 2 ? Math.min(LEVEL_COUNT, args[1]) : LEVEL_COUNT;
const DETAIL = process.argv.includes('--detail');

const f = (n, d = 0) => n.toFixed(d); // 数字转文字，保留 d 位小数
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/** 新手通关率的下限（按地图算） */
const NOVICE_RATE = 0.95;

/** 可复现的伪随机数（和 levels.js 里的一样），新手机器人的“随意”每次都一样 */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 这一关的推荐等级：每张地图比上一张高 1 级 */
const recLevel = (id) => Math.min(10, Math.floor((id - 1) / PER_CHAPTER) + 1);

/**
 * 朝目标横向位置滑，分两步：
 *   外层：按离目标还差多远，定想要的横向速度；
 *   内层：把身体的朝向转到“这个横向速度对应的迎角”上。
 * 分两步是因为空中只能转身体、不能改运动方向，落地那一刻朝向会整个变成运动方向——
 * 所以要像真人那样“摆好角度等落地”，而不是一个劲儿往目标方向打，否则落地时会猛冲过头。
 * @param {object} run @param {number} target 目标横向位置 @param {number} vd 当前的横向速度
 *   （取“上一小步实际横移了多少”——侧风是直接往下风推的，只看朝向会算漏）
 */
function steerTo(run, target, vd) {
  const want = clamp(0.9 * (target - run.d), -0.9 * run.v, 0.9 * run.v);
  // 侧风是一直往下风推的：身体要迎着风偏出一个角度，把这部分抵掉（提前量）
  const wind = run.wind * Math.max(0.25, Math.min(1, run.v / 16));
  const aim = Math.asin(clamp((want - wind) / Math.max(1, run.v), -0.93, 0.93)); // 想要的迎角
  return clamp(5 * (aim - run.a), -1, 1);
}

/**
 * 金币线在前方某个位置的横向位置：取那一带最近的一枚还没吃掉的金币
 * @param {object} run @param {number} sPick 往前看的位置
 */
function lineD(run, sPick) {
  let best = null;
  for (const c of run.coins) {
    if (c.taken || c.s < sPick - 2) continue;
    if (!best || c.s < best.s) best = c;
  }
  return best ? best.d : run.d;
}

/**
 * 用机器人玩一局
 * @param {object} level @param {object} track
 * @param {{upg:number, power:number, kind:'expert'|'novice'|'collector', seed?:number}} bot
 */
function simulate(level, track, bot) {
  const upg = { sling: bot.upg, ski: bot.upg, handling: bot.upg };
  const run = createRun(track, level, getStats(upg), { shield: false });
  const power = bot.power;
  launch(run, power, 0, SLING.startS - power * SLING.maxPullBack, 0);
  const r = bot.seed != null ? rng(bot.seed) : Math.random;
  let wander = r() * 6.28, hold = 0, target = 0;
  const dt = 1 / 120;
  let vd = 0, dPrev = 0;
  const policy = () => {
    vd = (run.d - dPrev) / dt;
    dPrev = run.d;
    // 高手和收集机器人都不看脚下的金币，而是看前方大约 1.6 秒路程处——高速时盯着近处来不及反应
    const ahead = lineD(run, run.s + Math.max(14, run.v * 1.6));
    if (bot.kind === 'expert') return steerTo(run, ahead, vd);
    if (bot.kind === 'collector') {
      const f = run.fish.find((x) => !x.taken && x.s > run.s - 1);
      // 鱼干远远就看得见：进入大约 2.4 秒的路程之前就开始对准（冰面、雪包上横移慢，要留足提前量）
      if (f && f.s - run.s < Math.max(50, run.v * 2.4)) return steerTo(run, f.d, vd);
      return steerTo(run, ahead, vd);
    }
    // 新手：隔一会儿才换一次想去的横向位置，而且总在乱晃
    if (run.t > hold) {
      hold = run.t + 1.1;
      wander += r() * 2.4;
      target = Math.sin(run.s * 0.05 + wander) * track.widthAt(run.s) * 0.26;
    }
    return steerTo(run, target, vd);
  };
  // 收集机器人的追踪：经过每条鱼干前后 2 米时的偏差，以及之前 70 米里的状态
  const trace = bot.kind === 'collector' ? level.fish.map((x) => ({ f: x, off: 99, air: 0 })) : null;
  const ev = [];
  let minV = 99, hops = 0;
  while (!run.ended && run.t < 150) {
    ev.length = 0;
    stepRun(run, { steer: policy() }, dt, ev);
    for (const e of ev) if (e.type === 'hop' || e.type === 'jump') hops++;
    if (trace) {
      trace.forEach((t, k) => {
        if (run.fish[k].taken) return void (t.got = true);
        const ds = t.f.s - run.s;
        if (ds > 70 || ds < -8) return;
        if (run.airborne) t.air++;
        if (Math.abs(ds) < 2) {
          t.off = Math.min(t.off, Math.abs(run.d - t.f.d)); // 经过时的横向差
          t.gap = Math.min(t.gap ?? 99, Math.abs(t.f.h - (run.h + 0.8))); // 竖直差
          t.vAt = Math.round(run.v);
        }
      });
    }
    if (!run.airborne && !run.finished && run.v < minV) minV = run.v;
  }
  return { reason: run.ended ? run.endReason : 'timeout', time: run.t, dist: run.s, minV, hops, trace, fish: run.fishCount };
}

/** 路线自检：沿路相隔 110 米以上的两点，最近的有多远（米） */
function clearance(track) {
  let best = Infinity;
  for (let i = 0; i < track.n; i += 2) {
    for (let j = i + 110; j < track.n; j += 2) {
      const d = Math.hypot(track.cx[j] - track.cx[i], track.cz[j] - track.cz[i]);
      if (d < best) best = d;
    }
  }
  return best;
}

/** 障碍自检：每个障碍所在位置，最宽的一条通路有多宽（米）；没有障碍返回 Infinity */
function widestGap(level, track) {
  let worst = Infinity;
  for (const o of level.obstacles) {
    const half = track.widthAt(o.s) / 2;
    const lo = -half + PHYS.catRadius, hi = half - PHYS.catRadius;
    const a = o.d - o.r - PHYS.catRadius, b = o.d + o.r + PHYS.catRadius;
    const gap = Math.max(0, Math.min(a, hi) - lo) + Math.max(0, hi - Math.max(b, lo));
    worst = Math.min(worst, gap);
  }
  return worst;
}

// -------------------------------------------------------------
// 跑一遍
// -------------------------------------------------------------
const problems = []; // 不达标项
const notes = [];    // 提醒项（不影响退出码）
const byMap = CHAPTERS.map(() => ({ n: 0, len: 0, time: 0, obst: 0, hops: 0, minV: 99, noviceMinV: 99, noviceOk: 0, collectOk: 0 }));
let worstClear = Infinity;
let worstGap = Infinity;
const t0 = Date.now();

for (let id = from; id <= to; id++) {
  const level = getLevel(id);
  const track = buildTrackData(level);
  const m = byMap[Math.floor((id - 1) / PER_CHAPTER)];
  m.n++;

  // —— 静态检查 ——
  const clear = clearance(track);
  worstClear = Math.min(worstClear, clear);
  const need = track.widthAt(0) + 36; // 两条雪道的半宽，加上两侧雪堤的宽度
  if (clear < need) problems.push(`第 ${id} 关：路线自己贴得太近（${f(clear)} 米，至少 ${f(need)} 米）`);
  const gap = widestGap(level, track);
  worstGap = Math.min(worstGap, gap);
  if (gap < 4) problems.push(`第 ${id} 关：障碍把路堵住了（最宽的通路 ${f(gap, 1)} 米）`);

  // —— 机器人 ——
  const rec = recLevel(id);
  const weak = Math.max(0, rec - 3);
  const expert = simulate(level, track, { upg: rec, power: 1, kind: 'expert' });
  const novice = simulate(level, track, { upg: weak, power: 0.7 + rng(id * 31)() * 0.25, kind: 'novice', seed: id * 977 + 3 });
  const collect = simulate(level, track, { upg: rec, power: 1, kind: 'collector' });
  m.len += track.length;
  m.time += expert.time;
  m.obst += level.obstacles.length;
  m.hops += expert.hops;
  m.minV = Math.min(m.minV, expert.minV);
  m.noviceMinV = Math.min(m.noviceMinV, novice.minV);
  m.noviceOk += novice.reason === 'finish' ? 1 : 0;
  m.collectOk += collect.fish >= 3 ? 1 : 0;

  if (expert.reason !== 'finish') {
    problems.push(`第 ${id} 关：高手没到终点（${expert.reason}，在 ${f(expert.dist)} 米处，速度掉到 ${f(expert.minV, 1)}）`);
  }
  if (novice.reason !== 'finish') {
    notes.push(`第 ${id} 关的新手没到终点（${novice.reason}，在 ${f(novice.dist)} 米处；等级 ${weak}，速度掉到 ${f(novice.minV, 1)}）`);
  }
  if (collect.fish < 3) {
    problems.push(`第 ${id} 关：收集机器人只吃到 ${collect.fish} 条鱼干`);
    if (DETAIL) {
      for (const t of collect.trace) {
        if (t.got) continue;
        problems.push(
          `      ${f(t.f.s)} 米处的那条：经过时横向差 ${f(t.off, 2)} 米、竖直差 ${f(t.gap ?? 99, 2)} 米（拾取半径 ${PHYS.fishRadius} 米）；速度 ${t.vAt ?? 0} 米/秒，之前 70 米里腾空 ${t.air} 帧`,
        );
      }
    }
  }
}
// 新手通关率按地图算
CHAPTERS.forEach((ch, k) => {
  const m = byMap[k];
  if (!m.n) return;
  const rate = m.noviceOk / m.n;
  if (rate < NOVICE_RATE) problems.push(`地图 ${ch.name}：新手只有 ${f((rate * 100))}% 到了终点（要求至少 ${f(NOVICE_RATE * 100)}%）`);
});

// -------------------------------------------------------------
// 输出
// -------------------------------------------------------------
console.log(`关卡自检：第 ${from}~${to} 关，耗时 ${f((Date.now() - t0) / 1000, 1)} 秒`);
console.log('');
console.log('地图            关数  平均长度  平均用时  障碍/关  腾空/局  高手最低速  新手最低速  新手通关   三鱼');
CHAPTERS.forEach((ch, k) => {
  const m = byMap[k];
  if (!m.n) return;
  const row = [String(m.n), f(m.len / m.n) + ' 米', f(m.time / m.n, 1) + ' 秒', f(m.obst / m.n, 1), f(m.hops / m.n, 1), f(m.minV, 1) + ' 米/秒', f(m.noviceMinV, 1) + ' 米/秒', f((100 * m.noviceOk) / m.n) + '%', f((100 * m.collectOk) / m.n) + '%'];
  console.log(`${String(ch.id).padStart(2)} ${ch.name.padEnd(6, '　')}${row.map((x) => x.padStart(9)).join('')}`);
});
console.log('');
console.log(`路线最近的自我间距：${f(worstClear)} 米`);
console.log(`障碍处最窄的通路：${Number.isFinite(worstGap) ? f(worstGap, 1) + ' 米' : '（这一段关卡里没有障碍）'}`);
if (notes.length) {
  console.log('');
  console.log(`提醒 ${notes.length} 条（不影响是否达标）：`);
  for (const n of notes.slice(0, 20)) console.log('  ' + n);
}
if (problems.length) {
  console.log('');
  console.log(`不达标 ${problems.length} 项：`);
  for (const p of problems.slice(0, 80)) console.log('  ' + p);
  if (problems.length > 80) console.log(`  ……另有 ${problems.length - 80} 项`);
  process.exit(1);
}
console.log('全部达标。');
