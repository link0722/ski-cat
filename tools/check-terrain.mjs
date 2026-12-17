// 运行 node tools/check-terrain.mjs。检查无限雪山的采样、按需扩展与纯转向物理，不依赖渲染器。
import assert from 'node:assert/strict';
import { PHYS, MILESTONES, SLED_GEAR, sledGear, getStats } from '../js/core/config.js';
import { createMountain, resetMountain, climbHeightAt } from '../js/core/levels.js';
import { createRun, launch, stepRun, useMagnet } from '../js/core/physics.js';
import { buildTrackData } from '../js/core/trackdata.js';
import { simulateRun } from './lib/endless.mjs';

/** 物理步长：和游戏一致 */
const DT = 1 / 120;
const stock = getStats({ sling: 0, ski: 0, handling: 0 });
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg}：${a} ≠ ${b}`);

/**
 * 平直试验道：shape 按 [长度, 坡度, 是否坡顶] 给出；其余是路上可以摆的东西
 * @param {Array<[number, number, boolean?]>} shape
 * @param {{stats?:object, ramps?:object[], boosts?:object[], springs?:object[], gates?:object[], coins?:object[], fish?:object[]}} o
 */
function fixture(shape, o = {}) {
  const pieces = shape.map(([len, slope, hop]) => ({ len, slope, width: 32, turn: 0, wave: null, hop: !!hop }));
  const mountain = {
    s: pieces.reduce((sum, p) => sum + p.len, 0), pieces, halves: [], ramps: [], coins: [], fish: [], obstacles: [],
    gates: [], boosts: [], springs: [], markers: [], zones: [], extend() {}, ...o,
  };
  void mountain.extend();
  return createRun(buildTrackData(mountain), o.stats || stock, {});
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

  const check = (t1, t2, n) => {
    for (const key of ['cx', 'cz', 'cy', 'hd', 'wd', 'sl', 'curvH']) {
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
    for (const value of [once.heightAt(s), once.slopeAt(s), once.widthAt(s), once.headingAt(s), once.bankAt(s, 2.3), once.surfaceSlopeAt(s, -1.7), once.groundAt(s, 1)]) {
      assert.ok(Number.isFinite(value), `s=${s.toFixed(2)} 的采样出现 NaN`);
    }
    once.toWorld(s, -3, 0.4, out);
    assert.ok(Number.isFinite(out.x + out.y + out.z), 'toWorld 出现 NaN');
    assert.ok(once.widthAt(s) >= 26 && once.widthAt(s) <= 38, `雪道宽度超出设计范围：${once.widthAt(s)}`);
  }
  // 整座山一路向下：坡度逐渐变缓，但每一段都仍然是净下坡
  assert.ok(once.heightAt(3000) < once.heightAt(0) - 100 && once.heightAt(1000) < once.heightAt(300) - 15, '整座山应当一路向下');
  for (const section of mountain.sections) {
    assert.ok(once.heightAt(section.s0) >= once.heightAt(section.s1), `${section.type} 段 ${section.s0}~${section.s1} 净上坡`);
  }
  let last = 0;
  for (const c of mountain.climbs) {
    assert.ok(c.s >= last, '反坡必须按里程递增');
    assert.ok(c.top > c.s && c.h > 0 && c.h <= climbHeightAt(c.s) * 1.031, '反坡高度与高度表不符');
    last = c.s;
  }
  console.log(`赛道采样：分步扩展 = 一次生成（${n} 个采样点），高度 ${once.heightAt(0).toFixed(0)} → ${once.heightAt(3000).toFixed(0)} 米，${mountain.sections.length} 段 / ${mountain.climbs.length} 道反坡。`);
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

  // 摩擦：同样的坡，木盆比好盆先停；初速越大滑得越远
  const flat = [[600, 0.02]];
  const wood = fixture(flat);
  const slick = fixture(flat, { stats: getStats({ sling: 0, ski: 100, handling: 0 }) });
  launch(wood, 1, 0, 12, 0);
  launch(slick, 1, 0, 12, 0);
  roll(wood, { steer: 0 }, { maxTime: 120 });
  roll(slick, { steer: 0 }, { maxTime: 120 });
  assert.ok(slick.maxS > wood.maxS * 1.5, `满级滑盆应比木盆远得多：${slick.maxS.toFixed(0)} vs ${wood.maxS.toFixed(0)}`);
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
  console.log(`物理：俯冲能量守恒（偏差 < 3%）、木盆 ${wood.maxS.toFixed(0)} 米 / 满级盆 ${slick.maxS.toFixed(0)} 米、反坡停在 ${hill.s.toFixed(0)} 米处。`);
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
// 飞翼滑翔、滑盆部件、里程碑拱门、身边的实体窗口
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

  // 部件随滑盆等级解锁；每跨过一个门槛，手感参数都应当变好
  let previous = getStats({ sling: 0, ski: 0, handling: 0 });
  assert.equal(previous.gear.size, 1, '0 级只有原型滑盆');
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
    assert.ok(stats.mu <= previous.mu && stats.launchMax >= previous.launchMax && cruise(stats) > cruise(previous), '升级只会让滑盆更快更滑');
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
  assert.ok(result.dist > 3000, `满级应至少滑 3000 米：${result.dist}`);
  assert.ok(result.coins > 150, `沿金币线开应吃到大量金币：${result.coins}`);
  console.log(`飞翼滞空 ${plain.toFixed(2)} → ${winged.toFixed(2)} 秒；${SLED_GEAR.length} 个部件逐级解锁；满级实测 ${result.dist} 米 / ${result.time.toFixed(0)} 秒 / 金币 ${result.coins}。`);
}

checkTrack();
checkSteeringOnly();
checkPhysics();
checkPickupsAndPads();
checkGear();
console.log('赛道扩展、纯转向输入、重力/摩擦/惯性、反坡停车、加速带、旗门、弹跳垫、跳台、拾取与重开、飞翼滑翔、部件与里程碑检查通过。');
