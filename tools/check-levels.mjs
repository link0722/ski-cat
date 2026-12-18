// =============================================================
// check-levels.mjs —— 无限雪山自检
// 没有关卡了，这个脚本检查的是“整座山”和“升级 → 距离”这条曲线：
//   1. 静态：分块范围内的山体是否有序、净下坡、路线不贴自己、所有“靠近”都接得上、
//      U 形弯不在隧道里、障碍留通路、实体都在雪道内
//   2. 动态：0~100 级每 5 级用机器人实跑一局，距离必须一级一级往上走、不升级不会更远，逐档和 TARGET_CURVE 核对、每局都要能停下
//   3. --curve：列出每道反坡和每 5 级的实测距离 —— 调 PROFILE.gate 之后用它重跑、更新 TARGET_CURVE
//
// 用法：
//   node tools/check-levels.mjs                      默认检查第 1~240 块（约 30 公里）
//   node tools/check-levels.mjs 1 1000 --detail      指定分块范围（CI 用的就是这条）
//   node tools/check-levels.mjs --curve              每 5 级实跑一遍的距离曲线（调反坡倍数表用）
// =============================================================
import assert from 'node:assert/strict';
import { PHYS, MILESTONES, getStats } from '../js/core/config.js';
import {
  PROFILE, CHUNK_LEN, TARGET_START, TARGET_CURVE, INTRO_START, INTRO_END, INTRO_VALLEYS, gradeAt, gateAt, HAIRPIN_CREST,
} from '../js/core/levels.js';
import { buildTrackData } from '../js/core/trackdata.js';
import { createRun, stepRun } from '../js/core/physics.js';
import { DT, makeTrack, simulateRun } from './lib/endless.mjs';

const DEFAULT_TO = 240;
/** 相隔 110 米以上的两段路，中心线至少离这么远。最接近的合法情况是 U 形弯弯心弧两侧（约 81 米）——
 *  那是鼻尖，两边都登记了并排。除此之外两段路靠到 104 米以内，雪堤（各伸 51 米）就要叠上了 */
const CLEARANCE_NEED = 76;
const MAX_RISE = 260; // 连续爬升的极限（米）：再长就成了负重登山
/** 任意十级之内最多多滑多少米（见 progression 里的说明） */
const STEP_LIMIT = 1900;

