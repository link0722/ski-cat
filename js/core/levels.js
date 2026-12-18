// =============================================================
// levels.js —— 无限雪山生成器（纯逻辑，不依赖 Three.js）
// 没有关卡：整座山由固定种子按里程逐段生成，滑到哪里生成到哪里。
// 所有玩家滑的是同一座山（换雪场皮肤只换外观），这样“最远纪录”才有可比性，
// 升级弹弓/雪橇之后能明显感觉到“上次停住的那段缓坡，这次滑过去了”。
//
// 前一段是固定的赛道（INTRO_VALLEYS，弹弓之后 1320 米）：五座 U 型雪谷一座接一座 ——
//   大下坡 → 圆滑的谷底 → 大上坡 → 坡顶。雪橇靠下坡攒速度，再靠剩下的动能去爬对面的坡：
//   动能不够就停在上坡上，升几级弹弓 / 雪橇之后就翻过坡顶，落进后面的冰管、冰湖、冰瀑里重新提速。
//   每道坡顶爬多高（rise）按机器人实跑定：三项同级大约 6 / 12 / 18 / 24 / 30 级依次翻过五道坡顶。
//   这一段不摆加速带：停在哪里只看地形、重力和摩擦。走完它才接上往后按里程生成的山。
//
// 山的骨架：
//   固定赛道之后先是约 7.7° 的陡坡，越往下滑坡越缓，到四千多米处只剩 1.6° —— 雪道一路通向山脚。
//   距离因此是三个物理量的直接函数：
//     初速（弹弓）给的是动能；摩擦（雪橇）每米都在吃动能；坡度（走到哪了）在补动能。
//   木雪橇摩擦大，坡一缓到 5° 就滑不动了；满级雪橇到 1.6° 还能保持速度。
//
// 路段类型（BIOMES）：固定赛道之后整座山一段一段地换路面、天气和路边的生态 ——
//   新雪坡 → 冰川隧道 → 暴雪松林 → 雪覆草坡 → 冻雨草坡 → 冰湖 → 风雪峡谷 → 冰塔林 → 高山雪脊，走完一圈循环。
//   分界永远落在段落（section）的起点上：一段路从始至终只属于一种路段。
//
// 距离怎么由升级控制（这是“不升级就停在原地”的关键）：
//   30 级以内由固定赛道的五道坡顶把关（三项同级大约每 6 级翻过一道）；再往后，每一段的尽头有一道收尾反坡，
//   大约 300 米一道，另有间隔更长的 U 形弯大上坡。翻不翻得过去，只看到坡脚时还剩多少速度；而速度是弹弓给的初速
//   减去一路摩擦、加上坡度补回来的净结余。所以每一道反坡都有一个“刚好翻得过去”的等级。
//   PROFILE.gate 给每一道普通反坡定高度（放大只加陡、不加长，山的长相不随它变），让这个等级对上它所在的里程：
//   L 级的雪橇翻得过去前面所有该翻的坡，停在第一道还翻不过去的坡前 —— 距离一道坡一道坡往上走（逐档实测值见 TARGET_CURVE）。
//   动能是累账的：每翻一道坡都要花掉一份，坡定得越高，后面的等级到 U 形弯前的大上坡时就越没劲 ——
//   所以不是每道坡都越高越好，有的坡反而要削矮（倍数小于 1），给后面的等级省力气。
//   U 形弯前的大上坡最吃初速，整座山上统一按 PROFILE.hairpin 缩放（它一变，弯的位置跟着挪，所以只有一个全局倍数）。
//   缓坡的坡度（PROFILE.grade）只负责让各级在自己的里程范围内都有像样的巡航速度，不靠它卡人。
//
// 每一段 = [俯冲] + [引道] + 花式主体 + [缓坡助跑] + [收尾反坡]
//   主体轮流是：缓坡巡航、连续起伏、跳台、半管碗池、台地加速带、回转旗门、弹跳垫、滑翔长坡、林间穿行，以及 U 形弯。
//   引道 30 米：上一段坡顶腾空之后要飞 20 多米才落地，落地稳住之后跳台、旗门这些“要瞄准的东西”才开始出现。
//   助跑 100~170 米：升级价值在这里兑现 —— 同样的缓坡，木雪橇越滑越慢、好雪橇越滑越快。
//   反坡 10~60 米（按倍数表放大，越高越陡、最陡约 30°）：吃掉一份动能，坡脚铺一条 24 米的加速跑道；滑到坡脚时动能不够，这一局就停在这儿。
//   俯冲只在“反坡高过这一段的自然落差”时才补，保证整座山一直在往下走。
//
// 平面：大约每 1.2 公里一个 150° 的 U 形弯（半径 42~50 米；两个之间至少隔 260 米，隔够 760 米一定来一个），左右交替。
//       出弯那条路和进弯那条路先并排一小段、
//       随即以 30° 张开各走各的（离弯心 250 米外就相距 150 米以上），所以只会“擦肩”不会“重叠”。
//       并排的那一小段里，两侧雪堤各让到两路中线的一半处，中间由渲染层补一道雪脊（让多少见 trackdata.capW）。
//       普通弯道是每段开头的一个小 S 弯，走完这一段正好回到车道中线上。
// U 形弯的剖面是真正的 U：先是一道大上坡（普通反坡的 1.3 倍高），冲过坡顶落进收窄到 26 米的弯心 ——
//       横断面是一个 U 形槽（窄窄的平底、陡峭的槽壁，外侧更高），绕过去之后紧接一道很陡的下坡冲出去。
//
// 实体（金币、障碍、加速带……）直接带着“本局状态”字段（taken / knocked / used），
// 物理和渲染共用同一批对象；重开一局只要调 resetMountain() 清掉标记。
// =============================================================
import { PHYS, MILESTONES, SLING, getMapSkin } from './config.js';

/** 渲染与流式加载的分块长度（米）；物理只看身边 1~2 个分块里的东西 */
export const CHUNK_LEN = 128;
/** 山体种子。换一个数字 = 换一座山 */
export const SEED = 7413;

// -------------------------------------------------------------
// 路段类型
// -------------------------------------------------------------

/**
 * 路段类型表：整座山按里程一段一段地往下走，走完一圈后跳过第一段循环。
 *   len      这一段希望从它的起点往后延伸至少这么多米（实际分界落在段落起点上，见 Mountain.switchBand）
 *   surface  路面（config.SURFACES 的键）     snow 飘雪浓度 0~1
 *   width    这一段里的雪道全宽范围（米）
 *   color    路段拱门的立柱颜色；ink 横幅文字颜色；tip 进入时的提示
 *   tunnel   冰隧道里：顶是封住的 —— 不种树、没有雪村、不放 U 形弯和林间穿行
 *   grass / rocks / seracs / lake / deep / wind / trees 是这一段的生态和小气候，生成器和渲染层各自取用
 */
export const BIOMES = [
  { id: 'snow', name: '新雪坡', tip: '压实的灯芯绒雪道', surface: 'snow', snow: 0.25, len: 600, width: [30, 36], color: 0x1e88e5, ink: '#1e88e5' },
  { id: 'tunnel', name: '冰川隧道', tip: '顶上封住的冰洞，路面全是冰', surface: 'ice', snow: 0, len: 280, width: [28, 32], tunnel: true, color: 0x00838f, ink: '#00838f' },
  { id: 'forest', name: '暴雪松林', tip: '大雪封路，深雪会陷', surface: 'snow', snow: 0.92, len: 320, width: [28, 32], trees: true, deep: true, color: 0x2e7d32, ink: '#2e7d32' },
  { id: 'meadow', name: '雪覆草坡', tip: '草露了头：阻力大、抓地好', surface: 'grass', snow: 0.35, len: 450, width: [30, 36], grass: true, color: 0x827717, ink: '#827717' },
  { id: 'rime', name: '冻雨草坡', tip: '草上挂冰，又滑又飘雪', surface: 'rime', snow: 0.7, len: 450, width: [28, 34], grass: true, wind: true, color: 0x5e35b1, ink: '#5e35b1' },
  { id: 'lake', name: '冰湖', tip: '湖面全是冰，几乎抓不住地', surface: 'lake', snow: 0.3, len: 560, width: [36, 38], lake: true, wind: true, color: 0x0277bd, ink: '#0277bd' },
  { id: 'canyon', name: '风雪峡谷', tip: '两壁夹着的窄道，侧风乱刮', surface: 'snow', snow: 0.55, len: 540, width: [26, 28], rocks: true, wind: true, color: 0xbf360c, ink: '#bf360c' },
  { id: 'glacier', name: '冰塔林', tip: '冰面穿行在冰塔之间', surface: 'ice', snow: 0.4, len: 550, width: [28, 32], seracs: true, color: 0x00695c, ink: '#00695c' },
  { id: 'ridge', name: '高山雪脊', tip: '风口上的高山雪脊', surface: 'snow', snow: 0.45, len: 600, width: [27, 32], wind: true, color: 0x283593, ink: '#283593' },
];

/** 路段“到点”的宽限量（米）：离目标还差这么多以内的段落起点就算到了，免得每一段都被最长的那个段落拖后太多 */
const BAND_SLACK = 150;

/** 装饰用的确定性随机数（和渲染层同一套：保证每次生成的落点一样） */
export function hash(n) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/** 收尾反坡的坡顶长度（米）：速度够快会从这里腾空飞出去 */
const CREST = 4;
/** 每段主体开头的引道长度（米） */
const LEAD = 30;
/** 高处反坡前补的俯冲坡度 */
const DIVE_SLOPE = 0.4;
/** 回头弯转过的角度和半径范围（米）。不是正好的 180°：出弯的路和进弯的路张开 30°，很快各走各的 */
export const HAIRPIN_TURN = 150;
const HAIRPIN_R_MIN = 42;
const HAIRPIN_R_MAX = 50;
/** 两个 U 形弯之间至少隔这么远（米） */
const HAIRPIN_GAP_MIN = 260;
/** 离上一个 U 形弯够了这么远（而且这一段放得下）就一定来一个：大约每 1.2 公里一个，中间留给别的路段轮换。
 *  调小它 U 形弯更密，头几公里凑不齐十种路段（check-levels 会查） */
const HAIRPIN_GAP_MAX = 760;
/** U 形弯前“大上坡”的高度 = 普通收尾反坡 × 这个倍数 × PROFILE.hairpin，最高 HAIRPIN_TALL_MAX 米 */
export const HAIRPIN_CLIMB = 1.3;
export const HAIRPIN_TALL_MAX = 26;
export const HAIRPIN_UP = 0.42; // 大上坡的坡度（约 23°）：又陡又短，冲上去比同样高度的缓坡更吃初速
export const HAIRPIN_CREST = 6; // 大上坡坡顶的平台长度（米）：横窄的一道，速度够快就从这里飞出去
export const HAIRPIN_SHELF = 22; // 出弯后先接这么长一段近平的“底部”再开始陡下坡：整个弯（两条路的末端 + 鼻尖）差不多一样高，是一块完整的平台
export const HAIRPIN_ARC_GRADE = 0.9; // 弯心比普通缓坡再缓一成
export const HAIRPIN_DIVE = 0.52; // 出弯后那道陡下坡的坡度
export const HAIRPIN_RUNOUT = 36; // 陡下坡接回普通缓坡的长度（米）
/** U 形槽横断面：弯心全宽收窄到 26 米，正中 2 × 5.5 米是平底，两侧槽壁高 6.4（外侧）/ 3.4（内侧）米 */
export const HAIRPIN_WIDTH = 26;
export const HAIRPIN_FLOOR = 5.5;
export const HAIRPIN_WALL_OUT = 6.4;
export const HAIRPIN_WALL_IN = 3.4;
/** 普通弯道（每段开头的小 S 弯）最多拐出去多少度；每转 1° 至少要用的长度（米）；已经在中线上时最多随机摆这么多度 */
const COURSE_LIMIT = 8;
const WIGGLE = 1.6;
const TURN_RADIUS = 1.8;
/** 路线偏离“车道中线”的上限（米）：每一段的小 S 弯以把路线带回中线为目标，走完一段不能偏出这么多 */
const LANE_LIMIT = 4;
/** 普通弯道拐弯时要和已走过的路保持的距离（米） */
const AVOID_DIST = 72;
/** “已走过的路”位置登记表的网格边长（米） */
const GRID_CELL = 24;
/** 路线要提前生成到玩家前方这么远（米）。远山等大件装饰、以及两条路并排时雪堤让多少，
 *  都要等后面至少 CAP_LOOKAHEAD 米的路线生成出来才能定；再加上渲染流式加载的提前量（最多 640 米） */
