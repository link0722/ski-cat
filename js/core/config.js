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
  refSlope: 0.17, // 参考坡度：空气阻力按“在这个坡度上的极速 = vCap”标定
  vLimit: 74, // 速度硬上限（约 266 千米/小时），只在极端俯冲时兜底
  carveK: 0.16, // 侧身转弯时的额外减速系数。圆形雪橇没有刃，转弯本身几乎不损失速度，只按侧身角轻微扣一点
  airSteer: 0.3, // 空中转向能力（相对地面的比例）
  airGripScale: 0.055, // 空中抓地力（相对雪面的比例）：几乎没有，落地前的姿态全靠起跳时的惯性
  hitSlow: 0.5, // 撞到障碍后速度保留比例
  stumbleTime: 0.7, // 撞击后踉跄时长
  fenceSlow: 0.85, // 蹭到赛道边缘雪堆时，每秒的速度保留比例
  stopSpeed: 3, // 速度见底（坡缓得抵不过摩擦，或者趴在反坡上），而且接下来一小段也加速不起来：持续 stopHold 秒判定“停下来了”
  stopHold: 0.6,
  deepSnowMu: 0.3, // 深雪额外摩擦
  iceMuScale: 0.3, // 冰面摩擦倍率（越小越滑）
  iceTurnScale: 0.4, // 冰面转向能力倍率
  boostAdd: 4, // 加速带至少增加的速度（米/秒）；再按当前速度加成 boostPct，取两者较大值
  boostPct: 0.08, // 加速带按当前速度的加成比例
  boostCapScale: 1.3, // 加速带允许超过极速 vCap 的倍率
  rampVyScale: 0.36, // 跳台：竖直起跳速度 = 速度 * 该系数 + rampVyBase
  rampVyBase: 1.2,
  rampVyMax: 11, // 跳台起跳竖直速度上限：速度极快时也不会飞出几百米
  rampHeight: 1.4, // 跳台最高点高度（起跳从这个高度开始）
  catRadius: 0.6, // 雪橇的碰撞半径
  coinRadius: 1.5, // 金币拾取半径
  fishRadius: 2.0, // 鱼干拾取半径
  magnetRadius: 8, // 磁铁吸附半径
  crestMinV: 9, // 冲过坡顶时，速度高于此值才可能腾空
  crestK: 1.0, // 坡顶腾空判定：v² × 地面弯曲度 > crestK × G 时离地
  centrifugalK: 0.22, // 弯道离心力系数（柔和体现压弯张力）
  centrifugalMax: 3.8, // 离心横向加速度上限（m/s²）
  camberMax: 0.65, // 弯道外侧自然抬高上限（m）
  skidK: 0.65, // 侧滑角 |a - m| 带来的刻雪阻力系数
  perfectBoost: 2.0, // 完美落地爆发加速（m/s）
  gateBoost: 2.4, // 穿过旗门速度奖励（m/s）
  nearMissDist: 1.85, // 擦边闪避判定距离（m）
  nearMissSpeed: 16, // 触发擦边闪避的最低速度（m/s）
  glanceRatio: 0.68, // 横向偏离比大于此值判定为擦边蹭雪而非正面硬撞
  glanceSlow: 0.84, // 擦边速度保留比例
  feverNeed: 5, // 触发心流极速所需连击能量（穿旗门 / 吃鱼干 / 极限擦身各 +1）
  feverTime: 4.0, // 心流极速持续时长（s）：期间雪面零摩擦、金币翻倍
  perfectLaunchLow: 0.85, // 弹弓甜点区下限
  perfectLaunchHigh: 0.98, // 弹弓甜点区上限
  perfectLaunchBoost: 1.12, // 完美弹射初速倍率
};

/**
 * 路面材质。整座山按里程分成一段段路面不同的路段（见 levels.BIOMES），雪橇滑过冻住的滑痕也算冰面。
 *   mu    雪面摩擦的倍率                      turn  转向能力的倍率
 *   grip  抓地力：数字 = 雪面抓地力的倍率；'ice' / 'lake' = 用雪橇的冰面抓地力（远低于雪面，湖面再打七折）
 */
