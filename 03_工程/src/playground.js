/**
 * playground.js —— G5.2 东段活动区四件 + 绿化带（契约 playZone / greenEast）
 *
 *  - 滑梯：金字塔黄顶＋椰树立柱＋三条彩色滑道（**塑料高光**：MeshStandardMaterial
 *    roughness 0.32，全场唯一一组「有高光」的户外器械，与哑光建筑拉开）
 *  - 攀爬区：原木立柱＋顶梁＋斜拉绳网＋小平台＋滑杆
 *  - 升旗台：石台＋8 m 旗杆（金属杆＋红旗）
 *  - 建构区：大积木散堆
 * 尺寸全部从契约 rect 读，色值全部走 palette（E19 扫这里）。
 */
import * as THREE from 'three';
import { roundedBox } from './materials.js';

const R = (rect) => {
  const [a, b] = rect;
  return {
    x1: Math.min(a[0], b[0]), x2: Math.max(a[0], b[0]),
    z1: Math.min(a[1], b[1]), z2: Math.max(a[1], b[1]),
  };
};

function box(root, mat, cx, cy, cz, w, h, d, rot = null, radius) {
  const m = new THREE.Mesh(roundedBox(w, h, d, radius), mat);
  m.position.set(cx, cy, cz);
  if (rot) m.rotation.set(...rot);
  m.castShadow = true;
  m.receiveShadow = true;
  root.add(m);
  return m;
}

function cyl(root, mat, x, yBase, z, r1, r2, h, seg = 10) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r2, r1, h, seg), mat);
  m.position.set(x, yBase + h / 2, z);
  m.castShadow = true;
  root.add(m);
  return m;
}

