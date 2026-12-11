// =============================================================
// audio.js —— 用 Web Audio 实时合成音效（不需要任何音频文件）
// 注意：iOS 要求必须在用户第一次点击后才能出声，见 unlock()。
// 音频上下文从平台层拿（网页是 window.AudioContext，小游戏有自己的 WebAudio 实现）。
// =============================================================
import { platform } from './platform/index.js';

let ctx = null; // AudioContext
let master = null; // 总音量
let noiseBuf = null; // 白噪声缓冲（用于风声、撞击声）
let enabled = true; // 音效开关
let slideNode = null; // 持续的滑雪“沙沙”声
let slideGain = null;
let slideFilter = null;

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
    }
    if (ctx.state === 'suspended') ctx.resume();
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
 * 播放一个简单音调
 * @param {number} freq 起始频率 @param {number} dur 时长
 * @param {string} type 波形 @param {number} vol 音量 @param {number} toFreq 结束频率（滑音）
 * @param {number} delay 延迟开始
 */
function tone(freq, dur, type = 'sine', vol = 0.3, toFreq = null, delay = 0) {
  if (!ctx || !enabled) return;
  const t0 = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  if (toFreq) o.frequency.exponentialRampToValueAtTime(toFreq, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol, t0 + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(master);
  o.start(t0);
  o.stop(t0 + dur + 0.05);
}

/**
 * 播放一段滤波噪声（风声、撞击、嗖嗖声）
 * @param {number} dur 时长 @param {number} f0 滤波起始频率 @param {number} f1 滤波结束频率
 * @param {number} vol 音量 @param {string} type 滤波类型
 */
function noise(dur, f0, f1, vol = 0.4, type = 'bandpass') {
  if (!ctx || !enabled) return;
  const t0 = ctx.currentTime;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.Q.value = 1.2;
  f.frequency.setValueAtTime(f0, t0);
  f.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(f).connect(g).connect(master);
  src.start(t0);
  src.stop(t0 + dur + 0.05);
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
    slideFilter = ctx.createBiquadFilter();
    slideFilter.type = 'bandpass';
    slideFilter.Q.value = 0.8;
    slideGain = ctx.createGain();
    slideGain.gain.value = 0;
    slideNode.connect(slideFilter).connect(slideGain).connect(master);
    slideNode.start();
  }
  const k = Math.min(1, speed / 30);
  const base = surface === 'ice' ? 2500 : surface === 'deep' ? 500 : 1200;
  slideFilter.frequency.setTargetAtTime(base + k * 1500, ctx.currentTime, 0.1);
  slideGain.gain.setTargetAtTime(speed > 0.5 ? 0.05 + k * 0.18 : 0, ctx.currentTime, 0.1);
}
