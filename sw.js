// =============================================================
// sw.js —— 离线缓存（Service Worker）
// 每次发布新版本时，把 VERSION 加 1，手机上就会自动更新到新版本。
// =============================================================
const VERSION = 'skicat-v20';

/**
 * 需要预先缓存的全部文件（游戏完全离线可玩）。
 * 新增了 js 文件要记得加进来；tools/check-offline.mjs 会核对这份清单和入口实际引用到的模块是否一致。
 */
const FILES = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './css/style.css',
  './vendor/three.module.min.js',
  './js/main.js',
  './js/app.js',
  './js/audio.js',
  './js/version.js',
  './js/platform/index.js',
  './js/platform/web.js',
  './js/core/config.js',
  './js/core/storage.js',
  './js/core/levels.js',
  './js/core/trackdata.js',
  './js/core/physics.js',
  './js/core/trail.js',
  './js/core/daily.js',
  './js/render/models.js',
  './js/render/props.js',
  './js/render/biomes.js',
  './js/render/sky.js',
  './js/render/track.js',
  './js/render/adventure.js',
  './js/render/effects.js',
  './js/render/overlay.js',
  './js/game/game.js',
  './js/ui/kit.js',
  './js/ui/draw.js',
  './js/ui/icons.js',
  './js/ui/vectors.js',
  './js/ui/hud.js',
  './js/ui/panels.js',
  './js/ui/ui.js',
];

/** 安装：把所有文件放进缓存 */
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

/** 激活：删除旧版本缓存 */
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/** 请求：优先用缓存，缓存没有再走网络 */
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request))
  );
});
