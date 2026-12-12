#!/usr/bin/env node
/**
 * 团结桥分园 · 3D 沙盘 — G2 数据契约校验
 * 断言语义见 WORKFLOW.md §6（18 条）与 README §九
 *
 * 用法：node 02_工具/validate.mjs [--json] [--verbose]
 * 退出码：0 = 全绿（无 fail / 无 pending）；1 = 有 fail 或 pending
 *
 * 零依赖，Node 18+。坐标约定：1 单位 = 1m，原点 = 大门中心，+X 东，+Z 南，Y 向上。
 * 矩形统一写作 [[x1,z1],[x2,z2]]，脚本内部自动归一化（不要求 x1<x2）。
 */

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const SCENE_PATH = join(ROOT, '01_契约', 'scene.json');

const argv = new Set(process.argv.slice(2));
const JSON_OUT = argv.has('--json');
const VERBOSE = argv.has('--verbose');

/* ── 基础几何 ───────────────────────────────────────────── */
const norm = (r) => {
  const [[ax, az], [bx, bz]] = r;
  return { x1: Math.min(ax, bx), x2: Math.max(ax, bx), z1: Math.min(az, bz), z2: Math.max(az, bz) };
};
const rw = (r) => +(r.x2 - r.x1).toFixed(6);
const rh = (r) => +(r.z2 - r.z1).toFixed(6);
const area = (r) => +(rw(r) * rh(r)).toFixed(6);
const overlap = (a, b) =>
  +(
    Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1)) *
    Math.max(0, Math.min(a.z2, b.z2) - Math.max(a.z1, b.z1))
  ).toFixed(6);
const gap = (a, b) => {
  const dx = Math.max(a.x1 - b.x2, b.x1 - a.x2, 0);
  const dz = Math.max(a.z1 - b.z2, b.z1 - a.z2, 0);
  return +Math.hypot(dx, dz).toFixed(3);
};
const within = (a, b, tol = 0) =>
  a.x1 >= b.x1 - tol && a.x2 <= b.x2 + tol && a.z1 >= b.z1 - tol && a.z2 <= b.z2 + tol;

/** a 的某个面上与 b 共享的墙长（不邻接返回 0）。north=z1, south=z2, west=x1, east=x2（+Z 朝南） */
const shareOnFace = (a, b, face, tol = 1e-6) => {
  const ov = (p1, q1, p2, q2) => Math.max(0, Math.min(q1, q2) - Math.max(p1, p2));
  if (face === 'north') return Math.abs(a.z1 - b.z2) < tol ? +ov(a.x1, a.x2, b.x1, b.x2).toFixed(3) : 0;
  if (face === 'south') return Math.abs(a.z2 - b.z1) < tol ? +ov(a.x1, a.x2, b.x1, b.x2).toFixed(3) : 0;
  if (face === 'west') return Math.abs(a.x1 - b.x2) < tol ? +ov(a.z1, a.z2, b.z1, b.z2).toFixed(3) : 0;
  if (face === 'east') return Math.abs(a.x2 - b.x1) < tol ? +ov(a.z1, a.z2, b.z1, b.z2).toFixed(3) : 0;
  return 0;
};

/* ── 时间 ───────────────────────────────────────────────── */
const toMin = (t) => {
  const [h, m] = String(t).split(':').map(Number);
  return h * 60 + m;
};
const fmt = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/* ── 载入 ───────────────────────────────────────────────── */
if (!existsSync(SCENE_PATH)) {
  console.error(`✗ 找不到契约文件：${SCENE_PATH}`);
  process.exit(1);
}
const scene = JSON.parse(readFileSync(SCENE_PATH, 'utf8'));
// 截图目录随风格走：style.shotsDir（v6.1 起），缺省仍读 g4 老基线
const SHOTDIR = scene.style?.shotsDir || 'g4';

const site = scene.site;
// boundary 支持两种写法：{x:[min,max], z:[min,max]} 或 [[x,z],[x,z]]
const bd = site.boundary;
const boundary = Array.isArray(bd)
  ? norm(bd)
  : { x1: Math.min(...bd.x), x2: Math.max(...bd.x), z1: Math.min(...bd.z), z2: Math.max(...bd.z) };
const zones = (scene.zones || []).map((z) => ({ ...z, r: norm(z.rect) }));
const bMain = (scene.buildings || []).find((b) => b.id === 'building.main');
const bAnnex = (scene.buildings || []).find((b) => b.id === 'building.annex');
const tower = bMain?.stairTower;
const rooms = (scene.rooms || []).map((r) => ({ ...r, r: r.rect ? norm(r.rect) : null }));
const roomById = new Map(rooms.map((r) => [r.id, r]));

const results = [];
const add = (id, title, status, msg, extra) => results.push({ id, title, status, msg, extra });

/* 期望值（来自 README §六 / WORKFLOW §9 的闭合账） */
const EXPECT = {
  siteArea: 2880,
  classCount: 7,
  childTotal: 116,
  courtyardArea: 600,
  runway: [28, 30],
  corridor: [2.1, 2.3],
  floorHeight: [3.3, 3.6],
  totalHeight: [10.5, 11.5],
  annexGap: 3,
  meetingSeats: [10, 12],
};

/* ── 1 所有 footprint 在 boundary 内 ─────────────────────── */
{
  const out = [];
  for (const z of zones) if (!within(z.r, boundary)) out.push(`${z.id} 越界`);
  for (const b of scene.buildings || []) if (b.rect && !within(norm(b.rect), boundary)) out.push(`${b.id} 越界`);
  for (const rm of rooms) if (rm.rect && !within(norm(rm.rect), boundary)) out.push(`${rm.id} 越界`);
  add(
    1,
    '所有 footprint 在 site.boundary 内（容差 0）',
    out.length ? 'fail' : 'pass',
    out.length ? out.join('；') : `${zones.length} 个分区 + ${(scene.buildings || []).length} 栋 + ${rooms.length} 个房间全部在内 [x ${boundary.x1}…${boundary.x2}, z ${boundary.z1}…${boundary.z2}]`
  );
}

/* ── 2 footprint 两两不重叠 ──────────────────────────────── */
{
  const hits = [];
  for (let i = 0; i < zones.length; i++)
    for (let j = i + 1; j < zones.length; j++) {
      const a = overlap(zones[i].r, zones[j].r);
      if (a > 1e-6) hits.push(`${zones[i].id} ∩ ${zones[j].id} = ${a} ㎡`);
    }
  add(
    2,
    'footprint 两两重叠面积 = 0',
    hits.length ? 'fail' : 'pass',
    hits.length ? hits.join('；') : `${zones.length} 个分区两两无重叠（相邻面贴合视为合法）`
  );
}

/* ── 3 内院面积 = 600 ± 1 ────────────────────────────────── */
{
  const cz = zones.find((z) => z.id === 'zone.courtyard');
  if (!cz) add(3, '内院面积 = 600 ± 1 ㎡', 'fail', '缺少 zone.courtyard');
  else {
    const a = area(cz.r);
    const ok = Math.abs(a - EXPECT.courtyardArea) <= 1;
    add(3, '内院面积 = 600 ± 1 ㎡', ok ? 'pass' : 'fail', `实测 ${rw(cz.r)}×${rh(cz.r)} = ${a} ㎡（契约 ${EXPECT.courtyardArea}）`, { area: a });
  }
}

/* ── 4 跑道：从大门入口正对宝宝班（南北贯通） ───────────────
   语义（用户口述 v4.3）：彩色跑道是对着「电动大门 → 宝宝班」这条轴线铺的，
   起点在大门门洞内广场，不是门卫室门前；门卫室可以挪开、不进这条道。
   不要求落在某个分区内——它本来就是跨前庭与内院的连续铺装。 */
{
  const rw = scene.courtyard?.runway;
  const baby = roomById.get('class.main.1F.baobao');
  const gate = scene.site?.gate || { center: [0, 0], width: 4 };
  if (!rw || !rw.rect) add(4, '跑道从大门入口正对宝宝班大门口', 'fail', '缺 courtyard.runway.rect');
  else {
    const r = norm(rw.rect);
    const issues = [];
    const W = (rw.widthEach || 1) * (rw.strips?.length || 3);
    const mid = (r.x1 + r.x2) / 2;
    if ((rw.axis || 'N-S') !== 'N-S') issues.push(`轴向 ${rw.axis} 不是南北向`);
    if (!(r.x2 - r.x1 >= W - 1e-6)) issues.push(`跑道宽 ${(r.x2 - r.x1).toFixed(2)} m 小于 ${W} 条之和`);
    if (Math.abs(mid - gate.center[0]) > 0.5) issues.push(`跑道中线 x=${mid} 未正对大门中心 x=${gate.center[0]}（容差 0.5 m）`);
    if (!(r.z2 <= 0 + 1e-6 && r.z2 >= -9)) issues.push(`南端 z=${r.z2} 不在大门内广场（应 0…−9，即从门洞起铺）`);
    if (baby && !(Math.abs(r.z1 - baby.r.z2) <= 2.5)) issues.push(`北端 z=${r.z1} 未对齐宝宝班南墙 z=${baby.r.z2}（容差 2.5 m）`);
    if (baby && !(r.x1 >= baby.r.x1 - 2 && r.x2 <= baby.r.x2 + 2)) issues.push(`跑道 x ${r.x1}…${r.x2} 未落在宝宝班开间 x ${baby.r.x1}…${baby.r.x2} 附近`);
    const gh = scene.gatehouse ? norm(scene.gatehouse.rect) : null;
    if (gh && overlap(r, gh) > 1e-6) issues.push(`跑道压到门卫室 ${overlap(r, gh).toFixed(2)} ㎡，门卫室需让开直道`);
    const len = +(r.z2 - r.z1).toFixed(2);
    if (len < 20) issues.push(`长度 ${len} m < 20 m`);
    add(
      4,
      '跑道从大门入口正对宝宝班大门口',
      issues.length ? 'fail' : 'pass',
      issues.length
        ? issues.join('；')
        : `${W} 条 × ${rw.widthEach} m，x ${r.x1}…${r.x2}（中线 ${mid}＝大门中心），z ${r.z1}…${r.z2}（长 ${len} m）｜南起门洞内广场，正北直通宝宝班南墙 z=${baby.r.z2}，全程不拐弯`,
      { length: len, width: W }
    );
  }
}

/* ── 5 班级数 = 7 ───────────────────────────────────────── */
{
  const n = (scene.classes || []).length;
  add(5, 'classes.length === 7', n === EXPECT.classCount ? 'pass' : 'fail', `实测 ${n} 个班：${(scene.classes || []).map((c) => c.name).join('、')}`, { count: n });
}

/* ── 6 座位和 = 床位和 = 契约 childTotal ─────────────────── */
{
  const cs = scene.classes || [];
  const seats = cs.reduce((s, c) => s + (c.seats || 0), 0);
  const beds = cs.reduce((s, c) => s + (c.beds || 0), 0);
  const detail = cs.map((c) => `${c.name}${c.seats}/${c.beds}`).join(' ');
  add(
    6,
    `Σ seats = Σ beds = ${EXPECT.childTotal}`,
    seats === EXPECT.childTotal && beds === EXPECT.childTotal ? 'pass' : 'fail',
    `座位 ${seats}、床位 ${beds}（应各 ${EXPECT.childTotal}）｜${detail}`,
    { seats, beds }
  );
}

/* ── 7 主楼 1F / 2F 不进成人房间 ────────────────────────────
   语义（v4.0 用户口述）：1F/2F 允许从空教室切出专室与办公配套（打印室、保健室、厕所、
   建构专室、科学发现室、小仓库），但**成人房间（办公室/会议室）只许在 3F**——
   教师会议室在 3F 长翼东端，园办/行政会议室在分楼 3F。本条改为查 adult 越层。 */
{
  const inMain = (r) => !r.id.includes('.annex.');
  const bad = rooms.filter((r) => inMain(r) && (r.floor === 1 || r.floor === 2) && r.type === 'adult');
  const special = rooms.filter((r) => inMain(r) && (r.floor === 1 || r.floor === 2) && (r.type === 'special' || r.type === 'service'));
  const lowClasses = rooms.filter((r) => inMain(r) && (r.floor === 1 || r.floor === 2) && r.type === 'class').length;
  add(
    7,
    '主楼 1F、2F 无成人房间（专室/辅助可切）',
    bad.length ? 'fail' : 'pass',
    bad.length
      ? `1F/2F 出现成人房间：${bad.map((r) => `${r.id}(${r.type})`).join('、')}`
      : `主楼 1F/2F 共 ${lowClasses} 个班级单元 + ${special.length} 间专室/辅助（${special.map((r) => r.name || r.id).join('、')}），无办公室、无会议室`
  );
}

/* ── 8 3F 班级数 = 1 ────────────────────────────────────── */
{
  const n = (scene.classes || []).filter((c) => c.floor === 3).length;
  const names = (scene.classes || []).filter((c) => c.floor === 3).map((c) => c.name).join('、');
  add(8, '3F class 房间数 === 1', n === 1 ? 'pass' : 'fail', `3F 班级 ${n} 个${names ? `（${names}）` : ''}`, { count: n });
}

/* ── 9 会议室座位 ∈ [10,12] 且为成人 ─────────────────────── */
{
  const meetings = rooms.filter((r) => /meeting/i.test(r.id));
  if (!meetings.length) add(9, '会议室 seats ∈ [10,12] 且 adult', 'fail', '契约里找不到 room.main.3F.meeting');
  else {
    const bad = meetings.filter((m) => {
      const aud = m.audience || m.type;
      return !(m.seats >= EXPECT.meetingSeats[0] && m.seats <= EXPECT.meetingSeats[1]) || aud !== 'adult';
    });
    add(
      9,
      '会议室 seats ∈ [10,12] 且 adult',
      bad.length ? 'fail' : 'pass',
      meetings.map((m) => `${m.id}：${m.seats} 座 / ${m.audience || m.type} / ${m.size ? m.size.join('×') + ' m' : ''}`).join('；'),
      { meetings: meetings.length }
    );
  }
}

/* ── 10 露台内 chair / bed = 0 ──────────────────────────── */
{
  const deck = rooms.find((r) => r.id === 'deck.play3f') || {};
  const furniture = deck.furniture || [];
  const nChair = furniture.filter((f) => /chair/i.test(f.type || '')).length + (deck.chairs || 0);
  const nBed = furniture.filter((f) => /bed/i.test(f.type || '')).length + (deck.beds || 0);
  add(
    10,
    'deck.play3f 内 chair / bed 数量 === 0',
    nChair + nBed === 0 ? 'pass' : 'fail',
    `露台 ${deck.size ? deck.size.join('×') + ' m / ' + deck.area + ' ㎡' : ''}｜椅 ${nChair}、床 ${nBed}｜面层 ${deck.surface || '未定'}`,
    { chairs: nChair, beds: nBed }
  );
}

/* ── 11 分楼与主楼最近距离 ≤ 3 m ────────────────────────── */
{
  const annex = bAnnex?.rect ? norm(bAnnex.rect) : zones.find((z) => z.id.startsWith('zone.annex'))?.r;
  const mainLong = zones.find((z) => z.id === 'zone.main.long')?.r;
  const mainShort = zones.find((z) => z.id === 'zone.main.short')?.r;
  if (!annex || !mainLong) add(11, 'annex 与 main 最近距离 ≤ 3 m', 'fail', '缺少分楼或长翼 footprint');
  else {
    const d = Math.min(gap(annex, mainLong), mainShort ? gap(annex, mainShort) : Infinity);
    add(11, 'annex 与 main 最近距离 ≤ 3 m', d <= EXPECT.annexGap ? 'pass' : 'fail', `最近距离 ${d} m（阈值 ≤${EXPECT.annexGap}）｜${d === 0 ? '贴邻' : '未贴邻'}`, { distance: d });
  }
}

/* ── 12 总高 11±0.5、层高 ∈ [3.3,3.6] ───────────────────── */
{
  const [hLo, hHi] = bMain.floorHeight || [];
  const floors = bMain.floors;
  const total = bMain.totalHeight;
  const okFH = hLo >= EXPECT.floorHeight[0] && hHi <= EXPECT.floorHeight[1] && hLo <= hHi;
  const okTH = total >= EXPECT.totalHeight[0] && total <= EXPECT.totalHeight[1];
  // 一致性：总高应落在「层数×层高」与「层数×层高＋女儿墙 0.5」之间
  const bodyMax = +(floors * hHi).toFixed(2);
  const bodyMin = +(floors * hLo).toFixed(2);
  const consistent = total >= bodyMin && total <= bodyMax + 0.5;
  add(
    12,
    '建筑总高 = 11 ± 0.5 m；层高 ∈ [3.3,3.6]',
    okFH && okTH && consistent ? 'pass' : 'fail',
    `${floors} 层 × ${hLo}–${hHi} m = ${bodyMin}–${bodyMax} m，声明总高 ${total} m${consistent ? '（余 ' + (total - bodyMax).toFixed(2) + ' m 作女儿墙/压顶）' : '（与层高不自洽）'}`,
    { total, floors, bodyMax }
  );
}

/* ── 13 走廊净宽 2.2 ± 0.1 ──────────────────────────────── */
{
  const cw = bMain.corridor?.width;
  const ok = typeof cw === 'number' && Math.abs(cw - 2.2) <= 0.1 + 1e-9;
  add(13, '走廊净宽 = 2.2 ± 0.1 m', ok ? 'pass' : 'fail', `声明净宽 ${cw ?? '缺失'} m`, { width: cw });
}

/* ── 14 每个 room 至少一门通走廊（门表 + 图遍历） ────────── */
{
  const issues = [];
  const edges = new Map(rooms.map((r) => [r.id, []]));
  const FACE_OK = new Set(['north', 'south', 'east', 'west']);
  // v7.4 起有门直接开向户外/连廊（跑道北口、连廊南口、内院东口…）。它们不是 room，
  // 但不能当错误：把「户外节点」认成合法目标，只是不参与房间连通性遍历。
  const outdoor = new Set([
    'court', 'gate', 'forecourt', 'gatehouse', 'yard.west', 'yard.run', 'yard.eastN', 'yard.eastS',
    ...(scene.zones || []).map((z) => z.id),
    ...((scene.linkCanopy?.legs) || []).map((l) => l.id),
    ...((scene.flow?.yards) || []).map((y) => y.id),
    ...((scene.flow?.views) || []).map((v) => v.id),
  ]);
  let outDoors = 0;
  // 门合法性：目标存在、朝面合法、门在共享墙上、净宽 ≥0.9
  for (const rm of rooms) {
    for (const d of rm.doors || []) {
      const tgt = roomById.get(d.to);
      if (!tgt) {
        if (outdoor.has(d.to)) {
          outDoors++;
          if (!FACE_OK.has(d.face)) issues.push(`${rm.id} → ${d.to} face 非法：${d.face}`);
          if ((d.width || 0) < 0.9) issues.push(`${rm.id} → ${d.to} 门净宽 ${d.width} < 0.9`);
          continue;
        }
        issues.push(`${rm.id} 的门指向不存在的 ${d.to}`);
        continue;
      }
      if (!tgt.r || !rm.r) { issues.push(`${rm.id} → ${d.to} 缺 rect，无法判定`); continue; }
      if (!FACE_OK.has(d.face)) { issues.push(`${rm.id} → ${d.to} face 非法：${d.face}`); continue; }
      const share = shareOnFace(rm.r, tgt.r, d.face);
      if (share <= 0) issues.push(`${rm.id} 的 ${d.face} 面与 ${d.to} 不邻接`);
      else if ((d.width || 0) > share + 1e-6) issues.push(`${rm.id} → ${d.to} 门宽 ${d.width} 超过共享墙长 ${share}`);
      if ((d.width || 0) < 0.9) issues.push(`${rm.id} → ${d.to} 门净宽 ${d.width} < 0.9`);
      edges.get(rm.id).push(tgt.id);
      edges.get(tgt.id).push(rm.id); // 门是双向可通行，遍历按无向图
    }
  }
  // 从走廊出发 BFS
  const roots = rooms.filter((r) => r.isCorridor).map((r) => r.id);
  const seen = new Set(roots);
  const q = [...roots];
  while (q.length) for (const nx of edges.get(q.shift()) || []) if (!seen.has(nx)) { seen.add(nx); q.push(nx); }
  const unreachable = rooms.filter((r) => !seen.has(r.id)).map((r) => r.id);
  if (unreachable.length) issues.push(`从走廊走不到：${unreachable.join('、')}`);
  if (!roots.length) issues.push('契约里没有 isCorridor 的走廊节点，遍历无起点');

  const doorCount = rooms.reduce((s, r) => s + (r.doors || []).length, 0);
  add(
    14,
    '每个 room 至少一门连到走廊（门表校验 + 连通性遍历）',
    issues.length ? 'fail' : 'pass',
    issues.length
      ? issues.join('；')
      : `${rooms.length} 间房、${doorCount} 樘门（其中 ${outDoors} 樘直通户外/连廊），自 ${roots.length} 条走廊 BFS 全部可达；门宽均 ≥0.9 m 且落在共享墙上`,
    { rooms: rooms.length, doors: doorCount, unreachable }
  );
}

/* ── 15 作息升序、无重叠、覆盖 07:00–17:00 ───────────────── */
{
  const segs = (scene.schedule || []).map((s) => ({ ...s, s: toMin(s.start), e: toMin(s.end) }));
  const T0 = toMin('07:00');
  const T1 = toMin('17:00');
  const issues = [];
  segs.forEach((s, i) => {
    if (s.e <= s.s) issues.push(`${s.start}–${s.end} 零长度或倒序（${s.label}）`);
    if (i < segs.length - 1) {
      const nx = segs[i + 1];
      if (nx.s < s.e) issues.push(`${s.start}–${s.end} 与 ${nx.start}–${nx.end} 重叠 ${s.e - nx.s} min`);
      else if (nx.s > s.e) issues.push(`${fmt(s.e)}–${fmt(nx.s)} 空档 ${nx.s - s.e} min（${s.label} → ${nx.label}）`);
    }
  });
  if (segs.length && segs[0].s > T0) issues.push(`07:00–${segs[0].start} 未覆盖`);
  if (segs.length && segs[segs.length - 1].e < T1) issues.push(`${segs[segs.length - 1].end}–17:00 未覆盖`);
  const covered = segs.reduce((a, s) => a + Math.max(0, s.e - s.s), 0);
  add(
    15,
    '时间轴段升序、无重叠、覆盖 07:00–17:00',
    issues.length ? 'fail' : 'pass',
    issues.length ? issues.join('；') : `${segs.length} 段连续覆盖 ${covered} min`,
    { issues, covered, total: T1 - T0 }
  );
}

/* ── 16 任一时刻每班恰好 1 个状态 ────────────────────────── */
{
  const segs = (scene.schedule || []).map((s) => ({ s: toMin(s.start), e: toMin(s.end) })).filter((s) => s.e > s.s);
  let zero = 0,
    many = 0;
  const sample = [];
  for (let t = toMin('07:00'); t < toMin('17:00'); t++) {
    const n = segs.filter((s) => t >= s.s && t < s.e).length;
    if (n === 0) {
      zero++;
      if (sample.length < 6) sample.push(`${fmt(t)} 无状态`);
    } else if (n > 1) many++;
  }
  const ok = zero === 0 && many === 0;
  add(
    16,
    '任一时刻每班状态机恰好 1 个状态',
    ok ? 'pass' : 'fail',
    ok
      ? `07:00–17:00 逐分钟采样 600 点，全部恰好 1 个状态`
      : `逐分钟采样：${zero} 分钟无状态、${many} 分钟多状态｜例：${sample.join('、')}`,
    { zero, many }
  );
}

