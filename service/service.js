// Accounts and city settings of the Age of Origin city planner (Cloudflare Worker with a D1 database).
// Never stores game logins, e-mail addresses or readable passwords.
import { LOGINS, clean, problems } from '../public/schema.js';
import { Fail, PAY, paid, pays, refresh, state, stopAll } from './pay.js';

const DAYS = 90, MAX_CITIES = 20, MAX_NEW = 100, MAX_PAUSE = 43200; // days a login lasts, cities per account, new accounts per day, minutes
const now = () => new Date().toISOString();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const random = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const sha = async t => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)));

function text(x, pattern, code) {
  const t = String(x ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
  if (!pattern.test(t)) throw new Fail(400, code);
  return t;
}
const userName = x => text(x, /^[\p{L}\p{N}_.-]{3,24}$/u, 'name');
const cityName = x => text(x, /^[^\p{C}"\\<>]{1,30}$/u, 'city_name');
const loginName = x => text(x, /^[^\p{C}"\\<>@]{0,30}$/u, 'login_name'); // no e-mail addresses
// The browser stretches the password (PBKDF2, 600,000 rounds) and sends only the result.
const password = x => text(x, /^[0-9a-f]{64}$/, 'password');
const lock = (salt, pass) => sha(salt + ':' + pass);
const same = (a, b) => { let d = a.length ^ b.length; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0 };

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
  paused: c.paused > 0 && c.paused * 1000 <= Date.now() ? 0 : c.paused });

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
  async '/me'(env, b, me) {
    const { results } = await env.DB.prepare('SELECT * FROM city WHERE account = ? ORDER BY name_key, nation').bind(me.id).all();
    return { name: me.name, admin: !!me.admin, bot: !!me.bot_key, cities: results.map(show), pay: await state(env, me, b.paid === true) };
  },
  async '/logout'(env, b, me) {
    await env.DB.prepare('DELETE FROM session WHERE hash = ?').bind(me.session).run();
    return {};
  },
  // add (no id) or change a city
  async '/city'(env, b, me) {
    const name = cityName(b.name), nation = b.nation, config = clean(b.config), kind = b.login?.kind ?? '', login = loginName(b.login?.name);
    if (!Number.isInteger(nation) || nation < 1 || nation > 99999) throw new Fail(400, 'nation');
    if (!LOGINS.some(l => l[0] === kind)) throw new Fail(400, 'login_name');
    if (problems(config).length) throw new Fail(400, 'config');
    const id = b.id ? String(b.id) : crypto.randomUUID(), t = now();
    const twin = await env.DB.prepare('SELECT 1 FROM city WHERE account = ? AND name_key = ? AND nation = ? AND id <> ?').bind(me.id, name.toLowerCase(), nation, id).first();
    if (twin) throw new Fail(409, 'twin');
    const q = b.id
      ? env.DB.prepare('UPDATE city SET name = ?3, name_key = ?4, nation = ?5, config = ?6, updated = ?7, login_kind = ?8, login_name = ?9 WHERE id = ?1 AND account = ?2 RETURNING *')
      : env.DB.prepare(`INSERT INTO city (id, account, name, name_key, nation, config, updated, login_kind, login_name) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9
          WHERE (SELECT count(*) FROM city WHERE account = ?2) < ${MAX_CITIES} RETURNING *`);
    const r = await q.bind(id, me.id, name, name.toLowerCase(), nation, JSON.stringify(config), t, kind, login).first();
    if (!r) throw b.id ? new Fail(404, 'gone') : new Fail(409, 'full');
    return show(r);
  },
  // pause the bot for a city, at once: minutes = a number, null = until it is switched on again, 0 = switch it on
  async '/city/pause'(env, b, me) {
    const m = b.minutes;
    if (m !== null && !(Number.isInteger(m) && m >= 0 && m <= MAX_PAUSE)) throw new Fail(400, 'minutes');
    const r = await env.DB.prepare('UPDATE city SET paused = ? WHERE id = ? AND account = ? RETURNING *')
      .bind(m === null ? -1 : m && Math.floor(Date.now() / 1000) + m * 60, String(b.id), me.id).first();
    if (!r) throw new Fail(404, 'gone');
    return show(r);
  },
  async '/city/delete'(env, b, me) {
    await env.DB.prepare('DELETE FROM city WHERE id = ? AND account = ?').bind(String(b.id), me.id).run();
    return {};
  },
  // a new key for the bot; the old one stops working
  async '/key'(env, b, me) {
    const key = 'aoo_' + random(24);
    await env.DB.prepare('UPDATE account SET bot_key = ? WHERE id = ?').bind(await sha(key), me.id).run();
    return { key };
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
    await env.DB.batch(['DELETE FROM city WHERE account = ?', 'DELETE FROM session WHERE account = ?', 'DELETE FROM account WHERE id = ?'].map(q => env.DB.prepare(q).bind(a.id)));
    return {};
  },
};

// the bot: its own cities, or those of everybody with the key of an admin.
// Without a subscription a city is paused; paid tells why.
async function bot(env, key) {
  const a = await env.DB.prepare('SELECT id, name, admin FROM account WHERE bot_key = ?').bind(await sha(key)).first();
  if (!a) throw new Fail(401, 'key');
  const { results } = await env.DB.prepare(`SELECT c.*, a.name AS owner FROM city c JOIN account a ON a.id = c.account
    WHERE ?1 = 1 OR c.account = ?2 ORDER BY c.name_key, c.nation`).bind(a.admin, a.id).all();
  let ok = () => true;
  if (pays(env)) {
    const { results: accounts } = await env.DB.prepare(`SELECT id, admin, customer, sub, checked FROM account a
      WHERE (?1 = 1 OR id = ?2) AND EXISTS (SELECT 1 FROM city WHERE account = a.id)`).bind(a.admin, a.id).all();
    await refresh(env, accounts);
    const on = new Set(accounts.filter(paid).map(x => x.id));
    ok = c => on.has(c.account);
  }
  return { account: a.name, all: !!a.admin, cities: results.map(c => ({ ...show(c), owner: c.owner, paid: ok(c), ...(!ok(c) && { paused: -1 }) })) };
}

export default {
  async fetch(req, env) {
    // public/ is served by Cloudflare itself; only the other paths come here
    const { pathname, origin } = new URL(req.url), ip = req.headers.get('CF-Connecting-IP') ?? '';
    const isBot = pathname === '/bot/cities', head = { 'Cache-Control': 'no-store' };
    if (!isBot && req.headers.get('Origin') !== origin) return new Response(null, { status: 403 });
    try {
      const open = Object.hasOwn(OPEN, pathname) && OPEN[pathname], path = Object.hasOwn(PATHS, pathname) && PATHS[pathname];
      if (req.method !== 'POST' || !(isBot || open || path)) throw new Fail(404, 'path');
      if (!(await env.CALLS.limit({ key: ip })).success) throw new Fail(429, 'busy');
      const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer /, '');
      if (isBot) return Response.json(await bot(env, token), { headers: head });
      const t = await req.text();
      if (t.length > 8000) throw new Fail(413, 'large');
      let b;
      try { b = JSON.parse(t) } catch { }
      if (!b || typeof b !== 'object') throw new Fail(400, 'json');
      if (open || b.old || b.pass) { // every try at a password: few per address and per name
        for (const key of ['ip:' + ip, 'name:' + String(b.name ?? token).toLowerCase().slice(0, 80)]) if (!(await env.TRIES.limit({ key })).success) throw new Fail(429, 'busy');
      }
      if (open) return Response.json(await open(env, b), { headers: head });
      const session = await sha(token);
      const me = await env.DB.prepare('SELECT a.id, a.name, a.admin, a.bot_key, a.customer, a.sub, a.checked, s.hash AS session FROM session s JOIN account a ON a.id = s.account WHERE s.hash = ? AND s.until > ?').bind(session, Date.now()).first();
      if (!me) throw new Fail(401, 'session');
      return Response.json(await path(env, b, me, origin), { headers: head });
    } catch (e) {
      if (!(e instanceof Fail)) console.error(e);
      return Response.json({ error: e instanceof Fail ? e.message : 'service' }, { status: e instanceof Fail ? e.status : 500, headers: head });
    }
  }
};
