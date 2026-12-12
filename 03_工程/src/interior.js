/**
 * interior.js —— G6 室内与剖切
 *
 * 建筑主体是一坨实心体量（boxes.js 的 mass）：外观靠它撑住，但走进去就是一个
 * 空盒子。G6 补的是「内胆」：每间房自带的楼板、天花、四面隔墙（带门洞与窗）、
 * 以及按房间程序排出来的家具。内胆藏在体量内部，外观图（none 模式）不受影响，
 * 只有室内人视或剖切时才打开。
 *
 * 纪律：
 *   · 尺寸与色值全部来自 scene.interior / scene.facade / 色板，本文件不写字面 hex；
 *   · 家具按「program」生成，不逐件列坐标 —— 班额变了桌子自己跟着变；
 *   · 同色共用材质实例，末尾 mergeByMaterial 才合得起来（DrawCall 只有十来条）。
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { roundedBox, makeRamp } from './materials.js';

/* ── 矩形归一化 ─────────────────────────────────────────── */
const R = (rect) => {
  if (!Array.isArray(rect)) return rect;   // 已归一化的 {x1,x2,z1,z2} 直接放行
  const [a, b] = rect;
  return {
    x1: Math.min(a[0], b[0]), x2: Math.max(a[0], b[0]),
    z1: Math.min(a[1], b[1]), z2: Math.max(a[1], b[1]),
  };
};
const W = (r) => r.x2 - r.x1;
const D = (r) => r.z2 - r.z1;
const mid = (r) => [(r.x1 + r.x2) / 2, (r.z1 + r.z2) / 2];

/* ── 材质 ───────────────────────────────────────────────── */
function mkMats(scene) {
  const P = { ...(scene.palette || {}), ...(scene.paletteDerived || {}) };
  const need = (k) => {
    const v = P[k];
    if (!v) throw new Error('契约缺色板键：' + k);
    return v;
  };
  const ramp = makeRamp(scene.style?.render?.toon?.ramp || [0.46, 0.74, 1.0]);
  const cache = new Map();
  const t = (hex) => {
    if (cache.has(hex)) return cache.get(hex);
    const m = new THREE.MeshToonMaterial({ color: new THREE.Color(hex), gradientMap: ramp, side: THREE.DoubleSide });
    cache.set(hex, m);
    return m;
  };
  return {
    floorClass: t(need('floorClass')),
    floorTile: t(need('floorTile')),
    floorCorridor: t(need('floorCorridor')),
    wall: t(need('wall')),
    wallAlt: t(need('wallAlt')),
    tableTop: t(need('tableTop')),
    tableLeg: t(need('tableLeg')),
    chairKid: t(need('chairKid')),
    chairAdult: t(need('chairAdult')),
    bedFrame: t(need('bedFrame')),
    bedSheet: t(need('bedSheet')),
    bedBlanket: t(need('bedBlanket')),
    cabinet: t(need('cabinet')),
    counter: t(need('counter')),
    board: t(need('board')),
    carpet: t(need('carpet')),
    turf: t(need('turf')),
    frame: t(need('frame')),
    white: t(need('white')),
    metal: t(need('metal')),
    soil: t(need('soil')),
    leaf: t(need('leafMid')),
    leafDeep: t(need('vine')),
    block: [t(need('propBlockA')), t(need('propBlockB')), t(need('propBlockC')), t(need('propBlockD'))],
    // 窗：一块不受光的亮片 —— 内胆没有真实洞口，靠「亮」读出窗外天光
    window: new THREE.MeshBasicMaterial({ color: new THREE.Color(need('windowLight')), side: THREE.DoubleSide }),
  };
}

/* ── 几何缓存：同尺寸的椅子有 25 把，几何只建一次 ─────────── */
let GEO = new Map();
const geoKey = (w, h, d) => `${w.toFixed(3)}x${h.toFixed(3)}x${d.toFixed(3)}`;
function boxGeo(w, h, d) {
  const k = geoKey(w, h, d);
  let g = GEO.get(k);
  if (!g) { g = roundedBox(w, h, d); GEO.set(k, g); }
  return g;
}

/* ── 摆位工具 ───────────────────────────────────────────── */
function put(g, mat, w, h, d, x, y, z, rotY = 0) {
  const m = new THREE.Mesh(boxGeo(w, h, d), mat);
  m.position.set(x, y, z);
  if (rotY) m.rotation.y = rotY;
  m.castShadow = true;
  m.receiveShadow = true;
  g.add(m);
  return m;
}
/** 落地件：y 给的是底面标高 */
const onFloor = (g, mat, w, h, d, x, y0, z, rotY = 0) => put(g, mat, w, h, d, x, y0 + h / 2, z, rotY);

/** 一行/一列的等距点：在 [from,to] 里放 n 个，居中 */
function spread(n, from, to) {
  if (n <= 0) return [];
  const step = (to - from) / n;
  return Array.from({ length: n }, (_, i) => from + step * (i + 0.5));
}

/* ── 楼板／天花 ─────────────────────────────────────────── */
function addSlabs(g, room, y0, hRoom, M, SP) {
  const r = R(room.rect);
  const floorMat = room.type === 'deck' ? M.turf
    : room.type === 'class' ? M.floorClass
      : room.type === 'circulation' ? M.floorCorridor
        : (room.parts || []).some((p) => p.type === 'wc') || room.type === 'service' ? M.floorTile
          : M.floorClass;
  put(g, floorMat, W(r) - 0.02, SP.floorT, D(r) - 0.02, (r.x1 + r.x2) / 2, y0 - SP.floorT / 2, (r.z1 + r.z2) / 2).userData.nocast = true;
  // 天花：不投影（否则房间永远是黑的），只接收
  const ceil = put(g, M.white, W(r), SP.ceilT, D(r), (r.x1 + r.x2) / 2, y0 + hRoom - SP.ceilT / 2, (r.z1 + r.z2) / 2);
  ceil.castShadow = false;
  ceil.userData.nocast = true;
  ceil.userData.ceiling = true;   // 单间剖要从天上往下看，天花得能单独摘掉
}

/* ── 隔墙（带门洞）────────────────────────────────────────
   face 沿用 +Z 朝南的约定：north=z1、south=z2、west=x1、east=x2。 */
