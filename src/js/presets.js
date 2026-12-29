/**
 * 平台规则配置表（可扩展层）
 * 新增平台（如 Reddit、小红书）或适配客户端改版时，只需在此新增或调整对应配置，
 * 无需修改核心裁切与拼接引擎。
 * 所有比例参数均以图片宽度 W 为基准，确保不同手机分辨率和长截图自适应。
 */
export const PRESETS = {
  auto: {
    id: 'auto',
    name: '自动识别',
    description: '自动判断 B站/PiliPlus、微博国际版、X 网页版或通用布局'
  },

  'bili-pili': {
    id: 'bili-pili',
    name: 'B站 / PiliPlus',
    avatarCol: [0.012, 0.125],
    avatarHeight: [0.048, 0.112],
    replyOverlapMode: false,
    headerPadTop: 0.012,
    headerPadBottom: 0.014,
    statusBarH: 0.098,
    detectUrlBar: false,
    bottomBarH: 0.125,
    detectNestedBlue: true,
    nestedRequiresCard: true,
    nestedXRange: [0.13, 0.58],
    detectLikesBar: true
  },

  weico: {
    id: 'weico',
    name: '微博国际版',
    avatarCol: [0.012, 0.125],
    avatarHeight: [0.048, 0.112],
    replyOverlapMode: false,
    headerPadTop: 0.012,
    headerPadBottom: 0.014,
    statusBarH: 0.098,
    detectUrlBar: false,
    bottomBarH: 0.135,
    detectNestedBlue: true,
    nestedXRange: [0.12, 0.58],
    detectLikesBar: false
  },

  'x-web': {
    id: 'x-web',
    name: 'X 网页版',
    avatarCol: [0.012, 0.128],
    avatarHeight: [0.068, 0.112],
    replyOverlapMode: true,
    replyHeaderLineRatio: 0.047,
    headerPadTop: 0.010,
    headerPadBottom: 0.010,
    statusBarH: 0.098,
    detectUrlBar: true,
    bottomBarH: 0.155,
    detectNestedBlue: false,
    nestedXRange: [0.14, 0.55],
    detectLikesBar: false
  },

  generic: {
    id: 'generic',
    name: '通用模式',
    avatarCol: [0.010, 0.140],
    avatarHeight: [0.045, 0.120],
    // 通用模式也自动兼容头像与正文第一行重叠的布局（如森空岛、X）
    replyOverlapMode: true,
    replyHeaderLineRatio: 0.047,
    headerPadTop: 0.012,
    headerPadBottom: 0.012,
    statusBarH: 0.098,
    detectUrlBar: true,
    bottomBarH: 0.125,
    detectNestedBlue: true,
    nestedXRange: [0.12, 0.60],
    detectLikesBar: false
  }
};

export const PRESET_LIST = [
  PRESETS.auto,
  PRESETS['bili-pili'],
  PRESETS.weico,
  PRESETS['x-web'],
  PRESETS.generic
];
