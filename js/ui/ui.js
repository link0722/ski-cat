// =============================================================
// ui.js —— 菜单界面：主页（升级卡片、道具携带、角色切换、最远纪录）、
//          商店（道具/角色/雪橇/雪场地图）、纪录与里程碑、每日福利、结算弹窗、暂停、设置
// 全部画在画布上（见 kit.js、draw.js），网页和小游戏共用同一份界面。
// 每日福利和设置两个面板的内容在 panels.js 里。
// =============================================================
import {
  UPGRADES, UPGRADE_KEYS, upgradeCost, ITEMS, ITEM_KEYS, CAT_SKINS, SKI_SKINS, MAP_SKINS,
  SLING_TIERS, slingTier, sledGear, REDEEM_CODES, getMapSkin, MILESTONES,
} from '../core/config.js';
import {
  save, persist, resetSave, canAfford, spend, coinText,
  canAffordDiamond, spendDiamond, diamondText, hasItem, itemCountText, distanceUnlocked,
} from '../core/storage.js';
import { sfx, setEnabled, setBgmEnabled } from '../audio.js';
import { track as trackDaily, canSignin, hasClaimable, today } from '../core/daily.js';
import { platform } from '../platform/index.js';
import { box, button, circle, coin, diagOf, emoji, measure, pill, roundButton, roundRect, row, rowWidth, text, wrap } from './draw.js';
import { popEase, hot, tap } from './kit.js';
import { skiSwatch, swatch, upgradeIcon } from './icons.js';
import { paintDaily, paintSettings, paintRecharge } from './panels.js';

/** 升级等级对应的“品阶”名称（0~5），显示在升级卡片角标上 */
const TIER_NAMES = ['普通', '青铜', '白银', '黄金', '钻石', '传说'];

/** 各品阶的卡片样式：描边色、角标底色、图标格底色（数组 = 渐变） */
const TIER_STYLE = [
  { border: '#2a4f86' },
  { border: '#cd7f32', tag: '#cd7f32' },
  { border: '#eef3f6', tag: '#90a4ae' },
  { border: '#ffd54f', tag: '#ffb300', icon: ['#fffdf2', '#ffecb3'] },
  { border: '#84ffff', tag: '#00acc1', bg: ['#5fb4e6', '#2c6fb8'], icon: ['#f2fdff', '#b2ebf2'] },
  { border: '#7c4dff', tag: ['#ff4081', '#7c4dff', '#00b8d4'], bg: ['#7a5cd6', '#3c3a9e'], icon: ['#ffffff', '#e5dbff'] },
];

/** 升级按钮的配色、等级刻度的亮色 */
const UPG_BTN = { sling: ['#ff6b6b', '#e53935'], ski: ['#4fc3f7', '#1e88e5'], handling: ['#66d17a', '#2e9d48'], income: ['#ffd54f', '#ffa000'] };
const PIP_ON = { sling: '#ff5252', ski: '#40c4ff', handling: '#69f0ae', income: '#ffd740' };

/** 还没领到的第一个里程碑 */
function nextMilestone() {
  return MILESTONES.find((m) => !save.milestones.includes(m.at)) || null;
}

/** 大里程的友好写法：一公里以上按公里显示 */
function distText(meters) {
  return meters >= 1000 ? `${(meters / 1000).toFixed(2)} 公里` : `${Math.round(meters)} 米`;
}

/** 结算提示：停在固定赛道的坡顶前就指一下那道坡；刷新纪录就祝贺；否则把最划算的一项升级指出来 */
function resultTip(result) {
  if (result.crest) {
    return `停在了「${result.crest.name}」前面：三项升到 ${result.crest.tier} 级左右就翻得过去。${result.crest.tip}`;
  }
  if (result.record) return '下一段更高的反坡就在前面：继续升级弹弓和雪橇，或者踩准加速带走冰面，还能更远！';
  const cheapest = UPGRADE_KEYS.filter((key) => key !== 'income' && save.upgrades[key] < UPGRADES[key].max)
    .sort((a, b) => upgradeCost(a, save.upgrades[a]) - upgradeCost(b, save.upgrades[b]))[0];
  const advice = cheapest ? `先升「${UPGRADES[cheapest].name}」最划算：${slingNext(cheapest)}` : '三项装备都已满级，靠走线、加速带和道具再冲一冲！';
  return `上坡把动能吃光了。${advice}`;
}

/** 某一项升一级能换来什么（用于提示语） */
function slingNext(key) {
  if (key === 'sling') return '更高的初速 = 更多动能。';
  if (key === 'ski') return '摩擦更低，缓坡上也保持得住速度。';
  return '转向更跟手，加速带和旗门更容易踩准。';
}

/** 固定画 10 格升级刻度，按满级百分比平滑填充。 */
function drawUpgradeProgress(ctx, key, level, left, top, width) {
  const count = 10;
  const gap = 2;
  const cellWidth = (width - gap * (count - 1)) / count;
  const progress = (level * count) / UPGRADES[key].max;
  for (let index = 0; index < count; index++) {
    const start = left + index * (cellWidth + gap);
    const fill = Math.min(1, progress - index);
    box(ctx, start, top, cellWidth, 7, 2, '#1d3866');
    if (fill > 0) box(ctx, start, top, cellWidth * fill, 7, 2, PIP_ON[key]);
  }
}

export class UI {
  /**
   * @param {import('./kit.js').Root} kit 界面根
   * @param {import('./hud.js').Hud} hud 局内界面（各处的提示气泡也走它）
   * @param {object} game 游戏实例
   */
  constructor(kit, hud, game) {
    this.kit = kit;
    this.hud = hud;
    this.game = game;
    this.shopTab = 'items';
    this.preview = null; // 商店里正在预览的外观 { kind, id }
    this.modals = []; // 打开着的弹窗，后打开的盖在上面
    this.mctx = platform.createCanvas().getContext('2d'); // 量尺寸用的画布
    game.onEnd = (res) => this.showResult(res);
    hud.init({
      onPause: () => { sfx.click(); this.pause(); },
      onRestart: () => { sfx.click(); game.restart(); },
      onItem: (k) => game.useItem(k),
    });
    // 切到后台时自动暂停
    platform.onHide(() => { if (game.mode === 'slide') this.pause(); });
    this.build();
  }

