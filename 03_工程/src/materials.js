/**
 * materials.js —— G4.2 材质工厂（toon ramp / 噪声法线 / 条纹法线 / 世界尺度 UV）
 *
 * 纪律：本文件**不含任何颜色**。颜色一律由 boxes.js 从契约色板读进来再传进来，
 * 所以 E19（源码色值闭包）扫不到也不用扫。这里只生成纹理与材质壳。
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/* ── 圆角策略（G5.2）────────────────────────────────────────
   规范：半径 = 短边 × 11%，上限 12 cm，且不超过短边的一半。
   薄板（板厚 <11 cm）算出的半径 <1.2 cm，在 20 m 尺度的画面里是亚像素，
   直接退回普通方块 —— 不是偷懒，是省下 6 万个白花的面。
   真正会"胖"起来的是：墙体体量（massingRadius 单独给，v7.2 提到 35 cm）、
   柱梁、柜、积木、家具。 */
const ROUND = {
  ratio: 0.11,
  maxRadius: 0.12,
  minRadius: 0.012,
  segments: 2,
  massingRadius: 0.35,   // 建筑体量的圆角：可从契约/URL 覆盖，用于对比手感
};
export function setRound(cfg) { Object.assign(ROUND, cfg || {}); return ROUND; }
export function roundCfg() { return { ...ROUND }; }

/** 按短边推半径；override 给了就用 override（仍受短边一半约束） */
export function roundRadius(w, h, d, override) {
  const minEdge = Math.min(Math.abs(w), Math.abs(h), Math.abs(d));
  const half = Math.max(minEdge / 2 - 1e-4, 0);
  const want = override != null ? override : Math.min(minEdge * ROUND.ratio, ROUND.maxRadius);
  return Math.min(want, half);
}

/** 圆角盒：半径太小的退回普通 BoxGeometry；否则 RoundedBoxGeometry（带正确 UV） */
export function roundedBox(w, h, d, override) {
  const r = roundRadius(w, h, d, override);
  if (!(r >= ROUND.minRadius)) return new THREE.BoxGeometry(w, h, d);
  return new RoundedBoxGeometry(w, h, d, ROUND.segments, r);
}

/** 单轴与坐标轴对齐的柱：截面 s×s、高 h，圆角半径按截面短边算 */
export function roundedPost(s, h, override) {
  return roundedBox(s, h, s, override);
}

