/**
 * nightlights.js —— 夜里的三样东西（批次 5）
 *
 *   ① 星空：一圈点云，只在天黑时淡入（1 个 DrawCall）；
 *   ② 窗灯：主楼与分楼**每一扇真实存在的窗**上贴一片暖光（合并成 1 个 DrawCall）；
 *   ③ 门口与院里的几盏灯：暖色点光源，照亮门前一小片地面。
 *
 * 为什么窗灯要「按真实窗位」算：随手在墙上贴几块亮片，一到白天/剖切就露馅
 * （亮片浮在墙外、和窗框错位）。这里把 boxes.js 立面开窗那套公式原样搬过来 ——
 * 同一组 centers()、同一个 COR 内缩、同一份 floorY —— 于是每一片光都正正好叠在窗上。
 * 公式改动时两处要一起改（boxes.js 的 run() 与本文件的 windows()）。
 *
 * 开销：白天全部 visible=false（0 DrawCall）；入夜才亮起来。
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const R = (rect) => {
  const [a, b] = rect;
  return {
    x1: Math.min(a[0], b[0]), x2: Math.max(a[0], b[0]),
    z1: Math.min(a[1], b[1]), z2: Math.max(a[1], b[1]),
  };
};

/** 一面墙上等距的窗中心（与 boxes.js 里的 centers 同一条公式） */
function centers(from, to, pitch = 3.4, margin = 1.15) {
  const span = to - from - margin * 2;
  if (span <= 1.6) return [(from + to) / 2];
  const n = Math.max(2, Math.round(span / pitch) + 1);
  return Array.from({ length: n }, (_, i) => from + margin + (span * i) / (n - 1));
}