/** 解析命令行：位置参数为分块范围（闭区间），--detail 打印每档细节，--curve 打印距离曲线 */
function parseOptions(args) {
  const range = [];
  let detail = false, curve = false;
  for (const arg of args) {
    if (arg === '--detail') detail = true;
    else if (arg === '--curve') curve = true;
    else if (arg === '--fast' || arg === '--full') continue; // 兼容旧参数：现在只有一种模式
    else if (/^\d+$/.test(arg)) range.push(Number(arg));
    else throw new Error(`不认识的参数：${arg}`);
  }
  const from = range[0] ?? 1;
  const to = range[1] ?? (range.length ? from : DEFAULT_TO);
  if (range.length > 2 || from > to || from < 0 || to > 1000) throw new Error('请指定 0~1000 以内递增的起止分块');
  return { from, to, detail, curve };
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
  /** 固定赛道里的坡面：坡度 ±0.45，冰管最窄 27 米、冰湖最宽 52 米；往后生成的路段仍是 26~38 米 */
  for (const p of mountain.pieces) {
    const intro = total < INTRO_END;
    total += p.len;
    assert.ok(Number.isInteger(p.len) && p.len >= 1, '每段坡面的长度都必须是整数米（1 米采样才能对齐）');
    assert.ok(p.slope > -0.6 && p.slope < 0.6, `坡度超出设计范围：s=${total} 坡度 ${p.slope}`);
    assert.ok(intro ? p.width >= 26.5 && p.width <= 52.5 : p.width >= 26 && p.width <= 38, `宽度超出设计范围：s=${total} 宽度 ${p.width}`);
  }
  assert.equal(total, mountain.s, '分段总长应等于已生成里程');
  // 里程牌要等它的分块建起来才定，所以这里只查已经定下来的那一段
  const sortedTo = track.capDone;
  for (const [name, key] of [['coins', 's'], ['obstacles', 's'], ['flags', 's'], ['trees', 's'], ['fish', 's'], ['boosts', 's'], ['gates', 's'], ['springs', 's'], ['climbs', 's'], ['villages', 's'], ['halves', 's0'], ['troughs', 's0'], ['hairpins', 's0'], ['sections', 's0'], ['zones', 's0'], ['line', 's']]) {
    assertSorted(mountain[name].filter((x) => x[key] < sortedTo), key, name);
  }
  for (let i = 1; i < mountain.markers.length; i++) {
    if (mountain.markers[i].s >= sortedTo) break;
    assert.ok(mountain.markers[i - 1].s <= mountain.markers[i].s, `markers[${i}] 没有按里程排序`);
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
    const crest = !!m.name; // 固定赛道坡顶上写着名字的拱门
    const milestoneArch = !crest && m.biome == null && !m.big ? false : MILESTONES.some((x) => x.at === m.s);
    // 每 100 米路边一块里程牌，必须落在整百上；坡顶拱门和里程碑拱门（150 米那一档不在整百上）可以落在别的里程
    if (m.biome == null && !crest && !milestoneArch && !m.big) assert.equal(m.s % 100, 0, '里程牌每 100 米一块');
    else if (m.biome != null) assert.ok(!m.big || m.s % 500 !== 0, '路段拱门要和里程拱门错开');
    if (MILESTONES.some((x) => x.at === m.s)) assert.ok(m.big && !crest, `${m.s} 米里程碑处应有拱门`);
  }
  // 五道坡顶各有一道写着名字的拱门，按里程排好
  const crests = mountain.markers.filter((m) => m.name);
  assert.deepEqual(crests.map((m) => [m.s, m.name]), INTRO_VALLEYS.map((v) => [INTRO_START + v.crest, v.name]), '五道坡顶的拱门');
  // 每一道收尾反坡脚下的跑道（固定赛道的五道坡没有：那一段不摆加速带）
  for (const c of mountain.climbs) {
    if (!inRange(c.s) || c.intro) continue;
    const runway = mountain.boosts.find((b) => b.s === c.s - 24 && b.len === 24);
    assert.ok(runway, `反坡 s=${c.s} 脚下应有 24 米的加速跑道`);
  }
  assert.ok(!mountain.boosts.some((b) => b.s + b.len <= INTRO_END), '固定赛道里不摆加速带');
  assert.ok(!mountain.obstacles.some((o) => o.s < INTRO_END), '固定赛道里没有会撞的障碍');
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
  // 靠近必接：沿路相隔 110 米以上、中心线离得比雪堤总宽（104 米）还近的两行，两边一定都登记了并排（否则地形会叠在一起）
  const near2 = new Map();
  let bridged = 0;
  for (let i = first; i <= Math.min(last, track.capDone); i += 2) {
    const gx = Math.floor(track.cx[i] / cell), gz = Math.floor(track.cz[i] / cell);
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        for (const j of near2.get(`${gx + ox},${gz + oz}`) || []) {
          if (i - j < 110) continue; // 沿路不到 110 米的是同一段路自己
          if ((track.cx[i] - track.cx[j]) ** 2 + (track.cz[i] - track.cz[j]) ** 2 >= 104 * 104) continue;
          bridged++;
          assert.ok(track.capFace[i] >= 0 && track.capFace[j] >= 0, `s=${j} 和 s=${i} 离得很近，却没有登记并排：地形会叠在一起`);
        }
      }
    }
    const key = `${gx},${gz}`;
    let bucket = near2.get(key);
    if (!bucket) near2.set(key, (bucket = []));
    bucket.push(i);
  }
  // 连续爬升
  let rise = 0, maxRise = 0;
  for (let s = start + 1; s <= Math.min(end, track.length - 2); s++) {
    const delta = track.heightAt(s) - track.heightAt(s - 1);
    rise = delta > 0 ? rise + delta : 0;
    maxRise = Math.max(maxRise, rise);
  }
  assert.ok(maxRise <= MAX_RISE, `连续爬升 ${maxRise.toFixed(0)} 米，超过 ${MAX_RISE} 米`);
  // 整座山一路向下：不看单段（放大后的反坡可能比一段的落差还高），看窗口 ——
  // 任意 6000 米净下降至少 30 米；任意一点相对前方 1500 米内的最低点最多高出 80 米
  const heightAt = (s) => track.heightAt(s);
  const span = Math.min(end, track.length - 2);
  let worstWindow = Infinity, worstRise = -Infinity;
  for (let s = start; s + 6000 <= span; s += 50) worstWindow = Math.min(worstWindow, heightAt(s) - heightAt(s + 6000));
  for (let s = start + 1500; s <= span; s += 5) {
    let low = Infinity;
    for (let k = 0; k <= 1500; k += 5) low = Math.min(low, heightAt(s - k));
    worstRise = Math.max(worstRise, heightAt(s) - low);
  }
  assert.ok(span - start < 6000 || worstWindow >= 30, `有 6000 米一路只下降了 ${worstWindow.toFixed(0)} 米（至少 30 米）`);
  assert.ok(worstRise <= 80, `有地方比前方 1500 米内的最低点高出 ${worstRise.toFixed(0)} 米（最多 80 米）`);

  // 十种花式段落都要出现（分块区间足够长时）
  const types = new Set(mountain.sections.filter((s) => inRange(s.s0)).map((s) => s.type));
  if (end - start >= 2400) assert.equal(types.size, 10, `应有 10 种段落，实际 ${types.size}：${[...types].join('/')}`);
  // U 形弯不落在隧道里
  for (const h of mountain.hairpins) {
    if (!inRange(h.s0)) continue;
    const band = mountain.bandAt(h.s0);
    assert.ok(!band.tunnel && mountain.bandAt(h.s1).index === band.index, `U 形弯 ${h.s0} 不能穿越路段分界`);
  }
  return {
    meters: end - start, coins, obstacles, sections: mountain.sections.filter((s) => inRange(s.s0)).length,
    clearance: Math.sqrt(worst), worstGap, maxRise, bridged, worstWindow, worstRise, drop: track.heightAt(start) - track.heightAt(end), types: [...types],
  };
}

