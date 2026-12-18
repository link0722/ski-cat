// =============================================================
// platform/weixin.js —— 微信小游戏平台
// 字段和含义见 web.js，这里全部换成微信的接口（wx.*）。
// 小游戏没有 DOM、没有 window，所有能力都必须走 wx.*。
// =============================================================

/** 转发出去的卡片标题 */
const SHARE_TITLE = '暹罗猫滑雪：用弹弓把猫发射出去，一路滑到终点！';

/** 上屏画布：wx.createCanvas() 第一次调用返回的就是它，之后再调得到的都是离屏画布 */
let screenCanvas = null;
/** 读一次就缓存的系统信息 */
let info = null;

/** 取系统信息（窗口尺寸、像素比、安全区都在里面） */
function systemInfo() {
  if (!info) info = wx.getSystemInfoSync();
  return info;
}

/**
 * 时钟。定下来就不再换：帧间隔靠它相减算出来，中途换表会跳一下。
 * 优先用和浏览器同名的 performance.now()，没有再用微信的性能接口，都没有就退回系统时间。
 */
const now = (() => {
  if (typeof performance !== 'undefined' && performance && typeof performance.now === 'function') return () => performance.now();
  if (typeof wx.getPerformance === 'function') {
    const perf = wx.getPerformance();
    if (perf && typeof perf.now === 'function') return () => perf.now();
  }
  return () => Date.now();
})();

/**
 * 把一个触点整理成 { id, x, y }（CSS 像素）
 * 新基础库给的是 clientX/clientY，老版本是 x/y，都没有时退回屏幕坐标（全屏游戏里两者相等）
 */
const point = (t) => ({ id: t.identifier, x: t.clientX ?? t.x ?? t.screenX, y: t.clientY ?? t.y ?? t.screenY });

export const platform = {
  name: 'weixin',

  /** 这个平台的 WebAudio 是标准实现：滤波器、按时间表调度都支持 */
  audio: { schedule: true, filter: true },

  /** 开发环境：小游戏包永远是正式环境，调试面板和调试快捷键都不可用 */
  dev: false,

  /** 环境不支持 WebGL2 时给玩家看的提示 */
  hint: ['请把微信升级到最新版后再试', 'iPhone 需要 iOS 15 以上的系统'],

  /** 上屏画布（3D 和界面都画在它上面） */
  getScreenCanvas() {
    if (!screenCanvas) screenCanvas = wx.createCanvas();
    return screenCanvas;
  },

  /** 新建一个离屏画布：生成贴图、画界面都靠它 */
  createCanvas() {
    this.getScreenCanvas(); // 先确保上屏画布已经创建（只有第一次调用返回的是上屏画布）
    return wx.createCanvas();
  },

  getSize() {
    const s = systemInfo();
    const sa = s.safeArea; // 刘海和底部横条之外的可用区域
    return {
      width: s.windowWidth,
      height: s.windowHeight,
      pixelRatio: s.pixelRatio || 1,
      safeTop: sa ? sa.top : 0,
      safeBottom: sa ? s.screenHeight - sa.bottom : 0,
      safeLeft: sa ? sa.left : 0,
      safeRight: sa ? s.screenWidth - sa.right : 0,
    };
  },

  onResize(cb) {
    if (typeof wx.onWindowResize === 'function') wx.onWindowResize(cb);
  },

  /**
   * 注册触摸事件。changedTouches 里是这一次变化的那几个触点，拆开逐个通知
   * @param {(type:'down'|'move'|'up'|'cancel', p:{id:number, x:number, y:number}) => void} cb
   */
  onPointer(cb) {
    const emit = (type) => (e) => {
      for (const t of e.changedTouches || []) cb(type, point(t));
    };
    wx.onTouchStart(emit('down'));
    wx.onTouchMove(emit('move'));
    wx.onTouchEnd(emit('up'));
    wx.onTouchCancel(emit('cancel'));
  },

  /** 微信的 WebAudio 和网页写法一致，audio.js 可以原样用 */
  createAudioContext() {
    return typeof wx.createWebAudioContext === 'function' ? wx.createWebAudioContext() : null;
  },

  storageGet(key) {
    try {
      const v = wx.getStorageSync(key);
      return v === '' ? null : v; // 没有这条存档时微信返回空字符串
    } catch (e) {
      console.warn('读取存档失败', e);
      return null;
    }
  },

  storageSet(key, val) {
    try {
      wx.setStorageSync(key, val);
    } catch (e) {
      console.warn('保存存档失败', e);
    }
  },

  now,

  vibrate(ms) {
    try {
      if (ms > 20) wx.vibrateLong();
      else if (typeof wx.vibrateShort === 'function') wx.vibrateShort({ type: 'light' });
    } catch (e) {
      // 机型不支持震动：忽略
    }
  },

  onHide(cb) {
    wx.onHide(cb);
  },

  /**
   * 弹出键盘让玩家输入一句话
   * @param {{title:string, placeholder?:string, maxLength?:number}} o
   * @returns {Promise<string|null>} 按了“完成”返回输入的内容；键盘别的方式收起时返回 null
   */
  requestText(o) {
    return new Promise((resolve) => {
      let value = '';
      const done = (v) => {
        // 用完把监听拆掉，再把键盘收起来
        if (wx.offKeyboardInput) wx.offKeyboardInput(onInput);
        if (wx.offKeyboardConfirm) wx.offKeyboardConfirm(onConfirm);
        if (wx.offKeyboardComplete) wx.offKeyboardComplete(onComplete);
        if (wx.hideKeyboard) wx.hideKeyboard();
        resolve(v);
      };
      const onInput = (e) => (value = e.value);
      const onConfirm = (e) => done(e && e.value != null ? e.value : value);
      const onComplete = () => done(null);
      wx.onKeyboardInput(onInput);
      wx.onKeyboardConfirm(onConfirm);
      wx.onKeyboardComplete(onComplete);
      wx.showKeyboard({
        defaultValue: '',
        placeholder: o.placeholder || '',
        maxLength: o.maxLength || 140,
        multiple: false,
        confirmHold: false,
        confirmType: 'done',
      });
    });
  },

  /** 启动时调一次：打开右上角菜单里的“转发”，转发出去的是游戏卡片 */
  setUp() {
    try {
      wx.showShareMenu({ withShareTicket: false, menus: ['shareAppMessage', 'shareTimeline'] });
    } catch (e) {
      // 低版本基础库不支持：忽略
    }
    try {
      wx.onShareAppMessage(() => ({ title: SHARE_TITLE }));
    } catch (e) {
      // 同上
    }
  },
};
