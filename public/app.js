import { LOGINS, PLANS, SECTIONS, KINDS, TASKS, clean, problems } from './schema.js';

const START = ['alliance_help', 'alliance_donate', 'gather', 'collect', 'ranking']; // switched on in a new city
const TEXT = {
  offline: 'No connection. Check your internet and try again.', service: 'Something went wrong on our side. Try again in a minute.',
  busy: 'Too many tries. Wait a minute and try again.', login: 'That user name and password do not match.', code: 'That user name and recovery code do not match.',
  name: 'A user name has 3 to 24 letters or digits, without spaces.', taken: 'That user name is taken. Pick another one.',
  city_name: 'Fill in the name of the city as it is in the game.', nation: 'Fill in the nation number, for example 123.', twin: 'You already have a city with this name in this nation.',
  pay: 'The payment service does not answer. Try again in a minute.', paid: 'You already have a subscription. Reload the page.',
  login_name: 'Use a nickname for your login, without @ or quotes. Never a password or an e-mail address.',
  telegram: 'Telegram does not answer. Try again in a minute.',
  link: 'This code was used already or is too old. Start again in the bot.',
  minutes: 'Pause for at most 30 days, in whole hours and minutes.', full: 'You have the maximum of 20 cities.', gone: 'This city was removed on another device. Reload the page.', session: 'You are logged out. Log in again.',
};
const $ = id => document.getElementById(id);
let token = null, me = null, city = null, dirty = false, mode = 'login';
try { token = localStorage.getItem('aoo-token') } catch { }

