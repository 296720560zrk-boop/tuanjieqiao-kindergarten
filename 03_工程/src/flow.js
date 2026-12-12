/**
 * flow.js —— G7 人流与作息
 *
 * 一章只做一件事：把「几点几分」变成一个确定的人流快照。
 *
 *   分钟 t ──schedule.state──▶ 每班状态 ──▶ 目标房间/场地
 *                                  │
 *                                  └─▶ 路点图最短路 ──▶ 沿路径排队（transit）
 *                                                      或目标点位 1:1 摆位
 *
 * 纪律：
 *   · 纯函数、零随机。同一个 t 任何时候算出来的坐标逐位相同，快照可比对、可回归。
 *   · 唯一真源是 01_契约/scene.json 的 schedule / flow / rooms / classes；
 *     本文件不写字面坐标（外部路网那几个点是园区几何，写在 flow.gates 与 OUT 常量里，
 *     都能在大门上量出来）。
 *   · 人必须坐在椅子上、躺在床位上 —— 座位表与床位表由 interior.js 导出，
 *     摆家具与摆人共用同一份算法，改班额两处一起变。
 */
import { classSeats, classBeds } from './interior.js';

/* ── 矩形与向量小工具 ─────────────────────────────────── */
const R = (rect) => {
  const [a, b] = rect;
  return {
    x1: Math.min(a[0], b[0]), x2: Math.max(a[0], b[0]),
    z1: Math.min(a[1], b[1]), z2: Math.max(a[1], b[1]),
  };
};
const W = (r) => r.x2 - r.x1;
const D = (r) => r.z2 - r.z1;
const inRect = (r, x, z, pad = 0) => x >= r.x1 - pad && x <= r.x2 + pad && z >= r.z1 - pad && z <= r.z2 + pad;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/* ── 人的稳定身份 ──────────────────────────────────────────
   G7 的摆位只关心坐标，G8 要姿势就得回答「这是同一个人吗」。
   以前 people.js 用**渲染下标**分身高档、挑发型：入园时一个人走到门口消失，
   后面所有人的下标整体前移一档 —— 全园身高与发色在那一刻集体抖一下。
   现在每个人带一个 `${班级}#${班内序号}` 的稳定 id，档位/发色/姿势都从它派生，
   跟画面上排第几个无关。纯字符串哈希，不用随机数，同一个 t 永远同一份结果。 */
const hash32 = (s) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  /* 补一轮 fmix32 的雪崩：FNV 对「只差最后一位」的 id（a#1 / a#2）低位才散，
     高位几乎连着 —— 直接拿高位取模会变成一排同姿势的人。 */
  h ^= h >>> 16; h = Math.imul(h, 2246822507);
  h ^= h >>> 13; h = Math.imul(h, 3266489909);
  h ^= h >>> 16;
  return h >>> 0;
};
const pidOf = (cls, i) => `${cls.id}#${i}`;

/* ── 姿势：走 / 站 / 蹲 / 举手（坐与躺由 sit / lie 另管）───────
   按 kind 与「区域」两把尺子分：跑道上走的多，器械区蹲的多，
   区域游戏一半坐着、一小撮蹲在地上摆弄玩具，学习活动有几个举手。
   权重写在这张表里，取哪一档由人的稳定 id 哈希决定 ——
   同一时刻同一批人，换个机位、换一次重建，姿势都不变。 */
const POSE_W = {
  'yard.run':   [['stand', 0.66], ['squat', 0.20], ['raise', 0.14]],
  'yard.west':  [['stand', 0.62], ['squat', 0.29], ['raise', 0.09]],
  'yard.eastN': [['stand', 0.64], ['squat', 0.26], ['raise', 0.10]],
  'yard.eastS': [['stand', 0.64], ['squat', 0.26], ['raise', 0.10]],
  lesson: [['stand', 0.72], ['raise', 0.28]],
  area: [['sit', 0.58], ['squat', 0.24], ['stand', 0.18]],
};
function pickWeighted(list, u) {
  let acc = 0;
  for (const [pose, w] of list) { acc += w; if (u < acc) return pose; }
  return list[list.length - 1][0];
}
/** kind + 区域 → 姿势。region 是场地 id 或房间 id，用来区分「哪一片」。 */
function poseFor(kind, region, state, u) {
  if (kind === 'transit') return 'walk';
  if (kind === 'bed') return 'lie';
  if (kind === 'seat') return state === 'lesson' ? pickWeighted(POSE_W.lesson, u) : 'sit';
  if (kind === 'wash') return 'stand';
  if (kind === 'area') return pickWeighted(POSE_W.area, u);
  if (kind === 'yard') return pickWeighted(POSE_W[region] || POSE_W['yard.west'], u);
  return 'stand';
}

