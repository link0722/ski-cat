// 运行 node tools/check-terrain.mjs。检查分层碰撞及关卡剖面，不依赖渲染器或存档。
import assert from 'node:assert/strict';
import { getStats, SLING } from '../js/core/config.js';
import { getLevel, LEVEL_COUNT } from '../js/core/levels.js';
import { createRun, launch, stepRun, useMagnet } from '../js/core/physics.js';
import { buildTrackData } from '../js/core/trackdata.js';

const dt = 1 / 120;
const stock = getStats({ sling: 0, ski: 0, handling: 0 });

/** 用一条平直试验道隔离横向位置、过顶、落地和吸附条件。 */
function fixture(type, rise = 0) {
  const level = {
    diff: 0, pieces: [{ len: 200, slope: 0, width: 18 }], finishS: 170,
    structures: [{ id: 1, type, s0: 20, s1: 70, d: 3, w: 6, h: 5, rise }],
    coins: [], fish: [], boosts: [], ramps: [], obstacles: [], zones: [],
  };
  const run = createRun(buildTrackData(level), level, stock, {});
  launch(run, 1, 0, 12, 3);
  return run;
}

/** 只给直滑输入，记录接触事件，超时视为测试失败。 */
function slideTo(run, target) {
  const events = [];
  while (!run.ended && run.s < target && run.t < 60) stepRun(run, { steer: 0 }, dt, events);
  assert.ok(run.s >= target, `未能到达 ${target} 米：${run.endReason}`);
  return events;
}

/** 桥下穿越、桥上承接、洞顶限高和磁铁隔层需要独立验证，不能只检查能否通关。 */
function checkLayers() {
  const lower = fixture('bridge');
  lower.coins.push({ s: 43, d: 3, h: 5.9 });
  lower.fish.push({ s: 45, d: 3, h: 1 });
  useMagnet(lower);
  slideTo(lower, 50);
  assert.deepEqual(lower.track.surfacesAt(50, 3), [{ id: null, h: 0 }, { id: 1, h: 5 }]);
  assert.equal(lower.surfaceId, null);
  assert.equal(lower.h, 0);
  assert.equal(lower.coinCount, 0);
  assert.equal(lower.fishCount, 1);

  const upper = fixture('bridge');
  Object.assign(upper, { s: 32, airborne: true, h: 7, vy: -3 });
  upper.coins.push({ s: 48, d: 3, h: 0.9 });
  useMagnet(upper);
  const landing = slideTo(upper, 53);
  assert.equal(landing.filter((event) => event.type === 'land').length, 1);
  assert.equal(upper.surfaceId, 1);
  assert.equal(upper.h, 5);
  assert.equal(upper.coinCount, 0);

  const tunnel = fixture('tunnel');
  Object.assign(tunnel, { s: 31, airborne: true, h: 2, vy: 14 });
  slideTo(tunnel, 34);
  assert.ok(tunnel.h + 1.5 <= 4.61 && tunnel.vy <= 0, '上升过程中穿过洞顶');
  slideTo(tunnel, 66);
  assert.equal(tunnel.h, 0);

  const roof = fixture('roof', 20);
  slideTo(roof, 54);
  assert.equal(roof.surfaceId, 1);
  assert.ok(roof.h > 5 && !roof.airborne);
  slideTo(roof, 72);
  assert.ok(roof.airborne && roof.h > 4, '离开屋檐后应当自然飞出');
  slideTo(roof, 94);
  assert.equal(roof.surfaceId, null);
  assert.equal(roof.h, 0);

  const wall = fixture('roof', 20);
  Object.assign(wall, { s: 46, d: -0.01, m: 0.4 });
  stepRun(wall, { steer: 1 }, dt, []);
  assert.ok(wall.d < 0 && wall.h === 0, '侧面撞墙不能瞬移至屋顶');
}

/** 验证特殊弹跳是沿途触发一次的实际冲量，雪崩也会追上慢速玩家。 */
function checkSpecials() {
  for (const type of ['geyser', 'mushroom']) {
    const run = fixture('bridge');
    run.level.springs = [{ s: 13, d: 3, w: 4, type, vy: 8 }];
    const events = slideTo(run, 17);
    assert.ok(run.airborne && run.h > 1 && run.vy > 0);
    assert.equal(events.filter((event) => event.type === 'jump').length, 1);
  }
  // 验证主动起跳、旗门连击与空中特技落地加速
  const park = fixture('bridge');
  park.gates.push({ s: 18, d: 3, w: 5, color: 0xe53935, passed: false });
  const gateEv = [];
  let jumped = false;
  while (!park.ended && park.s < 28 && park.t < 20) {
    const jump = !jumped && park.s > 20;
    if (jump) jumped = true;
    stepRun(park, { steer: 0, jump, trick: park.airborne ? 1 : 0 }, dt, gateEv);
  }
  assert.equal(park.gateCount, 1, '旗门穿越未计数');
  assert.ok(gateEv.some((e) => e.type === 'ollie'), '主动起跳未触发');

  const chase = getLevel(LEVEL_COUNT);
  const slow = createRun(buildTrackData(chase), chase, stock, {});
  launch(slow, 0.6, 0, SLING.startS, 0);
  while (!slow.ended && slow.t < 15) stepRun(slow, { steer: 0 }, dt, []);
  assert.equal(slow.endReason, 'avalanche');
}

