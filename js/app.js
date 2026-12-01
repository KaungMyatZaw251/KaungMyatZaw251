// App shell: header, tab bar and view routing.

import { h, clear } from './util.js';
import { icon, LOGO_SVG } from './icons.js';
import { getSettings, saveSettings } from './db.js';
import { renderHome } from './views/home.js';
import { renderAudio } from './views/audio.js';
import { renderExports } from './views/exports.js';
import { renderEngine } from './views/engine.js';
import { renderHelp } from './views/help.js';

const TABS = [
  { id: 'home', label: 'ဗီဒီယို', icon: 'film', render: renderHome },
  { id: 'audio', label: 'အသံ', icon: 'wave', render: renderAudio },
  { id: 'exports', label: 'ထုတ်ပြီး', icon: 'upload', render: renderExports },
  { id: 'engine', label: 'အင်ဂျင်', icon: 'chip', render: renderEngine },
  { id: 'help', label: 'အကူအညီ', icon: 'help', render: renderHelp },
];

let current = 'home';
let cleanup = null;

export function go(id) {
  current = id;
  cleanup?.();
  cleanup = null;
  const view = document.getElementById('view');
  clear(view);
  const tab = TABS.find((t) => t.id === id);
  cleanup = tab.render(view) || null;
  renderTabs();
  updatePill();
  window.scrollTo(0, 0);
}

export function refresh() {
  go(current);
}

function renderTabs() {
  clear(document.getElementById('tabbar'), TABS.map((t) =>
    h('button', { class: 'tab' + (t.id === current ? ' active' : ''), onclick: () => go(t.id) }, icon(t.icon, 24), t.label)));
}

export function updatePill() {
  const s = getSettings();
  const pill = document.getElementById('enginePill');
  const masked = (k) => (k ? k.slice(0, 4) + '*' + k.slice(-2) : '');
  pill.textContent = masked(s.claudeKey) || '';
}

function applyTheme() {
  const { theme } = getSettings();
  document.documentElement.dataset.theme = theme;
  const btn = document.getElementById('themeBtn');
  clear(btn, icon(theme === 'dark' ? 'sun' : 'moon', 22));
  document.querySelector('meta[name=theme-color]').content = theme === 'dark' ? '#111114' : '#f5f4f2';
}

function init() {
  document.getElementById('brandMark').innerHTML = LOGO_SVG;
  applyTheme();
  document.getElementById('themeBtn').onclick = () => {
    saveSettings({ theme: getSettings().theme === 'dark' ? 'light' : 'dark' });
    applyTheme();
  };
  const pb = document.getElementById('profileBtn');
  pb.append(icon('user', 22));
  pb.onclick = () => go('engine');
  go('home');
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
}

init();
