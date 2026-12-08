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

/** 统计累计获得的星星总数 */
export function totalStars() {
  return Object.values(save.stars).reduce((a, b) => a + b, 0);
}
