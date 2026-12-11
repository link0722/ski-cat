// =============================================================
// ui.js —— 菜单界面：主页（升级卡片、道具携带、角色切换）、选关、
//          商店（道具/角色/雪板）、每日福利、结算弹窗、暂停、设置（含口令兑换）
// =============================================================
import {
  UPGRADES, UPGRADE_KEYS, upgradeCost, ITEMS, ITEM_KEYS, CAT_SKINS, SKI_SKINS, CHAPTERS,
  SLING_TIERS, slingTier, REDEEM_CODES, SIGNIN_REWARDS,
} from '../core/config.js';
import { LEVEL_COUNT, PER_CHAPTER } from '../core/levels.js';
import { save, persist, totalStars, resetSave, canAfford, spend, coinText } from '../core/storage.js';
import { sfx, setEnabled } from '../audio.js';
import { hud } from './hud.js';
import {
  ensureDaily, track as trackDaily, taskInfo, claimTask, canSignin, signinDay, claimSignin, hasClaimable, rewardHTML, today,
} from '../core/daily.js';

const $ = (id) => document.getElementById(id);

/** 十六进制颜色数字 → CSS 颜色 */
const hex = (n) => '#' + n.toString(16).padStart(6, '0');

/**
 * 升级等级对应的“品阶”（0~5），和弹弓外观分级的门槛一致：
 *   0 普通 → 1 青铜 → 2 白银 → 3 黄金 → 4 钻石 → 5 传说
 * @param {number} lvl 升级等级
 */
function tierIndex(lvl) {
  let t = 0;
  SLING_TIERS.forEach((x, i) => lvl >= x.min && (t = i));
  return t;
}

/** 品阶名称（显示在升级卡片角标上） */
const TIER_NAMES = ['普通', '青铜', '白银', '黄金', '钻石', '传说'];

/**
 * 弹弓图标：颜色跟随当前弹弓外观（升级后图标也会“进化”）
 * @param {object} t config.SLING_TIERS 的一项
 */
function slingIcon(t) {
  const band = t.band ? `<path d="M11 14h6M31 14h6" stroke="${hex(t.band)}" stroke-width="4" stroke-linecap="round"/>` : '';
  const glow = t.glow ? `<circle cx="24" cy="24" r="21" fill="${hex(t.cap)}" opacity=".35"/>` : '';
  return `<svg viewBox="0 0 48 48">${glow}<path d="M14 6v14c0 6 4 10 10 10s10-4 10-10V6" fill="none" stroke="${hex(t.post)}" stroke-width="5" stroke-linecap="round"/>
    <path d="M24 30v14" stroke="${hex(t.post)}" stroke-width="6" stroke-linecap="round"/>${band}
    <circle cx="14" cy="6" r="3" fill="${hex(t.cap)}"/><circle cx="34" cy="6" r="3" fill="${hex(t.cap)}"/>
    <path d="M14 10q10 10 20 0" fill="none" stroke="${hex(t.rope)}" stroke-width="2.5"/></svg>`;
}

/** 其他升级卡片上的小图标（内联 SVG） */
const UPG_ICON = {
  ski: '<svg viewBox="0 0 48 48"><g transform="rotate(-30 24 24)"><rect x="14" y="4" width="6" height="40" rx="3" fill="#1e88e5"/><rect x="28" y="4" width="6" height="40" rx="3" fill="#1e88e5"/><rect x="12" y="22" width="24" height="5" rx="2" fill="#263238"/></g></svg>',
  handling: '<svg viewBox="0 0 48 48"><path d="M8 36c4-16 12-20 20-20h8" fill="none" stroke="#43a047" stroke-width="5" stroke-linecap="round"/><path d="M32 8l10 8-10 8z" fill="#43a047"/></svg>',
  income: '<svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="17" fill="#ffc107" stroke="#ff8f00" stroke-width="3"/><path d="M24 13l3 7 7 .6-5.3 4.6 1.7 7-6.4-3.8-6.4 3.8 1.7-7L14 20.6l7-.6z" fill="#fff59d"/></svg>',
};

