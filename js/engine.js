// The recap engine: timing plan, frame compositor, preview player and exporter.

import { clamp, once } from './util.js';

const MIN_VIDEO_RATE = 0.3; // slowest we slow footage down to fit narration
const MAX_VIDEO_RATE = 1.5; // fastest; beyond this the rest of the scene is cut
const MAX_VOICE_RATE = 1.3; // narration is sped up (pitch-preserved) when footage is too short

/** Rough spoken length of a line without audio, used for preview/subtitle timing. */
export function estimateDur(text) {
  return clamp(text.length / 13, 1.2, 12);
}

/**
 * Turn script lines into an output timeline.
 * Each line plays its source range [start,end] under its narration; footage speed is
 * adjusted so picture and voice finish together.
 */
export function buildPlan(project, duration) {
  const { cutGaps } = project.style.video;
  const lines = project.lines;
  const segs = [];
  const stats = { cuts: 0, lines: lines.length, voiceFast: 0, slowed: 0, voiced: 0 };
  let t = 0;
  let cursor = 0;

  const addGap = (a, b) => {
    if (b - a < 0.05) return;
    if (cutGaps) { stats.cuts++; return; }
    segs.push({ type: 'gap', srcStart: a, srcEnd: b, videoRate: 1, voiceRate: 1, outStart: t, outDur: b - a });
    t += b - a;
  };

  lines.forEach((line, idx) => {
    const s = clamp(line.start, 0, duration);
    const e = clamp(Math.max(line.end, s + 0.2), 0, duration);
    if (s > cursor) addGap(cursor, s);
    const srcDur = Math.max(0.1, e - s);
    const hasAudio = !!line.audioId && line.audioDur > 0;
    if (hasAudio) stats.voiced++;
    const a = hasAudio ? line.audioDur : estimateDur(line.text);

    let voiceRate = 1;
    let outDur = a;
    let videoRate = srcDur / a;
    let srcEnd = e;
    if (videoRate < MIN_VIDEO_RATE && hasAudio) {
      voiceRate = Math.min(MAX_VOICE_RATE, a / (srcDur / MIN_VIDEO_RATE));
      outDur = a / voiceRate;
      videoRate = Math.max(0.0625, srcDur / outDur);
    } else if (videoRate < MIN_VIDEO_RATE) {
      videoRate = Math.max(0.0625, videoRate);
    }
    if (videoRate > MAX_VIDEO_RATE) {
      videoRate = MAX_VIDEO_RATE;
      srcEnd = s + outDur * videoRate;
      stats.cuts++;
    }
    if (voiceRate > 1.005) stats.voiceFast++;
    if (videoRate < 0.995) stats.slowed++;
    segs.push({ type: 'line', idx, srcStart: s, srcEnd, videoRate, voiceRate, outStart: t, outDur, hasAudio });
    t += outDur;
    cursor = e;
  });
  if (duration > cursor) addGap(cursor, duration);
  return { segs, total: t, stats };
}

export function segAt(plan, outTime) {
  const { segs } = plan;
  for (let i = 0; i < segs.length; i++) {
    if (outTime < segs[i].outStart + segs[i].outDur) return i;
  }
  return segs.length - 1;
}

// ---------------------------------------------------------------- compositor

export const FILTERS = {
  none: { name: 'မူရင်း', css: 'none' },
  bright: { name: 'တောက်ပ', css: 'brightness(1.12) saturate(1.25) contrast(1.05)' },
  warm: { name: 'နွေးထွေး', css: 'sepia(0.28) saturate(1.3) brightness(1.04)' },
  green: { name: 'အေးမြ', css: 'hue-rotate(-14deg) saturate(1.15) brightness(1.02)' },
  cine: { name: 'ရုပ်ရှင်', css: 'contrast(1.25) saturate(0.85) brightness(0.95)' },
  bw: { name: 'အဖြူအမည်း', css: 'grayscale(1) contrast(1.1)' },
  vintage: { name: 'ဟောင်း', css: 'sepia(0.6) contrast(1.05) brightness(0.98)' },
};