/** 斜杆：在 p1→p2 之间拉一根圆柱 */
function strut(root, mat, p1, p2, dia = 0.05) {
  const a = new THREE.Vector3(...p1);
  const b = new THREE.Vector3(...p2);
  const dir = b.clone().sub(a);
  const len = dir.length();
  const m = new THREE.Mesh(new THREE.CylinderGeometry(dia / 2, dia / 2, len, 6), mat);
  m.position.copy(a).addScaledVector(dir, 0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  m.castShadow = true;
  root.add(m);
  return m;
}

/* ── 滑梯 ────────────────────────────────────────────────────
   v8.12 重做：原来的问题不是配色，是**读不出来是滑梯** ——
   ① 平台只有 1.45 m，滑道坡度 19°，几乎平躺，看过去是三块彩色板子搁在地上；
   ② 滑道只有一块底板加两条细边条，没有「槽」，孩子没法坐；
   ③ 落地端直接怼在铺装上，没有一个能站人的缓冲段；
   ④ 上去的踏步是一块块悬空的薄板，隔着十米看不出是梯子。
   现在：平台抬到 1.78 m、坡度 31°，滑道做成 U 形槽（底板＋两侧 0.26 m 帮板）＋
   落地缓冲垫；爬梯换成双梁＋六级的正经楼梯，配扶手。 */
function buildSlide(root, scene, mats) {
  const sd = scene.playZone?.slide;
  if (!sd) return;
  const pal = { ...(scene.palette || {}), ...(scene.paletteDerived || {}) };
  const r = R(sd.rect);
  const std = (hex, rough) => mats.byHex(hex, 'std', rough);
  const plastic = (hex) => std(hex, 0.32);            // 塑料：唯一开高光的一组
  /* B2：立柱烤漆钢管（红黄两色，roughness 0.4）；平台/台阶/护栏浅灰钢板
     （pal.metal，metalness 0.55、roughness 0.42）；滑道、顶盖保持亮塑料。 */
  const postRed = mats.byHex(pal.propCone || '#D9534F', 'metal', 0.4, 0);
  const postYellow = mats.byHex(pal.propTape || '#EFC94C', 'metal', 0.4, 0);
  const steel = mats.byHex(pal.metal, 'metal', 0.42, 0.55);
  const deckMat = steel;                              // 平台面 + 爬梯踏步 → 浅灰钢板
  const metal = steel;                                // 滑道支腿也走钢板

  const platH = 1.78;                                  // 平台面高（比人高一头，才像「爬上去」）
  const pw = 1.9;                                      // 平台边长
  // 平台压在 rect 的西北角：滑道往东南扇形散开时，末端才落在场地内，
  // 不会甩到场地外的铺装上（看着像滑梯从板上掉下去）
  const px = r.x1 + pw / 2 + 0.35;
  const pz = r.z1 + pw / 2 + 0.35;
  const deckTop = platH;

  // 四根立柱 + 两面斜撑：光四根柱子像凉亭，加斜撑才读成「器械」
  // B2：立柱烤漆钢管，对角同色（红/黄交替）
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      cyl(root, (sx === sz ? postRed : postYellow), px + (sx * (pw - 0.26)) / 2, 0, pz + (sz * (pw - 0.26)) / 2, 0.08, 0.065, platH, 8);
    }
  }
  for (const sz of [-1, 1]) {
    strut(root, postYellow, [px - pw / 2 + 0.13, 0.25, pz + sz * (pw / 2 - 0.13)], [px + pw / 2 - 0.13, platH - 0.25, pz + sz * (pw / 2 - 0.13)], 0.05);
  }
  box(root, deckMat, px, deckTop - 0.06, pz, pw, 0.12, pw, null, 0.03);

  /* 护栏：只在北、西两面（东、南要让滑道出来）。立柱＋上下两道横杆，
     一排薄板挂在半空是读不成栏杆的。 */
  const railY = deckTop + 0.55;
  const railSides = [
    { axis: 'x', ox: 0, oz: -pw / 2 }, { axis: 'z', ox: -pw / 2, oz: 0 },
  ];
  for (const s of railSides) {
    const len = pw;
    for (let i = 0; i <= 3; i++) {
      const t = (i / 3 - 0.5) * (len - 0.12);
      const x = s.axis === 'x' ? px + t : px + s.ox;
      const z = s.axis === 'x' ? pz + s.oz : pz + t;
      cyl(root, postRed, x, deckTop, z, 0.035, 0.03, 0.58, 6);
    }
    for (const [dy, th] of [[0.54, 0.07], [0.28, 0.045]]) {
      const w = s.axis === 'x' ? len : th;
      const d = s.axis === 'x' ? th : len;
      box(root, steel, px + s.ox, deckTop + dy, pz + s.oz, w, th, d, null, 0.02);
    }
  }

  // 金字塔顶：由平台四角短柱顶起（柱顶＝锥底，不能悬空），顶上再加一颗小球
  const coneH = 0.95;
  const roofBase = platH + 1.5;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      cyl(root, (sx === sz ? postRed : postYellow), px + (sx * pw * 0.36), platH, pz + (sz * pw * 0.36), 0.05, 0.045, roofBase - platH, 6);
    }
  }
  const cone = new THREE.Mesh(new THREE.ConeGeometry((pw * 0.86) / Math.SQRT2, coneH, 4), plastic(sd.canopyColor || pal.runwayOrange));
  cone.position.set(px, roofBase + coneH / 2, pz);
  cone.rotation.y = Math.PI / 4;
  cone.castShadow = true;
  root.add(cone);
  const finial = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), plastic(sd.canopyColor || pal.runwayOrange));
  finial.position.set(px, roofBase + coneH + 0.09, pz);
  root.add(finial);

  /* 三条彩色滑道：从平台向外呈扇形散开（−26°／0°／+26°）。
     每条是「底板＋两侧帮板」的 U 形槽，末端接一块落地缓冲垫 —— 
     只画一块底板的话，斜度和槽口都没有，看过去是地上放了三块彩色板。 */
  const chutes = sd.chuteColors || [pal.runwayGreen, pal.runwayOrange, pal.deckRed];
  const run = 2.7, drop = platH - 0.18;
  const len = Math.hypot(run, drop);
  const slope = Math.atan2(drop, run);
  chutes.forEach((c, i) => {
    const m = plastic(c);
    const yaw = ((i - 1) * 26 * Math.PI) / 180;
    const g = new THREE.Group();
    g.position.set(px, 0, pz);
    g.rotation.y = yaw;
    const midX = pw / 2 + run / 2;
    const bed = new THREE.Mesh(roundedBox(len, 0.07, 0.54, 0.03), m);
    bed.position.set(midX, platH - drop / 2, 0);
    bed.rotation.z = -slope;      // 负角：+X 那头（远端）往下掉，才是从平台滑到地面
    bed.castShadow = true;
    bed.receiveShadow = true;
    g.add(bed);
    for (const s of [-1, 1]) {
      const wall = new THREE.Mesh(roundedBox(len, 0.26, 0.06, 0.024), m);
      wall.position.set(midX, platH - drop / 2 + 0.13, s * 0.30);
      wall.rotation.z = -slope;
      wall.castShadow = true;
      g.add(wall);
    }
    // 落地缓冲垫：滑道末端不该直接砸在铺装上
    const pad = new THREE.Mesh(roundedBox(0.8, 0.07, 0.66, 0.05), m);
    pad.position.set(pw / 2 + run + 0.34, 0.15, 0);
    pad.castShadow = true;
    pad.receiveShadow = true;
    g.add(pad);
    root.add(g);
    // 滑道下的小支腿：中段垫一根，长槽才有「架起来」的重量感
    const bx = px + Math.cos(yaw) * (pw / 2 + run * 0.56);
    const bz = pz - Math.sin(yaw) * (pw / 2 + run * 0.56);
    cyl(root, metal, bx, 0, bz, 0.035, 0.03, platH - drop * 0.56 - 0.08, 6);
  });

  /* 爬梯：西侧的六级楼梯（双梁＋踏步＋扶手），不是悬空的薄板 */
  const ladRun = 1.75;
  const ladAng = Math.atan2(platH - 0.12, ladRun);
  const lx0 = px - pw / 2 - ladRun;                   // 梯脚
  const lx1 = px - pw / 2;                            // 梯顶
  for (const s of [-1, 1]) {
    const rail = new THREE.Mesh(roundedBox(Math.hypot(ladRun, platH - 0.12), 0.09, 0.05, 0.02), postYellow);
    rail.position.set((lx0 + lx1) / 2, (platH - 0.12) / 2, pz + s * 0.3);
    rail.rotation.z = ladAng;     // 楼梯往 +X 爬，+X 那头要高，角度取正
    rail.castShadow = true;
    root.add(rail);
  }
  for (let i = 0; i < 6; i++) {
    const t = (i + 0.5) / 6;
    box(root, deckMat, lx0 + (lx1 - lx0) * t, (platH - 0.12) * t, pz, 0.26, 0.05, 0.62, null, 0.02);
  }
  /* 扶手：两根立柱 + 一根斜杆，孩子上楼有个抓的地方 */
  for (const t of [0.08, 0.9]) {
    cyl(root, postYellow, lx0 + (lx1 - lx0) * t, (platH - 0.12) * t, pz + 0.33, 0.03, 0.026, 0.72, 6);
  }
  strut(root, postYellow, [lx0 + 0.1, 0.78, pz + 0.33], [lx1, platH + 0.22, pz + 0.33], 0.045);
}