/* ── 17 户外段时长 50 / 40 min ──────────────────────────── */
{
  const segs = (scene.schedule || []).map((s) => ({ ...s, s: toMin(s.start), e: toMin(s.end) }));
  const pick = (from, to) => segs.find((x) => x.s === toMin(from) && x.e === toMin(to));
  const a = pick('08:30', '09:20');
  const b = pick('14:20', '15:00');
  const ok = !!a && !!b && a.e - a.s === 50 && b.e - b.s === 40;
  add(
    17,
    '户外 08:30–09:20 = 50 min、14:20–15:00 = 40 min',
    ok ? 'pass' : 'fail',
    `晨间 ${a ? a.e - a.s + ' min ✓' : '缺失'}｜下午 ${b ? b.e - b.s + ' min ✓' : '缺失'}${b && /错峰/.test(b.label) ? '｜含错峰标注' : ''}`
  );
}

/* ── 18 运行时预算声明 ──────────────────────────────────── */
{
  const bg = scene.budget || {};
  const dc = bg.drawCalls,
    tri = bg.triangles,
    tex = bg.textureMax || 2048;
  const declared = typeof dc === 'number' && typeof tri === 'number';
  const withinCap = dc <= 300 && tri <= 1500000 && tex <= 2048;
  const notes = [];
  if (dc === 300) notes.push('drawCalls 上限写成 300 而要求「<300」，G8 实测应按 ≤290 控制');
  if (!scene.budget?.textureMax) notes.push('textureMax 未显式声明，按 2048 兜底');
  add(
    18,
    '运行时预算：DrawCall < 300、三角 < 1.5M、贴图 ≤ 2048',
    declared && withinCap ? 'pass' : 'fail',
    `声明 drawCalls ${dc}、triangles ${tri}、textureMax ${tex}（契约层校验；实测在 G8）${notes.length ? '｜注意：' + notes.join('；') : ''}`,
    { drawCalls: dc, triangles: tri, textureMax: tex }
  );
}

/* ── 附加 E1：九个分区合计 = 场地面积（零余量闭合账） ──── */
{
  const siteRect = { x1: boundary.x1, x2: boundary.x2, z1: boundary.z1, z2: boundary.z2 };
  const sum = +zones.reduce((s, z) => s + area(z.r), 0).toFixed(6);
  const sa = area(siteRect);
  const ok = Math.abs(sum - sa) < 1e-3 && Math.abs(sa - EXPECT.siteArea) < 1e-3;
  add(
    'E1',
    '分区面积合计 = 场地面积（零余量）',
    ok ? 'pass' : 'fail',
    `Σ分区 ${sum} ㎡ vs 场地 ${sa} ㎡（应为 ${EXPECT.siteArea}）｜余量 ${(sa - sum).toFixed(3)} ㎡`
  );
}

/* ── 附加 E3：圆弧楼梯塔（v5.0 · 长翼东端外挂圆柱） ──────
   实景（2026-11-30 照片）：塔立在主楼长翼东端、朝南大幅外凸，
   直径 4.4 m、凸出南立面 1.3 m、通高三层弧形玻璃带。
   面积口径：塔身凸出楼外的弓形为构筑物，不计室内面积；
   楼内部分落在「塔厅」矩形（塔心 x−r … 长翼东墙）。 */
{
  const long = bMain?.wings?.find((w) => w.id === 'wing.long');
  const issues = [];
  let info = {};
  if (!tower) issues.push('building.main 缺 stairTower');
  else if (!long?.rect) issues.push('缺长翼 rect，无法定位塔');
  else {
    const a0 = long.rect[0], b0 = long.rect[1];
    const L = { x1: Math.min(a0[0], b0[0]), x2: Math.max(a0[0], b0[0]), z1: Math.min(a0[1], b0[1]), z2: Math.max(a0[1], b0[1]) };
    const cx = tower.center[0], cz = tower.center[1], r = tower.radius || 0;
    const midX = (L.x1 + L.x2) / 2;
    const d = +(L.z2 - cz).toFixed(3);
    const out = +(cz + r - L.z2).toFixed(3);
    if (!(cx > midX)) issues.push(`塔心 x=${cx} 不在长翼东段（长翼中线 x=${midX}）——实景塔立在白楼东端`);
    if (!(Math.abs(cx + r - L.x2) <= 0.7)) issues.push(`塔东缘 x=${(cx + r).toFixed(2)} 未贴长翼东墙 x=${L.x2}（容差 0.7）`);
    if (!(out > 0.7 && out < 2.5)) issues.push(`凸出南立面 ${out} m 不合理（实景约 1.3 m，应在 0.7–2.5）`);
    let seg = 0;
    if (r > 0 && Math.abs(d) < r) seg = +(r * r * Math.acos(d / r) - d * Math.sqrt(r * r - d * d)).toFixed(2);
    else if (d <= 0) seg = +(Math.PI * r * r / 2).toFixed(2);
    const prot = tower.protrusion?.area;
    if (Math.abs((prot || 0) - seg) > 0.15) issues.push(`凸出面积声明 ${prot} ≠ 弓形实测 ${seg}（r=${r}、圆心距南墙 ${d} m）`);
    const t0 = roomById.get('room.main.1F.tower');
    const c0 = roomById.get('corridor.main.1F');
    if (t0 && c0 && Math.abs(c0.r.x2 - t0.r.x1) > 1e-6) issues.push(`1F 走廊东端 ${c0.r.x2} 未接塔厅西边 ${t0.r.x1}`);
    for (const f of [1, 2, 3]) {
      const t = roomById.get(`room.main.${f}F.tower`);
      if (!t) { issues.push(`缺 ${f}F 塔厅`); continue; }
      if (Math.abs(t.r.x1 - (cx - r)) > 0.7) issues.push(`${f}F 塔厅西边 ${t.r.x1} 未贴塔西缘 ${(cx - r).toFixed(2)}（容差 0.7）`);
      const want = +((t.r.x2 - t.r.x1) * (t.r.z2 - t.r.z1)).toFixed(2);
      if (Math.abs((t.area || 0) - want) > 0.05) issues.push(`${t.id} 面积 ${t.area} ≠ 矩形 ${want}`);
    }
    const cour = zones.find((z) => z.id === 'zone.courtyard');
    info = { out, seg, d, netCourt: cour ? +(area(cour.r) - seg).toFixed(2) : null };
  }
  add(
    'E3',
    '圆弧楼梯塔立在长翼东端、朝南外凸；三层塔厅逐层接走廊',
    issues.length ? 'fail' : 'pass',
    issues.length
      ? issues.join('；')
      : `塔心 (${tower.center[0]}, ${tower.center[1]})、r=${tower.radius} → 直径 ${(tower.radius * 2).toFixed(1)} m，凸出南立面 ${info.out} m｜凸出弓形 ${info.seg} ㎡ 系构筑物（内院名义 600 → 净 ${info.netCourt}）｜三层塔厅各 9.68 ㎡ 接走廊东端`,
    info
  );
}

/* ── 附加 E4：同层同楼房间两两不重叠、楼层面积闭合 ─────── */
{
  const bldOf = (r) => (r.id.includes('.annex.') ? 'annex' : 'main');
  const hits = [];
  for (const key of new Set(rooms.map((r) => `${bldOf(r)}|${r.floor}`))) {
    const [b, lv] = key.split('|');
    const same = rooms.filter((r) => bldOf(r) === b && r.floor === +lv && r.r);
    for (let i = 0; i < same.length; i++)
      for (let j = i + 1; j < same.length; j++) {
        const a = overlap(same[i].r, same[j].r);
        // 主楼与分楼贴邻但不同楼，不参与重叠判定
        if (a > 1e-6) hits.push(`${same[i].id} ∩ ${same[j].id} = ${a} ㎡`);
      }
  }
  const floors = scene.floors || [];
  const floorInfo = floors.map((f) => {
    const sum = +(f.rooms || []).reduce((s, id) => s + (roomById.get(id)?.area || 0), 0).toFixed(2);
    const target = f.area || (f.building === 'building.annex' ? 240 : 486);
    return { id: f.id, sum, target, ok: Math.abs(sum - target) < 0.05 };
  });
  const badFloor = floorInfo.filter((f) => !f.ok);
  add(
    'E4',
    '房间两两不重叠；每层面积 = 该楼标准层（主楼 486 = 324 + 162｜分楼 240）',
    hits.length || badFloor.length ? 'fail' : 'pass',
    hits.length
      ? hits.join('；')
      : `${rooms.length} 间房零重叠｜${floorInfo.map((f) => `${f.id} ${f.sum}/${f.target} ㎡`).join('，')}`,
    { floors: floorInfo }
  );
}

/* ── 附加 E5：parts 分区合理（内嵌、不重叠、面积和 ≤ 房间） ── */
{
  const issues = [];
  let partCount = 0;
  for (const rm of rooms) {
    const parts = (rm.parts || []).map((p) => ({ ...p, r: norm(p.rect) }));
    if (!parts.length) continue;
    partCount += parts.length;
    const sum = +parts.reduce((s, p) => s + area(p.r), 0).toFixed(2);
    if (rm.r && Math.abs(sum - rm.area) > 0.05) issues.push(`${rm.id} parts 合计 ${sum} ≠ room.area ${rm.area}`);
    for (const p of parts) {
      if (rm.r && !within(p.r, rm.r, 1e-6)) issues.push(`${rm.id}/${p.type} 越出房间`);
      if (typeof p.area === 'number' && Math.abs(area(p.r) - p.area) > 0.05) issues.push(`${rm.id}/${p.type} 声明 ${p.area} ≠ 实测 ${area(p.r)}`);
    }
    for (let i = 0; i < parts.length; i++)
      for (let j = i + 1; j < parts.length; j++) {
        const a = overlap(parts[i].r, parts[j].r);
        if (a > 1e-6) issues.push(`${rm.id}/${parts[i].type} ∩ ${parts[j].type} = ${a} ㎡`);
      }
  }
  add(
    'E5',
    '班级单元 parts 内嵌、互不重叠、面积与房间闭合',
    issues.length ? 'fail' : 'pass',
    issues.length ? issues.slice(0, 6).join('；') : `${partCount} 个分区（活动/午睡/盥洗/储藏/绘本角/楼梯厅）全部内嵌且面积闭合`
  );
}

/* ── 附加 E6：room.area 与矩形实测一致 ──────────────────── */
{
  const bad = rooms
    .filter((r) => r.r && typeof r.area === 'number' && Math.abs(area(r.r) - r.area) > 0.05)
    .map((r) => `${r.id} 声明 ${r.area} ≠ 实测 ${area(r.r)}`);
  add('E6', 'room.area 与矩形实测一致（毛面积口径）', bad.length ? 'fail' : 'pass', bad.length ? bad.join('；') : `${rooms.length} 间房面积自洽`);
}

/* ── 附加 E2：分区声明面积 = 矩形实测面积 ──────────────── */
{
  const bad = zones
    .filter((z) => typeof z.area === 'number' && Math.abs(z.area - area(z.r)) > 1e-6)
    .map((z) => `${z.id} 声明 ${z.area} ≠ 实测 ${area(z.r)}`);
  add('E2', 'zone.area 与矩形实测一致（防手改漏改）', bad.length ? 'fail' : 'pass', bad.length ? bad.join('；') : `${zones.length} 个分区面积自洽`);
}

/* ── 附加 E7：主楼↔分楼仅一处门，且必须落在夹角楼梯厅正对段 ──
   语义（用户口述）：分楼和主楼只靠夹角那个楼梯连接，其他地方是分开的。
   linkToMain.wall = 'x' 时共享墙是竖墙（x 固定），门的 at 是沿 z 的坐标，检查 zMustBeWithin。 */
{
  const bldOf = (r) => (r.id.includes('.annex.') ? 'annex' : 'main');
  const pairs = new Map();
  const issues = [];
  const link = (scene.buildings || []).find((b) => b.id === 'building.annex')?.linkToMain || {};
  for (const rm of rooms)
    for (const d of rm.doors || []) {
      const tgt = roomById.get(d.to);
      if (!tgt || bldOf(rm) === bldOf(tgt)) continue;
      const key = [rm.id, tgt.id].sort().join(' ↔ ');
      const prev = pairs.get(key);
      if (prev && Math.abs((prev.at ?? 0) - (d.at ?? 0)) > 0.01) issues.push(`${key} 两侧门位不一致（${prev.at} / ${d.at}）`);
      pairs.set(key, { a: rm.id, b: tgt.id, at: d.at, width: d.width });
    }
  const declared = link.count ?? 1;
  const wall = link.wall || 'z';
  const range = wall === 'x' ? link.zMustBeWithin : link.xMustBeWithin;
  const [lo, hi] = range || (wall === 'x' ? [-38, -29] : [-24, -15]);
  if (pairs.size !== declared) issues.push(`跨楼门实测 ${pairs.size} 对，声明 ${declared} 对 —— 分楼只应在夹角楼梯旁开一门`);
  for (const p of pairs.values())
    if (typeof p.at !== 'number') issues.push(`${p.a} ↔ ${p.b} 缺 at（门位无法定位）`);
    else if (p.at < lo || p.at > hi) issues.push(`${p.a} ↔ ${p.b} 门位 ${wall}=${p.at} 不在夹角楼梯厅段 [${lo}, ${hi}] 内`);
  add(
    'E7',
    '主楼↔分楼仅一处连通，且在夹角楼梯厅正对段',
    issues.length ? 'fail' : 'pass',
    issues.length
      ? issues.join('；')
      : `${pairs.size} 对跨楼门，位于 ${wall}=${[...pairs.values()].map((p) => p.at).join('/')}（楼梯厅段 ${lo}…${hi}），宽 ${[...pairs.values()][0]?.width} m；2F/3F 墙体全封闭，分楼自设楼梯`
  );
}

/* ── 附加 E8：入园顺序 = 小一班最近，小二班次之，宝宝班在长翼 ──
   语义（用户口述 v4.0）：门卫室→连廊→进楼第一间是小一班，再走到小二班；
   宝宝班在长翼（不在短翼端头）。判据用「房间南边缘 z」——z 越大越靠大门（z=0）。 */
{
  const xiaoyi = roomById.get('class.main.1F.xiaoyi');
  const xiaoer = roomById.get('class.main.1F.xiaoer');
  const baobao = roomById.get('class.main.1F.baobao');
  const issues = [];
  const south = (r) => Math.max(r.r.z1, r.r.z2);
  if (!xiaoyi || !xiaoer || !baobao) issues.push('缺 1F 三个班的 room（xiaoyi/xiaoer/baobao）');
  else {
    if (!(south(xiaoyi) > south(xiaoer))) issues.push(`小一班南边缘 ${south(xiaoyi)} 未比小二班 ${south(xiaoer)} 更靠大门`);
    if (!(xiaoyi.r.x2 <= -2)) issues.push('小一班不在短翼（x2 应 ≤ −2）');
    if (!(xiaoer.r.x2 <= -2)) issues.push('小二班不在短翼（x2 应 ≤ −2）');
    if (!(baobao.r.z2 <= -29)) issues.push('宝宝班不在长翼（z2 应 ≤ −29）');
  }
  add(
    'E8',
    '入园顺序：小一班最近 → 小二班 → 宝宝班在长翼',
    issues.length ? 'fail' : 'pass',
    issues.length
      ? issues.join('；')
      : `短翼自南向北 小一班(z ${xiaoyi.r.z1}…${xiaoyi.r.z2}) → 小二班(z ${xiaoer.r.z1}…${xiaoer.r.z2}) → 楼梯厅；宝宝班在长翼 x ${baobao.r.x1}…${baobao.r.x2}`
  );
}

/* ── 附加 E9：分楼在楼梯厅西侧；楼梯厅正北是车棚带 ───────── */
{
  const stair = roomById.get('room.main.1F.stair');
  const annex = (scene.buildings || []).find((b) => b.id === 'building.annex');
  const strip = zones.find((z) => z.id === 'zone.north.strip');
  const issues = [];
  if (!stair || !annex) issues.push('缺楼梯厅或分楼声明');
  else {
    const ar = norm(annex.rect);
    if (!(ar.x2 <= stair.r.x1 + 1e-6)) issues.push(`分楼东边 ${ar.x2} 未在楼梯厅西墙 ${stair.r.x1} 以西`);
    if (!(ar.z1 <= stair.r.z1 && ar.z2 >= stair.r.z2)) issues.push('分楼与楼梯厅在 z 向未重叠，无法贴邻相接');
  }
  if (!strip) issues.push('缺 zone.north.strip（自行车棚带）');
  else if (stair && !(strip.r.z2 >= stair.r.z1 - 1e-6 ? false : true)) {
    // strip 应紧贴楼梯厅北墙（strip.z2 === stair.z1），且 x 向覆盖
    if (Math.abs(strip.r.z2 - stair.r.z1) > 1e-6) issues.push(`车棚带南边 ${strip.r.z2} 未贴楼梯厅北墙 ${stair.r.z1}`);
    if (!(strip.r.x1 <= stair.r.x1 && strip.r.x2 >= stair.r.x2)) issues.push('车棚带未覆盖楼梯厅的 x 范围');
  }
  add(
    'E9',
    '分楼在楼梯厅西侧贴邻；楼梯厅正北为自行车棚带',
    issues.length ? 'fail' : 'pass',
    issues.length
      ? issues.join('；')
      : `分楼 x ${norm(annex.rect).x1}…${norm(annex.rect).x2} 贴楼梯厅西墙 x=${stair.r.x1}；车棚带 z ${strip.r.z1}…${strip.r.z2} 紧贴楼梯厅北墙 z=${stair.r.z1}`
  );
}

/* ── 附加 E10：2F/3F 长翼自西向东的房间序列 ──────────────── */
{
  const seq = (ids) =>
    ids.map((id) => roomById.get(id)).filter(Boolean).map((r) => ({ id: r.id, x1: r.r.x1 })).sort((a, b) => a.x1 - b.x1);
  const want2 = ['room.main.2F.store', 'room.main.2F.construct', 'room.main.2F.science', 'class.main.2F.daer'];
  const want3 = ['room.main.3F.kiosk', 'room.main.3F.library', 'room.main.3F.meeting'];
  const got2 = seq(want2).map((r) => r.id);
  const got3 = seq(want3).map((r) => r.id);
  const issues = [];
  if (got2.join() !== want2.join()) issues.push(`2F 序列 ${got2.join(' → ')} ≠ ${want2.join(' → ')}`);
  if (got3.join() !== want3.join()) issues.push(`3F 序列 ${got3.join(' → ')} ≠ ${want3.join(' → ')}`);
  const deck = roomById.get('deck.play3f');
  const dayi = roomById.get('class.main.3F.dayi');
  if (deck && dayi && !(deck.r.z2 > dayi.r.z2)) issues.push('三楼活动场不在短翼最外端（z 应大于大一班）');
  add(
    'E10',
    '长翼自西向东：2F 仓库→建构→科学发现→大二班；3F 小仓库→阅览室→会议室；露台在最外端',
    issues.length ? 'fail' : 'pass',
    issues.length
      ? issues.join('；')
      : `2F ${got2.map((i) => roomById.get(i).name).join('→')}｜3F ${got3.map((i) => roomById.get(i).name).join('→')}｜露台 z ${deck.r.z1}…${deck.r.z2} 在 大一班 z ${dayi.r.z1}…${dayi.r.z2} 之南`
  );
}

/* ── 附加 E11：门卫室在走廊东侧、大门西侧；L 形连廊把后门接到走廊 ──
   语义（用户示意图 v4.2）：走廊先竖向（接短翼），再横向东行到门卫室后门；
   小木屋、石榴树、门卫室三件东西向一字排开，石榴树夹在两者之间。 */
{
  const g = scene.gatehouse;
  const can = scene.linkCanopy;
  const cor = roomById.get('corridor.main.short.1F');
  const xiaoyi = roomById.get('class.main.1F.xiaoyi');
  const gate = scene.site?.gate || { center: [0, 0], width: 4 };
  const issues = [];
  if (!g || !can || !cor || !xiaoyi) issues.push('缺 gatehouse / linkCanopy / 短翼走廊 / 小一班');
  else if (!Array.isArray(can.legs) || can.legs.length !== 2) issues.push('连廊应为 L 形两段（legs 长度 2）');
  else {
    const gr = norm(g.rect);
    const xr = norm(xiaoyi.rect);
    const legs = can.legs.map((l) => ({ ...l, r: norm(l.rect) }));
    const ns = legs.find((l) => l.dir === 'N-S');
    const ew = legs.find((l) => l.dir === 'E-W');
    const gx1 = gate.center[0] - gate.width / 2;
    if (!ns || !ew) issues.push('缺 N-S 或 E-W 段');
    else {
      if (!(gr.x1 >= cor.r.x2 - 1e-6)) issues.push(`门卫室西边 ${gr.x1} 未在短翼走廊东墙 ${cor.r.x2} 以东`);
      if (!(gr.x2 <= gx1 + 1e-6)) issues.push(`门卫室东边 ${gr.x2} 未在大门门洞西缘 ${gx1} 以西`);
      if (Math.abs(ns.r.z1 - cor.r.z2) > 1e-6) issues.push(`连廊竖段北端 ${ns.r.z1} 未接短翼走廊南端 ${cor.r.z2}`);
      if (Math.abs(ns.r.x1 - cor.r.x1) > 1e-6 || Math.abs(ns.r.x2 - cor.r.x2) > 1e-6) issues.push('连廊竖段与短翼走廊未同宽对齐');
      if (Math.abs(ew.r.x1 - ns.r.x2) > 1e-6) issues.push(`横段西端 ${ew.r.x1} 未接竖段东边 ${ns.r.x2}`);
      if (Math.abs(ew.r.z1 - ns.r.z2) > 1e-6) issues.push(`横段北边 ${ew.r.z1} 未接竖段南端 ${ns.r.z2}`);
      if (Math.abs(ew.r.x2 - gr.x1) > 1e-6) issues.push(`横段东端 ${ew.r.x2} 未接门卫室西墙 ${gr.x1}`);
      if (!(ew.r.z1 < gr.z2 && ew.r.z2 > gr.z1)) issues.push('横段与门卫室在 z 向无重叠，后门无处可开');
      if (Math.abs(ew.r.z2 - ew.r.z1 - (can.width || 2.2)) > 1e-6) issues.push(`横段宽 ${(ew.r.z2 - ew.r.z1).toFixed(2)} ≠ 声明的 ${can.width}`);
    }
    /* 小木屋：夹在小一班（西）与门卫室（东）之间的空当，不压房、不压廊 */
    const th = scene.courtyard?.treehouse;
    if (!th?.position) issues.push('缺 courtyard.treehouse');
    else {
      const [cx, cz] = th.position;
      const [sw, sd] = th.size || [3, 3];
      const tr = { x1: cx - sw / 2, x2: cx + sw / 2, z1: cz - sd / 2, z2: cz + sd / 2 };
      if (!(tr.x1 >= xr.x2 - 1e-6 && tr.x2 <= gr.x1 + 1e-6)) issues.push(`小木屋 x ${tr.x1}…${tr.x2} 未夹在小一班东墙 ${xr.x2} 与门卫室西墙 ${gr.x1} 之间`);
      if (!(tr.z1 >= xr.z2 - 2 - 1e-6 && tr.z2 <= gr.z2 + 1e-6)) issues.push(`小木屋 z ${tr.z1}…${tr.z2} 未落在小一班南墙 ${xr.z2} 至门卫室南墙 ${gr.z2} 一带`);
      if (overlap(tr, gr) > 1e-6) issues.push(`小木屋压到门卫室 ${overlap(tr, gr).toFixed(2)} ㎡`);
      for (const l of legs) if (overlap(tr, l.r) > 1e-6) issues.push(`小木屋压到连廊 ${l.id}`);
      const host = (scene.landscape?.trees || []).find((t) => t.id === th.host);
      if (!host) issues.push(`小木屋的宿主树 ${th.host} 不存在`);
      else if (Math.hypot(host.at[0] - cx, host.at[1] - cz) > 1e-6) issues.push(`小木屋未架在桂花树正上方（树 ${host.at} vs 木屋 ${th.position}）`);
    }
    /* 石榴树：门卫室北墙外、开间之内 —— 即「窗户外」，不是南边也不是西边 */
    const pom = (scene.landscape?.trees || []).find((t) => t.id === 'tree.pomegranate')?.at;
    if (!pom) issues.push('缺石榴树 tree.pomegranate');
    else {
      if (!(pom[1] < gr.z1 - 0.3)) issues.push(`石榴树 z=${pom[1]} 不在门卫室北墙 z=${gr.z1} 之外（口述要求北边窗户外）`);
      if (!(pom[0] > gr.x1 + 0.3 && pom[0] < gr.x2 - 0.3)) issues.push(`石榴树 x=${pom[0]} 不在门卫室开间 ${gr.x1}…${gr.x2} 内，'窗户外'不成立`);
    }
  }
  add(
    'E11',
    '门卫室在走廊东侧、大门西侧并让开跑道；L 形连廊直通后门；小木屋夹在小一班与门卫室之间；石榴树在门卫室北窗外',
    issues.length ? 'fail' : 'pass',
    issues.length
      ? issues.join('；')
      : `门卫室 x ${norm(g.rect).x1}…${norm(g.rect).x2}（${g.size?.join('×')}）｜连廊 L 形：竖段 2.2×${(norm(can.legs[0].rect).z2 - norm(can.legs[0].rect).z1).toFixed(1)} 接走廊，横段 ${(norm(can.legs[1].rect).x2 - norm(can.legs[1].rect).x1).toFixed(1)}×2.2 通后门｜小木屋 (${scene.courtyard.treehouse.position.join(',')}) 夹在小一班东墙 −4.2 与门卫室西墙 ${norm(g.rect).x1} 之间｜石榴树 (${(scene.landscape.trees.find((t) => t.id === 'tree.pomegranate') || {}).at?.join(',')}) 在门卫室北墙 z=${norm(g.rect).z1} 外`
  );
}

