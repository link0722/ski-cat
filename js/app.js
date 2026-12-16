// =============================================================
// app.js —— 各平台共用的启动流程：创建游戏、界面、图层叠加，启动主循环
//
// 网页、微信小游戏、抖音小游戏的入口只负责准备运行环境（画布、平台层），
// 然后都调用这里的 start()。游戏逻辑、界面代码三个平台完全是同一份。
// =============================================================
import { Game } from './game/game.js';
import { Hud } from './ui/hud.js';
import { Root } from './ui/kit.js';
import { UI } from './ui/ui.js';
import { Overlay } from './render/overlay.js';
import { save, persist } from './core/storage.js';
import { unlock, setEnabled, setBgmEnabled } from './audio.js';
import { LEVEL_COUNT } from './core/levels.js';
import { platform } from './platform/index.js';

/** 调试用：start() 之后这里能拿到 kit（界面根）、game、ui、overlay */
export const app = {};

/**
 * 启动游戏
 * @param {HTMLCanvasElement} canvas 上屏画布（3D 和界面都画在它上面）
 */
export function start(canvas) {
  // 读档：从上次选中的关卡开始（不能超过已解锁的关卡）
  save.current = Math.max(1, Math.min(save.current, save.unlocked, LEVEL_COUNT));
  persist();
  setEnabled(save.sound);
  setBgmEnabled(save.bgm);

  // 创建顺序有讲究：游戏要拿到局内界面（HUD），菜单界面要拿到游戏
  const kit = new Root();
  const hud = new Hud(kit);
  const game = new Game(canvas, hud);
  const ui = new UI(kit, hud, game);
  // 界面图层贴到 3D 画面上方：已经建好的图层先收进来，之后的增减走 onChange
  const overlay = new Overlay(game.renderer);
  for (const L of kit.layers) overlay.add(L);
  kit.onChange = (L, added) => (added ? overlay.add(L) : overlay.remove(L));

  // 屏幕尺寸：3D 画布、界面图层、叠加渲染器一起更新
  const layout = () => {
    const s = platform.getSize();
    game.resize();
    kit.setSize(s.width, s.height, s.pixelRatio, { T: s.safeTop, B: s.safeBottom, L: s.safeLeft, R: s.safeRight });
    overlay.setSize(s.width, s.height);
  };
  layout();
  platform.onResize(layout);

  // 指针：界面先接（按钮、滚动、弹窗），没接住的才交给游戏；
  // 第一次触摸顺带解锁声音（iOS 必须等用户交互之后才能出声）
  platform.onPointer((type, p) => {
    unlock();
    if (kit.pointer(type, p)) return;
    game.pointer(type, p);
  });

  // 支持网页端通过 ?level=N&map=aurora 快速预览任意关卡与雪场地图（不修改存档）
  let initLevel = save.current;
  let initMap = save.equipped.map || 'snow';
  if (typeof location !== 'undefined' && location.search) {
    const sp = new URLSearchParams(location.search);
    const n = Number(sp.get('level'));
    if (Number.isInteger(n) && n >= 1 && n <= LEVEL_COUNT) initLevel = n;
    const m = sp.get('map');
    if (m) initMap = m;
  }
  game.loadLevel(initLevel, initMap);
  ui.toHub();

  // 主循环：物理和 3D → 界面的动画、滚动、重画 → 把界面贴到画面上
  let last = platform.now();
  const loop = () => {
    const now = platform.now();
    const dt = (now - last) / 1000;
    last = now;
    game.frame(dt);
    kit.frame(dt);
    overlay.render();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);

  // 每天第一次打开时弹出签到
  kit.after(0.5, () => ui.maybeShowDaily());

  Object.assign(app, { kit, hud, game, ui, overlay });
}