/* ── 攀爬区 ────────────────────────────────────────────────── */
function buildClimb(root, scene, mats) {
  const cl = scene.playZone?.climbing;
  if (!cl) return;
  const pal = { ...(scene.palette || {}), ...(scene.paletteDerived || {}) };
  const r = R(cl.rect);
  const h = 2.05;
  const post = mats.byHex(pal.wood);
  const beam = mats.byHex(pal.woodLight);
  const net = mats.byHex(pal.metal);
  const inset = 0.16;

  // 六根立柱（4 角＋两侧中点），顶梁成框
  const xs = [r.x1 + inset, (r.x1 + r.x2) / 2, r.x2 - inset];
  const zs = [r.z1 + inset, r.z2 - inset];
  for (const x of xs) {
    for (const z of zs) cyl(root, post, x, 0, z, 0.075, 0.065, h, 8);
  }
  for (const z of zs) box(root, beam, (r.x1 + r.x2) / 2, h - 0.06, z, r.x2 - r.x1 - inset, 0.12, 0.12, null, 0.03);
  for (const x of xs) box(root, beam, x, h - 0.18, (r.z1 + r.z2) / 2, 0.1, 0.1, r.z2 - r.z1 - inset, null, 0.025);

  // 北半小平台（爬上去的落脚点）：三块板条拼，不铺成一整块实板
  const pz1 = r.z1 + inset, pz2 = r.z1 + (r.z2 - r.z1) * 0.42;
  for (let i = 0; i < 3; i++) {
    const zz = pz1 + ((pz2 - pz1) * (i + 0.5)) / 3;
    box(root, mats.byHex(pal.woodLight), (r.x1 + r.x2) / 2, 1.12, zz,
      r.x2 - r.x1 - inset * 2, 0.07, (pz2 - pz1) / 3 - 0.06, null, 0.025);
  }

  // 北面攀爬墙：一块立板＋几颗彩色抓点，一眼读作「能爬的」
  {
    const pal2 = ['propBlockA', 'propBlockB', 'propBlockC', 'propBlockD'];
    const wz = r.z1 + inset + 0.02;
    box(root, mats.byHex(pal.woodLight), (r.x1 + r.x2) / 2, 0.95, wz,
      r.x2 - r.x1 - inset * 2, 1.7, 0.07, null, 0.02);
    for (let i = 0; i < 7; i++) {
      const hx = r.x1 + inset + 0.5 + ((r.x2 - r.x1 - inset * 2 - 1.0) * (i % 4)) / 3;
      const hy = 0.55 + (i < 4 ? 0 : 0.72);
      const hold = new THREE.Mesh(new THREE.SphereGeometry(0.075, 8, 6), mats.byHex(pal[pal2[i % 4]]));
      hold.position.set(hx, hy, wz + 0.06);
      hold.scale.z = 0.7;
      root.add(hold);
    }
  }

  // 斜拉绳网：南立面的方格网（4 竖 5 横，斜拉 2 道）
  const zn = r.z2 - inset;
  for (let i = 0; i <= 4; i++) {
    const x = r.x1 + inset + ((r.x2 - r.x1 - inset * 2) * i) / 4;
    strut(root, net, [x, 0.1, zn], [x, h - 0.2, zn], 0.032);
  }
  for (let j = 1; j <= 4; j++) {
    const y = 0.1 + ((h - 0.3) * j) / 5;
    strut(root, net, [r.x1 + inset, y, zn], [r.x2 - inset, y, zn], 0.03);
  }
  strut(root, net, [r.x1 + inset, 0.12, zn], [r.x2 - inset, h - 0.24, zn], 0.028);
  strut(root, net, [r.x2 - inset, 0.12, zn], [r.x1 + inset, h - 0.24, zn], 0.028);

  // 滑杆：平台边直落，读作「爬上去滑下来」
  const sx = r.x1 + inset + 0.35;
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, h - 0.2, 8), net);
  pole.position.set(sx, (h - 0.2) / 2 + 0.12, pz2 + 0.5);
  pole.rotation.x = 0.18;
  pole.castShadow = true;
  root.add(pole);
}