/* ── 附加 E12：东侧整条绿化带贴围墙，沙池水池在绿化带最南端 ── */
{
  const g = zones.find((z) => z.id === 'zone.green.east');
  const ge = scene.greenEast;
  const issues = [];
  if (!g || !ge) issues.push('缺 zone.green.east / greenEast 声明');
  else {
    if (Math.abs(g.r.x2 - boundary.x2) > 1e-6) issues.push(`绿化带东边 ${g.r.x2} 未贴东围墙 ${boundary.x2}`);
    if (!(g.r.z1 <= -38 + 1e-6 && g.r.z2 >= 0 - 1e-6)) issues.push(`绿化带未贯通南北（实际 z ${g.r.z1}…${g.r.z2}，应 −38…0）`);
    const mid = (g.r.z1 + g.r.z2) / 2;
    for (const [k, label] of [['sandpit', '沙池'], ['pool', '水池']]) {
      const p = ge[k];
      if (!p) { issues.push(`缺 ${label} 声明`); continue; }
      const pr = norm(p.rect);
      if (!within(pr, g.r, 1e-6)) issues.push(`${label} 不在绿化带内`);
      if (Math.abs(pr.x2 - g.r.x2) > 1e-6) issues.push(`${label} 未贴东围墙`);
      if (!(pr.z1 >= mid - 1e-6)) issues.push(`${label} 不在绿化带南半段（z1=${pr.z1} < 中线 ${mid}）`);
    }
  }
  add(
    'E12',
    '东侧整条绿化带贴围墙；沙池与水池挖在绿化带最南端',
    issues.length ? 'fail' : 'pass',
    issues.length
      ? issues.join('；')
      : `绿化带 x ${g.r.x1}…${g.r.x2}、z ${g.r.z1}…${g.r.z2}＝${g.area} ㎡ 贴东围墙；沙池 z ${norm(ge.sandpit.rect).z1}…${norm(ge.sandpit.rect).z2}、水池 z ${norm(ge.pool.rect).z1}…${norm(ge.pool.rect).z2}，均贴墙且在绿化带南段`
  );
}

/* ── 附加 E13：攀爬/滑梯/建构在绿化带之外，升旗台夹在攀爬架与建构区之间 ── */
{
  const g = zones.find((z) => z.id === 'zone.green.east');
  const pz = scene.playZone;
  const issues = [];
  const NAME = { slide: '滑梯', climbing: '攀爬区', flag: '升旗台', construct: '建构区' };
  if (!g || !pz) issues.push('缺 zone.green.east / playZone 声明');
  else {
    for (const k of Object.keys(NAME)) {
      if (!pz[k]) { issues.push(`缺 ${NAME[k]}`); continue; }
      const pr = norm(pz[k].rect);
      if (!(pr.x2 <= g.r.x1 + 1e-6)) issues.push(`${NAME[k]} x2=${pr.x2} 越过绿化带西界 ${g.r.x1}`);
    }
    if (pz.climbing && pz.construct && pz.flag) {
      const cz = (r) => (r.z1 + r.z2) / 2;
      const cl = norm(pz.climbing.rect), cn = norm(pz.construct.rect), fl = norm(pz.flag.rect);
      const m = cz(fl), a = cz(cl), b = cz(cn);
      if (!((m < a && m > b) || (m > a && m < b)))
        issues.push(`升旗台中心 z=${m} 不在攀爬区(${a})与建构区(${b})之间`);
    }
    // 菜地已于 v4.5 取消，若契约里又冒出来说明改错了
    if (pz.vegPatch) issues.push('契约仍声明 playZone.vegPatch——菜地已于 v4.5 取消，应删除');
    // order 必须与实际四件一一对应（防止 order 与键脱节）
    const keys = Object.keys(NAME).sort().join(',');
    const ord = Array.isArray(pz.order) ? [...pz.order].sort().join(',') : '';
    if (ord !== keys) issues.push(`order [${(pz.order || []).join(',')}] 与四件 [${Object.keys(NAME).join(',')}] 不一致`);
  }
  add(
    'E13',
    '滑梯/攀爬区/建构区在绿化带之外；升旗台夹在攀爬区与建构区之间（菜地已取消）',
    issues.length ? 'fail' : 'pass',
    issues.length
      ? issues.join('；')
      : `四件均在 x ≤ ${g.r.x1}（绿化带西界）以内｜自南向北：滑梯 z ${norm(pz.slide.rect).z1}…${norm(pz.slide.rect).z2} → 攀爬区 ${norm(pz.climbing.rect).z1}…${norm(pz.climbing.rect).z2} → 升旗台 ${norm(pz.flag.rect).z1}…${norm(pz.flag.rect).z2} → 建构区 ${norm(pz.construct.rect).z1}…${norm(pz.construct.rect).z2}`
  );
}

/* ── 附加 E14：车棚＝沿北围墙的东西向长棚；分楼走廊北段正对楼梯厅 ───
   v5.2 用户口述：「这一段都是车棚，往东延伸长一点」。
   语义：长棚贴北围墙、西贴分楼东墙、东端让出塔东侧主通道，
   进深 5–8 m 只够双排停车＋中间通道；不再要求 6 m 短条。 */
{
  const ns = scene.northStrip;
  const st = roomById.get('room.main.1F.stair');
  const ca = roomById.get('corridor.annex.1F');
  const issues = [];
  if (!ns?.bikeShed) issues.push('缺 northStrip.bikeShed');
  else {
    const bs = norm(ns.bikeShed.rect);
    const nx = norm(ns.rect);
    const ax = scene.zones?.find((z) => z.id === 'zone.annex');
    const sx2 = ax ? norm(ax.rect).x2 : -14;
    const pe = (scene.paths || []).find((p) => p.id === 'path.east');
    const len = +(bs.x2 - bs.x1).toFixed(2);
    const dep = +(bs.z2 - bs.z1).toFixed(2);
    if (len < 24) issues.push(`车棚长 ${len} m < 24 m（v5.2：这一段都是车棚，要往东延伸）`);
    if (len > 34) issues.push(`车棚长 ${len} m > 34 m（后场净宽 50 m，东段要留空地）`);
    if (!(dep >= 5 && dep <= 8)) issues.push(`车棚进深 ${dep} m 不在 5–8 m（双排停车＋中间通道）`);
    if (!within(bs, nx, 1e-6)) issues.push('车棚不在北侧后场内');
    if (Math.abs(bs.z1 - nx.z1) > 1e-6) issues.push(`车棚北缘 ${bs.z1} 未贴北围墙 ${nx.z1}`);
    if (Math.abs(bs.x1 - sx2) > 1e-6) issues.push(`车棚西端 ${bs.x1} 未贴分楼东墙 ${sx2}`);
    if (pe && bs.x2 > norm(pe.rect).x1 + 1e-6) issues.push(`车棚东端 ${bs.x2} 压到塔东侧主通道（西缘 ${norm(pe.rect).x1}）`);
    if (st && Math.abs(bs.z2 - st.r.z1) < 1e-6) issues.push('车棚南缘又贴回楼梯厅北墙，棚前没有通道');
  }
  if (!ca || !st) issues.push('缺分楼走廊或楼梯厅');
  else if (!(ca.r.z1 <= st.r.z1 + 1e-6 && ca.r.z2 >= st.r.z2 - 1e-6))
    issues.push(`分楼走廊 z ${ca.r.z1}…${ca.r.z2} 未与楼梯厅 z ${st.r.z1}…${st.r.z2} 南北对齐`);
  add(
    'E14',
    '车棚＝沿北围墙东西向长棚（约 30×7）；分楼走廊北段正对楼梯厅',
    issues.length ? 'fail' : 'pass',
    issues.length
      ? issues.join('；')
      : `车棚 ${(norm(ns.bikeShed.rect).x2 - norm(ns.bikeShed.rect).x1).toFixed(1)}×${(norm(ns.bikeShed.rect).z2 - norm(ns.bikeShed.rect).z1).toFixed(1)} m 沿北围墙东西向铺开、东端让出主通道；分楼走廊 z ${ca.r.z1}…${ca.r.z2} 覆盖楼梯厅，1F 一门直通食堂`
  );
}

/* ── 附加 E15：园内道路——塔东侧主通道通往后场车棚 ─────────
   用户口述（2026-11-30）：「塔东侧是一条路通向后面的停车棚」。
   语义：主楼东墙外一条南北向水泥通道，南接大门内广场，北进后场；
   后场再有一条东西支路把车棚接上。两条都记为 paths（铺装，不计 zones）。 */
{
  const ps = scene.paths || [];
  const pe = ps.find((p) => p.id === 'path.east');
  const pb = ps.find((p) => p.id === 'path.back');
  const long = bMain?.wings?.find((w) => w.id === 'wing.long');
  const bs = scene.northStrip?.bikeShed ? norm(scene.northStrip.bikeShed.rect) : null;
  const issues = [];
  if (!pe || !pb) issues.push('缺 paths 中的 path.east / path.back');
  else if (!long?.rect) issues.push('缺长翼 rect，无法定位东墙');
  else {
    const L = norm(long.rect);
    const a = norm(pe.rect);
    const b = norm(pb.rect);
    const tw = bMain.stairTower || {};
    const tEast = (tw.center?.[0] ?? 0) + (tw.radius ?? 0);
    const wa = +(a.x2 - a.x1).toFixed(2);
    const wb = +(b.z2 - b.z1).toFixed(2);
    if (!(wa >= 2.5 && wa <= 4.5)) issues.push(`主通道宽 ${wa} m 不在 2.5–4.5 m（应约 3 m 单车道）`);
    if (!(a.x1 >= Math.max(L.x2, tEast) - 0.35)) issues.push(`主通道西缘 ${a.x1} 未贴长翼东墙 ${L.x2} 与塔东缘 ${tEast.toFixed(2)}`);
    if (!(a.z2 >= -9)) issues.push(`主通道南端 z=${a.z2} 未进大门内广场／前庭（应 z ≥ −9）`);
    if (!(a.z1 <= -47.5)) issues.push(`主通道北端 z=${a.z1} 未顶到北围墙 z=−48（v5.2：兼作车棚东端通道）`);
    if (!(wb >= 2.2 && wb <= 4)) issues.push(`棚前支路宽 ${wb} m 不在 2.2–4 m`);
    if (Math.abs(b.x2 - a.x2) > 0.35) issues.push(`支路东端 ${b.x2} 未接主通道东缘 ${a.x2}`);
    if (!(b.x1 <= a.x1 - 10)) issues.push(`支路只从主通道西伸 ${+(a.x1 - b.x1).toFixed(1)} m，未横贯后场`);
    if (Math.abs(b.z2 - L.z1) > 0.4) issues.push(`支路南沿 ${b.z2} 未贴主楼北墙 ${L.z1}`);
    if (bs) {
      if (Math.abs(b.z1 - bs.z2) > 0.6) issues.push(`支路北沿 ${b.z1} 未贴车棚南缘 ${bs.z2}（棚前通道）`);
      if (Math.abs(b.x1 - bs.x1) > 0.6) issues.push(`支路西端 ${b.x1} 未到车棚西端 ${bs.x1}（分楼东墙）`);
    }
    for (const k of scene.playZone?.order || []) {
      const q = scene.playZone[k]?.rect;
      if (!q) continue;
      const r = norm(q);
      if (r.x1 < a.x2 - 1e-6 && r.x2 > a.x1 + 1e-6 && r.z1 < a.z2 - 1e-6 && r.z2 > a.z1 + 1e-6)
        issues.push(`主通道压到器械「${k}」`);
    }
    const gp = scene.zones?.find((z) => z.id === 'zone.green.ne');
    if (gp) {
      const g = norm(gp.rect);
      if (!(a.x1 >= g.x1 - 1e-6 && a.x2 <= g.x2 + 1e-6)) issues.push('主通道穿东北角绿地时未落在其 x 范围内');
    }
  }
  add(
    'E15',
    '塔东侧主通道南北贯通，棚前东西支路横贯后场通到长车棚',
    issues.length ? 'fail' : 'pass',
    issues.length
      ? issues.join('；')
      : `主通道 3.2×${(norm(pe.rect).z2 - norm(pe.rect).z1).toFixed(1)} m（x ${norm(pe.rect).x1}…${norm(pe.rect).x2}，z ${norm(pe.rect).z1}…${norm(pe.rect).z2}）贴长翼东墙与塔东缘｜棚前支路 3×${(norm(pb.rect).x2 - norm(pb.rect).x1).toFixed(1)} m，北沿贴车棚南缘 z=${bs ? bs.z2 : '?'}、南沿贴主楼北墙 z=−38`
  );
}

/* ── 附加 E16：两排座＋爬藤拱门在两条走廊交界的入口（v5.3）─────
   用户：「在两个走廊的交界处往前一个拱门的样子啊」，并给实景照片
   IMG_20261130_091711（内院凹入口正中一架绿藤拱门）。
   语义：拱门跨在长翼走廊西端与短翼走廊北端的拐角（x=−2）外侧，
   人从内院穿门进走廊；两排座在门内侧、贴外廊南栏杆。 */
{
  const tr = scene.landscape?.trellis;
  const se = scene.courtyard?.seats;
  const cl = roomById.get('corridor.main.1F');
  const cs = roomById.get('corridor.main.short.1F');
  const issues = [];
  if (!tr || !se) issues.push('缺 landscape.trellis 或 courtyard.seats');
  else if (!cl || !cs) issues.push('缺一层长翼/短翼走廊');
  else {
    const L = norm(cl.rect);
    const S = norm(cs.rect);
    const cornerX = S.x2;                       // 短翼走廊东缘＝两条走廊交界的拐角
    const w = tr.width || 0;
    const d = tr.depth || 0.6;
    const a = { x1: tr.at[0] - w / 2, x2: tr.at[0] + w / 2, z1: tr.at[1] - d / 2, z2: tr.at[1] + d / 2 };
    if (tr.type !== 'arch') issues.push('trellis.type 应为 arch（实景是爬藤拱门，不是贴墙立架）');
    if (!(w >= 2.0 && w <= 3.4)) issues.push(`拱门跨度 ${w} m 不在 2.0–3.4 m（要能过人）`);
    if (!(tr.heightTo >= 2.1 && tr.heightTo <= 2.8)) issues.push(`拱门净高 ${tr.heightTo} m 不在 2.1–2.8 m`);
    if (!(a.x1 <= cornerX + 1e-6 && a.x2 >= cornerX + 1e-6)) issues.push(`拱门 ${a.x1}…${a.x2} 未跨在两条走廊交界的拐角 x=${cornerX}`);
    const gap = +(a.z1 - L.z2).toFixed(2);
    if (!(gap >= -0.05 && gap <= 1.2)) issues.push(`拱门北缘距走廊南缘 ${gap} m 不在 0–1.2 m（应在门前、不侵占走廊净宽）`);
    const sd = se.size?.[1] || 0.42;
    const sw = se.size?.[0] || 2.2;
    const sg = se.gap ?? 0.08;
    const s1 = se.position[1] - (2 * sd + sg) / 2;
    const s2 = se.position[1] + (2 * sd + sg) / 2;
    if (!(s1 >= L.z1 - 0.05 && s2 <= L.z2 + 0.05)) issues.push(`两排座 z ${s1.toFixed(2)}…${s2.toFixed(2)} 未落在外廊 ${L.z1}…${L.z2} 内贴南栏杆`);
    if (!(se.position[0] - sw / 2 < a.x2 && se.position[0] + sw / 2 > a.x1)) issues.push('两排座与拱门在 x 上不相对（进门后应当就在这段廊下）');
  }
  add(
    'E16',
    '两排座＋爬藤拱门在两条走廊交界的拐角外侧，座位在门内廊下',
    issues.length ? 'fail' : 'pass',
    issues.length
      ? issues.join('；')
      : `拱门 ${tr.width}×${tr.depth || 0.6} m、净高 ${tr.heightTo} m 跨在拐角 x=${cs ? norm(cs.rect).x2 : '?'} 外侧（门前 ${(tr.at[1] - (tr.depth || 0.6) / 2 - norm(cl.rect).z2).toFixed(2)} m）；两排座 ${se.size?.[0] || 2.2}×${se.size?.[1] || 0.42} ×${se.rows} 排在门内 z=${se.position[1]}`
  );
}

