// =============================================================
// main.js —— 网页入口：准备画布和网页特有的细节，然后交给 app.js 启动
// 小游戏有自己的入口（js/entry/），不经过这个文件。
// =============================================================
import { start, app } from './app.js';

/**
 * 修正 iPhone 主屏幕模式（PWA）的高度：
 * 状态栏设为“透明”时，iOS 给网页的可用高度会少掉状态栏那一截，
 * 结果画面底部留出一条空白。全屏模式下直接用整块屏幕的高度。
 */
function fitHeight() {
  const standalone = navigator.standalone || window.matchMedia('(display-mode: standalone)').matches;
  const portrait = window.innerHeight >= window.innerWidth;
  const h = standalone && portrait ? Math.max(window.innerHeight, screen.height) : window.innerHeight;
  document.documentElement.style.setProperty('--app-h', h + 'px');
}

/** 启动游戏 */
function boot() {
  fitHeight();
  window.addEventListener('resize', fitHeight); // 必须在游戏的 resize 监听之前注册，保证先算好高度
  // 游戏用的 three.js 只支持 WebGL2：先用一张临时画布试一下，给不出就提示更新浏览器
  // （不能直接在游戏画布上试，那样会带着默认参数把上下文先占掉）
  if (!document.createElement('canvas').getContext('webgl2')) {
    throw new Error('当前浏览器或系统不支持 WebGL2，请更新浏览器或手机系统后再试');
  }
  start(document.getElementById('game'));

  // 禁止 iOS Safari 的双指缩放和页面回弹
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });

  // 隐藏加载画面
  document.getElementById('loading').classList.add('hide');
  // 方便在电脑浏览器控制台调试
  window.__game = app.game;
}

/** 注册 Service Worker，实现离线可玩 */
function registerSW() {
  // 本地开发（localhost）不注册，避免缓存旧代码影响调试
  const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);
  if ('serviceWorker' in navigator && location.protocol !== 'file:' && !isLocal) {
    // 已经有旧版本在控制页面时，新版本接管后自动刷新一次，玩家不用手动关掉重开
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloaded) return;
      reloaded = true;
      location.reload();
    });
    navigator.serviceWorker
      .register('./sw.js')
      .then((reg) => {
        // 从后台切回游戏时也检查一下有没有新版本（主屏幕应用经常一直挂在后台）
        document.addEventListener('visibilitychange', () => {
          if (!document.hidden) reg.update().catch(() => {});
        });
      })
      .catch((e) => console.warn('离线缓存注册失败', e));
  }
}

try {
  boot();
  registerSW();
} catch (e) {
  // 启动失败时在加载画面上显示错误，方便排查
  console.error(e);
  const el = document.getElementById('loadingText');
  if (el) el.textContent = '启动失败：' + e.message;
}