// -------------------------------------------------------------
// 动态检查：机器人实跑
// -------------------------------------------------------------
/** 每 5 级实跑一局：返回 [{ lv, dist, reason, time, ... }] */
function rideEvery(step, extra = {}) {
  const { mountain, track } = makeTrack('snow');
  const rows = [];
  for (let lv = 0; lv <= 100; lv += step) {
    const r = simulateRun(mountain, track, { sling: lv, ski: lv, handling: lv }, extra);
    r.lv = lv;
    rows.push(r);
  }
  return rows;
}

/**
 * 固定赛道五道坡顶的档位：三项同级升到 INTRO_VALLEYS[i].tier 级时第一次翻得过第 i 道坡顶（越过拱门再往前七八米没有停）、
 * 再低一级就翻不过。全部是地形、重力和摩擦算出来的，和等级没有半点关系 —— 这里只是核对标定值还准不准。
 */
function introTiers() {
  const { mountain, track } = makeTrack('snow');
  mountain.extend(INTRO_END + 1400);
  const ride = (lv) => simulateRun(mountain, track, { sling: lv, ski: lv, handling: lv });
  const crestOf = (v) => INTRO_START + v.crest; // 坡顶拱门的赛道坐标 = 局内里程 + 弹弓偏移
  assert.equal(mountain.climbs[INTRO_VALLEYS.length - 1].top, crestOf(INTRO_VALLEYS[INTRO_VALLEYS.length - 1]), '坡顶登记的位置应该和拱门一致');
  const report = [];
  const first = ride(0);
  assert.ok(first.dist <= INTRO_VALLEYS[0].crest - 5 && first.dist >= INTRO_VALLEYS[0].crest - 25, `0 级应该停在第一道坡顶前 5~25 米（${INTRO_VALLEYS[0].crest} 米），实际 ${first.dist} 米`);
  let prevTier = 0;
  INTRO_VALLEYS.forEach((v, k) => {
    const margin = 9; // 翻过去的标志：越过拱门再往前 9 米还在走（下一座雪谷的下坡已经接上了）
    const top = ride(v.tier);
    const below = ride(v.tier - 1);
    assert.ok(top.dist >= v.crest + margin, `Lv${v.tier} 应该翻得过「${v.name}」（${v.crest} 米）：实际停在 ${top.dist} 米`);
    // 再低一级：停在坡顶前，或者刚好爬上坡顶就耗尽（第五道坡顶的 29 级就是这样：上了顶，下不去）
    assert.ok(below.dist <= v.crest + 2, `Lv${v.tier - 1} 不该翻得过「${v.name}」（${v.crest} 米）：实际停在 ${below.dist} 米`);
    for (let lv = prevTier; lv < v.tier - 1; lv++) {
      // 每升一级，停点只能一点点往坡顶挪（最后一级才翻过去）
      const r = ride(lv);
      assert.ok(r.dist <= v.crest && r.dist >= first.dist, `Lv${lv} 应该停在「${v.name}」坡顶前，实际 ${r.dist} 米`);
    }
    // 满力普通弹射换成完美弹射（+12% 初速）：可以多滑，但 0 级靠完美弹射也不该越过的坡顶
    report.push(`${v.name} Lv${v.tier}（上一级停在 ${below.dist} 米）`);
    prevTier = v.tier;
  });
  const sweet = simulateRun(mountain, track, { sling: 0, ski: 0, handling: 0 }, { power: 0.92 });
  assert.ok(sweet.dist <= INTRO_VALLEYS[0].crest, `0 级用完美弹射也不该越过第一道坡顶（第一局一定要停在坡前，看得见目标），实际 ${sweet.dist} 米`);
  // 上一级离坡顶越近越好：停下的时候要看得见坡顶就在前面
  console.log(`固定赛道：0 级停在 ${first.dist} 米；` + report.join('；') + `；0 级完美弹射停在 ${sweet.dist} 米。`);
}