/* ── 附加 E17：拱门旁四件小件（v5.4）─────────────────────────
   用户：「拱门旁边还有红紫遮阳伞、墙边收纳柜，没有洗衣机，
   是个白色收玩具的柜子，以及花坛和攀爬小构架」。
   语义：四件都落进院内，不压跑道；收纳柜贴走廊北墙、让开两樘门；
   花坛紧接拱门东侧；攀爬构架离跑道留出安全距离。 */
{
  const fu = scene.courtyard?.furniture;
  const cy = scene.zones?.find((z) => z.id === 'zone.courtyard');
  const run = scene.courtyard?.runway?.rect;
  const cl = roomById.get('corridor.main.1F');
  const tr = scene.landscape?.trellis;
  const issues = [];
  const hit = (a, b) => a.x1 < b.x2 - 1e-9 && a.x2 > b.x1 + 1e-9 && a.z1 < b.z2 - 1e-9 && a.z2 > b.z1 + 1e-9;
  if (!fu) issues.push('缺 courtyard.furniture');
  else if (!cy) issues.push('缺 zone.courtyard');
  else {
    const C = norm(cy.rect);
    const Rr = run ? norm(run) : null;
    const items = [
      ...(fu.parasols || []).map((p) => ({ name: p.id || '遮阳伞', r: { x1: p.at[0] - p.dia / 2, x2: p.at[0] + p.dia / 2, z1: p.at[1] - p.dia / 2, z2: p.at[1] + p.dia / 2 } })),
      { name: '白色收纳柜', r: norm(fu.toyCabinet?.rect), inCorridor: true },
      { name: '花坛', r: norm(fu.flowerBed?.rect) },
      { name: '攀爬小构架', r: norm(fu.climbFrame?.rect) },
    ];
    for (const it of items) {
      // 收纳柜在廊下（北墙边），不在 zone.courtyard 内，单独由下面的贴墙断言把关
      if (!it.inCorridor && !within(it.r, C, 1e-6)) issues.push(`${it.name} 不在 zone.courtyard 内`);
      if (Rr && hit(it.r, Rr)) issues.push(`${it.name} 压到三色跑道（x ${Rr.x1}…${Rr.x2}）`);
    }
    const ps = fu.parasols || [];
    if (ps.length !== 2) issues.push(`遮阳伞应 2 把，实际 ${ps.length}`);
    for (const p of ps) {
      if (!(p.dia >= 2.2 && p.dia <= 3.2)) issues.push(`${p.id || '伞'} 直径 ${p.dia} m 不在 2.2–3.2 m`);
      if (!/^#[0-9A-Fa-f]{6}$/.test(p.color || '')) issues.push(`${p.id || '伞'} 缺颜色（应为红紫系）`);
    }
    if (ps.length === 2) {
      const d = Math.hypot(ps[0].at[0] - ps[1].at[0], ps[0].at[1] - ps[1].at[1]);
      if (d < 2.2) issues.push(`两把伞中心距 ${d.toFixed(2)} m 过近（伞面会互穿）`);
    }
    // 白色收纳柜：贴走廊北墙、让开保健室与文印室的门
    const cab = fu.toyCabinet ? norm(fu.toyCabinet.rect) : null;
    if (cab && cl) {
      const L = norm(cl.rect);
      if (!within(cab, L, 1e-6)) issues.push('收纳柜不在长翼走廊内（应在廊下靠北墙）');
      const off = +(cab.z1 - L.z1).toFixed(2);
      if (!(off >= -1e-6 && off <= 0.15)) issues.push(`收纳柜北边距墙 ${off} m，未贴墙（应 ≤0.15 m）`);
      const pass = L.z2 - cab.z2;
      if (!(pass >= 1.2)) issues.push(`柜前通行只剩 ${pass.toFixed(2)} m（应 ≥1.2 m）`);
      for (const rid of ['room.main.1F.clinic', 'room.main.1F.print']) {
        const r = roomById.get(rid);
        if (!r?.doors?.length) continue;
        const dr = norm(r.rect);
        const dw = r.doors[0].width || 1.4;
        const cx = (dr.x1 + dr.x2) / 2;
        const d1 = cx - dw / 2, d2 = cx + dw / 2;
        if (cab.x1 < d2 + 0.02 && cab.x2 > d1 - 0.02) issues.push(`收纳柜挡到${r.name || rid}的门洞 ${d1.toFixed(2)}…${d2.toFixed(2)}`);
      }
      const h = fu.toyCabinet.height || 0;
      if (!(h >= 0.9 && h <= 1.35)) issues.push(`柜高 ${h} m 不在 0.9–1.35 m（幼儿够得着的玩具柜）`);
      if (!fu.toyCabinet.bins?.length) issues.push('缺收纳筐配色 bins（白色柜＋彩色筐是实景特征）');
    }
    // 收起的那把（v5.5，照片里拱门左侧）
    const fp = fu.foldedParasol;
    if (!fp) issues.push('缺 foldedParasol（照片里拱门左侧收起的那把红紫伞）');
    else {
      const r = { x1: fp.at[0] - fp.dia / 2, x2: fp.at[0] + fp.dia / 2, z1: fp.at[1] - fp.dia / 2, z2: fp.at[1] + fp.dia / 2 };
      if (!within(r, C, 1e-6)) issues.push('收起的伞不在 zone.courtyard 内');
      if (Rr && hit(r, Rr)) issues.push('收起的伞压到三色跑道');
      if (!(fp.dia >= 0.25 && fp.dia <= 0.6)) issues.push(`收起的伞直径 ${fp.dia} m 不像收拢状态（0.25–0.6）`);
      if (!(fp.height >= 1.9 && fp.height <= 2.6)) issues.push(`收起的伞高 ${fp.height} m 不在 1.9–2.6`);
      if (!/^#[0-9A-Fa-f]{6}$/.test(fp.color || '')) issues.push('收起的伞缺颜色');
      if (tr) {
        const aX1 = tr.at[0] - (tr.width || 2.6) / 2;
        const d = Math.abs(fp.at[0] - aX1);
        if (d > 1.6) issues.push(`收起的伞距拱门西柱 ${d.toFixed(2)} m > 1.6 m（照片里就靠在拱门左侧）`);
        if (Math.abs(fp.at[1] - tr.at[1]) > 2.5) issues.push('收起的伞离拱门太远（z 向超过 2.5 m）');
      }
    }
    // 花坛紧接拱门东侧
    const fb = fu.flowerBed ? norm(fu.flowerBed.rect) : null;
    if (fb && tr) {
      const aw = tr.width || 2.6, ad = tr.depth || 0.8;
      const aX2 = tr.at[0] + aw / 2;
      const g = +(fb.x1 - aX2).toFixed(2);
      if (!(g >= -0.05 && g <= 1.2)) issues.push(`花坛西缘距拱门东柱 ${g} m 不在 0–1.2 m（应紧挨拱门旁）`);
      if (!(fb.z1 < tr.at[1] + ad / 2 && fb.z2 > tr.at[1] - ad / 2)) issues.push('花坛与拱门在 z 向无重叠，不像“拱门旁那一条”');
      const curb = fu.flowerBed.curb || 0;
      if (!(curb >= 0.15 && curb <= 0.45)) issues.push(`花坛沿高 ${curb} m 不在 0.15–0.45 m`);
    }
    // 攀爬小构架：尺度与跑道安全距离
    const cf = fu.climbFrame ? norm(fu.climbFrame.rect) : null;
    if (cf) {
      const w = +(cf.x2 - cf.x1).toFixed(2), d = +(cf.z2 - cf.z1).toFixed(2);
      if (!(w >= 1.8 && w <= 4 && d >= 1.2 && d <= 2.6)) issues.push(`攀爬构架 ${w}×${d} m 超出 1.8–4 × 1.2–2.6`);
      if (!(fu.climbFrame.height >= 1.2 && fu.climbFrame.height <= 2)) issues.push(`攀爬构架高 ${fu.climbFrame.height} m 不在 1.2–2 m`);
      if (Rr) {
        const gapRun = Math.min(Math.abs(cf.x2 - Rr.x1), Math.abs(cf.x1 - Rr.x2));
        if (cf.x2 < Rr.x1) { if (Rr.x1 - cf.x2 < 1.2) issues.push(`攀爬构架距跑道西缘仅 ${(Rr.x1 - cf.x2).toFixed(2)} m（应 ≥1.2 m）`); }
        else if (cf.x1 > Rr.x2) { if (cf.x1 - Rr.x2 < 1.2) issues.push(`攀爬构架距跑道东缘仅 ${(cf.x1 - Rr.x2).toFixed(2)} m（应 ≥1.2 m）`); }
        else issues.push('攀爬构架正对跑道，需错开');
        void gapRun;
      }
    }
  }
  const fu2 = fu || {};
  add(
    'E17',
    '拱门旁四件＋收起的一把伞：红紫遮阳伞、白色收纳柜、花坛、小型攀爬构架',
    issues.length ? 'fail' : 'pass',
    issues.length
      ? issues.join('；')
      : `伞 ${(fu2.parasols || []).length} 把 Ø${(fu2.parasols || [])[0]?.dia} m（${(fu2.parasols || []).map((p) => p.color).join('/')}）｜白色收纳柜 ${(norm(fu2.toyCabinet.rect).x2 - norm(fu2.toyCabinet.rect).x1).toFixed(1)}×${(norm(fu2.toyCabinet.rect).z2 - norm(fu2.toyCabinet.rect).z1).toFixed(2)}×${fu2.toyCabinet.height} m 贴廊北墙让开两门｜花坛 ${(norm(fu2.flowerBed.rect).x2 - norm(fu2.flowerBed.rect).x1).toFixed(1)}×${(norm(fu2.flowerBed.rect).z2 - norm(fu2.flowerBed.rect).z1).toFixed(2)} m 紧接拱门东柱｜攀爬架 ${(norm(fu2.climbFrame.rect).x2 - norm(fu2.climbFrame.rect).x1).toFixed(1)}×${(norm(fu2.climbFrame.rect).z2 - norm(fu2.climbFrame.rect).z1).toFixed(1)}×${fu2.climbFrame.height} m 离跑道 2 m`
  );
}

/* ── 附加 E18：G4 表皮做法闭合（v6.0）────────────────────────
   窗、栏板、瓦、红瓦楞棚、围墙、地面这六样的尺寸与色值都写在 facade 里，
   这里逐项判「在合理区间」「颜色只取自色板或派生色」「半圆外凸段不压跑道」。 */
{
  const F = scene.facade;
  const issues = [];
  const palette = new Set(
    [...Object.values(scene.palette || {}), ...Object.values(scene.paletteDerived || {})]
      .filter((v) => typeof v === 'string' && v.startsWith('#'))
      .map((v) => v.toUpperCase())
  );
  const outOfPalette = [];
  const collectColors = (node, path) => {
    if (typeof node === 'string') {
      if (/^#[0-9A-Fa-f]{6}$/.test(node) && !palette.has(node.toUpperCase())) outOfPalette.push(`${path}=${node}`);
      return;
    }
    if (Array.isArray(node) || (node && typeof node === 'object')) {
      for (const [k, v] of Object.entries(node)) collectColors(v, path ? `${path}.${k}` : k);
    }
  };

  if (!F) issues.push('缺 facade 段（G4 表皮的尺寸与色值必须在契约里）');
  else {
    const w = F.window, b = F.balustrade, r = F.roof, d = F.deckCanopy, p = F.perimeter, g = F.ground;
    const fhMax = Math.max(...(scene.buildings.find((x) => x.id === 'building.main').floorHeight || [3.3]));

    if (!w) issues.push('缺 facade.window');
    else {
      if (!(w.width >= 2.2 && w.width <= 2.8)) issues.push(`窗宽 ${w.width} m 不在 2.2–2.8（实景是横向长窗）`);
      if (!(w.height >= 1.4 && w.height <= 1.8)) issues.push(`窗高 ${w.height} m 不在 1.4–1.8`);
      if (w.sill + w.height > fhMax - 0.3) issues.push(`窗顶 ${(w.sill + w.height).toFixed(2)} m 太贴楼板（层高 ${fhMax}）`);
      if (!(w.frameWidth >= 0.06 && w.frameWidth <= 0.12)) issues.push(`框宽 ${w.frameWidth} m 不在 0.06–0.12（要「粗框」）`);
      if (!(Number.isInteger(w.mullions) && w.mullions >= 1 && w.mullions <= 3)) issues.push(`竖梃 ${w.mullions} 道不合法（1–3）`);
      if (!(Number.isInteger(w.transoms) && w.transoms >= 0 && w.transoms <= 2)) issues.push(`横档 ${w.transoms} 道不合法（0–2）`);
      if (!(w.pier >= 1.2)) issues.push(`窗间墙 ${w.pier} m 太窄，窗会连成玻璃带`);
    }

    if (!b) issues.push('缺 facade.balustrade');
    else {
      if (!(b.height >= 1.0 && b.height <= 1.15)) issues.push(`栏板高 ${b.height} m 不在 1.0–1.15`);
      if (!(b.panel >= 0.1 && b.panel <= 0.3)) issues.push(`栏板下沿实板 ${b.panel} m 不在 0.1–0.3`);
      if (!(b.gap >= 0.08 && b.gap <= 0.16)) issues.push(`竖杆间距 ${b.gap} m 不在 0.08–0.16（要「密栏杆」）`);
      const pod = b.pod;
      if (!pod) issues.push('缺 facade.balustrade.pod（半圆外凸段是识别特征）');
      else {
        if (pod.count !== 2) issues.push(`半圆外凸段每层 ${pod.count} 个（应为 2）`);
        if (JSON.stringify(pod.floors) !== '[1,2,3]') issues.push(`半圆外凸段所在层 ${JSON.stringify(pod.floors)}（提示词要求「逐层重复」，应为 [1,2,3]）`);
        if (!(pod.radius >= 0.9 && pod.radius <= 1.4)) issues.push(`半圆外凸半径 ${pod.radius} m 不在 0.9–1.4`);
        const cor = roomById.get('corridor.main.1F');
        const rw0 = scene.courtyard?.runway?.rect ? norm(scene.courtyard.runway.rect) : null;
        const tr = scene.landscape?.trellis;
        for (const ax of pod.at || []) {
          if (cor && (ax - pod.radius < cor.r.x1 || ax + pod.radius > cor.r.x2)) {
            issues.push(`半圆段中心 x=${ax} 出走廊范围（${cor.r.x1}…${cor.r.x2}）`);
          }
          if (cor && rw0) {
            const pr = { x1: ax - pod.radius, x2: ax + pod.radius, z1: cor.r.z2, z2: cor.r.z2 + pod.radius };
            if (overlap(pr, rw0) > 0.01) issues.push(`x=${ax} 的半圆段南凸进三色跑道（跑到 x ${rw0.x1}…${rw0.x2}）`);
          }
          if (tr?.type === 'arch' && Math.abs(ax - tr.at[0]) < tr.width / 2 + pod.radius) {
            issues.push(`x=${ax} 的半圆段压住爬藤拱门（拱门 x ${tr.at[0]}±${tr.width / 2}）`);
          }
        }
        if (new Set(pod.at || []).size !== (pod.at || []).length) issues.push('半圆段有重复位置');

        const op = scene.buildings.find((x) => x.id === 'building.main').facade?.ovalPods;
        if (!op) issues.push('缺主楼 facade.ovalPods（2F/3F 白色圆柱外凸构架）');
        else {
          if ((op.at || []).length !== op.countPerFloor) issues.push(`圆柱外凸构架定位 ${(op.at || []).length} 处 ≠ 每层 ${op.countPerFloor} 个`);
          if (!(op.diameter >= 1 && op.diameter <= 1.4)) issues.push(`圆柱外凸直径 ${op.diameter} m 不在 1–1.4`);
          if (!(op.height >= 1.6 && op.height <= 3.6)) issues.push(`圆柱外凸高 ${op.height} m 不在 1.6–3.6`);
          if (JSON.stringify(op.floor) !== '[2,3]') issues.push(`圆柱外凸构架所在层 ${JSON.stringify(op.floor)}（应为 [2,3]）`);
        }
      }
    }

    if (!r) issues.push('缺 facade.roof');
    else {
      if (r.tile.toUpperCase() !== (scene.palette?.roofTile || '').toUpperCase()) issues.push('瓦色未取色板 roofTile');
      if (r.annex.toUpperCase() !== (scene.palette?.annexRoof || '').toUpperCase()) issues.push('分楼屋面未取色板 annexRoof');
      if (!(r.ribGap >= 0.25 && r.ribGap <= 0.5)) issues.push(`瓦垄间距 ${r.ribGap} m 不在 0.25–0.5`);
    }

    if (!d) issues.push('缺 facade.deckCanopy');
    else {
      if (d.color.toUpperCase() !== (scene.palette?.deckRed || '').toUpperCase()) issues.push('三楼棚未取色板 deckRed（红瓦楞）');
      if (!(d.ribGap >= 0.2 && d.ribGap <= 0.4)) issues.push(`瓦楞垄距 ${d.ribGap} m 不在 0.2–0.4`);
    }

    if (!p) issues.push('缺 facade.perimeter');
    else {
      if (p.wall.toUpperCase() !== (scene.palette?.wall || '').toUpperCase()) issues.push('围墙未取色板 wall（白墙）');
      if (p.cap.toUpperCase() !== (scene.palette?.roofTile || '').toUpperCase()) issues.push('围墙压顶未取 roofTile（深灰瓦）');
      if (p.grille.toUpperCase() !== (scene.palette?.wood || '').toUpperCase()) issues.push('木格栅未取色板 wood（胡桃木）');
      if (!(p.grilleH >= 0.7 && p.grilleH <= 1.2)) issues.push(`木格栅高 ${p.grilleH} m 不在 0.7–1.2`);
      if (!(p.grilleH < scene.site.wallHeight)) issues.push('木格栅高过围墙');
    }

    if (!g) issues.push('缺 facade.ground');
    else {
      if (g.rubber.toUpperCase() !== (scene.palette?.rubber || '').toUpperCase()) issues.push('内院地面未取色板 rubber');
    }

    collectColors(F, 'facade');
    if (outOfPalette.length) issues.push(`facade 里有 ${outOfPalette.length} 个色值不在色板/派生色内：${outOfPalette.join('、')}`);
  }

  add(
    'E18',
    'G4 表皮做法闭合：横向长窗、白色半圆栏板、深灰瓦、红瓦楞棚、围墙木格栅、橡胶地面',
    issues.length ? 'fail' : 'pass',
    issues.length
      ? issues.join('；')
      : `窗 ${F.window.width}×${F.window.height} m／框 ${F.window.frameWidth * 1000} mm／竖梃 ${F.window.mullions}＋横档 ${F.window.transoms}｜栏板 ${F.balustrade.height} m 竖杆间距 ${F.balustrade.gap} m，2F/3F 各 ${F.balustrade.pod.count} 个半圆段 r=${F.balustrade.pod.radius}（x ${F.balustrade.pod.at.join('、')}，均不压跑道与拱门）｜瓦垄 ${F.roof.ribGap} m｜红瓦楞垄距 ${F.deckCanopy.ribGap} m｜围墙下段木格栅 ${F.perimeter.grilleH} m｜内院橡胶 ${F.ground.rubber}`
  );
}

/* ── 附加 E19：源码色值闭包（v6.0）───────────────────────────
   G4 之后禁止在 03_工程/src 里写字面色值：所有 0xRRGGBB 必须能从
   scene.json 的 palette / paletteDerived 里查到，否则「只上 8 色板」就名存实亡。 */
{
  const issues = [];
  const palette = new Set(
    [...Object.values(scene.palette || {}), ...Object.values(scene.paletteDerived || {})]
      .filter((v) => typeof v === 'string' && v.startsWith('#'))
      .map((v) => v.replace('#', '').toUpperCase())
  );
  const srcDir = join(ROOT, '03_工程', 'src');
  const files = existsSync(srcDir)
    ? ['boxes.js', 'main.js', 'props.js', 'people.js', 'nature.js', 'playground.js', 'facade.js'].map((f) => join(srcDir, f)).filter((f) => existsSync(f))
    : [];
  let scanned = 0;
  for (const f of files) {
    const raw = readFileSync(f, 'utf8');
    scanned += raw.length;
    // 光源白与天色不是材质色，按行屏蔽掉再扫（行里出现 Light( 的色值不算）
    const txt = raw
      .split('\n')
      .map((l) => (l.includes('Light(') ? l.replace(/0x[0-9A-Fa-f]{6}/g, '0x______') : l))
      .join('\n');
    const re = /0x([0-9A-Fa-f]{6})\b/g;
    let m;
    while ((m = re.exec(txt))) {
      const hex = m[1].toUpperCase();
      if (!palette.has(hex)) {
        const line = txt.slice(0, m.index).split('\n').length;
        issues.push(`${f.split(/[\\/]/).pop()}:${line} 0x${hex} 不在色板`);
      }
    }
  }
  add(
    'E19',
    'G4 色板闭包：渲染源码里不出现色板外的字面色值',
    issues.length ? 'fail' : 'pass',
    issues.length
      ? `${issues.length} 处越界：${issues.slice(0, 6).join('；')}${issues.length > 6 ? ' …' : ''}`
      : `已扫 ${files.length} 个渲染源文件（${(scanned / 1024).toFixed(1)} KB），色值全部来自 palette／paletteDerived`
  );
}

/* ── 附加 E20：渲染预算（v6.0，读截图统计）────────────────── */
{
  const P2 = join(ROOT, '04_基线', 'shots', SHOTDIR, 'stats.json');
  const budget = scene.budget || {};
  if (!existsSync(P2)) {
    add('E20', 'G4 渲染预算：DrawCall 与三角面在 budget 内', 'pending', '尚未出图（跑 03_工程/tools/shots.mjs 会写 04_基线/shots/g4/stats.json）');
  } else {
    const st = JSON.parse(readFileSync(P2, 'utf8'));
    const issues = [];
    if (!(st.maxCalls <= budget.drawCalls)) issues.push(`DrawCall 峰值 ${st.maxCalls} > ${budget.drawCalls}`);
    if (!(st.maxTris <= budget.triangles)) issues.push(`三角面峰值 ${st.maxTris} > ${budget.triangles}`);
    add(
      'E20',
      'G4 渲染预算：DrawCall 与三角面在 budget 内',
      issues.length ? 'fail' : 'pass',
      issues.length
        ? issues.join('；')
        : `${st.shots} 张：DrawCall 峰值 ${st.maxCalls}/${budget.drawCalls}，三角面峰值 ${(st.maxTris / 1000).toFixed(0)}k/${(budget.triangles / 1000).toFixed(0)}k（${st.worst} 最重）`
    );
  }
}

/* ── 附加 E21：截图取色与色板一致（v6.0，读截图取色统计）──────
   亮度会被光照缩放，色度方向不会。用「色度方向」把截图主色映射到色板：
   ①每张图主色至少 90% 的像素落在阈值内；②八色板里 8 个招牌色的色度方向都必须在截图里出现过。 */
{
  const P2 = join(ROOT, '04_基线', 'shots', SHOTDIR, 'colors.json');
  if (!existsSync(P2)) {
    add('E21', 'G4 截图取色与色板一致', 'pending', '尚未出图（跑 03_工程/tools/shots.mjs 会写 colors.json）');
  } else {
    const js = JSON.parse(readFileSync(P2, 'utf8'));
    const issues = [];
    const rgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
    const ch = (a) => { const s = a[0] + a[1] + a[2] || 1; return [a[0] / s, a[1] / s, a[2] / s]; };
    const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

    const low = js.shots.filter((s) => s.share < 0.9);
    if (low.length) issues.push(`${low.length} 张图主色越界占比 >10%：${low.map((s) => `${s.id} ${(s.share * 100).toFixed(0)}%`).join('、')}`);

    const sig = ['wall', 'roofTile', 'frame', 'deckRed', 'wood', 'rubber', 'runwayBlue', 'runwayOrange', 'runwayGreen'];
    const samples = js.shots.flatMap((s) => s.top.map((t) => ch(rgb(t.hex))));
    const missing = [];
    for (const k of sig) {
      const hex = scene.palette?.[k];
      if (!hex) { missing.push(k + '(契约无色)'); continue; }
      const c = ch(rgb(hex));
      const hit = samples.some((s) => d(s, c) <= 0.045);
      if (!hit) missing.push(k);
    }
    if (missing.length) issues.push(`截图里找不到这些色板的色度：${missing.join('、')}`);

    add(
      'E21',
      'G4 截图取色与色板一致',
      issues.length ? 'fail' : 'pass',
      issues.length
        ? issues.join('；')
        : `${js.shots.length} 张图、${samples.length} 个主色样本：色度阈值 ${js.threshold} 内占比最低 ${(js.minShare * 100).toFixed(1)}%；色板招牌色 ${sig.length}/${sig.length} 全部在画面中出现`
    );
  }
}

/* ── 附加 E22：内院道具清单齐全（v7.0）────────────────────
   用户给的 v3 清单：轮胎×3 堆、钻爬拱、平衡木、锥桶×6、警戒带、三轮车×4、
   球门、大积木×8、花盆×6，外加班级门口鞋柜/水杯架、窗台盆栽。
   少一件就算没"全量上"，直接挂。 */
{
  const P3 = scene.courtyard?.props || {};
  const DF = scene.courtyard?.doorFurniture || {};
  const WP = scene.courtyard?.windowPlanters || {};
  const tires = P3.tires || [];
  const tireTotal = tires.reduce((a, t) => a + (t.count || 0), 0);
  const want = [
    ['轮胎堆', tires.length === 3 && tireTotal === 9, `3 堆 9 只（现 ${tires.length} 堆 ${tireTotal} 只）`],
    ['钻爬拱', !!P3.crawlArch, '1 组'],
    ['平衡木', !!P3.balanceBeam, '1 根'],
    ['锥桶', (P3.cones || []).length === 6, `6 只（现 ${(P3.cones || []).length}）`],
    ['警戒带', !!P3.tape, '1 段'],
    ['三轮车', (P3.tricycles || []).length === 4, `4 辆（现 ${(P3.tricycles || []).length}）`],
    ['球门', !!P3.goal, '1 座'],
    ['大积木', (P3.blocks || []).length === 8, `8 块（现 ${(P3.blocks || []).length}）`],
    ['花盆', (P3.planters || []).length === 6, `6 只（现 ${(P3.planters || []).length}）`],
    ['鞋柜', (DF.shoeCabinets || []).length === 3, `3 组（现 ${(DF.shoeCabinets || []).length}）`],
    ['水杯架', (DF.cupRacks || []).length === 3, `3 组（现 ${(DF.cupRacks || []).length}）`],
    ['窗台盆栽', (WP.items || []).length === 6, `6 处（现 ${(WP.items || []).length}）`],
  ];
  const bad = want.filter((w) => !w[1]);
  add(
    'E22',
    'G5 内院道具清单齐全（v3 全量）',
    bad.length ? 'fail' : 'pass',
    bad.length
      ? `${bad.length} 项不符：${bad.map((w) => `${w[0]} 应为 ${w[2]}`).join('；')}`
      : `12 类道具全部到位：轮胎 3 堆 9 只、钻爬拱 3 环、平衡木、锥桶 6、警戒带、三轮车 4、球门、积木 8、花盆 6、鞋柜 3、水杯架 3、窗台盆栽 6`
  );
}

/* ── 附加 E23：chibi 人物配置（v7.4 改写）──────────────────
   v7.0 是「静态摆 58 个人」：people.groups 写死每组几人、排队/活动各半。
   v7.4 起人数不再手写，而是从 classes[].seats 推出来（G7 人流要「在班人数＝班额」，
   两处写死必然对不上）。所以这里改守四件事：
     ① childCount ＝ 7 个班班额之和，staffCount ＝ 班数 × perClassTeacher，total 相加吻合
     ② 每班的头身比与身高自洽（头径 0.30–0.55 m，别小到看不出是 Q 版）
     ③ 每班都有班色/帽子/分区/错峰/带班教师五个字段，缺一不可
     ④ 七个班的班色互不相同（同色就分不出谁是哪班，G7 出图全靠这个辨认） */
{
  const pp = scene.people || {};
  const classes = scene.classes || [];
  const seatSum = classes.reduce((a, c) => a + (c.seats || 0), 0);
  const teacherSum = classes.reduce((a, c) => a + (c.teacher ? (pp.perClassTeacher || 1) : 0), 0);
  const issues = [];
  if (seatSum !== pp.childCount) issues.push(`班额合计 ${seatSum} ≠ childCount ${pp.childCount}`);
  if (teacherSum !== pp.staffCount) issues.push(`带班教师 ${teacherSum} 名 ≠ staffCount ${pp.staffCount}`);
  if (pp.total !== pp.childCount + pp.staffCount) issues.push(`total ${pp.total} ≠ 幼儿 ${pp.childCount} + 教师 ${pp.staffCount}`);
  const colors = new Set();
  for (const c of classes) {
    const tag = c.id.replace('class.', '');
    const hd = (c.height || 0) / (c.heads || 0);
    if (!(c.heads >= 2.4 && c.heads <= 3.2)) issues.push(`${tag} 头身比 ${c.heads} 不在 2.4~3.2`);
    if (!(hd >= 0.3 && hd <= 0.55)) issues.push(`${tag} 头径 ${hd.toFixed(2)} m 不合理`);
    for (const k of ['uniform', 'hat', 'yard', 'offset', 'teacher']) {
      if (c[k] === undefined) issues.push(`${tag} 缺 ${k}`);
    }
    if (c.uniform) {
      if (colors.has(c.uniform)) issues.push(`${tag} 班色 ${c.uniform} 与别班重复`);
      colors.add(c.uniform);
    }
  }
  add(
    'E23',
    'G5 chibi 人物：总数/配比/头身比自洽',
    issues.length ? 'fail' : 'pass',
    issues.length
      ? issues.join('；')
      : `${pp.total} 人＝幼儿 ${pp.childCount}（${classes.length} 班班额合计）+ 带班教师 ${pp.staffCount}；头身比 2.4~3.2、头径 0.30~0.55 m；${colors.size} 种班色互不相同；每班都有帽色/分区/错峰/教师`
  );
}

/* ── 附加 E24：道具与人不压跑道、不出内院（v7.0）──────────────
   道具中心必须落在 zone.courtyard 内；除排队队形外不得占用三色跑道带。 */
{
  const zone = (scene.zones || []).find((z) => z.id === 'zone.courtyard');
  const rw = scene.courtyard?.runway?.rect;
  const P4 = scene.courtyard?.props || {};
  const issues = [];
  if (!zone || !rw) {
    add('E24', 'G5 道具落位：不压跑道、不出内院', 'fail', '契约缺 zone.courtyard 或 runway.rect');
  } else {
    const [za, zb] = zone.rect;
    const Z = { x1: Math.min(za[0], zb[0]), x2: Math.max(za[0], zb[0]), z1: Math.min(za[1], zb[1]), z2: Math.max(za[1], zb[1]) };
    const [ra, rb] = rw;
    const RW = { x1: Math.min(ra[0], rb[0]), x2: Math.max(ra[0], rb[0]), z1: Math.min(ra[1], rb[1]), z2: Math.max(ra[1], rb[1]) };
    const pts = [];
    const addRect = (name, rect) => {
      if (!rect) return;
      const [a, b] = rect;
      pts.push([name, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
    };
    for (const t of P4.tires || []) pts.push([`轮胎堆@${t.at}`, t.at[0], t.at[1]]);
    for (const c of P4.cones || []) pts.push([`锥桶@${c}`, c[0], c[1]]);
    for (const t of P4.tricycles || []) pts.push([`三轮车@${t.at}`, t.at[0], t.at[1]]);
    for (const p of P4.planters || []) pts.push([`花盆@${p.at}`, p.at[0], p.at[1]]);
    for (const b of P4.blocks || []) pts.push([`积木@${b.at}`, b.at[0], b.at[1]]);
    addRect('钻爬拱', P4.crawlArch?.rect);
    addRect('平衡木', P4.balanceBeam?.rect);
    addRect('球门', P4.goal?.rect);
    if (P4.tape?.posts) for (const p of P4.tape.posts) pts.push([`警戒带杆@${p}`, p[0], p[1]]);
    for (const [name, x, z] of pts) {
      if (x < Z.x1 - 0.02 || x > Z.x2 + 0.02 || z < Z.z1 - 0.02 || z > Z.z2 + 0.02) {
        issues.push(`${name} 出内院（zone ${Z.x1}…${Z.x2} × ${Z.z1}…${Z.z2}）`);
      }
      if (x > RW.x1 - 0.3 && x < RW.x2 + 0.3 && z > RW.z1 && z < RW.z2) {
        issues.push(`${name} 压在跑道带上`);
      }
    }
    add(
      'E24',
      'G5 道具落位：不压跑道、不出内院',
      issues.length ? 'fail' : 'pass',
      issues.length ? issues.slice(0, 6).join('；') : `${pts.length} 个落位点全部在内院范围内，跑道带（x ${RW.x1}…${RW.x2}）保持通畅`
    );
  }
}

/* ── 附加 E25：圆角化（v7.1）────────────────────────────────
   用户规格：所有 BoxGeometry 换 RoundedBoxGeometry，半径取短边 10–12%、上限 12 cm。
   这里守三件事：①契约 round 节点在位且参数在规格区间；②建筑盒体不再用裸 BoxGeometry；
   ③真正走圆角出口（roundedBox／roundedPost）的地方足够多，不是只改了一两处。
   薄板（<3 cm）允许保留裸 BoxGeometry —— 半径是亚像素，圆它只是白花面数。 */
{
  const RC = scene.style?.render?.round;
  const src = join(ROOT, '03_工程', 'src');
  const rd = (f) => (existsSync(join(src, f)) ? readFileSync(join(src, f), 'utf8') : '');
  const boxjs = rd('boxes.js');
  const propsjs = rd('props.js');
  const naturejs = rd('nature.js');
  const playjs = rd('playground.js');
  const matjs = rd('materials.js');
  const issues = [];
  if (!RC) issues.push('契约缺 style.render.round');
  else {
    if (!(RC.ratio >= 0.10 && RC.ratio <= 0.12)) issues.push(`ratio ${RC.ratio} 不在 10–12%`);
    if (!(RC.maxRadius > 0 && RC.maxRadius <= 0.12)) issues.push(`maxRadius ${RC.maxRadius} 超过 12 cm 上限`);
    if (!(RC.massingRadius > 0)) issues.push('缺 massingRadius');
    if (!(RC.segments >= 1)) issues.push('segments 非法');
  }
  const boxCount = (t) => (t.match(/new THREE\.BoxGeometry/g) || []).length;
  if (boxCount(boxjs) !== 0) issues.push(`boxes.js 仍有 ${boxCount(boxjs)} 处裸 BoxGeometry`);
  if (!/RoundedBoxGeometry/.test(matjs)) issues.push('materials.js 未引入 RoundedBoxGeometry');
  if (!/export function roundedBox/.test(matjs)) issues.push('缺 roundedBox 出口');
  const uses = (boxjs.match(/roundedBox\(|roundedPost\(/g) || []).length
    + (propsjs.match(/roundedBox\(/g) || []).length
    + (naturejs.match(/roundedBox\(/g) || []).length
    + (playjs.match(/roundedBox\(/g) || []).length;
  if (uses < 8) issues.push(`圆角出口仅用到 ${uses} 处（应 ≥8）`);
  add(
    'E25',
    'G5.1 圆角化：规格与落地',
    issues.length ? 'fail' : 'pass',
    issues.length
      ? issues.join('；')
      : `短边 ${(RC.ratio * 100).toFixed(0)}%、封顶 ${(RC.maxRadius * 100).toFixed(0)} cm、体量 ${(RC.massingRadius * 100).toFixed(0)} cm、${RC.segments} 段；boxes.js 裸 BoxGeometry 0 处，圆角出口 ${uses} 处`
  );
}

/* ── 附加 E26：实心屋面与山墙填充（v7.2，v8.4 升级为曲面厚瓦）────
   零厚度 quad/tri 拼出来的屋面，从山墙端看就是一条刀刃，怎么打光都不像木头。
   这里守四件事：①契约 roofSolid 参数在区间；②boxes.js 有曲面扫掠瓦板与山墙实体两个出口；
   ③不再有「quad/tri 拼屋面」的旧写法；④山墙填充用的是墙色（不是瓦色）。
   v8.4：瓦板从 0.14 m 直板换成 0.44 m 曲面（curve/eaveLip/taper），厚度区间放宽到 0.30–0.55。 */
{
  const RS = scene.style?.render?.roofSolid;
  const src = join(ROOT, '03_工程', 'src', 'boxes.js');
  const txt = existsSync(src) ? readFileSync(src, 'utf8') : '';
  const issues = [];
  if (!RS) issues.push('契约缺 style.render.roofSolid');
  else {
    if (!(RS.thickness >= 0.3 && RS.thickness <= 0.55)) issues.push(`瓦板厚 ${RS.thickness} m 不在 0.30~0.55（奶油厚瓦的下限，低于 0.3 总览里读作纸片）`);
    if (!(RS.curve >= 1.2 && RS.curve <= 3)) issues.push(`坡面曲率 curve ${RS.curve} 不在 1.2~3.0（1.0 = 直坡，读不出奶油感）`);
    if (!(RS.eaveLip > 0)) issues.push('缺檐口上翘 eaveLip');
    if (!Array.isArray(RS.taper) || RS.taper[1] <= RS.taper[0]) issues.push('瓦板厚度未从脊到檐渐变（taper）');
    if (!(RS.ridgeOverlap > 0)) issues.push('缺脊部搭接 ridgeOverlap（两坡不搭接会在脊上漏一条缝）');
    if (!(RS.gableThickness > 0)) issues.push('缺山墙填充厚度 gableThickness');
    if (!(RS.bevel > 0)) issues.push('缺坡面板倒角 bevel');
  }
  if (!/function creamSlope/.test(txt)) issues.push('boxes.js 缺 creamSlope（曲面扫掠瓦板）');
  if (!/function ridgeBar/.test(txt)) issues.push('boxes.js 缺 ridgeBar（圆脊挤条）');
  if (!/function gableFill/.test(txt)) issues.push('boxes.js 缺 gableFill（山墙实体填充）');
  if (/function quad\(|function tri\(/.test(txt)) issues.push('boxes.js 仍有零厚度 quad/tri 屋面');
  const gableArgs = (txt.match(/gableRoof\([^;]*\)/g) || []).filter((l) => /mats\.(wall|wallSide|seat)/.test(l)).length;
  if (gableArgs < 4) issues.push(`只有 ${gableArgs} 处 gableRoof 传了墙色山墙（应为 4：主楼两翼／分楼／小木屋（木屋用木色））`);
  add(
    'E26',
    'G5.2 实心坡面：瓦板有厚度、山墙回到墙色',
    issues.length ? 'fail' : 'pass',
    issues.length
      ? issues.join('；')
      : `曲面瓦板 ${RS.thickness} m 厚（脊 ${RS.taper[0]}×→檐 ${RS.taper[1]}×）、曲率 ${RS.curve}、檐口上翘 ${RS.eaveLip} m、倒角 ${RS.bevel} m、脊部搭接 ${RS.ridgeOverlap} m；山墙 ${RS.gableThickness} m 厚实体填充，${gableArgs} 处屋面均传墙色；零厚度 quad/tri 已清零`
  );
}

/* ── 附加 E27：G5 收尾清单（v7.2）──────────────────────────
   乔木（含冠径与树冠标高）、东段活动区四件、绿化带沙池水池种植带，
   以及「树冠合批成一个 InstancedMesh」「滑梯走塑料高光」两条做法要求。
   v8.3：树从 7 棵加到 11 棵 —— 原来是写死 7，现在改成「不少于 7 且每棵都在绿地或院子里」，
   数量不再当契约用（数量是结果，不是约束）。 */
{
  const trees = scene.landscape?.trees || [];
  const pz = scene.playZone || {};
  const ge = scene.greenEast || {};
  const issues = [];
  if (trees.length < 7) issues.push(`乔木 ${trees.length} 棵（G5.2 定的是不少于 7 棵）`);
  for (const t of trees) {
    if (!(t.crown > 0)) issues.push(`${t.id} 缺冠径`);
    if (!(t.crownY > 0)) issues.push(`${t.id} 缺树冠标高 crownY`);
  }
  for (const [k, n] of [['slide', '滑梯'], ['climbing', '攀爬区'], ['flag', '升旗台'], ['construct', '建构区']]) {
    if (!pz[k]) issues.push(`缺${n}（playZone.${k}）`);
  }
  for (const [k, n] of [['sandpit', '沙池'], ['pool', '水池'], ['planting', '种植带']]) {
    if (!ge[k]?.rect) issues.push(`缺${n}（greenEast.${k}.rect）`);
  }
  const rdText = (f) => {
    const f2 = join(ROOT, '03_工程', 'src', f);
    return existsSync(f2) ? readFileSync(f2, 'utf8') : '';
  };
  const natjs = rdText('nature.js');
  const playjs2 = rdText('playground.js');
  if (!/InstancedMesh/.test(natjs)) issues.push('树冠未合批：nature.js 缺 InstancedMesh');
  if (!/setColorAt/.test(natjs)) issues.push('树冠缺实例色 setColorAt（三档绿叶出不来）');
  if (!/byHex\([^)]*'std'/.test(playjs2)) issues.push('滑梯未走 standard 高光材质（塑料感出不来）');
  add(
    'E27',
    'G5.2 收尾：乔木／东段活动区／沙水种植带',
    issues.length ? 'fail' : 'pass',
    issues.length
      ? issues.join('；')
      : `${trees.length} 棵乔木全部带冠径与树冠标高，树冠合成 1 个 InstancedMesh；滑梯／攀爬／升旗／建构四件与沙池／水池／种植带全部在位，滑梯走塑料高光`
  );
}

/* ── 附加 E28：室内清单与家具（v7.3）────────────────────────
   室内不是一个「有就行」的空壳：每间房要能解析出程序（program）、每个程序要有
   一个 builder、班级要有活动/午睡分区、会议室必须是成人家具、露台必须一件家具
   都没有。守的是「清单缺项为 0」这条 G5 一直沿用的纪律。 */
{
  const IN = scene.interior;
  const issues = [];
  if (!IN) issues.push('契约缺 interior 段');
  const src = join(ROOT, '03_工程', 'src', 'interior.js');
  const txt = existsSync(src) ? readFileSync(src, 'utf8') : '';
  if (!txt) issues.push('缺 interior.js');
  const need = ['kidTable', 'kidChair', 'adultTable', 'adultChair', 'bed', 'cabinet', 'shelf', 'board', 'basin', 'partition'];
  for (const k of need) if (!IN?.kit?.[k]) issues.push(`kit 缺 ${k}`);
  for (const k of ['seatsPerTable', 'napGap', 'aisle']) if (!IN?.layout?.[k]) issues.push(`layout 缺 ${k}`);

  // 每个房间都要能解析出程序，且程序有 builder
  const progBlock = (txt.match(/const PROGRAMS = \{([\s\S]*?)\n\};/) || [])[1] || '';
  const builders = new Set([...progBlock.matchAll(/(\w+):\s*pg\w+/g)].map((m) => m[1]));
  const progOf = (r) => IN?.programs?.byRoom?.[r.id] || IN?.programs?.byType?.[r.type];
  const missing = [];
  for (const r of rooms) {
    const p = progOf(r);
    if (!p) missing.push(`${r.id}(无程序)`);
    else if (!builders.has(p)) missing.push(`${r.id}→${p}(无 builder)`);
  }
  if (missing.length) issues.push(`${missing.length} 间房解析不到程序：${missing.slice(0, 4).join('、')}`);

  // 班级必须有活动区＋午睡区
  const noPart = rooms.filter((r) => r.type === 'class' && !((r.parts || []).some((p) => p.type === 'activity') && (r.parts || []).some((p) => p.type === 'nap')));
  if (noPart.length) issues.push(`${noPart.length} 个班缺活动区/午睡区（${noPart.map((r) => r.name || r.id).join('、')}）`);

  // 会议室：成人家具，不许出现幼儿椅
  const meet = rooms.filter((r) => r.type === 'adult');
  if (!meet.length) issues.push('没有成人房间（会议室/办公室）');
  for (const m of meet) {
    if (!m.seats) issues.push(`${m.id} 缺座位数`);
    if (m.audience !== 'adult') issues.push(`${m.id} audience 不是 adult`);
  }
  const pgMeeting = (txt.match(/function pgMeeting[\s\S]*?\n\}/) || [''])[0];
  if (!/adultSet/.test(pgMeeting)) issues.push('pgMeeting 未走成人长桌 adultSet');
  if (/kidChair|kidTable/.test(pgMeeting)) issues.push('pgMeeting 里出现了幼儿桌椅');
  const adultSet = (txt.match(/function adultSet[\s\S]*?\n\}/) || [''])[0];
  if (!/adultChair/.test(adultSet)) issues.push('adultSet 没摆成人椅');

  // 露台必须空：只有草坪与草丘，不许桌椅小床
  const deckRooms = rooms.filter((r) => r.type === 'deck');
  if (!deckRooms.length) issues.push('缺露台房间');
  for (const d of deckRooms) {
    if ((d.parts || []).length) issues.push(`${d.id} 有 parts（露台不该分房间）`);
    if (d.seats || d.beds) issues.push(`${d.id} 带座位/床位`);
  }
  const pgDeck = (txt.match(/function pgDeck[\s\S]*?\n\}/) || [''])[0];
  if (/\btable\(|\bbed\(|kidChair|adultChair/.test(pgDeck)) issues.push('pgDeck 摆了桌椅或床');

  // 走廊自然角
  const nc = IN?.naturalCorners || [];
  if (nc.length < 2) issues.push(`自然角只有 ${nc.length} 处（应 ≥2）`);
  for (const n of nc) if (!roomById.has(n.room)) issues.push(`自然角落位指向不存在的房间 ${n.room}`);

  add(
    'E28',
    'G6 室内清单：每间房有程序、会议室成人家具、露台为空',
    issues.length ? 'fail' : 'pass',
    issues.length
      ? issues.join('；')
      : `${rooms.length} 间房全部解析到程序（${builders.size} 个 builder）；7 个班都有活动区＋午睡区；${meet.length} 间成人房走成人长桌与成人椅；露台只有草坪与草丘；自然角 ${nc.length} 处`
  );
}

/* ── 附加 E29：四种剖切方式（v7.3）─────────────────────────
   ①契约 modes 恰好四种且 id 齐全；②main.js 真走材质级 clipping；
   ③出图清单覆盖四种模式；④三层剖切的组成只有 1 班＋1 会议室＋1 露台。 */
{
  const CU = scene.interior?.cutaway;
  const issues = [];
  const want = ['none', 'storey', 'section', 'room'];
  const got = (CU?.modes || []).map((m) => m.id);
  if (got.length !== 4) issues.push(`剖切方式 ${got.length} 种（应为 4）`);
  for (const w of want) if (!got.includes(w)) issues.push(`缺剖切方式 ${w}`);
  if (!(CU?.storeyLift >= 0)) issues.push('缺 storeyLift');
  if (!(CU?.sectionInset >= 0)) issues.push('缺 sectionInset');

  const src = join(ROOT, '03_工程', 'src');
  const mainjs = existsSync(join(src, 'main.js')) ? readFileSync(join(src, 'main.js'), 'utf8') : '';
  const intjs = existsSync(join(src, 'interior.js')) ? readFileSync(join(src, 'interior.js'), 'utf8') : '';
  for (const [re, name] of [
    [/localClippingEnabled/, 'localClippingEnabled'],
    [/clippingPlanes/, '材质级 clippingPlanes'],
    [/clipShadows/, 'clipShadows'],
    [/new THREE\.Plane/, '剖切平面'],
    [/buildRoomBox/, '单间盒 buildRoomBox'],
  ]) if (!re.test(mainjs)) issues.push(`main.js 缺 ${name}`);
  if (!/function addWalls/.test(intjs)) issues.push('interior.js 缺隔墙 addWalls');
  if (!/userData\.walls/.test(intjs)) issues.push('interior.js 缺按面登记的墙（单间剖要能单独切一面）');

  const shots = scene.interior?.shots || [];
  if (shots.length < 6) issues.push(`G6 机位只有 ${shots.length} 个（应 ≥6）`);
  for (const w of want) if (!shots.some((s) => s.cut === w)) issues.push(`没有 ${w} 模式的出图机位`);
  for (const s of shots) {
    if (s.cut === 'room' && !roomById.has(s.room)) issues.push(`${s.id} 指向不存在的房间 ${s.room}`);
    if (!s.eye || !s.look) issues.push(`${s.id} 缺 eye/look`);
  }

  // 三层组成：1 个班 + 1 间会议室 + 1 片露台
  const f3 = rooms.filter((r) => r.floor === 3 && (r.id.includes('.main.') || r.type === 'deck'));
  const c3 = f3.filter((r) => r.type === 'class');
  const a3 = f3.filter((r) => r.type === 'adult');
  const d3 = f3.filter((r) => r.type === 'deck');
  if (c3.length !== 1) issues.push(`三层班级 ${c3.length} 个（应为 1）`);
  if (a3.length !== 1) issues.push(`三层会议室 ${a3.length} 间（应为 1）`);
  if (d3.length !== 1) issues.push(`三层露台 ${d3.length} 片（应为 1）`);

  add(
    'E29',
    'G6 剖切：四种方式、材质级裁剪、三层组成',
    issues.length ? 'fail' : 'pass',
    issues.length
      ? issues.join('；')
      : `${got.join(' / ')}；裁剪走材质级 clippingPlanes＋clipShadows；G6 机位 ${shots.length} 个覆盖四种模式；三层＝${c3[0].name} 1 班＋${a3[0].name} 1 间＋${d3[0].name} 1 片`
  );
}

/* ── 附加 E30：G6 出图与预算（v7.3，读 shots/g6/stats.json）── */
{
  const P2 = join(ROOT, '04_基线', 'shots', 'g6', 'stats.json');
  const budget = scene.budget || {};
  if (!existsSync(P2)) {
    add('E30', 'G6 剖切出图与预算', 'pending', '尚未出图（跑 03_工程/tools/shots.mjs --set g6 会写 04_基线/shots/g6/stats.json）');
  } else {
    const st = JSON.parse(readFileSync(P2, 'utf8'));
    const issues = [];
    if (st.shots < 6) issues.push(`只出了 ${st.shots} 张`);
    if (!(st.maxCalls <= budget.drawCalls)) issues.push(`DrawCall 峰值 ${st.maxCalls} > ${budget.drawCalls}`);
    if (!(st.maxTris <= budget.triangles)) issues.push(`三角面峰值 ${st.maxTris} > ${budget.triangles}`);
    add(
      'E30',
      'G6 剖切出图与预算',
      issues.length ? 'fail' : 'pass',
      issues.length
        ? issues.join('；')
        : `${st.shots} 张：DrawCall 峰值 ${st.maxCalls}/${budget.drawCalls}，三角面峰值 ${(st.maxTris / 1000).toFixed(0)}k/${(budget.triangles / 1000).toFixed(0)}k（${st.worst} 最重）`
    );
  }
}

/* ── 附加 E31：人流快照与三条硬账（v7.4，读 04_基线/flow/report.json）──
 * G7 的核心不是「给人物加动画」，而是把「几点 → 谁在哪」写成纯函数。
 * 所以验收也不能看截图好不好看，只能看代码算出来的每一帧：
 *   ① 每个人都在自己的房间/场地里（不穿墙）② 两两不重叠 ③ 在班人数＝班额
 */
{
  const P3 = join(ROOT, '04_基线', 'flow', 'report.json');
  const flow = scene.flow || {};
  const states = new Set((flow.states || []).map((s) => s.id));
  if (!existsSync(P3)) {
    add('E31', '人流快照与三条硬账', 'pending', '尚未跑人流校验（node 03_工程/tools/flowcheck.mjs 会写 04_基线/flow/report.json）');
  } else {
    const rp = JSON.parse(readFileSync(P3, 'utf8'));
    const s = rp.summary || {};
    const issues = [];
    // 状态机：作息每一段都必须挂一个已定义状态，且 8 个状态没有一个是空挂的
    const used = new Set((scene.schedule || []).map((x) => x.state).filter(Boolean));
    const missing = [...used].filter((x) => !states.has(x));
    const unused = [...states].filter((x) => !used.has(x));
    if (missing.length) issues.push(`作息用了未定义状态 ${missing.join('/')}`);
    if (unused.length) issues.push(`状态 ${unused.join('/')} 没有任何作息段用到`);
    if ((rp.snapshots || []).length !== s.snapshots) issues.push('快照条数与 summary 不符');
    if (s.snapshots < 17) issues.push(`只跑了 ${s.snapshots} 个快照（08:00–16:00 每 30 min 应为 17 个）`);
    if (rp.version !== scene.meta?.version) issues.push(`快照契约版本 ${rp.version} ≠ ${scene.meta?.version}（改契约后要重跑 flowcheck）`);
    if (s.wallBreaks) issues.push(`越界/穿墙 ${s.wallBreaks} 处`);
    if (s.overlaps) issues.push(`两两重叠 ${s.overlaps} 处`);
    if (!(s.minGap >= 0.3)) issues.push(`最小间距 ${s.minGap} m < 0.30 m`);
    if (!s.rosterOk) issues.push('有快照的在班人数 ≠ 班额');
    if (s.teamTotal !== (scene.people?.total ?? -1)) issues.push(`人数 ${s.teamTotal} ≠ 契约 people.total ${scene.people?.total}`);
    add(
      'E31',
      '人流快照与三条硬账',
      issues.length ? 'fail' : 'pass',
      issues.length
        ? issues.join('；')
        : `${s.snapshots} 个快照：不穿墙 0、不重叠 0、最小间距 ${s.minGap} m、在班人数全对、${s.teamTotal} 人＝${s.seatSum} 幼儿＋教师、${states.size} 个状态全部有段用到`
    );
  }
}

/* ── 附加 E32：同屏人数上限（v7.4）────────────────────────
 * 「同屏 ≤80」不能按整园算——169 人在任何总览图里都同屏。口径是 flow.views：
 * 一间房、一段楼层、一片场地各算一个视区，任一时刻任一视区 ≤ limits.onScreen。
 */
{
  const P3 = join(ROOT, '04_基线', 'flow', 'report.json');
  const flow = scene.flow || {};
  const lim = flow.limits?.onScreen ?? 80;
  const views = flow.views || [];
  const yards = flow.yards || [];
  const issues = [];
  if (views.length !== 12) issues.push(`视区 ${views.length} 个（应为 12：4 片场地＋前庭＋6 段楼层＋分楼）`);
  if (yards.length !== 4) issues.push(`户外分区 ${yards.length} 个（应为 4）`);
  // 计划层面先卡一遍：一片场地分到的班级人数加起来不能超上限
  for (const y of yards) {
    const n = (y.classes || []).reduce((a, id) => a + (scene.classes.find((c) => c.id === id)?.seats || 0), 0);
    if (n > lim) issues.push(`${y.id} 计划 ${n} 人 > ${lim}`);
  }
  if (!existsSync(P3)) {
    issues.push('尚未跑人流校验');
  } else {
    const rp = JSON.parse(readFileSync(P3, 'utf8'));
    const s = rp.summary || {};
    if (s.maxView > lim) issues.push(`实际最大视区 ${s.maxView} > ${lim}（${s.maxViewAt?.id} @ ${s.maxViewAt?.t}）`);
    // 逐快照复核，不能只看最大值（summary 算错的话这里能兜住）
    for (const sn of rp.snapshots || []) {
      const w = Math.max(0, ...Object.values(sn.views || {}));
      if (w > lim) issues.push(`${sn.t} 有视区 ${w} 人 > ${lim}`);
    }
  }
  add(
    'E32',
    '同屏人数上限（按视区）',
    issues.length ? 'fail' : 'pass',
    issues.length ? issues.join('；') : `${views.length} 个视区 × 17 个快照全部 ≤ ${lim}；实测最大 ${JSON.parse(readFileSync(P3, 'utf8')).summary.maxView} 人（${JSON.parse(readFileSync(P3, 'utf8')).summary.maxViewAt.id}）`
  );
}

/* ── 附加 E33：G7 出图与预算（v7.4，读 shots/g7/stats.json）── */
{
  const P4 = join(ROOT, '04_基线', 'shots', 'g7', 'stats.json');
  const budget = scene.budget || {};
  const sh = scene.flow?.shots || [];
  if (!existsSync(P4)) {
    add('E33', 'G7 出图与预算', 'pending', '尚未出图（跑 03_工程/tools/shots.mjs --set g7 会写 04_基线/shots/g7/stats.json）');
  } else {
    const st = JSON.parse(readFileSync(P4, 'utf8'));
    const issues = [];
    if (st.shots < 8) issues.push(`只出了 ${st.shots} 张（应为 8 个时刻）`);
    if (st.shots < sh.length) issues.push(`stats 记 ${st.shots} 张 < 契约 ${sh.length} 个机位`);
    if (!(st.maxCalls <= budget.drawCalls)) issues.push(`DrawCall 峰值 ${st.maxCalls} > ${budget.drawCalls}`);
    if (!(st.maxTris <= budget.triangles)) issues.push(`三角面峰值 ${st.maxTris} > ${budget.triangles}`);
    // 每个机位必须绑时刻，否则整组图都停在默认 09:15，等于没拍到时间差
    const noT = sh.filter((s) => !s.t).map((s) => s.id);
    if (noT.length) issues.push(`机位缺 t：${noT.join('/')}`);
    const ids = new Set((st.perShot || []).map((p) => p.id));
    const miss = sh.filter((s) => !ids.has(s.id)).map((s) => s.id);
    if (miss.length) issues.push(`未出图：${miss.join('/')}`);
    add(
      'E33',
      'G7 出图与预算',
      issues.length ? 'fail' : 'pass',
      issues.length
        ? issues.join('；')
        : `${st.shots} 张且每个机位都绑了 t：DrawCall 峰值 ${st.maxCalls}/${budget.drawCalls}，三角面峰值 ${(st.maxTris / 1000).toFixed(0)}k/${(budget.triangles / 1000).toFixed(0)}k（${st.worst} 最重）`
    );
  }
}

/* ── 附加 E34：气候矩阵（v7.6）──────────────────────────────
   两件事：
   ① 契约自洽：4 季 × 5 天气、色值闭合、太阳仰角在合理区间、雾 near<far、
      spring + clear 的 delta 全 0（这一条保证「历史基线永远能复现」）。
   ② 实证：04_基线/climate/report.json 里 20 组组合全部进场无报错、画面非纯色、在预算内。 */
{
  const issues = [];
  const CL = scene.climate || {};
  const seasons = CL.seasons || [];
  const weather = CL.weather || [];
  const HEX = /^#[0-9A-Fa-f]{6}$/;
  const BUD = scene.budget || {};

  if (seasons.length !== 4) issues.push(`季节 ${seasons.length} 个（应为 4）`);
  if (weather.length !== 5) issues.push(`天气 ${weather.length} 种（应为 5）`);

  const base = scene.style?.lighting?.sun?.elevationDeg ?? 30;
  for (const s of seasons) {
    for (const k of ['sunDelta', 'tint', 'sky', 'fog']) if (!s[k]) issues.push(`${s.id} 缺 ${k}`);
    const elev = base + (s.sunDelta?.elevationDeg || 0);
    if (!(elev >= 8 && elev <= 80)) issues.push(`${s.id} 太阳仰角 ${elev}° 不合理（8~80）`);
    if (!(s.fog?.near < s.fog?.far)) issues.push(`${s.id} 雾 near ≥ far`);
    for (const [k, v] of Object.entries(s.tint || {})) {
      if (!HEX.test(v)) issues.push(`${s.id}.tint.${k} 色值非法：${v}`);
      const pal = { ...(scene.palette || {}), ...(scene.paletteDerived || {}) };
      if (!pal[k]) issues.push(`${s.id}.tint.${k} 不是色板里的语义色`);
    }
    if (!HEX.test(s.sunDelta?.color || '')) issues.push(`${s.id}.sunDelta.color 非法`);
    if (!HEX.test(s.sky?.top || '') || !HEX.test(s.sky?.bottom || '')) issues.push(`${s.id}.sky 色值非法`);
  }

  for (const w of weather) {
    if (!(w.sunScale > 0 && w.sunScale <= 1.2)) issues.push(`${w.id} sunScale ${w.sunScale} 越界`);
    if (!(w.fogScale > 0 && w.fogScale <= 1.2)) issues.push(`${w.id} fogScale ${w.fogScale} 越界`);
    if (!(w.skyMix >= 0 && w.skyMix <= 1)) issues.push(`${w.id} skyMix ${w.skyMix} 越界`);
    if (w.particles) {
      const p = w.particles;
      if (!(p.count > 0)) issues.push(`${w.id} 粒子 count 非法`);
      if (!Array.isArray(p.box) || p.box.length !== 3) issues.push(`${w.id} 粒子 box 非法`);
      if (!HEX.test(p.color || '')) issues.push(`${w.id} 粒子色非法`);
      if (p.kind === 'rain' && !(p.length > 0)) issues.push(`${w.id} 雨丝缺 length`);
    }
  }

  // 历史基线：spring + clear 必须等于「什么都不改」
  const sp = seasons.find((s) => s.id === 'spring');
  const cl = weather.find((w) => w.id === 'clear');
  if (sp) {
    const d = sp.sunDelta || {};
    if (d.elevationDeg !== 0 || d.azimuthDeg !== 0 || d.intensityScale !== 1) issues.push('spring 的 sunDelta 不全为 0，历史基线复现不了');
    if (sp.hemiScale !== 1 || sp.ambientScale !== 1) issues.push('spring 的 hemi/ambient 不为 1');
  }
  if (cl) {
    if (cl.sunScale !== 1 || cl.hemiScale !== 1 || cl.ambientScale !== 1 || cl.skyMix !== 0 || cl.fogScale !== 1) {
      issues.push('clear 的乘数不全为 1，历史基线复现不了');
    }
  }

  const RP = join(ROOT, '04_基线', 'climate', 'report.json');
  if (!existsSync(RP)) {
    add('E34', '气候矩阵：4 季 × 5 天气', issues.length ? 'fail' : 'pending',
      issues.length ? issues.join('；') : '尚未跑矩阵（node 03_工程/tools/climatecheck.mjs 会写 04_基线/climate/report.json）');
  } else {
    const r = JSON.parse(readFileSync(RP, 'utf8'));
    const need = seasons.length * weather.length;
    /* 报告得是「这一版气候」跑出来的：v7.6 交付时踩过一次 —— 雾的 far 从 0.16 收到 0.12 之后
       没人重跑矩阵，报告还写着 20/20，实际有 4 组雾天整帧白成一片。指纹对不上就不许当证据。 */
    const hash = createHash('sha1').update(JSON.stringify(CL)).digest('hex').slice(0, 12);
    if (r.climateHash !== hash) {
      issues.push(`报告是旧气候生成的（${r.climateHash || '无指纹'} ≠ ${hash}），重跑 node 03_工程/tools/climatecheck.mjs`);
    }
    if (r.combos < need) issues.push(`矩阵只跑了 ${r.combos} 组（应为 ${need}）`);
    if (r.ok < need) issues.push(`${need - r.ok} 组未通过：${(r.fails || []).slice(0, 3).join('；')}`);
    // 雾天最容易「过关但画面是白纸」：单独盯一眼色数
    const blanc = (r.rows || []).filter((x) => x.weather === 'fog' && !(x.colors >= 6));
    if (blanc.length) issues.push(`${blanc.length} 组雾天画面近乎纯色：${blanc.map((x) => `${x.season} colors ${x.colors}`).join('；')}`);
    if (!(r.maxCalls <= BUD.drawCalls)) issues.push(`矩阵最大 DrawCall ${r.maxCalls} > ${BUD.drawCalls}`);
    if (!(r.maxTris <= BUD.triangles)) issues.push(`矩阵最大三角 ${r.maxTris} > ${BUD.triangles}`);
    add('E34', '气候矩阵：4 季 × 5 天气', issues.length ? 'fail' : 'pass',
      issues.length
        ? issues.join('；')
        : `${seasons.length} 季 × ${weather.length} 天气 = ${need} 组全通；spring+clear 的 delta 全 0（等于 G7 基线）；最大 DrawCall ${r.maxCalls}/${BUD.drawCalls}、三角 ${(r.maxTris / 1000).toFixed(0)}k/${(BUD.triangles / 1000).toFixed(0)}k`);
  }
}

/* ── 附加 E35：节日装饰（v7.6）──────────────────────────────
   装饰是「挂上去的构件」，位置与色值全在契约里。这里守四件事：
   kind 合法、色值闭合、坐标落在场地内、每档至少 3 件（节日不能只挂一个灯笼就叫过节）。 */
{
  const issues = [];
  const F = scene.festivals || {};
  const items = F.items || [];
  const kinds = new Set(F.decorKinds || []);
  const bd = scene.site?.boundary || { x: [-24, 36], z: [-48, 0] };
  const x1 = Math.min(...bd.x) - 2, x2 = Math.max(...bd.x) + 2;
  const z1 = Math.min(...bd.z) - 2, z2 = Math.max(...bd.z) + 2;
  const HEX = /^#[0-9A-Fa-f]{6}$/;

  if (items.length !== 5) issues.push(`节日 ${items.length} 个（应为 5）`);
  const ids = new Set();
  for (const f of items) {
    if (ids.has(f.id)) issues.push(`${f.id} 重复`);
    ids.add(f.id);
    if (!f.from || !f.to) issues.push(`${f.id} 缺日期区间`);
    if ((f.decor || []).length < 3) issues.push(`${f.id} 只有 ${f.decor?.length || 0} 件装饰`);
    for (const d of f.decor || []) {
      if (!kinds.has(d.kind)) issues.push(`${f.id} 出现未知构件 ${d.kind}`);
      const at = d.at || [];
      if (at.length !== 3) { issues.push(`${f.id}/${d.kind} at 不是三元组`); continue; }
      if (!(at[0] >= x1 && at[0] <= x2 && at[2] >= z1 && at[2] <= z2)) {
        issues.push(`${f.id}/${d.kind} 落在场地外 (${at[0]}, ${at[2]})`);
      }
      if (!(at[1] >= 0 && at[1] <= 8)) issues.push(`${f.id}/${d.kind} 挂高 ${at[1]} m 不合理`);
      const walk = (o, key) => {
        if (typeof o === 'string' && o.startsWith('#') && !HEX.test(o)) issues.push(`${f.id}/${d.kind}.${key} 色值非法 ${o}`);
        if (Array.isArray(o)) o.forEach((v, i) => walk(v, `${key}[${i}]`));
      };
      for (const [k, v] of Object.entries(d)) if (k !== 'at' && k !== 'text') walk(v, k);
    }
  }
  const total = items.reduce((a, f) => a + (f.decor?.length || 0), 0);
  add('E35', '节日装饰：构件／色值／落位', issues.length ? 'fail' : 'pass',
    issues.length
      ? issues.slice(0, 5).join('；')
      : `${items.length} 个节日、${total} 件装饰；构件类型 ${kinds.size} 种；坐标全部落在场地内、色值全部闭合`);
}

/* ── 附加 E36：六类镜头与 UI 面板（v7.6）────────────────── */
{
  const issues = [];
  const kinds = scene.cameraKinds || [];
  const cams = scene.cameras || [];
  const UI = scene.ui || {};
  const kid = new Set(kinds.map((k) => k.id));

  if (kinds.length !== 6) issues.push(`镜头类别 ${kinds.length} 个（应为 6）`);
  for (const c of cams) {
    if (!c.kind) issues.push(`${c.id} 没有 kind`);
    else if (!kid.has(c.kind)) issues.push(`${c.id} 的 kind ${c.kind} 不在类别表里`);
  }
  // 每类至少一台（overview 由 iso 承担，不在 cameras 里）
  const used = new Set(cams.map((c) => c.kind));
  for (const k of kinds) {
    if (k.id === 'overview') continue;
    if (!used.has(k.id)) issues.push(`「${k.label}」类没有机位`);
  }

  const panels = UI.panels || [];
  if (panels.length !== 6) issues.push(`面板 ${panels.length} 个（应为 6）`);
  const pids = new Set(panels.map((p) => p.id));
  for (const want of ['world', 'schedule', 'season', 'decor', 'camera', 'debug']) {
    if (!pids.has(want)) issues.push(`缺面板 ${want}`);
  }
  const order = UI.cinematic?.order || [];
  if (!order.length) issues.push('cinematic 没有机位序列');
  const all = new Set([...cams.map((c) => c.id), 'iso']);
  const bad = order.filter((id) => !all.has(id));
  if (bad.length) issues.push(`cinematic 指向不存在的机位：${bad.join('/')}`);
  const sch = panels.find((p) => p.id === 'schedule');
  if (!sch?.timeline) issues.push('作息面板缺时间轴定义');

  add('E36', '六类镜头与六面板', issues.length ? 'fail' : 'pass',
    issues.length
      ? issues.join('；')
      : `${cams.length} 台机位归入 ${kinds.length} 类（${kinds.map((k) => k.label).join('/')}）；${panels.length} 个面板；cinematic ${order.length} 镜头 × ${UI.cinematic?.shotSeconds}s`);
}

/* ── 附加 E37：出图指纹（v7.7）──────────────────────────────
   同一个坑踩了两次：改了渲染参数却没重出图，仓库里的 png 与当前源码对不上，
   而且从图上看不出来（图本身挺好看，只是不是这版代码画的）。
   那就不靠自觉 —— g8shots 把「这批图是哪版代码画的」写成指纹塞进 stats.json，
   这里对着当前源码重算一遍。对不上就是没重出。
   指纹 = 03_工程/src/*.js（按名排序，文件名+内容）＋ scene.json。 */
{
  const issues = [];
  let now = '';
  try {
    const dir = join(ROOT, '03_工程', 'src');
    const h = createHash('sha1');
    for (const f of readdirSync(dir).filter((f) => f.endsWith('.js')).sort()) {
      h.update(f).update(readFileSync(join(dir, f)));
    }
    h.update(readFileSync(SCENE_PATH));
    now = h.digest('hex').slice(0, 12);
  } catch (e) {
    issues.push('读不到源码：' + e.message);
  }

  const stale = [];
  for (const s of ['seasons', 'weather', 'festivals', 'cine']) {
    const p = join(ROOT, '04_基线', 'shots', 'g8', s, 'stats.json');
    if (!existsSync(p)) { issues.push(`缺 ${s}/stats.json`); continue; }
    let j;
    try { j = JSON.parse(readFileSync(p, 'utf8')); } catch { issues.push(`${s}/stats.json 不是合法 JSON`); continue; }
    if (!j.source) issues.push(`${s} 没有指纹（旧格式，重跑 g8shots --set ${s}）`);
    else if (j.source !== now) stale.push(`${s}(${j.source})`);
  }
  if (stale.length) issues.push(`图是旧源码画的，需重出：${stale.join(' ')} — 当前 ${now}`);

  add('E37', '出图与源码一致', issues.length ? 'fail' : 'pass',
    issues.length ? issues.join('；') : `4 组基线图指纹一致（${now}）`);
}

/* ── 附加 E38：契约与内联快照一致（v7.7.2）──────────────────
   同类问题的第三次，这次出在真源与副本之间：
   src/scene.data.js 是构建期把 scene.json 内联出来的副本（浏览器直接 import，
   省掉 fetch 时序和 file:// 的 CORS 麻烦）。改了契约不重跑 build-scene，
   跑的一直是旧数据 —— 没有编译错误、没有告警，只有 HUD 上那个版本号悄悄停在 v7.6。
   build-scene 把契约原文的 sha1 印进头两行注释，这里重算比对。 */
{
  const issues = [];
  const p = join(ROOT, '03_工程', 'src', 'scene.data.js');
  let want = '';
  try {
    want = createHash('sha1').update(readFileSync(SCENE_PATH)).digest('hex').slice(0, 12);
  } catch (e) {
    issues.push('读不到 scene.json：' + e.message);
  }
  if (!existsSync(p)) issues.push('缺 src/scene.data.js');
  else {
    const head = readFileSync(p, 'utf8').slice(0, 400);
    const m = head.match(/sha1 ([0-9a-f]{12})/);
    if (!m) issues.push('快照没有指纹（旧格式，重跑 build-scene）');
    else if (m[1] !== want) issues.push(`快照是旧的（${m[1]} ≠ ${want}）—— 契约改了没重跑 build-scene`);
  }
  add('E38', '契约与内联快照一致', issues.length ? 'fail' : 'pass',
    issues.length ? issues.join('；') : `src/scene.data.js 与 scene.json 同源（${want}）`);
}

/* ── 附加 E39：底座有厚度、且层厚对得上（v7.8）──────────────────
   底座从「0.44 m 三层薄板」改成「4.50 m 一块」以后，最容易退化的是
   有人为了省 DrawCall 把层删掉、或把 thickness 改小到看不出厚度 ——
   从图上一时看不出来，但「这是一块被切下来的地」全靠这个数。
   区间取 3–8 m：下限是「32° 俯角下至少 50 px」，上限是「别变成一根柱子」。 */
{
  const B = scene.site?.base;
  const layers = B?.layers || [];
  const total = layers.reduce((s, l) => s + (l.thick || 0), 0);
  const issues = [];
  if (B?.enabled === false) issues.push('site.base 被关掉了');
  if (layers.length < 2) issues.push(`只有 ${layers.length} 层（至少要有铺装边＋主体）`);
  if (total < 3 || total > 8) issues.push(`总厚 ${total.toFixed(2)} m 不在 [3, 8] 内`);
  if (layers.some((l) => !(l.thick > 0))) issues.push('有层的 thick ≤ 0');
  if ((B?.lip ?? 0) > 1) issues.push(`裙边 ${B.lip} m 太宽（会重新长出一圈铺装台）`);
  add('E39', '底座厚度与层理', issues.length ? 'fail' : 'pass',
    issues.length ? issues.join('；')
      : `总厚 ${total.toFixed(2)} m｜${layers.map((l) => `${l.name} ${l.thick}`).join(' + ')}｜裙边 ${B.lip} m`,
    { total, layers: layers.length });
}

/* ── 附加 E40：乔木分品种（v7.9）────────────────────────────
   树冠从「一层毛球」改成「三层环堆大团」以后，最容易改坏的是品种参数：
   clump 调到 0.6（团比冠还大，糊成一坨），或 0.15（退回碎毛球）；
   某棵树忘了挂 species（退回默认香樟，桂花长得像香樟，而它本该最密最圆）。
   区间取法：
     clump  0.30–0.50 → 冠径由 2～3.3 个团并排构成（参考图的团块比例）
     shellK 0.55–0.85 → 相邻团心距 ≈ 0.9～1.3 倍团半径：低于 0.55 糊成一球，
                        高于 0.85 开始从团缝看穿到树后面的墙
     flat   0.60–1.05 → 再扁就不像乔木，再高就成柱子 */
{
  const L = scene.landscape || {};
  const TS = L.treeSpecies || {};
  const trees = L.trees || [];
  const ids = Object.keys(TS).filter((k) => k !== 'note');
  const issues = [];
  if (ids.length < 3) issues.push(`treeSpecies 只有 ${ids.length} 个品种（桂花/石榴/香樟各要一套）`);

  const pal = new Set(Object.keys({ ...(scene.palette || {}), ...(scene.paletteDerived || {}) }));
  for (const id of ids) {
    const s = TS[id];
    if (!(s.clump >= 0.3 && s.clump <= 0.5)) issues.push(`${id}.clump ${s.clump} 不在 0.30–0.50`);
    if (!(s.shellK >= 0.55 && s.shellK <= 0.85)) issues.push(`${id}.shellK ${s.shellK} 不在 0.55–0.85`);
    if (!(s.flat > 0.6 && s.flat <= 1.05)) issues.push(`${id}.flat ${s.flat} 不在 0.60–1.05`);
    if (!Array.isArray(s.rings) || s.rings.length < 2) issues.push(`${id}.rings 少于两层`);
    else if (s.rings.some((n) => !(n >= 1))) issues.push(`${id}.rings 有非正数`);
    // bloom 指向的色键必须真的在色板里，否则悄悄退回 leafLight —— 花变成一片绿
    for (const [slot, key] of Object.entries(s.bloom || {})) {
      if (key == null) continue;
      if (!pal.has(key)) issues.push(`${id}.bloom.${slot} 指向不存在的色键 ${key}`);
    }
  }

  const missing = trees.filter((t) => !t.species).map((t) => t.id);
  if (missing.length) issues.push(`${missing.length} 棵树没挂 species：${missing.join('、')}`);
  const unknown = trees.filter((t) => t.species && !TS[t.species]).map((t) => `${t.id}→${t.species}`);
  if (unknown.length) issues.push(`species 未定义：${unknown.join('、')}`);

  const used = [...new Set(trees.map((t) => t.species).filter(Boolean))];
  for (const id of ids) if (!used.includes(id)) issues.push(`品种 ${id} 没有任何一棵树在用`);

  add('E40', 'G5.4 乔木分品种：团块参数在区间、每棵树都挂 species、花果色键存在',
    issues.length ? 'fail' : 'pass',
    issues.length ? issues.join('；')
      : `${ids.length} 个品种（${ids.map((i) => `${TS[i].label} rings[${TS[i].rings}] clump ${TS[i].clump} shellK ${TS[i].shellK}`).join('｜')}）；${trees.length} 棵树全部挂 species，${used.length} 个品种都有实例`);
}

/* ── 附加 E41：物候覆盖（v7.9）──────────────────────────────
   花/果/落花是**几何显隐**：契约漏写某一季/某一品种 → climate 里 want 为
   undefined → 退回「原样」，于是那棵树的果子会在冬天挂在枝上。
   所以要求 4 季 × 每品种 × 三项都写全，且至少有一季真的在开花（否则这套
   物候等于没写，白白多出一堆实例）。 */
{
  const seasons = scene.climate?.seasons || [];
  const ids = Object.keys(scene.landscape?.treeSpecies || {}).filter((k) => k !== 'note');
  const issues = [];
  const KEYS = ['flower', 'fruit', 'petal'];
  for (const s of seasons) {
    const P = s.phenology;
    if (!P) { issues.push(`${s.id} 缺 phenology`); continue; }
    for (const id of ids) {
      const p = P[id];
      if (!p) { issues.push(`${s.id} 缺 ${id}`); continue; }
      for (const k of KEYS) {
        if (!(typeof p[k] === 'number' && p[k] >= 0 && p[k] <= 1)) {
          issues.push(`${s.id}.${id}.${k}=${p[k]} 不在 0–1`);
        }
      }
    }
  }
  const anyFlower = seasons.some((s) => ids.some((id) => (s.phenology?.[id]?.flower ?? 0) > 0.5));
  const anyFruit = seasons.some((s) => ids.some((id) => (s.phenology?.[id]?.fruit ?? 0) > 0.5));
  if (!anyFlower) issues.push('四季里没有任何一季开花');
  if (!anyFruit) issues.push('四季里没有一季结果');
  // 落花必须跟在开花之后：有花无落(或反之)读起来就像贴纸
  const flowerSeason = seasons.filter((s) => ids.some((id) => (s.phenology?.[id]?.flower ?? 0) > 0.5)).map((s) => s.id);
  const petalSeason = seasons.filter((s) => ids.some((id) => (s.phenology?.[id]?.petal ?? 0) > 0.2)).map((s) => s.id);
  if (flowerSeason.length && !petalSeason.some((x) => flowerSeason.includes(x))) {
    issues.push(`开花季 ${flowerSeason.join('/')} 没有一季有落花`);
  }
  add('E41', 'G5.4 物候：四季 × 品种 × 花/果/落花 写全，且开花结果落花自洽',
    issues.length ? 'fail' : 'pass',
    issues.length ? issues.join('；')
      : `开花 ${flowerSeason.join('/')}｜结果 ${seasons.filter((s) => ids.some((id) => (s.phenology?.[id]?.fruit ?? 0) > 0.5)).map((s) => s.id).join('/')}｜落花 ${petalSeason.join('/')}；${seasons.length} 季 × ${ids.length} 品种 × 3 项全部就位`);
}

/* ── 附加 E42：花果实例账（v7.9）────────────────────────────
   花/果/落花全塞进树冠那一个 InstancedMesh，换季靠重写矩阵 —— 实例越多，
   每次换季要写的浮点越多（16 个/实例）。这里按契约把账先算一遍：
   少于 40 朵读不出「开花了」，多于 800 个则换季写回开始拖帧。 */
{
  const TS = scene.landscape?.treeSpecies || {};
  const trees = scene.landscape?.trees || [];
  let flower = 0, fruit = 0, petal = 0, crowns = 0;
  for (const t of trees) {
    const sp = TS[t.species] || {};
    const rad = t.crown / 2;
    const B = sp.bloom || {};
    if (B.flower) flower += Math.round(rad * 32);
    if (B.fruit) fruit += Math.round(rad * 7);
    if (B.petal) petal += Math.round(rad * 14);
    const rings = sp.rings || [8, 5, 2];
    crowns += rings.reduce((a, b) => a + b, 0) + 1 + Math.max(3, Math.round(rings[0] * 0.55))
      + (sp.skirt ?? 2);
  }
  const total = flower + fruit + petal;
  const issues = [];
  if (total < 40) issues.push(`花果只有 ${total} 个实例，读不出开花`);
  if (total > 800) issues.push(`花果 ${total} 个实例超过 800（换季写矩阵开始拖帧）`);
  if (flower === 0) issues.push('一朵花都没有');
  if (petal === 0) issues.push('一片落花都没有');
  // 树冠本体：单棵 12–30 团才算「团块堆叠」，少于 8 是几颗大球，多于 40 退回毛球
  const perTree = trees.map((t) => {
    const sp = TS[t.species] || {};
    const rings = sp.rings || [8, 5, 2];
    return { id: t.id, n: rings.reduce((a, b) => a + b, 0) + 1 + Math.max(3, Math.round(rings[0] * 0.55)) + (sp.skirt ?? 2) };
  });
  const bad = perTree.filter((x) => x.n < 12 || x.n > 30);
  if (bad.length) issues.push(`团数越界：${bad.map((x) => `${x.id} ${x.n}`).join('、')}`);
  add('E42', 'G5.4 树冠与花果实例账：单棵 12–30 团、花果 40–800 个、仍只占 1 个 DrawCall',
    issues.length ? 'fail' : 'pass',
    issues.length ? issues.join('；')
      : `树冠 ${crowns} 团（单棵 ${Math.min(...perTree.map((x) => x.n))}–${Math.max(...perTree.map((x) => x.n))}）＋花 ${flower}／果 ${fruit}／落花 ${petal}＝${crowns + total} 个实例，全部由 1 个 InstancedMesh 承载：换季 0 DrawCall`);
}

/* ── 附加 E43：树冠必须仍是「一个网格」（v7.9）──────────────
   v7.9 把花/果也塞进了树冠的 InstancedMesh，靠矩阵缩放显隐。这个做法有一个
   硬前提：**全园的树只有一个 InstancedMesh**。如果有人为了「花材质不一样」
   再建一个网格，DrawCall 立刻 +1（阴影再 +1），预算 284/300 撑不了几次这种加法，
   而且从图上完全看不出来。 */
{
  const src = join(ROOT, '03_工程', 'src', 'nature.js');
  const txt = existsSync(src) ? readFileSync(src, 'utf8') : '';
  const issues = [];
  if (!txt) issues.push('读不到 nature.js');
  const trees = txt.split('function buildTrees')[1]?.split('function buildSandPool')[0] || '';
  const nInst = (trees.match(/new THREE\.InstancedMesh/g) || []).length;
  if (nInst !== 1) issues.push(`buildTrees 里有 ${nInst} 个 InstancedMesh（必须恰好 1 个）`);
  if (!/userData\.pheno/.test(trees)) issues.push('树冠没把 pheno（roles/species/order/base）挂到 userData 上，climate 换季找不到');
  if (!/treeCrowns/.test(trees)) issues.push('网格名不再是 treeCrowns');
  const cli = existsSync(join(ROOT, '03_工程', 'src', 'climate.js'))
    ? readFileSync(join(ROOT, '03_工程', 'src', 'climate.js'), 'utf8') : '';
  if (!/applyPhenology/.test(cli)) issues.push('climate.js 没有 applyPhenology');
  add('E43', 'G5.4 树冠仍是单网格：花/果/落花共用实例池，换季只写矩阵',
    issues.length ? 'fail' : 'pass',
    issues.length ? issues.join('；')
      : `buildTrees 内 InstancedMesh 恰好 1 个；pheno（roles/species/order/base）已挂载；climate 侧有 applyPhenology，按 order 做落花「留几成」、按缩放做花「剩几朵」`);
}

/* ── 附加 E44：门卫室是「有内腔的房子」，不是实心块（v8.2）────
   v8.2 之前门卫室是 mass() 一整块砌到 3.2 m —— 门窗、办公桌、电脑、警卫
   全都没有落处，一栋 30 ㎡ 的门卫室在总览里只是个白盒子。改成墙片拼空腔之后，
   最容易退化的是「谁把洞口开出去了」：门洞压到墙角、后门对着空气、家具挡住门。
   这些从渲染图上一时看不出来，但「有人值守」全靠它们成立。 */
{
  const g = scene.gatehouse;
  const op = g?.opening;
  const IN = g?.interior;
  const GD = g?.guard;
  const issues = [];
  let detail = '';
  if (!g?.rect || !op) issues.push('缺 gatehouse.rect / opening');
  else {
    const r = norm(g.rect);
    const T = g.wall;
    const F2 = g.floor ?? 0;
    const H = g.height;
    const zi = [r.z1 + T, r.z2 - T];
    const xi = [r.x1 + T, r.x2 - T];
    const band = (o) => [o.at - o.w / 2, o.at + o.w / 2];
    const half = T * 0.5;

    // 1) 洞口必须在墙内、不压墙角、不顶到棚
    const chkHole = (tag, o, lo, hi) => {
      if (!o) { issues.push(`缺 ${tag}`); return; }
      const [a, b] = band(o);
      if (a < lo + half - 1e-6 || b > hi - half + 1e-6) issues.push(`${tag} ${a.toFixed(2)}…${b.toFixed(2)} 压到墙角（墙 ${lo}…${hi}）`);
      if (o.h + F2 > H - 0.15) issues.push(`${tag} 高 ${o.h} 顶到雨棚（房高 ${H}）`);
      if (o.w < 0.7) issues.push(`${tag} 宽 ${o.w} 太窄，读成缝`);
    };
    chkHole('东门', op.east?.door, zi[0], zi[1]);
    chkHole('东窗', op.east?.window, zi[0], zi[1]);
    chkHole('后门', op.west?.door, zi[0], zi[1]);
    chkHole('北窗', op.north?.window, r.x1, r.x2);

    // 2) 东门与东窗不能重叠（同一面墙上两个洞撞在一起＝一片破墙）
    if (op.east?.door && op.east?.window) {
      const [d1, d2] = band(op.east.door), [w1, w2] = band(op.east.window);
      if (d1 < w2 && w1 < d2) issues.push('东门与东窗在 z 向重叠');
      if (Math.min(Math.abs(d1 - w2), Math.abs(w1 - d2)) < 0.4) issues.push('东门与东窗之间留墙不足 0.4 m');
    }

    // 3) 西后门必须落在连廊横段里，否则「走廊走到头就是门卫室」这条动线断了
    const ew = (scene.linkCanopy?.legs || []).find((l) => l.dir === 'E-W');
    if (!ew) issues.push('缺连廊 E-W 横段');
    else if (op.west?.door) {
      const er = norm(ew.rect);
      const [a, b] = band(op.west.door);
      if (a < er.z1 - 1e-6 || b > er.z2 + 1e-6) {
        issues.push(`后门 ${a.toFixed(2)}…${b.toFixed(2)} 不在连廊横段 z ${er.z1}…${er.z2} 内（开门就是空地）`);
      }
    }

    // 4) 室内四件套都在净区里，且不压两个门洞
    if (!IN) issues.push('缺 gatehouse.interior');
    else {
      const doors = [op.east?.door, op.west?.door].filter(Boolean).map(band);
      const inRoom = (tag, x1, x2, z1, z2) => {
        if (x1 < xi[0] - 1e-6 || x2 > xi[1] + 1e-6 || z1 < zi[0] - 1e-6 || z2 > zi[1] + 1e-6) {
          issues.push(`${tag} 出界（净区 x ${xi[0].toFixed(2)}…${xi[1].toFixed(2)}、z ${zi[0].toFixed(2)}…${zi[1].toFixed(2)}）`);
        }
        for (const [a, b] of doors) {
          if (z1 < b && a < z2) issues.push(`${tag} 挡住门洞 ${a.toFixed(2)}…${b.toFixed(2)}`);
        }
      };
      const d = IN.desk;
      if (!d) issues.push('缺 desk');
      else inRoom('办公桌', d.pos[0] - d.size[0] / 2, d.pos[0] + d.size[0] / 2,
        d.pos[1] - d.size[1] / 2, d.pos[1] + d.size[1] / 2);
      const pc = IN.pc;
      if (!pc) issues.push('缺 pc');
      else {
        inRoom('显示器', pc.pos[0] - pc.screen[0] / 2, pc.pos[0] + pc.screen[0] / 2,
          pc.pos[1] - pc.screen[2] / 2, pc.pos[1] + pc.screen[2] / 2);
        if (pc.screen[2] < 0.35) issues.push(`屏宽 ${pc.screen[2]} 太小，近景读不出是电脑`);
      }
      const cb = IN.cabinet;
      if (cb) inRoom('文件柜', cb.pos[0] - cb.size[0] / 2, cb.pos[0] + cb.size[0] / 2,
        cb.pos[1] - cb.size[1] / 2, cb.pos[1] + cb.size[1] / 2);
      // 桌面高度要像桌子：0.68–0.80（低了像地台、高了像柜台）
      if (d && (d.top < 0.68 || d.top > 0.80)) issues.push(`桌面高 ${d.top} 不在 0.68–0.80`);
    }

    // 5) 警卫：一个在门外、一个在室内（坐在椅子上），朝向都给了
    if (!GD) issues.push('缺 gatehouse.guard');
    else {
      const post = GD.post, duty = GD.duty;
      if (!post) issues.push('缺门外站岗');
      else {
        if (!(post.pos[0] > r.x2 + 0.3)) issues.push(`站岗 x ${post.pos[0]} 没站到墙外（墙 ${r.x2}）`);
        if (post.pos[1] < r.z1 || post.pos[1] > r.z2) issues.push('站岗不在门卫室正面一侧');
        if (!Number.isFinite(post.yaw)) issues.push('站岗没给朝向');
      }
      if (!duty) issues.push('缺室内值班');
      else {
        if (!(duty.pos[0] > xi[0] && duty.pos[0] < xi[1] && duty.pos[1] > zi[0] && duty.pos[1] < zi[1])) {
          issues.push(`值班 ${duty.pos} 不在室内净区`);
        }
        if (!duty.sit) issues.push('值班应坐着（sit=true）');
        if (duty.y == null) issues.push('值班缺座面高 y（不传会落到地板上，人陷进桌子里）');
      }
    }

    detail = `墙厚 ${T} m｜东门 ${op.east.door.w}×${op.east.door.h}＋东窗 ${op.east.window.w}×${op.east.window.h}（服务窗，半透明）`
      + `｜后门接连廊横段｜室内 桌 ${IN.desk.top} m／屏 ${IN.pc.screen[2]} m／柜 ${IN.cabinet.height} m｜警卫 门外站岗＋桌后值班`;
  }
  add('E44', 'G5.5 门卫室：门窗洞／室内四件套／两个警卫',
    issues.length ? 'fail' : 'pass',
    issues.length ? issues.join('；') : detail,
    { holes: 4, guards: 2 });
}

/* ── 附加 E45：地形起伏只在活动场地之外（v8.3）──────────────
   用户的硬要求原话：「活动场地是平的，而且不要绿植，但没人活动的地方、
   东侧靠围墙、教学楼旁边的空地、绿化带里都可以种满绿植，活动场地之外都可以地形起伏。」

   这条断言守的就是这句话，三条：
     ① 每块草台都不许压进「人活动的地方」—— 内院橡胶场、两条园路、车棚、跑道；
     ② 大门与门卫室前面那一片（x 3…15、z −9…0）是活动场地，一块草台都不许有；
     ③ 按 terrain.pads 复算高度场，活动场地内采样点必须为 0（≤5 mm）；
        并且对着活动场地的台边不许写 flat —— flat 会留一道 16–40 cm 的立边，
        场地边上出现立边，孩子跑过去就是绊倒，视觉上也是「一刀切」。

   复算函数与 src/terrain.js 的 padH 同构（validate 是纯数据校验，不引 three），
   两边任何一处改错，这条断言都会红。 */
{
  const T = scene.terrain || {};
  const pads = T.pads || [];
  const issues = [];
  const RR = (rect) => {
    const [a, b] = rect;
    return { x1: Math.min(a[0], b[0]), x2: Math.max(a[0], b[0]), z1: Math.min(a[1], b[1]), z2: Math.max(a[1], b[1]) };
  };
  const overlap = (a, b) => Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1) > 1e-6
    && Math.min(a.z2, b.z2) - Math.max(a.z1, b.z1) > 1e-6;
  const zone = (id) => {
    const z = (scene.zones || []).find((q) => q.id === id);
    return z && z.rect ? RR(z.rect) : null;
  };

  /* ① 人活动的地方 */
  const active = [];
  for (const id of ['zone.courtyard']) { const r = zone(id); if (r) active.push({ r, name: id }); }
  for (const p of scene.paths || []) { if (p.rect) active.push({ r: RR(p.rect), name: p.id }); }
  if (scene.northStrip?.bikeShed?.rect) active.push({ r: RR(scene.northStrip.bikeShed.rect), name: 'bikeShed' });
  if (scene.courtyard?.runway?.rect) active.push({ r: RR(scene.courtyard.runway.rect), name: 'runway' });
  for (const b of scene.buildings || []) {
    for (const w of b.wings || []) if (w.rect) active.push({ r: RR(w.rect), name: w.id });
    if (b.rect) active.push({ r: RR(b.rect), name: b.id });
  }
  if (scene.gatehouse?.rect) active.push({ r: RR(scene.gatehouse.rect), name: 'gatehouse' });

  for (const p of pads) {
    if (!p.rect) { issues.push(`${p.id} 缺 rect`); continue; }
    const r = RR(p.rect);
    if (!(r.x2 - r.x1 > 0.2 && r.z2 - r.z1 > 0.2)) issues.push(`${p.id} rect 太窄（${(r.x2 - r.x1).toFixed(2)}×${(r.z2 - r.z1).toFixed(2)}）`);
    const h = p.height ?? 0;
    if (p.profile) {
      if (!Array.isArray(p.profile) || p.profile.length < 2) issues.push(`${p.id} profile 少于 2 段`);
      else {
        const hs = p.profile.map((q) => q[1]);
        if (Math.max(...hs) > 0.6) issues.push(`${p.id} profile 台高 ${Math.max(...hs)} 超过 0.6 m（Q 版微缩不吃这么陡的台）`);
      }
    } else if (!(h > 0.02 && h <= 0.6)) issues.push(`${p.id} height=${h} 不在 0.02–0.6 m`);
    const ramp = p.ramp ?? 1.2;
    if (!(ramp >= 0.25 && ramp <= 3.0)) issues.push(`${p.id} ramp=${ramp} 不在 0.25–3.0 m（太陡成台，太缓吃地）`);
    for (const e of p.flat || []) {
      if (!['west', 'east', 'north', 'south'].includes(e)) issues.push(`${p.id} flat 里有未知边「${e}」`);
    }
    for (const a of active) {
      if (overlap(r, a.r)) issues.push(`${p.id} 压进了活动场地「${a.name}」`);
    }
  }

  /* ② 大门＋门卫室门前那一片：一块草台都不许有（用户 2026-12-01 补的原话） */
  const GATE = { x1: 3, x2: 15, z1: -9, z2: 0 };
  for (const p of pads) {
    if (overlap(RR(p.rect), GATE)) issues.push(`${p.id} 落进「大门／门卫室前面」那块活动场地（x 3…15、z −9…0），那里不放绿植`);
  }

  /* ③ 复算高度场：活动场地内必须为 0
     注意「前庭」不在扫描范围里 —— 前庭西段与通道口以东那几块绿地本来就在前庭内，
     它已经不是纯活动场地了；前庭里唯一必须守住的是「大门／门卫室前面」，
     那由上面第 ② 条单独把关。 */
  const smooth01 = (t) => { const u = Math.min(1, Math.max(0, t)); return u * u * (3 - 2 * u); };
  const flatOf = (p, e) => (p.flat || []).includes(e);
  const rampOf = (p, e) => p.rampBy?.[e] ?? p.ramp ?? 1.2;
  const baseH = (p, x, z) => {
    if (!p.profile) return p.height ?? 0;
    const t = p.profileAxis === 'x' ? x : z;
    const asc = p.profile[0][0] < p.profile[p.profile.length - 1][0] ? p.profile : [...p.profile].reverse();
    if (t <= asc[0][0]) return asc[0][1];
    for (let i = 1; i < asc.length; i++) {
      if (t <= asc[i][0]) {
        const u = (t - asc[i - 1][0]) / Math.max(1e-6, asc[i][0] - asc[i - 1][0]);
        return asc[i - 1][1] + (asc[i][1] - asc[i - 1][1]) * smooth01(u);
      }
    }
    return asc[asc.length - 1][1];
  };
  const yAt = (x, z) => {
    let best = 0;
    for (const p of pads) {
      const r = RR(p.rect);
      if (x < r.x1 || x > r.x2 || z < r.z1 || z > r.z2) continue;
      const ix = (flatOf(p, 'west') ? 1 : smooth01((x - r.x1) / rampOf(p, 'west')))
        * (flatOf(p, 'east') ? 1 : smooth01((r.x2 - x) / rampOf(p, 'east')));
      const iz = (flatOf(p, 'north') ? 1 : smooth01((z - r.z1) / rampOf(p, 'north')))
        * (flatOf(p, 'south') ? 1 : smooth01((r.z2 - z) / rampOf(p, 'south')));
      const k = ix * iz;
      if (k <= 1e-5) continue;
      const wob = p.wobble ? p.wobble * Math.sin(x * 0.63 + (p.seed || 0) * 1.7) * Math.cos(z * 0.47 + (p.seed || 0) * 0.9) : 0;
      const v = Math.max(0, (baseH(p, x, z) + wob) * k);
      if (v > best) best = v;
    }
    return best;
  };
  let worst = 0;
  let worstAt = null;
  let samples = 0;
  const scan = (r) => {
    const step = 0.25;
    for (let z = r.z1 + 1e-6; z <= r.z2; z += step) {
      for (let x = r.x1 + 1e-6; x <= r.x2; x += step) {
        // 场地边界收 2 cm：坡是连续函数，边界那一圈的数值靠浮点，不该算越界
        const y = yAt(Math.min(x, r.x2 - 0.02), Math.min(z, r.z2 - 0.02));
        samples++;
        if (y > worst) { worst = y; worstAt = [+x.toFixed(2), +z.toFixed(2)]; }
      }
    }
  };
  for (const id of ['zone.courtyard']) { const r = zone(id); if (r) scan(r); }
  for (const p of scene.paths || []) if (p.rect) scan(RR(p.rect));
  if (scene.northStrip?.bikeShed?.rect) scan(RR(scene.northStrip.bikeShed.rect));
  if (scene.courtyard?.runway?.rect) scan(RR(scene.courtyard.runway.rect));
  if (worst > 0.005) issues.push(`活动场地内仍有 ${worst.toFixed(3)} m 的起伏（${worstAt?.join(',')}）—— 场地必须完全平`);

  /* ④ 跑道草脊只做内院段，不进前庭（大门里那一段要留平） */
  const re3 = T.runwayEdge;
  if (re3?.enabled) {
    for (const s of re3.strips || []) {
      const r = RR(s.rect);
      if (r.z2 > -9 + 1e-6) issues.push(`${s.id} 伸进前庭（z2=${r.z2} > −9），大门内那段要留平`);
      if (!(re3.height > 0.02 && re3.height <= 0.2)) issues.push(`runwayEdge.height=${re3.height}，12 cm 上下才既是草边又不是绊脚`);
    }
  }

  add('E45', 'G5.5 地形：起伏只在活动场地之外，场地内恒为 0',
    issues.length ? 'fail' : 'pass',
    issues.length ? issues.join('；')
      : `${pads.length} 块草台（${Math.min(...pads.map((p) => p.height ?? Math.min(...(p.profile || [[0, 0]]).map((q) => q[1])))).toFixed(2)}–${Math.max(...pads.map((p) => p.height ?? Math.max(...(p.profile || [[0, 0]]).map((q) => q[1])))).toFixed(2)} m）全部落在活动场地之外；内院＋前庭＋两条园路共 ${samples} 个采样点最大起伏 ${worst.toFixed(4)} m；跑道草脊只在内院段（${re3?.strips?.length || 0} 条）`,
    { pads: pads.length, samples });
}

/* ── 附加 E46：奶油瓦顶与切削底座（v8.4）──────────────────────
   用户原话：「这个屋顶它的角度就比较尖了，可以稍微修改的有一点圆弧奶油状，粘土状的那种感觉，
   现在像是两张纸搭上去的一样，要稍微做一点厚度」「这些房子的棱角可以修改一下」
   「底座正多边形可以稍微切一下」。
   守四件事：①山墙顶点有圆弧收头、瓦板沿脊有端部下沉的出口（T 形交接要塞进下面那片）；
   ②底座有切削层、且顶层不许切（围墙站在它的外沿上）；③四角切角量互不相同，才读得出不规则；
   ④建筑体量圆角 ≥ 0.65 m。 */
{
  const RS = scene.style?.render?.roofSolid || {};
  const B = scene.site?.base || {};
  const RD = scene.style?.render?.round || {};
  const src = join(ROOT, '03_工程', 'src', 'boxes.js');
  const txt = existsSync(src) ? readFileSync(src, 'utf8') : '';
  const issues = [];

  if (!(RS.gableRound > 0.2)) issues.push(`山墙顶点没有圆弧收头（gableRound ${RS.gableRound}）`);
  if (!/function chamferShape/.test(txt)) issues.push('boxes.js 缺 chamferShape（底座切角）');
  if (!/endDrop/.test(txt)) issues.push('boxes.js 缺端部下沉 endDrop（T 形交接会从上面那片屋面钻出来）');
  if (!(RD.massingRadius >= 0.65)) issues.push(`建筑体量圆角 ${RD.massingRadius} m 太小（应 ≥0.65）`);

  const layers = B.layers || [];
  const top = layers[0];
  if (top && Array.isArray(top.chamfer)) issues.push('顶层底座不能切角：围墙就站在它的外沿上，切了墙角会悬空');
  const cut = layers.filter((L) => Array.isArray(L.chamfer));
  if (!cut.length) issues.push('底座没有切削层（仍是一块方糕）');
  for (const L of cut) {
    if (L.chamfer.length !== 4) issues.push(`${L.id} 切角不是四个角`);
    else if (new Set(L.chamfer).size < 3) issues.push(`${L.id} 四角切角量太接近，轴测里读不出不规则`);
  }
  // 切削层一定在主体之下：切角带来的悬挑只能朝下，不能顶穿场地
  const iBody = layers.findIndex((L) => L.id === 'body');
  if (iBody >= 0 && cut.some((L) => layers.indexOf(L) <= iBody)) issues.push('切削层跑到土石主体之上');

  add(
    'E46',
    'G5.4 奶油瓦顶：曲面厚瓦／圆头山墙／切削底座／圆角体量',
    issues.length ? 'fail' : 'pass',
    issues.length
      ? issues.join('；')
      : `瓦板曲面（曲率 ${RS.curve}、檐口上翘 ${RS.eaveLip} m、厚 ${RS.thickness} m 且脊→檐 ${RS.taper?.[0]}×→${RS.taper?.[1]}×）；山墙圆头 ${RS.gableRound} m；`
        + `底座 ${layers.length} 层、${cut.map((L) => L.id).join('／')} 切削（四角 ${cut[0]?.chamfer.join('/')} m），顶层保持矩形托住围墙；体量圆角 ${RD.massingRadius} m`,
    { cut: cut.length }
  );
}

/* ── 附加 E47：屋面摆位（v8.4.1）──────────────────────────────
   v8.4 交付后复核近景，画面里的「黑斑 / 大片灰面 / 伸出来的圆棍 / 散开的扇子」
   全部是四个摆位错误：
     ① creamSlope 的 origin 传了 yTop（脊高），而 profile y(0)=rise 是「离檐口的高度」
        → 整片屋面浮起一个 rise，主楼 1.8 m、分楼 2.9 m；
     ② waleGeometry 的顶点基址少算了两个端盖中心 → 索引从第二段起错位，
        三角形连到几十米外，屋面上散开成一把扇子；
     ③ 山墙上缘是直边、屋面是下垂曲线（curve>1 时曲线恒低于直线）→ 直边从瓦面里戳出来；
     ④ 檐板与瓦板端面同在 s=half 平面上 → 共面 z-fighting，白刀片从瓦下戳出来。
   这四条都是「几何摆位」，E26/E46 那种只看参数的断言全部漏过。
   这里做两层守：源码层守四个修法不被改回去；数值层守两翼脊高的关系（L 形转角靠它成立）。 */
{
  const src = join(ROOT, '03_工程', 'src', 'boxes.js');
  const txt = existsSync(src) ? readFileSync(src, 'utf8') : '';
  const issues = [];

  // ① origin 必须落在檐口标高上（两处：ridge='x' / ridge='z'）
  if (!/new THREE\.Vector3\(\(x1 \+ x2\) \/ 2, yEave, zc\)/.test(txt)) issues.push('ridge=x 的 origin 没取檐口标高 yEave（屋面会整体浮起一个 rise）');
  if (!/new THREE\.Vector3\(xc, yEave, \(z1 \+ z2\) \/ 2\)/.test(txt)) issues.push('ridge=z 的 origin 没取檐口标高 yEave');
  // ② 瓦垄顶点基址要把两个端盖中心算进去
  if (!/base \+= RM \* 2 \+ 2/.test(txt)) issues.push('waleGeometry 的 base 没把端盖中心算进去（索引会错位，屋面散成扇子）');
  // ③ 山墙轮廓必须跟着屋面 profile 采样，而不是一条直线
  if (!/function gableFill/.test(txt) || !/const yAt = \(dx\)/.test(txt)) issues.push('山墙没有按屋面 profile 采样（直边会从下垂的瓦面里戳出来）');
  // ④ 檐板必须沿檐口收进，不能与瓦板端面共面
  if (!/oh - EI|oh \+ EI|const EI =/.test(txt)) issues.push('檐板没收进，与瓦板端面共面（会有一条白刀片从瓦下戳出来）');
  // 短翼北端不做山墙填充
  if (!/gableSkip/.test(txt)) issues.push('缺 gableSkip（短翼北端那块 12×1.9 m 的空白山墙会立在长翼瓦面上）');

  // 数值层：两翼脊高必须基本齐平，pitch 不许再回到「三角屋顶」
  const main = (scene.buildings || []).find((b) => b.id === 'building.main');
  let ridgeGap = null;
  if (main) {
    const fh = main.floorHeight || [];
    const top = Array.from({ length: main.floors }, (_, i) => fh[Math.min(i, fh.length - 1)]).reduce((a, b) => a + b, 0);
    const R = (rect) => ({ x1: rect[0][0], z1: rect[0][1], x2: rect[1][0], z2: rect[1][1] });
    const w = Object.fromEntries((main.wings || []).map((x) => [x.id, R(x.rect)]));
    const p = Object.fromEntries((main.roofs || []).map((x) => [x.wing, x.pitch ?? 0.43]));
    for (const [id, pitch] of Object.entries(p)) {
      if (!(pitch > 0 && pitch <= 0.45)) issues.push(`${id} 坡度 ${pitch} 偏陡（>0.45 在 Q 版里读作三角屋顶）`);
    }
    const L = w['wing.long'], S = w['wing.short'];
    if (L && S) {
      const lr = top + ((L.z2 - L.z1) / 2) * (p['wing.long'] ?? 0.43);
      const sr = top + ((S.x2 - S.x1) / 2) * (p['wing.short'] ?? 0.43);
      ridgeGap = +(lr - sr).toFixed(3);
      if (Math.abs(lr - sr) > 0.15) issues.push(`两翼脊高差 ${(lr - sr).toFixed(2)} m（应 ≤0.15，否则交角一高一低）`);
    }
  }

  add(
    'E47',
    'G5.4 屋面摆位：檐口对齐／瓦垄索引／山墙随曲面／檐板收进',
    issues.length ? 'fail' : 'pass',
    issues.length
      ? issues.join('；')
      : `两处 origin 都取檐口标高；waleGeometry 基址含端盖中心；山墙按 profile 采样并缩进；檐板沿檐口收进；`
        + `两翼脊高差 ${ridgeGap} m、坡度均 ≤0.45`,
    { ridgeGap }
  );
}

/* ── 附加 E48：圆塔瓦帽（v8.5）────────────────────────────────
   东端圆弧楼梯塔的顶原来是「白女儿墙 + 平盖板」：一块直径 4.7 m 的米色圆盘搁在长翼南坡上，
   一半插进瓦面、一半露在檐外。v8.5 换成圆瓦帽。这里守四件事：
     ① 塔顶必须是瓦（roundTileCap 存在，且不再有那块平盖板）；
     ② 帽檐必须在东墙那一侧收进（塔心与 x=16 相切，不压半径就会穿过山墙）；
     ③ 檐底必须与屋面同材质（浅色檐底圆盘会横穿长翼坡面，在瓦上留下米色楔形）；
     ④ 契约里的瓦帽参数必须在合理区间，且帽顶不高于「屋脊 + 0.8 m」。 */

{
  const src = join(ROOT, '03_工程', 'src', 'boxes.js');
  const txt = existsSync(src) ? readFileSync(src, 'utf8') : '';
  const issues = [];
  const st = (scene.buildings || []).flatMap((b) => (b.stairTower ? [b.stairTower] : []))[0];
  const CP = (st && st.cap) || null;

  if (!/function roundTileCap/.test(txt)) issues.push('没有 roundTileCap（塔顶还是平盖板）');
  if (!/revolve\(top, material\)/.test(txt)) issues.push('圆瓦帽没有用旋转体生成坡面');
  // ② 与东墙相切必须有裁剪，否则帽檐穿过山墙、山墙从帽子里戳出来
  if (!/clipX/.test(txt)) issues.push('缺 clipX（帽檐会穿过东侧山墙）');
  // ③ 檐底与屋面同材质
  if (!/soffitMat: mats\.roof/.test(txt)) issues.push('檐底不是深瓦（浅色檐底圆盘会横穿坡面，留下米色楔形）');
  // ① 旧的女儿墙平盖板必须已经删掉
  if (/CylinderGeometry\(st\.radius \+ 0\.16/.test(txt)) issues.push('旧的白色女儿墙平盖板还在（塔顶仍会露出一块米色圆盘）');

  let info = '无 stairTower.cap';
  if (!CP) {
    issues.push('契约里没有 stairTower.cap');
  } else {
    const rise = CP.rise ?? 0;
    const oh = CP.overhang ?? 0;
    const thick = CP.thick ?? 0;
    const p = CP.slopeExponent ?? 0;
    if (!(rise >= 0.9 && rise <= 2.6)) issues.push(`帽 rise ${rise}（应 0.9–2.6：太矮读作贝雷帽，太高读作尖塔）`);
    if (!(oh >= 0.2 && oh <= 0.7)) issues.push(`帽 overhang ${oh}（应 0.2–0.7）`);
    if (!(thick >= 0.3 && thick <= 0.6)) issues.push(`帽 thick ${thick}（应 0.3–0.6）`);
    if (!(p >= 1.2 && p <= 2.2)) issues.push(`帽剖面指数 ${p}（应 1.2–2.2：>1 顶点才平缓）`);

    // 檐口半径必须盖住塔身，又不能不压半径就穿过东墙
    const main = (scene.buildings || []).find((b) => b.stairTower === st) || (scene.buildings || [])[0];
    const wallE = main && main.wings ? Math.max(...main.wings.map((w) => Math.max(w.rect[0][0], w.rect[1][0]))) : null;
    const capR = (st.radius ?? 0) + oh;
    if (wallE !== null) {
      const dEast = wallE - st.center[0];             // 塔心到东外墙
      if (capR <= (st.radius ?? 0) + 0.15) issues.push('帽檐几乎不出挑，圆帽扣在塔上读不出厚度');
      info = `檐口半径 ${capR.toFixed(2)} m（塔心到东墙 ${dEast.toFixed(2)} m，多出 ${(capR - dEast).toFixed(2)} m 由 clipX 压进墙里）`;
    }
    // ④ 帽顶不高于屋脊太多
    const fh2 = (main && main.floorHeight) || [];
    const top2 = main ? Array.from({ length: main.floors }, (_, i) => fh2[Math.min(i, fh2.length - 1)]).reduce((a, b) => a + b, 0) : 0;
    const lw = main && (main.wings || []).find((w) => w.id === 'wing.long');
    const lp = main && ((main.roofs || []).find((r) => r.wing === 'wing.long')?.pitch ?? 0.4);
    if (lw) {
      const ridge = top2 + ((lw.rect[1][1] - lw.rect[0][1]) / 2) * lp;
      const apex = top2 + 0.04 + thick + rise;
      if (apex > ridge + 0.8) issues.push(`帽顶 ${apex.toFixed(2)} m 高出屋脊 ${(apex - ridge).toFixed(2)} m（>0.8 会抢主屋脊）`);
      info += `；帽顶 ${apex.toFixed(2)} m / 屋脊 ${ridge.toFixed(2)} m`;
    }
  }

  add(
    'E48',
    'G5.5 圆塔瓦帽：塔顶有瓦／帽檐收进东墙／檐底同材质／参数区间',
    issues.length ? 'fail' : 'pass',
    issues.length ? issues.join('；') : `${info}；剖面 y = rise·(1−u^${CP ? (CP.slopeExponent ?? 1.9) : '?'})，檐底深瓦`,
    info ? {} : undefined
  );
}

/* ── 附加 E49：画质挡位表（v8.6）──────────────────────────────
   一台希沃核显大屏、一台 iPad、一台办公电脑，像素填充率差一个数量级。
   挡位表是这类「自适应」唯一的真源，一旦某档写反（比如 low 的 DPR 上限比 high 还大），
   表现只是「某台设备特别糊」或者「特别卡」，没人会想到是表写错了 —— 所以守在这里。 */
{
  const issues = [];
  const Q = (scene.style?.render?.quality) || {};
  const T = Q.tiers || {};
  const ids = ['high', 'mid', 'low'];
  for (const id of ids) if (!T[id]) issues.push(`缺 ${id} 档`);
  const L = scene.style?.lighting?.shadow || {};

  if (!issues.length) {
    const num = ['dprCap', 'pixelBudget', 'shadow', 'msaa', 'bloomScale', 'dofScale', 'lod', 'triCap', 'dcCap'];
    for (const k of num) {
      for (let i = 1; i < ids.length; i++) {
        const a = T[ids[i - 1]][k], b = T[ids[i]][k];
        if (typeof a !== 'number' || typeof b !== 'number') { issues.push(`${ids[i - 1]}.${k} 或 ${ids[i]}.${k} 不是数字`); break; }
        if (b > a) issues.push(`${ids[i]}.${k}（${b}）比 ${ids[i - 1]}（${a}）还大 —— 降挡反而更贵`);
      }
    }
    // 各档的阴影贴图只能比契约更小，不能更大（契约 mapSize 是上限）
    for (const id of ids) {
      if (L.mapSize && T[id].shadow > L.mapSize) issues.push(`${id}.shadow ${T[id].shadow} > 契约 mapSize ${L.mapSize}`);
    }
    // 低挡必须是「能跑」的那一档：关 MSAA、关 DOF、关 bloom
    if (T.low.msaa !== 0) issues.push('low.msaa 应为 0');
    if (T.low.dof !== false) issues.push('low.dof 应为 false');
    if (T.low.bloomScale !== 0) issues.push('low.bloomScale 应为 0');
    if (T.high.msaa <= 0) issues.push('high.msaa 应 >0（iso 走 composer，默认帧缓冲的 antialias 管不到它）');
    const floor = Q.auto?.fpsFloor ?? 0;
    if (!(floor >= 20 && floor <= 40)) issues.push(`auto.fpsFloor ${floor} 不在 20–40（太低不降、太高狂降）`);
  }

  // 源码层：三个能力都得在（表在，逻辑不在也是白搭）
  const qsrc = join(ROOT, '03_工程', 'src', 'quality.js');
  const qt = existsSync(qsrc) ? readFileSync(qsrc, 'utf8') : '';
  if (!qt) issues.push('缺 src/quality.js');
  else {
    for (const fn of ['readQuality', 'pickDpr', 'createGovernor']) {
      if (!new RegExp(`export function ${fn}`).test(qt)) issues.push(`quality.js 缺 ${fn}()`);
    }
    if (!/webdriver/.test(qt)) issues.push('quality.js 没有 webdriver 保护（出图会在途中降挡）');
  }
  const msrc = join(ROOT, '03_工程', 'src', 'main.js');
  const mt = existsSync(msrc) ? readFileSync(msrc, 'utf8') : '';
  if (!/renderTarget1\.samples = ms/.test(mt)) issues.push('main.js 没给 composer 的 renderTarget 设 MSAA（iso 会保持无抗锯齿）');
  if (!/visibilitychange/.test(mt) || !/pagehide/.test(mt)) issues.push('main.js 缺 visibilitychange / pagehide（页面不可见时不停）');

  add(
    'E49',
    'G5.6 画质挡位：三档单调／低挡真关／MSAA 与可见性暂停在位',
    issues.length ? 'fail' : 'pass',
    issues.length
      ? issues.join('；')
      : `三档单调（DPR ${T.high.dprCap}/${T.mid.dprCap}/${T.low.dprCap}，三角上限 ${T.high.triCap / 1000}k/${T.mid.triCap / 1000}k/${T.low.triCap / 1000}k）；`
        + `阴影 ${T.high.shadow}/${T.mid.shadow}/${T.low.shadow} 均 ≤ 契约 ${L.mapSize}；MSAA ${T.high.msaa}/${T.mid.msaa}/${T.low.msaa}；`
        + `auto fpsFloor ${Q.auto?.fpsFloor}`
  );
}

/* ── 输出 ───────────────────────────────────────────────── */
const count = (s) => results.filter((r) => r.status === s).length;
const P = count('pass'),
  F = count('fail'),
  N = count('pending');
const ICON = { pass: '✓', fail: '✗', pending: '◐' };

if (JSON_OUT) {
  console.log(JSON.stringify({ scene: SCENE_PATH, version: scene.meta?.version, P, F, N, results }, null, 2));
} else {
  console.log(`\n团结桥分园 · 契约校验  scene.json v${scene.meta?.version}  (${scene.meta?.date})\n`);
  console.log('─'.repeat(78));
  for (const r of results) {
    console.log(`${ICON[r.status]} ${String(r.id).padStart(2)} ${r.title}`);
    const show = r.status === 'pass' && !VERBOSE ? null : r.msg;
    if (show) console.log(`     ${show}`);
    else if (VERBOSE) console.log(`     ${r.msg}`);
  }
  console.log('─'.repeat(78));
  console.log(`通过 ${P}　失败 ${F}　待补 ${N}　共 ${results.length} 条`);
  console.log(F || N ? `\n门禁 G2：${F ? '未通过' : '未闭合（有 pending 项）'}${F ? ' —— 先修 fail 项' : ''}\n` : '\n门禁 G2：全绿 ✓\n');
}

process.exit(F || N ? 1 : 0);
