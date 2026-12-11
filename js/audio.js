// =============================================================
// audio.js —— 用 Web Audio 实时合成音效（不需要任何音频文件）
// 注意：iOS 要求必须在用户第一次点击后才能出声，见 unlock()。
//
// 音频上下文从平台层拿。网页和微信是标准的 WebAudio；抖音的实现缺两样：
// 滤波器节点、让音量/频率“按时间表自动变化”的方法。所以凡是用到这两样的
// 地方都有降级：没有滤波器就直接出声，不能调度就用定时器一点点逼近。
// =============================================================
import { platform } from './platform/index.js';

let ctx = null; // AudioContext
let master = null; // 总音量
let noiseBuf = null; // 白噪声缓冲（用于风声、撞击声）
let enabled = true; // 音效开关
let slideNode = null; // 持续的滑雪“沙沙”声
let slideGain = null;
let slideFilter = null;

/** 当前平台的 WebAudio 能力（创建音频上下文时检测） */
const CAN = { schedule: true, filter: true };

/** 第一次用户交互时调用：创建/恢复音频上下文 */
export function unlock() {
  try {
    if (!ctx) {
      ctx = platform.createAudioContext();
      if (!ctx) return;
      master = ctx.createGain();
      master.gain.value = enabled ? 0.6 : 0;
      master.connect(ctx.destination);
      // 生成 1 秒白噪声
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      // 摸一下这个平台的 WebAudio 有哪些能力：先看平台层的声明，再看接口在不在
      CAN.schedule = (!platform.audio || platform.audio.schedule !== false) && typeof master.gain.setValueAtTime === 'function';
      CAN.filter = (!platform.audio || platform.audio.filter !== false) && typeof ctx.createBiquadFilter === 'function';
    }
    if (ctx.state === 'suspended' && ctx.resume) ctx.resume();
  } catch (e) {
    console.warn('音频初始化失败', e);
  }
}

/**
 * 设置音效开关
 * @param {boolean} on 是否开启
 */
export function setEnabled(on) {
  enabled = on;
  if (master) master.gain.value = on ? 0.6 : 0;
}

/**
 * 把一个音频参数设成某个值
 * @param {AudioParam} param @param {number} value @param {number} at 几秒之后
 */
function setParam(param, value, at = 0) {
  if (CAN.schedule) param.setValueAtTime(value, ctx.currentTime + at);
  else param.value = value;
}

/**
 * 让一个音频参数在 dur 秒内从 from 平滑地变到 to
 * @param {boolean} exp true = 按指数变化（音量、音高听起来才均匀），false = 线性
 */
function rampParam(param, from, to, dur, at = 0, exp = true) {
  if (CAN.schedule) {
    const t = ctx.currentTime + at;
    if (exp) param.exponentialRampToValueAtTime(to, t + dur);
    else param.linearRampToValueAtTime(to, t + dur);
    return;
  }
  // 降级：每 30 毫秒左右设一次值，拼出一条近似曲线
  setTimeout(() => {
    const steps = Math.max(2, Math.round(dur / 0.03));
    let k = 0;
    const id = setInterval(() => {
      k++;
      const f = Math.min(1, k / (steps - 1));
      param.value = exp ? from * Math.pow(to / from, f) : from + (to - from) * f;
      if (k >= steps) clearInterval(id);
    }, (dur / (steps - 1)) * 1000);
  }, at * 1000);
}

/**
 * 让一个音源在 at 秒后开始，响 dur 秒（外加一点收尾）后停
 */
function play(src, at, dur) {
  if (CAN.schedule) {
    const t = ctx.currentTime + at;
    src.start(t);
    src.stop(t + dur + 0.05);
  } else {
    // 降级：用定时器安排开始和结束
    setTimeout(() => {
      try {
        src.start();
        setTimeout(() => {
          try {
            src.stop();
          } catch (e) {
            // 已经停过了
          }
        }, (dur + 0.05) * 1000);
      } catch (e) {
        // 这个音源启动不了：直接不出这一声
      }
    }, at * 1000);
  }
}

/**
 * 播放一个简单音调
 * @param {number} freq 起始频率 @param {number} dur 时长
 * @param {string} type 波形 @param {number} vol 音量 @param {number} toFreq 结束频率（滑音）
 * @param {number} delay 延迟开始
 */
function tone(freq, dur, type = 'sine', vol = 0.3, toFreq = null, delay = 0) {
  if (!ctx || !enabled) return;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  setParam(o.frequency, freq);
  if (toFreq) rampParam(o.frequency, freq, toFreq, dur);
  // 包络：10 毫秒内冲到音量，再到结束时衰减到接近 0
  setParam(g.gain, 0.0001);
  rampParam(g.gain, 0.0001, vol, 0.01);
  rampParam(g.gain, vol, 0.0001, dur - 0.01, 0.01);
  o.connect(g).connect(master);
  play(o, delay, dur);
}

