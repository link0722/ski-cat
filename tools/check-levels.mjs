// 关卡自检：默认快速全关；完整模式对每关、每种机器人重复独立试验。
// node tools/check-levels.mjs --fast
// node tools/check-levels.mjs 61 80 --full --seeds 7,19,41 --trials 2 --detail
// node tools/check-levels.mjs 61 --seed 7 --target 30
import { getLevel, LEVEL_COUNT, PER_CHAPTER } from '../js/core/levels.js';
import { buildTrackData } from '../js/core/trackdata.js';
import { createRun, launch, stepRun } from '../js/core/physics.js';
import { getStats, recommendedLevel, SLING, PHYS, CHAPTERS, UPGRADES } from '../js/core/config.js';
const DT = 1 / 120; // 和游戏的固定物理步长一致，快速模式只减少试验次数。
const BOTS = ['新手', '普通', '放置', '高手', '满级', '收集者'];
const STRICT = new Set(['高手', '满级', '收集者']);

/** 限制数值范围。 */
function clamp(value, low, high) {
  return Math.max(low, Math.min(high, value));
}

/** 验证命令行整数，避免参数误当关号或空跑后误报通过。 */
function integer(text, low, high, name) {
  const value = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(value) || value < low || value > high) {
    throw new Error(`${name} 必须是 ${low}~${high} 的整数`);
  }
  return value;
}

/** 两个位置参数为闭区间，一个为单关；种子列表和每个种子的试验次数独立。 */
function parseOptions(args) {
  const range = [];
  let seeds, target, mode;
  let trials = 1, detail = false;
  for (let index = 0; index < args.length; index++) {
    const [key, inline] = args[index].split(/=(.*)/);
    if (['--seed', '--seeds', '--trials', '--target'].includes(key)) {
      const value = inline ?? args[++index];
      if (key === '--trials') trials = integer(value, 1, 10000, key);
      else if (key === '--target') target = integer(value, 0, 100, key);
      else {
        seeds ??= [];
        for (const token of (value ?? '').split(',')) seeds.push(integer(token, 0, 0xffffffff, key));
      }
    } else if (args[index] === '--detail') detail = true;
    else if (['--fast', '--quick', '--full'].includes(args[index])) {
      const next = key === '--full' ? '完整' : '快速';
      if (mode && mode !== next) throw new Error('不能同时选择快速和完整模式');
      mode = next;
    } else range.push(integer(args[index], 1, LEVEL_COUNT, '关号'));
  }
  const [from = 1, to = range.length ? from : LEVEL_COUNT] = range;
  if (range.length > 2 || from > to) throw new Error('请指定单关或递增的起止关号');
  seeds ??= mode === '完整' ? [1, 2, 3, 4, 5] : [1];
  if (new Set(seeds).size !== seeds.length) throw new Error('种子不能重复');
  return { from, to, seeds, trials, target, detail, mode: mode ?? '快速' };
}

/** 每关、每种角色和每次试验各有随机流，单独重跑一关不受先前关卡影响。 */
function rng(seed, id, trial, kind) {
  let state = seed ^ Math.imul(id, 0x9e3779b1) ^ Math.imul(trial, 0x85ebca6b) ^ Math.imul(BOTS.indexOf(kind), 0xc2b2ae35);
  // 每次取样仅推进当前机器人的随机状态。
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let bits = Math.imul(state ^ (state >>> 15), state | 1);
    bits ^= bits + Math.imul(bits ^ (bits >>> 7), bits | 61);
    return ((bits ^ (bits >>> 14)) >>> 0) / 4294967296;
  };
}

/** 旧版按章节推荐；满级始终读取当前版本各升级项的上限。 */
function upgrades(kind, recommended) {
  const rank = kind === '新手' ? Math.max(0, recommended - 3) : recommended;
  const result = {};
  for (const key of ['sling', 'ski', 'handling', 'income']) {
    result[key] = kind === '满级' ? UPGRADES[key].max : Math.min(rank, UPGRADES[key].max);
  }
  return result;
}

