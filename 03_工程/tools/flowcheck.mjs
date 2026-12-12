/**
 * flowcheck.mjs —— G7 人流校验
 *
 * 08:00–16:00 每 30 分钟一个快照，逐时刻检查四件事：
 *   ① 不穿墙：每个人要么在「同楼层的某个房间」里，要么在户外场地里；
 *   ② 不重叠：任意两人中心距 ≥ 0.30 m（座位是 0.40 m 间距，肩挨肩但不叠）；
 *   ③ 在班人数＝班额：08:00–16:00 每班在园人数等于 classes[].seats（放学后递减）；
 *   ④ 同屏 ≤80：按 flow.views 的视区分片统计，任一视区同时可见人数不超过预算。
 *
 * 结果写 04_基线/flow/report.json，E31–E33 断言读它。
 * 用法：node tools/flowcheck.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { buildFlow, toMin, toHHMM, snapshotTimes } from '../src/flow.js';

const here = import.meta.dirname;
const ROOT = path.resolve(here, '..');
const scene = JSON.parse(fs.readFileSync(path.join(ROOT, '..', '01_契约', 'scene.json'), 'utf8'));
const OUT = path.join(ROOT, '..', '04_基线', 'flow');
fs.mkdirSync(OUT, { recursive: true });

const R = (rect) => {
  const [a, b] = rect;
  return { x1: Math.min(a[0], b[0]), x2: Math.max(a[0], b[0]), z1: Math.min(a[1], b[1]), z2: Math.max(a[1], b[1]) };
};
const inRect = (r, x, z, pad = 0) => x >= r.x1 - pad && x <= r.x2 + pad && z >= r.z1 - pad && z <= r.z2 + pad;

/* 可通行区域：同层房间（含门洞 ±0.12 容差）＋ 户外分区 */
const ROOMS = scene.rooms
  .filter((r) => r.rect)
  .map((r) => ({ id: r.id, floor: r.floor || 1, r: R(r.rect) }));
const OUTDOOR = (scene.zones || [])
  .filter((z) => ['playground', 'entry', 'green', 'service'].includes(z.kind))
  .map((z) => ({ id: z.id, r: R(z.rect) }));

function whereOf(p) {
  for (const rm of ROOMS) {
    if (rm.floor !== (p.floor || 1)) continue;
    if (inRect(rm.r, p.x, p.z, 0.12)) return rm.id;
  }
  for (const o of OUTDOOR) {
    if (inRect(o.r, p.x, p.z, 0.05)) return o.id;
  }
  return null;
}

const MIN_GAP = 0.30;
const VIEW_MAX = scene.budget?.onScreenCharacters ?? 80;
const SEAT_SUM = scene.classes.reduce((a, c) => a + c.seats, 0);

const F = buildFlow(scene);
const times = snapshotTimes(scene);
const snaps = [];

for (const t of times) {
  const lay = F.layoutAt(t);
  const people = lay.people;
  const outOfBounds = [];
  const counts = {};
  for (const p of people) {
    const w = whereOf(p);
    if (!w) outOfBounds.push({ x: +p.x.toFixed(2), z: +p.z.toFixed(2), floor: p.floor, cls: p.cls.id, state: p.state });
    if (p.adult) continue;            // 班额只数幼儿，教师单独算
    const k = p.cls.id;
    counts[k] = (counts[k] || 0) + 1;
  }

  // 两两间距（169 人 O(n²)，17 个时刻约 48 万次，够了）
  let minGap = Infinity, minPair = null;
  const overlaps = [];
  for (let i = 0; i < people.length; i++) {
    for (let j = i + 1; j < people.length; j++) {
      const a = people[i], b = people[j];
      if (Math.abs((a.floor || 1) - (b.floor || 1)) > 0.5) continue;
      if (Math.abs((a.y || 0) - (b.y || 0)) > 0.5) continue;   // 叠床：上下层不算重叠
      const d = Math.hypot(a.x - b.x, a.z - b.z);
      if (d < minGap) { minGap = d; minPair = [a.cls.id, b.cls.id]; }
      if (d < MIN_GAP) overlaps.push({
        d: +d.toFixed(2),
        a: [a.x, a.z].map((v) => +v.toFixed(1)), aKind: a.kind, aCls: a.cls.id.split('.').pop(),
        b: [b.x, b.z].map((v) => +v.toFixed(1)), bKind: b.kind, bCls: b.cls.id.split('.').pop(),
      });
    }
  }

  const views = lay.views;
  const worst = Object.entries(views).sort((a, b) => b[1] - a[1])[0] || ['-', 0];

  snaps.push({
    t: toHHMM(t),
    label: lay.slot.item?.label || '-',
    state: lay.slot.state,
    inPark: people.length,
    byClass: counts,
    views,
    worstView: { id: worst[0], n: worst[1] },
    minGap: Number.isFinite(minGap) ? +minGap.toFixed(2) : null,
    minPair,
    outOfBounds: outOfBounds.slice(0, 8),
    outOfBoundsCount: outOfBounds.length,
    overlapCount: overlaps.length,
    overlaps: overlaps.slice(0, 6),
  });
}

