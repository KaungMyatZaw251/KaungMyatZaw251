// Project sheet: ဇာတ်ညွှန်း (script) · အသံများ (voices) · တည်းဖြတ် (edit).

import { h, add, clear, uid, fmtTime, toast, pickFile, LANGS, audioDuration } from '../util.js';
import { icon } from '../icons.js';
import { db, getSettings, saveSettings } from '../db.js';
import { overlay, menu, speedPicker, voicePicker, confirmBox, dialog } from './ui.js';
import { parseSubtitles, linesFromText, transcribe, sampleFrames } from '../media.js';
import { writeRecap, translateLines } from '../ai.js';
import { synthesize, speakPreview, MicRecorder, voicesFor } from '../tts.js';
import { openEditor } from './editor.js';

export function saveProject(p) {
  p.updated = Date.now();
  return db.put('projects', p);
}

export function openProject(video, project, onChange) {
  let tab = project.lines.length ? 'voices' : 'script';
  const body = h('div', { class: 'sheet-body' });
  const segBar = h('div', { class: 'seg' });
  const player = new Audio();

  const close = overlay(h('div', { class: 'sheet' },
    h('div', { class: 'grip' }),
    h('div', { class: 'sheet-head' },
      h('div', { class: 'thumb', style: { backgroundImage: `url(${video.thumb})` } }),
      h('div', { class: 'name' }, video.name),
      langButton(),
      h('button', { class: 'icon-btn', onclick: () => helpDialog() }, icon('help', 22)),
      h('button', { class: 'icon-btn', onclick: () => close() }, icon('close', 22))),
    segBar, body), { bottom: true, onClose: () => { player.pause(); onChange?.(); } });

  function langButton() {
    const lbl = h('span', {}, LANGS[project.lang]?.flag || '🇲🇲');
    const b = h('button', { class: 'lang-select' }, lbl, icon('down', 16, 'muted'));
    b.onclick = () => menu(b, ['my', 'en', 'th', 'ja'].map((code) => ({
      label: `${LANGS[code].flag}  ${LANGS[code].name}`,
      on: project.lang === code,
      action: async () => {
        project.lang = code;
        lbl.textContent = LANGS[code].flag;
        const s = getSettings();
        if (!voicesFor(code).some((v) => v.id === s.voice)) saveSettings({ voice: voicesFor(code)[0].id });
        await saveProject(project);
        render();
      },
    })));
    return b;
  }

  function render() {
    clear(segBar, [
      ['script', 'sparkle', 'ဇာတ်ညွှန်း'],
      ['voices', 'wave', 'အသံများ'],
      ['edit', 'scissors', 'တည်းဖြတ်'],
    ].map(([id, ic, label]) => h('button', { class: tab === id ? 'on' : '', onclick: () => { tab = id; render(); } }, icon(ic, 18), label)));
    clear(body);
    if (tab === 'script') scriptTab();
    else if (tab === 'voices') voicesTab();
    else editTab();
  }

  // ---------------------------------------------------------------- script

  function scriptTab() {
    const srcCount = project.source.length;
    const busy = h('div', { class: 'hidden', style: { margin: '14px 0' } });
    const setBusy = (msg, frac) => {
      busy.className = msg ? '' : 'hidden';
      if (msg) clear(busy, h('div', { class: 'note', style: { margin: '0 0 8px' } }, h('span', { class: 'spinner' }), msg),
        frac != null ? h('div', { class: 'progress' }, h('i', { style: { width: Math.round(frac * 100) + '%' } })) : null);
    };

    const run = async (label, fn) => {
      try { setBusy(label); await fn(); } catch (e) { console.error(e); toast(e.message || String(e), 'err'); } finally { setBusy(''); }
    };

    const importSrt = async () => {
      const [f] = await pickFile('.srt,.vtt,.txt');
      if (!f) return;
      const text = await f.text();
      const parsed = parseSubtitles(text);
      project.source = parsed.length ? parsed : linesFromText(text, video.duration);
      await saveProject(project);
      toast(`စာကြောင်း ${project.source.length} ကြောင်း ထည့်ပြီး`);
      render();
    };

    const doTranscribe = () => run('အသံမှ စာသားထုတ်နေသည်…', async () => {
      project.source = await transcribe(video.blob, (f) => setBusy('အသံမှ စာသားထုတ်နေသည်…', f));
      await saveProject(project);
      render();
    });

    const pasteText = () => {
      const ta = h('textarea', { class: 'field', rows: 8, placeholder: 'မူရင်းစာသား (သို့) ဇာတ်လမ်းအကျဉ်း ကူးထည့်ပါ…' });
      const c = dialog({
        title: 'စာသား ကူးထည့်ရန်',
        body: h('div', { class: 'form' }, ta,
          h('button', { class: 'btn btn-primary', onclick: async () => {
            if (!ta.value.trim()) return;
            const parsed = parseSubtitles(ta.value);
            project.source = parsed.length ? parsed : linesFromText(ta.value, video.duration);
            await saveProject(project);
            c();
            render();
          } }, 'သိမ်းမည်')),
      });
    };

    const notes = h('textarea', { class: 'field', rows: 2, placeholder: 'AI အတွက် မှတ်ချက် (ရုပ်ရှင်နာမည်၊ ဇာတ်ကောင်နာမည်များ…) — မထည့်လည်းရ' });
    const useFrames = h('input', { type: 'checkbox', checked: true });

    const generate = () => run(project.mode === 'recap' ? 'AI ဇာတ်ညွှန်း ရေးနေသည်…' : 'AI ဘာသာပြန်နေသည်…', async () => {
      if (project.lines.some((l) => l.audioId) && !(await confirmBox('ရှိပြီးသား စာကြောင်းနဲ့ အသံတွေကို အစားထိုးမလား?', 'အစားထိုးမည်'))) return;
      let result;
      const onProgress = (n) => setBusy(`AI ရေးနေသည်… ${n} chars`);
      if (project.mode === 'recap') {
        let frames = [];
        if (useFrames.checked) {
          frames = await sampleFrames(video.blob, Math.min(40, Math.max(12, Math.round(video.duration / 8))),
            (f) => setBusy('ဗီဒီယိုပုံများ ဖတ်နေသည်…', f));
        }
        if (!frames.length && !project.source.length) throw new Error('မူရင်းစာသား ထည့်ပါ (သို့) ပုံများကြည့်ခိုင်းပါ။');
        result = await writeRecap({ duration: video.duration, source: project.source, frames, lang: project.lang, notes: notes.value.trim(), onProgress });
      } else {
        if (!project.source.length) throw new Error('ဘာသာပြန်ရန် မူရင်းစာသား အရင်ထည့်ပါ။');
        result = await translateLines({ source: project.source, duration: video.duration, lang: project.lang, onProgress });
      }
      for (const l of project.lines) if (l.audioId) await db.del('audios', l.audioId);
      project.lines = result.lines.map((l) => ({ id: uid(), ...l }));
      if (result.title) project.title = result.title;
      await saveProject(project);
      toast(`စာကြောင်း ${project.lines.length} ကြောင်း ရပြီ`);
      render();
    });

    const useSourceAsLines = async () => {
      project.lines = project.source.map((s) => ({ id: uid(), ...s }));
      await saveProject(project);
      render();
    };

    add(body, 
      h('div', { class: 'section-label' }, '၁။ မူရင်းစာသား', srcCount ? ` · ${srcCount} ကြောင်း` : ''),
      h('div', { class: 'btn-row', style: { flexWrap: 'wrap', gap: '10px' } },
        h('button', { class: 'btn btn-ghost btn-sm', onclick: importSrt }, icon('file', 18), 'SRT / VTT'),
        h('button', { class: 'btn btn-ghost btn-sm', onclick: doTranscribe }, icon('mic', 18), 'အသံမှ စာသားထုတ်'),
        h('button', { class: 'btn btn-ghost btn-sm', onclick: pasteText }, icon('pencil', 18), 'ကူးထည့်')),
      srcCount ? h('details', { style: { marginTop: '10px' } },
        h('summary', { class: 'muted', style: { cursor: 'pointer', fontSize: '14px' } }, 'မူရင်းစာသား ကြည့်ရန်'),
        project.source.slice(0, 300).map((s) => h('div', { class: 'source-line' }, h('span', { class: 't' }, fmtTime(s.start)), h('span', {}, s.text)))) : null,

      h('div', { class: 'section-label' }, project.mode === 'recap' ? '၂။ AI ဇာတ်ညွှန်းရေးရန်' : '၂။ ဘာသာပြန်ရန်'),
      project.mode === 'recap' ? h('div', { class: 'form' }, notes,
        h('label', { class: 'note', style: { margin: '0 2px' } }, useFrames, 'ဗီဒီယိုပုံများကို AI ကြည့်ခိုင်းမည် (စာသားမရှိလည်း ရေးနိုင်)')) : null,
      h('div', { class: 'btn-row', style: { marginTop: '12px' } },
        h('button', { class: 'btn btn-primary', onclick: generate }, icon('sparkle', 20), project.mode === 'recap' ? 'AI ဇာတ်ညွှန်းရေးမည်' : 'AI ဘာသာပြန်မည်')),
      srcCount ? h('button', { class: 'link', style: { marginTop: '12px', fontSize: '14px' }, onclick: useSourceAsLines }, project.mode === 'translate' ? 'ဘာသာမပြန်ဘဲ မူရင်းစာသားကို တိုက်ရိုက်သုံးမည်' : 'AI မသုံးဘဲ ဒီစာသားကို ဇာတ်ညွှန်းအဖြစ် တိုက်ရိုက်သုံးမည်') : null,
      busy,

      h('div', { class: 'section-label', style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
        h('span', {}, `၃။ စာကြောင်းများ · ${project.lines.length}`),
        h('button', { class: 'chip accent', onclick: addLine }, icon('plus', 16), 'ထည့်ရန်')),
      linesEditor(),
    );
  }

  async function addLine() {
    const last = project.lines.at(-1);
    const start = last ? last.end : 0;
    project.lines.push({ id: uid(), start, end: Math.min(video.duration, start + 4), text: '' });
    await saveProject(project);
    render();
  }

  function linesEditor() {
    return h('div', {}, project.lines.map((l, i) => {
      const ta = h('textarea', { class: 'field', rows: 2, style: { minHeight: '64px' } });
      ta.value = l.text;
      ta.onchange = async () => {
        if (ta.value.trim() === l.text) return;
        l.text = ta.value.trim();
        if (l.audioId) { await db.del('audios', l.audioId); l.audioId = null; l.audioDur = 0; }
        await saveProject(project);
      };
      const time = (key) => {
        const inp = h('input', { class: 'field', type: 'number', step: '0.1', min: 0, max: video.duration.toFixed(1),
          style: { width: '92px', padding: '8px 10px', fontSize: '14px' } });
        inp.value = l[key].toFixed(1);
        inp.onchange = async () => { l[key] = Math.max(0, Math.min(video.duration, Number(inp.value) || 0)); await saveProject(project); };
        return inp;
      };
      return h('div', { style: { padding: '12px 0', borderBottom: '1px solid var(--line)' } },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' } },
          h('span', { class: 'chip accent' }, String(i + 1)), time('start'), h('span', { class: 'muted' }, '→'), time('end'),
          h('button', { class: 'icon-btn', style: { marginLeft: 'auto', width: '40px', height: '40px' }, onclick: async () => {
            if (l.audioId) await db.del('audios', l.audioId);
            project.lines.splice(i, 1);
            await saveProject(project);
            render();
          } }, icon('trash', 18))),
        ta);
    }));
  }

  // ---------------------------------------------------------------- voices

  let genAbort = false;
  function voicesTab() {
    const s = getSettings();
    const total = project.lines.length;
    if (!total) {
      add(body, h('div', { class: 'empty', style: { padding: '80px 20px' } },
        h('div', { class: 'bubble' }, icon('wave', 28)), 'စာကြောင်း မရှိသေးပါ။ ဇာတ်ညွှန်း tab မှာ အရင်ရေးပါ။',
        h('button', { class: 'btn btn-primary btn-sm', onclick: () => { tab = 'script'; render(); } }, 'ဇာတ်ညွှန်းသို့')));
      return;
    }
    const done = project.lines.filter((l) => l.audioId).length;
    const status = done === total
      ? h('span', { style: { display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 600 } }, icon('check', 20, 'badge-ok'), 'အားလုံး အသံရပြီ')
      : h('button', { class: 'btn btn-primary btn-sm', onclick: generateAll }, icon('wave', 18), `အသံထုတ်မည် (${total - done})`);

    const cards = project.lines.map((l, i) => {
      const st = h('span', { class: 'st ' + (l.audioId ? 'ok' : '') }, l.audioId ? icon('check', 16) : null);
      const card = h('button', { class: 'lcard', 'data-id': l.id },
        h('span', { class: 'n' }, String(i + 1)), st, h('p', {}, l.text));
      card.onclick = () => lineMenu(card, l, i);
      return card;
    });

    add(body, 
      h('div', { style: { display: 'flex', gap: '10px', flexWrap: 'wrap', marginTop: '4px' } },
        speedPicker(() => getSettings().speed, (v) => saveSettings({ speed: v })),
        voicePicker(() => getSettings().voice, (v) => saveSettings({ voice: v }), () => project.lang)),
      h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '20px 2px 14px', gap: '10px' } },
        h('span', { class: 'muted' }, `${done}/${total} စာကြောင်း`),
        h('span', { style: { display: 'flex', gap: '10px', alignItems: 'center' } },
          h('button', { class: 'icon-btn accent', onclick: () => { tab = 'script'; render(); } }, icon('pencil', 20)), status)),
      s.ttsEngine !== 'azure' ? h('div', { class: 'note', style: { marginTop: 0 } }, icon('info', 18),
        s.ttsEngine === 'record' ? 'မိုက်ဖြင့် အသံသွင်းမုဒ် — ကတ်တစ်ခုကို နှိပ်ပြီး အသံသွင်းပါ။' : 'Browser အသံသည် နားထောင်ရန်သာ ဖြစ်ပြီး export တွင် မပါပါ။') : null,
      h('div', { class: 'grid2' }, cards),
    );
  }

  async function setAudio(line, blob, dur) {
    if (line.audioId) await db.del('audios', line.audioId);
    const id = uid();
    await db.put('audios', { id, blob, dur });
    line.audioId = id;
    line.audioDur = dur;
    await saveProject(project);
  }

  function cardFor(line) {
    return body.querySelector(`[data-id="${line.id}"]`);
  }

  function markCard(line, state) {
    const st = cardFor(line)?.querySelector('.st');
    if (!st) return;
    st.className = 'st ' + state;
    clear(st, state === 'ok' ? icon('check', 16) : state === 'err' ? icon('close', 14) : null);
  }

  async function genOne(line) {
    const s = getSettings();
    markCard(line, 'busy');
    try {
      const { blob, dur } = await synthesize(line.text, { voice: s.voice, speed: s.speed });
      await setAudio(line, blob, dur);
      markCard(line, 'ok');
    } catch (e) {
      markCard(line, 'err');
      throw e;
    }
  }

  async function generateAll() {
    const s = getSettings();
    if (s.ttsEngine !== 'azure') { toast('Neural အသံ ထုတ်ရန် အင်ဂျင် tab တွင် Azure ကို ရွေးပါ။', 'err'); return; }
    const todo = project.lines.filter((l) => !l.audioId);
    genAbort = false;
    let failed = 0;
    let firstErr;
    const worker = async () => {
      while (todo.length && !genAbort) {
        const l = todo.shift();
        try { await genOne(l); } catch (e) { failed++; firstErr ||= e; if (/key|401|403/.test(e.message)) genAbort = true; }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    if (failed) toast((firstErr?.message || 'Error') + ` (${failed})`, 'err');
    if (tab === 'voices') render();
  }

  function lineMenu(card, line, i) {
    const s = getSettings();
    const items = [];
    if (line.audioId) items.push({ icon: icon('play', 18), label: 'နားထောင်ရန်', action: () => playLine(card, line) });
    items.push({ icon: icon('refresh', 18), label: 'Neural အသံ ထုတ်ရန်', action: () => genOne(line).then(render, (e) => toast(e.message, 'err')) });
    items.push({ icon: icon('mic', 18), label: 'မိုက်ဖြင့် အသံသွင်းရန်', action: () => recordLine(line, i) });
    items.push({ icon: icon('upload', 18), label: 'အသံဖိုင် ထည့်ရန်', action: async () => {
      const [f] = await pickFile('audio/*');
      if (!f) return;
      await setAudio(line, f, await audioDuration(f));
      render();
    } });
    items.push({ icon: icon('wave', 18), label: 'Browser အသံ (preview)', action: () => speakPreview(line.text, project.lang, s.speed) || toast('Browser TTS မရပါ', 'err') });
    menu(card, items);
  }

  async function playLine(card, line) {
    const rec = await db.get('audios', line.audioId);
    if (!rec) return;
    body.querySelectorAll('.lcard.playing').forEach((c) => c.classList.remove('playing'));
    card.classList.add('playing');
    player.src = URL.createObjectURL(rec.blob);
    player.onended = () => card.classList.remove('playing');
    player.play();
  }

  function recordLine(line, i) {
    const rec = new MicRecorder();
    const btn = h('button', { class: 'btn btn-primary' }, icon('mic', 20), 'စတင်အသံသွင်းမည်');
    let recording = false;
    const c = dialog({
      title: `စာကြောင်း ${i + 1}`,
      body: h('div', { class: 'form' },
        h('p', { style: { fontSize: '18px', lineHeight: 1.9, textAlign: 'center', margin: '6px 0 14px' } }, line.text), btn),
    });
    btn.onclick = async () => {
      try {
        if (!recording) {
          await rec.start();
          recording = true;
          clear(btn, icon('square', 20), 'ရပ်ပြီး သိမ်းမည်');
        } else {
          const { blob, dur } = await rec.stop();
          await setAudio(line, blob, dur);
          c();
          render();
        }
      } catch (e) {
        toast('မိုက်ဖွင့်မရပါ: ' + e.message, 'err');
      }
    };
  }

  // ---------------------------------------------------------------- edit

  function editTab() {
    const done = project.lines.filter((l) => l.audioId).length;
    add(body, h('div', { class: 'empty', style: { padding: '30vh 20px 0' } },
      h('button', { class: 'btn btn-primary', style: { padding: '0 40px', height: '60px', fontSize: '18px' },
        disabled: !project.lines.length,
        onclick: () => { close(); openEditor(video, project, () => onChange?.()); } }, icon('scissors', 22), 'တည်းဖြတ်ခန်း ဖွင့်ရန်'),
      project.lines.length
        ? h('span', { style: { display: 'flex', gap: '8px', alignItems: 'center' } },
          icon('check', 18, done === project.lines.length ? 'badge-ok' : ''),
          done === project.lines.length ? `အသံ ${done} ခုလုံး အသင့်ဖြစ်ပြီ` : `အသံ ${done}/${project.lines.length} ရပြီ — ကျန်တာတွေက စာတန်းသာ ပြပါမယ်`)
        : 'စာကြောင်း အရင်ရေးပါ'));
  }

  function helpDialog() {
    dialog({
      title: 'အသုံးပြုပုံ',
      body: h('div', { class: 'help' }, h('ol', {},
        h('li', {}, 'ဇာတ်ညွှန်း — SRT ထည့်၊ အသံမှ စာသားထုတ် သို့မဟုတ် AI ကို ပုံများကြည့်ခိုင်းပြီး ဇာတ်ညွှန်းရေးပါ။'),
        h('li', {}, 'အသံများ — အသံနဲ့ အမြန်နှုန်းရွေးပြီး “အသံထုတ်မည်” နှိပ်ပါ။ ကတ်ကိုနှိပ်ပြီး ပြန်ထုတ်/အသံသွင်းနိုင်ပါတယ်။'),
        h('li', {}, 'တည်းဖြတ် — စာတန်း၊ လိုဂို၊ ဘောင်၊ အရောင် ပြင်ပြီး ညာဘက်အပေါ်က ခလုတ်ဖြင့် ထုတ်ပါ။'))),
    });
  }

  render();
}