/** 按里程线性插值；不依赖已拾取状态，避免高速时目标在金币之间跳变。 */
function lineAt(line, distance) {
  if (!line.length) return 0;
  if (distance <= line[0].s) return line[0].d;
  let low = 0, high = line.length - 1;
  if (distance >= line[high].s) return line[high].d;
  while (high - low > 1) {
    const mid = (low + high) >>> 1;
    if (line[mid].s <= distance) low = mid;
    else high = mid;
  }
  const start = line[low], end = line[high];
  return start.d + (end.d - start.d) * (distance - start.s) / (end.s - start.s);
}

/** 只预处理路线和入口选择，不修改关卡。普通高架可走下层，低平冰谷桥必须走桥面。 */
function planRoute(level) {
  const line = level.line?.length ? level.line : [...level.coins].sort((left, right) => left.s - right.s);
  const gates = [];
  for (const deck of level.structures ?? []) {
    if (deck.type === 'tunnel') continue;
    const narrow = deck.type === 'bridge' && deck.rise === 0 && deck.h < 0.12;
    // 用入口主线判断走哪一侧；只有高处鱼干才要求收集者从坡脚上顶。
    const entry = lineAt(line, deck.s0);
    const upperFish = level.fish.find(item => item.s >= deck.s0 && item.s <= deck.s1 &&
      Math.abs(item.d - deck.d) <= deck.w / 2 && item.h > deck.h * 0.5 + 0.8);
    if (narrow || deck.type === 'roof' || upperFish) gates.push({ deck, narrow, entry, upperFish });
  }
  return { line, gates };
}

/** 提前选线，输出想去的横向位置；实际能否到达完全由物理步进决定。 */
function chooseLane(run, route, kind, preview) {
  const ahead = Math.max(6, run.v * preview);
  let lane = lineAt(route.line, run.s + ahead);
  if (kind === '收集者') {
    // 在较远处平滑切入鱼干路线，近处保持朝向，不在越过鱼干后掉头。
    const fish = run.fish.find(item => !item.taken && item.s >= run.s);
    if (fish) {
      const reach = Math.max(32, run.v * 2);
      const blend = clamp((reach - (fish.s - run.s)) / (reach * 0.55), 0, 1);
      lane += (fish.d - lane) * blend;
    }
  }
  for (const { deck, narrow, entry, upperFish } of route.gates) {
    const climb = kind === '收集者' && upperFish;
    // 从坡脚而非鱼干开始倒推，给前一段腾空和横移留足时间；仍须由物理判定能否登顶。
    const approach = climb ? Math.max(45, run.v * 2.2) : ahead;
    if (run.s > deck.s1 || run.s + approach < deck.s0) continue;
    // 预瞄点再远也不能越过窄桥看下一弯，身体真正离开桥尾后才换线。
    if (narrow) return deck.d;
    const half = deck.w / 2;
    if (!climb && deck.type !== 'roof') continue;
    if (climb || Math.abs(entry - deck.d) < half) {
      const room = Math.max(0, half - PHYS.catRadius - 0.3);
      return clamp(climb ? upperFish.d : lane, deck.d - room, deck.d + room);
    }
    // 选择绕行时从同一侧通过实体墙，不能抄近路横切进屋顶。
    const side = Math.sign(entry - deck.d);
    return deck.d + side * Math.max(half + PHYS.catRadius + 0.3, side * (lane - deck.d));
  }
  return lane;
}

/** 摇杆对应目标角度而非角速度；高速限制横移，冰面提前消除惯性。 */
function steerTo(run, lane, gain) {
  const speed = Math.max(1, run.v);
  const wind = run.wind * clamp(speed / 16, 0.25, 1);
  const drift = run.surface === 'ice' ? (speed * Math.sin(run.m) + wind) / run.stats.iceGrip : 0;
  const lateral = clamp((lane - run.d - drift) * gain - wind, -8, 8);
  const angle = Math.asin(clamp(lateral / speed, -0.48, 0.48));
  return angle / run.stats.maxAngle;
}

