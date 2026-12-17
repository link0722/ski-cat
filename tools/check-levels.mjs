// =============================================================
// check-levels.mjs —— 无限雪山自检
// 没有关卡了，这个脚本检查的是“整座山”和“升级 → 距离”这条曲线：
//   1. 静态：分块范围内的山体是否有序、净下坡、路线不贴自己、障碍留通路、实体都在雪道内
//   2. 动态：0~100 级每 10 级用机器人实跑一局，距离必须随等级增长、每局都要能停下
//   3. --calibrate：实测各档“刚好滑不动”的坡度，给出 PROFILE.grade 的建议表
//
// 用法：
//   node tools/check-levels.mjs                      默认检查第 1~240 块（约 30 公里）
//   node tools/check-levels.mjs 1 1000 --detail      指定分块范围（CI 用的就是这条）
//   node tools/check-levels.mjs --calibrate          解算坡度表
// =============================================================
import assert from 'node:assert/strict';
import { PHYS, MILESTONES, getStats } from '../js/core/config.js';
import {
  PROFILE, CHUNK_LEN, TARGET_START, TARGET_PER_LEVEL, gradeAt, climbHeightAt, climbSlopeAt,
} from '../js/core/levels.js';
import { buildTrackData } from '../js/core/trackdata.js';
import { createRun, stepRun } from '../js/core/physics.js';
import { DT, makeTrack, simulateRun } from './lib/endless.mjs';

const DEFAULT_TO = 240;
const CLEARANCE_NEED = 64; // 相隔 110 米以上的两段路，中心线至少离这么远（两条雪道的护栏互不切入）
const MAX_RISE = 260; // 连续爬升的极限（米）：再长就成了负重登山

/** 解析命令行：位置参数为分块范围（闭区间），--detail 打印每档细节，--calibrate 解算坡度表 */
function parseOptions(args) {
  const range = [];
  let detail = false, calibrate = false;
  for (const arg of args) {
    if (arg === '--detail') detail = true;
    else if (arg === '--calibrate') calibrate = true;
    else if (arg === '--fast' || arg === '--full') continue; // 兼容旧参数：现在只有一种模式
    else if (/^\d+$/.test(arg)) range.push(Number(arg));
    else throw new Error(`不认识的参数：${arg}`);
  }
  const from = range[0] ?? 1;
  const to = range[1] ?? (range.length ? from : DEFAULT_TO);
  if (range.length > 2 || from > to || from < 0 || to > 1000) throw new Error('请指定 0~1000 以内递增的起止分块');
  return { from, to, detail, calibrate };
}

/** 按里程升序的数组必须真的升序（二分查找依赖这一点） */
function assertSorted(list, key, name) {
  for (let i = 1; i < list.length; i++) assert.ok(list[i - 1][key] <= list[i][key], `${name}[${i}] 没有按里程排序`);
}

