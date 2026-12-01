// Shared overlay widgets: dialogs, bottom sheets, popup menus, pickers.

import { h } from '../util.js';
import { icon } from '../icons.js';
import { VOICES, voiceById } from '../tts.js';

const layer = () => document.getElementById('layer');

export function overlay(content, { bottom = false, onClose, dismissable = true } = {}) {
  const bd = h('div', { class: 'backdrop' + (bottom ? ' bottom' : '') }, content);
  const close = () => { bd.remove(); onClose?.(); };
  if (dismissable) bd.addEventListener('click', (e) => e.target === bd && close());
  layer().append(bd);
  return close;
}

export function dialog({ title, sub, body, onClose, dismissable = true }) {
  let close;
  const box = h('div', { class: 'dialog' },
    dismissable && h('button', { class: 'icon-btn x', onclick: () => close() }, icon('close', 20)),
    title && h('h3', {}, title),
    sub && h('div', { class: 'sub' }, sub),
    body);
  close = overlay(box, { onClose, dismissable });
  return close;
}

export function confirmBox(msg, okLabel = 'ဖျက်မည်') {
  return new Promise((resolve) => {
    let close;
    const done = (v) => { close(); resolve(v); };
    close = dialog({
      title: msg,
      body: h('div', { class: 'btn-row', style: { marginTop: '18px' } },
        h('button', { class: 'btn btn-ghost', onclick: () => done(false) }, 'မလုပ်တော့ပါ'),
        h('button', { class: 'btn btn-primary', onclick: () => done(true) }, okLabel)),
      onClose: () => resolve(false),
    });
  });
}

export function menu(anchor, items) {
  const r = anchor.getBoundingClientRect();
  const m = h('div', { class: 'menu' });
  const bd = h('div', { style: { position: 'fixed', inset: 0, zIndex: 59 } });
  const close = () => { bd.remove(); m.remove(); };
  bd.addEventListener('click', close);
  for (const it of items) {
    m.append(h('button', { class: it.on ? 'on' : '', onclick: () => { close(); it.action(); } }, it.icon, it.label));
  }
  document.body.append(bd, m);
  const mw = m.offsetWidth;
  const mh = m.offsetHeight;
  let top = r.bottom + 6;
  if (top + mh > innerHeight - 10) top = r.top - mh - 6;
  m.style.position = 'fixed';
  m.style.top = Math.max(10, top) + 'px';
  m.style.left = Math.max(10, Math.min(innerWidth - mw - 10, r.left)) + 'px';
  return close;
}

export const SPEEDS = [0.8, 0.9, 1.0, 1.1, 1.2, 1.3];

export function speedPicker(get, set) {
  const label = h('span', {}, `အမြန်နှုန်း ${get().toFixed(1)}×`);
  const btn = h('button', { class: 'pill-select' }, h('span', { class: 'dot' }, icon('gauge', 18)), label, icon('down', 18, 'muted'));
  btn.onclick = () => menu(btn, SPEEDS.map((s) => ({
    label: s.toFixed(1) + '×',
    on: Math.abs(s - get()) < 0.01,
    action: () => { set(s); label.textContent = `အမြန်နှုန်း ${s.toFixed(1)}×`; },
  })));
  return btn;
}

export function voiceDot(v, size = 34) {
  return h('span', {
    class: 'voice-dot',
    style: {
      width: size + 'px', height: size + 'px',
      background: `radial-gradient(circle at 35% 30%, hsl(${v.hue} 90% 85%), hsl(${v.hue} 70% 45%) 55%, hsl(${v.hue} 60% 20%))`,
    },
  });
}

export function voicePicker(get, set, lang) {
  const wrap = h('span');
  const render = () => {
    const v = voiceById(get());
    wrap.replaceChildren(voiceDot(v), h('span', {}, v.name), icon('down', 18, 'muted'));
  };
  const btn = h('button', { class: 'pill-select', style: { paddingLeft: '6px' } }, wrap);
  wrap.style.display = 'contents';
  btn.onclick = () => {
    const l = typeof lang === 'function' ? lang() : lang;
    const list = VOICES.filter((v) => !l || v.lang === l);
    menu(btn, (list.length ? list : VOICES).map((v) => ({
      icon: voiceDot(v, 24),
      label: `${v.name} · ${v.gender === 'F' ? 'အမျိုးသမီး' : 'အမျိုးသား'}`,
      on: v.id === get(),
      action: () => { set(v.id); render(); },
    })));
  };
  render();
  return btn;
}

export function seg(options, value, onChange, cls = '') {
  const el = h('div', { class: 'segc ' + cls });
  const render = (val) => {
    el.replaceChildren(...options.map(([v, label]) =>
      h('button', { class: v === val ? 'on' : '', onclick: () => { onChange(v); render(v); } }, label)));
  };
  render(value);
  return el;
}

export function row(label, control) {
  return h('div', { class: 'row' }, h('span', { class: 'lbl2' }, label), control);
}
