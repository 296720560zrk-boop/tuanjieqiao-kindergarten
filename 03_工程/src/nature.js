/**
 * nature.js —— G5.2 绿化：乔木（团块树冠）、种植带、沙池、水池
 *
 * 纪律：
 *  - 尺寸从契约读：landscape.trees（species / crown / crownY / at）、greenEast.sandpit|pool|planting。
 *  - 色值只从 palette／paletteDerived 取，本源码不写字面 hex（E19 会扫这里）。
 *  - 树冠不是「一个球」，也不是「一层毛球」：**三层环＋顶＋心＋裙堆大团**，
 *    全部树叶（含花/果/落花）合成 **一个 InstancedMesh** —— 1 个 DrawCall 撑起整片树。
 */
import * as THREE from 'three';
import { registerLOD } from './lod.js';
import { roundedBox } from './materials.js';

const R = (rect) => {
  const [a, b] = rect;
  return {
    x1: Math.min(a[0], b[0]), x2: Math.max(a[0], b[0]),
    z1: Math.min(a[1], b[1]), z2: Math.max(a[1], b[1]),
  };
};

/** 固定种子随机：同一份契约每次出图，树冠的团块位置完全一致（可比对、可回归） */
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

const TAU = Math.PI * 2;

/** 主光方向（从场景指向太阳，单位向量）。与 main.js 的 dirFromAngles 同源；
 *  nature 拿不到 main 的实例，重复这 5 行比把机位逻辑塞进模块参数干净。 */
function sunUnit(scene) {
  const S = scene.style?.lighting?.sun || { elevationDeg: 30, azimuthDeg: 16 };
  const e = (S.elevationDeg * Math.PI) / 180;
  const a = (S.azimuthDeg * Math.PI) / 180;
  return [Math.cos(e) * Math.cos(a), Math.sin(e), Math.cos(e) * Math.sin(a)];
}

function cyl(root, mat, x, yBase, z, r1, r2, h, seg = 10) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r2, r1, h, seg), mat);
  m.position.set(x, yBase + h / 2, z);
  m.castShadow = true;
  root.add(m);
  return m;
}

/* ── 乔木：团块树冠（v7.9）────────────────────────────────────
   参考图（移轴 Q 版微缩模型）里的树不是「一坨带毛边的绿」，而是十几个大团
   相互咬合：能数出这是一团、那是一团，团与团之间有一道浅浅的球窝。
   原来每棵往球壳上撒 26–56 个直径 15–26% 冠径的小毛球 —— 远看是碎绒、
   近看是噪点，边界永远糊，而且「离冠心越远越亮」的配色让它发白发扁。

   现在改成「三层环 + 顶 + 心 + 裙」堆团：
     底环 m0（赤道附近）→ 中环 m1（+0.44ry）→ 顶 m2（+0.80ry）
     → 收口 1 团 → 冠心 1 团 → 冠底挂 skirt 个下垂团（下缘不是一刀切）
   团半径取冠径的 1/6（clump 0.34 → 冠径约由 3 个团并排构成）；
   shellK 0.72 时相邻团心距 ≈ 1.0×团半径，重叠约半个直径 —— 表面连续，
   但每个团仍鼓出来，正是参考图那种「糖葫芦」手感。

   配色改按光向：从契约 style.lighting.sun 取主光，团心方向与它点积分三档。
   原来按「离冠心的距离」分档，等于「外层亮、里面暗」，跟真实受光无关；
   现在顶团与迎光侧是 leafLight，背光侧是 leafDeep —— 三档落在真正该亮的地方。

   花/果/落花（v7.9 ③）与叶团**共用一个 InstancedMesh**：同是二十面体球，
   靠实例缩放就地变形（花 Φ0.10、果 Φ0.14、落花是压扁贴地片）。
   换季改显隐只要重写矩阵缩放，不用增删网格 —— 4 季 × 3 品种 0 个 DrawCall。 */