function addWalls(g, room, y0, hRoom, M, SP, K, doors, out) {
  const r = R(room.rect);
  const t = K.partition.t;
  const inset = SP.wallInset;
  const top = Math.min(hRoom - SP.ceilT, y0 + K.partition.doorHead + 0.01);
  const hi = hRoom - SP.ceilT;

  const faces = [
    { id: 'north', axis: 'x', fixed: r.z1 + inset, from: r.x1 + inset, to: r.x2 - inset, len: W(r) - inset * 2 },
    { id: 'south', axis: 'x', fixed: r.z2 - inset, from: r.x1 + inset, to: r.x2 - inset, len: W(r) - inset * 2 },
    { id: 'west', axis: 'z', fixed: r.x1 + inset, from: r.z1 + inset, to: r.z2 - inset, len: D(r) - inset * 2 },
    { id: 'east', axis: 'z', fixed: r.x2 - inset, from: r.z1 + inset, to: r.z2 - inset, len: D(r) - inset * 2 },
  ];

  for (const f of faces) {
    const gaps = doors.filter((d) => d.face === f.id).map((d) => ({
      at: d.at != null ? d.at : (f.from + f.to) / 2, w: d.width ?? SP.doorGapDefault,
    })).sort((a, b) => a.at - b.at);

    // 把 [from,to] 按门洞切成若干段
    let cur = f.from;
    const segs = [];
    for (const gp of gaps) {
      const a = Math.max(f.from, gp.at - gp.w / 2);
      const b = Math.min(f.to, gp.at + gp.w / 2);
      if (a > cur) segs.push([cur, a]);
      cur = Math.max(cur, b);
    }
    if (cur < f.to) segs.push([cur, f.to]);

    for (const [a, b] of segs) {
      if (b - a < 0.02) continue;
      const m = f.axis === 'x'
        ? onFloor(g, M.wall, b - a, hi, t, (a + b) / 2, y0, f.fixed)
        : onFloor(g, M.wall, t, hi, b - a, f.fixed, y0, (a + b) / 2);
      if (out) out[f.id] = out[f.id] || [];
      if (out) out[f.id].push(m);
    }
    // 门洞上方的过梁
    for (const gp of gaps) {
      const over = hi - K.partition.doorHead;
      if (over <= 0.02) continue;
      const hx = Math.min(f.to, Math.max(f.from, gp.at));
      const lm = f.axis === 'x'
        ? onFloor(g, M.wall, gp.w, over, t, hx, y0 + K.partition.doorHead, f.fixed)
        : onFloor(g, M.wall, t, over, gp.w, f.fixed, y0 + K.partition.doorHead, hx);
      if (out) { out[f.id] = out[f.id] || []; out[f.id].push(lm); }
    }
  }
  return top;
}

/* ── 窗：内胆版的「窗带」────────────────────────────────────
   分格规则与立面 winRun 同一套（facade.window：宽 2.5／窗间墙 pier／每间 1–2 樘），
   这样从室内看到的窗，位置与外观的窗洞对得上。 */
function addWindowBand(g, face, fixed, from, to, y0, M, FW, SP, out) {
  const width = to - from;
  if (width < 1.2) return 0;
  const n = Math.min(FW.maxPerRoom, Math.max(FW.minPerRoom, Math.floor(width / (FW.width + FW.pier))));
  if (n < 1) return 0;
  const step = width / n;
  const fw = FW.frameWidth, wh = FW.height, ww = FW.width;
  const yc = y0 + FW.sill + wh / 2;
  const nIn = SP.windowInset;
  const faceKey = { n: 'north', s: 'south', e: 'east', w: 'west' }[face];

  for (let i = 0; i < n; i++) {
    const c = from + step * (i + 0.5);
    const local = (u, v, su, sv, sn, off) => {
      if (face === 'n' || face === 's') return { pos: [u, v, fixed + (face === 's' ? -off : off)], scale: [su, sv, sn] };
      return { pos: [fixed + (face === 'e' ? -off : off), v, u], scale: [sn, sv, su] };
    };
    const add = (u, v, su, sv, sn, off, mat) => {
      const p = local(u, v, su, sv, sn, off);
      const m = put(g, mat, p.scale[0], p.scale[1], p.scale[2], p.pos[0], p.pos[1], p.pos[2]);
      if (out) { out[faceKey] = out[faceKey] || []; out[faceKey].push(m); }
    };
    // 玻璃面（离墙 20 mm，比框深一点，读作窗洞）
    add(c, yc, ww, wh, 0.02, nIn + 0.02, M.window);
    // 近黑粗框
    add(c, yc - wh / 2 + fw / 2, ww, fw, 0.05, nIn, M.frame);
    add(c, yc + wh / 2 - fw / 2, ww, fw, 0.05, nIn, M.frame);
    add(c - ww / 2 + fw / 2, yc, fw, wh, 0.05, nIn, M.frame);
    add(c + ww / 2 - fw / 2, yc, fw, wh, 0.05, nIn, M.frame);
    for (let k = 1; k <= (FW.mullions || 0); k++) {
      add(c - ww / 2 + (ww * k) / ((FW.mullions || 0) + 1), yc, fw * 0.7, wh - 2 * fw, 0.04, nIn + 0.004, M.frame);
    }
    // 窗台板
    add(c, yc - wh / 2 - 0.02, ww + 0.08, 0.04, 0.10, nIn + 0.05, M.white);
  }
  return n;
}

/* ── 家具积木 ───────────────────────────────────────────── */
function kidChair(g, M, K, x, y0, z, rot) {
  const c = K.kidChair;
  const g1 = new THREE.Group();
  g1.position.set(x, y0, z);
  g1.rotation.y = rot;
  onFloor(g1, M.chairKid, c.w, 0.05, c.d, 0, c.seat, 0);                        // 座面
  onFloor(g1, M.chairKid, c.w, c.h - c.seat, 0.04, 0, c.seat + 0.02, -c.d / 2 + 0.02); // 靠背
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      onFloor(g1, M.tableLeg, 0.035, c.seat, 0.035, sx * (c.w / 2 - 0.04), 0, sz * (c.d / 2 - 0.04));
    }
  }
  g.add(g1);
}

function adultChair(g, M, K, x, y0, z, rot) {
  const c = K.adultChair;
  const g1 = new THREE.Group();
  g1.position.set(x, y0, z);
  g1.rotation.y = rot;
  onFloor(g1, M.chairAdult, c.w, 0.07, c.d, 0, c.seat, 0);
  onFloor(g1, M.chairAdult, c.w, c.h - c.seat, 0.05, 0, c.seat + 0.04, -c.d / 2 + 0.025);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      onFloor(g1, M.metal, 0.04, c.seat, 0.04, sx * (c.w / 2 - 0.05), 0, sz * (c.d / 2 - 0.05));
    }
  }
  g.add(g1);
}

function table(g, M, K, x, y0, z, w, d, h, rotY = 0) {
  const g1 = new THREE.Group();
  g1.position.set(x, y0, z);
  g1.rotation.y = rotY;
  onFloor(g1, M.tableTop, w, K.kidTable.top, d, 0, h - K.kidTable.top, 0);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      onFloor(g1, M.tableLeg, 0.05, h - K.kidTable.top, 0.05,
        sx * (w / 2 - 0.09), 0, sz * (d / 2 - 0.09));
    }
  }
  g.add(g1);
  return g1;
}

