/**
 * showcase.js —— 「谁在场、走哪条路、做什么」的唯一配置段
 *
 * 这是**可编辑**的部分：改人数、改路线、改节奏都只动这个文件，不用碰引擎。
 * 坐标系与契约一致：1 单位 = 1 米，+X 向东，+Z 向南，Y 向上。
 *
 * 三条硬规矩（改动时别破坏）：
 *   1. 每个活动位的 `spot`/`loop` 必须落在自己那个区域里，别压到别的区域的圈上；
 *   2. `access`（楼门口 → 区域的通道）是从 `DOOR` 出发的一条折线，
 *      上下场都沿它走 —— 人是从楼里走出来的，不是在操场上凭空出现；
 *   3. 所有移动都是速度驱动；这里的路点只描述「往哪走」，不描述「几秒到」。
 *
 * 楼门口取的是契约里**真实存在的那道门**：corridor.main.1F 南墙 x=10（正对园门与跑道），
 * 门内触发点在内侧 1.4 m（走廊里），人在那里淡出/淡入，观察不到「贴着门就没了」。
 */
/* v8.16（用户：「人从绿色的这个走廊的大门这里走出来」）：
   门口从楼梯厅那樘木饰面南门（x=10）改到**爬藤拱门**（contract landscape.trellis：
   中心 −0.7/−28.5、跨 2.6 m，正好跨在两条走廊交界的拐角外侧）。
   东半 1.5 m 是净通道（西半 1.4 m 是两排坐凳，v8.16 已经把凳子缩到那边）；
   门内触发点在走廊里 1.6 m，人在那里淡出/淡入，观察不到「贴着门就没了」。 */
export const DOOR = { x: 0.0, z: -28.45 };         // 拱门下（绿门洞东半边）
export const INSIDE = { x: 0.0, z: -30.1 };        // 门内触发点（走廊内部）

/* 六个区域。access ＝ 楼门口到本区域的通道折线（上下场共用，方向相反）。 */
/* 通道：所有区域从拱门（0,−28.45）出发，先往南出 1 m，再沿「花坛—攀爬架之间那条 1.2 m 缝」
   （z −27.4）往东走，到各自的入口往北拐。`after` 是早操解散后从队列回到本区域的接续段。 */