// -------------------------------------------------------------
// 静态检查
// -------------------------------------------------------------
function staticChecks(from, to) {
  const { mountain, track } = makeTrack('snow');
  const start = from * CHUNK_LEN;
  const end = (to + 1) * CHUNK_LEN;
  mountain.extend(end + 48);
  track.grow(end + 40);

  let total = 0;
  for (const p of mountain.pieces) {
    assert.ok(Number.isInteger(p.len) && p.len >= 1, '每段坡面的长度都必须是整数米（1 米采样才能对齐）');
    assert.ok(p.slope > -0.6 && p.slope < 0.6 && p.width >= 26 && p.width <= 38, '坡度或宽度超出设计范围');
    total += p.len;
  }
  assert.equal(total, mountain.s, '分段总长应等于已生成里程');
  for (const [name, key] of [['coins', 's'], ['obstacles', 's'], ['flags', 's'], ['trees', 's'], ['fish', 's'], ['boosts', 's'], ['gates', 's'], ['springs', 's'], ['markers', 's'], ['climbs', 's'], ['villages', 's'], ['halves', 's0'], ['zones', 's0'], ['line', 's']]) {
    assertSorted(mountain[name], key, name);
  }

  let obstacles = 0, coins = 0;
  const inRange = (s) => s >= start && s < end;
  for (const c of mountain.coins) {
    if (!inRange(c.s)) continue;
    coins++;
    assert.ok(Math.abs(c.d) <= track.widthAt(c.s) * 0.5 - 2, `金币越出雪道：s=${c.s}`);
  }
  for (const b of mountain.boosts) {
    if (!inRange(b.s)) continue;
    assert.ok(Math.abs(b.d) + b.w * 0.5 <= track.widthAt(b.s) * 0.5 + 0.6 && b.len >= 4 && b.len <= 26, `加速带越出雪道：s=${b.s}`);
  }
  for (const g of mountain.gates) {
    if (!inRange(g.s)) continue;
    assert.ok(Math.abs(g.d) + g.w * 0.5 <= track.widthAt(g.s) * 0.5, `旗门越出雪道：s=${g.s}`);
  }
  for (const z of mountain.zones) {
    if (!inRange(z.s0)) continue;
    assert.ok(z.s1 > z.s0 && z.s1 - z.s0 <= 100, `区域带过长（最多跨两个分块）：${z.type} ${z.s0}`);
  }
  for (const m of mountain.markers) {
    if (!inRange(m.s)) continue;
    assert.equal(m.s % 100, 0, '里程牌每 100 米一块');
    if (MILESTONES.some((x) => x.at === m.s)) assert.ok(m.big, `${m.s} 米里程碑处应有拱门`);
  }
  for (const s of mountain.sections) {
    if (!inRange(s.s0)) continue;
    assert.ok(track.heightAt(s.s0) >= track.heightAt(s.s1) - 0.05, `${s.type} 段 ${s.s0}~${s.s1} 净上坡`);
  }
  // 每一道收尾反坡脚下的跑道
  for (const c of mountain.climbs) {
    if (!inRange(c.s)) continue;
    const runway = mountain.boosts.find((b) => b.s === c.s - 24 && b.len === 24);
    assert.ok(runway, `反坡 s=${c.s} 脚下应有 24 米的加速跑道`);
  }
  // 障碍所在位置，最宽的一条通路至少 4 米
  let worstGap = Infinity;
  for (const o of mountain.obstacles) {
    if (!inRange(o.s)) continue;
    obstacles++;
    const half = track.widthAt(o.s) / 2;
    const lo = -half + PHYS.catRadius, hi = half - PHYS.catRadius;
    const a = o.d - o.r - PHYS.catRadius, b = o.d + o.r + PHYS.catRadius;
    const gap = Math.max(0, Math.min(a, hi) - lo) + Math.max(0, hi - Math.max(b, lo));
    worstGap = Math.min(worstGap, gap);
  }
  assert.ok(worstGap >= 4, `障碍处最窄的通路只有 ${worstGap.toFixed(1)} 米（至少 4 米）`);

  // 路线自间距：沿路相隔 110 米以上的两点，中心线最近的距离（空间哈希，O(N)）
  const cell = 60;
  const grid = new Map();
  let worst = Infinity;
  const first = Math.min(track.count - 1, Math.max(0, Math.floor(start / 2) * 2));
  const last = Math.min(track.count - 1, Math.floor(end / 2) * 2);
  for (let i = first; i <= last; i += 2) {
    const gx = Math.floor(track.cx[i] / cell), gz = Math.floor(track.cz[i] / cell);
    for (let ox = -2; ox <= 2; ox++) {
      for (let oz = -2; oz <= 2; oz++) {
        const bucket = grid.get(`${gx + ox},${gz + oz}`);
        if (!bucket) continue;
        for (const j of bucket) {
          if (i - j < 110) continue;
          const dx = track.cx[i] - track.cx[j], dz = track.cz[i] - track.cz[j];
          worst = Math.min(worst, dx * dx + dz * dz);
        }
      }
    }
    const key = `${gx},${gz}`;
    let bucket = grid.get(key);
    if (!bucket) grid.set(key, (bucket = []));
    bucket.push(i);
  }
  assert.ok(worst >= CLEARANCE_NEED * CLEARANCE_NEED, `路线自己贴得太近：${Math.sqrt(worst).toFixed(1)} 米（至少 ${CLEARANCE_NEED} 米）`);
  // 连续爬升
  let rise = 0, maxRise = 0;
  for (let s = start + 1; s <= Math.min(end, track.length - 2); s++) {
    const delta = track.heightAt(s) - track.heightAt(s - 1);
    rise = delta > 0 ? rise + delta : 0;
    maxRise = Math.max(maxRise, rise);
  }
  assert.ok(maxRise <= MAX_RISE, `连续爬升 ${maxRise.toFixed(0)} 米，超过 ${MAX_RISE} 米`);

  // 九种路段都要出现（分块区间足够长时）
  const types = new Set(mountain.sections.filter((s) => inRange(s.s0)).map((s) => s.type));
  if (end - start >= 2400) assert.equal(types.size, 9, `应有 9 种路段，实际 ${[...types].join('/')}`);
  return {
    meters: end - start, coins, obstacles, sections: mountain.sections.filter((s) => inRange(s.s0)).length,
    clearance: Math.sqrt(worst), worstGap, maxRise, drop: track.heightAt(start) - track.heightAt(end),
    types: [...types],
  };
}

