// 运行 node tools/check-progression.mjs：存档迁移、升级曲线、奖励公式与经济节奏，所有读写仅发生在内存中。
// 经济模拟直接调用游戏同款的物理与山体：每一局都真的从头滑到停不动为止。
import assert from 'node:assert/strict';
import {
  SLING_TIERS, STARTER, UPGRADES, UPGRADE_KEYS, MILESTONES, SLED_GEAR,
  PHYS, getStats, runReward, slingTier, sledGear, upgradeCost,
} from '../js/core/config.js';
import { TARGET_START } from '../js/core/levels.js';
import { platform } from '../js/platform/index.js';
import { makeTrack, simulateRun } from './lib/endless.mjs';

const coreKeys = ['sling', 'ski', 'handling'];
const zero = { sling: 0, ski: 0, handling: 0, income: 0 };
/** 缓坡上的巡航极速：摩擦越低、极速越高，它在任何坡度上都只会随升级变大（阻力系数本身不要求单调） */
const cruise = (st) => (st.vCap * st.vCap * (0.12 - st.mu)) / (PHYS.refSlope - st.mu);

/** 每次用独立模块实例模拟冷启动，走生产代码的读取、迁移和回写流程。 */
async function checkMigration() {
  const key = 'skicat.save.v1';
  const memory = new Map();
  const { storageGet, storageSet } = platform;
  let writes = 0;
  let boot = 0;
  // 不接触浏览器或小游戏的真实存档。
  platform.storageGet = (name) => memory.get(name);
  platform.storageSet = (name, value) => {
    writes++;
    memory.set(name, value);
  };
  /** 查询参数绕过模块缓存，得到一份全新的 storage 模块（它会在导入时读一次档）。 */
  const reload = async () => await import(`../js/core/storage.js?boot=${++boot}`);
  let mod;
  const save = () => mod.save;
  try {
    mod = await reload();
    const fresh = save();
    assert.equal(fresh.version, 5);
    assert.deepEqual(fresh.upgrades, zero);
    assert.equal(fresh.coins, STARTER.coins);
    assert.equal(fresh.best, 0);
    assert.equal(fresh.runs, 0);
    assert.equal(fresh.totalDist, 0);
    assert.deepEqual(fresh.milestones, []);
    for (const legacy of ['stars', 'unlocked', 'current', 'jumpBtn', 'jumpSide']) assert.equal(legacy in fresh, false, `新存档不应再有 ${legacy}`);
    for (const version of [undefined, 1, 2]) {
      const old = {
        version, coins: 739, current: 24, unlocked: 36, stars: { 1: 3, 7: 2 }, jumpBtn: false, jumpSide: 'right', items: { magnet: 7 },
        upgrades: { sling: 2, ski: 10, handling: 4, income: 3 },
      };
      memory.set(key, JSON.stringify(old));
      writes = 0;
      mod = await reload();
      const first = save();
      assert.equal(first.version, 5);
      // 升级等级照旧等比换算；关卡制的字段整体退役，星星折成 legacyStars 留作外观解锁的凭据
      assert.deepEqual(first.upgrades, { sling: 20, ski: 100, handling: 40, income: 12 });
      assert.equal(first.coins, old.coins);
      assert.equal(first.items.magnet, 7);
      assert.equal(first.legacyStars, 5);
      assert.equal(first.best, 0);
      for (const legacy of ['stars', 'unlocked', 'current', 'jumpBtn', 'jumpSide']) assert.equal(legacy in first, false, `${legacy} 应被移除`);
      assert.deepEqual(JSON.parse(memory.get(key)), first);
      mod = await reload();
      assert.deepEqual(save(), first);
      assert.equal(writes, 1, '迁移只应回写一次');
    }
    // v3（30/20 级制）平滑等比迁移到 100/40 级制
    memory.set(key, JSON.stringify({ version: 3, upgrades: { sling: 6, ski: 30, handling: 15, income: 10 } }));
    mod = await reload();
    assert.deepEqual(save().upgrades, { sling: 20, ski: 100, handling: 50, income: 20 });
    // v4 的低等级不能再次放大，异常值也要安全截断
    memory.set(key, JSON.stringify({ version: 4, upgrades: { sling: 1, income: 2 } }));
    mod = await reload();
    assert.deepEqual(save().upgrades, { ...zero, sling: 1, income: 2 });
    memory.set(key, JSON.stringify({ version: 2, upgrades: { sling: -2, ski: 50, income: 11 } }));
    mod = await reload();
    assert.deepEqual(save().upgrades, { ...zero, ski: 100, income: 40 });
    // 纪录相关字段：非法值兜底
    memory.set(key, JSON.stringify({ version: 5, best: -3, totalDist: 'x', runs: 2.7, milestones: [300, 'bad'] }));
    mod = await reload();
    const fixed = save();
    const { recordRun, distanceUnlocked } = mod;
    assert.equal(fixed.best, 0);
    assert.equal(fixed.totalDist, 0);
    assert.equal(fixed.runs, 2);
    assert.deepEqual(fixed.milestones, [300]);
    // 一局入账：只有刷新纪录才返回 true，累计量每次都涨
    assert.equal(recordRun(420, 30, 1.4), true);
    assert.equal(fixed.best, 420);
    assert.equal(recordRun(380, 22, 0.4), false);
    assert.equal(fixed.best, 420);
    assert.equal(fixed.runs, 4);
    assert.equal(fixed.totalDist, 800);
    assert.equal(fixed.topSpeed, 30);
    assert.equal(fixed.longestAir, 1.4);
    mod.persist();
    assert.deepEqual((await import(`../js/core/storage.js?boot=${++boot}`)).save, fixed, '回写后再读应原样还原');
    // 里程解锁：最远 420 米的玩家能领 300 米款，领不到 1000 米款；有老星星的存档也能领
    assert.equal(distanceUnlocked({ needDist: 300 }), true);
    assert.equal(distanceUnlocked({ needDist: 1000 }), false);
    assert.equal(distanceUnlocked({}), true);
    // 老存档里攒过 60 颗星的，凭星星照样能领 1000 米解锁款
    fixed.legacyStars = 60;
    assert.equal(distanceUnlocked({ needDist: 1000, legacyStars: 60 }), true);
  } finally {
    Object.assign(platform, { storageGet, storageSet });
  }
}

