// =============================================================
// route.js —— 选关页每一关的路线小图
// 关卡的赛道数据是纯数据、不依赖 Three.js，所以不用进 3D 场景就能把一条雪道画出来：
// 俯视图顺时针转 90 度（起点在左、终点在右，正好贴合横长的小格子），按真实比例缩进方框里，
// 像雪场地图上标出来的那条雪道。
// =============================================================
import { getLevel } from '../core/levels.js';
import { buildTrackData } from '../core/trackdata.js';

/** 路线上每 4 米取一个点（弯道半径都在 80 米以上，这样画出来已经足够圆滑） */
const STEP = 4;

/** 每一关的路线算一次就存下来 */
const cache = new Map();
const tmp = { x: 0, y: 0, z: 0 };

/**
 * 某一关的路线（俯视图顺时针转 90 度）。坐标单位是米：起点在 (0, 0)，沿赛道前进是 x 增大，
 * 赛道的右侧是 y 减小（也就是图上的上方）
 * @param {number} id 关卡号
 * @returns {{x:Float32Array, y:Float32Array, x0:number, y0:number, x1:number, y1:number,
 *            at:(s:number,d:number)=>[number, number]}} 路线上的点和包围盒；at() 把赛道上的位置换算成同一套坐标
 */
function routeOf(id) {
  const hit = cache.get(id);
  if (hit) return hit;
  const level = getLevel(id);
  const tr = buildTrackData(level);
  // 画到终点线往后 16 米为止：再往后是冲线后的缓冲区，画出来只是多一截直线
  const last = level.finishS + 16;
  const n = Math.floor(last / STEP) + 2;
  const x = new Float32Array(n), y = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    tr.toWorld(Math.min(k * STEP, last), 0, 0, tmp);
    // 赛道起步时朝 -z 方向走。俯视图是 (x 向右、-z 向下)，顺时针转 90 度后：前进方向变成向右，右边变成向上
    x[k] = -tmp.z;
    y[k] = -tmp.x;
  }
  // 包围盒
  let x0 = 0, x1 = 0, y0 = 0, y1 = 0;
  for (let k = 0; k < n; k++) {
    x0 = Math.min(x0, x[k]);
    x1 = Math.max(x1, x[k]);
    y0 = Math.min(y0, y[k]);
    y1 = Math.max(y1, y[k]);
  }
  const r = {
    x,
    y,
    x0,
    y0,
    x1,
    y1,
    finishS: level.finishS,
    // 标出高低分岔和必须提前选边的木桥，不把建筑投影误当作平地。
    decks: level.structures.filter((deck) => deck.rise || deck.h < 0.12),
    /** 把赛道上的位置换算成这套坐标 */
    at: (s, d) => {
      tr.toWorld(s, d, 0, tmp);
      return [-tmp.z, -tmp.x];
    },
  };
  cache.set(id, r);
  return r;
}

/**
 * 把某一关的路线画进一个方框：白色粗描边夹一条地图颜色的细线，起点一个圆点，终点一面小旗
 * @param {CanvasRenderingContext2D} c
 * @param {number} id 关卡号
 * @param {number} x @param {number} y @param {number} w @param {number} h 方框（左上角和宽高）
 * @param {object} o { color 夹在白边里的细线的颜色, pad 四周留白(默认 5), plain true = 只画一条灰色细线（没解锁的关） }
 * @returns {(s:number, d:number) => [number, number]} 把赛道上的位置换算成方框里的坐标，用来标鱼干、当前位置之类
 */
export function drawRoute(c, id, x, y, w, h, o = {}) {
  const r = routeOf(id);
  const pad = o.pad ?? 5;
  // 等比缩放，整体居中
  const k = Math.min((w - pad * 2) / Math.max(1, r.x1 - r.x0), (h - pad * 2) / Math.max(1, r.y1 - r.y0));
  const ox = x + w / 2 - ((r.x0 + r.x1) / 2) * k;
  const oy = y + h / 2 - ((r.y0 + r.y1) / 2) * k;
  const put = (px, py) => [ox + px * k, oy + py * k];

  c.save();
  c.lineJoin = c.lineCap = 'round';
  c.beginPath();
  for (let i = 0; i < r.x.length; i++) {
    const [px, py] = put(r.x[i], r.y[i]);
    if (i) c.lineTo(px, py);
    else c.moveTo(px, py);
  }
  if (!o.plain) {
    c.strokeStyle = '#ffffff';
    c.lineWidth = 4.2; // 白色描边：线在浅色小图上也能一眼看清
    c.stroke();
  }
  c.strokeStyle = o.plain ? '#78909c' : o.color || '#1e88e5';
  c.lineWidth = o.plain ? 1.2 : 1.8;
  c.stroke();

  if (!o.plain) {
    for (const deck of r.decks) {
      const [startX, startY] = put(...r.at(deck.s0, 0));
      const [endX, endY] = put(...r.at(deck.s1, 0));
      const side = Math.sign(deck.d);
      c.beginPath();
      c.moveTo(startX, startY);
      if (deck.rise) {
        // 小地图上夸大横向分离，避免两条实际只差三四米的线重合。
        c.quadraticCurveTo((startX + endX) / 2, (startY + endY) / 2 - side * 8, endX, endY);
      } else c.lineTo(endX, endY);
      c.strokeStyle = deck.rise ? '#ffb32d' : '#92542a';
      c.lineWidth = deck.rise ? 1.6 : 2.8;
      c.stroke();
    }
    // 起点：白心圆点
    const [sx, sy] = put(r.x[0], r.y[0]);
    c.beginPath();
    c.arc(sx, sy, 3, 0, Math.PI * 2);
    c.fillStyle = '#ffffff';
    c.fill();
    c.lineWidth = 1.4;
    c.strokeStyle = o.color || '#1e88e5';
    c.stroke();
    // 终点：一面小旗
    const [fx, fy] = r.at(r.finishS, 0);
    const [ex, ey] = put(fx, fy);
    c.beginPath();
    c.moveTo(ex + 0.5, ey + 3.5);
    c.lineTo(ex + 0.5, ey - 6);
    c.lineWidth = 1.6;
    c.strokeStyle = '#ffffff';
    c.stroke();
    c.beginPath();
    c.moveTo(ex + 0.5, ey - 6);
    c.lineTo(ex + 8.5, ey - 3.8);
    c.lineTo(ex + 0.5, ey - 1.6);
    c.closePath();
    c.fillStyle = '#e53935';
    c.fill();
  }
  c.restore();
  return (s, d) => put(...r.at(s, d));
}
