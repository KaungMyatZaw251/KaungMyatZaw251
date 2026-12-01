# Recap Studio 🎬

A mobile-first web app (installable PWA) for making **Burmese movie-recap videos**: import a clip, let AI write the narration, add voices, auto-sync the footage to the voice, style it, and export a finished vertical video, all on your phone.

UI language: Burmese (မြန်မာ). Everything runs in the browser. Videos, voices and exports are stored on the device in IndexedDB and never go to a server.

## Features

| Tab | What it does |
|---|---|
| **ဗီဒီယို** (Videos) | Import from the photo library or Files. Tap a video and choose **Recap** or **ဘာသာပြန်** (Translate). |
| ↳ **ဇာတ်ညွှန်း** (Script) | Source text from an SRT/VTT file, pasted text, or Whisper transcription. **AI recap**: Claude writes spoken-Burmese narration lines, each tied to a scene's time range, and can "watch" sampled frames so it works even with no transcript. **AI translate**: keeps the subtitle timing. Every line can be edited. |
| ↳ **အသံများ** (Voices) | Speed and voice picker (Nilar / Thiha Burmese neural voices, plus EN/TH/JA). Generate all lines at once, or per line: regenerate, record with the mic, or upload an audio file. |
| ↳ **တည်းဖြတ်** (Editor) | Live 9:16 preview, a timeline with per-clip speed labels, and stats (cuts, voice sped up, video slowed). Styling: subtitle (size, background, colour, outline, position, drag to move), title, logo (built-in or custom, opacity, corner, moving watermark), video (aspect 9:16/16:9/1:1/original, zoom, mirror, cut silent parts, original-audio volume), border, and colour filters. |
| ↳ Export | Real-time render to MP4 (Safari/Chrome) or WebM, with pause, resume and cancel. |
| **အသံ** (Audio) | Quick text-to-speech clips you can play, download or delete. |
| **ထုတ်ပြီး** (Exported) | Language filter, storage used, play, mark as posted, share (Web Share API), delete, and Fair Use tips. |
| **အင်ဂျင်** (Engine) | Voice engine (Azure neural / your own mic / browser preview) and your own API keys. |
| **အကူအညီ** (Help) | Usage guide. |

### Auto-sync rules (`js/engine.js → buildPlan`)
Each script line plays its source range `[start, end]` under its narration:
* If the narration is longer than the scene, the footage slows down (to 0.3× at most).
* If the scene is still too short, the voice speeds up, pitch preserved (to 1.3× at most).
* If the scene is much longer than the narration, it plays at up to 1.5× and the rest is cut.
* With **မလိုအပ်တာ ဖယ်ရှားရန်** on, gaps with no narration are removed.

## Setup

No build step. Serve the folder over HTTP(S):

```bash
python3 -m http.server 8080   # then open http://localhost:8080
```

Or deploy the repo to GitHub Pages / Netlify / Vercel as a static site, then open it on your phone and use **Add to Home Screen**.

### API keys (entered in the **အင်ဂျင်** tab, stored only in the browser)
| Key | Used for | Required? |
|---|---|---|
| Claude API key | AI recap script and translation (default model `claude-opus-5-5`, Sonnet 5.5 selectable) | For AI writing |
| Azure Speech key + region | Burmese neural voices (`my-MM-NilarNeural`, `my-MM-ThihaNeural`) and other languages | For neural voices (mic recording works without it) |
| OpenAI key | Whisper transcription of the original audio | Optional |

The app calls each provider straight from the browser. For a public deployment, put these calls behind your own backend so you don't ship users' keys around.

## Project structure

```
index.html            app shell
css/app.css           dark/light theme, all styles
js/app.js             tab routing, header
js/db.js              IndexedDB + settings + project defaults
js/ai.js              Claude (Anthropic SDK): recap writer + translator, structured JSON output
js/tts.js             Azure neural TTS, mic recorder, browser preview
js/media.js           video probing, frame sampling, SRT/VTT parsing, Whisper
js/engine.js          timing plan, canvas compositor, player, MediaRecorder export
js/views/*.js         each screen (home, project sheet, editor, audio, exports, engine, help)
sw.js, manifest       PWA offline shell
```

## Notes
* Export is real time: a 5-minute recap takes about 5 minutes to render. Keep the app in the foreground (it asks for a screen wake lock).
* Only use footage you have the rights to, or that falls under fair use / commentary in your country.
