// =============================================================
// audio.js —— WebAudio 实时合成音效 + 自适应雪山背景音乐 + 真实三层滑雪声学
// 零外部音频文件；不支持滤波器/调度的平台（抖音）自动平滑降级。
// =============================================================
import { platform } from './platform/index.js';

let ctx = null;
let master = null;
let bgmMaster = null;
let noiseBuf = null;
let enabled = true;
let bgmEnabled = true;

// —— 三层真实滑雪环境声：雪面滑行 / 刻雪急刹 / 高空风噪 ——
let slideNode = null, slideGain = null, slideFilter = null;
let carveNode = null, carveGain = null, carveFilter = null;
let windNode = null, windGain = null, windFilter = null;

// —— 背景音乐步进音序器 ——
let bgmTimer = null;
let bgmStep = 0;
let bgmMood = 'bright';
let bgmActive = true;

// —— 连续吃金币音高爬升 ——
let coinStreak = 0;
let lastCoinTime = 0;

/** 当前平台的 WebAudio 能力 */
const CAN = { schedule: true, filter: true };

/** 五种雪场氛围音阶（Hz） */
const SCALES = {
  bright:  [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 880.0, 783.99], // 明快大调五声
  crystal: [587.33, 659.25, 739.99, 880.0, 987.77, 1174.66, 987.77, 739.99], // 晶莹利底亚
  warm:    [440.0, 523.25, 587.33, 659.25, 783.99, 659.25, 587.33, 523.25], // 温暖探险
  night:   [440.0, 523.25, 659.25, 783.99, 659.25, 523.25, 493.88, 392.0],  // 静谧星空极光
  sakura:  [523.25, 554.37, 739.99, 783.99, 987.77, 783.99, 739.99, 554.37], // 樱花和风音阶
};
const BASS = {
  bright:  [130.81, 174.61, 196.0, 130.81],
  crystal: [146.83, 185.0, 220.0, 146.83],
  warm:    [146.83, 130.81, 110.0, 130.81],
  night:   [110.0, 87.31, 98.0, 110.0],
  sakura:  [130.81, 146.83, 196.0, 130.81],
};
const PATTERN = [0, 2, 4, 2, 5, 4, 3, 1, 0, 3, 5, 4, 6, 4, 2, 1];

/** 第一次用户交互时调用：创建/恢复音频上下文 */
export function unlock() {
  try {
    if (!ctx) {
      ctx = platform.createAudioContext();
      if (!ctx) return;
      master = ctx.createGain();
      master.gain.value = enabled ? 0.62 : 0;
      master.connect(ctx.destination);

      bgmMaster = ctx.createGain();
      bgmMaster.gain.value = bgmEnabled && bgmActive ? 0.22 : 0;
      bgmMaster.connect(ctx.destination);

      // 生成 1.5 秒柔和粉红感白噪声缓冲（比纯白噪声更像真实雪声）
      const len = Math.floor(ctx.sampleRate * 1.5);
      noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.96 * b0 + w * 0.12;
        b1 = 0.85 * b1 + w * 0.25;
        b2 = 0.55 * b2 + w * 0.45;
        data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + w * 0.35) * 0.55));
      }
      CAN.schedule = (!platform.audio || platform.audio.schedule !== false) && typeof master.gain.setValueAtTime === 'function';
      CAN.filter = (!platform.audio || platform.audio.filter !== false) && typeof ctx.createBiquadFilter === 'function';
      startBgmLoop();
    }
    if (ctx.state === 'suspended' && ctx.resume) ctx.resume();
  } catch (e) {
    console.warn('音频初始化失败', e);
  }
}

/** 设置音效开关 */
export function setEnabled(on) {
  enabled = !!on;
  if (master) master.gain.value = enabled ? 0.62 : 0;
}

/** 设置背景音乐开关 */
export function setBgmEnabled(on) {
  bgmEnabled = !!on;
  if (bgmMaster) bgmMaster.gain.value = bgmEnabled && bgmActive ? 0.22 : 0;
}

/** 设置背景音乐主题氛围（跟随地图切换） */
export function setBgmMood(mood) {
  bgmMood = SCALES[mood] ? mood : 'bright';
}

/** 暂停或恢复背景音乐 */
export function setBgmPaused(paused) {
  bgmActive = !paused;
  if (bgmMaster) bgmMaster.gain.value = bgmEnabled && bgmActive ? 0.22 : 0;
}

function setParam(param, value, at = 0) {
  if (CAN.schedule) param.setValueAtTime(value, ctx.currentTime + at);
  else param.value = value;
}

