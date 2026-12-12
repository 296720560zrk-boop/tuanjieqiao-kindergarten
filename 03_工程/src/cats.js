/**
 * cats.js —— 瓦脊上的两只猫（v8.26，批次 4 的彩蛋）
 *
 * 要求：瓦顶特写视角能看见两只猫在屋脊上走来走去。
 *
 * 做法：两只猫**合并成一份几何**，用一个 InstancedMesh 摆两个矩阵 ——
 * 1 个 DrawCall 就能让它们各走各的。腿不做骨骼动画（沙盘尺度看不见），
 * 只做「沿脊线往返 + 转身 + 轻微起伏 + 尾巴摆」，读起来就是猫在溜达。
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** 一只猫的几何（原点在四脚，朝 +Z） */
function catGeometry(colors) {
  const parts = [];
  const push = (geo, x, y, z, rx = 0, ry = 0, rz = 0) => {
    const g = geo.clone();
    g.applyMatrix4(new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
      new THREE.Vector3(1, 1, 1),
    ));
    parts.push(g.index ? g.toNonIndexed() : g);
  };
  const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const sph = (r, s = 8) => new THREE.SphereGeometry(r, s, Math.max(4, s - 2));

  // 身体（横躺的胶囊感：用拉长的球）
  push(sph(0.115, 10), 0, 0.175, 0, 0, 0, 0);
  // 头
  push(sph(0.082, 10), 0, 0.225, 0.135);
  // 两只耳朵（小锥）
  for (const sx of [-1, 1]) {
    push(new THREE.ConeGeometry(0.030, 0.055, 4), sx * 0.045, 0.288, 0.150);
  }
  // 四条腿
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    push(new THREE.CylinderGeometry(0.017, 0.015, 0.13, 6), sx * 0.062, 0.065, sz * 0.070);
  }
  // 尾巴（细长条，斜向上翘）
  push(new THREE.CylinderGeometry(0.014, 0.010, 0.20, 5), 0, 0.215, -0.155, 0.9, 0, 0);

  const merged = parts.length === 1 ? parts[0] : mergeGeometries(parts, false);
  return merged;
}

export function buildRoofCats(scene, mats, opts = {}) {
  const root = new THREE.Group();
  root.name = 'roofCats';
  root.visible = false;                      // 默认藏起来，只在瓦顶视角附近显形

  /* 脊线：从 cam.11.roof 的 look 点（3, 11.4, −31）向南北各伸 5 m。
     猫脚落在脊瓦顶上（脊中心 11.4 + 半厚 0.24 ≈ 11.52）。 */
  const base = opts.origin || { x: 3, z: -31 };
  const y = opts.y ?? 11.52;
  const half = opts.half ?? 5.0;

  const geo = catGeometry();
  const mat = new THREE.MeshToonMaterial({
    color: new THREE.Color('#C8874A'),      // 橘猫
    gradientMap: mats.ramp || undefined,
  });
  const inst = new THREE.InstancedMesh(geo, mat, 2);
  inst.name = 'roofCatsMesh';
  inst.castShadow = false;
  inst.frustumCulled = false;
  inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  root.add(inst);

  /* 两只猫：相位错开，一只往北走一只往南走，速度略有差别，来回不整齐 */
  const cats = [
    { t: 0.00, speed: 0.42, dir: 1 },
    { t: 0.55, speed: 0.34, dir: -1 },
  ];
  let clock = 0;
  const M = new THREE.Matrix4();
  const Q = new THREE.Quaternion();
  const P = new THREE.Vector3();
  const S = new THREE.Vector3(1, 1, 1);
  const UP = new THREE.Vector3(0, 1, 0);

  function update(dt) {
    if (!root.visible) return;
    clock += dt;
    for (let i = 0; i < cats.length; i++) {
      const c = cats[i];
      c.t += (c.dir * c.speed * dt) / (half * 2);
      // 到端点：停一下再折返（猫不会原地 180° 甩头）
      if (c.t >= 1) { c.t = 1; c.dir = -1; }
      if (c.t <= 0) { c.t = 0; c.dir = 1; }
      const x = base.x - half + c.t * half * 2;
      // 走路时轻轻一颠（每步 0.06 m）
      const bob = Math.sin(clock * 9 + i) * 0.012;
      P.set(x, y + bob, base.z + (i ? 0.16 : -0.12));
      // 朝前进方向；到端点附近先停下来转头（沿 X 走，面朝 +X 或 -X）
      const yaw = c.dir > 0 ? Math.PI / 2 : -Math.PI / 2;
      Q.setFromAxisAngle(UP, yaw);
      S.setScalar(i ? 0.94 : 1.0);
      M.compose(P, Q, S);
      inst.setMatrixAt(i, M);
    }
    inst.instanceMatrix.needsUpdate = true;
  }

  /** 相机离屋脊够近才显形（免得总览图上两只橘点乱入） */
  function setNear(camPos) {
    const d = Math.hypot(camPos.x - base.x, camPos.y - y, camPos.z - base.z);
    root.visible = d < 26;
  }

  return { root, update, setNear, inst };
}