/**
 * 距离随等级的曲线：只用转向这一个输入，L 级就该比 L−5 级滑得远、不升级就停在原地。
 * 逐档和 TARGET_CURVE 核对（那条曲线是实跑出来再填的），防止改了物理或反坡倍数表之后悄悄走样。
 */
function progression(detail) {
  const rows = rideEvery(5);
  // 转向的价值：不转向应当明显吃亏。固定赛道的冰管出口引导线会拐去压实的雪道，冰湖和后两段上坡的粉雪堆就堆在中线上，
  // 直着滑一定会陷进去。0 级不在这里查：头一座雪谷是直的，设计上就要求不转向也能完整滑完第一段
  const { mountain, track } = makeTrack('snow');
  const idle = [12, 18, 40, 100].map((lv) => {
    const upg = { sling: lv, ski: lv, handling: lv };
    const r = simulateRun(mountain, track, upg, { kind: 'idle' });
    return { lv, dist: r.dist, coins: r.coins, coinRatio: 0, bot: simulateRun(mountain, track, upg) };
  });
  for (const r of rows) {
    assert.equal(r.reason, 'stop', `Lv${r.lv} 的这一局没有正常停下（${r.reason}）`);
    assert.ok(r.time < 330, `Lv${r.lv} 一局 ${r.time.toFixed(0)} 秒，太长了`);
    assert.equal(r.hits, 0, `Lv${r.lv} 沿引导线开撞到了 ${r.hits} 次障碍（引导线是安全线）`);
  }
  assert.ok(rows[0].dist >= TARGET_START - 20 && rows[0].dist <= TARGET_START + 20, `0 级应滑 ${TARGET_START - 20}~${TARGET_START + 20} 米，实际 ${rows[0].dist}`);
  const last = rows[rows.length - 1];
  assert.ok(last.dist >= 6000 && last.dist <= 7200, `满级应滑 6000~7200 米，实际 ${last.dist}`);
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i], prev = rows[i - 1];
    assert.ok(r.dist >= prev.dist - 5, `Lv${r.lv}（${r.dist} 米）比 Lv${prev.lv}（${prev.dist} 米）退步了：不升级反而滑得更远`);
    // 距离是一道坡一道坡跳着长的：任意十级之内最多多滑 STEP_LIMIT 米，不许一步登天。
    // 固定赛道之后有几处又高又陡的关（U 形弯、封顶 50 多米的大坡），连着越过就是一大截（75 → 85 级要连过三道），
    // 所以这里的上限比原来的 1000 米宽
    if (i >= 2) assert.ok(r.dist <= rows[i - 2].dist + STEP_LIMIT, `Lv${r.lv}（${r.dist} 米）比 Lv${rows[i - 2].lv}（${rows[i - 2].dist} 米）十级就多了 ${STEP_LIMIT} 多米`);
    // 每 25 级之内总要往前挪，不许有二十几级都不动的地方。最后 20 级（80~100）都停在 6.6 公里那道封顶的大坡前，
    // 和原来 70~85 级停在 4387 米前面一样；所以这里按 25 级数，而且不从满级那一档往回数
    if (i >= 5 && i % 5 === 0 && r.lv < 100) assert.ok(r.dist >= rows[i - 5].dist + 150, `Lv${r.lv}（${r.dist} 米）比 Lv${rows[i - 5].lv}（${rows[i - 5].dist} 米）二十五级只多了不到 150 米`);
    const want = TARGET_CURVE[i];
    assert.ok(Math.abs(r.dist - want) <= 60, `Lv${r.lv} 实际 ${r.dist} 米，和登记的曲线（${want} 米）差超过 60 米：改了物理 / 反坡倍数 / 山体之后要用 --curve 重跑并更新 TARGET_CURVE`);
  }
  for (const r of idle) {
    const bot = r.bot;
    r.coinRatio = r.coins / bot.coins;
    assert.ok(r.dist <= bot.dist * 0.75 || r.coins <= bot.coins * 0.7, `Lv${r.lv} 不转向应当明显吃亏：滑了 ${bot.dist} 米的 ${Math.round((r.dist / bot.dist) * 100)}%，只捡到 ${bot.coins} 个金币的 ${Math.round(r.coinRatio * 100)}%`);
  }
  console.log(`实跑：Lv0 ${rows[0].dist} 米 / ${rows[0].time.toFixed(0)} 秒 → Lv100 ${last.dist} 米 / ${last.time.toFixed(0)} 秒；不转向 ${idle.map((r) => `Lv${r.lv} ${r.dist} 米（金币 ${Math.round(r.coinRatio * 100)}%）`).join(' / ')}；`);
  if (detail) printCurve(rows);
  return rows;
}

