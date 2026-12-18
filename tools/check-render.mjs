// 运行 node tools/check-render.mjs。不用浏览器、不用 WebGL：拿真的 three.js 把场景真的建一遍。
// 沿着赛道一路往前流式加载，再换一遍所有雪场皮肤 —— 固定赛道的冰管、冰湖、坡顶拱门、压实 / 粉雪带、
// 上局纪录旗，和后面的九种路段、U 形弯、远山都必须建得出来，释放后不留几何体和贴图。不依赖渲染器。
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three.module.min.js';
import { platform } from '../js/platform/index.js';
import { getMapSkin, MAP_SKINS } from '../js/core/config.js';
import { createMountain, resetMountain } from '../js/core/levels.js';
import { buildTrackData } from '../js/core/trackdata.js';
import { SledTrails } from '../js/core/trail.js';
import { createRun, launch, stepRun } from '../js/core/physics.js';
import { getStats } from '../js/core/config.js';
import { SLING } from '../js/core/config.js';
import { makeTrack, simulateRun } from './lib/endless.mjs';
import { World } from '../js/render/track.js';

/** 2D 画布的替身：贴图画成什么样不重要，只要 CanvasTexture 拿得到一个“画布” */
const ctx2d = new Proxy(
  {},
  {
    get: (_, key) => (key === 'measureText' ? () => ({ width: 12 }) : key === 'canvas' ? { width: 0, height: 0 } : () => {}),
    set: () => true,
  }
);
platform.createCanvas = () => ({ width: 0, height: 0, style: {}, getContext: () => ctx2d });

/** 数一数场景里有多少网格 / 实例，方便确认东西真的建出来了 */
function census(root) {
  let meshes = 0;
  let instances = 0;
  root.traverse((o) => {
    if (!o.isMesh && !o.isInstancedMesh) return;
    meshes++;
    instances += o.isInstancedMesh ? o.count : 0;
  });
  return { meshes, instances };
}

const { mountain, track } = makeTrack('snow');
const scene = new THREE.Scene();
const world = new World(scene, track, getMapSkin('snow'));
world.setTrails(new SledTrails());
world.setRecord(321); // 上局纪录旗
assert.ok(world.recordFlag && world.recordFlag.visible, '应该立起上局纪录旗');
world.setRecord(0);
assert.equal(world.recordFlag.visible, false, '没有纪录时不立旗');
world.setRecord(321);

// 一路往前：每滑 256 米同步建一次分块，一边跑一局满级的滑行，让所有实体状态都动过
resetMountain(mountain);
const run = createRun(track, getStats({ sling: 60, ski: 60, handling: 60 }), {}, null);
launch(run, 1, 0, SLING.startS - 4, 0);
const seen = new Set();
const ridden0 = () => Math.round(run.maxS - SLING.startS);
let far = 0;
while (!run.ended && run.t < 400) {
  stepRun(run, { steer: 0 }, 1 / 120, []);
  if (run.s >= far) {
    far += 256;
    world.stream(run.s, true);
    assert.ok(world.views.size >= 2 && world.views.size <= 6, `身边应该只有 2~6 块分块，实际 ${world.views.size}`);
    for (const k of world.views.keys()) seen.add(k);
  }
}
assert.ok(seen.size >= 12 && ridden0() >= 1500, `这一局应该一路建过至少 12 块分块（滑过 1500 米以上），实际 ${seen.size} 块 / ${ridden0()} 米`);
const ridden = Math.round(run.maxS - SLING.startS);
const full = census(world.root);
assert.ok(full.instances > 300, `场景里应该有大量实例化的树 / 金币等，实际 ${full.instances}`);

// 每一张雪场皮肤都原样重建一遍
const themes = [];
for (const skin of MAP_SKINS) {
  world.setTheme(getMapSkin(skin.id));
  world.stream(2400, true);
  const c = census(world.root);
  assert.ok(c.meshes > 20 && c.instances > 100, `${skin.name}：分块应该建出东西来（${c.meshes} 个网格 / ${c.instances} 个实例）`);
  themes.push(`${skin.name} ${c.meshes}网格/${c.instances}实例`);
}
// U 形弯、远山：等路线生成到足够远再同步建一次
world.stream(5200, true);
world.sync(run, 1, 0.016);
assert.ok(world.views.size > 0 && [...world.views.values()].some((v) => v.peaked), '远山应该已经摆出来了');

// 释放：场景里不该再剩下任何网格
world.dispose();
assert.equal(census(scene).meshes, 0, 'World.dispose() 之后场景里不该剩下网格');
console.log(`渲染冒烟：60 级不转方向滑了 ${ridden} 米、一路上建过 ${seen.size} 块分块；十张雪场皮肤各自重建（${themes.slice(0, 3).join('，')} …）；纪录旗、远山、释放后场景清空。`);
