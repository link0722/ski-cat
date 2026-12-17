// =============================================================
// storage.js —— 存档读写
// 所有进度都在一个对象里，读写都走这里，方便以后改结构。
// 存到哪里（浏览器 localStorage、小游戏同步存储）由平台层决定，这里不关心。
// =============================================================
import { STARTER, UPGRADES, UPGRADE_KEYS, ITEM_KEYS } from './config.js';
import { platform } from '../platform/index.js';

const SAVE_KEY = 'skicat.save.v1'; // 存档的存储位置。名字带 v1 但不要改：改了老玩家就找不到自己的进度了
/** 存档结构的版本号：v5 取消关卡制，改为无限雪山 —— 新增最远纪录、累计里程与里程碑 */
const SAVE_VERSION = 5;

/** 生成一份全新的默认存档 */
function defaultSave() {
  return {
    version: SAVE_VERSION, // 存档结构版本
    coins: STARTER.coins, // 金币
    diamonds: STARTER.diamonds, // 钻石（用于购买高级雪场地图等）
    upgrades: { sling: 0, ski: 0, handling: 0, income: 0 }, // 四项升级等级
    items: { ...STARTER.items }, // 道具库存数量
    carry: { rocket: true, shield: true, magnet: true }, // 下一局是否携带（有库存时才真正生效）
    owned: { cat: ['seal'], ski: ['wood'], map: ['snow'] }, // 已拥有的外观与地图
    equipped: { cat: 'seal', ski: 'wood', map: 'snow' }, // 当前装备的外观与地图
    best: 0, // 单局最远距离（米，不含起点）
    totalDist: 0, // 累计滑行里程（米）
    runs: 0, // 出发过的局数
    topSpeed: 0, // 历史最高速度（米/秒）
    longestAir: 0, // 单局最长腾空时长（秒）
    milestones: [], // 已经领过奖励的里程碑距离
    sound: true, // 音效开关
    bgm: true, // 背景音乐开关
    infinite: false, // 是否已用口令开启“无限金币”
    infiniteDiamonds: false, // 是否已开启“无限钻石”
    infiniteItems: false, // 是否已开启“无限道具”
    redeemed: [], // 已经兑换过的口令
    daily: { date: '', tasks: [] }, // 每日任务：日期 + 当天的 3 个任务进度
    signin: { last: '', count: 0 }, // 每日签到：上次签到日期 + 累计签到天数（7 天一轮）
  };
}

/**
 * 把读出来的旧存档和默认值合并，防止版本升级后缺字段
 * @param {object} raw 从 localStorage 解析出的对象
 */
function migrate(raw) {
  const d = defaultSave();
  // 关卡制的字段（关卡星级 / 已解锁关数 / 跳跃键设置）在 v5 里不再使用，先摘出来再合并
  const { stars: rawStars, unlocked, current, jumpBtn, jumpSide, ...rest } = raw || {};
  const s = { ...d, ...rest };
  // 无版本号的早期存档也使用旧的十级制；必须先读原版本，再写新版本。
  const version = Number(raw.version) || 1;
  s.version = Math.max(version, SAVE_VERSION);
  s.upgrades = { ...d.upgrades, ...(raw.upgrades || {}) };
  s.items = { ...d.items, ...(raw.items || {}) };
  s.carry = { ...d.carry, ...(raw.carry || {}) };
  s.owned = { ...d.owned, ...(raw.owned || {}) };
  if (!Array.isArray(s.owned.map) || !s.owned.map.length) s.owned.map = ['snow'];
  if (!Array.isArray(s.owned.cat) || !s.owned.cat.length) s.owned.cat = ['seal'];
  if (!Array.isArray(s.owned.ski) || !s.owned.ski.length) s.owned.ski = ['wood'];
  s.equipped = { ...d.equipped, ...(raw.equipped || {}) };
  if (!s.equipped.map) s.equipped.map = 'snow';
  // 老版本的星星不再增长，但保留下来：靠星星解锁的外观，老玩家凭原有星数依然可以领取。
  // 第一次迁移时从 stars 折算成 legacyStars（之后 stars 就不再写入），再读时沿用已存的 legacyStars。
  const stars = rawStars && typeof rawStars === 'object' ? Object.values(rawStars).reduce((sum, n) => sum + (Number(n) || 0), 0) : 0;
  s.legacyStars = Math.max(0, Math.floor(Number(raw.legacyStars) || 0), stars);
  s.daily = { ...d.daily, ...(raw.daily || {}) };
  s.signin = { ...d.signin, ...(raw.signin || {}) };
  s.redeemed = Array.isArray(raw.redeemed) ? raw.redeemed : [];
  // 按旧版本号一次性等比换算升级等级（v1/v2 为 10 级制，v3 为 30/20 级制，v4 起为 100/40 级制）。
  for (const key of UPGRADE_KEYS) {
    const level = Math.max(0, Math.floor(s.upgrades[key]) || 0);
    let scaled = level;
    if (version < 3) scaled = Math.round(level * (key === 'income' ? 4 : 10));
    else if (version === 3) scaled = Math.round(level * (key === 'income' ? 2 : 100 / 30));
    s.upgrades[key] = Math.min(UPGRADES[key].max, scaled);
  }
  ITEM_KEYS.forEach((k) => (s.items[k] = Math.max(0, s.items[k] | 0)));
  s.coins = Math.max(0, Math.floor(s.coins) || 0);
  s.diamonds = Math.max(0, Math.floor(s.diamonds ?? STARTER.diamonds) || 0);
  if (typeof s.bgm !== 'boolean') s.bgm = true;
  if (typeof s.sound !== 'boolean') s.sound = true;
  s.infinite = !!s.infinite;
  s.infiniteDiamonds = !!s.infiniteDiamonds;
  s.infiniteItems = !!s.infiniteItems;
  s.best = Math.max(0, Math.floor(s.best) || 0);
  s.totalDist = Math.max(0, Math.floor(s.totalDist) || 0);
  s.runs = Math.max(0, Math.floor(s.runs) || 0);
  s.topSpeed = Math.max(0, Number(s.topSpeed) || 0);
  s.longestAir = Math.max(0, Number(s.longestAir) || 0);
  s.milestones = Array.isArray(s.milestones) ? s.milestones.map(Number).filter(Number.isFinite) : [];
  return s;
}