function bed(g, M, K, x, y0, z, legH = 0) {
  const b = K.bed;
  const g1 = new THREE.Group();
  g1.position.set(x, y0 + legH, z);
  onFloor(g1, M.bedFrame, b.l, 0.18, b.w, 0, 0.10, 0);                 // 床架
  onFloor(g1, M.bedSheet, b.l - 0.06, 0.12, b.w - 0.06, 0, 0.28, 0);   // 床垫
  onFloor(g1, M.bedBlanket, b.l * 0.5, 0.05, b.w - 0.02, b.l * 0.22, 0.40, 0); // 被子
  onFloor(g1, M.white, 0.34, 0.10, b.w - 0.16, -b.l / 2 + 0.24, 0.40, 0);       // 枕头
  onFloor(g1, M.bedFrame, 0.06, 0.46, b.w, -b.l / 2 + 0.03, 0.12, 0);           // 床头板
  // 上层床：四角立柱落到地面（立到床框外侧，才不会扎穿下层床垫）
  if (legH > 0) {
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        onFloor(g1, M.bedFrame, 0.06, legH + 0.12, 0.06,
          sx * (b.l / 2 + 0.03), -legH, sz * (b.w / 2 + 0.03));
      }
    }
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      onFloor(g1, M.bedFrame, 0.06, 0.10, 0.06, sx * (b.l / 2 - 0.08), 0, sz * (b.w / 2 - 0.08));
    }
  }
  g.add(g1);
}

/** 贴墙摆一排柜/架/操作台：face 决定靠哪面墙，count 个数，居中 */
function alongWall(g, M, K, rect, face, count, y0, kind = 'cabinet') {
  const r = R(rect);
  const kit = kind === 'shelf' ? K.shelf : kind === 'plantShelf' ? K.plantShelf
    : kind === 'counter' ? K.counter : K.cabinet;
  const mat = kind === 'counter' ? M.counter : M.cabinet;
  const len = kind === 'counter' ? (face === 'north' || face === 'south' ? kit.d * 3.2 : kit.d * 3.2) : kit.w;
  const span = face === 'north' || face === 'south' ? W(r) : D(r);
  const n = Math.max(1, count);
  const step = span / n;
  const off = kit.d / 2 + 0.04;
  for (let i = 0; i < n; i++) {
    const u = (face === 'north' || face === 'south' ? r.x1 : r.z1) + step * (i + 0.5);
    if (face === 'north') onFloor(g, mat, len, kit.h, kit.d, u, y0, r.z1 + off);
    if (face === 'south') onFloor(g, mat, len, kit.h, kit.d, u, y0, r.z2 - off);
    if (face === 'west') onFloor(g, mat, kit.d, kit.h, len, r.x1 + off, y0, u);
    if (face === 'east') onFloor(g, mat, kit.d, kit.h, len, r.x2 - off, y0, u);
    // 柜门缝与拉手：一条深色横线足够读出「柜子」
    if (kind === 'cabinet' || kind === 'shelf') {
      const doorY = y0 + kit.h * 0.62;
      if (face === 'north') put(g, M.tableLeg, len - 0.16, 0.03, 0.02, u, doorY, r.z1 + off + kit.d / 2 - 0.01);
      if (face === 'south') put(g, M.tableLeg, len - 0.16, 0.03, 0.02, u, doorY, r.z2 - off - kit.d / 2 + 0.01);
      if (face === 'west') put(g, M.tableLeg, 0.02, 0.03, len - 0.16, r.x1 + off + kit.d / 2 - 0.01, doorY, u);
      if (face === 'east') put(g, M.tableLeg, 0.02, 0.03, len - 0.16, r.x2 - off - kit.d / 2 + 0.01, doorY, u);
    }
  }
}

/* ── 墙面定位：face 上的一点 → 世界坐标（span 是该面可用宽度） ── */
function wallSpot(r, face, inset) {
  if (face === 'north') return { x: (r.x1 + r.x2) / 2, z: r.z1 + inset, span: W(r), axis: 'x' };
  if (face === 'south') return { x: (r.x1 + r.x2) / 2, z: r.z2 - inset, span: W(r), axis: 'x' };
  if (face === 'west') return { x: r.x1 + inset, z: (r.z1 + r.z2) / 2, span: D(r), axis: 'z' };
  return { x: r.x2 - inset, z: (r.z1 + r.z2) / 2, span: D(r), axis: 'z' };
}
/** 贴墙的扁平件（黑板、挂画）：axis='x' 时宽沿 x，否则宽沿 z；along 是沿墙的偏移 */
function wallPlate(g, mat, face, r, inset, w, h, t, yc, y0, along = 0) {
  const s = wallSpot(r, face, inset);
  const ww = s.axis === 'x' ? w : t;
  const dd = s.axis === 'x' ? t : w;
  const px = s.axis === 'x' ? s.x + along : s.x;
  const pz = s.axis === 'x' ? s.z : s.z + along;
  put(g, mat, ww, h, dd, px, y0 + yc, pz);
}

/* ── 房间程序（program）────────────────────────────────────
   每个 builder 拿 (g, room, y0, ctx) 往 g 里堆家具。 */

/* ── 座位表与床位表（G6 摆家具 / G7 摆人，共用同一份算法）──────────
   只算坐标、不建几何：家具摆在哪，人就坐在哪 —— 两处若各写一套，迟早对不上。 */
export function classSeats(room, K, L) {
  const act = (room.parts || []).find((p) => p.type === 'activity');
  if (!act) return { tables: [], slots: [], rug: null, rect: null };
  const seats = room.seats || 25;
  const r = R(act.rect);
  const tw = K.kidTable.w, td = K.kidTable.d;
  const per = L.seatsPerTable;
  const n = Math.max(1, Math.ceil(seats / per));
  // 格子尺寸＝桌子＋两侧坐人的进深＋桌间通道。原来余量给到 1.0/0.7，活动室一窄就压格，
  // 压出来的两张桌子会近到 0.2 m —— 南北两排椅子直接坐进对方怀里（G7 人流校验抓到的）。
  const cellW = tw + L.tableGap + 0.7;
  const cellD = td + L.tableGap + 0.62;
  const availW = W(r) - 0.25;                   // 靠墙不留走道：走道在桌子之间
  const availD = D(r) - 0.25;
  // 先找「列数最多且塞得下」的排法（横排优先，像真教室）；都塞不下就压格
  let cols = 1, rows = n;
  for (let c = n; c >= 1; c--) {
    const rr = Math.ceil(n / c);
    if (c * cellW <= availW + 1e-6 && rr * cellD <= availD + 1e-6) { cols = c; rows = rr; break; }
  }
  const cw = Math.min(cellW, availW / cols);
  const cd = Math.min(cellD, availD / rows);
  const bx = (r.x1 + r.x2) / 2 - ((cols - 1) * cw) / 2;
  const bz = (r.z1 + r.z2) / 2 - ((rows - 1) * cd) / 2 + 0.2;
  const tables = [], slots = [];
  for (let i = 0; i < n; i++) {
    const cx = bx + (i % cols) * cw;
    const cz = bz + Math.floor(i / cols) * cd;
    tables.push({ x: cx, z: cz });
    for (const s of [-1, 0, 1]) {
      slots.push({ x: cx + s * (tw / 3), z: cz - td / 2 - L.chairGap, rot: Math.PI, tx: cx, tz: cz });
      slots.push({ x: cx + s * (tw / 3), z: cz + td / 2 + L.chairGap, rot: 0, tx: cx, tz: cz });
    }
  }
  const rw = Math.min(3.0, W(r) - 1.2), rd = Math.min(2.0, D(r) - 1.4);
  const rug = { w: rw, d: rd, x: (r.x1 + r.x2) / 2, z: r.z2 - rd / 2 - 0.4, t: K.carpet.t };
  return { tables, slots, rug, rect: r };
}

