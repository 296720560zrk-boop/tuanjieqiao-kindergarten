#!/usr/bin/env node
/**
 * 由 01_契约/scene.json 生成 01_契约/floorplans.svg
 *   上半：主楼三层（长翼 36×9 + 短翼 9×18，圆弧塔 r4）
 *   下半：分楼三层（24×10，独立体块）
 * 用法：node 02_工具/floorplan.mjs
 * 只读契约、只写 svg；改 JSON 后重跑，禁止手改 svg。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const scene = JSON.parse(readFileSync(join(ROOT, '01_契约', 'scene.json'), 'utf8'));

const S = 12;
const PAD_L = 58;
const PAD_T = 112;
const FLOOR_H = 372;     // 主楼每层占高
const ANNEX_STEP = 330;  // 分楼每层占高
const W = 836;

const floors = scene.floors || [];
const mainFloors = floors.filter((f) => f.building !== 'annex');
const annexFloors = floors.filter((f) => f.building === 'annex');
const ANNEX_TOP = PAD_T + FLOOR_H * mainFloors.length + 54;
const H = ANNEX_TOP + ANNEX_STEP * annexFloors.length + 24;

const X = (x) => +(PAD_L + (x + 24) * S).toFixed(1);
const Y = (z, oy, z0) => +(oy + (z - z0) * S).toFixed(1);

const STYLE = {
  class: { f: '#E8F1FB', s: '#5B8FD6' },
  circulation: { f: '#F1F0EB', s: '#9C9A93' },
  adult: { f: '#FBEEE2', s: '#D08A4E' },
  deck: { f: '#E9F5EA', s: '#5C9E6B' },
  special: { f: '#EFEAF6', s: '#8F79B8' },
  service: { f: '#F6F2E9', s: '#B39A6B' },
};
const PART = { activity: '活动室', nap: '午睡室', wc: '卫生间', storage: '储藏', 'book-corner': '绘本角', 'stair-hall': '楼梯厅', passage: '小过道', prep: '准备间', cook: '灶台·做菜', dining: '备餐取餐', seat: '餐位' };
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

const ROOM_NAME = {
  'room.annex.1F.canteen': '食堂',
  'room.annex.2F.art': '美术专室',
  'room.annex.2F.store': '仓库',
  'room.annex.2F.food': '美食屋',
  'room.annex.3F.meeting': '行政会议室',
  'room.annex.3F.office': '行政办公室',
  'room.annex.3F.principal': '园长室',
  'room.main.1F.print': '打印室',
  'room.main.1F.clinic': '保健室',
  'room.main.1F.wc': '厕所',
  'room.main.2F.store': '仓库',
  'room.main.2F.construct': '建构专室',
  'room.main.2F.science': '科学发现室',
  'room.main.3F.kiosk': '小仓库',
  'room.main.3F.library': '阅览室',
  'deck.play3f': '三楼活动场',
  'room.main.3F.meeting': '教师会议室',
};
const nm = (rm) => {
  if (ROOM_NAME[rm.id]) return ROOM_NAME[rm.id];
  const cls = scene.classes.find((c) => c.room === rm.id);
  if (cls) return `${cls.name} ${cls.seats}人`;
  if (rm.isCorridor) return '走廊';
  if (rm.id.includes('stair')) return '楼梯厅';
  if (rm.id.includes('hall')) return '连接厅';
  if (rm.type === 'deck') return '三楼活动场';
  if (rm.type === 'adult') return rm.seats ? `${rm.name} ${rm.seats}座` : rm.name;
  if (rm.name) return rm.name;
  return rm.id;
};

const rectOf = (rm) => {
  const [[ax, az], [bx, bz]] = rm.rect;
  return { x1: Math.min(ax, bx), x2: Math.max(ax, bx), z1: Math.min(az, bz), z2: Math.max(az, bz) };
};

let body = '';

function renderFloor(fl, oy, opt) {
  const { z0, annex } = opt;
  const rooms = (fl.rooms || []).map((id) => scene.rooms.find((r) => r.id === id)).filter(Boolean);
  const seq = annex ? '' : (fl.level === 1 ? '　长翼：楼梯厅｜打印·保健·厕所｜宝宝班　短翼：小二班→小一班' : fl.level === 2 ? '　长翼：仓库·建构·科学发现·大二班　短翼：中一班→中二班' : '　长翼：小仓库·阅览室·教师会议室　短翼：大一班→三楼活动场');

  body += `\n  <g id="${fl.id}">\n`;
  body += `    <text x="${PAD_L}" y="${oy - 16}" font-size="12" font-weight="600" fill="#1f2329">${annex ? '分楼' : '主楼'} ${fl.level}F　<tspan fill="#6b6b66" font-weight="400" font-size="9.5">合计 ${fl.area} ㎡</tspan></text>\n`;
  if (seq) body += `    <text x="${PAD_L}" y="${oy - 3}" font-size="9" fill="#6b6b66">${esc(seq)}</text>\n`;

  // 外轮廓
  if (annex) {
    body += `    <rect x="${X(-24)}" y="${Y(-44, oy, z0)}" width="${10 * S}" height="${24 * S}" fill="#fff" stroke="#26262A" stroke-width="1.5"/>\n`;
  } else {
    body += `    <rect x="${X(-14)}" y="${Y(-38, oy, z0)}" width="${30 * S}" height="${9 * S}" fill="#fff" stroke="#26262A" stroke-width="1.5"/>\n`;
    body += `    <rect x="${X(-14)}" y="${Y(-29, oy, z0)}" width="${12 * S}" height="${18 * S}" fill="#fff" stroke="#26262A" stroke-width="1.5"/>\n`;
  }

  // 房间填充
  for (const rm of rooms) {
    const r = rectOf(rm);
    const st = STYLE[rm.type] || STYLE.circulation;
    body += `    <rect x="${X(r.x1)}" y="${Y(r.z1, oy, z0)}" width="${((r.x2 - r.x1) * S).toFixed(1)}" height="${((r.z2 - r.z1) * S).toFixed(1)}" fill="${st.f}" stroke="${st.s}" stroke-width="1"/>\n`;
  }
  // 单元内分区虚线
  for (const rm of rooms) {
    const st = STYLE[rm.type] || STYLE.circulation;
    for (const p of rm.parts || []) {
      const pr = rectOf(p);
      body += `    <rect x="${X(pr.x1)}" y="${Y(pr.z1, oy, z0)}" width="${((pr.x2 - pr.x1) * S).toFixed(1)}" height="${((pr.z2 - pr.z1) * S).toFixed(1)}" fill="none" stroke="${st.s}" stroke-width="0.6" stroke-dasharray="3 3" stroke-opacity="0.85"/>\n`;
    }
  }

  // 圆弧楼梯塔（仅主楼，凸入内院的 1/4 圆）
  if (!annex) {
    const tx = X(-5), ty = Y(-29, oy, z0), r = 3.2 * S;
    body += `    <path d="M ${tx} ${ty - r} A ${r} ${r} 0 0 1 ${tx + r} ${ty} L ${tx} ${ty} Z" fill="#fff" stroke="#26262A" stroke-width="1.2"/>\n`;
    body += `    <circle cx="${tx}" cy="${ty}" r="${r}" fill="none" stroke="#26262A" stroke-width="0.45" stroke-dasharray="2 3" opacity="0.55"/>\n`;
    body += `    <text x="${tx}" y="${ty + 4}" font-size="7" text-anchor="middle" fill="#26262A">r3.2</text>\n`;
  }

  // 房间名 + 面积
  for (const rm of rooms) {
    const r = rectOf(rm);
    const wpx = (r.x2 - r.x1) * S, hpx = (r.z2 - r.z1) * S;
    const cx = X((r.x1 + r.x2) / 2);
    if (rm.isCorridor) {
      if (hpx > wpx) {
        // 竖走廊：竖排标注
        const mx = X((r.x1 + r.x2) / 2);
        const my = Y((r.z1 + r.z2) / 2, oy, z0);
        body += `    <text x="${mx}" y="${my}" font-size="8" fill="#6b6b66" text-anchor="middle" transform="rotate(-90 ${mx} ${my})">走廊 2.2　·　${rm.area} ㎡</text>\n`;
      } else {
        body += `    <text x="${X(r.x1 + 6.4)}" y="${Y(r.z1, oy, z0) + 14}" font-size="8.2" fill="#6b6b66">走廊净宽 2.2　·　${rm.area} ㎡</text>\n`;
      }
      continue;
    }
    if (wpx < 22 || hpx < 16) continue;
    if (wpx < 52) {
      const my = Y((r.z1 + r.z2) / 2, oy, z0);
      body += `    <text x="${cx}" y="${my + 3}" font-size="8.4" font-weight="600" text-anchor="middle" fill="#1f2329" transform="rotate(-90 ${cx} ${my})">${esc(nm(rm))}</text>\n`;
      continue;
    }
    const y1 = Y(r.z1, oy, z0) + 14;
    body += `    <text x="${cx}" y="${y1}" font-size="9.6" font-weight="600" text-anchor="middle" fill="#1f2329">${esc(nm(rm))}</text>\n`;
    body += `    <text x="${cx}" y="${y1 + 11}" font-size="7.8" text-anchor="middle" fill="#6b6b66">${rm.area} ㎡</text>\n`;
  }
  // 分区小字
  for (const rm of rooms) {
    if (rm.isCorridor) continue;
    for (const p of rm.parts || []) {
      const pr = rectOf(p);
      if ((pr.x2 - pr.x1) * (pr.z2 - pr.z1) < 7) continue;
      if ((PART[p.type] || '') && nm(rm).startsWith(PART[p.type])) continue;
      const py = Y((pr.z1 + pr.z2) / 2, oy, z0) + 3;
      const top = Y(rectOf(rm).z1, oy, z0);
      if (py - top < 42) continue;          // 与房间标题同一带 → 不写
      body += `    <text x="${X((pr.x1 + pr.x2) / 2)}" y="${py}" font-size="7.2" text-anchor="middle" fill="#8d8d87">${esc(PART[p.type] || p.type)}</text>\n`;
    }
  }

  // 门（红短划）：有 at 时按坐标定位，否则居中所贴边
  const doorKey = new Set();
  for (const rm of rooms) {
    const r = rectOf(rm);
    for (const d of rm.doors || []) {
      const along = typeof d.at === 'number';
      const k = [d.face, along ? d.at.toFixed(2) : 'mid', rm.floor].join('|');
      const mx = along ? X(d.at) : X((r.x1 + r.x2) / 2);
      const mz = along ? Y(d.at, oy, z0) : Y((r.z1 + r.z2) / 2, oy, z0);
      const dup = doorKey.has(`${fl.id}|${k}|${d.face === 'north' || d.face === 'south' ? 'h' : 'v'}`);
      let g = '';
      if (d.face === 'north') g = `<line x1="${mx - 6}" y1="${Y(r.z1, oy, z0)}" x2="${mx + 6}" y2="${Y(r.z1, oy, z0)}"/>`;
      else if (d.face === 'south') g = `<line x1="${mx - 6}" y1="${Y(r.z2, oy, z0)}" x2="${mx + 6}" y2="${Y(r.z2, oy, z0)}"/>`;
      else if (d.face === 'west') g = `<line x1="${X(r.x1)}" y1="${mz - 6}" x2="${X(r.x1)}" y2="${mz + 6}"/>`;
      else g = `<line x1="${X(r.x2)}" y1="${mz - 6}" x2="${X(r.x2)}" y2="${mz + 6}"/>`;
      body += `    <g stroke="#C0392B" stroke-width="2.4" stroke-linecap="round">${g}</g>\n`;
      doorKey.add(`${fl.id}|${k}|${d.face === 'north' || d.face === 'south' ? 'h' : 'v'}`);
    }
  }

  // 尺寸注释
  if (annex) {
    body += `    <g font-size="8" fill="#6b6b66">\n`;
    body += `      <text x="${X(-13.4)}" y="${Y(-42.4, oy, z0)}">分楼 10×24</text>\n`;
    body += `      <text x="${X(-13.4)}" y="${Y(-41.0, oy, z0)}">东墙 x=−14 贴主楼楼梯厅</text>\n`;
    if (fl.level === 1) body += `      <text x="${X(-13.4)}" y="${Y(-39.6, oy, z0)}">东墙仅一门通主楼</text>\n`;
    body += `      <text x="${X(-13.4)}" y="${Y(-38.2, oy, z0)}">南墙后勤门通西院</text>\n`;
    body += `    </g>\n`;
  } else {
    const rx = X(17);
    body += `    <g font-size="8" fill="#6b6b66">\n`;
    body += `      <text x="${rx}" y="${Y(-35.9, oy, z0) + 3}">长翼房间进深 6.8</text>\n`;
    body += `      <text x="${rx}" y="${Y(-30.2, oy, z0) + 3}">走廊 2.2</text>\n`;
    body += `      <text x="${X(-15.8)}" y="${Y(-11.6, oy, z0) + 3}" text-anchor="end">短翼 12×18</text>\n`;
    if (fl.level === 1) body += `      <text x="${rx}" y="${Y(-28.4, oy, z0) + 3}" font-size="7">门卫室在走廊东侧、大门西侧</text>\n`;
    body += `    </g>\n`;
    const ty2 = Y(-38, oy, z0) - 7;
    body += `    <g stroke="#9C9A93" stroke-width="0.6">\n      <line x1="${X(-14)}" y1="${ty2}" x2="${X(16)}" y2="${ty2}"/>\n      <line x1="${X(-14)}" y1="${ty2 - 3}" x2="${X(-14)}" y2="${ty2 + 3}"/>\n      <line x1="${X(16)}" y1="${ty2 - 3}" x2="${X(16)}" y2="${ty2 + 3}"/>\n    </g>\n`;
    body += `    <text x="${X(1)}" y="${ty2 - 4}" font-size="8" text-anchor="middle" fill="#6b6b66">长翼 30 m</text>\n`;
  }
  body += `  </g>\n`;
}

mainFloors.forEach((fl, i) => renderFloor(fl, PAD_T + i * FLOOR_H, { z0: -38, annex: false }));
annexFloors.forEach((fl, j) => renderFloor(fl, ANNEX_TOP + j * ANNEX_STEP, { z0: -44, annex: true }));

// 分楼分隔标题
const annexHead = ANNEX_TOP - ANNEX_STEP - 26;

const legend = `
  <g font-size="8" fill="#3a3a36">
    <rect x="${PAD_L}" y="52" width="11" height="8.5" fill="${STYLE.class.f}" stroke="${STYLE.class.s}" stroke-width="0.8"/><text x="${PAD_L + 15}" y="60">班级单元</text>
    <rect x="${PAD_L + 72}" y="52" width="11" height="8.5" fill="${STYLE.circulation.f}" stroke="${STYLE.circulation.s}" stroke-width="0.8"/><text x="${PAD_L + 87}" y="60">交通</text>
    <rect x="${PAD_L + 128}" y="52" width="11" height="8.5" fill="${STYLE.adult.f}" stroke="${STYLE.adult.s}" stroke-width="0.8"/><text x="${PAD_L + 143}" y="60">成人</text>
    <rect x="${PAD_L + 184}" y="52" width="11" height="8.5" fill="${STYLE.deck.f}" stroke="${STYLE.deck.s}" stroke-width="0.8"/><text x="${PAD_L + 199}" y="60">露台</text>
    <rect x="${PAD_L + 240}" y="52" width="11" height="8.5" fill="${STYLE.special.f}" stroke="${STYLE.special.s}" stroke-width="0.8"/><text x="${PAD_L + 255}" y="60">专室</text>
    <rect x="${PAD_L + 296}" y="52" width="11" height="8.5" fill="${STYLE.service.f}" stroke="${STYLE.service.s}" stroke-width="0.8"/><text x="${PAD_L + 311}" y="60">食堂/仓库</text>
  </g>`;

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="100%" role="img">
  <title>团结桥分园 · 主楼与分楼平面（由 scene.json v${scene.meta.version} 生成）</title>
  <desc>主楼三层：长翼 30×9、短翼 12×18、走廊净宽 2.2，圆弧楼梯塔 r3.2 位于 (−5,−29)；分楼 10×24 三层，仅 1F 东墙一门通楼梯厅。红线为门，虚线为房间内部分区。</desc>
  <rect width="${W}" height="${H}" fill="#FBFAF7"/>
  <text x="${PAD_L}" y="26" font-size="13.5" font-weight="600" fill="#1f2329">团结桥分园 · 主楼三层 ／ 分楼三层</text>
  <text x="${PAD_L}" y="41" font-size="8.2" fill="#6b6b66">北向上｜1 m = ${S} px｜红线 = 门｜虚线 = 单元内分区｜由 scene.json v${scene.meta.version} 生成，勿手改</text>
${legend}
  <g font-family="system-ui, 'Microsoft YaHei', sans-serif">${body}
  </g>
</svg>
`;

writeFileSync(join(ROOT, '01_契约', 'floorplans.svg'), svg, 'utf8');
console.log(`✓ 已生成 01_契约/floorplans.svg（主楼 ${mainFloors.length} 层 + 分楼 ${annexFloors.length} 层，${(svg.length / 1024).toFixed(1)} KB）`);
