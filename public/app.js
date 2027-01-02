import { COMMANDS, explain } from './commands.js';
import { GROUPS, GUIDES, advise } from './advice.js';
import { world, worldButtons, worldTexts } from './world.js';
import { LANGS, lang, locale, speak, t, wanted } from './lang.js';
import { LOGINS, PLANS, COUNTERS, ITEMS, LEVELS, SCORES, SECTIONS, KINDS, TASKS, battle, clean, cleanWorld, get, problems, put, total } from './schema.js';

const START = ['alliance_help', 'alliance_donate', 'gather', 'collect', 'ranking']; // switched on in a new city
const TEXT = {
  ...worldTexts,
  offline: 'No connection. Check your internet and try again.', service: 'Something went wrong on our side. Try again in a minute.',
  busy: 'Too many tries. Wait a minute and try again.', login: 'That user name and password do not match.', code: 'That user name and recovery code do not match.',
  name: 'A user name has 3 to 24 letters or digits, without spaces.', taken: 'That user name is taken. Pick another one.',
  city_name: 'Fill in the name of the city as it is in the game.', nation: 'Fill in the nation number, for example 123.', twin: 'You already have a city with this name in this nation.',
  card: 'The payment did not go through. Check your card under Card and invoices.', changed: 'Something changed in the meantime. Look at the price again.',
  pay: 'The payment service does not answer. Try again in a minute.', paid: 'You already have a subscription. Reload the page.',
  login_name: 'Use a nickname for your login, without @ or quotes. Never a password or an e-mail address.',
  telegram: 'Telegram does not answer. Try again in a minute.',
  link: 'This code was used already or is too old. Start again in the bot.',
  newer: 'These settings were changed in the bot in the meantime, and the two do not fit together. Reload the page.',
  minutes: 'Pause for at most 30 days, in whole hours and minutes.', full: 'You have the maximum of 20 cities.', gone: 'This city was removed on another device. Reload the page.', session: 'You are logged out. Log in again.',
};
const $ = id => document.getElementById(id);
let token = null, me = null, city = null, scan = null, dirty = false, mode = 'login', tab = 'Overview', picked = null, fresh = false; // the language last used on this device; just chosen, not in the account yet
try { token = localStorage.getItem('aoo-token'); picked = localStorage.getItem('aoo-lang') } catch { }