export const ZONES = {
  ride: {                                  // 骑车：沿跑道绕一个细长圈
    label: '骑车',
    access: [{ x: 1.55, z: -27.2 }, { x: 4.2, z: -27.5 }, { x: 8.4, z: -27.2 }, { x: 10, z: -26.6 }],
    after: [{ x: 7.0, z: -24.4 }, { x: 10, z: -24.0 }],
    loop: { cx: 10, rx: 1.25, cz: -19.5, rz: 8.2, dir: 1 },   // 椭圆：跑道 3.4 m 宽，半径吃到边
    wander: true,                                             // 绕圈型：相位差直接沿环铺开
    speed: 1.7,
  },
  bounce: {                                // 拍球：东场南块，边走边拍
    label: '拍球',
    access: [{ x: 1.55, z: -27.2 }, { x: 5.2, z: -27.5 }, { x: 9.2, z: -26.6 }, { x: 12.8, z: -24.4 }, { x: 14.2, z: -21.4 }, { x: 14.6, z: -19.4 }],
    after: [{ x: 12.8, z: -24.4 }, { x: 14.2, z: -21.4 }, { x: 14.6, z: -19.4 }],
    path: [{ x: 14.2, z: -18.2 }, { x: 17.6, z: -16.4 }, { x: 17.9, z: -13.0 }, { x: 14.6, z: -12.4 }],
    speed: 0.55,
  },
  chase: {                                 // 追逐：内院西侧一个椭圆，逃跑者沿环路跑，追赶者相位落后
    label: '追逐',
    access: [{ x: 1.55, z: -27.2 }, { x: -0.2, z: -25.6 }, { x: 1.0, z: -24.4 }],
    after: [{ x: 1.2, z: -24.0 }],
    loop: { cx: 2.6, rx: 3.3, cz: -20.0, rz: 4.1, dir: -1 },
    wander: true,
    speed: 2.2,
  },
  build: {                                 // 搭积木：坐到既有积木堆两侧
    label: '搭积木',
    access: [{ x: 1.55, z: -27.2 }, { x: 5.2, z: -27.5 }, { x: 9.6, z: -26.9 }, { x: 13.6, z: -26.0 }, { x: 17.6, z: -24.8 }, { x: 19.8, z: -23.8 }],
    after: [{ x: 17.6, z: -24.8 }, { x: 19.8, z: -23.8 }],
    speed: 1.4,
  },
  slide: {                                 // 滑梯：排队 → 爬西侧楼梯 → 平台 → 中间那条滑道滑下 → 回队尾
    label: '滑梯',
    access: [{ x: 1.55, z: -27.2 }, { x: 5.2, z: -27.5 }, { x: 9.6, z: -26.9 }, { x: 12.6, z: -26.2 }, { x: 15.4, z: -20.0 }, { x: 17.9, z: -14.2 }, { x: 18.3, z: -10.4 }],
    after: [{ x: 15.6, z: -19.6 }, { x: 17.9, z: -14.2 }, { x: 18.3, z: -10.4 }],
    speed: 1.5,
  },
  hut: {                                   // 小木屋：地面 → 东侧木梯 → 平台 → 进屋 → 原路下来
    label: '小木屋',
    access: [{ x: 1.55, z: -27.2 }, { x: -0.4, z: -25.6 }, { x: -0.5, z: -21.0 }, { x: 0.2, z: -16.0 }, { x: 1.6, z: -13.0 }, { x: 2.85, z: -11.4 }],
    after: [{ x: 1.8, z: -13.2 }, { x: 2.85, z: -11.4 }],
    speed: 1.2,
  },

  /* ── 十、下午新增的四个游戏（v8.16）────────────────────────────── */
  rope: {                                  // 跳绳：两个各摇各的，错开半拍
    label: '跳绳',
    access: [{ x: 1.55, z: -27.2 }, { x: 4.2, z: -27.5 }, { x: 8.4, z: -27.2 }, { x: 11.6, z: -25.6 }, { x: 15.0, z: -22.0 }, { x: 19.0, z: -17.4 }, { x: 23.4, z: -13.8 }, { x: 24.8, z: -12.6 }],
    after: [{ x: 19.0, z: -17.4 }, { x: 23.4, z: -13.8 }, { x: 24.8, z: -12.6 }],
    speed: 1.3,
  },
  hoop: {                                  // 呼啦圈：腰上转圈，身体左右摆胯
    label: '呼啦圈',
    access: [{ x: 1.55, z: -27.2 }, { x: 5.2, z: -27.5 }, { x: 9.6, z: -26.9 }, { x: 13.4, z: -25.4 }, { x: 16.2, z: -19.6 }, { x: 17.1, z: -13.2 }],
    after: [{ x: 16.2, z: -19.6 }, { x: 17.1, z: -13.2 }],
    speed: 1.3,
  },
  train: {                                 // 开火车：一列纵队沿闭合环慢跑，后面搭着前面
    label: '开火车',
    access: [{ x: 1.55, z: -27.2 }, { x: 0.6, z: -24.2 }, { x: 1.0, z: -17.2 }, { x: 3.6, z: -14.8 }, { x: 5.2, z: -14.4 }],
    after: [{ x: 1.0, z: -17.2 }, { x: 3.6, z: -14.8 }, { x: 5.2, z: -14.4 }],
    loop: { cx: 6.2, rx: 1.7, cz: -12.9, rz: 1.35, dir: 1 },
    wander: true,
    speed: 1.35,
  },
  sand: {                                  // 扔沙包：两头轮流投、中间躲
    label: '扔沙包',
    access: [{ x: 1.55, z: -27.2 }, { x: 5.2, z: -27.5 }, { x: 9.6, z: -26.9 }, { x: 13.6, z: -26.0 }, { x: 17.0, z: -23.6 }, { x: 19.6, z: -21.8 }],
    after: [{ x: 17.0, z: -23.6 }, { x: 19.6, z: -21.8 }],
    speed: 1.3,
  },
};

