// ဗီဒီယို tab: import videos and open them as recap / translation projects.

import { h, add, clear, uid, fmtTime, toast, pickFile, LANGS } from '../util.js';
import { icon } from '../icons.js';
import { db, newProject } from '../db.js';
import { probeVideo } from '../media.js';
import { dialog, confirmBox } from './ui.js';
import { openProject } from './project.js';

const SLIDES = [
  { bg: 'linear-gradient(120deg,#1b2a6b,#3a1c71 55%,#d76d77)', t: 'MOVIE RECAP', p: 'ဗီဒီယိုထည့်၊ AI နဲ့ ဇာတ်ညွှန်းရေး၊ အသံထည့်ပြီး တစ်ချက်နှိပ်ရုံနဲ့ ထုတ်ပါ။' },
  { bg: 'linear-gradient(120deg,#ff7a2a,#f0432a 60%,#7a1f3d)', t: 'မြန်မာအသံ', p: 'နီလာ နဲ့ သီဟ Neural အသံများ — သို့မဟုတ် ကိုယ်တိုင် မိုက်နဲ့ အသံသွင်းပါ။' },
  { bg: 'linear-gradient(120deg,#0f5132,#13795b 50%,#1fb58f)', t: 'AUTO SYNC', p: 'အသံနဲ့ ကိုက်အောင် ဗီဒီယိုအမြန်နှုန်းကို အလိုအလျောက် ညှိပြီး မလိုတာ ဖြတ်ပေးပါတယ်။' },
];

function banner() {
  const slides = SLIDES.map((s, i) =>
    h('div', { class: 'slide' + (i === 0 ? ' on' : ''), style: { background: s.bg } },
      h('h2', {}, s.t), h('p', {}, s.p), h('span', { class: 'art' }, icon('film', 150))));
  const dots = h('div', { class: 'dots' }, SLIDES.map((_, i) => h('i', { class: i === 0 ? 'on' : '' })));
  let i = 0;
  const timer = setInterval(() => {
    slides[i].classList.remove('on'); dots.children[i].classList.remove('on');
    i = (i + 1) % slides.length;
    slides[i].classList.add('on'); dots.children[i].classList.add('on');
  }, 4500);
  return { el: h('div', { class: 'banner' }, slides, dots), stop: () => clearInterval(timer) };
}

async function importFiles(files, refresh) {
  for (const file of files) {
    if (!file.type.startsWith('video/') && !/\.(mp4|mov|m4v|webm|mkv)$/i.test(file.name)) continue;
    toast('ထည့်နေသည်… ' + file.name);
    try {
      const meta = await probeVideo(file);
      await db.put('videos', {
        id: uid(), name: file.name.replace(/\.[^.]+$/, ''), blob: file, type: file.type,
        ...meta, created: Date.now(),
      });
    } catch (e) {
      console.error(e);
      toast('ဒီဗီဒီယိုကို ဖွင့်မရပါ: ' + file.name, 'err');
    }
  }
  refresh();
}

