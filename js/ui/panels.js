// =============================================================
// panels.js —— 两个次要面板的内容：每日福利（签到 + 任务）、设置
// 由 ui.js 的弹窗调用：这里只负责“画”，状态和动作都走传入的 ui。
// =============================================================
import { SIGNIN_REWARDS, RECHARGE_PACKS } from '../core/config.js';
import { save, persist, addDiamonds, diamondText } from '../core/storage.js';
import { sfx, setEnabled, setBgmEnabled } from '../audio.js';
import { taskInfo, claimTask, canSignin, signinDay, claimSignin, rewardParts } from '../core/daily.js';
import { box, button, diagOf, measure, pill, roundButton, roundRect, row, smallButtonRect, text } from './draw.js';
import { hot, tap } from './kit.js';
import { VERSION } from '../version.js';

/**
 * 每日福利：7 天签到 + 今天的 3 个任务
 * @param {object} ui 界面（ui.js 的 UI 实例）
 * @param {CanvasRenderingContext2D} c @param {number} cw 内容区宽度
 * @param {object|null} L 弹窗卡片图层；量尺寸时为 null
 * @param {Function} repaint 内容变了之后重画整张卡片
 * @returns {number} 内容高度
 */
export function paintDaily(ui, c, cw, L, repaint) {
  // 关闭按钮和标题
  roundButton(c, cw - 18, 18, 18, '✕', { size: 16 });
  hot(L, cw - 40, 0, 40, 40, tap(() => { ui.closeAll(); ui.renderHub(); }));
  let y = 26;
  text(c, '每日福利', cw / 2, y, { size: 28 });
  y += 22 + 16;

  // —— 每日签到 ——
  const day = signinDay();
  const can = canSignin();
  // 今天已签过时，“今天”那格是刚签完的前一格
  const todayIdx = can ? day : (day + SIGNIN_REWARDS.length - 1) % SIGNIN_REWARDS.length;
  text(c, '每日签到', 2, y + 8, { size: 16, outline: false, align: 'left' });
  text(c, `累计 ${save.signin.count} 天`, 2 + measure(c, '每日签到', 16) + 8, y + 9, { size: 11, outline: false, weight: 700, color: 'rgba(255, 255, 255, .8)', align: 'left' });
  y += 18 + 10;
  // 7 个格子排成 4 列，第 7 天的大奖励占两列
  const gap = 6;
  const cellW = (cw - gap * 3) / 4;
  const cellH = 72;
  SIGNIN_REWARDS.forEach((r, i) => {
    const last = i === SIGNIN_REWARDS.length - 1;
    const w = last ? cellW * 2 + gap : cellW;
    const x = (last ? 2 : i) * (cellW + gap);
    const yy = y + Math.floor(i / 4) * (cellH + gap);
    const claimed = i < todayIdx || (!can && i === todayIdx); // “今天”之前的都已领过
    c.save();
    if (claimed) c.globalAlpha = 0.55;
    box(c, x, yy, w, cellH, 12, last ? ['#fff7d6', '#ffe08a'] : 'rgba(255, 255, 255, .92)');
    if (!claimed && i === todayIdx) {
      // 今天要签的那格：描一圈金边
      c.lineWidth = 3;
      c.strokeStyle = '#ffd54f';
      roundRect(c, x - 1.5, yy - 1.5, w + 3, cellH + 3, 13.5);
      c.stroke();
    }
    text(c, `第${i + 1}天`, x + w / 2, yy + 14, { size: 10, outline: false, weight: 800, color: '#5a7290' });
    if (claimed) text(c, '✓', x + w / 2, yy + 44, { size: 30, outline: false, color: '#00c853' });
    else row(c, rewardParts(r, { size: 13 }), x + w / 2, yy + 43);
    c.restore();
  });
  y += cellH * 2 + gap + 10;
  // 签到按钮
  c.save();
  if (!can) c.globalAlpha = 0.85;
  button(c, 0, y, cw, 48, can ? '签到领取' : '今日已签到，明天再来', 'primary', { size: can ? 20 : 16 });
  c.restore();
  if (can) {
    hot(L, 0, y, cw, 48, () => {
      if (claimSignin()) {
        sfx.reward();
        ui.hud.toast('签到成功！', 'gold');
      }
      repaint();
    });
  }
  y += 48 + 20;

  // —— 今日任务 ——
  text(c, '今日任务', 2, y + 8, { size: 16, outline: false, align: 'left' });
  text(c, '每天 0 点刷新', 2 + measure(c, '今日任务', 16) + 8, y + 9, { size: 11, outline: false, weight: 700, color: 'rgba(255, 255, 255, .8)', align: 'left' });
  y += 18 + 10;
  const sideCx = cw - 10 - 36; // 右边一列（奖励、按钮）的中心
  save.daily.tasks.forEach((t, i) => {
    const info = taskInfo(t);
    const h = 64;
    c.save();
    if (t.claimed) c.globalAlpha = 0.55;
    box(c, 0, y, cw, h, 14, 'rgba(255, 255, 255, .94)');
    text(c, info.text, 10, y + 21, { size: 14, outline: false, color: '#1b3b66', align: 'left' });
    const barW = cw - 20 - 86;
    box(c, 10, y + 40, barW, 8, 4, '#dfe9f5');
    const pct = Math.min(1, t.progress / t.goal);
    if (pct > 0) box(c, 10, y + 40, Math.max(8, barW * pct), 8, 4, ['#4fc3f7', '#00c853']);
    row(c, rewardParts(info.reward, { size: 13 }), sideCx, y + 20);
    if (t.claimed) {
      button(c, sideCx - 33, y + 32, 66, 28, '已领取', 'ghost', { small: true, off: true, size: 13 });
    } else if (info.done) {
      button(c, sideCx - 33, y + 32, 66, 28, '领取', 'primary', { small: true, size: 14 });
      hot(L, sideCx - 33, y + 32, 66, 28, tap(() => {
        if (claimTask(i)) {
          sfx.reward();
          ui.hud.toast('领取成功！', 'gold');
        }
        ui.refreshCoins();
        repaint();
      }));
    } else {
      text(c, `${t.progress}/${t.goal}`, sideCx, y + 46, { size: 13, outline: false, weight: 900, color: '#5a7290' });
    }
    c.restore();
    y += h + 8;
  });
  return y - 4;
}