/* ── 时钟 ─────────────────────────────────────────────── */
export const toMin = (hhmm) => {
  const [h, m] = String(hhmm).split(':').map(Number);
  return h * 60 + m;
};
export const toHHMM = (min) => {
  const m = Math.round(min);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

/** 某一时刻整园处在哪个作息段。段间无缝：前一段的 end 就是后一段的 start。 */
export function slotAt(scene, minute) {
  const list = scene.schedule || [];
  /* 时间轴现在能拖到 05:30–22:00（批次 5 要看夜景），早上早于第一段的时刻
     必须落在「开园」那一段上 —— 否则会掉到最后一段（闭园），人全被摆进教室。 */
  if (list.length && minute < toMin(list[0].start)) {
    return { index: 0, item: list[0], state: list[0].state || null, phase: 0 };
  }
  for (let i = 0; i < list.length; i++) {
    const s = toMin(list[i].start);
    const e = toMin(list[i].end);
    if (minute >= s && minute < e) {
      return { index: i, item: list[i], state: list[i].state || null, phase: (minute - s) / Math.max(1, e - s) };
    }
  }
  const last = list[list.length - 1];
  return { index: list.length - 1, item: last, state: null, phase: 1 };
}

/* ── 外部路网（园区几何，可在总平面上量） ────────────────
   大门 → 前庭 → 两条入园线：西线走连廊进短翼走廊，东线沿跑道上到走廊北缘。 */
const OUT = [
  { id: 'o.gate', at: [10.0, -1.4], note: '大门门洞' },
  { id: 'o.fore', at: [6.2, -6.2], note: '前庭（门卫室西侧晨检位）' },
  { id: 'o.canopy', at: [-3.1, -8.6], note: '连廊竖段南口' },
  { id: 'o.runS', at: [10.0, -10.6], note: '跑道南口' },
  { id: 'o.runN', at: [10.0, -20.0], note: '跑道中段' },
  { id: 'o.west', at: [3.2, -20.5], note: '内院西块' },
  { id: 'o.east', at: [19.5, -18.6], note: '东场中部' },
];
const OUT_EDGES = [
  ['o.gate', 'o.fore'], ['o.fore', 'o.canopy'], ['o.fore', 'o.runS'],
  ['o.runS', 'o.runN'], ['o.runN', 'o.west'], ['o.runN', 'o.east'],
];

/* ── 场地障碍（小孩不能站在器械里）───────────────────── */
function obstacles(scene) {
  const P = scene.courtyard?.props || {};
  const C = scene.courtyard || {};
  const rects = [];
  const circles = [];
  const pushRect = (rect, pad = 0.1) => {
    if (!rect) return;
    const r = R(rect);
    rects.push({ x1: r.x1 - pad, x2: r.x2 + pad, z1: r.z1 - pad, z2: r.z2 + pad });
  };
  pushRect(C.slide?.rect, 0.2);
  pushRect(P.crawlArch?.rect, 0.15);
  pushRect(P.balanceBeam?.rect, 0.15);
  pushRect(P.goal?.rect, 0.15);
  pushRect(C.furniture?.flowerBed?.rect, 0.15);
  pushRect(C.furniture?.climbFrame?.rect, 0.15);
  pushRect(C.flag?.platform ? null : null);
  pushRect(scene.courtyard?.flag?.rect, 0.2);
  pushRect([[-1.5, -12.6], [2.4, -8.4]], 0.1);       // 小木屋 4×4 @ (0,-10.5)
  for (const t of P.tires || []) circles.push({ x: t.at[0], z: t.at[1], r: 0.42 });
  for (const c of P.cones || []) circles.push({ x: c[0], z: c[1], r: 0.28 });
  for (const t of P.tricycles || []) circles.push({ x: t.at[0], z: t.at[1], r: 0.6 });
  for (const b of P.blocks || []) circles.push({ x: b.at[0], z: b.at[1], r: 0.4 });
  for (const p of C.furniture?.parasols || []) circles.push({ x: p.at[0], z: p.at[1], r: 0.22 });
  if (C.furniture?.lowTable) circles.push({ x: C.furniture.lowTable.at[0], z: C.furniture.lowTable.at[1], r: 0.42 });
  if (C.furniture?.foldedParasol) circles.push({ x: C.furniture.foldedParasol.at[0], z: C.furniture.foldedParasol.at[1], r: 0.3 });
  // 旗杆、树、攀爬架这类大件按圆近似
  circles.push({ x: 3.0, z: -10.5, r: 1.0 });   // 香樟（小木屋宿主）
  return { rects, circles };
}
function blocked(obs, x, z) {
  for (const r of obs.rects) if (x > r.x1 && x < r.x2 && z > r.z1 && z < r.z2) return true;
  for (const c of obs.circles) if (Math.hypot(x - c.x, z - c.z) < c.r) return true;
  return false;
}

/* ── 路点图 ───────────────────────────────────────────── */
function buildGraph(scene) {
  const nodes = new Map();
  const adj = new Map();
  const addNode = (id, x, z, floor, roomId, y0) => {
    nodes.set(id, { id, x, z, floor, roomId, y0 });
    adj.set(id, []);
  };
  const link = (a, b, w) => {
    if (!nodes.has(a) || !nodes.has(b) || a === b) return;
    const A = nodes.get(a), B = nodes.get(b);
    const ww = w != null ? w : dist([A.x, A.z], [B.x, B.z]) + Math.abs(A.floor - B.floor) * 2.6;
    adj.get(a).push({ to: b, w: ww });
    adj.get(b).push({ to: a, w: ww });
  };

  const roomFloor = (room) => room.floor || 1;
  const y0Of = (room) => {
    const b = room.id.includes('.annex.') ? 'building.annex' : 'building.main';
    const bd = (scene.buildings || []).find((x) => x.id === b);
    if (!bd) return 0;
    const fh = bd.floorHeight;
    const f = room.floor || 1;
    let y = 0;
    for (let i = 1; i < f; i++) y += Array.isArray(fh) ? fh[Math.min(i - 1, fh.length - 1)] : fh;
    return y;
  };

  /* 1) 每间房的内部站点：大空间沿长轴布点，小房间一个站心 */
  const sitesOf = new Map();     // roomId → [{id,x,z}]，门要挂到最近的站点上
  for (const room of scene.rooms) {
    const r = R(room.rect);
    const fl = roomFloor(room);
    const y0 = y0Of(room);
    const along = W(r) >= D(r) ? 'x' : 'z';
    const span = along === 'x' ? W(r) : D(r);
    const n = Math.max(1, Math.round(span / 3.2));
    const mine = [];
    for (let i = 0; i < n; i++) {
      const t = n === 1 ? 0.5 : (i + 0.5) / n;
      const x = along === 'x' ? r.x1 + W(r) * t : (r.x1 + r.x2) / 2;
      const z = along === 'z' ? r.z1 + D(r) * t : (r.z1 + r.z2) / 2;
      const id = `r:${room.id}:${i}`;
      addNode(id, x, z, fl, room.id, y0);
      if (i > 0) link(`r:${room.id}:${i - 1}`, id);
      mine.push({ id, x, z });
    }
    sitesOf.set(room.id, mine);
  }

  /* 2) 竖向交通：楼梯厅/塔——同 (x,z) 跨层连边，权重按楼梯慢速加罚 */
  const stairGroups = scene.flow?.stairs || {};
  for (const [sid, cfg] of Object.entries(stairGroups)) {
    const list = (cfg.rooms || [])
      .map((id) => scene.rooms.find((r) => r.id === id))
      .filter(Boolean)
      .sort((a, b) => a.floor - b.floor);
    for (let i = 1; i < list.length; i++) {
      link(`r:${list[i - 1].id}:0`, `r:${list[i].id}:0`, 4.2 + i * 0.4);
    }
  }

  /* 3) 门：A.doors 里声明了 to=B，就在 A 的门点与 B 的最近站点之间连一条 */
  const nearest = (roomId, x, z) => {
    const list = sitesOf.get(roomId);
    if (!list || !list.length) return null;
    let best = null, bd = Infinity;
    for (const s of list) {
      const dd = Math.hypot(s.x - x, s.z - z);
      if (dd < bd) { bd = dd; best = s; }
    }
    return best;
  };
  for (const room of scene.rooms) {
    const r = R(room.rect);
    for (const [k, d] of (room.doors || []).entries()) {
      const at = d.at;
      let px, pz;
      if (d.face === 'east') { px = r.x2; pz = at != null ? at : (r.z1 + r.z2) / 2; }
      else if (d.face === 'west') { px = r.x1; pz = at != null ? at : (r.z1 + r.z2) / 2; }
      else if (d.face === 'north') { pz = r.z1; px = at != null ? at : (r.x1 + r.x2) / 2; }
      else { pz = r.z2; px = at != null ? at : (r.x1 + r.x2) / 2; }
      const gid = `d:${room.id}:${k}`;
      addNode(gid, px, pz, roomFloor(room), room.id, 0);
      const mine = nearest(room.id, px, pz);
      if (mine) link(mine.id, gid, 0.1);
      // 门外：目标是别的房间，就连到对方最近的站点；没写 to 的门连外部路网最近的站点
      const other = d.to && scene.rooms.find((x) => x.id === d.to);
      if (other) {
        const theirs = nearest(other.id, px, pz);
        if (theirs) link(gid, theirs.id, 0.2);
      } else if (d.to === 'court' || d.to === 'canopy.ns' || !d.to) {
        let best = null, bd = Infinity;
        for (const o of OUT) {
          const dd = dist(o.at, [px, pz]);
          if (dd < bd) { bd = dd; best = o; }
        }
        if (best) {
          if (!nodes.has(`o:${best.id}`)) addNode(`o:${best.id}`, best.at[0], best.at[1], 1, 'outside', 0);
          link(gid, `o:${best.id}`, bd + 0.2);
        }
      }
    }
  }

  /* 4) 外部路网 */
  for (const o of OUT) addNode(`o:${o.id}`, o.at[0], o.at[1], 1, 'outside', 0);
  for (const [a, b] of OUT_EDGES) link(`o:${a}`, `o:${b}`);

  return { nodes, adj };
}

/* Dijkstra：节点规模 ~170，每班每小时算一次，不必上堆 */
function shortestPath(G, fromId, toId) {
  if (!G.nodes.has(fromId) || !G.nodes.has(toId)) return null;
  const d = new Map(), prev = new Map(), done = new Set();
  for (const id of G.nodes.keys()) d.set(id, Infinity);
  d.set(fromId, 0);
  while (done.size < G.nodes.size) {
    let u = null, best = Infinity;
    for (const [id, v] of d) if (!done.has(id) && v < best) { best = v; u = id; }
    if (u == null) break;
    if (u === toId) break;
    done.add(u);
    for (const e of G.adj.get(u) || []) {
      const nd = best + e.w;
      if (nd < d.get(e.to)) { d.set(e.to, nd); prev.set(e.to, u); }
    }
  }
  if (!Number.isFinite(d.get(toId))) return null;
  const path = [];
  let cur = toId;
  while (cur) { path.unshift(cur); cur = prev.get(cur); }
  return path.map((id) => G.nodes.get(id));
}

/** 路径重采样：按 spacing 铺点，供 transit 沿路排队 */
function samplePath(path, spacing) {
  const pts = [];
  let carry = 0;
  for (let i = 0; i < path.length; i++) {
    const a = path[i], b = path[i + 1];
    pts.push({ x: a.x, z: a.z, floor: a.floor, y0: a.y0, s: 0 });
    if (!b) break;
    const len = dist([a.x, a.z], [b.x, b.z]);
    if (len < 1e-6) continue;
    let t = carry;
    while (t + spacing <= len) {
      t += spacing;
      const k = t / len;
      pts.push({
        x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k,
        floor: k > 0.5 ? b.floor : a.floor, y0: k > 0.5 ? b.y0 : a.y0, s: 0,
      });
    }
    carry = t + spacing - len;
    carry = Math.max(0, spacing - (len - t));
  }
  // 累计弧长
  let acc = 0;
  for (let i = 0; i < pts.length; i++) {
    if (i > 0) acc += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
    pts[i].s = acc;
  }
  return pts;
}

/* ── 摆位：目标点位 ───────────────────────────────────── */

/** 教室座位（与家具同一份算法）—— 坐着，面向桌子 */
function seatSpots(scene, cls) {
  const room = scene.rooms.find((r) => r.id === cls.room);
  if (!room) return [];
  const A = classSeats(room, scene.interior.kit, scene.interior.layout);
  // 朝向直接指向自己的那张桌：家具的 rot 与人的 yaw 不是同一套约定，别互相借
  return spread(A.slots, cls.seats).map((s) => ({
    x: s.x, z: s.z, yaw: Math.atan2((s.tx ?? s.x) - s.x, (s.tz ?? s.z + 1) - s.z),
    lie: false, sit: true, sitScale: 0.80, seatH: 0.24, kind: 'seat',
  }));
}

/** 从点位表里均匀取 n 个 —— 座位按「桌」顺序生成，直接 slice 会把最后几张桌全空着，
 *  25 个孩子挤在前 4 张桌上（G7 出图 09:40 / 15:00 一眼看出）。用一个与总数互质
 *  的步长跳着取，5 张桌就各分到 4~5 人，跟真实教室一样。 */
function spread(arr, n) {
  if (n >= arr.length) return arr.slice(0, n);
  const len = arr.length;
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  let step = 1;
  for (let s = Math.floor(len / 2); s >= 2; s--) {
    if (gcd(s, len) === 1) { step = s; break; }
  }
  const out = [];
  for (let i = 0; i < n; i++) out.push(arr[(i * step) % len]);
  return out;
}

/** 午睡床位 —— 躺着，头朝床的长轴 */
function bedSpots(scene, cls) {
  const room = scene.rooms.find((r) => r.id === cls.room);
  if (!room) return [];
  const B = classBeds(room, scene.interior.kit, scene.interior.layout);
  return B.beds.slice(0, cls.beds || cls.seats).map((b) => ({
    x: b.x, z: b.z, yaw: Math.PI / 2, lie: true, lift: b.lift, kind: 'bed',
  }));
}

/** 区域游戏：活动区里散开，避开桌椅；一部分趴在桌前、一部分围地毯 */
function areaSpots(scene, cls) {
  const room = scene.rooms.find((r) => r.id === cls.room);
  if (!room) return [];
  const A = classSeats(room, scene.interior.kit, scene.interior.layout);
  if (!A.rect) return [];
  const r = A.rect;
  const n = cls.seats;
  const g = 0.72;
  const cols = Math.max(1, Math.floor(W(r) / g));
  const rows = Math.max(1, Math.floor(D(r) / g));
  const cells = [];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x = r.x1 + (i + 0.5) * (W(r) / cols);
      const z = r.z1 + (j + 0.5) * (D(r) / rows);
      // 离桌位太近就跳过（桌子占掉了这块）
      if (A.tables.some((t) => Math.abs(t.x - x) < 1.15 && Math.abs(t.z - z) < 0.95)) continue;
      cells.push({ x, z });
    }
  }
  // 座位槽也当作「在桌前玩」的点位
  const out = [];
  const strideA = Math.max(1, Math.floor(cells.length / Math.max(1, n)));
  for (let i = 0; i < n; i++) {
    const pick = Math.min(cells.length - 1, Math.floor(i * strideA + strideA * 0.5));
    const c = cells.length ? cells[pick] : { x: (r.x1 + r.x2) / 2, z: (r.z1 + r.z2) / 2 };
    const jx = ((i * 37) % 11 - 5) * 0.028;
    const jz = ((i * 53) % 13 - 6) * 0.028;
    out.push({
      x: c.x + jx, z: c.z + jz,
      yaw: Math.atan2((r.x1 + r.x2) / 2 - c.x, (r.z1 + r.z2) / 2 - c.z),
      lie: false, sit: true, sitScale: 0.78, seatH: 0.02, kind: 'area',
    });
  }
  return out;
}

