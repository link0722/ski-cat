// =============================================================
// overlay.js —— 把界面图层贴到 3D 画面上方
//
// 小游戏只有一个上屏画布，而且已经被 3D 渲染占用，界面没法像网页那样
// 另叠一层 DOM。做法和微信官方的“混合渲染”一致：界面画在离屏 2D 画布上，
// 作为贴图贴到正对镜头的矩形上，在 3D 画完之后再画一遍。
// 网页也走同一条路径，这样浏览器里测通的，就是小游戏里跑的。
// =============================================================
import * as THREE from '../../vendor/three.module.min.js';

export class Overlay {
  /** @param {THREE.WebGLRenderer} renderer 游戏的 3D 渲染器（共用它的上下文和画布） */
  constructor(renderer) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    // 正交镜头：坐标和屏幕一致，原点在左上角，y 向下（top=0, bottom=H）
    this.camera = new THREE.OrthographicCamera(0, 1, 0, 1, -10, 10);
    this.quad = new THREE.PlaneGeometry(1, 1);
    this.items = []; // { layer, mesh, tex }
    this.W = 1;
    this.H = 1;
  }

  /** 屏幕尺寸（CSS 像素）变了 */
  setSize(W, H) {
    this.W = W;
    this.H = H;
    this.camera.right = W;
    this.camera.bottom = H;
    this.camera.updateProjectionMatrix();
  }

  /** 开始显示一个图层 */
  add(layer) {
    // 界面画在屏幕平面上：不参与深度测试、不做色调映射
    const o = { transparent: true, opacity: 0, depthTest: false, depthWrite: false, toneMapped: false, side: THREE.DoubleSide };
    let tex = null;
    let material;
    if (layer.solid) {
      // 纯色图层（弹窗遮罩）：不占画布，也不上传贴图
      material = new THREE.MeshBasicMaterial(o);
      material.color.setStyle(layer.solid.color);
    } else {
      tex = new THREE.CanvasTexture(layer.canvas);
      tex.colorSpace = THREE.SRGBColorSpace; // 画布本来就是 sRGB，标对了才不会被再转换一次
      tex.flipY = false; // 镜头的 y 轴是向下的：画布第一行要贴在矩形上沿
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = false;
      material = new THREE.MeshBasicMaterial({ ...o, map: tex });
    }
    const mesh = new THREE.Mesh(this.quad, material);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    this.items.push({ layer, mesh, tex });
  }

  /** 不再显示一个图层，顺便释放它的贴图 */
  remove(layer) {
    const i = this.items.findIndex((it) => it.layer === layer);
    if (i < 0) return;
    const [it] = this.items.splice(i, 1);
    this.scene.remove(it.mesh);
    it.mesh.material.dispose();
    if (it.tex) it.tex.dispose();
  }

  /** 在 3D 画完之后调用：按叠放顺序把所有可见图层画上去 */
  render() {
    if (!(this.W > 0 && this.H > 0) || !this.items.length) return;
    const r = this.renderer;
    r.autoClear = false; // 不清屏：保住已经画好的 3D 画面
    r.clearDepth(); // 深度清掉：界面永远盖在 3D 上
    this.items.forEach((it, i) => {
      const L = it.layer;
      const m = it.mesh;
      m.visible = L.visible && L.alpha > 0.01;
      if (!m.visible) return;
      m.renderOrder = i; // 后加进来的盖在上面
      const z = L.zoom;
      m.scale.set(L.w * z, L.h * z, 1);
      m.position.set(L.x + L.w / 2 + L.dx, L.y + L.h / 2 + L.dy, i * 1e-3);
      m.material.opacity = L.alpha * (L.solid ? L.solid.alpha : 1);
      if (it.tex && L.fresh) {
        it.tex.needsUpdate = true; // 这块内容刚重画过：重新上传贴图
        L.fresh = false;
      }
    });
    r.render(this.scene, this.camera);
    r.autoClear = true;
  }
}
