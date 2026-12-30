// What players ask their bot from Telegram (public/commands.js has the list). Only the chat that is connected to an
// account can ask something, and only about the cities of that account.
// Settings and pauses are changed here. For the rest a row in `command` waits for the bot, which asks for them at
// /bot/commands and gives the outcome at /bot/command (bot/orders.py there).
import { COMMANDS, NAMES, explain } from '../public/commands.js';
import { ITEMS, SECTIONS, TASKS, battle, clean, get, problems, put } from '../public/schema.js';
import { change } from './change.js';
import { Fail, NTH, covers, pays, refresh } from './pay.js';
import { forget, say, telegram } from './telegram.js';
import { WORDS, words } from './words.js';

const SEC = 1e3, MIN = 6e4;
const LATE = 10 * MIN;                   // a message that came through later than this: too late to act on
const MISSED = 3 * MIN, LOST = 12 * MIN; // not taken by a bot; taken, but no outcome (the bot gives up after 8 minutes)
const HOLD = 50, LOOK = 3 * SEC;         // seconds that a bot waits for an answer, and how often is looked meanwhile
const SEEN = 11 * MIN;                   // a bot reports every 5 minutes
const LONG = 3500;                       // Telegram takes 4096 characters in a message
const MAX_PAUSE = 43200;                 // minutes, as on the page
const QUIET = ['pause', 'settings'];     // only make the bot look at its settings sooner: nothing to tell afterwards
const FAILS = ['switch', 'login', 'game']; // could not switch, logged out, the game did not work in time
const ALSO = { schild: 'shield', start: 'help' };