export function classBeds(room, K, L) {
  const nap = (room.parts || []).find((p) => p.type === 'nap');
  if (!nap) return { beds: [], rect: null };
  const beds = room.beds || room.seats || 25;
  const r = R(nap.rect);
  const b = K.bed;
  const tiers = Math.max(1, L.napTier || 1);
  const perTier = Math.ceil(beds / tiers);
  const gap = L.napGap;
  const cellW = b.l + gap, cellD = b.w + gap;
  const availW = W(r) - 0.2, availD = D(r) - 0.15;
  let cols = 1, rows = perTier;
  for (let c = perTier; c >= 1; c--) {
    const rr = Math.ceil(perTier / c);
    if (c * cellW <= availW + 1e-6 && rr * cellD <= availD + 1e-6) { cols = c; rows = rr; break; }
  }
  const cw = Math.min(cellW, availW / cols);
  const cd = Math.min(cellD, availD / rows);
  const bx = (r.x1 + r.x2) / 2 - ((cols - 1) * cw) / 2;
  const bz = (r.z1 + r.z2) / 2 - ((rows - 1) * cd) / 2;
  const out = [];
  for (let t = 0; t < tiers; t++) {
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        if (out.length >= beds) break;
        out.push({ x: bx + i * cw, z: bz + j * cd, tier: t, lift: t * (L.napTierH || 0) });
      }
    }
  }
  return { beds: out, rect: r };
}

function pgClassroom(g, room, y0, X) {
  const { M, K, L, SP } = X;
  const parts = room.parts || [];
  const partOf = (t) => parts.find((p) => p.type === t);
  const seats = room.seats || 25;

  // 活动区：课桌按班额分桌，每桌围 3 + 3 把椅子
  const act = partOf('activity');
  if (act) {
    const A = classSeats(room, K, L);
    const r = A.rect;
    for (const t of A.tables) table(g, M, K, t.x, y0, t.z, K.kidTable.w, K.kidTable.d, K.kidTable.h);
    // 椅子数严格等于班额：多余的座槽不摆椅子（25 人只用 25 把）
    for (const s of A.slots.slice(0, seats)) kidChair(g, M, K, s.x, y0, s.z, s.rot);
    // 活动区地毯与三只收纳筐：一块空地读作「集体活动的地方」
    put(g, M.carpet, A.rug.w, A.rug.t, A.rug.d, A.rug.x, y0 + A.rug.t / 2, A.rug.z);
    for (let i = 0; i < 3; i++) {
      onFloor(g, M.block[i], 0.36, 0.26, 0.36, A.rug.x + (i - 1) * 0.46, y0 + A.rug.t, A.rug.z);
    }
    // 黑板/一体机：挑一面没有窗的墙（教室的窗在南北两长边，黑板得让开）
    const ext = X.ext || [];
    const order = [L.boardFace || 'north', 'south', 'west', 'east'];
    const boardFace = order.find((f) => !ext.includes(f)) || 'west';
    const opp = { north: 'south', south: 'north', west: 'east', east: 'west' }[boardFace];
    const bd = K.board;
    const bw = Math.min(bd.w, (boardFace === 'north' || boardFace === 'south' ? W(r) : D(r)) - 1.6);
    wallPlate(g, M.board, boardFace, r, SP.wallInset + L.boardOff, bw, bd.h, bd.t, 1.05 + bd.h / 2, y0);
    wallPlate(g, M.frame, boardFace, r, SP.wallInset + L.boardOff - 0.02, bw + 0.1, 0.05, 0.09, 1.05 + bd.h + 0.05, y0);
    // 柜子贴黑板对面两角（中间留门），墙面上挂三幅作品
    alongWall(g, M, K, r, opp, 2, y0, 'cabinet');
    // 作品墙：三幅不同大小的画，沿墙面错开
    const artFace = boardFace === 'north' || boardFace === 'south' ? 'west' : 'north';
    for (let i = 0; i < 3; i++) {
      wallPlate(g, M.block[i], artFace, r, SP.wallInset + 0.02, 0.42, 0.34, 0.04,
        1.42 + (i % 2) * 0.30, y0, (i - 1) * 0.78);
    }
  }

  // 午睡区：25 ㎡ 要塞 25 张床，只能叠两层（napTier），下层朝东上层朝西错开
  const nap = partOf('nap');
  if (nap) {
    const B = classBeds(room, K, L);
    for (const it of B.beds) bed(g, M, K, it.x, y0, it.z, it.lift);
  }

  // 盥洗间：洗手台 + 隔间 + 小便斗
  const wc = partOf('wc');
  if (wc) wcKit(g, R(wc.rect), y0, X);
  // 储藏：两组柜 + 一组架
  const st = partOf('storage');
  if (st) {
    alongWall(g, M, K, st.rect, 'north', 2, y0, 'cabinet');
    alongWall(g, M, K, st.rect, 'east', 1, y0, 'shelf');
  }
  // 绘本角：地毯 + 矮架 + 坐垫
  const rd = partOf('reading');
  if (rd) readingCorner(g, R(rd.rect), y0, X);
}

function wcKit(g, r, y0, X) {
  const { M, K, L } = X;
  const n = L.wcBasins;
  const b = K.basin;
  // 洗手台贴北墙，台面带一排盆
  const span = Math.min(W(r) - 0.3, n * (b.w + 0.06));
  onFloor(g, M.white, span + 0.1, 0.08, b.d + 0.1, (r.x1 + r.x2) / 2, y0 + b.h, r.z1 + b.d / 2 + 0.06);
  for (const u of spread(n, (r.x1 + r.x2) / 2 - span / 2, (r.x1 + r.x2) / 2 + span / 2)) {
    onFloor(g, M.floorTile, b.w * 0.8, 0.12, b.d * 0.7, u, y0 + b.h + 0.02, r.z1 + b.d / 2 + 0.06);
    onFloor(g, M.cabinet, b.w * 0.9, b.h, b.d * 0.8, u, y0, r.z1 + b.d / 2 + 0.06);  // 台下柜
  }
  // 隔间：两樘，贴南墙
  const st = K.stall;
  for (let i = 0; i < L.wcStalls; i++) {
    const x = r.x1 + 0.55 + i * (st.w + 0.12);
    if (x + st.w > r.x2) break;
    onFloor(g, M.white, st.w, 1.35, 0.05, x + st.w / 2, y0, r.z2 - 0.05);        // 隔板
    onFloor(g, M.white, 0.05, 1.35, st.d, x - 0.02, y0, r.z2 - st.d / 2);
    onFloor(g, M.white, 0.05, 1.35, st.d, x + st.w + 0.02, y0, r.z2 - st.d / 2);
    onFloor(g, M.white, 0.34, 0.32, 0.44, x + st.w / 2, y0, r.z2 - st.d + 0.35);  // 小马桶
  }
}