/* ── 3 档 toon ramp：明暗只分三级，边界硬一点才像手绘 ───────── */
export function makeRamp(levels = [0.46, 0.74, 1.0]) {
  const n = levels.length;
  const data = new Uint8Array(n * 4);
  levels.forEach((v, i) => {
    const c = Math.round(Math.min(1, Math.max(0, v)) * 255);
    data[i * 4] = c;
    data[i * 4 + 1] = c;
    data[i * 4 + 2] = c;
    data[i * 4 + 3] = 255;
  });
  const tex = new THREE.DataTexture(data, n, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/* ── 可平铺 value noise（周期化哈希，保证接缝处连续） ────────── */
function hash2(x, y, s) {
  let n = (x | 0) * 374761393 + (y | 0) * 668265263 + (s | 0) * 144665;
  n = (n ^ (n >> 13)) * 1274126177;
  return ((n ^ (n >> 16)) >>> 0) / 4294967295;
}

function valueNoise(x, y, period, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const wrap = (i, p) => ((i % p) + p) % p;
  const w = (i, j) => hash2(wrap(i, period), wrap(j, period), seed);
  const a = w(xi, yi);
  const b = w(xi + 1, yi);
  const c = w(xi, yi + 1);
  const d = w(xi + 1, yi + 1);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

function fbm(x, y, period, octaves) {
  let sum = 0;
  let amp = 1;
  let tot = 0;
  let p = period;
  let f = 1;
  for (let o = 0; o < octaves; o++) {
    sum += valueNoise(x * f, y * f, p * f, o + 7) * amp;
    tot += amp;
    amp *= 0.5;
    f *= 2;
  }
  return sum / tot;
}

/* ── 高度场 → 切空间法线图 ─────────────────────────────────── */
function heightToNormal(h, size, strength) {
  const data = new Uint8Array(size * size * 4);
  const k = (strength * size) / 24;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const ym = (y - 1 + size) % size;
      const yp = (y + 1) % size;
      const dx = (h[y * size + xp] - h[y * size + xm]) * k;
      const dy = (h[yp * size + x] - h[ym * size + x]) * k;
      let nx = -dx;
      let ny = -dy;
      let nz = 1;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;
      const i = (y * size + x) * 4;
      data[i] = Math.round((nx * 0.5 + 0.5) * 255);
      data[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[i + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 橡胶颗粒法线：一个纹理周期 = grain 米，内含 grains 个颗粒。
 * 默认 0.128 m / 16 颗 = 8 mm 一颗（契约 style.render.rubber.grain）。
 */
export function makeGrainNormal({ size = 256, grains = 16, strength = 1.1, octaves = 3 } = {}) {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      h[y * size + x] = fbm((x / size) * grains, (y / size) * grains, grains, octaves);
    }
  }
  return heightToNormal(h, size, strength);
}

/* ── 瓦垄条纹法线：沿 U 方向正弦，法线只绕 V 轴倾（一条条鼓起的垄） ── */
export function makeStripeNormal({ size = 128, stripes = 4, strength = 0.9 } = {}) {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * stripes * Math.PI * 2;
      h[y * size + x] = (Math.sin(u) * 0.5 + 0.5) * 0.5 + 0.5;
    }
  }
  return heightToNormal(h, size, strength);
}

/* ── 世界尺度 UV：给 BoxGeometry 六个面按真实尺寸铺纹理 ─────
   石材/橡胶的颗粒必须按米算，不能用默认 0-1，否则大小盒子颗粒粗细不一。 */
export function worldUV(geo, w, h, d, tile) {
  const uv = geo.attributes.uv;
  if (!uv) return geo;
  const faces = [
    [d, h], [d, h],   // +x, -x
    [w, d], [w, d],   // +y, -y
    [w, h], [w, h],   // +z, -z
  ];
  const per = uv.count / 6;
  for (let f = 0; f < 6; f++) {
    const [su, sv] = faces[f];
    for (let i = 0; i < per; i++) {
      const idx = f * per + i;
      uv.setXY(idx, (uv.getX(idx) * su) / tile, (uv.getY(idx) * sv) / tile);
    }
  }
  uv.needsUpdate = true;
  return geo;
}

/* ── 天空渐变球（内面）：奶油天顶→暖白地平 ────────────────── */
export function makeSkyDome(topHex, bottomHex, radius = 600, gain = 1) {
  const cv = document.createElement('canvas');
  cv.width = 8;
  cv.height = 256;
  const ctx = cv.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, topHex);
  g.addColorStop(0.62, bottomHex);
  g.addColorStop(1, bottomHex);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 8, 256);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;

  const geo = new THREE.SphereGeometry(radius, 24, 16);
  /* 天空是「背景纸」，不是被照亮的物体，但它躲不开后处理：
     走 EffectComposer 时材质上的 toneMapped:false 是无效的 —— 渲染到 linear
     render target 时 three 会跳过材质级 tone mapping，最后由 OutputPass 对
     整帧统一做一次，它不知道哪块像素来自「不想被压」的材质。
     于是 #FEFEFD 被 exposure 0.92 压成 #DEDEDA 的灰，白底沙盘立刻旧三成。
     解法是反着来：给它一个 >1 的增益，让它在 tone curve 上重新落回近白。
     gain 从契约 style.render.tone.skyGain 读，换曝光时一起调。 */
  const mat = new THREE.MeshBasicMaterial({
    map: tex, side: THREE.BackSide, depthWrite: false, fog: false,
  });
  mat.color.setScalar(gain);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'sky';
  mesh.renderOrder = -1;
  return mesh;
}