export const ROUTE_LOOKAHEAD = 1800;

/** 把角度折算到 (−180°, 180°] */
const wrapAngle = (deg) => ((((deg + 180) % 360) + 360) % 360) - 180;

/**
 * 0 级第一局的落点（米）：三项都是 0 级时，滑进固定赛道第一座雪谷、爬上对面的上坡，停在「松林垭口」前 8 米左右（十几秒一局）。
 * 自检用它核对 0 级的落点（check-levels 的 introTiers 另外逐道核对五道坡顶的档位）。
 * 目标曲线不再写成“起点 + 每级多少米”：30 级以内每 6 级翻过一道坡顶，之后隔着 U 形弯，距离是一道坡一道坡跳着长的（见 TARGET_CURVE）。
 */
export const TARGET_START = 212;
/** 历史字段（保留兼容）：每升一级大约多滑多少米。现在只是量级参考，不参与任何标定 */
export const TARGET_PER_LEVEL = 60;
/**
 * 三个部件同级升到 L 级时，沿引导线开的机器人实测能滑多远。
 * 每 5 级一档，每档的值都是 node tools/check-levels.mjs --curve 实跑出来再填的；改动物理、反坡倍数表、U 形弯缩放或山体之后要重跑。
 * 五道坡顶的档位（三项同级 6 / 12 / 18 / 24 / 30 级）在前 6 档里：212 → 219（0、5 级停在第一道坡顶前）→ 474 → 772 → 1073 → 1314；
 * 之后：1593 → 2077 → 2573 → 3068 → 3940 → 4293 → 4655 → 4900 → 5497 → 5877 → 6682 → 6686 → 6685 → 6689 → 6696（满级约 6700 米，四分半钟一局）。
 */
export const TARGET_CURVE = [
  212, 219, 474, 772, 1073, 1314, 1593, 2077, 2573, 3068, 3940, 4293, 4655, 4900, 5497, 5877, 6682, 6686, 6685, 6689, 6696,
];

/**
 * 山的可调参数（里程都从固定赛道的终点算起，见 born）
 *   grade  缓坡的基础坡度表（离固定赛道终点的里程 → 坡度，分段线性）：一上来是 7.7° 的陡坡，越往下滑越缓。
 *          以前中等级的雪橇靠山头那 1.3 公里的陡坡攒速度，那段里程现在归了固定赛道，所以这张表从固定赛道的终点重新起算。
 *   climb  收尾反坡的高度表（坡脚里程 → 相对坡脚要爬升的米数，分段线性）。基础高度 10~28 米：这一段山路要招待的是 30 级以上的雪橇，
 *          以前 2.5~6 米的小坡它们一口气就翻过去了。
 *   gate   每一道普通收尾反坡的高度倍数（第 n 项 = 第 n 道，后面的都按最后一项）。反坡大约 300~450 米一道。
 *          大于 1 只加陡不加长（最陡到 CLIMB_STEEP，约 30°），小于 1 = 把这道坡削矮：它拦不住谁，只为让下一道坡前面的速度别掉太多。
 *          整张表按三项同步升级 31~100 级、用机器人实跑逐道调出来：每一道都核对过“目标等级及以下全拦住、之后几级全放得过”，
 *          避免有等级正好卡在坡的临界点上、升级了反而停在更前面。改动之后用 node tools/check-levels.mjs --curve 实跑，
 *          把新的距离曲线填进 TARGET_CURVE，再跑一遍自检。
 *   hairpin  U 形弯前大上坡的倍数（只有一项：整座山统一。倍数会改变弯的位置，所以不能一个弯一个数）。
 *          大上坡 = 同里程普通反坡 × HAIRPIN_CLIMB × 这一项。它又陡又短、最吃初速：按原来的高度（1.0 ~ 1.3），一个弯会一次拦住 5 ~ 10 级，
 *          后面的普通坡怎么调都补不回来；压到 0.4 只留一道 7 ~ 14 米的坡，把关的事交给普通坡。
 */
export const PROFILE = {
  grade: [
    [0, 0.135], [300, 0.0931], [720, 0.0884], [1140, 0.0797], [1560, 0.0732], [1980, 0.0697], [2400, 0.0619],
    [2820, 0.0587], [3240, 0.0523], [3660, 0.0478], [4080, 0.0437], [4500, 0.0355], [8000, 0.0248], [30000, 0.0142],
  ],
  climb: [[0, 10], [400, 12], [900, 14], [1500, 16], [2200, 18], [2900, 20], [3600, 23], [4400, 26], [8000, 28], [30000, 30]],
  hairpin: [0.4],
  // 前 11 项是头 6.6 公里的普通反坡（坡脚 1552 / 1849 / 2518 / 2830 / 3138 / 3872 / 4222 / 4579 / 5415 / 5782 / 6628 米，赛道坐标）；
  // 顶级（第一级翻得过的等级）依次是 33 / 35 / 41 / 44 / 50 / 54 / 57 / 62 / 72 / 72 / —：最后一道（6628 米，封顶 61 米）谁都翻不过，
  // 满级停在它脚下（约 6700 米）。
  // 最后一项管更远的所有坡：机器人满级只滑到 6.7 千米，这一项不卡人，保持 1（不放大）——
  // 越往下滑坡越缓，30 公里外一段路自己只下降十来米，放大了的反坡一段一段累上去，雪道会真的往回爬
  // （check-levels 全量跑 128 公里：任意一点比之前 1500 米内的最低点最多高出 80 米）。
  gate: [
    1.4, 0.34, 1.44, 0.55, 0.1, 1.44, 1.1, 0.68, 2.1, 1.1, 3.85,
    1,
  ],
  /** 山脚的位置：过了这里坡度就基本不再变缓（留一点上涨空间给皮肤、道具和操作） */
  footAt: 8000,
};

/** 收尾反坡的坡度：起点附近 0.21，山脚附近 0.28（越深的坡越高，加陡一些免得动辄几百米长） */
/** 放大后的反坡最陡到多少（约 30°）：坡长不变，倍数再大高度也就到这里 */
export const CLIMB_STEEP = 0.58;
export const CLIMB_NEAR = 0.21;
export const CLIMB_FAR = 0.28;

/** 离开固定赛道的终点多远：往后生成的山，坡度和反坡高度都按这个里程查表 */
const born = (s) => Math.max(0, s - INTRO_END);

// -------------------------------------------------------------
// 固定赛道（教学段）：弹弓之后的前 1320 米，五座 U 型雪谷
// -------------------------------------------------------------
/** 固定赛道的里程从这里起算 = 弹弓所在的位置。局内显示的距离也从这里算：赛道坐标 = 里程 + INTRO_START */
export const INTRO_START = SLING.startS;
/** 发射台：弹弓前面留这么多米平地（雪村、弹弓桩都站在这里），过了边沿才开始俯冲 */
const DECK = 16;
/** 发射台边沿的圆角半径（米）：从平地过渡到俯冲 */
const DECK_ROUND = 18;
/** 坡顶前最后这么多米允许惯性腾空（速度够快就从坡顶飞出去；圆角本身高约 12 米，慢的时候贴着雪面滑过去） */
const CREST_HOP = 5;

/**
 * 五座 U 型雪谷。里程从弹弓起算（米），和局内显示的距离一致
 *   name / tip  坡顶拱门上的名字 / 翻过坡顶时的提示
 *   valley      谷底里程          drop  从上一道坡顶（第一座从发射台边沿）俯冲的落差（米）
 *   foot        上坡起点（省略 = 谷底一过就开始爬）
 *   crest       坡顶里程（拱门立在这里）
 *   rise        从谷底爬回坡顶的高度（米）—— 决定哪一级翻得过这道坡：只按物理标定，没有任何“等级不够就停下”的判断
 *   round       [谷底圆角半径, 坡顶圆角半径]（米）：圆角里两侧的坡度用 smoothstep 接上，坡度和坡度的导数都连续
 *   tier        三项同级升到这么多级时第一次翻过这道坡顶（机器人实跑标定值，见 tools/check-levels.mjs --curve）
 *   color / ink 坡顶拱门立柱的颜色 / 横幅文字的颜色
 * 调整 drop / rise 之后要用 node tools/check-levels.mjs --curve 重跑，再更新这里的 tier 和 TARGET_CURVE。
 */
export const INTRO_VALLEYS = [
  { name: '松林垭口', tip: '翻过第一道坡顶：前方是蓝色的冰晶管道', valley: 120, crest: 220, drop: 30, rise: 17.17, round: [24, 12], tier: 6, color: 0x2e7d32, ink: '#2e7d32' },
  { name: '冰湖入口', tip: '第二道坡顶：前方就是结冰的湖泊，挑亮的冰面走', valley: 360, foot: 406, crest: 480, drop: 26, rise: 8.23, round: [22, 12], tier: 12, color: 0x0277bd, ink: '#0277bd' },
  { name: '冰瀑顶', tip: '第三道坡顶：前方是巨型冰瀑', valley: 560, foot: 680, crest: 780, drop: 30, rise: 5.9, round: [22, 12], tier: 18, color: 0x00838f, ink: '#00838f' },
  { name: '云门', tip: '第四道坡顶：穿过云门雪谷', valley: 940, crest: 1080, drop: 38, rise: 16.84, round: [24, 12], tier: 24, color: 0x5e35b1, ink: '#5e35b1' },
  { name: '下一谷', tip: '第五道坡顶：后面是无尽的雪山', valley: 1200, crest: 1320, drop: 30, rise: 14.19, round: [24, 12], tier: 30, color: 0x283593, ink: '#283593' },
];
/**
 * 固定赛道到哪里为止（赛道坐标）：最后一道坡顶的圆角走完为止（坡顶再往前 12 米）。
 * 过了这里才是往后按里程生成的山：那边的坡度表、反坡高度表都从这里重新起算，第一段路一上来就是 0.135 的陡坡，
 * 正好接上第五道坡顶俯冲下去的坡度（固定赛道的最后 12 米也是照这个坡度铺的）
 */
export const INTRO_END = INTRO_START + INTRO_VALLEYS[INTRO_VALLEYS.length - 1].crest + INTRO_VALLEYS[INTRO_VALLEYS.length - 1].round[1];

