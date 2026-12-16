// =============================================================
// storage.js —— 存档读写
// 所有进度都在一个对象里，读写都走这里，方便以后改结构。
// 存到哪里（浏览器 localStorage、小游戏同步存储）由平台层决定，这里不关心。
// =============================================================
import { STARTER, UPGRADES, UPGRADE_KEYS, ITEM_KEYS } from './config.js';
import { platform } from '../platform/index.js';

const SAVE_KEY = 'skicat.save.v1'; // 存档的存储位置。名字带 v1 但不要改：改了老玩家就找不到自己的进度了
/** 存档结构的版本号：v4 将 1~1000 关核心升级扩展为 100 级、收入扩展为 40 级 */
const SAVE_VERSION = 4;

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
    stars: {}, // { 关卡号: 最高星数 }
    unlocked: 1, // 已解锁的最大关卡号
    current: 1, // 当前选中的关卡
    sound: true, // 音效开关
    bgm: true, // 背景音乐开关
    jumpBtn: true, // 独立跳跃键（默认开启，短按起跳 / 长按空中空翻）
    jumpSide: 'left', // 独立跳跃键位置：'left'（默认左侧）| 'right'（右侧）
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
  const s = { ...d, ...raw };
  // 无版本号的早期存档也使用旧的十级制；必须先读原版本，再写新版本。
  const version = Number(raw.version) || 1;
  s.version = Math.max(version, SAVE_VERSION);
  s.upgrades = { ...d.upgrades, ...(raw.upgrades || {}) };
  s.items = { ...d.items, ...(raw.items || {}) };
  s.carry = { ...d.carry, ...(raw.carry || {}) };
  s.owned = { ...d.owned, ...(raw.owned || {}) };
  if (!Array.isArray(s.owned.map) || !s.owned.map.length) s.owned.map = ['snow'];
  s.equipped = { ...d.equipped, ...(raw.equipped || {}) };
  if (!s.equipped.map) s.equipped.map = 'snow';
  s.stars = { ...(raw.stars || {}) };
  s.daily = { ...d.daily, ...(raw.daily || {}) };
  s.signin = { ...d.signin, ...(raw.signin || {}) };
  s.redeemed = Array.isArray(raw.redeemed) ? raw.redeemed : [];
  // 按旧版本号一次性等比换算升级等级（v1/v2 为 10 级制，v3 为 30/20 级制，v4 为 100/40 级制）。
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
  if (raw.jumpSide !== 'left' && raw.jumpSide !== 'right') {
    s.jumpSide = 'left';
    // 从旧版（尚无 jumpSide 字段）升级时启用新版默认左侧跳跃键；用户之后手动关闭会保留
    if (raw.jumpSide === undefined) s.jumpBtn = true;
  }
  s.jumpBtn = !!s.jumpBtn;
  s.infiniteDiamonds = !!s.infiniteDiamonds;
  s.infiniteItems = !!s.infiniteItems;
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

/** 统计累计获得的星星总数 */
export function totalStars() {
  return Object.values(save.stars).reduce((a, b) => a + b, 0);
}