/** 打印一条曲线：每档的距离、用时、极速和停在哪道坡 */
function printCurve(rows) {
  console.log('等级  距离(米) 用时(秒) 极速(米/秒) 金币 鱼干 腾空(秒) 加速带 停在哪道坡');
  for (const r of rows) {
    console.log(`${String(r.lv).padEnd(5)} ${String(r.dist).padEnd(9)} ${r.time.toFixed(0).padEnd(9)} ${r.topSpeed.toFixed(1).padEnd(11)} ${String(r.coins).padEnd(4)} ${String(r.fish).padEnd(4)} ${r.air.toFixed(1).padEnd(8)} ${String(r.boosts).padEnd(7)} ${r.climb ? (r.climb.name ? `「${r.climb.name}」（高 ${r.climb.h.toFixed(1)} 米）` : `${r.climb.s} 米处（高 ${r.climb.h.toFixed(1)} 米）`) : '—'}`);
  }
}

/**
 * 调反坡倍数表用：把固定赛道五道坡顶的档位、山上的每道反坡（位置、高度）和每 5 级的实测距离列出来。
 * 改 PROFILE.gate 之后跑一遍，把新的距离填回 TARGET_CURVE（再跑一遍不带参数的自检确认）。
 */
function curve() {
  const { mountain, track } = makeTrack('snow');
  mountain.extend(7400);
  const big = new Set(mountain.hairpins.map((h) => h.s0));
  let ordinary = 0;
  const gates = mountain.climbs.filter((c) => !c.intro).map((c) => ({ s: c.s, h: c.h, name: big.has(c.top + HAIRPIN_CREST) ? 'U ' : String(ordinary++).padStart(2, ' ') }));
  const rows = rideEvery(5);
  introTiers();
  console.log('固定赛道的坡顶：' + INTRO_VALLEYS.map((v) => `${v.name}@${v.crest}(高 ${v.rise} 米，Lv${v.tier} 翻过)`).join('  '));
  console.log('往后的反坡（序号@坡脚里程，高度）：' + gates.map((g) => `${g.name}@${g.s}(高 ${g.h.toFixed(1)})`).join('  '));
  printCurve(rows);
  console.log('每 5 级一档：' + rows.map((r) => r.dist).join(' → '));
  console.log('把上面这一行填进 js/core/levels.js 的 TARGET_CURVE。');
}

// -------------------------------------------------------------
// 入口
// -------------------------------------------------------------
const options = parseOptions(process.argv.slice(2));
if (options.curve) {
  curve();
} else {
  const t0 = Date.now();
  console.log(`无限雪山自检：第 ${options.from}~${options.to} 块（约 ${(((options.to - options.from + 1) * CHUNK_LEN) / 1000).toFixed(1)} 公里）`);
  const info = staticChecks(options.from, options.to);
  console.log(`静态：${info.sections} 段 / ${info.coins} 金币 / ${info.obstacles} 障碍；路线自间距 ≥ ${info.clearance.toFixed(1)} 米，${info.bridged} 对靠近的路段全部接上；障碍最窄通路 ${Number.isFinite(info.worstGap) ? info.worstGap.toFixed(1) + ' 米' : '无障碍'}；连续爬升最长 ${info.maxRise.toFixed(0)} 米，最“平”的 6000 米也下降了 ${info.worstWindow.toFixed(0)} 米，最多高出前方低谷 ${info.worstRise.toFixed(0)} 米；下降 ${info.drop.toFixed(0)} 米；段落 ${info.types.join('/')}`);
  introTiers();
  progression(options.detail);
  console.log(`耗时 ${((Date.now() - t0) / 1000).toFixed(1)} 秒；距离随等级逐级增长、不升级不会更远，每局都能停下。`);
}