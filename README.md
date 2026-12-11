# 暹罗猫滑雪（ski-cat）

[English](README.en.md)

用弹弓把暹罗猫发射出去、一路滑到终点的 3D 滑雪小游戏。
200 关（10 张地图）、装备升级、道具、15 个角色、雪橇外观、每日签到与任务、星级通关。

**一套代码，三个平台：**

| 平台 | 状态 | 怎么玩 |
| --- | --- | --- |
| 网页 | ✅ 正式 | 浏览器直接打开，可“添加到主屏幕”离线玩 |
| 微信小游戏 | ✅ 已支持 | 开发者工具导入后上传，体验版/正式版 |
| 抖音小游戏 | ✅ 已支持 | 开发者工具导入后上传 |

> 小游戏包目前只在浏览器模拟器和打包检查里验证过，**还没在微信 / 抖音开发者工具和真机上跑过**。第一次用开发者工具打开时，请先看下面的“已知限制”。

- 玩法：起点按住角色向下拉、松手发射；滑行时按住屏幕出现摇杆，左右拖动转向。电脑上可用 ← → 转向、空格发射。
- 美术和音效全部由代码生成，没有任何外部素材。
- 赛道：每关是一条蜿蜒下山的雪道，难度来自地形起伏——陡坡、凹地、上坡、连续起伏、雪包、冰面、深雪、侧风；路上的障碍很少，而且只占一侧。选关页每一关都画出这条雪道的路线图。

## 怎么运行

### 网页

源码是原生 ES 模块 + Service Worker，**不能直接双击 `index.html`**，需要一个本地服务器：

```bash
npm run serve            # 零依赖，起来后访问 http://localhost:8787/
```

（或者任意静态服务器，比如 `npx serve`。）

### 小游戏

```bash
npm install              # 只装一个开发依赖 esbuild
npm run build            # 两个平台都打；也可以 npm run build:weixin / npm run build:douyin
```

产物在 `dist/weixin/` 和 `dist/douyin/`，各是一个 `game.js`（约 0.85 MB）加 `game.json`、`project.config.json`。

