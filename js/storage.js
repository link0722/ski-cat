// =============================================================
// storage.js —— 存档读写（localStorage）
// 所有进度都在一个对象里，读写都走这里，方便以后改结构。
// =============================================================
import { STARTER, UPGRADE_KEYS, ITEM_KEYS } from './config.js';

const SAVE_KEY = 'skicat.save.v1';

/** 生成一份全新的默认存档 */
function defaultSave() {
  return {
    coins: STARTER.coins, // 金币
    upgrades: { sling: 0, ski: 0, handling: 0, income: 0 }, // 四项升级等级
    items: { ...STARTER.items }, // 道具库存数量
    carry: { rocket: true, shield: true, magnet: true }, // 下一局是否携带（有库存时才真正生效）
    owned: { cat: ['seal'], ski: ['wood'] }, // 已拥有的外观
    equipped: { cat: 'seal', ski: 'wood' }, // 当前装备的外观
    stars: {}, // { 关卡号: 最高星数 }
    unlocked: 1, // 已解锁的最大关卡号
    current: 1, // 当前选中的关卡
    sound: true, // 音效开关
    infinite: false, // 是否已用口令开启“无限金币”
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
  const s = { ...d, ...raw };
  s.upgrades = { ...d.upgrades, ...(raw.upgrades || {}) };
  s.items = { ...d.items, ...(raw.items || {}) };
  s.carry = { ...d.carry, ...(raw.carry || {}) };
  s.owned = { ...d.owned, ...(raw.owned || {}) };
  s.equipped = { ...d.equipped, ...(raw.equipped || {}) };
  s.stars = { ...(raw.stars || {}) };
  s.daily = { ...d.daily, ...(raw.daily || {}) };
  s.signin = { ...d.signin, ...(raw.signin || {}) };
  s.redeemed = Array.isArray(raw.redeemed) ? raw.redeemed : [];
  // 数值兜底，防止出现 NaN
  UPGRADE_KEYS.forEach((k) => (s.upgrades[k] = Math.max(0, s.upgrades[k] | 0)));
  ITEM_KEYS.forEach((k) => (s.items[k] = Math.max(0, s.items[k] | 0)));
  s.coins = Math.max(0, Math.floor(s.coins) || 0);
  return s;
}

/** 当前内存中的存档（全局唯一） */
export const save = load();

/** 从 localStorage 读取存档；读取失败就用默认存档 */
function load() {
  try {
    const txt = typeof localStorage !== 'undefined' ? localStorage.getItem(SAVE_KEY) : null;
    if (txt) return migrate(JSON.parse(txt));
  } catch (e) {
    console.warn('读取存档失败，使用新存档', e);
  }
  return defaultSave();
}

/** 把当前存档写回 localStorage */
export function persist() {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(SAVE_KEY, JSON.stringify(save));
  } catch (e) {
    console.warn('保存存档失败', e);
  }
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

/**
 * 发放奖励：{ coins, items: { rocket: 1, ... } }
 * @param {{coins?:number, items?:object}} r 奖励
 */
export function grantReward(r) {
  if (r.coins) addCoins(r.coins);
  for (const [k, n] of Object.entries(r.items || {})) save.items[k] = (save.items[k] || 0) + n;
}

/** 统计累计获得的星星总数 */
export function totalStars() {
  return Object.values(save.stars).reduce((a, b) => a + b, 0);
}