export function outputSize(aspect, vw, vh) {
  if (aspect === '9:16') return [720, 1280];
  if (aspect === '16:9') return [1280, 720];
  if (aspect === '1:1') return [960, 960];
  const s = Math.min(1, 1280 / Math.max(vw, vh));
  return [Math.round((vw * s) / 2) * 2, Math.round((vh * s) / 2) * 2];
}

let filterSupport;
function canFilter(ctx) {
  if (filterSupport == null) {
    ctx.filter = 'blur(2px)';
    filterSupport = ctx.filter === 'blur(2px)';
    ctx.filter = 'none';
  }
  return filterSupport;
}

const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('my', { granularity: 'word' }) : null;

function wrap(ctx, text, maxW) {
  const words = segmenter ? [...segmenter.segment(text)].map((s) => s.segment) : [...text];
  const lines = [];
  let cur = '';
  for (const w of words) {
    const test = cur + w;
    if (ctx.measureText(test).width > maxW && cur.trim()) {
      lines.push(cur.trim());
      cur = w.trimStart();
    } else cur = test;
  }
  if (cur.trim()) lines.push(cur.trim());
  return lines.slice(0, 3);
}

function isLight(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.55;
}

function roundRect(ctx, x, y, w, hh, r) {
  ctx.beginPath();
  ctx.roundRect ? ctx.roundRect(x, y, w, hh, r) : ctx.rect(x, y, w, hh);
}

const SIZE = { s: 0.042, m: 0.052, l: 0.064 };
const FONT = '"Noto Sans Myanmar", "Padauk", "Myanmar Text", system-ui, sans-serif';

function textBox(ctx, lines, cx, cy, opt, W) {
  const { fontPx, color, bg, outline, align = 'center' } = opt;
  ctx.font = `600 ${fontPx}px ${FONT}`;
  ctx.textBaseline = 'middle';
  const lh = fontPx * 1.55;
  const widths = lines.map((l) => ctx.measureText(l).width);
  const bw = Math.max(...widths) + fontPx * 1.1;
  const bh = lines.length * lh + fontPx * 0.5;
  let x = align === 'center' ? cx - bw / 2 : align === 'left' ? cx : cx - bw;
  x = clamp(x, 4, W - bw - 4);
  const y = cy - bh / 2;
  const light = isLight(color);
  if (bg !== 'none') {
    ctx.fillStyle = light ? `rgba(0,0,0,${bg === 'solid' ? 0.92 : 0.5})` : `rgba(255,255,255,${bg === 'solid' ? 0.95 : 0.6})`;
    roundRect(ctx, x, y, bw, bh, fontPx * 0.35);
    ctx.fill();
  }
  ctx.textAlign = 'center';
  lines.forEach((l, i) => {
    const ty = y + fontPx * 0.25 + lh * (i + 0.5);
    const tx = x + bw / 2;
    if (outline || bg === 'none') {
      ctx.lineJoin = 'round';
      ctx.lineWidth = fontPx * 0.16;
      ctx.strokeStyle = light ? 'rgba(0,0,0,0.9)' : 'rgba(255,255,255,0.9)';
      ctx.strokeText(l, tx, ty);
    }
    ctx.fillStyle = color;
    ctx.fillText(l, tx, ty);
  });
  return { x, y, w: bw, h: bh };
}

