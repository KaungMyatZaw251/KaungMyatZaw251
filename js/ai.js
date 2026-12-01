// Claude-powered script writing: recap narration and subtitle translation.
// Uses the official Anthropic TypeScript/JS SDK, loaded as an ES module in the browser.
// The API key is the user's own and never leaves their device except to api.anthropic.com.

import { getSettings } from './db.js';
import { LANGS, fmtTime } from './util.js';

let clientPromise;
let clientKey;

async function client() {
  const { claudeKey } = getSettings();
  if (!claudeKey) throw new Error('Claude API key မထည့်ရသေးပါ။ အင်ဂျင် tab တွင် ထည့်ပါ။');
  if (!clientPromise || clientKey !== claudeKey) {
    clientKey = claudeKey;
    clientPromise = import('https://cdn.jsdelivr.net/npm/@anthropic-ai/sdk@1.10.0/+esm').then(
      ({ default: Anthropic }) => new Anthropic({ apiKey: claudeKey, dangerouslyAllowBrowser: true }),
    );
  }
  return clientPromise;
}

const LINES_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    lines: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          start: { type: 'number' },
          end: { type: 'number' },
          text: { type: 'string' },
        },
        required: ['start', 'end', 'text'],
        additionalProperties: false,
      },
    },
  },
  required: ['title', 'lines'],
  additionalProperties: false,
};

async function ask({ system, content, onProgress }) {
  const anthropic = await client();
  const { claudeModel } = getSettings();
  const stream = anthropic.beta.messages.stream({
    model: claudeModel || 'claude-opus-5-5',
    max_tokens: 64000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: LINES_SCHEMA } },
    system,
    messages: [{ role: 'user', content }],
  });
  let chars = 0;
  stream.on('text', (t) => {
    chars += t.length;
    onProgress?.(chars);
  });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === 'refusal') {
    throw new Error('Claude က ဒီတောင်းဆိုမှုကို ငြင်းပယ်ခဲ့ပါတယ်။ (' + (msg.stop_details?.category || 'refusal') + ')');
  }
  if (msg.stop_reason === 'max_tokens') throw new Error('အဖြေ ရှည်လွန်းလို့ ပြတ်သွားပါတယ်။ ဗီဒီယိုကို တိုအောင် ခွဲပါ။');
  const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  return JSON.parse(text);
}

function langName(code) {
  return LANGS[code]?.en || 'Burmese';
}

/**
 * Write a movie-recap narration.
 * source: transcript segments [{start,end,text}] (may be empty)
 * frames: [{t, dataUrl}] sampled JPEG frames (may be empty)
 */
export async function writeRecap({ duration, source, frames, lang, notes, onProgress }) {
  const target = langName(lang);
  const lineCount = Math.max(6, Math.round(duration / 5));
  const system = [
    `You write narration scripts for short "movie recap" videos in ${target}.`,
    'The narrator retells the story in an engaging, spoken, storyteller voice, the way popular recap channels do.',
    lang === 'my'
      ? 'Write colloquial spoken Burmese (e.g. sentence endings like "ပါတယ်", "ခဲ့ပါတယ်", "လိုက်ပါတယ်"), never formal literary style. Use Burmese script only; transliterate names.'
      : `Write natural spoken ${target}.`,
    'Each line is ONE short sentence that a voice actor reads while the matching part of the original video plays underneath.',
    'For every line give the start and end time (seconds, in the ORIGINAL video) of the scene that should play under it.',
    'Lines must be in chronological order, must not overlap, must stay within the video duration, and together should cover the story from beginning to end.',
    'Skip credits, logos and dead air. Do not mention that this is a recap or a video.',
  ].join('\n');

  const content = [];
  for (const f of frames || []) {
    content.push({ type: 'text', text: `Frame at ${f.t.toFixed(1)}s (${fmtTime(f.t)}):` });
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: f.dataUrl.split(',')[1] } });
  }
  let prompt = `Video duration: ${duration.toFixed(1)} seconds.\nAim for about ${lineCount} lines.\n`;
  if (source?.length) {
    prompt += '\nOriginal dialogue / transcript with timestamps (seconds):\n';
    prompt += source.map((s) => `[${s.start.toFixed(1)}-${s.end.toFixed(1)}] ${s.text}`).join('\n');
  }
  if (frames?.length) prompt += '\n\nThe frames above show what is on screen at those times; use them to understand the scenes.';
  if (notes) prompt += `\n\nExtra notes from the creator: ${notes}`;
  prompt += `\n\nReturn the title of the story and the narration lines in ${target}.`;
  content.push({ type: 'text', text: prompt });

  const out = await ask({ system, content, onProgress });
  return sanitize(out, duration);
}

/** Translate existing subtitle lines, keeping their timing. */
export async function translateLines({ source, duration, lang, onProgress }) {
  const target = langName(lang);
  const system = [
    `You translate video subtitles into natural spoken ${target}.`,
    lang === 'my' ? 'Use colloquial spoken Burmese that sounds good when read aloud by a voice actor.' : '',
    'Keep exactly one output line per input line, with the same start and end times. Keep each line short enough to read aloud in its time slot.',
  ].join('\n');
  const prompt =
    'Translate these subtitle lines. Return title (a short title for the video) and lines.\n\n' +
    source.map((s) => `[${s.start.toFixed(2)}-${s.end.toFixed(2)}] ${s.text}`).join('\n');
  const out = await ask({ system, content: [{ type: 'text', text: prompt }], onProgress });
  return sanitize(out, duration);
}

function sanitize(out, duration) {
  const lines = (out.lines || [])
    .map((l) => ({
      start: Math.max(0, Math.min(duration, Number(l.start) || 0)),
      end: Math.max(0, Math.min(duration, Number(l.end) || 0)),
      text: String(l.text || '').trim(),
    }))
    .filter((l) => l.text)
    .sort((a, b) => a.start - b.start);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const next = lines[i + 1];
    if (next && l.end > next.start) l.end = next.start;
    if (l.end - l.start < 0.5) l.end = Math.min(duration, l.start + 0.5);
  }
  return { title: out.title || '', lines };
}