export const SURFACES = {
  snow: { name: '雪面', mu: 1, grip: 1, turn: 1 },
  ice: { name: '冰面', mu: PHYS.iceMuScale, grip: 'ice', turn: PHYS.iceTurnScale },
  grass: { name: '草地', mu: 1.5, grip: 1.2, turn: 1.05 },
  rime: { name: '冻雨草坡', mu: 0.55, grip: 0.45, turn: 0.7 },
  lake: { name: '冰湖面', mu: 0.2, grip: 'lake', turn: 0.35 },
  deep: { name: '深雪', mu: 1, grip: 1, turn: 1 }, // 路面上的深雪带：摩擦另加 PHYS.deepSnowMu
  packed: { name: '压实雪道', mu: 0.7, grip: 0.92, turn: 0.95 }, // 压实的灯芯绒雪道：比松雪滑一点，走线贴上去更省力
  powder: { name: '粉雪', mu: 2.4, grip: 0.8, turn: 0.7 }, // 路面上的粉雪堆：摩擦按雪橇摩擦的倍率增加（好雪橇陷得浅），转向发木；冲过去会明显掉速，但不会陷在里头
  trail: { name: '冻住的滑痕', mu: 1, grip: 0.72, turn: 0.88 }, // 压实的雪冻硬了：摩擦和雪面一样（不靠它滑更远），但更“发飘”、抓地差两成多
};
/** 湖面比普通冰面更抓不住地：冰面抓地力再乘这么多 */
export const LAKE_GRIP = 0.75;
/** 路面材质编号 → 键（赛道采样按米存编号） */
export const SURFACE_IDS = Object.keys(SURFACES);
/** 路面材质键 → 编号 */
export const SURFACE_CODE = Object.fromEntries(SURFACE_IDS.map((id, k) => [id, k]));

/** 滑痕：雪橇压过的雪在身后这么远之外冻硬（再压上去按 SURFACES.trail 算） */
export const TRAIL = {
  freeze: 20, // 落后这么多米才算冻上（刚压过的还是松雪）
  width: 0.5, // 滑痕半宽（米）：压痕左右各多出来这么多还算压在冻痕上
  maxMeters: 20000, // 最多记住这么远的滑痕
};

/** 滑行摇杆参数（单位：屏幕像素）。只有左右两个方向：左右拖动 = 转向 */
export const JOY = {
  radius: 56, // 圆环半径：手指偏离中心这么远 = 打满方向
  dead: 0.06, // 死区比例：防止手指轻微抖动导致乱晃
};

