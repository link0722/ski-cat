// =============================================================
// daily.js —— 每日任务 + 每日签到
// 每天（按手机本地日期）随机抽 3 个任务，完成后手动领取奖励；
// 签到 7 天一轮，每天可以签一次，奖励逐日递增。
// 所有进度都存在 save.daily / save.signin 里。
// =============================================================
import { DAILY_TASKS, SIGNIN_REWARDS, ITEMS } from './config.js';
import { save, persist, grantReward } from './storage.js';

/** 今天的日期字符串，例如 2026-12-08（用本地时间，跨过零点就是新的一天） */
export function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * 用日期字符串生成一个固定的随机数序列（同一天打开多少次，抽到的任务都一样）
 * @param {string} str 日期
 */
function dateRng(str) {
  let a = 0;
  for (const ch of str) a = (Math.imul(a, 31) + ch.charCodeAt(0)) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 确保今天的任务已生成；日期变了就重新抽 3 个 */
export function ensureDaily() {
  const day = today();
  if (save.daily.date === day && save.daily.tasks.length) return;
  const r = dateRng(day);
  const pool = DAILY_TASKS.slice();
  const tasks = [];
  while (tasks.length < 3 && pool.length) {
    const t = pool.splice(Math.floor(r() * pool.length), 1)[0];
    const goal = t.goals[Math.floor(r() * t.goals.length)];
    tasks.push({ key: t.key, goal, progress: 0, claimed: false });
  }
  save.daily = { date: day, tasks };
  persist();
}

/**
 * 累加某类任务的进度（在游戏各处调用，例如吃到金币、通关、用火箭）
 * @param {string} key 统计口径（见 config.DAILY_TASKS 的 key）
 * @param {number} n 增加量
 * @returns {boolean} 是否有任务刚好在这次达标（提示由调用方去弹，逻辑层不碰界面）
 */
export function track(key, n = 1) {
  if (!n) return false;
  ensureDaily();
  let changed = false;
  let done = false;
  for (const t of save.daily.tasks) {
    if (t.key !== key || t.claimed || t.progress >= t.goal) continue;
    t.progress = Math.min(t.goal, t.progress + n);
    changed = true;
    if (t.progress >= t.goal) done = true;
  }
  if (changed) persist();
  return done;
}

/**
 * 取任务的显示信息
 * @param {object} t 存档里的任务
 */
export function taskInfo(t) {
  const def = DAILY_TASKS.find((x) => x.key === t.key);
  return {
    text: def.text.replace('{n}', t.goal),
    reward: def.reward,
    done: t.progress >= t.goal,
  };
}

/**
 * 领取第 i 个任务的奖励
 * @param {number} i 任务下标
 * @returns {object|null} 领到的奖励；不能领时返回 null
 */
export function claimTask(i) {
  ensureDaily();
  const t = save.daily.tasks[i];
  if (!t || t.claimed || t.progress < t.goal) return null;
  const { reward } = taskInfo(t);
  grantReward(reward);
  t.claimed = true;
  persist();
  return reward;
}

/** 今天还能不能签到 */
export function canSignin() {
  return save.signin.last !== today();
}

/** 本轮 7 天里，今天（或下一次）签到是第几天（0~6） */
export function signinDay() {
  return save.signin.count % SIGNIN_REWARDS.length;
}

/**
 * 签到并领取奖励
 * @returns {object|null} 奖励；今天已签过返回 null
 */
export function claimSignin() {
  if (!canSignin()) return null;
  const reward = SIGNIN_REWARDS[signinDay()];
  grantReward(reward);
  save.signin.count++;
  save.signin.last = today();
  persist();
  return reward;
}

/** 主页“每日”按钮是否需要显示红点（有可签到或可领取的奖励） */
export function hasClaimable() {
  ensureDaily();
  return canSignin() || save.daily.tasks.some((t) => !t.claimed && t.progress >= t.goal);
}

/**
 * 把奖励拆成一行要画的内容（金币、道具），具体怎么画由界面决定
 *   例：[{ t:'coin', size:13 }, { t:'text', s:'120' }, { t:'emoji', s:'🚀' }, { t:'text', s:'×1' }]
 * @param {{coins?:number, items?:object}} r 奖励
 * @param {object} o { size 字号, color 金币数字的颜色, gap 两项之间的间隔 }
 */
export function rewardParts(r, o = {}) {
  const size = o.size || 13;
  const color = o.color || '#1b4a80';
  const parts = [];
  if (r.coins) parts.push({ t: 'coin', size }, { t: 'text', s: String(r.coins), size, color });
  for (const [k, n] of Object.entries(r.items || {})) {
    parts.push({ t: 'gap', size: o.gap ?? 6 }, { t: 'emoji', s: ITEMS[k].icon, size: size + 1 }, { t: 'text', s: `×${n}`, size, color });
  }
  return parts;
}
