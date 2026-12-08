// =============================================================
// main.js —— 入口：创建游戏和界面，启动主循环，注册离线缓存
// =============================================================
import { Game } from './game.js';
import { UI } from './ui.js';
import { save, persist } from './storage.js';
import { unlock, setEnabled } from './audio.js';
import { LEVEL_COUNT } from './levels.js';

/** 启动游戏 */
function boot() {
  const canvas = document.getElementById('game');
  const game = new Game(canvas);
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

  // 主循环
  let last = performance.now();
  function loop(now) {
    const dt = (now - last) / 1000;
    last = now;
    game.frame(dt);
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  // 隐藏加载画面
  document.getElementById('loading').classList.add('hide');
  // 方便在电脑浏览器控制台调试
  window.__game = game;
}

/** 注册 Service Worker，实现离线可玩 */
function registerSW() {
  // 本地开发（localhost）不注册，避免缓存旧代码影响调试
  const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);
  if ('serviceWorker' in navigator && location.protocol !== 'file:' && !isLocal) {
    navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('离线缓存注册失败', e));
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