function readingCorner(g, r, y0, X) {
  const { M, K } = X;
  alongWall(g, M, K, { x1: r.x1, x2: r.x2, z1: r.z1, z2: r.z1 + 0.4 }, 'north', 1, y0, 'shelf');
  put(g, M.carpet, Math.min(2.6, W(r) - 0.6), K.carpet.t, Math.min(2.2, D(r) - 0.8),
    (r.x1 + r.x2) / 2, y0 + K.carpet.t / 2, (r.z1 + r.z2) / 2 + 0.2);
  for (const u of [-0.6, 0, 0.6]) {
    put(g, M.leaf, K.cushion.dia, K.cushion.h, K.cushion.dia,
      (r.x1 + r.x2) / 2 + u, y0 + K.cushion.h / 2, (r.z1 + r.z2) / 2 + 0.4);
  }
}

/** 成人长桌＋围椅：seatN 把椅子均分两侧 */
function adultSet(g, M, K, rect, seatN, y0, tables) {
  const r = R(rect);
  const t = K.adultTable;
  const nT = Math.max(1, tables ?? Math.ceil(seatN / 6));
  const totalW = nT * t.w + (nT - 1) * 0.06;
  const cx = (r.x1 + r.x2) / 2, cz = (r.z1 + r.z2) / 2;
  for (let i = 0; i < nT; i++) {
    table(g, M, K, cx - totalW / 2 + t.w / 2 + i * (t.w + 0.06), y0, cz, t.w, t.d, t.h);
  }
  const perSide = Math.ceil(seatN / 2);
  const chairX = spread(perSide, cx - totalW / 2 + 0.35, cx + totalW / 2 - 0.35);
  for (const x of chairX) {
    adultChair(g, M, K, x, y0, cz - t.d / 2 - 0.32, Math.PI);
    adultChair(g, M, K, x, y0, cz + t.d / 2 + 0.32, 0);
  }
}

function pgMeeting(g, room, y0, X) {
  const { M, K, SP } = X;
  const r = R(room.rect);
  adultSet(g, M, K, { x1: r.x1 + 0.6, x2: r.x2 - 0.6, z1: r.z1 + 0.5, z2: r.z2 - 1.2 }, room.seats || 12, y0);
  // 投影幕贴北墙 + 两侧柜
  const bd = K.board;
  put(g, M.floorTile, Math.min(2.6, W(r) - 3), 1.5, 0.06, (r.x1 + r.x2) / 2, y0 + 1.55, r.z1 + SP.wallInset + 0.06);
  put(g, M.frame, Math.min(2.7, W(r) - 2.9), 0.05, 0.08, (r.x1 + r.x2) / 2, y0 + 2.32, r.z1 + SP.wallInset + 0.05);
  alongWall(g, M, K, { x1: r.x1, x2: r.x1 + 1.6, z1: r.z1, z2: r.z1 + 0.6 }, 'north', 1, y0, 'cabinet');
  alongWall(g, M, K, { x1: r.x2 - 1.6, x2: r.x2, z1: r.z1, z2: r.z1 + 0.6 }, 'north', 1, y0, 'cabinet');
  // 冰箱/水吧：靠南墙一角，读作「会议室」而不是「教室」
  onFloor(g, M.white, 0.62, 1.7, 0.62, r.x2 - 0.5, y0, r.z2 - 0.55);
}

function pgOffice(g, room, y0, X) {
  const { M, K, SP, L } = X;
  const r = R(room.rect);
  const d = K.desk;
  put(g, M.tableTop, d.w, 0.06, d.d, (r.x1 + r.x2) / 2, y0 + d.h, (r.z1 + r.z2) / 2 - 0.4);
  for (const sx of [-1, 1]) {
    onFloor(g, M.metal, 0.06, d.h - 0.06, 0.06, (r.x1 + r.x2) / 2 + sx * (d.w / 2 - 0.1), y0, (r.z1 + r.z2) / 2 - 0.4 + sx * 0.25);
  }
  adultChair(g, M, K, (r.x1 + r.x2) / 2, y0, (r.z1 + r.z2) / 2 - 1.1, 0);
  for (const i of [-1, 1]) {
    adultChair(g, M, K, (r.x1 + r.x2) / 2 + i * 0.9, y0, (r.z1 + r.z2) / 2 + 0.35, Math.PI);
  }
  alongWall(g, M, K, { x1: r.x1, x2: r.x2, z1: r.z1, z2: r.z1 + 0.5 }, 'north', 2, y0, 'cabinet');
  alongWall(g, M, K, { x1: r.x1, x2: r.x2, z1: r.z1, z2: r.z1 + 0.5 }, 'north', 1, y0, 'shelf');
}

function pgLibrary(g, room, y0, X) {
  const { M, K } = X;
  const r = R(room.rect);
  alongWall(g, M, K, { x1: r.x1, x2: r.x2, z1: r.z1, z2: r.z1 + 0.5 }, 'north', 3, y0, 'shelf');
  alongWall(g, M, K, { x1: r.x1, x2: r.x1 + 0.5, z1: r.z1, z2: r.z2 }, 'west', 2, y0, 'shelf');
  put(g, M.carpet, Math.min(3.4, W(r) - 1.2), K.carpet.t, Math.min(2.8, D(r) - 1.6),
    (r.x1 + r.x2) / 2, y0 + K.carpet.t / 2, (r.z1 + r.z2) / 2 + 0.3);
  for (const [dx, dz] of [[-1.1, 0.1], [0, 0.5], [1.1, 0.1], [0, -0.5]]) {
    put(g, M.leaf, K.cushion.dia, K.cushion.h, K.cushion.dia,
      (r.x1 + r.x2) / 2 + dx, y0 + K.cushion.h / 2, (r.z1 + r.z2) / 2 + 0.3 + dz);
  }
  alongWall(g, M, K, { x1: r.x2 - 0.5, x2: r.x2, z1: r.z1, z2: r.z2 }, 'east', 2, y0, 'shelf');
}

function pgSpecialty(g, room, y0, X) {
  // 通用专室：两张操作台 + 一侧柜架
  const { M, K } = X;
  const r = R(room.rect);
  const n = Math.max(1, Math.floor(W(r) / 2.6));
  for (let i = 0; i < n; i++) {
    const x = r.x1 + (W(r) / n) * (i + 0.5);
    onFloor(g, M.counter, 1.8, K.counter.h, K.counter.d, x, y0, (r.z1 + r.z2) / 2 + 0.2);
  }
  alongWall(g, M, K, { x1: r.x1, x2: r.x2, z1: r.z1, z2: r.z1 + 0.5 }, 'north', 2, y0, 'shelf');
}

