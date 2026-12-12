/**
 * daynight.js —— 一天里的光（批次 5）
 *
 * 与 climate.js 的分工：
 *   climate 管「哪一季」—— 树色、草色、覆雪、雾的远近、太阳的色温偏移；
 *   daynight 管「几点」—— 天空两色、太阳的仰角/方位/强度、环境光、夜里几成黑。
 * 两者**相乘**：秋天的傍晚 = 秋季色板 × 暮色光照；冬天的夜 = 雪地 × 深蓝夜色。
 *
 * 为什么单独一张曲线表：如果把「几点」也塞进 climate 的四季 delta，
 * 4 季 × 4 档要写 16 组，改一个数得同步 16 处；而现在只有一条 24 小时的曲线。
 *
 * 纪律：纯函数、零随机。同一分钟算出来逐位相同（出图可比对）。
 * 所有色值都是「光」而不是「材质色」，所以不受 E19 色板闭包约束 ——
 * 但为了可读性，仍集中在这张表里，别散到调用方。
 */

/* 关键帧（小时 → 一组光照参数）。中间用 smoothstep 插值，曲线左右都平，
   所以「中午前后」和「深夜」都不会有明显的转折点。
   night 0…1：夜里几成黑。窗灯、星星、月光都按它开关。 */
const KEYS = [
  { h: 0.0, key: 'night', label: '深夜',
    skyTop: '#0E1526', skyBottom: '#1A2438', sun: '#9DB3DA', sunI: 0.00,
    elev: 22, az: -150, hemiI: 0.30, ambI: 0.16, night: 1.00,
    hemiSky: '#2C3B5A', hemiGround: '#0C1018', amb: '#7E92BC' },
  { h: 4.6, key: 'night', label: '凌晨',
    skyTop: '#111A2C', skyBottom: '#22304A', sun: '#A6BAE0', sunI: 0.02,
    elev: 18, az: -125, hemiI: 0.32, ambI: 0.18, night: 1.00,
    hemiSky: '#2E3E5E', hemiGround: '#0E1219', amb: '#8095C0' },
  { h: 5.8, key: 'dawn', label: '黎明',
    skyTop: '#59688C', skyBottom: '#E9BE9C', sun: '#FFC08A', sunI: 0.42,
    elev: 8, az: 96, hemiI: 0.62, ambI: 0.46, night: 0.42,
    hemiSky: '#93A6C6', hemiGround: '#4A3B33', amb: '#C9B09A' },
  { h: 7.2, key: 'morning', label: '早晨',
    skyTop: '#CFE0EE', skyBottom: '#F4EFE8', sun: '#FFF0D6', sunI: 0.92,
    elev: 24, az: 62, hemiI: 0.92, ambI: 0.80, night: 0.00,
    hemiSky: '#FFFDF8', hemiGround: '#EFE6D6', amb: '#FFFBF2' },
  { h: 10.0, key: 'forenoon', label: '上午',
    skyTop: '#DCEBF3', skyBottom: '#F8F6F0', sun: '#FFF9EA', sunI: 1.06,
    elev: 48, az: 30, hemiI: 1.00, ambI: 0.94, night: 0.00,
    hemiSky: '#FFFDF8', hemiGround: '#EFE6D6', amb: '#FFFBF2' },
  { h: 12.5, key: 'noon', label: '中午',
    skyTop: '#E4F1F6', skyBottom: '#FBF9F3', sun: '#FFFCEE', sunI: 1.12,
    elev: 62, az: 4, hemiI: 1.05, ambI: 1.00, night: 0.00,
    hemiSky: '#FFFDF8', hemiGround: '#EFE6D6', amb: '#FFFBF2' },
  { h: 15.0, key: 'afternoon', label: '下午',
    skyTop: '#E6EEEA', skyBottom: '#F9F1E2', sun: '#FFEFD2', sunI: 1.04,
    elev: 42, az: -34, hemiI: 0.98, ambI: 0.92, night: 0.00,
    hemiSky: '#FFFBF2', hemiGround: '#EFE4D0', amb: '#FFF7E8' },
  { h: 17.4, key: 'dusk', label: '傍晚',
    skyTop: '#8A6E92', skyBottom: '#F2A971', sun: '#FF9C56', sunI: 0.74,
    elev: 11, az: -96, hemiI: 0.66, ambI: 0.54, night: 0.30,
    hemiSky: '#C79AB0', hemiGround: '#4E3A32', amb: '#E0AE8C' },
  { h: 18.8, key: 'night', label: '入夜',
    skyTop: '#1A2338', skyBottom: '#2E3D5C', sun: '#A8BCE4', sunI: 0.10,
    elev: 16, az: -128, hemiI: 0.38, ambI: 0.24, night: 0.92,
    hemiSky: '#3A4C70', hemiGround: '#101520', amb: '#8CA0C8' },
  { h: 21.0, key: 'night', label: '夜晚',
    skyTop: '#0E1526', skyBottom: '#1A2438', sun: '#9DB3DA', sunI: 0.00,
    elev: 22, az: -150, hemiI: 0.30, ambI: 0.16, night: 1.00,
    hemiSky: '#2C3B5A', hemiGround: '#0C1018', amb: '#7E92BC' },
];

