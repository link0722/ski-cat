# 暹罗猫滑雪（ski-cat）

> 零外部素材、纯代码生成的 3D 滑雪小游戏：一座滑不到尽头的雪山，靠升级弹弓和雪橇越滑越远；10 套雪场地图、15 位可玩角色、12 款雪橇外观与逐级解锁的雪橇部件，一套代码同时运行于网页、微信小游戏与抖音小游戏。

[![CI](https://github.com/link0722/ski-cat/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/link0722/ski-cat/actions/workflows/ci.yml)
![Version](https://img.shields.io/badge/version-2.7.0-blue)
![Platforms](https://img.shields.io/badge/platforms-Web%20%7C%20WeChat%20%7C%20Douyin-26a69a)

[English](README.en.md) · [**立即在线试玩（GitHub Pages）**](https://link0722.github.io/ski-cat/) · [更新日志](CHANGELOG.md) · [贡献指南](CONTRIBUTING.md) · [反馈问题](https://github.com/link0722/ski-cat/issues/new/choose)

## 快速开始

### 在线直接玩（推荐）

打开 [https://link0722.github.io/ski-cat/](https://link0722.github.io/ski-cat/) 即可在手机或电脑浏览器中开滑；手机端可“添加到主屏幕”离线游玩（当前版本可在游戏内 `设置` 底部核对，最新版本为 `v2.7.0`）。

### 本地运行网页版

源码为原生 ES 模块 + Service Worker，不能直接双击 `index.html`，请使用内置零依赖服务器启动：

```bash
npm run serve
# 启动后访问 http://localhost:8787/
```

### 打包微信 / 抖音小游戏

```bash
npm ci               # 安装唯一开发依赖 esbuild
npm run build        # 同时打包 dist/weixin/ 和 dist/douyin/
```

用 [微信开发者工具](https://developers.weixin.qq.com/minigame/dev/guide/) 或 [抖音开发者工具](https://developer.open-douyin.com/docs/resource/zh-CN/mini-game/develop/dev-tools/mini-app-developer-instrument) 导入对应 `dist/<平台>/` 目录即可预览与上传。没有开发者工具时可打开 `http://localhost:8787/tools/sim/?target=weixin`（或 `?target=douyin`）进行浏览器模拟验证。

## 主要功能

- **前 1320 米的固定赛道“越过雪脊”**：从发射台起依次是松林垭口（220 米）→ 冰晶管道 → 冰湖入口（480 米）→ 结冰湖泊 → 冰瀑顶（780 米）→ 巨型冰瀑 → 云门（1080 米）→ 云门雪谷 → 下一谷（1320 米），五座 U 型雪谷一座接一座：大下坡攒速度，圆滑的谷底，再爬对面的大上坡。动能不够就停在上坡上，升几级弹弓 / 雪橇再翻过坡顶，落进后面的冰管、冰湖、冰瀑里重新提速。每道坡顶一座写着名字的拱门；这一段没有加速带和障碍，停在哪里只看地形、重力和摩擦。压实雪道更滑，粉雪堆会陷，走线直接影响距离。
- **走完固定赛道是无尽的雪山**：之后整座山由固定种子逐段生成、滑到哪里加载到哪里，所有玩家滑的是同一座山。先是 7.7° 的陡坡，越往下滑坡越缓，一路放缓到 2°——停在哪里由物理决定。
- **真实物理、只靠转向**：弹射给出动能，之后重力沿坡蓄能、雪面摩擦耗能、空气阻力限速；冲过坡顶自然腾空，落地只保留沿坡面的动量；冲不上反坡就停下。玩家唯一要做的就是在屏幕右侧左右拖动转向。
- **升级 = 滑得更远**：弹弓决定初速，雪橇决定摩擦与极速，操控决定转向。前 30 级由固定赛道的五道坡顶把关——三项同级大约 6 / 12 / 18 / 24 / 30 级依次翻过，0 级第一局停在 210 米上下；之后由一段段收尾反坡和 U 形弯把关，每道坡刚好高到“再低几级的雪橇翻不过去”——满级约 6700 米；12 级不转向会漏掉冰管出口的压实雪道，过不了第二道坡顶。
- **雪橇与部件**：随“雪橇”升级依次装上扶手、导流罩、飞翼、钛合金滑刃、推进挂架、磁力护环与凤凰之翼，每个部件既是外观也是被动。
- **十种路段与路上的奖励**：缓坡巡航、连续起伏、跳台、半管碗池、台地加速带、回转旗门、弹跳垫、滑翔长坡、林间穿行、U 形弯；普通路段尽头一道反坡，坡脚铺一条 24 米的加速跑道，路边散落金币、鱼干、冰面快线、深雪与障碍。每 500 米一道里程拱门，里程碑第一次到达发放一次性金币。
- **一路变换的九种路面**：整座山按里程轮换路段类型——新雪坡、冰川隧道（顶上封住、满地是冰）、暴雪松林、雪覆草坡、冻雨草坡、冰湖、风雪峡谷、冰塔林、高山雪脊，走完一圈再循环；每种路面有自己的摩擦和抓地（冰面滑、草地阻力大但抓得稳、湖面几乎抓不住地），进入路段时有拱门和提示。
- **雪橇滑过会结冰**：在雪地和草坡上滑过的路线会在身后冻成一条发亮的冰痕，一直保留到下一局；压在冻痕上转向更飘（抓地差两成多），但速度不变，不会靠它滑得更远。
- **U 形弯**：大约每 1.2 公里一个：先一道大上坡，冲过坡顶落进收窄到 26 米的 U 形槽里绕 150°——槽底横窄、两壁陡峭，出弯紧接一段近平的底部和一道很陡的下坡。大上坡同样是一道关：翻不过去这一局就停在那里。
- **10 套雪场地图**：在商店预览并切换初雪坡、松林小径、冰湖、跳台峡谷、暴风雪之夜、极光冰原、樱花雪谷、糖果雪乡、火山温泉、香菇仔之巅，实时更换 360° 雪山远景、路面纹理、生态树种、雪村与程序化 BGM。
- **15 位角色、12 款雪橇外观与被动技能**：全部 3D 模型、纹理与 WebAudio 音效均由代码实时生成，高阶角色与外观附带真实速度、抓地、滑翔、磁吸、自带护盾或金币加成技能。
- **长线养成与离线畅玩**：100 级核心升级 + 40 级收入升级、里程碑、纪录面板、每日签到与任务、离线 PWA 缓存自动更新；从新档到升满约 130 局。

## 兼容性与限制

- **WebGL2 必需**：基于 Three.js r187，需支持 WebGL2 的浏览器；微信小游戏需安卓 8.0.24+ 或 iOS 15+（开启高性能模式）；抖音小游戏需基础库 3.70.0.0+。
- **界面与存档**：全 Canvas 2D 叠加渲染，不依赖 DOM；进度保存在本地存档（`skicat.save.v1`），更换浏览器或清理站点数据会重置进度。
- **小游戏真机说明**：小游戏产物在 CI 打包与模拟器均经过自动校验，上架前仍建议在对应平台开发者工具完成真机性能与音频复核。

## 反馈与参与

- 遇到 Bug 或异常：请使用 [Bug 反馈模板](https://github.com/link0722/ski-cat/issues/new?template=bug_report.yml)（请勿在公开 Issue 中粘贴个人隐私或敏感凭证）。
- 功能建议与使用咨询：请使用 [功能建议](https://github.com/link0722/ski-cat/issues/new?template=feature_request.yml) 或 [使用咨询](https://github.com/link0722/ski-cat/issues/new?template=question.yml)。
- 参与开发与本地校验命令见 [CONTRIBUTING.md](CONTRIBUTING.md)；项目卡与自动化运维见 [docs/PROJECT_CARD.md](docs/PROJECT_CARD.md) 与 [docs/AUTOMATION_RUNBOOK.md](docs/AUTOMATION_RUNBOOK.md)。

## 目录结构速览

```text
index.html, css/, manifest.webmanifest, sw.js   网页入口与离线缓存
js/
  core/          纯逻辑（数值配置、无限雪山生成、120Hz 物理、按需扩展的赛道数据、存档、每日任务）
  render/        Three.js 渲染（雪橇与部件、360° 天空雪山、按 128 米分块流式加载的雪道、粒子、UI 叠加）
  game/          单局流程、相机与转向输入
  ui/            全 Canvas 2D 菜单、HUD、商店、纪录与弹窗
  platform/      Web / 微信 / 抖音平台抽象层
  entry/         小游戏入口与垫片
tools/           本地服务、打包、山体/地形物理/养成经济/离线/文档/发布与自动化脚本
docs/            项目卡、发布清单与自动化运维手册
.github/         Issue/PR 模板、标签清单与 GitHub Actions 工作流
```

## 致谢

- [three.js](https://threejs.org/)（MIT，见 `vendor/three.LICENSE`）