/* ---- small helpers ---- */
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k in e ? e[k] = v : e.setAttribute(k, v);
  e.append(...kids.filter(k => k != null));
  return e;
}
const message = e => t(TEXT[e.message] ?? TEXT.service);
async function call(path, body = {}) {
  let r;
  try {
    r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) }, body: JSON.stringify(body) });
  } catch { throw new Error('offline') }
  const data = await r.json().catch(() => ({ error: 'service' }));
  if (r.ok) return data;
  if (data.error === 'session') { keep(null); view() }
  throw new Error(data.error);
}
function keep(to) {
  token = to;
  if (!to) { me = city = null; dirty = false }
  try { to ? localStorage.setItem('aoo-token', to) : localStorage.removeItem('aoo-token') } catch { }
}
// The password itself never leaves the browser, only this key made from it.
async function stretch(name, pass) {
  const enc = x => new TextEncoder().encode(x), base = await crypto.subtle.importKey('raw', enc(pass.normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt: enc('aoo-cities:' + name.normalize('NFC').trim().toLowerCase()) }, base, 256);
  return [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function ask(text, yes) {
  $('ask-text').textContent = text; $('ask-yes').textContent = yes; $('ask').returnValue = '';
  $('ask').showModal();
  return new Promise(done => $('ask').addEventListener('close', () => done($('ask').returnValue === 'yes'), { once: true }));
}
$('ask-yes').onclick = () => $('ask').close('yes');
$('ask-no').onclick = () => $('ask').close('');
function secret(title, text, value) {
  $('secret-title').textContent = title; $('secret-text').textContent = text; $('secret-value').textContent = value; $('secret-copy').textContent = t('Copy');
  $('secret').showModal();
  return new Promise(done => $('secret').addEventListener('close', done, { once: true }));
}
$('secret-copy').onclick = async () => {
  try { await navigator.clipboard.writeText($('secret-value').textContent); $('secret-copy').textContent = t('Copied') }
  catch { getSelection().selectAllChildren($('secret-value')) }
};
$('secret-close').onclick = () => { $('secret').close(); $('secret-value').textContent = '' };
const shared = { el, t: (...x) => t(...x), call: (...x) => call(...x), message: e => message(e), locale: () => locale(), dirty: v => { dirty = v }, button: (...x) => button(...x) };
const leave = async () => !dirty || await ask(t('You have changes that are not saved. Throw them away?'), t('Throw away'));
addEventListener('beforeunload', e => dirty && e.preventDefault());

/* ---- log in ---- */
function setMode(m) {
  mode = m;
  $('enter-title').textContent = $('enter-go').textContent = t({ login: 'Log in', register: 'Create an account', recover: 'Set a new password' }[m]);
  $('code-row').hidden = m !== 'recover'; $('code').required = m === 'recover';
  $('pass-hint').hidden = m === 'login'; $('pass-label').textContent = t(m === 'recover' ? 'New password' : 'Password');
  $('pass').autocomplete = m === 'login' ? 'current-password' : 'new-password'; $('pass').minLength = m === 'login' ? 0 : 10;
  $('enter-error').textContent = '';
  document.querySelectorAll('[data-mode]').forEach(b => b.hidden = b.dataset.mode === m);
}
document.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => setMode(b.dataset.mode));
$('enter-form').onsubmit = async e => {
  e.preventDefault();
  const name = $('user').value.trim(), go = $('enter-go'), was = mode;
  go.disabled = true; $('enter-error').textContent = '';
  try {
    const r = await call('/' + was, { name, pass: await stretch(name, $('pass').value), ...(was === 'recover' && { code: $('code').value }) });
    keep(r.token); $('pass').value = $('code').value = '';
    await load();
    if (r.recovery) await secret(t('Your recovery code'), t('Write this down. It is the only way back in if you forget your password. It is shown once.'), r.recovery.match(/.{5}/g).join('-'));
    setMode('login');
    linking();
  } catch (err) { $('enter-error').textContent = message(err) }
  go.disabled = false;
};
function view() {
  $('wait').hidden = true; $('enter').hidden = !!me; $('account-open').hidden = !me; if (!me) scan = null; pages(); plan(); offer();
  if (me) $('account-open').textContent = me.name;
}
async function load() {
  const back = location.search === '?paid'; // from the payment page
  me = await call('/me', { paid: back }); city = scan = null;
  if (back) history.replaceState(null, '', '/');
  await language();
  view();
  open(me.cities[0] ?? null);
  if (back) show(PURCHASE); else await route();
}

/* ---- changes from elsewhere, such as the window of the bot: every minute, and when the page is looked at again ---- */
async function look() {
  if (!me || dirty || document.hidden || document.querySelector('dialog[open]')) return;
  const before = me, was = city;
  let r;
  try { r = await call('/me') } catch { return }
  if (me !== before || city !== was || dirty || document.querySelector('dialog[open]')) return; // something was done in the meantime
  const now = r.cities.find(c => c.id === city.id), other = city.id && (!now || now.updated !== me.cities.find(c => c.id === city.id)?.updated);
  me.cities = r.cities.map(c => Object.assign(me.cities.find(x => x.id === c.id) ?? {}, c));
  if (other) return open(now ?? me.cities[0] ?? null, true);
  me.worlds = r.worlds;
  if (now) Object.assign(city, { paused: now.paused, chosen: now.chosen, today: now.today });
  list(); pause(); today();
}
setInterval(look, 60000);
document.addEventListener('visibilitychange', look);

/* ---- the program for Windows: only when there is one ---- */
let setup = {};
function offer() { // at the top until a computer is connected, always under the account
  $('get').hidden = !setup.version || !!me?.computers || !!me?.bot; $('get-again').hidden = !setup.version;
  if (setup.version) for (const e of document.querySelectorAll('.get-text')) e.textContent = t('Version {0}, {1}', setup.version,
    Math.round(setup.size / 1e6).toLocaleString(locale(), { style: 'unit', unit: 'megabyte' }));
}
fetch('/setup').then(r => r.ok ? r.json() : {}).then(r => { setup = r; offer() }).catch(() => { });

/* ---- subscription ---- */
function plan() {
  const free = !!me?.pay?.free, p = free ? { until: 0, unpaid: [] } : me?.pay; // a free account sees what a new player sees, but cannot press anything
  $('plan-error').textContent = ''; $('plan-free').hidden = !free;
  due();
  if (!p) return;
  const missing = me.cities.filter(c => p.places && p.unpaid.includes(c.id)), chosen = me.cities.filter(c => c.chosen).length, cities = Math.max(1, chosen);
  $('prices').hidden = p.late || !!p.until; $('plan-more').hidden = !missing.length;
  $('prices-rows').replaceChildren(...PLANS.month.tiers.map(([most], i, all) => el('tr', {}, el('th', { scope: 'row' }, most === Infinity ? t('{0} or more', all[i - 1][0] + 1) : t('{0} to {1}', i ? all[i - 1][0] + 1 : 1, most)),
    ...Object.values(PLANS).map(({ tiers }) => el('td', {}, euro(tiers[i][1]))))));
  $('choose').hidden = !me.cities.length;
  $('choose-list').replaceChildren(...me.cities.map(c => el('label', { className: 'check' }, el('input', { type: 'checkbox', checked: c.chosen, disabled: free, onchange: e => pick(c, e.target.checked) }),
    el('span', {}, c.name, el('small', {}, t(works(c) || !p.until ? 'Nation #{0}' : 'Nation #{0}, not paid', c.nation))))));
  const date = new Date(p.until * 1000).toLocaleDateString(locale(), { dateStyle: 'long' });
  $('plan-text').textContent = p.late ? t('Your last payment did not go through, so the bot does nothing in your cities. Change your card to go on.')
    : p.until ? (p.ending ? t('Your subscription ends on {0}. You will not be charged again.', date) : t('Your subscription renews on {0} for {1}.', date, euro(total(p.plan, p.next)))) + ' ' + t('Cities paid for: {0}.', p.places)
    : t('The bot only works on cities with a subscription. It renews by itself until you cancel. You can do that here at any time, and keep the time you paid for.');
  const b = (text, run, main) => el('button', { type: 'button', className: main ? 'main' : '', disabled: free, onclick: () => paying(run) }, t(text));
  const stop = b('Cancel subscription', async () => {
    if (await ask(p.late ? t('Cancel your subscription?') : t('Cancel your subscription? The bot goes on until {0}. You will not be charged again.', date), t('Cancel subscription'))) me.pay = await call('/pay/stop', { stop: true });
  });
  const card = b('Card and invoices', () => away('/pay/card'), p.late);
  $('plan-more').replaceChildren(t('The bot does nothing yet in these cities, because they are not paid for: {0}.', missing.map(c => c.name).join(', ')), ' ', b('Pay for these cities', () => more(p, date), true));
  $('plan-buttons').replaceChildren(...p.late ? [card, stop] : p.ending ? [b('Keep my subscription', async () => { me.pay = await call('/pay/stop', { stop: false }) }, true), card]
    : p.until ? [stop, card] : me.cities.length && !chosen ? [el('p', {}, t('Choose at least one city.'))] : [el('p', {}, t('Number of cities you pay for now: {0}', cities)), ...Object.entries(PLANS).map(([key, { months }]) =>
      b(t(months === 1 ? '{0} every month' : '{0} every {1} months', euro(total(key, cities)), months), () => away('/pay', { plan: key }), true))]);
}
const works = c => !me.pay || me.pay.free || c.chosen && !me.pay.unpaid.includes(c.id); // does the bot work on this city, as far as paying goes?
async function pick(c, chosen) { // works at once
  const p = me.pay;
  await paying(async () => {
    if (!chosen && p.until && works(c) && !await ask([t('Stop paying for {0}? The bot stops there.', c.name), t('You get no money back. The place stays paid until {0}, also for another city.',
      new Date(p.until * 1000).toLocaleDateString(locale(), { dateStyle: 'long' }))].join(' '), t('Stop paying'))) return;
    me.pay = (await call('/city/choose', { id: c.id, chosen })).pay;
    c.chosen = chosen; if (city.id === c.id) city.chosen = chosen;
  });
  if (me) list();
}
function due() { // above the city, as long as something has to be paid
  const p = me?.pay, missing = p?.places ? me.cities.filter(c => p.unpaid.includes(c.id)) : [];
  $('due').hidden = !p || p.free || tab === PURCHASE || !p.late && !!p.until && !missing.length;
  $('due-text').textContent = p?.late ? t('Your last payment did not go through, so the bot does nothing in your cities. Change your card to go on.')
    : missing.length ? t('The bot does nothing yet in these cities, because they are not paid for: {0}.', missing.map(c => c.name).join(', '))
    : t('The bot only works on cities with a subscription.');
}
$('due-go').onclick = () => show(PURCHASE);
const euro = cents => (cents / 100).toLocaleString(locale(), { style: 'currency', currency: 'EUR', minimumFractionDigits: cents % 100 ? 2 : 0 });
async function more(p, date) { // places for the cities that came later
  const { cities, at, now } = await call('/pay/more');
  if (!await ask(p.ending ? t('Pay {0} now for the time until {1}?', euro(now), date)
    : t('Pay {0} now for the time until {1}? After that your subscription costs {2} for {3} cities.', euro(now), date, euro(total(p.plan, cities)), cities), t('Pay {0}', euro(now)))) return;
  const r = await call('/pay/more', { cities, at });
  if (!r.url) { me.pay = r.pay; return list() }
  if (await leave()) { dirty = false; location.href = r.url } // the bank asks for a confirmation
}
async function away(path, body) {
  if (!await leave()) return;
  const { url } = await call(path, body);
  dirty = false; location.href = url;
}
async function paying(run) {
  const all = [...$('plan').querySelectorAll('button, input')];
  all.forEach(b => b.disabled = true); $('plan-error').textContent = '';
  try { await run(); if (me) plan() } catch (err) { if (me) { plan(); $('plan-error').textContent = message(err) } }
}

/* ---- cities ---- */
/* ---- two pages: the cities, and the world scan at #world ---- */
function pages() {
  const has = !!me?.cities.length;
  if (!has) scan = null;
  $('pages').hidden = !has; $('scan').hidden = !scan; $('work').hidden = !me || !!scan;
  document.body.classList.toggle('scanning', !!scan);
  $('pages').querySelectorAll('a').forEach(a => a.setAttribute('aria-current', (a.hash === '#world') === !!scan ? 'page' : 'false'));
}
function openWorld(w) {
  dirty = false; scan = w.nation; pages();
  $('worlds').replaceChildren(...worldButtons(me, scan, async w => { if (await leave()) openWorld(w) }, shared));
  world($('world'), me, w, shared);
}
async function route() {
  const to = location.hash === '#world';
  if (!me || to === !!scan || to && !me.cities.length) return;
  if (!await leave()) return history.replaceState(null, '', scan ? '#world' : location.pathname);
  if (to) return openWorld(me.worlds.find(w => w.nation === city.nation) ?? me.worlds[0]);
  scan = null; pages();
  open(me.cities.find(c => c.id === city.id) ?? null, true);
}
addEventListener('hashchange', route);
function open(c, stay = false) { // stay: on the tab with the details
  city = c ? { ...c, config: clean(c.config) } : { id: null, name: '', nation: null, login: me.cities.at(-1)?.login ?? { kind: '', name: '' }, config: clean({ tasks: START }) };
  city.was = clean(city.config); // for the service: what was changed here
  dirty = false;
  $('city-name').value = city.name; $('city-nation').value = city.nation ?? '';
  $('login-name').value = city.login.name; $('login-kind').value = city.login.kind;
  $('logins').replaceChildren(...[...new Set(me.cities.map(x => x.login.name).filter(Boolean))].map(value => el('option', { value })));
  $('pause-hours').value = $('pause-minutes').value = '';
  $('city-title').textContent = c ? c.name : t('New city');
  $('remove').hidden = !c; $('save').textContent = t(c ? 'Save' : 'Add this city');
  const others = me.cities.filter(x => x.id !== city.id);
  $('copy-row').hidden = !others.length;
  $('copy').replaceChildren(el('option', { value: '' }, t('Pick a city')), ...others.map(x => el('option', { value: x.id }, `${x.name} (#${x.nation})`)));
  say(c ? t('Saved {0}', new Date(c.updated).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' })) : t('New city'));
  list(); show(c ? tab === DETAILS && !stay ? OVERVIEW : tab : DETAILS); // a new city needs its name first
}
function list() {
  me.worlds = [...new Set(me.cities.map(c => c.nation))].sort((a, b) => a - b).map(n => me.worlds.find(w => w.nation === n) ?? { nation: n, config: cleanWorld(), updated: '' });
  $('cities').replaceChildren(...me.cities.map(c => button(c.id === city.id, () => c.id !== city.id && go(c), c.name, el('small', {}, t(!works(c) ? 'Nation #{0}, not paid' : paused(c) ? 'Nation #{0}, paused' : 'Nation #{0}', c.nation)))),
    button(!city.id, () => city.id ? go(null) : show(DETAILS), t(me.cities.length ? 'Add a city' : 'Your first city')));
  pages();
  $('cities').lastChild.classList.add('add');
}
const button = (current, onclick, ...kids) => el('button', { type: 'button', onclick, ...(current && { 'aria-current': 'true' }) }, ...kids);
async function go(c) { if (await leave()) { open(c); if (!c) $('city-name').focus() } }
function say(text) { $('say').textContent = text }
function touch() { dirty = true; say(t('Not saved yet')) }
$('city-name').oninput = $('city-nation').oninput = $('login-kind').onchange = touch;
$('login-name').oninput = () => { // a login that is known already: its kind comes along
  const known = me.cities.find(c => c.login.kind && c.login.name === $('login-name').value);
  if (known) $('login-kind').value = known.login.kind;
  touch();
};
$('copy').onchange = async () => {
  const from = me.cities.find(c => c.id === $('copy').value);
  $('copy').value = '';
  if (!from || !await ask(t('Replace all settings on this page with those of {0}?', from.name), t('Replace'))) return;
  city.config = clean({ ...from.config, levels: city.config.levels, strength: city.config.strength }); touch(); // the buildings and scores are those of this city
};
$('city').onsubmit = async e => {
  e.preventDefault();
  const config = clean(city.config), wrong = problems(config)[0];
  if (wrong) {
    show(wrong[0]); $('panel').scrollIntoView({ block: 'nearest' });
    return say(t(wrong[1]));
  }
  $('save').disabled = true; say(t('Saving…'));
  const now = city;
  dirty = false; // a change made while saving switches it on again
  try {
    const { pay, ...saved } = await call('/city', { ...(city.id && { id: city.id }), name: $('city-name').value, nation: Number($('city-nation').value), login: { kind: $('login-kind').value, name: $('login-name').value }, config, ...(city.id && { was: city.was }) });
    const i = me.cities.findIndex(c => c.id === saved.id);
    i < 0 ? me.cities.push(saved) : me.cities[i] = saved;
    me.cities.sort((a, b) => a.name.localeCompare(b.name));
    if (pay !== undefined) { me.pay = pay; plan() }
    if (dirty) { now.id = saved.id; now.was = config; list() } else {
      open(me.cities.find(c => c.id === saved.id), i >= 0); say(t(pay?.places && pay.unpaid.includes(saved.id) ? 'Saved, but not paid for yet. See the top of the page.' : 'Saved'));
    }
  } catch (err) {
    dirty = true; say(message(err));
    const at = { city_name: 'city-name', twin: 'city-name', nation: 'city-nation', login_name: 'login-name' }[err.message];
    if (at) { show(DETAILS); $(at).focus() }
  }
  $('save').disabled = false;
};
$('remove').onclick = async () => {
  const p = me.pay, spare = p?.places && !p.unpaid.includes(city.id) && t('You get no money back. The place stays paid until {0}, also for another city.', new Date(p.until * 1000).toLocaleDateString(locale(), { dateStyle: 'long' }));
  if (!await ask([t('Remove {0} and its settings? Nothing changes in the game.', city.name), spare].filter(Boolean).join(' '), t('Remove'))) return;
  try {
    me.pay = (await call('/city/delete', { id: city.id })).pay;
    me.cities = me.cities.filter(c => c.id !== city.id); plan();
    open(me.cities[0] ?? null); say(t('Removed'));
  } catch (err) { say(message(err)) }
};

/* ---- pause: works at once, without Save ---- */
const paused = c => c.paused === -1 || c.paused * 1000 > Date.now();
function pause() {
  const buy = !!city.id && !works(city), on = buy || !!city.id && paused(city), end = new Date(city.paused * 1000), today = end.toDateString() === new Date().toDateString();
  $('pause').hidden = !city.id || tab !== OVERVIEW; $('pause').classList.toggle('on', on); $('pause-on').checked = on; $('pause-time').hidden = on;
  $('pause-on').disabled = buy; $('pause-buy').hidden = !buy; // not paid: the switch only shows it
  $('pause-text').textContent = buy ? t('There is no payment for this city, so the bot does nothing here.') : !on ? t('Leave the time empty to pause until you switch the bot on again.')
    : (city.paused === -1 ? t('Paused until you switch the bot on again.') : t('Paused until {0}.', end.toLocaleString(locale(), { ...(!today && { dateStyle: 'medium' }), timeStyle: 'short' })))
      + ' ' + t('The bot does nothing here, also no Peace Shield. It notices a change within about 10 minutes.');
}
$('pause-on').onchange = async () => {
  const now = city, box = $('pause-on'), h = $('pause-hours'), m = $('pause-minutes');
  const time = h.value || m.value ? Number(h.value) * 60 + Number(m.value) : null;
  if (box.checked && (h.validity.badInput || m.validity.badInput || time === 0)) { box.checked = false; return say(t(TEXT.minutes)) }
  box.disabled = true;
  try {
    const r = await call('/city/pause', { id: now.id, minutes: box.checked ? time : 0 });
    now.paused = r.paused; me.cities.find(c => c.id === now.id).paused = r.paused;
    h.value = m.value = '';
  } catch (err) { say(message(err)) }
  box.disabled = false;
  if (me) { pause(); list() }
};
$('pause-time').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('pause-on').click() } }; // not Save
$('pause-buy').onclick = () => show(PURCHASE);
setInterval(() => { if (me && city?.paused > 0 && !paused(city)) { city.paused = 0; pause(); list() } }, 5000); // the time is up

/* ---- today: how often the bot did things; the game day starts at 0:00 UTC ---- */
function today() {
  const { day, at, counts = {} } = city.today ?? {}, rows = day === new Date().toISOString().slice(0, 10) ? [...COUNTERS].filter(([key]) => counts[key]) : [];
  $('today').hidden = tab !== OVERVIEW || !day; // a bot that does not count yet never sent any
  const time = x => new Date(x).toLocaleTimeString(locale(), { timeStyle: 'short' });
  $('today-text').textContent = rows.length ? t('How often, and how often at most if there is a limit. For the tasks that are on. Starts again at {0}. A dash: not looked yet. Last change: {1}.', time(Math.ceil((Date.now() + 1) / 864e5) * 864e5), time(at))
    : t('The bot has not counted anything yet today.');
  $('today-list').replaceChildren(...rows.map(([key, name]) => { const [done, most] = counts[key];
    return el('div', { className: done !== null && most !== null && done >= most ? 'full' : '' }, el('dt', {}, t(name)), el('dd', {}, `${done ?? '–'}${most === null ? '' : ' / ' + most}`)) }));
}

/* ---- the form, drawn from schema.js ---- */
// The overview has all switches; each section has its own tab. Only the open tab is drawn, from city.config.
const OVERVIEW = 'Overview', DETAILS = 'City details', ADVICE = 'Advice', PURCHASE = 'Purchase';
const isSwitch = f => f.type === 'task' || f.main;
const isOn = f => get(city.config, f.path ?? 'task.' + f.key);
const turn = (f, v) => put(city.config, f.path ?? 'task.' + f.key, v);
function tabs() {
  const all = [OVERVIEW, ADVICE, ...SECTIONS.map(s => s.title), DETAILS, ...me.pay ? [PURCHASE] : []], ids = { [DETAILS]: ['tab-details', 'details'], [PURCHASE]: ['tab-purchase', 'plan'] };
  $('tabs').replaceChildren(...all.map((title, i) => {
    const b = el('button', { type: 'button', role: 'tab', id: ids[title]?.[0] ?? 'tab-' + i, tabIndex: title === tab ? 0 : -1, onclick: () => show(title),
      'aria-selected': String(title === tab), 'aria-controls': ids[title]?.[1] ?? 'panel' }, t(title));
    b.dataset.tab = title;
    b.onkeydown = e => {
      const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: all.length - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault(); show(all[(to + all.length) % all.length]); $('tabs').querySelector('[aria-selected=true]').focus();
    };
    return b;
  }));
}
function show(title) {
  tab = title === PURCHASE && !me.pay ? OVERVIEW : title;
  tabs(); draw();
  const strip = $('tabs'), b = strip.querySelector('[aria-selected=true]'); // on a phone the tabs scroll sideways
  strip.scrollLeft = b.offsetLeft - (strip.clientWidth - b.offsetWidth) / 2;
}
function draw() {
  $('panel').hidden = tab === DETAILS || tab === PURCHASE; $('details').hidden = tab !== DETAILS;
  $('plan').hidden = tab !== PURCHASE; $('bar').hidden = tab === PURCHASE; // nothing to save there
  pause(); today(); due();
  const s = SECTIONS.find(x => x.title === tab);
  $('panel').className = s || tab === ADVICE ? 'card' : ''; $('panel').dataset.title = tab;
  $('panel').setAttribute('aria-labelledby', $('tabs').querySelector('[aria-selected=true]').id);
  $('panel').replaceChildren(...s ? section(s) : tab === OVERVIEW ? overview() : tab === ADVICE ? advice() : []);
}
function overview() {
  return [el('p', { className: 'note' }, t('Switch tasks on or off. Click a name for its settings.') + ' ' + t('The bot never spends gold.')),
    el('div', { id: 'overview' }, ...SECTIONS.map(s => {
      const all = s.items.filter(isSwitch), count = el('span');
      const tell = () => { const n = all.filter(isOn).length; count.textContent = t('{0} of {1} on', n, all.length); count.className = n ? 'on' : '' };
      tell();
      return el('section', { className: 'card' }, el('h3', {}, t(s.title), count), ...all.map(f => el('div', { className: 'quick' },
        el('input', { type: 'checkbox', role: 'switch', checked: isOn(f), 'aria-label': t(f.label), onchange: e => { turn(f, e.target.checked); tell(); touch() } }),
        el('button', { type: 'button', className: 'link', onclick: () => { show(s.title); $('panel').focus() } }, t(f.label)))));
    }))];
}
function advice() {
  const list = el('div', { id: 'advice' }), label = task => t(ITEMS.find(f => f.key === task).label);
  const draw = () => {
    const all = advise(city.config, label);
    list.replaceChildren(...Object.entries(GROUPS).flatMap(([group, title]) => {
      const mine = all.filter(x => x.group === group);
      if (group === 'first' && !city.config.levels.main_hall) return [el('p', { className: 'ask' }, t('Fill in the level of your Main Hall. Then you see here what to build first.'))];
      return mine.length ? [el('h3', {}, t(title)), el('ul', {}, ...mine.map(x => el('li', {}, x.to ? el('button', { type: 'button', className: 'link', onclick: () => { show(x.to); $('panel').focus() } }, t(...x.text)) : el('b', {}, t(...x.text)),
        el('small', {}, t(...x.why)))))] : [];
    }));
  };
  draw();
  return [el('p', { className: 'note' }, t('What makes this city stronger, the most useful first. Does your alliance or your world have rules about troops? Those go first.')),
    el('fieldset', { className: 'levels' }, el('legend', {}, t('Levels of your buildings')), el('p', { className: 'note' }, t('Change them here after an upgrade. 0 = not filled in. Of two Camps or Factories, fill in the highest.')),
      el('div', {}, ...LEVELS.map(f => field(f)))),
    el('fieldset', { className: 'levels' }, el('legend', {}, t('Scores of your Strength Analysis')), el('p', { className: 'note' }, t('Copy the six scores from the game. 0 = not filled in.')),
      el('div', {}, ...SCORES.map(f => field(f)))),
    list,
    el('p', { className: 'note' }, t('From guides by players, read in January 2027. If the game shows something else, the game is right.'),
      ...GUIDES.flatMap(([name, href]) => [' ', el('a', { href, target: '_blank', rel: 'noopener noreferrer' }, name)]))];
  function field(f) {
    const [part, key] = f.path.split('.'), id = part + '-' + key, all = city.config[part];
    const i = number(all[key] || null, f.min, f.max, v => { all[key] = Math.min(f.max, Math.max(0, Math.round(v ?? 0))); draw() }, id, '0');
    return el('div', { className: 'row' }, el('label', { htmlFor: id }, f.label), i);
  }
}
function section(s) {
  const body = [];
  if (s.note) body.push(el('p', { className: 'note' }, t(s.note)));
  let parts = [], on = true; // settings under a task that is off are dimmed
  for (const f of s.items) {
    if (isSwitch(f)) {
      const mine = parts = [];
      on = isOn(f);
      body.push(toggle(f, on, v => { turn(f, v); mine.forEach(p => p.classList.toggle('off', !v)) }));
    } else {
      const p = field(f);
      if (!f.always) { p.classList.toggle('off', !on); parts.push(p) } body.push(p);
    }
  }
  return body;
}
function toggle(f, value, change) {
  const box = el('input', { type: 'checkbox', checked: value, role: 'switch', onchange: () => { change(box.checked); touch() } });
  return el('label', { className: 'switch' + (isSwitch(f) ? ' task' : '') }, box, el('span', {}, t(f.label), f.help && el('small', {}, t(f.help))));
}
let ids = 0;
function choose(options, value, change, id) {
  const s = el('select', { id, onchange: () => { change(options[s.selectedIndex][0]); touch() } }, ...options.map(([, name]) => el('option', {}, t(name))));
  s.selectedIndex = Math.max(0, options.findIndex(o => o[0] === value));
  return s;
}
// usual: this setting may stay empty (null), and then the bot does what its window says; usual is shown as an example
function number(value, min, max, change, id, usual) {
  const i = el('input', { id, type: 'number', inputMode: 'numeric', min, max, value: value ?? '', ...(usual && { placeholder: usual }), oninput: () => { if (i.value !== '') change(Number(i.value)); touch() } });
  i.onchange = () => { if (usual && i.value === '' && !i.validity.badInput) return change(null); const v = Math.min(max, Math.max(min, Math.round(Number(i.value) || min))); i.value = v; change(v) };
  return i;
}
const check = (label, checked, change) => { const i = el('input', { type: 'checkbox', checked, onchange: () => { change(i.checked); touch() } }); return el('label', { className: 'check' }, i, t(label)) };
function field(f) {
  const [a, b] = f.path.split('.'), get = () => city.config[a][b], set = v => { city.config[a][b] = v }, id = 'f' + ++ids;
  if (f.type === 'bool') return toggle(f, get(), set);
  if (f.type === 'int') return el('div', { className: 'row' }, el('label', { htmlFor: id }, t(f.label)), number(get(), f.min, f.max, set, id, f.usual), f.after ? t(f.after) : null);
  if (f.type === 'week') return el('div', { className: 'row' }, el('label', { htmlFor: id }, t(f.label)), choose([...get() === null ? [[null, '–']] : [], ...[0, 1].sort((a, b) => battle(a) - battle(b)).map(w =>
    [w, battle(w).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })])], get(), set, id), t(f.after));
  if (f.type === 'pick') return el('div', { className: 'row' }, el('label', { htmlFor: id }, t(f.label)), choose(f.options, get(), set, id));
  if (f.type === 'many') return el('fieldset', {}, el('legend', {}, t(f.label)), el('div', { className: 'checks' }, ...f.options.map(([k, name]) =>
    check(name, get().includes(k), v => set(f.options.map(o => o[0]).filter(x => x === k ? v : get().includes(x)))))));
  if (f.type === 'order') return ordered(f, get, set);
  return buildings(f, get, set);
}
function ordered(f, get, set) {
  const names = Object.fromEntries(f.options), all = [...get(), ...f.options.map(o => o[0]).filter(k => !get().includes(k))], ol = el('ol');
  const on = new Set(get()), store = () => set(all.filter(k => on.has(k)));
  const show = focus => {
    ol.replaceChildren(...all.map((k, i) => {
      const move = (step, sign, word) => el('button', { type: 'button', className: 'move', disabled: !all[i + step], 'aria-label': t(word === 'up' ? 'Move {0} up' : 'Move {0} down', t(names[k])),
        onclick: () => { all.splice(i + step, 0, ...all.splice(i, 1)); store(); touch(); show([i + step, word]) } }, sign);
      return el('li', {}, check(names[k], on.has(k), v => { v ? on.add(k) : on.delete(k); store() }), move(-1, '↑', 'up'), move(1, '↓', 'down'));
    }));
    if (focus) { const bs = ol.children[focus[0]].querySelectorAll('.move'), b = bs[focus[1] === 'up' ? 0 : 1]; (b.disabled ? bs[focus[1] === 'up' ? 1 : 0] : b).focus() }
  };
  show();
  return el('fieldset', {}, el('legend', {}, t(f.label)), ol);
}
function buildings(f, get, set) {
  const box = el('fieldset');
  const renew = v => { set(clean({ recruit: { buildings: v } }).recruit.buildings); touch(); show() }; // numbers them again
  const show = () => {
    const rows = get();
    const cell = (label, make) => { const id = 'f' + ++ids; return el('div', {}, el('label', { htmlFor: id }, t(label)), make(id)) };
    box.replaceChildren(el('legend', {}, t(f.label)), el('p', { className: 'note' }, t('The training buildings of this city. Amount 0 trains as many as possible.')), ...rows.map((b, i) => el('div', { className: 'building' },
      check(b.name, b.enabled, v => { b.enabled = v }),
      cell('Level', id => choose([[0, 'Highest'], ...Array.from({ length: 10 }, (_, n) => [n + 1, 'Lv.' + (n + 1)])], b.level, v => { b.level = v }, id)),
      cell('Troop type', id => choose([[1, '1st type'], [2, '2nd type']], b.troop, v => { b.troop = v }, id)),
      cell('Amount', id => number(b.amount, 0, 1000000, v => { b.amount = v }, id)),
      el('button', { type: 'button', className: 'move', 'aria-label': t('Remove {0}', b.name), onclick: () => renew(rows.filter((_, j) => j !== i)) }, '×'))),
      el('div', { className: 'adds' }, ...KINDS.map(k => el('button', { type: 'button', disabled: rows.length > 8, onclick: () =>
        renew([...rows, { name: k, enabled: true }].sort((x, y) => KINDS.findIndex(n => x.name.startsWith(n)) - KINDS.findIndex(n => y.name.startsWith(n)))) }, t('Add {0}', k)))));
  };
  show();
  return box;
}