const fill = (text, ...x) => text.replace(/\{(\d)\}/g, (_, i) => x[i]);
// The texts of the page, read from its own files: far too large to have in the Worker as well. English if that fails.
let PAGE = {};
async function pageWords(env) {
  if (Object.keys(PAGE).length) return;
  try {
    const all = await Promise.all(['words.js', 'words-more.js'].map(async f => {
      const text = await (await env.ASSETS.fetch('https://page/' + f)).text(), begin = text.indexOf(' = {') + 3;
      return JSON.parse(text.slice(begin, text.lastIndexOf('}')).replace(/,\s*$/, '') + '}');
    }));
    PAGE = Object.assign({}, ...all);
  } catch (e) { console.error('The texts of the page', e) }
}
// a text of the page in this language; a list is a text with parts, as in public/lang.js
const page = (lang, text, ...parts) => {
  if (Array.isArray(text)) return page(lang, text[0], ...text.slice(1).map(x => page(lang, x)));
  const i = Object.keys(WORDS).indexOf(lang) - 1;
  return fill(i < 0 ? text : PAGE[text]?.[i] ?? text, ...parts);
};
const hours = s => { const m = Math.max(1, Math.round(s / 60)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` };

export const help = lang => `${words(lang, 'help')}\n\n${COMMANDS.map(([, example, text]) => `${example}\n${explain(text, lang)}`).join('\n\n')}`;
// the list that Telegram shows behind its button Menu
export const menu = (env, chat, lang) => telegram(env, 'setMyCommands', { scope: { type: 'chat', chat_id: chat }, commands: COMMANDS.map(([command, , text]) => ({ command, description: explain(text, lang) })) }).catch(() => { });

const paused = c => c.paused < 0 || c.paused * 1000 > Date.now();
const UNIT = 'm|min|mins|minutes?|minuten|minuti|minutos|h|hrs?|hours?|u|uur|uren|std|stunden?|heures?|ore|ora|horas?|d|days?|dag|dagen|tage?|jours?|giorn[oi]|d[ií]as?';
const minutes = (n, unit = 'm') => n * (/^m/i.test(unit) ? 1 : /^(d|t|j|g)/i.test(unit) ? 1440 : 60);
// "1h Farm", "Farm 1h", "90", "" -> [minutes or null, the rest]
function duration(text) {
  const first = text.match(new RegExp(`^(\\d{1,5})\\s*(${UNIT})?(?:\\s+(.*))?$`, 'i')), last = !first && text.match(new RegExp(`^(?:(.*)\\s)?(\\d{1,5})\\s*(${UNIT})$`, 'i'));
  return first ? [minutes(+first[1], first[2]), first[3] ?? ''] : last ? [minutes(+last[2], last[3]), last[1] ?? ''] : [null, text];
}

// The answer to a message in a connected chat, {answers: [texts], choose: [messages to pick from]}; nothing when the chat is not connected.
export async function command(env, chat, text, sent, from) {
  const { results: accounts } = await env.DB.prepare('SELECT id, lang, admin, customer, sub, checked FROM account WHERE telegram = ?').bind(chat).all();
  if (!accounts.length) return;
  const lang = accounts[0].lang || from, w = (key, ...x) => fill(words(lang, key), ...x), one = (...x) => ({ answers: [w(...x)] });
  const [, word, rest] = text.normalize('NFC').trim().replace(/\s+/g, ' ').match(/^\/?([a-z]+)(?:@\w+)?(?: (.*))?$/i) ?? [], asked = (rest ?? '').trim();
  const name = word?.toLowerCase(), what = Object.hasOwn(ALSO, name) ? ALSO[name] : name;
  if (what === 'help' || !COMMANDS.some(c => c[0] === what)) { await menu(env, chat, lang); return { answers: [help(lang)] } }
  if (sent && Date.now() - sent > LATE) return one('late');
  await pageWords(env);

  const { results: cities } = await env.DB.prepare(`SELECT * FROM (SELECT id, account, name, name_key, nation, chosen, paused, config, ${NTH} FROM city)
    WHERE account IN (SELECT id FROM account WHERE telegram = ?) ORDER BY name_key, nation`).bind(chat).all();
  if (!cities.length) return one('no_city');
  if (pays(env)) await refresh(env, accounts);
  const of = c => accounts.find(a => a.id === c.account), free = c => !pays(env) || covers(of(c), c);
  const label = c => cities.some(x => x !== c && x.name_key === c.name_key) ? `${c.name} (${c.nation})` : c.name;
  const find = x => {
    x = x.toLowerCase();
    const is = f => cities.filter(c => f(label(c).toLowerCase())), same = is(n => n === x);
    return same.length ? same : is(n => n.startsWith(x));
  };
  const which = (before = '') => ({ answers: [w('which')], choose: cities.map(c => `/${what} ${before}${label(c)}`) });
  const names = list => list.map(label).join(', ');

  // how the bot of these accounts is doing: '' = fine, 'away' = not heard from, 'old' = a version without commands
  const { results: bots } = await env.DB.prepare('SELECT hears FROM bot WHERE seen > ? AND (account IN (SELECT id FROM account WHERE telegram = ?) OR account IN (SELECT id FROM account WHERE admin = 1))').bind(Date.now() - SEEN, chat).all();
  const bot = !bots.length ? 'away' : bots.some(b => b.hears) ? '' : 'old';
  const ask = async (kind, account, city = null) => {
    const t = Date.now();
    const [, r] = await env.DB.batch([env.DB.prepare('DELETE FROM command WHERE made < ?').bind(t - 24 * 60 * MIN),
      env.DB.prepare(`INSERT INTO command (id, account, city, kind, made) SELECT ?1, ?2, ?3, ?4, ?5
        WHERE ?3 IS NULL OR NOT EXISTS (SELECT 1 FROM command WHERE city = ?3 AND kind = ?4 AND done = 0)`).bind(crypto.randomUUID(), account, city, kind, t)]);
    return !!r.meta.changes;
  };
  const soon = async kind => { // the bot looks at once, an older one within 5 minutes
    if (!bot) for (const a of accounts) await ask(kind, a.id);
    return ' ' + w(bot === 'away' ? 'away' : bot ? 'follows' : 'at_once');
  };

  if (what === 'shield' || what === 'switch') {
    const found = asked ? find(asked) : cities;
    if (found.length !== 1) return which();
    const [city] = found;
    if (!free(city)) return one('unpaid', city.name);
    if (what === 'switch' && paused(city)) return one('is_paused', label(city));
    if (bot === 'old') return { answers: [w('old') + (what === 'shield' ? ' ' + w('shield_not', city.name) : '')] };
    if (!await ask(what, city.account, city.id)) return one('working', city.name);
    return { answers: [w('sent_' + what, city.name) + (bot ? `\n\n⚠️ ${w('away')}${what === 'shield' ? ' ' + w('safe', city.name) : ''}` : '')] };
  }
  if (what === 'pause' || what === 'resume') {
    const [time, where] = what === 'pause' && !(asked && find(asked).length) ? duration(asked.replace(/^(for|voor|für|pour|per|por|durante) /i, '')) : [null, asked];
    const found = where ? find(where) : cities;
    if (where && found.length !== 1) return which();
    if (time !== null && !(time >= 1 && time <= MAX_PAUSE)) return one('time');
    const until = what === 'resume' ? 0 : time === null ? -1 : Math.floor(Date.now() / 1000) + time * 60;
    await env.DB.batch(found.map(c => env.DB.prepare('UPDATE city SET paused = ? WHERE id = ?').bind(until, c.id)));
    return { answers: [w(what === 'resume' ? 'resumed' : time === null ? 'paused' : 'paused_for', names(found), hours((time ?? 0) * 60)) + await soon(what === 'pause' ? 'pause' : 'settings')] };
  }
  if (what === 'on' || what === 'off') {
    const [, key, where] = asked.toLowerCase().match(/^(\S+)(?: (.*))?$/) ?? [], path = key && (Object.hasOwn(NAMES, key) ? NAMES[key] : SWITCHES.get(key) && SWITCHES.get(key).path);
    if (!path) return { answers: [w('names', what, Object.keys(NAMES).join(', '))] };
    const found = where ? find(where) : cities;
    if (where && found.length !== 1) return which(key + ' ');
    const done = [], wrong = [];
    for (const c of found) {
      let bad;
      await change(env, c.id, c.account, config => {
        put(config, path, what === 'on');
        bad = what === 'on' && problems(config)[0];
        return !bad && config;
      });
      if (bad) wrong.push(`⚠️ ${label(c)}: ${page(lang, bad[1])}`); else done.push(c);
    }
    const title = page(lang, [...SWITCHES.values()].find(s => s.path === path).label);
    return { answers: [[done.length && w(what === 'on' ? 'is_on' : 'is_off', title, names(done)) + await soon('settings'), ...wrong].filter(Boolean).join('\n')] };
  }
  if (what === 'settings') {
    const found = asked ? find(asked) : cities;
    if (found.length !== 1) return which();
    return { answers: list(lang, label(found[0]), clean(JSON.parse(found[0].config))) };
  }
  // status, report, screenshot: the bot knows
  if (bot) return { answers: [w(bot) + (what === 'status' ? '\n\n' + cityLines(lang, cities.map(c => ({ ...c, name: label(c), free: free(c) }))) : '')] };
  for (const a of accounts) if (cities.some(c => c.account === a.id)) await ask(what, a.id);
  return { answers: [] };
}

// everything that can be switched on and off: name -> {path, label}
const SWITCHES = new Map([...ITEMS.filter(f => f.type === 'task').map(f => [f.key, { path: 'task.' + f.key, label: f.label }]), ...ITEMS.filter(f => f.type === 'bool').map(f => [f.path, { path: f.path, label: f.label }])]);

const cityLines = (lang, cities) => cities.map(c => `• ${c.name}: ` + (!c.free ? words(lang, 'c_unpaid') : c.paused < 0 ? words(lang, 'c_paused') : paused(c) ? fill(words(lang, 'c_paused_for'), hours(c.paused - Date.now() / 1000)) : words(lang, 'c_on'))).join('\n');

// all settings of a city, in as many messages as it takes
function list(lang, name, config) {
  const p = (...x) => page(lang, ...x), short = Object.fromEntries(Object.entries(NAMES).map(([k, path]) => [path, k]));
  const value = f => {
    const v = f.type === 'task' ? config.tasks.includes(f.key) : get(config, f.path), label = k => p(f.options.find(o => o[0] === k)[1]);
    if (typeof v === 'boolean') return v;
    if (v === null) return '-'; // the bot has not told it yet
    if (f.type === 'week') return battle(v).toLocaleDateString(lang || 'en', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
    if (f.type === 'int') return `${v}${f.after ? ' ' + p(f.after) : ''}`;
    if (f.type === 'pick') return label(v);
    return (f.type === 'buildings' ? v.filter(b => b.enabled).map(b => b.name) : v.map(label)).join(', ') || '-';
  };
  const parts = SECTIONS.map(s => `▪️ ${p(s.title).toUpperCase()}\n` + s.items.map(f => {
    const v = value(f), key = short[f.path ?? 'task.' + f.key];
    return typeof v === 'boolean' ? `${v ? '✅' : '❌'} ${p(f.label)} [${key}]` : `      ${p(f.label)}: ${v}`;
  }).join('\n'));
  const out = [fill(words(lang, 'settings'), name)];
  for (const x of parts) if (out.at(-1).length + x.length > LONG) out.push(x); else out[out.length - 1] += '\n\n' + x;
  return out;
}

const wait = ms => new Promise(done => setTimeout(done, ms));

// From the bot: {cities: [ids it plays], kinds: [what it can do], hold: seconds to wait for a command}.
// {command: {id, kind, cities}}, {} when there is none, {wait: seconds} when it is no use to ask again sooner.
export async function commands(env, b, key, hash, owner) {
  const a = await owner(env, key);
  if (![b.cities, b.kinds].every(x => Array.isArray(x) && x.length <= 200)) throw new Fail(400, 'json');
  if (!env.TELEGRAM_TOKEN || !a.admin && !await env.DB.prepare('SELECT 1 FROM account WHERE id = ? AND telegram IS NOT NULL').bind(a.id).first()) return { wait: 300 };
  await env.DB.prepare('UPDATE bot SET hears = 1 WHERE hash = ? AND hears = 0').bind(hash).run();
  const end = Date.now() + Math.min(HOLD, Math.max(0, Number(b.hold) || 0)) * SEC, plays = b.cities.map(String);
  for (;;) {
    const m = await env.DB.prepare(`SELECT id, kind, account, city FROM command m WHERE done = 0 AND taken = 0 AND made > ?1 AND kind IN (SELECT value FROM json_each(?2)) AND (?3 = 1 OR account = ?4)
      AND EXISTS (SELECT 1 FROM city c WHERE c.account = m.account AND (m.city IS NULL OR c.id = m.city) AND c.id IN (SELECT value FROM json_each(?5))) ORDER BY made LIMIT 1`)
      .bind(Date.now() - LATE, JSON.stringify(b.kinds.map(String)), a.admin, a.id, JSON.stringify(plays)).first();
    if (m) {
      const { results } = await env.DB.prepare('SELECT id FROM city WHERE account = ?').bind(m.account).all();
      return { command: { id: m.id, kind: m.kind, cities: m.city ? [m.city] : results.map(c => c.id).filter(id => plays.includes(id)) } };
    }
    if (Date.now() + LOOK > end) return {};
    await wait(LOOK);
  }
}

// From the bot: {id, outcome: 'taken'}: {ok: true} for the bot that may do it. Later {id, outcome, facts}.
export async function outcome(env, b, key, owner) {
  const a = await owner(env, key), id = String(b.id), facts = b.facts && typeof b.facts === 'object' ? b.facts : {};
  if (!await env.DB.prepare('SELECT 1 FROM command WHERE id = ? AND (? = 1 OR account = ?)').bind(id, a.admin, a.id).first()) return { ok: false };
  if (b.outcome === 'taken') return { ok: !!(await env.DB.prepare('UPDATE command SET taken = ? WHERE id = ? AND taken = 0 AND done = 0').bind(Date.now(), id).run()).meta.changes };
  return { ok: await finish(env, id, String(b.outcome), facts) };
}

// Tell the player how it ended, once. how: what the bot said, or 'missed' or 'lost'.
async function finish(env, id, how, facts = {}) {
  const m = await env.DB.prepare('UPDATE command SET done = ? WHERE id = ? AND done = 0 RETURNING account, city, kind').bind(Date.now(), id).first();
  if (!m || QUIET.includes(m.kind)) return !!m;
  const a = await env.DB.prepare('SELECT * FROM account WHERE id = ?').bind(m.account).first();
  if (!a?.telegram) return false;
  await pageWords(env);
  try {
    const { results } = await env.DB.prepare(`SELECT id, name, paused, chosen, ${NTH} FROM city WHERE account = ? ORDER BY name_key, nation`).bind(m.account).all();
    const cities = results.map(c => ({ ...c, free: !pays(env) || covers(a, c) }));
    if (m.kind === 'screenshot' && how === 'ok') await photo(env, a.telegram, facts.jpeg);
    else for (const text of answer(a.lang, m, how, facts, cities)) await say(env, a.telegram, text);
  } catch (e) {
    if (e.blocked) { await forget(env, a.telegram); return false }
    await env.DB.prepare('UPDATE command SET done = 0 WHERE id = ?').bind(id).run(); // again later
    throw e;
  }
  return true;
}

function answer(lang, m, how, facts, cities) {
  const w = (key, ...x) => fill(words(lang, key), ...x), name = id => cities.find(c => c.id === id)?.name, city = name(m.city) ?? '';
  const num = x => typeof x === 'number' && x > 0 ? Math.min(x, 30 * 86400) : 0;
  const label = key => page(lang, ITEMS.find(f => f.type === 'task' && f.key === key)?.label ?? ''), no = m.kind === 'shield' ? ' ' + w('shield_not', city) : '';
  if (how === 'missed') return ['⚠️ ' + w('missed', '/' + m.kind) + no];
  if (how === 'lost') return ['⚠️ ' + w('lost', '/' + m.kind)];
  if (FAILS.includes(how)) return ['⚠️ ' + w('fail_' + how, city) + no];
  if (m.kind === 'switch' && how === 'ok') return [w('switched', city)];
  if (m.kind === 'shield' && ['up', 'was'].includes(how)) return ['🛡 ' + w('shield_' + how, city, hours(num(facts.left)))];
  if (m.kind === 'shield' && ['none', 'unsure'].includes(how)) return ['⚠️ ' + w('shield_' + how, city)];
  if (m.kind === 'screenshot') return [w(how === 'other' ? 'other' : 'no_picture')];
  if (m.kind === 'status') {
    const last = (Array.isArray(facts.last) ? facts.last : []).slice(0, 5).filter(x => TASKS.includes(x?.task));
    return [[
      ['game', 'emulator', 'login'].includes(facts.problem) ? '⚠️ ' + w(facts.problem) : w('runs'),
      facts.held ? w('held', hours(num(facts.held))) : '',
      name(facts.city) ? w('open', name(facts.city)) : facts.other ? w('other') : '',
      TASKS.includes(facts.doing) ? w('doing', label(facts.doing)) : '',
      name(facts.next) ? w('next', name(facts.next), hours(num(facts.next_in))) : '',
      last.length ? '\n' + w('last') + '\n' + last.map(x => `• ${label(x.task)}, ${name(x.city) ?? ''} (${hours(num(x.ago))})`).join('\n') : '',
      '\n' + cityLines(lang, cities)].filter(Boolean).join('\n')];
  }
  if (m.kind === 'report') return [w('report') + '\n\n' + (Array.isArray(facts.cities) ? facts.cities : []).filter(c => name(c?.id)).map(c => {
    const goals = GOALS.filter(([k]) => typeof c.goals?.[k] === 'number'), done = (Array.isArray(c.done) ? c.done : []).filter(k => TASKS.includes(k));
    return [`▪️ ${name(c.id)}`, goals.length ? goals.map(([k, text]) => `${c.goals[k] >= 100 ? '✅' : '⏳'} ${page(lang, text)}: ${Math.round(c.goals[k])}%`).join('\n') + `\n${w('read', hours(num(c.ago)))}` : w('unread'),
      done.length ? w('done', done.map(label).join(', ')) : '', num(c.shield) ? '🛡 ' + hours(num(c.shield)) : ''].filter(Boolean).join('\n');
  }).join('\n\n')];
  return ['⚠️ ' + w('lost', '/' + m.kind)];
}
const GOALS = [['food', 'Food'], ['oil', 'Oil'], ['steel', 'Steel'], ['mineral', 'Minerals'], ['ore', 'Power ore'], ['ruins', 'City Ruins'], ['monsters', 'Monsters']]; // the daily quests that bot/quests.py reads

async function photo(env, chat, jpeg) {
  let bytes;
  try { bytes = Uint8Array.from(atob(jpeg), c => c.charCodeAt(0)) } catch { throw new Fail(400, 'json') }
  const form = new FormData();
  form.append('chat_id', chat);
  form.append('photo', new Blob([bytes], { type: 'image/jpeg' }), 'game.jpg');
  await telegram(env, 'sendPhoto', form);
}

// every 5 minutes: commands that no bot took, or that a bot began with and never finished
export async function overdue(env) {
  if (!env.TELEGRAM_TOKEN) return;
  const t = Date.now();
  const { results } = await env.DB.prepare('SELECT id, taken FROM command WHERE done = 0 AND (taken = 0 AND made < ? OR taken > 0 AND taken < ?) LIMIT 20').bind(t - MISSED, t - LOST).all();
  for (const m of results) await finish(env, m.id, m.taken ? 'lost' : 'missed').catch(() => { }); // else at the next round
}
