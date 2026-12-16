// 运行 node tools/check-progression.mjs：直接使用实际关卡，所有读写仅发生在内存中。
import assert from 'node:assert/strict';
import {
  PER_CHAPTER, SLING, SLING_TIERS, STARTER, UPGRADES, UPGRADE_KEYS,
  getStats, recommendedLevel, runReward, slingTier, upgradeCost,
} from '../js/core/config.js';
import { getLevel, LEVEL_COUNT } from '../js/core/levels.js';
import { platform } from '../js/platform/index.js';

const coreKeys = ['sling', 'ski', 'handling'];
const zero = { sling: 0, ski: 0, handling: 0, income: 0 };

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
  /** 查询参数绕过模块缓存，重建全局 save。 */
  const reload = async () => (await import(`../js/core/storage.js?boot=${++boot}`)).save;
  try {
    const fresh = await reload();
    assert.equal(fresh.version, 4);
    assert.deepEqual(fresh.upgrades, zero);
    assert.equal(fresh.coins, STARTER.coins);
    for (const version of [undefined, 1, 2]) {
      const old = {
        version, coins: 739, current: 24, unlocked: 36, stars: { 1: 3 }, items: { magnet: 7 },
        upgrades: { sling: 2, ski: 10, handling: 4, income: 3 },
      };
      memory.set(key, JSON.stringify(old));
      writes = 0;
      const first = await reload();
      assert.equal(first.version, 4);
      assert.deepEqual(first.upgrades, { sling: 20, ski: 100, handling: 40, income: 12 });
      assert.equal(first.coins, old.coins);
      assert.equal(first.current, old.current);
      assert.equal(first.unlocked, old.unlocked);
      assert.equal(first.items.magnet, 7);
      assert.deepEqual(first.stars, old.stars);
      assert.deepEqual(JSON.parse(memory.get(key)), first);
      assert.deepEqual(await reload(), first);
      assert.equal(writes, 1, '迁移只应回写一次');
    }
    // v3（30/20 级制）平滑等比迁移到 v4（100/40 级制）
    memory.set(key, JSON.stringify({ version: 3, upgrades: { sling: 6, ski: 30, handling: 15, income: 10 } }));
    assert.deepEqual((await reload()).upgrades, { sling: 20, ski: 100, handling: 50, income: 20 });
    // v4 的低等级不能再次放大，异常值也要安全截断
    memory.set(key, JSON.stringify({ version: 4, upgrades: { sling: 1, income: 2 } }));
    assert.deepEqual((await reload()).upgrades, { ...zero, sling: 1, income: 2 });
    memory.set(key, JSON.stringify({ version: 2, upgrades: { sling: -2, ski: 50, income: 11 } }));
    assert.deepEqual((await reload()).upgrades, { ...zero, ski: 100, income: 40 });
  } finally {
    Object.assign(platform, { storageGet, storageSet });
  }
}

/** 逐级检查属性、上限、价格、外观门槛和每章的首尾推荐值。 */
function checkUpgrades() {
  for (const key of UPGRADE_KEYS) {
    const max = key === 'income' ? 40 : 100;
    assert.equal(UPGRADES[key].max, max);
    let previousCost = 0;
    for (let level = 0; level <= max; level++) {
      assert.equal(slingTier(level, max), SLING_TIERS[Math.floor(level * 5 / max)]);
      if (level === max) break;
      const cost = upgradeCost(key, level);
      assert.ok(cost > previousCost && cost % 5 === 0);
      previousCost = cost;
    }
  }
  let prev = getStats(zero);
  assert.equal(prev.launchMax, 16);
  assert.equal(prev.vCap, 24);
  assert.equal(prev.coinMul, 1);
  for (let level = 1; level <= 100; level++) {
    const stats = getStats({ sling: level, ski: level, handling: level, income: level });
    for (const field of ['launchMax', 'vCap', 'maxAngle', 'turnRate', 'grip', 'iceGrip']) {
      assert.ok(stats[field] > prev[field], `${field} 在 ${level} 级未提升`);
    }
    assert.ok(stats.mu > 0 && stats.mu < prev.mu && stats.dragK > 0 && stats.dragK < prev.dragK);
    assert.ok(stats.coinMul >= prev.coinMul && stats.coinMul <= 1.300001);
    prev = stats;
  }
  assert.equal(prev.launchMax, 40);
  assert.equal(prev.vCap, 48);
  assert.ok(Math.abs(prev.coinMul - 1.3) < 1e-6);
  assert.equal(recommendedLevel(1), 0);
  assert.equal(recommendedLevel(LEVEL_COUNT), 100);
}