/**
 * 设置：音效开关、操作说明、口令兑换、重置进度
 * @param {object} ui @param {CanvasRenderingContext2D} c @param {number} cw 内容区宽度
 * @param {object|null} L @param {Function} repaint
 * @returns {number} 内容高度
 */
export function paintSettings(ui, c, cw, L, repaint) {
  let y = 26;
  text(c, '设置', cw / 2, y, { size: 28 });
  y += 22 + 16;
  /** 一行设置：深色圆角底，左边是名字，右边的控件交给 right 画（参数是这一行的顶边） */
  const row_ = (label, h, right) => {
    box(c, 0, y, cw, h, 14, 'rgba(0, 0, 0, .18)');
    text(c, label, 12, y + h / 2, { size: 17, outline: false, align: 'left' });
    if (right) right(y);
    y += h + 8;
  };

  // 音效开关
  row_('音效', 40, (t) => {
    const sx = cw - 12 - 64;
    box(c, sx, t + 6, 64, 28, 14, save.sound ? '#00c853' : '#78909c');
    text(c, save.sound ? '开' : '关', sx + 32, t + 21, { size: 16, outline: false });
    hot(L, sx, t + 6, 64, 28, () => {
      save.sound = !save.sound;
      setEnabled(save.sound);
      persist();
      repaint();
    });
  });
  // 背景音乐开关
  row_('背景音乐', 40, (t) => {
    const sx = cw - 12 - 64;
    box(c, sx, t + 6, 64, 28, 14, save.bgm ? '#00c853' : '#78909c');
    text(c, save.bgm ? '开' : '关', sx + 32, t + 21, { size: 16, outline: false });
    hot(L, sx, t + 6, 64, 28, () => {
      save.bgm = !save.bgm;
      setBgmEnabled(save.bgm);
      persist();
      repaint();
    });
  });
  // 独立跳跃键开关（默认开启，短按起跳 / 长按空中空翻）
  row_('独立跳跃键', 40, (t) => {
    const sx = cw - 12 - 64;
    box(c, sx, t + 6, 64, 28, 14, save.jumpBtn ? '#00c853' : '#78909c');
    text(c, save.jumpBtn ? '开' : '关', sx + 32, t + 21, { size: 16, outline: false });
    hot(L, sx, t + 6, 64, 28, () => {
      save.jumpBtn = !save.jumpBtn;
      persist();
      ui.hud.refresh();
      repaint();
    });
  });
  // 跳跃键位置：左 / 右（默认左侧，左右手分工更均衡）
  row_('跳跃键位置', 40, (t) => {
    const sx = cw - 12 - 74;
    const isLeft = save.jumpSide !== 'right';
    box(c, sx, t + 6, 74, 28, 14, isLeft ? '#1e88e5' : '#00897b');
    text(c, isLeft ? '左侧' : '右侧', sx + 37, t + 21, { size: 14, outline: false });
    hot(L, sx, t + 6, 74, 28, () => {
      save.jumpSide = isLeft ? 'right' : 'left';
      persist();
      ui.hud.relayoutJump();
      repaint();
    });
  });
  // 操作说明
  row_('操作说明', 78, (t) => {
    [
      '起点：下拉至金色完美区松手触发完美弹射',
      '滑行：左右转向 · 上推俯冲加速 · 下拉急刹',
      '跳跃：跳跃键/空格短按起跳，长按触发空中空翻',
    ].forEach((ln, i) =>
      text(c, ln, cw - 12, t + 20 + i * 19, { size: 11, outline: false, weight: 700, color: 'rgba(255, 255, 255, .92)', align: 'right' }));
  });
  // 口令兑换：弹出一个输入框
  row_('口令兑换', 42, (t) => {
    const b = smallButtonRect(c, 0, t + 5, '输入口令');
    b.x = cw - 12 - b.w;
    button(c, b.x, b.y, b.w, b.h, '输入口令', 'primary', { small: true });
    hot(L, b.x, b.y, b.w, b.h, tap(() => ui.askRedeem()));
  });
  // 进度
  row_('进度', 42, (t) => {
    const bw = measure(c, '重置进度', 15) + 28;
    button(c, cw - 12 - bw, t + 5, bw, 31, '重置进度', 'danger', { small: true });
    hot(L, cw - 12 - bw, t + 5, bw, 31, tap(() => ui.openConfirm()));
  });

  y += 2;
  button(c, 0, y, cw, 50, '好的', 'primary');
  hot(L, 0, y, cw, 50, tap(() => ui.closeAll()));
  y += 50 + 10;
  text(c, `暹罗猫滑雪 v${VERSION}`, cw / 2, y + 6, { size: 11, outline: false, color: 'rgba(255, 255, 255, .7)' });
  return y + 16;
}

