// Accounts and city settings of City Watch, for Age of Origins (Cloudflare Worker with a D1 database).
// Never stores game logins, e-mail addresses or readable passwords.
import { LOGINS, PATHS as SETTINGS, clean, cleanFound, cleanWorld, counts, equal, get, merge, problems, put, worldProblem } from '../public/schema.js';
import { commands, outcome, overdue } from './commands.js';
import { random, same, sha } from './crypto.js';
import { change } from './change.js';
import { WORDS } from './words.js';
import { Fail, NTH, PAY, covers, paid, pays, refresh, state, stopAll } from './pay.js';
import { TELEGRAM, event, hook, silence, status, state as warnings } from './telegram.js';

const DAYS = 90, MAX_CITIES = 20, MAX_NEW = 100, MAX_PAUSE = 43200, MAX_COMPUTERS = 10; // days a login lasts, cities per account, new accounts per day, minutes, linked computers per account
const now = () => new Date().toISOString();

function text(x, pattern, code) {
  const t = String(x ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
  if (!pattern.test(t)) throw new Fail(400, code);
  return t;
}
const userName = x => text(x, /^[\p{L}\p{N}_.-]{3,24}$/u, 'name');
const cityName = x => text(x, /^[^\p{C}"\\<>]{1,30}$/u, 'city_name');
const loginName = x => text(x, /^[^\p{C}"\\<>@]{0,30}$/u, 'login_name'); // no e-mail addresses
// The browser stretches the password (PBKDF2, 600,000 rounds) and sends only the result.
const linkCode = x => text(x, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/, 'link');
const password = x => text(x, /^[0-9a-f]{64}$/, 'password');
const lock = (salt, pass) => sha(salt + ':' + pass);

async function login(env, account) {
  const token = random(32), t = Date.now();
  await env.DB.batch([env.DB.prepare('DELETE FROM session WHERE until < ?').bind(t),
    env.DB.prepare('INSERT INTO session VALUES (?, ?, ?)').bind(await sha(token), account, t + DAYS * 864e5)]);
  return { token };
}
async function find(env, name, pass) {
  const a = await env.DB.prepare('SELECT * FROM account WHERE name_key = ?').bind(name.toLowerCase()).first();
  if (!a || !same(a.hash, await lock(a.salt, pass))) throw new Fail(403, 'login');
  return a;
}
const show = c => ({ id: c.id, name: c.name, nation: c.nation, config: clean(JSON.parse(c.config)), updated: c.updated, login: { kind: c.login_kind, name: c.login_name },
  paused: c.paused > 0 && c.paused * 1000 <= Date.now() ? 0 : c.paused, chosen: c.chosen > 0, today: JSON.parse(c.today) });

async function pause(env, { id, minutes: m }, account) {
  if (m !== null && !(Number.isInteger(m) && m >= 0 && m <= MAX_PAUSE)) throw new Fail(400, 'minutes');
  const r = await env.DB.prepare('UPDATE city SET paused = ? WHERE id = ? AND account = ? RETURNING *')
    .bind(m === null ? -1 : m && Math.floor(Date.now() / 1000) + m * 60, String(id), account).first();
  if (!r) throw new Fail(404, 'gone');
  return r;
}

// The world scan: one row per account and world (nation number), for all its cities there.
const worlds = async (env, account) => (await env.DB.prepare(`SELECT DISTINCT c.nation, w.config, w.updated FROM city c LEFT JOIN world w ON w.account = c.account AND w.nation = c.nation
  WHERE c.account = ? ORDER BY c.nation`).bind(account).all()).results.map(w => ({ nation: w.nation, config: cleanWorld(JSON.parse(w.config ?? '{}')), updated: w.updated ?? '' }));
async function inWorld(env, b, account) {
  if (!Number.isInteger(b.nation) || !await env.DB.prepare('SELECT 1 FROM city WHERE account = ? AND nation = ?').bind(account, b.nation).first()) throw new Fail(409, 'gone');
}
// updated: the moment of the settings that were changed; somebody else saved in the meantime: 'changed_world'
async function saveWorld(env, b, account) {
  await inWorld(env, b, account);
  const config = cleanWorld(b.config), t = now();
  if (worldProblem(config)) throw new Fail(400, 'config');
  const r = await env.DB.prepare(`INSERT INTO world (account, nation, config, updated) VALUES (?1, ?2, ?3, ?4)
    ON CONFLICT DO UPDATE SET config = ?3, updated = ?4 WHERE updated = ?5 RETURNING updated`).bind(account, b.nation, JSON.stringify(config), t, String(b.updated ?? '')).first();
  if (!r) throw new Fail(409, 'changed_world');
  return { nation: b.nation, config, updated: t };
}

// without a login
const OPEN = {
  async '/register'(env, b) {
    const name = userName(b.name), pass = password(b.pass), salt = random(16), id = crypto.randomUUID(), recovery = random(10), t = now();
    const r = await env.DB.prepare(`INSERT INTO account (id, name, name_key, salt, hash, recovery, made) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7
      WHERE (SELECT count(*) FROM account WHERE made >= ?8) < ${MAX_NEW} ON CONFLICT DO NOTHING`)
      .bind(id, name, name.toLowerCase(), salt, await lock(salt, pass), await sha(recovery), t, t.slice(0, 10)).run();
    if (!r.meta.changes) throw new Fail(409, await env.DB.prepare('SELECT 1 FROM account WHERE name_key = ?').bind(name.toLowerCase()).first() ? 'taken' : 'busy');
    return { ...await login(env, id), recovery };
  },
  async '/login'(env, b) { return login(env, (await find(env, userName(b.name), password(b.pass))).id) },
  // forgotten password: the recovery code works once and is replaced
  async '/recover'(env, b) {
    const name = userName(b.name), pass = password(b.pass), salt = random(16), recovery = random(10);
    const a = await env.DB.prepare('UPDATE account SET salt = ?, hash = ?, recovery = ? WHERE name_key = ? AND recovery = ? RETURNING id')
      .bind(salt, await lock(salt, pass), await sha(recovery), name.toLowerCase(), await sha(String(b.code ?? '').toLowerCase().replace(/[^0-9a-f]/g, ''))).first();
    if (!a) throw new Fail(403, 'code');
    await env.DB.prepare('DELETE FROM session WHERE account = ?').bind(a.id).run();
    return { ...await login(env, a.id), recovery };
  },
};

// with a login; me = the account
const PATHS = {
  ...PAY,
  ...TELEGRAM,
  async '/me'(env, b, me) {
    const { results } = await env.DB.prepare('SELECT * FROM city WHERE account = ? ORDER BY name_key, nation').bind(me.id).all();
    const { n } = await env.DB.prepare('SELECT count(*) AS n FROM computer WHERE account = ?').bind(me.id).first();
    return { name: me.name, lang: me.lang, admin: !!me.admin, bot: !!me.bot_key, computers: n, cities: results.map(show), worlds: await worlds(env, me.id), pay: await state(env, me, b.paid === true), telegram: warnings(env, me) };
  },
  async '/lang'(env, b, me) {
    if (!Object.hasOwn(WORDS, b.lang)) throw new Fail(400, 'lang');
    await env.DB.prepare('UPDATE account SET lang = ? WHERE id = ?').bind(b.lang, me.id).run();
    return {};
  },
  async '/logout'(env, b, me) {
    await env.DB.prepare('DELETE FROM session WHERE hash = ?').bind(me.session).run();
    return {};
  },
  // add (no id) or change a city. was: the settings as the page got them; then only what differs from
  // those is changed, so that a change from the bot's window in the meantime stays
  async '/city'(env, b, me) {
    const name = cityName(b.name), nation = b.nation, kind = b.login?.kind ?? '', login = loginName(b.login?.name);
    if (!Number.isInteger(nation) || nation < 1 || nation > 99999) throw new Fail(400, 'nation');
    if (!LOGINS.some(l => l[0] === kind)) throw new Fail(400, 'login_name');
    if (problems(clean(b.config)).length) throw new Fail(400, 'config');
    const id = b.id ? String(b.id) : crypto.randomUUID(), t = now();
    const twin = await env.DB.prepare('SELECT 1 FROM city WHERE account = ? AND name_key = ? AND nation = ? AND id <> ?').bind(me.id, name.toLowerCase(), nation, id).first();
    if (twin) throw new Fail(409, 'twin');
    if (b.id) return show(await change(env, id, me.id, now => {
      const config = b.was ? merge(now, b.was, b.config) : clean(b.config);
      if (problems(config).length) throw new Fail(409, 'newer');
      return config;
    }, { name, name_key: name.toLowerCase(), nation, login_kind: kind, login_name: login }));
    const q = env.DB.prepare(`INSERT INTO city (id, account, name, name_key, nation, config, updated, login_kind, login_name, chosen) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ${Date.now()}
          WHERE (SELECT count(*) FROM city WHERE account = ?2) < ${MAX_CITIES} RETURNING *`);
    const r = await q.bind(id, me.id, name, name.toLowerCase(), nation, JSON.stringify(clean(b.config)), t, kind, login).first();
    if (!r) throw new Fail(409, 'full');
    return { ...show(r), pay: await state(env, me, true) };
  },
  async '/world'(env, b, me) { return saveWorld(env, b, me.id) },
  async '/world/found'(env, b, me) {
    const r = await env.DB.prepare('SELECT found FROM world WHERE account = ? AND nation = ?').bind(me.id, Number(b.nation)).first();
    return cleanFound(JSON.parse(r?.found ?? '{}'));
  },
  // pause the bot for a city, at once: minutes = a number, null = until it is switched on again, 0 = switch it on
  async '/city/pause'(env, b, me) { return show(await pause(env, b, me.id)) },
  // pay for this city or not; a city that is not chosen gives its place to another one
  async '/city/choose'(env, b, me) {
    if (typeof b.chosen !== 'boolean') throw new Fail(400, 'chosen');
    const r = await env.DB.prepare('UPDATE city SET chosen = CASE WHEN ?1 = 0 THEN 0 WHEN chosen > 0 THEN chosen ELSE ?1 END WHERE id = ?2 AND account = ?3')
      .bind(b.chosen ? Date.now() : 0, String(b.id), me.id).run();
    if (!r.meta.changes) throw new Fail(404, 'gone');
    return { pay: await state(env, me, true) };
  },
  async '/city/delete'(env, b, me) {
    await env.DB.prepare('DELETE FROM city WHERE id = ? AND account = ?').bind(String(b.id), me.id).run();
    return { pay: await state(env, me, true) };
  },
  // a new key for the bot; the old one stops working
  async '/key'(env, b, me) {
    const key = 'aoo_' + random(24);
    await env.DB.batch([env.DB.prepare('DELETE FROM bot WHERE hash = ?').bind(me.bot_key ?? ''),
      env.DB.prepare('UPDATE account SET bot_key = ? WHERE id = ?').bind(await sha(key), me.id)]);
    return { key };
  },
  // the code that a bot shows: allow: true or false; without it, only look whether the code is still good
  async '/link'(env, b, me) {
    const code = linkCode(b.code), t = Date.now(), open = 'WHERE code = ? AND account IS NULL AND until > ?';
    const ok = b.allow === true ? (await env.DB.prepare(`UPDATE link SET account = ? ${open}`).bind(me.id, code, t).run()).meta.changes
      : b.allow === false ? (await env.DB.prepare(`DELETE FROM link ${open}`).bind(code, t).run()).meta.changes
      : await env.DB.prepare(`SELECT 1 FROM link ${open}`).bind(code, t).first();
    if (!ok) throw new Fail(410, 'link');
    return {};
  },
  // all linked computers; the key made by hand stays
  async '/unlink'(env, b, me) {
    await env.DB.batch(['DELETE FROM bot WHERE account = ?1 AND hash IN (SELECT hash FROM computer WHERE account = ?1)', 'DELETE FROM computer WHERE account = ?', 'DELETE FROM link WHERE account = ?'].map(q => env.DB.prepare(q).bind(me.id)));
    return {};
  },
  async '/password'(env, b, me) {
    const a = await find(env, me.name, password(b.old)), salt = random(16);
    await env.DB.batch([env.DB.prepare('UPDATE account SET salt = ?, hash = ? WHERE id = ?').bind(salt, await lock(salt, password(b.pass)), a.id),
      env.DB.prepare('DELETE FROM session WHERE account = ? AND hash <> ?').bind(a.id, me.session)]);
    return {};
  },
  async '/account/delete'(env, b, me) {
    const a = await find(env, me.name, password(b.pass));
    if (a.customer) await stopAll(env, a.customer);
    await env.DB.batch(['DELETE FROM city WHERE account = ?', 'DELETE FROM world WHERE account = ?', 'DELETE FROM bot WHERE account = ?', 'DELETE FROM event WHERE account = ?', 'DELETE FROM computer WHERE account = ?', 'DELETE FROM link WHERE account = ?', 'DELETE FROM session WHERE account = ?', 'DELETE FROM account WHERE id = ?'].map(q => env.DB.prepare(q).bind(a.id)));
    return {};
  },
};

// Linking a computer: the bot thinks up a code and a secret and shows the code, its user allows that code
// on the page, and the bot picks up a key with the secret.
const BOT = {
  async '/bot/link'(env, b) {
    const code = linkCode(b.code), secret = await sha(text(b.secret, /^[\w-]{32,128}$/, 'secret')), t = Date.now();
    const seconds = Number.isInteger(b.expires) ? Math.min(900, Math.max(60, b.expires)) : 600;
    const [, r] = await env.DB.batch([env.DB.prepare('DELETE FROM link WHERE until < ?').bind(t),
      env.DB.prepare('INSERT INTO link (code, secret, until) VALUES (?, ?, ?) ON CONFLICT DO NOTHING').bind(code, secret, t + seconds * 1000)]);
    if (!r.meta.changes) throw new Fail(409, 'link'); // the bot takes another code
    return { expires: seconds };
  },
  async '/bot/link/claim'(env, b) {
    const secret = await sha(String(b.secret ?? '')), t = Date.now();
    const got = await env.DB.prepare('DELETE FROM link WHERE secret = ? AND account IS NOT NULL AND until > ? RETURNING account').bind(secret, t).first();
    if (!got) {
      if (await env.DB.prepare('SELECT 1 FROM link WHERE secret = ? AND until > ?').bind(secret, t).first()) return { status: 'waiting' };
      throw new Fail(410, 'link');
    }
    const key = 'aoo_' + random(24);
    await env.DB.batch([env.DB.prepare('INSERT INTO computer VALUES (?, ?, ?)').bind(await sha(key), got.account, t),
      env.DB.prepare(`DELETE FROM computer WHERE account = ?1 AND hash NOT IN (SELECT hash FROM computer WHERE account = ?1 ORDER BY made DESC LIMIT ${MAX_COMPUTERS})`).bind(got.account)]);
    return { status: 'ok', key };
  },
  // Settings changed in the window of the bot: changes = {path: [before, after]}, age = seconds since then.
  // Was a setting changed here too, then the newest counts; kept = the ones that stay as they are here.
  // Only cities of the account itself, also for an admin.
  async '/bot/city'(env, b, token) {
    const a = await keyOwner(env, token), changes = b.changes && typeof b.changes === 'object' ? Object.entries(b.changes) : [];
    if (!(Number.isInteger(b.age) && b.age >= 0) || !changes.length) throw new Fail(400, 'json');
    const def = clean();
    for (const [path, v] of changes) {
      const kind = x => Array.isArray(x) ? 'list' : typeof x;
      if (!SETTINGS.includes(path) || !Array.isArray(v) || v.length !== 2 || kind(v[1]) !== kind(get(def, path) ?? 0)) throw new Fail(400, 'config');
    }
    const made = Date.now() - b.age * 1000;
    let kept = [];
    try {
      await change(env, String(b.id), a.id, (config, c) => {
        const fit = (path, v) => { const x = clean(config); put(x, path, v); return get(clean(x), path) };
        let any = false;
        kept = [];
        for (const [path, [before, after]] of changes) {
          const here = get(config, path), next = fit(path, after);
          if (equal(here, next)) continue;
          if (!equal(here, fit(path, before)) && Date.parse(c.updated) > made) kept.push(path);
          else { put(config, path, next); any = true }
        }
        if (any && problems(config).length) throw new Fail(400, 'config');
        return any && config;
      });
    } catch (e) {
      // 409 and not 404: that is what a site without this path answers
      throw e instanceof Fail && e.message === 'gone' ? new Fail(409, 'gone') : e;
    }
    return { kept };
  },
  // the same as /city/pause, from the window of the bot
  async '/bot/pause'(env, b, token) {
    const a = await keyOwner(env, token);
    try { return { paused: show(await pause(env, b, a.id)).paused } } catch (e) { throw e.message === 'gone' ? new Fail(409, 'gone') : e }
  },
  // How often the bot did today what is limited per day (bot/counters.py there): cities = [{id, day, counts}].
  // Only cities of the account itself, as /bot/city.
  async '/bot/today'(env, b, token) {
    const a = await keyOwner(env, token), list = Array.isArray(b.cities) ? b.cities.slice(0, MAX_CITIES) : [];
    const rows = list.filter(c => c && /^\d{4}-\d\d-\d\d$/.test(c.day)).map(c => env.DB.prepare('UPDATE city SET today = ? WHERE id = ? AND account = ?')
      .bind(JSON.stringify({ day: String(c.day), at: Date.now(), counts: counts(c.counts) }), String(c.id), a.id));
    if (!rows.length) throw new Fail(400, 'json');
    await env.DB.batch(rows);
    return {};
  },
  // the world scan: its settings from the window of the bot, and what it found. Only worlds of the account itself
  async '/bot/world'(env, b, token) { return saveWorld(env, b, (await keyOwner(env, token)).id) },
  async '/bot/world/found'(env, b, token) {
    const a = await keyOwner(env, token);
    await inWorld(env, b, a.id);
    await env.DB.prepare('INSERT INTO world (account, nation, found) VALUES (?1, ?2, ?3) ON CONFLICT DO UPDATE SET found = ?3').bind(a.id, b.nation, JSON.stringify(cleanFound(b.found))).run();
    return {};
  },
  async '/bot/status'(env, b, token) { return status(env, b, token, keyOwner) },
  async '/bot/commands'(env, b, token) { return commands(env, b, token, await sha(token), keyOwner) },
  async '/bot/command'(env, b, token) { return outcome(env, b, token, keyOwner) },
  async '/bot/event'(env, b, token) { return event(env, b, token, keyOwner) },
};

// whose key this is; admin only for the key that an admin made by hand, never for a linked computer
async function keyOwner(env, key) {
  const a = await env.DB.prepare(`SELECT id, name, admin, lang FROM account WHERE bot_key = ?1
    UNION ALL SELECT a.id, a.name, 0, a.lang FROM computer k JOIN account a ON a.id = k.account WHERE k.hash = ?1`).bind(await sha(key)).first();
  if (!a) throw new Fail(401, 'key');
  return a;
}
// the cities for the bot: its own, or those of everybody for an admin.
// A city that is not paid for is paused and its settings stay here; paid tells why.
async function bot(env, key) {
  const a = await keyOwner(env, key);
  const { results } = await env.DB.prepare(`SELECT c.*, a.name AS owner FROM (SELECT *, ${NTH} FROM city) c JOIN account a ON a.id = c.account
    WHERE ?1 = 1 OR c.account = ?2 ORDER BY c.name_key, c.nation`).bind(a.admin, a.id).all();
  let ok = () => true;
  if (pays(env)) {
    const { results: accounts } = await env.DB.prepare(`SELECT id, admin, customer, sub, checked FROM account a
      WHERE (?1 = 1 OR id = ?2) AND EXISTS (SELECT 1 FROM city WHERE account = a.id)`).bind(a.admin, a.id).all();
    await refresh(env, accounts);
    const of = new Map(accounts.map(x => [x.id, x]));
    ok = c => covers(of.get(c.account), c);
  }
  return { account: a.name, lang: a.lang, all: !!a.admin, worlds: await worlds(env, a.id), cities: results.map(c => ({ ...show(c), owner: c.owner, paid: ok(c), ...(!ok(c) && { paused: -1, config: undefined }) })) };
}

// Updates of the bot, in KV: `release` = {version, sha256, size, runtime}, `file:<version>` = the zip.
// Only for accounts with a subscription.
async function release(env, key) {
  const a = await keyOwner(env, key), account = await env.DB.prepare('SELECT id, admin, customer, sub, checked FROM account WHERE id = ?').bind(a.id).first();
  if (pays(env)) await refresh(env, [account]);
  return { ok: !pays(env) || paid(account), latest: await env.RELEASES.get('release', 'json') };
}
async function version(env, key) {
  const { ok, latest } = await release(env, key);
  return ok && latest || {};
}
async function download(env, key) {
  const { ok, latest } = await release(env, key);
  if (!ok) throw new Fail(403, 'plan');
  const file = latest && await env.RELEASES.get('file:' + latest.version, 'stream');
  if (!file) throw new Fail(404, 'path');
  return new Response(file, { headers: { 'Content-Type': 'application/zip', 'Cache-Control': 'no-store' } });
}

// The program for a new player, in KV: `setup` = {version, sha256, size, parts} and the pieces `setup:<version>:0` and on,
// because one value holds at most 25 MiB. Without `setup` nothing is offered. No login needed.
const setup = env => env.RELEASES.get('setup', 'json');
async function installer(env) {
  const now = await setup(env);
  const part = i => env.RELEASES.get(`setup:${now.version}:${i}`, { type: 'stream', cacheTtl: 86400 }); // a piece never changes
  const first = now && await part(0);
  if (!first) throw new Fail(404, 'path');
  const { readable, writable } = new FixedLengthStream(now.size);
  (async () => {
    for (let i = 0; i < now.parts; i++) await (i ? await part(i) : first).pipeTo(writable, { preventClose: true });
    await writable.close();
  })().catch(e => { console.error(e); return writable.abort(e) }).catch(() => { }); // the browser then says that the download failed
  return new Response(readable, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="CityWatch-Setup.exe"', 'Cache-Control': 'no-store' } });
}

export default {
  async scheduled(event, env) { await Promise.all([silence(env), overdue(env)]) },
  async fetch(req, env) {
    // public/ is served by Cloudflare itself; only the other paths come here
    const { pathname, origin } = new URL(req.url), ip = req.headers.get('CF-Connecting-IP') ?? '';
    const isBot = pathname.startsWith('/bot/'), head = { 'Cache-Control': 'no-store' };
    if (pathname === '/bot/telegram' && req.method === 'POST') return hook(env, req);
    const free = req.method === 'GET' && { '/setup': 1, '/download': 1 }[pathname];
    if (!isBot && !free && req.headers.get('Origin') !== origin) return new Response(null, { status: 403 });
    try {
      if (free) {
        if (!(await env.CALLS.limit({ key: ip })).success) throw new Fail(429, 'busy');
        if (pathname === '/download') return await installer(env);
        const now = await setup(env);
        return Response.json(now ? { version: now.version, size: now.size } : {}, { headers: head });
      }
      const open = Object.hasOwn(OPEN, pathname) && OPEN[pathname], link = Object.hasOwn(BOT, pathname) && BOT[pathname], path = Object.hasOwn(PATHS, pathname) && PATHS[pathname];
      const read = { '/bot/cities': bot, '/bot/version': version }, file = pathname === '/bot/download';
      if (req.method !== (file ? 'GET' : 'POST') || !(file || Object.hasOwn(read, pathname) || link || open || path)) throw new Fail(404, 'path');
      if (!(await env.CALLS.limit({ key: ip })).success) throw new Fail(429, 'busy');
      const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer /, '');
      if (file) return await download(env, token);
      if (isBot && !link) return Response.json(await read[pathname](env, token), { headers: head });
      const t = await req.text();
      if (t.length > (['/bot/command', '/bot/world/found'].includes(pathname) ? 2e6 : 16000)) throw new Fail(413, 'large'); // a command can answer with a picture
      let b;
      try { b = JSON.parse(t) } catch { }
      if (!b || typeof b !== 'object') throw new Fail(400, 'json');
      if (open || b.old || b.pass || b.code) { // every try at a password or a code: few per address and per name
        for (const key of ['ip:' + ip, 'name:' + String(b.name ?? (token || ip)).toLowerCase().slice(0, 80)]) if (!(await env.TRIES.limit({ key })).success) throw new Fail(429, 'busy');
      }
      if (open || link) return Response.json(await (open || link)(env, b, token), { headers: head });
      const session = await sha(token);
      const me = await env.DB.prepare('SELECT a.id, a.name, a.admin, a.bot_key, a.customer, a.sub, a.checked, a.telegram, a.silent, a.events, a.lang, s.hash AS session FROM session s JOIN account a ON a.id = s.account WHERE s.hash = ? AND s.until > ?').bind(session, Date.now()).first();
      if (!me) throw new Fail(401, 'session');
      return Response.json(await path(env, b, me, origin), { headers: head });
    } catch (e) {
      if (!(e instanceof Fail)) console.error(e);
      return Response.json({ error: e instanceof Fail ? e.message : 'service' }, { status: e instanceof Fail ? e.status : 500, headers: head });
    }
  }
};