  /** 创建常驻的图层：主页（和它的两块小动画）、商店 */
  build() {
    const kit = this.kit;

    // —— 主页：一整块静态内容 ——
    this.hubLayer = kit.layer('hub', { z: 20, block: true, paint: () => this.paintHub() });
    // “点击出发”一闪一闪：单独一块，免得整屏跟着重画
    this.hubTapLayer = kit.layer('hub.tap', {
      z: 20,
      fit: (st) => {
        const g = this.hubGeo(st);
        return [st.L + 168, g.tBottom - 46, st.W - st.L - st.R - 168, 46];
      },
      tick: (dt, now) => { this.hubTapLayer.zoom = 1 + 0.08 * (0.5 - 0.5 * Math.cos((now / 1200) * Math.PI * 2)); },
      paint: () => text(this.hubTapLayer.ctx, '点击出发', this.hubTapLayer.w / 2, 23, { size: 30 }),
    });
    // “每日”按钮上的红点：有可领的奖励时一跳一跳
    this.hubDotLayer = kit.layer('hub.dot', {
      z: 21,
      fit: (st) => {
        const g = this.hubGeo(st);
        return [st.L + 10 + 62 - 11, g.by - 11, 14, 14];
      },
      tick: (dt, now) => { this.hubDotLayer.zoom = 1 + 0.12 * (0.5 - 0.5 * Math.cos((now / 1000) * Math.PI * 2)); },
      paint: () => circle(this.hubDotLayer.ctx, 7, 7, 6, '#ff3d3d', { border: 2, borderColor: '#ffffff' }),
    });

    // —— 商店（底部抽屉）——
    this.shopLayer = kit.layer('shop', {
      z: 25,
      block: true,
      fit: (st) => [0, st.H - Math.round(st.H * 0.56), st.W, Math.round(st.H * 0.56)],
      paint: () => this.paintShop(),
      // 角色头像每帧只渲染一张，免得打开商店时卡一下
      tick: () => { if (this.shopTab === 'cat' && this.fillThumb()) this.shopLayer.invalidate(); },
    });

    for (const L of [this.hubLayer, this.hubTapLayer, this.hubDotLayer, this.shopLayer]) L.visible = false;

    // 屏幕尺寸变了：全部重画
    kit.onRelayout = () => {
      for (const L of kit.layers) L.invalidate();
      for (const m of this.modals) m.repaint();
    };
  }

  /** 主页各处的摆放位置（跟着屏幕尺寸和安全区变） */
  hubGeo(st) {
    const short = st.H < 700; // 矮屏手机（如 iPhone SE）：整体压紧一点
    return {
      short,
      by: st.T + (short ? 128 : 140), // 左侧一列按钮的顶部
      bh: short ? 56 : 66,
      gap: short ? 8 : 12,
      tTop: st.T + 130, // “点击出发”区域的上下边界
      tBottom: st.H - st.B - (short ? 296 : 350),
    };
  }

  // -----------------------------------------------------------
  // 主页
  // -----------------------------------------------------------

  /** 回到主页 */
  toHub() {
    this.closeAll();
    this.shopLayer.visible = false;
    this.showHub(true);
    this.game.toHub();
  }

  /** 从主页开始游戏 */
  startGame() {
    this.showHub(false);
    this.game.startAim();
  }

  /** 显示/隐藏主页 */
  showHub(on) {
    this.hubLayer.visible = this.hubTapLayer.visible = on;
    this.renderHub();
  }

  /** 每天第一次打开游戏时，自动弹出签到 */
  maybeShowDaily() {
    if (canSignin()) this.openDaily();
  }

  /** 刷新所有显示金币的地方 */
  refreshCoins() {
    this.hubLayer.invalidate();
    if (this.shopLayer.visible) this.shopLayer.invalidate();
  }

  /** 重画主页（包括“每日”按钮的红点） */
  renderHub() {
    this.hubLayer.invalidate();
    this.hubDotLayer.visible = this.hubLayer.visible && hasClaimable();
  }

  /** 画出主页：顶部胶囊、雪场与纪录、左侧按钮、点击出发区域、角色切换、携带道具、升级卡片 */
  paintHub() {
    const L = this.hubLayer;
    const c = L.ctx;
    const st = this.kit.size;
    const W = st.W, H = st.H;
    const g = this.hubGeo(st);
    const short = g.short;

    // —— 顶部：金币、钻石（可点充值）、最远纪录 ——
    const coins = [{ t: 'coin', size: 16 }, { t: 'gap', size: 4 }, { t: 'text', s: coinText(), size: 16 }];
    const dias = [
      { t: 'diamond', size: 16 }, { t: 'gap', size: 4 },
      { t: 'text', s: diamondText(), size: 16, color: '#80e8ff' },
      { t: 'gap', size: 4 }, { t: 'text', s: '+', size: 15, color: '#ffe082' },
    ];
    const best = [{ t: 'text', s: '🏁', size: 16, color: '#ffd54f' }, { t: 'gap', size: 3 }, { t: 'text', s: `${save.best} 米`, size: 15 }];
    const wa = rowWidth(c, coins) + 18, wd = rowWidth(c, dias) + 18, wb = rowWidth(c, best) + 18;
    const x0 = W / 2 - (wa + 8 + wd + 8 + wb) / 2;
    pill(c, x0 + wa / 2, st.T + 25, coins, { h: 28, padX: 9, padL: 9 });
    pill(c, x0 + wa + 8 + wd / 2, st.T + 25, dias, { h: 28, padX: 9, padL: 9 });
    L.hot(x0 + wa + 6, st.T + 9, wd + 4, 34, tap(() => this.openRecharge()));
    pill(c, x0 + wa + 8 + wd + 8 + wb / 2, st.T + 25, best, { h: 28, padX: 9, padL: 9 });

    // —— 雪场名字与下一目标 ——
    const ch = getMapSkin(this.game.mapId || save.equipped.map);
    const titleH = short ? 36 : 44;
    text(c, ch.name, W / 2, st.T + 56 + titleH / 2, { size: short ? 28 : 34 });
    const next = nextMilestone();
    const sub = next
      ? `${ch.icon} ${ch.name} · 下一里程碑 ${next.at} 米`
      : `${ch.icon} ${ch.name} · 里程碑全部达成`;
    pill(c, W / 2, st.T + 56 + titleH + 17, [
      { t: 'text', s: sub, size: 13 }, { t: 'gap', size: 8 },
      { t: 'text', s: `奖励 ${next ? next.coins : '—'}`, size: 12, color: '#ffe082' },
    ], { h: 26, bg: 'rgba(20, 35, 60, .75)' });

    // —— 左侧一列按钮：每日、纪录、商店、设置 ——
    const btns = [['📅', '每日', () => this.openDaily()], ['🏆', '纪录', () => this.openRecords()], ['🛍️', '商店', () => this.openShop()], ['⚙️', '设置', () => this.openSettings()]];
    btns.forEach(([ic, label, fn], i) => {
      const x = st.L + 10;
      const y = g.by + i * (g.bh + g.gap);
      box(c, x, y, 62, g.bh, 16, '#6f9fd6'); // 底下垫一层深色当底边
      box(c, x, y, 62, g.bh - 4, 16, ['#e8f5ff', '#b9dcff']);
      emoji(c, ic, x + 31, y + g.bh / 2 - 9, short ? 22 : 26);
      text(c, label, x + 31, y + g.bh - 15, { size: 13, outline: false, color: '#1b4a80' });
      L.hot(x, y, 62, g.bh, tap(fn));
    });

    // —— “点击出发”的区域（文字在独立图层里）——
    L.hot(st.L + 84, g.tTop, W - st.L - st.R - 84, Math.max(1, g.tBottom - g.tTop), tap(() => this.startGame()));

    // —— 底部：从下往上依次是升级卡片、携带道具、角色切换 ——
    const margin = 8;
    const cardW = (W - st.L - st.R - margin * 2 - 18) / 4;
    const cardH = this.drawUpgrade(this.mctx, null, 'sling', 0, 0, cardW, short);
    const upgTop = H - st.B - 10 - cardH;
    UPGRADE_KEYS.forEach((k, i) => this.drawUpgrade(c, L, k, st.L + margin + i * (cardW + 6), upgTop, cardW, short));

    // 本局携带的道具（支持无限道具模式）
    const chipsY = upgTop - 40;
    const chips = ITEM_KEYS.map((k) => {
      const avail = hasItem(k);
      const on = save.carry[k] && avail;
      const items = [
        { t: 'emoji', s: ITEMS[k].icon, size: 18 }, { t: 'gap', size: 4 },
        { t: 'text', s: avail ? (save.infiniteItems ? '∞' : `×${save.items[k]}`) : '去购买', size: avail ? 14 : 12, color: avail ? '#ffffff' : '#ffe082' },
        { t: 'gap', size: 4 }, { t: 'check', size: 16, on },
      ];
      return { k, items, w: rowWidth(c, items) + 20, on, empty: !avail };
    });
    const chipsW = chips.reduce((sum, chip) => sum + chip.w, 0) + 8 * (chips.length - 1);
    let cx = (W - chipsW) / 2;
    chips.forEach((chip) => {
      c.save();
      if (chip.empty) c.globalAlpha = 0.8;
      box(c, cx, chipsY, chip.w, 30, 15, chip.on ? 'rgba(20, 90, 60, .6)' : 'rgba(20, 35, 60, .45)', chip.on ? { border: 2, borderColor: '#69f0ae' } : {});
      row(c, chip.items, cx + chip.w / 2, chipsY + 15);
      c.restore();
      L.hot(cx, chipsY, chip.w, 30, tap(() => this.toggleCarry(chip.k)));
      cx += chip.w + 8;
    });
    text(c, '本局携带', W / 2, chipsY - 12, { size: 12, outline: false, weight: 800, color: '#24476e' });

    // 角色切换：左右箭头 + 中间的名字与专属技能
    const owned = this.ownedChars();
    const cur = CAT_SKINS.find((x) => x.id === save.equipped.cat) || CAT_SKINS[0];
    const subTxt = cur.skill ? `⚡ ${cur.skill} · ${cur.skillShort}` : `${owned.indexOf(cur) + 1}/${owned.length}`;
    const nameW = Math.max(158, measure(c, cur.name, 16) + 32, measure(c, subTxt, 10) + 28);
    const ay = chipsY - 26 - 21;
    const grey = owned.length < 2; // 只有一个角色：箭头变灰
    for (const dir of [-1, 1]) {
      const ax = W / 2 + dir * (nameW / 2 + 10 + 20);
      c.save();
      if (grey) c.globalAlpha = 0.45;
      box(c, ax - 20, ay - 20, 40, 40, 20, '#6f9fd6');
      box(c, ax - 20, ay - 20, 40, 37, 20, ['#ffffff', '#d6ecff']);
      text(c, dir < 0 ? '‹' : '›', ax, ay - 2, { size: 28, outline: false, color: '#1b4a80' });
      c.restore();
      if (!grey) L.hot(ax - 20, ay - 20, 40, 40, tap(() => this.switchChar(dir)));
    }
    box(c, W / 2 - nameW / 2, ay - 21, nameW, 42, 21, 'rgba(20, 35, 60, .55)');
    text(c, cur.name, W / 2, ay - 7, { size: 16, outline: false });
    text(c, subTxt, W / 2, ay + 11, { size: 10, outline: false, weight: 800, color: cur.skill ? '#ffe082' : 'rgba(255, 255, 255, .8)' });
  }