/* ── 九、早操（v8.16）────────────────────────────────────────────────
   上午／下午户外时段一开始，两个班在操场靠遮阳伞这一侧排成两排做徒手操：
   队列位置**由配置精确给定**（不是散点），全体同频；做完整体解散、各自回区域。
   时长用真实秒：2 分/秒 的时间轴下「5 逻辑分钟」只有 2.5 秒，肉眼看不见，
   所以按 9 真实秒演（≈ 逻辑 18 分钟），并明确写在文档里。 */
export const EXERCISE = {
  dur: 7,                       // 一分钟 60 帧的真实秒（开场环节，不能挤掉游戏时间）
  center: { x: 9.1, z: -20.8 },   // 站到跑道上（操场正中，避开追逐圈与火车环）
  cols: 7, colGap: 1.25,   // 一臂横展 0.4 m：间距 1.25 才留得出 0.85 m 空隙，手臂不连
  rowGap: 1.5,
  yaw: 0,                       // 面向 +Z（园门方向），观众看到的是正面
  rate: 1.15,                   // 一拍的频率（次/秒）
};

/**
 * 在场的小朋友：14 人（区域 2–3 人）。
 * phase0 是各自的相位起点 —— 同一区域里两个人不许同步，靠它错开。
 * 时间全部是「秒」级别的真实秒，与加速的逻辑时钟无关。
 */