function pgLab(g, room, y0, X) {
  const { M, K } = X;
  const r = R(room.rect);
  alongWall(g, M, K, { x1: r.x1, x2: r.x2, z1: r.z1, z2: r.z1 + 0.5 }, 'north', 3, y0, 'shelf');
  alongWall(g, M, K, { x1: r.x1, x2: r.x2, z1: r.z2 - 0.5, z2: r.z2 }, 'south', 1, y0, 'counter');
  for (const [dx, dz] of [[-1.2, 0.3], [1.2, 0.3]]) {
    table(g, M, K, (r.x1 + r.x2) / 2 + dx, y0, (r.z1 + r.z2) / 2 + dz, 1.4, 0.7, K.kidTable.h + 0.16);
    kidChair(g, M, K, (r.x1 + r.x2) / 2 + dx, y0, (r.z1 + r.z2) / 2 + dz + 0.66, 0);
    kidChair(g, M, K, (r.x1 + r.x2) / 2 + dx, y0, (r.z1 + r.z2) / 2 + dz - 0.66, Math.PI);
  }
}

function pgBlocks(g, room, y0, X) {
  const { M, K } = X;
  const r = R(room.rect);
  alongWall(g, M, K, { x1: r.x1, x2: r.x2, z1: r.z1, z2: r.z1 + 0.5 }, 'north', 3, y0, 'shelf');
  // 地毯上的积木堆：四色方块，读作建构区
  put(g, M.carpet, Math.min(3.2, W(r) - 1), K.carpet.t, Math.min(2.6, D(r) - 1.4),
    (r.x1 + r.x2) / 2, y0 + K.carpet.t / 2, (r.z1 + r.z2) / 2 + 0.3);
  const cx = (r.x1 + r.x2) / 2, cz = (r.z1 + r.z2) / 2 + 0.3;
  const spots = [[-0.7, -0.4], [0.1, -0.2], [0.8, 0.3], [-0.3, 0.5], [0.5, -0.7], [-0.9, 0.6]];
  spots.forEach(([dx, dz], i) => {
    const sz = 0.26 + (i % 3) * 0.06;
    onFloor(g, M.block[i % 4], sz, sz, sz, cx + dx, y0 + K.carpet.t, cz + dz, (i * 0.4) % 1.5);
  });
}

function pgArt(g, room, y0, X) {
  const { M, K } = X;
  const r = R(room.rect);
  const n = Math.max(1, Math.floor(W(r) / 2.6));
  for (let i = 0; i < n; i++) {
    const x = r.x1 + (W(r) / n) * (i + 0.5);
    table(g, M, K, x, y0, (r.z1 + r.z2) / 2, 1.9, 0.9, K.kidTable.h + 0.14);
    kidChair(g, M, K, x, y0, (r.z1 + r.z2) / 2 + 0.85, 0);
    kidChair(g, M, K, x, y0, (r.z1 + r.z2) / 2 - 0.85, Math.PI);
  }
  alongWall(g, M, K, { x1: r.x1, x2: r.x2, z1: r.z1, z2: r.z1 + 0.5 }, 'north', 2, y0, 'shelf');
  onFloor(g, M.white, 1.4, K.counter.h, K.counter.d, r.x2 - 0.9, y0, r.z2 - 0.5);   // 水槽台
}

function pgKitchen(g, room, y0, X) {
  const { M, K } = X;
  const r = R(room.rect);
  alongWall(g, M, K, { x1: r.x1, x2: r.x2, z1: r.z1, z2: r.z1 + 0.6 }, 'north', 2, y0, 'counter');
  alongWall(g, M, K, { x1: r.x1, x2: r.x1 + 0.6, z1: r.z1, z2: r.z2 }, 'west', 2, y0, 'counter');
  // 灶台：一高一矮两个方块 + 四眼
  onFloor(g, M.metal, 0.9, 0.88, 0.7, (r.x1 + r.x2) / 2, y0, (r.z1 + r.z2) / 2 + 0.4);
  for (const [dx, dz] of [[-0.2, -0.15], [0.2, -0.15], [-0.2, 0.15], [0.2, 0.15]]) {
    put(g, M.frame, 0.16, 0.03, 0.16, (r.x1 + r.x2) / 2 + dx, y0 + 0.9, (r.z1 + r.z2) / 2 + 0.4 + dz);
  }
  alongWall(g, M, K, { x1: r.x2 - 0.6, x2: r.x2, z1: r.z1, z2: r.z2 }, 'east', 2, y0, 'shelf');
}

function pgStore(g, room, y0, X) {
  const { M, K } = X;
  const r = R(room.rect);
  alongWall(g, M, K, { x1: r.x1, x2: r.x2, z1: r.z1, z2: r.z1 + 0.5 }, 'north', 2, y0, 'shelf');
  alongWall(g, M, K, { x1: r.x1, x2: r.x1 + 0.5, z1: r.z1, z2: r.z2 }, 'west', 1, y0, 'shelf');
  alongWall(g, M, K, { x1: r.x1, x2: r.x2, z1: r.z2 - 0.5, z2: r.z2 }, 'south', 1, y0, 'cabinet');
}

function pgClinic(g, room, y0, X) {
  const { M, K } = X;
  const r = R(room.rect);
  alongWall(g, M, K, { x1: r.x1, x2: r.x2, z1: r.z1, z2: r.z1 + 0.5 }, 'north', 2, y0, 'cabinet');
  // 观察床：比小床宽一号
  onFloor(g, M.bedFrame, 0.9, 0.5, 1.9, r.x1 + 1.2, y0, (r.z1 + r.z2) / 2);
  onFloor(g, M.bedSheet, 0.84, 0.12, 1.84, r.x1 + 1.2, y0 + 0.5, (r.z1 + r.z2) / 2);
  put(g, M.tableTop, K.desk.w * 0.8, 0.06, K.desk.d, r.x2 - 1.1, y0 + K.desk.h, r.z2 - 1.2);
  adultChair(g, M, K, r.x2 - 1.1, y0, r.z2 - 1.9, 0);
}

function pgPrint(g, room, y0, X) {
  const { M, K } = X;
  const r = R(room.rect);
  alongWall(g, M, K, { x1: r.x1, x2: r.x2, z1: r.z1, z2: r.z1 + 0.5 }, 'north', 2, y0, 'cabinet');
  put(g, M.tableTop, K.desk.w, 0.06, K.desk.d, (r.x1 + r.x2) / 2, y0 + K.desk.h, (r.z1 + r.z2) / 2 + 0.4);
  onFloor(g, M.frame, 0.7, 1.1, 0.7, (r.x1 + r.x2) / 2 + 1.4, y0, r.z2 - 0.9);   // 复印机
  adultChair(g, M, K, (r.x1 + r.x2) / 2, y0, (r.z1 + r.z2) / 2 - 0.5, 0);
}