/** 当前内存中的存档（全局唯一） */
export const save = load();

/** 从本地存储读取存档；读取失败就用默认存档 */
function load() {
  try {
    const txt = platform.storageGet(SAVE_KEY);
    if (txt) {
      const raw = JSON.parse(txt);
      const data = migrate(raw);
      // 在同一次写入中保存版本和等级，不等玩家下次消费或结算。
      if (raw.version !== data.version) writeSave(data);
      return data;
    }
  } catch (e) {
    console.warn('读取存档失败，使用新存档', e);
  }
  return defaultSave();
}

/** 初次加载迁移时全局 save 尚未初始化，直接写入传入的存档，写失败也保留内存进度。 */
function writeSave(data) {
  try {
    platform.storageSet(SAVE_KEY, JSON.stringify(data));
  } catch (e) {
    console.warn('保存存档失败', e);
  }
}

/** 把当前存档写回本地存储 */
export function persist() {
  writeSave(save);
}

/** 清空进度，恢复成新存档 */
export function resetSave() {
  const d = defaultSave();
  Object.keys(save).forEach((k) => delete save[k]);
  Object.assign(save, d);
  persist();
}

// -------------------------------------------------------------
// 金币读写统一走下面几个函数，这样“无限金币”只需要在这里处理
// -------------------------------------------------------------

/**
 * 是否买得起
 * @param {number} price 价格
 */
export function canAfford(price) {
  return save.infinite || save.coins >= price;
}

/**
 * 花钱：买得起就扣钱并返回 true，否则返回 false（无限金币时不扣）
 * @param {number} price 价格
 */
export function spend(price) {
  if (!canAfford(price)) return false;
  if (!save.infinite) save.coins -= price;
  return true;
}

/**
 * 加金币
 * @param {number} n 数量
 */
export function addCoins(n) {
  save.coins += Math.max(0, Math.round(n));
}

/** 界面上显示的金币文字（无限金币显示 ∞） */
export function coinText() {
  return save.infinite ? '∞' : String(save.coins);
}

/** 钻石读写（支持无限钻石口令） */
export function canAffordDiamond(price) {
  return save.infiniteDiamonds || save.diamonds >= price;
}

export function spendDiamond(price) {
  if (!canAffordDiamond(price)) return false;
  if (!save.infiniteDiamonds) save.diamonds -= price;
  return true;
}

export function addDiamonds(n) {
  save.diamonds += Math.max(0, Math.round(n));
}

export function diamondText() {
  return save.infiniteDiamonds ? '∞' : String(save.diamonds);
}

/** 道具库存读写（支持无限道具口令） */
export function hasItem(k) {
  return save.infiniteItems || (save.items[k] || 0) > 0;
}

export function consumeItem(k) {
  if (!hasItem(k)) return false;
  if (!save.infiniteItems) save.items[k]--;
  return true;
}

export function itemCountText(k) {
  return save.infiniteItems ? '∞' : String(save.items[k] || 0);
}

/**
 * 发放奖励：{ coins, diamonds, items: { rocket: 1, ... } }
 * @param {{coins?:number, diamonds?:number, items?:object}} r 奖励
 */
export function grantReward(r) {
  if (r.coins) addCoins(r.coins);
  if (r.diamonds) addDiamonds(r.diamonds);
  for (const [k, n] of Object.entries(r.items || {})) save.items[k] = (save.items[k] || 0) + n;
}

/**
 * 外观是否满足“里程解锁”：单局滑到 needDist 米，或者老存档里攒够 legacyStars 颗星
 * @param {{needDist?:number, legacyStars?:number}} skin
 */
export function distanceUnlocked(skin) {
  if (!skin.needDist) return true;
  return save.best >= skin.needDist || save.legacyStars >= (skin.legacyStars ?? Infinity);
}

/** 把最远纪录写回存档（只在刷新时才写）；返回这一局是不是新纪录 */
export function recordRun(dist, topSpeed, longestAir) {
  save.runs++;
  save.totalDist += Math.max(0, Math.round(dist));
  save.topSpeed = Math.max(save.topSpeed, topSpeed || 0);
  save.longestAir = Math.max(save.longestAir, longestAir || 0);
  if (dist <= save.best) return false;
  save.best = dist;
  return true;
}
