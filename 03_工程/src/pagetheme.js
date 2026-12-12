/**
 * pagetheme.js —— 整页色温（v8.29 重做）
 *
 * 目标只有一个：**整页只有一条竖直渐变、一个点睛色**。
 *   页面底（画布外）＝ linear-gradient(180deg, top, bottom)
 *   画布天空        ＝ 同一个 top/bottom（穹顶贴图，见 climate.setSky）
 *   雾色            ＝ bottom（远处被雾吃掉的那层和背景同色）
 * 于是「上到标题、下到沙盘底座」是连续的一条。
 *
 * 色值全部来自契约 ui.theme.combos，其余 token 由三色**推导**：
 *   · 档位：`<season>.dawn` / `<season>.noon` / `<season>.dusk`（可缺）/ 顶层通用 `night`
 *   · 暮是一条三段坡：午 → 暮 → 夜（契约给了 `<season>.dusk` 才走中间那一站）
 *   · 卡片：底色往白里提一档（永远不是纯白）
 *   · 文字：顶色往黑里压（夜里反过来往白里提）
 *   · 阴影：顶色加深 —— 不用黑色，秋偏紫褐、冬偏灰蓝，跟着主色走
 * 天气再叠一层：降饱和 + 向灰偏（多云/雨/雪/雾）。
 *
 * 纪律：不每帧写样式。只有「季 / 时段 / 天气」变了才写一次，补间交给 CSS（2.4 s）。
 */
const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const RGBA = /^rgba?\(([^)]+)\)$/i;

function parse(c) {
  // 也接受 [r,g,b,a]：desat() 之类会直接产出数组，再喂给 mix() 时不能靠字符串化
  if (Array.isArray(c)) return [c[0] | 0, c[1] | 0, c[2] | 0, c[3] == null ? 1 : c[3]];
  const s = String(c || '').trim();
  if (HEX.test(s)) {
    let h = s.slice(1);
    if (h.length === 3) h = h.split('').map((x) => x + x).join('');
    const n = parseInt(h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  }
  if (RGBA.test(s)) {
    const p = s.slice(s.indexOf('(') + 1, -1).split(',').map((x) => parseFloat(x));
    return [p[0] | 0, p[1] | 0, p[2] | 0, p.length > 3 ? p[3] : 1];
  }
  return [255, 255, 255, 1];
}
const css = (c, a) => {
  const p = parse(c);                       // 允许传 '#rrggbb' 或 [r,g,b,a]
  return `rgba(${p[0] | 0},${p[1] | 0},${p[2] | 0},${(a == null ? p[3] : a).toFixed(3)})`;
};
const hex = (c) => '#' + ((1 << 24) + ((c[0] | 0) << 16) + ((c[1] | 0) << 8) + (c[2] | 0)).toString(16).slice(1);
function mix(c1, c2, t) {
  const A = parse(c1), B = parse(c2);
  const k = Math.max(0, Math.min(1, t));
  return [A[0] + (B[0] - A[0]) * k, A[1] + (B[1] - A[1]) * k, A[2] + (B[2] - A[2]) * k, 1];
}
/** 按比例降饱和（0 = 全灰，1 = 原色） */
function desat(c, k) {
  const A = parse(c);
  const g = A[0] * 0.2126 + A[1] * 0.7152 + A[2] * 0.0722;
  return [g + (A[0] - g) * k, g + (A[1] - g) * k, g + (A[2] - g) * k, A[3]];
}
const lum = (c) => { const A = parse(c); return (A[0] * 0.2126 + A[1] * 0.7152 + A[2] * 0.0722) / 255; };
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / Math.max(1e-6, b - a))); return t * t * (3 - 2 * t); };

