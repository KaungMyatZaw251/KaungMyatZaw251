// Small DOM + formatting helpers shared by every view.

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'html') el.innerHTML = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function add(el, ...children) {
  append(el, children);
  return el;
}

export function clear(el, ...children) {
  el.replaceChildren();
  append(el, children);
  return el;
}

export function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export function fmtTime(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const s = Math.floor(sec % 60);
  const m = Math.floor(sec / 60) % 60;
  const hh = Math.floor(sec / 3600);
  const mm = hh ? String(m).padStart(2, '0') : String(m);
  return (hh ? hh + ':' : '') + mm + ':' + String(s).padStart(2, '0');
}

export function fmtSize(bytes) {
  if (!bytes) return '0 MB';
  if (bytes < 1024 * 1024) return Math.max(1, Math.round(bytes / 1024)) + ' KB';
  if (bytes < 1024 ** 3) return Math.round(bytes / 1024 / 1024) + ' MB';
  return (bytes / 1024 ** 3).toFixed(1) + ' GB';
}

export function fmtDate(ts) {
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
}

const MM_DIGITS = '၀၁၂၃၄၅၆၇၈၉';
export function mmNum(n) {
  return String(n).replace(/\d/g, (d) => MM_DIGITS[d]);
}

export function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export function once(target, event) {
  return new Promise((resolve, reject) => {
    const ok = () => { cleanup(); resolve(); };
    const bad = () => { cleanup(); reject(new Error(event + ' failed')); };
    const cleanup = () => {
      target.removeEventListener(event, ok);
      target.removeEventListener('error', bad);
    };
    target.addEventListener(event, ok, { once: true });
    target.addEventListener('error', bad, { once: true });
  });
}

let toastTimer;
export function toast(msg, kind = '') {
  let el = document.getElementById('toast');
  if (!el) {
    el = h('div', { id: 'toast' });
    document.body.append(el);
  }
  el.className = 'toast show ' + kind;
  el.textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.className = 'toast ' + kind), 3200);
}

export function blobUrl(blob) {
  return URL.createObjectURL(blob);
}

export function download(blob, name) {
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}

export function pickFile(accept, multiple = false) {
  return new Promise((resolve) => {
    const inp = h('input', { type: 'file', accept, multiple, style: { display: 'none' } });
    inp.addEventListener('change', () => { resolve([...inp.files]); inp.remove(); });
    document.body.append(inp);
    inp.click();
  });
}

export function audioDuration(blob) {
  return new Promise((resolve) => {
    const a = new Audio();
    a.preload = 'metadata';
    a.src = URL.createObjectURL(blob);
    a.onloadedmetadata = () => {
      if (a.duration === Infinity) {
        // MediaRecorder webm files report Infinity until fully scanned.
        a.currentTime = 1e7;
        a.ontimeupdate = () => { a.ontimeupdate = null; resolve(a.duration); URL.revokeObjectURL(a.src); };
      } else {
        resolve(a.duration);
        URL.revokeObjectURL(a.src);
      }
    };
    a.onerror = () => resolve(0);
  });
}

export const LANGS = {
  my: { flag: '🇲🇲', name: 'မြန်မာ', en: 'Burmese' },
  en: { flag: '🇬🇧', name: 'အင်္ဂလိပ်', en: 'English' },
  th: { flag: '🇹🇭', name: 'ထိုင်း', en: 'Thai' },
  ja: { flag: '🇯🇵', name: 'ဂျပန်', en: 'Japanese' },
  zh: { flag: '🇨🇳', name: 'တရုတ်', en: 'Chinese' },
  ko: { flag: '🇰🇷', name: 'ကိုရီးယား', en: 'Korean' },
};
