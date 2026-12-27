// Warnings on Telegram when a bot cannot get the game working again, or is not heard from any more.
// The secret TELEGRAM_TOKEN switches it on. A bot reports to /bot/status (bot/watch.py there).
import { same, sha } from './crypto.js';
import { Fail, paid, pays } from './pay.js';

const MIN = 6e4, SILENT = 20 * MIN, OLD = 24 * 60 * MIN, CODE = 15 * MIN, LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // silent for longer than OLD: no use to warn any more
const TEXT = {
  game: 'The game does not react any more. The bot started it again, but that did not help. Please look at the computer the bot runs on. (If the game itself is down for maintenance, the bot goes on by itself afterwards.)',
  emulator: 'The bot cannot reach BlueStacks. Please check on the computer that BlueStacks is running.',
  login: 'The game is logged out and the bot could not log in again. Please log in by hand on the computer the bot runs on.',
  silent: 'Nothing was heard from the bot for 20 minutes. The computer may be off or without internet, or the bot has stopped.',
};

export const on = env => !!env.TELEGRAM_TOKEN;
const hookSecret = env => sha('hook:' + env.TELEGRAM_TOKEN);

async function telegram(env, method, params = {}) {
  let r, body;
  try { // the address holds the token: never log it
    r = await fetch(`${env.TELEGRAM_API ?? 'https://api.telegram.org'}/bot${env.TELEGRAM_TOKEN}/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params), signal: AbortSignal.timeout(10000) });
    body = await r.json();
  } catch (e) { console.error('Telegram', method, e.name); throw new Fail(502, 'telegram') }
  if (!body.ok) { console.error('Telegram', method, r.status, body.description); throw Object.assign(new Fail(502, 'telegram'), { blocked: r.status === 403 }) }
  return body.result;
}
const say = (env, chat, text) => telegram(env, 'sendMessage', { chat_id: chat, text });
const forget = (env, chat) => env.DB.prepare('UPDATE account SET telegram = NULL WHERE telegram = ?').bind(chat).run();

// one message for a problem; `was` = what the player knew, so that two calls at the same time send one
async function warn(env, hash, chat, was, problem) {
  const claim = (from, to) => env.DB.prepare('UPDATE bot SET told = ?, message = NULL WHERE hash = ? AND told = ?').bind(to, hash, from).run();
  if (!(await claim(was, problem)).meta.changes) return;
  try {
    const { message_id } = await say(env, chat, '⚠️ ' + TEXT[problem]);
    await env.DB.prepare('UPDATE bot SET message = ? WHERE hash = ?').bind(message_id, hash).run();
  } catch (e) {
    await claim(problem, was); // again at the next report
    if (e.blocked) await forget(env, chat); // the player blocked the bot on Telegram
  }
}

// from the bot, every 5 minutes and when something changes: {problem: '' or a key of TEXT, stopped: true = on purpose}
export async function status(env, b, key, owner) {
  const { id } = await owner(env, key), hash = await sha(key), stopped = b.stopped === true;
  const problem = b.problem !== 'silent' && Object.hasOwn(TEXT, b.problem ?? '') ? b.problem : '';
  const old = await env.DB.prepare(`INSERT INTO bot (hash, account, seen) VALUES (?1, ?2, ?3) ON CONFLICT DO UPDATE SET seen = ?3
    RETURNING told, message, (SELECT telegram FROM account WHERE id = ?2) AS chat`).bind(hash, id, stopped ? 0 : Date.now()).first();
  if (stopped) { if (old.told) await env.DB.prepare("UPDATE bot SET told = '' WHERE hash = ?").bind(hash).run() }
  else if (problem && (!old.told || old.told === 'silent')) { if (on(env) && old.chat) await warn(env, hash, old.chat, old.told, problem) }
  else if (!problem && old.told) {
    await env.DB.prepare("UPDATE bot SET told = '', message = NULL WHERE hash = ?").bind(hash).run();
    // no new message, that would only disturb: the old one says that it is solved
    if (on(env) && old.chat && old.message) await telegram(env, 'editMessageText', { chat_id: old.chat, message_id: old.message, text: `✅ This is over: the bot has no problem any more.\n\nIt was: ${TEXT[old.told]}` }).catch(() => { });
  }
  return {};
}

// every 5 minutes: bots that should run but are not heard from. Not when all cities of the player are paused.
export async function silence(env) {
  if (!on(env)) return;
  const t = Date.now();
  const { results } = await env.DB.prepare(`SELECT b.hash, a.telegram, a.admin, a.sub FROM bot b JOIN account a ON a.id = b.account
    WHERE b.seen > ?1 AND b.seen < ?2 AND b.told = '' AND a.telegram IS NOT NULL AND a.silent = 1
      AND (NOT EXISTS (SELECT 1 FROM city WHERE account = a.id) OR EXISTS (SELECT 1 FROM city WHERE account = a.id AND paused >= 0 AND paused <= ?3))
    ORDER BY b.seen DESC LIMIT 200`).bind(t - OLD, t - SILENT, t / 1000).all();
  for (const b of results.filter(b => !pays(env) || paid(b)).slice(0, 10)) await warn(env, b.hash, b.telegram, '', 'silent');
}

const show = me => ({ on: !!me.telegram, silent: !!me.silent });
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
  async '/telegram/test'(env, b, me) {
    if (!on(env) || !me.telegram) throw new Fail(400, 'telegram');
    await say(env, me.telegram, 'This is a test. Warnings about your bot will look like this.');
    return {};
  },
};

// messages that people send to the bot on Telegram
export async function hook(env, req) {
  if (!on(env) || !same(req.headers.get('X-Telegram-Bot-Api-Secret-Token') ?? '', await hookSecret(env))) return new Response(null, { status: 403 });
  const m = (await req.json().catch(() => null))?.message, chat = m?.chat?.type === 'private' && String(m.chat.id), text = String(m?.text ?? '');
  if (chat) {
    const code = text.trim().toUpperCase().match(/^(?:\/START )?([A-Z0-9]{4})-?([A-Z0-9]{4})$/);
    let answer = 'To get warnings here, open the City planner, go to your account and choose Connect Telegram. Then send me the code that you see there. It works for 15 minutes.';
    if (code && !(await env.TRIES.limit({ key: 'telegram:' + chat })).success) answer = 'Too many tries. Wait a minute and try again.';
    else if (code) {
      const r = await env.DB.prepare('UPDATE account SET telegram = ?, telegram_code = NULL WHERE telegram_code = ? AND telegram_until > ? RETURNING name').bind(chat, await sha(`${code[1]}-${code[2]}`), Date.now()).first();
      if (r) answer = `Connected to the City planner account ${r.name}. You get a message here when your bot has a problem that it cannot solve. Send /stop to end that.`;
    } else if (text === '/stop') { await forget(env, chat); answer = 'Stopped. You get no more warnings here.' }
    await say(env, chat, answer).catch(() => { });
  }
  return new Response(null); // always good, else Telegram sends it again
}