/** 一段路况的定义（和 BIOMES 的一项是同一种对象）；index 从 20 往后编，不和后面轮换的路段冲突 */
const INTRO_SPOT = 20;
/** 雪地段直接用第一种路段“新雪坡”的样子 */
const snowBand = (from) => ({ ...BIOMES[0], index: 0, lap: 0, from });
/**
 * 固定赛道各段的路面和样子：[里程, 路段]，和 INTRO_VALLEYS 的关系见各段的名字。
 *   tube     冰晶管道：冰面 + 两侧弧形冰墙（见 Mountain.intro 里的 troughs）
 *   lake     结冰湖泊：湖面全是冰，宽度放到 52 米
 *   rocks    冰瀑：沿用峡谷的两壁巨石    seracs  云门：沿用冰塔林的冰塔和冰晶
 */
const INTRO_SPOTS = [
  [0, snowBand],
  [220, { id: 'tube', index: INTRO_SPOT, lap: 0, name: '冰晶管道', tip: '冰砌的滑管：又滑又轻，漂到槽壁上也会自己滑回槽底', surface: 'ice', snow: 0.1, width: [27, 27], tube: true, color: 0x00b0ff, ink: '#0288d1' }],
  [360, snowBand],
  [480, { id: 'lake', index: INTRO_SPOT + 1, lap: 0, name: '结冰湖泊', tip: '开阔的冰湖：发白的积雪堆会陷，挑亮的冰面走', surface: 'lake', snow: 0.12, width: [52, 52], lake: true, color: 0x0277bd, ink: '#0277bd' }],
  [680, snowBand],
  [780, { id: 'icefall', index: INTRO_SPOT + 2, lap: 0, name: '巨型冰瀑', tip: '冰川俯冲：两面冰壁夹着一条冰道，越冲越快', surface: 'ice', snow: 0.3, width: [30, 30], rocks: true, color: 0x00838f, ink: '#00838f' }],
  [940, snowBand],
  [1080, { id: 'cloud', index: INTRO_SPOT + 3, lap: 0, name: '云门雪谷', tip: '冰川雪道：冰塔夹着一条冰道', surface: 'ice', snow: 0.45, width: [28, 28], seracs: true, color: 0x5e35b1, ink: '#5e35b1' }],
  [1200, snowBand],
];
/** 冰管的弧形冰墙：里程范围、正中平底的半宽、冰墙高（米）。两头各 14 米从地面升到全高 / 降回地面（trackdata.TROUGH_BLEND） */
const INTRO_TROUGH = { from: 248, to: 344, floor: 5.5, wall: 3.8 };
/** 固定赛道各处的雪道全宽（米）：[里程, 宽度]，两点之间线性过渡 */
const INTRO_WIDTH = [
  [0, 34], [130, 33], [214, 30], [252, 27], [346, 27], [388, 31], [470, 31], [530, 36], [596, 52], [674, 52], [724, 36],
  [776, 34], [804, 30], [944, 30], [976, 33], [1070, 32], [1104, 28], [1212, 28], [1300, 32],
];
/**
 * 路线选择：[里程, 长度, 内侧横向, 外侧横向, 类型]，横向位置右为正、单位米
 *   packed 压实的灯芯绒雪道（摩擦小）—— 引导线会带着机器人贴上去
 *   powder 粉雪（摩擦大、转向发木）—— 堆在路中间：顺着中线直着滑一定会陷进去，引导线带着机器人绕到一侧，所以不转向反而吃亏
 */
const INTRO_ZONES = [
  [416, 54, -13, -4, 'packed'],
  [590, 22, -1, 13, 'powder'],
  [642, 18, -14, 2, 'powder'],
  [984, 46, 5, 13, 'packed'],
  [998, 34, -12, 1, 'powder'],
  [1244, 60, 4, 12, 'packed'],
  [1252, 40, -8, 2, 'powder'],
];
/** 引导线（金币和机器人走的线）：[里程, 横向位置]。没有列出的地方走中线 */
const INTRO_LANE = [
  [0, 0], [384, 0], [418, -8.5], [462, -8.5], [492, 0], [560, 0], [594, -6], [622, 0], [646, 8], [690, 2], [776, 0],
  [952, 0], [986, 9], [1028, 9], [1092, 0], [1212, 0], [1246, 8], [1300, 8], [1320, 0],
];
/** 小鱼干：[里程, 相对引导线的横向偏移] */
const INTRO_FISH = [[128, 0], [300, 0], [600, 0], [990, 0]];
/** 发射台旁边的雪村（小屋站在雪堤上，只能放在平地） */
const INTRO_VILLAGE = INTRO_START;

/** 沿里程线性插值一张 [里程, 值] 表；表尾按最后一段的斜率继续延伸 */
function tableAt(table, s) {
  if (s <= table[0][0]) return table[0][1];
  for (let i = 1; i < table.length; i++) {
    if (s <= table[i][0]) return lerp(table[i - 1][1], table[i][1], (s - table[i - 1][0]) / (table[i][0] - table[i - 1][0]));
  }
  const n = table.length;
  return table[n - 1][1] + ((s - table[n - 1][0]) * (table[n - 1][1] - table[n - 2][1])) / (table[n - 1][0] - table[n - 2][0]);
}

/** 里程 s 处缓坡的基础坡度（正 = 下坡） */
export const gradeAt = (s) => Math.max(0.004, tableAt(PROFILE.grade, born(s)));
/** 收尾反坡的高度（米） */
export const climbHeightAt = (s) => tableAt(PROFILE.climb, born(s));
/** 收尾反坡的坡度 */
export const climbSlopeAt = (s) => CLIMB_NEAR + (CLIMB_FAR - CLIMB_NEAR) * Math.min(1, born(s) / PROFILE.footAt);
/**
 * 第 n 道收尾反坡的高度要乘几倍（见 PROFILE.gate）。
 * 坡变高坡就变长，后面每道坡的里程都会跟着挪，所以按“第几道”记，不按里程记。
 */
export const gateAt = (n) => PROFILE.gate[Math.min(Math.max(0, n | 0), PROFILE.gate.length - 1)];
/** 第 i 个 U 形弯前的大上坡要乘几倍（见 PROFILE.hairpin） */
export const hairpinGateAt = (i) => PROFILE.hairpin[Math.min(Math.max(0, i | 0), PROFILE.hairpin.length - 1)];

/** 障碍的碰撞半径与高度（top：跳得比它高就能越过）。amp：会左右摆动的障碍的幅度 */
const OBSTACLES = {
  mound: { r: 1.0, top: 0.85 },
  tree: { r: 0.85, top: 3.2 },
  rock: { r: 1.0, top: 1.3 },
  snowman: { r: 0.85, top: 2.6, amp: 1.15 },
  snowball: { r: 0.95, top: 1.5, amp: 1.1 },
  icicle: { r: 0.9, top: 3.4 }, // 冰隧道：洞顶垂到路上的冰锥
  serac: { r: 1.3, top: 2.4 }, // 冰塔林：挡路的冰塔
};

/** 各类“花式段落”最早出现的里程（米）：先用缓坡和起伏教会玩家，再逐个上新东西 */
const AVAILABLE = {
  cruise: 0, rollers: 0, hairpin: 0, forest: 240, kicker: 300, halfPipe: 440, spring: 500, slalom: 640, plateau: 820, glide: 980,
};

/** 撞倒方式相同的静态障碍（渲染层按种类合并绘制） */
export const SOLID_BLOCKS = ['tree', 'rock', 'mound', 'icicle', 'serac'];

/**
 * 可复现的伪随机数生成器（mulberry32）
 * @param {number} seed 随机种子
 * @returns {() => number} 返回 [0,1) 的随机数函数
 */
function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 线性插值 */
const lerp = (low, high, progress) => low + (high - low) * progress;
/** 限幅 */
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

// -------------------------------------------------------------
// 固定赛道的数学：控制点 → 逐米坡度
// -------------------------------------------------------------

/** 固定赛道的控制点：发射台边沿，然后每座雪谷的谷底、（冰湖的）上坡起点和坡顶。h 是相对发射台的高度（向上为正），r 是圆角半径 */
function introPoints() {
  const pts = [];
  /** 相邻两个控制点至少隔开“两个圆角 + 2 米”，不然两段圆角会叠在一起（谷底、坡顶就不是一段干净的弧了） */
  const add = (pt) => {
    const prev = pts[pts.length - 1];
    if (prev && pt.s - prev.s < prev.r + pt.r + 2) throw new Error(`固定赛道的控制点离得太近，圆角会叠在一起：${prev.s} 米和 ${pt.s} 米`);
    pts.push(pt);
  };
  add({ s: INTRO_START + DECK, h: 0, r: DECK_ROUND });
  let top = 0; // 上一道坡顶（或发射台）的高度
  for (const v of INTRO_VALLEYS) {
    const bottom = top - v.drop;
    add({ s: INTRO_START + v.valley, h: bottom, r: v.round[0] });
    if (v.foot != null) add({ s: INTRO_START + v.foot, h: bottom, r: v.round[0] });
    add({ s: INTRO_START + v.crest, h: bottom + v.rise, r: v.round[1] });
    top = bottom + v.rise;
  }
  return pts;
}

/**
 * 把控制点连成一条坡度处处连续的雪道：相邻控制点之间是等坡度直段，每个控制点前后各 r 米里，
 * 两侧的坡度用 smoothstep 过渡（坡度和坡度的导数都连续，谷底和坡顶都是圆滑的弧，没有尖角）。
 * 圆角会把控制点的“尖角”削掉一点，所以这里再把每段直线的坡度微调几轮，让每条圆弧的最高点 / 最低点
 * 正好落在设计的高度上。积分方式和 trackdata.TrackData.grow 的“滑动平均 + 梯形积分”保持一致。
 * @param {Array<{s:number,h:number,r:number}>} pts 控制点
 * @returns {Float64Array} 从赛道起点到最后一道坡顶，每一米的坡度（正 = 下坡）
 */
function introSlopes(pts) {
  const count = INTRO_END;
  const last = pts.length - 1;
  const straight = [0]; // 发射台是平的；之后每一段直线的坡度
  for (let k = 1; k <= last; k++) straight.push((pts[k - 1].h - pts[k].h) / (pts[k].s - pts[k - 1].s));
  const after = gradeAt(INTRO_END); // 最后一道坡顶之后接的是往后生成的山：那里的坡度按基础坡度表算
  /** 里程 s 处的坡度：直段的坡度，加上两头圆角里的过渡 */
  const grade = (s) => {
    let j = -1;
    while (j < last && s >= pts[j + 1].s) j++;
    if (j < 0) return straight[0];
    const mix = (k, a, b) => {
      const t = clamp((s - pts[k].s + pts[k].r) / (2 * pts[k].r), 0, 1);
      return a + (b - a) * t * t * (3 - 2 * t);
    };
    if (j === last) return s < pts[j].s + pts[j].r ? mix(j, straight[j], after) : after; // 最后一道坡顶的圆角外面接的是往后的山
    if (s < pts[j].s + pts[j].r) return mix(j, straight[j], straight[j + 1]);
    if (s > pts[j + 1].s - pts[j + 1].r) return mix(j + 1, straight[j + 1], j + 1 < last ? straight[j + 2] : after);
    return straight[j + 1];
  };
  const raw = new Float64Array(count + 8); // 多算 8 米：最后一道坡顶附近的滑动平均和积分要用到坡顶之后的坡度
  const hop = new Uint8Array(raw.length); // 坡顶前最后几米允许惯性腾空（采样时这里的平滑窗口更窄，保持坡顶的形状）
  for (const v of INTRO_VALLEYS) for (let s = INTRO_START + v.crest - CREST_HOP; s < INTRO_START + v.crest; s++) hop[s] = 1;
  /** 第 i 米中点处的坡度 */
  const sample = () => {
    for (let i = 0; i < raw.length; i++) raw[i] = grade(i + 0.5);
  };
  for (let pass = 0; pass < 10; pass++) {
    sample();
    const y = pave(raw, hop);
    let worst = 0;
    for (let k = 1; k <= last; k++) {
      // 把这一段末尾的控制点调到设计高度：实际高度和设计差多少，这段直线的坡度就按比例调回去
      // （圆角削掉的尖角有多大和坡度有关，所以要迭代几轮）。上游一改，下游会整体跟着走，
      // 所以只扣掉「这一个控制点比上一个多出来的差」；发射台边沿是基准，不要求它落在 0 上
      const off = y[pts[k].s] - pts[k].h - (k > 1 ? y[pts[k - 1].s] - pts[k - 1].h : 0);
      straight[k] += off / (pts[k].s - pts[k - 1].s);
      worst = Math.max(worst, Math.abs(off));
    }
    if (worst < 0.003) break;
  }
  sample();
  return raw;
}