  /**
   * 画一张升级卡片；L 为空时只算高度（用来排版）
   * @param {string} k 升级项 @param {boolean} short 矮屏（去掉说明、图标格压扁）
   * @returns {number} 卡片高度
   */
  drawUpgrade(c, L, k, x, y, w, short) {
    const u = UPGRADES[k];
    const lv = save.upgrades[k];
    const max = lv >= u.max;
    const cost = max ? 0 : upgradeCost(k, lv);
    const tier = slingTier(lv, u.max);
    const ti = SLING_TIERS.indexOf(tier);
    const style = TIER_STYLE[ti];
    const ix = x + 5, iw = w - 10; // 图标格子和按钮的左右范围
    const iconH = (iw - 3) / (short ? 2.2 : 1.5);
    const btnH = 38;
    const headY = y + 19;
    const iconY = y + 33;
    const descH = short ? 0 : 14;
    const pipsY = iconY + iconH + descH + 4;
    const btnY = pipsY + 7 + 5;
    // 高度与卡片在屏幕上的位置无关；测量时不绘制，也不注册点击区域。
    const h = btnY - y + btnH + 9;
    if (!L) return h;

    // —— 卡片 ——
    box(c, x, y, w, h, 14, style.bg || ['#5d8fd0', '#3c66a6'], { border: 3, borderColor: style.border, shadow: 'rgba(0, 0, 0, .2)' });
    // 窄屏为两位数等级和不同上限留出空间。
    const nameSize = iw < 72 ? 12 : 14;
    const levelSize = iw < 72 ? 10 : 12;
    const label = `${lv}/${u.max}`;
    const badgeW = measure(c, label, levelSize) + 6;
    const badgeX = ix + iw - badgeW;
    text(c, u.name, ix, headY, { size: nameSize, outline: false, align: 'left' });
    box(c, badgeX, headY - 9, badgeW, 18, 9, '#1d3866');
    text(c, label, badgeX + badgeW / 2, headY, { size: levelSize, outline: false });

    // —— 图标格子（弹弓的图标会跟着外观进化）——
    box(c, ix, iconY, iw, iconH, 10, style.icon || ['#ffffff', '#dcebfa']);
    upgradeIcon(c, k, ix + iw / 2, iconY + iconH / 2, Math.min(iw * 0.8, iconH * 0.9), tier);
    if (ti > 0) {
      // 品阶角标
      const tagW = measure(c, TIER_NAMES[ti], 9) + 10;
      box(c, ix + iw - tagW - 3, iconY + 3, tagW, 15, 6, style.tag);
      text(c, TIER_NAMES[ti], ix + iw - tagW / 2 - 3, iconY + 11, { size: 9, outline: false });
    }
    // 说明：弹弓显示当前品阶名，雪橇显示下一个要解锁的部件
    const gear = sledGear(lv, u.max);
    const desc = k === 'sling' ? tier.name : k === 'ski' ? (gear.next ? `${gear.next.min} 级解锁·${gear.next.name}` : '全部部件已解锁') : u.desc;
    if (!short) text(c, desc, x + w / 2, iconY + iconH + 7, { size: 10, outline: false, weight: 700, color: 'rgba(255, 255, 255, .88)' });

    // —— 等级刻度 ——
    drawUpgradeProgress(c, k, lv, ix, pipsY, iw);

    // —— 升级按钮 ——
    c.save();
    if (!max && !canAfford(cost)) c.globalAlpha = 0.7; // 买不起：变暗
    if (max) {
      box(c, ix, btnY, iw, btnH, 10, '#607d8b');
      text(c, '已满级', x + w / 2, btnY + btnH / 2, { size: 14 });
    } else {
      box(c, ix, btnY, iw, btnH, 10, 'rgba(0, 0, 0, .3)'); // 底边
      box(c, ix, btnY, iw, btnH - 4, 10, UPG_BTN[k]);
      text(c, '升级', x + w / 2, btnY + 9, { size: 14 });
      const costW = 13 + 2 + measure(c, String(cost), 13);
      coin(c, x + w / 2 - costW / 2 + 6.5, btnY + 25, 6.5);
      text(c, String(cost), x + w / 2 - costW / 2 + 15, btnY + 25, { size: 13, align: 'left' });
    }
    c.restore();
    hot(L, ix, btnY, iw, btnH, tap(() => this.buyUpgrade(k)));
    return h;
  }