/** 弹弓发射参数 */
export const SLING = {
  startS: 12, // 雪橇在起点的位置（沿赛道，弹弓两根桩也在这里；前面留出相机的位置）
  maxPullBack: 4, // 拉满时往后退的距离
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

/** 核心三项各 100 级，收入独立成长，每级多得 0.75%，最多多得 30%。 */
const CORE_MAX = 100;
const INCOME_MAX = 40;
const INCOME_STEP = 0.0075;

/**
 * 四项永久升级：起价、每级固定涨价和二次增量。
 * 没有关卡之后，升级直接决定“这一局能滑多远”：
 *   弹弓 = 起步动能（距离 ∝ 初速²），雪橇 = 摩擦/风阻/部件，操控 = 少刮雪少撞墙。
 */
export const UPGRADES = {
  sling: { name: '弹弓', desc: '发射初速更高', max: CORE_MAX, baseCost: 100, step: 7, curve: 0.12 },
  ski: { name: '雪橇', desc: '更滑、极速更高', max: CORE_MAX, baseCost: 100, step: 7, curve: 0.12 },
  handling: { name: '操控', desc: '转向更灵敏', max: CORE_MAX, baseCost: 90, step: 7, curve: 0.12 },
  income: { name: '收入', desc: '金币倍率提升', max: INCOME_MAX, baseCost: 150, step: 26, curve: 0 },
};
export const UPGRADE_KEYS = ['sling', 'ski', 'handling', 'income'];

/**
 * 计算某项升级从 lvl 级升到 lvl+1 级的价格（取整到 5）
 * @param {string} key 升级项 key
 * @param {number} lvl 当前等级
 */
export function upgradeCost(key, lvl) {
  const { baseCost, step, curve } = UPGRADES[key];
  return Math.round((baseCost + step * lvl + curve * lvl * lvl) / 5) * 5;
}

/** 根据地图皮肤 ID 取得雪道与天空主题（整座雪山跟随玩家所选地图换外观） */
export function getMapSkin(id) {
  return MAP_SKINS.find((m) => m.id === id) || MAP_SKINS[0];
}

/**
 * 雪橇部件：跟着“雪橇”升级逐个解锁，每个部件既是看得见的外观，也是一项被动。
 *   min 达到该等级自动装上（config.sledGear 负责换算）
 */
export const SLED_GEAR = [
  { min: 0, id: 'tub', name: '原型雪橇', perk: '圆底雪橇，说走就走' },
  { min: 8, id: 'rail', name: '扶手', perk: '转向 +12%，撞击掉速更少' },
  { min: 20, id: 'fairing', name: '导流罩', perk: '风阻 -12%，轻微滑翔' },
  { min: 34, id: 'wings', name: '飞翼', perk: '腾空滑翔，飞得更远' },
  { min: 50, id: 'runners', name: '钛合金滑刃', perk: '雪面摩擦 -12%' },
  { min: 66, id: 'pods', name: '推进挂架', perk: '加速带与火箭效果 +35%' },
  { min: 84, id: 'ring', name: '磁力护环', perk: '拾取范围 +2.5 米，蹭边更轻' },
  { min: 100, id: 'phoenix', name: '凤凰之翼', perk: '滑翔与流线全面强化' },
];

/**
 * 按雪橇升级等级取已解锁的部件
 * @param {number} lvl 雪橇等级
 * @param {number} max 满级等级
 * @returns {{ids:Set<string>, list:Array<object>, next:object|null}} 已解锁的部件 id、列表，以及下一个还没解锁的部件
 */
export function sledGear(lvl, max = CORE_MAX) {
  const list = SLED_GEAR.filter((g) => g.min <= lvl);
  const next = SLED_GEAR.find((g) => g.min > lvl) || null;
  return { ids: new Set(list.map((g) => g.id)), list, next };
}

/**
 * 根据升级等级与已装备角色/雪橇技能，换算出本局实际使用的手感参数
 * @param {{sling:number, ski:number, handling:number, income?:number}} upg
 * @param {string|null} [catId] 已装备角色 ID（省略时不计角色技能，保持基准模拟一致）
 * @param {string|null} [skiId] 已装备雪橇外观 ID（省略时不计外观技能）
 */
export function getStats(upg, catId = null, skiId = null) {
  // 以满级比例平滑插值；模拟器可以省略收入和外观技能。
  const part = (v) => Math.max(0, Math.min(1, (v || 0) / CORE_MAX));
  const sling = part(upg.sling);
  const ski = part(upg.ski);
  const handling = part(upg.handling);
  const income = Math.min(UPGRADES.income.max, Math.max(0, upg.income ?? 0));
  const cb = (catId && CAT_SKINS.find((c) => c.id === catId)?.bonus) || null;
  const sb = (skiId && SKI_SKINS.find((s) => s.id === skiId)?.bonus) || null;
  const mul = (k) => (cb?.[k] ?? 1) * (sb?.[k] ?? 1);
  const add = (k) => (cb?.[k] ?? 0) + (sb?.[k] ?? 0);
  const gear = sledGear(upg.ski || 0).ids;
  const has = (id) => gear.has(id);

  let mu = Math.max(0.014, (0.085 - ski * 0.065) * mul('muScale')); // 雪面摩擦系数：木雪橇 0.085 → 满级 0.02（雪橇升级的主要价值就在这里）
  if (has('runners')) mu *= 0.88;
  const vCap = (26 + ski * 10) * mul('vCapMul'); // 参考坡度上的极速（26→36 米/秒）
  // 空气阻力系数：保证在参考坡度上 重力分量 - 摩擦 = 阻力 时，速度正好是 vCap
  let dragK = (PHYS.G * Math.max(0.01, PHYS.refSlope - mu)) / (vCap * vCap);
  if (has('fairing')) dragK *= 0.88;
  if (has('phoenix')) dragK *= 0.92;
  let launchMax = (17 + sling * 15) * mul('launchMul'); // 拉满弹弓的发射速度（17→32 米/秒）
  if (has('phoenix')) launchMax *= 1.04;
  let turnRate = (6.5 + handling * 4.5) * mul('turnMul');
  let grip = (18 + handling * 12) * mul('gripMul');
  if (has('rail')) {
    turnRate *= 1.12;
    grip *= 1.12;
  }
  const glanceKeep = Math.max(cb?.glanceKeep ?? 0, sb?.glanceKeep ?? 0);
  return {
    launchMax,
    mu,
    vCap,
    dragK,
    maxAngle: deg(34 + handling * 20), // 最大侧身角
    // 转身速度（弧度/秒）：约 0.1 秒就能从正中转到最大角度，保证“跟手”
    turnRate,
    grip, // 抓地力（运动方向追随朝向的速度，越大越不拖泥带水）
    iceGrip: (1.4 + handling * 2.5) * mul('iceGripMul'), // 冰面抓地力
    coinMul: 1 + income * INCOME_STEP, // 升级收入金币倍率
    skillCoinMul: 1 + add('coinBonus'), // 角色/雪橇被动金币加成
    deepScale: mul('deepScale'), // 深雪阻力倍率
    glide: Math.min(0.55, (has('wings') ? 0.28 : 0) + (has('fairing') ? 0.06 : 0) + (has('phoenix') ? 0.12 : 0)) * mul('glideMul'), // 滑翔系数：空中重力的削减比例
    airDragMul: (has('wings') ? 0.8 : 1) * (has('phoenix') ? 0.9 : 1), // 空中阻力倍率
    boostMul: (has('pods') ? 1.35 : 1) * mul('boostMul'), // 加速带/火箭倍率
    hitKeep: Math.min(0.86, PHYS.hitSlow + (has('rail') ? 0.12 : 0)), // 撞击后速度保留比例
    fenceKeep: has('ring') ? 0.93 : PHYS.fenceSlow, // 蹭边后每秒速度保留比例
    perfMul: mul('perfMul'), // 完美落地加速倍率
    magnetAdd: add('magnetAdd') + (has('ring') ? 2.5 : 0), // 常驻磁吸半径增量（米）
    comboAdd: add('comboAdd'), // 连击保持时间增量（秒）
    feverAdd: add('feverAdd'), // 心流极速持续时长增量（秒）
    feverStep: add('feverStep'), // 心流触发所需连击减少量
    startShield: !!(cb?.startShield || sb?.startShield), // 开局自带护盾
    glanceKeep, // 擦边速度保留覆写（0 表示用默认值）
    gear, // 已解锁的雪橇部件
  };
}

/** 结算金币规则 */
export const REWARD = {
  perMeter: 0.3, // 每米距离
  coinValue: 2, // 每枚金币
  fishValue: 14, // 每条鱼干
  perfectValue: 6, // 每次完美落地
  gateValue: 5, // 每次穿过旗门
  comboValue: 3, // 最高连击奖励系数
  airPerSec: 4, // 腾空时长奖励：每飞 1 秒
  recordBonus: 40, // 刷新最远纪录的一次性奖励
};

/**
 * 里程里程碑：第一次滑到该距离时发放一次性金币奖励（不乘倍率）。
 * 第一档 150 米在固定赛道第一座雪谷的上坡上（0 级第一局就停在 200 米上下，够得着）；第二档在第一道坡顶后面；
 * 三项同步满级大约停在 5200~5500 米；更远的几档留给皮肤、道具和走线的上限。
 */
export const MILESTONES = [
  { at: 150, coins: 60 },
  { at: 300, coins: 120 },
  { at: 600, coins: 200 },
  { at: 1000, coins: 320 },
  { at: 1500, coins: 450 },
  { at: 2200, coins: 650 },
  { at: 3200, coins: 900 },
  { at: 4500, coins: 1300 },
  { at: 6500, coins: 1900 },
  { at: 9000, coins: 2800 },
  { at: 13000, coins: 4000 },
];

/** 计算单局实际入账金币，不修改存档。里程碑奖励由结算流程另行发放。 */
export function runReward({
  dist = 0, coinCount = 0, fishCount = 0, perfectCount = 0, gateCount = 0, maxCombo = 0,
  airTime = 0, record = false, coinMul = 1, skillCoinMul = 1,
}) {
  const earned = dist * REWARD.perMeter + coinCount * REWARD.coinValue + fishCount * REWARD.fishValue +
    perfectCount * REWARD.perfectValue + gateCount * REWARD.gateValue + maxCombo * REWARD.comboValue +
    airTime * REWARD.airPerSec;
  const bonus = record ? REWARD.recordBonus : 0;
  // 全部奖励合计后只乘一次收入倍率、取整一次；角色/雪橇技能金币加成叠乘在后。
  const multiplier = Math.min(1 + UPGRADES.income.max * INCOME_STEP, Math.max(1, coinMul)) * Math.max(1, skillCoinMul);
  return Math.max(0, Math.round((earned + bonus) * multiplier));
}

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
 *   price 为金币价格；needDist 表示需要单局滑到对应米数才能解锁（不能购买）
 *   legacyStars 老存档的星星数量也计入解锁（关卡制的纪念星不再增长）
 *   jacket / pants 滑雪服的颜色（夹克 / 长裤）；下摆、前襟、袖口统一是奶油色
 */
export const CAT_SKINS = [
  // —— 免费 / 金币 / 里程解锁（8 款）——
  { id: 'seal', name: '经典海豹色', species: 'siamese', body: 0xf3e5cc, point: 0x3b2a20, acc: 'goggles', scarf: 0xe53935, jacket: 0x36b2ea, pants: 0x456580, price: 0 },
  { id: 'choco', name: '巧克力色', species: 'siamese', body: 0xf7eddc, point: 0x6e4630, acc: 'beanie', scarf: 0x43a047, hat: 0x7e57c2, jacket: 0x7e57c2, pants: 0x37474f, price: 500 },
  { id: 'orange', name: '橘猫', species: 'tabby', body: 0xf5a34a, point: 0xc8621c, acc: 'beanie', scarf: 0x1e88e5, hat: 0x26c6da, jacket: 0x26c6da, pants: 0x37474f, price: 650 },
  { id: 'cow', name: '奶牛猫', species: 'cowcat', body: 0xfafafa, point: 0x222222, acc: 'goggles', scarf: 0xe53935, jacket: 0x546e7a, pants: 0x263238, price: 850 },
  { id: 'blue', name: '蓝重点色', species: 'siamese', body: 0xeef1f5, point: 0x5d6b80, acc: 'goggles', scarf: 0x1e88e5, jacket: 0x26a69a, pants: 0x283593, price: 1000 },
  {
    id: 'ragdoll', name: '布偶猫', species: 'ragdoll', body: 0xf8f4ee, point: 0xa48c78, acc: 'goggles', scarf: 0x7e57c2, jacket: 0xce93d8, pants: 0x5c6bc0,
    price: 1300, skill: '丝绒滑行', skillShort: '摩擦-6%', skillDesc: '雪面摩擦降低 6%，长坡保速更丝滑', bonus: { muScale: 0.94 },
  },
  {
    id: 'corgi', name: '柯基', species: 'corgi', body: 0xec9a43, point: 0xfdf6ec, acc: 'scarf', scarf: 0x1e88e5, jacket: 0xffca28, pants: 0x3e2723,
    price: 1600, skill: '短腿稳盘', skillShort: '抓地+12%', skillDesc: '压弯抓地力提升 12%，连续急弯不易侧滑', bonus: { gripMul: 1.12 },
  },
  {
    id: 'champ', name: '冠军猫', species: 'siamese', body: 0xf3e5cc, point: 0x3b2a20, acc: 'helmet', scarf: 0xffc107, jacket: 0x37474f, pants: 0x263238,
    price: 0, needDist: 1500, legacyStars: 75, skill: '冠军光环', skillShort: '极速+5%', skillDesc: '极速提升 5%，结算金币额外 +8%', bonus: { vCapMul: 1.05, coinBonus: 0.08 },
  },
  // —— 高级钻石角色（7 款，附带专属被动技能）——
  {
    id: 'lynx', name: '山猫纹', species: 'siamese', body: 0xf1e2c6, point: 0x5a4535, acc: 'earmuffs', scarf: 0xff8f00, hat: 0xec407a, stripes: true, jacket: 0xec407a, pants: 0x5d4037,
    price: 0, diamondPrice: 45, skill: '山猫急弯', skillShort: '转向+14%', skillDesc: '转向速度 +14%、抓地 +8%，旗门穿行更灵敏', bonus: { turnMul: 1.14, gripMul: 1.08 },
  },
  {
    id: 'redpanda', name: '小熊猫', species: 'redpanda', body: 0xc4501b, point: 0x3a1f15, acc: 'scarf', scarf: 0x43a047, jacket: 0x66bb6a, pants: 0x37474f,
    price: 0, diamondPrice: 60, skill: '轻盈滑翔', skillShort: '滑翔+25%', skillDesc: '飞翼滑翔效果 +25%，落地更稳', bonus: { glideMul: 1.25 },
  },
  {
    id: 'bunny', name: '兔子', species: 'bunny', body: 0xfbf6f4, point: 0xf7b6c8, acc: 'scarf', scarf: 0xec407a, jacket: 0xf48fb1, pants: 0x7986cb,
    price: 0, diamondPrice: 75, skill: '玉兔弹射', skillShort: '弹射+10%', skillDesc: '弹弓初速 +10%，飞翼滑翔 +12%', bonus: { launchMul: 1.1, glideMul: 1.12 },
  },
  {
    id: 'hamster', name: '仓鼠', species: 'hamster', body: 0xe9b04f, point: 0xfff6e6, acc: 'scarf', scarf: 0xe53935, jacket: 0xffa726, pants: 0x8d6e63,
    price: 0, diamondPrice: 90, skill: '囤粮达人', skillShort: '磁吸+金币', skillDesc: '自带 2.5m 磁吸光环，单局金币额外 +12%', bonus: { magnetAdd: 2.5, coinBonus: 0.12 },
  },
  {
    id: 'santa', name: '圣诞猫', species: 'siamese', body: 0xf3e5cc, point: 0x3b2a20, acc: 'santa', scarf: 0x2e7d32, jacket: 0xd32f2f, pants: 0x37474f,
    price: 0, diamondPrice: 110, skill: '圣诞护佑', skillShort: '自带护盾', skillDesc: '每局免费自带护盾，完美落地加速 +20%', bonus: { startShield: true, perfMul: 1.2 },
  },
  {
    id: 'fox', name: '小狐狸', species: 'fox', body: 0xef7d2b, point: 0x2b2622, acc: 'goggles', scarf: 0x00897b, jacket: 0x1565c0, pants: 0x263238,
    price: 0, diamondPrice: 135, skill: '疾风狐影', skillShort: '极速+8%', skillDesc: '极速提升 8%，飞翼滑翔 +10%', bonus: { vCapMul: 1.08, glideMul: 1.1 },
  },
  {
    id: 'mushroom', name: '香菇仔', species: 'mushroom', body: 0xfff1dc, point: 0x7a4a2e, acc: 'scarf', scarf: 0xe53935, jacket: 0xffb300, pants: 0x5d4037,
    price: 0, diamondPrice: 180, skill: '香菇祝福', skillShort: '极速+10%', skillDesc: '极速 +10%、金币 +15%，心流极速延长 1.5 秒', bonus: { vCapMul: 1.1, coinBonus: 0.15, feverAdd: 1.5, comboAdd: 1.2 },
  },
];

/** 雪橇外观（12 款：6 款免费/金币/里程 + 6 款高级钻石雪橇，中高阶附带真实技能提升；部件随“雪橇”升级另外解锁） */
export const SKI_SKINS = [
  // —— 免费 / 金币 / 里程（6 款）——
  { id: 'wood', name: '原木', color: 0xb5793f, pattern: 'wood', price: 0 },
  {
    id: 'red', name: '红色竞速', color: 0xe53935, pattern: 'stripe', price: 500,
    skill: '竞速前唇', skillShort: '弹射+6%', skillDesc: '弹弓发射初速 +6%', bonus: { launchMul: 1.06 },
  },
  {
    id: 'fish', name: '鱼骨图案', color: 0x1e88e5, pattern: 'fish', price: 900,
    skill: '灵动鱼尾', skillShort: '转向+10%', skillDesc: '压弯转向灵敏度 +10%', bonus: { turnMul: 1.1 },
  },
  {
    id: 'bamboo', name: '翠竹雪橇', color: 0x43a047, pattern: 'bamboo', price: 1400,
    skill: '竹节减阻', skillShort: '摩擦-8%', skillDesc: '雪面滑行摩擦降低 8%，平缓段更稳', bonus: { muScale: 0.92 },
  },
  {
    id: 'sakura', name: '落樱雪橇', color: 0xf48fb1, pattern: 'sakura', price: 2000,
    skill: '樱风滑翔', skillShort: '滑翔+15%', skillDesc: '飞翼滑翔 +15%，连击保持时间 +1 秒', bonus: { glideMul: 1.15, comboAdd: 1.0 },
  },
  {
    id: 'gold', name: '黄金传说', color: 0xffc83d, pattern: 'gold', price: 0, needDist: 1000, legacyStars: 60,
    skill: '黄金镀刃', skillShort: '金币+12%', skillDesc: '极速 +5%，单局结算金币额外 +12%', bonus: { vCapMul: 1.05, coinBonus: 0.12 },
  },
  // —— 高级钻石雪橇（6 款，带专属发光盆沿/纹理与强力技能）——
  {
    id: 'rainbow', name: '彩虹星轨', color: 0xffffff, pattern: 'rainbow', price: 0, diamondPrice: 50,
    skill: '虹光落地', skillShort: '落地+25%', skillDesc: '完美落地爆发加速 +25%，飞翼滑翔 +10%', bonus: { perfMul: 1.25, glideMul: 1.1 },
  },
  {
    id: 'ice', name: '极地冰晶', color: 0x80deea, pattern: 'ice', price: 0, diamondPrice: 70,
    skill: '冰刃抓地', skillShort: '冰面+45%', skillDesc: '冰面抓地力 +45%，极速 +4%', bonus: { iceGripMul: 1.45, vCapMul: 1.04 },
  },
  {
    id: 'cyber', name: '赛博霓虹', color: 0x00e5ff, pattern: 'cyber', price: 0, diamondPrice: 95,
    skill: '风洞推进', skillShort: '加速+18%', skillDesc: '极速 +7%，加速带与火箭效果 +18%', bonus: { vCapMul: 1.07, boostMul: 1.18 },
  },
  {
    id: 'magma', name: '熔岩破雪', color: 0xff5722, pattern: 'magma', price: 0, diamondPrice: 120,
    skill: '炙热破雪', skillShort: '深雪减半', skillDesc: '深雪阻力 -45%，擦边保速 94%，弹射 +8%', bonus: { deepScale: 0.55, glanceKeep: 0.94, launchMul: 1.08 },
  },
  {
    id: 'aurora', name: '极光幻影', color: 0x64ffda, pattern: 'aurora', price: 0, diamondPrice: 150,
    skill: '极光心流', skillShort: '极速+9%', skillDesc: '极速 +9%，心流充能更快且延长 1.5 秒', bonus: { vCapMul: 1.09, feverAdd: 1.5, feverStep: 1 },
  },
  {
    id: 'dragon', name: '冰霜龙鳞', color: 0x26c6da, pattern: 'dragon', price: 0, diamondPrice: 200,
    skill: '龙鳞霸主', skillShort: '极速+12%', skillDesc: '极速 +12%、操控 +15%、自带 2m 磁吸与金币 +10%', bonus: { vCapMul: 1.12, turnMul: 1.15, gripMul: 1.15, magnetAdd: 2.0, coinBonus: 0.1 },
  },
];

/** 钻石充值档位（演示充值，正式发布时可直接对接微信/抖音小游戏支付） */
export const RECHARGE_PACKS = [
  { id: 'pack60', diamonds: 60, rmb: 6, title: '微光晶袋', tag: '入门', color: ['#64b5f6', '#1e88e5'] },
  { id: 'pack330', diamonds: 330, rmb: 30, title: '冰晶礼盒', tag: '热销 +10%', color: ['#4dd0e1', '#00838f'] },
  { id: 'pack780', diamonds: 780, rmb: 68, title: '极光宝匣', tag: '超值 +15%', color: ['#ba68c8', '#6a1b9a'] },
  { id: 'pack1600', diamonds: 1600, rmb: 128, title: '雪巅尊享', tag: '尊享 +25%', color: ['#ffd54f', '#e65100'] },
];

/** 新存档的初始赠送（钻石初始为 0，仅通过充值或口令获取） */
export const STARTER = {
  coins: 100,
  diamonds: 0,
  items: { rocket: 2, shield: 1, magnet: 1 },
};

/**
 * 10 张可选雪场地图主题（在商城购买/装备，整座无限雪山随之换装）
 * 每张地图包含独立的天空渐变、真实雪山配色、雪道表面纹理、路边生态、弹簧样式与环境粒子/音乐氛围
 */
export const MAP_SKINS = [
  {
    id: 'snow', biome: 0, name: '初雪坡', icon: '❄️', desc: '晴空积雪 · 经典雪山', price: 0,
    sky: 0xbfe3f7, skyTop: 0x3b96e3, skyHorizon: 0xe3f4ff,
    fog: 0xd8effa, snow: 0xe8f1fa, mtn: [0x6e85a1, 0xf7fbff], rock: 0x6f8296,
    card: ['#6ec6ff', '#2f8de4'], skyFeature: 'clouds', trackTex: 'corduroy',
    tree: 'pine', springStyle: 'snow', ambient: 'snow', ambientColor: 0xffffff, flakes: 0.25, bgmMood: 'bright',
  },
  {
    id: 'forest', biome: 1, name: '松林小径', icon: '🌲', desc: '林海晨雾 · 苍翠雪松', price: 800,
    sky: 0xa9d8f0, skyTop: 0x2e82ba, skyHorizon: 0xd4eef7,
    fog: 0xcde8f5, snow: 0xe2edf7, mtn: [0x587382, 0xf2f8fc], rock: 0x5c7078,
    card: ['#5fd38d', '#1f9d63'], skyFeature: 'clouds', trackTex: 'corduroy',
    tree: 'pine', springStyle: 'forest', ambient: 'snow', ambientColor: 0xf4fbff, flakes: 0.28, bgmMood: 'bright',
  },
  {
    id: 'ice', biome: 2, name: '冰湖', icon: '🧊', desc: '极地冰川 · 晶棱滑道', price: 1400,
    sky: 0x9fd4ee, skyTop: 0x1f6fb2, skyHorizon: 0xd8f4ff,
    fog: 0xc8e9f6, snow: 0xe4f2fc, mtn: [0x4c8ab8, 0xe8faff], rock: 0x4b7fa3,
    card: ['#7fe3f5', '#2aa7c9'], skyFeature: 'glacier', trackTex: 'ice',
    tree: 'crystal', springStyle: 'ice', ambient: 'crystal', ambientColor: 0xc8f6ff, flakes: 0.4, bgmMood: 'crystal',
  },
  {
    id: 'canyon', biome: 3, name: '跳台峡谷', icon: '🏜️', desc: '金色落日 · 红岩雪峰', price: 2000,
    sky: 0xf6c9a0, skyTop: 0xd46a49, skyHorizon: 0xffe2c7,
    fog: 0xf3dcc6, snow: 0xf5ebe0, ground: 0xb58f74, sun: 0xffe0c0,
    mtn: [0x9e5f4b, 0xffeedd], rock: 0x9c624c,
    card: ['#ffbe7a', '#e07b39'], skyFeature: 'sunset', trackTex: 'canyon',
    tree: 'canyon', springStyle: 'canyon', ambient: 'snow', ambientColor: 0xfff0dd, flakes: 0.24, bgmMood: 'warm',
  },
  {
    id: 'night', biome: 4, name: '暴风雪之夜', icon: '🌙', desc: '星月寒夜 · 暖灯暴雪', price: 2800,
    sky: 0x1d2b4a, skyTop: 0x070e22, skyHorizon: 0x2f4166,
    fog: 0x2f4166, snow: 0xb8c7e3, night: true, mtn: [0x2c3959, 0xb8cae8], rock: 0x3b4866,
    card: ['#5a6fb0', '#26325e'], skyFeature: 'stars', trackTex: 'corduroy',
    tree: 'pine', springStyle: 'night', ambient: 'blizzard', ambientColor: 0xdce8ff, flakes: 0.92, bgmMood: 'night',
  },
  {
    id: 'aurora', biome: 5, name: '极光冰原', icon: '🌌', desc: '流动极光 · 冰晶奇境', price: 0, diamondPrice: 60,
    sky: 0x123047, skyTop: 0x051226, skyHorizon: 0x1d4d63,
    fog: 0x1f4a5e, snow: 0xc4dde6, night: true, leaf: [0x1b6b5a, 0x26876f],
    mtn: [0x1c4b66, 0xbff7f5], rock: 0x255b70,
    card: ['#3fd2b0', '#1b5e7a'], skyFeature: 'aurora', trackTex: 'ice',
    tree: 'crystal', springStyle: 'aurora', ambient: 'crystal', ambientColor: 0xaafff0, flakes: 0.65, bgmMood: 'night',
  },
  {
    id: 'sakura', biome: 6, name: '樱花雪谷', icon: '🌸', desc: '落樱纷飞 · 粉雪山谷', price: 0, diamondPrice: 80,
    sky: 0xf9d6e4, skyTop: 0xe084ad, skyHorizon: 0xfff0f6,
    fog: 0xfbe3ee, snow: 0xfdf0f5, leaf: [0xf06292, 0xf8bbd0], ground: 0xd9a3b8,
    mtn: [0x9a7594, 0xfff5f9], rock: 0x99738c,
    card: ['#ff9ec4', '#e0558f'], skyFeature: 'sakura', trackTex: 'sakura',
    tree: 'sakura', springStyle: 'sakura', ambient: 'petals', ambientColor: 0xffb7d5, flakes: 0.6, bgmMood: 'sakura',
  },
  {
    id: 'candy', biome: 7, name: '糖果雪乡', icon: '🍭', desc: '彩虹天际 · 梦幻糖霜', price: 0, diamondPrice: 100,
    sky: 0xcbe6ff, skyTop: 0x82b0ff, skyHorizon: 0xffebf8,
    fog: 0xe4f0ff, snow: 0xfff4fa, leaf: [0xba68c8, 0x4fc3f7], rock: 0xf48fb1,
    mtn: [0xb484d9, 0xffffff],
    card: ['#d69cff', '#8f5bd6'], skyFeature: 'rainbow', trackTex: 'candy',
    tree: 'candy', springStyle: 'candy', ambient: 'snow', ambientColor: 0xfff0fa, flakes: 0.35, bgmMood: 'bright',
  },
  {
    id: 'volcano', biome: 8, name: '火山温泉', icon: '🌋', desc: '熔岩雪峰 · 沸腾热泉', price: 0, diamondPrice: 120,
    sky: 0xf4a98a, skyTop: 0x61221e, skyHorizon: 0xf2b591,
    fog: 0xf0c2a6, snow: 0xefe0d6, ground: 0x9a6a55, sun: 0xffd2b0, rock: 0x5d4a44,
    mtn: [0x4f3630, 0xffd5c2],
    card: ['#ff8a65', '#c0392b'], skyFeature: 'volcano', trackTex: 'volcano',
    tree: 'basalt', springStyle: 'volcano', ambient: 'embers', ambientColor: 0xff8a3d, flakes: 0.5, bgmMood: 'warm',
  },
  {
    id: 'mushroom', biome: 9, name: '香菇仔之巅', icon: '🍄', desc: '浮空秘境 · 荧光蘑菇', price: 0, diamondPrice: 150,
    sky: 0xb9a8ea, skyTop: 0x5636b0, skyHorizon: 0xe8e0ff,
    fog: 0xd7ccf4, snow: 0xf4f0fd, tree: 'mushroom', mtn: [0x785ec4, 0xfaf7ff], ground: 0xa595d6,
    card: ['#c39bff', '#6d4bc9'], skyFeature: 'islands', trackTex: 'mushroom',
    springStyle: 'mushroom', ambient: 'spores', ambientColor: 0xffe58f, flakes: 0.6, bgmMood: 'crystal',
  },
];

export const CHAPTERS = MAP_SKINS;
export const THEMES = MAP_SKINS;

/**
 * 弹弓外观分级：min 保留模型使用的 0~10 档位标识，实际等级由 slingTier 换算。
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
 * 按升级进度取弹弓外观和品阶：核心每 20 级进一阶。
 * @param {number} lvl 当前等级
 * @param {number} max 对应升级项的满级等级
 */
export function slingTier(lvl, max = CORE_MAX) {
  const last = SLING_TIERS.length - 1;
  const index = Math.floor((lvl * last) / max);
  return SLING_TIERS[Math.max(0, Math.min(last, index))];
}

/**
 * 兑换口令：输入内容去掉首尾空格后完全匹配才生效
 *   type 'infinite' = 无限金币
 *   type 'vip'      = 无限钻石 + 无限道具
 *   type 'all'      = 无限金币 + 无限钻石 + 无限道具
 */
export const REDEEM_CODES = {
  香菇仔: { type: 'infinite', msg: '无限金币已开启！' },
  超级香菇仔: { type: 'vip', msg: '无限钻石、无限道具已开启！' },
  无限钻石: { type: 'vip', msg: '无限钻石、无限道具已开启！' },
  全解锁: { type: 'vip', msg: '无限钻石、无限道具已开启！' },
  香菇仔无敌: { type: 'all', msg: '无限金币/钻石/道具已开启！' },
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
  { key: 'fish', goals: [3, 5], text: '收集 {n} 条小鱼干', reward: { coins: 140 } },
  { key: 'dist', goals: [800, 1500], text: '累计滑行 {n} 米', reward: { coins: 130 } },
  { key: 'far', goals: [1], text: '单局滑出 500 米', reward: { items: { rocket: 1 } } },
  { key: 'record', goals: [1], text: '刷新 1 次最远纪录', reward: { items: { magnet: 1 } } },
  { key: 'gate', goals: [4, 6], text: '穿过 {n} 个旗门', reward: { coins: 110 } },
  { key: 'rocket', goals: [1, 2], text: '使用 {n} 次火箭', reward: { items: { magnet: 1 } } },
  { key: 'air', goals: [3, 6], text: '腾空飞跃 {n} 次', reward: { coins: 120 } },
  { key: 'upgrade', goals: [1], text: '升级 1 次装备', reward: { items: { shield: 1 } } },
  { key: 'play', goals: [3, 5], text: '出发滑雪 {n} 次', reward: { coins: 100 } },
];
