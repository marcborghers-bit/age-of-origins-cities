// The help page. Its own texts are in help-words.js; tasks, commands and prices come from the lists the site itself uses.
import { COMMANDS, explain } from './commands.js';
import { BACK, CONTENTS, HELP, INTRO, TITLE } from './help-words.js';
import { LANGS, lang, locale, speak, t, wanted } from './lang.js';
import { PLANS, SECTIONS } from './schema.js';

const main = document.getElementById('help'), select = document.getElementById('lang');
const say = texts => explain(texts, lang);
function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter(k => k != null && k !== ''));
  return e;
}
// {Save}, *bold*, `code` and [a link](https://...)
const rich = texts => say(texts).split(/(\{[^}]+\}|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/).map(x => {
  const link = x.match(/^\[(.+)\]\((.+)\)$/);
  return link ? el('a', { href: link[2], target: '_blank', rel: 'noopener noreferrer' }, link[1])
    : /^\{.+\}$/.test(x) ? el('b', {}, t(x.slice(1, -1))) : /^\*.+\*$/.test(x) ? el('b', {}, x.slice(1, -1)) : /^`.+`$/.test(x) ? el('code', {}, x.slice(1, -1)) : x;
});
const pairs = list => el('dl', {}, ...list.flatMap(([name, text]) => [el('dt', {}, ...[name].flat()), text && el('dd', {}, ...[text].flat())]));
const euro = cents => (cents / 100).toLocaleString(locale(), { style: 'currency', currency: 'EUR', minimumFractionDigits: cents % 100 ? 2 : 0 });

const DRAW = {
  tasks: () => el('div', {}, ...SECTIONS.map(s => el('details', {}, el('summary', {}, t(s.title)), s.note && el('p', { className: 'note' }, t(s.note)),
    pairs(s.items.filter(f => f.type === 'task' || f.main).map(f => [t(f.label), f.help && t(f.help)]))))),
  commands: () => { const dl = pairs(COMMANDS.map(([, example, texts]) => [example, say(texts)])); dl.className = 'commands'; return dl },
  prices: () => el('table', {}, el('thead', {}, el('tr', {}, ...['Number of cities', 'Every month', 'Every 6 months'].map(x => el('th', { scope: 'col' }, t(x))))),
    el('tbody', {}, ...PLANS.month.tiers.map(([most], i, all) => {
      const from = i ? all[i - 1][0] + 1 : 1;
      return el('tr', {}, el('th', { scope: 'row' }, most === Infinity ? t('{0} or more', from) : t('{0} to {1}', from, most)), ...Object.values(PLANS).map(p => el('td', {}, euro(p.tiers[i][1]))));
    }))),
};
let ready = false; // can the program for Windows be downloaded?
function part(p) {
  if (typeof p === 'string') return DRAW[p]();
  if (Array.isArray(p)) return el('p', {}, ...rich(p));
  if (p.ready) return ready ? part(p.ready) : null;
  if (p.soon) return ready ? null : part(p.soon);
  if (p.qa) return pairs(p.qa.map(([q, a]) => [rich(q), rich(a)]));
  return el(p.steps ? 'ol' : 'ul', {}, ...(p.steps ?? p.list).map(x => el('li', {}, ...rich(x))));
}
function draw() {
  document.title = `${say(TITLE)} · City Watch`;
  const open = [...main.querySelectorAll('details')].map(d => d.open);
  main.replaceChildren(el('h2', { className: 'big' }, say(TITLE)), el('p', {}, say(INTRO)), el('p', {}, el('a', { href: '/' }, say(BACK))),
    el('nav', { className: 'card', ariaLabel: say(CONTENTS) }, el('b', {}, say(CONTENTS)), el('ul', {}, ...HELP.map(s => el('li', {}, el('a', { href: '#' + s.id }, say(s.title)))))),
    ...HELP.map(s => el('section', { id: s.id, className: 'card' }, el('h2', {}, say(s.title)), ...s.parts.map(part))));
  main.querySelectorAll('details').forEach((d, i) => { d.open = !!open[i] });
}
async function talk(to) {
  try { await speak(to) } catch { } // words.js did not load: stay with the language there is
  select.value = lang; draw();
}

let picked = null;
try { picked = localStorage.getItem('aoo-lang') } catch { }
select.replaceChildren(...Object.entries(LANGS).map(([value, name]) => el('option', { value, lang: value }, name)));
select.onchange = async () => { await talk(select.value); try { localStorage.setItem('aoo-lang', lang) } catch { } };
const [setup] = await Promise.all([fetch('/setup').then(r => r.ok ? r.json() : {}).catch(() => ({})), talk(Object.hasOwn(LANGS, picked ?? '') ? picked : wanted())]);
if (setup.version) { ready = true; draw() }
document.getElementById(location.hash.slice(1))?.scrollIntoView(); // the parts were not there yet when the page opened
