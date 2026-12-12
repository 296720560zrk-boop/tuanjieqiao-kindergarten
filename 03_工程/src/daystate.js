/**
 * daystate.js —— 一日 12 个状态（批次 3）
 *
 * 为什么另起一层：契约里的 schedule 是「园级时段」（16 段，含开园/闭园这种没人上场的段），
 * 而演出要回答的是三件事 ——
 *   ① 现在该不该有人在院子里（place）；
 *   ② 该有几个人（ratio：全量 / 六成 / 半量）；
 *   ③ 进了教室该是哪种内景、灯开多亮（room / dim）。
 * 这三件事跟「几点到几点」不是一一对应（户外上下午各一段、盥洗一天两次），
 * 所以单独列一张表，比在每个消费方各写一遍 if 清楚得多。
 *
 * 纪律：纯函数、零随机。同一分钟任何时候算出来的状态逐位相同。
 * 时间用「分钟」（08:00 = 480），与 flow.js / ui.js 一致。
 *
 * 人数削减的来由（不是随便打折）：
 *   · 100% —— 户外：全班都在场上，一个不少；
 *   · 60%  —— 学习/区域/散步：有一批在盥洗、有一批在专室，班里只剩六成；
 *   · 50%  —— 餐点/午睡/盥洗/离园：一半在吃（或睡），另一半在另一处排队。
 * 削减只发生在「上下场那一刻」（见 actors.js 的 wave）：不会演到一半有人凭空消失。
 */

/* 12 个状态。place：yard＝在院子里演；room＝进内景；off＝不上场（在楼里/园外）。 */
export const DAY_STATES = [
  { id: 'arrive', label: '入园晨检', place: 'off', ratio: 1.0, room: null, dim: 1.00,
    note: '从大门陆续进园，换鞋、晨检，人都在走廊里' },
  { id: 'exercise', label: '早操', place: 'yard', ratio: 1.0, room: null, dim: 1.00,
    note: '两排横队，全体同拍做徒手操' },
  { id: 'outdoor', label: '户外游戏', place: 'yard', ratio: 1.0, room: null, dim: 1.00,
    note: '十个区域各玩各的，老师在看护位' },
  { id: 'wash', label: '盥洗如厕', place: 'room', ratio: 0.5, room: 'lesson', dim: 1.00,
    note: '一班人分两拨，一半在盥洗间排队' },
  { id: 'lesson', label: '学习活动', place: 'room', ratio: 0.6, room: 'lesson', dim: 1.00,
    note: '桌前坐好，老师在前，偶尔有人举手' },
  { id: 'area', label: '区域游戏', place: 'room', ratio: 0.6, room: 'lesson', dim: 1.00,
    note: '一半在桌前搭积木，一半在地毯上' },
  { id: 'meal', label: '餐点', place: 'room', ratio: 0.5, room: 'lesson', dim: 1.00,
    note: '一半在吃，一半在等' },
  { id: 'walk', label: '散步', place: 'room', ratio: 0.6, room: 'lesson', dim: 1.00,
    note: '餐后散步，回教室喝水' },
  { id: 'nap', label: '午睡', place: 'room', ratio: 0.5, room: 'nap', dim: 0.42,
    note: '床排两列，灯压暗，老师来回巡视' },
  { id: 'wake', label: '起床整理', place: 'room', ratio: 0.5, room: 'nap', dim: 0.68,
    note: '灯慢慢调亮，陆续坐起来' },
  { id: 'snack', label: '下午点心', place: 'room', ratio: 0.6, room: 'lesson', dim: 1.00,
    note: '点心时间，老师分餐' },
  { id: 'leave', label: '放学离园', place: 'off', ratio: 0.5, room: null, dim: 1.00,
    note: '排队到门厅，家长在门外接' },
];

const DEF = new Map(DAY_STATES.map((s) => [s.id, s]));

/* 时段表：一天按顺序切满，段间无缝（前一段的 end 就是后一段的 start）。
   与 scene.schedule 的对应关系写在注释里，改契约时照这张表核一遍。 */
