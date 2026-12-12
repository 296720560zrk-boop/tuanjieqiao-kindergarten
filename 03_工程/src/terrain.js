/**
 * terrain.js —— v8.3 地形起伏：草地台上台，活动场地一格不动
 *
 * 纪律（用户的硬要求，写在契约 terrain.note 里）：
 *   「活动场地是平的，而且不要绿植；活动场地之外都可以地形起伏。」
 * 所以本模块**只**在 scene.terrain.pads 列出的地块里生成高度，
 * 活动场地（内院橡胶场／前庭／园路／车棚）的边界处高度恒为 0 ——
 * 台面从边界往里缓升，与铺装无缝相接，「内院下沉」是被周边台地读出来的，
 * 不是把场地挖下去。
 *
 * 做法：
 *   每块 pad = 矩形 + 台高 + 坡宽（按边可单给）+ flat 边（贴墙／贴建筑的边不做坡）。
 *   高度 = 台高 × 四边影响力乘积 + 低频起伏（同样被影响力压到边界为 0）。
 *   顶点网格 0.45 m 一格，全部 pad 合并成 1 个 mesh、1 个 DrawCall。
 *
 * 同一套高度函数导出成 yAt(x,z)：乔木、灌木、池沿、转角绿篱都查它，
 * 所以树根、石头坐在坡上，不会一半悬空一半埋土里。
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

/** 0→1 的平滑阶跃（smoothstep），坡面才有加速段，读起来是「缓坡」不是「斜面」 */
function smooth01(t) {
  const u = Math.min(1, Math.max(0, t));
  return u * u * (3 - 2 * u);
}