export const ACTORS = [
  // ── 骑车 3 人：跑道上绕圈，相位各差 1/3 圈 ──
  { id: 'r1', zone: 'ride', name: '骑车的·甲', cls: 'class.main.2F.zhongyi', phase0: 0.00, pedal: 1.00 },
  { id: 'r2', zone: 'ride', name: '骑车的·乙', cls: 'class.main.2F.daer', phase0: 0.34, pedal: 0.92 },
  { id: 'r3', zone: 'ride', name: '骑车的·丙', cls: 'class.main.3F.dayi', phase0: 0.67, pedal: 1.08 },

  // ── 拍球 2 人：一人原地拍几下再走两步，一人一直小步走 ──
  { id: 'b1', zone: 'bounce', name: '拍球的·甲', cls: 'class.main.1F.xiaoyi', phase0: 0.15, rhythm: 1.0, walkPause: 1 },
  { id: 'b2', zone: 'bounce', name: '拍球的·乙', cls: 'class.main.1F.xiaoer', phase0: 0.63, rhythm: 0.82, walkPause: 0 },

  // ── 追逐 3 人：一个逃两个追，追的人相位落后 0.06 / 0.12 圈 ──
  { id: 'c1', zone: 'chase', name: '跑跳·逃', cls: 'class.main.2F.zhonger', phase0: 0.00, chase: 'lead' },
  { id: 'c2', zone: 'chase', name: '跑跳·追1', cls: 'class.main.2F.daer', phase0: -0.07, chase: 'tail' },
  { id: 'c3', zone: 'chase', name: '跑跳·追2', cls: 'class.main.3F.dayi', phase0: -0.14, chase: 'tail' },

  // ── 搭积木 2 人：坐在积木堆东西两侧 ──
  { id: 'k1', zone: 'build', name: '搭积木·甲', cls: 'class.main.1F.xiaoyi', phase0: 0.2, spot: { x: 20.45, z: -23.05 }, yaw: -1.35 },
  { id: 'k2', zone: 'build', name: '搭积木·乙', cls: 'class.main.1F.baobao', phase0: 0.7, spot: { x: 24.35, z: -23.55 }, yaw: 1.5 },

  // ── 滑梯 2 人：排队位置错开一个身位，一个在滑一个在等 ──
  { id: 's1', zone: 'slide', name: '滑梯·甲', cls: 'class.main.2F.zhongyi', phase0: 0.0, queue: { x: 18.15, z: -9.55 } },
  { id: 's2', zone: 'slide', name: '滑梯·乙', cls: 'class.main.1F.xiaoyi', phase0: 0.52, queue: { x: 18.15, z: -10.85 } },

  // ── 小木屋 2 人：一个进屋，一个在平台边看 ──
  { id: 'h1', zone: 'hut', name: '木屋·甲', cls: 'class.main.2F.daer', phase0: 0.0, to: { x: 0.2, z: -10.5 } },
  { id: 'h2', zone: 'hut', name: '木屋·乙', cls: 'class.main.1F.xiaoer', phase0: 0.55, ground: true },   // 在屋外绕一圈抬头看，不跟甲抢那架梯子

  /* ── 十、新增四个游戏（v8.16）：这两组不走早操，直接进区域 ──
     前 14 个（上面前六个区域）是「做早操的两个班」；这 11 个是「已经在场上活动」的。 */
  // 跳绳 2 人：各摇各的，错开半拍（绳子在身侧画圈、脚下连跳）
  { id: 'j1', zone: 'rope', name: '跳绳·甲', cls: 'class.main.2F.zhongyi', phase0: 0.00, spot: { x: 24.2, z: -12.2 }, rate: 1.9 },
  { id: 'j2', zone: 'rope', name: '跳绳·乙', cls: 'class.main.2F.zhonger', phase0: 0.50, spot: { x: 26.0, z: -12.6 }, rate: 1.75 },

  // 呼啦圈 2 人：圈绕腰水平旋转，身体左右摆胯
  { id: 'q1', zone: 'hoop', name: '呼啦圈·甲', cls: 'class.main.3F.dayi', phase0: 0.00, spot: { x: 16.5, z: -12.0 }, rate: 1.6 },
  { id: 'q2', zone: 'hoop', name: '呼啦圈·乙', cls: 'class.main.2F.daer', phase0: 0.35, spot: { x: 17.9, z: -12.7 }, rate: 1.4 },

  // 开火车 4 人：一列纵队沿闭合环慢跑，后面搭着前面（第 1 个是车头）
  { id: 't1', zone: 'train', name: '火车·头', cls: 'class.main.1F.baobao', phase0: 0.00, head: true },
  { id: 't2', zone: 'train', name: '火车·2', cls: 'class.main.1F.xiaoyi', phase0: 0.25 },
  { id: 't3', zone: 'train', name: '火车·3', cls: 'class.main.1F.xiaoer', phase0: 0.50 },
  { id: 't4', zone: 'train', name: '火车·尾', cls: 'class.main.2F.zhongyi', phase0: 0.75 },

  // 扔沙包 3 人：两端各一人轮流传，中间一个躲
  { id: 'd1', zone: 'sand', name: '沙包·东', cls: 'class.main.2F.zhonger', phase0: 0.00, end: 'east' },
  { id: 'd2', zone: 'sand', name: '沙包·躲', cls: 'class.main.3F.dayi', phase0: 0.35, end: 'mid' },
  { id: 'd3', zone: 'sand', name: '沙包·西', cls: 'class.main.2F.daer', phase0: 0.55, end: 'west' },
];

/* 滑梯的几何（与 playground.js 的 buildSlide 用同一组常数）；
   这里写死是为了让路线可查，改了滑梯尺寸要同步改这几个数。 */
export const SLIDE = {
  platH: 1.78, platSize: 1.9,
  px: 21.3, pz: -9.7,            // 平台中心（rect 西北角内缩 0.35 + 半个平台）
  stairX0: 18.6, stairX1: 20.35, // 梯脚 / 梯顶
  chuteX0: 22.25, chuteX1: 24.9, // 中间那条滑道的上口 / 下口
  chuteRun: 25.4,                // 缓冲垫中心
};

/* 小木屋的几何（与 boxes.js 的树屋段一致） */
export const HUT = {
  lift: 2.2, deck: 0.16,
  ladderFoot: { x: 2.85, z: -10.5 },
  ladderTop: { x: 2.0, z: -10.5 },
  deckIn: { x: 1.1, z: -10.5 },
  cabin: { x: 0.2, z: -10.5 },
};
