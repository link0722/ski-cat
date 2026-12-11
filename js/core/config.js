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
  rampVyMax: 9, // 跳台起跳竖直速度上限：速度极快时也不会飞出几百米、越过后面的路段
  rampHeight: 1.4, // 跳台最高点高度（起跳从这个高度开始）
  catRadius: 0.5, // 猫的碰撞半径
  coinRadius: 1.3, // 金币/鱼干拾取半径
  magnetRadius: 8, // 磁铁吸附半径
  finishBrake: 2.5, // 过终点后的刹车摩擦
  crestMinV: 9, // 冲过坡顶时，速度高于此值才可能腾空
  crestK: 1.0, // 坡顶腾空判定：v² × 地面弯曲度 > crestK × G 时离地
};

/** 滑行摇杆参数（单位：屏幕像素） */
export const JOY = {
  radius: 56, // 圆环半径：手指偏离中心这么远 = 打满方向
  dead: 0.06, // 死区比例：防止手指轻微抖动导致猫乱晃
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
  ski: { name: '雪橇', desc: '更滑、极速更高', max: 10, baseCost: 60, growth: 1.5 },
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
    // 转身速度（弧度/秒）：约 0.1 秒就能从正中转到最大角度，保证“跟手”
    turnRate: 6.5 + upg.handling * 0.45,
    grip: 18 + upg.handling * 1.2, // 抓地力（运动方向追随朝向的速度，越大越不拖泥带水）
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
 * 角色列表（id 会写进存档，已有的 id 不能改）
 *   species 物种：决定头部/耳朵/尾巴/体型，models.js 的 SPECIES 表里实现
 *           siamese 暹罗猫 | tabby 橘猫 | cowcat 奶牛猫 | ragdoll 布偶猫 | corgi 柯基
 *           redpanda 小熊猫 | bunny 兔子 | hamster 仓鼠 | fox 小狐狸 | mushroom 香菇仔
 *   body    主毛色；point 第二配色（暹罗猫是脸/耳/爪/尾的重点色，其它物种是斑纹/肚皮/四肢等）
 *   scarf   围巾颜色；acc 配饰（scarf=只戴围巾）；hat 帽子/耳罩颜色；stripes 山猫纹
 *   price 为金币价格；needStars 表示需要累计星星解锁（不能购买）
 *   jacket / pants 滑雪服的颜色（夹克 / 长裤）；下摆、前襟、袖口统一是奶油色
 */
export const CAT_SKINS = [
  // —— 暹罗猫系列（原有 6 款）——
  { id: 'seal', name: '经典海豹色', species: 'siamese', body: 0xf3e5cc, point: 0x3b2a20, acc: 'goggles', scarf: 0xe53935, jacket: 0x36b2ea, pants: 0x456580, price: 0 },
  { id: 'choco', name: '巧克力色', species: 'siamese', body: 0xf7eddc, point: 0x6e4630, acc: 'beanie', scarf: 0x43a047, hat: 0x7e57c2, jacket: 0x7e57c2, pants: 0x37474f, price: 500 },
  { id: 'blue', name: '蓝重点色', species: 'siamese', body: 0xeef1f5, point: 0x5d6b80, acc: 'goggles', scarf: 0x1e88e5, jacket: 0x26a69a, pants: 0x283593, price: 900 },
  { id: 'lynx', name: '山猫纹', species: 'siamese', body: 0xf1e2c6, point: 0x5a4535, acc: 'earmuffs', scarf: 0xff8f00, hat: 0xec407a, stripes: true, jacket: 0xec407a, pants: 0x5d4037, price: 1400 },
  { id: 'santa', name: '圣诞猫', species: 'siamese', body: 0xf3e5cc, point: 0x3b2a20, acc: 'santa', scarf: 0x2e7d32, jacket: 0xd32f2f, pants: 0x37474f, price: 2000 },
  { id: 'champ', name: '冠军猫', species: 'siamese', body: 0xf3e5cc, point: 0x3b2a20, acc: 'helmet', scarf: 0xffc107, jacket: 0x37474f, pants: 0x263238, price: 0, needStars: 75 },
  // —— 新角色 ——
  // 橘猫：橙色 + 深橙条纹，胖一圈，戴蓝色毛线帽
  { id: 'orange', name: '橘猫', species: 'tabby', body: 0xf5a34a, point: 0xc8621c, acc: 'beanie', scarf: 0x1e88e5, hat: 0x26c6da, jacket: 0x26c6da, pants: 0x37474f, price: 600 },
  // 奶牛猫：白底黑斑 + 黑眼罩斑，戴护目镜
  { id: 'cow', name: '奶牛猫', species: 'cowcat', body: 0xfafafa, point: 0x222222, acc: 'goggles', scarf: 0xe53935, jacket: 0x546e7a, pants: 0x263238, price: 800 },
  // 布偶猫：白色 + 浅灰褐重点色，长毛蓬松，蓝眼睛
  { id: 'ragdoll', name: '布偶猫', species: 'ragdoll', body: 0xf8f4ee, point: 0xa48c78, acc: 'goggles', scarf: 0x7e57c2, jacket: 0xce93d8, pants: 0x5c6bc0, price: 1100 },
  // 柯基：橙白双色（point=白色），短腿大立耳
  { id: 'corgi', name: '柯基', species: 'corgi', body: 0xec9a43, point: 0xfdf6ec, acc: 'scarf', scarf: 0x1e88e5, jacket: 0xffca28, pants: 0x3e2723, price: 1300 },
  // 小熊猫：红棕色（point=深棕四肢），红白环纹尾巴
  { id: 'redpanda', name: '小熊猫', species: 'redpanda', body: 0xc4501b, point: 0x3a1f15, acc: 'scarf', scarf: 0x43a047, jacket: 0x66bb6a, pants: 0x37474f, price: 1600 },
  // 兔子：白色（point=粉色内耳/鼻头），长竖耳
  { id: 'bunny', name: '兔子', species: 'bunny', body: 0xfbf6f4, point: 0xf7b6c8, acc: 'scarf', scarf: 0xec407a, jacket: 0xf48fb1, pants: 0x7986cb, price: 1800 },
  // 仓鼠：金黄色（point=白肚皮），圆滚滚
  { id: 'hamster', name: '仓鼠', species: 'hamster', body: 0xe9b04f, point: 0xfff6e6, acc: 'scarf', scarf: 0xe53935, jacket: 0xffa726, pants: 0x8d6e63, price: 2100 },
  // 小狐狸：橙色（point=黑耳尖黑爪），大蓬尾，戴护目镜
  { id: 'fox', name: '小狐狸', species: 'fox', body: 0xef7d2b, point: 0x2b2622, acc: 'goggles', scarf: 0x00897b, jacket: 0x1565c0, pants: 0x263238, price: 2500 },
  // 香菇仔：游戏吉祥物（body=米白身体，point=深棕伞盖）
  { id: 'mushroom', name: '香菇仔', species: 'mushroom', body: 0xfff1dc, point: 0x7a4a2e, acc: 'scarf', scarf: 0xe53935, jacket: 0xffb300, pants: 0x5d4037, price: 3000 },
];

/** 雪橇外观 */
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

/**
 * 15 个章节的名称与配色主题（每章 6 关，共 90 关）
 *   icon   选关页章节图标
 *   sky/fog/snow  天空 / 雾 / 雪道颜色
 *   night  夜间（暗色灯光 + 路灯 + 暴风雪）
 *   ground 半球光的地面反光色（暖色章节用暖色）
 *   sun    阳光颜色
 *   leaf   树冠两种颜色 [深, 浅]；tree:'mushroom' 表示用大蘑菇代替松树
 *   mtn    远山颜色 [山体, 雪顶]
 *   rock   石头颜色
 *   flakes 飘雪密度（0~1）
 *   card   选关卡片渐变色 [上, 下]
 */
export const CHAPTERS = [
  { id: 1, name: '初雪坡', icon: '❄️', sky: 0xbfe3f7, fog: 0xd6eefa, snow: 0xe6f0fa, card: ['#6ec6ff', '#2f8de4'] },
  { id: 2, name: '松林小径', icon: '🌲', sky: 0xa9d8f0, fog: 0xcde8f5, snow: 0xe2edf7, card: ['#5fd38d', '#1f9d63'] },
  { id: 3, name: '冰湖', icon: '🧊', sky: 0x9fd4ee, fog: 0xc8e9f6, snow: 0xe4f1fa, flakes: 0.35, card: ['#7fe3f5', '#2aa7c9'] },
  { id: 4, name: '跳台峡谷', icon: '🏜️', sky: 0xf6c9a0, fog: 0xf3dcc6, snow: 0xf4e9de, ground: 0xb58f74, sun: 0xffe0c0, card: ['#ffbe7a', '#e07b39'] },
  { id: 5, name: '暴风雪之夜', icon: '🌙', sky: 0x1d2b4a, fog: 0x2f4166, snow: 0xb8c7e3, night: true, card: ['#5a6fb0', '#26325e'] },
  { id: 6, name: '极光冰原', icon: '🌌', sky: 0x123047, fog: 0x1f4a5e, snow: 0xc4dde6, night: true, leaf: [0x1b6b5a, 0x26876f], card: ['#3fd2b0', '#1b5e7a'] },
  { id: 7, name: '樱花雪谷', icon: '🌸', sky: 0xf9d6e4, fog: 0xfbe3ee, snow: 0xfdf0f5, leaf: [0xf06292, 0xf8bbd0], ground: 0xd9a3b8, flakes: 0.4, card: ['#ff9ec4', '#e0558f'] },
  { id: 8, name: '糖果雪乡', icon: '🍭', sky: 0xcbe6ff, fog: 0xe4f0ff, snow: 0xfff4fa, leaf: [0xba68c8, 0x4fc3f7], rock: 0xf48fb1, mtn: [0xce93d8, 0xffffff], card: ['#d69cff', '#8f5bd6'] },
  { id: 9, name: '火山温泉', icon: '🌋', sky: 0xf4a98a, fog: 0xf0c2a6, snow: 0xefe0d6, ground: 0x9a6a55, sun: 0xffd2b0, rock: 0x5d4a44, mtn: [0x5d4037, 0xffccbc], card: ['#ff8a65', '#c0392b'] },
  { id: 10, name: '冰川迷宫', icon: '🏔️', sky: 0x8fd0ec, fog: 0xbfe6f5, snow: 0xe0f4fb, leaf: [0x1e7f74, 0x2ea496], rock: 0x7fb3c8, flakes: 0.3, card: ['#5ad1f0', '#1f7fae'] },
  { id: 11, name: '星空雪顶', icon: '✨', sky: 0x0e1433, fog: 0x1c2552, snow: 0xaebde0, night: true, card: ['#7a7ff0', '#2a2c78'] },
  { id: 12, name: '竹林雪道', icon: '🎋', sky: 0xcdeedb, fog: 0xe0f3e8, snow: 0xeef8f1, leaf: [0x689f38, 0x9ccc65], ground: 0x9fbf95, card: ['#9be36a', '#4c9a2a'] },
  { id: 13, name: '黄昏长坡', icon: '🌇', sky: 0xffb38a, fog: 0xffd0b0, snow: 0xfbe6da, leaf: [0xd84315, 0xffa726], ground: 0xc48a6a, sun: 0xffc9a0, card: ['#ffb36b', '#e0603a'] },
  { id: 14, name: '雪崩峡谷', icon: '🌨️', sky: 0x9db4c8, fog: 0xbfcdd8, snow: 0xe8eef3, flakes: 0.7, card: ['#9fb4c9', '#4d6a87'] },
  { id: 15, name: '香菇仔之巅', icon: '🍄', sky: 0xb9a8ea, fog: 0xd7ccf4, snow: 0xf4f0fd, tree: 'mushroom', mtn: [0x8a6fd1, 0xffffff], ground: 0xa595d6, flakes: 0.5, card: ['#c39bff', '#6d4bc9'] },
];

/** 每章关卡数 */
export const PER_CHAPTER = 6;

/**
 * 弹弓外观分级：弹弓升级等级达到 min 后换成对应样式
 *   post 木桩主色，cap 顶部颜色，band 加固箍颜色（null=没有），rope 绳子颜色，glow 是否发光
 */
export const SLING_TIERS = [
  { min: 0, name: '木头弹弓', post: 0xe0a050, cap: 0xbf7f30, band: null, rope: 0xc8a26a, glow: false },
  { min: 2, name: '绑绳弹弓', post: 0xd09048, cap: 0xa86a28, band: 0xf5e1b8, rope: 0xe8d8b0, glow: false },
  { min: 4, name: '铁箍弹弓', post: 0x8d6e63, cap: 0x607d8b, band: 0x90a4ae, rope: 0x37474f, glow: false },
  { min: 6, name: '黄金弹弓', post: 0xffc107, cap: 0xfff176, band: 0xff8f00, rope: 0xff7043, glow: true },
  { min: 8, name: '钻石弹弓', post: 0x4dd0e1, cap: 0xe0f7fa, band: 0xffffff, rope: 0x80deea, glow: true },
  { min: 10, name: '彩虹传说', post: 0x7c4dff, cap: 0xffd740, band: 0x18ffff, rope: 0xff4081, glow: true },
];

/**
 * 根据等级取弹弓外观
 * @param {number} lvl 弹弓升级等级
 */
export function slingTier(lvl) {
  let t = SLING_TIERS[0];
  for (const x of SLING_TIERS) if (lvl >= x.min) t = x;
  return t;
}

/**
 * 兑换口令：输入内容去掉首尾空格后完全匹配才生效
 *   type 'infinite' = 无限金币
 */
export const REDEEM_CODES = {
  香菇仔: { type: 'infinite', msg: '无限金币已开启！' },
};

/**
 * 每日签到奖励（7 天一轮，断签不清零，只是当天不能补签）
 *   coins 金币，items 道具
 */
export const SIGNIN_REWARDS = [
  { coins: 60 },
  { coins: 100 },
  { items: { rocket: 1 } },
  { coins: 160 },
  { items: { shield: 1, magnet: 1 } },
  { coins: 260 },
  { coins: 500, items: { rocket: 2 } },
];

/**
 * 每日任务模板：每天从中随机抽 3 个
 *   key   统计口径（daily.js 的 track(key, n) 会累加）
 *   goals 可能的目标值（随机取一个）
 *   text  显示文字，{n} 替换为目标值
 *   reward 奖励（coins 或 items）
 */
export const DAILY_TASKS = [
  { key: 'coins', goals: [40, 60, 90], text: '吃到 {n} 枚金币', reward: { coins: 120 } },
  { key: 'finish', goals: [2, 3], text: '通关 {n} 次', reward: { coins: 150 } },
  { key: 'fish', goals: [3, 5], text: '收集 {n} 条小鱼干', reward: { coins: 140 } },
  { key: 'stars3', goals: [1], text: '拿到 1 次三星', reward: { items: { rocket: 1 } } },
  { key: 'dist', goals: [800, 1500], text: '累计滑行 {n} 米', reward: { coins: 130 } },
  { key: 'rocket', goals: [1, 2], text: '使用 {n} 次火箭', reward: { items: { magnet: 1 } } },
  { key: 'air', goals: [3, 6], text: '腾空飞跃 {n} 次', reward: { coins: 120 } },
  { key: 'upgrade', goals: [1], text: '升级 1 次装备', reward: { items: { shield: 1 } } },
  { key: 'play', goals: [3, 5], text: '出发滑雪 {n} 次', reward: { coins: 100 } },
];