/** Draw one output frame. Returns layout info (used for drag-to-move). */
export function drawFrame(ctx, video, style, { subtitle, logoImg, time = 0 }) {
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  const base = Math.min(W, H);
  const vw = video.videoWidth || 16;
  const vh = video.videoHeight || 9;
  const filtered = canFilter(ctx);
  ctx.save();
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);

  // blurred cover background
  const cover = Math.max(W / vw, H / vh);
  if (filtered) ctx.filter = 'blur(28px) brightness(0.55)';
  else ctx.globalAlpha = 0.35;
  ctx.drawImage(video, (W - vw * cover) / 2, (H - vh * cover) / 2, vw * cover, vh * cover);
  ctx.filter = 'none';
  ctx.globalAlpha = 1;

  // main video (contain × scale)
  const fit = Math.min(W / vw, H / vh) * style.video.scale;
  const dw = vw * fit;
  const dh = vh * fit;
  const dx = (W - dw) / 2;
  const dy = (H - dh) / 2;
  ctx.save();
  ctx.beginPath();
  ctx.rect(Math.max(0, dx), Math.max(0, dy), Math.min(W, dw), Math.min(H, dh));
  ctx.clip();
  if (filtered && style.color.filter !== 'none') ctx.filter = FILTERS[style.color.filter]?.css || 'none';
  if (style.video.mirror) {
    ctx.translate(W, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, W - dx - dw, dy, dw, dh);
  } else ctx.drawImage(video, dx, dy, dw, dh);
  ctx.restore();

  if (style.border.show) {
    const lw = { s: 0.004, m: 0.008, l: 0.014 }[style.border.size] * base;
    ctx.strokeStyle = style.border.color;
    ctx.lineWidth = lw;
    ctx.strokeRect(Math.max(lw / 2, dx + lw / 2), Math.max(lw / 2, dy + lw / 2), Math.min(W - lw, dw - lw), Math.min(H - lw, dh - lw));
  }

  const layout = { video: { x: dx, y: dy, w: dw, h: dh } };

  // subtitle
  const st = style.subtitle;
  if (st.show && subtitle) {
    const fontPx = SIZE[st.size] * base;
    ctx.font = `600 ${fontPx}px ${FONT}`;
    const lines = wrap(ctx, subtitle, W * 0.84);
    const boxH = lines.length * fontPx * 1.55;
    let cy;
    if (st.y != null) cy = st.y * H;
    else if (st.pos === 'top') cy = dy > boxH + 20 ? dy - boxH / 2 - fontPx * 0.8 : H * 0.12;
    else if (st.pos === 'middle') cy = H / 2;
    else cy = H - (dy + dh) > boxH + 20 ? dy + dh + boxH / 2 + fontPx * 0.8 : H * 0.86;
    layout.subtitle = textBox(ctx, lines, W / 2, cy, { fontPx, color: st.color, bg: st.bg, outline: st.outline }, W);
  }

  // title
  const tt = style.title;
  if (tt.show && tt.text) {
    const fontPx = SIZE[tt.size] * base * 0.95;
    ctx.font = `600 ${fontPx}px ${FONT}`;
    const lines = wrap(ctx, tt.text, W * 0.6);
    const m = base * 0.045;
    const bh = lines.length * fontPx * 1.55 + fontPx * 0.5;
    const left = tt.corner.endsWith('l');
    const top = tt.corner.startsWith('t');
    textBox(ctx, lines, left ? m : W - m, top ? m + bh / 2 : H - m - bh / 2,
      { fontPx, color: tt.color, bg: tt.bg, outline: tt.outline, align: left ? 'left' : 'right' }, W);
  }

  // logo
  const lg = style.logo;
  if (lg.show && logoImg?.complete && logoImg.naturalWidth) {
    const sz = { s: 0.075, m: 0.11, l: 0.15 }[lg.size] * base;
    const m = base * 0.045;
    const ratio = logoImg.naturalWidth / logoImg.naturalHeight;
    const w = ratio >= 1 ? sz * Math.min(ratio, 3) : sz * ratio;
    const hh = ratio >= 1 ? w / ratio : sz;
    const x = lg.corner.endsWith('l') ? m : W - m - w;
    const y = lg.corner.startsWith('t') ? m : H - m - hh;
    ctx.globalAlpha = lg.opacity;
    ctx.drawImage(logoImg, x, y, w, hh);
    ctx.globalAlpha = 1;
  }

  // moving watermark: changes spot every 10 s
  if (lg.watermark) {
    const spots = [[0.25, 0.3], [0.72, 0.62], [0.3, 0.75], [0.7, 0.22]];
    const [px, py] = spots[Math.floor(time / 10) % spots.length];
    ctx.font = `600 ${base * 0.03}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.fillText('Made with Recap Studio', W * px, H * py);
  }
  ctx.restore();
  return layout;
}

// ---------------------------------------------------------------- player

/**
 * Plays a plan onto a canvas: seeks the source video per segment, sets its speed,
 * and plays narration clips (pitch-preserved) through Web Audio.
 * The same class renders the export by recording the canvas + audio graph.
 */
export class Player {
  constructor({ video, canvas, project, plan, audioUrls, logoImg, onTime, onEnd }) {
    Object.assign(this, { video, canvas, project, plan, audioUrls, logoImg, onTime, onEnd });
    this.ctx2d = canvas.getContext('2d');
    this.narr = new Audio();
    this.narr.preload = 'auto';
    this.narr.preservesPitch = true;
    this.narr.webkitPreservesPitch = true;
    this.video.preservesPitch = true;
    this.playing = false;
    this.outTime = 0;
    this.segIdx = 0;
    this.token = 0;
  }

  ensureAudio() {
    if (this.ac) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ac = new AC();
    this.gOrig = this.ac.createGain();
    this.gVoice = this.ac.createGain();
    this.ac.createMediaElementSource(this.video).connect(this.gOrig);
    this.ac.createMediaElementSource(this.narr).connect(this.gVoice);
    this.mix = this.ac.createGain();
    this.gOrig.connect(this.mix);
    this.gVoice.connect(this.mix);
    this.mix.connect(this.ac.destination);
  }

  setPlan(plan) {
    this.plan = plan;
    this.outTime = Math.min(this.outTime, plan.total);
  }

  subtitleFor(seg) {
    return seg?.type === 'line' ? this.project.lines[seg.idx]?.text : '';
  }

  draw() {
    const seg = this.plan.segs[this.segIdx];
    return drawFrame(this.ctx2d, this.video, this.project.style, {
      subtitle: this.subtitleFor(seg),
      logoImg: this.logoImg,
      time: this.outTime,
    });
  }

  /** Show a still frame at an output time (used when paused / scrubbing). */
  async seek(outTime) {
    const wasPlaying = this.playing;
    if (wasPlaying) this.pause();
    this.outTime = clamp(outTime, 0, this.plan.total);
    if (!this.plan.segs.length) return;
    this.segIdx = segAt(this.plan, this.outTime);
    const seg = this.plan.segs[this.segIdx];
    const local = this.outTime - seg.outStart;
    const target = Math.min(seg.srcEnd - 0.03, seg.srcStart + local * seg.videoRate);
    if (Math.abs(this.video.currentTime - target) > 0.02) {
      this.video.currentTime = target;
      await once(this.video, 'seeked').catch(() => {});
    }
    this.draw();
    this.onTime?.(this.outTime);
    if (wasPlaying) this.play();
  }

  applyGain(seg) {
    const a = this.project.style.audio;
    const orig = a.muteOriginal ? 0 : seg.type === 'gap' || !seg.hasAudio ? 1 : a.originalVolume;
    this.gOrig.gain.value = orig;
    this.gVoice.gain.value = 1;
  }

  async enterSegment(idx, local) {
    const token = ++this.token;
    const seg = this.plan.segs[idx];
    this.segIdx = idx;
    this.video.pause();
    this.narr.pause();
    this.onSeekStart?.();
    this.video.currentTime = Math.min(seg.srcEnd - 0.03, seg.srcStart + local * seg.videoRate);
    const waits = [once(this.video, 'seeked').catch(() => {})];
    const line = seg.type === 'line' ? this.project.lines[seg.idx] : null;
    const url = line?.audioId ? this.audioUrls.get(line.audioId) : null;
    if (url) {
      if (this.narr.src !== url) {
        this.narr.src = url;
        waits.push(once(this.narr, 'loadeddata').catch(() => {}));
      }
    }
    await Promise.all(waits);
    if (url) this.narr.currentTime = local * seg.voiceRate;
    if (token !== this.token || !this.playing) return;
    this.applyGain(seg);
    this.video.playbackRate = clamp(seg.videoRate, 0.0625, 16);
    this.narr.playbackRate = seg.voiceRate;
    this.onSeekEnd?.();
    this.segWallStart = performance.now() - local * 1000;
    await this.video.play().catch(() => {});
    if (url) this.narr.play().catch(() => {});
  }

  async play() {
    if (!this.plan.segs.length) return;
    this.ensureAudio();
    if (this.ac.state === 'suspended') await this.ac.resume();
    if (this.outTime >= this.plan.total - 0.05) this.outTime = 0;
    this.playing = true;
    const idx = segAt(this.plan, this.outTime);
    await this.enterSegment(idx, this.outTime - this.plan.segs[idx].outStart);
    this.loop();
  }

  loop() {
    if (!this.playing) return;
    const seg = this.plan.segs[this.segIdx];
    if (this.segWallStart != null && !this.video.seeking) {
      const local = (performance.now() - this.segWallStart) / 1000;
      this.outTime = seg.outStart + Math.min(local, seg.outDur);
      if (this.video.currentTime >= seg.srcEnd - 0.02) this.video.pause(); // freeze last frame
      this.draw();
      this.onTime?.(this.outTime);
      if (local >= seg.outDur) {
        if (this.segIdx + 1 >= this.plan.segs.length) {
          this.stop();
          this.onEnd?.();
          return;
        }
        this.segWallStart = null;
        this.enterSegment(this.segIdx + 1, 0);
      }
    }
    this.raf = requestAnimationFrame(() => this.loop());
  }

  pause() {
    this.playing = false;
    this.token++;
    cancelAnimationFrame(this.raf);
    this.video.pause();
    this.narr.pause();
    this.segWallStart = null;
  }

  stop() {
    this.pause();
    this.outTime = this.plan.total;
  }

  destroy() {
    this.pause();
    this.ac?.close();
  }
}

// ---------------------------------------------------------------- exporter

export function pickMime() {
  const types = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  return types.find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
}

/**
 * Record the plan in real time. Returns a controller with pause/resume/cancel and
 * a `done` promise resolving to the finished Blob.
 */
export function startExport(player, onProgress) {
  player.pause();
  player.ensureAudio();
  const dest = player.ac.createMediaStreamDestination();
  player.mix.disconnect();
  player.mix.connect(dest);
  const stream = new MediaStream([...player.canvas.captureStream(30).getVideoTracks(), ...dest.stream.getAudioTracks()]);
  const mimeType = pickMime();
  const rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 6_000_000, audioBitsPerSecond: 160_000 });
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);

  let userPaused = false;
  // Keep seeks out of the recording so cuts are clean.
  player.onSeekStart = () => rec.state === 'recording' && rec.pause();
  player.onSeekEnd = () => !userPaused && rec.state === 'paused' && rec.resume();
  const prevOnTime = player.onTime;
  player.onTime = (t) => { prevOnTime?.(t); onProgress?.(t / player.plan.total); };

  const restore = () => {
    player.onSeekStart = player.onSeekEnd = null;
    player.onTime = prevOnTime;
    player.onEnd = prevOnEnd;
    player.mix.disconnect();
    player.mix.connect(player.ac.destination);
  };

  const prevOnEnd = player.onEnd;
  const done = new Promise((resolve, reject) => {
    player.onEnd = () => rec.state !== 'inactive' && rec.stop();
    rec.onstop = () => {
      restore();
      if (cancelled) reject(new Error('cancelled'));
      else resolve(new Blob(chunks, { type: mimeType || 'video/webm' }));
    };
  });

  let cancelled = false;
  player.outTime = 0;
  rec.start(1000);
  rec.pause();
  player.play();

  return {
    mimeType,
    done,
    pause() { userPaused = true; player.pause(); if (rec.state === 'recording') rec.pause(); },
    resume() { userPaused = false; player.play(); },
    cancel() { cancelled = true; player.pause(); if (rec.state !== 'inactive') rec.stop(); },
  };
}