export function renderHome(view) {
  const b = banner();
  const list = h('div', { class: 'list' });

  const refresh = async () => {
    const [videos, projects] = await Promise.all([db.all('videos'), db.all('projects')]);
    const pmap = new Map(projects.map((p) => [p.id, p]));
    videos.sort((a, b) => b.created - a.created);
    if (!videos.length) {
      clear(list, h('div', { class: 'empty', style: { padding: '50px 20px' } },
        h('div', { class: 'bubble' }, icon('film', 28)), 'ဗီဒီယို မရှိသေးပါ။ အပေါ်က ခလုတ်ဖြင့် ထည့်ပါ။'));
      return;
    }
    clear(list, videos.map((v) => {
      const p = pmap.get(v.id);
      const voiced = p ? p.lines.filter((l) => l.audioId).length : 0;
      const del = h('button', { class: 'icon-btn' }, icon('trash', 22));
      del.onclick = async (e) => {
        e.stopPropagation();
        if (!(await confirmBox('ဒီဗီဒီယိုကို ဖျက်မလား?'))) return;
        if (p) for (const l of p.lines) if (l.audioId) await db.del('audios', l.audioId);
        await db.del('projects', v.id);
        await db.del('videos', v.id);
        refresh();
      };
      return h('div', { class: 'vcard', onclick: () => chooseMode(v, p) },
        h('div', { class: 'thumb', style: { backgroundImage: `url(${v.thumb})` } }),
        h('div', { class: 'body' },
          h('div', { class: 'title' }, v.name),
          h('div', { class: 'meta' },
            h('span', {}, fmtTime(v.duration)),
            p && h('span', { class: 'chip accent' }, icon('cc', 16), (p.lang || 'my').toUpperCase()),
            p?.lines.length ? h('span', { class: 'chip' }, icon('wave', 16), `${voiced}/${p.lines.length}`) : null)),
        h('div', { class: 'side' }, del));
    }));
  };

  const chooseMode = (video, project) => {
    if (project) return openProject(video, project, refresh);
    const pick = async (mode) => {
      close();
      const p = newProject(video, mode);
      await db.put('projects', p);
      openProject(video, p, refresh);
    };
    const close = dialog({
      title: 'ဘာလုပ်ချင်ပါသလဲ?',
      sub: video.name,
      body: [
        h('button', { class: 'choice', onclick: () => pick('recap') },
          h('span', { class: 'bubble' }, icon('recap', 26)),
          h('span', { style: { flex: 1 } }, h('b', {}, 'Recap'), h('span', { class: 'd' }, 'ဇာတ်ညွှန်း၊ အသံနှင့် တည်းဖြတ်ခန်း')),
          icon('right', 20, 'muted')),
        h('button', { class: 'choice', onclick: () => pick('translate') },
          h('span', { class: 'bubble' }, icon('translate', 26)),
          h('span', { style: { flex: 1 } }, h('b', {}, 'ဘာသာပြန်'), h('span', { class: 'd' }, 'ဗီဒီယိုရဲ့ မူရင်းအသံပေါ်မှာ ဘာသာပြန် စာတန်း')),
          icon('right', 20, 'muted')),
      ],
    });
  };

  const addMedia = h('button', { class: 'btn btn-primary', onclick: async () => importFiles(await pickFile('video/*', true), refresh) },
    icon('image', 22), 'ဗီဒီယိုများ');
  const addFiles = h('button', { class: 'btn btn-soft', onclick: async () => importFiles(await pickFile('video/*,.mp4,.mov,.mkv,.webm', true), refresh) },
    icon('folder', 22), 'ဖိုင်များ');

  add(view, 
    b.el,
    h('div', { class: 'btn-row' }, addMedia, addFiles),
    h('div', { class: 'note' }, icon('info', 18),
      h('span', {}, 'ဗီဒီယိုများကို ဖုန်းထဲမှာသာ သိမ်းပါတယ်။ ကိုယ်ပိုင်မူပိုင်ခွင့်ရှိတဲ့ သို့မဟုတ် ', h('a', { href: '#', onclick: (e) => { e.preventDefault(); fairUse(); } }, 'Fair Use'), ' စည်းကမ်းနဲ့ ကိုက်ညီတဲ့ ဗီဒီယိုသာ သုံးပါ။')),
    list,
  );
  refresh();
  void LANGS;
  return () => b.stop();
}

export function fairUse() {
  dialog({
    title: 'Recap အတွက် Fair Use',
    body: h('div', { class: 'help' },
      h('ol', {},
        h('li', {}, 'မူရင်းဗီဒီယိုကို အပြည့်အစုံ မတင်ပါနဲ့ — အတိုချုံး ပြန်ပြောပြချက် (commentary) ဖြစ်ရပါမယ်။'),
        h('li', {}, 'ကိုယ့်အသံ၊ ကိုယ့်ဇာတ်ညွှန်းနဲ့ ပြန်ပြောပြတာက အဓိကဖြစ်ပါစေ။ မူရင်းအသံကို လျှော့ထားပါ။'),
        h('li', {}, 'ဗီဒီယိုအပိုင်းတိုတိုလေးတွေပဲ သုံးပြီး မလိုအပ်တဲ့အပိုင်းတွေကို ဖြတ်ပါ။'),
        h('li', {}, 'ရုပ်ရှင်နာမည်နဲ့ မူပိုင်ရှင်ကို ဖော်ပြပေးပါ။'),
        h('li', {}, 'Platform တစ်ခုချင်းစီရဲ့ မူပိုင်ခွင့်စည်းမျဉ်းကို လိုက်နာပါ — Fair Use က နိုင်ငံအလိုက် ကွဲပြားပါတယ်။'))),
  });
}