/* ── 升旗台 ────────────────────────────────────────────────── */
function buildFlag(root, scene, mats) {
  const fg = scene.playZone?.flag;
  if (!fg) return;
  const pal = { ...(scene.palette || {}), ...(scene.paletteDerived || {}) };
  const r = R(fg.rect);
  const [pw, pd] = fg.platform || [3, 2];
  const cx = (r.x1 + r.x2) / 2;
  const cz = (r.z1 + r.z2) / 2;
  // 石台（比旗杆基座大一圈）＋三步台阶
  box(root, mats.path, cx, 0.14, cz, pw, 0.28, pd, null, 0.03);
  box(root, mats.byHex(pal.woodLight), cx, 0.32, cz, pw * 0.55, 0.14, pw * 0.55, null, 0.02);
  // 旗杆＋顶球
  const H = fg.pole || 8;
  cyl(root, mats.byHex(pal.metal), cx, 0.38, cz, 0.075, 0.05, H, 10);
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), mats.byHex(pal.metal));
  ball.position.set(cx, 0.38 + H + 0.06, cz);
  root.add(ball);
  // 红旗：挂在杆顶偏下，向西飘（+风向是画面右侧，旗朝东，观感更开阔）
  const flag = new THREE.Mesh(roundedBox(1.15, 0.72, 0.03, 0.012), mats.byHex(pal.flagRed));
  flag.position.set(cx + 0.62, 0.38 + H - 0.62, cz);
  flag.castShadow = true;
  root.add(flag);
}

/* ── 建构区：大积木散堆 ────────────────────────────────────── */
function buildConstruct(root, scene, mats) {
  const cs = scene.playZone?.construct;
  if (!cs) return;
  const pal = { ...(scene.palette || {}), ...(scene.paletteDerived || {}) };
  const r = R(cs.rect);
  const cx = (r.x1 + r.x2) / 2;
  const cz = (r.z1 + r.z2) / 2;
  const keys = ['propBlockA', 'propBlockB', 'propBlockC', 'propBlockD'];
  // [dx, dz, 宽, 高, 厚, 转角, 抬升]：8 块散堆，两块叠在下面那块上
  const plan = [
    [-2.3, 0.9, 0.9, 0.9, 0.72, 0, 0], [-1.1, 0.8, 0.8, 0.8, 0.8, 0.4, 0],
    [0.2, 0.7, 0.7, 1.0, 0.7, -0.3, 0], [1.6, 0.95, 1.0, 0.6, 0.9, 0.7, 0],
    [2.5, 0.4, 1.4, 0.4, 0.45, 0.1, 0], [-1.3, 0.35, 1.6, 0.35, 0.5, -0.5, 0],
    [0.9, 0.6, 0.62, 0.62, 0.62, 0.9, 1.0], [-0.4, 0.55, 0.55, 0.55, 0.55, 1.2, 0.62],
  ];
  plan.forEach(([dx, dz, w, h, d, rot, lift], i) => {
    box(root, mats.byHex(pal[keys[i % 4]]), cx + dx, 0.02 + lift + h / 2, cz + dz,
      w, h, d, [0, rot, 0], 0.05);
  });
}

export function buildPlayground(root, scene, mats) {
  buildSlide(root, scene, mats);
  buildClimb(root, scene, mats);
  buildFlag(root, scene, mats);
  buildConstruct(root, scene, mats);
}
