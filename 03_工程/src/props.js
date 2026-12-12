/**
 * G5 内院道具与班级门口家具（契约 courtyard.props / doorFurniture / windowPlanters）
 *
 * 约定：
 *  - 所有色值从 scene.palette 读，源码不写死 hex（E19 色板闭包）。
 *  - 材质一律走 mats.byHex()，同色共用 uuid，末尾 mergeByMaterial 才能压到一个 DrawCall。
 *  - 尺度按实尺：轮胎外径 0.56、锥桶高 0.46、平衡木面高 0.32 —— 与 1 m 高的 chibi 同框不出错。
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

/** 圆柱：底半径 r1、顶半径 r2、高 h，落在 y=h/2 处 */
function cyl(root, mat, x, yBase, z, r1, r2, h, seg = 10) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r2, r1, h, seg), mat);
  m.position.set(x, yBase + h / 2, z);
  root.add(m);
  return m;
}

function box(root, mat, cx, cy, cz, w, h, d, rotY = 0) {
  // G5.1：全部改圆角盒（积木、鞋柜、平衡木、玩具柜都在这里生成）
  const m = new THREE.Mesh(roundedBox(w, h, d), mat);
  m.position.set(cx, cy, cz);
  if (rotY) m.rotation.y = (rotY * Math.PI) / 180;
  root.add(m);
  return m;
}

/** 水平圆环（轮胎、轮圈）：torus 默认躺在 XY 平面，绕 X 转 −90° 才水平 */
function ring(root, mat, x, y, z, rad, tube, seg = 20) {
  const g = new THREE.TorusGeometry(rad, tube, 8, seg);
  g.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(g, mat);
  m.position.set(x, y, z);
  root.add(m);
  return m;
}

/** 立着的轮子（三轮车）：轮面在 YZ 平面，轴沿 X */
function wheel(root, mat, x, y, z, rad, tube) {
  const g = new THREE.TorusGeometry(rad, tube, 6, 16);
  g.rotateY(Math.PI / 2);
  const m = new THREE.Mesh(g, mat);
  m.position.set(x, y, z);
  root.add(m);
  // 轮心圆盘，避免中空看穿
  const d = new THREE.Mesh(new THREE.CylinderGeometry(rad * 0.62, rad * 0.62, tube * 1.6, 10), mat);
  d.rotation.z = Math.PI / 2;
  d.position.set(x, y, z);
  root.add(d);
  return m;
}

/** 两点之间一根斜杆（警戒带、斜撑）：在给定平面内连接 p1→p2 */
function bar(root, mat, p1, p2, thick = 0.06, isBand = false) {
  const a = new THREE.Vector3(...p1);
  const b = new THREE.Vector3(...p2);
  const dir = b.clone().sub(a);
  const len = dir.length();
  const geo = isBand
    ? new THREE.BoxGeometry(len, thick, 0.014)
    : new THREE.CylinderGeometry(thick / 2, thick / 2, len, 6);
  if (!isBand) geo.rotateZ(-Math.PI / 2);          // 圆柱默认沿 Y，先躺到 X
  const m = new THREE.Mesh(geo, mat);
  m.position.copy(a).addScaledVector(dir, 0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), dir.normalize());
  root.add(m);
  return m;
}

