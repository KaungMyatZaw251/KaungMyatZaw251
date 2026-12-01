// တည်းဖြတ်ခန်း: live preview, auto-synced timeline, style controls and export.

import { h, clear, fmtTime, toast, uid, once, pickFile, clamp } from '../util.js';
import { icon, logoImage, LOGO_SVG } from '../icons.js';
import { db } from '../db.js';
import { buildPlan, Player, outputSize, startExport, FILTERS, segAt } from '../engine.js';
import { dialog, overlay, seg, row, confirmBox } from './ui.js';
import { saveProject } from './project.js';

const PPS = 28; // timeline pixels per output second
const COLORS = ['#ffffff', '#ffd84d', '#ff9a3c', '#6ee07a', '#4dc3ff', '#ff7ab8', '#111111'];

export async function openEditor(video, project, onClose) {
  const root = h('div', { class: 'editor' });
  document.getElementById('layer').append(root);

  // ---------- media ----------
  const vid = document.createElement('video');
  vid.playsInline = true;
  vid.preload = 'auto';
  vid.src = URL.createObjectURL(video.blob);
  const audioUrls = new Map();
  for (const l of project.lines) {
    if (!l.audioId) continue;
    const rec = await db.get('audios', l.audioId);
    if (rec) audioUrls.set(l.audioId, URL.createObjectURL(rec.blob));
    else { l.audioId = null; l.audioDur = 0; }
  }
  let logoImg = makeLogo();
  function makeLogo() {
    const lg = project.style.logo;
    if (lg.src === 'custom' && lg.custom) { const i = new Image(); i.src = lg.custom; return i; }
    return logoImage();
  }
  try { await document.fonts.load('600 40px "Noto Sans Myanmar"', 'ကခဂ'); } catch { /* offline */ }
  await once(vid, 'loadeddata').catch(() => {});

  const canvas = h('canvas');
  let plan = buildPlan(project, video.duration);
  const player = new Player({ video: vid, canvas, project, plan, audioUrls, logoImg, onTime, onEnd: () => setPlayIcon() });

  const sizeCanvas = () => {
    const [w, hh] = outputSize(project.style.video.aspect, video.width, video.height);
    canvas.width = w;
    canvas.height = hh;
  };
  sizeCanvas();

  // ---------- layout ----------
  const timeEl = h('span', { class: 'time' });
  const durEl = h('span', { class: 'dur' });
  const playBtn = h('button', { class: 'play', onclick: togglePlay });
  const statsEl = h('div', { class: 'stats' });
  const tl = h('div', { class: 'timeline' });
  const tlInner = h('div', { class: 'tl-inner' });
  const playhead = h('div', { class: 'playhead' });
  tl.append(tlInner);
  const listEl = h('div', { class: 'ed-list' });
  const ccBtn = h('button', { class: 'icon-btn', onclick: () => { project.style.subtitle.show = !project.style.subtitle.show; styleChanged(); topState(); } }, icon('cc', 22));
  const muteBtn = h('button', { class: 'icon-btn', onclick: () => { project.style.audio.muteOriginal = !project.style.audio.muteOriginal; styleChanged(); topState(); } });
  const stage = h('div', { class: 'stage' }, canvas,
    h('button', { class: 'fs', onclick: () => (stage.requestFullscreen || stage.webkitRequestFullscreen)?.call(stage) }, icon('focus', 26)));

  root.append(
    h('div', { class: 'ed-top' },
      h('button', { class: 'icon-btn', onclick: closeEditor }, icon('back', 22)),
      h('div', { class: 'name' }, project.title || video.name),
      ccBtn, muteBtn,
      h('button', { class: 'icon-btn', onclick: () => openStyle('video') }, icon('square', 22)),
      h('button', { class: 'icon-btn', onclick: () => openStyle('subtitle') }, icon('gear', 22)),
      h('button', { class: 'icon-btn export', onclick: doExport }, icon('upload', 22))),
    stage,
    h('div', { class: 'transport' }, playBtn, timeEl, durEl),
    statsEl, h('div', { style: { position: 'relative' } }, tl, playhead),
    listEl,
  );

  function topState() {
    ccBtn.classList.toggle('on', project.style.subtitle.show);
    clear(muteBtn, icon(project.style.audio.muteOriginal ? 'musicoff' : 'music', 22));
    muteBtn.classList.toggle('on', !project.style.audio.muteOriginal);
  }

  function setPlayIcon() {
    clear(playBtn, icon(player.playing ? 'pause' : 'play', 26));
  }

  async function togglePlay() {
    if (player.playing) player.pause();
    else await player.play();
    setPlayIcon();
  }

  // ---------- timeline ----------
  let progScroll = false;
  function renderTimeline() {
    const pad = tl.clientWidth / 2 || 200;
    const width = plan.total * PPS;
    playhead.style.left = pad + 'px';
    const ruler = h('div', { class: 'tl-ruler' });
    for (let t = 0; t <= plan.total; t += 5) ruler.append(h('span', { style: { left: pad + t * PPS + 'px' } }, fmtTime(t)));
    const rates = h('div', { class: 'tl-rates', style: { left: pad + 'px', width: width + 'px' } });
    const blocks = h('div', { class: 'tl-blocks', style: { left: pad + 'px', width: width + 'px' } });
    plan.segs.forEach((s, i) => {
      const left = s.outStart * PPS;
      const w = Math.max(3, s.outDur * PPS - 4);
      if (Math.abs(s.videoRate - 1) > 0.02) rates.append(h('div', { class: 'tl-rate', style: { left: left + 'px', width: w + 'px' } }, s.videoRate.toFixed(1) + '×'));
      blocks.append(h('div', {
        class: 'tl-block' + (s.type === 'gap' ? ' gap' : ''), 'data-i': i,
        style: { left: left + 'px', width: w + 'px' },
        onclick: () => player.seek(s.outStart + 0.01),
      }, s.type === 'line' ? String(s.idx + 1) : ''));
    });
    tlInner.style.width = width + pad * 2 + 'px';
    clear(tlInner, ruler, rates, blocks);
  }
  tl.addEventListener('scroll', () => {
    if (progScroll) { progScroll = false; return; }
    if (player.playing) return;
    clearTimeout(tl._t);
    tl._t = setTimeout(() => player.seek(tl.scrollLeft / PPS), 60);
  });

  let lastSeg = -1;
  function onTime(t) {
    timeEl.textContent = `${fmtTime(t)} / ${fmtTime(plan.total)}`;
    const target = t * PPS;
    if (Math.abs(tl.scrollLeft - target) > 1) { progScroll = true; tl.scrollLeft = target; }
    const si = segAt(plan, t);
    if (si !== lastSeg) {
      lastSeg = si;
      tlInner.querySelectorAll('.tl-block.sel').forEach((b) => b.classList.remove('sel'));
      tlInner.querySelector(`.tl-block[data-i="${si}"]`)?.classList.add('sel');
      const s = plan.segs[si];
      listEl.querySelectorAll('.eline.cur').forEach((e) => e.classList.remove('cur'));
      if (s?.type === 'line') {
        const el = listEl.querySelector(`.eline[data-i="${s.idx}"]`);
        el?.classList.add('cur');
        if (player.playing) el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    }
  }

  // ---------- stats + line list ----------
  function renderStats() {
    const st = plan.stats;
    durEl.textContent = `${fmtTime(video.duration)} → ${fmtTime(plan.total)}`;
    clear(statsEl,
      h('span', { class: 'chip' }, icon('scissors', 16), `${st.cuts} နေရာ ဖြတ်`),
      h('span', { class: 'chip' }, `စာကြောင်း ${st.lines} ကြောင်း`),
      h('span', { class: 'chip' }, icon('gauge', 16), `${st.voiceFast} ကြောင်း အသံမြန်`),
      h('span', { class: 'chip' }, `${st.slowed} နေရာ ဗီဒီယိုနှေး`),
      st.voiced < st.lines ? h('span', { class: 'chip accent' }, `အသံမရှိ ${st.lines - st.voiced}`) : null);
  }

  function renderList() {
    const segByLine = new Map(plan.segs.filter((s) => s.type === 'line').map((s) => [s.idx, s]));
    clear(listEl,
      h('div', { class: 'ed-hint' }, icon('scissors', 20), 'ခွဲရန်၊ အမြန်နှုန်းနှင့် အသံ ပြင်ရန် သို့မဟုတ် ဖယ်ရှားရန် အချိန်မျဉ်းပေါ်က ကလစ်ကို နှိပ်ပါ။'),
      project.lines.map((l, i) => {
        const s = segByLine.get(i);
        return h('div', { class: 'eline', 'data-i': i },
          h('span', { class: 'n' }, String(i + 1)),
          h('div', { style: { flex: 1, minWidth: 0 }, onclick: () => s && player.seek(s.outStart + 0.01) },
            h('div', { class: 'txt' }, l.text),
            h('div', { class: 'm' },
              h('span', {}, fmtTime(s?.outStart || 0)),
              s && s.voiceRate > 1.005 ? h('span', { class: 'accent' }, icon('gauge', 15), `အသံ ${s.voiceRate.toFixed(2)}×`) : null,
              s && Math.abs(s.videoRate - 1) > 0.02 ? h('span', { class: 'accent' }, icon('film', 15), `ပုံ ${s.videoRate.toFixed(1)}×`) : null,
              !l.audioId ? h('span', { class: 'accent' }, 'အသံမရှိ') : null)),
          h('button', { class: 'icon-btn', onclick: () => editLine(i) }, icon('scissors', 20)));
      }));
  }

  function rebuild() {
    plan = buildPlan(project, video.duration);
    player.setPlan(plan);
    lastSeg = -1;
    renderStats();
    renderTimeline();
    renderList();
    player.seek(player.outTime);
  }

  let saveTimer;
  function styleChanged(structural = false) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => saveProject(project), 400);
    if (structural) { sizeCanvas(); rebuild(); } else if (!player.playing) player.draw();
  }

  // ---------- line editing ----------
  function editLine(i) {
    const l = project.lines[i];
    const ta = h('textarea', { class: 'field', rows: 3 });
    ta.value = l.text;
    const num = (v) => { const e = h('input', { class: 'field', type: 'number', step: '0.1', min: 0, max: video.duration.toFixed(1) }); e.value = v.toFixed(1); return e; };
    const st = num(l.start);
    const en = num(l.end);
    const apply = async () => {
      const text = ta.value.trim();
      if (text !== l.text && l.audioId) {
        await db.del('audios', l.audioId);
        audioUrls.delete(l.audioId);
        l.audioId = null; l.audioDur = 0;
        toast('စာသားပြောင်းလို့ အသံကို ပြန်ထုတ်ရပါမယ်');
      }
      l.text = text;
      l.start = clamp(Number(st.value) || 0, 0, video.duration);
      l.end = clamp(Number(en.value) || 0, l.start + 0.2, video.duration);
      await saveProject(project);
      rebuild();
    };
    const close = dialog({
      title: `စာကြောင်း ${i + 1}`,
      body: h('div', { class: 'form' }, ta,
        h('label', { class: 'lbl' }, 'မူရင်းဗီဒီယိုထဲက အချိန် (စက္ကန့်)'),
        h('div', { style: { display: 'flex', gap: '10px', alignItems: 'center' } }, st, h('span', { class: 'muted' }, '→'), en),
        h('button', { class: 'btn btn-primary', onclick: async () => { await apply(); close(); } }, icon('check', 20), 'သိမ်းမည်'),
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn btn-ghost btn-sm', onclick: async () => {
            const mid = (l.start + l.end) / 2;
            const nl = { id: uid(), start: mid, end: l.end, text: '' };
            l.end = mid;
            project.lines.splice(i + 1, 0, nl);
            await saveProject(project);
            close(); rebuild(); editLine(i + 1);
          } }, icon('split', 18), 'ခွဲမည်'),
          h('button', { class: 'btn btn-ghost btn-sm', style: { color: 'var(--danger)' }, onclick: async () => {
            if (!(await confirmBox('ဒီစာကြောင်းကို ဖယ်ရှားမလား?'))) return;
            if (l.audioId) await db.del('audios', l.audioId);
            project.lines.splice(i, 1);
            await saveProject(project);
            close(); rebuild();
          } }, icon('trash', 18), 'ဖယ်ရှားမည်'))),
    });
  }

  // ---------- style sheet ----------
  let styleEl;
  function openStyle(tab) {
    styleEl?.remove();
    const S = project.style;
    const tabs = [
      ['subtitle', 'cc', 'စာတန်း'], ['title', 'text', 'ခေါင်းစဉ်'], ['logo', 'image', 'လိုဂို'],
      ['video', 'film', 'ဗီဒီယို'], ['border', 'frame', 'ဘောင်'], ['color', 'palette', 'အရောင်'],
    ];
    const content = h('div');
    const tabBar = h('div', { class: 'tabs' });
    styleEl = h('div', { class: 'style-sheet' },
      h('div', { class: 'style-tabs' }, tabBar, h('button', { class: 'icon-btn x', onclick: () => { styleEl.remove(); styleEl = null; } }, icon('close', 20))),
      content);
    root.append(styleEl);

    const onOff = (obj, key, structural) => seg([[false, 'ပိတ်'], [true, 'ဖွင့်']], obj[key], (v) => { obj[key] = v; styleChanged(structural); topState(); });
    const sizes = (obj, key = 'size') => seg([['s', 'သေး'], ['m', 'လတ်'], ['l', 'ကြီး']], obj[key], (v) => { obj[key] = v; styleChanged(); });
    const bgs = (obj) => seg([['none', 'မရှိ'], ['semi', 'ဖျော့'], ['solid', 'ပြည့်']], obj.bg, (v) => { obj.bg = v; styleChanged(); });
    const swatches = (obj, key) => {
      const wrap = h('div', { class: 'swatches' });
      const render = () => {
        const custom = h('input', { type: 'color', value: obj[key] });
        custom.oninput = () => { obj[key] = custom.value; styleChanged(); };
        custom.onchange = render;
        clear(wrap, COLORS.map((c) => h('button', {
          class: 'swatch' + (obj[key].toLowerCase() === c ? ' on' : ''), style: { background: c },
          onclick: () => { obj[key] = c; styleChanged(); render(); },
        })), h('span', { class: 'swatch rainbow' + (COLORS.includes(obj[key].toLowerCase()) ? '' : ' on') }, custom));
      };
      render();
      return wrap;
    };
    const corners = (obj, key) => seg(['tl', 'tr', 'bl', 'br'].map((c) => [c,
      h('span', { class: 'corner-btn' }, h('i', { style: { [c[0] === 't' ? 'top' : 'bottom']: '4px', [c[1] === 'l' ? 'left' : 'right']: '4px' } }))]),
    obj[key], (v) => { obj[key] = v; styleChanged(); });

    const panels = {
      subtitle: () => [
        row('ပြရန်', onOff(S.subtitle, 'show')),
        row('အရွယ်', sizes(S.subtitle)),
        row('နောက်ခံ', bgs(S.subtitle)),
        row('အရောင်', swatches(S.subtitle, 'color')),
        row('အနားကွပ်', onOff(S.subtitle, 'outline')),
        row('နေရာ', seg([['top', 'အပေါ်'], ['middle', 'အလယ်'], ['bottom', 'အောက်']], S.subtitle.pos, (v) => { S.subtitle.pos = v; S.subtitle.y = null; styleChanged(); })),
        h('p', { class: 'desc' }, 'စာတန်းကို ပုံပေါ်တွင် အပေါ်အောက် ဖိဆွဲ၍ နေရာရွှေ့နိုင်သည်။'),
      ],
      title: () => {
        const inp = h('input', { class: 'field', placeholder: 'ခေါင်းစဉ် ရေးပါ', value: S.title.text });
        inp.oninput = () => { S.title.text = inp.value; if (inp.value && !S.title.show) S.title.show = true; styleChanged(); };
        return [row('ပြရန်', onOff(S.title, 'show')), inp,
          row('အရွယ်', sizes(S.title)), row('နောက်ခံ', bgs(S.title)), row('အရောင်', swatches(S.title, 'color')),
          row('အနားကွပ်', onOff(S.title, 'outline')), row('နေရာ', corners(S.title, 'corner'))];
      },
      logo: () => {
        const appLogo = h('button', { class: 'pill-select' + (S.logo.src === 'app' ? ' on' : ''), html: `<span style="width:30px;height:30px;display:block;border-radius:8px;overflow:hidden">${LOGO_SVG}</span><span>Recap</span>` });
        appLogo.onclick = () => { S.logo.src = 'app'; logoImg = makeLogo(); player.logoImg = logoImg; logoImg.onload = () => styleChanged(); openStyle('logo'); };
        const custom = h('button', { class: 'pill-select' }, S.logo.custom ? h('img', { src: S.logo.custom, style: { width: '30px', height: '30px', objectFit: 'contain', borderRadius: '8px' } }) : null,
          S.logo.custom ? '' : 'အစားထိုးရန်');
        custom.onclick = async () => {
          const [f] = await pickFile('image/*');
          if (f) {
            S.logo.custom = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(f); });
          }
          if (!S.logo.custom) return;
          S.logo.src = 'custom'; S.logo.show = true;
          logoImg = makeLogo(); player.logoImg = logoImg; logoImg.onload = () => styleChanged();
          openStyle('logo');
        };
        [appLogo, custom].forEach((b, idx) => { if ((idx === 0) === (S.logo.src === 'app')) b.style.outline = '2px solid var(--accent)'; });
        const op = h('input', { type: 'range', min: 10, max: 100, value: Math.round(S.logo.opacity * 100) });
        const opv = h('span', { style: { width: '50px', textAlign: 'right' } }, Math.round(S.logo.opacity * 100) + '%');
        op.oninput = () => { S.logo.opacity = op.value / 100; opv.textContent = op.value + '%'; styleChanged(); };
        return [row('ပြရန်', onOff(S.logo, 'show')), row('လိုဂို', h('div', { style: { display: 'flex', gap: '8px' } }, appLogo, custom)),
          row('အရွယ်', sizes(S.logo)), row('မြင်သာမှု', h('div', { style: { display: 'flex', gap: '14px', flex: 1, maxWidth: '70%', alignItems: 'center' } }, op, opv)),
          row('နေရာ', corners(S.logo, 'corner')),
          row('Watermark', onOff(S.logo, 'watermark')),
          h('p', { class: 'desc' }, 'ဗီဒီယိုပေါ်တွင် “Made with Recap Studio” ကို ထည့်ပေးပြီး ၁၀ စက္ကန့်တိုင်း နေရာပြောင်းသည်။')];
      },
      video: () => [
        h('div', { class: 'section-label', style: { marginTop: 0 } }, 'ရေးရှုး'),
        seg([['original', 'မူရင်း'], ['16:9', '16:9'], ['9:16', '9:16'], ['1:1', '1:1']], S.video.aspect, (v) => { S.video.aspect = v; styleChanged(true); }, 'full'),
        h('div', { class: 'section-label' }, 'အရွယ်အစား'),
        seg([0.9, 1.0, 1.1, 1.15, 1.2, 1.25].map((v) => [v, v + '×']), S.video.scale, (v) => { S.video.scale = v; styleChanged(); }, 'full'),
        row('မှန်ပြောင်း', onOff(S.video, 'mirror')),
        h('p', { class: 'desc' }, 'ဗီဒီယိုကို ဘယ်ညာ ပြောင်းပြန်လှန်ပြမည်။ လိုဂို၊ ခေါင်းစဉ်နှင့် စာတန်းများ မပြောင်းပါ။'),
        row('မလိုအပ်တာ ဖယ်ရှားရန်', onOff(S.video, 'cutGaps', true)),
        h('p', { class: 'desc' }, `အသံမရှိသည့် ${plan.stats.cuts} နေရာ ဖြတ်ပြီး · ${fmtTime(video.duration)} → ${fmtTime(plan.total)}`),
        row('မူရင်းအသံ', (() => {
          const r = h('input', { type: 'range', min: 0, max: 100, value: Math.round(S.audio.originalVolume * 100) });
          r.oninput = () => { S.audio.originalVolume = r.value / 100; S.audio.muteOriginal = r.value == 0; topState(); styleChanged(); };
          return h('div', { style: { display: 'flex', flex: 1, maxWidth: '65%' } }, r);
        })()),
        h('p', { class: 'desc' }, 'ပြောနေစဉ် မူရင်းအသံ အကျယ်။ စကားမပြောသည့်နေရာတွင် အပြည့်ဖွင့်မည်။'),
      ],
      border: () => [row('ပြရန်', onOff(S.border, 'show')),
        h('div', { class: 'section-label' }, 'အရွယ်'),
        seg([['s', 'သေး'], ['m', 'ပုံမှန်'], ['l', 'ကြီး']], S.border.size, (v) => { S.border.size = v; styleChanged(); }, 'full'),
        row('အရောင်', swatches(S.border, 'color'))],
      color: () => [h('div', { class: 'filters-row' }, Object.entries(FILTERS).map(([k, f]) =>
        h('button', { class: 'filt' + (S.color.filter === k ? ' on' : ''), onclick: () => { S.color.filter = k; styleChanged(); openStyle('color'); } },
          h('img', { src: video.thumb, style: { filter: f.css } }), f.name))),
      h('p', { class: 'desc' }, 'လိုဂို၊ ခေါင်းစဉ်နှင့် စာတန်းများကို မူရင်းအရောင်အတိုင်း ထားမည်။')],
    };

    clear(tabBar, tabs.map(([id, ic, label]) => h('button', { class: id === tab ? 'on' : '', onclick: () => openStyle(id) }, icon(ic, 20), id === tab ? label : null)));
    clear(content, panels[tab]());
  }

  // ---------- drag subtitle ----------
  canvas.addEventListener('pointerdown', (e) => {
    const lay = player.lastLayout;
    if (!lay?.subtitle) return;
    const r = canvas.getBoundingClientRect();
    const sy = canvas.height / r.height;
    const y = (e.clientY - r.top) * sy;
    const x = (e.clientX - r.left) * (canvas.width / r.width);
    const b = lay.subtitle;
    if (x < b.x || x > b.x + b.w || y < b.y - 20 || y > b.y + b.h + 20) return;
    canvas.setPointerCapture(e.pointerId);
    const move = (ev) => {
      project.style.subtitle.y = clamp(((ev.clientY - r.top) * sy) / canvas.height, 0.06, 0.94);
      styleChanged();
    };
    const up = () => { canvas.removeEventListener('pointermove', move); canvas.removeEventListener('pointerup', up); };
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
  });
  const origDraw = player.draw.bind(player);
  player.draw = () => (player.lastLayout = origDraw());

  // ---------- export ----------
  async function doExport() {
    if (!window.MediaRecorder || !canvas.captureStream) { toast('ဒီ browser မှာ export မရပါ။ Chrome / Safari အသစ် သုံးပါ။', 'err'); return; }
    styleEl?.remove();
    let wake;
    try { wake = await navigator.wakeLock?.request('screen'); } catch { /* optional */ }
    const bar = h('i');
    const pct = h('span', { class: 'pct' }, '0%');
    const stateIcon = h('span', { class: 'accent' }, h('span', { class: 'spinner', style: { borderTopColor: 'var(--accent)' } }));
    const stateTxt = h('span', {}, 'ထုတ်နေသည်…');
    const desc = h('p', { class: 'desc' }, 'ထုတ်နေစဉ် ဒီစာမျက်နှာကို မပိတ်ပါနဲ့။ ဗီဒီယိုအရှည်အတိုင်း အချိန်ယူပါတယ်။');
    const pauseBtn = h('button', { class: 'btn btn-ghost' }, 'ခဏရပ်ရန်');
    const cancelBtn = h('button', { class: 'link', style: { textDecoration: 'underline', marginTop: '16px', width: '100%' } }, 'ထုတ်နေတာကို ဖျက်ရန်');
    const box = h('div', { class: 'dialog export-box' },
      h('div', { class: 'hdr' }, stateIcon, stateTxt, pct),
      h('div', { class: 'progress' }, bar), desc,
      h('div', { class: 'btn-row', style: { marginTop: '16px' } }, pauseBtn), cancelBtn);
    const closeBox = overlay(box, { dismissable: false });

    const ctl = startExport(player, (f) => {
      const p = Math.min(100, Math.round(f * 100));
      bar.style.width = p + '%';
      pct.textContent = p + '%';
    });
    setPlayIcon();
    let paused = false;
    pauseBtn.onclick = () => {
      paused = !paused;
      if (paused) {
        ctl.pause();
        clear(stateIcon, icon('pause', 20)); stateTxt.textContent = 'ခဏရပ်ထားသည်';
        pauseBtn.className = 'btn btn-primary'; pauseBtn.textContent = 'ဆက်ထုတ်ရန်';
      } else {
        ctl.resume();
        clear(stateIcon, h('span', { class: 'spinner', style: { borderTopColor: 'var(--accent)' } })); stateTxt.textContent = 'ထုတ်နေသည်…';
        pauseBtn.className = 'btn btn-ghost'; pauseBtn.textContent = 'ခဏရပ်ရန်';
      }
    };
    cancelBtn.onclick = async () => { if (await confirmBox('ထုတ်နေတာကို ဖျက်မလား?')) ctl.cancel(); };

    try {
      const blob = await ctl.done;
      await player.seek(Math.min(plan.total * 0.1, 3));
      const thumb = canvas.toDataURL('image/jpeg', 0.6);
      const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
      await db.put('exports', {
        id: uid(), name: project.title || video.name, blob, ext, lang: project.lang,
        duration: plan.total, size: blob.size, created: Date.now(), thumb, done: false, videoId: video.id,
      });
      closeBox();
      dialog({
        title: 'ထုတ်ပြီးပါပြီ 🎉',
        sub: `${fmtTime(plan.total)} · ${(blob.size / 1048576).toFixed(0)} MB`,
        body: h('div', { class: 'btn-row' },
          h('button', { class: 'btn btn-ghost', onclick: () => document.querySelector('#layer .backdrop:last-child')?.remove() }, 'ဆက်ပြင်မည်'),
          h('button', { class: 'btn btn-primary', onclick: () => { document.querySelector('#layer .backdrop:last-child')?.remove(); closeEditor('exports'); } }, 'ကြည့်ရန်')),
      });
    } catch (e) {
      closeBox();
      if (e.message !== 'cancelled') { console.error(e); toast('Export မအောင်မြင်ပါ: ' + e.message, 'err'); }
    } finally {
      wake?.release?.();
      setPlayIcon();
    }
  }

  async function closeEditor(goTo) {
    player.destroy();
    clearTimeout(saveTimer);
    await saveProject(project);
    URL.revokeObjectURL(vid.src);
    audioUrls.forEach((u) => URL.revokeObjectURL(u));
    root.remove();
    styleEl?.remove();
    onClose?.();
    if (goTo === 'exports') (await import('../app.js')).go('exports');
  }

  topState();
  setPlayIcon();
  renderStats();
  requestAnimationFrame(() => { renderTimeline(); renderList(); player.seek(0); });
}