export function createPageTheme(scene, opts = {}) {
  const T = scene.ui?.theme || {};
  const C = T.combos || {};
  const W = T.weather || {};
  const BANDS = T.bands || { dawn: [300, 540], noon: [540, 990], dusk: [990, 1120], night: [1120, 1440] };
  const DARK_AT = opts.darkAt ?? 0.42;
  const root = document.documentElement;
  const meta = document.querySelector('meta[name="theme-color"]');
  /* 只用一层：全屏染色（在画布上面）。画布下方那层已经撤掉 ——
     页面留白处若再铺一遍同样的渐变，就会「画布内浅、画布外浓」，接缝反而更明显。
     现在页面底 = html 的 --page-bottom 平色，染色层负责渐变，两边完全一致。 */
  const pairs = [[document.getElementById('pagegrade-a'), document.getElementById('pagegrade-b')]];
  const FADE = T.fadeMs ?? 2400;

  let active = 0;
  let lastKey = '';
  const vars = {};

  /** 分钟 → 时段档（晨/午/暮/夜）。暮没有单独一行色，取「午 → 夜」的中间态。 */
  function bandOf(minute) {
    const m = ((Math.round(minute) % 1440) + 1440) % 1440;
    if (m >= BANDS.night[0] || m < BANDS.dawn[0]) return { id: 'night', k: 1 };
    if (m < BANDS.dawn[1]) return { id: 'dawn', k: 0 };
    if (m < BANDS.noon[1]) return { id: 'noon', k: 0 };
    if (m < BANDS.dusk[1]) return { id: 'dusk', k: smooth(BANDS.dusk[0] - 30, BANDS.dusk[1] + 40, m) };
    return { id: 'night', k: 1 };
  }

  /** 取这一档的三色（暮＝午 → 暮 → 夜 的三段坡） */
  function comboOf(season, band) {
    const noon = C[`${season}.noon`] || C['spring.noon'];
    /* 夜是**通用**的一档：契约给了顶层 `night` 就四季共用一条深蓝，
       没给才回落到 `<season>.night`（老契约兼容）。 */
    const night = C.night || C[`${season}.night`] || C['spring.night'];
    const dawn = C[`${season}.dawn`] || noon;
    const dusk = C[`${season}.dusk`] || null;
    if (band.id === 'night') return night;
    if (band.id === 'dusk') {
      const k = band.k;
      /* 契约给了显式暮色 → 走三段坡：k≤0.5 午→暮，k>0.5 暮→夜。
         没给 → 退回原来的「午 → 夜」两段插值（老契约行为不变）。 */
      const seg = (p, q, r) => (k <= 0.5
        ? hex(mix(p, q, Math.min(1, k * 2)))
        : hex(mix(q, r, Math.max(0, k * 2 - 1))));
      if (dusk) {
        return {
          top: seg(noon.top, dusk.top, night.top),
          bottom: seg(noon.bottom, dusk.bottom, night.bottom),
          accent: seg(noon.accent, dusk.accent, night.accent),
        };
      }
      return {
        top: hex(mix(noon.top, night.top, k)),
        bottom: hex(mix(noon.bottom, night.bottom, k)),
        accent: hex(mix(noon.accent, night.accent, k)),
      };
    }
    return band.id === 'dawn' ? dawn : noon;
  }

  function tokens(season, weather, minute) {
    const band = bandOf(minute);
    const c = comboOf(season, band);
    const ww = W[weather] || { mix: 0, toward: '#FFFFFF', sat: 1 };
    const t = ww.mix || 0;
    const sat = ww.sat ?? 1;
    const adj = (h, k = 1) => hex(mix(desat(h, sat), ww.toward, t * k));
    const top = adj(c.top);
    const bottom = adj(c.bottom);
    const accent = hex(desat(c.accent, Math.min(1, sat + 0.25)));   // 点睛色少降一点，别被天气吃掉

    const dark = lum(bottom) < DARK_AT;
    const card = dark ? hex(mix(top, '#0A0E16', 0.34)) : hex(mix(bottom, '#FFFFFF', 0.62));
    const ink = dark ? hex(mix(bottom, '#FFFFFF', 0.90)) : hex(mix(top, '#141210', 0.82));
    const shadow = hex(mix(top, '#000000', dark ? 0.55 : 0.30));    // 染色阴影：不是黑
    const onAccent = lum(accent) > 0.62 ? hex(mix(top, '#000000', 0.75)) : '#FFFFFF';

    return {
      combo: `${season}.${band.id}`,
      band: band.id,
      top, bottom, accent, dark,
      card, ink,
      inkSoft: css(ink, 0.66),
      line: css(ink, dark ? 0.22 : 0.13),
      shadow: css(shadow, dark ? 0.55 : 0.20),
      track: css(ink, dark ? 0.24 : 0.16),
      onAccent,
      cardSoft: css(mix(card, ink, 0.06), 0.92),
      bar: hex(mix(top, '#000000', 0.72)),
      cineInk: dark ? '#F2F6FD' : '#FFFFFF',
    };
  }

  /* ── 与画布「对色」─────────────────────────────────────────
     画布里的天空要过一遍 OutputPass 的 tone map：同一串 hex 进去，出来会往灰里偏
     （pastel 尤其明显，#FFF6EF 出来只剩 #EEE8E3）。所以不是让页面对齐画布 ——
     那会把整套配色拖灰 —— 而是**反过来**：probe() 读画布上真实的两个像素，
     主循环据此把穹顶的颜色往上顶，直到画布等于契约色。页面直接用契约色，
     两边于是又准又齐。 */
  let probeCv = null;
  function probe(cv) {
    if (!cv || !cv.width || cv.width < 16 || cv.height < 16) return null;
    if (!probeCv) { probeCv = document.createElement('canvas'); probeCv.width = probeCv.height = 1; }
    const g = probeCv.getContext('2d', { willReadFrequently: true });
    if (!g) return null;
    const pick = (sx, sy) => {
      g.clearRect(0, 0, 1, 1);
      g.drawImage(cv, sx, sy, 1, 1, 0, 0, 1, 1);
      const d = g.getImageData(0, 0, 1, 1).data;
      return [d[0], d[1], d[2]];
    };
    const W2 = cv.width, H2 = cv.height;
    const tops = [pick(W2 * 0.3 | 0, 2), pick(W2 * 0.5 | 0, 2), pick(W2 * 0.7 | 0, 2)];
    const bots = [pick(6, H2 - 6), pick(W2 - 6, H2 - 6), pick(6, H2 * 0.74 | 0)];
    const mid = (arr) => arr.slice().sort((a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]))[1];
    return { top: mid(tops), bottom: mid(bots) };
  }

  /** 页面平色（html 背景）直接对齐画布上采到的那个像素 —— 接缝从这里消失。 */
  function setBase(hexBottom) {
    if (!hexBottom || vars['--page-bottom'] === hexBottom) return;
    vars['--page-bottom'] = hexBottom;
    document.documentElement.style.setProperty('--page-bottom', hexBottom);
  }

  function paint(el, tk) {
    if (!el) return;
    el.style.backgroundImage = `linear-gradient(180deg, ${tk.top} 0%, ${tk.bottom} 100%)`;
  }

  /** 两层交叉淡入：永远只改「现在看不见的那层」，不会叠出第三层 */
  function crossFade(tk, immediate) {
    /* 两对层：pagebg 在画布**下面**（页面留白用），pagegrade 在画布**上面**（全屏染色）。
       两对共用同一个 active 下标，永远同步。 */
    for (const [A, B] of pairs) {
      if (!A || !B) continue;
      if (immediate) {
        paint(A, tk); A.classList.add('on'); B.classList.remove('on');
      } else {
        const nextIdx = 1 - active;
        const next = nextIdx === 0 ? A : B;
        paint(next, tk);
        void next.offsetWidth;              // 让过渡从「旧颜色」开始，而不是空白
        next.classList.add('on');
        (active === 0 ? A : B).classList.remove('on');
      }
    }
    if (immediate) active = 0;
    else active = 1 - active;
  }

  function writeVars(tk) {
    const map = {
      '--page-top': tk.top,
      '--page-bottom': tk.bottom,
      '--card': tk.card,
      '--card-soft': tk.cardSoft,
      '--line': tk.line,
      '--shadow': tk.shadow,
      '--ink': tk.ink,
      '--ink-soft': tk.inkSoft,
      '--accent': tk.accent,
      '--decor': hex(mix(tk.accent, tk.ink, 0.22)),   // 纹样比点睛色深一档，否则浅底上等于没有
      '--on-accent': tk.onAccent,
      '--knob': tk.dark ? '#E9EFFA' : '#FFFFFF',
      '--track': tk.track,
      '--bar': tk.bar,
      '--cine-ink': tk.cineInk,
    };
    for (const [k, v] of Object.entries(map)) {
      if (vars[k] === v) continue;
      vars[k] = v;
      root.style.setProperty(k, v);
    }
  }

  function commit(tk, immediate) {
    writeVars(tk);
    crossFade(tk, immediate);
    root.dataset.night = tk.dark ? '1' : '';
    root.dataset.deco = tk.band === 'night' ? 'night' : (tk.combo || '').split('.')[0];
    if (meta) meta.setAttribute('content', tk.bottom);
    window.__THEME = { combo: tk.combo, top: tk.top, bottom: tk.bottom, accent: tk.accent, dark: tk.dark };
    return tk;
  }

  const keyOf = (season, weather, minute) => {
    const b = bandOf(minute);
    // 暮是一段连续过程：按 1/6 档量化，既能跟上色温变化，又不会每帧写样式
    const step = b.id === 'dusk' ? Math.round(b.k * 6) : 0;
    return `${season}|${b.id}${step}|${weather || '-'}`;
  };

  /** 每帧可调；只有 key 变了才真的写样式 */
  function update(s) {
    const season = s?.season || 'spring';
    const minute = Number.isFinite(s?.minute) ? s.minute : 540;
    const k = keyOf(season, s?.weather, minute);
    if (k === lastKey) return null;
    lastKey = k;
    return commit(tokens(season, s?.weather, minute), false);
  }

  function apply(s) {
    const season = s?.season || 'spring';
    const minute = Number.isFinite(s?.minute) ? s.minute : 540;
    lastKey = keyOf(season, s?.weather, minute);
    root.classList.add('no-anim');
    const tk = commit(tokens(season, s?.weather, minute), true);
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('no-anim')));
    return tk;
  }

  root.style.setProperty('--page-fade', `${FADE}ms`);
  const bandName = (m) => ({ dawn: '晨', noon: '午', dusk: '暮', night: '夜' }[bandOf(m).id]);

  return { update, apply, tokens, probe, setBase, bandOf, bandName, get fade() { return FADE; } };
}