/** 逐级检查属性、上限、价格、外观门槛和部件解锁。 */
function checkUpgrades() {
  for (const key of UPGRADE_KEYS) {
    const max = key === 'income' ? 40 : 100;
    assert.equal(UPGRADES[key].max, max);
    let previousCost = 0;
    for (let level = 0; level <= max; level++) {
      assert.equal(slingTier(level, max), SLING_TIERS[Math.floor((level * 5) / max)]);
      if (level === max) break;
      const cost = upgradeCost(key, level);
      assert.ok(cost > previousCost && cost % 5 === 0);
      previousCost = cost;
    }
  }
  let prev = getStats(zero);
  assert.equal(prev.launchMax, 17);
  assert.equal(prev.vCap, 26);
  assert.equal(prev.mu, 0.085);
  assert.equal(prev.coinMul, 1);
  assert.equal(prev.gear.size, 1);
  let lastMin = 0;
  for (const gear of SLED_GEAR) {
    assert.ok(gear.min >= lastMin && gear.min <= 100 && gear.name && gear.perk, '部件按等级依次解锁');
    lastMin = gear.min;
    const st = getStats({ sling: gear.min, ski: gear.min, handling: gear.min });
    assert.ok(st.gear.has(gear.id), `${gear.min} 级应解锁${gear.name}`);
  }
  for (let level = 1; level <= 100; level++) {
    const stats = getStats({ sling: level, ski: level, handling: level, income: level });
    for (const field of ['launchMax', 'vCap', 'maxAngle', 'turnRate', 'grip', 'iceGrip']) {
      assert.ok(stats[field] > prev[field], `${field} 在 ${level} 级未提升`);
    }
    assert.ok(stats.mu > 0 && stats.mu < prev.mu && stats.dragK > 0 && cruise(stats) > cruise(prev));
    assert.ok(stats.coinMul >= prev.coinMul && stats.coinMul <= 1.300001);
    for (const id of prev.gear) assert.ok(stats.gear.has(id), '已解锁的部件不会丢');
    prev = stats;
  }
  assert.ok(Math.abs(prev.launchMax - 32 * 1.04) < 1e-9, '满级弹射 32 米/秒，再算上凤凰之翼的 4%');
  assert.equal(prev.vCap, 36);
  assert.ok(prev.mu < 0.02, '满级摩擦应低于 0.02');
  assert.ok(Math.abs(prev.coinMul - 1.3) < 1e-6);
  assert.equal(sledGear(100).next, null);
}

