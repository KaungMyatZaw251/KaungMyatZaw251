// ထုတ်ပြီး tab: finished videos stored on the device.

import { h, add, clear, fmtTime, fmtSize, fmtDate, toast, download, LANGS } from '../util.js';
import { icon } from '../icons.js';
import { db } from '../db.js';
import { overlay, confirmBox } from './ui.js';
import { fairUse } from './home.js';

let filter = 'all';

export function renderExports(view) {
  const filters = h('div', { class: 'filters' });
  const usage = h('div', { class: 'muted', style: { margin: '14px 2px 4px', fontSize: '15px' } });
  const list = h('div', { class: 'list' });

  const refresh = async () => {
    const all = (await db.all('exports')).sort((a, b) => b.created - a.created);
    const langs = ['all', ...new Set(['my', 'en', 'th', 'ja', ...all.map((e) => e.lang)])];
    clear(filters, langs.map((l) => h('button', { class: filter === l ? 'on' : '', onclick: () => { filter = l; refresh(); } },
      l === 'all' ? 'အားလုံး' : LANGS[l]?.flag || l)));
    usage.textContent = 'ဖုန်းထဲတွင် သိမ်းထားသည် - ' + fmtSize(all.reduce((s, e) => s + (e.size || 0), 0));
    const items = all.filter((e) => filter === 'all' || e.lang === filter);
    if (!items.length) {
      clear(list, h('div', { class: 'empty' }, h('div', { class: 'bubble' }, icon('upload', 26)), 'ထုတ်ပြီးသား ဗီဒီယို မရှိသေးပါ။'));
      return;
    }
    clear(list, items.map((e) => {
      const fname = `${e.name}.${e.ext || 'mp4'}`;
      const share = async () => {
        const file = new File([e.blob], fname, { type: e.blob.type });
        if (navigator.canShare?.({ files: [file] })) {
          try { await navigator.share({ files: [file], title: e.name }); } catch { /* cancelled */ }
        } else download(e.blob, fname);
      };
      return h('div', { class: 'ecard' + (e.done ? ' done' : '') },
        h('div', { class: 'top' },
          h('div', { class: 'thumb', style: { backgroundImage: `url(${e.thumb})` }, onclick: () => play(e) }, h('span', { class: 'play-badge' }, icon('play', 20))),
          h('div', { class: 'body', style: { padding: '16px 14px 10px 18px', display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: '12px', minWidth: 0 } },
            h('div', { style: { fontSize: '18px', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, e.name),
            h('div', { class: 'muted', style: { display: 'flex', gap: '14px', fontSize: '15px', flexWrap: 'wrap' } },
              h('span', {}, LANGS[e.lang]?.flag || ''), h('span', {}, fmtTime(e.duration)), h('span', {}, fmtSize(e.size)), h('span', {}, fmtDate(e.created))))),
        h('div', { class: 'actions' },
          h('button', { class: 'btn btn-soft', onclick: fairUse }, icon('sparkle', 18), 'Recap အတွက် Fair Use'),
          h('button', { class: 'icon-btn ok', title: 'တင်ပြီး', onclick: async () => { e.done = !e.done; await db.put('exports', e); refresh(); } }, icon('check', 22)),
          h('button', { class: 'icon-btn', title: 'Share', onclick: share }, icon('share', 22)),
          h('button', { class: 'icon-btn', title: 'Delete', onclick: async () => {
            if (await confirmBox('ဒီဗီဒီယိုကို ဖျက်မလား?')) { await db.del('exports', e.id); refresh(); }
          } }, icon('trash', 22))));
    }));
  };

  add(view, filters, usage, list);
  refresh();
}

function play(e) {
  const url = URL.createObjectURL(e.blob);
  const v = h('video', { src: url, controls: true, autoplay: true, playsinline: true, style: { maxWidth: '100%', maxHeight: '80vh', borderRadius: '18px', background: '#000' } });
  const close = overlay(h('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '14px' } }, v,
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn btn-ghost btn-sm', onclick: () => download(e.blob, `${e.name}.${e.ext || 'mp4'}`) }, icon('download', 18), 'သိမ်းရန်'),
      h('button', { class: 'btn btn-ghost btn-sm', onclick: () => close() }, icon('close', 18), 'ပိတ်ရန်'))),
  { onClose: () => URL.revokeObjectURL(url) });
  v.onerror = () => toast('ဒီဖုန်းမှာ ဒီ format ကို မဖွင့်နိုင်ပါ — သိမ်းပြီး တခြား app ဖြင့်ဖွင့်ပါ', 'err');
}
