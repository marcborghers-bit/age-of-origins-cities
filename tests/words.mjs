// Is every text of the page in public/words.js, in all languages, with the same {0}? Usage: node tests/words.mjs
import { readFileSync } from 'node:fs';
import { GROUPS, advise } from '../public/advice.js';
import { COUNTERS, LEVELS, LOGINS, SECTIONS, clean, problems, worldProblem } from '../public/schema.js';
import { WORDS as FIRST } from '../public/words.js';
import { BACK, CONTENTS, HELP, INTRO, TITLE } from '../public/help-words.js';
import { MORE } from '../public/words-more.js';

const WORDS = { ...FIRST, ...MORE }, left = new Set(['Paste this in the settings window of the bot, on the page Online cities. It is shown once. Keep it to yourself.', 'Off', 'On', 'Your account is free. Other players pay these prices:',
  'It can then read your cities and their settings, and nothing else. Did somebody send you this link? Then do not allow it.']); // left: not used any more, goes when words.js changes

const read = f => readFileSync(new URL('../public/' + f, import.meta.url), 'utf8'), need = new Set();
const add = x => Array.isArray(x) ? x.forEach(add) : x && /\p{L}/u.test(x) && need.add(x);
for (const s of SECTIONS) {
  add([s.title, s.note]);
  for (const f of s.items) add([f.label, f.help, f.after, f.options?.map(o => o[1])]);
}
add([...COUNTERS.values()]);
add(LOGINS.map(l => l[1]));
const none = clean({ tasks: ['gather', 'ruins_explore', 'recruit', 'collect', 'market_sell'], gather: { resources: [], min_level: 6, max_level: 1 }, collect: { resources: [] }, market_sell: { resources: [] },
  ruins_explore: { zones: [] }, recruit: { buildings: [] }, monsters: { min_level: 9, max_level: 1, use_items: true, fuel20: 0, fuel50: 0 } });
add(problems(none).map(p => p[1]));
const html = read('index.html').replace(/<head>[^]*<title>/, '').replace(/<script[^]*/, '');
for (const [, text] of html.matchAll(/>\s*([^<>]*?)\s*(?=<)/g)) add(text);
for (const [, , text] of html.matchAll(/(placeholder|aria-label)="([^"]*)"/g)) add(text);
const app = read('app.js') + read('world.js');
add(worldProblem({ on: true, alliances: [] }));
for (const [line] of app.matchAll(/(?<![\w.])(?:t|b|cell)\([^;\n]*|export const worldTexts.*|^  \w+: '.*|^.*\? '[A-Z].*|^    : '[A-Z].*/gm)) for (const [, text] of line.matchAll(/'((?:€\{0\} |\{0\} )?[A-Za-z0-9][^']*)'/g)) if (/^\W*[A-Z]|[{ ]/.test(text)) add(text);

add(app.match(/^const OVERVIEW = '(.*)', DETAILS = '(.*)', ADVICE = '(.*)', PURCHASE = '(.*)';/m).slice(1));
// the advice, for every level of the Main Hall with buildings that stay behind
add(Object.values(GROUPS));
for (let hall = 0; hall < 43; hall++) for (const late of [null, ...LEVELS.map(f => f.path.split('.')[1])]) for (const low of [0, 1]) {
  const levels = { ...Object.fromEntries(LEVELS.map(f => [f.path.split('.')[1], late ? hall : low])), ...(late && { [late]: low }), main_hall: hall };
  const strength = { [['equipment', 'titan', 'warplane', 'officer', 'construction', 'biochemical'][hall % 6]]: 200 };
  for (const x of advise(clean({ tasks: hall % 2 ? ['gather'] : [], levels, strength, gather: { resources: ['food'] } }))) add([x.text[0], x.why[0]]);
}

const same = new Set(['Tyrannosaurus Invasion', "Doom's Iron Grip", 'Mother of Doom', 'City Watch', 'Facebook', 'Google', 'Lv.', // the last two rows: names from the game, and levels
  'City Ruins', 'Refugee Rescue', 'Academy Action', 'Capital Capture', 'Industrial Recovery', 'Military Zone', 'Recruitment', 'General', 'Challenge Elite Zombie',
  'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X']), marks = s => (s.match(/\{\d\}/g) ?? []).sort().join();
for (const f of ['words.js', 'words-more.js']) { // service/commands.js reads them as JSON
  const text = read(f);
  JSON.parse(text.slice(text.indexOf(' = {') + 3, text.lastIndexOf('}')).replace(/,\s*$/, '') + '}');
}
let bad = 0;
const say = (...x) => { bad++; console.log(...x) };
// the help page: six languages, the same names of buttons in each, and only names that the site has
const names = s => (s.match(/\{[^}]+\}/g) ?? []).sort().join(), help = x => {
  if (!Array.isArray(x)) return typeof x === 'object' && Object.values(x).forEach(help);
  if (typeof x[0] !== 'string' || x.some(y => typeof y !== 'string')) return x.forEach(help);
  if (x.length !== 6 || x.some(y => !y || names(y) !== names(x[0]) || y.split('*').length !== x[0].split('*').length || y.split('`').length !== x[0].split('`').length)) say('help, not complete:', JSON.stringify(x[0]));
  for (const [, name] of x[0].matchAll(/\{([^}]+)\}/g)) if (!Object.hasOwn(WORDS, name)) say('help, no such button:', name);
};
help([INTRO, TITLE, BACK, CONTENTS]); HELP.forEach(s => { help(s.title); s.parts.forEach(p => typeof p === 'string' || help(p)) });
for (const text of need) if (!Object.hasOwn(WORDS, text) && !same.has(text)) say('missing:', JSON.stringify(text));
for (const [text, all] of Object.entries(WORDS)) {
  if (!need.has(text) && !left.has(text)) say('not used:', JSON.stringify(text));
  if (all.length !== 5 || all.some(x => !x || marks(x) !== marks(text))) say('not complete:', JSON.stringify(text));
}
if (bad) process.exit(1);
console.log(need.size, 'texts in 6 languages');