/**
 * 和 TrackData.grow 相同的“滑动平均 + 梯形积分”，把逐米坡度积成高度（tools/check-terrain.mjs 会核对两边一致）
 * @param {ArrayLike<number>} raw 每一米的坡度
 * @param {Uint8Array} hop 哪几米的平滑窗口更窄（坡顶）
 * @returns {Float64Array} 每一米的高度（向上为正），下标就是赛道里程
 */
function pave(raw, hop) {
  const n = raw.length - 5; // 末尾 4 米只参与滑动平均，不积分
  const sl = new Float64Array(n + 1);
  for (let j = 0; j <= n; j++) {
    const radius = hop && hop[j] ? 2 : 4;
    const a = Math.max(0, j - radius);
    let sum = 0;
    for (let q = a; q <= j + radius; q++) sum += raw[q];
    sl[j] = sum / (j + radius - a + 1);
  }
  const y = new Float64Array(n + 1);
  for (let j = 1; j <= n; j++) y[j] = y[j - 1] - (sl[j - 1] + sl[j]) * 0.5;
  return y;
}

/** 创建一座山
 * @param {string} mapId 雪场皮肤 ID（只影响外观主题，几何对每张皮肤都一样）
 */
export function createMountain(mapId = 'snow') {
  return new Mountain(mapId);
}

/** 清空整座山上的本局状态：金币回到原位、扶正被撞倒的障碍、加速带重新可用 */
export function resetMountain(mountain) {
  for (const list of [mountain.coins, mountain.fish]) {
    for (const c of list) {
      c.taken = false;
      c.pulled = false;
      if (c.src) {
        c.s = c.src.s;
        c.d = c.src.d;
        c.h = c.src.h;
      }
    }
  }
  for (const o of mountain.obstacles) {
    o.knocked = false;
    o.nearMissed = false;
    o.cd = o.d;
  }
  for (const g of mountain.gates) g.passed = false;
  for (const b of mountain.boosts) b.used = false;
  for (const r of mountain.ramps) r.used = false;
  for (const p of mountain.springs) p.used = false;
  for (const m of mountain.markers) m.hit = false;
}

/**
 * 里程引导线上的横向位置：金币、旗门、加速带都沿着它摆，机器人沿着它开
 * @param {Mountain} mountain
 * @param {number} s 里程
 */
export function laneAt(mountain, s) {
  const line = mountain.line;
  let lo = 0, hi = line.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if (line[mid].s <= s) lo = mid;
    else hi = mid;
  }
  const from = line[lo], to = line[hi];
  return lerp(from.d, to.d, clamp((s - from.s) / Math.max(0.001, to.s - from.s), 0, 1));
}

/**
 * 取出按 key 升序排列的数组里，key 落在 [lo, hi) 的那一段（二分查找）
 * @param {Array<object>} list
 * @param {number} lo @param {number} hi
 * @param {string} key
 * @returns {Array<object>} 新数组，元素是原对象的引用
 */
export function sliceRange(list, lo, hi, key = 's') {
  let a = 0, b = list.length;
  while (a < b) {
    const mid = (a + b) >>> 1;
    if (list[mid][key] < lo) a = mid + 1;
    else b = mid;
  }
  let end = a;
  while (end < list.length && list[end][key] < hi) end++;
  return list.slice(a, end);
}

const PEAK_POS = { x: 0, y: 0, z: 0 };

/**
 * 第 ci 块里的远山（渲染和自检共用的一套落点）。
 * 先按装饰用的伪随机在离雪道 95~205 米的地方挑一个位置，再一档一档往外推，
 * 直到整座山（山脚半径 + 雪堤）离任何一段路线都足够远 —— 盘山道一路横着走，后面还会有别的路从旁边经过，
 * 所以必须等路线生成到这一块前方很远之后才能定下来（见 ROUTE_LOOKAHEAD）。
 * @param {import('./trackdata.js').TrackData} track
 * @param {number} ci 分块序号
 * @returns {Array<{s:number, d:number, r:number, h:number}|null>} 左右各 3 座；null = 这一侧让不开，不摆
 */
export function placePeaks(track, ci) {
  const out = [];
  const s0 = ci * CHUNK_LEN;
  for (const side of [-1, 1]) {
    for (let k = 0; k < 3; k++) {
      const n = ci * 31 + k * 7 + (side > 0 ? 3 : 0);
      const s = s0 + hash(n) * CHUNK_LEN;
      const r = 50 + hash(n + 2) * 55;
      const margin = r * 1.16 + 58; // 山脚最远伸到 1.16r，再加上对方雪堤的 51 米和一点余量
      const base = 95 + hash(n + 1) * 110;
      let placed = null;
      for (let step = 0; step < 9; step++) {
        const d = side * (base + step * 40);
        track.toWorld(s, d, 0, PEAK_POS);
        if (track.routeClear(PEAK_POS.x, PEAK_POS.z, margin)) {
          placed = { s, d, r, h: 60 + hash(n + 3) * 95 };
          break;
        }
      }
      out.push(placed);
    }
  }
  return out;
}

export class Mountain {
  /** @param {string} mapId 雪场皮肤 ID */
  constructor(mapId = 'snow') {
    this.mapId = getMapSkin(mapId).id;
    this.r = rng(SEED);
    this.s = 0; // 已生成的里程
    this.heading = 0; // 当前平面朝向（度，右为正）
    this.course = 0; // 当前“前进方向”（度）：每过一个 U 形弯就掉头 180°，普通弯道只在它两侧小幅摆动
    this.turnSide = rng(SEED + 1)() < 0.5 ? -1 : 1; // 下一个 U 形弯的方向：左右交替
    this.hairpins = []; // 每个 U 形弯：弯心弧的起止里程、方向、半径，以及弯前大上坡的起点
    this.lastHairpin = -1e9; // 上一个 U 形弯弯心结束时的里程
    this._hairpinPlan = null; // 抽好的 U 形弯尺寸（hairpin() 直接照这个画，不再抽第二次）
    this.troughs = []; // U 形槽横断面：弯心弧上两侧的槽壁
    this.exits = 0; // 已经放过几道普通的收尾反坡（倍数表按这个序号取；U 形弯前的大上坡不占号）
    this.bands = []; // 展开后的路段（按里程）：{ ...BIOMES[i], index, lap, from }
    this._queue = []; // 排队中的下一种路段（提前知道下一个是不是 U 形弯，这一段就要提前走直线）
    this._noBend = false; // 这一段不走随机弯道：U 形弯本身，以及紧挨在它前后的那两段
    this._turned = 0; // 本段已经拐出去多少度（助跑段要拐回来）
    this._straight = { from: 0 }; // 本段从哪里开始是直线（助跑起点）
    // 已走过的路的位置登记表（每 4 米一个点）：普通弯道拐弯前先查一下会不会贴到它
    this._px = 0;
    this._pz = 0;
    this._ph = 0;
    this._grid = new Map();
    this._nextRecord = 0;
    this.latOffset = 0; // 当前位置偏离“这条车道中线”多少米（右为正）；每过一个 U 形弯清零
    this.baseS = 0;
    this.lastTurn = 1;
    this.width = 34; // 当前雪道全宽
    this.pieces = [];
    this.sections = []; // 每个段落：{ type, s0, s1, band }
    this.halves = []; // 半管碗池段（两侧抬高的碗壁）
    this.climbs = []; // 每一道收尾反坡（含 U 形弯前的大上坡）：坡脚、坡顶里程与高度
    this.coins = [];
    this.fish = [];
    this.obstacles = [];
    this.boosts = [];
    this.ramps = [];
    this.springs = [];
    this.gates = [];
    this.flags = [];
    this.zones = [];
    this.markers = []; // 里程牌：每 100 米路边一块牌子，每 500 米、里程碑和路段分界处横跨雪道一道拱门；固定赛道的五道坡顶各有一道写着名字的拱门
    this.villages = []; // 路边雪村的锚点
    this.trees = []; // 靠近雪道的生态树（纯装饰，在护栏之外）
    this.line = []; // 里程引导线：金币、旗门、加速带都沿着它摆，机器人沿着它开
    this._s0 = 0;
    this._len = 1;
    this._lanePrev = 0;
    this._laneNext = 0;
    this._laneStop = 0.6;
    this._laneFn = null;
    this._climb = null;
    this._bowl = null;
    this.lastType = '';
    this.nextMarker = 100;
    this.nextFish = 220;
    this.nextVillage = 620;
    this.intro();
  }

  /** 取指定范围随机数。 */
  rand(min, max) {
    return lerp(min, max, this.r());
  }

  /** 随机取正负一。 */
  sign() {
    return this.r() < 0.5 ? -1 : 1;
  }

  /** 里程 → 山的深处程度 0~1（山脚处为 1） */
  get far() {
    return Math.min(1, born(this.s) / PROFILE.footAt);
  }

  /** 当前里程处缓坡的基础坡度 */
  get grade() {
    return gradeAt(this.s);
  }

  /** 正在生成的这一段所属的路段类型（BIOMES 的一项展开后的对象） */
  get band() {
    return this.bands[this.bands.length - 1];
  }

  /**
   * 里程 s 处的路段类型。分界落在段落起点上：只要路线已经生成过这里，结果就不会再变。
   * @param {number} s 里程
   * @returns {object} { ...BIOMES[i], index, lap, from }
   */
  bandAt(s) {
    const list = this.bands;
    for (let i = list.length - 1; i > 0; i--) if (s >= list[i].from) return list[i];
    return list[0];
  }

  /** 半宽 */
  get half() {
    return this.width * 0.5;
  }

  /** 一直生成到 target 米（含） */
  extend(target) {
    if (this.s >= target) return;
    const sorted = [this.coins, this.obstacles, this.flags, this.trees, this.markers].map((list) => [list, list.length]);
    while (this.s < target) this.next();
    // 一个段落里各元素是边算边放的，落点不一定按里程递增：把这一轮新加的部分原地排好序
    for (const [list, from] of sorted) {
      const tail = list.slice(from).sort((a, b) => a.s - b.s);
      for (let i = 0; i < tail.length; i++) list[from + i] = tail[i];
    }
  }

  // -------------------------------------------------------------
  // 基础操作
  // -------------------------------------------------------------