function buildTrees(root, scene, mats, terrain) {
  const trees = scene.landscape?.trees || [];
  if (!trees.length) return;
  const pal = { ...(scene.palette || {}), ...(scene.paletteDerived || {}) };
  const barkMat = mats.byHex(pal.bark);
  const leafGeo = new THREE.IcosahedronGeometry(1, 1);   // 80 面，够圆又不糊
  /* 远景版（v8.8）：20 面。iso 里每个叶团 3–6 px，20 面与 80 面差不到一个像素。 */
  const leafGeoFar = new THREE.IcosahedronGeometry(1, 0);
  const SPECS = scene.landscape?.treeSpecies || {};
  const SPEC_IDS = ['osmanthus', 'pomegranate', 'camphor'];
  const th = scene.courtyard?.treehouse;
  const L = sunUnit(scene);
  const yAt = terrain?.yAt || (() => 0);

  /* 实例池：叶团(0)、花(1)、果(2)、落花(3) 混编。role 只用于「换季缩不缩」，
     不影响材质与批次 —— 它们本来就是同一个网格里的同一个几何。 */
  const pool = [];
  const push = (pos, scale, rot, color, role, si) => pool.push({ pos, scale, rot, color, role, si });

  trees.forEach((t, ti) => {
    const sp = SPECS[t.species] || SPECS.camphor || {};
    const si = Math.max(0, SPEC_IDS.indexOf(t.species));
    const [x, z] = t.at;
    const rad = t.crown / 2;                              // 树冠半径
    /* v8.3 地形：树根坐在草地上台的地面上，冠心跟着抬同样的量。
       冠高 crownY 是「相对该处地面」的高度，不是绝对标高 —— 否则坡上的树
       会有一半树干埋进草里、或者整棵悬在半坡。 */
    const gy = yAt(x, z);
    const cy = (t.crownY ?? rad * 1.5) + gy;              // 树冠中心标高
    const flat = sp.flat ?? 0.84;                         // 竖横比：<1 压扁
    const ry = rad * flat;
    const r0 = rad * (sp.clump ?? 0.34);                  // 团半径
    const shellK = sp.shellK ?? 0.72;                     // 团心环半径 / 冠半径
    const rings = sp.rings || [8, 5, 2];                  // 底/中/顶 三层的团数
    const rand = rng(20261201 + ti * 977);
    const cw = [x, cy + ry * 0.1, z];                     // 冠心：配色的参考点

    /* 木屋占掉的那块不长叶子：宿主那棵树（桂花）的团要绕开屋里。
       HOUSE_TOP 不是拍的：2.2 架空（CONST.treeHouseLift）＋ 2.7 屋身 ＋
       1.12 坡顶（min(4,4)×0.28）＝ 6.02，再加 0.13 余量；
       水平再放 0.4 是屋顶出挑 0.35 加上一点点叶子离瓦的距离。 */
    const HOUSE_TOP = 6.15;
    const inHouse = (px, py, pz) => {
      if (!th || t.id !== th.host) return false;
      return Math.abs(px - th.position[0]) < th.size[0] / 2 + 0.4
        && Math.abs(pz - th.position[1]) < th.size[1] / 2 + 0.4
        && py < HOUSE_TOP;
    };

    /* 三档：团心方向与主光的点积。dy 加权 1.2 —— 顶部团要更该亮，
       否则仰角 30° 的光会让「正上方」那团落在中间档，冠顶读不出高光。
       阈值 0.12 / -0.28 是按「浅色约四成、深色压住最下一圈」定的：
       k 的理论范围只有 −0.5…0.52（团心环半径是冠半径的 0.64），
       所以 0.16 会让浅档几乎不出现、−0.42 会让深档也不出现，整棵树糊成中间调。 */
    const shade = (px, py, pz) => {
      const dx = px - cw[0], dy = (py - cw[1]) * 1.2, dz = pz - cw[2];
      const len = Math.hypot(dx, dy, dz) || 1;
      const k = (dx * L[0] + dy * L[1] + dz * L[2]) / len;
      return k > 0.12 ? pal.leafLight : k > -0.28 ? pal.leafMid : pal.leafDeep;
    };

    /* ── 层环 ── */
    const H = [-0.10, 0.44, 0.80];
    let eqR = shellK * rad;                               // 赤道环半径（裙团要用）
    for (let j = 0; j < rings.length && j < H.length; j++) {
      const m = rings[j];
      const h = H[j];
      const rr = shellK * rad * Math.sqrt(Math.max(0.08, 1 - h * h));
      if (j === 0) eqR = rr;
      const phase = (j * Math.PI) / Math.max(1, m);       // 层间错半格，别让团排成队
      for (let i = 0; i < m; i++) {
        const a = phase + (i / m) * TAU;
        const jr = 0.94 + rand() * 0.12;
        const px = x + Math.cos(a) * rr * jr + (rand() - 0.5) * rad * 0.08;
        const pz = z + Math.sin(a) * rr * jr + (rand() - 0.5) * rad * 0.08;
        const py = cy + h * ry + (rand() - 0.5) * rad * 0.08;
        if (inHouse(px, py, pz)) continue;
        const r = r0 * (0.88 + rand() * 0.22);
        push([px, py, pz], [r, r * (0.94 + rand() * 0.12), r],
          [rand() * 3, rand() * 3, rand() * 3], shade(px, py, pz), 0, si);
      }
    }

    /* ── 内胆：把壳里填实 ──
       三层环之间一定有空当，尤其 shellK 收到 0.65 以后，从团缝能直接看穿到
       树后面的墙 —— 一眼就露馅。补一层半径 0.42×壳 的实心团，全部用 mid 色：
       内部不该有高光，它也永远只从缝里露一点点。 */
    {
      const nIn = Math.max(3, Math.round(rings[0] * 0.55));
      for (let i = 0; i < nIn; i++) {
        const a = (i / nIn) * TAU + rand() * 0.5;
        const rr = shellK * rad * (0.34 + rand() * 0.18);
        const px = x + Math.cos(a) * rr;
        const pz = z + Math.sin(a) * rr;
        const py = cy + (-0.2 + rand() * 0.6) * ry;
        const r = r0 * (0.95 + rand() * 0.2);
        push([px, py, pz], [r, r, r], [rand() * 3, rand() * 3, rand() * 3], pal.leafMid, 0, si);
      }
    }

    /* ── 收口一团 ── */
    {
      const r = r0 * 0.84;
      push([x + (rand() - 0.5) * rad * 0.16, cy + ry * 0.94, z + (rand() - 0.5) * rad * 0.16],
        [r, r, r], [0, rand() * 3, 0], pal.leafLight, 0, si);
    }

    /* ── 冠底下垂团：让下缘有起伏，不做成半球盖 ──
       宿主木屋那棵（桂花）不挂裙团：它的冠底整个落在木屋投影里，垂下来的团
       只会变成屋顶上一颗悬空的绿球 —— 这里的下缘交给木屋削平反而更干净。 */
    const skirtN = th && t.id === th.host ? 0 : (sp.skirt ?? 2);
    for (let i = 0; i < skirtN; i++) {
      const a = rand() * TAU;
      const rr = eqR * (0.48 + rand() * 0.3);
      const px = x + Math.cos(a) * rr;
      const pz = z + Math.sin(a) * rr;
      const py = cy - ry * (0.78 + rand() * 0.14);
      if (inHouse(px, py, pz)) continue;
      const r = r0 * (0.66 + rand() * 0.14);
      push([px, py, pz], [r, r * 0.95, r],
        [rand() * 3, rand() * 3, rand() * 3], shade(px, py, pz), 0, si);
    }

    /* ── 干与枝 ── */
    const tk = sp.trunk ?? 1;
    cyl(root, barkMat, x, gy, z, rad * 0.085 * tk, rad * 0.055 * tk, cy + ry * 0.2 - gy, 10);
    for (const s of [-1, 1]) {
      const len = rad * 0.85;
      const b = new THREE.Mesh(new THREE.CylinderGeometry(rad * 0.026 * tk, rad * 0.05 * tk, len, 7), barkMat);
      b.position.set(x + s * rad * 0.22, cy - ry * 0.55, z + s * rad * 0.1);
      b.rotation.z = -s * 0.62;
      b.castShadow = true;
      root.add(b);
    }

    /* ── 花 / 果 / 落花：与叶团同一个网格，靠缩放显隐 ──
       数量按冠半径推（花 ≈ 32×rad、落花 ≈ 14×rad、果 ≈ 7×rad），
       冠大了自然多，不用为 7 棵树各配一遍数。 */
    const B = sp.bloom || {};
    const surf = (uMin, uMax) => {
      const u = uMin + rand() * (uMax - uMin);
      const s = Math.sqrt(Math.max(0, 1 - u * u));
      const a = rand() * TAU;
      return [x + Math.cos(a) * s * rad * 0.97, cy + u * ry * 0.97, z + Math.sin(a) * s * rad * 0.97];
    };
    if (B.flower && pal[B.flower]) {
      const n = Math.round(rad * 32);
      for (let i = 0; i < n; i++) {
        const p = surf(-0.3, 0.98);                      // 花在冠表，偏上偏迎光
        const r = rad * (0.058 + rand() * 0.014);        // 0.058×rad：iso 机位下约 4 px，
        push(p, [r, r * 1.14, r], [0, rand() * 3, 0], pal[B.flower], 1, si);   // 再小就只剩噪点
      }
    }
    if (B.fruit && pal[B.fruit]) {
      const n = Math.round(rad * 7);
      for (let i = 0; i < n; i++) {
        const p = surf(-0.62, 0.18);                     // 果坠在冠中下部
        const r = rad * (0.068 + rand() * 0.016);
        push(p, [r, r * 0.94, r], [0, rand() * 3, 0], pal[B.fruit], 2, si);
      }
    }
    if (B.petal && pal[B.petal]) {
      const n = Math.round(rad * 14);
      const deckR = t.seat === 'circular-deck' ? (t.seatRadius ?? 1.2) : 0;
      for (let i = 0; i < n; i++) {
        const a = rand() * TAU;
        // 开方 → 按面积均匀，否则全挤在树心；1.12 倍是让花瓣吹到冠外一圈，
        // 对桂花这种「冠下正好压着架空木屋」的树，这一圈是唯一看得见落花的地方
        const rr = Math.sqrt(rand()) * rad * 1.3;
        const px = x + Math.cos(a) * rr;
        const pz = z + Math.sin(a) * rr;
        // 木屋底下（2.2 m 架空层）的花一片都看不见 —— 落在那里等于没落
        if (th && t.id === th.host
          && Math.abs(px - th.position[0]) < th.size[0] / 2 + 0.45
          && Math.abs(pz - th.position[1]) < th.size[1] / 2 + 0.45) continue;
        const r = rad * (0.052 + rand() * 0.016);       // 比花略大：贴地之后还要看得见
        // 落在石榴坐台上的那几片要抬到台面（0.14）以上，否则陷进木板里
        const y = deckR && Math.hypot(px - x, pz - z) < deckR ? 0.17 + yAt(px, pz) : 0.045 + yAt(px, pz);
        // 竖向压到 0.1：读成「掉在地上的一片」而不是「几颗小石子」
        push([px, y, pz], [r, r * 0.1, r], [0, rand() * 3, 0], pal[B.petal], 3, si);
      }
    }

    // 石榴树的圆形木坐台（契约 seat / seatRadius）
    if (t.seat === 'circular-deck') {
      const rr = t.seatRadius ?? 1.2;
      const deck = new THREE.Mesh(roundedBox(rr * 2, 0.14, rr * 2, 0.04), mats.seat);
      deck.position.set(x, gy + 0.07, z);
      deck.castShadow = true;
      deck.receiveShadow = true;
      root.add(deck);
    }
  });

  if (!pool.length) return;

  // 全部叶团/花/果/落花 → 一个 InstancedMesh（实例色）
  // 注意：instanceColor 对 material.color 是**乘算**。基色必须置白（1,1,1），
  // 否则 leafMid × leafDeep 会被二次压暗成 #508030 —— 色板外的「脏绿」，
  // E21 取色直接掉到 85%。置白后每个实例就是色板里那个色，深浅只靠三档。
  const mat = new THREE.MeshToonMaterial({
    color: new THREE.Color(1, 1, 1), gradientMap: mats.ramp, side: THREE.DoubleSide,
  });
  const inst = new THREE.InstancedMesh(leafGeo, mat, pool.length);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const v = new THREE.Vector3();
  const sc = new THREE.Vector3();
  const col = new THREE.Color();
  const roles = new Uint8Array(pool.length);
  const spIdx = new Uint8Array(pool.length);
  /* 落花的「保留次序」：0–1 的固定随机数。物候给的 petal 是「留几成」，
     不是「每片缩到几成」—— 缩到 55% 的落花只有 2 px，等于没落。
     用次序比较来实现「留一半」：petal 0.55 就是留下 order<0.55 的那批。 */
  const order = new Float32Array(pool.length);
  const rand0 = rng(70707);
  pool.forEach((c, i) => {
    e.set(...c.rot);
    q.setFromEuler(e);
    v.set(...c.pos);
    sc.set(...c.scale);
    m4.compose(v, q, sc);
    inst.setMatrixAt(i, m4);
    inst.setColorAt(i, col.set(c.color));
    roles[i] = c.role;
    spIdx[i] = c.si;
    order[i] = rand0();
  });
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  inst.castShadow = true;
  inst.receiveShadow = true;
  inst.name = 'treeCrowns';
  /* 整片树林按一个中心登记（树散在场地四周，取场地质心即可）。
     margin 1.6：树的冠径 3–6 m，中心到边缘还有一段距离，
     阈值放宽一点，免得「树还看得清、模型已经降级」。 */
  registerLOD(inst, {
    near: leafGeo, far: leafGeoFar,
    points: trees.map((t) => t.at),
  });
  /* 交给 climate：role 决定换季时缩不缩、species 决定查哪一档物候、
     base 是未改过的矩阵副本（换季在此基础上乘系数，反复换季不累积漂移）。 */
  inst.userData.pheno = {
    roles,
    species: spIdx,
    speciesNames: SPEC_IDS,
    order,
    base: Float32Array.from(inst.instanceMatrix.array),
  };
  root.add(inst);
}

