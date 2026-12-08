// =============================================================
// config.js —— 全部可调数值集中在这里
// 试玩后觉得太难/太简单，优先只改这个文件。
// 单位约定：距离=米(m)，速度=米/秒(m/s)，角度=弧度(rad)，时间=秒(s)
// =============================================================

/** 角度(度) 转 弧度 */
export const deg = (d) => (d * Math.PI) / 180;

/** 物理常量（与升级无关的部分） */
export const PHYS = {
  G: 9.8, // 重力加速度
  refSlope: 0.17, // 参考坡度：在这个坡度上，猫的极限速度 = vCap
  carveK: 0.55, // 侧身转弯时的额外减速系数（角度越大减速越多）
  airSteer: 0.3, // 空中转向能力（相对地面的比例）
  hitSlow: 0.45, // 撞到障碍后速度保留比例
  stumbleTime: 0.7, // 撞击后踉跄时长
  fenceSlow: 0.85, // 贴着护栏滑行时，每秒的速度保留比例
  stopSpeed: 0.35, // 低于这个速度持续 stopHold 秒，判定“停下来了”
  stopHold: 0.9,
  deepSnowMu: 0.3, // 深雪额外摩擦
  iceMuScale: 0.3, // 冰面摩擦倍率（越小越滑）
  iceTurnScale: 0.4, // 冰面转向能力倍率
  boostAdd: 8, // 加速带一次增加的速度
  boostCapScale: 1.35, // 加速带允许超过极限速度的倍率
  rampVyScale: 0.38, // 跳台：竖直起跳速度 = 速度 * 该系数 + rampVyBase
  rampVyBase: 1.5,
  rampHeight: 1.4, // 跳台最高点高度（起跳从这个高度开始）
  catRadius: 0.5, // 猫的碰撞半径
  coinRadius: 1.3, // 金币/鱼干拾取半径
  magnetRadius: 8, // 磁铁吸附半径
  finishBrake: 2.5, // 过终点后的刹车摩擦
};

/** 弹弓发射参数 */
export const SLING = {
  startS: 12, // 猫在起点的位置（沿赛道，弹弓两根桩也在这里；前面留出相机的位置）
  maxPullBack: 4, // 拉满时猫往后退的距离
  maxAim: deg(28), // 最大瞄准偏角
  minPower: 0.12, // 低于这个力度松手 = 取消发射
};

/** 道具效果 */
export const ITEM_FX = {
  rocketTime: 3, // 火箭持续时间
  rocketAccel: 16, // 火箭额外加速度
  rocketCapScale: 1.6, // 火箭期间允许的最高速度倍率
  magnetTime: 15, // 磁铁持续时间
};

/** 四项永久升级的定义 */
export const UPGRADES = {
  sling: { name: '弹弓', desc: '发射速度更快', max: 10, baseCost: 60, growth: 1.5 },
  ski: { name: '雪板', desc: '更滑、极速更高', max: 10, baseCost: 60, growth: 1.5 },
  handling: { name: '操控', desc: '转向更灵敏', max: 10, baseCost: 50, growth: 1.5 },
  income: { name: '收入', desc: '金币倍率提升', max: 10, baseCost: 100, growth: 1.55 },
};
export const UPGRADE_KEYS = ['sling', 'ski', 'handling', 'income'];

/**
 * 计算某项升级从 lvl 级升到 lvl+1 级的价格（取整到 5）
 * @param {string} key 升级项 key
 * @param {number} lvl 当前等级
 */
export function upgradeCost(key, lvl) {
  const u = UPGRADES[key];
  return Math.round((u.baseCost * Math.pow(u.growth, lvl)) / 5) * 5;
}

/**
 * 根据升级等级换算出本局实际使用的手感参数
 * @param {{sling:number, ski:number, handling:number, income:number}} upg
 */
export function getStats(upg) {
  const mu = 0.07 - upg.ski * 0.0045; // 雪面摩擦系数
  const vCap = 24 + upg.ski * 2.2; // 极限速度（在参考坡度上）
  // 空气阻力系数：保证在参考坡度上 重力分量 - 摩擦 = 阻力 时，速度正好是 vCap
  const dragK = (PHYS.G * (PHYS.refSlope - mu)) / (vCap * vCap);
  return {
    launchMax: 16 + upg.sling * 2.4, // 拉满弹弓的发射速度
    mu,
    vCap,
    dragK,
    maxAngle: deg(34 + upg.handling * 2), // 最大侧身角
    turnRate: 2.4 + upg.handling * 0.25, // 转身速度
    grip: 10 + upg.handling, // 抓地力（运动方向追随朝向的速度）
    iceGrip: 1.4 + upg.handling * 0.25, // 冰面抓地力
    coinMul: 1 + upg.income * 0.15, // 金币倍率
  };
}