function rampParam(param, from, to, dur, at = 0, exp = true) {
  const safeTo = exp ? Math.max(0.0001, to) : to;
  const safeFrom = exp ? Math.max(0.0001, from) : from;
  if (CAN.schedule) {
    const t = ctx.currentTime + at;
    if (exp) param.exponentialRampToValueAtTime(safeTo, t + dur);
    else param.linearRampToValueAtTime(safeTo, t + dur);
    return;
  }
  setTimeout(() => {
    const steps = Math.max(2, Math.round(dur / 0.03));
    let k = 0;
    const id = setInterval(() => {
      k++;
      const f = Math.min(1, k / (steps - 1));
      param.value = exp ? safeFrom * Math.pow(safeTo / safeFrom, f) : safeFrom + (safeTo - safeFrom) * f;
      if (k >= steps) clearInterval(id);
    }, (dur / (steps - 1)) * 1000);
  }, at * 1000);
}

function play(src, at, dur) {
  if (CAN.schedule) {
    const t = ctx.currentTime + at;
    src.start(t);
    src.stop(t + dur + 0.06);
  } else {
    setTimeout(() => {
      try {
        src.start();
        setTimeout(() => { try { src.stop(); } catch {} }, (dur + 0.06) * 1000);
      } catch {}
    }, at * 1000);
  }
}

/** 播放单个音色（支持路由到音效总线或 BGM 总线） */
function tone(freq, dur, type = 'sine', vol = 0.26, toFreq = null, delay = 0, bus = null) {
  if (!ctx) return;
  const dest = bus || master;
  if (!bus && !enabled) return;
  if (bus && (!bgmEnabled || !bgmActive)) return;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  setParam(o.frequency, freq, delay);
  if (toFreq) rampParam(o.frequency, freq, toFreq, dur, delay);
  setParam(g.gain, 0.0001, delay);
  rampParam(g.gain, 0.0001, vol, 0.012, delay);
  rampParam(g.gain, vol, 0.0001, Math.max(0.02, dur - 0.012), delay + 0.012);
  o.connect(g).connect(dest);
  play(o, delay, dur);
}

/** 播放一段滤波噪声 */
function noise(dur, f0, f1, vol = 0.36, type = 'bandpass', delay = 0) {
  if (!ctx || !enabled || !noiseBuf) return;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  let node = src;
  if (CAN.filter) {
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = 1.2;
    setParam(f.frequency, f0, delay);
    rampParam(f.frequency, f0, f1, dur, delay);
    src.connect(f);
    node = f;
  }
  const g = ctx.createGain();
  setParam(g.gain, vol, delay);
  rampParam(g.gain, vol, 0.0001, dur, delay);
  node.connect(g).connect(master);
  play(src, delay, dur);
}

/** 轻量程序化雪山背景音乐循环（八音盒/马林巴质感 + 温暖低音垫） */
function startBgmLoop() {
  if (bgmTimer) return;
  bgmTimer = setInterval(() => {
    if (!ctx || !bgmEnabled || !bgmActive || ctx.state !== 'running') return;
    const scale = SCALES[bgmMood] || SCALES.bright;
    const bass = BASS[bgmMood] || BASS.bright;
    const step = bgmStep++ % 16;
    const note = scale[PATTERN[step] % scale.length];
    // 主旋律轻柔八音盒质感（高音泛音轻点）
    if (step % 2 === 0 || step === 7 || step === 15) {
      tone(note, 0.42, 'triangle', 0.16, null, 0, bgmMaster);
      tone(note * 2, 0.22, 'sine', 0.05, null, 0, bgmMaster);
    }
    // 每 4 拍铺一层温暖低音垫
    if (step % 4 === 0) {
      const root = bass[(step / 4) | 0];
      tone(root, 1.25, 'sine', 0.24, null, 0, bgmMaster);
      tone(root * 1.5, 1.0, 'sine', 0.1, null, 0, bgmMaster);
    }
  }, 340);
}

/** 拟声小猫轻快“喵”声（吃鱼干/碰撞失误时点缀） */
function catMeow(happy = true) {
  if (!ctx || !enabled) return;
  if (happy) {
    tone(720, 0.12, 'triangle', 0.15, 1080, 0.04);
    tone(1080, 0.14, 'sine', 0.12, 860, 0.15);
  } else {
    tone(640, 0.18, 'sawtooth', 0.07, 360, 0.02);
  }
}