/* 在班人数：08:00–15:45 严格等于班额；16:00 起放学递减 */
const roster = snaps.map((s) => {
  // 08:00 还在入园（陆续到），16:00 起在放学（陆续接走）：这两头不要求满员
  const full = toMin(s.t) >= toMin('08:30') && toMin(s.t) < toMin('16:00');
  const bad = scene.classes.filter((c) => (s.byClass[c.id] || 0) !== c.seats).map((c) => `${c.name}:${s.byClass[c.id] || 0}/${c.seats}`);
  return { t: s.t, full, ok: full ? bad.length === 0 : true, bad };
});

const summary = {
  snapshots: snaps.length,
  wallBreaks: snaps.reduce((a, s) => a + s.outOfBoundsCount, 0),
  overlaps: snaps.reduce((a, s) => a + s.overlapCount, 0),
  minGap: Math.min(...snaps.map((s) => s.minGap ?? 99)),
  maxView: Math.max(...snaps.map((s) => s.worstView.n)),
  maxViewAt: snaps.reduce((a, s) => (s.worstView.n > a.n ? { n: s.worstView.n, id: s.worstView.id, t: s.t } : a), { n: 0, id: '-', t: '-' }),
  rosterOk: roster.filter((r) => r.full && !r.ok).length === 0,
  seatSum: SEAT_SUM,
  teamTotal: scene.people?.total,
};

const report = {
  version: scene.meta.version,
  generatedAt: new Date().toISOString(),
  clock: scene.flow.clock,
  states: scene.flow.states.map((s) => s.id),
  total: scene.people?.total,
  summary,
  roster,
  snapshots: snaps,
};
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));

/* ── 控制台摘要 ── */
console.log(`G7 人流校验　契约 v${scene.meta.version}　${snaps.length} 个快照　${scene.people.total} 人`);
console.log('时刻   段　　　　　　　　　　　在园  最大视区        最小间距  越界  重叠');
for (const s of snaps) {
  console.log(
    `${s.t}  ${(s.label || '').padEnd(22, '　')} ${String(s.inPark).padStart(3)}  `
    + `${(s.worstView.id + ' ' + s.worstView.n).padEnd(16)} ${String(s.minGap).padStart(6)}  `
    + `${String(s.outOfBoundsCount).padStart(4)}  ${String(s.overlapCount).padStart(4)}`
  );
}
console.log('─'.repeat(72));
console.log(`越界 ${summary.wallBreaks}　重叠 ${summary.overlaps}　最小间距 ${summary.minGap} m　`
  + `最大视区 ${summary.maxView}（${summary.maxViewAt.id} @ ${summary.maxViewAt.t}，上限 ${VIEW_MAX}）　`
  + `在班人数 ${summary.rosterOk ? '全对' : '有偏差'}`);
if (summary.wallBreaks) console.log('越界样例：', JSON.stringify(snaps.find((s) => s.outOfBoundsCount)?.outOfBounds));
if (summary.overlaps) console.log('重叠样例：', JSON.stringify(snaps.find((s) => s.overlapCount)?.overlaps));
console.log(`→ ${path.relative(ROOT, path.join(OUT, 'report.json'))}`);
