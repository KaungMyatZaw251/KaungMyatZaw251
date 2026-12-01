// အင်ဂျင် tab: choose voice engine and enter the user's own API keys.

import { h, add, clear, toast } from '../util.js';
import { icon } from '../icons.js';
import { getSettings, saveSettings } from '../db.js';
import { synthesize } from '../tts.js';
import { updatePill } from '../app.js';

export function renderEngine(view) {
  const wrap = h('div');
  const render = () => {
    const s = getSettings();
    const opt = (id, title, d) => h('button', { class: 'opt' + (s.ttsEngine === id ? ' on' : ''), onclick: () => { saveSettings({ ttsEngine: id }); render(); } },
      h('span', { class: 'radio' }), h('span', { class: 'grow' }, h('b', {}, title), h('div', { class: 'd' }, d)),
      s.ttsEngine === id ? icon('check', 22, 'badge-ok') : null);

    const field = (key, label, placeholder, type = 'password') => {
      const inp = h('input', { class: 'field', type, placeholder, value: s[key] || '', autocomplete: 'off', spellcheck: 'false' });
      inp.onchange = () => { saveSettings({ [key]: inp.value.trim() }); updatePill(); toast('သိမ်းပြီး'); };
      return [h('label', { class: 'lbl' }, label), inp];
    };

    const model = h('select', { class: 'field' },
      [['claude-opus-5-5', 'Claude Opus 5.5 (အကောင်းဆုံး)'], ['claude-sonnet-5-5', 'Claude Sonnet 5.5 (မြန်/သက်သာ)']]
        .map(([v, l]) => h('option', { value: v, selected: s.claudeModel === v }, l)));
    model.onchange = () => saveSettings({ claudeModel: model.value });

    const test = h('button', { class: 'btn btn-ghost btn-sm', onclick: async () => {
      try {
        const { blob } = await synthesize('မင်္ဂလာပါ။ Recap Studio မှ ကြိုဆိုပါတယ်။');
        new Audio(URL.createObjectURL(blob)).play();
      } catch (e) { toast(e.message, 'err'); }
    } }, icon('play', 16), 'အသံစမ်းရန်');

    clear(wrap,
      h('div', { class: 'section-label' }, 'အသံ'),
      opt('azure', 'Neural (Azure)', 'သဘာဝကျသော အသံ · မြန်မာ နီလာ/သီဟ၊ အင်္ဂလိပ်၊ ထိုင်း၊ ဂျပန် · export တွင် ပါဝင်'),
      opt('record', 'ကိုယ်တိုင်အသံသွင်း', 'မိုက်ဖြင့် စာကြောင်းတစ်ကြောင်းချင်း ကိုယ့်အသံဖြင့် သွင်းမည် · key မလို'),
      opt('browser', 'Browser (Lite)', 'ဖုန်းထဲက အသံဖြင့် နားထောင်ရန်သာ · export တွင် အသံမပါ'),

      h('div', { class: 'section-label' }, 'API keys — ဒီဖုန်းထဲမှာသာ သိမ်းပါတယ်'),
      h('div', { class: 'form' },
        field('claudeKey', 'Claude API key (ဇာတ်ညွှန်း/ဘာသာပြန်)', 'sk-ant-…'),
        h('label', { class: 'lbl' }, 'Claude model'), model,
        field('azureKey', 'Azure Speech key (Neural အသံ)', 'xxxxxxxx'),
        field('azureRegion', 'Azure region', 'southeastasia', 'text'),
        h('div', {}, test),
        field('openaiKey', 'OpenAI key (မထည့်လည်းရ · အသံမှ စာသားထုတ်ရန် Whisper)', 'sk-…')),
      h('div', { class: 'note' }, icon('info', 18),
        h('span', {}, 'Keys များကို ဒီ browser ထဲမှာသာ သိမ်းပြီး သက်ဆိုင်ရာ API (api.anthropic.com, Azure, OpenAI) ကိုသာ တိုက်ရိုက်ပို့ပါတယ်။ ',
          h('a', { href: 'https://platform.claude.com/', target: '_blank', rel: 'noopener' }, 'Claude key'), ' · ',
          h('a', { href: 'https://portal.azure.com/#create/Microsoft.CognitiveServicesSpeechServices', target: '_blank', rel: 'noopener' }, 'Azure Speech'))),
    );
  };
  render();
  add(view, wrap);
}
