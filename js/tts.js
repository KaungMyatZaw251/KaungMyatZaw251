// Voice generation. Neural voices come from Azure Speech (Burmese: Nilar / Thiha),
// with microphone recording and browser speech as no-key alternatives.

import { getSettings } from './db.js';
import { audioDuration } from './util.js';

export const VOICES = [
  { id: 'my-MM-NilarNeural', lang: 'my', name: 'နီလာ', gender: 'F', hue: 330 },
  { id: 'my-MM-ThihaNeural', lang: 'my', name: 'သီဟ', gender: 'M', hue: 210 },
  { id: 'en-US-AvaMultilingualNeural', lang: 'en', name: 'Ava', gender: 'F', hue: 280 },
  { id: 'en-US-AndrewMultilingualNeural', lang: 'en', name: 'Andrew', gender: 'M', hue: 190 },
  { id: 'th-TH-PremwadeeNeural', lang: 'th', name: 'Premwadee', gender: 'F', hue: 20 },
  { id: 'th-TH-NiwatNeural', lang: 'th', name: 'Niwat', gender: 'M', hue: 160 },
  { id: 'ja-JP-NanamiNeural', lang: 'ja', name: 'Nanami', gender: 'F', hue: 350 },
  { id: 'ja-JP-KeitaNeural', lang: 'ja', name: 'Keita', gender: 'M', hue: 230 },
];

export function voiceById(id) {
  return VOICES.find((v) => v.id === id) || VOICES[0];
}

export function voicesFor(lang) {
  const list = VOICES.filter((v) => v.lang === lang);
  return list.length ? list : VOICES;
}

function escapeXml(s) {
  return s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]);
}

/** Returns { blob, dur } for the given text. */
export async function synthesize(text, { voice, speed = 1 } = {}) {
  const s = getSettings();
  voice = voice || s.voice;
  if (!s.azureKey) throw new Error('Azure Speech key မထည့်ရသေးပါ။ အင်ဂျင် tab တွင် ထည့်ပါ၊ သို့မဟုတ် မိုက်ဖြင့် အသံသွင်းပါ။');
  const v = voiceById(voice);
  const pct = Math.round((speed - 1) * 100);
  const ssml =
    `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${v.id.slice(0, 5)}">` +
    `<voice name="${v.id}"><prosody rate="${pct >= 0 ? '+' : ''}${pct}%">${escapeXml(text)}</prosody></voice></speak>`;
  const res = await fetch(`https://${s.azureRegion}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: 'POST',
    headers: {
      'Ocp-Apim-Subscription-Key': s.azureKey,
      'Content-Type': 'application/ssml+xml',
      'X-Microsoft-OutputFormat': 'audio-24khz-96kbitrate-mono-mp3',
    },
    body: ssml,
  });
  if (!res.ok) throw new Error(`Azure TTS error ${res.status}`);
  const blob = await res.blob();
  return { blob, dur: await audioDuration(blob) };
}

/** Browser speech: preview only (the browser does not let us capture it into the export). */
export function speakPreview(text, lang = 'my', rate = 1) {
  if (!('speechSynthesis' in window)) return false;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = { my: 'my-MM', en: 'en-US', th: 'th-TH', ja: 'ja-JP' }[lang] || 'my-MM';
  u.rate = rate;
  speechSynthesis.speak(u);
  return true;
}

/** Microphone recorder. start() → stop() returns { blob, dur }. */
export class MicRecorder {
  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const type = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t));
    this.rec = new MediaRecorder(this.stream, type ? { mimeType: type } : undefined);
    this.chunks = [];
    this.rec.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    this.rec.start();
  }
  stop() {
    return new Promise((resolve) => {
      this.rec.onstop = async () => {
        this.stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(this.chunks, { type: this.rec.mimeType });
        resolve({ blob, dur: await audioDuration(blob) });
      };
      this.rec.stop();
    });
  }
}
