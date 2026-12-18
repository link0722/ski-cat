// =============================================================
// platform/web.js —— 网页平台：直接用浏览器自己的能力
//
// 「平台层」是游戏代码和运行环境之间唯一的接缝：画布、屏幕、指针、
// 音频、存档、时钟这些都从这里拿，游戏代码里不直接出现 window / document。
// 换一个运行环境（微信小游戏、抖音小游戏）时只需要换掉这一个文件，
// 字段和含义必须和这里保持一致。
// =============================================================

/** 用来读取刘海屏安全区的探测元素（CSS 的 env() 没法直接读出数值，只能这样量） */
let safeProbe = null;

/** 读取 CSS env(safe-area-inset-*) 的某一个方向，单位px；拿不到时返回 0 */
function safeInset(side) {
  if (!safeProbe) {
    safeProbe = document.createElement('div');
    safeProbe.style.cssText =
      'position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;' +
      'padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom);' +
      'padding-left:env(safe-area-inset-left);padding-right:env(safe-area-inset-right);';
    document.documentElement.appendChild(safeProbe);
  }
  return parseFloat(getComputedStyle(safeProbe).getPropertyValue(`padding-${side}`)) || 0;
}

/** 输入框弹窗：第一次用到时才创建（见 requestText） */
let promptEl = null;

/**
 * 取输入框弹窗。网页上要调出手机键盘只能用真正的输入框，
 * 小游戏上对应的是各自的键盘接口
 */
function getTextPrompt() {
  if (promptEl) return promptEl;
  promptEl = document.createElement('div');
  promptEl.id = 'textPrompt';
  promptEl.innerHTML =
    '<form><h2></h2><input type="text" autocomplete="off" />' +
    '<div class="row"><button type="button" class="cancel">取消</button>' +
    '<button type="button" class="ok">确定</button></div></form>';
  document.body.appendChild(promptEl);
  return promptEl;
}

/** 把浏览器指针事件整理成游戏用的 { id, x, y }（CSS 像素） */
const point = (e) => ({ id: e.pointerId, x: e.clientX, y: e.clientY });

export const platform = {
  /** 平台名：'web' | 'weixin' | 'douyin'，调试和埋点时用来区分来源 */
  name: 'web',

  /** 浏览器的 WebAudio 是标准实现：滤波器、按时间表调度都支持（音效据此决定要不要降级） */
  audio: { schedule: true, filter: true },

  /**
   * 开发环境：网页在本机（npm run serve 打开的 localhost）才算。线上（GitHub Pages）是正式环境，
   * 调试面板和调试快捷键都不可用
   */
  dev: typeof location === 'undefined' ? false : ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) || location.protocol === 'file:',

  /** 上屏画布（3D 渲染用）。网页上就是 index.html 里的 <canvas id="game"> */
  getScreenCanvas() {
    return document.getElementById('game');
  },

  /** 新建一个离屏画布：用来生成贴图、画界面。可以反复调用，数量不限 */
  createCanvas() {
    return document.createElement('canvas');
  },

  /**
   * 屏幕信息，单位都是 CSS 像素
   * @returns {{width:number, height:number, pixelRatio:number,
   *            safeTop:number, safeBottom:number, safeLeft:number, safeRight:number}}
   */
  getSize() {
    const c = this.getScreenCanvas();
    return {
      width: c.clientWidth || window.innerWidth,
      height: c.clientHeight || window.innerHeight,
      pixelRatio: window.devicePixelRatio || 1,
      safeTop: safeInset('top'),
      safeBottom: safeInset('bottom'),
      safeLeft: safeInset('left'),
      safeRight: safeInset('right'),
    };
  },

  /** 屏幕尺寸变化（转屏、调整窗口）时调用 cb，没有参数，重新 getSize() 即可 */
  onResize(cb) {
    window.addEventListener('resize', cb);
  },

  /**
   * 注册指针事件。按下、移动、抬起、取消都走同一个回调
   * @param {(type:'down'|'move'|'up'|'cancel', p:{id:number, x:number, y:number}) => void} cb
   */
  onPointer(cb) {
    const screen = this.getScreenCanvas();
    // 按下只认落在 3D 画布上的那一下：网页上叠在画布上方的界面自己处理自己的点击
    window.addEventListener('pointerdown', (e) => screen === e.target && cb('down', point(e)), { passive: true });
    window.addEventListener('pointermove', (e) => cb('move', point(e)), { passive: true });
    window.addEventListener('pointerup', (e) => cb('up', point(e)), { passive: true });
    window.addEventListener('pointercancel', (e) => cb('cancel', point(e)), { passive: true });
  },

  /**
   * 注册键盘事件（只有网页有：电脑上调试用）
   * @param {(key:string, down:boolean) => void} cb key 是 e.key，down 为 true 表示按下
   */
  onKey(cb) {
    window.addEventListener('keydown', (e) => cb(e.key, true));
    window.addEventListener('keyup', (e) => cb(e.key, false));
  },

  /**
   * 新建一个 WebAudio 上下文；必须等用户第一次触摸之后才能出声（见 audio.js 的 unlock）
   * @returns {AudioContext|null} 浏览器不支持 WebAudio 时返回 null
   */
  createAudioContext() {
    const AC = window.AudioContext || window.webkitAudioContext;
    return AC ? new AC() : null;
  },

  /**
   * 读一条存档
   * @param {string} key 存档名
   * @returns {string|null} 存档内容；没有或读取失败时返回 null
   */
  storageGet(key) {
    try {
      return localStorage.getItem(key);
    } catch (e) {
      console.warn('读取存档失败', e);
      return null;
    }
  },

  /**
   * 写一条存档
   * @param {string} key 存档名
   * @param {string} val 存档内容
   */
  storageSet(key, val) {
    try {
      localStorage.setItem(key, val);
    } catch (e) {
      console.warn('保存存档失败', e);
    }
  },

  /** 当前时间戳（毫秒）。小游戏环境下 performance.now() 不一定可用，所以统一从这里拿 */
  now() {
    return performance.now();
  },

  /**
   * 短促震动
   * @param {number} ms 持续时间；平台不支持时什么都不做
   */
  vibrate(ms) {
    if (navigator.vibrate) navigator.vibrate(ms);
  },

  /** 游戏切到后台（锁屏、切 App、切标签页）时调用 cb */
  onHide(cb) {
    document.addEventListener('visibilitychange', () => document.hidden && cb());
  },

  /**
   * 弹出输入框让玩家输入一句话
   * @param {{title:string, placeholder?:string, maxLength?:number}} o
   * @returns {Promise<string|null>} 按了确定返回输入的内容；取消返回 null
   */
  requestText(o) {
    return new Promise((resolve) => {
      const el = getTextPrompt();
      const title = el.querySelector('h2');
      const input = el.querySelector('input');
      const done = (value) => {
        el.classList.remove('show');
        input.value = '';
        input.blur(); // 收起手机键盘
        resolve(value);
      };
      title.textContent = o.title || '';
      input.placeholder = o.placeholder || '';
      input.maxLength = o.maxLength || 140;
      el.querySelector('.ok').onclick = () => done(input.value);
      el.querySelector('.cancel').onclick = () => done(null);
      el.classList.add('show');
      input.focus();
    });
  },
};