/* ── 沙池 / 水池：绿化带里两块下沉地 ───────────────────────── */
function buildSandPool(root, scene, mats, terrain) {
  const pal = { ...(scene.palette || {}), ...(scene.paletteDerived || {}) };
  const ge = scene.greenEast || {};
  const curb = 0.18;
  const curbTop = 0.22;
  const yAt = terrain?.yAt || (() => 0);

  /* v8.3：绿化带南段抬到 0.11 m（契约 terrain.pads 里 pad.east.s），
     池沿必须从这块台面起身，池底才会落到铺装面以下 —— 沙池这才真的「下凹」。
     基准取矩形中心的地形高：池子 7×6，坡只有 1.9 m 宽且在 x=28 那侧，
     rect 内本身是平的，取中心不会破面。 */
  const pit = (rect, topMat, depth) => {
    const r = R(rect);
    const y0 = yAt((r.x1 + r.x2) / 2, (r.z1 + r.z2) / 2);
    // 四道池沿：石色压顶，和奶油铺装拉开，才看得出这是「挖下去的一块」
    const stone = mats.byHex(pal.metal);
    for (const s of [
      { x1: r.x1, x2: r.x2, z1: r.z1, z2: r.z1 + curb },
      { x1: r.x1, x2: r.x2, z1: r.z2 - curb, z2: r.z2 },
      { x1: r.x1, x2: r.x1 + curb, z1: r.z1, z2: r.z2 },
      { x1: r.x2 - curb, x2: r.x2, z1: r.z1, z2: r.z2 },
    ]) {
      const m = new THREE.Mesh(roundedBox(s.x2 - s.x1, curbTop + 0.04, s.z2 - s.z1, 0.04), stone);
      m.position.set((s.x1 + s.x2) / 2, y0 + (curbTop + 0.04) / 2 - 0.02, (s.z1 + s.z2) / 2);
      m.castShadow = true;
      m.receiveShadow = true;
      root.add(m);
    }
    // 池底：砂面／水面，比池沿低 depth
    const g = roundedBox(r.x2 - r.x1 - curb * 2, 0.05, r.z2 - r.z1 - curb * 2, 0.02);
    const mm = new THREE.Mesh(g, topMat);
    mm.position.set((r.x1 + r.x2) / 2, y0 + curbTop - depth, (r.z1 + r.z2) / 2);
    mm.receiveShadow = true;
    root.add(mm);
    return mm;
  };

  if (ge.sandpit) {
    const r = R(ge.sandpit.rect);
    const y0 = yAt((r.x1 + r.x2) / 2, (r.z1 + r.z2) / 2);
    const sandMat = mats.byHex(pal.sand);
    pit(ge.sandpit.rect, sandMat, 0.16);
    // 沙面上的沙堆（压扁的球）＋两只小桶：沙池没有起伏就只是一块黄地板
    const pad2 = curb + 1.1;
    for (let i = 0; i < 5; i++) {
      const rr = 0.5 + (i % 3) * 0.12;
      const m = new THREE.Mesh(new THREE.SphereGeometry(rr, 10, 8), sandMat);
      m.position.set(
        r.x1 + pad2 + ((r.x2 - r.x1 - pad2 * 2) * (i + 0.5)) / 5,
        y0 + 0.08,
        r.z1 + pad2 + ((r.z2 - r.z1 - pad2 * 2) * (0.3 + (i % 2) * 0.45)),
      );
      m.scale.y = 0.34;
      m.castShadow = true;
      m.receiveShadow = true;
      root.add(m);
    }
    for (const [dx, dz, c] of [[-2.2, 1.4, pal.propCone], [1.6, -1.1, pal.runwayBlue]]) {
      const b = new THREE.Mesh(roundedBox(0.3, 0.26, 0.3, 0.05), mats.byHex(c));
      b.position.set((r.x1 + r.x2) / 2 + dx, y0 + 0.2, (r.z1 + r.z2) / 2 + dz);
      b.castShadow = true;
      root.add(b);
    }
  }
  if (ge.pool) {
    const wat = mats.byHex(pal.water, 'std', 0.16);
    wat.opacity = 0.9;
    wat.transparent = true;
    pit(ge.pool.rect, wat, ge.pool.waterDepth ?? 0.15);
  }
}