/** 创建本次试验的操作习惯。放置只直线满力发射，其他人按反应间隔重新选线。 */
function driver(run, route, kind, random) {
  const novice = kind === '新手', normal = kind === '普通';
  const power = novice ? 0.7 + random() * 0.25 : normal ? 0.88 + random() * 0.12 : 1;
  launch(run, power, 0, SLING.startS - power * SLING.maxPullBack, 0);
  const preview = novice ? 0.28 : normal ? 0.52 : 0.67 + random() * 0.06;
  // 普通玩家每局固定一种反应速度，按物理帧缓存摇杆命令，不能看见误差就立刻修正。
  const reaction = normal ? 0.25 + random() * 0.15 : 0;
  const delayed = normal ? new Float64Array(Math.round(reaction / DT)) : null;
  let cursor = 0;
  // 新手修正方向更慢，避免每次瞄准误差都变成急转刻雪，反复耗尽低级雪橇的速度。
  const gain = novice ? 1.25 : normal ? 2.3 : 3.6;
  let nextDecision = 0, target = 0;
  // 选线误差在两次观察之间保持不变，不按目标难度或通关结果调整。
  return () => {
    if (kind === '放置' || run.finished || run.falling) return 0;
    if (run.t >= nextDecision) {
      target = chooseLane(run, route, kind, preview);
      if (novice || normal) {
        const width = run.track.widthAt(run.s);
        target += (random() * 2 - 1) * width * (novice ? 0.26 : 0.10);
        nextDecision = run.t + (novice ? 0.65 * (0.75 + random() * 0.5) : reaction);
      } else nextDecision = run.t + 1 / 30;
    }
    let steer = steerTo(run, target, gain);
    if (delayed) {
      const pending = delayed[cursor];
      delayed[cursor] = steer;
      cursor = (cursor + 1) % delayed.length;
      steer = pending;
    }
    // 延迟队列里的地面指令也不能在腾空时猛烈转向。
    const limit = run.airborne ? 0.09 : 1;
    return clamp(steer, -limit, limit);
  };
}

/** 记录最接近鱼干时同一帧的偏差；鱼干和猫的高度都相对雪道中心线。 */
function traceFish(run, trace) {
  for (const item of trace) {
    const distance = item.fish.s - run.s;
    if (item.fish.taken || distance > 70 || distance < -PHYS.fishRadius) continue;
    if (distance >= 0 && run.airborne) item.air++;
    if (Math.abs(distance) >= item.nearest) continue;
    item.nearest = Math.abs(distance);
    item.off = Math.abs(item.fish.d - run.d);
    item.gap = Math.abs(item.fish.h - run.h - 0.8);
    item.speed = run.v;
  }
}

/** 仅提供正常发射与摇杆输入；不改位置、速度、碰撞、拾取或结束状态。 */
function simulate(track, level, route, recommended, kind, seed, trial, detail) {
  const stats = getStats(upgrades(kind, recommended));
  const run = createRun(track, level, stats, { shield: false });
  const control = driver(run, route, kind, rng(seed, level.id, trial, kind));
  const trace = detail && kind === '收集者' ? run.fish.map(fish => ({ fish, nearest: Infinity, air: 0 })) : null;
  const events = [], input = { steer: 0 };
  let minV = run.v, hops = 0, hits = 0, fallAt;
  while (!run.ended && run.t < 150) {
    events.length = 0;
    input.steer = control();
    stepRun(run, input, DT, events);
    for (const event of events) {
      if (event.type === 'hop' || event.type === 'jump') hops++;
      if (event.type === 'hit') hits++;
      if (event.type === 'fall') fallAt = run.s;
    }
    if (trace) traceFish(run, trace);
    if (!run.airborne && !run.finished) minV = Math.min(minV, run.v);
  }
  return { reason: run.ended ? run.endReason : 'timeout', time: run.t, dist: fallAt ?? run.s, minV, hops, hits, trace, fish: run.fishCount };
}

/** 路线自检：沿路相隔 110 米以上的两点，最近的有多远（米） */
function clearance(track) {
  let best = Infinity;
  for (let i = 0; i < track.n; i += 2) {
    for (let j = i + 110; j < track.n; j += 2) {
      const d = Math.hypot(track.cx[j] - track.cx[i], track.cz[j] - track.cz[i]);
      if (d < best) best = d;
    }
  }
  return best;
}

/** 障碍自检：每个障碍所在位置，最宽的一条通路有多宽（米）；没有障碍返回 Infinity */
function widestGap(level, track) {
  let worst = Infinity;
  for (const o of level.obstacles) {
    const half = track.widthAt(o.s) / 2;
    const lo = -half + PHYS.catRadius, hi = half - PHYS.catRadius;
    const a = o.d - o.r - PHYS.catRadius, b = o.d + o.r + PHYS.catRadius;
    const gap = Math.max(0, Math.min(a, hi) - lo) + Math.max(0, hi - Math.max(b, lo));
    worst = Math.min(worst, gap);
  }
  return worst;
}