/**
 * 播放一段滤波噪声（风声、撞击、嗖嗖声）。
 * 平台没有滤波器时（抖音）原样播放白噪声，声音会“毛”一些。
 * @param {number} dur 时长 @param {number} f0 滤波起始频率 @param {number} f1 滤波结束频率
 * @param {number} vol 音量 @param {string} type 滤波类型
 */
function noise(dur, f0, f1, vol = 0.4, type = 'bandpass') {
  if (!ctx || !enabled) return;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  let node = src;
  if (CAN.filter) {
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = 1.2;
    setParam(f.frequency, f0);
    rampParam(f.frequency, f0, f1, dur);
    src.connect(f);
    node = f;
  }
  const g = ctx.createGain();
  setParam(g.gain, vol);
  rampParam(g.gain, vol, 0.0001, dur);
  node.connect(g).connect(master);
  play(src, 0, dur);
}

/** 各种游戏音效 */
export const sfx = {
  click: () => tone(880, 0.06, 'triangle', 0.2),
  buy: () => {
    tone(660, 0.08, 'triangle', 0.25);
    tone(990, 0.12, 'triangle', 0.25, null, 0.07);
  },
  error: () => tone(200, 0.15, 'square', 0.12, 140),
  pull: (p) => tone(180 + p * 400, 0.05, 'sawtooth', 0.04), // 拉弓时的吱吱声，力度越大音越高
  launch: () => {
    noise(0.5, 800, 3000, 0.5);
    tone(300, 0.3, 'triangle', 0.25, 900);
  },
  coin: () => {
    tone(1320, 0.07, 'square', 0.08);
    tone(1760, 0.12, 'square', 0.08, null, 0.05);
  },
  fish: () => [784, 988, 1175, 1568].forEach((f, i) => tone(f, 0.15, 'triangle', 0.22, null, i * 0.06)),
  hit: () => {
    noise(0.35, 600, 120, 0.7, 'lowpass');
    tone(120, 0.25, 'sine', 0.4, 50);
  },
  shield: () => tone(500, 0.4, 'sine', 0.3, 1500),
  boost: () => tone(400, 0.35, 'sawtooth', 0.12, 1200),
  rocket: () => {
    noise(3, 400, 1500, 0.35, 'lowpass');
    tone(150, 0.6, 'sawtooth', 0.15, 600);
  },
  magnet: () => tone(300, 0.5, 'sine', 0.25, 900),
  /** 起跳音效；vol 音量比例（冲坡顶小跳用 0.5） */
  jump: (vol = 1) => tone(350, 0.3, 'triangle', 0.22 * vol, 800),
  /** 签到/领奖：一串上升的音符 */
  reward: () => [784, 988, 1175, 1568].forEach((f, i) => tone(f, 0.18, 'triangle', 0.22, null, i * 0.07)),
  land: () => noise(0.25, 900, 200, 0.4, 'lowpass'),
  fall: () => tone(700, 1.0, 'triangle', 0.25, 90),
  win: () => [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.3, 'triangle', 0.25, null, i * 0.1)),
  lose: () => [392, 330, 262].forEach((f, i) => tone(f, 0.3, 'triangle', 0.22, null, i * 0.15)),
  star: (i) => tone(880 + i * 220, 0.25, 'triangle', 0.25),
};

/**
 * 更新持续的滑雪声：速度越快声音越大越尖
 * @param {number} speed 当前速度（m/s），传 0 表示静音
 * @param {string} surface 地面类型 snow/ice/deep
 */
export function updateSlide(speed, surface) {
  if (!ctx || !enabled) return;
  if (!slideNode) {
    slideNode = ctx.createBufferSource();
    slideNode.buffer = noiseBuf;
    slideNode.loop = true;
    slideGain = ctx.createGain();
    slideGain.gain.value = 0;
    if (CAN.filter) {
      slideFilter = ctx.createBiquadFilter();
      slideFilter.type = 'bandpass';
      slideFilter.Q.value = 0.8;
      slideNode.connect(slideFilter);
      slideFilter.connect(slideGain);
    } else {
      slideNode.connect(slideGain); // 没有滤波器：只有一条平滑的音量线
    }
    slideGain.connect(master);
    slideNode.start();
  }
  const k = Math.min(1, speed / 30);
  const base = surface === 'ice' ? 2500 : surface === 'deep' ? 500 : 1200;
  /**
   * 让一个参数在约 0.1 秒内靠拢目标值：能调度就用 setTargetAtTime，
   * 不能就每帧自己往前挪一点（每帧挪 12%，60 帧下大约就是 0.1 秒的量级）
   */
  const follow = (param, target) => {
    if (CAN.schedule && typeof param.setTargetAtTime === 'function') param.setTargetAtTime(target, ctx.currentTime, 0.1);
    else param.value += (target - param.value) * 0.12;
  };
  if (slideFilter) follow(slideFilter.frequency, base + k * 1500);
  follow(slideGain.gain, speed > 0.5 ? 0.05 + k * 0.18 : 0);
}
