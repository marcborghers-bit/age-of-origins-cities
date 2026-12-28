// Warnings on Telegram when a bot cannot get the game working again, or is not heard from any more.
// The secret TELEGRAM_TOKEN switches it on. A bot reports to /bot/status (bot/watch.py there).
import { command, help, menu } from './commands.js';
import { same, sha } from './crypto.js';
import { Fail, paid, pays } from './pay.js';
import { words } from './words.js';

const MIN = 6e4, SILENT = 20 * MIN, OLD = 24 * 60 * MIN, CODE = 15 * MIN, LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // silent for longer than OLD: no use to warn any more
// Special events, with their names in the game; a bot sends the key (bot/events.py there). DAILY: on for a whole game day.
// The same keys as in bot/events.py of the bot. Events that only sell something are left out on purpose.
const EVENTS = {
  elite_wars: 'Elite Wars', zombie_uprise: 'Zombie Uprise', doom_arena: 'Doom Arena', iron_grip: "Doom's Iron Grip", mother_of_doom: 'Mother of Doom',
  medicis_treasure: "Medici's Treasure", tyrannosaurus: 'Tyrannosaurus Invasion', world_battle: 'World Battle',
  strongest_commander: 'Strongest Commander', void_war: 'Void War', triangle_war: 'Triangle War', duel_of_dominance: 'Duel of Dominance',
  capital_war: 'Capital War', global_conquest: 'Global Conquest', chaosland: 'Chaosland', battle_frenzy: 'Battle Frenzy',
  ironblood: 'Ironblood Battlefield', hopeless: 'Hopeless Battlefield', alliance_bounty: 'Alliance Bounty', treasure_hunt: 'Alliance Treasure Hunt',
  cannon_defense: 'Giant Cannon Defense', drag_racing: 'Brutal Drag Racing', escape_upwards: 'Escape Upwards', giant_wyrm: 'Giant Wyrm Invasion',
  mysterious_island: 'Mysterious Island', polar_invasion: 'Polar Invasion', wasteland_showdown: 'Wasteland Showdown',
};
const DAILY = ['iron_grip', 'mother_of_doom', 'medicis_treasure', 'tyrannosaurus', 'world_battle'];
const PROBLEMS = ['game', 'emulator', 'login', 'silent'];

export const on = env => !!env.TELEGRAM_TOKEN;
const hookSecret = env => sha('hook:' + env.TELEGRAM_TOKEN);

export async function telegram(env, method, params = {}) {
  let r, body;
  try { // the address holds the token: never log it
    r = await fetch(`${env.TELEGRAM_API ?? 'https://api.telegram.org'}/bot${env.TELEGRAM_TOKEN}/${method}`, {
      method: 'POST', ...(params instanceof FormData ? { body: params } : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params) }), signal: AbortSignal.timeout(10000) });
    body = await r.json();
  } catch (e) { console.error('Telegram', method, e.name); throw new Fail(502, 'telegram') }
  if (!body.ok) { console.error('Telegram', method, r.status, body.description); throw Object.assign(new Fail(502, 'telegram'), { blocked: r.status === 403 }) }
  return body.result;
}
// choose: messages to pick from, as buttons in place of the keyboard
export const say = (env, chat, text, quiet, choose) => telegram(env, 'sendMessage', { chat_id: chat, text, ...(quiet && { disable_notification: true }),
  ...(choose && { reply_markup: { keyboard: choose.map(text => [{ text }]), one_time_keyboard: true, resize_keyboard: true } }) });
export const forget = (env, chat) => env.DB.prepare('UPDATE account SET telegram = NULL WHERE telegram = ?').bind(chat).run();

// one message for a problem; `was` = what the player knew, so that two calls at the same time send one
async function warn(env, hash, chat, lang, was, problem) {
  const claim = (from, to) => env.DB.prepare('UPDATE bot SET told = ?, message = NULL WHERE hash = ? AND told = ?').bind(to, hash, from).run();
  if (!(await claim(was, problem)).meta.changes) return;
  try {
    const { message_id } = await say(env, chat, '⚠️ ' + words(lang, problem));
    await env.DB.prepare('UPDATE bot SET message = ? WHERE hash = ?').bind(message_id, hash).run();
  } catch (e) {
    await claim(problem, was); // again at the next report
    if (e.blocked) await forget(env, chat); // the player blocked the bot on Telegram
  }
}

