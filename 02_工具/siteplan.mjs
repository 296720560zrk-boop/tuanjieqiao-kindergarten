/* 总平面图生成器（v4.1，1F＋场地）—— 唯一真源仍是 01_契约/scene.json，改 JSON 重跑。
   用法：node 02_工具/siteplan.mjs  → 01_契约/siteplan.svg */
import { readFileSync, writeFileSync } from 'node:fs';

const ROOT = 'D:/WorkBuddyGames/团结桥幼儿园沙盘';
const scene = JSON.parse(readFileSync(`${ROOT}/01_契约/scene.json`, 'utf8'));

const S = 10;                       // px per meter
const M = 48, T = 84;
const W = M * 2 + 60 * S;
const H = T + 48 * S + 90;

const X = (x) => +(M + (x + 24) * S).toFixed(2);
const Y = (z) => +(T + (48 + z) * S).toFixed(2);   // z=−48(北) → 顶部；z=0(大门) → 底部
const rectOf = (r) => (Array.isArray(r[0]) ? { x1: r[0][0], z1: r[0][1], x2: r[1][0], z2: r[1][1] } : r);
const R = (r) => {
  const q = rectOf(r);
  return { x: X(q.x1), y: Y(q.z1), w: +((q.x2 - q.x1) * S).toFixed(2), h: +((q.z2 - q.z1) * S).toFixed(2), q };
};
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const room = (id) => scene.rooms.find((r) => r.id === id);
const zone = (id) => scene.zones.find((z) => z.id === id);

const C = {
  bg: '#FAF8F3', wall: '#26262A', hair: '#B9B4A6',
  class: '#F6DCA8', circ: '#EBE5D7', service: '#DDE7EC', special: '#E4E1F1', adult: '#F1DEE1', deck: '#CFE3C4',
  court: '#EFF3E5', fore: '#F4F0E7', north: '#E5E8ED', green: '#DDE9D2', svc: '#EAE7E0', ne: '#E2EBD6',
  annex: '#E9E4DA', tree: '#7FA45C', treeDark: '#5F8442',
  run1: '#2C6FD1', run2: '#E5A24B', run3: '#2F8A57',
  ink: '#1F2329', mid: '#5B5B55', soft: '#8B8679', path: '#2C6FD1',
};

let body = '';
const put = (s) => (body += s + '\n');
put(`<rect x="0" y="0" width="${W}" height="${H}" fill="${C.bg}"/>`);

const ZFILL = {
  'zone.courtyard': C.court, 'zone.forecourt': C.fore, 'zone.north.strip': C.north,
  'zone.green.east': C.green, 'zone.green.ne': C.ne, 'zone.west.yard': C.svc,
  'zone.sliver': C.green, 'zone.annex': C.annex,
  'zone.main.long': '#EFEAE0', 'zone.main.short': '#EFEAE0',
};
for (const z of scene.zones) {
  const b = R(z.rect);
  put(`<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="${ZFILL[z.id] || '#fff'}"/>`);
  if (z.kind !== 'building') {
    put(`<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="none" stroke="${C.hair}" stroke-width="0.7" stroke-dasharray="4 3"/>`);
  }
}

/* ── 围墙与大门（大门在门卫室东侧） ─────────────────────── */
{
  const b = scene.site.boundary;
  const x1 = X(b.x[0]), x2 = X(b.x[1]), z1 = Y(b.z[0]), z2 = Y(b.z[1]);
  const g = scene.site.gate;
  const gx1 = X(g.center[0] - g.width / 2), gx2 = X(g.center[0] + g.width / 2);
  put(`<path d="M ${x1} ${z2} L ${x1} ${z1} L ${x2} ${z1} L ${x2} ${z2}" fill="none" stroke="${C.wall}" stroke-width="4.4" stroke-linecap="square"/>`);
  put(`<path d="M ${x1} ${z2} L ${gx1} ${z2}" stroke="${C.wall}" stroke-width="4.4"/>`);
  put(`<path d="M ${gx2} ${z2} L ${x2} ${z2}" stroke="${C.wall}" stroke-width="4.4"/>`);
  put(`<line x1="${gx1}" y1="${z2}" x2="${gx2}" y2="${z2}" stroke="${C.run1}" stroke-width="3.4" stroke-dasharray="7 3"/>`);
  put(`<text x="${X(13.6)}" y="${Y(-2.3)}" font-size="8.8" font-weight="700" fill="${C.run1}">电动大门 4 m（中心 x=10）</text>`);
  put(`<text x="${X(-9.4)}" y="${Y(-3.0)}" font-size="6.6" fill="${C.soft}">推拉门＋铁艺小门 · 门头园名</text>`);
  put(`<text x="${X(-9.4)}" y="${Y(-5.0)}" font-size="6.6" fill="${C.soft}">门外黄色网格线（禁停）</text>`);
  put(`<text x="${x1 + 3}" y="${Y(-30)}" font-size="7" fill="${C.soft}" transform="rotate(-90 ${x1 + 3} ${Y(-30)})">围墙 H=2.2 · 猫仅无幼儿时上墙</text>`);
  put(`<text x="${x2 - 4}" y="${Y(-41)}" font-size="7" fill="${C.soft}" text-anchor="end">东围墙</text>`);
}