  /** 已拥有的角色列表（按商店顺序） */
  ownedChars() {
    return CAT_SKINS.filter((c) => save.owned.cat.includes(c.id));
  }

  /**
   * 主页左右切换角色
   * @param {number} dir -1 上一个 / 1 下一个
   */
  switchChar(dir) {
    const owned = this.ownedChars();
    if (owned.length < 2) {
      this.hud.toast('去商店解锁更多角色吧', 'gold');
      return;
    }
    const i = owned.findIndex((c) => c.id === save.equipped.cat);
    const next = owned[(i + dir + owned.length) % owned.length];
    save.equipped.cat = next.id;
    persist();
    this.game.rebuildCat();
    sfx.buy();
    this.hubLayer.invalidate();
  }

  /** 主页上勾选/取消“本局携带”某个道具；没有库存就去商店 */
  toggleCarry(k) {
    if (!hasItem(k)) {
      this.shopTab = 'items';
      this.openShop();
      return;
    }
    save.carry[k] = !save.carry[k];
    persist();
    this.hubLayer.invalidate();
  }

  /**
   * 购买升级
   * @param {string} k 升级项
   */
  buyUpgrade(k) {
    const lv = save.upgrades[k];
    if (lv >= UPGRADES[k].max) return;
    const cost = upgradeCost(k, lv);
    if (!spend(cost)) {
      sfx.error();
      this.shake(this.hubLayer);
      return;
    }
    save.upgrades[k]++;
    persist();
    this.task('upgrade');
    sfx.buy();
    if (k === 'sling') {
      // 弹弓升级：立刻换上新外观；跨过品阶门槛时额外提示
      this.game.refreshSling();
      const before = slingTier(lv);
      const after = slingTier(save.upgrades.sling);
      if (after !== before) this.hud.toast(`弹弓进化：${after.name}！`, 'gold');
    } else if (k === 'ski') {
      // 雪橇升级：刚好跨过部件门槛时立刻装上新部件
      const gained = sledGear(save.upgrades.ski).list.find((g) => g.min === save.upgrades.ski && g.min > 0);
      this.game.rebuildCat();
      if (gained) this.hud.toast(`雪橇进化：装上${gained.name}！${gained.perk}`, 'gold');
    }
    this.hubLayer.invalidate();
  }

  /** 记一笔每日任务；有任务刚好达标时弹提示 */
  task(key) {
    if (trackDaily(key, 1)) this.hud.toast('每日任务完成！去主页领奖', 'good');
  }

  /** 金币不够时让一块界面左右抖一下（只动贴图，不重画） */
  shake(L) {
    this.kit.tween(0.4, (k) => { L.dx = Math.sin(k * Math.PI * 4) * 6 * (1 - k); });
  }

  // -----------------------------------------------------------
  // 商店（底部抽屉，上方能看到角色在转圈展示）
  // -----------------------------------------------------------

  openShop() {
    this.showHub(false);
    this.game.previewSpin = true;
    this.preview = null;
    this.shopLayer.visible = true;
    this.shopLayer.invalidate();
  }

  /** 关闭商店：恢复已装备的角色、雪橇与地图外观 */
  closeShop() {
    this.shopLayer.visible = false;
    this.game.previewSpin = false;
    if (this.preview) {
      if (this.preview.kind === 'map') this.game.applyMap(save.equipped.map);
      else this.game.rebuildCat();
      this.preview = null;
    }
    this.showHub(true);
  }

  /**
   * 切换商店标签页
   * @param {'items'|'cat'|'ski'|'map'} tab 道具 / 角色 / 雪橇 / 地图
   */
  setShopTab(tab) {
    this.shopTab = tab;
    this.game.previewSpin = tab !== 'map';
    this.shopLayer.invalidate();
  }

  /** 商店：圆角抽屉 + 顶部一栏（金币、钻石、标题、关闭）+ 四个标签页 */
  paintShop() {
    const L = this.shopLayer;
    const c = L.ctx;
    const st = this.kit.size;
    const W = st.W, sh = L.h;

    c.beginPath();
    c.moveTo(0, 26);
    c.arcTo(0, 0, 24, 0, 24);
    c.lineTo(W - 24, 0);
    c.arcTo(W, 0, W, 26, 24);
    c.lineTo(W, sh);
    c.lineTo(0, sh);
    c.closePath();
    const bg = c.createLinearGradient(0, 0, 0, sh);
    bg.addColorStop(0, '#5d8fd0');
    bg.addColorStop(1, '#3c66a6');
    c.fillStyle = bg;
    c.fill();
    c.beginPath();
    c.moveTo(24, 2);
    c.lineTo(W - 24, 2);
    c.strokeStyle = '#2a4f86';
    c.lineWidth = 4;
    c.stroke();

    // 顶部一栏：金币 + 钻石（点击打开充值）+ 标题 + 关闭
    const cw1 = pill(c, 12, 34, [{ t: 'coin', size: 13 }, { t: 'gap', size: 3 }, { t: 'text', s: coinText(), size: 13 }], { h: 25, padX: 8, padL: 6, align: 'left' });
    const dw1 = pill(c, 12 + cw1 + 6, 34, [
      { t: 'diamond', size: 13 }, { t: 'gap', size: 3 },
      { t: 'text', s: diamondText(), size: 13, color: '#80e8ff' },
      { t: 'gap', size: 3 }, { t: 'text', s: '+', size: 13, color: '#ffe082' },
    ], { h: 25, padX: 8, padL: 6, align: 'left' });
    L.hot(12 + cw1 + 4, 18, dw1 + 6, 32, tap(() => this.openRecharge()));
    text(c, '商店', W / 2 + 30, 34, { size: 22 });
    roundButton(c, W - 30, 32, 18, '✕', { size: 16 });
    L.hot(W - 48, 14, 36, 36, tap(() => this.closeShop()));

    // 四个标签页：道具 / 角色 / 雪橇 / 地图
    const tabs = [['items', '道具'], ['cat', '角色'], ['ski', '雪橇'], ['map', '雪场地图']];
    const tabW = (W - 24 - 18) / 4;
    tabs.forEach(([id, label], i) => {
      const x = 12 + i * (tabW + 6);
      const on = this.shopTab === id;
      box(c, x, 62, tabW, 36, 12, on ? '#ffffff' : 'rgba(0, 0, 0, .2)');
      text(c, label, x + tabW / 2, 81, { size: 13, outline: false, color: on ? '#1b4a80' : '#cfe0ff' });
      L.hot(x, 62, tabW, 36, tap(() => this.setShopTab(id)));
    });

    const vw = W - 24;
    const kind = this.shopTab;
    let top = 106;
    // 角色 / 雪橇标签页：固定展示当前预览/装备款的技能说明条
    if (kind === 'cat' || kind === 'ski') {
      const list = kind === 'cat' ? CAT_SKINS : SKI_SKINS;
      const focusId = this.preview && this.preview.kind === kind ? this.preview.id : save.equipped[kind];
      const item = list.find((x) => x.id === focusId) || list[0];
      box(c, 12, top, vw, 34, 10, 'rgba(13, 30, 62, .48)', { border: 1.5, borderColor: item.skill ? 'rgba(255, 224, 130, .65)' : 'rgba(255,255,255,.2)' });
      if (item.skill) {
        const msg = `${item.name} · ⚡${item.skill}：${item.skillDesc}`;
        const fs = Math.min(11, Math.max(9, Math.floor((11 * (vw - 18)) / Math.max(1, measure(c, msg, 11)))));
        text(c, msg, W / 2, top + 17, { size: fs, outline: false, weight: 800, color: '#ffe57f' });
      } else {
        const msg = kind === 'cat' ? `${item.name} · 经典款（无额外被动技能）` : `${item.name} · 橇身图案；部件跟着“雪橇”升级逐个解锁`;
        const fs = Math.min(11, Math.max(9, Math.floor((11 * (vw - 18)) / Math.max(1, measure(c, msg, 11)))));
        text(c, msg, W / 2, top + 17, { size: fs, outline: false, weight: 700, color: '#cfe0ff' });
      }
      top += 42;
    }

    const contentH = kind === 'items'
      ? ITEM_KEYS.length * 82 - 8
      : kind === 'map'
        ? Math.ceil(MAP_SKINS.length / 2) * 116 + 40
        : Math.ceil((kind === 'cat' ? CAT_SKINS : SKI_SKINS).length / 3) * 160 + 44;
    const sc = L.scroll('body', 12, top, vw, sh - top, contentH);
    c.save();
    c.beginPath();
    c.rect(12, top, vw, sh - top);
    c.clip();
    c.translate(12, top - sc.offset);
    if (kind === 'items') this.paintShopItems(c, L, vw);
    else if (kind === 'map') this.paintShopMaps(c, L, vw);
    else this.paintShopSkins(c, L, vw, kind);
    c.restore();
    L.endScroll();
  }