/** 盥洗：在盥洗间排队，两列 */
function washSpots(scene, cls) {
  const room = scene.rooms.find((r) => r.id === cls.room);
  const wc = (room?.parts || []).find((p) => p.type === 'wc');
  if (!wc || !room) return areaSpots(scene, cls);
  const r = R(wc.rect);
  const g = 0.62;
  // 盥洗间只有 8 ㎡：先按 0.62 m 间距排满，站不下的在教室里等
  const cols = Math.max(1, Math.floor(W(r) / g));
  const rows = Math.max(1, Math.floor(D(r) / g));
  const out = [];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      out.push({
        x: r.x1 + (W(r) * (i + 0.5)) / cols,
        z: r.z1 + (D(r) * (j + 0.5)) / rows,
        yaw: Math.PI, lie: false, kind: 'wash',
      });
    }
  }
  out.sort((a, b) => a.z - b.z);
  const rest = areaSpots(scene, cls);
  while (out.length < cls.seats) {
    const sp = rest[out.length % Math.max(1, rest.length)];
    out.push({ ...sp, kind: 'wash' });
  }
  return out.slice(0, cls.seats);
}

/* ── 户外：班级分区里散开，避开器械 ──────────────────────
   G8 起多一条「外圈走道」：每个分区沿内边留出一圈 0.45 m 宽的环，
   网格整体退到环里面，一小撮孩子（ambleShare）在这条环上慢慢走。
   为什么要这条环：作息表里真正「在途」的只有入园与离园的几十分钟，
   其余时间全班原地不动 —— 一天 91% 的时刻画面上没有任何人在走路。
   环上的人是**按观看速度折算**的：时间在 4 分/秒地加速，人若还按 0.85 m/s
   的物理速度走，屏幕上就是 200 m/s 的瞬移；把速度除以播放倍率，
   屏幕上的步速才是人该有的样子。走多远、走到哪一步都由 minute 唯一决定，
   仍然是纯函数 —— 拖时间轴倒回去，人就在倒回去的那一步上。
   环按班切段（同一片场地两个班各走半圈），走道共用一条，互不相撞。 */