const PERIODS = [
  ['arrive', 7 * 60, 8 * 60 + 30],       // 07:00–08:00 开园 + 08:00–08:30 入园
  ['exercise', 8 * 60 + 30, 8 * 60 + 38], // 户外开始的头 8 分钟做早操
  ['outdoor', 8 * 60 + 38, 9 * 60 + 20],  // 08:30–09:20 户外（游戏）
  ['wash', 9 * 60 + 20, 9 * 60 + 30],     // 09:20–09:30 盥洗
  ['lesson', 9 * 60 + 30, 10 * 60],       // 09:30–10:00 学习活动
  ['area', 10 * 60, 11 * 60],             // 10:00–10:40 区域 + 10:40–11:00 餐前准备
  ['meal', 11 * 60, 11 * 60 + 30],        // 11:00–11:30 午餐
  ['walk', 11 * 60 + 30, 12 * 60],        // 11:30–12:00 散步
  ['nap', 12 * 60, 14 * 60 + 10],         // 12:00–14:10 午睡
  ['wake', 14 * 60 + 10, 14 * 60 + 20],   // 14:10–14:20 起床整理
  ['exercise', 14 * 60 + 20, 14 * 60 + 26], // 下午户外开头也做一轮操
  ['outdoor', 14 * 60 + 26, 15 * 60],     // 14:20–15:00 户外
  ['snack', 15 * 60, 15 * 60 + 15],       // 15:00–15:15 点心
  ['wash', 15 * 60 + 15, 15 * 60 + 20],   // 15:15–15:20 盥洗
  ['area', 15 * 60 + 20, 15 * 60 + 45],   // 15:20–15:45 区域游戏
  ['leave', 15 * 60 + 45, 17 * 60],       // 15:45–16:30 整理 + 16:30–17:00 放学
];

const OPEN = PERIODS[0][1];
const CLOSE = PERIODS[PERIODS.length - 1][2];

/** 某一分钟落在第几段（二分，段数固定 16，其实线性扫也一样快） */
function periodAt(minute) {
  const m = Math.max(OPEN, Math.min(CLOSE - 1, minute));
  let lo = 0, hi = PERIODS.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (PERIODS[mid][1] <= m) lo = mid; else hi = mid - 1;
  }
  return lo;
}

/**
 * 取某一分钟的状态。
 * @returns {{id,label,place,ratio,room,dim,note,index,t0,t1,phase,period}}
 */
export function dayStateAt(minute) {
  const m = Number.isFinite(minute) ? minute : OPEN;
  const i = periodAt(m);
  const [id, t0, t1] = PERIODS[i];
  const def = DEF.get(id) || DAY_STATES[0];
  return {
    ...def,
    index: i,
    t0, t1,
    phase: Math.min(1, Math.max(0, (m - t0) / Math.max(1, t1 - t0))),
    period: PERIODS[i],
  };
}

/** 兼容老签名（布尔 = 在不在户外）：actors/crowd 的调用方还能传 true/false */
export function asDayState(x, minute = OPEN) {
  if (x && typeof x === 'object' && x.id) return x;
  if (x === true) return { ...DEF.get('outdoor'), index: 2, t0: 0, t1: 1, phase: 0 };
  if (x === false) return { ...DEF.get('lesson'), index: 4, t0: 0, t1: 1, phase: 0 };
  return dayStateAt(minute);
}

/** 这一刻上场几个人：n 个人里按 ratio 挑。判定只用状态本身，不掺随机。 */
export function castCount(n, ratio) {
  const k = Math.max(0, Math.min(1, ratio));
  return Math.max(k > 0 ? 1 : 0, Math.round(n * k));
}

/** 稳定挑人：把序号铺开取，保证不会「前面的整批留下、后面的整批砍掉」 */
export function pickCast(n, ratio) {
  const want = castCount(n, ratio);
  if (want >= n) return Array.from({ length: n }, (_, i) => i);
  const step = n / want;
  return Array.from({ length: want }, (_, i) => Math.min(n - 1, Math.floor(i * step + step * 0.5)));
}

export const DAY_OPEN = OPEN;
export const DAY_CLOSE = CLOSE;
export const DAY_PERIODS = PERIODS;