// from the bot, every 5 minutes and when something changes: {problem: '' or one of PROBLEMS, stopped: true = on purpose}
export async function status(env, b, key, owner) {
  const { id } = await owner(env, key), hash = await sha(key), stopped = b.stopped === true;
  const problem = b.problem !== 'silent' && PROBLEMS.includes(b.problem) ? b.problem : '';
  const old = await env.DB.prepare(`INSERT INTO bot (hash, account, seen) VALUES (?1, ?2, ?3) ON CONFLICT DO UPDATE SET seen = ?3
    RETURNING told, message, (SELECT telegram FROM account WHERE id = ?2) AS chat, (SELECT lang FROM account WHERE id = ?2) AS lang`).bind(hash, id, stopped ? 0 : Date.now()).first();
  if (stopped) { if (old.told) await env.DB.prepare("UPDATE bot SET told = '' WHERE hash = ?").bind(hash).run() }
  else if (problem && (!old.told || old.told === 'silent')) { if (on(env) && old.chat) await warn(env, hash, old.chat, old.lang, old.told, problem) }
  else if (!problem && old.told) {
    await env.DB.prepare("UPDATE bot SET told = '', message = NULL WHERE hash = ?").bind(hash).run();
    // no new message, that would only disturb: the old one says that it is solved
    if (on(env) && old.chat && old.message) await telegram(env, 'editMessageText', { chat_id: old.chat, message_id: old.message, text: `✅ ${words(old.lang, 'over')} ${words(old.lang, old.told)}` }).catch(() => { });
  }
  return {};
}