/** 圆角矩形环（跑道式）：直边＋四段圆弧，孩子走到头是拐弯而不是掉头 ——
 *  纯矩形环在窄场地上等于「原地转 180°」，圆弧环顺势就绕过去了。
 *  弧长参数 s 从 (x1+rad, z1) 起，顺时针。 */
function ringGeom(r, inset) {
  const x1 = r.x1 + inset, x2 = r.x2 - inset, z1 = r.z1 + inset, z2 = r.z2 - inset;
  if (x2 - x1 < 0.8 || z2 - z1 < 0.8) return null;
  const rad = Math.min(1.4, (x2 - x1) / 2, (z2 - z1) / 2);
  const w = (x2 - x1) - 2 * rad, d = (z2 - z1) - 2 * rad;
  const len = 2 * w + 2 * d + 2 * Math.PI * rad;
  return { x1, x2, z1, z2, rad, w, d, len, inset };
}
function ringPoint(g, s) {
  const { x1, x2, z1, z2, rad, w, d, len } = g;
  const arc = (Math.PI / 2) * rad;
  let t = ((s % len) + len) % len;
  if (t < w) return { x: x1 + rad + t, z: z1 };
  t -= w;
  if (t < arc) { const a = t / rad; return { x: x2 - rad + rad * Math.sin(a), z: z1 + rad - rad * Math.cos(a) }; }
  t -= arc;
  if (t < d) return { x: x2, z: z1 + rad + t };
  t -= d;
  if (t < arc) { const b = t / rad; return { x: x2 - rad + rad * Math.cos(b), z: z2 - rad + rad * Math.sin(b) }; }
  t -= arc;
  if (t < w) return { x: x2 - rad - t, z: z2 };
  t -= w;
  if (t < arc) { const c = t / rad; return { x: x1 + rad - rad * Math.sin(c), z: z2 - rad + rad * Math.cos(c) }; }
  t -= arc;
  if (t < d) return { x: x1, z: z2 - rad - t };
  t -= d;
  const e = Math.min(1, t / rad);
  return { x: x1 + rad - rad * Math.cos(e * Math.PI / 2), z: z1 + rad - rad * Math.sin(e * Math.PI / 2) };
}