/** 全面升级后的游戏音效集合 */
export const sfx = {
  click: () => tone(920, 0.055, 'triangle', 0.18, 1080),
  buy: () => {
    tone(660, 0.08, 'triangle', 0.22);
    tone(880, 0.09, 'triangle', 0.22, null, 0.055);
    tone(1320, 0.16, 'sine', 0.22, null, 0.11);
  },
  error: () => {
    tone(220, 0.12, 'sawtooth', 0.1, 160);
    tone(155, 0.15, 'sawtooth', 0.1, 120, 0.09);
  },
  pull: (p) => tone(190 + p * 440, 0.055, 'triangle', 0.06, 220 + p * 480),
  launch: (perfect = false) => {
    noise(0.45, 700, 3200, 0.42, 'bandpass');
    tone(280, 0.28, 'triangle', 0.24, perfect ? 1080 : 840);
    if (perfect) {
      tone(523.25, 0.22, 'sine', 0.18, 1046.5, 0.04);
      tone(659.25, 0.24, 'triangle', 0.18, 1318.5, 0.08);
    }
  },
  /** 吃金币：1.2 秒内连续吃金币音高节节攀升，叠加清脆泛音 */
  coin: () => {
    const now = performance.now();
    coinStreak = now - lastCoinTime < 1200 ? Math.min(8, coinStreak + 1) : 0;
    lastCoinTime = now;
    const notes = [1046.5, 1174.66, 1318.5, 1567.98, 1760.0, 2093.0, 2349.3, 2637.0, 3136.0];
    const f = notes[coinStreak];
    tone(f, 0.08, 'sine', 0.14);
    tone(f * 1.5, 0.13, 'triangle', 0.11, null, 0.035);
  },
  /** 吃小鱼干：梦幻竖琴上升和弦 + 可爱猫咪轻叫 */
  fish: () => {
    [784, 988, 1175, 1568, 1976].forEach((f, i) => tone(f, 0.18, 'triangle', 0.2, null, i * 0.05));
    catMeow(true);
  },
  /** 失误撞击：厚重雪闷响 + 碰撞低频 + 猫咪惊呼 */
  hit: () => {
    noise(0.38, 650, 110, 0.65, 'lowpass');
    tone(135, 0.24, 'sine', 0.38, 46);
    catMeow(false);
  },
  shield: () => {
    tone(520, 0.32, 'sine', 0.26, 1560);
    tone(1040, 0.28, 'triangle', 0.16, 2080, 0.05);
  },
  boost: () => {
    noise(0.28, 900, 3400, 0.26, 'bandpass');
    tone(420, 0.32, 'sawtooth', 0.11, 1320);
  },
  rocket: () => {
    noise(2.9, 450, 1800, 0.32, 'lowpass');
    tone(160, 0.6, 'sawtooth', 0.14, 680);
  },
  magnet: () => {
    tone(320, 0.42, 'sine', 0.22, 960);
    tone(640, 0.35, 'triangle', 0.12, 1280, 0.06);
  },
  jump: (vol = 1) => {
    noise(0.16, 1200, 2800, 0.18 * vol, 'bandpass');
    tone(340, 0.26, 'triangle', 0.22 * vol, 820);
  },
  /** 主动小跳（Ollie）：清脆雪板弹离声 */
  ollie: () => {
    noise(0.11, 1600, 3200, 0.22, 'highpass');
    tone(400, 0.15, 'triangle', 0.2, 780);
  },
  /** 空中 360°/720° 炫技：华丽上扬钟琴和弦 */
  trick: (n = 1) => {
    const base = 659.25 + Math.min(3, n - 1) * 165;
    tone(base, 0.12, 'triangle', 0.2, base * 1.25);
    tone(base * 1.5, 0.18, 'sine', 0.22, null, 0.05);
    tone(base * 2, 0.22, 'sine', 0.14, null, 0.1);
  },
  /** 穿过旗门：随连击递增的清越回转铃音 */
  gate: (combo = 1) => {
    const f = 784 + Math.min(8, combo) * 72;
    tone(f, 0.1, 'triangle', 0.2, f * 1.18);
    tone(f * 1.5, 0.14, 'sine', 0.14, null, 0.04);
  },
  nearmiss: () => {
    noise(0.16, 2200, 650, 0.24, 'bandpass');
    tone(1100, 0.09, 'sine', 0.13, 1480);
  },
  glance: () => {
    noise(0.18, 1200, 320, 0.32, 'bandpass');
    tone(220, 0.09, 'triangle', 0.12, 160);
  },
  fever: () => [587.33, 739.99, 880, 1174.66, 1479.98].forEach((f, i) => tone(f, 0.24, 'triangle', 0.22, f * 1.08, i * 0.05)),
  reward: () => [784, 988, 1175, 1568].forEach((f, i) => tone(f, 0.18, 'triangle', 0.22, null, i * 0.07)),
  /** 落地雪声 + 完美落地清脆奖励光效 */
  land: (impact = 5, perfect = false) => {
    const k = Math.min(1, Math.max(0.25, impact / 10));
    noise(0.22, 1000, 180, 0.42 * k, 'lowpass');
    tone(110, 0.1, 'sine', 0.22 * k, 52);
    if (perfect) {
      tone(880, 0.14, 'sine', 0.18, 1320, 0.03);
      tone(1320, 0.2, 'triangle', 0.16, null, 0.08);
    }
  },
  fall: () => {
    tone(740, 0.95, 'triangle', 0.24, 95);
    noise(0.6, 1400, 320, 0.22, 'bandpass');
  },
  /** 通关胜利号角 + 彩纸欢呼闪音 */
  win: () => {
    [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98].forEach((f, i) => {
      tone(f, 0.34, 'triangle', 0.22, null, i * 0.085);
      tone(f * 0.5, 0.36, 'sine', 0.12, null, i * 0.085);
    });
  },
  /** 失误未通关：柔和遗憾下行三音 */
  lose: () => [392, 349.23, 311.13, 261.63].forEach((f, i) => tone(f, 0.32, 'triangle', 0.2, null, i * 0.14)),
  star: (i) => {
    tone(880 + i * 220, 0.24, 'triangle', 0.22);
    tone((880 + i * 220) * 1.5, 0.2, 'sine', 0.12, null, 0.04);
  },
};