/** 格式化测量值；没有地面样本时不虚构速度。 */
function format(value, digits = 1) {
  return Number.isFinite(value) ? value.toFixed(digits) : '—';
}

/** 显示方向，正数表示高于目标。 */
function signed(value) {
  return (value > 0 ? '+' : '') + format(value);
}

/** 每个关卡、章节和总计都按实际局数统计，不取最佳成绩。 */
function summary() {
  const bots = {};
  for (const kind of BOTS) {
    bots[kind] = { runs: 0, wins: 0, perfect: 0, fish: 0, hits: 0, minV: Infinity, time: 0, hops: 0, failures: new Map() };
  }
  return { count: 0, length: 0, obstacles: 0, rating: 0, target: 0, bots };
}

/** 三鱼达标必须在同一局冲线，未完成的拾取只计入平均鱼数。 */
function record(stats, result) {
  stats.runs++;
  if (result.reason === 'finish') {
    stats.wins++;
    if (result.fish === 3) stats.perfect++;
  } else {
    const failures = stats.failures;
    failures.set(result.reason, (failures.get(result.reason) ?? 0) + 1);
  }
  stats.time += result.time;
  stats.minV = Math.min(stats.minV, result.minV);
  stats.fish += result.fish;
  stats.hits += result.hits;
  stats.hops += result.hops;
}

/** 失败定位优先使用实际掉落点，而不是坠落动画结束后的坐标。 */
function explain(level, kind, seed, trial, result) {
  const section = level.sections?.find(part => result.dist >= part.s0 && result.dist <= part.s1);
  const place = `${format(result.dist)}米${section ? `/${section.type}` : ''}`;
  const lines = [`第${level.id}关 ${kind} seed=${seed} trial=${trial}：${result.reason} @${place}，` +
    `鱼${result.fish}/3，最低速${format(result.minV)}，碰撞${result.hits}`];
  for (const item of result.trace ?? []) {
    if (item.fish.taken) continue;
    const offset = item.nearest <= PHYS.fishRadius
      ? `横差${format(item.off, 2)}米，竖差${format(item.gap, 2)}米，速度${format(item.speed)}米/秒，前70米腾空${item.air}帧`
      : '未到拾取窗口';
    lines.push(`  鱼干 @${format(item.fish.s)}米：${offset}`);
  }
  return lines.join('\n');
}

/** 显示六类通关率和收集者同局三鱼率。 */
function rates(group) {
  const values = [];
  for (const kind of BOTS) {
    const stats = group.bots[kind];
    values.push(`${format(100 * stats.wins / stats.runs)}%`);
  }
  const collector = group.bots['收集者'];
  values.push(`${format(100 * collector.perfect / collector.runs)}%`);
  return values.join(' / ');
}

/** 难度代理值只用于观察，不把评分或期望通关率喂给驾驶策略。 */
function observed(group) {
  const { 新手, 普通, 放置 } = group.bots;
  return 100 * (1 - (新手.wins + 普通.wins + 放置.wins) / (新手.runs + 普通.runs + 放置.runs));
}

/** 按章保留原有赛道、速度和腾空统计，另列整体的真实失败分布。 */
function report(chapters, total) {
  console.log(`\n通关率顺序：${BOTS.join(' / ')} / 收集者通关且三鱼`);
  for (const [name, group] of [...chapters, ['合计', total]]) {
    const expert = group.bots['高手'];
    console.log(`${name}（${group.count}关） ${rates(group)}  目标${format(group.target / group.count)}` +
      ` 评分${format(group.rating / group.count)} 实测${format(observed(group))}` +
      ` | 均长${format(group.length / group.count, 0)}米 障碍${format(group.obstacles / group.count)}/关` +
      ` 高手均时${format(expert.time / expert.runs)}秒 腾空${format(expert.hops / expert.runs)}/局` +
      ` 最低速(高手/新手)${format(expert.minV)}/${format(group.bots['新手'].minV)}米/秒`);
  }
  for (const kind of BOTS) {
    const stats = total.bots[kind];
    const reasons = Array.from(stats.failures, ([reason, count]) => `${reason}=${count}`).join(' ');
    console.log(`${kind}：通关${stats.wins}/${stats.runs}，通关且三鱼${stats.perfect}/${stats.runs}，` +
      `均鱼${format(stats.fish / stats.runs, 2)}，均碰撞${format(stats.hits / stats.runs, 2)} ${reasons}`);
  }
}

