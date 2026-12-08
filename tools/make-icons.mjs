// =============================================================
// make-icons.mjs —— 生成应用图标 PNG（零依赖，只用 Node 自带的 zlib）
// 用法：node tools/make-icons.mjs
// 输出：icons/icon-180.png（iPhone 主屏幕）、icon-192.png、icon-512.png
// 图案：蓝天雪坡背景 + 暹罗猫脸（深色耳朵和面罩、蓝眼睛、红围巾）
// =============================================================
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

/** CRC32 校验（PNG 格式要求） */
const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** 生成一个 PNG 数据块 */
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/**
 * 把 RGBA 像素编码成 PNG
 * @param {number} w 宽 @param {number} h 高 @param {Uint8Array} rgba 像素
 */
function encodePNG(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0; // 每行的过滤类型：无
    rgba.subarray(y * w * 4, (y + 1) * w * 4).forEach((v, i) => (raw[y * (w * 4 + 1) + 1 + i] = v));
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // 位深
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** 十六进制颜色转 [r,g,b] */
const hex = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
/** 颜色线性混合 */
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

/** 点到椭圆的“归一化距离”（<1 在内部） */
const ell = (x, y, cx, cy, rx, ry) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;

/** 点是否在三角形内 */
function inTri(px, py, a, b, c) {
  const s = (p1, p2, p3) => (p1[0] - p3[0]) * (p2[1] - p3[1]) - (p2[0] - p3[0]) * (p1[1] - p3[1]);
  const p = [px, py];
  const d1 = s(p, a, b), d2 = s(p, b, c), d3 = s(p, c, a);
  const neg = d1 < 0 || d2 < 0 || d3 < 0, pos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(neg && pos);
}

/**
 * 计算图标上某一点的颜色（坐标归一化到 0~1）
 * 后画的图层覆盖先画的
 */
function shade(x, y) {
  // 背景：天空渐变
  let c = mix(hex(0x6fbdf0), hex(0xd8f0ff), y);
  // 远处雪山
  if (y > 0.3 + Math.abs(x - 0.18) * 0.9 || y > 0.36 + Math.abs(x - 0.85) * 0.9) c = mix(hex(0xffffff), hex(0xdcecf8), 0.3);
  // 近处雪坡
  if (y > 0.78 + Math.sin(x * 6) * 0.03) c = hex(0xffffff);
  const body = hex(0xf3e5cc), point = hex(0x3b2a20);
  // 耳朵（深色）+ 内耳（粉色）
  const earL = [[0.27, 0.42], [0.33, 0.16], [0.46, 0.34]];
  const earR = [[0.73, 0.42], [0.67, 0.16], [0.54, 0.34]];
  if (inTri(x, y, ...earL) || inTri(x, y, ...earR)) c = point;
  if (inTri(x, y, [0.31, 0.38], [0.335, 0.23], [0.42, 0.34]) || inTri(x, y, [0.69, 0.38], [0.665, 0.23], [0.58, 0.34])) c = hex(0xf8bbd0);
  // 脸
  if (ell(x, y, 0.5, 0.55, 0.27, 0.24) < 1) c = body;
  // 深色面罩
  if (ell(x, y, 0.5, 0.62, 0.17, 0.15) < 1) c = point;
  // 眼睛：蓝色 + 瞳孔 + 高光
  for (const ex of [0.42, 0.58]) {
    if (ell(x, y, ex, 0.56, 0.05, 0.055) < 1) c = hex(0x5ec8ff);
    if (ell(x, y, ex, 0.565, 0.022, 0.04) < 1) c = hex(0x0d1b2a);
    if (ell(x, y, ex - 0.015, 0.54, 0.012, 0.012) < 1) c = hex(0xffffff);
  }
  // 粉鼻子
  if (inTri(x, y, [0.475, 0.64], [0.525, 0.64], [0.5, 0.67])) c = hex(0xf48fb1);
  // 红围巾
  if (y > 0.76 && y < 0.84 && Math.abs(x - 0.5) < 0.25) c = hex(0xe53935);
  if (y > 0.8 && y < 0.95 && x > 0.6 && x < 0.68) c = hex(0xc62828);
  return c;
}

/**
 * 渲染指定尺寸的图标（3×3 超采样抗锯齿）
 * @param {number} size 边长
 */
function render(size) {
  const px = new Uint8Array(size * size * 4);
  const SS = 3;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let acc = [0, 0, 0];
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const c = shade((x + (sx + 0.5) / SS) / size, (y + (sy + 0.5) / SS) / size);
          acc = acc.map((v, i) => v + c[i]);
        }
      }
      const k = (y * size + x) * 4;
      px[k] = acc[0] / (SS * SS);
      px[k + 1] = acc[1] / (SS * SS);
      px[k + 2] = acc[2] / (SS * SS);
      px[k + 3] = 255; // iOS 图标不能有透明
    }
  }
  return encodePNG(size, size, px);
}

mkdirSync('icons', { recursive: true });
for (const s of [180, 192, 512]) {
  writeFileSync(`icons/icon-${s}.png`, render(s));
  console.log(`已生成 icons/icon-${s}.png`);
}