// -------------------------------------------------------------
// 动态检查：机器人实跑
// -------------------------------------------------------------
function progression(detail) {
  const { mountain, track } = makeTrack('snow');
  const rows = [];
  for (let lv = 0; lv <= 100; lv += 10) {
    const r = simulateRun(mountain, track, { sling: lv, ski: lv, handling: lv });
    r.lv = lv;
    rows.push(r);
  }
  // 转向的价值：中段不转向明显滑不远；任何等级不转向都吃不到多少金币（升级靠的就是金币）
  const idle = [0, 40, 100].map((lv) => ({ lv, ...simulateRun(mountain, track, { sling: lv, ski: lv, handling: lv }, { kind: 'idle' }) }));
  for (const r of rows) {
    assert.equal(r.reason, 'stop', `Lv${r.lv} 的这一局没有正常停下（${r.reason}）`);
    assert.ok(r.time < 330, `Lv${r.lv} 一局 ${r.time.toFixed(0)} 秒，太长了`);
  }
  assert.ok(rows[0].dist >= 120 && rows[0].dist <= 900, `0 级应滑 120~900 米，实际 ${rows[0].dist}`);
  assert.ok(rows[rows.length - 1].dist >= 3000 && rows[rows.length - 1].dist <= 12000, `满级应滑 3000~12000 米，实际 ${rows[rows.length - 1].dist}`);
  for (let i = 1; i < rows.length; i++) {
    assert.ok(rows[i].dist >= rows[i - 1].dist * 0.92, `Lv${rows[i].lv}（${rows[i].dist} 米）比 Lv${rows[i - 1].lv}（${rows[i - 1].dist} 米）退步超过 8%`);
  }
  for (const r of idle) {
    const bot = rows.find((x) => x.lv === r.lv);
    assert.ok(r.coins <= bot.coins * 0.5, `Lv${r.lv} 不转向也吃到了太多金币：${r.coins} / ${bot.coins}`);
    if (r.lv === 40) assert.ok(r.dist <= bot.dist * 0.75, `Lv40 不转向应当明显滑不远：${r.dist} / ${bot.dist}`);
  }
  assert.ok(rows[rows.length - 1].boosts > rows[0].boosts, '走得越远，路上吃到的加速带越多');
  console.log(`实跑：Lv0 ${rows[0].dist} 米 / ${rows[0].time.toFixed(0)} 秒 → 满级 ${rows[rows.length - 1].dist} 米 / ${rows[rows.length - 1].time.toFixed(0)} 秒；不转向 ${idle.map((r) => `Lv${r.lv} ${r.dist} 米`).join(' / ')}；`);
  if (detail) {
    console.log('等级  距离(米) 用时(秒) 极速(米/秒) 金币 鱼干 腾空(秒) 加速带 停在哪道坡');
    for (const r of rows) {
      console.log(`${String(r.lv).padEnd(5)} ${String(r.dist).padEnd(9)} ${r.time.toFixed(0).padEnd(9)} ${r.topSpeed.toFixed(1).padEnd(11)} ${String(r.coins).padEnd(4)} ${String(r.fish).padEnd(4)} ${r.air.toFixed(1).padEnd(8)} ${String(r.boosts).padEnd(7)} ${r.climb ? `${r.climb.s} 米处（高 ${r.climb.h.toFixed(1)} 米）` : '—'}`);
    }
  }
  return rows;
}

