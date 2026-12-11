// =============================================================
// main.js —— 网页入口：创建游戏和界面，启动主循环，注册离线缓存
// 小游戏有自己的入口（js/entry/），不经过这个文件。
// =============================================================
import { Game } from './game/game.js';
import { UI } from './ui/ui.js';
import { hud } from './ui/hud.js';
import { save, persist } from './core/storage.js';
import { unlock, setEnabled } from './audio.js';
import { LEVEL_COUNT } from './core/levels.js';
import { platform } from './platform/index.js';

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
  window.addEventListener('resize', fitHeight); // 必须在 Game 的 resize 监听之前注册，保证先算好高度
  const canvas = document.getElementById('game');
  const game = new Game(canvas, hud);
  const ui = new UI(game);

  // 读档：从上次选中的关卡开始（不能超过已解锁的关卡）
  save.current = Math.max(1, Math.min(save.current, save.unlocked, LEVEL_COUNT));
  persist();
  setEnabled(save.sound);
  game.loadLevel(save.current);
  ui.toHub();

  // iOS 必须在用户第一次触摸后才能播放声音
  const unlockOnce = () => unlock();
  window.addEventListener('pointerdown', unlockOnce, { passive: true });
  window.addEventListener('touchend', unlockOnce, { passive: true });

  // 禁止 iOS Safari 的双指缩放和页面回弹
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('touchmove', (e) => {
    if (!e.target.closest('.scroll')) e.preventDefault();
  }, { passive: false });

  // 主循环（时间戳统一从平台层拿）
  let last = platform.now();
  function loop() {
    const now = platform.now();
    const dt = (now - last) / 1000;
    last = now;
    game.frame(dt);
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  // 隐藏加载画面；每天第一次打开时弹出签到
  document.getElementById('loading').classList.add('hide');
  setTimeout(() => ui.maybeShowDaily(), 500);
  // 方便在电脑浏览器控制台调试
  window.__game = game;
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
