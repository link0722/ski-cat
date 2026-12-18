// =============================================================
// platform/douyin.js —— 抖音小游戏平台
// 字段和含义见 web.js，这里全部换成抖音的接口（tt.*）。
// 和微信大部分同名，下面这些地方不一样（都已经在各自的位置处理）：
//   - WebAudio：入口是 tt.getAudioContext()，没有滤波器节点，也没有
//     “按时间表调度”音量/频率的保证 —— 用 audio 字段声明，audio.js 会降级
//   - 触摸事件：文档只保证 screenX/screenY，没有 clientX/clientY
//   - 性能接口 tt.getPerformance().now() 的单位是微秒 —— 干脆用系统时间
//   - 键盘输入：tt.showModal 不能当输入框用，必须走键盘接口
//   - 上架必接：游戏里要有跳到侧边栏的调用（见 openSidebar）
// =============================================================

/** 分享出去的标题 */
const SHARE_TITLE = '暹罗猫滑雪：用弹弓把猫发射出去，一路滑到终点！';

/** 上屏画布：tt.createCanvas() 第一次调用返回的就是它，之后再调得到的都是离屏画布 */
let screenCanvas = null;
/** 读一次就缓存的系统信息 */
let info = null;

function systemInfo() {
  if (!info) info = tt.getSystemInfoSync();
  return info;
}

/** 时钟：固定用系统时间（单位毫秒）。定下来就不换，帧间隔靠它相减算出来 */
const now = () => Date.now();

/**
 * 把一个触点整理成 { id, x, y }
 * 有 clientX/clientY 最好；没有就用屏幕坐标——游戏是全屏的，两者相等
 */
const point = (t) => ({ id: t.identifier, x: t.clientX ?? t.screenX, y: t.clientY ?? t.screenY });

export const platform = {
  name: 'douyin',

  /** 抖音的 WebAudio 没有滤波器，也不保证能按时间表调度音量和频率：音效自动降级 */
  audio: { schedule: false, filter: false },

  /** 开发环境：小游戏包永远是正式环境，调试面板和调试快捷键都不可用 */
  dev: false,

  /** 环境不支持 WebGL2 时给玩家看的提示 */
  hint: ['请把抖音升级到最新版后再试'],

  /** 上屏画布（3D 和界面都画在它上面） */
  getScreenCanvas() {
    if (!screenCanvas) screenCanvas = tt.createCanvas();
    return screenCanvas;
  },

  /** 新建一个离屏画布：生成贴图、画界面都靠它 */
  createCanvas() {
    this.getScreenCanvas(); // 先确保上屏画布已经创建（只有第一次调用返回的是上屏画布）
    return tt.createCanvas();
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
    // 抖音没有窗口尺寸变化的通知；游戏锁竖屏，全屏运行，用不到
    void cb;
  },

  /**
   * 注册触摸事件。changedTouches 里是这一次变化的那几个触点，拆开逐个通知
   * @param {(type:'down'|'move'|'up'|'cancel', p:{id:number, x:number, y:number}) => void} cb
   */
  onPointer(cb) {
    const emit = (type) => (e) => {
      for (const t of e.changedTouches || []) cb(type, point(t));
    };
    tt.onTouchStart(emit('down'));
    tt.onTouchMove(emit('move'));
    tt.onTouchEnd(emit('up'));
    tt.onTouchCancel(emit('cancel'));
  },

  createAudioContext() {
    return typeof tt.getAudioContext === 'function' ? tt.getAudioContext() : null;
  },

  storageGet(key) {
    try {
      const v = tt.getStorageSync(key);
      return v === '' ? null : v; // 没有这条存档时返回空字符串
    } catch (e) {
      console.warn('读取存档失败', e);
      return null;
    }
  },

  storageSet(key, val) {
    try {
      tt.setStorageSync(key, val);
    } catch (e) {
      console.warn('保存存档失败', e);
    }
  },

  now,

  vibrate(ms) {
    try {
      if (ms > 20) tt.vibrateLong();
      else tt.vibrateShort();
    } catch (e) {
      // 机型不支持震动：忽略
    }
  },

  onHide(cb) {
    tt.onHide(cb);
  },

  /**
   * 弹出键盘让玩家输入一句话
   * @param {{placeholder?:string, maxLength?:number}} o
   * @returns {Promise<string|null>} 按了“确认”返回输入的内容；键盘别的方式收起时返回 null
   */
  requestText(o) {
    return new Promise((resolve) => {
      let value = '';
      const done = (v) => {
        // 用完把监听拆掉，再把键盘收起来
        if (tt.offKeyboardInput) tt.offKeyboardInput(onInput);
        if (tt.offKeyboardConfirm) tt.offKeyboardConfirm(onConfirm);
        if (tt.offKeyboardComplete) tt.offKeyboardComplete(onComplete);
        if (tt.hideKeyboard) tt.hideKeyboard();
        resolve(v);
      };
      const onInput = (e) => (value = e.value);
      const onConfirm = (e) => done(e && e.value != null ? e.value : value);
      const onComplete = () => done(null);
      tt.onKeyboardInput(onInput);
      tt.onKeyboardConfirm(onConfirm);
      tt.onKeyboardComplete(onComplete);
      tt.showKeyboard({
        defaultValue: '',
        placeholder: o.placeholder || '',
        maxLength: o.maxLength || 140,
        multiple: false,
        confirmHold: false,
        confirmType: 'done',
      });
    });
  },

  /** 启动时调一次：打开分享，转发出去的是游戏卡片 */
  setUp() {
    try {
      if (tt.showShareMenu) tt.showShareMenu();
    } catch (e) {
      // 低版本基础库不支持：忽略
    }
    try {
      if (tt.onShareAppMessage) tt.onShareAppMessage(() => ({ title: SHARE_TITLE, query: '' }));
    } catch (e) {
      // 同上
    }
  },

  /**
   * 跳到抖音的侧边栏。抖音把“支持侧边栏复访”列为上架必接项：
   * 代码里必须出现这个调用，否则上传会被审核预检拦下。
   */
  openSidebar() {
    return new Promise((resolve) => {
      if (!tt.navigateToScene) return resolve(false);
      tt.navigateToScene({ scene: 'sidebar', success: () => resolve(true), fail: () => resolve(false) });
      return undefined;
    });
  },
};
