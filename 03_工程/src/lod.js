/**
 * lod.js —— 远景几何切换（v8.8，item 12）
 *
 * 为什么不是「逐实例换几何」：这一盘的树、灌木、地被各自只有**一个 InstancedMesh**
 * （叶团 500 个实例、地被 1200 个实例全塞在一起，换季只重写矩阵）。逐实例做 LOD
 * 要把实例池劈成近/远两份，还要让物候逻辑同时写两个网格 —— 改动面大，容易把
 * 「换季后落花还挂在树上」这种坑重新踩一遍。
 *
 * 而这一盘的实际观感是：iso 总览离场地 90 m，所有树都在 25 m 以外；近景机位
 * （门口、内院）里树都在 30 m 以内。也就是说近/远从来不是「同一画面里并存」的，
 * 而是**按机位整片切换**。那就整片换几何：同一个 InstancedMesh，只换 geometry。
 * 矩阵、实例色、物候全部不动 —— 零风险。
 *
 * 远景几何取 detail=0（20 面）而不是原 80 面：iso 里每个叶团只有 3–6 px，
 * 20 面与 80 面的差别小于一个像素；阴影里更是看不出来。
 */

const REG = [];

/**
 * 登记一个可切 LOD 的网格。
 * @param {THREE.Mesh|THREE.InstancedMesh} mesh
 * @param {object} opts { near, far, center:[x,z], scale } —— scale 用来按冠径放宽阈值
 */
export function registerLOD(mesh, { near, far, points, margin = 1 }) {
  if (!mesh || !near || !far || !points?.length) return;
  REG.push({ mesh, near, far, points, margin, usingFar: null });
}

/**
 * 按相机位置切几何。camera 到「这一片绿化」中心的距离超过 dist 就用远景几何。
 * 一次性遍历，代价可以忽略（登记项只有个位数）。
 */
export function applyLOD(cameraPos, dist) {
  for (const r of REG) {
    /* 判据是「**最近的那一棵**有多远」，不是质心。
       质心在总览里没问题，但近景机位（门口、内院）会出现「质心 40 m、
       脚下就有一棵树」的情况 —— 那时候切低模，第一眼就能看出来。
       只要有一棵进了阈值，整片用高模（它们共享一个 InstancedMesh）。 */
    let d = Infinity;
    for (const p of r.points) {
      const dd = Math.hypot(cameraPos.x - p[0], cameraPos.z - p[1]) / (r.margin || 1);
      if (dd < d) d = dd;
    }
    const wantFar = d > dist;
    if (r.usingFar === wantFar) continue;
    r.usingFar = wantFar;
    r.lastD = +d.toFixed(1);
    r.mesh.geometry = wantFar ? r.far : r.near;
    /* 远景不投影：树影在 25 m 外本来就糊成一团，省一遍阴影绘制。
       注意只对「整片都远」成立 —— 近景机位会切回 near 并恢复投影。 */
    r.mesh.castShadow = !wantFar;
  }
  return REG.map((r) => ({ far: r.usingFar, nearest: r.lastD }));
}

/** 自检用：当前有几个网格在用远景几何 */
export function lodState() {
  return {
    total: REG.length,
    far: REG.filter((r) => r.usingFar).length,
    items: REG.map((r) => ({ nearest: r.lastD, far: r.usingFar })),
  };
}