/* ---- small helpers ---- */
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k in e ? e[k] = v : e.setAttribute(k, v);
  e.append(...kids.filter(k => k != null));
  return e;
}
const message = e => TEXT[e.message] ?? TEXT.service;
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
function keep(t) {
  token = t;
  if (!t) { me = city = null; dirty = false }
  try { t ? localStorage.setItem('aoo-token', t) : localStorage.removeItem('aoo-token') } catch { }
}
// The password itself never leaves the browser, only this key made from it.
async function stretch(name, pass) {
  const enc = t => new TextEncoder().encode(t), base = await crypto.subtle.importKey('raw', enc(pass.normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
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
  $('secret-title').textContent = title; $('secret-text').textContent = text; $('secret-value').textContent = value; $('secret-copy').textContent = 'Copy';
  $('secret').showModal();
  return new Promise(done => $('secret').addEventListener('close', done, { once: true }));
}
$('secret-copy').onclick = async () => {
  try { await navigator.clipboard.writeText($('secret-value').textContent); $('secret-copy').textContent = 'Copied' }
  catch { getSelection().selectAllChildren($('secret-value')) }
};
$('secret-close').onclick = () => { $('secret').close(); $('secret-value').textContent = '' };
const leave = async () => !dirty || await ask('You have changes that are not saved. Throw them away?', 'Throw away');
addEventListener('beforeunload', e => dirty && e.preventDefault());

/* ---- log in ---- */
function setMode(m) {
  mode = m;
  $('enter-title').textContent = $('enter-go').textContent = { login: 'Log in', register: 'Create an account', recover: 'Set a new password' }[m];
  $('code-row').hidden = m !== 'recover'; $('code').required = m === 'recover';
  $('pass-hint').hidden = m === 'login'; $('pass-label').textContent = m === 'recover' ? 'New password' : 'Password';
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
    if (r.recovery) await secret('Your recovery code', 'Write this down. It is the only way back in if you forget your password. It is shown once.', r.recovery.match(/.{5}/g).join('-'));
    setMode('login');
    linking();
  } catch (err) { $('enter-error').textContent = message(err) }
  go.disabled = false;
};
function view() {
  $('wait').hidden = true; $('enter').hidden = !!me; $('work').hidden = $('account-open').hidden = !me; plan();
  if (me) $('account-open').textContent = me.name;
}
async function load() {
  const back = location.search === '?paid'; // from the payment page
  me = await call('/me', { paid: back }); city = null;
  if (back) history.replaceState(null, '', '/');
  view();
  open(me.cities[0] ?? null);
}

/* ---- subscription ---- */
function plan() {
  const p = me?.pay;
  $('plan').hidden = !p; $('plan-error').textContent = '';
  $('plan-test').hidden = !!p?.free;
  if (!p) return;
  const price = ({ months, cents }) => `€${cents / 100} ${months === 1 ? 'every month' : `every ${months} months`}`;
  if (p.free) {
    $('plan-text').textContent = `Your account is free. Other players see their subscription here: ${Object.values(PLANS).map(price).join(' or ')}.`;
    return $('plan-buttons').replaceChildren();
  }
  const date = new Date(p.until * 1000).toLocaleDateString([], { dateStyle: 'long' });
  $('plan-text').textContent = p.late ? 'Your last payment did not go through, so the bot does nothing in your cities. Change your card to go on.'
    : p.ending ? `Your subscription ends on ${date}. You will not be charged again.`
    : p.until ? `Your subscription renews on ${date}.`
    : 'The bot only works on cities with a subscription. It renews by itself until you cancel. You can do that here at any time, and keep the time you paid for.';
  const b = (text, run, main) => el('button', { type: 'button', className: main ? 'main' : '', onclick: () => paying(run) }, text);
  const stop = b('Cancel subscription', async () => {
    if (await ask(p.late ? 'Cancel your subscription?' : `Cancel your subscription? The bot goes on until ${date}. You will not be charged again.`, 'Cancel subscription')) me.pay = await call('/pay/stop', { stop: true });
  });
  const card = b('Card and invoices', () => away('/pay/card'), p.late);
  $('plan-buttons').replaceChildren(...p.late ? [card, stop] : p.ending ? [b('Keep my subscription', async () => { me.pay = await call('/pay/stop', { stop: false }) }, true), card]
    : p.until ? [stop, card] : Object.entries(PLANS).map(([key, p]) =>
      b(price(p), () => away('/pay', { plan: key }), true)));
}
async function away(path, body) {
  if (!await leave()) return;
  const { url } = await call(path, body);
  dirty = false; location.href = url;
}
async function paying(run) {
  const all = [...$('plan-buttons').children];
  all.forEach(b => b.disabled = true); $('plan-error').textContent = '';
  try { await run(); if (me) plan() } catch (err) { if (me) { plan(); $('plan-error').textContent = message(err) } }
}

/* ---- cities ---- */
function open(c) {
  city = c ? { ...c, config: clean(c.config) } : { id: null, name: '', nation: null, login: me.cities.at(-1)?.login ?? { kind: '', name: '' }, config: clean({ tasks: START }) };
  dirty = false;
  $('city-name').value = city.name; $('city-nation').value = city.nation ?? '';
  $('login-name').value = city.login.name; $('login-kind').value = city.login.kind;
  $('logins').replaceChildren(...[...new Set(me.cities.map(x => x.login.name).filter(Boolean))].map(value => el('option', { value })));
  $('pause-hours').value = $('pause-minutes').value = '';
  pause();
  $('remove').hidden = !c; $('save').textContent = c ? 'Save' : 'Add this city';
  const others = me.cities.filter(x => x.id !== city.id);
  $('copy-row').hidden = !others.length;
  $('copy').replaceChildren(el('option', { value: '' }, 'Pick a city'), ...others.map(x => el('option', { value: x.id }, `${x.name} (#${x.nation})`)));
  say(c ? 'Saved ' + new Date(c.updated).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'New city');
  list(); draw(new Set([SECTIONS[0].title]));
}
function list() {
  $('cities').replaceChildren(...me.cities.map(c => button(c.id === city.id, () => c.id !== city.id && go(c), c.name, el('small', {}, `Nation #${c.nation}${paused(c) ? ', paused' : ''}`))),
    button(!city.id, () => city.id && go(null), me.cities.length ? 'Add a city' : 'Your first city'));
  $('cities').lastChild.classList.add('add');
}
const button = (current, onclick, ...kids) => el('button', { type: 'button', onclick, ...(current && { 'aria-current': 'true' }) }, ...kids);
async function go(c) { if (await leave()) { open(c); if (!c) $('city-name').focus() } }
function say(text) { $('say').textContent = text }
function touch() { dirty = true; say('Not saved yet') }
$('city-name').oninput = $('city-nation').oninput = $('login-kind').onchange = touch;
$('login-name').oninput = () => { // a login that is known already: its kind comes along
  const known = me.cities.find(c => c.login.kind && c.login.name === $('login-name').value);
  if (known) $('login-kind').value = known.login.kind;
  touch();
};
$('copy').onchange = async () => {
  const from = me.cities.find(c => c.id === $('copy').value);
  $('copy').value = '';
  if (!from || !await ask(`Replace all settings on this page with those of ${from.name}?`, 'Replace')) return;
  city.config = clean(from.config); draw(); touch();
};
$('city').onsubmit = async e => {
  e.preventDefault();
  const config = clean(city.config), wrong = problems(config)[0];
  if (wrong) {
    const box = [...$('sections').children].find(d => d.dataset.title === wrong[0]);
    box.open = true; box.scrollIntoView({ block: 'start' });
    return say(wrong[1]);
  }
  $('save').disabled = true; say('Saving…');
  const now = city;
  dirty = false; // a change made while saving switches it on again
  try {
    const saved = await call('/city', { ...(city.id && { id: city.id }), name: $('city-name').value, nation: Number($('city-nation').value), login: { kind: $('login-kind').value, name: $('login-name').value }, config });
    const i = me.cities.findIndex(c => c.id === saved.id);
    i < 0 ? me.cities.push(saved) : me.cities[i] = saved;
    me.cities.sort((a, b) => a.name.localeCompare(b.name));
    if (dirty) { now.id = saved.id; list() } else {
      const opened = opens(); open(me.cities.find(c => c.id === saved.id)); draw(opened); say('Saved');
    }
  } catch (err) {
    dirty = true; say(message(err));
    const at = { city_name: 'city-name', twin: 'city-name', nation: 'city-nation', login_name: 'login-name' }[err.message];
    if (at) $(at).focus();
  }
  $('save').disabled = false;
};
$('remove').onclick = async () => {
  if (!await ask(`Remove ${city.name} and its settings? Nothing changes in the game.`, 'Remove')) return;
  try {
    await call('/city/delete', { id: city.id });
    me.cities = me.cities.filter(c => c.id !== city.id);
    open(me.cities[0] ?? null); say('Removed');
  } catch (err) { say(message(err)) }
};

/* ---- pause: works at once, without Save ---- */
const paused = c => c.paused === -1 || c.paused * 1000 > Date.now();
function pause() {
  const on = !!city.id && paused(city), end = new Date(city.paused * 1000), today = end.toDateString() === new Date().toDateString();
  $('pause').hidden = !city.id; $('pause').classList.toggle('on', on); $('pause-on').checked = on; $('pause-time').hidden = on;
  $('pause-text').textContent = !on ? 'Leave the time empty to pause until you switch the bot on again.'
    : (city.paused === -1 ? 'Paused until you switch the bot on again.' : `Paused until ${end.toLocaleString([], { ...(!today && { dateStyle: 'medium' }), timeStyle: 'short' })}.`)
      + ' The bot does nothing here, also no Peace Shield. It notices a change within about 10 minutes.';
}
$('pause-on').onchange = async () => {
  const now = city, box = $('pause-on'), h = $('pause-hours'), m = $('pause-minutes');
  const time = h.value || m.value ? Number(h.value) * 60 + Number(m.value) : null;
  if (box.checked && (h.validity.badInput || m.validity.badInput || time === 0)) { box.checked = false; return say(TEXT.minutes) }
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
setInterval(() => { if (me && city?.paused > 0 && !paused(city)) { city.paused = 0; pause(); list() } }, 5000); // the time is up

/* ---- the form, drawn from schema.js ---- */
const opens = () => new Set([...$('sections').children].filter(d => d.open).map(d => d.dataset.title));
function draw(opened = opens()) {
  $('sections').replaceChildren(...SECTIONS.map(s => {
    const count = el('span'), body = el('div', { className: 'body' });
    const box = el('details', { open: opened.has(s.title) }, el('summary', {}, s.title, count), body);
    box.dataset.title = s.title;
    const tell = () => {
      const all = s.items.filter(f => f.type === 'task' || f.path === 'world_battle.troops_home');
      const n = all.filter(f => f.type === 'task' ? city.config.tasks.includes(f.key) : city.config.world_battle.troops_home).length;
      count.textContent = !n ? 'Off' : all.length > 1 ? `${n} of ${all.length} on` : 'On'; count.className = n ? 'on' : '';
    };
    if (s.note) body.append(el('p', { className: 'note' }, s.note));
    let parts = [], on = true; // settings under a task that is off are dimmed
    for (const f of s.items) {
      if (f.type === 'task') {
        const mine = parts = [];
        on = city.config.tasks.includes(f.key);
        body.append(toggle(f, on, v => {
          city.config.tasks = TASKS.filter(t => t === f.key ? v : city.config.tasks.includes(t));
          mine.forEach(p => p.classList.toggle('off', !v)); tell();
        }));
      } else {
        const p = field(f, tell);
        if (f.path !== 'world_battle.troops_home') { p.classList.toggle('off', !on); parts.push(p) }
        body.append(p);
      }
    }
    tell();
    return box;
  }));
}
function toggle(f, value, change) {
  const box = el('input', { type: 'checkbox', checked: value, role: 'switch', onchange: () => { change(box.checked); touch() } });
  return el('label', { className: 'switch' + (f.type === 'task' ? ' task' : '') }, box, el('span', {}, f.label, f.help && el('small', {}, f.help)));
}
let ids = 0;
function choose(options, value, change, id) {
  const s = el('select', { id, onchange: () => { change(options[s.selectedIndex][0]); touch() } }, ...options.map(([, t]) => el('option', {}, t)));
  s.selectedIndex = Math.max(0, options.findIndex(o => o[0] === value));
  return s;
}
function number(value, min, max, change, id) {
  const i = el('input', { id, type: 'number', inputMode: 'numeric', min, max, value, oninput: () => { if (i.value !== '') change(Number(i.value)); touch() } });
  i.onchange = () => { const v = Math.min(max, Math.max(min, Math.round(Number(i.value) || min))); i.value = v; change(v) };
  return i;
}
const check = (label, checked, change) => { const i = el('input', { type: 'checkbox', checked, onchange: () => { change(i.checked); touch() } }); return el('label', { className: 'check' }, i, label) };
function field(f, tell) {
  const [a, b] = f.path.split('.'), get = () => city.config[a][b], set = v => { city.config[a][b] = v }, id = 'f' + ++ids;
  if (f.type === 'bool') return toggle(f, get(), v => { set(v); tell() });
  if (f.type === 'int') return el('div', { className: 'row' }, el('label', { htmlFor: id }, f.label), number(get(), f.min, f.max, set, id), f.after || null);
  if (f.type === 'pick') return el('div', { className: 'row' }, el('label', { htmlFor: id }, f.label), choose(f.options, get(), set, id));
  if (f.type === 'many') return el('fieldset', {}, el('legend', {}, f.label), el('div', { className: 'checks' }, ...f.options.map(([k, t]) =>
    check(t, get().includes(k), v => set(f.options.map(o => o[0]).filter(x => x === k ? v : get().includes(x)))))));
  if (f.type === 'order') return ordered(f, get, set);
  return buildings(f, get, set);
}
function ordered(f, get, set) {
  const names = Object.fromEntries(f.options), all = [...get(), ...f.options.map(o => o[0]).filter(k => !get().includes(k))], ol = el('ol');
  const on = new Set(get()), store = () => set(all.filter(k => on.has(k)));
  const show = focus => {
    ol.replaceChildren(...all.map((k, i) => {
      const move = (step, sign, word) => el('button', { type: 'button', className: 'move', disabled: !all[i + step], 'aria-label': `Move ${names[k]} ${word}`,
        onclick: () => { all.splice(i + step, 0, ...all.splice(i, 1)); store(); touch(); show([i + step, word]) } }, sign);
      return el('li', {}, check(names[k], on.has(k), v => { v ? on.add(k) : on.delete(k); store() }), move(-1, '↑', 'up'), move(1, '↓', 'down'));
    }));
    if (focus) { const bs = ol.children[focus[0]].querySelectorAll('.move'), b = bs[focus[1] === 'up' ? 0 : 1]; (b.disabled ? bs[focus[1] === 'up' ? 1 : 0] : b).focus() }
  };
  show();
  return el('fieldset', {}, el('legend', {}, f.label), ol);
}
function buildings(f, get, set) {
  const box = el('fieldset');
  const renew = v => { set(clean({ recruit: { buildings: v } }).recruit.buildings); touch(); show() }; // numbers them again
  const show = () => {
    const rows = get();
    const cell = (label, make) => { const id = 'f' + ++ids; return el('div', {}, el('label', { htmlFor: id }, label), make(id)) };
    box.replaceChildren(el('legend', {}, f.label), el('p', { className: 'note' }, 'The training buildings of this city. Amount 0 trains as many as possible.'), ...rows.map((b, i) => el('div', { className: 'building' },
      check(b.name, b.enabled, v => { b.enabled = v }),
      cell('Level', id => choose([[0, 'Highest'], ...Array.from({ length: 10 }, (_, n) => [n + 1, 'Lv.' + (n + 1)])], b.level, v => { b.level = v }, id)),
      cell('Troop type', id => choose([[1, '1st type'], [2, '2nd type']], b.troop, v => { b.troop = v }, id)),
      cell('Amount', id => number(b.amount, 0, 1000000, v => { b.amount = v }, id)),
      el('button', { type: 'button', className: 'move', 'aria-label': 'Remove ' + b.name, onclick: () => renew(rows.filter((_, j) => j !== i)) }, '×'))),
      el('div', { className: 'adds' }, ...KINDS.map(k => el('button', { type: 'button', disabled: rows.length > 8, onclick: () =>
        renew([...rows, { name: k, enabled: true }].sort((x, y) => KINDS.findIndex(n => x.name.startsWith(n)) - KINDS.findIndex(n => y.name.startsWith(n)))) }, 'Add ' + k.toLowerCase()))));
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
  linkSay('It can then read your cities and their settings, and nothing else. Did somebody send you this link? Then do not allow it.', false);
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
    linkSay(allow ? 'Connected. You can go back to the bot now.' : 'Not connected.', true);
  } catch (err) { me ? linkSay(message(err), true) : $('link').close() }
  $('link-yes').disabled = $('link-no').disabled = false;
}
$('link-yes').onclick = () => answer(true);
$('link-no').onclick = () => answer(false);
$('link-close').onclick = () => $('link').close();
addEventListener('hashchange', linking);

/* ---- account ---- */
function keyText() {
  $('key-text').textContent = (me.admin ? 'Your bot sees the cities of all users.' : 'Only needed if you run the bot yourself. It then sees your cities.') + (me.bot ? ' You have a key. A new one replaces it.' : '');
  $('key-new').textContent = me.bot ? 'Make a new bot key' : 'Make a bot key';
  $('computers').hidden = !me.computers;
  $('computers-text').textContent = me.computers === 1 ? '1 computer is connected with a code.' : `${me.computers} computers are connected with a code.`;
}
$('account-open').onclick = () => { keyText(); telegram(); $('account-say').textContent = ''; $('account').showModal() };
$('account-close').onclick = () => $('account').close();
$('key-new').onclick = async () => {
  try {
    if (me.bot && !await ask('Make a new key? The old one stops working right away.', 'Make a new key')) return;
    const { key } = await call('/key');
    me.bot = true; keyText();
    secret('Your bot key', 'Paste this in the settings window of the bot, on the page Online cities. It is shown once. Keep it to yourself.', key);
  } catch (err) { $('account-say').textContent = message(err) }
};
$('unlink').onclick = async () => {
  if (!await ask('Disconnect all computers that were connected with a code? The bot stops getting your settings there.', 'Disconnect')) return;
  try { await call('/unlink'); me.computers = 0; keyText(); $('account-say').textContent = 'Disconnected.' }
  catch (err) { $('account-say').textContent = message(err) }
};
/* warnings on Telegram: the link opens it, and the page looks whether Start was pressed there */
function telegram(text = '') {
  const t = me.telegram;
  $('telegram').hidden = !t; $('telegram-say').textContent = text;
  if (!t) return;
  $('telegram-text').textContent = t.on ? 'Telegram is connected. You get one message when the bot has a problem that it cannot solve, such as a game that does not react any more. Paused cities give no warning.'
    : 'Get a message on Telegram when the bot has a problem that it cannot solve, such as a game that does not react any more. Do this on a device where you use Telegram.';
  $('telegram-start').hidden = t.on; $('telegram-open').hidden = $('telegram-hand').hidden = true;
  $('telegram-silent-row').hidden = $('telegram-test').hidden = $('telegram-stop').hidden = !t.on;
  $('telegram-silent').checked = t.silent;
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
    $('telegram-say').textContent = 'Open Telegram and press Start there. Then come back here.';
    clearInterval(looking);
    const until = Date.now() + 9e5;
    looking = setInterval(async () => {
      if (!me || !$('account').open || Date.now() > until) return clearInterval(looking);
      const t = await call('/telegram').catch(() => null);
      if (t?.on && me) { clearInterval(looking); me.telegram = t; telegram('Connected.') }
    }, 4000);
  } catch (err) { if (me) telegram(message(err)) }
  start.disabled = false;
};
$('telegram-test').onclick = () => telegramDo($('telegram-test'), async () => { await call('/telegram/test'); return 'Sent. Look on Telegram.' });
$('telegram-stop').onclick = () => telegramDo($('telegram-stop'), async () => { me.telegram = await call('/telegram/stop'); return 'Disconnected.' });
$('telegram-silent').onchange = () => telegramDo($('telegram-silent'), async () => { me.telegram = await call('/telegram/silent', { silent: $('telegram-silent').checked }); return 'Saved.' });
const wrongPass = err => err.message === 'login' ? 'That is not your current password.' : message(err);
$('password-form').onsubmit = async e => {
  e.preventDefault(); $('account-say').textContent = 'Changing…';
  try {
    await call('/password', { old: await stretch(me.name, $('old').value), pass: await stretch(me.name, $('new').value) });
    $('password-form').reset(); $('account-say').textContent = 'Password changed. Other devices are logged out.';
  } catch (err) { $('account-say').textContent = wrongPass(err) }
};
$('delete-form').onsubmit = async e => {
  e.preventDefault();
  if (!await ask('Delete your account and all your cities? This cannot be undone, and time you paid for is lost.', 'Delete everything')) return;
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

$('login-kind').replaceChildren(...LOGINS.map(([value, name]) => el('option', { value }, name)));
setMode('login');
token ? load().then(linking).catch(err => { if (token) { $('wait').textContent = message(err) } }) : view();