  /** 道具标签页：每个道具一张白卡片 */
  paintShopItems(c, L, w) {
    ITEM_KEYS.forEach((k, i) => {
      const it = ITEMS[k];
      const y = i * 82;
      box(c, 0, y, w, 74, 16, '#ffffff');
      box(c, 10, y + 10, 54, 54, 14, '#e3f2fd');
      emoji(c, it.icon, 37, y + 37, 32);
      text(c, it.name, 74, y + 22, { size: 17, outline: false, color: '#1b3b66', align: 'left' });
      text(c, it.desc, 74, y + 41, { size: 12, outline: false, weight: 700, color: '#5a7290', align: 'left' });
      text(c, `拥有 ${save.infiniteItems ? '∞' : '×' + save.items[k]}`, 74, y + 58, { size: 12, outline: false, weight: 700, color: '#2e7d32', align: 'left' });
      // 购买按钮
      const bw = 36 + measure(c, String(it.price), 16);
      const bx = w - 10 - bw, by = y + 17;
      c.save();
      if (!canAfford(it.price)) c.globalAlpha = 0.6;
      box(c, bx, by, bw, 40, 12, '#c67100');
      box(c, bx, by, bw, 36, 12, ['#ffd54f', '#ffa000']);
      coin(c, bx + 19, by + 18, 7);
      text(c, String(it.price), bx + 30, by + 18, { size: 16, align: 'left', shadow: 0 });
      c.restore();
      L.hot(bx, by, bw, 40, tap(() => this.buyItem(k)));
    });
  }

  /** 雪场地图标签页：两列风景卡，首次点击实时切换上方 3D 雪场预览，再点购买/装备 */
  paintShopMaps(c, L, w) {
    const gap = 8, cw = (w - gap) / 2, ch = 108;
    MAP_SKINS.forEach((m, i) => {
      const x = (i % 2) * (cw + gap), y = Math.floor(i / 2) * (ch + gap);
      const owned = save.owned.map.includes(m.id);
      const equipped = save.equipped.map === m.id;
      const previewing = this.preview && this.preview.kind === 'map' && this.preview.id === m.id;

      // 主题风景卡片底 + 渐变顶栏
      box(c, x, y, cw, ch, 16, '#ffffff', equipped || previewing ? { border: 3, borderColor: equipped ? '#00c853' : '#ffb300' } : {});
      c.save();
      roundRect(c, x + 2, y + 2, cw - 4, 52, 14);
      c.clip();
      c.fillStyle = diagOf(c, m.card, x, y, cw, 54);
      c.fillRect(x, y, cw, 54);
      c.restore();
      emoji(c, m.icon, x + 26, y + 28, 28);
      text(c, m.name, x + 46, y + 22, { size: 15, outline: false, shadow: 1, align: 'left' });
      text(c, m.desc || '', x + 46, y + 40, { size: 10, outline: false, weight: 700, color: 'rgba(255,255,255,.92)', align: 'left' });

      // 底部按钮标签
      let items, bg, color;
      if (equipped) {
        items = [{ t: 'text', s: '当前雪场', size: 12 }];
        bg = '#00c853';
        color = '#ffffff';
      } else if (owned) {
        items = [{ t: 'text', s: '点击切换', size: 12 }];
        bg = '#e3f2fd';
        color = '#1b4a80';
      } else if (m.diamondPrice) {
        items = [{ t: 'diamond', size: 13 }, { t: 'gap', size: 3 }, { t: 'text', s: String(m.diamondPrice), size: 12 }];
        bg = '#e1f5fe';
        color = canAffordDiamond(m.diamondPrice) ? '#0277bd' : '#90a4ae';
      } else {
        items = [{ t: 'coin', size: 13 }, { t: 'gap', size: 3 }, { t: 'text', s: String(m.price), size: 12 }];
        bg = '#fff3c4';
        color = canAfford(m.price) ? '#8a4b00' : '#b0bec5';
      }
      const tw = Math.max(82, rowWidth(c, items) + 20);
      box(c, x + cw / 2 - tw / 2, y + 68, tw, 26, 13, bg);
      row(c, items.map((it) => (it.t === 'text' ? { ...it, color } : it)), x + cw / 2, y + 81);
      L.hot(x, y, cw, ch, tap(() => this.onMapSkin(m.id)));
    });
    text(c, '点击地图可在上方实时预览。装备后整座雪山换上新外观，山的形状不变', w / 2, Math.ceil(MAP_SKINS.length / 2) * (ch + gap) + 14, {
      size: 11, outline: false, weight: 700, color: '#cfe0ff',
    });
  }

  /** 点击雪场地图：首次实时预览，再次点击购买或装备 */
  onMapSkin(id) {
    const m = getMapSkin(id);
    const owned = save.owned.map.includes(id);
    const isPreviewing = this.preview && this.preview.kind === 'map' && this.preview.id === id;
    const equip = () => {
      if (!save.owned.map.includes(id)) save.owned.map.push(id);
      save.equipped.map = id;
      persist();
      this.preview = null;
      this.game.applyMap(id);
      sfx.buy();
      this.hud.toast(`已切换雪场：${m.name}`, 'good');
    };
    if (owned) {
      equip();
    } else if (!isPreviewing) {
      this.preview = { kind: 'map', id };
      this.game.applyMap(id);
      this.hud.toast(`预览：${m.name}（再点一次购买）`, 'gold');
    } else if (m.diamondPrice) {
      if (spendDiamond(m.diamondPrice)) equip();
      else {
        sfx.error();
        this.shake(this.shopLayer);
        this.hud.toast('钻石不足，可点击充值获取', 'bad');
        this.openRecharge();
      }
    } else if (spend(m.price)) {
      equip();
    } else {
      sfx.error();
      this.shake(this.shopLayer);
    }
    this.shopLayer.invalidate();
  }