/* ── 种植带：抬高的种植池 ─────────────────────────────────── */
function buildPlanting(root, scene, mats, terrain) {
  const pl = scene.greenEast?.planting;
  if (!pl) return;
  const pal = { ...(scene.palette || {}), ...(scene.paletteDerived || {}) };
  const r = R(pl.rect);
  const y0 = terrain?.yAt ? terrain.yAt((r.x1 + r.x2) / 2, (r.z1 + r.z2) / 2) : 0;   // 坐在草台上
  const h = pl.bedHeight ?? 0.34;
  const soilMat = mats.byHex(pal.soil);
  // 池壁（四道）+ 土面：土面比池壁低 4 cm，才不像一块砖
  const wall = 0.14;
  for (const s of [
    { x1: r.x1, x2: r.x2, z1: r.z1, z2: r.z1 + wall },
    { x1: r.x1, x2: r.x2, z1: r.z2 - wall, z2: r.z2 },
    { x1: r.x1, x2: r.x1 + wall, z1: r.z1, z2: r.z2 },
    { x1: r.x2 - wall, x2: r.x2, z1: r.z1, z2: r.z2 },
  ]) {
    const m = new THREE.Mesh(roundedBox(s.x2 - s.x1, h, s.z2 - s.z1, 0.03), mats.wallSide);
    m.position.set((s.x1 + s.x2) / 2, y0 + h / 2, (s.z1 + s.z2) / 2);
    m.castShadow = true;
    m.receiveShadow = true;
    root.add(m);
  }
  const soil = new THREE.Mesh(roundedBox(r.x2 - r.x1 - wall * 2, 0.05, r.z2 - r.z1 - wall * 2, 0.02), soilMat);
  soil.position.set((r.x1 + r.x2) / 2, y0 + h - 0.04, (r.z1 + r.z2) / 2);
  soil.receiveShadow = true;
  root.add(soil);

  // 矮灌木＋两垄菜苗：一排点过去，读作「种植带」
  const n = 6;
  for (let i = 0; i < n; i++) {
    const px = r.x1 + wall + ((r.x2 - r.x1 - wall * 2) * (i + 0.5)) / n;
    const pz = (r.z1 + r.z2) / 2 + (i % 2 ? 0.28 : -0.28);
    const bush = new THREE.Mesh(new THREE.IcosahedronGeometry(0.24 + (i % 3) * 0.03, 1), mats.vine);
    bush.position.set(px, y0 + h + 0.12, pz);
    bush.scale.y = 0.78;
    bush.castShadow = true;
    root.add(bush);
  }
}