const hex2 = (h) => parseInt(String(h).replace('#', ''), 16);
const smooth = (t) => t * t * (3 - 2 * t);
/** '#RRGGBB' 两色插值，返回 '#rrggbb' */
function mix(a, b, k) {
  const A = hex2(a), B = hex2(b);
  const r = Math.round((A >> 16 & 255) + ((B >> 16 & 255) - (A >> 16 & 255)) * k);
  const g = Math.round((A >> 8 & 255) + ((B >> 8 & 255) - (A >> 8 & 255)) * k);
  const bl = Math.round((A & 255) + ((B & 255) - (A & 255)) * k);
  return '#' + ((1 << 24) + (r << 16) + (g << 8) + bl).toString(16).slice(1);
}
const lerp = (a, b, k) => a + (b - a) * k;

/**
 * 某一分钟的光。
 * @returns {{key,label,hour,night,skyTop,skyBottom,sun,sunI,elevDeg,azDeg,hemiI,ambI,hemiSky,hemiGround,amb}}
 */
export function daynightAt(minute) {
  let h = (Number.isFinite(minute) ? minute : 480) / 60;
  h = ((h % 24) + 24) % 24;
  let i = 0;
  while (i < KEYS.length - 1 && KEYS[i + 1].h <= h) i++;
  const a = KEYS[i], b = KEYS[Math.min(KEYS.length - 1, i + 1)];
  const span = Math.max(1e-6, b.h - a.h);
  const t = smooth(Math.max(0, Math.min(1, (h - a.h) / span)));
  return {
    key: t < 0.5 ? a.key : b.key,
    label: t < 0.5 ? a.label : b.label,
    hour: h,
    night: lerp(a.night, b.night, t),
    skyTop: mix(a.skyTop, b.skyTop, t),
    skyBottom: mix(a.skyBottom, b.skyBottom, t),
    sun: mix(a.sun, b.sun, t),
    sunI: lerp(a.sunI, b.sunI, t),
    elevDeg: lerp(a.elev, b.elev, t),
    azDeg: lerp(a.az, b.az, t),
    hemiI: lerp(a.hemiI, b.hemiI, t),
    ambI: lerp(a.ambI, b.ambI, t),
    hemiSky: mix(a.hemiSky, b.hemiSky, t),
    hemiGround: mix(a.hemiGround, b.hemiGround, t),
    amb: mix(a.amb, b.amb, t),
  };
}

/** 给 UI 用：一天四档的名字（早晨/中午/傍晚/夜晚） */
export function slotNameOf(minute) {
  const h = ((minute / 60) % 24 + 24) % 24;
  if (h < 5.5) return '夜晚';
  if (h < 8.5) return '早晨';
  if (h < 11.5) return '上午';
  if (h < 14.5) return '中午';
  if (h < 16.8) return '下午';
  if (h < 18.6) return '傍晚';
  return '夜晚';
}
