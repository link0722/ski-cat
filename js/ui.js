// =============================================================
// ui.js —— 菜单界面：主页（升级卡片、道具携带）、选关、商店（道具/猫咪/雪板）、
//          结算弹窗、暂停、设置
// =============================================================
import {
  UPGRADES, UPGRADE_KEYS, upgradeCost, ITEMS, ITEM_KEYS, CAT_SKINS, SKI_SKINS, CHAPTERS,
} from './config.js';
import { LEVEL_COUNT, PER_CHAPTER } from './levels.js';
import { save, persist, totalStars, resetSave } from './storage.js';
import { sfx, setEnabled } from './audio.js';
import { hud } from './hud.js';

const $ = (id) => document.getElementById(id);

/** 升级卡片上的小图标（内联 SVG） */
const UPG_ICON = {
  sling: '<svg viewBox="0 0 48 48"><path d="M14 6v14c0 6 4 10 10 10s10-4 10-10V6" fill="none" stroke="#a0612c" stroke-width="5" stroke-linecap="round"/><path d="M24 30v14" stroke="#a0612c" stroke-width="6" stroke-linecap="round"/><path d="M14 10q10 10 20 0" fill="none" stroke="#e53935" stroke-width="2.5"/></svg>',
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

  /** 渲染主页：金币、星星、关卡名、携带道具、升级卡片 */
  renderHub() {
    $('hubCoins').textContent = save.coins;
    $('hubStars').textContent = `${totalStars()}/${LEVEL_COUNT * 3}`;
    const id = this.game.levelId;
    const ch = CHAPTERS[Math.floor((id - 1) / PER_CHAPTER)];
    $('hubLevel').textContent = `关卡 ${id}`;
    $('hubChapter').textContent = `第${ch.id}章 · ${ch.name}`;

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

    // —— 升级卡片 ——
    $('upgradeRow').innerHTML = UPGRADE_KEYS.map((k) => {
      const u = UPGRADES[k];
      const lv = save.upgrades[k];
      const max = lv >= u.max;
      const cost = max ? 0 : upgradeCost(k, lv);
      const pips = Array.from({ length: u.max }, (_, i) => `<i class="${i < lv ? 'on' : ''}"></i>`).join('');
      return `<div class="upg upg-${k}">
        <div class="upg-head"><b>${u.name}</b><span class="lv">${lv}</span></div>
        <div class="upg-icon">${UPG_ICON[k]}</div>
        <div class="upg-desc">${u.desc}</div>
        <div class="pips">${pips}</div>
        <button class="upg-btn ${max ? 'max' : save.coins >= cost ? '' : 'poor'}" data-k="${k}">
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

  /**
   * 购买升级
   * @param {string} k 升级项
   */
  buyUpgrade(k) {
    const lv = save.upgrades[k];
    if (lv >= UPGRADES[k].max) return;
    const cost = upgradeCost(k, lv);
    if (save.coins < cost) {
      sfx.error();
      this.flashCoins();
      return;
    }
    save.coins -= cost;
    save.upgrades[k]++;
    persist();
    sfx.buy();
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
  // 选关
  // -----------------------------------------------------------

  /** 打开选关面板 */
  openLevels() {
    $('hub').classList.remove('show');
    const list = $('levelList');
    list.innerHTML = CHAPTERS.map((ch, ci) => {
      const btns = Array.from({ length: PER_CHAPTER }, (_, k) => {
        const id = ci * PER_CHAPTER + k + 1;
        if (id > LEVEL_COUNT) return '';
        const locked = id > save.unlocked;
        const st = save.stars[id] || 0;
        const stars = [0, 1, 2].map((i) => `<i class="${i < st ? 'on' : ''}">★</i>`).join('');
        return `<button class="lv-btn ${locked ? 'locked' : ''} ${id === this.game.levelId ? 'cur' : ''}" data-id="${id}" ${locked ? 'disabled' : ''}>
          ${locked ? '<span class="lock">🔒</span>' : `<span class="num">${id}</span><span class="stars">${stars}</span>`}</button>`;
      }).join('');
      return `<div class="chapter ch${ch.id}"><div class="ch-title">第${ch.id}章 · ${ch.name}</div><div class="lv-grid">${btns}</div></div>`;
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
  }

  // -----------------------------------------------------------
  // 商店
  // -----------------------------------------------------------

  /** 打开商店（底部抽屉，上方能看到猫在转圈展示） */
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
    $('shopCoins').textContent = save.coins;
    document.querySelectorAll('#shop .tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === this.shopTab));
    const list = $('shopList');
    if (this.shopTab === 'items') {
      list.innerHTML = ITEM_KEYS.map((k) => {
        const it = ITEMS[k];
        return `<div class="shop-card item">
          <div class="sc-icon">${it.icon}</div>
          <div class="sc-info"><b>${it.name}</b><small>${it.desc}</small><small class="own">拥有 ×${save.items[k]}</small></div>
          <button class="buy-btn ${save.coins >= it.price ? '' : 'poor'}" data-k="${k}"><i class="coin-ico"></i>${it.price}</button></div>`;
      }).join('');
      list.querySelectorAll('.buy-btn').forEach((b) => b.addEventListener('click', () => this.buyItem(b.dataset.k)));
    } else {
      const kind = this.shopTab; // 'cat' | 'ski'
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
          else action = `<span class="tag price ${save.coins >= s.price ? '' : 'poor'}"><i class="coin-ico"></i>${s.price}</span>`;
          return `<button class="skin-card ${equipped ? 'eq' : ''} ${previewing ? 'pv' : ''}" data-id="${s.id}">
            ${this.swatch(kind, s)}<b>${s.name}</b>${action}</button>`;
        })
        .join('')}</div>
        <div class="skin-tip">点击外观可在上方预览；再点一次购买或装备</div>`;
      list.querySelectorAll('.skin-card').forEach((b) => b.addEventListener('click', () => this.onSkin(kind, b.dataset.id)));
    }
  }

  /**
   * 外观色块预览（CSS 画的小图）
   * @param {'cat'|'ski'} kind 类型 @param {object} s 外观配置
   */
  swatch(kind, s) {
    const hex = (n) => '#' + n.toString(16).padStart(6, '0');
    if (kind === 'cat') {
      return `<span class="sw-cat" style="--body:${hex(s.body)};--point:${hex(s.point)};--scarf:${hex(s.scarf)}">
        <i class="ear l"></i><i class="ear r"></i><i class="face"></i><i class="mask"></i><i class="eye l"></i><i class="eye r"></i><i class="scarf"></i>
        <em class="acc acc-${s.acc}"></em></span>`;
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
      if (totalStars() >= s.needStars) {
        save.owned[kind].push(id);
        save.equipped[kind] = id;
        persist();
        this.preview = null;
        this.game.rebuildCat();
        sfx.buy();
      } else {
        sfx.error();
        hud.toast(`还需要 ${s.needStars - totalStars()} 颗星`, 'bad');
      }
    } else if (save.coins >= s.price) {
      save.coins -= s.price;
      save.owned[kind].push(id);
      save.equipped[kind] = id;
      persist();
      this.preview = null;
      this.game.rebuildCat();
      sfx.buy();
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
    if (save.coins < it.price) {
      sfx.error();
      this.flashCoins();
      return;
    }
    save.coins -= it.price;
    save.items[k]++;
    save.carry[k] = true; // 买了默认带上
    persist();
    sfx.buy();
    this.renderShop();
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