  /**
   * 角色 / 雪橇标签页：三列卡片（含专属技能角标与金币/钻石/里程三种解锁方式）
   * @param {'cat'|'ski'} kind
   */
  paintShopSkins(c, L, w, kind) {
    const skins = kind === 'cat' ? CAT_SKINS : SKI_SKINS;
    const gap = 8, cw = (w - gap * 2) / 3, ch = 152;
    skins.forEach((s, i) => {
      const x = (i % 3) * (cw + gap), y = Math.floor(i / 3) * (ch + gap);
      const owned = save.owned[kind].includes(s.id);
      const equipped = save.equipped[kind] === s.id;
      const previewing = this.preview && this.preview.kind === kind && this.preview.id === s.id;
      // 白卡片；使用中 / 预览中时描一圈彩色边
      box(c, x, y, cw, ch, 16, '#ffffff', equipped || previewing ? { border: 3, borderColor: equipped ? '#00c853' : '#ffb300' } : {});
      if (kind === 'cat') swatch(c, this.game.thumbCached(s.id), x + (cw - 62) / 2, y + 8, 62);
      else skiSwatch(c, x + cw / 2, y + 39, 54, s);
      text(c, s.name, x + cw / 2, y + 82, { size: 12, outline: false, color: '#1b3b66' });

      // 技能短标签
      if (s.skillShort) {
        const badgeBg = s.diamondPrice ? '#ede7f6' : '#e8f5e9';
        const badgeCol = s.diamondPrice ? '#5e35b1' : '#2e7d32';
        const sw = Math.min(cw - 10, measure(c, `⚡${s.skillShort}`, 9) + 12);
        box(c, x + cw / 2 - sw / 2, y + 93, sw, 17, 8, badgeBg);
        text(c, `⚡${s.skillShort}`, x + cw / 2, y + 102, { size: 9, outline: false, weight: 800, color: badgeCol });
      } else {
        text(c, '经典基础款', x + cw / 2, y + 102, { size: 9, outline: false, weight: 700, color: '#90a4ae' });
      }

      // 底部的小标签：使用中 / 点击装备 / 里程解锁 / 钻石价 / 金币价
      let items, bg, color;
      if (equipped) {
        items = [{ t: 'text', s: '使用中', size: 12 }];
        bg = '#00c853';
        color = '#ffffff';
      } else if (owned) {
        items = [{ t: 'text', s: '点击装备', size: 12 }];
        bg = '#e3f2fd';
        color = '#1b4a80';
      } else if (s.needDist) {
        const ok = distanceUnlocked(s);
        items = [{ t: 'text', s: '📍', size: 14, color: '#ffca28' }, { t: 'text', s: `${s.needDist} 米解锁`, size: 11 }];
        bg = ok ? '#fff3c4' : '#eceff1';
        color = ok ? '#b26a00' : '#78909c';
      } else if (s.diamondPrice) {
        items = [{ t: 'diamond', size: 12 }, { t: 'gap', size: 2 }, { t: 'text', s: String(s.diamondPrice), size: 12 }];
        bg = '#e1f5fe';
        color = canAffordDiamond(s.diamondPrice) ? '#0277bd' : '#90a4ae';
      } else {
        items = [{ t: 'coin', size: 12 }, { t: 'gap', size: 2 }, { t: 'text', s: String(s.price), size: 12 }];
        bg = '#fff3c4';
        color = canAfford(s.price) ? '#8a4b00' : '#b0bec5';
      }
      const tw = rowWidth(c, items) + 16;
      box(c, x + cw / 2 - tw / 2, y + 118, tw, 22, 11, bg);
      row(c, items.map((it) => (it.t === 'text' && it.color ? it : it.t === 'text' ? { ...it, color } : it)), x + cw / 2, y + 129);
      L.hot(x, y, cw, ch, tap(() => this.onSkin(kind, s.id)));
    });
    text(c, `点击${kind === 'cat' ? '角色' : '雪橇'}可在上方预览外观与技能；再点一次购买或装备`, w / 2, Math.ceil(skins.length / 3) * (ch + gap) + 14, { size: 11, outline: false, weight: 700, color: '#cfe0ff' });
  }

  /**
   * 点击外观：第一次点击预览，再次点击购买/装备
   * @param {'cat'|'ski'} kind @param {string} id
   */
  onSkin(kind, id) {
    const s = (kind === 'cat' ? CAT_SKINS : SKI_SKINS).find((x) => x.id === id);
    const owned = save.owned[kind].includes(id);
    const isPreviewing = this.preview && this.preview.kind === kind && this.preview.id === id;
    /** 买到/解锁后：加入已拥有并装备 */
    const obtain = () => {
      if (!save.owned[kind].includes(id)) save.owned[kind].push(id);
      save.equipped[kind] = id;
      persist();
      this.preview = null;
      this.game.rebuildCat();
      sfx.buy();
      if (s.skill) this.hud.toast(`已装备 ${s.name} · ${s.skill}`, 'gold');
    };
    if (owned) {
      // 已拥有：直接装备
      save.equipped[kind] = id;
      persist();
      this.preview = null;
      this.game.rebuildCat();
      sfx.buy();
    } else if (!isPreviewing) {
      // 未拥有：先预览
      this.preview = { kind, id };
      this.game.rebuildCat(kind === 'cat' ? id : save.equipped.cat, kind === 'ski' ? id : save.equipped.ski);
    } else if (s.needDist) {
      // 里程解锁款：单局滑到指定米数
      if (distanceUnlocked(s)) obtain();
      else {
        sfx.error();
        this.hud.toast(`单局滑到 ${s.needDist} 米即可解锁（目前最远 ${save.best} 米）`, 'bad');
      }
    } else if (s.diamondPrice) {
      if (spendDiamond(s.diamondPrice)) obtain();
      else {
        sfx.error();
        this.shake(this.shopLayer);
        this.hud.toast('钻石不足，可点击充值获取', 'bad');
        this.openRecharge();
      }
    } else if (spend(s.price)) {
      obtain();
    } else {
      sfx.error();
      this.shake(this.shopLayer);
    }
    this.shopLayer.invalidate();
  }

  /**
   * 购买道具
   * @param {string} k 道具 key
   */
  buyItem(k) {
    const it = ITEMS[k];
    if (!spend(it.price)) {
      sfx.error();
      this.shake(this.shopLayer);
      return;
    }
    save.items[k]++;
    save.carry[k] = true; // 买了默认带上
    persist();
    sfx.buy();
    this.shopLayer.invalidate();
  }

  /** 还有角色的头像没渲染出来就渲染一张（返回 true 表示渲染了） */
  fillThumb() {
    const s = CAT_SKINS.find((x) => !this.game.thumbCached(x.id));
    if (!s) return false;
    this.game.thumb(s.id);
    return true;
  }