/* ── 分楼（1F 食堂：餐位在北，准备/取餐在南） ───────────── */
{
  const an = scene.buildings.find((b) => b.id === 'building.annex');
  const b = R(an.rect);
  put(`<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="${C.annex}" stroke="${C.wall}" stroke-width="1.8"/>`);

  const co = room('corridor.annex.1F');
  const cq = R(co.rect);
  put(`<rect x="${cq.x}" y="${cq.y}" width="${cq.w}" height="${cq.h}" fill="${C.circ}"/>`);
  put(`<text x="${cq.x + cq.w / 2}" y="${cq.y + 96}" font-size="6.4" text-anchor="middle" fill="${C.mid}" transform="rotate(-90 ${cq.x + cq.w / 2} ${cq.y + 96})">分楼走廊 2.2</text>`);
  // 楼梯口：正对夹角楼梯厅
  const sy = Y(co.stairAt);
  put(`<rect x="${cq.x + 1}" y="${sy - 16}" width="${cq.w - 2}" height="32" fill="#DCD6C6" stroke="${C.soft}" stroke-width="0.6"/>`);
  for (let i = 1; i < 4; i++) put(`<line x1="${cq.x + 1}" y1="${sy - 16 + i * 8}" x2="${cq.x + cq.w - 1}" y2="${sy - 16 + i * 8}" stroke="${C.soft}" stroke-width="0.6"/>`);
  put(`<text x="${cq.x + cq.w / 2}" y="${sy - 20}" font-size="6.2" text-anchor="middle" fill="${C.mid}">梯</text>`);

  const can = room('room.annex.1F.canteen');
  const PN = { seat: '餐位', cook: '灶台·做菜', prep: '准备间', dining: '备餐取餐' };
  for (const p of can.parts) {
    const q = R(p.rect);
    put(`<rect x="${q.x}" y="${q.y}" width="${q.w}" height="${q.h}" fill="${C.service}" stroke="${C.hair}" stroke-width="0.7" stroke-dasharray="3 2"/>`);
    const cy = q.y + q.h / 2;
    put(`<text x="${q.x + q.w / 2}" y="${cy - 1}" font-size="7.2" text-anchor="middle" fill="${C.ink}">${PN[p.type]}</text>`);
    if (q.h > 34) put(`<text x="${q.x + q.w / 2}" y="${cy + 9}" font-size="6.4" text-anchor="middle" fill="${C.soft}">${p.area} ㎡</text>`);
  }
  // 食堂门（东墙，正对楼梯厅）
  put(`<line x1="${b.x + b.w}" y1="${Y(-35)}" x2="${b.x + b.w - 5}" y2="${Y(-35)}" stroke="${C.run1}" stroke-width="2.6"/>`);
  put(`<text x="${b.x + b.w + 4}" y="${Y(-35) + 3}" font-size="6" fill="${C.run1}">门</text>`);

  const wy = R(zone('zone.west.yard').rect);
  put(`<text x="${wy.x + 6}" y="${wy.y + 22}" font-size="8.6" font-weight="700" fill="${C.ink}">分楼 10×24</text>`);
  put(`<text x="${wy.x + 6}" y="${wy.y + 34}" font-size="6.6" fill="${C.soft}">1F 食堂 187.2 ㎡（餐位在北）</text>`);
  put(`<text x="${wy.x + 6}" y="${wy.y + 45}" font-size="6.6" fill="${C.soft}">2F 美食屋·美术·仓库</text>`);
  put(`<text x="${wy.x + 6}" y="${wy.y + 56}" font-size="6.4" fill="${C.soft}">3F 行政会议·行政办·园长室</text>`);
  put(`<text x="${wy.x + 6}" y="${wy.y + 78}" font-size="7.2" font-weight="700" fill="${C.run3}">西侧后勤院 110 ㎡</text>`);
  put(`<text x="${wy.x + 6}" y="${wy.y + 90}" font-size="6.2" fill="${C.soft}">食堂后勤门 · 餐车回车</text>`);
  // 后勤门（南墙）
  put(`<line x1="${X(-20)}" y1="${Y(-20)}" x2="${X(-20)}" y2="${Y(-20) + 5}" stroke="${C.run3}" stroke-width="2.6"/>`);
}

/* ── 主楼 1F ──────────────────────────────────────────── */
const TYPE_FILL = { class: C.class, circulation: C.circ, service: C.service, special: C.special, adult: C.adult, deck: C.deck };
{
  for (const b of [R([[-14, -38], [16, -29]]), R([[-14, -29], [-2, -11]])])
    put(`<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="#F3EEE4" stroke="${C.wall}" stroke-width="2"/>`);

  const one = scene.rooms.filter((r) => r.floor === 1 && r.id.includes('.main.'));
  for (const rm of one) {
    const q = R(rm.rect);
    put(`<rect x="${q.x}" y="${q.y}" width="${q.w}" height="${q.h}" fill="${TYPE_FILL[rm.type] || '#fff'}"/>`);
  }
  for (const rm of one)
    for (const p of rm.parts || []) {
      const q = R(p.rect);
      put(`<rect x="${q.x}" y="${q.y}" width="${q.w}" height="${q.h}" fill="none" stroke="${C.hair}" stroke-width="0.6" stroke-dasharray="3 2"/>`);
    }
  for (const rm of one) {
    const q = R(rm.rect);
    put(`<rect x="${q.x}" y="${q.y}" width="${q.w}" height="${q.h}" fill="none" stroke="${C.wall}" stroke-width="1.1"/>`);
  }
  put(`<path d="M ${X(-14)} ${Y(-11)} L ${X(-14)} ${Y(-38)} L ${X(16)} ${Y(-38)} L ${X(16)} ${Y(-29)} L ${X(-2)} ${Y(-29)} L ${X(-2)} ${Y(-11)} Z" fill="none" stroke="${C.wall}" stroke-width="2.8"/>`);
}