/** 结算金币规则 */
export const REWARD = {
  perMeter: 0.3, // 每米距离
  coinValue: 2, // 每枚金币
  fishValue: 15, // 每条鱼干
  finishBase: 40, // 过关基础奖励
  finishPerLevel: 15, // 每往后一关多给
  firstStarBonus: 30, // 每颗“新获得”的星额外奖励
};

/** 道具商店 */
export const ITEMS = {
  rocket: { name: '火箭助推', icon: '🚀', desc: '点击后 3 秒强力加速', price: 120 },
  shield: { name: '护盾', icon: '🛡️', desc: '抵挡一次撞击不减速', price: 90 },
  magnet: { name: '磁铁', icon: '🧲', desc: '点击后 15 秒吸附金币和鱼干', price: 70 },
};
export const ITEM_KEYS = ['rocket', 'shield', 'magnet'];

/**
 * 猫咪皮肤：body=身体奶油色，point=重点色（脸/耳/爪/尾），acc=配饰
 * price 为金币价格；needStars 表示需要累计星星解锁（不能购买）
 */
export const CAT_SKINS = [
  { id: 'seal', name: '经典海豹色', body: 0xf3e5cc, point: 0x3b2a20, acc: 'scarf', scarf: 0xe53935, price: 0 },
  { id: 'choco', name: '巧克力色', body: 0xf7eddc, point: 0x6e4630, acc: 'beanie', scarf: 0x43a047, hat: 0x7e57c2, price: 500 },
  { id: 'blue', name: '蓝重点色', body: 0xeef1f5, point: 0x5d6b80, acc: 'goggles', scarf: 0x1e88e5, price: 900 },
  { id: 'lynx', name: '山猫纹', body: 0xf1e2c6, point: 0x5a4535, acc: 'earmuffs', scarf: 0xff8f00, hat: 0xec407a, stripes: true, price: 1400 },
  { id: 'santa', name: '圣诞猫', body: 0xf3e5cc, point: 0x3b2a20, acc: 'santa', scarf: 0x2e7d32, price: 2000 },
  { id: 'champ', name: '冠军猫', body: 0xf3e5cc, point: 0x3b2a20, acc: 'helmet', scarf: 0xffc107, price: 0, needStars: 75 },
];

/** 雪板外观 */
export const SKI_SKINS = [
  { id: 'wood', name: '原木', color: 0xb5793f, pattern: 'wood', price: 0 },
  { id: 'red', name: '红色竞速', color: 0xe53935, pattern: 'stripe', price: 400 },
  { id: 'fish', name: '鱼骨图案', color: 0x1e88e5, pattern: 'fish', price: 700 },
  { id: 'rainbow', name: '彩虹', color: 0xffffff, pattern: 'rainbow', price: 1100 },
  { id: 'ice', name: '冰晶', color: 0x80deea, pattern: 'ice', price: 1600 },
  { id: 'gold', name: '黄金', color: 0xffc83d, pattern: 'gold', price: 0, needStars: 60 },
];

/** 新存档的初始赠送 */
export const STARTER = {
  coins: 100,
  items: { rocket: 2, shield: 1, magnet: 1 },
};

/** 五个章节的名称与配色主题 */
export const CHAPTERS = [
  { id: 1, name: '初雪坡', sky: 0xbfe3f7, fog: 0xd6eefa, snow: 0xe6f0fa, night: false },
  { id: 2, name: '松林小径', sky: 0xa9d8f0, fog: 0xcde8f5, snow: 0xe2edf7, night: false },
  { id: 3, name: '冰湖', sky: 0x9fd4ee, fog: 0xc8e9f6, snow: 0xe4f1fa, night: false },
  { id: 4, name: '跳台峡谷', sky: 0xf6c9a0, fog: 0xf3dcc6, snow: 0xf4e9de, night: false },
  { id: 5, name: '暴风雪之夜', sky: 0x1d2b4a, fog: 0x2f4166, snow: 0xb8c7e3, night: true },
];