/** 分开核对失败、通关、重玩、新星、完美落地及倍率上限，防止漏算或重复取整。 */
function checkRewards() {
  const run = { dist: 501, coinCount: 30, fishCount: 1, id: 8, newStars: 1 };
  assert.equal(runReward(run), 172);
  assert.equal(runReward({ ...run, perfectCount: 2 }), 202);
  const finish = { ...run, finished: true, perfectCount: 2 };
  assert.equal(runReward(finish), 285);
  assert.equal(runReward({ ...finish, newStars: 0 }), 265);
  assert.equal(runReward({ ...finish, coinMul: 1.0075 }), 287);
  assert.equal(runReward({ ...finish, coinMul: 9 }), 371);
}

/** 主线由 levels.js 的 rewards 从 26 米起每 5 米放一枚；同位置桥面金币不重复计入主线。 */
function stageBudget(id) {
  const level = getLevel(id);
  const positions = new Set(level.coins.map((coin) => coin.s));
  let main = 0;
  for (let pos = 26; pos < level.finishS; pos += 5) {
    if (positions.has(pos)) main++;
  }
  assert.ok(main > 0, `第 ${id} 关主线金币布局已变，请更新取样规则`);
  return { id, dist: Math.round(level.finishS - SLING.startS), main, all: level.coins.length };
}

/** 核心轮流补短板；均衡每轮追加一次收入，收入先行按区间买收入。 */
function nextPurchase(strategy, upgrades, id) {
  const lowest = Math.min(...coreKeys.map((key) => upgrades[key]));
  const band = Math.ceil(id / 25);
  const incomeTarget = strategy === '收入先行' ? band : strategy === '四项均衡' ? Math.floor(lowest * 0.4) : 0;
  if (upgrades.income < Math.min(incomeTarget, UPGRADES.income.max)) return 'income';
  return coreKeys.find((key) => upgrades[key] === lowest && lowest < UPGRADES[key].max);
}

/** 每关只通关一次，先检查开跑条件再结算，不借用本关奖励、签到、任务或道具。 */
function simulate(stages, strategy, profile) {
  const upgrades = { ...zero };
  const milestones = [];
  let coins = STARTER.coins;
  let maxAt = 0;
  for (const stage of stages) {
    const { id, dist } = stage;
    const lowest = Math.min(...coreKeys.map((key) => upgrades[key]));
    const context = `${profile.name} / ${strategy} / 第 ${id} 关`;
    assert.ok(lowest >= recommendedLevel(id), `${context} 开跑仅 ${lowest} 级，未达推荐 ${recommendedLevel(id)}`);
    if (id % 100 === 0) milestones.push(lowest);
    const earned = runReward({
      dist, id, finished: true, coinCount: Math.floor(stage[profile.pool] * profile.rate),
      fishCount: profile.fish, newStars: profile.fish, perfectCount: profile.perfect,
      coinMul: getStats(upgrades).coinMul,
    });
    assert.ok(Number.isInteger(earned) && earned > 0, context);
    coins += earned;
    while (true) {
      const key = nextPurchase(strategy, upgrades, id);
      if (!key) break;
      const price = upgradeCost(key, upgrades[key]);
      if (coins < price) break;
      coins -= price;
      upgrades[key]++;
    }
    if (!maxAt && coreKeys.every((key) => upgrades[key] === UPGRADES[key].max)) maxAt = id;
  }
  assert.equal(upgrades.income, strategy === '只升核心' ? 0 : UPGRADES.income.max);
  console.log(`${profile.name} ${strategy} | 每百关最低级 ${milestones.join('/')} | 核心满级关 ${maxAt} | 余额 ${coins}`);
}

await checkMigration();
checkUpgrades();
checkRewards();
console.log('存档迁移、升级属性、品阶、单局奖励通过');

// 实测主线下限不依赖鱼干、完美落地或额外路线；全图高收集率用于检查收入上界。
const stages = Array.from({ length: LEVEL_COUNT }, (_, index) => stageBudget(index + 1));
const distances = stages.map((stage) => stage.dist);
console.log(`实际 ${LEVEL_COUNT} 关，滑行距离 ${Math.min(...distances)}～${Math.max(...distances)} 米`);
for (const profile of [
  { name: '主线30%', pool: 'main', rate: 0.3, fish: 0, perfect: 0 },
  { name: '主线37.5%', pool: 'main', rate: 0.375, fish: 1, perfect: 1 },
  { name: '全图45%', pool: 'all', rate: 0.45, fish: 1, perfect: 1 },
]) {
  for (const strategy of ['只升核心', '四项均衡', '收入先行']) simulate(stages, strategy, profile);
}
