/**
 * ui.js —— G8 交互界面：6 个面板 ＋ 时间轴 ＋ Cinematic
 *
 * 一个原则：**每个面板只改一件事**，而且都能落到 URL 上，刷新/分享都对得上。
 *   W 世界   看什么（人/家具/阴影/雾）＋ 剖切
 *   S 作息   几点（时间轴拖拽 = 换人物组，人是纯函数算的，不插值）
 *   Q 季节   哪一季哪一天（4 季 × 5 天气）
 *   D 节庆   挂什么（5 个节日）
 *   C 镜头   从哪看（6 类镜头 11 台机位）＋ fov
 *   X 调试   DrawCall / 三角 / FPS / 重建耗时
 *
 * 样式纪律：颜色全部取自契约 palette，本文件不写字面色值（与 E19 口径一致）。
 */
const el = (tag, attrs = {}, kids = []) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k === 'html') n.innerHTML = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (v != null) n.setAttribute(k, v);
  }
  for (const k of [].concat(kids)) if (k) n.appendChild(typeof k === 'string' ? document.createTextNode(k) : k);
  return n;
};

const HH = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.round(m) % 60).padStart(2, '0')}`;
const toMin = (v) => {
  const [h, m] = String(v).split(':').map(Number);
  return h * 60 + m;
};

export function createUI(ctx) {
  const { scene, cam, renderer, climate } = ctx;
  const UI = scene.ui;
  const CF = UI.cinematic || {};

  /* ── 样式（颜色从契约来，占位符替换） ───────────────────── */
  const css = `
  /* 100dvh 而不是 100vh：iPad / iPhone 的 Safari 里 100vh 含被地址栏盖住的那段，
     面板底部会被裁掉一截（Chrome 已经修了 vh，Safari 没有）。两行写，不支持 dvh 的自动退回上一行。 */
  #g8ui{position:fixed;top:calc(14px + env(safe-area-inset-top,0px));right:calc(14px + env(safe-area-inset-right,0px));
    width:306px;max-height:calc(100vh - 28px);max-height:calc(100dvh - 28px - env(safe-area-inset-top,0px));
    display:flex;flex-direction:column;gap:8px;font:12.5px/1.55 "PingFang SC","Microsoft YaHei",system-ui,sans-serif;
    color:var(--ink);z-index:50;user-select:none;}
  #g8ui.dim{opacity:.34;transition:opacity .25s}
  #g8ui:hover{opacity:1}
  .g8-card{background:var(--card);border:1px solid var(--line);border-radius:12px;
    box-shadow:0 8px 26px -14px var(--shadow);overflow:hidden;
    transition:background-color var(--page-fade) var(--ease),border-color var(--page-fade) var(--ease),
      box-shadow var(--page-fade) var(--ease)}
  .g8-tabs{display:grid;grid-template-columns:repeat(6,1fr);gap:2px;padding:5px;background:var(--card-soft);
    transition:background-color var(--page-fade) var(--ease)}
  .g8-tab{border:0;background:transparent;border-radius:7px;padding:6px 0;cursor:pointer;
    font:inherit;font-weight:600;color:var(--ink);opacity:.52;
    transition:background-color .8s var(--ease),color .8s var(--ease),opacity .15s}
  .g8-tab:hover{background:var(--card);opacity:.9}
  .g8-tab.on{background:var(--card);opacity:1;box-shadow:inset 0 0 0 1px var(--line)}
  .g8-body{padding:10px 12px 12px;max-height:min(52vh,430px);overflow:auto}
  .g8-h{font-size:11px;letter-spacing:.06em;opacity:.55;margin:9px 0 5px;font-weight:700}
  .g8-h:first-child{margin-top:0}
  .g8-row{display:flex;align-items:center;gap:6px;margin:3px 0;flex-wrap:wrap}
  .g8-btn{border:1px solid var(--line);background:transparent;border-radius:7px;padding:4px 9px;
    cursor:pointer;font:inherit;color:inherit;
    transition:background-color .8s var(--ease),color .8s var(--ease),border-color .12s}
  .g8-btn:hover{border-color:var(--accent)}
  .g8-btn.on{background:var(--accent);color:var(--on-accent);border-color:var(--accent)}
  .g8-sw{display:flex;align-items:center;justify-content:space-between;padding:4px 0;cursor:pointer}
  .g8-sw i{width:30px;height:17px;border-radius:9px;background:var(--track);position:relative;
    transition:background-color var(--page-fade) var(--ease)}
  .g8-sw i::after{content:'';position:absolute;top:2px;left:2px;width:13px;height:13px;border-radius:50%;
    background:var(--knob);transition:left .18s,background-color var(--page-fade) var(--ease);box-shadow:0 1px 3px var(--shadow)}
  .g8-sw.on i{background:var(--accent)}
  .g8-sw.on i::after{left:15px}
  .g8-note{font-size:11px;opacity:.62;line-height:1.5;margin-top:6px}
  .g8-kv{display:grid;grid-template-columns:1fr auto;gap:2px 8px;font-variant-numeric:tabular-nums}
  .g8-kv b{font-weight:700}
  .g8-tl{padding:9px 12px 11px;background:var(--card-soft);
    transition:background-color var(--page-fade) var(--ease)}
  .g8-tlrow{display:flex;align-items:center;gap:8px}
  .g8-time{font:700 15px/1 ui-monospace,monospace;min-width:52px;font-variant-numeric:tabular-nums}
  .g8-play{width:26px;height:26px;border-radius:50%;border:0;background:var(--accent);color:var(--on-accent);cursor:pointer;
    font-size:11px;line-height:1;transition:background-color var(--page-fade) var(--ease),color var(--page-fade) var(--ease)}
  input[type=range]{-webkit-appearance:none;appearance:none;flex:1;height:4px;border-radius:2px;
    background:var(--track);outline:none;cursor:pointer;
    transition:background-color var(--page-fade) var(--ease)}
  input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:15px;height:15px;border-radius:50%;
    background:var(--accent);border:2px solid var(--knob);box-shadow:0 1px 4px var(--shadow);cursor:grab}
  .g8-seg{display:flex;gap:4px;flex-wrap:wrap}
  .g8-seg .g8-btn{flex:1 1 auto;text-align:center}
  /* 窄屏 / 矮屏（手机竖屏、手机横屏 390 高）：面板默认收成一颗按钮。
     六个面板展开会盖掉一半画面 —— 而大多数人第一次打开只想看看这所幼儿园
     长什么样，不想先面对一屏参数。iPad 竖屏（768×1024）空间够，仍默认展开。 */
  /* 底部要给 home indicator 让位（iPhone 下缘 34px 会压住按钮），
     右侧同理给竖屏 iPad 的圆角留空间 */
  .g8-gear{display:none;position:fixed;
    right:calc(10px + env(safe-area-inset-right,0px));
    bottom:calc(10px + env(safe-area-inset-bottom,0px));z-index:52;
    border:1px solid var(--line);background:var(--card);color:var(--ink);border-radius:999px;
    padding:9px 15px;font:600 13px/1 "PingFang SC","Microsoft YaHei",system-ui,sans-serif;
    box-shadow:0 6px 20px -10px var(--shadow);cursor:pointer}
  @media (max-width:760px),(max-height:520px){
    #g8ui{top:0;left:0;right:0;width:auto;max-height:none;gap:0;padding:0}
    #g8ui .g8-card{border-radius:0;border-left:0;border-right:0}
    #g8ui .g8-card:first-child{display:none;border-top:0}
    #g8ui.open .g8-card:first-child{display:block}
    #g8ui .g8-body{max-height:min(46vh,320px)}
    #g8ui .g8-tl{padding:8px 12px 9px}
    .g8-gear{display:block}
  }
  #g8cine{position:fixed;inset:0;z-index:60;pointer-events:none;display:none}
  #g8cine.on{display:block}
  #g8cine .bar{position:absolute;left:0;right:0;background:var(--bar);
    transition:height .5s cubic-bezier(.4,0,.2,1),background-color var(--page-fade) var(--ease)}
  #g8cine .bar.t{top:0;height:0}#g8cine .bar.b{bottom:0;height:0}
  #g8cine.on .bar{height:__LETTER__}
  #g8cine .cap{position:absolute;left:6%;bottom:calc(__LETTER__ + 26px);color:var(--cine-ink);
    font:600 20px/1.5 "PingFang SC","Microsoft YaHei",sans-serif;text-shadow:0 2px 12px rgba(0,0,0,.6);
    opacity:0;transition:opacity .6s}
  #g8cine.on .cap{opacity:1}
  #g8cine .cap small{display:block;font-weight:400;font-size:13px;opacity:.78;margin-top:5px}
  #g8cine .idle{position:absolute;right:6%;bottom:calc(__LETTER__ + 30px);color:var(--cine-ink);opacity:.5;
    font:12px/1.4 ui-monospace,monospace}
  `;
  /* v8.28：色值不再在这里替换 —— 面板的每一块面都走 CSS 变量（见 index.html 的 :root），
     变量由 pagetheme.js 按「季 × 天气 × 昼夜」写。这里只剩一个几何量（黑边高度）。 */
  const cssFilled = css.replace(/__LETTER__/g, ((CF.letterbox ?? 0.108) * 100).toFixed(1) + 'vh');
  document.head.appendChild(el('style', { text: cssFilled }));

  /* ── 骨架 ─────────────────────────────────────────────── */
  const tabs = el('div', { class: 'g8-tabs' });
  const body = el('div', { class: 'g8-body' });
  const card = el('div', { class: 'g8-card' }, [tabs, body]);

  const timeLabel = el('span', { class: 'g8-time', text: HH(ctx.minute) });
  const slider = el('input', {
    type: 'range', min: toMin(scene.flow.clock.open), max: toMin(scene.flow.clock.close),
    step: 5, value: ctx.minute,
  });
  const playBtn = el('button', { class: 'g8-play', text: '▶', title: '播放 / 暂停（空格）' });
  const slotLabel = el('span', { class: 'g8-note', text: '' });
  const tl = el('div', { class: 'g8-tl' }, [
    el('div', { class: 'g8-tlrow' }, [playBtn, slider, timeLabel]),
    slotLabel,
  ]);
  const cin = el('div', { id: 'g8cine' }, [
    el('div', { class: 'bar t' }), el('div', { class: 'bar b' }),
    el('div', { class: 'cap' }, [el('span', {}), el('small', {})]),
    el('div', { class: 'idle', text: '' }),
  ]);
  const root = el('div', { id: 'g8ui' }, [card, el('div', { class: 'g8-card' }, [tl])]);
  document.body.appendChild(root);
  document.body.appendChild(cin);

  /* 窄屏才出现的「参数」开关：手机上一开始只给时间轴，面板要点开才有 */
  const compact = () => window.innerWidth <= 760 || window.innerHeight <= 520;
  const gear = el('button', { class: 'g8-gear', type: 'button', text: '参数' });
  gear.addEventListener('click', () => {
    const open = root.classList.toggle('open');
    gear.textContent = open ? '收起' : '参数';
  });
  document.body.appendChild(gear);
  // 面板里点任何东西都会关掉它（手机上点一下就走，不用再找按钮）
  body.addEventListener('click', (e) => {
    if (!root.classList.contains('open')) return;
    if (e.target.closest('.g8-tab')) return;   // 切标签不算「选完了」
    if (compact()) { root.classList.remove('open'); gear.textContent = '参数'; }
  });

  /* ── 状态 ─────────────────────────────────────────────── */
  const S = {
    season: climate.state.season,
    weather: climate.state.weather,
    fest: ctx.festId || '',
    tab: 'view',
    playing: false,
    cine: false,
    cineIdx: 0,
    cineT: 0,
    decorK: 1,
    fov: cam.fov,
    toggles: { people: true, interior: true, shadow: true, fog: true },
  };

  /* ── 时间轴 ───────────────────────────────────────────── */
  let seekQueued = 0;
  function showTime(m) {
    const flow = scene.flow;
    const slot = (scene.schedule || []).find((s) => toMin(s.start) <= m && m < toMin(s.end));
    const label = slot?.item?.label || slot?.label || '-';
    timeLabel.textContent = HH(m);
    slider.value = String(m);
    const c = climate.state;
    slotLabel.textContent = `${label}　${c.seasonLabel}·${c.weatherLabel}${S.fest ? '　' + (scene.festivals.items.find((f) => f.id === S.fest)?.label || '') : ''}`;
    return flow;
  }
  let lastSeek = 0;
  let playMin = 0;                       // 播放用的浮点分钟（时钟必须自己累加，见 startPlay）
  function seek(m) {
    const now = performance.now();
    if (now - lastSeek < 70) {           // 拖拽节流：重建人物约 200 ms，不能每个 px 都重建
      clearTimeout(seekQueued);
      seekQueued = setTimeout(() => seek(m), 70);
      return;
    }
    lastSeek = now;
    playMin = m;                         // 拖到哪儿，就从那儿接着走
    ctx.setTime(m);
    showTime(ctx.minute);
  }
  slider.addEventListener('input', () => seek(Number(slider.value)));
  playBtn.addEventListener('click', () => togglePlay());

  let rafPlay = 0;
  let playT = 0;
  /* v8.13：**时钟要自己累加小数**。
     原来写的是 `m = ctx.minute + dm`，而 ctx.minute 是四舍五入后的整数分钟：
     60 fps 下 dm 只有 0.067 分，round(555 + 0.067) 还是 555 —— 下一帧又从 555 起算，
     时间永远跨不过那半分钟。于是 setTime 每帧都在「同一个整数分钟」上早退，
     几何一次都不重建，画面看着就是「人不动」。
     更阴的是它跟机器快慢反着来：机器越快 → 每帧 dm 越小 → 越动不了；
     只有在卡到 2 fps 的机器上（每帧 dm≈2 分）才「正常」。 */
  /** 起播：把 rAF 链挂上（页面重新可见时要能单独重启，所以抽出来） */
  function startPlay() {
    if (!S.playing || rafPlay) return;
    playT = performance.now();
    playMin = ctx.fracMinute ?? ctx.minute;
    const step = () => {
      if (!S.playing) { rafPlay = 0; return; }
      const now = performance.now();
      const dt = Math.min(0.25, (now - playT) / 1000);    // 卡一下别一次冲过去
      playT = now;
      /* 返工第 2 项：快进（拖完时间轴后那 5.2 s）期间**时钟停表**。
         以前时钟照走，人追的是一个还在移动的目标 —— 走完了时刻又变了，
         于是又判成一次 jump、又起一次 rush，屏幕上就是「一直在跑、永远站不住」。 */
      if (ctx.rushing?.()) { rafPlay = requestAnimationFrame(step); return; }
      playMin += dt * (UI.timeline?.playSpeed || 0.6);
      const hi = toMin(scene.flow.clock.close);
      const lo = toMin(scene.flow.clock.open);
      if (playMin > hi) playMin = lo;
      ctx.setTime(playMin, { noDraw: true });      // 渲染循环自己会画，这里再画一次就是每帧渲两遍
      showTime(ctx.minute);
      rafPlay = requestAnimationFrame(step);
    };
    rafPlay = requestAnimationFrame(step);
  }
  function stopPlay() {
    if (rafPlay) cancelAnimationFrame(rafPlay);
    rafPlay = 0;
  }
  function togglePlay() {
    S.playing = !S.playing;
    playBtn.textContent = S.playing ? '❚❚' : '▶';
    if (S.playing) startPlay(); else stopPlay();
  }

  /* ── 季节 / 天气 ──────────────────────────────────────── */
  function applyClimate(season, weather) {
    S.season = season;
    S.weather = weather;
    try {
      (ctx.fadeClimate || climate.set.bind(climate))(season, weather);
    } catch (e) {
      console.warn(e.message);
      return;
    }
    ctx.draw();
    showTime(ctx.minute);
    const u = new URLSearchParams(location.search);
    u.set('season', season);
    u.set('weather', weather);
    history.replaceState(null, '', '?' + u.toString());
    render();
  }

  function applyFest(id) {
    S.fest = id;
    ctx.setFestival(id);
    const u = new URLSearchParams(location.search);
    if (id) u.set('fest', id); else u.delete('fest');
    history.replaceState(null, '', '?' + u.toString());
    ctx.draw();
    showTime(ctx.minute);
    render();
  }

  /* ── 面板渲染 ─────────────────────────────────────────── */
  /* v8.24（批次 4）：园方只该看到「视角 / 季节 / 节庆」三组 ——
     世界、作息、镜头、调试是**做这个模型的人**用的开关，全藏掉。
     「镜头」那组原本是 11 个 contract 机位，也一并收进「视角」的 5 个按钮里。 */
  const KEEP_TABS = ['view', 'season', 'decor'];
  const VIEW_LABEL = { view: '视角' };
  const panelBtns = [];
  for (const p of UI.panels) {
    if (!KEEP_TABS.includes(p.id)) continue;
    const b = el('button', { class: 'g8-tab', text: p.label, title: p.label, onclick: () => { S.tab = p.id; render(); } });
    panelBtns.push([p.id, b]);
    tabs.appendChild(b);
  }
  {
    // 「视角」是这一版新加的，插在最前面
    const b = el('button', { class: 'g8-tab', text: VIEW_LABEL.view, title: '五个常用视角', onclick: () => { S.tab = 'view'; render(); } });
    panelBtns.unshift(['view', b]);
    tabs.insertBefore(b, tabs.firstChild);
  }
  tabs.style.gridTemplateColumns = `repeat(${panelBtns.length}, 1fr)`;

  function sw(key, label, get, set) {
    const n = el('div', { class: 'g8-sw' + (get() ? ' on' : ''), onclick: () => { set(!get()); n.classList.toggle('on', get()); ctx.draw(); } },
      [el('span', { text: label }), el('i', {})]);
    return n;
  }

  function seg(list, activeId, onPick) {
    const wrap = el('div', { class: 'g8-seg' });
    for (const it of list) {
      wrap.appendChild(el('button', {
        class: 'g8-btn' + (it.id === activeId ? ' on' : ''), text: it.label,
        title: it.note || it.label,
        onclick: () => onPick(it.id),
      }));
    }
    return wrap;
  }

  function render() {
    for (const [id, b] of panelBtns) b.classList.toggle('on', id === S.tab);
    body.innerHTML = '';
    if (S.tab === 'view') {
      body.appendChild(el('div', { class: 'g8-h', text: '五个视角' }));
      body.appendChild(seg(
        [
          { id: 'iso', label: '户外全景', note: '整盘一眼看全' },
          { id: 'gate', label: '园门', note: '大门正视' },
          { id: 'play', label: '室内游戏', note: '桌边玩积木' },
          { id: 'nap', label: '午睡', note: '成排的床与躺着的孩子' },
          { id: 'roof', label: '瓦顶', note: '屋脊特写' },
        ],
        ctx.viewId ? ctx.viewId() : 'iso',
        (id) => ctx.gotoView?.(id),
      ));
      body.appendChild(el('p', { class: 'g8-note', text: '拖动旋转 · 滚轮缩放 · 右键平移 · WASD 移动' }));
      return;
    }
    const P = UI.panels.find((p) => p.id === S.tab);
    if (!P) return;

    if (P.id === 'world') {
      body.appendChild(el('div', { class: 'g8-h', text: '显示' }));
      body.appendChild(sw('people', '人物', () => S.toggles.people, (v) => {
        S.toggles.people = v;
        const pr = ctx.getPeopleRoot(); if (pr) pr.visible = v;
      }));
      body.appendChild(sw('interior', '室内家具', () => S.toggles.interior, (v) => {
        S.toggles.interior = v;
        const ir = ctx.getInteriorRoot(); if (ir) ir.visible = v;
      }));
      body.appendChild(sw('shadow', '阴影', () => S.toggles.shadow, (v) => {
        S.toggles.shadow = v;
        renderer.shadowMap.enabled = v;
        renderer.shadowMap.needsUpdate = true;
        ctx.sceneRoot.traverse((o) => { if (o.isMesh && o.material) o.material.needsUpdate = true; });
      }));
      body.appendChild(sw('fog', '雾', () => S.toggles.fog, (v) => {
        S.toggles.fog = v;
        ctx.sceneRoot.fog = v ? ctx.sceneRoot.fog : null;
        if (v) { (ctx.fadeClimate || climate.set.bind(climate))(S.season, S.weather); }
      }));
      body.appendChild(el('div', { class: 'g8-h', text: '剖切' }));
      body.appendChild(seg(
        (ctx.cut.modes || []).map((m) => ({ id: m.id, label: m.name, note: m.note })),
        ctx.cut.mode,
        (id) => ctx.reload({ cut: id })
      ));
      if (ctx.cut.mode === 'storey') {
        body.appendChild(el('div', { class: 'g8-h', text: '剖到第几层' }));
        body.appendChild(seg([1, 2, 3].map((f) => ({ id: String(f), label: f + 'F' })), String(ctx.cut.floor), (id) => ctx.reload({ cutFloor: id })));
      }
      body.appendChild(el('div', { class: 'g8-note', text: '剖切要换整幅画面的可见性，直接带参数重载 —— 运行时拆材质反而容易留半截墙。' }));
    }

    if (P.id === 'schedule') {
      body.appendChild(el('div', { class: 'g8-h', text: '一日作息' }));
      const now = ctx.minute;
      for (const s of scene.schedule || []) {
        const a = toMin(s.start), b = toMin(s.end);
        const on = now >= a && now < b;
        const row = el('div', {
          class: 'g8-row', title: s.item?.note || '',
          style: `cursor:pointer;padding:3px 6px;border-radius:6px;${on ? 'background:var(--card-soft)' : ''}`,
          onclick: () => { seek(a + 1); },
        }, [
          el('span', { text: `${s.start}–${s.end}`, style: 'font-variant-numeric:tabular-nums;opacity:.72;min-width:86px' }),
          el('b', { text: s.item?.label || s.state || '-' }),
        ]);
        body.appendChild(row);
      }
      body.appendChild(el('div', { class: 'g8-note', text: P.note || '' }));
    }

    if (P.id === 'season') {
      body.appendChild(el('div', { class: 'g8-h', text: '四季' }));
      body.appendChild(seg(climate.seasons.map((s) => ({ id: s.id, label: s.label, note: s.note })), S.season,
        (id) => applyClimate(id, S.weather)));
      body.appendChild(el('div', { class: 'g8-h', text: '天气' }));
      body.appendChild(seg(climate.weathers.map((w) => ({ id: w.id, label: w.label, note: w.note })), S.weather,
        (id) => applyClimate(S.season, id)));
      const s = climate.seasonById[S.season];
      const w = climate.weatherById[S.weather];
      body.appendChild(el('div', { class: 'g8-h', text: '这一组在改什么' }));
      body.appendChild(el('div', { class: 'g8-note', text: s?.note || '' }));
      body.appendChild(el('div', { class: 'g8-note', text: w?.note || '' }));
      body.appendChild(el('div', { class: 'g8-note', text: scene.climate.note }));
    }

    if (P.id === 'decor') {
      body.appendChild(seg(
        [{ id: '', label: '无' }].concat(scene.festivals.items.map((f) => ({ id: f.id, label: f.label, note: f.from + ' ~ ' + f.to }))),
        S.fest, (id) => applyFest(id)
      ));
      const f = scene.festivals.items.find((x) => x.id === S.fest);
      if (f) {
        body.appendChild(el('div', { class: 'g8-h', text: '这一档挂什么' }));
        body.appendChild(el('div', { class: 'g8-kv' }, [
          el('span', { text: '装饰件' }), el('b', { text: String(f.decor.length) }),
          el('span', { text: 'DrawCall 增量' }), el('b', { text: String(ctx.festCount && ctx.getFestRoot()?.userData.dc || 0) }),
          el('span', { text: '区间' }), el('b', { text: `${f.from} ~ ${f.to}` }),
        ]));
        body.appendChild(el('div', { class: 'g8-note', text: f.note }));
      }
      body.appendChild(el('div', { class: 'g8-h', text: '装饰强度' }));
      const k = el('input', { type: 'range', min: 0, max: 100, step: 5, value: String(S.decorK * 100) });
      k.addEventListener('input', () => {
        S.decorK = Number(k.value) / 100;
        const fr = ctx.getFestRoot();
        if (fr) { fr.visible = S.decorK > 0.04; fr.scale.setScalar(0.82 + 0.18 * S.decorK); }
        ctx.draw();
      });
      body.appendChild(k);
      body.appendChild(el('div', { class: 'g8-note', text: scene.festivals.note }));
    }

    if (P.id === 'camera') {
      for (const k of ctx.cameraKinds) {
        const list = [];
        if (k.id === 'overview') list.push({ id: 'iso', name: ctx.isoCam.name });
        for (const c of ctx.cameras) if (c.kind === k.id) list.push(c);
        if (!list.length) continue;
        body.appendChild(el('div', { class: 'g8-h', text: `${k.label}　${k.note}` }));
        const wrap = el('div', { class: 'g8-seg' });
        for (const c of list) {
          wrap.appendChild(el('button', {
            class: 'g8-btn' + (c.id === ctx.camId ? ' on' : ''), text: c.name, title: c.note || c.name,
            onclick: () => { if (ctx.setCam(c.id)) { render(); showTime(ctx.minute); } },
          }));
        }
        body.appendChild(wrap);
      }
      body.appendChild(el('div', { class: 'g8-h', text: '视场角' }));
      const fv = el('input', { type: 'range', min: 30, max: 90, step: 1, value: String(Math.round(cam.fov)) });
      const lab = el('span', { class: 'g8-note', text: Math.round(cam.fov) + '°' });
      fv.addEventListener('input', () => {
        cam.fov = Number(fv.value); cam.updateProjectionMatrix(); lab.textContent = fv.value + '°'; ctx.draw();
      });
      body.appendChild(fv); body.appendChild(lab);
      body.appendChild(el('div', { class: 'g8-h', text: 'Cinematic' }));
      body.appendChild(el('button', { class: 'g8-btn', text: '播放（C）', onclick: () => toggleCine() }));
      body.appendChild(el('div', { class: 'g8-note', text: CF.note || '' }));
    }

    if (P.id === 'debug') {
      const st = ctx.stats() || {};
      const b = scene.budget || {};
      const kv = el('div', { class: 'g8-kv' });
      const rows = [
        ['DrawCall', st.calls, b.drawCalls],
        ['三角面', st.tris, b.triangles],
        ['FPS', st.fps ?? '-', b.fps?.desktop],
        ['几何体', st.geometries, null],
        ['在园', `${(scene.classes.reduce((a, c) => a + c.seats, 0)) + scene.people.staffCount} 人`, b.onScreenCharacters],
      ];
      for (const [k, v, lim] of rows) {
        kv.appendChild(el('span', { text: k }));
        kv.appendChild(el('b', { text: `${v ?? '-'}${lim ? ' / ' + lim : ''}` }));
      }
      body.appendChild(kv);
      body.appendChild(el('div', { class: 'g8-h', text: '当前状态' }));
      body.appendChild(el('div', { class: 'g8-note', html:
        `契约 v${scene.meta.version}　气候 ${S.season}/${S.weather}<br>机位 ${ctx.camId}　时刻 ${HH(ctx.minute)}　节庆 ${S.fest || '无'}<br>剖切 ${ctx.cut.mode}${ctx.cut.mode === 'storey' ? ' ' + ctx.cut.floor + 'F' : ''}` }));
      body.appendChild(el('div', { class: 'g8-note', text: UI.hint }));
    }
  }

  /* ── Cinematic ────────────────────────────────────────── */
  const capMain = cin.querySelector('.cap span');
  const capSub = cin.querySelector('.cap small');
  const idle = cin.querySelector('.idle');
  let cineRaf = 0;
  let cineLast = 0;

  function cineShot(i) {
    const order = CF.order || [];
    const id = order[((i % order.length) + order.length) % order.length];
    if (!id) return;
    S.cineIdx = i;
    ctx.setCam(id);
    const c = (id === 'iso' ? ctx.isoCam : ctx.cameras.find((x) => x.id === id));
    capMain.textContent = `${c?.name || id}`;
    const k = ctx.cameraKinds.find((x) => x.id === c?.kind);
    capSub.textContent = `${k?.label || ''}　${HH(ctx.minute)}`;
  }

  function toggleCine(on) {
    S.cine = on == null ? !S.cine : on;
    cin.classList.toggle('on', S.cine);
    if (S.cine) {
      document.getElementById('g8ui').classList.add('dim');
      cineLast = performance.now();
      S.cineT = 0;
      cineShot(0);
      startCine();
    } else {
      document.getElementById('g8ui').classList.remove('dim');
      if (cineRaf) cancelAnimationFrame(cineRaf);
      cineRaf = 0;
      showTime(ctx.minute);
    }
  }

  /** 电影机位的 rAF 链：同样要能被可见性单独重启 */
  function startCine() {
    if (!S.cine || cineRaf) return;
    cineLast = performance.now();
    const step = () => {
      if (!S.cine) return;
      const now = performance.now();
      const dt = (now - cineLast) / 1000;
      cineLast = now;
      S.cineT += dt;
      // 时间以 2.5 分/秒推进；与机位切换同源，不会一个走一个停
      const m = ctx.minute + dt * (CF.minutesPerSecond || 2.5);
      const hi = toMin(scene.flow.clock.close), lo = toMin(scene.flow.clock.open);
      ctx.setTime(m > hi ? lo : m, { noDraw: true });
      if (S.cineT >= (CF.shotSeconds || 9)) { S.cineT = 0; cineShot(S.cineIdx + 1); }
      else capSub.textContent = `${ctx.cameraKinds.find((x) => x.id === (ctx.camId === 'iso' ? 'overview' : ctx.cameras.find((c) => c.id === ctx.camId)?.kind))?.label || ''}　${HH(ctx.minute)}`;
      idle.textContent = `${S.cineIdx + 1}/${(CF.order || []).length}　${(CF.shotSeconds || 9) - S.cineT | 0}s`;
      ctx.draw();
      cineRaf = requestAnimationFrame(step);
    };
    cineRaf = requestAnimationFrame(step);
  }

  /* 页面不可见：播放与电影机位一律停（rAF 隐藏时会被节流，但不会真停） */
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      stopPlay();
      if (cineRaf) { cancelAnimationFrame(cineRaf); cineRaf = 0; }
    } else {
      startPlay();
      startCine();
    }
  });

  /* ── 键盘 ─────────────────────────────────────────────── */
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT') return;
    const order = ctx.cameras.map((c) => c.id).concat(['iso']);
    const i = order.indexOf(ctx.camId);
    if (e.key === 'ArrowRight') { ctx.setCam(order[(i + 1) % order.length]); render(); showTime(ctx.minute); }
    else if (e.key === 'ArrowLeft') { ctx.setCam(order[(i - 1 + order.length) % order.length]); render(); showTime(ctx.minute); }
    else if (e.key === ' ') { e.preventDefault(); togglePlay(); }
    else if (e.key === 'c' || e.key === 'C') toggleCine();
    else if (/^[1-6]$/.test(e.key)) { S.tab = UI.panels[Number(e.key) - 1].id; render(); }
    else if (e.key === 'Escape' && S.cine) toggleCine(false);
  });

  render();
  showTime(ctx.minute);

  /* v8.10 曾在这里默认起播（「进去就看见一天在走」）。
     返工第 1/2 项把它撤了：带 ?t= 打开时页面会自己把 22:00 折回 05:30，
     审核看到的就是「明明要 22:00 的夜图，打开却是 05:35 的黎明」。
     现在**只有用户点播放（或按空格）才起 rAF**；想恢复旧行为用 ?play=1。 */
  const autoplay = new URLSearchParams(location.search).get('play') === '1';
  S.playing = autoplay;
  if (playBtn) playBtn.textContent = S.playing ? '❚❚' : '▶';
  if (S.playing) startPlay();

  return {
    root, cin,
    get state() { return S; },
    toggleCine,
    render,
    showTime,
  };
}
