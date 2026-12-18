// =============================================================
// lib/endless.mjs —— 无头模拟的公共零件：沿引导线开的机器人 + 一局滑行的完整记录
// check-levels.mjs / check-progression.mjs 共用；只跑纯逻辑模块，不需要浏览器。
// =============================================================
import { createMountain, laneAt, resetMountain } from '../../js/core/levels.js';
import { buildTrackData } from '../../js/core/trackdata.js';
import { createRun, launch, stepRun } from '../../js/core/physics.js';
import { getStats, SLING } from '../../js/core/config.js';

/** 物理步长：和游戏一致 */
export const DT = 1 / 120;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

/**
 * 机器人的转向：瞄着引导线前方的一个点，把横向偏差换算成转向角（输出 -1~1）。
 * 冰面上按抓地力补上打滑的提前量；腾空时转向能力弱，限制幅度。
 */
export function steerTo(run, lane, gain = 3.6) {
  const speed = Math.max(1, run.v);
  const wind = run.wind * clamp(speed / 16, 0.25, 1);
  // 冰面 / 湖面 / 冻住的滑痕上运动方向滞后得厉害：按当前抓地力补上打滑的提前量
  const slick = run.grip < run.stats.grip * 0.5;
  const drift = slick ? (speed * Math.sin(run.m) + wind) / run.grip : 0;
  const lateral = clamp((lane - run.d - drift) * gain - wind, -8, 8);
  const angle = Math.asin(clamp(lateral / speed, -0.48, 0.48));
  return run.airborne ? clamp(angle / run.stats.maxAngle, -0.09, 0.09) : angle / run.stats.maxAngle;
}

/** 新建一座山和对应的赛道采样 */
export function makeTrack(mapId = 'snow') {
  const mountain = createMountain(mapId || 'snow');
  return { mountain, track: buildTrackData(mountain) };
}

/**
 * 跑完一局
 * @param {object} mountain
 * @param {object} track
 * @param {{sling:number, ski:number, handling:number, income?:number}} upg 升级等级
 * @param {{kind?:'bot'|'idle', power?:number, maxTime?:number, cat?:string|null, ski?:string|null, gear?:object}} o
 *   kind 'bot' 沿引导线开、'idle' 完全不转向；power 弹射力度；maxTime 超时（秒）
 */
export function simulateRun(mountain, track, upg, o = {}) {
  const { kind = 'bot', power = 1, maxTime = 420, cat = null, ski = null, gear = {} } = o;
  resetMountain(mountain);
  const stats = getStats(upg, cat, ski);
  const run = createRun(track, stats, gear);
  launch(run, power, 0, SLING.startS - power * SLING.maxPullBack, 0);
  const events = [];
  const climbs = mountain.climbs;
  let hops = 0, hits = 0, boosts = 0, gates = 0, climb = null, ci = 0;
  while (!run.ended && run.t < maxTime) {
    events.length = 0;
    stepRun(run, { steer: kind === 'idle' ? 0 : steerTo(run, laneAt(mountain, run.s + Math.max(6, run.v * 0.6))) }, DT, events);
    while (ci < climbs.length && run.s >= climbs[ci].s) climb = climbs[ci++];
    for (const event of events) {
      if (event.type === 'hop' || event.type === 'jump') hops++;
      else if (event.type === 'hit') hits++;
      else if (event.type === 'boost') boosts++;
      else if (event.type === 'gate') gates++;
    }
  }
  return {
    reason: run.ended ? run.endReason : 'timeout', // 'stop' = 滑不动了；'timeout' = 到时间上限还没停
    dist: Math.max(0, Math.round(run.maxS - SLING.startS)), // 滑行距离（不含起点）
    time: run.t,
    topSpeed: run.topSpeed,
    coins: run.coinCount,
    fish: run.fishCount,
    air: run.airTotal,
    perfect: run.perfectCount,
    gates,
    maxCombo: run.maxCombo,
    hops,
    hits,
    boosts,
    climb: climb && climb.top >= run.s ? climb : null, // 停在哪一道反坡上
  };
}