/** 整圈走道：任一点压在器械上就整圈作废，换一档内缩再试 */
function ringAt(r, inset, obs) {
  const g = ringGeom(r, inset);
  if (!g) return null;
  const n = Math.max(12, Math.round(g.len / 0.25));
  for (let i = 0; i < n; i++) {
    const p = ringPoint(g, (i / n) * g.len);
    if (blocked(obs, p.x, p.z)) return null;
  }
  return g;
}

/** 播放倍率（模拟分钟 / 真实秒）：走道的屏幕步速要拿它折算。
 *  真值在 ui.panels[].timeline.playSpeed（时间轴面板），契约里没挪过位置就退回 4。 */
function playSpeedOf(scene) {
  const ps = scene.ui?.panels;
  const list = Array.isArray(ps) ? ps : Object.values(ps || {});
  for (const p of list) if (p?.timeline?.playSpeed) return p.timeline.playSpeed;
  return scene.flow?.clock?.playSpeed ?? 4;
}

function yardSpots(scene, cls, obs, share = { index: 0, total: 1 }, minute = 0) {
  const y = (scene.flow.yards || []).find((v) => v.id === cls.yard);
  if (!y) return [];
  const r = R(y.rect);
  const n = cls.seats;
  const walk = scene.flow.walk || {};
  // 屏幕步速 ÷ 播放倍率 ＝ 每分钟该走多少米（4 分/秒时 0.34 m/s 的走 → 0.085 m/分钟）
  const amble = (walk.ambleSpeed ?? 0.34) / playSpeedOf(scene);
  const stepLen = walk.rambleStride ?? 0.30;      // 摆动周期按步长算，不至于慢成抬不起腿
  const total = Math.max(1, share.total);
  const g = walk.yardGap || 0.62;

  /* 1) 走道：内缩 0.45 起试，压到器械上就再让 0.35 重来 */
  let ring = null;
  for (const ins of [0.45, 0.8, 1.15, 1.55, 2.0]) {
    ring = ringAt(r, ins, obs);
    if (ring) break;
  }
  /* 2) 网格：站在走道里面。内缩最多让到「还能排下 1.3 m 宽」为止 ——
     跑道只有 3.4 m，硬留 0.7 m 安全距就只剩一列，25 个人会叠成一摞。 */
  const ing = ring
    ? Math.max(ring.inset + 0.32, Math.min(ring.inset + 0.7, (W(r) - 1.3) / 2, (D(r) - 1.3) / 2))
    : g * 0.5;
  const iw = Math.max(0.4, W(r) - 2 * ing), id = Math.max(0.4, D(r) - 2 * ing);
  const cols = Math.max(1, Math.floor(iw / g));
  const rows = Math.max(1, Math.floor(id / g));
  const cells = [];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x = r.x1 + ing + (i + 0.5) * (iw / cols);
      const z = r.z1 + ing + (j + 0.5) * (id / rows);
      if (blocked(obs, x, z)) continue;
      cells.push({ x, z });
    }
  }
  /* 3) 分班切片：一片场地两个班各占一段（沿 z 排，与下面的切片顺序一致） */
  const segLen2 = Math.floor(cells.length / total);
  const segStart = Math.min(Math.max(0, cells.length - segLen2), share.index * segLen2);
  let seg = segLen2 > 0 ? cells.slice(segStart, segStart + segLen2) : cells.slice();
  /* 4) 走道人数：格子里站得下才安排。不够就退回两列做操队形、取消走道 */
  let k = 0;
  let segA = 0, segL = 0;
  if (ring) {
    // 两个班各占一段，段间留 2 m 空档。0.9 m 时在圆角处会被「弧长 ≠ 直线距离」
    // 吃掉一半，flowcheck 抓到过 0.25 m 的贴脸 —— 拐弯的地方要按直线距离留。
    const gapLen = 2.0;
    segL = Math.max(1, (ring.len - gapLen * total) / total);
    segA = share.index * (segL + gapLen);
    k = Math.min(n, Math.round(n * (walk.ambleShare ?? 0.30)), Math.floor(segL / 1.2));
    k = Math.max(0, Math.max(k, n - seg.length));
    if (n - k > seg.length || k > Math.floor(segL / 1.2)) k = 0;
  }
  if (!seg.length || seg.length < n - k) {
    cells.length = 0;
    k = 0;
    const cols2 = Math.max(1, Math.round(W(r) / 1.4));
    const rows2 = Math.ceil(n / cols2);
    for (let j = 0; j < rows2; j++) {
      for (let i = 0; i < cols2; i++) {
        cells.push({ x: r.x1 + (W(r) * (i + 0.5)) / cols2, z: r.z1 + (D(r) * (j + 0.5)) / rows2 });
      }
    }
    const sl = Math.floor(cells.length / total);
    const st = Math.min(Math.max(0, cells.length - sl), share.index * sl);
    seg = sl > 0 ? cells.slice(st, st + sl) : cells.slice();
  }

  const out = [];
  /* 5) 走道上的人：沿弧长排队、同速前进，班内间距恒定，方向顺环 */
  for (let i = 0; i < k; i++) {
    const s0 = (i * segL) / k + minute * amble;
    const p = ringPoint(ring, segA + (s0 % segL));
    const q = ringPoint(ring, segA + ((s0 + 0.35) % segL));
    out.push({
      x: p.x, z: p.z,
      yaw: Math.atan2(q.x - p.x, q.z - p.z),
      lie: false, kind: 'yard', pose: 'walk',
      stride: (s0 % segL) / stepLen * Math.PI,
    });
  }

  /* 6) 网格上的人：同一条街拍式的错位抖动（G7 原样），姿势留给 layoutAt 按 id 抽 */
  const pool = seg.length ? seg : cells;
  const rest = n - k;
  const stride = Math.max(1, Math.floor(pool.length / Math.max(1, rest)));
  for (let i = 0; i < rest; i++) {
    const pick = Math.min(pool.length - 1, Math.floor(i * stride + stride * 0.5));
    const c = pool[pick];
    const jx = ((i * 41) % 13 - 6) * 0.022;
    const jz = ((i * 29) % 11 - 5) * 0.022;
    out.push({
      x: c.x + jx, z: c.z + jz,
      yaw: Math.atan2((r.x1 + r.x2) / 2 - c.x, (r.z1 + r.z2) / 2 - c.z) + (((i * 7) % 5) - 2) * 0.22,
      lie: false, kind: 'yard',
    });
  }
  return out;
}

