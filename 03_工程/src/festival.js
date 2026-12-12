/**
 * festival.js —— G8 节日装饰
 *
 * 契约 festivals.items[] 每条给「挂什么 + 挂在哪」，这里只管按 kind 造几何：
 *   banner   横额（木板 + 文字贴图，Canvas 画字，色值全来自契约）
 *   flagline 三角旗串（两点之间抛物线垂坠，索 + 若干三角旗）
 *   lantern  灯笼（椭球身 + 上下箍 + 吊绳）
 *   balloon  气球（球 + 系绳 + 底部结）
 *   snowman  雪人（三球 + 帽子 + 胡萝卜鼻 + 围巾）
 *   arch     拱门（半环 + 两根立柱 + 顶部小旗）
 *   planter  花盆（盆 + 花球）
 *
 * 纪律：
 *  1. 不改建筑几何：装饰只是「挂上去的构件」，坐标全部来自契约。
 *  2. 按材质色合批：23 件装饰最后只剩「一个色一个 Mesh」+ 若干文字牌，
 *     实测 DrawCall 增量约 10（预算 300 里很轻）。
 *  3. 无随机：同一天进两次，旗子的垂坠与灯笼的错落完全一致。
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { roundedBox } from './materials.js';

const WHITE = new THREE.Color(1, 1, 1);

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

/* ── 文字牌：Canvas 画字 → 纹理（中文字重与颜色都由契约给） ──
   园里没有门头雨棚（大门是电动推拉门），横额自备两根立柱立在跑道两侧，
   高度由契约 banner.postH 给 —— 这样「挂在哪」不靠猜建筑。 */