/** 内部工具：平滑逼近音频参数 */
function followParam(param, target, tc = 0.08) {
  if (CAN.schedule && typeof param.setTargetAtTime === 'function') {
    param.setTargetAtTime(target, ctx.currentTime, tc);
  } else {
    param.value += (target - param.value) * 0.15;
  }
}

/** 初始化三层持续滑雪声节点（滑行沙沙声 + 刻雪急刹嘶鸣 + 高速风噪） */
function ensureSlideNodes() {
  if (slideNode || !ctx || !noiseBuf) return;
  const makeLoop = (filterType, q) => {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    const g = ctx.createGain();
    g.gain.value = 0;
    let f = null;
    if (CAN.filter) {
      f = ctx.createBiquadFilter();
      f.type = filterType;
      f.Q.value = q;
      src.connect(f);
      f.connect(g);
    } else {
      src.connect(g);
    }
    g.connect(master);
    src.start();
    return [src, g, f];
  };
  [slideNode, slideGain, slideFilter] = makeLoop('bandpass', 0.9);
  [carveNode, carveGain, carveFilter] = makeLoop('bandpass', 1.6);
  [windNode, windGain, windFilter] = makeLoop('lowpass', 0.7);
}

/**
 * 更新真实三层滑雪声学：
 *   1. 雪面/冰面/深雪滑行质感声
 *   2. 压弯刻雪与急刹雪刃切雪声（slip / brake）
 *   3. 高速冲刺、抱团俯冲与腾空呼啸风声
 * @param {number} speed 滑行速度（m/s），0 表示静音
 * @param {string} surface 'snow' | 'ice' | 'grass' | 'rime' | 'deep'（湖面按冰面算）
 * @param {number} slip 刻雪侧滑与急刹综合强度（0~1）
 * @param {boolean} airborne 是否处于腾空状态
 * @param {number} tuck 抱团俯冲强度（0~1）
 */
export function updateSlide(speed, surface = 'snow', slip = 0, airborne = false, tuck = 0) {
  if (!ctx || !enabled) return;
  ensureSlideNodes();
  if (!slideNode) return;

  const k = Math.min(1, speed / 34);
  const grounded = speed > 0.5 && !airborne;

  // 1) 雪面滑行声
  const baseFreq = surface === 'ice' ? 2700 : surface === 'grass' ? 700 : surface === 'deep' ? 520 : 1250;
  if (slideFilter) {
    slideFilter.Q.value = surface === 'ice' ? 2.1 : surface === 'deep' ? 0.65 : surface === 'grass' ? 0.7 : 0.95;
    followParam(slideFilter.frequency, baseFreq + k * 1450);
  }
  followParam(slideGain.gain, grounded ? 0.04 + k * 0.14 : 0, 0.06);

  // 2) 压弯刻雪 / 急刹切雪嘶鸣声
  const carveAmt = grounded ? Math.min(1, Math.max(0, slip - 0.06) * 1.9) : 0;
  if (carveFilter) followParam(carveFilter.frequency, (surface === 'ice' ? 3200 : 1900) + carveAmt * 1100);
  followParam(carveGain.gain, carveAmt * (0.08 + k * 0.18), 0.05);

  // 3) 高空呼啸风声（腾空 / 抱团俯冲 / 高速时明显增强）
  const windAmt = speed > 6 ? Math.min(1, ((speed - 6) / 36) * (airborne ? 1.35 : 0.7 + tuck * 0.55)) : 0;
  if (windFilter) followParam(windFilter.frequency, 280 + windAmt * 980);
  followParam(windGain.gain, windAmt * 0.16, 0.1);
}