/** 失败原因文案 */
const REASON_TEXT = { finish: '到达终点！', stop: '没能滑到终点', fall: '掉下去了！' };

export class UI {
  /** @param {import('./game.js').Game} game 游戏实例 */
  constructor(game) {
    this.game = game;
    this.shopTab = 'items';
    this.preview = null; // 商店里正在预览的外观 { kind, id }
    this.bind();
    game.onEnd = (res) => this.showResult(res);
  }

  /** 绑定所有按钮事件 */
  bind() {
    // 任意按钮点击都播放点击音效
    document.addEventListener('click', (e) => {
      if (e.target.closest('button')) sfx.click();
    });
    $('hubTap').addEventListener('click', () => this.startGame());
    $('btnDaily').addEventListener('click', () => this.openDaily());
    $('btnLevels').addEventListener('click', () => this.openLevels());
    $('btnShop').addEventListener('click', () => this.openShop());
    $('btnSettings').addEventListener('click', () => this.openModal('settings'));
    $('levelsBack').addEventListener('click', () => this.closePanel('levels'));
    $('shopClose').addEventListener('click', () => this.closeShop());
    document.querySelectorAll('#shop .tab').forEach((t) =>
      t.addEventListener('click', () => {
        this.shopTab = t.dataset.tab;
        this.renderShop();
      })
    );
    // 角色切换箭头
    $('charPrev').addEventListener('click', (e) => {
      e.stopPropagation();
      this.switchChar(-1);
    });
    $('charNext').addEventListener('click', (e) => {
      e.stopPropagation();
      this.switchChar(1);
    });
    // 每日福利
    $('dailyClose').addEventListener('click', () => {
      this.closeModal('daily');
      this.renderHub();
    });
    $('signinBtn').addEventListener('click', () => this.doSignin());
    // 暂停菜单
    $('pauseResume').addEventListener('click', () => this.resume());
    $('pauseRestart').addEventListener('click', () => {
      this.closeModal('pause');
      this.game.restart();
    });
    $('pauseHome').addEventListener('click', () => {
      this.closeModal('pause');
      this.toHub();
    });
    // 设置
    $('soundToggle').addEventListener('click', () => {
      save.sound = !save.sound;
      setEnabled(save.sound);
      persist();
      this.renderSettings();
    });
    $('redeemBtn').addEventListener('click', () => this.redeem());
    $('redeemInput').addEventListener('keydown', (e) => e.key === 'Enter' && this.redeem());
    $('resetProgress').addEventListener('click', () => this.openModal('confirm'));
    $('confirmYes').addEventListener('click', () => {
      resetSave();
      setEnabled(save.sound);
      this.closeModal('confirm');
      this.closeModal('settings');
      this.game.loadLevel(save.current);
      this.toHub();
    });
    $('confirmNo').addEventListener('click', () => this.closeModal('confirm'));
    $('settingsClose').addEventListener('click', () => this.closeModal('settings'));
    // 结算
    $('resNext').addEventListener('click', () => this.nextLevel());
    $('resRetry').addEventListener('click', () => {
      this.closeModal('result');
      this.game.restart();
    });
    $('resHome').addEventListener('click', () => {
      this.closeModal('result');
      this.toHub();
    });
    // HUD 按钮
    hud.init({
      onPause: () => this.pause(),
      onRestart: () => this.game.restart(),
      onItem: (k) => this.game.useItem(k),
    });
    // 切到后台时自动暂停
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.game.mode === 'slide') this.pause();
    });
  }

  // -----------------------------------------------------------
  // 通用：弹窗、面板
  // -----------------------------------------------------------

  /** 打开弹窗 */
  openModal(id) {
    if (id === 'settings') this.renderSettings();
    $(id).classList.add('show');
  }

  /** 关闭弹窗 */
  closeModal(id) {
    $(id).classList.remove('show');
  }

  /** 关闭全屏面板，回到主页 */
  closePanel(id) {
    $(id).classList.remove('show');
    $('hub').classList.add('show');
  }

  /** 刷新所有显示金币的地方 */
  refreshCoins() {
    $('hubCoins').textContent = coinText();
    $('shopCoins').textContent = coinText();
  }

  // -----------------------------------------------------------
  // 主页
  // -----------------------------------------------------------

  /** 回到主页 */
  toHub() {
    this.game.toHub();
    $('hub').classList.add('show');
    this.renderHub();
  }

  /** 从主页开始游戏 */
  startGame() {
    $('hub').classList.remove('show');
    this.game.startAim();
  }

  /** 每天第一次打开游戏时，自动弹出签到 */
  maybeShowDaily() {
    if (canSignin()) this.openDaily();
  }

  /** 渲染主页：金币、星星、关卡名、角色切换、携带道具、升级卡片 */
  renderHub() {
    this.refreshCoins();
    $('hubStars').textContent = `${totalStars()}/${LEVEL_COUNT * 3}`;
    const id = this.game.levelId;
    const ch = CHAPTERS[Math.floor((id - 1) / PER_CHAPTER)];
    $('hubLevel').textContent = `关卡 ${id}`;
    $('hubChapter').textContent = `${ch.icon} 第${ch.id}章 · ${ch.name}`;
    $('dailyDot').classList.toggle('show', hasClaimable());

    // —— 角色切换条 ——
    const owned = this.ownedChars();
    const cur = CAT_SKINS.find((c) => c.id === save.equipped.cat) || CAT_SKINS[0];
    $('charName').textContent = cur.name;
    $('charCount').textContent = `${owned.indexOf(cur) + 1}/${owned.length}`;
    $('charPrev').disabled = $('charNext').disabled = owned.length < 2;

    // —— 本局携带的道具 ——
    $('carryRow').innerHTML = ITEM_KEYS.map((k) => {
      const it = ITEMS[k];
      const n = save.items[k];
      const on = save.carry[k] && n > 0;
      return `<button class="carry-chip ${on ? 'on' : ''} ${n ? '' : 'empty'}" data-k="${k}">
        <span class="ci">${it.icon}</span><span class="cn">${n ? '×' + n : '去购买'}</span><span class="ck">${on ? '✓' : ''}</span></button>`;
    }).join('');
    $('carryRow').querySelectorAll('.carry-chip').forEach((b) =>
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        const k = b.dataset.k;
        if (save.items[k] <= 0) {
          this.shopTab = 'items';
          this.openShop();
          return;
        }
        save.carry[k] = !save.carry[k];
        persist();
        this.renderHub();
      })
    );

    // —— 升级卡片：品阶越高，卡片边框和底色越华丽；弹弓图标随外观进化 ——
    $('upgradeRow').innerHTML = UPGRADE_KEYS.map((k) => {
      const u = UPGRADES[k];
      const lv = save.upgrades[k];
      const max = lv >= u.max;
      const cost = max ? 0 : upgradeCost(k, lv);
      const ti = tierIndex(lv);
      const pips = Array.from({ length: u.max }, (_, i) => `<i class="${i < lv ? 'on' : ''}"></i>`).join('');
      const icon = k === 'sling' ? slingIcon(slingTier(lv)) : UPG_ICON[k];
      const desc = k === 'sling' ? slingTier(lv).name : u.desc;
      return `<div class="upg upg-${k} t${ti}">
        <div class="upg-head"><b>${u.name}</b><span class="lv">${lv}</span></div>
        <div class="upg-icon">${icon}${ti > 0 ? `<em class="tier-tag">${TIER_NAMES[ti]}</em>` : ''}</div>
        <div class="upg-desc">${desc}</div>
        <div class="pips">${pips}</div>
        <button class="upg-btn ${max ? 'max' : canAfford(cost) ? '' : 'poor'}" data-k="${k}">
          ${max ? '已满级' : `升级<span class="cost"><i class="coin-ico"></i>${cost}</span>`}
        </button></div>`;
    }).join('');
    $('upgradeRow').querySelectorAll('.upg-btn').forEach((b) =>
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        this.buyUpgrade(b.dataset.k);
      })
    );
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
      hud.toast('去商店解锁更多角色吧', 'gold');
      return;
    }
    const i = owned.findIndex((c) => c.id === save.equipped.cat);
    const next = owned[(i + dir + owned.length) % owned.length];
    save.equipped.cat = next.id;
    persist();
    this.game.rebuildCat();
    sfx.buy();
    this.renderHub();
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
      this.flashCoins();
      return;
    }
    const before = slingTier(lv);
    save.upgrades[k]++;
    persist();
    trackDaily('upgrade', 1);
    sfx.buy();
    // 弹弓升级：立刻换上新外观；跨过品阶门槛时额外提示
    if (k === 'sling') {
      this.game.refreshSling();
      const after = slingTier(save.upgrades.sling);
      if (after !== before) hud.toast(`弹弓进化：${after.name}！`, 'gold');
    }
    this.renderHub();
    const card = document.querySelector(`.upg-${k}`);
    if (card) card.classList.add('pop');
  }

  /** 金币不足时让金币数字抖一下 */
  flashCoins() {
    document.querySelectorAll('.pill.coin').forEach((p) => {
      p.classList.remove('shake');
      void p.offsetWidth;
      p.classList.add('shake');
    });
  }

  // -----------------------------------------------------------
  // 选关：每章一张主题卡片
  // -----------------------------------------------------------

  /** 打开选关面板 */
  openLevels() {
    $('hub').classList.remove('show');
    const list = $('levelList');
    list.innerHTML = CHAPTERS.map((ch, ci) => {
      const first = ci * PER_CHAPTER + 1;
      const chLocked = first > save.unlocked;
      let got = 0;
      const btns = Array.from({ length: PER_CHAPTER }, (_, k) => {
        const id = first + k;
        const locked = id > save.unlocked;
        const st = save.stars[id] || 0;
        got += st;
        const stars = [0, 1, 2].map((i) => `<i class="${i < st ? 'on' : ''}">★</i>`).join('');
        const cls = `lv-btn ${locked ? 'locked' : ''} ${id === this.game.levelId ? 'cur' : ''} ${st === 3 ? 'perfect' : ''}`;
        return `<button class="${cls}" data-id="${id}" ${locked ? 'disabled' : ''}>
          <span class="lv-badge">${locked ? '🔒' : `<span class="num">${id}</span>`}</span>
          <span class="stars">${stars}</span></button>`;
      }).join('');
      const max = PER_CHAPTER * 3;
      return `<section class="chapter ${chLocked ? 'ch-locked' : ''} ${ch.night ? 'night' : ''}" style="--c1:${ch.card[0]};--c2:${ch.card[1]}">
        <header class="ch-head">
          <span class="ch-icon">${ch.icon}</span>
          <div class="ch-name"><small>第 ${ch.id} 章</small><b>${ch.name}</b></div>
          <span class="ch-stars">★ ${got}/${max}</span>
        </header>
        <div class="ch-prog"><i style="width:${(got / max) * 100}%"></i></div>
        <div class="lv-grid">${btns}</div>
        ${chLocked ? `<div class="ch-lock">🔒 通关第 ${first - 1} 关解锁</div>` : ''}
      </section>`;
    }).join('');
    list.querySelectorAll('.lv-btn:not(.locked)').forEach((b) =>
      b.addEventListener('click', () => {
        const id = Number(b.dataset.id);
        save.current = id;
        persist();
        $('levels').classList.remove('show');
        this.game.loadLevel(id);
        this.toHub();
      })
    );
    $('levels').classList.add('show');
    // 自动滚动到当前关卡所在的章节
    const cur = list.querySelector('.lv-btn.cur');
    if (cur) cur.closest('.chapter').scrollIntoView({ block: 'center' });
  }

  // -----------------------------------------------------------
  // 商店
  // -----------------------------------------------------------

  /** 打开商店（底部抽屉，上方能看到角色在转圈展示） */
  openShop() {
    $('hub').classList.remove('show');
    $('shop').classList.add('show');
    this.game.previewSpin = true;
    this.preview = null;
    this.renderShop();
  }

  /** 关闭商店：恢复已装备的外观 */
  closeShop() {
    $('shop').classList.remove('show');
    this.game.previewSpin = false;
    if (this.preview) this.game.rebuildCat();
    this.preview = null;
    $('hub').classList.add('show');
    this.renderHub();
  }

  /** 渲染商店内容 */
  renderShop() {
    this.refreshCoins();
    document.querySelectorAll('#shop .tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === this.shopTab));
    const list = $('shopList');
    if (this.shopTab === 'items') {
      list.innerHTML = ITEM_KEYS.map((k) => {
        const it = ITEMS[k];
        return `<div class="shop-card item">
          <div class="sc-icon">${it.icon}</div>
          <div class="sc-info"><b>${it.name}</b><small>${it.desc}</small><small class="own">拥有 ×${save.items[k]}</small></div>
          <button class="buy-btn ${canAfford(it.price) ? '' : 'poor'}" data-k="${k}"><i class="coin-ico"></i>${it.price}</button></div>`;
      }).join('');
      list.querySelectorAll('.buy-btn').forEach((b) => b.addEventListener('click', () => this.buyItem(b.dataset.k)));
      return;
    }
    const kind = this.shopTab; // 'cat'（角色） | 'ski'（雪板）
    const skins = kind === 'cat' ? CAT_SKINS : SKI_SKINS;
    const stars = totalStars();
    list.innerHTML = `<div class="skin-grid">${skins
      .map((s) => {
        const owned = save.owned[kind].includes(s.id);
        const equipped = save.equipped[kind] === s.id;
        const previewing = this.preview && this.preview.kind === kind && this.preview.id === s.id;
        let action;
        if (equipped) action = '<span class="tag on">使用中</span>';
        else if (owned) action = '<span class="tag">点击装备</span>';
        else if (s.needStars) action = `<span class="tag ${stars >= s.needStars ? 'ok' : 'lock'}">⭐${s.needStars} 解锁</span>`;
        else action = `<span class="tag price ${canAfford(s.price) ? '' : 'poor'}"><i class="coin-ico"></i>${s.price}</span>`;
        return `<button class="skin-card ${equipped ? 'eq' : ''} ${previewing ? 'pv' : ''}" data-id="${s.id}">
          ${this.swatch(kind, s)}<b>${s.name}</b>${action}</button>`;
      })
      .join('')}</div>
      <div class="skin-tip">点击${kind === 'cat' ? '角色' : '雪板'}可在上方预览；再点一次购买或装备</div>`;
    list.querySelectorAll('.skin-card').forEach((b) => b.addEventListener('click', () => this.onSkin(kind, b.dataset.id)));
    if (kind === 'cat') this.fillThumbs(list);
  }

  /**
   * 角色头像：用 3D 模型渲染成小图片。第一次生成要一点时间，
   * 所以每帧只生成一个，避免打开商店时卡顿
   * @param {HTMLElement} list 商店列表容器
   */
  fillThumbs(list) {
    const imgs = [...list.querySelectorAll('img.thumb:not([src])')];
    const step = () => {
      const img = imgs.shift();
      if (!img || !img.isConnected) return;
      img.src = this.game.thumb(img.dataset.id);
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /**
   * 外观小图：角色用 3D 头像（已缓存的直接显示），雪板用 CSS 画的小图
   * @param {'cat'|'ski'} kind 类型 @param {object} s 外观配置
   */
  swatch(kind, s) {
    if (kind === 'cat') {
      const src = this.game.thumbCached(s.id);
      return `<span class="sw-thumb"><img class="thumb" data-id="${s.id}" ${src ? `src="${src}"` : ''} alt="" /></span>`;
    }
    return `<span class="sw-ski sw-${s.pattern}" style="--c:${hex(s.color)}"><i></i><i></i></span>`;
  }

  /**
   * 点击外观：第一次点击预览，再次点击购买/装备
   * @param {'cat'|'ski'} kind @param {string} id
   */
  onSkin(kind, id) {
    const list = kind === 'cat' ? CAT_SKINS : SKI_SKINS;
    const s = list.find((x) => x.id === id);
    const owned = save.owned[kind].includes(id);
    const isPreviewing = this.preview && this.preview.kind === kind && this.preview.id === id;
    /** 买到/解锁后：加入已拥有并装备 */
    const obtain = () => {
      save.owned[kind].push(id);
      save.equipped[kind] = id;
      persist();
      this.preview = null;
      this.game.rebuildCat();
      sfx.buy();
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
      const catId = kind === 'cat' ? id : save.equipped.cat;
      const skiId = kind === 'ski' ? id : save.equipped.ski;
      this.game.rebuildCat(catId, skiId);
    } else if (s.needStars) {
      // 星星解锁款
      if (totalStars() >= s.needStars) obtain();
      else {
        sfx.error();
        hud.toast(`还需要 ${s.needStars - totalStars()} 颗星`, 'bad');
      }
    } else if (spend(s.price)) {
      obtain();
    } else {
      sfx.error();
      this.flashCoins();
    }
    this.renderShop();
  }

  /**
   * 购买道具
   * @param {string} k 道具 key
   */
  buyItem(k) {
    const it = ITEMS[k];
    if (!spend(it.price)) {
      sfx.error();
      this.flashCoins();
      return;
    }
    save.items[k]++;
    save.carry[k] = true; // 买了默认带上
    persist();
    sfx.buy();
    this.renderShop();
  }

  // -----------------------------------------------------------
  // 每日福利：签到 + 任务
  // -----------------------------------------------------------

  /** 打开每日福利弹窗 */
  openDaily() {
    ensureDaily();
    this.renderDaily();
    this.openModal('daily');
  }

  /** 渲染签到格子和任务列表 */
  renderDaily() {
    const day = signinDay(); // 下一次签到是本轮第几天（0~6）
    const can = canSignin();
    // 今天已签过时，“今天”那格是刚签完的前一格
    const todayIdx = can ? day : (day + SIGNIN_REWARDS.length - 1) % SIGNIN_REWARDS.length;
    $('signinGrid').innerHTML = SIGNIN_REWARDS.map((r, i) => {
      // 本轮里在“今天”之前的格子都已领过；今天已签时，今天那格也算已领
      const claimed = i < todayIdx || (!can && i === todayIdx);
      const isToday = i === todayIdx;
      return `<div class="si-cell ${claimed ? 'done' : ''} ${isToday && can ? 'today' : ''} ${i === 6 ? 'big' : ''}">
        <small>第${i + 1}天</small><div class="si-rw">${rewardHTML(r)}</div>${claimed ? '<i class="si-ok">✓</i>' : ''}</div>`;
    }).join('');
    $('signinBtn').disabled = !can;
    $('signinBtn').textContent = can ? '签到领取' : '今日已签到，明天再来';
    $('signinTip').textContent = `累计 ${save.signin.count} 天`;

    $('taskList').innerHTML = save.daily.tasks.map((t, i) => {
      const info = taskInfo(t);
      const pct = Math.round((t.progress / t.goal) * 100);
      const btn = t.claimed
        ? '<button class="btn small ghost" disabled>已领取</button>'
        : info.done
          ? `<button class="btn small primary claim" data-i="${i}">领取</button>`
          : `<span class="task-num">${t.progress}/${t.goal}</span>`;
      return `<div class="task ${t.claimed ? 'claimed' : ''}">
        <div class="task-main"><b>${info.text}</b><div class="task-bar"><i style="width:${pct}%"></i></div></div>
        <div class="task-side"><div class="task-rw">${rewardHTML(info.reward)}</div>${btn}</div></div>`;
    }).join('');
    $('taskList').querySelectorAll('.claim').forEach((b) =>
      b.addEventListener('click', () => {
        const r = claimTask(Number(b.dataset.i));
        if (r) {
          sfx.reward();
          hud.toast('领取成功！', 'gold');
        }
        this.renderDaily();
        this.refreshCoins();
      })
    );
  }

  /** 点击签到 */
  doSignin() {
    const r = claimSignin();
    if (!r) return;
    sfx.reward();
    hud.toast('签到成功！', 'gold');
    this.renderDaily();
    this.refreshCoins();
  }

  // -----------------------------------------------------------
  // 暂停 / 设置
  // -----------------------------------------------------------

  /** 暂停 */
  pause() {
    if (this.game.mode !== 'slide' && this.game.mode !== 'aim') return;
    this.game.setPaused(true);
    this.openModal('pause');
  }

  /** 继续 */
  resume() {
    this.closeModal('pause');
    this.game.setPaused(false);
  }

  /** 渲染设置弹窗 */
  renderSettings() {
    $('soundToggle').textContent = save.sound ? '开' : '关';
    $('soundToggle').classList.toggle('off', !save.sound);
    $('redeemInput').value = '';
  }

  /** 口令兑换：输入内容去掉首尾空格后与 config.REDEEM_CODES 匹配 */
  redeem() {
    const input = $('redeemInput');
    const code = input.value.trim();
    input.blur(); // 收起手机键盘
    if (!code) return;
    const def = REDEEM_CODES[code];
    if (!def) {
      sfx.error();
      hud.toast('口令无效', 'bad');
      return;
    }
    if (save.redeemed.includes(code)) {
      hud.toast('这个口令已经兑换过啦', 'gold');
      return;
    }
    if (def.type === 'infinite') save.infinite = true;
    save.redeemed.push(code);
    persist();
    sfx.reward();
    hud.toast(def.msg, 'gold');
    input.value = '';
    this.renderHub();
  }

  // -----------------------------------------------------------
  // 结算
  // -----------------------------------------------------------

  /**
   * 显示结算弹窗
   * @param {object} r 结算结果（game.settle 的返回值）
   */
  showResult(r) {
    hud.show(false);
    $('resTitle').textContent = REASON_TEXT[r.reason] || '本局结束';
    $('result').classList.toggle('win', r.finished);
    // 星星逐个点亮
    const stars = $('resStars').children;
    [...stars].forEach((s, i) => {
      s.classList.remove('on');
      if (i < r.stars) setTimeout(() => {
        s.classList.add('on');
        sfx.star(i);
      }, 400 + i * 300);
    });
    $('resDist').textContent = `${r.dist} / ${r.total} 米`;
    $('resCoinsPicked').textContent = `×${r.coinCount}`;
    $('resFish').textContent = `${r.fishCount} / 3`;
    $('resEarn').textContent = `+${r.coins}`;
    $('resTip').textContent = r.finished
      ? r.stars < 3
        ? '吃到全部 3 条小鱼干就能拿满三星！'
        : '完美！三星通关！'
      : r.reason === 'fall'
        ? '冲上跳台前速度要够快，也可以升级弹弓、雪板或带上火箭'
        : '用金币升级弹弓和雪板，就能滑得更远！';
    $('resNext').style.display = r.finished && !r.isLast ? '' : 'none';
    $('resRetry').classList.toggle('primary', !r.finished);
    this.openModal('result');
  }

  /** 下一关 */
  nextLevel() {
    this.closeModal('result');
    const id = Math.min(LEVEL_COUNT, this.game.levelId + 1);
    save.current = id;
    persist();
    this.game.loadLevel(id);
    this.toHub();
  }
}

// 方便调试：控制台里可以查看今天的日期口径
export { today };
