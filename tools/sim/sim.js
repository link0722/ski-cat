// =============================================================
// sim.js —— 在浏览器里模拟小游戏的运行环境
// 没装微信 / 抖音开发者工具时，用它快速检查小游戏包能不能跑起来：
// 把浏览器的能力包装成 wx / tt 的样子，再加载 dist/<平台>/game.js。
// 它只能验证“打包和代码逻辑没问题”；真机上的 WebGL、音频、字体渲染还得用开发者工具和真机确认。
//
// 用法：npm run serve，然后打开
//   http://localhost:8787/tools/sim/?target=weixin    模拟微信小游戏
//   http://localhost:8787/tools/sim/?target=douyin    模拟抖音小游戏
// 手机上试：电脑和手机连同一个 Wi-Fi，用 http://<电脑的局域网 IP>:8787/tools/sim/?target=weixin
// =============================================================
(function () {
  const badge = document.getElementById('badge');
  const target = new URLSearchParams(location.search).get('target') || 'weixin';
  if (target !== 'weixin' && target !== 'douyin') {
    badge.textContent = 'target 只能是 weixin 或 douyin';
    badge.classList.add('err');
    return;
  }
  badge.textContent = '模拟：' + (target === 'weixin' ? '微信小游戏' : '抖音小游戏');
  /** 小游戏代码抛了未接住的异常：显示在角标上 */
  window.addEventListener('error', (e) => {
    badge.classList.add('err');
    badge.textContent = '出错了：' + (e.message || e.error);
  });

  let screenCanvas = null; // 上屏画布：小游戏里创建的第一张画布
  let nextId = 100; // 小游戏用 identifier 区分手指，这里给每个按下的指针发一个
  const pointers = new Map(); // 浏览器 pointerId → { identifier, x, y }
  const touchHandlers = { down: [], move: [], up: [], cancel: [] };
  const keyboard = { input: [], confirm: [], complete: [], box: null };

  /** 活动着的触点（touches 字段用） */
  const allTouches = () => [...pointers.values()].map((p) => ({ identifier: p.identifier, clientX: p.x, clientY: p.y, screenX: p.x, screenY: p.y }));
  const emit = (type, changed) => touchHandlers[type].forEach((cb) => cb({ timeStamp: Date.now(), touches: allTouches(), changedTouches: changed }));

  /** 上屏画布收到指针事件后，翻译成小游戏的触摸事件 */
  function bindTouch(canvas) {
    canvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const p = { identifier: nextId++, x: e.clientX, y: e.clientY };
      pointers.set(e.pointerId, p);
      emit('down', allTouches().slice(-1));
    });
    window.addEventListener('pointermove', (e) => {
      const p = pointers.get(e.pointerId);
      if (!p) return;
      p.x = e.clientX;
      p.y = e.clientY;
      emit('move', [{ identifier: p.identifier, clientX: p.x, clientY: p.y, screenX: p.x, screenY: p.y }]);
    });
    const end = (type) => (e) => {
      const p = pointers.get(e.pointerId);
      if (!p) return;
      pointers.delete(e.pointerId);
      emit(type, [{ identifier: p.identifier, clientX: p.x, clientY: p.y, screenX: p.x, screenY: p.y }]);
    };
    window.addEventListener('pointerup', end('up'));
    window.addEventListener('pointercancel', end('cancel'));
  }

  // —— 模拟的软键盘：屏幕底部出现一条输入框，回车等于键盘上的“确认” ——
  function hideKeyboard() {
    if (!keyboard.box) return;
    keyboard.box.remove();
    keyboard.box = null;
    keyboard.complete.forEach((cb) => cb());
  }
  function showKeyboard(o) {
    hideKeyboard();
    const box = document.createElement('div');
    box.id = 'simKeyboard';
    const input = document.createElement('input');
    input.placeholder = o.placeholder || '';
    input.maxLength = o.maxLength || 140;
    const ok = document.createElement('button');
    ok.textContent = '确认';
    box.append(input, ok);
    document.body.appendChild(box);
    keyboard.box = box;
    input.addEventListener('input', () => keyboard.input.forEach((cb) => cb({ value: input.value })));
    const confirm = () => {
      keyboard.confirm.forEach((cb) => cb({ value: input.value }));
      keyboard.box = null; // 接下来拆输入框时不要再触发“键盘收起”
      box.remove();
    };
    ok.addEventListener('click', confirm);
    input.addEventListener('keydown', (e) => e.key === 'Enter' && confirm());
    setTimeout(() => input.focus(), 50);
  }

  /** 把 wx / tt 两个平台共有的接口拼出来 */
  const api = {
    createCanvas() {
      const c = document.createElement('canvas');
      if (!screenCanvas) {
        // 小游戏里第一张画布是上屏画布：铺满整个窗口
        screenCanvas = c;
        c.id = 'game';
        Object.assign(c.style, { position: 'fixed', left: '0', top: '0', width: '100%', height: '100%', display: 'block', touchAction: 'none' });
        document.body.appendChild(c);
        bindTouch(c);
      }
      return c;
    },
    getSystemInfoSync: () => {
      const W = window.innerWidth, H = window.innerHeight;
      return {
        platform: 'devtools',
        system: 'simulator',
        brand: 'simulator',
        model: 'browser',
        windowWidth: W,
        windowHeight: H,
        screenWidth: W,
        screenHeight: H,
        pixelRatio: Math.min(2, window.devicePixelRatio || 1),
        safeArea: { top: 0, left: 0, right: W, bottom: H, width: W, height: H },
      };
    },
    onWindowResize() {},
    onTouchStart(cb) { touchHandlers.down.push(cb); },
    onTouchMove(cb) { touchHandlers.move.push(cb); },
    onTouchEnd(cb) { touchHandlers.up.push(cb); },
    onTouchCancel(cb) { touchHandlers.cancel.push(cb); },
    createWebAudioContext: () => new (window.AudioContext || window.webkitAudioContext)(),
    getAudioContext: () => new (window.AudioContext || window.webkitAudioContext)(),
    getPerformance: () => ({ now: () => performance.now() * 1000 }), // 和抖音一样，单位是微秒
    setStorageSync(key, value) {
      // 真机上两个平台都能直接存对象；这里统一存成字符串
      window.localStorage.setItem(`sim:${target}:${key}`, typeof value === 'string' ? value : JSON.stringify(value));
    },
    getStorageSync(key) {
      return window.localStorage.getItem(`sim:${target}:${key}`) || '';
    },
    vibrateShort() {},
    vibrateLong() {},
    onShow() {},
    onHide(cb) { document.addEventListener('visibilitychange', () => document.hidden && cb()); },
    showKeyboard,
    hideKeyboard: () => hideKeyboard(),
    onKeyboardInput(cb) { keyboard.input.push(cb); },
    onKeyboardConfirm(cb) { keyboard.confirm.push(cb); },
    onKeyboardComplete(cb) { keyboard.complete.push(cb); },
    offKeyboardInput() { keyboard.input = []; },
    offKeyboardConfirm() { keyboard.confirm = []; },
    offKeyboardComplete() { keyboard.complete = []; },
    showShareMenu() {},
    onShareAppMessage(cb) { console.log('（模拟）有人注册了转发回调，返回：', cb && cb({ channel: 'chat' })); },
    navigateToScene(o) { console.log('（模拟）跳转侧边栏', o); if (o && o.success) o.success(); },
  };

  // 按目标平台摆放全局对象：只暴露 wx 或 tt 中的一个，逼出“拿错全局对象”的错
  window.GameGlobal = window;
  window[target === 'weixin' ? 'wx' : 'tt'] = api;

  // 加载小游戏包
  const script = document.createElement('script');
  script.src = `../../dist/${target}/game.js`;
  script.onerror = () => {
    badge.classList.add('err');
    badge.textContent = `找不到 dist/${target}/game.js，先运行 npm run build`;
  };
  document.body.appendChild(script);
})();