/**
 * 钻石充值面板（钻石唯一常规获取渠道；当前为演示充值，后续可直接接入微信/抖音小游戏支付）
 * @param {object} ui @param {CanvasRenderingContext2D} c @param {number} cw 内容区宽度
 * @param {object|null} L @param {Function} repaint
 * @returns {number} 内容高度
 */
export function paintRecharge(ui, c, cw, L, repaint) {
  roundButton(c, cw - 18, 18, 18, '✕', { size: 16 });
  hot(L, cw - 40, 0, 40, 40, tap(() => ui.closeTop()));

  let y = 24;
  text(c, '钻石充值', cw / 2, y, { size: 26 });
  y += 26;

  // 当前余额胶囊
  pill(c, cw / 2, y + 10, [
    { t: 'text', s: '当前拥有', size: 12, color: '#cfe0ff' },
    { t: 'gap', size: 6 },
    { t: 'diamond', size: 15 },
    { t: 'gap', size: 4 },
    { t: 'text', s: diamondText(), size: 16, color: '#80e8ff' },
  ], { h: 28, bg: 'rgba(10, 25, 50, .45)', padX: 14, padL: 14 });
  y += 32;

  text(c, '高级角色、雪橇与雪场地图需使用钻石解锁', cw / 2, y, {
    size: 11, outline: false, weight: 700, color: '#d8ecff',
  });
  y += 16;

  // 4 个充值档位（2 × 2 精致卡片）
  const gap = 10;
  const cardW = (cw - gap) / 2;
  const cardH = 122;
  RECHARGE_PACKS.forEach((p, i) => {
    const x = (i % 2) * (cardW + gap);
    const yy = y + Math.floor(i / 2) * (cardH + gap);
    box(c, x, yy, cardW, cardH, 16, '#ffffff', { border: 2.5, borderColor: '#bfe6ff' });

    // 顶栏渐变 + 优惠标签
    c.save();
    roundRect(c, x + 2, yy + 2, cardW - 4, 30, 14);
    c.clip();
    c.fillStyle = diagOf(c, p.color, x, yy, cardW, 30);
    c.fillRect(x, yy, cardW, 30);
    c.restore();
    text(c, p.title, x + 10, yy + 17, { size: 12, outline: false, shadow: 1, align: 'left' });
    const tagW = measure(c, p.tag, 9) + 10;
    box(c, x + cardW - tagW - 6, yy + 8, tagW, 16, 8, 'rgba(0, 0, 0, .26)');
    text(c, p.tag, x + cardW - tagW / 2 - 6, yy + 16, { size: 9, outline: false, color: '#fff59d' });

    // 钻石数额
    row(c, [
      { t: 'diamond', size: 22 },
      { t: 'gap', size: 5 },
      { t: 'text', s: `+${p.diamonds}`, size: 22, color: '#0277bd' },
    ], x + cardW / 2, yy + 56);

    // 底部充值按钮
    const bx = x + 10, by = yy + 82, bw = cardW - 20, bh = 30;
    box(c, bx, by, bw, bh, 12, '#01579b');
    box(c, bx, by, bw, bh - 3, 12, ['#4fc3f7', '#0288d1']);
    text(c, `¥ ${p.rmb}`, x + cardW / 2, by + 13, { size: 15, outline: false, shadow: 1 });

    hot(L, x, yy, cardW, cardH, tap(() => {
      addDiamonds(p.diamonds);
      persist();
      sfx.reward();
      ui.hud.toast(`充值成功！获得 +${p.diamonds} 钻石`, 'gold');
      ui.refreshCoins();
      repaint();
    }));
  });

  y += cardH * 2 + gap + 12;
  text(c, '演示充值模式 · 正式上线可对接微信/抖音小游戏支付', cw / 2, y, {
    size: 10, outline: false, weight: 700, color: 'rgba(255, 255, 255, .78)',
  });
  y += 16;
  button(c, 0, y, cw, 44, '完成', 'primary', { size: 18 });
  hot(L, 0, y, cw, 44, tap(() => ui.closeTop()));
  return y + 48;
}
