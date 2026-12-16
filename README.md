# 暹罗猫滑雪（ski-cat）

> 零外部素材、纯代码生成的 3D 滑雪小游戏：1000 关平铺雪道、10 套雪场地图、15 位可玩角色、12 款雪橇与真实被动技能，一套代码同时运行于网页、微信小游戏与抖音小游戏。

[![CI](https://github.com/link0722/ski-cat/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/link0722/ski-cat/actions/workflows/ci.yml)
![Version](https://img.shields.io/badge/version-2.5.1-blue)
![Platforms](https://img.shields.io/badge/platforms-Web%20%7C%20WeChat%20%7C%20Douyin-26a69a)

[English](README.en.md) · [**立即在线试玩（GitHub Pages）**](https://link0722.github.io/ski-cat/) · [更新日志](CHANGELOG.md) · [贡献指南](CONTRIBUTING.md) · [反馈问题](https://github.com/link0722/ski-cat/issues/new/choose)

## 快速开始

### 在线直接玩（推荐）

打开 [https://link0722.github.io/ski-cat/](https://link0722.github.io/ski-cat/) 即可在手机或电脑浏览器中开滑；手机端可“添加到主屏幕”离线游玩（当前版本可在游戏内 `设置` 底部核对，最新版本为 `v2.5.1`）。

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

- **拉弓弹射与立体滑行**：起点下拉至金色甜点区松手触发完美弹射；滑行时支持 2D 摇杆左右压弯、上推抱团俯冲加速、下拉急刹刻雪，副手轻点（或电脑空格键）触发主动起跳与 360° 空中炫技，累积连击进入心流极速。
- **1000 关平铺雪道与 17 种地形**：涵盖陡坡、跳台、旗门回转、冰面、深雪、侧风、雪崩、高架木桥、屋顶与涵洞等立体路段，选关页带虚拟滚动与百关快捷跳转。
- **10 套雪场地图全关卡适配**：在商店预览并切换初雪坡、松林小径、冰湖、跳台峡谷、暴风雪之夜、极光冰原、樱花雪谷、糖果雪乡、火山温泉、香菇仔之巅，实时更换 360° 雪山远景、路面纹理、生态树种、弹簧样式与程序化 BGM。
- **15 位角色、12 款雪橇与被动技能**：全部 3D 模型、纹理与 WebAudio 音效均由代码实时生成，高阶角色与雪橇附带真实速度、抓地、起跳、磁吸、自带护盾或金币加成技能。
- **长线养成与离线畅玩**：100 级核心升级 + 40 级收入升级、每日签到与任务、离线 PWA 缓存自动更新。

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
  core/          纯逻辑（数值配置、1000 关生成、120Hz 物理、赛道数据、存档、每日任务）
  render/        Three.js 渲染（模型、360° 天空雪山、分块赛道、粒子、弹簧、UI 叠加）
  game/          单局流程、相机与输入控制
  ui/            全 Canvas 2D 菜单、HUD、商店、选关与弹窗
  platform/      Web / 微信 / 抖音平台抽象层
  entry/         小游戏入口与垫片
tools/           本地服务、打包、关卡/地形/养成/离线/文档/发布与自动化脚本
docs/            项目卡、发布清单与自动化运维手册
.github/         Issue/PR 模板、标签清单与 GitHub Actions 工作流
```

## 致谢

- [three.js](https://threejs.org/)（MIT，见 `vendor/three.LICENSE`）