export function buildProps(root, scene, mats) {
  const P = scene.courtyard?.props;
  const pal = { ...(scene.palette || {}), ...(scene.paletteDerived || {}) };
  if (!P) return;

  /* ── 轮胎堆 ── */
  {
    const ts = P.tireSize || { outer: 0.56, tube: 0.15, height: 0.16 };
    const tube = ts.height / 2;                    // 胎壁半厚 = 叠高的一半
    const rad = ts.outer / 2 - tube;               // 环心半径
    const hubR = Math.max(rad - tube * 0.85, 0.05);
    for (const pile of P.tires || []) {
      const [px, pz] = pile.at;
      for (let i = 0; i < pile.count; i++) {
        const jx = (i % 2 ? 0.045 : -0.03) * (i ? 1 : 0);
        const jz = (i % 2 ? -0.035 : 0.025) * (i ? 1 : 0);
        const y = tube + i * ts.height * 0.97;
        ring(root, mats.byHex(pal.propTire), px + jx, y, pz + jz, rad, tube);
        const hub = new THREE.Mesh(
          new THREE.CylinderGeometry(hubR, hubR, ts.height * 0.5, 10),
          mats.byHex(pal.propTireHub)
        );
        hub.position.set(px + jx, y, pz + jz);
        root.add(hub);
      }
    }
  }

  /* ── 钻爬拱：三只半圆环 + 两根起拱短柱 ── */
  {
    const ca = P.crawlArch;
    if (ca) {
      const r = R(ca.rect);
      const midZ = (r.z1 + r.z2) / 2;
      const rad = ca.radius ?? 0.5;
      const t = ca.tube ?? 0.09;
      const rise = ca.rise ?? 0.45;
      const n = ca.rings ?? 3;
      for (let i = 0; i < n; i++) {
        const x = r.x1 + ((r.x2 - r.x1) * (i + 0.5)) / n;
        const mat = mats.byHex((ca.colors || [])[i % (ca.colors || []).length] || pal.propArchA);
        const g = new THREE.TorusGeometry(rad, t / 2, 8, 18, Math.PI);
        g.rotateY(Math.PI / 2);                     // 半圆立起来，跨 z
        const m = new THREE.Mesh(g, mat);
        m.position.set(x, rise, midZ);
        root.add(m);
        for (const sgn of [-1, 1]) {
          cyl(root, mat, x, 0, midZ + sgn * rad, t / 2, t / 2, rise, 8);
        }
      }
    }
  }

  /* ── 平衡木：梁 + 两端支墩 ── */
  {
    const bb = P.balanceBeam;
    if (bb) {
      const r = R(bb.rect);
      const h = bb.height ?? 0.32;
      const w = bb.width ?? 0.28;
      const cx = (r.x1 + r.x2) / 2;
      const cz = (r.z1 + r.z2) / 2;
      const len = r.x2 - r.x1;
      box(root, mats.seatTop, cx, h - 0.06, cz, len, 0.12, w);
      for (const sgn of [-1, 1]) {
        box(root, mats.seat, cx + sgn * (len / 2 - 0.22), (h - 0.12) / 2, cz, 0.3, h - 0.12, w * 1.35);
      }
    }
  }

  /* ── 锥桶 6 只 ── */
  {
    const cs = P.coneSize || { height: 0.46, base: 0.3 };
    const h = cs.height;
    const b = cs.base;
    for (const at of P.cones || []) {
      const [x, z] = at;
      box(root, mats.byHex(pal.propCone), x, 0.015, z, b, 0.03, b);
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(b * 0.44, h, 12),
        mats.byHex(pal.propCone)
      );
      cone.position.set(x, 0.03 + h / 2, z);
      root.add(cone);
      // 白色反光箍
      cyl(root, mats.byHex(pal.propConeBand), x, h * 0.42, z, b * 0.315, b * 0.265, h * 0.16, 12);
    }
  }

  /* ── 警戒带：两立杆 + 两道垂带 ── */
  {
    const tw = P.tape;
    if (tw) {
      const [p1, p2] = tw.posts;
      const h = tw.height ?? 1.0;
      const midX = (p1[0] + p2[0]) / 2;
      const midZ = (p1[1] + p2[1]) / 2;
      for (const p of [p1, p2]) {
        cyl(root, mats.byHex(pal.propTapePost), p[0], 0, p[1], 0.035, 0.035, h, 8);
        cyl(root, mats.byHex(pal.propTire), p[0], 0, p[1], 0.16, 0.14, 0.05, 10);
      }
      const bandMat = mats.byHex(pal.propTape);
      for (const y0 of tw.bandY || [0.58, 0.8]) {
        const sag = 0.06;
        bar(root, bandMat, [p1[0], y0, p1[1]], [midX, y0 - sag, midZ], 0.07, true);
        bar(root, bandMat, [midX, y0 - sag, midZ], [p2[0], y0, p2[1]], 0.07, true);
      }
    }
  }

  /* ── 三轮车 4 辆（车头朝 +z 建模，再整体绕 Y 转）── */
  {
    const sz = P.tricycleSize || { length: 0.95, width: 0.44, wheelFront: 0.42, wheelRear: 0.32 };
    const keys = ['propTrikeA', 'propTrikeB', 'propTrikeC', 'propTrikeD'];
    const dark = mats.byHex(pal.propTire);
    const white = mats.byHex(pal.white);
    (P.tricycles || []).forEach((t, i) => {
      const g = new THREE.Group();
      const L = sz.length;
      const fR = sz.wheelFront / 2;
      const rR = sz.wheelRear / 2;
      const body = mats.byHex(pal[keys[i % keys.length]]);
      wheel(g, dark, 0, fR, L / 2 - 0.06, fR - 0.032, 0.032);           // 前轮
      for (const sgn of [-1, 1]) {
        wheel(g, dark, (sgn * sz.width) / 2, rR, -L / 2 + 0.13, rR - 0.028, 0.028); // 后双轮
      }
      box(g, body, 0, 0.27, 0.06, sz.width * 0.6, 0.05, 0.56);           // 车架
      box(g, white, 0, 0.39, -0.10, sz.width * 0.52, 0.055, 0.2);        // 座垫
      box(g, body, 0, 0.45, -0.20, sz.width * 0.52, 0.14, 0.04);         // 靠背
      cyl(g, dark, 0, 0.16, 0.12, 0.02, 0.02, 0.30, 8).rotation.z = Math.PI / 2; // 脚踏轴
      const stem = cyl(g, dark, 0, 0.30, L / 2 - 0.14, 0.017, 0.017, 0.28, 8);
      stem.rotation.x = 0.22;
      const hb = cyl(g, dark, 0, 0.56, L / 2 - 0.09, 0.015, 0.015, 0.32, 8);
      hb.rotation.z = Math.PI / 2;
      g.position.set(t.at[0], 0.01, t.at[1]);
      g.rotation.y = ((t.rot || 0) * Math.PI) / 180;
      root.add(g);
    });
  }

  /* ── 小球门：开口朝西（门框立在 rect 东侧，宽沿 z）── */
  {
    const gl = P.goal;
    if (gl) {
      const r = R(gl.rect);
      const h = gl.height ?? 1.15;
      const zc = (r.z1 + r.z2) / 2;
      const wide = r.z2 - r.z1;
      const post = mats.byHex(pal.propGoalPost);
      const net = mats.byHex(pal.propGoalNet);
      for (const z of [r.z1 + 0.05, r.z2 - 0.05]) {
        cyl(root, post, r.x2, 0, z, 0.055, 0.05, h, 10);
        cyl(root, post, r.x1, 0, z, 0.045, 0.04, h * 0.45, 8);
      }
      const cross = cyl(root, post, r.x2, h - 0.055, zc, 0.055, 0.055, wide, 10);
      cross.rotation.x = Math.PI / 2;
      const bottom = cyl(root, post, r.x1, 0, zc, 0.045, 0.045, wide, 8);
      bottom.position.y = 0.045;
      bottom.rotation.x = Math.PI / 2;
      // 网：两个侧面 3 根斜杆 + 后立面 3 根竖杆，读作"球网"而不糊成一片
      for (const z of [r.z1 + 0.05, r.z2 - 0.05]) {
        for (let i = 1; i <= 3; i++) {
          bar(root, net, [r.x2, (h * i) / 4, z], [r.x1, (h * 0.45 * i) / 4, z], 0.016);
        }
      }
      for (let i = 1; i <= 2; i++) {
        const z = r.z1 + (wide * i) / 3;
        cyl(root, net, r.x1, 0, z, 0.014, 0.014, h * 0.45, 6);
      }
    }
  }

  /* ── 大积木 8 块（两层散堆，各自带旋转）── */
  {
    for (const bk of P.blocks || []) {
      const [w, h, dd] = bk.size;
      const lift = (bk.level || 0) * 0.36;
      box(root, mats.byHex(bk.color), bk.at[0], 0.02 + lift + h / 2, bk.at[1], w, h, dd, bk.rot || 0);
    }
  }

  /* ── 花盆 6 只：陶盆 + 土 + 绿球 ── */
  {
    const ps = P.planterSize || { dia: 0.42, height: 0.4 };
    const r0 = ps.dia / 2;
    for (const pl of P.planters || []) {
      const [x, z] = pl.at;
      cyl(root, mats.byHex(pal.propPlanter), x, 0, z, r0 * 0.78, r0, ps.height * 0.78, 12);
      cyl(root, mats.soil, x, ps.height * 0.72, z, r0 * 0.84, r0 * 0.84, 0.03, 10);
      const bush = new THREE.Mesh(new THREE.SphereGeometry(r0 * 0.95, 10, 8), mats.vine);
      bush.position.set(x, ps.height * 0.95, z);
      bush.scale.y = 0.85;
      root.add(bush);
    }
  }

  /* ── 班级门口：鞋柜（柜体 + 三层格口线 + 顶板）── */
  {
    const df = scene.courtyard?.doorFurniture;
    for (const sc of df?.shoeCabinets || []) {
      const r = R(sc.rect);
      const h = sc.height ?? 0.85;
      const alongX = r.x2 - r.x1 >= r.z2 - r.z1;      // 长边方向
      const cm = mats.byHex(sc.color || pal.white);
      const cx = (r.x1 + r.x2) / 2;
      const cz = (r.z1 + r.z2) / 2;
      box(root, cm, cx, h / 2, cz, r.x2 - r.x1, h, r.z2 - r.z1);
      // 格口：沿长边等分，每格一道横缝
      const cells = sc.cells || 3;
      for (let i = 1; i < cells; i++) {
        const y = 0.06 + ((h - 0.1) * i) / cells;
        if (alongX) box(root, mats.byHex(pal.frame), cx, y, cz + (r.z2 - r.z1) / 2 + 0.006, r.x2 - r.x1 - 0.08, 0.012, 0.008);
        else box(root, mats.byHex(pal.frame), cx + (r.x2 - r.x1) / 2 + 0.006, y, cz, 0.008, 0.012, r.z2 - r.z1 - 0.08);
      }
      // 顶板（略出挑，读作"柜顶"）
      box(root, mats.byHex(pal.white), cx, h + 0.02, cz, (r.x2 - r.x1) + 0.05, 0.04, (r.z2 - r.z1) + 0.05);
    }

    /* 水杯架：木背板 + 四层杯格 + 每层 3 只小杯 */
    for (const cp of df?.cupRacks || []) {
      const r = R(cp.rect);
      const top = cp.top ?? 1.22;
      const bot = cp.bottom ?? 0.58;
      const n = cp.cells ?? 4;
      const wood = mats.byHex(cp.color || pal.wood);
      const alongX = r.x2 - r.x1 >= r.z2 - r.z1;
      const cx = (r.x1 + r.x2) / 2;
      const cz = (r.z1 + r.z2) / 2;
      const w = r.x2 - r.x1;
      const d = r.z2 - r.z1;
      // 背板
      box(root, wood, cx, (top + bot) / 2, cz, w, top - bot, d * 0.35);
      const step = (top - bot - 0.06) / n;
      for (let i = 0; i < n; i++) {
        const y = bot + step * i + 0.03;
        // 层板（朝外一侧挑出）
        if (alongX) box(root, wood, cx, y, cz + d * 0.36, w * 0.94, 0.022, d * 0.75);
        else box(root, wood, cx + d * 0.36, y, cz, d * 0.75, 0.022, w * 0.94);
        // 杯子：沿长边三只
        for (let k = 0; k < 3; k++) {
          const t = (k + 0.5) / 3 - 0.5;
          const ux = alongX ? cx + w * 0.7 * t : cx + d * 0.4;
          const uz = alongX ? cz + d * 0.4 : cz + w * 0.7 * t;
          cyl(root, mats.byHex(cp.cupColor || pal.uniformA), ux, y + 0.022, uz, 0.036, 0.042, 0.1, 8);
        }
      }
    }
  }

  /* ── 窗台盆栽：小盆 + 绿球（落在窗台外沿）── */
  {
    const wp = scene.courtyard?.windowPlanters;
    const dia = wp?.dia ?? 0.2;
    const hh = wp?.height ?? 0.22;
    for (const it of wp?.items || []) {
      const [x, z] = it.at;
      const sillY = (scene.facade?.window?.sill ?? 0.92) + 0.02;
      // 托板：没有它盆栽会"贴墙悬空"
      const isLong = z < -30.5;   // 长翼窗台在 z≈−31.1（板长边沿 x），短翼在 x≈−4.1（沿 z）
      box(root, mats.byHex(pal.white),
        x, sillY - 0.015, z,
        isLong ? dia * 1.9 : dia * 1.2, 0.03, isLong ? dia * 1.2 : dia * 1.9);
      cyl(root, mats.byHex(pal.propPlanter), x, sillY, z, dia * 0.36, dia / 2, hh * 0.55, 10);
      const bush = new THREE.Mesh(new THREE.SphereGeometry(dia * 0.46, 8, 6), mats.vine);
      bush.position.set(x, sillY + hh * 0.62, z);
      bush.scale.y = 0.85;
      root.add(bush);
    }
  }
}