const NAME = { 'class.main.1F.baobao': '宝宝班', 'class.main.1F.xiaoyi': '小一班', 'class.main.1F.xiaoer': '小二班', 'room.main.1F.print': '文印室', 'room.main.1F.clinic': '保健室', 'room.main.1F.wc': '厕所' };
for (const rm of scene.rooms) {
  if (rm.floor !== 1 || !rm.id.includes('.main.') || rm.type === 'circulation') continue;
  const q = R(rm.rect);
  const nm = NAME[rm.id] || rm.name || rm.id;
  const cx = q.x + q.w / 2, cy = q.y + q.h / 2;
  if (q.w < 46) {
    put(`<text x="${cx}" y="${cy + 2}" font-size="6.6" font-weight="600" text-anchor="middle" fill="${C.ink}" transform="rotate(-90 ${cx} ${cy})">${esc(nm)}</text>`);
  } else {
    put(`<text x="${cx}" y="${cy - 2}" font-size="10.2" font-weight="700" text-anchor="middle" fill="${C.ink}">${esc(nm)}</text>`);
    put(`<text x="${cx}" y="${cy + 10}" font-size="7.4" text-anchor="middle" fill="${C.soft}">${rm.area} ㎡</text>`);
  }
}
{
  const st = R(room('room.main.1F.stair').rect);
  put(`<text x="${st.x + st.w / 2}" y="${st.y + 46}" font-size="10.2" font-weight="700" text-anchor="middle" fill="${C.ink}">楼梯厅</text>`);
  put(`<text x="${st.x + st.w / 2}" y="${st.y + 58}" font-size="7" text-anchor="middle" fill="${C.soft}">81 ㎡ · 夹角楼</text>`);
  const cl = R(room('corridor.main.1F').rect);
  put(`<text x="${cl.x + 118}" y="${cl.y + cl.h / 2 + 2.6}" font-size="7.2" fill="${C.mid}">走廊 2.2 · 46.2 ㎡</text>`);
  const cs = R(room('corridor.main.short.1F').rect);
  put(`<text x="${cs.x + cs.w / 2}" y="${cs.y + 76}" font-size="6.8" text-anchor="middle" fill="${C.mid}" transform="rotate(-90 ${cs.x + cs.w / 2} ${cs.y + 76})">短翼走廊 2.2</text>`);
}
{
  const t = scene.buildings.find((b) => b.id === 'building.main').stairTower;
  const cx = X(t.center[0]), cy = Y(t.center[1]), r = t.radius * S;
  put(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${C.run1}" stroke-width="1.3" stroke-dasharray="5 3"/>`);
  
}

/* ── 门卫室（走廊东侧）＋入园连廊 ───────────────────────── */
{
  const g = R(scene.gatehouse.rect);
  put(`<rect x="${g.x}" y="${g.y}" width="${g.w}" height="${g.h}" fill="#F7E6C8" stroke="${C.wall}" stroke-width="1.6"/>`);
  put(`<text x="${g.x + g.w / 2}" y="${g.y + 16}" font-size="7.4" font-weight="700" text-anchor="middle" fill="${C.ink}">门卫室</text>`);
  put(`<text x="${g.x + g.w / 2}" y="${g.y + 30}" font-size="6.2" text-anchor="middle" fill="${C.soft}">${(scene.gatehouse.size || []).join('×')}</text>`);
  // 后门（西墙）通连廊
  

  for (const leg of scene.linkCanopy.legs || []) {
    const q = R(leg.rect);
    put(`<rect x="${q.x}" y="${q.y}" width="${q.w}" height="${q.h}" fill="#E9DCC2" stroke="${C.soft}" stroke-width="1" stroke-dasharray="4 2"/>`);
    if (leg.dir === 'N-S') {
      put(`<text x="${q.x + q.w / 2}" y="${q.y + q.h / 2}" font-size="5.8" text-anchor="middle" fill="${C.mid}" transform="rotate(-90 ${q.x + q.w / 2} ${q.y + q.h / 2})">入园连廊</text>`);
    } else {
      put(`<text x="${q.x + q.w / 2}" y="${q.y + q.h / 2 + 2}" font-size="6" text-anchor="end" fill="${C.mid}">入园连廊 2.2</text>`);
    }
  }
}

/* ── 跑道（南北贯通）─────────────────────────────────────── */
{
  const rw = scene.courtyard.runway;
  const r = rectOf(rw.rect);
  const Wm = (r.x2 - r.x1) / rw.strips.length;
  rw.strips.forEach((c, i) => {
    put(`<rect x="${X(r.x1 + i * Wm)}" y="${Y(r.z1)}" width="${Wm * S}" height="${(r.z2 - r.z1) * S}" fill="${c}" opacity="0.26"/>`);
  });
  put(`<text x="${X(r.x1) - 7}" y="${Y((r.z1 + r.z2) / 2)}" font-size="6.8" fill="${C.mid}" text-anchor="middle" transform="rotate(-90 ${X(r.x1) - 7} ${Y((r.z1 + r.z2) / 2)})">三色跑道 ${rw.length} m</text>`);
}

/* ── 园内道路：塔东侧主通道 + 后场支路（通自行车棚） ────── */
{
  for (const p of scene.paths || []) {
    const q = rectOf(p.rect);
    const x = X(q.x1), y = Y(q.z1), w = (q.x2 - q.x1) * S, h = (q.z2 - q.z1) * S;
    put(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#C2BEB5" opacity="0.75" stroke="#A39E94" stroke-width="0.6"/>`);
    if (p.dir === "N-S") {
      put(`<line x1="${x + w / 2}" y1="${y + 6}" x2="${x + w / 2}" y2="${y + h - 6}" stroke="#8F8A80" stroke-width="0.9" stroke-dasharray="7 6"/>`);
      const cy = y + h * 0.16;
      put(`<text x="${x + w / 2}" y="${cy}" font-size="6.8" font-weight="600" text-anchor="middle" fill="#3F3B34" transform="rotate(-90 ${x + w / 2} ${cy})">塔东侧通道 3.2 m</text>`);
    } else {
      put(`<line x1="${x + 6}" y1="${y + h / 2}" x2="${x + w - 6}" y2="${y + h / 2}" stroke="#8F8A80" stroke-width="0.9" stroke-dasharray="7 6"/>`);
      put(`<text x="${x + w * 0.46}" y="${y + h / 2 + 2.3}" font-size="6.2" font-weight="600" text-anchor="middle" fill="#33302A" paint-order="stroke" stroke="#FAF8F3" stroke-width="2.8">棚前通道 3 m · 东接塔东侧主通道</text>`);
    }
  }
}

/* ── 器械四件（绿化带之外） ─────────────────────────────── */
{
  const pz = scene.playZone;
  const boxes = [
    ['construct', '#C9B48A', '#8C7A4E', '建构区'],
    ['flag', '#D9D3C2', '#9C9A93', ''],
    ['climbing', '#8FB37A', '#5E7F4B', '攀爬区'],
    ['slide', '#E5A24B', '#B87F2E', '滑梯'],
  ];
  for (const [k, fill, stroke, label] of boxes) {
    const q = R(pz[k].rect);
    put(`<rect x="${q.x}" y="${q.y}" width="${q.w}" height="${q.h}" rx="3" fill="${fill}" opacity="0.38" stroke="${stroke}" stroke-width="0.9"${label ? '' : ' stroke-dasharray="3 2"'}/>`);
    if (label) put(`<text x="${q.x + q.w / 2}" y="${q.y + q.h / 2 + 2.6}" font-size="8" font-weight="600" text-anchor="middle" fill="#4A3B22">${label}</text>`);
  }
  const f = R(pz.flag.rect);
  put(`<circle cx="${f.x + f.w / 2}" cy="${f.y + f.h / 2}" r="2.4" fill="${C.mid}"/>`);
  put(`<text x="${f.x + f.w + 5}" y="${f.y + f.h / 2 + 2.6}" font-size="6.6" fill="${C.mid}">升旗台 3×2</text>`);
}

/* ── 两排座＋爬藤拱门（v5.3：两条走廊交界的入口）────────────── */
{
  const se = scene.courtyard.seats;
  const tr = scene.landscape.trellis;
  const [sx, sz] = se.position;
  const [sw, sd] = se.size || [2.2, 0.42];
  const sg = se.gap ?? 0.08;
  const z0 = sz - (sd * 2 + sg) / 2;
  for (let i = 0; i < (se.rows || 2); i++) {
    const zz = z0 + i * (sd + sg);
    put(`<rect x="${X(sx - sw / 2)}" y="${Y(zz)}" width="${sw * S}" height="${sd * S}" rx="1.2" fill="#A9773F" opacity="0.85" stroke="#8A6A3A" stroke-width="0.5"/>`);
  }
  // 拱门：钢架跨 + 藤蔓（绿色半透明），跨在拐角外侧
  const aw = tr.width || 2.6, ad = tr.depth || 0.8;
  const ax1 = X(tr.at[0] - aw / 2), ax2 = X(tr.at[0] + aw / 2);
  const ay1 = Y(tr.at[1] - ad / 2), ay2 = Y(tr.at[1] + ad / 2);
  const amy = (ay1 + ay2) / 2;
  put(`<rect x="${ax1}" y="${ay1}" width="${ax2 - ax1}" height="${ay2 - ay1}" fill="#8FB37A" opacity="0.45" stroke="#4E6B3C" stroke-width="1.1"/>`);
  for (let i = 1; i <= 3; i++) {
    const gx = ax1 + ((ax2 - ax1) * i) / 4;
    put(`<line x1="${gx}" y1="${ay1}" x2="${gx}" y2="${ay2}" stroke="#4E6B3C" stroke-width="0.55" stroke-dasharray="1.6 1.6"/>`);
  }
  put(`<line x1="${ax1}" y1="${amy}" x2="${ax2}" y2="${amy}" stroke="#3F5730" stroke-width="2.2"/>`);
  put(`<rect x="${ax1 - 1.2}" y="${ay1 - 1}" width="2.8" height="${ay2 - ay1 + 2}" fill="#3F5730"/>`);
  put(`<rect x="${ax2 - 1.6}" y="${ay1 - 1}" width="2.8" height="${ay2 - ay1 + 2}" fill="#3F5730"/>`);
  // 标签：座位名字放在廊内座位东侧，拱门名字引到内院空地
  put(`<text x="${X(sx + sw / 2) + 4}" y="${Y(sz) + 2.2}" font-size="5.8" font-weight="600" fill="#4A3B22" paint-order="stroke" stroke="#FAF8F3" stroke-width="2.6">两排座</text>`);
  put(`<line x1="${ax1 + 1}" y1="${ay2 + 1}" x2="${X(-1.75)}" y2="${Y(-25.9)}" stroke="#4E6B3C" stroke-width="0.5" stroke-dasharray="2 2"/>`);
  put(`<text x="${X(-1.6)}" y="${Y(-25.7)}" font-size="6.2" font-weight="600" fill="#3F5730" paint-order="stroke" stroke="#FAF8F3" stroke-width="2.8">藤架拱门（进走廊）</text>`);
}

/* ── 拱门旁四件小件（v5.4）：遮阳伞×2、白色玩具柜、花坛、攀爬架 ── */
{
  const fu = scene.courtyard.furniture || {};
  const tri = scene.landscape.trellis;
  // 花坛（先画，压在铺地之上）
  if (fu.flowerBed) {
    const q = R(fu.flowerBed.rect);
    put(`<rect x="${q.x}" y="${q.y}" width="${q.w}" height="${q.h}" fill="#9DBB78" opacity="0.62" stroke="#5E7F4B" stroke-width="0.9"/>`);
    put(`<rect x="${q.x + 1.4}" y="${q.y + 1.4}" width="${q.w - 2.8}" height="${q.h - 2.8}" fill="none" stroke="#6E8F52" stroke-width="0.5"/>`);
    const fl = ['#D2678A', '#E5A24B', '#C2416A', '#E8C24B'];
    for (let i = 0; i < 4; i++) {
      put(`<circle cx="${(q.x + 6 + i * (q.w - 12) / 3).toFixed(2)}" cy="${(q.y + q.h / 2).toFixed(2)}" r="1.35" fill="${fl[i]}"/>`);
    }
    put(`<text x="${q.x + q.w / 2}" y="${q.y + q.h + 6.2}" font-size="5.8" font-weight="600" text-anchor="middle" fill="#3F5730" paint-order="stroke" stroke="#FAF8F3" stroke-width="2.4">花坛</text>`);
  }
  // 白色玩具柜（廊下贴北墙）
  if (fu.toyCabinet) {
    const q = R(fu.toyCabinet.rect);
    put(`<rect x="${q.x}" y="${q.y}" width="${q.w}" height="${q.h}" fill="${fu.toyCabinet.color || '#F1F2EE'}" stroke="#8E8A80" stroke-width="0.9"/>`);
    const bins = fu.toyCabinet.bins || [];
    bins.forEach((c, i) => {
      put(`<rect x="${q.x + 1.6 + i * ((q.w - 3.2) / 3)}" y="${q.y + 1.2}" width="${(q.w - 3.2) / 3 - 1}" height="${q.h - 2.4}" fill="${c}" opacity="0.85"/>`);
    });
    // 引线拉到内院空地标注
    put(`<line x1="${q.x + q.w - 1}" y1="${q.y + q.h}" x2="${X(5.25)}" y2="${Y(-28.15)}" stroke="#7A756B" stroke-width="0.5" stroke-dasharray="2 2"/>`);
    put(`<text x="${X(5.4)}" y="${Y(-28.05)}" font-size="5.9" font-weight="600" fill="#3A3A34" paint-order="stroke" stroke="#FAF8F3" stroke-width="2.5">白色玩具柜</text>`);
  }
  // 小型攀爬构架
  if (fu.climbFrame) {
    const q = R(fu.climbFrame.rect);
    put(`<rect x="${q.x}" y="${q.y}" width="${q.w}" height="${q.h}" fill="#C9AE84" opacity="0.55" stroke="#8A6A3A" stroke-width="0.9"/>`);
    put(`<line x1="${q.x + 1.5}" y1="${q.y + 1.5}" x2="${q.x + q.w - 1.5}" y2="${q.y + q.h - 1.5}" stroke="#8A6A3A" stroke-width="0.55"/>`);
    put(`<line x1="${q.x + q.w - 1.5}" y1="${q.y + 1.5}" x2="${q.x + 1.5}" y2="${q.y + q.h - 1.5}" stroke="#8A6A3A" stroke-width="0.55"/>`);
    for (const [px, py] of [[q.x + 1.2, q.y + 1.2], [q.x + q.w - 1.2, q.y + 1.2], [q.x + 1.2, q.y + q.h - 1.2], [q.x + q.w - 1.2, q.y + q.h - 1.2]]) {
      put(`<circle cx="${px.toFixed(2)}" cy="${py.toFixed(2)}" r="1.1" fill="#7A5C33"/>`);
    }
    put(`<text x="${q.x + q.w / 2}" y="${q.y + q.h / 2 + 2.2}" font-size="5.8" font-weight="600" text-anchor="middle" fill="#4A3B22" paint-order="stroke" stroke="#EFE6D6" stroke-width="2.4">攀爬架</text>`);
  }
  // 红紫遮阳伞×2：伞面＋辐条，引一条线标注
  const ps = fu.parasols || [];
  for (const p of ps) {
    const cx = X(p.at[0]), cy = Y(p.at[1]), r = (p.dia / 2) * S;
    put(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="${p.color}" opacity="0.5" stroke="${p.color}" stroke-width="1.1"/>`);
    for (let i = 0; i < 8; i++) {
      const a = (Math.PI / 4) * i;
      put(`<line x1="${cx}" y1="${cy}" x2="${(cx + r * Math.cos(a)).toFixed(2)}" y2="${(cy + r * Math.sin(a)).toFixed(2)}" stroke="${p.color}" stroke-width="0.45" opacity="0.75"/>`);
    }
    put(`<circle cx="${cx}" cy="${cy}" r="1.3" fill="#FFFFFF" stroke="${p.color}" stroke-width="0.7"/>`);
    put(`<circle cx="${cx}" cy="${cy}" r="${r * 0.42}" fill="none" stroke="#FFFFFF" stroke-width="0.5" stroke-dasharray="1.4 1.4" opacity="0.8"/>`);
  }
  if (ps.length) {
    const mid = ps[0];
    put(`<line x1="${X(mid.at[0] + mid.dia / 2)}" y1="${Y(mid.at[1])}" x2="${X(4.1)}" y2="${Y(-22.1)}" stroke="${mid.color}" stroke-width="0.5" stroke-dasharray="2 2"/>`);
    put(`<text x="${X(4.25)}" y="${Y(-21.95)}" font-size="5.9" font-weight="600" fill="#8E2F52" paint-order="stroke" stroke="#FAF8F3" stroke-width="2.5">红紫遮阳伞 ×2</text>`);
  }
  // 收起的那把（照片里拱门左侧，枣红、伞骨收拢）
  const fp = fu.foldedParasol;
  if (fp) {
    const cx = X(fp.at[0]), cy = Y(fp.at[1]);
    const rr = Math.max((fp.dia / 2) * S, 2.1);
    put(`<circle cx="${cx}" cy="${cy}" r="${rr}" fill="${fp.color}" opacity="0.9" stroke="#5E1B2C" stroke-width="0.7"/>`);
    for (let i = 0; i < 4; i++) {
      const a = (Math.PI / 2) * i + Math.PI / 4;
      put(`<line x1="${cx}" y1="${cy}" x2="${(cx + rr * 1.35 * Math.cos(a)).toFixed(2)}" y2="${(cy + rr * 1.35 * Math.sin(a)).toFixed(2)}" stroke="${fp.color}" stroke-width="0.5"/>`);
    }
    put(`<line x1="${cx - rr}" y1="${cy}" x2="${X(-3.7)}" y2="${Y(-26.95)}" stroke="#7A3746" stroke-width="0.5" stroke-dasharray="2 2"/>`);
    put(`<text x="${X(-3.85)}" y="${Y(-27.05)}" font-size="5.4" font-weight="600" fill="#7E2440" paint-order="stroke" stroke="#FAF8F3" stroke-width="2.4">遮阳伞（收）</text>`);
  }
  void tri;
}

/* ── 东侧绿化带：大树、沙池、水池 ───────────────────────── */
{
  const ge = scene.greenEast;
  const b = R(zone('zone.green.east').rect);
  put(`<text x="${b.x + 6}" y="${b.y + 16}" font-size="7.4" font-weight="600" fill="#4F6B3C">东侧绿化带 304 ㎡</text>`);
  put(`<text x="${b.x + 6}" y="${b.y + 27}" font-size="6.2" fill="#5F7A48">8×38 · 整条贴东围墙</text>`);

  for (const t of scene.landscape.trees.filter((x) => x.id.startsWith('tree.camphor.g'))) {
    const [px, pz] = t.at;
    const r = (t.crown / 2) * S;
    put(`<circle cx="${X(px)}" cy="${Y(pz)}" r="${r}" fill="${C.tree}" opacity="0.26"/>`);
    put(`<circle cx="${X(px)}" cy="${Y(pz)}" r="${r * 0.5}" fill="${C.tree}" opacity="0.36"/>`);
    put(`<circle cx="${X(px)}" cy="${Y(pz)}" r="1.8" fill="${C.treeDark}"/>`);
  }

  for (const [k, fill, stroke, label, color] of [
    ['sandpit', '#D8C79A', '#A9925F', '沙池', '#6B5A32'],
    ['pool', '#8FBFCB', '#5C93A2', '水池', '#2F5F6E'],
  ]) {
    const p = ge[k];
    if (!p) continue;
    const q = R(p.rect);
    put(`<rect x="${q.x}" y="${q.y}" width="${q.w}" height="${q.h}" fill="${fill}" opacity="0.6" stroke="${stroke}" stroke-width="0.9"/>`);
    put(`<text x="${q.x + q.w / 2}" y="${q.y + q.h / 2 + 2.4}" font-size="7" font-weight="600" text-anchor="middle" fill="${color}">${label} ${p.area} ㎡</text>`);
  }
}

/* ── 小木屋 / 石榴树 / 其余乔木 ──────────────────────────── */
{
  const th = scene.courtyard.treehouse.position;
  const cx = X(th[0]), cy = Y(th[1]);
  const hostTree = (scene.landscape.trees || []).find((t) => t.id === scene.courtyard.treehouse.host);
  put(`<circle cx="${cx}" cy="${cy}" r="${((hostTree?.crown || 5) / 2) * S * 0.95}" fill="${C.tree}" opacity="0.26"/>`);
  put(`<rect x="${cx - 15}" y="${cy - 15}" width="30" height="30" fill="#C79A5E" stroke="#8A6A3A" stroke-width="1.1"/>`);
  put(`<path d="M ${cx - 18} ${cy - 15} L ${cx} ${cy - 27} L ${cx + 18} ${cy - 15} Z" fill="#8A6A3A"/>`);
  put(`<text x="${cx}" y="${cy - 12}" font-size="7.2" font-weight="700" text-anchor="middle" fill="#4A3B22" paint-order="stroke" stroke="#FAF8F3" stroke-width="2.4">小木屋</text>`);
  put(`<text x="${cx}" y="${cy - 33}" font-size="6" text-anchor="middle" fill="${C.soft}" paint-order="stroke" stroke="#FAF8F3" stroke-width="2.4">架在桂花树上</text>`);

  for (const t of scene.landscape.trees.filter((x) => !x.id.startsWith('tree.camphor.g'))) {
    const [px, pz] = t.at;
    const r = (t.crown / 2) * S;
    put(`<circle cx="${X(px)}" cy="${Y(pz)}" r="${r}" fill="${C.tree}" opacity="0.22"/>`);
    put(`<circle cx="${X(px)}" cy="${Y(pz)}" r="${r * 0.55}" fill="${C.tree}" opacity="0.34"/>`);
    put(`<circle cx="${X(px)}" cy="${Y(pz)}" r="1.8" fill="${C.treeDark}"/>`);
    if (t.seat) {
      put(`<circle cx="${X(px)}" cy="${Y(pz)}" r="${(t.seatRadius || 1.4) * S}" fill="#C79A5E" opacity="0.9" stroke="#8A6A3A" stroke-width="0.8"/>`);
      put(`<text x="${X(px)}" y="${Y(pz) - r - 7}" font-size="6.4" text-anchor="middle" fill="#5B4A2E" paint-order="stroke" stroke="#FAF8F3" stroke-width="2.6">石榴树＋圆坐台</text>`);
    }
  }
}

/* ── 自行车棚：沿北围墙的东西向长棚（v5.2，30×7）──────────── */
{
  const ns = scene.northStrip;
  const b = R(ns.bikeShed.rect);
  const L = ns.bikeShed.length || 30;
  const W = ns.bikeShed.width || 7;
  put(`<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="#CBD2DC" opacity="0.62" stroke="#7D8490" stroke-width="1.3" stroke-dasharray="7 3"/>`);
  // 柱网：柱距 3 m，南北两排立住
  const cols = Math.round(L / 3);
  for (let i = 0; i <= cols; i++) {
    const px = b.x + (b.w * i) / cols;
    put(`<line x1="${px}" y1="${b.y + 3}" x2="${px}" y2="${b.y + b.h - 3}" stroke="#A8AEB8" stroke-width="0.55" opacity="0.85"/>`);
    put(`<circle cx="${px}" cy="${b.y + 4}" r="1" fill="#7D8490"/>`);
    put(`<circle cx="${px}" cy="${b.y + b.h - 4}" r="1" fill="#7D8490"/>`);
  }
  put(`<text x="${b.x + 10}" y="${b.y + b.h / 2 - 3}" font-size="8" font-weight="700" fill="#3B4350" paint-order="stroke" stroke="#E9EDF3" stroke-width="2.6">自行车棚 ${L}×${W}</text>`);
  put(`<text x="${b.x + 10}" y="${b.y + b.h / 2 + 9}" font-size="6.4" fill="#5A6370" paint-order="stroke" stroke="#E9EDF3" stroke-width="2.6">棚下双排停车 · 柱距 3 m · ${ns.bikeShed.area || L * W} ㎡</text>`);
  const nz = R(ns.rect);
  put(`<text x="${nz.x + 60}" y="${nz.y + 19}" font-size="8" fill="#5A6370">北侧后场 500 ㎡（棚外空地 · 临时停车 · 幼儿滑步车道）</text>`);
}

/* ── 分区名 ───────────────────────────────────────────── */
{
  const ZL = [
    ['zone.forecourt', '前庭 468 ㎡', -22, -5, 'start'],
    ['zone.courtyard', '内院 600 ㎡', 11, -17, 'start'],
    ['zone.green.ne', '东北角绿地 108 ㎡', 16.6, -32, 'start'],
  ];
  for (const [id, txt, px, pz, anchor] of ZL) {
    if (!zone(id)) continue;
    put(`<text x="${X(px)}" y="${Y(pz)}" font-size="8.4" font-weight="600" fill="#8B8679" letter-spacing="0.5" text-anchor="${anchor}">${txt}</text>`);
  }
}

/* ── 动线 ─────────────────────────────────────────────── */
{
  const OFF = { 1: [0, -16], 2: [26, 8], 3: [12, 20], 4: [26, 14], 5: [14, 0], 6: [-30, -40] };
  const pts = scene.walk.steps.map((s) => [X(s.pos[0]), Y(s.pos[1])]);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'} ${p[0]} ${p[1]}`).join(' ');
  put(`<path d="${d}" fill="none" stroke="${C.path}" stroke-width="1.7" stroke-dasharray="7 4" stroke-linecap="round"/>`);
  scene.walk.steps.forEach((s, i) => {
    const [px, py] = pts[i];
    const [dx, dy] = OFF[s.n] || [0, 0];
    put(`<circle cx="${px + dx}" cy="${py + dy}" r="7.6" fill="#fff" stroke="${C.path}" stroke-width="1.3"/>`);
    put(`<text x="${px + dx}" y="${py + dy + 3.2}" font-size="7.6" font-weight="700" text-anchor="middle" fill="${C.path}">${s.n}</text>`);
    if (dx || dy) put(`<line x1="${px}" y1="${py}" x2="${px + dx * 0.55}" y2="${py + dy * 0.55}" stroke="${C.path}" stroke-width="0.7"/>`);
  });
}

/* ── 标题 / 指北针 / 比例尺 / 图例 ─────────────────────── */
put(`<text x="${M}" y="34" font-size="17" font-weight="700" fill="${C.ink}">团结桥幼儿园分园 · 总平面（1F＋场地）</text>`);
put(`<text x="${M}" y="52" font-size="8.2" fill="${C.soft}">契约 v${scene.meta.version}｜场地 60×48＝2880 ㎡｜主楼 L 形：长翼 30×9 ＋ 短翼 12×18 ＝486 ㎡/层｜分楼 10×24 ＝240 ㎡/层｜北 = −Z，南（大门）= 0</text>`);
put(`<text x="${M}" y="66" font-size="8.2" fill="${C.run1}">入园：① 大门 → ② 门卫室 → ③ 后门进连廊 → ④ 进楼第一间小一班 → ⑤ 小二班 → ⑥ 楼梯厅右转</text>`);
{
  const nx = W - M - 26, ny = 40;
  put(`<path d="M ${nx} ${ny + 16} L ${nx} ${ny - 10} M ${nx - 5} ${ny - 2} L ${nx} ${ny - 12} L ${nx + 5} ${ny - 2}" fill="none" stroke="${C.ink}" stroke-width="1.4"/>`);
  put(`<text x="${nx}" y="${ny + 29}" font-size="9" font-weight="700" text-anchor="middle" fill="${C.ink}">N</text>`);
}
{
  const y = H - 46, x0 = M;
  put(`<rect x="${x0}" y="${y}" width="${10 * S}" height="5" fill="#fff" stroke="${C.mid}" stroke-width="0.8"/>`);
  for (let i = 0; i < 10; i += 2) put(`<rect x="${x0 + i * S}" y="${y}" width="${S}" height="5" fill="${C.mid}"/>`);
  put(`<text x="${x0}" y="${y + 16}" font-size="7.2" fill="${C.mid}">0</text>`);
  put(`<text x="${x0 + 5 * S}" y="${y + 16}" font-size="7.2" text-anchor="middle" fill="${C.mid}">5 m</text>`);
  put(`<text x="${x0 + 10 * S}" y="${y + 16}" font-size="7.2" text-anchor="end" fill="${C.mid}">10 m</text>`);
}
{
  const items = [['班级', C.class], ['走廊', C.circ], ['专室', C.special], ['厨房/辅助', C.service], ['内院', C.court], ['绿化带', C.green], ['车棚带', C.north], ['园内通道', '#C2BEB5']];
  let lx = M + 122, ly = H - 42;
  for (const [nm, c] of items) {
    put(`<rect x="${lx}" y="${ly - 8}" width="10" height="10" fill="${c}" stroke="${C.hair}" stroke-width="0.7"/>`);
    put(`<text x="${lx + 13}" y="${ly + 1}" font-size="7.2" fill="${C.mid}">${nm}</text>`);
    lx += 13 + nm.length * 7.4 + 13;
    if (lx > W - 130) { ly += 14; lx = M + 122; }
  }
  put(`<text x="${W - M}" y="${H - 12}" font-size="6.8" text-anchor="end" fill="${C.soft}">桂花在小木屋 · 石榴在门卫室北窗外圆坐台 · 香樟沿东墙绿化带 · 猫仅无幼儿时上墙</text>`);
}

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="'Microsoft YaHei','PingFang SC',sans-serif">
${body}</svg>`;
writeFileSync(`${ROOT}/01_契约/siteplan.svg`, svg, 'utf8');
console.log('siteplan.svg', W + '×' + H);