/** 固定种子随机（星星位置不能每帧变） */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildNightLights(scene, mats, opts = {}) {
  const N = scene.climate?.night || {};
  const pp = scene.palette || {};
  const root = new THREE.Group();
  root.name = 'night';

  /* ── ① 星空 ─────────────────────────────────────────────── */
  const COUNT = N.starCount || 620;
  const rand = rng(20261203);
  const pos = new Float32Array(COUNT * 3);
  /* 星星挂在一个**跟着相机走的球壳**上（半径 250），而不是世界坐标里的天空。
     原因很实际：iso 机位是俯看 32°、fov 38°，画面最上沿也只到水平线以下 13° ——
     世界坐标里「天上」的东西全在画框外，一颗都看不见。跟着相机走之后，
     球壳把画框整个包住，模型（更近）照常遮住它们，于是空白处就是星空。
     代价是没有视差 —— 在这个尺度上没人看得出来。 */
  for (let i = 0; i < COUNT; i++) {
    const az = rand() * Math.PI * 2;
    const el = Math.asin(rand() * 2 - 1);
    const rad = 250;
    pos[i * 3] = Math.cos(el) * Math.cos(az) * rad;
    pos[i * 3 + 1] = Math.sin(el) * rad;
    pos[i * 3 + 2] = Math.cos(el) * Math.sin(az) * rad;
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const starMat = new THREE.PointsMaterial({
    color: new THREE.Color(N.starColor || '#FFFFFF'),
    size: 3.2, sizeAttenuation: false,
    transparent: true, opacity: 0, depthWrite: false, fog: false,
  });
  const stars = new THREE.Points(starGeo, starMat);
  stars.name = 'stars';
  stars.frustumCulled = false;
  stars.visible = false;
  root.add(stars);

  /* ── ② 窗灯：按真实窗位贴片 ───────────────────────────────── */
  const F = scene.facade?.window || { width: 1.6, height: 1.6, sill: 0.92 };
  const main = scene.buildings.find((b) => b.id === 'building.main');
  const annex = scene.buildings.find((b) => b.id === 'building.annex');
  const wings = Object.fromEntries((main?.wings || []).map((w) => [w.id, R(w.rect)]));
  const long = wings['wing.long'];
  const short = wings['wing.short'];
  const A = R(annex.rect);
  const COR = main?.corridor?.width ?? 2.2;
  const fh = main.floorHeight;
  const floorY = (lv) => (lv <= 1 ? 0 : Array.from({ length: lv - 1 }, (_, i) => fh[Math.min(i, fh.length - 1)]).reduce((a, b) => a + b, 0));

  const deck = scene.rooms.find((x) => x.id === 'deck.play3f');
  const deckR = deck ? R(deck.rect) : { z1: short.z2 };

  const quads = [];
  const push = (face, fixed, c, yc) => quads.push({ face, fixed, c, yc });
  const longXs = centers(long.x1, long.x2);
  const shortZs = centers(long.z1, long.z2);
  const shortZs2 = centers(short.z1, deckR.z1);
  const shortXs = centers(short.x1, short.x2);
  const annexZs = centers(A.z1, A.z2);
  const annexXs = centers(A.x1, A.x2, 3.2, 0.9);
  for (const lv of [1, 2, 3]) {
    const yc = floorY(lv) + (F.sill || 0.92) + (F.height || 1.6) / 2;
    for (const c of longXs) { push('s', long.z2 - COR, c, yc); push('n', long.z1, c, yc); }
    for (const c of shortZs) push('e', long.x2, c, yc);
    for (const c of shortZs2) { push('e', short.x2 - COR, c, yc); push('w', short.x1, c, yc); }
    if (lv < 3) for (const c of shortXs) push('s', short.z2, c, yc);
    for (const c of annexZs) push('w', A.x1, c, yc);
    for (const c of annexXs) { push('n', A.z1, c, yc); push('s', A.z2, c, yc); }
  }
  if (deckR.z1 != null) {
    const yc = floorY(3) + (F.sill || 0.92) + (F.height || 1.6) / 2;
    for (const c of shortXs) push('s', deckR.z1, c, yc);
  }

  const gw = Math.max(0.4, (F.width || 1.6) - (F.frameWidth || 0.08) * 2.4);
  const gh = Math.max(0.4, (F.height || 1.6) - (F.frameWidth || 0.08) * 2.4);
  const geos = [];
  for (const q of quads) {
    const g = new THREE.PlaneGeometry(gw, gh);
    const m = new THREE.Matrix4();
    const quat = new THREE.Quaternion();
    const off = 0.035;
    if (q.face === 's') {
      m.makeTranslation(q.c, q.yc, q.fixed + off);
    } else if (q.face === 'n') {
      quat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
      m.compose(new THREE.Vector3(q.c, q.yc, q.fixed - off), quat, new THREE.Vector3(1, 1, 1));
    } else if (q.face === 'e') {
      quat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
      m.compose(new THREE.Vector3(q.fixed + off, q.yc, q.c), quat, new THREE.Vector3(1, 1, 1));
    } else {
      quat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2);
      m.compose(new THREE.Vector3(q.fixed - off, q.yc, q.c), quat, new THREE.Vector3(1, 1, 1));
    }
    g.applyMatrix4(m);
    geos.push(g);
  }
  const glowMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(N.windowColor || '#FFC98A'),
    transparent: true, opacity: 0, depthWrite: false,
    side: THREE.DoubleSide, fog: false,
  });
  let glow = null;
  if (geos.length) {
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    if (merged) {
      glow = new THREE.Mesh(merged, glowMat);
      glow.name = 'windowGlow';
      glow.visible = false;
      glow.renderOrder = 2;
      root.add(glow);
    }
  }

  /* ── ③ 门前与院里的灯 ───────────────────────────────────── */
  const lampPos = [];
  const gh0 = scene.gatehouse?.rect ? R(scene.gatehouse.rect) : null;
  if (gh0) lampPos.push([gh0.x1 - 1.2, 2.6, (gh0.z1 + gh0.z2) / 2]);
  const portal = scene.facade?.entry?.portal?.rect ? R(scene.facade.entry.portal.rect) : null;
  if (portal) lampPos.push([(portal.x1 + portal.x2) / 2, 3.0, portal.z2 + 1.6]);
  const cz0 = scene.zones?.find?.((z) => z.id === 'zone.courtyard');
  if (cz0) {
    const r = R(cz0.rect);
    lampPos.push([r.x1 + 2.0, 2.8, r.z2 - 2.0]);
  }
  const lamps = [];
  for (const [x, y, z] of lampPos) {
    const l = new THREE.PointLight(new THREE.Color(N.lampColor || '#FFD9A0'), 0, 16, 2);
    l.position.set(x, y, z);
    l.castShadow = false;
    root.add(l);
    lamps.push(l);
  }

  let night = 0;
  function setNight(k) {
    const n = Math.max(0, Math.min(1, k));
    if (Math.abs(n - night) < 1e-4) return;
    night = n;
    starMat.opacity = Math.max(0, Math.min(1, (n - 0.35) / 0.5)) * 0.95;
    stars.visible = starMat.opacity > 0.02;
    const wo = Math.max(0, Math.min(1, (n - 0.12) / 0.5)) * (N.windowOpacity ?? 0.9);
    glowMat.opacity = wo;
    if (glow) glow.visible = wo > 0.02;
    for (const l of lamps) l.intensity = Math.max(0, (n - 0.15) / 0.85) * (N.lampIntensity ?? 9);
  }

  setNight(0);

  /** 每帧：星星球壳跟着相机（只在夜里才需要，白天直接跳过） */
  function update(camera) {
    if (!stars.visible || !camera) return;
    stars.position.copy(camera.position);
  }

  window.__NIGHT_INFO = () => ({
    night, stars: stars.visible ? COUNT : 0, windows: quads.length,
    glowOpacity: +(glowMat.opacity || 0).toFixed(2), lamps: lamps.length,
  });
  return { root, setNight, update, get night() { return night; }, windows: quads.length, stars: COUNT };
}