/** 一关只生成一次赛道、主线和静态检查结果；各局由 createRun 隔离。 */
function main(options) {
  const { from, to, seeds, trials, detail, mode } = options;
  const start = Date.now(), chapters = new Map(), total = summary();
  let worstClear = Infinity, worstGap = Infinity, problems = 0;
  console.log(`${mode}自检：第${from}~${to}关，种子 ${seeds.join(',')}，每种子${trials}轮，每关每类${seeds.length * trials}局`);
  console.log(`推荐等级高手、收集者和满级须逐局通关；收集者须同局拿全三鱼。满级=${UPGRADES.ski.max}，新手低3级，放置满力直滑。`);
  console.log('普通玩家：推荐等级，每局反应延迟0.25~0.4秒，横向瞄准误差为雪道宽度的±10%。');
  console.log(`校准提示（不影响退出码）：目标=${options.target ?? '章节目标分'}，评分=地形加权分，实测=新手/普通/放置平均失败率×100。`);
  console.log(`关号 推荐级 目标 评分(与目标差) 实测(与目标差) | 通关率：${BOTS.join(' / ')} / 收集者通关且三鱼`);
  for (let id = from; id <= to; id++) {
    const level = getLevel(id), track = buildTrackData(level);
    const band = Math.floor((id - 1) / 100);
    const name = `${band * 100 + 1}~${Math.min(LEVEL_COUNT, (band + 1) * 100)}关`;
    if (!chapters.has(name)) chapters.set(name, summary());
    const group = summary(), groups = [group, chapters.get(name), total];
    const recommended = recommendedLevel(id);
    const rating = level.rating;
    const target = options.target ?? level.targetRating;
    const route = planRoute(level);
    for (const row of groups) {
      row.count++;
      row.length += track.length;
      row.obstacles += level.obstacles.length;
      row.rating += rating;
      row.target += target;
    }

    // 保留原路线自间距和障碍通路两项静态硬门槛。
    const clear = clearance(track), gap = widestGap(level, track);
    const need = track.widthAt(0) + 36;
    worstClear = Math.min(worstClear, clear);
    worstGap = Math.min(worstGap, gap);
    if (clear < need) {
      console.log(`不达标：第${id}关路线自己贴得太近（${format(clear)}米，至少${format(need)}米）`);
      problems++;
    }
    if (gap < 4) {
      console.log(`不达标：第${id}关障碍通路只有${format(gap)}米`);
      problems++;
    }

    // 不重试、不挑种子；任一硬性样本失败就保留非零退出码，继续跑完便于统一定位。
    for (const seed of seeds) {
      for (let trial = 1; trial <= trials; trial++) {
        for (const kind of BOTS) {
          const result = simulate(track, level, route, recommended, kind, seed, trial, detail);
          for (const row of groups) record(row.bots[kind], result);
          if (result.reason === 'finish' && (kind !== '收集者' || result.fish === 3)) continue;
          if (STRICT.has(kind)) {
            problems++;
            console.log('不达标：' + explain(level, kind, seed, trial, result));
          } else if (detail) console.log('观察：' + explain(level, kind, seed, trial, result));
        }
      }
    }
    const actual = observed(group);
    console.log(`${id} Lv${recommended} ${format(target)} ${format(rating)}(${signed(rating - target)}) ` +
      `${format(actual)}(${signed(actual - target)}) | ${rates(group)}`);
  }
  report(chapters, total);
  console.log(`路线最近的自我间距：${format(worstClear)}米；障碍处最窄的通路：${Number.isFinite(worstGap) ? format(worstGap) + '米' : '无障碍'}`);
  console.log(`耗时${format((Date.now() - start) / 1000)}秒；硬性检查${problems ? `不达标 ${problems} 项` : '全部达标'}。`);
  if (problems) process.exitCode = 1;
}

main(parseOptions(process.argv.slice(2)));