// from the bot when an event starts: {event, city}. One message, also when several bots of the player see it.
// Those of a whole day start in the night in Europe: they come without a sound.
export async function event(env, b, key, owner) {
  const { id } = await owner(env, key), name = Object.hasOwn(EVENTS, b.event) && EVENTS[b.event], daily = DAILY.includes(b.event), t = Date.now();
  if (!name) throw new Fail(400, 'event');
  const a = await env.DB.prepare('SELECT telegram, lang, events FROM account WHERE id = ?').bind(id).first();
  if (!on(env) || !a.telegram || !a.events) return {};
  const city = daily ? '' : String(b.city ?? '').replace(/[\p{C}"\\<>]/gu, '').slice(0, 30), row = [id, b.event, city];
  const soon = Number.isInteger(b.minutes) && b.minutes > 0 && b.minutes <= 120 && b.minutes; // minutes until it starts; else it has started
  const [, r] = await env.DB.batch([env.DB.prepare('DELETE FROM event WHERE account = ? AND at < ?').bind(id, t - 30 * 24 * 60 * MIN),
    env.DB.prepare('INSERT INTO event VALUES (?1, ?2, ?3, ?4) ON CONFLICT DO UPDATE SET at = ?4 WHERE at < ?5').bind(...row, t, t - (daily ? 20 : 1) * 60 * MIN)]);
  if (!r.meta.changes) return {};
  try { await say(env, a.telegram, '📣 ' + words(a.lang, soon ? 'soon' : daily ? 'today' : city ? 'started_in' : 'started').replace(/\{(\d)\}/g, (_, i) => [name, city, soon][i]) + (soon && city ? ` (${city})` : ''), daily) }
  catch (e) {
    await env.DB.prepare('DELETE FROM event WHERE account = ? AND event = ? AND city = ?').bind(...row).run(); // the bot tries again
    if (!e.blocked) throw e;
    await forget(env, a.telegram);
  }
  return {};
}

// every 5 minutes: bots that should run but are not heard from. Not when all cities of the player are paused.
export async function silence(env) {
  if (!on(env)) return;
  const t = Date.now();
  const { results } = await env.DB.prepare(`SELECT b.hash, a.telegram, a.lang, a.admin, a.sub FROM bot b JOIN account a ON a.id = b.account
    WHERE b.seen > ?1 AND b.seen < ?2 AND b.told = '' AND a.telegram IS NOT NULL AND a.silent = 1
      AND (NOT EXISTS (SELECT 1 FROM city WHERE account = a.id) OR EXISTS (SELECT 1 FROM city WHERE account = a.id AND paused >= 0 AND paused <= ?3))
    ORDER BY b.seen DESC LIMIT 200`).bind(t - OLD, t - SILENT, t / 1000).all();
  for (const b of results.filter(b => !pays(env) || paid(b)).slice(0, 10)) await warn(env, b.hash, b.telegram, b.lang, '', 'silent');
}

const show = me => ({ on: !!me.telegram, silent: !!me.silent, events: !!me.events });
export const state = (env, me) => on(env) ? show(me) : null; // null = not offered

export const TELEGRAM = {
  async '/telegram'(env, b, me) { return state(env, me) },
  // a link that opens Telegram; pressing Start there connects that chat. The link does nothing on a device
  // without the app: the code can also be sent to the bot by hand, from another device
  async '/telegram/start'(env, b, me, origin) {
    if (!on(env)) throw new Fail(400, 'telegram');
    const { username } = await telegram(env, 'getMe'), code = [...crypto.getRandomValues(new Uint8Array(8))].map(x => LETTERS[x & 31]).join('').replace(/^.{4}/, '$&-');
    const trouble = (await telegram(env, 'getWebhookInfo')).last_error_message ?? ''; // could Telegram reach us so far?
    await telegram(env, 'setWebhook', { url: origin + '/bot/telegram', secret_token: await hookSecret(env), allowed_updates: ['message'] });
    await env.DB.prepare('UPDATE account SET telegram_code = ?, telegram_until = ? WHERE id = ?').bind(await sha(code), Date.now() + CODE, me.id).run();
    return { url: `https://t.me/${username}?start=${code}`, bot: '@' + username, code, trouble };
  },
  async '/telegram/stop'(env, b, me) {
    await env.DB.prepare('UPDATE account SET telegram = NULL, telegram_code = NULL WHERE id = ?').bind(me.id).run();
    return { ...show(me), on: false };
  },
  async '/telegram/silent'(env, b, me) {
    if (typeof b.silent !== 'boolean') throw new Fail(400, 'telegram');
    await env.DB.prepare('UPDATE account SET silent = ? WHERE id = ?').bind(+b.silent, me.id).run();
    return { ...show(me), silent: b.silent };
  },
  async '/telegram/events'(env, b, me) {
    if (typeof b.events !== 'boolean') throw new Fail(400, 'telegram');
    await env.DB.prepare('UPDATE account SET events = ? WHERE id = ?').bind(+b.events, me.id).run();
    return { ...show(me), events: b.events };
  },
  async '/telegram/test'(env, b, me) {
    if (!on(env) || !me.telegram) throw new Fail(400, 'telegram');
    await say(env, me.telegram, words(me.lang, 'test'));
    return {};
  },
};

// messages that people send to the bot on Telegram
export async function hook(env, req) {
  if (!on(env) || !same(req.headers.get('X-Telegram-Bot-Api-Secret-Token') ?? '', await hookSecret(env))) return new Response(null, { status: 403 });
  const m = (await req.json().catch(() => null))?.message, from = String(m?.from?.language_code ?? '').slice(0, 2), chat = m?.chat?.type === 'private' && String(m.chat.id), text = String(m?.text ?? '');
  if (chat) {
    const code = text.trim().toUpperCase().match(/^(?:\/START )?([A-Z0-9]{4})-?([A-Z0-9]{4})$/);
    let answers = [words(from, 'how')], choose;
    if (code && !(await env.TRIES.limit({ key: 'telegram:' + chat })).success) answers = [words(from, 'busy')];
    else if (code) {
      const r = await env.DB.prepare('UPDATE account SET telegram = ?, telegram_code = NULL WHERE telegram_code = ? AND telegram_until > ? RETURNING name, lang').bind(chat, await sha(`${code[1]}-${code[2]}`), Date.now()).first();
      if (r) {
        answers = [words(r.lang || from, 'connected').replace('{0}', () => r.name) + '\n\n' + help(r.lang || from)];
        await menu(env, chat, r.lang || from);
      }
    } else if (text === '/stop') { await forget(env, chat); answers = [words(from, 'stopped')] }
    else if (!(await env.CALLS.limit({ key: 'telegram:' + chat })).success) answers = [words(from, 'busy')];
    else {
      const r = await command(env, chat, text, m.date * 1000, from).catch(e => { console.error(e); return { answers: [words(from, 'trouble')] } });
      if (r) ({ answers, choose } = r);
    }
    for (const x of answers) await say(env, chat, x, false, choose).catch(() => { });
  }
  return new Response(null); // always good, else Telegram sends it again
}