/* ---- connect a bot: it opens this page at #link=ABCD-1234 ---- */
let code = null;
async function linking() {
  const asked = location.hash.match(/^#link=([a-z0-9]{4}-[a-z0-9]{4})$/i)?.[1].toUpperCase();
  if (!asked || !me) return; // the code stays in the address until somebody is logged in
  history.replaceState(null, '', location.pathname);
  code = asked;
  $('link-code').textContent = code;
  linkSay(t('It can then read your cities, and read and change their settings, and nothing else. Did somebody send you this link? Then do not allow it.'), false);
  if (!$('link').open) $('link').showModal();
  try { await call('/link', { code }) } catch (err) { linkSay(message(err), true) }
}
function linkSay(text, done) {
  $('link-text').textContent = text;
  $('link-yes').hidden = $('link-no').hidden = done; $('link-close').hidden = !done;
}
async function answer(allow) {
  $('link-yes').disabled = $('link-no').disabled = true;
  try {
    await call('/link', { code, allow });
    if (allow) me.computers++;
    linkSay(t(allow ? 'Connected. You can go back to the bot now.' : 'Not connected.'), true);
  } catch (err) { me ? linkSay(message(err), true) : $('link').close() }
  $('link-yes').disabled = $('link-no').disabled = false;
}
$('link-yes').onclick = () => answer(true);
$('link-no').onclick = () => answer(false);
$('link-close').onclick = () => $('link').close();
addEventListener('hashchange', linking);

/* ---- account ---- */
function keyText() {
  $('key-text').textContent = t(me.admin ? 'Your bot sees the cities of all users.' : 'Only needed if you run the bot yourself. It then sees your cities.') + (me.bot ? ' ' + t('You have a key. A new one replaces it.') : '');
  $('key-new').textContent = t(me.bot ? 'Make a new bot key' : 'Make a bot key');
  $('computers').hidden = !me.computers;
  $('computers-text').textContent = t(me.computers === 1 ? '1 computer is connected with a code.' : '{0} computers are connected with a code.', me.computers);
}
$('account-open').onclick = () => { keyText(); telegram(); $('account-say').textContent = ''; $('account').showModal() };
$('account-close').onclick = () => $('account').close();
$('key-new').onclick = async () => {
  try {
    if (me.bot && !await ask(t('Make a new key? The old one stops working right away.'), t('Make a new key'))) return;
    const { key } = await call('/key');
    me.bot = true; keyText();
    secret(t('Your bot key'), t('Paste this in the settings window of the bot, on the page Cities. It is shown once. Keep it to yourself.'), key);
  } catch (err) { $('account-say').textContent = message(err) }
};
$('unlink').onclick = async () => {
  if (!await ask(t('Disconnect all computers that were connected with a code? The bot stops getting your settings there.'), t('Disconnect'))) return;
  try { await call('/unlink'); me.computers = 0; keyText(); $('account-say').textContent = t('Disconnected.') }
  catch (err) { $('account-say').textContent = message(err) }
};
/* warnings on Telegram: the link opens it, and the page looks whether Start was pressed there */
function telegram(text = '') {
  const now = me.telegram;
  $('telegram').hidden = !now; $('telegram-say').textContent = text;
  if (!now) return;
  $('telegram-text').textContent = t(now.on ? 'Telegram is connected. You get one message when the bot has a problem that it cannot solve, such as a game that does not react any more. Paused cities give no warning.'
    : 'Get a message on Telegram when the bot has a problem that it cannot solve, such as a game that does not react any more. Do this on a device where you use Telegram.');
  $('telegram-start').hidden = now.on; $('telegram-open').hidden = $('telegram-hand').hidden = true;
  $('telegram-silent-row').hidden = $('telegram-events-row').hidden = $('telegram-test').hidden = $('telegram-stop').hidden = !now.on;
  $('commands-list').replaceChildren(...COMMANDS.flatMap(([, example, texts]) => ['dt', 'dd'].map(tag => Object.assign(document.createElement(tag), { textContent: tag === 'dt' ? example : explain(texts, lang) }))));
  $('telegram-silent').checked = now.silent; $('telegram-events').checked = now.events;
}
async function telegramDo(button, run) {
  button.disabled = true;
  try { const text = await run(); if (me) telegram(text) } catch (err) { if (me) telegram(message(err)) }
  button.disabled = false;
}
let looking;
$('telegram-start').onclick = async () => {
  const start = $('telegram-start');
  start.disabled = true; $('telegram-say').textContent = '';
  try {
    const r = await call('/telegram/start');
    $('telegram-open').href = r.url; $('telegram-bot').textContent = r.bot; $('telegram-code').textContent = r.code;
    start.hidden = true; $('telegram-open').hidden = $('telegram-hand').hidden = false;
    $('telegram-say').textContent = t('Open Telegram and press Start there. Then come back here.');
    clearInterval(looking);
    const until = Date.now() + 9e5;
    looking = setInterval(async () => {
      if (!me || !$('account').open || Date.now() > until) return clearInterval(looking);
      const now = await call('/telegram').catch(() => null);
      if (now?.on && me) { clearInterval(looking); me.telegram = now; telegram(t('Connected.')) }
    }, 4000);
  } catch (err) { if (me) telegram(message(err)) }
  start.disabled = false;
};
$('telegram-test').onclick = () => telegramDo($('telegram-test'), async () => { await call('/telegram/test'); return t('Sent. Look on Telegram.') });
$('telegram-stop').onclick = () => telegramDo($('telegram-stop'), async () => { me.telegram = await call('/telegram/stop'); return t('Disconnected.') });
$('telegram-events').onchange = () => telegramDo($('telegram-events'), async () => { me.telegram = await call('/telegram/events', { events: $('telegram-events').checked }); return t('Saved.') });
$('telegram-silent').onchange = () => telegramDo($('telegram-silent'), async () => { me.telegram = await call('/telegram/silent', { silent: $('telegram-silent').checked }); return t('Saved.') });
const wrongPass = err => err.message === 'login' ? t('That is not your current password.') : message(err);
$('password-form').onsubmit = async e => {
  e.preventDefault(); $('account-say').textContent = t('Changing…');
  try {
    await call('/password', { old: await stretch(me.name, $('old').value), pass: await stretch(me.name, $('new').value) });
    $('password-form').reset(); $('account-say').textContent = t('Password changed. Other devices are logged out.');
  } catch (err) { $('account-say').textContent = wrongPass(err) }
};
$('delete-form').onsubmit = async e => {
  e.preventDefault();
  if (!await ask(t('Delete your account and all your cities? This cannot be undone, and time you paid for is lost.'), t('Delete everything'))) return;
  try {
    await call('/account/delete', { pass: await stretch(me.name, $('gone').value) });
    $('delete-form').reset(); $('account').close(); keep(null); view();
  } catch (err) { $('account-say').textContent = wrongPass(err) }
};
$('logout').onclick = async () => {
  $('account').close();
  if (!await leave()) return;
  call('/logout').catch(() => { }); // sent with the token before it is forgotten
  keep(null); view();
};

/* ---- language ---- */
$('lang').replaceChildren(...Object.entries(LANGS).map(([value, name]) => el('option', { value, lang: value }, name)));
async function talk(to) { // everything that is not drawn again by view and open
  try { await speak(to) } catch { } // words.js did not load: stay with the language there is
  $('lang').value = picked = lang;
  try { localStorage.setItem('aoo-lang', lang) } catch { }
  offer();
  $('login-kind').replaceChildren(...LOGINS.map(([value, name]) => el('option', { value }, t(name))));
  setMode(mode);
}
async function language() { // the account keeps it, also for the messages on Telegram
  if (me.lang && !fresh) await talk(me.lang);
  else call('/lang', { lang }).then(() => { fresh = false; if (me) me.lang = lang }).catch(() => { });
}
$('lang').onchange = async () => {
  const to = $('lang').value;
  if (me && !await leave()) return $('lang').value = lang;
  await talk(to);
  fresh = true;
  if (me) { language(); view(); open(me.cities.find(c => c.id === city.id) ?? null); if (scan) openWorld(me.worlds.find(w => w.nation === scan)) }
};

await talk(Object.hasOwn(LANGS, picked ?? '') ? picked : wanted());
token ? load().then(linking).catch(err => { if (token) { $('wait').textContent = message(err) } }) : view();
