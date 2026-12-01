// IndexedDB storage: every video, voice clip and export lives on the device.

const DB_NAME = 'recap-studio';
const DB_VERSION = 1;
const STORES = ['videos', 'projects', 'audios', 'exports', 'clips'];

let dbPromise;
function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export const db = {
  get: (store, id) => tx(store, 'readonly', (s) => s.get(id)),
  all: (store) => tx(store, 'readonly', (s) => s.getAll()),
  put: (store, obj) => tx(store, 'readwrite', (s) => s.put(obj)),
  del: (store, id) => tx(store, 'readwrite', (s) => s.delete(id)),
};

// ---------- settings (small, kept in localStorage) ----------

const DEFAULT_SETTINGS = {
  theme: 'dark',
  ttsEngine: 'azure', // azure | record | browser
  azureKey: '',
  azureRegion: 'southeastasia',
  claudeKey: '',
  claudeModel: 'claude-opus-5-5',
  openaiKey: '',
  voice: 'my-MM-NilarNeural',
  speed: 1.0,
};

export function getSettings() {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem('rs-settings') || '{}') };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(patch) {
  const s = { ...getSettings(), ...patch };
  try { localStorage.setItem('rs-settings', JSON.stringify(s)); } catch { /* private mode */ }
  return s;
}

// ---------- project defaults ----------

export function defaultStyle() {
  return {
    subtitle: { show: true, size: 'l', bg: 'solid', color: '#ffffff', outline: false, pos: 'bottom', y: null },
    title: { show: false, text: '', size: 'm', bg: 'semi', color: '#111111', outline: false, corner: 'tl' },
    logo: { show: true, src: 'app', custom: null, size: 's', opacity: 1, corner: 'tr', watermark: false },
    video: { aspect: '9:16', scale: 1.0, mirror: true, cutGaps: true },
    border: { show: true, size: 'm', color: '#ff9a3c' },
    color: { filter: 'none' },
    audio: { muteOriginal: true, originalVolume: 0.15 },
  };
}

export function newProject(video, mode) {
  return {
    id: video.id,
    mode, // recap | translate
    lang: 'my',
    source: [], // [{start,end,text}] transcript of the original video
    lines: [], // [{id,start,end,text,audioId,audioDur,voiceRate?}]
    style: defaultStyle(),
    updated: Date.now(),
  };
}