// -------------------------------------------------------------
// 校准：实测各档“刚好滑不动”的坡度
// -------------------------------------------------------------
function calibrate() {
  /** 合成试验道：cruise 米、坡度 g 的缓坡 → 坡脚跑道 → 高 H 的反坡 → 坡顶 */
  const pass = (lv, g, up, H, cruise) => {
    const climb = Math.max(6, Math.round(H / up));
    const p = (len, slope, hop = false) => ({ len, slope, width: 32, turn: 0, wave: null, hop });
    const mountain = {
      s: cruise + 84 + climb,
      pieces: [p(cruise, g), p(climb, -up), p(4, 0.03, true), p(80, Math.max(0.03, g))],
      halves: [], ramps: [], coins: [], fish: [], obstacles: [], gates: [], springs: [], markers: [], zones: [],
      boosts: [{ s: cruise - 24, d: 0, w: 6, len: 24, used: false, add: PHYS.boostAdd * 0.7 }],
      extend() {},
    };
    const run = createRun(buildTrackData(mountain), getStats({ sling: lv, ski: lv, handling: lv }), {});
    run.s = 6;
    run.v = run.stats.launchMax;
    const top = cruise + 4 + climb;
    const events = [];
    while (!run.ended && run.t < 300) {
      stepRun(run, { steer: 0 }, DT, events);
      if (run.s > top + 4) return true;
    }
    return false;
  };
  /** 二分：等级 lv 刚好过不了这道坡的缓坡坡度 */
  const solve = (lv, s) => {
    const H = climbHeightAt(s);
    const up = climbSlopeAt(s);
    const cruise = Math.round(Math.max(600, s * 0.35)); // 先滑够长，速度才稳定在巡航极速上
    let lo = 0.004, hi = 0.2;
    for (let i = 0; i < 12; i++) {
      const mid = (lo + hi) / 2;
      if (pass(lv, mid, up, H, cruise)) hi = mid;
      else lo = mid;
    }
    return hi;
  };
  console.log('等级   目标里程  反坡高   现表坡度  建议坡度  建议角度');
  const knots = [];
  for (let lv = 0; lv <= 100; lv += 10) {
    const s = TARGET_START + TARGET_PER_LEVEL * lv;
    const g = solve(lv, s);
    knots.push([s, +g.toFixed(4)]);
    console.log(`Lv${String(lv).padEnd(4)}${String(s).padEnd(10)}${climbHeightAt(s).toFixed(1).padEnd(9)}${gradeAt(s).toFixed(4).padEnd(11)}${g.toFixed(4).padEnd(11)}${(Math.atan(g) * 180 / Math.PI).toFixed(2)}°`);
  }
  for (let i = 1; i < knots.length; i++) knots[i][1] = Math.min(knots[i][1], knots[i - 1][1]);
  const last = knots[knots.length - 1][1];
  console.log('把下面这行粘进 js/core/levels.js 的 PROFILE.grade：');
  console.log(`  grade: [\n    [0, ${(PROFILE.grade[0] && PROFILE.grade[0][1]).toFixed(4)}], ${knots.map(([s, g]) => `[${s}, ${g}]`).join(', ')},\n    [${Math.round(last * 0 + 8000)}, ${(last * 0.7).toFixed(4)}], [30000, ${(last * 0.4).toFixed(4)}],\n  ],`);
}

// -------------------------------------------------------------
// 入口
// -------------------------------------------------------------
const options = parseOptions(process.argv.slice(2));
if (options.calibrate) {
  calibrate();
} else {
  const t0 = Date.now();
  console.log(`无限雪山自检：第 ${options.from}~${options.to} 块（约 ${(((options.to - options.from + 1) * CHUNK_LEN) / 1000).toFixed(1)} 公里）`);
  const info = staticChecks(options.from, options.to);
  console.log(`静态：${info.sections} 段 / ${info.coins} 金币 / ${info.obstacles} 障碍；路线自间距 ≥ ${info.clearance.toFixed(1)} 米；障碍最窄通路 ${Number.isFinite(info.worstGap) ? info.worstGap.toFixed(1) + ' 米' : '无障碍'}；连续爬升最长 ${info.maxRise.toFixed(0)} 米；下降 ${info.drop.toFixed(0)} 米；路段 ${info.types.join('/')}`);
  const rows = progression(options.detail);
  console.log(`耗时 ${((Date.now() - t0) / 1000).toFixed(1)} 秒；距离随等级单调增长，每局都能停下。`);
}
