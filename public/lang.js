// The languages of the page. The English text is the key: words.js and words-more.js have the others.
export const LANGS = { en: 'English', de: 'Deutsch', fr: 'Français', nl: 'Nederlands', it: 'Italiano', es: 'Español' };
export let lang = 'en';
let words = {};

// t('Paused until {0}.', time); a list is a text with parts that are translated too
export function t(text, ...parts) {
  if (Array.isArray(text)) return t(text[0], ...text.slice(1).map(x => t(x)));
  return (words[text] ?? text).replace(/\{(\d)\}/g, (_, i) => parts[i]);
}
// for dates: as the browser writes them in this language
export const locale = () => navigator.languages.find(l => l.startsWith(lang)) ?? lang;
export const wanted = () => navigator.languages.map(l => l.slice(0, 2).toLowerCase()).find(l => Object.hasOwn(LANGS, l)) ?? 'en';

// the texts that stand in index.html
const fixed = [], walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
while (walk.nextNode()) {
  const node = walk.currentNode, [, before, text, after] = node.nodeValue.match(/^(\s*)([^]*?)(\s*)$/);
  if (text) fixed.push(() => { node.nodeValue = before + t(text) + after });
}
for (const name of ['placeholder', 'aria-label']) for (const e of document.querySelectorAll(`[${name}]`)) {
  const text = e.getAttribute(name);
  fixed.push(() => e.setAttribute(name, t(text)));
}
const title = document.title;
fixed.push(() => { document.title = t(title) });

async function every() {
  const [{ WORDS }, { MORE }] = await Promise.all([import('./words.js'), import('./words-more.js')]);
  return { ...WORDS, ...MORE };
}
export async function speak(to) {
  const i = Object.keys(LANGS).indexOf(to) - 1, all = i < 0 ? {} : await every();
  words = Object.fromEntries(Object.entries(all).map(([text, others]) => [text, others[i]]));
  document.documentElement.lang = lang = to;
  fixed.forEach(f => f());
}