  // -----------------------------------------------------------
  // 弹窗
  // -----------------------------------------------------------

  /**
   * 打开一个弹窗：一层半透明遮罩 + 一张居中的卡片，卡片会“弹”出来
   * @param {Function} content (ctx, cw, L) => number  在宽 cw 的范围里画出卡片内容，返回内容高度；
   *                                         L 为 null 时只是量尺寸，不要登记点击区
   * @param {boolean} scrollable 内容比屏幕高时允许在卡片里滚动
   * @returns {{dim:object, card:object, repaint:Function}}
   */
  openModal(content, scrollable = false) {
    const kit = this.kit;
    const s = kit.size;
    const pad = 20; // 卡片的内边距（18）+ 描边的一半
    const w = Math.min(s.W * 0.88, 360);
    const cw = w - pad * 2;
    const contentH = content(this.mctx, cw, null);
    const ch = scrollable ? Math.min(contentH, s.H - 60 - pad * 2) : contentH;
    const h = ch + pad * 2;
    const dim = kit.layer('modal.dim', { z: 40, solid: { color: '#0a1932', alpha: 0.45 }, block: true });
    const card = kit.layer('modal.card', {
      z: 41,
      block: true,
      fit: (st) => [(st.W - w) / 2, (st.H - h) / 2, w, h],
      paint: () => {
        const c = card.ctx;
        box(c, 2, 2, w - 4, h - 4, 22, ['#5d8fd0', '#3c66a6'], { border: 4, borderColor: '#ffffff' });
        c.save();
        c.translate(pad, pad);
        card.ox = pad; // 内容是平移过内边距之后画的，点击区要跟着平移
        card.oy = pad;
        if (scrollable && contentH > ch) {
          // 内容比卡片高：只露出卡片这一块，手指拖着滚
          const sc = card.scroll('body', pad, pad, cw, ch, contentH);
          c.beginPath();
          c.rect(0, 0, cw, ch);
          c.clip();
          c.translate(0, -sc.offset);
          content(c, cw, card);
          card.endScroll();
        } else {
          content(c, cw, card);
        }
        card.ox = card.oy = 0;
        c.restore();
      },
    });
    const m = { dim, card, repaint: () => card.invalidate() };
    this.modals.push(m);
    // 出场：遮罩淡入，卡片从七成大弹到正常（只动贴图，不重画）
    dim.alpha = 0;
    card.alpha = 0;
    card.zoom = 0.7;
    kit.tween(0.15, (k) => (dim.alpha = k));
    kit.tween(0.3, (k) => {
      card.zoom = 0.7 + 0.3 * popEase(k);
      card.alpha = Math.min(1, k * 4);
    });
    return m;
  }

  closeModal(m) {
    this.kit.remove(m.dim);
    this.kit.remove(m.card);
    this.modals = this.modals.filter((x) => x !== m);
  }

  /** 关掉最上面的一个弹窗 */
  closeTop() {
    if (this.modals.length) this.closeModal(this.modals[this.modals.length - 1]);
  }

  /** 关掉所有弹窗 */
  closeAll() {
    while (this.modals.length) this.closeModal(this.modals[this.modals.length - 1]);
  }

  // -----------------------------------------------------------
  // 纪录与里程碑、每日福利、设置、重置、口令（部分内容在 panels.js）
  // -----------------------------------------------------------

  /** 滑行纪录：最远距离、累计里程、历史之最，以及里程碑的领取进度 */
  openRecords() {
    const m = this.openModal((c, cw, L) => {
      roundButton(c, cw - 18, 18, 18, '✕', { size: 16 });
      hot(L, cw - 40, 0, 40, 40, tap(() => { this.closeAll(); this.renderHub(); }));
      let y = 26;
      text(c, '滑行纪录', cw / 2, y, { size: 28 });
      y += 22 + 16;
      const rows = [
        ['最远一局', `${save.best} 米`],
        ['累计里程', distText(save.totalDist)],
        ['出发次数', `${save.runs} 次`],
        ['最高时速', `${Math.round(save.topSpeed * 3.6)} 千米/小时`],
        ['最长腾空', `${save.longestAir.toFixed(1)} 秒`],
      ];
      box(c, 0, y, cw, rows.length * 27 + 12, 14, 'rgba(0, 0, 0, .18)');
      rows.forEach(([a, b], i) => {
        const ry = y + 12 + 14 + i * 27;
        text(c, a, 14, ry, { size: 16, outline: false, weight: 800, align: 'left' });
        text(c, b, cw - 14, ry, { size: 16, outline: false, weight: 800, align: 'right' });
      });
      y += rows.length * 27 + 12 + 20;
      text(c, '里程碑', 2, y + 8, { size: 16, outline: false, align: 'left' });
      text(c, '第一次滑到就发金币', 2 + measure(c, '里程碑', 16) + 10, y + 9, { size: 11, outline: false, weight: 700, color: 'rgba(255, 255, 255, .8)', align: 'left' });
      y += 28;
      MILESTONES.forEach((mile) => {
        const got = save.milestones.includes(mile.at);
        box(c, 0, y, cw, 30, 10, got ? 'rgba(105, 240, 174, .3)' : 'rgba(255, 255, 255, .1)');
        text(c, `${got ? '✓' : '·'}  ${mile.at} 米`, 12, y + 16, { size: 14, outline: false, weight: 800, color: got ? '#b9ffdc' : '#e3f0ff', align: 'left' });
        const reward = [{ t: 'coin', size: 13 }, { t: 'gap', size: 4 }, { t: 'text', s: `+${mile.coins}`, size: 14, color: '#ffe082' }];
        row(c, reward, cw - 12 - rowWidth(c, reward) / 2, y + 16);
        c.save();
        c.globalAlpha = 0.5;
        c.beginPath();
        c.moveTo(10, y + 35);
        c.lineTo(cw - 10, y + 35);
        c.strokeStyle = 'rgba(255,255,255,.35)';
        c.lineWidth = 2;
        c.stroke();
        c.restore();
        y += 30 + 8;
      });
      y += 4;
      button(c, 0, y, cw, 50, '好的', 'primary');
      hot(L, 0, y, cw, 50, tap(() => this.closeAll()));
      return y + 54;
    }, true);
    return m;
  }

  /** 打开每日福利 */
  openDaily() {
    const m = this.openModal((c, cw, L) => paintDaily(this, c, cw, L, () => m.repaint()), true);
    return m;
  }

  /** 打开设置 */
  openSettings() {
    const m = this.openModal((c, cw, L) => paintSettings(this, c, cw, L, () => m.repaint()), true);
    return m;
  }

  /** 打开钻石充值弹窗 */
  openRecharge() {
    const m = this.openModal((c, cw, L) => paintRecharge(this, c, cw, L, () => m.repaint()), true);
    return m;
  }