/* ── 时间线：每班的一日程序 ────────────────────────────
   schedule 只给「园级」时段；班级级差异（错峰）由 classes[].offset 补，
   户外与入园两处用得上，其他状态各班同步。 */
function classWindows(scene, cls) {
  const out = [];
  for (const it of scene.schedule || []) {
    if (!it.state) { out.push(null); continue; }
    // 入园跨 07:00–08:00 与 08:00–08:30 两段作息，窗口统一从 arriveStart（07:30）算起，
    // 否则 08:00 那一瞬间刚好落在第二段起点，全班「刚刚出发」= 一个人都不在画面里
    const start0 = it.state === 'arrive' && scene.flow?.arriveStart
      ? toMin(scene.flow.arriveStart) : toMin(it.start);
    const off = ['arrive', 'outdoor', 'leave'].includes(it.state) ? (cls.offset || 0) : 0;
    // 入园窗口整段固定（08:00–08:30），跨作息分段也不打折，人数才不会在两段交界处掉一个坑
    const a = (it.state === 'arrive' ? start0 : toMin(it.start)) + off;
    // 离园窗口同理收窄：放学段本身有 30 min，但一个班是「排队送到门厅」，8 分钟走完。
    // 摊在 30 分钟里会变成三十秒放走一个人，任何时刻画面里都只有 1 个人（G7 出图抓到的）。
    const b = (it.state === 'arrive' && scene.flow?.arriveEnd
      ? toMin(scene.flow.arriveEnd)
      : it.state === 'leave' && scene.flow?.leaveTo
        ? toMin(scene.flow.leaveTo)
        : toMin(it.end)) + off;
    out.push({ state: it.state, a, b, label: it.label });
  }
  return out;
}