function makeBannerMesh(d) {
  const [w, h, th] = d.size || [5, 1, 0.1];
  const cv = document.createElement('canvas');
  cv.width = 1024;
  cv.height = Math.max(128, Math.round((1024 * h) / w));
  const ctx = cv.getContext('2d');
  ctx.fillStyle = d.color;
  ctx.fillRect(0, 0, cv.width, cv.height);
  // 内描边：奶油底的牌面用一圈浅色内框，字才不会像贴在色块上
  ctx.strokeStyle = d.textColor;
  ctx.globalAlpha = 0.35;
  ctx.lineWidth = cv.height * 0.05;
  ctx.strokeRect(cv.height * 0.07, cv.height * 0.07, cv.width - cv.height * 0.14, cv.height * 0.86);
  ctx.globalAlpha = 1;
  const chars = [...(d.text || '')];
  const fs = Math.min(cv.height * 0.56, (cv.width * 0.82) / Math.max(1, chars.length));
  ctx.fillStyle = d.textColor;
  ctx.font = `700 ${fs}px "PingFang SC","Microsoft YaHei",sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const step = Math.min(fs * 1.18, (cv.width * 0.86) / Math.max(1, chars.length));
  const x0 = cv.width / 2 - (step * (chars.length - 1)) / 2;
  chars.forEach((ch, i) => ctx.fillText(ch, x0 + step * i, cv.height / 2));

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  /* 牌面用 basic 不用 toon：横额是「印上去的字」，被背光压到 0.22 档就是一块黑牌；
     实测从门内往南看（背面逆光）toon 出来纯黑，字全没了。 */
  const mat = new THREE.MeshBasicMaterial({ map: tex, fog: true });
  const board = new THREE.Mesh(roundedBox(w, h, th, 0.04), mat);
  board.position.set(d.at[0], d.at[1], d.at[2]);
  board.rotation.y = ((d.rotDeg || 0) * Math.PI) / 180;
  board.castShadow = false;   // 装饰不投影：3 个 pass 变 1 个，23 件才只多十来个 DrawCall

  const g = new THREE.Group();
  g.add(board);
  const ph = d.postH ?? d.at[1];
  if (ph > 0.4) {
    const postMat = new THREE.MeshToonMaterial({ color: new THREE.Color(d.postColor || d.color) });
    const gap = w / 2 + 0.12;
    const top = d.at[1] + h / 2;
    for (const s of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, ph, 8), postMat);
      post.position.set(d.at[0] + s * gap, ph / 2, d.at[2]);
      post.castShadow = false;
      g.add(post);
    }
    // 横梁：把两根柱子在牌面顶部连起来，牌才有"挂"的支点
    if (top < ph + 0.05) {
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, gap * 2, 6), postMat);
      bar.rotation.z = Math.PI / 2;
      bar.position.set(d.at[0], top, d.at[2]);
      bar.castShadow = false;
      g.add(bar);
    }
  }
  return g;
}

/* ── 几何小件：都返回 BufferGeometry（世界坐标已烘进去，方便末尾合批） ── */
const g = () => new THREE.Group();

function bake(geo, x, y, z, rot) {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  if (rot) q.setFromEuler(new THREE.Euler(rot[0] || 0, rot[1] || 0, rot[2] || 0));
  m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(1, 1, 1));
  geo.applyMatrix4(m);
  return geo;
}

/** 灯笼：椭球 + 上下箍 + 吊绳；y 是「吊点」，灯身挂在它下面 */
function lanternGeos(d, rand, out) {
  const [rw, rh] = d.size || [0.34, 0.46];
  const n = d.count || 1;
  const [sx, sz] = d.spread || [0, 0];
  const [cx, y0, cz] = d.at;
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0 : i / (n - 1) - 0.5;
    const x = cx + t * sx + (rand() - 0.5) * 0.12;
    const z = cz + t * sz + (rand() - 0.5) * 0.12;
    const drop = 0.5 + rand() * 0.55;            // 吊绳长度：错落一点才不像机器挂的
    const y = y0 - drop;
    const col = d.colors[i % d.colors.length];
    // 灯身（竖椭球）
    const body = new THREE.SphereGeometry(rw / 2, 12, 10);
    body.scale(1, rh / rw, 1);
    out.push({ geo: bake(body, x, y, z), color: col });
    // 上下箍
    const cap = new THREE.CylinderGeometry(rw * 0.30, rw * 0.30, rh * 0.09, 10);
    out.push({ geo: bake(cap.clone(), x, y + rh * 0.46, z), color: d.capColor || col });
    out.push({ geo: bake(cap, x, y - rh * 0.46, z), color: d.capColor || col });
    // 流苏
    const tassel = new THREE.CylinderGeometry(rw * 0.09, rw * 0.03, rh * 0.30, 6);
    out.push({ geo: bake(tassel, x, y - rh * 0.62, z), color: d.capColor || col });
    // 吊绳
    const rope = new THREE.CylinderGeometry(0.012, 0.012, drop, 4);
    out.push({ geo: bake(rope, x, y0 - drop / 2, z), color: d.ropeColor || col });
  }
}

/** 旗串：两点间抛物线，索用细柱段，旗子是三角片 */
function flaglineGeos(d, rand, out) {
  const [x0, y0, z0] = d.at;
  const [x1, y1, z1] = d.to;
  const sag = d.sag ?? 0.6;
  const n = d.count || 10;
  const seg = 12;
  const pt = (u) => [
    x0 + (x1 - x0) * u,
    y0 + (y1 - y0) * u - sag * 4 * u * (1 - u),
    z0 + (z1 - z0) * u,
  ];
  // 索
  for (let i = 0; i < seg; i++) {
    const a = pt(i / seg), b = pt((i + 1) / seg);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const rope = new THREE.CylinderGeometry(0.008, 0.008, len, 3);
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    // 从 +Y 转到线段方向
    const dir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(...mid), q, new THREE.Vector3(1, 1, 1));
    rope.applyMatrix4(m);
    out.push({ geo: rope, color: d.ropeColor || d.colors[0] });
  }
  // 三角旗：沿索均匀挂，旗面朝下
  for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n;
    const p = pt(u);
    const w = 0.22, h = 0.30;
    const tri = new THREE.BufferGeometry();
    tri.setAttribute('position', new THREE.Float32BufferAttribute([
      -w / 2, 0, 0, w / 2, 0, 0, 0, -h, 0,
    ], 3));
    tri.setIndex([0, 1, 2]);
    tri.computeVertexNormals();
    // 旗面大致垂直索的走向
    const yaw = Math.atan2(x1 - x0, z1 - z0) + Math.PI / 2;
    out.push({ geo: bake(tri, p[0], p[1], p[2], [0, yaw, 0]), color: d.colors[i % d.colors.length] });
  }
}

/** 气球：球 + 结 + 绳，一束 count 个微微散开 */
function balloonGeos(d, rand, out) {
  const n = d.count || 3;
  const [cx, y0, cz] = d.at;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rand() * 0.6;
    const r = 0.24 + rand() * 0.30;
    const x = cx + Math.cos(a) * r;
    const z = cz + Math.sin(a) * r;
    const y = y0 + 0.75 + rand() * 0.55;
    const rad = 0.22 + rand() * 0.07;   // 直径 44~58 cm：门口 12 m 外看才有气球的分量
    const col = d.colors[i % d.colors.length];
    const ball = new THREE.SphereGeometry(rad, 12, 10);
    ball.scale(1, 1.18, 1);
    out.push({ geo: bake(ball, x, y, z), color: col });
    const knot = new THREE.ConeGeometry(rad * 0.34, rad * 0.42, 8);
    out.push({ geo: bake(knot, x, y - rad * 1.16, z, [Math.PI, 0, 0]), color: col });
    const rope = new THREE.CylinderGeometry(0.006, 0.006, y - y0, 3);
    out.push({ geo: bake(rope, x, (y + y0) / 2, z), color: d.ropeColor || col });
  }
}

/** 雪人：三球 + 礼帽 + 胡萝卜鼻 + 围巾 + 两只手 */
function snowmanGeos(d, rand, out) {
  const [cx, cy, cz] = d.at;
  const k = d.scale ?? 1;
  const yaw = ((d.rotDeg || 0) * Math.PI) / 180;
  const snow = d.snowColor || d.colors?.[0] || '#FFFFFF';
  const r = [0.42, 0.30, 0.20].map((v) => v * k);
  const ys = [r[0], r[0] + r[1] * 0.95, r[0] + r[1] * 0.95 + r[2] * 0.92];
  const body = new THREE.SphereGeometry(r[0], 12, 10);
  out.push({ geo: bake(body, cx, cy + ys[0], cz), color: snow });
  const mid = new THREE.SphereGeometry(r[1], 12, 10);
  out.push({ geo: bake(mid, cx, cy + ys[1], cz), color: snow });
  const head = new THREE.SphereGeometry(r[2], 12, 10);
  out.push({ geo: bake(head, cx, cy + ys[2], cz), color: snow });
  // 礼帽：帽檐 + 帽筒
  const brim = new THREE.CylinderGeometry(r[2] * 1.25, r[2] * 1.25, 0.035 * k, 12);
  const topY = cy + ys[2] + r[2] * 0.92;
  out.push({ geo: bake(brim, cx, topY, cz), color: d.hatColor });
  const hat = new THREE.CylinderGeometry(r[2] * 0.66, r[2] * 0.70, r[2] * 1.15, 12);
  out.push({ geo: bake(hat, cx, topY + r[2] * 0.58, cz), color: d.hatColor });
  // 鼻子：朝 +Z 探出来（雪人默认面朝南，与 yaw 一致）
  const nose = new THREE.ConeGeometry(0.045 * k, 0.20 * k, 7);
  const nx = cx + Math.sin(yaw) * r[2] * 0.95;
  const nz = cz + Math.cos(yaw) * r[2] * 0.95;
  out.push({ geo: bake(nose, nx, cy + ys[2] + r[2] * 0.05, nz, [Math.PI / 2, 0, 0]), color: d.noseColor });
  // 围巾
  const scarf = new THREE.TorusGeometry(r[1] * 0.96, 0.048 * k, 6, 14);
  out.push({ geo: bake(scarf, cx, cy + ys[1] - r[1] * 0.55, cz, [Math.PI / 2, 0, 0]), color: d.scarfColor });
  // 两只树枝手
  for (const s of [-1, 1]) {
    const arm = new THREE.CylinderGeometry(0.016 * k, 0.010 * k, 0.5 * k, 4);
    out.push({
      geo: bake(arm, cx + s * (r[1] + 0.16 * k), cy + ys[1] + 0.06 * k, cz, [0, 0, s * 1.05]),
      color: d.armColor || d.hatColor,
    });
  }
}

/** 拱门：半环（用圆环切一半）+ 两立柱 + 顶上三只小球 */
function archGeos(d, rand, out) {
  const [cx, cy, cz] = d.at;
  const [span, hgt] = d.size || [4.4, 3.2];
  const rad = span / 2;
  const yaw = ((d.rotDeg || 0) * Math.PI) / 180;
  const t = 0.16;
  // 立柱
  for (const s of [-1, 1]) {
    const post = new THREE.CylinderGeometry(t, t * 1.15, hgt - rad, 10);
    out.push({ geo: bake(post, cx + s * rad, cy + (hgt - rad) / 2, cz), color: d.colors[0] });
  }
  // 半环：整环绕 X 转 90° 立起来，再切掉下半
  const ring = new THREE.TorusGeometry(rad, t, 8, 20, Math.PI);
  out.push({ geo: bake(ring, cx, cy + hgt - rad, cz, [0, yaw, 0]), color: d.colors[1 % d.colors.length] });
  // 顶上小球
  for (let i = 0; i < 5; i++) {
    const a = Math.PI * (0.16 + 0.68 * (i / 4));
    const x = cx + Math.cos(a) * rad, y = cy + hgt - rad + Math.sin(a) * rad;
    const b = new THREE.SphereGeometry(0.11, 8, 6);
    out.push({ geo: bake(b, x, y + t, cz), color: d.colors[i % d.colors.length] });
  }
}

/** 花盆：盆（上大下小）+ 土 + 花球 */
function planterGeos(d, rand, out) {
  const [cx, cy, cz] = d.at;
  const n = d.count || 2;
  for (let i = 0; i < n; i++) {
    const x = cx + i * 0.62;
    const pot = new THREE.CylinderGeometry(0.16, 0.11, 0.26, 10);
    out.push({ geo: bake(pot, x, cy + 0.13, cz), color: d.potColor || d.colors[0] });
    const soil = new THREE.CylinderGeometry(0.145, 0.145, 0.03, 10);
    out.push({ geo: bake(soil, x, cy + 0.255, cz), color: d.soilColor || d.colors[0] });
    for (let f = 0; f < 3; f++) {
      const a = rand() * Math.PI * 2;
      const r = rand() * 0.09;
      const bloom = new THREE.IcosahedronGeometry(0.062, 0);
      out.push({
        geo: bake(bloom, x + Math.cos(a) * r, cy + 0.34 + rand() * 0.08, cz + Math.sin(a) * r),
        color: d.colors[(i + f) % d.colors.length],
      });
    }
  }
}

/* ── 主构建 ─────────────────────────────────────────────────── */
export function buildFestival(scene, festId) {
  const F = scene.festivals;
  const item = (F?.items || []).find((f) => f.id === festId);
  const root = new THREE.Group();
  root.name = 'festival';
  if (!item) return { root, item: null, count: 0 };

  const out = [];
  const boards = [];
  let seed = 77000;
  for (const d of item.decor) {
    const rand = rng(seed += 977);
    switch (d.kind) {
      case 'banner': boards.push(makeBannerMesh(d)); break;
      case 'flagline': flaglineGeos(d, rand, out); break;
      case 'lantern': lanternGeos(d, rand, out); break;
      case 'balloon': balloonGeos(d, rand, out); break;
      case 'snowman': snowmanGeos(d, rand, out); break;
      case 'arch': archGeos(d, rand, out); break;
      case 'planter': planterGeos(d, rand, out); break;
      default: break;
    }
  }

  // 按色合批：一个色一个 Mesh（+ 每块文字牌一个）
  const byColor = new Map();
  for (const { geo, color } of out) {
    if (!byColor.has(color)) byColor.set(color, []);
    byColor.get(color).push(geo);
  }
  let dc = 0;
  for (const [color, geos] of byColor) {
    const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
    if (!merged) continue;
    const mat = new THREE.MeshToonMaterial({ color: new THREE.Color(color), side: THREE.DoubleSide });
    const m = new THREE.Mesh(merged, mat);
    m.name = 'festival.' + color;
    /* 装饰一律不投影：灯笼/旗/气球都在空中，落到地上只是一小团；
       但投影会让每个色多两个 pass —— iso 下 12 个色就是 36 个 DrawCall，直接顶破预算。 */
    m.castShadow = false;
    m.receiveShadow = true;
    root.add(m);
    dc++;
  }
  for (const b of boards) { root.add(b); dc++; }

  root.userData.dc = dc;
  root.userData.items = item.decor.length;
  return { root, item, count: item.decor.length };
}