export function buildTerrain(root, scene, mats) {
  const T = scene.terrain || {};
  const pal = { ...(scene.palette || {}), ...(scene.paletteDerived || {}) };

  /* ── 地块表 ──
     跑道两侧的草脊也走同一套机制：0.7 m 宽的 pad，两侧各 0.30 m 的坡，
     中心只剩一条 0.1 m 的平顶 —— 断面正好是一道圆脊，不用另写几何。 */
  const re = T.runwayEdge;
  const strips = (re?.enabled ? re.strips || [] : []).map((s) => ({
    ...s,
    r: R(s.rect),
    height: re.height ?? 0.085,
    ramp: re.ramp ?? 0.30,
    wobble: 0,
    seed: 0,
    edge: true,
  }));
  const pads = [
    ...(T.pads || []).map((p) => ({ ...p, r: R(p.rect) })),
    ...strips,
  ];
  const rampOf = (pad, edge) => pad.rampBy?.[edge] ?? pad.ramp ?? 1.2;
  const flatAt = (pad, edge) => (pad.flat || []).includes(edge);

  /** 沿剖面轴的基础台高：profile 给了就插值（用 smoothstep 段间过渡） */
  function baseH(pad, x, z) {
    const P = pad.profile;
    if (!P || !P.length) return pad.height ?? 0;
    const t = pad.profileAxis === 'x' ? x : z;
    const asc = P[0][0] < P[P.length - 1][0] ? P : [...P].reverse();
    if (t <= asc[0][0]) return asc[0][1];
    for (let i = 1; i < asc.length; i++) {
      if (t <= asc[i][0]) {
        const u = (t - asc[i - 1][0]) / Math.max(1e-6, asc[i][0] - asc[i - 1][0]);
        return asc[i - 1][1] + (asc[i][1] - asc[i - 1][1]) * smooth01(u);
      }
    }
    return asc[asc.length - 1][1];
  }

  /** 一块 pad 在某点的高度（pad 外为 0） */
  function padH(pad, x, z) {
    const { r } = pad;
    if (x < r.x1 || x > r.x2 || z < r.z1 || z > r.z2) return 0;
    const ix = (flatAt(pad, 'west') ? 1 : smooth01((x - r.x1) / rampOf(pad, 'west')))
      * (flatAt(pad, 'east') ? 1 : smooth01((r.x2 - x) / rampOf(pad, 'east')));
    const iz = (flatAt(pad, 'north') ? 1 : smooth01((z - r.z1) / rampOf(pad, 'north')))
      * (flatAt(pad, 'south') ? 1 : smooth01((r.z2 - z) / rampOf(pad, 'south')));
    const k = ix * iz;
    if (k <= 1e-5) return 0;
    const b = baseH(pad, x, z);
    // 低频起伏：两个不同周期的正弦相乘，读起来是「缓丘」不是「波纹板」；
    // 再乘 k，边界处照样归零，不会在铺装边上翘起来
    const wob = pad.wobble
      ? pad.wobble * Math.sin(x * 0.63 + pad.seed * 1.7) * Math.cos(z * 0.47 + pad.seed * 0.9)
      : 0;
    return Math.max(0, (b + wob) * k);
  }

  /** 全局高度：多块重叠时取最高（pad.ne 与 pad.east.mid 在 z=−29.4 处并台） */
  function heightAt(x, z) {
    let h = 0;
    for (const pad of pads) {
      const v = padH(pad, x, z);
      if (v > h) h = v;
    }
    return h;
  }

  /* ── 几何：逐块细分网格，按「草地台 / 跑道草脊」两组分别合并 ──
     草脊要单独一个材质（leafMid，比 turf 饱和，否则和跑道绿条糊成一片），
     而一个 mesh 只能挂一个材质 —— 所以分两组，代价是多 1 个 DrawCall。 */
  const step = T.step ?? 0.45;
  const geoOf = (list) => {
    const geos = [];
    for (const pad of list) {
      const { x1, x2, z1, z2 } = pad.r;
      const w = x2 - x1;
      const d = z2 - z1;
      if (w <= 0 || d <= 0) continue;
      const nx = Math.max(2, Math.ceil(w / step));
      const nz = Math.max(2, Math.ceil(d / step));
      const pos = new Float32Array((nx + 1) * (nz + 1) * 3);
      const uv = new Float32Array((nx + 1) * (nz + 1) * 2);
      let p = 0;
      let q = 0;
      for (let j = 0; j <= nz; j++) {
        const z = z1 + (d * j) / nz;
        for (let i = 0; i <= nx; i++) {
          const x = x1 + (w * i) / nx;
          pos[p++] = x;
          pos[p++] = heightAt(x, z);          // 用全局函数：相邻块的接缝处高度自动一致
          pos[p++] = z;
          uv[q++] = x / 2;                     // 世界尺度 UV（2 m 一周期），换材质也不拉伸
          uv[q++] = z / 2;
        }
      }
      const idx = [];
      for (let j = 0; j < nz; j++) {
        for (let i = 0; i < nx; i++) {
          const a = j * (nx + 1) + i;
          const b = a + 1;
          const c = a + nx + 1;
          const dd = c + 1;
          idx.push(a, c, b, b, c, dd);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      geos.push(g);
    }
    if (!geos.length) return null;
    const m = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    return m;
  };

  const addMesh = (geo, matHex, name) => {
    if (!geo) return null;
    const mesh = new THREE.Mesh(geo, mats.byHex(matHex));
    mesh.name = name;
    mesh.receiveShadow = true;
    mesh.castShadow = false;   // 台高 0.1–0.4 m 的投影全是贴着铺装的一条毛边，不值这份 shadow 采样
    root.add(mesh);
    return mesh;
  };

  const lawnHex = pal[scene.greenery?.colors?.turf || 'turf'] || pal.turf;
  const edgeHex = pal[re?.color || 'turf'] || lawnHex;
  /* 草脊与草地同色就并成一个 mesh：DC 已经在 299/300，能省一个是一个。
     草脊的辨识度靠 12 cm 的高差 + 两侧圆角产生的明暗，不靠色差。 */
  const sameMat = String(edgeHex).toUpperCase() === String(lawnHex).toUpperCase();
  const mesh = addMesh(
    geoOf(sameMat ? pads : pads.filter((p) => !p.edge)),
    lawnHex, 'terrainLawn',
  );
  if (!sameMat) addMesh(geoOf(pads.filter((p) => p.edge)), edgeHex, 'terrainEdge');

  /* ── 台沿（草台侧壁在坡上已经有了，这里只补「flat 边」的直立面）──
     flat 边紧贴围墙／建筑墙脚，看不见；能看见的只有 pad.gate.* 的墙根，
     那是绿篱带，同样被灌木挡住。所以不额外补侧壁 —— 少一个 DrawCall。 */

  return { yAt: heightAt, pads, mesh };
}