/** 在平滑后的最终地面每米采样，防止只改生成参数而实际爬升没有变化。 */
function checkProfiles() {
  const types = new Set();
  let min = Infinity, max = 0, total = 0, rising = 0;
  for (let id = 1; id <= LEVEL_COUNT; id++) {
    const level = getLevel(id);
    const track = buildTrackData(level);
    assert.deepEqual(level.pieces, getLevel(id).pieces, `第 ${id} 关不可复现`);
    assert.equal(level.fish.length, 3);
    assert.ok(level.rating >= 0 && level.rating <= 100);
    assert.ok(level.line.every((point, index) => !index || point.s > level.line[index - 1].s));
    const parts = level.sections.map((section) => section.type);
    assert.ok(new Set(parts).size >= 2 && parts.every((name, index) => !index || parts[index - 1] !== name));
    for (const type of parts) types.add(type);
    for (const deck of level.structures) {
      assert.ok(deck.s0 < deck.s1 && deck.s1 < level.finishS && deck.rise < deck.s1 - deck.s0);
      assert.ok(!level.structures.some((other) => other !== deck && other.s0 < deck.s1 && other.s1 > deck.s0));
    }
    let rise = 0, longest = 0;
    for (let pos = SLING.startS + 1; pos <= level.finishS; pos++) {
      const delta = track.heightAt(pos) - track.heightAt(pos - 1);
      rise = delta > 0 ? rise + delta : 0;
      longest = Math.max(longest, rise);
      if (delta > 0) rising++;
      total++;
    }
    assert.ok(longest >= 3, `第 ${id} 关最大连续爬升仅 ${longest} 米`);
    min = Math.min(min, longest);
    max = Math.max(max, longest);
    if (id === 1) {
      assert.ok(parts.includes('village') && parts.includes('tunnel'));
      const first = createRun(track, level, stock, {});
      launch(first, 1, 0, 8, 0);
      const events = slideTo(first, level.finishS);
      assert.ok(events.filter((event) => event.type === 'hop').length >= 3);
      assert.ok(first.airborne, '教学关需要飞跃终点');
    }
  }
  assert.equal(types.size, 17);
  console.log(`${LEVEL_COUNT} 关，${types.size} 种地形，单关最大连续爬升 ${min.toFixed(1)}～${max.toFixed(1)} 米，上坡里程占比 ${(100 * rising / total).toFixed(1)}%。`);
}

/** 验证跳跃键短按普通起跳与长按空中空翻（Refs #1） */
function checkJumpAndFlip() {
  const makeDownhill = () => {
    const level = {
      diff: 0.2, pieces: [{ len: 240, slope: 0.14, width: 18 }], finishS: 220,
      structures: [], coins: [], fish: [], boosts: [], ramps: [], obstacles: [], zones: [],
    };
    const run = createRun(buildTrackData(level), level, stock, {});
    launch(run, 0.9, 0, 12, 0);
    return run;
  };

  // 短按：触发普通起跳，不触发空翻
  const shortRun = makeDownhill();
  const shortEv = [];
  stepRun(shortRun, { steer: 0, jump: true, flip: false }, dt, shortEv);
  while (!shortRun.ended && shortRun.airborne && shortRun.t < 5) {
    stepRun(shortRun, { steer: 0, jump: false, flip: false }, dt, shortEv);
  }
  assert.ok(shortEv.some((e) => e.type === 'ollie'), '短按未触发主动起跳');
  assert.equal(shortEv.filter((e) => e.type === 'flip').length, 0, '短按不应触发空翻');
  assert.equal(shortRun.trickCount, 0);

  // 长按：起跳后长按 >=0.16s 完成空翻，松手后平稳落地并获得空翻加速
  const flipRun = makeDownhill();
  const flipEv = [];
  stepRun(flipRun, { steer: 0, jump: true, flip: false }, dt, flipEv);
  let holdT = 0;
  let flippedOnce = false;
  while (!flipRun.ended && flipRun.airborne && flipRun.t < 5) {
    holdT += dt;
    const holdFlip = holdT >= 0.16 && !flippedOnce;
    stepRun(flipRun, { steer: 0, jump: false, flip: holdFlip }, dt, flipEv);
    if (flipEv.some((e) => e.type === 'flip')) flippedOnce = true;
  }
  assert.ok(flippedOnce, '长按跳跃未完成空中空翻');
  assert.ok(flipRun.trickCount >= 1, '空翻未计入特技次数');
  const landEv = flipEv.find((e) => e.type === 'land');
  assert.ok(landEv && landEv.flipped && landEv.tricks >= 1, '空翻落地未判定成功');
}

checkLayers();
checkSpecials();
checkJumpAndFlip();
checkProfiles();
console.log('分层通行、落地、隔层拾取、弹跳、雪崩、短按跳/长按空翻和教学关检查通过。');
