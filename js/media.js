// Media helpers: video metadata + thumbnails, frame sampling for AI,
// subtitle file parsing and optional Whisper transcription.

import { getSettings } from './db.js';
import { once } from './util.js';

export async function probeVideo(file) {
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  v.src = URL.createObjectURL(file);
  await once(v, 'loadedmetadata');
  const duration = v.duration;
  const width = v.videoWidth;
  const height = v.videoHeight;
  v.currentTime = Math.min(duration * 0.2, 5);
  await once(v, 'seeked');
  const thumb = grab(v, 320, 0.7);
  URL.revokeObjectURL(v.src);
  return { duration, width, height, thumb };
}

function grab(video, maxW, quality) {
  const scale = Math.min(1, maxW / video.videoWidth);
  const c = document.createElement('canvas');
  c.width = Math.round(video.videoWidth * scale);
  c.height = Math.round(video.videoHeight * scale);
  c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', quality);
}

/** Evenly sample frames so Claude can "watch" the video. */
export async function sampleFrames(blob, count = 32, onProgress) {
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  v.src = URL.createObjectURL(blob);
  await once(v, 'loadedmetadata');
  const frames = [];
  const step = v.duration / count;
  for (let i = 0; i < count; i++) {
    const t = Math.min(v.duration - 0.05, step * (i + 0.5));
    v.currentTime = t;
    await once(v, 'seeked');
    frames.push({ t, dataUrl: grab(v, 512, 0.6) });
    onProgress?.((i + 1) / count);
  }
  URL.revokeObjectURL(v.src);
  return frames;
}

// ---------- subtitles ----------

function toSec(ts) {
  const m = ts.trim().replace(',', '.').split(':').map(Number);
  return m.length === 3 ? m[0] * 3600 + m[1] * 60 + m[2] : m[0] * 60 + m[1];
}

export function parseSubtitles(text) {
  const out = [];
  const blocks = text.replace(/\r/g, '').split(/\n\s*\n/);
  for (const b of blocks) {
    const lines = b.split('\n').filter(Boolean);
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const [a, z] = lines[i].split('-->');
    const body = lines.slice(i + 1).join(' ').replace(/<[^>]+>/g, '').trim();
    if (body) out.push({ start: toSec(a), end: toSec(z.trim().split(' ')[0]), text: body });
  }
  return out;
}

/** Plain pasted text: one line per sentence, spread evenly across the video. */
export function linesFromText(text, duration) {
  const parts = text.split(/\n+|(?<=[။?!.])\s+/).map((s) => s.trim()).filter(Boolean);
  const step = duration / Math.max(1, parts.length);
  return parts.map((t, i) => ({ start: i * step, end: (i + 1) * step, text: t }));
}

// ---------- optional Whisper transcription ----------

async function extractWav(blob, onProgress) {
  const buf = await blob.arrayBuffer();
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const audio = await ctx.decodeAudioData(buf);
  ctx.close();
  onProgress?.(0.3);
  const rate = 16000;
  const off = new OfflineAudioContext(1, Math.ceil(audio.duration * rate), rate);
  const src = off.createBufferSource();
  src.buffer = audio;
  src.connect(off.destination);
  src.start();
  const mono = (await off.startRendering()).getChannelData(0);
  onProgress?.(0.5);
  return { samples: mono, rate };
}

function wavChunk(samples, rate, from, to) {
  const n = to - from;
  const view = new DataView(new ArrayBuffer(44 + n * 2));
  const w = (o, s) => [...s].forEach((c, i) => view.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); view.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true); w(36, 'data'); view.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, samples[from + i]));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([view], { type: 'audio/wav' });
}

export async function transcribe(blob, onProgress) {
  const { openaiKey } = getSettings();
  if (!openaiKey) throw new Error('စာသားထုတ်ရန် OpenAI key လိုပါတယ်။ (သို့မဟုတ် SRT ဖိုင် ထည့်ပါ / AI ကို ပုံများကြည့်ခိုင်းပါ)');
  const { samples, rate } = await extractWav(blob, onProgress);
  const chunkLen = rate * 600; // 10-minute pieces stay under the 25 MB upload limit
  const out = [];
  for (let from = 0; from < samples.length; from += chunkLen) {
    const to = Math.min(samples.length, from + chunkLen);
    const form = new FormData();
    form.append('file', wavChunk(samples, rate, from, to), 'audio.wav');
    form.append('model', 'whisper-1');
    form.append('response_format', 'verbose_json');
    const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${openaiKey}` },
      body: form,
    });
    if (!res.ok) throw new Error('Transcription error ' + res.status);
    const json = await res.json();
    const offset = from / rate;
    for (const s of json.segments || []) out.push({ start: s.start + offset, end: s.end + offset, text: s.text.trim() });
    onProgress?.(0.5 + (0.5 * to) / samples.length);
  }
  return out;
}
