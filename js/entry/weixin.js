// =============================================================
// entry/weixin.js —— 微信小游戏的入口
// 打包时 tools/build-minigame.mjs 会把游戏代码里的 js/platform/index.js
// 换成微信的平台层，所以整个游戏拿到的平台能力都是 wx.* 的实现。
// =============================================================
import { bootMinigame } from './minigame.js';
import { platform } from '../platform/weixin.js';

bootMinigame(wx, platform);