function pgCanteen(g, room, y0, X) {
  const { M, K, L } = X;
  const r = R(room.rect);
  const t = K.adultTable;
  const perTable = 6;
  const n = Math.ceil((L.canteenSeats || 60) / perTable);
  const cellW = t.w + 0.9, cellD = t.d + 1.5;
  const cols = Math.max(1, Math.floor((W(r) - 1.4) / cellW));
  const rows = Math.ceil(n / cols);
  const bx = (r.x1 + r.x2) / 2 - ((Math.min(n, cols) - 1) * cellW) / 2;
  const bz = (r.z1 + r.z2) / 2 - ((rows - 1) * cellD) / 2;
  let k = 0;
  for (let j = 0; j < rows && k < n; j++) {
    for (let i = 0; i < cols && k < n; i++) {
      const cx = bx + i * cellW, cz = bz + j * cellD;
      table(g, M, K, cx, y0, cz, t.w, t.d, t.h);
      for (const x of spread(3, cx - t.w / 2 + 0.45, cx + t.w / 2 - 0.45)) {
        adultChair(g, M, K, x, y0, cz - t.d / 2 - 0.32, Math.PI);
        adultChair(g, M, K, x, y0, cz + t.d / 2 + 0.32, 0);
      }
      k++;
    }
  }
  alongWall(g, M, K, { x1: r.x1, x2: r.x1 + 0.6, z1: r.z1, z2: r.z2 }, 'west', 2, y0, 'counter');
}

function pgWcRoom(g, room, y0, X) {
  wcKit(g, R(room.rect), y0, X);
  alongside(g, R(room.rect), y0, X);
}

/** 公共厕所补一排小便斗（贴南墙） */
function alongside(g, r, y0, X) {
  const { M } = X;
  const n = Math.max(1, Math.floor(W(r) / 0.8));
  for (let i = 0; i < n; i++) {
    const x = r.x1 + (W(r) / n) * (i + 0.5);
    onFloor(g, M.white, 0.36, 0.62, 0.3, x, y0 + 0.3, r.z2 - 0.18);
  }
}

function pgCorridor(g, room, y0, X) {
  // 走廊：地面由楼板给；这里只摆「自然角」——窗边一溜花架，每 4 m 一组，2 组起步
  const { M } = X;
  const r = R(room.rect);
  if (room.id.includes('annex')) {
    alongWall(g, M, X.K, r, 'north', 2, y0, 'plantShelf');
    return;
  }
  const n = Math.max(2, Math.round(W(r) / 4));
  alongWall(g, M, X.K, r, 'south', n, y0, 'plantShelf');
  // 架面上摆盆与叶团：只摆空架子读不出「自然角」
  const step = W(r) / n;
  const off = X.K.plantShelf.d / 2 + 0.04;
  const topY = y0 + X.K.plantShelf.h;
  for (let i = 0; i < n; i++) {
    const u = r.x1 + step * (i + 0.5);
    const z = r.z2 - off;
    put(g, M.counter, 0.2, 0.16, 0.2, u - 0.34, topY + 0.08, z);
    for (const [dx, rr, dy] of [[-0.34, 0.15, 0.30], [-0.18, 0.12, 0.26], [-0.48, 0.11, 0.24]]) {
      const leaf = new THREE.Mesh(new THREE.SphereGeometry(rr, 10, 8), M.leaf);
      leaf.position.set(u + dx, topY + dy, z);
      leaf.scale.y = 1.3;
      leaf.castShadow = true;
      g.add(leaf);
    }
  }
}

function pgDeck(g, room, y0, X) {
  const { M } = X;
  const r = R(room.rect);
  // 人造草坪：比露台面高 15 mm，压住铺装
  put(g, M.turf, W(r) - 0.3, 0.03, D(r) - 0.3, (r.x1 + r.x2) / 2, y0 + 0.015, (r.z1 + r.z2) / 2);
  // 钻洞丘：三座草丘 + 一道钻洞（半环）
  const cx = (r.x1 + r.x2) / 2, cz = (r.z1 + r.z2) / 2;
  const mounds = [[-1.4, -1.6, 0.95], [0.5, -2.2, 0.8], [1.9, -0.6, 0.7], [-0.4, 1.5, 0.85]];
  for (const [dx, dz, rad] of mounds) {
    const geo = new THREE.SphereGeometry(rad, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2);
    const m = new THREE.Mesh(geo, M.turf);
    m.position.set(cx + dx, y0 + 0.02, cz + dz);
    m.scale.y = 0.78;
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
  }
  const tun = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.26, 8, 14, Math.PI), M.turf);
  tun.position.set(cx + 0.9, y0 + 0.02, cz + 1.3);
  tun.castShadow = true;
  tun.receiveShadow = true;
  g.add(tun);
}

function pgTower() { /* 楼梯塔内胆留空：梯段在 G7 人流时补 */ }

const PROGRAMS = {
  classroom: pgClassroom, meeting: pgMeeting, office: pgOffice, library: pgLibrary,
  specialty: pgSpecialty, lab: pgLab, blocks: pgBlocks, art: pgArt, kitchen: pgKitchen,
  store: pgStore, clinic: pgClinic, print: pgPrint, canteen: pgCanteen, wcRoom: pgWcRoom,
  corridor: pgCorridor, deck: pgDeck, tower: pgTower,
};
export const PROGRAM_IDS = Object.keys(PROGRAMS);

/* ── 房间程序查表 ───────────────────────────────────────── */
export function programOf(scene, room) {
  const P = scene.interior.programs;
  return P.byRoom?.[room.id] || P.byType?.[room.type] || 'tower';
}

/* ── 楼层标高 ───────────────────────────────────────────── */
export function floorInfo(scene, room) {
  const b = room.id.includes('.annex.') ? 'building.annex' : 'building.main';
  const bd = scene.buildings.find((x) => x.id === b);
  const fhArr = bd.floorHeight;
  const fh = Array.isArray(fhArr) ? fhArr[Math.min(room.floor - 1, fhArr.length - 1)] : fhArr;
  let y = 0;
  for (let i = 1; i < room.floor; i++) y += Array.isArray(fhArr) ? fhArr[Math.min(i - 1, fhArr.length - 1)] : fhArr;
  return { y0: +y.toFixed(4), h: fh };
}

/* ── 立面：内胆的窗必须和外观的窗**同一套规则** ────────────
   规则抄自 boxes.js 的 winRun 循环：长翼南立面（外廊内皮）、短翼东立面、
   长翼东端山墙，外加 1F/2F 小一班朝内院的南窗。位置对不上，从屋里就会
   看见外墙那扇「黑洞窗」贴在墙背面。 */