  /** 二次确认：重置进度 */
  openConfirm() {
    this.openModal((c, cw, L) => {
      let y = 26;
      text(c, '确定重置？', cw / 2, y, { size: 28 });
      y += 22 + 16;
      const lines = wrap(c, '金币、升级、道具、外观、最远纪录和里程碑都会被清空，无法恢复。', cw - 8, 13);
      lines.forEach((ln, i) => text(c, ln, cw / 2, y + i * 19, { size: 13, outline: false, weight: 700, color: '#e3f0ff' }));
      y += (lines.length - 1) * 19 + 13 + 16;
      button(c, 0, y, cw, 50, '确定重置', 'danger');
      hot(L, 0, y, cw, 50, tap(() => this.resetProgress()));
      y += 60;
      button(c, 0, y, cw, 50, '取消');
      hot(L, 0, y, cw, 50, tap(() => this.closeTop()));
      return y + 54;
    });
  }

  /** 清空进度，回到山脚 */
  resetProgress() {
    resetSave();
    setEnabled(save.sound);
    setBgmEnabled(save.bgm);
    this.closeAll();
    this.game.loadMountain(save.equipped.map);
    this.toHub();
  }

  /** 弹出输入框让人输口令 */
  async askRedeem() {
    const code = await platform.requestText({ title: '口令兑换', placeholder: '输入口令', maxLength: 16 });
    if (code != null) this.redeem(code);
  }

  /**
   * 口令兑换：输入内容去掉首尾空格后与 config.REDEEM_CODES 匹配
   * @param {string} input 输入的内容
   */
  redeem(input) {
    const code = input.trim();
    if (!code) return;
    const def = REDEEM_CODES[code];
    if (!def) {
      sfx.error();
      this.hud.toast('口令无效', 'bad');
      return;
    }
    if (save.redeemed.includes(code)) {
      this.hud.toast('这个口令已经兑换过啦', 'gold');
      return;
    }
    if (def.type === 'infinite' || def.type === 'all') save.infinite = true;
    if (def.type === 'vip' || def.type === 'all') {
      save.infiniteDiamonds = true;
      save.infiniteItems = true;
    }
    save.redeemed.push(code);
    persist();
    sfx.reward();
    this.hud.toast(def.msg, 'gold');
    this.refreshCoins();
  }

  // -----------------------------------------------------------
  // 暂停
  // -----------------------------------------------------------

  pause() {
    if (this.game.mode !== 'slide' && this.game.mode !== 'aim') return;
    this.game.setPaused(true);
    const m = this.openModal((c, cw, L) => {
      let y = 26;
      text(c, '暂停中', cw / 2, y, { size: 28 });
      y += 22 + 18;
      const btn = (label, kind, fn) => {
        button(c, 0, y, cw, 50, label, kind);
        hot(L, 0, y, cw, 50, tap(fn));
        y += 60;
      };
      btn('继续', 'primary', () => { this.closeModal(m); this.game.setPaused(false); });
      btn('重新出发', '', () => { this.closeModal(m); this.game.restart(); });
      btn('返回主页', 'ghost', () => { this.closeModal(m); this.toHub(); });
      return y - 10;
    });
    return m;
  }

  // -----------------------------------------------------------
  // 结算
  // -----------------------------------------------------------

  /**
   * 显示结算弹窗
   * @param {object} r 结算结果（game.settle 的返回值）
   */
  showResult(r) {
    this.hud.show(false);
    const kit = this.kit;
    const record = !!r.record;
    const state = { on: 0 }; // 数字滚动：0 → 1
    const tip = resultTip(r);
    const m = this.openModal((c, cw, L) => {
      let y = 26;
      text(c, record ? '🏆 新纪录！' : '滑不动了', cw / 2, y, { size: 28, color: record ? '#ffe082' : '#ffffff' });
      y += 22 + 16;
      // 本局滑出去多远（数字滚动）
      const shown = Math.round(r.dist * state.on);
      const size = Math.min(54, Math.floor((cw - 24) / Math.max(4, String(r.dist).length + 2) / 0.6));
      text(c, `${shown} 米`, cw / 2, y + size * 0.42, { size, color: record ? '#ffe082' : '#ffffff' });
      y += size * 0.84 + 18;
      const gapText = record
        ? (r.prevBest > 0 ? `超过上次纪录 ${r.dist - r.prevBest} 米` : '这是第一份纪录！')
        : r.best > 0 ? `最远纪录 ${r.best} 米，还差 ${r.best - r.dist} 米` : '';
      if (gapText) text(c, gapText, cw / 2, y - 6, { size: 13, outline: false, weight: 700, color: record ? '#ffe082' : '#b9ffdc' });
      y += 16;
      const extras = [];
      if (r.airTime >= 0.5) extras.push(`腾空 ${r.airTime.toFixed(1)} 秒`);
      if (r.gateCount) extras.push(`旗门 ×${r.gateCount}`);
      if (r.maxCombo > 1) extras.push(`连击 ×${r.maxCombo}`);
      extras.push(`时速 ${Math.round(r.topSpeed * 3.6)}`);
      const rows = [
        ['路上拾取', `金币 ×${r.coinCount}${r.fishCount ? ` · 小鱼干 ×${r.fishCount}` : ''}`],
        ['本局表现', extras.join(' · ')],
      ];
      for (const ms of r.milestones) rows.push([`🏁 ${ms.at} 米`, `里程碑 +${ms.coins}`]);
      box(c, 0, y, cw, rows.length * 27 + 12, 14, 'rgba(0, 0, 0, .18)');
      rows.forEach(([a, b], i) => {
        const ry = y + 12 + 14 + i * 27;
        text(c, a, 14, ry, { size: 16, outline: false, weight: 800, align: 'left' });
        const valueSize = Math.min(16, Math.floor((16 * (cw - 28 - measure(c, a, 16))) / Math.max(1, measure(c, b, 16))));
        text(c, b, cw - 14, ry, { size: valueSize, outline: false, weight: 800, align: 'right' });
      });
      y += rows.length * 27 + 12 + 12 + 17;
      // 这一局赚到的金币
      const earn = `+${r.coins}`;
      const ew = 30 + 4 + measure(c, earn, 34);
      coin(c, cw / 2 - ew / 2 + 15, y, 15);
      text(c, earn, cw / 2 - ew / 2 + 34, y, { size: 34, outline: false, color: '#ffe082', shadow: 3, align: 'left' });
      y += 17 + 8 + 13;
      // 提示语（一行放不下就分两行）
      const lines = wrap(c, tip, cw - 8, 13);
      lines.forEach((ln, i) => text(c, ln, cw / 2, y + i * 19, { size: 13, outline: false, weight: 700, color: '#e3f0ff' }));
      y += (lines.length - 1) * 19 + 13 + 16;
      // 按钮
      const btn = (label, kind, fn) => {
        button(c, 0, y, cw, 50, label, kind);
        hot(L, 0, y, cw, 50, tap(fn));
        y += 60;
      };
      btn('再来一次', 'primary', () => { this.closeModal(m); this.game.restart(); });
      btn('返回升级', 'ghost', () => { this.closeModal(m); this.toHub(); });
      return y - 10;
    });
    // 距离从 0 滚到实际值；新纪录再响一声
    kit.tween(0.6, (k) => {
      state.on = 1 - Math.pow(1 - k, 3);
      m.repaint();
    }, () => {
      if (record) {
        sfx.win();
        m.card.dx = 0;
        kit.tween(0.5, (k) => { m.card.dx = Math.sin(k * Math.PI * 6) * 5 * (1 - k); });
      }
    });
    if (!record) sfx.lose();
  }
}

// 方便调试：控制台里可以查看今天的日期口径
export { today };
