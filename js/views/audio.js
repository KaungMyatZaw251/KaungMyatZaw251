// အသံ tab: quick text-to-speech clips.

import { h, add, clear, uid, toast, download, fmtTime } from '../util.js';
import { icon } from '../icons.js';
import { db, getSettings, saveSettings } from '../db.js';
import { synthesize, speakPreview, voiceById } from '../tts.js';
import { speedPicker, voicePicker, voiceDot } from './ui.js';

export function renderAudio(view) {
  const list = h('div', { class: 'list', style: { paddingBottom: '120px' } });
  const player = new Audio();

  const refresh = async () => {
    const clips = (await db.all('clips')).sort((a, b) => b.created - a.created);
    if (!clips.length) {
      clear(list, h('div', { class: 'empty' }, h('div', { class: 'bubble' }, icon('wave', 28)), 'ထုတ်လုပ်ထားသော အသံများ ဒီနေရာတွင် ပေါ်လာမည်။'));
      return;
    }
    clear(list, clips.map((c) => h('div', { class: 'clip' },
      voiceDot(voiceById(c.voice), 34),
      h('p', {}, c.text, h('br'), h('span', { class: 'muted', style: { fontSize: '13px' } }, `${voiceById(c.voice).name} · ${fmtTime(c.dur)} · ${c.speed.toFixed(1)}×`)),
      h('button', { class: 'icon-btn accent', onclick: () => { player.src = URL.createObjectURL(c.blob); player.play(); } }, icon('play', 18)),
      h('button', { class: 'icon-btn', onclick: () => download(c.blob, `voice-${c.id}.mp3`) }, icon('download', 20)),
      h('button', { class: 'icon-btn', onclick: async () => { await db.del('clips', c.id); refresh(); } }, icon('trash', 20)))));
  };

  const ta = h('textarea', { rows: 1, placeholder: 'မြန်မာစာ ရိုက်ပါ…' });
  ta.oninput = () => { ta.style.height = 'auto'; ta.style.height = Math.min(160, ta.scrollHeight) + 'px'; };
  const go = h('button', { class: 'go' }, icon('wave', 26));
  go.onclick = async () => {
    const text = ta.value.trim();
    if (!text) return;
    const s = getSettings();
    if (s.ttsEngine === 'browser' || !s.azureKey) {
      if (!speakPreview(text, voiceById(s.voice).lang, s.speed)) toast('အသံထုတ်ရန် Azure key ထည့်ပါ', 'err');
      else if (!s.azureKey) toast('Browser အသံဖြင့် ဖွင့်ပြနေသည် — သိမ်းရန် Azure key ထည့်ပါ');
      return;
    }
    clear(go, h('span', { class: 'spinner' }));
    try {
      const { blob, dur } = await synthesize(text, { voice: s.voice, speed: s.speed });
      await db.put('clips', { id: uid(), text, blob, dur, voice: s.voice, speed: s.speed, created: Date.now() });
      ta.value = '';
      player.src = URL.createObjectURL(blob);
      player.play();
      refresh();
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      clear(go, icon('wave', 26));
    }
  };

  add(view, 
    h('div', { style: { marginTop: '8px' } }, speedPicker(() => getSettings().speed, (v) => saveSettings({ speed: v }))),
    list,
    h('div', { class: 'tts-bar' },
      h('div', { style: { marginBottom: '12px' } }, voicePicker(() => getSettings().voice, (v) => saveSettings({ voice: v }))),
      h('div', { class: 'inp' }, ta, go)),
  );
  refresh();
  return () => player.pause();
}