  /** 生成器自己也沿着路线走一遍（和赛道采样同一套积分），每 4 米把位置登记到网格里 */
  recordPath(len, turnRad) {
    const steps = Math.round(len);
    const per = turnRad / steps;
    for (let k = 0; k < steps; k++) {
      this._ph += per;
      this._px += Math.sin(this._ph);
      this._pz -= Math.cos(this._ph);
      this.latOffset += Math.sin(this._ph - (this.course * Math.PI) / 180);
      if (++this._nextRecord >= 4) {
        this._nextRecord = 0;
        const key = `${Math.floor(this._px / GRID_CELL)},${Math.floor(this._pz / GRID_CELL)}`;
        let bucket = this._grid.get(key);
        if (!bucket) this._grid.set(key, (bucket = []));
        bucket.push({ x: this._px, z: this._pz, s: this.baseS + k + 1 });
      }
    }
  }

  /** 追加一段坡面。len 取整，保证 1 米采样恰好落在分段边界上；转角记入当前朝向，bend() 靠它守住车道中线。 */
  piece(len, slope, o = {}) {
    len = Math.max(1, Math.round(len));
    const turn = o.turn || 0;
    this.baseS = this.s;
    this.pieces.push({ len, slope, width: o.width ?? this.width, turn, wave: o.wave || null, hop: !!o.hop });
    this.recordPath(len, (turn * Math.PI) / 180);
    this.heading = wrapAngle(this.heading + turn);
    this.s += len;
  }

  /**
   * 假如从当前位置拐出一段长 len、总共转 turnRad 弧度的弯，会不会贴到已经走过的路？
   * 只看沿路相隔 110 米以上的旧路（紧挨着的前后路段本来就该连在一起）。
   */
  clearAhead(len, turnRad) {
    const reach = Math.ceil(AVOID_DIST / GRID_CELL);
    const per = turnRad / len; // 每米转多少弧度
    let x = this._px, z = this._pz, h = this._ph;
    const steps = Math.round(len);
    for (let k = 0; k < steps; k++) {
      h += per;
      x += Math.sin(h);
      z -= Math.cos(h);
      if (k % 4) continue;
      const gx = Math.floor(x / GRID_CELL);
      const gz = Math.floor(z / GRID_CELL);
      for (let ox = -reach; ox <= reach; ox++) {
        for (let oz = -reach; oz <= reach; oz++) {
          const bucket = this._grid.get(`${gx + ox},${gz + oz}`);
          if (!bucket) continue;
          for (let i = 0; i < bucket.length; i++) {
            const p = bucket[i];
            if (Math.abs(p.s - this.baseS) < 110) continue;
            if ((p.x - x) ** 2 + (p.z - z) ** 2 < AVOID_DIST * AVOID_DIST) return false;
          }
        }
      }
    }
    return true;
  }

  /**
   * 一段开头的小 S 弯该拐多少度：引道拐出 T 度，主体一路按这个偏角走，助跑的前半段再拐回来，
   * 横向位移 ≈ tan(T) × (引道的一半 + 主体 + 拐回来那一段的一半)。目标是走完这一段正好回到车道中线上；
   * 已经在中线上时只留一点随机的小摆动（最多 WIGGLE 度），路线不至于完全笔直。
   * 拐之前先确认不会贴到已经走过的路；怎么拐都回不到中线附近时，取离中线最近的那个。
   * @param {number} rest 主体的长度
   * @returns {number} 引道的转角（度，右为正）
   */
  leadBend(rest) {
    const reach = LEAD + rest;
    const max = Math.min(COURSE_LIMIT, LEAD / TURN_RADIUS, LEAD * 0.75);
    const ideal = (Math.atan(-this.latOffset / reach) * 180) / Math.PI; // 正好回到中线要拐的角度
    const wiggle = Math.max(0, Math.min(WIGGLE, max - Math.abs(ideal))) * Math.max(0.45, this.r()) * (this.r() < 0.74 ? -this.lastTurn : this.lastTurn);
    const turn = Math.round(clamp(ideal + wiggle, -max, max) * 10) / 10;
    let best = 0, bestOff = Math.abs(this.latOffset);
    for (const candidate of [turn, Math.round(turn * 5) / 10, 0]) {
      const offset = Math.abs(this.latOffset + Math.tan((candidate * Math.PI) / 180) * reach);
      const clear = !candidate || this.clearAhead(LEAD, (candidate * Math.PI) / 180);
      if (offset <= LANE_LIMIT && clear) return this.takeLead(candidate);
      if (clear && offset < bestOff) {
        best = candidate; // 回不到中线附近：至少往中线靠一点
        bestOff = offset;
      }
    }
    return this.takeLead(best);
  }

  /** 引道就按这个角度拐：记下这一段拐出去多少度（助跑段照这个拐回来）和方向 */
  takeLead(turn) {
    this._turned = turn;
    if (turn) this.lastTurn = Math.sign(turn);
    return turn;
  }

  /**
   * 开始一个新段落：记下里程、定宽度，引导线从上一段的落点出发。
   * 默认引导线在前 settle 米里平移到新位置（左右最多 ±(半宽−7) 米），之后走直线；给了 laneTo 就固定停在那个位置。
   * @param {number} width 雪道全宽 @param {number} len 整段长度 @param {number} settle 引导线走完横移的距离
   * @param {number|null} laneTo 引导线最后停的横向位置（null = 随机）
   */
  begin(width, len, settle, laneTo = null) {
    this._s0 = this.s;
    this._len = Math.max(1, len);
    this.width = width;
    this._lanePrev = this._laneNext;
    this._laneNext = laneTo ?? (this.r() * 2 - 1) * (this.width * 0.5 - 7);
    this._laneStop = clamp(settle / this._len, 0.1, 0.9);
    this._laneFn = null;
  }

  /**
   * 自定义引导线：knots 为 [[段落进度 0~1, 横向位置]…] 的折线。
   * 给了 straight（离段落起点的米数）时，引导线到那里就落到 endD 并走直线直到坡顶 —— 助跑段总是直的。
   */
  route(knots, endD, straight = null) {
    const pts = straight == null
      ? [[0, this._lanePrev], ...knots, [1, endD]]
      : [[0, this._lanePrev], ...knots, [straight / this._len, endD], [1, endD]];
    this._laneFn = (t) => {
      for (let i = 1; i < pts.length; i++) {
        if (t <= pts[i][0]) return lerp(pts[i - 1][1], pts[i][1], (t - pts[i - 1][0]) / Math.max(0.0001, pts[i][0] - pts[i - 1][0]));
      }
      return pts[pts.length - 1][1];
    };
    this._laneNext = endD;
  }

  /** 引导线在里程 s 处的横向位置 */
  lane(s) {
    const t = clamp((s - this._s0) / this._len, 0, 1);
    if (this._laneFn) return this._laneFn(t);
    const u = Math.min(1, t / this._laneStop);
    const k = u * u * (3 - 2 * u);
    return lerp(this._lanePrev, this._laneNext, k);
  }

  /**
   * 一段开始前看看要不要换路段：当前路段延伸够长了，就从这一段起换下一种。
   * 隧道里不放 U 形弯和林间穿行 —— 封了顶转不过 180°，也不该有树；赶上这两种段落就先留在原路段里，下一段再换。
   * @param {string} type 这一段的类型
   */
  switchBand(type) {
    const cur = this.band;
    const index = cur.index === 0 ? 1 : 1 + (cur.index % (BIOMES.length - 1)); // 0→1→…→8→1→…
    const def = BIOMES[index];
    if (this.s < cur.from + cur.len - BAND_SLACK) return;
    if (def.tunnel && (type === 'hairpin' || type === 'forest')) return;
    const lap = index === 1 ? cur.lap + 1 : cur.lap;
    this.bands.push({ ...def, index, lap, from: this.s });
  }

  /** 收尾：登记段落、记录引导线、摆鱼干/里程牌/雪村/路段拱门 */
  end(type) {
    const s1 = this.s;
    const band = this.band;
    this.sections.push({ type, s0: this._s0, s1, band: band.index });
    this.lastType = type;
    // 里程引导线：默认引导线登记“横移结束”的拐点；自定义折线的拐点已经直接按 lane() 摆放，只登记终点
    if (!this._laneFn) this.line.push({ s: this._s0 + this._laneStop * this._len, d: this._laneNext });
    this.line.push({ s: s1, d: this._laneNext });
    if (this._bowl) {
      this.halves.push(this._bowl);
      this._bowl = null;
    }
    this.mileposts(this._s0, s1 + 1);
    // 新路段的第一段：横跨雪道一道写着路段名字的拱门（离别的拱门不到 30 米的不立）
    if (band.from === this._s0 && band.from >= 250) {
      const at = band.from + 10;
      if (!this.markers.some((m) => m.big && Math.abs(m.s - at) < 30)) this.markers.push({ s: at, big: true, hit: false, biome: band.index });
    }
    if (s1 >= this.nextFish) {
      const s = Math.round(this._s0 + this._len * (this._laneFn ? 0.22 : 0.42));
      this.fish.push({ s, d: this.lane(s), h: 1.35, taken: false, pulled: false });
      this.nextFish = s1 + this.rand(230, 380);
    }
    if ((type === 'cruise' || type === 'forest') && s1 >= this.nextVillage && !band.tunnel && !band.lake && !band.rocks) {
      this.villages.push({ s: Math.round(this._s0 + this._len * 0.3) });
      this.nextVillage = s1 + this.rand(520, 760);
    }
  }

  // -------------------------------------------------------------
  // 摆放东西的小工具（横向位置都以引导线为基准）
  // -------------------------------------------------------------

  /** 一枚金币 */
  coin(s, off = 0, h = 0.95) {
    s = Math.round(s);
    const lane = this.lane(s);
    this.coins.push({ s, d: clamp(lane + off, -this.half + 2.5, this.half - 2.5), h, taken: false, pulled: false });
  }

  /** 沿引导线铺一串金币 */
  coinLine(from, to, step) {
    for (let s = Math.round(from); s <= to; s += step) this.coin(s);
  }

  /** 一道抛物线金币弧（腾空时吃） */
  coinArc(from, off, count, step, high) {
    for (let k = 1; k <= count; k++) this.coin(from + k * step, off, 1.5 + Math.sin((k / (count + 1)) * Math.PI) * high);
  }

  /** 加速带：add 省略时用默认力度；坡脚的跑道给得少一些，留给花式段的奖励带更猛 */
  boost(s, off = 0, w = 5, len = 6, add) {
    s = Math.round(s);
    const lane = this.lane(s);
    this.boosts.push({
      s, d: clamp(lane + off, -this.half + w * 0.5 + 1, this.half - w * 0.5 - 1), w, len, used: false,
      ...(add == null ? {} : { add }),
    });
  }

  /** 旗门：两根小旗 + 门顶的引导光带 */
  gate(s, off, w) {
    s = Math.round(s);
    const d = this.lane(s) + off;
    const color = this.gates.length % 2 === 0 ? 0xe53935 : 0x1e88e5;
    this.gates.push({ s, d, w, color, passed: false });
    this.flags.push({ s, d: d - w * 0.5, color }, { s, d: d + w * 0.5, color });
  }

  /** 障碍：默认贴着一侧边放；离引导线太近就挪到另一侧，保证路中间始终留得出通路 */
  block(s, type, side) {
    s = Math.round(s);
    const spec = OBSTACLES[type];
    let d = side * (this.half - 3.4);
    if (Math.abs(d - this.lane(s)) < spec.r + 5.5) d = -d;
    const o = { type, s, d, r: spec.r, top: spec.top, size: 1, knocked: false, nearMissed: false, cd: d };
    if (spec.amp) {
      o.amp = spec.amp;
      o.speed = 1.8 + this.far * 0.9;
      o.phase = this.rand(0, 6.28);
    }
    this.obstacles.push(o);
  }