/* ── 主入口 ───────────────────────────────────────────── */
export function buildFlow(scene) {
  const G = buildGraph(scene);
  const obs = obstacles(scene);
  const walk = scene.flow.walk || {};
  const STEP = walk.rambleStride ?? 0.30;     // 一步多长：手臂摆动按走过的米数折算成相位
  const stairs = scene.flow.stairs || {};
  const classes = (scene.classes || []).slice();
  const cachePath = new Map();
  const yardShare = new Map();
  {
    const byYard = new Map();
    for (const c of classes) {
      if (!c.yard) continue;
      const arr = byYard.get(c.yard) || [];
      arr.push(c.id);
      byYard.set(c.yard, arr);
    }
    for (const arr of byYard.values()) {
      arr.forEach((id, i) => yardShare.set(id, { index: i, total: arr.length }));
    }
  }

  const pathOf = (fromRoom, toRoom) => {
    const key = `${fromRoom}->${toRoom}`;
    if (cachePath.has(key)) return cachePath.get(key);
    const a = G.nodes.has(`r:${fromRoom}:0`) ? `r:${fromRoom}:0` : null;
    const b = G.nodes.has(`r:${toRoom}:0`) ? `r:${toRoom}:0` : null;
    const p = a && b ? shortestPath(G, a, b) : null;
    cachePath.set(key, p);
    return p;
  };
  const pathToOut = (fromRoom, target) => {
    const key = `${fromRoom}=>${target}`;
    if (cachePath.has(key)) return cachePath.get(key);
    const a = G.nodes.has(`r:${fromRoom}:0`) ? `r:${fromRoom}:0` : null;
    const p = a ? shortestPath(G, a, `o:${target}`) : null;
    cachePath.set(key, p);
    return p;
  };

  const roomY0 = (cls) => {
    const r = scene.rooms.find((x) => x.id === cls.room);
    if (!r) return 0;
    const b = r.id.includes('.annex.') ? 'building.annex' : 'building.main';
    const bd = (scene.buildings || []).find((x) => x.id === b);
    const fh = bd?.floorHeight ?? 4;
    let y = 0;
    for (let i = 1; i < (r.floor || 1); i++) y += Array.isArray(fh) ? fh[Math.min(i - 1, fh.length - 1)] : fh;
    return y;
  };

  /** 某班在某状态下的落点（人已在目标位置，不走路） */
  function indoorSpots(cls, state) {
    if (state === 'lesson' || state === 'meal') return seatSpots(scene, cls);
    if (state === 'nap') return bedSpots(scene, cls);
    if (state === 'wash') return washSpots(scene, cls);
    return areaSpots(scene, cls);
  }

  /** 生成某时刻的完整人流 */
  function layoutAt(minute) {
    const slot = slotAt(scene, minute);
    const people = [];
    const perClass = [];
    for (const cls of classes) {
      const wins = classWindows(scene, cls);
      const w = wins[slot.index];
      const state = w ? w.state : null;
      let phase = 0;
      if (w) phase = Math.min(1, Math.max(0, (minute - w.a) / Math.max(1, w.b - w.a)));
      perClass.push({ cls, state, phase });

      if (state === 'arrive' || state === 'leave') {
        // 入园/离园：沿路径排队走，人按 0.12 min 的间隔陆续出发
        const raw = pathToOut(cls.room, 'o.gate');
        let pts = raw ? samplePath(raw, 0.6) : [];
        if (state === 'arrive') {
          // 入园是「大门 → 教室」：反向后弧长要重算，否则 s 是递减的
          pts = pts.slice().reverse();
          let acc = 0;
          pts.forEach((pt, i) => {
            if (i) acc += Math.hypot(pt.x - pts[i - 1].x, pt.z - pts[i - 1].z);
            pt.s = acc;
          });
        }
        const L = pts.length ? pts[pts.length - 1].s : 0;
        const speed = state === 'arrive' ? (walk.arriveSpeed ?? walk.speed ?? 0.85) : (walk.speed || 0.85);
        const walkMin = Math.max(0.4, L / (speed * 60));
        // 出发间隔：入园按「半小时内陆续到」铺开；离园按「家长陆续来接」铺开，
        // 两者都留出整段时段，不会三十秒走光。最小间隔压到排队间距（2.2 m）防止互相穿过。
        const minGap = (walk.queueGap || 2.2) / (speed * 60);
        const gapMin = Math.max(minGap, (w.b - w.a - walkMin) / Math.max(1, cls.seats));
        const atArc = (sx) => {
          if (!pts.length) return { x: 10, z: -6, floor: cls.floor, y0: 0 };
          if (sx <= 0) return pts[0];
          if (sx >= L) return pts[pts.length - 1];
          let i = 1;
          while (i < pts.length && pts[i].s < sx) i++;
          const a = pts[i - 1], b = pts[i];
          const k = (sx - a.s) / Math.max(1e-6, b.s - a.s);
          return {
            x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k,
            floor: k > 0.5 ? b.floor : a.floor, y0: k > 0.5 ? b.y0 : a.y0,
          };
        };
        // 还没出发 / 已经到教室的人不能全叠在路径端点上（会变成 169 人叠在一个坐标），
        // 让他们回教室散开：入园时＝已在班里，离园时＝还在收拾。
        const idle = indoorSpots(cls, 'area');
        const yBase = roomY0(cls);
        const lane = (((classes.indexOf(cls) % 3) - 1) * 0.34);
        for (let i = 0; i < cls.seats; i++) {
          const t0 = w.a + i * gapMin;
          const s = ((minute - t0) / walkMin) * L;
          const onPath = s > 0.15 && s < L - 0.15;
          if (state === 'arrive' && s <= 0.15) continue;      // 还没进园，不画
          if (state === 'leave' && s >= L - 0.15) continue;   // 已经出大门，离园了
          const id = pidOf(cls, i);
          if (!onPath) {
            const sp = idle[i % Math.max(1, idle.length)];
            people.push({
              x: sp.x, z: sp.z, y: yBase + (sp.seatH || 0), yaw: sp.yaw || 0,
              adult: false, cls, state, lie: false, sit: true, sitScale: sp.sitScale,
              kind: 'idle', floor: cls.floor, id,
              pose: poseFor(sp.kind || 'area', cls.room, 'area', hash32(id) / 4294967296),
            });
            continue;
          }
          const pt = atArc(s);
          const nxt = atArc(Math.min(L, s + 0.8));
          const yaw = Math.atan2(nxt.x - pt.x, nxt.z - pt.z) || 0;
          // 分道：七个班的队伍会汇到同一条跑道/走廊上，走成一条线就撞在一起。
          // 按班序分三条道（±0.34 / 0），横向让开——跑道 3 m、走廊 2.2 m 都放得下。
          const px = pt.x + Math.cos(yaw) * lane, pz = pt.z - Math.sin(yaw) * lane;
          people.push({
            x: px, z: pz, y: pt.y0 || 0, yaw,
            adult: false, cls, state, lie: false, kind: 'transit', floor: pt.floor || cls.floor,
            moving: true, id, pose: 'walk',
            stride: (s / STEP) * Math.PI,          // 摆动跟脚下走过的米数走，不是跟钟走
          });
        }
        // 教师：队伍在走就跟着最后一个人；否则在教室里
        {
          const t0 = w.a + cls.seats * gapMin;
          const s = ((minute - t0) / walkMin) * L;
          const moving = s > 0.15 && s < L - 0.15;
          const room0 = scene.rooms.find((r) => r.id === cls.room);
          const rr0 = room0 ? R(room0.rect) : { x1: 0, x2: 1, z1: 0, z2: 1 };
          /* 「还没出发」时站哪儿，两个方向不一样：
             入园的 s=0 在大门口 —— 老师还没动，人就该在大门口等着，不能画在教室里，
             否则她一迈步就从教室瞬移 30 m 到门口（跳变扫描里最显眼的一条）。
             离园的 s=0 在教室，还没动就还在收拾东西。 */
          const waitAtGate = state === 'arrive' && s <= 0.15;
          // 在门口等的时候七位老师得散开站：原来是同一点叠七个人（flowcheck 抓出 0 间距）
          const waitS = 0.15 + (classes.indexOf(cls) % 7) * 1.1;
          const pt = moving || waitAtGate
            ? atArc(moving ? s : waitS)
            : { x: rr0.x1 + 0.9, z: rr0.z2 - 0.9 };
          const yT = (moving || waitAtGate) ? (pt.y0 || 0) : yBase;
          const nx = moving ? atArc(Math.min(L, s + 0.8)) : null;
          const yawT = nx ? (Math.atan2(nx.x - pt.x, nx.z - pt.z) || 0) : (waitAtGate ? 0 : Math.PI / 2);
          people.push({
            x: pt.x + Math.cos(yawT) * lane, z: pt.z - Math.sin(yawT) * lane,
            y: yT, yaw: yawT, adult: true, cls, state,
            lie: false, kind: moving ? 'transit' : 'idle',
            floor: (moving || waitAtGate) ? (pt.floor || cls.floor) : cls.floor, moving,
            id: `${cls.id}#t`, pose: moving ? 'walk' : 'stand', stride: (s / STEP) * Math.PI,
          });
        }
        continue;
      }

      if (state === 'outdoor') {
        const sh = yardShare.get(cls.id) || { index: 0, total: 1 };
        const spots = yardSpots(scene, cls, obs, sh, minute);
        for (let i = 0; i < cls.seats; i++) {
          const sp = spots[i % Math.max(1, spots.length)];
          const id = pidOf(cls, i);
          people.push({
            x: sp.x, z: sp.z, y: 0, yaw: sp.yaw,
            adult: false, cls, state, lie: false, kind: 'yard', floor: 1, id,
            pose: sp.pose || poseFor('yard', cls.yard, state, hash32(id) / 4294967296),
            stride: sp.stride || 0,
          });
        }
        const yard = (scene.flow.yards || []).find((y) => y.id === cls.yard);
        const yr = yard ? R(yard.rect) : { x1: 0, x2: 1, z1: 0, z2: 1 };
        /* 老师站在场地**角上**（走道外侧 0.12 m）：原来站 x1+0.7，
           正好压在 0.45 m 宽的外圈走道上，孩子走一圈就从她身上穿过去
           （flowcheck 抓到 0.25 m 的贴脸）。角上离走道 0.33 m 以上，
           离最近的网格点 0.9 m 以上；一片场地两个班时各占一头。 */
        const tSide = sh.total > 1 && sh.index > 0;
        people.push({
          x: tSide ? yr.x2 - 0.12 : yr.x1 + 0.12, z: yr.z1 + 0.12, y: 0, yaw: Math.PI / 2,
          adult: true, cls, state, lie: false, kind: 'yard', floor: 1,
          id: `${cls.id}#t`, pose: 'stand',
        });
        continue;
      }

      const spots = indoorSpots(cls, state || 'area');
      const y0 = (() => {
        const r = scene.rooms.find((x) => x.id === cls.room);
        if (!r) return 0;
        const b = r.id.includes('.annex.') ? 'building.annex' : 'building.main';
        const bd = (scene.buildings || []).find((x) => x.id === b);
        const fh = bd?.floorHeight ?? 4;
        let y = 0;
        for (let i = 1; i < (r.floor || 1); i++) y += Array.isArray(fh) ? fh[Math.min(i - 1, fh.length - 1)] : fh;
        return y;
      })();
      for (let i = 0; i < cls.seats; i++) {
        const sp = spots[i % Math.max(1, spots.length)] || { x: 0, z: 0, yaw: 0 };
        const id = pidOf(cls, i);
        people.push({
          x: sp.x, z: sp.z, y: y0 + (sp.lift || 0) + (sp.lie ? 0.26 : 0),
          yaw: sp.yaw || 0, adult: false, cls, state, lie: !!sp.lie,
          sit: !!sp.sit, sitScale: sp.sitScale, seatH: sp.seatH,
          kind: sp.kind || 'seat', floor: cls.floor, id,
          pose: poseFor(sp.kind || 'seat', cls.room, state, hash32(id) / 4294967296),
        });
      }
      // 教师：上课站黑板那一侧（活动区北墙前 0.7 m）面向学生；午睡站门边；其余在场地外沿
      const room = scene.rooms.find((r) => r.id === cls.room);
      const rr = room ? R(room.rect) : { x1: 0, x2: 1, z1: 0, z2: 1 };
      const actP = (room?.parts || []).find((p) => p.type === 'activity');
      const ar = actP ? R(actP.rect) : rr;
      // 讲台位：靠黑板墙的两个角里挑一个离最近座位最远的（正中容易被第一排桌子顶住）
      const cands = state === 'nap'
        ? [[rr.x2 - 1.4, rr.z1 + 1.2]]
        : [[ar.x1 + 0.55, ar.z1 + 0.45], [ar.x2 - 0.55, ar.z1 + 0.45]];
      let tx = cands[0][0], tz = cands[0][1], bestD = -1;
      for (const [cx, cz] of cands) {
        let dMin = Infinity;
        for (const sp of spots) dMin = Math.min(dMin, Math.hypot(sp.x - cx, sp.z - cz));
        if (dMin > bestD) { bestD = dMin; tx = cx; tz = cz; }
      }
      people.push({
        x: tx, z: tz, y: y0, yaw: state === 'nap' ? Math.PI / 2 : 0,
        adult: true, cls, state, lie: false, kind: 'teacher', floor: cls.floor,
        id: `${cls.id}#t`, pose: 'stand',
      });
    }
    return { minute, slot, perClass, people, views: viewCounts(scene, people) };
  }

  /* ── 路线（给 crowd.js 用）────────────────────────────────
     两个坐标点直接连一条直线会穿墙穿桌椅；走一趟路点图，至少是
     「出门 → 走廊 → 进另一道门」。节点只有 170 个，最近点线性扫就够快；
     结果按「最近点A → 最近点B」缓存，一次换场只算一次 Dijkstra。 */
  const nearestNode = (x, z) => {
    let best = null, bd = Infinity;
    for (const n of G.nodes.values()) {
      const d = (n.x - x) * (n.x - x) + (n.z - z) * (n.z - z);
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  };
  const routeCache = new Map();
  function route(x0, z0, x1, z1) {
    const a = nearestNode(x0, z0), b = nearestNode(x1, z1);
    if (!a || !b) return [{ x: x1, z: z1 }];
    const key = `${a.id}>${b.id}`;
    let mid = routeCache.get(key);
    if (!mid) {
      const p = shortestPath(G, a.id, b.id);
      mid = p ? p.map((n) => ({ x: n.x, z: n.z })) : [];
      routeCache.set(key, mid);
    }
    // 起点到第一个节点、最后一个节点到终点，两段直线补上
    return [{ x: a.x, z: a.z }, ...mid, { x: x1, z: z1 }];
  }

  return { layoutAt, graph: G, obstacles: obs, route };
}

/* ── 视区统计（「同屏 ≤80」的口径）─────────────────────── */
export function viewCounts(scene, people) {
  const out = {};
  for (const v of scene.flow.views || []) {
    const r = R(v.rect);
    let n = 0;
    for (const p of people) {
      if (!inRect(r, p.x, p.z)) continue;
      if (v.kind === 'indoor' && v.floor != null && p.floor !== v.floor) continue;
      n++;
    }
    out[v.id] = n;
  }
  return out;
}

/** 快照时刻表：08:00–16:00 每 30 分钟 */
export function snapshotTimes(scene) {
  const c = scene.flow?.clock || { from: '08:00', to: '16:00', step: 30 };
  const a = toMin(c.from), b = toMin(c.to), s = c.step || 30;
  const out = [];
  for (let t = a; t <= b; t += s) out.push(t);
  // 交付图用的时刻（08:10 / 10:40 / 16:03…）多半落在半点之间，不补进来的话
  // 「图里那一帧」根本没被校验过。用开园/闭园做边界（放学图在 16:03，比 to=16:00 晚）。
  const lo = toMin(c.open || c.from), hi = toMin(c.close || c.to);
  for (const sh of scene.flow?.shots || []) {
    if (!sh.t) continue;
    const m = toMin(sh.t);
    if (m >= lo && m <= hi && !out.includes(m)) out.push(m);
  }
  out.sort((x, y) => x - y);
  return out;
}

/* ── 缓存入口：一张图只建一次路网 ─────────────────────── */
const _cache = new WeakMap();
export function getFlow(scene) {
  let f = _cache.get(scene);
  if (!f) { f = buildFlow(scene); _cache.set(scene, f); }
  return f;
}