function exteriorFaces(scene, room) {
  const r = R(room.rect);
  const out = [];
  if (!room.id.includes('.main.')) return out;          // 分楼立面没有窗（G4 口径）
  if (room.type === 'circulation' || room.type === 'deck') return out;
  const main = scene.buildings.find((x) => x.id === 'building.main');
  const wings = Object.fromEntries(main.wings.map((w) => [w.id, R(w.rect)]));
  const L = wings['wing.long'], S = wings['wing.short'];
  const COR = main.corridor.width;
  const T = 1e-6;
  if (Math.abs(r.z2 - (L.z2 - COR)) < T) out.push({ face: 's', fixed: r.z2, from: r.x1, to: r.x2 });
  if (Math.abs(r.x2 - (S.x2 - COR)) < T && r.z1 > S.z1 + T) out.push({ face: 'e', fixed: r.x2, from: r.z1, to: r.z2 });
  if (Math.abs(r.x2 - L.x2) < T) out.push({ face: 'e', fixed: r.x2, from: r.z1, to: r.z2 });
  if (room.id === 'class.main.1F.xiaoyi' && (room.floor === 1 || room.floor === 2)) {
    out.push({ face: 's', fixed: r.z2, from: r.x1, to: r.x2 });
  }
  return out;
}

/* ── 主构建 ─────────────────────────────────────────────── */
export function buildInterior(scene) {
  const I = scene.interior;
  const K = I.kit, L = I.layout, SP = I.space;
  const M = mkMats(scene);
  const FW = scene.facade.window;

  const full = new THREE.Group();
  full.name = 'interior';
  full.visible = false;
  const outdoor = new THREE.Group();   // 露台这类露天房间：草坪与钻洞丘永远可见，不进内胆
  outdoor.name = 'interior-outdoor';

  const ctx = { M, K, L, SP };

  for (const room of scene.rooms) {
    if (room.type === 'deck') {
      const { y0 } = floorInfo(scene, room);
      const gD = new THREE.Group();
      PROGRAMS.deck(gD, room, y0, { ...ctx, ext: [] });
      outdoor.add(gD);
      continue;
    }
    const g = new THREE.Group();
    g.name = 'room:' + room.id;
    const { y0, h } = floorInfo(scene, room);
    addSlabs(g, room, y0, h, M, SP);
    const doors = (room.doors || []).map((d) => ({ face: d.face, width: d.width, at: d.at }));
    addWalls(g, room, y0, h, M, SP, K, doors);
    const exts = exteriorFaces(scene, room);
    for (const f of exts) {
      addWindowBand(g, f.face, f.fixed, f.from, f.to, y0, M, FW, SP);
    }
    const pg = PROGRAMS[programOf(scene, room)];
    if (pg) pg(g, room, y0, { ...ctx, ext: exts.map((f) => ({ n: 'north', s: 'south', e: 'east', w: 'west' }[f.face])) });
    full.add(g);
  }

  // 走廊自然角
  for (const nc of I.naturalCorners || []) {
    const room = scene.rooms.find((r) => r.id === nc.room);
    if (!room) continue;
    const { y0 } = floorInfo(scene, room);
    const pid = K.plantShelf;
    onFloor(full, M.cabinet, pid.w, pid.h, pid.d, nc.at[0], y0, nc.at[1]);
    for (const dx of [-0.42, 0, 0.42]) {
      const p = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), M.leaf);
      p.position.set(nc.at[0] + dx, y0 + pid.h + 0.12, nc.at[1]);
      p.castShadow = true;
      full.add(p);
    }
  }

  const merged = mergeByMaterial(full);
  merged.name = 'interior';
  merged.visible = false;
  const od = mergeByMaterial(outdoor);
  od.name = 'interior-outdoor';
  return { root: merged, outdoor: od };
}

/* ── 单间剖：一间房＝一个六面盒，cut 掉朝向相机的那面 ────── */
export function buildRoomBox(scene, roomId) {
  const I = scene.interior;
  const K = I.kit, L = I.layout, SP = I.space;
  const M = mkMats(scene);
  const FW = scene.facade.window;
  const room = scene.rooms.find((r) => r.id === roomId);
  if (!room) return null;
  const { y0, h } = floorInfo(scene, room);

  const body = new THREE.Group();
  const wallMeshes = {};
  addSlabs(body, room, y0, h, M, SP);
  const doors = (room.doors || []).map((d) => ({ face: d.face, width: d.width, at: d.at }));
  addWalls(body, room, y0, h, M, SP, K, doors, wallMeshes);
  const exts = exteriorFaces(scene, room);
  for (const f of exts) {
    addWindowBand(body, f.face, f.fixed, f.from, f.to, y0, M, FW, SP, wallMeshes);
  }
  const pg = PROGRAMS[programOf(scene, room)];
  if (pg) pg(body, room, y0, { M, K, L, SP, ext: exts.map((f) => ({ n: 'north', s: 'south', e: 'east', w: 'west' }[f.face])) });

  // 四面墙各自成组（要能单独藏掉朝向相机那面），其余合批成人一个 DrawCall
  const walls = {};
  for (const [face, list] of Object.entries(wallMeshes)) {
    const g = new THREE.Group();
    for (const m of list) { body.remove(m); g.add(m); }
    walls[face] = mergeByMaterial(g);
  }

  /* 天花单独摘出来：单间剖的机位在屋顶之上，天花不摘就是一整块灰板压住房间 */
  const ceilList = [];
  body.traverse((o) => { if (o.isMesh && o.userData.ceiling) ceilList.push(o); });
  const ceilG = new THREE.Group();
  for (const m of ceilList) { body.remove(m); ceilG.add(m); }

  const out = new THREE.Group();
  out.name = 'roombox:' + roomId;
  out.add(mergeByMaterial(body));
  for (const face of ['north', 'south', 'east', 'west']) {
    if (walls[face]) out.add(walls[face]);
  }
  out.userData.walls = walls;
  if (ceilList.length) out.userData.ceiling = mergeByMaterial(ceilG);
  if (out.userData.ceiling) out.add(out.userData.ceiling);
  out.userData.rect = R(room.rect);
  out.userData.y0 = y0;
  out.userData.h = h;
  return out;
}

/* ── 合批（与 boxes.js 同一套口径）──────────────────────── */
function mergeByMaterial(root) {
  root.updateMatrixWorld(true);
  const groups = new Map();
  root.traverse((o) => {
    if (!o.isMesh || !o.geometry) return;
    let g = o.geometry.clone().applyMatrix4(o.matrixWorld);
    if (g.index) g = g.toNonIndexed();
    for (const k of Object.keys(g.attributes)) {
      if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    }
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) {
      const n = g.attributes.position.count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    }
    const nocast = !!o.userData.nocast;
    const key = o.material.uuid + (nocast ? '|n' : '|c');
    if (!groups.has(key)) groups.set(key, { mat: o.material, geos: [], nocast });
    groups.get(key).geos.push(g);
  });
  const out = new THREE.Group();
  for (const { mat, geos, nocast } of groups.values()) {
    const g = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
    if (!g) continue;
    const m = new THREE.Mesh(g, mat);
    m.castShadow = !nocast;       // 楼板/天花不投影：投影了室内永远是一片黑
    m.receiveShadow = true;
    out.add(m);
  }
  return out;
}