  /** 按所在的路段挑一种障碍 */
  pickBlock() {
    const b = this.band;
    if (b.tunnel) return this.r() < 0.6 ? 'icicle' : 'mound';
    if (b.seracs) return this.r() < 0.6 ? 'serac' : 'mound';
    if (b.lake) return this.r() < 0.75 ? 'snowman' : 'snowball';
    if (b.rocks) return this.r() < 0.75 ? 'rock' : 'mound';
    const roll = this.r();
    if (this.s > 1500 && roll < 0.14) return 'snowball';
    if (this.s > 900 && roll < 0.3) return 'snowman';
    if (this.s > 420 && roll < 0.55) return 'tree';
    return roll < 0.78 ? 'mound' : 'rock';
  }

  /** 区域带：长度压在 100 米以内，保证最多跨两个分块 */
  zone(type, s0, s1, d0, d1, strength = 0) {
    this.zones.push({ type, s0: Math.round(s0), s1: Math.round(Math.min(s1, s0 + 100)), d0, d1, strength });
  }

  /** 缓坡段的花样：冰面快线 / 深雪 / 侧风，比例跟着路段类型走 */
  sprinkleZone(s0, len) {
    const b = this.band;
    const roll = this.r();
    const at = s0 + 10 + this.rand(0, Math.max(1, len - 48));
    const half = this.half;
    // 冰面 / 深雪 / 侧风 各自的概率
    let pIce = 0.28, pDeep = 0.14, pWind = 0.08;
    if (b.tunnel) {
      pIce = 0; pDeep = 0.42; pWind = 0; // 洞顶塌下来的雪堆
    } else if (b.seracs) {
      pIce = 0.36; pDeep = 0.1; pWind = 0.06;
    } else if (b.lake || b.id === 'ridge') {
      pIce = 0.1; pDeep = 0.3; pWind = 0.26;
    } else if (b.rocks || (b.wind && !b.grass)) {
      pIce = 0.18; pDeep = 0.12; pWind = 0.32;
    } else if (b.deep) {
      pIce = 0.14; pDeep = 0.42; pWind = 0.08;
    } else if (b.grass) {
      pIce = 0.16; pDeep = 0.1; pWind = 0.2;
    }
    if (roll < pIce) {
      // 冰面：摆在引导线这一侧，贴上去更滑更快
      const side = Math.sign(this.lane(at + 12)) || 1;
      const a = side * 1.5, edge = side * (half - 0.5);
      this.zone('ice', at, at + this.rand(24, 34), Math.min(a, edge), Math.max(a, edge));
    } else if (roll < pIce + pDeep) {
      // 深雪：摆在引导线另一侧，飘过去会陷
      const side = -(Math.sign(this.lane(at + 12)) || 1);
      this.zone('deep', at, at + this.rand(20, 30), side > 0 ? 5 : -half, side > 0 ? half : -5);
    } else if (roll < pIce + pDeep + pWind && s0 > 700) {
      this.zone('wind', s0 + 6, s0 + len - 8, -half, half, this.sign() * this.rand(1.0, 2.4));
    }
  }

  /** 这一段雪道的全宽：落在路段给的范围 [w0, w1] 和这个段落自己的范围 [lo, hi] 的交集里 */
  piste(lo, hi) {
    const w = this.band.width;
    return Math.round(this.rand(Math.max(w[0], lo), Math.min(w[1], hi)));
  }

  // -------------------------------------------------------------
  // 每一段的骨架：引道 + 主体 + 助跑 + 收尾反坡
  // -------------------------------------------------------------

  /**
   * 算出这一段收尾反坡的尺寸（引导线要用整段长度，所以先算后画）。
   * @param {number} feature 俯冲 + 引道 + 主体 + 助跑的总长
   * @returns {number} 反坡 + 坡顶的总长度
   */
  exitClimb(feature) {
    const at = this.s + feature;
    // 这是第几道普通的收尾反坡。放大只加陡、不加长：坡长始终等于“不放大时”的长度 ——
    // 倍数表只管谁能翻过去，山的长相（每一段的里程、U 形弯落在哪）不随它变
    const scale = gateAt(this.exits++);
    const base = climbHeightAt(at) * this.rand(0.97, 1.03);
    const climb = Math.max(6, Math.round(base / climbSlopeAt(at)));
    // 坡长不变，放大只加陡；陡到 CLIMB_STEEP 就到顶了（倍数表里再大的数也只按这个高度算）
    const height = Math.min(base * scale, climb * CLIMB_STEEP);
    const up = height / climb;
    this._climb = { at, climb, height, up };
    return climb + CREST;
  }

  /**
   * 开一段：[俯冲] + [引道]，主体由调用方接着画。
   * 俯冲只在反坡高过“引道 + 主体 + 助跑”的自然落差时才补，保证整段净下坡。
   * @param {object} o
   *   width 这一段的雪道全宽；rest 主体的长度；approach 主体之后缓坡助跑的长度（U 形弯没有，省略）
   *   drop 引道 + 主体 + 助跑的自然落差（米）；leadSlope 引道的坡度
   *   tail 收尾的长度（U 形弯自己给出；null = 普通的收尾反坡）
   *   laneTo 引导线最后停的横向位置（null = 随机）；settle 引导线在前多少米内平移到位（null = 落地稳住之后再移）
   * @returns {{off:number, feature:number}} off = 主体起点相对段落起点的偏移；feature = 俯冲 + 引道 + 主体 + 助跑的总长
   */
  open({ width, rest, approach = 0, drop, leadSlope = this.grade, tail = null, laneTo = null, settle = null }) {
    // 这里的坡高不乘倍数表：按倍数放大后的反坡可能比这一段的落差还高（这一段整体略有爬升），
    // 那也不用补俯冲 —— 整座山在上千米的尺度上始终在往下走（自检按窗口核对），而且俯冲会白送动能，反坡就拦不住人了
    const need = climbHeightAt(this.s + LEAD + rest + approach * 0.6) * 1.03 + 2 - drop;
    const dive = Math.max(0, Math.round(need / DIVE_SLOPE));
    const first = this.s < 230; // 第一段不补俯冲：刚出发先平稳地滑一会儿
    // 引道：平时带一点随机弯道；要走直线的段落（U 形弯本身和它前后的那两段）用引道把朝向对正当前前进方向
    let lead = LEAD;
    let leadTurn;
    if (this._noBend) {
      leadTurn = Math.round(wrapAngle(this.course - this.heading) * 10) / 10;
      lead = Math.max(LEAD, Math.ceil(Math.abs(leadTurn) * 1.6)); // 转角越大引道越长，弯道半径不小于约 90 米
      this._turned = 0; // 这一段拐出去多少度，close() 在助跑段拐回来
    } else {
      leadTurn = this.leadBend(rest);
    }
    const feature = (first ? 0 : dive) + lead + rest + approach;
    const total = tail ?? this.exitClimb(feature);
    // 引导线：落地稳住之后才横移到新位置，主体后半段和整条助跑都走直线，正对坡脚的加速跑道
    this.begin(width, feature + total, settle ?? (first ? 0 : dive) + 30 + rest * 0.5, laneTo);
    if (dive && !first) this.piece(dive, DIVE_SLOPE);
    this.piece(lead, leadSlope, { turn: leadTurn });
    return { off: (dive && !first ? dive : 0) + lead, feature };
  }

  /**
   * 收掉一段：主体后面接一段缓坡助跑，再上收尾反坡。
   * 助跑是升级价值兑现的地方 —— 同样的缓坡，木雪橇越滑越慢、好雪橇越滑越快。
   */
  close(approachLength) {
    const grade = this.grade;
    const start = this.s;
    this._straight = { from: start };
    // 助跑前半段把这一段拐出去的角度原路拐回来：段末朝向重新对正，路线贴着车道中线
    const homing = Math.round(-this._turned * 10) / 10;
    const homingLen = homing ? Math.max(LEAD, Math.ceil(Math.abs(homing) * TURN_RADIUS)) : 0;
    if (homingLen) {
      if (homingLen >= approachLength - 8) throw new Error('助跑长度不足以拐回来');
      this.piece(homingLen, grade * this.rand(0.96, 1.04), { turn: homing });
    }
    this.piece(approachLength - homingLen, grade * this.rand(0.94, 1.06), { wave: { amp: 0.014, period: 46, phase: this.rand(0, 6) } });
    this.coinLine(start + 8, start + approachLength - 30, 5);
    const { at, climb, height, up } = this._climb;
    if (this.s !== at) throw new Error(`段落主体长度与计划不符：${this.s} ≠ ${at}`);
    this.climbRunway(at, height, up);
    this.piece(climb, -up); // 反坡走直线：下一段的位置和朝向都从这里重新出发
    this.piece(CREST, 0.03, { hop: true });
    this.coinLine(at + 3, at + climb - 3, 4);
  }

  /** 一道反坡：坡脚铺 24 米加速跑道、坡脚两侧插旗、登记。刚从远处飞下来、落地压在跑道上也算踩到 */
  climbRunway(at, height, up = climbSlopeAt(at)) {
    this.climbs.push({ s: at, top: at + Math.max(6, Math.round(height / up)), h: height });
    this.boost(at - 24, 0, 6, 24, PHYS.boostAdd * 0.7);
    if (height >= 5) {
      for (const side of [-1, 1]) this.flags.push({ s: at - 1, d: side * (this.half - 1.2), color: 0xe53935 });
    }
  }

  // -------------------------------------------------------------
  // 段落
  // -------------------------------------------------------------