/* ── 地被：灌木丛 / 草簇 / 花球 / 圆石（v8.3）──────────────────
   用户原话：「活动场地是平的，而且不要绿植，但没人活动的地方、东侧靠围墙、
   教学楼旁边的空地、绿化带里都可以种满绿植。」参考图里八成画面是植被，
   本模型原来只有七棵树、一地米黄铺装 —— 差的不是树，是这一层「地被」。

   做法：只在 scene.terrain.pads 的非 edge 地块上撒点（跑道两侧那两条 0.7 m
   草脊不撒，那里要留给人跑），沿边一圈密、内部按网格疏布。
   四种东西共用同一个 IcosahedronGeometry：
     灌木团（2–3 团一丛，压扁）→ 草簇（单团、更扁）→ 花球（很小、提亮）
     → 圆石（压得最扁、石色）
   全部塞进**一个 InstancedMesh**、走实例色 —— 整片地被 1 个 DrawCall。
   种子固定，同一份契约出图逐字节可复现。 */
function buildShrubs(root, scene, mats, terrain) {
  const G = scene.greenery || {};
  const pal = { ...(scene.palette || {}), ...(scene.paletteDerived || {}) };
  const pads = (terrain?.pads || []).filter((p) => !p.edge);
  if (!pads.length) return;
  const yAt = terrain.yAt;

  const C = G.colors || {};
  const pick = (keys, dflt) => {
    const arr = (keys || [dflt]).map((k) => pal[k]).filter(Boolean);
    return arr.length ? arr : [pal[dflt] || pal.leafMid];
  };
  const shrubCols = pick(C.shrub, 'leafMid');
  const bloomCols = pick(C.bloom, 'flowerGold');
  const rockHex = pal[C.rock] || pal.metal;

  /* ── 排除区：沙池、水池、种植带（它们有实体），以及每棵树的树心 ── */
  const keep = [];
  const ge = scene.greenEast || {};
  for (const k of ['sandpit', 'pool', 'planting']) {
    if (ge[k]?.rect) keep.push(R(ge[k].rect));
  }
  const trees = scene.landscape?.trees || [];
  const treeR = G.treeKeepOut ?? 0.75;
  const blocked = (x, z) => keep.some((r) => x > r.x1 - 0.32 && x < r.x2 + 0.32 && z > r.z1 - 0.32 && z < r.z2 + 0.32)
    || trees.some((t) => Math.hypot(x - t.at[0], z - t.at[1]) < treeR);

  const rnd = rng(G.seed ?? 20261207);
  const band = G.edge?.band || [0.45, 1.75];
  const eStep = G.edge?.step ?? 0.72;
  const iStep = G.inner?.step ?? 1.95;
  const density = G.inner?.density ?? 0.74;
  const jit = G.inner?.jitter ?? 0.55;
  const INSET = 0.22;          // 离台边至少留这么宽；再小团就整个悬到坡外

  const pts = [];
  const tryPush = (x, z, edge, pad) => {
    const r = pad.r;
    if (x < r.x1 + INSET || x > r.x2 - INSET || z < r.z1 + INSET || z > r.z2 - INSET) return;
    if (blocked(x, z)) return;
    // 点间距：团半径最大 0.82，间距 < 0.62 会互相吃掉成一坨
    for (const q of pts) if ((q.x - x) ** 2 + (q.z - z) ** 2 < 0.62 * 0.62) return;
    pts.push({ x, z, edge, half: Math.min(r.x2 - r.x1, r.z2 - r.z1) / 2 });
  };

  for (const pad of pads) {
    const { x1, x2, z1, z2 } = pad.r;
    const w = x2 - x1;
    const d = z2 - z1;
    const half = Math.min(w, d) / 2;
    /* 窄条（南墙绿篱带只有 1.24 m 宽）上，「向内偏移」得快把点挤出地界了：
       偏移上限先被半宽减掉一个余量封顶，下限也不能超过上限，否则区间是空的反向区间。 */
    const offMax = Math.max(0.05, Math.min(band[1], half - INSET));
    const offLo = Math.min(band[0], offMax);

    // ① 四条边带：**两排错位**。
    //    单排读成「一圈等距的绿球」，两排错半格就咬合成一条连续的灌木篱 —— 差的就是这一排。
    const rows = Math.max(1, G.edge?.rows ?? 2);
    const runX = (zEdge, sign) => {
      const n = Math.max(1, Math.round(w / eStep));
      for (let row = 0; row < rows; row++) {
        const lo = offLo + (offMax - offLo) * (row / rows);
        const hi = offLo + (offMax - offLo) * ((row + 1) / rows);
        for (let i = 0; i <= n; i++) {
          const x = x1 + (w * i) / n + (rnd() - 0.5) * eStep * 0.45 + (row % 2 ? eStep * 0.5 : 0);
          tryPush(x, zEdge + sign * (lo + rnd() * Math.max(0, hi - lo)), true, pad);
        }
      }
    };
    const runZ = (xEdge, sign) => {
      const n = Math.max(1, Math.round(d / eStep));
      for (let row = 0; row < rows; row++) {
        const lo = offLo + (offMax - offLo) * (row / rows);
        const hi = offLo + (offMax - offLo) * ((row + 1) / rows);
        for (let i = 0; i <= n; i++) {
          const z = z1 + (d * i) / n + (rnd() - 0.5) * eStep * 0.45 + (row % 2 ? eStep * 0.5 : 0);
          tryPush(xEdge + sign * (lo + rnd() * Math.max(0, hi - lo)), z, true, pad);
        }
      }
    };
    runX(z1, 1);
    runX(z2, -1);
    runZ(x1, 1);
    runZ(x2, -1);

    // ② 内部网格（jitter 打散，别让人看出格子）
    for (let z = z1 + iStep * 0.55; z < z2 - INSET; z += iStep) {
      for (let x = x1 + iStep * 0.55; x < x2 - INSET; x += iStep) {
        if (rnd() > density) continue;
        tryPush(x + (rnd() - 0.5) * jit * 2, z + (rnd() - 0.5) * jit * 2, false, pad);
      }
    }
  }

  const cl = G.clump || {};
  const cN = cl.count || [2, 3];
  const cR = cl.radius || [0.20, 0.34];
  const cSy = cl.squash || [0.70, 0.96];
  const tf = G.tuft || {};
  const tR = tf.radius || [0.10, 0.19];
  const tSy = tf.squash ?? 0.52;
  const bl = G.bloom || {};
  const blRatio = bl.ratio ?? 0.28;
  const blN = bl.count || [2, 5];
  const blR = bl.radius || [0.045, 0.075];

  const pool = [];   // { pos, scale, rot, color }
  const put = (x, y, z, sx, sy, sz, color) =>
    pool.push({ pos: [x, y, z], scale: [sx, sy, sz], rot: [0, rnd() * Math.PI * 2, 0], color });

  for (const p of pts) {
    const gy = yAt(p.x, p.z);
    const tuft = rnd() < (p.edge ? 0.18 : 0.44);
    /* 团半径按地块的半宽封顶：南墙绿篱带只有 1.24 m 宽，一颗 r=0.82 的团
       会横着探出去压到铺装上。窄条上就让它正好占满带宽，读作「一篱」。 */
    const rMax = Math.min(cR[1], Math.max(0.30, p.half));
    const rMin = Math.min(cR[0], rMax);
    if (tuft) {
      const r = Math.min(tR[0] + rnd() * (tR[1] - tR[0]), Math.max(0.16, p.half * 0.86));
      const sy = r * tSy;
      put(p.x, gy + sy * 0.58, p.z, r, sy, r,
        shrubCols[rnd() < 0.5 ? 0 : Math.min(1, shrubCols.length - 1)]);
      continue;
    }
    const n = Math.max(1, Math.round(cN[0] + rnd() * (cN[1] - cN[0] + 1)));
    let topY = gy;
    for (let i = 0; i < n; i++) {
      const a = rnd() * TAU;
      const rr = rnd() * 0.32;
      const px = p.x + Math.cos(a) * rr;
      const pz = p.z + Math.sin(a) * rr;
      const r = rMin + rnd() * (rMax - rMin);
      const sy = r * (cSy[0] + rnd() * (cSy[1] - cSy[0]));
      // 0.56：团心离地略低于半径，底部埋进草里一点 —— 否则每团都是一颗「放」在地上的球
      const py = yAt(px, pz) + sy * 0.56;
      const k = rnd();
      // 三色分配：中间调打底、亮色提头、深色压垄边 —— 全同色会读成一块塑料
      const color = k < 0.50 ? shrubCols[0] : k < 0.82 ? shrubCols[Math.min(1, shrubCols.length - 1)]
        : shrubCols[shrubCols.length - 1];
      put(px, py, pz, r, sy, r, color);
      if (py + sy > topY) topY = py + sy;
    }
    // 花球：只给一部分丛加，且压在丛顶 —— 每丛都开花就成了花圃，不是绿化
    if (rnd() < blRatio) {
      const bn = Math.max(1, Math.round(blN[0] + rnd() * (blN[1] - blN[0] + 1)));
      for (let i = 0; i < bn; i++) {
        const a = rnd() * TAU;
        const rr = rnd() * 0.26;
        const r = blR[0] + rnd() * (blR[1] - blR[0]);
        put(p.x + Math.cos(a) * rr, topY - r * 0.4, p.z + Math.sin(a) * rr, r, r * 1.15, r,
          bloomCols[Math.floor(rnd() * bloomCols.length)]);
      }
    }
  }

  /* 圆石：每块绿地 2–4 颗，压扁的二十面体。参考图里石头是「绿色的标点」，
     数量必须少 —— 多了就变成工地。 */
  if (rockHex) {
    const rk = G.rock || {};
    const per = rk.perPad || [2, 4];
    const rR = rk.radius || [0.22, 0.46];
    const rSy = rk.squash ?? 0.58;
    for (const pad of pads) {
      const { x1, x2, z1, z2 } = pad.r;
      const n = Math.round(per[0] + rnd() * (per[1] - per[0] + 1));
      for (let i = 0; i < n; i++) {
        const x = x1 + INSET + rnd() * Math.max(0.01, x2 - x1 - INSET * 2);
        const z = z1 + INSET + rnd() * Math.max(0.01, z2 - z1 - INSET * 2);
        if (blocked(x, z)) continue;
        const r = rR[0] + rnd() * (rR[1] - rR[0]);
        const sy = r * rSy;
        put(x, yAt(x, z) + sy * 0.55, z, r, sy, r * (0.82 + rnd() * 0.3), rockHex);
      }
    }
  }

  if (!pool.length) return;

  // 与树冠同一条纪律：instanceColor 对 material.color 是乘算，基色必须置白
  // 20 面的二十面体（detail=0）：团径 0.26–0.46 m，iso 机位下每个团只有 3–6 px，
  // 细分到 80 面纯属浪费——三角面预算是拿来换「更多团」的，不是换更圆的团。
  const geo = new THREE.IcosahedronGeometry(1, 0);
  const mat = new THREE.MeshToonMaterial({
    color: new THREE.Color(1, 1, 1), gradientMap: mats.ramp, side: THREE.DoubleSide,
  });
  const inst = new THREE.InstancedMesh(geo, mat, pool.length);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const v = new THREE.Vector3();
  const sc = new THREE.Vector3();
  const col = new THREE.Color();
  pool.forEach((c, i) => {
    e.set(...c.rot);
    q.setFromEuler(e);
    v.set(...c.pos);
    sc.set(...c.scale);
    m4.compose(v, q, sc);
    inst.setMatrixAt(i, m4);
    inst.setColorAt(i, col.set(c.color));
  });
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  inst.castShadow = true;
  inst.receiveShadow = true;
  inst.name = 'groundCover';
  root.add(inst);
}

export function buildNature(root, scene, mats, terrain) {
  buildTrees(root, scene, mats, terrain);
  buildSandPool(root, scene, mats, terrain);
  buildPlanting(root, scene, mats, terrain);
  buildShrubs(root, scene, mats, terrain);
}
