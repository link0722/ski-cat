// 运行 node tools/check-terrain.mjs。检查无限雪山的采样、按需扩展、路段类型、U 形弯、并排两路的接缝、远山落点、
// 路面材质、雪橇滑痕与纯转向物理，不依赖渲染器。
import assert from 'node:assert/strict';
import { PHYS, MILESTONES, SLED_GEAR, sledGear, getStats, SURFACES } from '../js/core/config.js';
import {
  createMountain, resetMountain, climbHeightAt, climbSlopeAt, gateAt, placePeaks, ROUTE_LOOKAHEAD, CHUNK_LEN, BIOMES, PROFILE, CLIMB_STEEP,
  HAIRPIN_TURN, HAIRPIN_CLIMB, HAIRPIN_TALL_MAX, HAIRPIN_CREST, HAIRPIN_UP, HAIRPIN_SHELF, HAIRPIN_DIVE, HAIRPIN_WALL_OUT,
} from '../js/core/levels.js';
import { createRun, launch, stepRun, useMagnet } from '../js/core/physics.js';
import { buildTrackData, NOSE_R } from '../js/core/trackdata.js';
import { TrailIndex, SledTrails } from '../js/core/trail.js';
import { simulateRun } from './lib/endless.mjs';

/** 物理步长：和游戏一致 */
const DT = 1 / 120;
const stock = getStats({ sling: 0, ski: 0, handling: 0 });
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg}：${a} ≠ ${b}`);

/**
 * 平直试验道：shape 按 [长度, 坡度, 是否坡顶] 给出；其余是路上可以摆的东西
 * @param {Array<[number, number, boolean?]>} shape
 * @param {{stats?:object, surface?:string, ramps?:object[], boosts?:object[], springs?:object[], gates?:object[], coins?:object[], fish?:object[]}} o
 */
function fixture(shape, o = {}) {
  const pieces = shape.map(([len, slope, hop]) => ({ len, slope, width: 32, turn: 0, wave: null, hop: !!hop }));
  const mountain = {
    s: pieces.reduce((sum, p) => sum + p.len, 0), pieces, halves: [], troughs: [], coins: o.coins || [], fish: o.fish || [], obstacles: o.obstacles || [],
    ...o, // 路上摆的东西
    ramps: o.ramps || [], gates: o.gates || [], boosts: o.boosts || [], springs: o.springs || [], // 没给就是空
    markers: [], zones: [], extend() {},
    bandAt: () => ({ surface: o.surface || 'snow' }), // 整条试验道都是同一种路面
  };
  void mountain.extend();
  return createRun(buildTrackData(mountain), o.stats || stock, {}, o.trails || null);
}

/** 起滑并一直推进到结束 / 到达 until / 超时；返回期间的全部事件 */
function roll(run, input, { until = null, maxTime = 60, v = null, s = 6 } = {}) {
  if (v != null) run.v = v;
  if (s != null) run.s = s;
  const events = [];
  while (!run.ended && run.t < maxTime && !(until && until(run))) {
    stepRun(run, input, DT, events);
  }
  return events;
}

// -------------------------------------------------------------
// 赛道采样：可复现、可无限延伸、分步扩展与一次生成完全一致
// -------------------------------------------------------------
function checkTrack() {
  // 换雪场皮肤不换山
  const a = createMountain('snow');
  const b = createMountain('forest');
  a.extend(3600);
  b.extend(3600);
  assert.equal(a.pieces.length, b.pieces.length);
  assert.deepEqual(a.pieces.slice(0, 400), b.pieces.slice(0, 400), '换皮肤不应改变山体');

  // 反坡倍数表只管谁能翻过去：换一张表，山的布局（每一段的里程、U 形弯落点、每道坡的坡脚和坡长）必须一模一样，只有坡的高低变了
  const savedGate = PROFILE.gate.slice();
  PROFILE.gate.splice(0, PROFILE.gate.length, ...[0.3, 3, 1, 2, 0.5, 3, 1.5, 0.4, 2, 1, 1.3]);
  const tuned = createMountain('snow');
  tuned.extend(3600);
  PROFILE.gate.splice(0, PROFILE.gate.length, ...savedGate);
  const restore = createMountain('snow');
  restore.extend(3600);
  const shape = (m) => JSON.stringify([m.sections, m.hairpins, m.climbs.map((c) => [c.s, c.top])]);
  assert.equal(shape(tuned), shape(a), '反坡倍数表改变了山的布局（它只应该改变坡的高低）');
  assert.notEqual(JSON.stringify(tuned.climbs.map((c) => c.h)), JSON.stringify(a.climbs.map((c) => c.h)), '换一张倍数表，反坡应当有高有低');
  assert.equal(shape(restore), shape(a), '把倍数表换回去，山应当原样回来');

  const check = (t1, t2, n) => {
    for (const key of ['cx', 'cz', 'cy', 'hd', 'wd', 'sl', 'curvH', 'sfc', 'trO', 'trI', 'capSide', 'capFace']) {
      for (let i = 0; i < n; i++) near(t1[key][i], t2[key][i], 1e-4, `采样不一致 ${key}[${i}]`);
    }
  };

  // 一次生成到底
  const mountain = createMountain('snow');
  const once = buildTrackData(mountain);
  once.grow(3000);
  // 同一座山分许多不规则的小步往前接：每个采样点都必须和一次生成的一模一样
  const stepwise = buildTrackData(mountain);
  for (let target = 300; target <= 3000; target += 37) stepwise.grow(target);
  assert.ok(stepwise.length >= 3000 + 40, `分步扩展后的可查询里程不足：${stepwise.length}`);
  const n = Math.floor(once.length);
  check(stepwise, once, n);
  // 再建一座也是同一座山
  const again = buildTrackData(createMountain('snow'));
  again.grow(3000);
  check(again, once, n);

  // 查询连续、没有 NaN、宽度在设计范围内
  const out = { x: 0, y: 0, z: 0 };
  for (let s = 0; s <= 2400; s += 0.37) {
    for (const value of [once.heightAt(s), once.slopeAt(s), once.widthAt(s), once.headingAt(s), once.bankAt(s, 2.3), once.surfaceSlopeAt(s, -1.7), once.groundAt(s, 1), once.sideSlopeAt(Math.floor(s), 1)?.rise ?? 0]) {
      assert.ok(Number.isFinite(value), `s=${s.toFixed(2)} 的采样出现 NaN`);
    }
    once.toWorld(s, -3, 0.4, out);
    assert.ok(Number.isFinite(out.x + out.y + out.z), 'toWorld 出现 NaN');
    assert.ok(once.widthAt(s) >= 26 && once.widthAt(s) <= 38, `雪道宽度超出设计范围：${once.widthAt(s)}`);
  }
  // 整座山一路向下：坡度逐渐变缓，但每一段都仍然是净下坡
  assert.ok(once.heightAt(3000) < once.heightAt(0) - 100 && once.heightAt(1000) < once.heightAt(300) - 15, '整座山应当一路向下');
  // 不要求每一段都净下坡（放大后的收尾反坡可能比一段的落差还高），只要求整片一路往下（逐窗口的核对在 check-levels.mjs）
  assert.ok(once.heightAt(0) - once.heightAt(3000) >= 100, "前 3 公里应当下降 100 米以上");
  let last = 0;
  let normals = 0; // 到这里为止有几道普通的收尾反坡（倍数表按这个序号取）
  mountain.climbs.forEach((c) => {
    assert.ok(c.s >= last, '反坡必须按里程递增');
    assert.ok(c.top > c.s, '反坡要有长度');
    // 倍数表只数普通的收尾反坡；U 形弯前面的大上坡不占号，始终是普通反坡的 1.3 倍
    const big = mountain.hairpins.some((h) => Math.abs(c.top + HAIRPIN_CREST - h.s0) <= 1);
    const scaled = big ? climbHeightAt(c.s) * HAIRPIN_CLIMB : climbHeightAt(c.s) * gateAt(normals++);
    // 坡长都不随倍数表变：大上坡按 HAIRPIN_UP 算；普通反坡按不放大时算，倍数只加陡，最陡到 CLIMB_STEEP，所以高度有上限
    const want = big ? Math.min(HAIRPIN_TALL_MAX, scaled) : Math.min(scaled, Math.max(6, Math.round(climbHeightAt(c.s) / climbSlopeAt(c.s))) * CLIMB_STEEP);
    const run = big ? Math.max(12, Math.round(want / HAIRPIN_UP)) : Math.max(6, Math.round(climbHeightAt(c.s) / climbSlopeAt(c.s)));
    assert.ok(c.h > 0 && Math.abs(c.top - c.s - run) <= 1, `坡脚 ${c.s} 米处的反坡坡长应是 ${run} 米左右（不随倍数变），实际 ${c.top - c.s}`);
    assert.ok(Math.abs(c.h - want) <= want * 0.031 + 1e-9, `坡脚 ${c.s} 米处反坡高 ${c.h.toFixed(1)} 米，应为高度表 × 倍数表 = ${want.toFixed(1)} 米（±3%）`);
    last = c.s;
  });
  console.log(`赛道采样：分步扩展 = 一次生成（${n} 个采样点），高度 ${once.heightAt(0).toFixed(0)} → ${once.heightAt(3000).toFixed(0)} 米，${mountain.sections.length} 段 / ${mountain.climbs.length} 道反坡。`);
}

// -------------------------------------------------------------
// 路段类型、U 形弯、并排两路的接缝、远山落点
// -------------------------------------------------------------
function checkMountain() {
  const mountain = createMountain('snow');
  const track = buildTrackData(mountain);
  track.grow(9600);

  // 路段：按表一段一段往下走，走完一圈跳过第一段循环；分界永远落在段落的起点上
  const ids = mountain.bands.map((b) => b.id);
  assert.deepEqual(ids.slice(0, BIOMES.length), BIOMES.map((b) => b.id), '第一圈应该按表走完所有路段');
  assert.equal(ids[BIOMES.length], BIOMES[1].id, '走完一圈后从第二种路段继续循环');
  for (const b of mountain.bands.slice(1)) assert.ok(mountain.sections.some((x) => x.s0 === b.from), `路段 ${b.id} 的分界 ${b.from} 不在段落起点上`);
  for (let s = 0; s < 9000; s += 7) assert.equal(track.surfaceAt(s), mountain.bandAt(s).surface, `s=${s} 的路面和所在路段不符`);
  // 隧道里放不下 U 形弯和林间穿行
  for (const section of mountain.sections) {
    if (!mountain.bands[section.band].tunnel) continue;
    assert.ok(!['hairpin', 'forest'].includes(section.type), `隧道里出现了 ${section.type}`);
  }
  const kinds = new Set(mountain.bands.map((b) => b.surface));
  for (const id of Object.keys(SURFACES)) if (id !== 'deep' && id !== 'trail') assert.ok(kinds.has(id), `没有哪种路段的路面是 ${SURFACES[id].name}`);

  // U 形弯：150° 回头、弯心收窄、U 形槽（外壁高、内壁矮）、前面一道大上坡、出弯先平底再陡坡、鼻尖
  let hairpins = 0;
  for (const h of mountain.hairpins) {
    if (h.s1 > track.length - 80) break;
    hairpins++;
    const turn = Math.abs(((track.headingAt(h.s1 - 1) - track.headingAt(h.s0)) * 180) / Math.PI);
    near(turn, HAIRPIN_TURN, 2.5, `U 形弯 ${h.s0} 应该转 150°`);
    const mid = (h.s0 + h.s1) >> 1;
    near(track.widthAt(mid), 26, 0.6, '弯心应收窄到 26 米');
    const half = track.widthAt(mid) / 2;
    const outer = track.bankAt(mid, -h.side * half), inner = track.bankAt(mid, h.side * half);
    assert.ok(outer > inner + 2.5 && outer >= HAIRPIN_WALL_OUT, `U 形槽外壁（${outer.toFixed(2)}）应明显高过内壁（${inner.toFixed(2)}）`);
    near(track.bankAt(mid, 0), 0, 1e-6, '槽底应是平的');
    // 大上坡：坡顶紧挨着弯心弧的起点
    const climb = mountain.climbs.find((c) => Math.abs(c.top + HAIRPIN_CREST - h.s0) <= 1);
    assert.ok(climb, `U 形弯 ${h.s0} 前面应有一道大上坡`);
    // 同里程的普通收尾反坡有多高：大上坡是它的 1.3 倍
    near(climb.h, Math.min(HAIRPIN_TALL_MAX, climbHeightAt(climb.s) * HAIRPIN_CLIMB), 0.4, '大上坡的高度');

    // 采样时坡顶两头各抹掉一个圆角，实际爬升比名义高度少一米左右
    const rise = track.heightAt(climb.top) - track.heightAt(climb.s);
    assert.ok(rise >= Math.min(climb.h * 0.75, climb.h - 1.3) && rise <= climb.h + 0.1, `大上坡应爬升 ${climb.h.toFixed(1)} 米，实际 ${rise.toFixed(1)} 米`);
    assert.ok(track.slopeAt(climb.top - 5) < -0.2, '大上坡要有 15° 以上');
    // 出弯：先一段近平的底部，再一道很陡的下坡
    assert.ok(Math.abs(track.slopeAt(h.s1 + HAIRPIN_SHELF * 0.5)) < 0.05, '出弯应先是近平的底部');
    let steepest = 0;
    for (let s = h.s1 + HAIRPIN_SHELF; s < h.s1 + HAIRPIN_SHELF + 40; s++) steepest = Math.max(steepest, track.slopeAt(s));
    assert.ok(steepest >= HAIRPIN_DIVE - 0.04, `出弯应接一道 ${HAIRPIN_DIVE} 的陡下坡，实际最陡 ${steepest.toFixed(3)}`);
    // 弯心弧上的每一行，内侧都登记成鼻尖：雪坡伸到离弧心 10 米
    for (let i = h.s0; i <= h.s1 && i < track.capDone; i++) { // 只看已经定下来的那几米（生成前沿附近的还没算）
      const slope = track.sideSlopeAt(i, h.side);
      assert.ok(slope && slope.face === track.capFace[i] && slope.blend === 0, `弯心弧 s=${i} 的内侧应登记成鼻尖`);
      near(slope.reach, h.r - NOSE_R, 1e-4, '鼻尖半径');
    }
  }
  // 两个 U 形弯之间至少隔 HAIRPIN_GAP_MAX 米（其间还夹着别的路段）：大约每 1.2 公里一个
  assert.ok(hairpins >= 7, `9.6 公里里应至少有 7 个 U 形弯（大约每 1.2 公里一个），实际 ${hairpins}`);

  // 靠近必接：沿路相隔 30 米以上的两行，中线距离不到 104 米（两侧雪堤各伸 51 米，再近就要叠上了）时，
  // 两边都必须已经登记了“对面是谁”（并排的半坡或鼻尖），地形才接得上
  const cell = 52;
  const grid = new Map();
  let closePairs = 0;
  for (let i = 0; i < track.capDone; i += 2) {
    const gx = Math.floor(track.cx[i] / cell), gz = Math.floor(track.cz[i] / cell);
    for (let ox = -2; ox <= 2; ox++) {
      for (let oz = -2; oz <= 2; oz++) {
        for (const j of grid.get(`${gx + ox},${gz + oz}`) || []) {
          if (i - j < 110) continue; // 沿路不到 110 米的是同一段路自己
          if ((track.cx[i] - track.cx[j]) ** 2 + (track.cz[i] - track.cz[j]) ** 2 >= 104 * 104) continue;
          closePairs++;
          assert.ok(track.capFace[i] >= 0 && track.capFace[j] >= 0, `s=${j} 和 s=${i} 离得很近，却没有登记并排：地形会叠在一起`);
        }
      }
    }
    const key = `${gx},${gz}`;
    let bucket = grid.get(key);
    if (!bucket) grid.set(key, (bucket = []));
    bucket.push(i);
  }
  assert.ok(closePairs > 100, `并排的两路应该不少（实际 ${closePairs} 对）`);
  // 半坡边缘的高度 = 两路路面的中间高度相对本行的高度：对面比本行低就往下铺，反之往上铺
  let halfSlopes = 0;
  for (let i = 0; i < track.capDone; i++) {
    const slope = track.sideSlopeAt(i, track.capSide[i] || 1);
    if (!slope) continue;
    assert.ok(slope.reach >= track.widthAt(i) * 0.5 - 1e-4, `s=${i} 的半坡不该比雪道本身还窄`);
    if (!track.arcId[i]) {
      near(slope.rise, (track.cy[slope.face] - track.cy[i]) * 0.5, 1e-4, `s=${i} 的半坡边缘应在两路的中间高度`);
      halfSlopes++;
      assert.equal(track.arcId[slope.face], 0, `s=${i} 登记的对面 s=${slope.face} 不该在弯心弧上（弧的内侧是鼻尖）`);
    }
  }
  assert.ok(halfSlopes > 500, '并排的半坡行应该不少');
  // 渲染层建到里程 s 的地形前只要看 ROUTE_LOOKAHEAD 那么远：到时候这一段所有的让位都不会再变
  assert.ok(track.capsFinalThrough(mountain.s - ROUTE_LOOKAHEAD), '路线生成过 s + ROUTE_LOOKAHEAD 之后，s 之前的让位应当都定下来了');
  assert.ok(!track.capsFinalThrough(mountain.s - 200), '离生成前沿太近的米还没定下来（提前量不应该白留）');

  // 远山：山脚不许伸进任何一段路的雪堤（离中线 r × 1.16 + 40 米以外）
  const pos = { x: 0, y: 0, z: 0 };
  let peaks = 0, skipped = 0;
  for (let ci = 0; ci * CHUNK_LEN <= mountain.s - ROUTE_LOOKAHEAD; ci++) {
    for (const p of placePeaks(track, ci)) {
      if (!p) {
        skipped++;
        continue;
      }
      peaks++;
      track.toWorld(p.s, p.d, 0, pos);
      const margin = p.r * 1.16 + 40;
      for (let i = 0; i < track.count; i += 4) {
        assert.ok((track.cx[i] - pos.x) ** 2 + (track.cz[i] - pos.z) ** 2 >= margin * margin, `第 ${ci} 块的一座远山压到了 s=${i} 的路面`);
      }
    }
  }
  assert.ok(peaks > 100 && skipped < peaks, `远山应该大多摆得下（摆了 ${peaks} 座，让不开 ${skipped} 座）`);
  console.log(`山体：${BIOMES.length} 种路段循环；${hairpins} 个 U 形弯（150°、U 形槽、大上坡、平底、陡下坡、鼻尖）；并排 ${closePairs} 对全部接上；远山 ${peaks} 座都不压路。`);
}

// -------------------------------------------------------------
// 只剩转向：跳跃 / 俯冲 / 急刹这些旧输入字段不再起作用
// -------------------------------------------------------------
function checkSteeringOnly() {
  const plain = fixture([[400, 0.13]]);
  const legacy = fixture([[400, 0.13]]);
  launch(plain, 1, 0, 12, 0);
  launch(legacy, 1, 0, 12, 0);
  const events = [];
  for (let i = 0; i < 2400; i++) {
    events.length = 0;
    stepRun(plain, { steer: 0.2 }, DT, events);
    stepRun(legacy, { steer: 0.2, jump: i % 20 === 0, tuck: 1, brake: 1, trick: 1, flip: true }, DT, events);
  }
  near(plain.s, legacy.s, 1e-9, '旧版跳跃/俯冲/急刹字段不应再影响滑行');
  assert.equal(legacy.airborne, false, '按下跳跃不应起跳');
  const run = fixture([[400, 0.13]]);
  launch(run, 1, 0, 12, 0);
  const seen = new Set(roll(run, { steer: 0, jump: true, tuck: 1, brake: 1 }).map((e) => e.type));
  assert.ok(!seen.has('ollie') && !seen.has('trick') && !seen.has('flip'), '不应再出现主动起跳或空翻事件');
  console.log('输入：只剩转向，旧字段不再影响轨迹。');
}

// -------------------------------------------------------------
// 真实物理：重力蓄能、摩擦耗能、惯性、反坡停车
// -------------------------------------------------------------
function checkPhysics() {
  // 俯冲蓄能 ≈ 能量守恒：无摩擦、无阻力时，落差换来的动能 = 重力做的功
  const ideal = { ...stock, mu: 1e-9, dragK: 1e-12 };
  const dive = fixture([[40, 0.02], [240, 0.2]], { stats: ideal });
  launch(dive, 1, 0, 12, 0);
  roll(dive, { steer: 0 }, { until: (r) => r.s > 270 });
  const drop = dive.track.heightAt(40) - dive.track.heightAt(270);
  const expect = stock.launchMax * stock.launchMax + 2 * PHYS.G * drop;
  assert.ok(dive.v > stock.launchMax + 3, '俯冲应当加速（惯性：越冲越快）');
  near(dive.v * dive.v, expect, expect * 0.03, '俯冲后动能应等于 初动能 + 重力势能');

  // 摩擦：同样的坡，木雪橇比好雪橇先停；初速越大滑得越远
  const flat = [[600, 0.02]];
  const wood = fixture(flat);
  const slick = fixture(flat, { stats: getStats({ sling: 0, ski: 100, handling: 0 }) });
  launch(wood, 1, 0, 12, 0);
  launch(slick, 1, 0, 12, 0);
  roll(wood, { steer: 0 }, { maxTime: 120 });
  roll(slick, { steer: 0 }, { maxTime: 120 });
  assert.ok(slick.maxS > wood.maxS * 1.5, `满级雪橇应比木雪橇远得多：${slick.maxS.toFixed(0)} vs ${wood.maxS.toFixed(0)}`);
  assert.equal(wood.endReason, 'stop');
  const slow = fixture(flat);
  launch(slow, 0.5, 0, 12, 0);
  roll(slow, { steer: 0 }, { maxTime: 120 });
  assert.ok(wood.maxS > slow.maxS, '初速越大滑得越远');

  // 反坡：冲不上去就在坡上停下，不倒溜、不凭空继续
  const hill = fixture([[160, 0.1], [90, -0.24]]);
  launch(hill, 1, 0, 12, 0);
  const events = roll(hill, { steer: 0 }, { maxTime: 40 });
  assert.ok(hill.ended && hill.endReason === 'stop', '应当在反坡上停下');
  assert.ok(hill.s > 160 && hill.s < 250, `应停在反坡段内，实际 ${hill.s.toFixed(1)}`);
  assert.ok(hill.v < PHYS.stopSpeed, '停下时速度应低于停车阈值');
  assert.equal(events.filter((e) => e.type === 'end').length, 1, '一局只能结束一次');

  // 坡顶腾空是惯性：离地瞬间总能量守恒，落地贴回雪面并保住速度
  const crest = fixture([[120, 0.3], [4, -0.05, true], [9, 0.28, true], [200, 0.1]]);
  launch(crest, 1, 0, 12, 0);
  const energy = () => 0.5 * (crest.v * crest.v + crest.vy * crest.vy) + PHYS.G * (crest.track.heightAt(crest.s) + crest.h + crest.track.bankAt(crest.s, crest.d));
  const hops = [];
  let before = 0;
  while (!crest.airborne && crest.t < 12) {
    before = energy(); // 贴地时的总机械能（沿坡速度 + 位置高度）
    stepRun(crest, { steer: 0 }, DT, hops);
  }
  assert.ok(crest.airborne && hops.some((e) => e.type === 'hop'), '高速冲过坡顶应当腾空');
  near(energy(), before, 0.02 * 0.5 * crest.v * crest.v, '离地瞬间总能量应守恒');
  const lands = roll(crest, { steer: 0 }, { until: (r) => !r.airborne && r.airTime === 0 && r.t > 0.5 });
  const land = lands.find((e) => e.type === 'land');
  assert.ok(land && land.time > 0, '落地应记录本次腾空时长');
  assert.ok(crest.v > 10, '顺着下坡落地应保住大部分速度');
  console.log(`物理：俯冲能量守恒（偏差 < 3%）、木雪橇 ${wood.maxS.toFixed(0)} 米 / 满级雪橇 ${slick.maxS.toFixed(0)} 米、反坡停在 ${hill.s.toFixed(0)} 米处。`);
}

// -------------------------------------------------------------
// 路面：冰面滑、湖面更滑、草地涩、冻雨草坡又滑又飘；冻住的滑痕只是更飘
// -------------------------------------------------------------
function checkSurfaces() {
  const cruise = (surface, until = 320) => {
    const run = fixture([[600, 0.07]], { surface });
    launch(run, 1, 0, 12, 0);
    roll(run, { steer: 0 }, { until: (r) => r.s > until });
    return run.v;
  };
  const speed = { snow: cruise('snow'), ice: cruise('ice'), lake: cruise('lake'), grass: cruise('grass'), rime: cruise('rime'), deep: 0 };
  assert.ok(speed.ice > speed.snow + 1.5, `冰面应比雪面快：${speed.ice.toFixed(1)} vs ${speed.snow.toFixed(1)}`);
  assert.ok(speed.lake > speed.ice + 0.6, '湖面应比普通冰面还滑');
  assert.ok(speed.grass < speed.snow - 1.5, '草地应明显更涩');
  assert.ok(speed.rime > speed.snow + 0.5, '冻雨草坡应比雪面滑');
  // 抓地：冰面上打满方向 0.6 秒，运动方向追不上朝向
  const lag = (surface) => {
    const run = fixture([[600, 0.07]], { surface });
    launch(run, 1, 0, 12, 0);
    roll(run, { steer: 1 }, { until: (r) => r.t > 0.6 });
    return run.a - run.m;
  };
  assert.ok(lag('ice') > lag('snow') * 4, '冰面上的运动方向应明显滞后于朝向');
  assert.ok(lag('grass') < lag('snow') * 0.8, '草地上抓得更牢');
  assert.ok(SURFACES.trail.mu === 1 && SURFACES.trail.grip < 0.8, '冻住的滑痕只是更飘，摩擦不变（不然不升级也能滑更远）');
  console.log(`路面：同样 300 米后的速度 雪 ${speed.snow.toFixed(1)} / 冰 ${speed.ice.toFixed(1)} / 湖 ${speed.lake.toFixed(1)} / 草 ${speed.grass.toFixed(1)} / 冻雨草坡 ${speed.rime.toFixed(1)} 米/秒。`);
}

// -------------------------------------------------------------
// 雪橇滑痕：落在身后才冻、旧滑痕跨局保留、压上去更飘但不更快
// -------------------------------------------------------------
function checkTrail() {
  const index = new TrailIndex(500);
  assert.equal(index.has(12), false);
  index.mark(12.3, 1);
  index.mark(12.42, 1.6);
  index.mark(12.9, 1.2);
  index.mark(13.4, 1.1);
  assert.ok(index.has(12) && index.has(13) && !index.has(14));
  near(index.lo[12], 1, 1e-6, '一米内的最左');
  near(index.hi[12], 1.6, 1e-6, '一米内的最右');
  assert.equal(index.on(12.2, 1.9), true, '压痕左右 0.5 米内都算');
  assert.equal(index.on(12.2, 2.5), false, '离压痕太远不算');
  assert.equal(index.on(12.2, 1.5, 12), false, '只算比 before 小的那几米');
  assert.equal(index.on(13.9, 1.1, Infinity, 0.5), true, '放宽宽度');
  assert.equal(index.furthest, 13, '最远滑到过哪一米');

  // 两局：一条平直的试验道，同一条线滑两遍。第二局全程压在上一局冻硬的滑痕上 ——
  // 抓地变差（转向更飘）但摩擦不变，所以直线滑行的距离不变：不升级也不会更远
  const trails = new SledTrails();
  const ride = () => {
    trails.rotate();
    let frozen = 0, steps = 0, gripRatio = 1;
    const r = fixture([[600, 0.07]], { trails });
    launch(r, 1, 0, 12, 0);
    const events = [];
    while (!r.ended && r.t < 300) {
      events.length = 0;
      stepRun(r, { steer: 0 }, DT, events);
      if (r.frozen) {
        frozen++;
        gripRatio = Math.min(gripRatio, r.grip / r.stats.grip);
      }
      steps++;
    }
    assert.equal(r.endReason, 'stop');
    return { end: r.maxS, frozen, steps, gripRatio };
  };
  const first = ride();
  assert.equal(first.frozen, 0, '第一局没有旧滑痕，直着滑也不会压到自己的滑痕');
  assert.equal(trails.old, null, '第一局之前没有旧滑痕');
  assert.ok(Math.abs(trails.cur.furthest - Math.floor(first.end)) <= 1 && trails.cur.has(40), '这一局的滑痕要一米一米记下来留给下一局');
  const second = ride();
  assert.ok(second.frozen >= second.steps * 0.98, `第二局从第一米起就压在上一局留下的冻痕上（${second.frozen}/${second.steps} 步）`);
  near(second.gripRatio, SURFACES.trail.grip, 1e-6, '压在冻痕上：抓地按“冻住的滑痕”打折');
  near(second.end, first.end, 0.5, '压着冻痕不该滑得更远（也不该更近）');
  assert.ok(Math.abs(trails.old.furthest - first.end) <= 1, '上一局的滑痕留作旧滑痕');
  trails.rotate();
  assert.ok(Math.abs(trails.old.furthest - second.end) <= 1, '新开一局：这一局的滑痕变成“旧滑痕”，只留最近一局');
  trails.clear();
  assert.equal(trails.old, null, '换一座山清空');
  console.log(`滑痕：第二局有 ${second.frozen} 步压在上一局的冻痕上，距离 ${first.end.toFixed(0)} → ${second.end.toFixed(0)} 米。`);
}

// -------------------------------------------------------------
// 路上的机关：加速带、旗门、弹跳垫、跳台、拾取、重开
// -------------------------------------------------------------
function checkPickupsAndPads() {
  // 加速带：至少 +4 米/秒，且不超过极速的 1.3 倍；同一局只吃一次
  const boost = { s: 40, d: 0, w: 5, len: 6, used: false };
  const pad = fixture([[400, 0.08]], { boosts: [boost] });
  launch(pad, 1, 0, 12, 0);
  const events = roll(pad, { steer: 0 }, { until: (r) => r.s > 48 });
  assert.ok(events.some((e) => e.type === 'boost'), '应触发加速带');
  assert.ok(pad.v >= Math.min(stock.vCap * PHYS.boostCapScale, stock.launchMax - 1 + PHYS.boostAdd) - 0.6, '加速带应明显提速');
  assert.ok(pad.v <= pad.stats.vCap * PHYS.boostCapScale + 1e-6, '加速带不应超过极速上限');
  assert.equal(boost.used, true);
  const again = roll(pad, { steer: 0 }, { until: (r) => r.s > 400 });
  assert.ok(!again.some((e) => e.type === 'boost'), '同一块加速带一局只能吃一次');

  // 旗门：穿过计数
  const gate = { s: 60, d: 0, w: 6, color: 0xe53935, passed: false };
  const slalom = fixture([[300, 0.08]], { gates: [gate] });
  launch(slalom, 1, 0, 12, 0);
  roll(slalom, { steer: 0 }, { until: (r) => r.s > 64 });
  assert.equal(slalom.gateCount, 1);
  assert.equal(gate.passed, true);

  // 弹跳垫：踩上去直接弹起，只弹一次
  const spring = { s: 40, d: 0, w: 4.6, vy: 8, used: false };
  const trampoline = fixture([[300, 0.08]], { springs: [spring] });
  launch(trampoline, 1, 0, 12, 0);
  const jumps = roll(trampoline, { steer: 0 }, { until: (r) => r.s > 46 });
  assert.equal(jumps.filter((e) => e.type === 'jump').length, 1, '弹跳垫应恰好弹一次');
  assert.ok(trampoline.airborne && trampoline.vy > 0);

  // 跳台：过台唇自然腾空
  const ramp = { s: 30, d: 0, w: 5, len: 9, used: false };
  const kicker = fixture([[300, 0.1]], { ramps: [ramp] });
  launch(kicker, 1, 0, 12, 0);
  const lift = roll(kicker, { steer: 0 }, { until: (r) => r.airborne });
  assert.ok(kicker.airborne && lift.some((e) => e.type === 'jump'), '冲过跳台应腾空');
  assert.equal(ramp.used, true);

  // 金币 / 鱼干：靠近即拾取；磁铁把远处的金币吸过来，重开后一切归位
  const coin = { s: 40, d: 0, h: 0.95, taken: false, pulled: false };
  const fish = { s: 46, d: 0, h: 1.35, taken: false, pulled: false };
  const pick = fixture([[300, 0.08]], { coins: [coin], fish: [fish] });
  launch(pick, 1, 0, 12, 0);
  const picked = roll(pick, { steer: 0 }, { until: (r) => r.s > 52 });
  assert.equal(pick.coinCount, 1);
  assert.equal(pick.fishCount, 1);
  assert.ok(picked.some((e) => e.type === 'fish'));
  assert.equal(coin.taken, true);

  const far = { s: 200, d: 0, h: 0.95, taken: false, pulled: false };
  const magnet = fixture([[300, 0.08]], { coins: [far] });
  launch(magnet, 1, 0, 12, 0);
  useMagnet(magnet);
  roll(magnet, { steer: 0 }, { until: (r) => far.taken || r.s > 215 });
  assert.equal(far.taken, true, '磁铁应把 8 米内的金币吸过来');
  assert.ok(far.src, '被吸动的金币应记下原位');
  assert.equal(magnet.coinCount, 1);
  resetMountain({ coins: [coin, far], fish: [fish], obstacles: [], gates: [gate], boosts: [boost], ramps: [ramp], springs: [spring], markers: [] });
  assert.equal(far.s, 200, '重开后被拖动过的金币应回到原位');
  const state = [coin, far, fish].every((c) => !c.taken && !c.pulled);
  assert.ok(state && !gate.passed && !boost.used && !ramp.used && !spring.used, '重开后所有状态应清空');
  console.log('机关：加速带、旗门、弹跳垫、跳台、拾取、磁铁吸附与重开归位。');
}

// -------------------------------------------------------------
// 飞翼滑翔、雪橇部件、里程碑拱门、身边的实体窗口
// -------------------------------------------------------------
function checkGear() {
  // 同一个跳台、同样的初速：装了飞翼滞空更久
  const flight = (glide, airDragMul) => {
    const run = fixture([[300, 0.1]], {
      ramps: [{ s: 40, d: 0, w: 5, len: 9, used: false }],
      stats: { ...stock, glide, airDragMul },
    });
    launch(run, 1, 0, 12, 0);
    const events = [];
    while (run.t < 12 && !events.some((e) => e.type === 'land')) stepRun(run, { steer: 0 }, DT, events);
    assert.ok(events.some((e) => e.type === 'jump'), '冲过跳台应腾空');
    return events.find((e) => e.type === 'land').time;
  };
  const plain = flight(0, 1);
  const winged = flight(0.34, 0.8);
  assert.ok(winged > plain * 1.15, `装了飞翼应当飞得更久：${winged.toFixed(2)} vs ${plain.toFixed(2)}`);

  // 部件随雪橇等级解锁；每跨过一个门槛，手感参数都应当变好
  let previous = getStats({ sling: 0, ski: 0, handling: 0 });
  assert.equal(previous.gear.size, 1, '0 级只有原型雪橇');
  let lastMin = -1;
  for (const gear of SLED_GEAR) {
    assert.ok(gear.min > lastMin, '部件解锁等级应严格递增');
    lastMin = gear.min;
    if (!gear.min) continue;
    const stats = getStats({ sling: gear.min, ski: gear.min, handling: gear.min });
    assert.ok(stats.gear.has(gear.id), `${gear.min} 级应解锁${gear.name}`);
    assert.ok(!getStats({ sling: 0, ski: gear.min - 1, handling: 0 }).gear.has(gear.id), `${gear.min - 1} 级不应有${gear.name}`);
    // 每跨过一个门槛：摩擦更低、弹射更快，缓坡上的巡航极速更高（阻力系数按“参考坡度极速”标定，本身不要求单调）
    const cruise = (st) => (st.vCap * st.vCap * (0.12 - st.mu)) / (PHYS.refSlope - st.mu);
    assert.ok(stats.mu <= previous.mu && stats.launchMax >= previous.launchMax && cruise(stats) > cruise(previous), '升级只会让雪橇更快更滑');
    previous = stats;
  }
  assert.equal(sledGear(100).ids.size, SLED_GEAR.length);
  assert.equal(sledGear(100).next, null, '满级没有下一个部件');

  // 里程碑处必然有拱门
  const mountain = createMountain('snow');
  mountain.extend(16000);
  for (const m of MILESTONES) assert.ok(mountain.markers.find((x) => x.s === m.at && x.big), `${m.at} 米里程碑处应有一道拱门`);

  // 身边的实体窗口：滑得越远，窗口里的金币始终是身边的那些
  const track = buildTrackData(mountain);
  const result = simulateRun(mountain, track, { sling: 100, ski: 100, handling: 100 });
  assert.equal(result.reason, 'stop');
  assert.ok(result.dist > 4000, `满级应至少滑 4000 米：${result.dist}`);
  assert.ok(result.coins > 150, `沿金币线开应吃到大量金币：${result.coins}`);
  console.log(`飞翼滞空 ${plain.toFixed(2)} → ${winged.toFixed(2)} 秒；${SLED_GEAR.length} 个部件逐级解锁；满级实测 ${result.dist} 米 / ${result.time.toFixed(0)} 秒 / 金币 ${result.coins}。`);
}

checkTrack();
checkMountain();
checkSteeringOnly();
checkPhysics();
checkSurfaces();
checkTrail();
checkPickupsAndPads();
checkGear();
console.log('赛道扩展、路段类型、U 形弯、并排接缝、远山落点、纯转向输入、真实物理、路面材质、雪橇滑痕、机关、飞翼滑翔、部件与里程碑检查通过。');