  /**
   * 固定赛道：发射台 → 五座 U 型雪谷（INTRO_VALLEYS）→ 之后才轮到按里程生成的路段（第一种是冰川隧道）。
   * 这一段不摆加速带、旗门，也没有会撞的东西：雪橇停在哪里只看地形、重力和摩擦。
   * 想调这一段：改 INTRO_VALLEYS（落差 / 坡高）和下面几张表，再跑 node tools/check-levels.mjs --curve 重新标定。
   */
  intro() {
    const at = (mile) => INTRO_START + mile; // 里程（从弹弓起算）→ 赛道坐标
    this.width = INTRO_WIDTH[0][1];

    // —— 引导线：金币和机器人都走这条线，它会拐去压实的雪道、绕开粉雪 ——
    this.line = INTRO_LANE.map(([mile, d]) => ({ s: at(mile), d }));
    this._s0 = 0;
    this._len = INTRO_END;
    this._laneFn = (t) => laneAt(this, t * this._len);

    // —— 坡面：按控制点算出每一米的坡度，一米一米铺过去（渲染和物理共用这份采样）——
    const slope = introSlopes(introPoints());
    const lips = INTRO_VALLEYS.map((v) => at(v.crest));
    for (let s = 0; s < INTRO_END; s++) {
      this.piece(1, slope[s], {
        width: tableAt(INTRO_WIDTH, s + 0.5 - INTRO_START),
        hop: lips.some((c) => s >= c - CREST_HOP && s < c), // 坡顶前最后几米：速度够快就从坡顶飞出去
      });
    }
    this.width = 32;

    // —— 各段的路面和样子 ——
    for (const [mile, spot] of INTRO_SPOTS) {
      const from = Math.max(0, at(mile));
      this.bands.push(typeof spot === 'function' ? spot(from) : { ...spot, from });
    }
    // 冰晶管道两侧的弧形冰墙（一圈 U 形槽：漂到壁上会被坡度送回槽底，两头各 14 米从地面升到全高 / 降回地面）
    this.troughs.push({ s0: at(INTRO_TROUGH.from), s1: at(INTRO_TROUGH.to), side: 1, floor: INTRO_TROUGH.floor, out: INTRO_TROUGH.wall, inn: INTRO_TROUGH.wall });
    // 路线选择：压实的雪道贴上去更省，粉雪陷进去费劲
    for (const [mile, len, d0, d1, type] of INTRO_ZONES) this.zone(type, at(mile), at(mile + len), d0, d1);

    // —— 五道坡顶：登记每一道坡（自检和调试信息要问“停在哪道坡上”），坡顶立一道写着名字的拱门 ——
    let from = 22;
    INTRO_VALLEYS.forEach((v, k) => {
      this.climbs.push({ s: at(v.foot ?? v.valley), top: at(v.crest), h: v.rise, name: v.name, tier: v.tier, intro: k + 1 });
      this.markers.push({ s: at(v.crest), big: true, hit: false, name: v.name, tip: v.tip, color: v.color, ink: v.ink, crest: k + 1 });
      this.coinLine(at(from), at(v.crest - 10), 6); // 金币沿着引导线，从上一道坡顶一路铺到这道坡顶前
      from = v.crest + 10;
    });
    this.mileposts(0, INTRO_END);
    this.markers.sort((a, b) => a.s - b.s);
    // 小鱼干：谷底、冰管、冰湖、冰瀑底各一条
    for (const [mile, off] of INTRO_FISH) this.fish.push({ s: at(mile), d: this.lane(at(mile)) + off, h: 1.35, taken: false, pulled: false });
    this.nextFish = INTRO_END + 260;
    // 松林垭口：上坡两侧的雪松
    const wood = [];
    for (let mile = 156; mile <= 226; mile += 6) {
      for (const side of [-1, 1]) {
        wood.push({
          s: Math.round(at(mile) + (hash(mile * 3.1 + side) - 0.5) * 3),
          d: side * (tableAt(INTRO_WIDTH, mile) * 0.5 + 2 + hash(mile * 1.7 + side) * 3),
          size: 0.9 + hash(mile * 2.3 + side) * 0.4,
        });
      }
    }
    this.trees.push(...wood.sort((a, b) => a.s - b.s));
    this.villages.push({ s: INTRO_VILLAGE });
    this.nextVillage = INTRO_END + 240;

    // —— 之后接往后按里程生成的山：路段从第一种“新雪坡”起轮换（固定赛道 600 米长，头两个 U 形弯都落在雪地上）——
    this._laneFn = null;
    this._laneNext = 0;
    this._lanePrev = 0;
    this.bands.push({ ...BIOMES[0], index: 0, lap: 0, from: this.s });
  }

  /**
   * 里程牌：每 100 米路边立一块小的，每 500 米和里程碑处横跨雪道一道拱门；立满里程区间 [from, to)
   * （里程碑不一定落在整百上 —— 150 米那一档就在固定赛道的上坡上，单独再立一道拱门）
   */
  mileposts(from, to) {
    const first = this.markers.length;
    while (this.nextMarker < to) {
      const at = this.nextMarker;
      this.markers.push({ s: at, big: at % 500 === 0 || MILESTONES.some((x) => x.at === at), hit: false });
      this.nextMarker += 100;
    }
    for (const mile of MILESTONES) {
      if (mile.at >= from && mile.at < to && mile.at % 100 !== 0) this.markers.push({ s: mile.at, big: true, hit: false });
    }
    const fresh = this.markers.slice(first).sort((a, b) => a.s - b.s);
    for (let i = 0; i < fresh.length; i++) this.markers[first + i] = fresh[i];
  }

  /** U 形弯的尺寸（米）。只抽两个随机数：助跑长度和半径 */
  planHairpin() {
    const s0 = this.s;
    const approachLength = Math.round(this.rand(130, 190));
    const r = this.rand(HAIRPIN_R_MIN, HAIRPIN_R_MAX);
    // 大上坡不参与普通反坡的倍数表：是同里程普通反坡的 HAIRPIN_CLIMB 倍，再乘整座山统一的大上坡倍数（PROFILE.hairpin）
    // （坡长只由里程决定，弯心落在哪里不随这两张表变）
    const ordinary = climbHeightAt(s0 + LEAD + approachLength);
    const tall = Math.min(HAIRPIN_TALL_MAX, ordinary * HAIRPIN_CLIMB * hairpinGateAt(this.hairpins.length));
    const climb = Math.max(12, Math.round(tall / HAIRPIN_UP));
    const dive = Math.max(14, Math.round((tall + 3) / HAIRPIN_DIVE));
    const arc = Math.round((HAIRPIN_TURN / 180) * Math.PI * r); // 10 段各转 15°
    return { approachLength, r, tall, climb, dive, arc, shelf: HAIRPIN_SHELF };
  }

  /** 轮到下一段了：离上一个 U 形弯的弯心已经够远（而且这一段自己不是 U 形弯）、这里又放得下，那就一定来一个 */
  hairpinDue() {
    return this.lastType !== 'hairpin' && this.s - this.lastHairpin >= HAIRPIN_GAP_MAX && this.hairpinFits();
  }

  /** 这里放不放得下一个 U 形弯：和上一个隔得太近、或者正在隧道里都不行。放得下就把尺寸抽好留着用 */
  hairpinFits() {
    // 头两段先平稳地滑一会儿（出发、适应转向）：第一个 U 形弯最早出现在第三段
    const ok = this.exits >= 2 && !this.band.tunnel && this.s - this.lastHairpin >= HAIRPIN_GAP_MIN;
    this._hairpinPlan = ok ? this.planHairpin() : null;
    return ok;
  }

  /**
   * 生成下一段：下一种路段提前一步排好队，这样紧挨在 U 形弯前后的那两段能提前走直线。
   * 排队时放得下的 U 形弯，轮到它时可能和上一个离得太近（前一段比预想的短）—— 作废，临时另选一段。
   */
  next() {
    let type = null;
    while (this._queue.length && !type) {
      const queued = this._queue.shift();
      if (queued !== 'hairpin' || this.hairpinFits()) type = queued;
    }
    if (!type) type = this.pickType(this.lastType, false);
    if (type !== 'hairpin' && this.hairpinDue()) type = 'hairpin'; // 排到的不是 U 形弯，但离上一个已经够远、这里又放得下：这就来一个
    this.switchBand(type);
    this._queue.push(this.pickType(type));
    this._noBend = this.lastType === 'hairpin' || type === 'hairpin' || this._queue[0] === 'hairpin';
    this[type]();
  }

  /**
   * 挑一种路段：不跟上一种重复。头两段不放 U 形弯（先平稳地滑一会儿）；离上一个 U 形弯够 260 米就可能抽到，
   * 够 760 米则一定来一个（第一个够 130 米就来）；中间留给别的路段轮换。隧道里没有 U 形弯、林间穿行和半管碗池。
   * @param {string} after 上一种路段
   * @param {boolean} allowHairpin 这一轮能不能选 U 形弯（false = 刚作废了一个，换别的）
   */
  pickType(after, allowHairpin = true) {
    if (this.sections.length < 1) return ['cruise', 'rollers'][Math.floor(this.r() * 2)]; // 第一段：先平稳地滑一会儿
    const band = this.band;
    const gap = this.s - this.lastHairpin;
    const hairpinOk = allowHairpin && this.hairpinFits();
    const pool = Object.keys(AVAILABLE).filter((k) => k !== after && this.s >= AVAILABLE[k] && (k !== 'hairpin' || hairpinOk) && !(band.tunnel && (k === 'forest' || k === 'halfPipe')));
    const due = this.hairpins.length ? gap >= HAIRPIN_GAP_MAX : gap >= HAIRPIN_GAP_MIN * 0.5;
    if (due && hairpinOk) return 'hairpin';
    if (hairpinOk) pool.push('hairpin', 'hairpin'); // U 形弯比别的路段更容易被抽到
    return pool[Math.floor(this.r() * pool.length)];
  }

  /** 缓坡巡航：最常见的一段，花样靠路面上的冰面/深雪和路边的障碍 */
  cruise() {
    const s0 = this.s;
    const far = this.far;
    const g = this.grade;
    const first = s0 < 240; // 第一段短一些：早点滑到有花样的路段
    const rest = Math.round(first ? this.rand(44, 56) : this.rand(50, 80));
    const approachLength = Math.round(first ? this.rand(100, 120) : this.rand(100, 170));
    const { off } = this.open({ width: this.piste(29, 35), rest, approach: approachLength, drop: (LEAD + rest + approachLength) * g });
    const a = s0 + off;
    this.piece(rest, g * this.rand(0.94, 1.06), { wave: { amp: 0.014, period: 44, phase: this.rand(0, 6) } });
    this.coinLine(a + 8, a + rest - 8, 5);
    if (!first) {
      // 路旁一块力度更大的奖励加速带：愿意拐过去就有得赚
      if (this.r() < 0.5) this.boost(a + 6 + this.rand(0, rest - 26), this.sign() * this.rand(4, 8), 5, 6, PHYS.boostAdd * 1.5);
      this.sprinkleZone(a, rest);
      if (far > 0.15 && this.r() < 0.5) {
        const s = a + 10 + this.rand(0, rest - 24);
        this.block(s, this.pickBlock(), this.lane(s) >= 0 ? -1 : 1);
      }
    }
    this.close(approachLength);
    this.end('cruise');
  }

  /** 连续起伏：俯冲再反爬的雪包串，速度够快就贴着坡顶一路飞 */
  rollers() {
    const s0 = this.s;
    const far = this.far;
    const g = this.grade;
    const first = s0 < 240;
    const count = first ? 1 : 1 + Number(this.r() < 0.55) + Number(far > 0.3 && this.r() < 0.4);
    const down = 16 + Math.round(6 * far), up = 12 + Math.round(5 * far);
    const steep = g + 0.26 + 0.1 * far, rise = 0.11 + 0.04 * far;
    const tail = 10;
    const rest = count * (down + up + 17) + tail;
    const approachLength = Math.round(this.rand(100, 140));
    const drop = count * (down * steep - up * rise) + tail * g + (LEAD + approachLength) * g;
    const { off } = this.open({ width: this.piste(30, 34), rest, approach: approachLength, drop });
    this.boost(s0 + off - 4, 0, 5, 5, PHYS.boostAdd * 1.5);
    for (let k = 0; k < count; k++) {
      this.piece(down, steep);
      this.piece(up, -rise);
      this.piece(4, -0.06);
      this.piece(4, -0.05, { hop: true });
      this.piece(9, g + 0.2, { hop: true });
      this.coinArc(this.s - 9, 0, 4, 4, 1.4 + 1.4 * far);
    }
    this.piece(tail, g);
    this.close(approachLength);
    this.end('rollers');
  }