/** 分开核对里程、拾取、表现、纪录奖励与倍率上限，防止漏算或重复取整。 */
function checkRewards() {
  const run = { dist: 500, coinCount: 30, fishCount: 1, perfectCount: 2, gateCount: 3, maxCombo: 4, airTime: 2.5 };
  // 150 + 60 + 14 + 12 + 15 + 12 + 10 = 273
  assert.equal(runReward(run), 273);
  assert.equal(runReward({ ...run, record: true }), 313);
  assert.equal(runReward({ ...run, record: true, coinMul: 1.3 }), 407);
  assert.equal(runReward({ ...run, record: true, coinMul: 9 }), 407);
  assert.equal(runReward({ ...run, record: true, coinMul: 1.3, skillCoinMul: 1.08 }), 439);
  assert.equal(runReward({}), 0);
  let last = 0;
  for (const m of MILESTONES) {
    assert.ok(m.at > last && m.coins > 0);
    last = m.at;
  }
  // 第一个里程碑要够得着：0 级第一局就能领到（尝到甜头，150 米在固定赛道第一座雪谷的上坡上）；
  // 第二个刚好在 0 级够不着的地方（第一道坡顶后面，升几级才翻得过去）
  assert.ok(MILESTONES[0].at < TARGET_START - 40 && MILESTONES[1].at > TARGET_START && MILESTONES[1].at - TARGET_START < 150, '里程碑的前两档要一头在 0 级的脚下、一头在 0 级够不着的前方');
}

/**
 * 经济节奏：从新档出发，一直玩到四项全部升满。
 * 每局真的用物理模拟滑一遍（沿引导线的机器人），收入按游戏同款公式结算，然后买得起哪项升哪项。
 */
function economy() {
  const { mountain, track } = makeTrack('snow');
  let coins = STARTER.coins;
  const upg = { ...zero };
  let best = 0;
  let firstBuy = 0;
  let playTime = 0;
  const claimed = new Set();
  const reached = {};
  let runs = 0;
  while (runs < 600 && UPGRADE_KEYS.some((k) => upg[k] < UPGRADES[k].max)) {
    const stats = getStats(upg);
    const r = simulateRun(mountain, track, upg);
    assert.equal(r.reason, 'stop');
    const record = r.dist > best;
    if (record) best = r.dist;
    let earned = runReward({
      dist: r.dist, record, coinCount: r.coins, fishCount: r.fish, perfectCount: r.perfect, gateCount: r.gates,
      maxCombo: r.maxCombo, airTime: r.air, coinMul: stats.coinMul,
    });
    for (const m of MILESTONES) {
      if (r.dist >= m.at && !claimed.has(m.at)) {
        claimed.add(m.at);
        earned += m.coins;
      }
    }
    coins += earned;
    playTime += r.time;
    runs++;
    // 买得起就买，永远先买最便宜的一项
    for (;;) {
      const options = UPGRADE_KEYS.filter((k) => upg[k] < UPGRADES[k].max).sort((a, b) => upgradeCost(a, upg[a]) - upgradeCost(b, upg[b]));
      if (!options.length || coins < upgradeCost(options[0], upg[options[0]])) break;
      coins -= upgradeCost(options[0], upg[options[0]]);
      upg[options[0]]++;
      if (!firstBuy) firstBuy = runs;
    }
    for (const level of [10, 25, 50, 75, 100]) if (!reached[level] && coreKeys.every((k) => upg[k] >= level)) reached[level] = runs;
  }
  assert.ok(UPGRADE_KEYS.every((k) => upg[k] === UPGRADES[k].max), `${runs} 局后仍没升满`);
  assert.ok(firstBuy <= 3, `第 ${firstBuy} 局才买到第一次升级（应在 3 局以内）`);
  const total = runs;
  assert.ok(total >= 60 && total <= 400, `升满用了 ${total} 局，超出 60~400 局的设计区间`);
  for (const level of [10, 25, 50, 75, 100]) assert.ok(reached[level], `没有记录到三项都达到 ${level} 级的局数`);
  for (let i = 1; i < [10, 25, 50, 75, 100].length; i++) assert.ok(reached[[10, 25, 50, 75, 100][i]] >= reached[[10, 25, 50, 75, 100][i - 1]]);
  const hours = playTime / 3600;
  assert.ok(hours >= 1.5 && hours <= 12, `纯滑行时长 ${hours.toFixed(1)} 小时，超出 1.5~12 小时的设计区间`);
  console.log(`经济：新档 ${STARTER.coins} 金币出发，三项同级到达 10/25/50/75/100 级分别用了 ${[10, 25, 50, 75, 100].map((l) => reached[l]).join('/')} 局，全部升满共 ${total} 局（纯滑行约 ${hours.toFixed(1)} 小时）；最远一局 ${best} 米，里程碑 ${claimed.size}/${MILESTONES.length}。`);
}

await checkMigration();
checkUpgrades();
checkRewards();
console.log('存档迁移、升级属性、部件解锁、奖励公式通过');
economy();