1. 装对应平台的开发者工具：[微信开发者工具](https://developers.weixin.qq.com/minigame/dev/guide/)、[抖音开发者工具](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/dev-tools/mini-app-developer-instrument)。
2. “导入项目”，目录选 `dist/weixin/`（或 `dist/douyin/`）。
3. 配置里 `appid` 先是 `touristappid`（游客模式），拿到自己的 AppID 后在工具里替换。
4. 真机预览 → 上传 → 在后台设为体验版，把体验者的账号加进去。

### 没装开发者工具：浏览器模拟器

```bash
npm run build
npm run serve
# 打开 http://localhost:8787/tools/sim/?target=weixin   （或 ?target=douyin）
```

模拟器把浏览器包装成 `wx` / `tt` 的样子来加载小游戏包，可以验证打包和代码逻辑；
真机上的 WebGL、音频、字体渲染仍然要以开发者工具和真机为准。手机和电脑连同一个 Wi-Fi 时，用电脑的局域网 IP 打开也能在手机上试。

其它命令：`npm run check` 做三项检查、不写文件——两个平台能否打包、产物是否合规，以及**网页版的离线缓存清单**：`sw.js` 里的 `FILES` 要和入口实际引用到的文件一致。新增了 js 文件却忘了写进清单的话，在线时看不出来（缓存没有就走网络），离线打开却会整个起不来。

**改关卡**：关卡由 `js/core/levels.js` 按固定种子生成，不用一个个手摆。改完跑一遍自检——不开游戏，把全部关卡过一遍（路线会不会自我贴近、障碍有没有留通路），再用三种机器人各玩一局：

```bash
npm run check:levels                   # 等于 node tools/check-levels.mjs：全部关卡
node tools/check-levels.mjs 61 80      # 只查第 61~80 关
node tools/check-levels.mjs --detail   # 吃不满鱼干的关，逐条写出是在什么情况下错过的
```

任何一项不达标时退出码为 1。地形参数都在 `levels.js` 顶部的各地形函数和 `MAP_STYLE` 里。

## 目录结构

```
index.html, css/, manifest.webmanifest, sw.js   网页外壳（加载画面、离线缓存）
js/
  main.js            网页入口
  app.js             三个平台共用的启动流程：建游戏和界面、分发指针、主循环
  audio.js           WebAudio 合成音效（不支持调度的平台自动降级）
  platform/          平台层：游戏代码只认这里，不直接碰 window / wx / tt
    web.js  weixin.js  douyin.js
  core/              纯逻辑，不依赖渲染和平台：配置、关卡、物理、赛道数据、存档、每日任务
  render/            three.js：模型、赛道场景、特效、界面贴图叠加（overlay.js）
  game/game.js       单局流程和 3D 场景（相机、输入、发射、结算）
  version.js         版本号（设置界面里显示的）
  ui/                全部界面，都画在画布上：kit（图层/点击/滚动）、draw（绘图积木）、vectors（图标）、route（选关页的路线小图）、hud、ui（菜单）、panels
  entry/             小游戏入口：补垫片、检查 WebGL2、启动
minigame/            小游戏工程文件：weixin/ douyin/ 各有 game.json、project.config.json
tools/               build-minigame.mjs（打包）、serve.mjs（本地服务器）、check-levels.mjs（关卡自检）、check-offline.mjs（离线缓存清单自检）、sim/（模拟器）
vendor/              three.js r187
```

## 平台说明与已知限制

**渲染：three.js r187 只支持 WebGL2。**
- 网页：需要支持 WebGL2 的浏览器。拿不到时会显示提示。
- 微信：安卓 8.0.24 起支持；iOS 要进高性能模式（`game.json` 里已设 `"iOSHighPerformance": true`），**需要在公众平台首页“游戏能力地图 → 生产提效包”里开通高性能模式**，并且系统为 iOS 15 以上。
- 抖音：基础库 3.70.0.0 起支持。
- 拿不到 WebGL2 时游戏不启动，画布上会显示一行提示，请按提示升级。

**界面**：小游戏没有 DOM，所有界面都用 Canvas 2D 画在离屏画布上，再贴到 3D 画面上方（`js/render/overlay.js`）。网页走同一条路径。

**图标**：界面上的功能性图标（每日、选关、商店、设置、道具、终点旗、锁等）是用路径画的，见 `js/ui/vectors.js`，不依赖系统字体。只有地图图标这类装饰还用 Emoji，并且会自动检测：平台没有彩色 Emoji 时改成看得见的画法，没有这个字符时用序号代替。

**音效**：全部实时合成。抖音的 WebAudio 没有滤波器节点、也不保证支持按时间表调度，音效会自动降级（声音会“毛”一些）；抖音的开发者工具里预览不出声音，要真机听。

**存档**：本地存档，带版本号（`save.version`），改结构时在 `storage.js` 的 `migrate()` 里写迁移。

**输入口令**：网页上弹一个真正的输入框来调出键盘；小游戏上走各自的键盘接口。

**上架**（这次没有实测，以平台后台为准）：
- 微信小游戏支持个人注册；正式发布前要过版本审核和小游戏备案、小程序备案，官方估计 13–37 个工作日，但不影响开发。
- 抖音小游戏支持个人，但准入需要软件著作权，还要小游戏备案和 ICP 核准；另外上架必接“侧边栏复访”，`js/platform/douyin.js` 里已经留了 `platform.openSidebar()`。

## 开发约定

- **提交**：一行中文说明改了什么（例：“新增 90 关起伏赛道、圆形摇杆……，修复……”），不改写历史的常规操作直接提交到 `main`；大改动开分支合回。AI 协作的提交在末尾加一行 `Co-Authored-By`。
- **发布网页版**：推到 `main` 会自动发布到 GitHub Pages。`sw.js` 里的 `VERSION` 加 1，手机上才会更新到新版本。新增了 js 文件要写进同一个文件里的 `FILES` 清单（`npm run check` 会核对）。
- **版本号**： 设置里显示的版本在 `js/version.js`，发新版本时它和 `package.json`、`sw.js` 的 `VERSION` 一起改。打完包先看设置里的版本号，就知道手机有没有更新。
- **改数值**：优先只改 `js/core/config.js`。
- **加平台能力**：在 `js/platform/` 的三个实现里都补上同名字段，字段含义见 `web.js`。
- **three.js 版本**：升级时注意 `vendor/three.module.min.js` 用到的浏览器接口，`js/entry/minigame.js` 里的垫片只覆盖了现在用到的这几样。

## 致谢

- [three.js](https://threejs.org/)（MIT，见 `vendor/three.LICENSE`）