  /** 跳台：引导线直接从跳台上过，台前有加速带，空中一条金币弧 */
  kicker() {
    const s0 = this.s;
    const far = this.far;
    const g = this.grade;
    const run = 34, tail = 8;
    const rest = 9 + run + tail;
    const approachLength = Math.round(this.rand(100, 150));
    const { off } = this.open({ width: this.piste(32, 36), rest, approach: approachLength, drop: (LEAD + rest + approachLength) * g, leadSlope: g + 0.02 });
    const len = this._len;
    const side = this.sign();
    const rampD = side * Math.min(4.5, this.half - 6);
    const endD = (this.r() * 2 - 1) * (this.half - 7);
    this.route([[(off + 8.5) / len, rampD], [(off + 26) / len, rampD * 0.4]], endD, off + rest + 16);
    this.ramps.push({ s: s0 + off + 3, d: rampD, w: 5, len: 9, used: false });
    this.boost(s0 + off - 3, rampD - this.lane(s0 + off - 3), 4.5, 5, PHYS.boostAdd * 1.5);
    this.piece(9, g * 0.8);
    this.piece(run, g);
    this.piece(tail, g * 0.9);
    this.coinArc(s0 + off + 12, 0, 6, 4.2, 2.6 + 1.6 * far);
    this.close(approachLength);
    this.end('kicker');
  }

  /** 半管碗池：两侧碗壁抬高，引导线在碗里左右摆，金币顺壁而上 */
  halfPipe() {
    const s0 = this.s;
    const far = this.far;
    const g = this.grade;
    const bowl = 72, tail = 12;
    const rest = bowl + tail;
    const approachLength = Math.round(this.rand(100, 140));
    const drop = bowl * 0.62 * (g + 0.05) - bowl * 0.38 * 0.05 + tail * g + (LEAD + approachLength) * g;
    const { off } = this.open({ width: this.piste(34, 38), rest, approach: approachLength, drop });
    const len = this._len;
    const amp = this.half * 0.78;
    const side = this.sign();
    const endD = (this.r() * 2 - 1) * (this.half - 7);
    this.route([[(off + 22) / len, side * amp], [(off + 44) / len, -side * amp], [(off + 62) / len, side * amp * 0.8]], endD, off + bowl + 8);
    const down = Math.round(bowl * 0.62);
    this.piece(down, g + 0.05);
    this.piece(bowl - down, -0.05);
    for (let s = s0 + off + 6; s <= s0 + off + bowl - 6; s += 5) {
      const d = this.lane(s);
      const blend = Math.min(1, (s - s0 - off) / 14, (s0 + off + bowl - s) / 14);
      const u = Math.min(1, (2 * Math.abs(d)) / this.width);
      this.coins.push({ s, d, h: 0.95 + 3.6 * blend * u * u, taken: false, pulled: false });
    }
    this.piece(tail, g);
    this._bowl = { s0: s0 + off, s1: s0 + off + bowl };
    this.close(approachLength);
    this.end('halfPipe');
  }

  /** 台地：近乎水平的路面，靠一串交替出现的加速带和一个旗门把速度续下去 */
  plateau() {
    const s0 = this.s;
    const far = this.far;
    const g = this.grade;
    const flat = Math.round(this.rand(44, 54));
    const approachLength = Math.round(this.rand(110, 160));
    const { off } = this.open({ width: this.piste(28, 32), rest: flat, approach: approachLength, drop: LEAD * g + flat * 0.018 + approachLength * g });
    const a = s0 + off;
    this.piece(flat, 0.012 + this.rand(0, 0.008), { wave: { amp: 0.01, period: 40, phase: 0 } });
    this.boost(a + 10, -3.5, 5.5, 6, PHYS.boostAdd * 1.5);
    this.boost(a + 24, 3.5, 5.5, 6, PHYS.boostAdd * 1.5);
    this.gate(a + 36, 0, 8);
    if (far > 0.1) this.block(a + 16, 'mound', -Math.sign(this.lane(a + 16)) || 1);
    this.coinLine(a - 22, a + flat - 6, 6);
    this.close(approachLength);
    this.end('plateau');
  }

  /** 回转旗门：红蓝旗门交替出现，门穿得越准，速度奖励越多 */
  slalom() {
    const s0 = this.s;
    const far = this.far;
    const g = this.grade;
    const count = 3 + Number(far > 0.25);
    const spacing = 18;
    const tail = 10;
    const rest = count * spacing + tail;
    const approachLength = Math.round(this.rand(100, 150));
    const { off } = this.open({ width: this.piste(28, 32), rest, approach: approachLength, drop: (LEAD + rest + approachLength) * g + rest * 0.02 });
    const len = this._len;
    const sway = Math.min(6, this.half - 7);
    const knots = [];
    let side = this.sign();
    for (let k = 0; k < count; k++) {
      knots.push([(off + k * spacing) / len, side * sway]);
      side = -side;
    }
    this.route(knots, (side * sway) / 2, off + rest + 4);
    this.piece(rest, g + 0.02, { wave: { amp: 0.025, period: 36, phase: 0 } });
    for (let k = 0; k < count; k++) this.gate(s0 + off + k * spacing, 0, Math.max(6, 8 - 2 * far));
    this.close(approachLength);
    this.end('slalom');
  }

  /** 弹跳垫：一脚踩上去直接弹上天，头顶一条金币弧 */
  spring() {
    const s0 = this.s;
    const far = this.far;
    const g = this.grade;
    const rest = 44;
    const approachLength = Math.round(this.rand(100, 150));
    const { off } = this.open({ width: this.piste(30, 34), rest, approach: approachLength, drop: (LEAD + rest * 0.6 + approachLength) * g, leadSlope: g + 0.012 });
    const len = this._len;
    const padD = this.sign() * Math.min(5, this.half - 8);
    this.route([[(off - 5) / len, padD], [(off + 30) / len, padD * 0.5]], (this.r() * 2 - 1) * (this.half - 7), off + rest + 6);
    this.springs.push({ s: s0 + off, d: padD, w: 4.6, vy: 7.5 + 2 * far, used: false });
    this.piece(rest, g * 0.6);
    this.coinArc(s0 + off, 0, 5, 4.4, 3.2);
    this.close(approachLength);
    this.end('spring');
  }

  /** 滑翔长坡：一个陡降加坡顶，接着是一段又长又缓的落脚坡 —— 装了飞翼在这里能飞很远 */
  glide() {
    const s0 = this.s;
    const far = this.far;
    const g = this.grade;
    const rest = 20 + 6 + 70;
    const approachLength = Math.round(this.rand(110, 160));
    const run = Math.max(g * 0.7, 0.035);
    const { off } = this.open({ width: this.piste(32, 36), rest, approach: approachLength, drop: 20 * 0.42 + 70 * run + approachLength * g, leadSlope: g + 0.01 });
    const a = s0 + off;
    this.piece(20, 0.42);
    this.piece(6, 0.02, { hop: true });
    this.boost(a + 4, 0, 5, 5, PHYS.boostAdd * 1.5);
    this.piece(70, run);
    this.coinArc(a + 26, 0, 9, 5, 4.5 + 2 * far);
    this.close(approachLength);
    this.end('glide');
  }

  /**
   * U 形弯：大上坡 → 收窄的弯心（U 形槽）→ 陡下坡。
   * 弯心是一段 150° 的弧，横断面是 U 形槽：正中一小条平底，两侧槽壁陡峭地升起来（外侧更高），
   * 进弯的车速会把你甩上外壁、再滑回槽底。两侧每隔 14 米插一面红蓝小旗，远远就能看出要掉头。
   * 弯心内侧的雪堤只伸到离弧心 12 米的地方，中间由渲染层补一个雪包封口。
   */
  hairpin() {
    const s0 = this.s;
    const g = this.grade;
    const side = this.turnSide;
    this.turnSide = -side; // 左右交替
    const { approachLength, r, tall, climb, dive, arc, shelf } = this._hairpinPlan || this.planHairpin();
    this._hairpinPlan = null;
    const rest = approachLength + climb + HAIRPIN_CREST + arc + shelf + dive + HAIRPIN_RUNOUT;
    const drop = (LEAD + approachLength) * g - tall + arc * g * HAIRPIN_ARC_GRADE + shelf * 0.02 + dive * HAIRPIN_DIVE + HAIRPIN_RUNOUT * g - 4;
    const { off } = this.open({ width: HAIRPIN_WIDTH, rest, drop, tail: 0, laneTo: 0, settle: 36 });
    const a = s0 + off;
    this._climb = null;
    this._straight = { from: a };
    // 助跑：积攒冲上大上坡的速度
    this.piece(approachLength, g * this.rand(0.94, 1.06), { wave: { amp: 0.014, period: 46, phase: this.rand(0, 6) } });
    this.coinLine(a + 8, a + approachLength - 26, 5);
    this.climbRunway(a + approachLength, tall, HAIRPIN_UP);
    this.piece(climb, -HAIRPIN_UP);
    this.piece(HAIRPIN_CREST, 0.02, { hop: true });
    this.coinLine(a + approachLength + 3, a + approachLength + climb - 3, 4);
    // 弯心：收窄的 U 形槽里绕 180°
    const a0 = this.s;
    // 槽壁：弯的外侧（离弧心远的那一边）高，内侧矮。side 记的是“外壁在哪一侧”
    this.troughs.push({ s0: a0, s1: a0 + arc, side: -side, floor: HAIRPIN_FLOOR, out: HAIRPIN_WALL_OUT, inn: HAIRPIN_WALL_IN, hairpin: this.hairpins.length });
    const seg = Math.floor(arc / 10), wider = arc % 10; // 长度取整后多出来的几米分给前几段
    for (let k = 0; k < 10; k++) this.piece(seg + (k < wider ? 1 : 0), g * HAIRPIN_ARC_GRADE * this.rand(0.96, 1.04), { turn: side * 15 });
    this.course = wrapAngle(this.course + side * HAIRPIN_TURN);
    this.latOffset = 0; // 出弯的地方就是新车道的中线
    this.lastTurn = side;
    for (let s = a0 + 8, k = 0; s < a0 + arc - 8; s += 14, k++) {
      const color = k % 2 ? 0xe53935 : 0x1e88e5;
      for (const edge of [-1, 1]) this.flags.push({ s: Math.round(s), d: edge * (this.half - 1.2), color });
    }
    this.coinLine(a0 + 20, a0 + arc - 20, 5);
    this.hairpins.push({ s0: a0, s1: a0 + arc, side, r, a0: a }); // a0 = 弯前那条直路的起点（大上坡的助跑）
    this.lastHairpin = a0 + arc;
    // 出弯先是近平的底部，接着是一道陡下坡冲出去，再接回普通缓坡
    this.piece(shelf, 0.02);
    this.piece(dive, HAIRPIN_DIVE);
    this.piece(HAIRPIN_RUNOUT, g);
    this.end('hairpin');
  }

  /** 林间穿行：树贴着两侧护栏长，路里也散落几个雪包和石头 */
  forest() {
    const s0 = this.s;
    const far = this.far;
    const g = this.grade;
    const rest = Math.round(this.rand(50, 80));
    const approachLength = Math.round(this.rand(100, 160));
    const { off } = this.open({ width: this.piste(30, 34), rest, approach: approachLength, drop: (LEAD + rest + approachLength) * g, leadSlope: g });
    const a = s0 + off;
    this.piece(rest, g * this.rand(0.95, 1.05));
    for (let s = a - 14; s < a + rest + 6; s += 7.5) {
      for (const side of [-1, 1]) {
        if (this.r() < 0.22) continue;
        this.trees.push({ s: Math.round(s + this.rand(-1.5, 1.5)), d: side * (this.half + 2 + this.rand(0, 3.5)), size: this.rand(0.9, 1.3) });
      }
    }
    const s = a + 8 + this.rand(0, rest - 22);
    this.block(s, this.r() < 0.6 ? 'mound' : 'rock', this.lane(s) >= 0 ? -1 : 1);
    this.coinLine(a - 8, a + rest - 6, 6);
    this.close(approachLength);
    this.end('forest');
  }
}
