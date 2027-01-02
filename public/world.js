// The world scan: its settings and what the bot found, per world (nation number) and not per city.
import { TOP_LEVEL, TOP_TROOP, cleanWorld, worldProblem } from './schema.js';

export const worldTexts = { changed_world: 'These settings were changed in the meantime, here or in the bot. Reload the page.' };

export const worldButtons = (me, now, go, { t, button }) => me.worlds.length < 2 ? [] : me.worlds.map(w =>
  button(w.nation === now, () => w.nation !== now && go(w), t('Nation #{0}', w.nation)));

export async function world(form, me, w, { el, t, call, message, locale, dirty }) {
  const c = structuredClone(w.config), status = el('p', { role: 'status' }, t(w.updated ? 'Saved {0}' : 'Not set up yet', w.updated && new Date(w.updated).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' })));
  const touch = () => { dirty(true); status.textContent = t('Not saved yet') }, save = el('button', { className: 'main' }, t('Save'));
  const scanning = me.cities.filter(x => x.nation === w.nation && x.config?.world_scan?.scan).map(x => x.name);
  const tags = el('input', { id: 'world-tags', value: c.alliances.join(', '), maxLength: 2000, autocomplete: 'off', spellcheck: false, placeholder: 'ABC, XYZ', oninput: () => { c.alliances = tags.value.split(/[,;\s]+/); touch() } });
  const box = el('tbody'), few = (to, level, max, min, hint, label) => {
    const n = el('input', { type: 'number', inputMode: 'numeric', min, max, value: to[level] ?? '', placeholder: hint, 'aria-label': `${t('Level {0}', level)}: ${label}`,
      oninput: () => { if (n.value === '') delete to[level]; else to[level] = Number(n.value); touch() } });
    return el('td', {}, n);
  };
  const limits = () => box.replaceChildren(...Array.from({ length: c.max_level - c.min_level + 1 }, (_, i) => c.min_level + i).map(level =>
    el('tr', {}, el('th', { scope: 'row' }, level), few(c.limits, level, 1e9, 0, t('no limit'), t('Maximum total troops')), few(c.tops, level, TOP_TROOP, 1, t('no limit'), t('Highest troop level')))));
  // from and to: one that passes the other takes it along
  const end = (id, key) => el('input', { id, type: 'number', inputMode: 'numeric', min: 1, max: TOP_LEVEL, value: c[key], oninput: touch, onchange: e => {
    c[key] = Math.min(TOP_LEVEL, Math.max(1, Math.round(Number(e.target.value) || c[key])));
    if (c.min_level > c.max_level) c.min_level = c.max_level = c[key];
    least.value = c.min_level; most.value = c.max_level; limits();
  } });
  const least = end('world-min', 'min_level'), most = end('world-max', 'max_level');
  limits();
  const list = el('section', { className: 'card', id: 'world-found' }, el('h3', {}, t('Found')), el('p', { className: 'note' }, t('Loading…')));
  form.replaceChildren(el('h2', {}, t('World scan, nation #{0}', w.nation)),
    el('div', { className: 'card' }, el('p', {}, t('The bot looks at the whole map in parts, between its other work, and scouts cities of other alliances. Never while your own city has a Peace Shield.')),
      el('p', { id: 'world-who' }, el('b', {}, scanning.length ? t('These cities scan: {0}', scanning.join(', ')) : t('No city scans this world yet.')), ' ', t('Each city has its own switch: Your cities, tab World scan.')),
      el('label', { htmlFor: 'world-tags' }, t('Alliances that are allowed (the letters between brackets)')), tags, el('p', { className: 'note' }, t('Their cities are never scouted. Put a comma between two alliances, and do not forget your own.')),
      el('div', { className: 'row' }, el('label', { htmlFor: 'world-min' }, t('Scout cities from level')), least, el('label', { htmlFor: 'world-max' }, t('to level')), most),
      el('fieldset', {}, el('legend', {}, t('What a city may have, by city level')), el('p', { className: 'note' }, t('The total counts the troops of all levels together. Leave a field empty for no limit.')),
        el('table', { id: 'world-limits' }, el('thead', {}, el('tr', {}, ...[t('City level'), t('Maximum total troops'), t('Highest troop level')].map(h => el('th', { scope: 'col' }, h)))), box))),
    list, el('div', { className: 'bar' }, status, save));
  form.onsubmit = async e => {
    e.preventDefault();
    const config = cleanWorld(c), wrong = worldProblem(config);
    if (wrong) { status.textContent = t(wrong); return tags.focus() }
    save.disabled = true; status.textContent = t('Saving…');
    try {
      Object.assign(w, await call('/world', { nation: w.nation, config, updated: w.updated }));
      Object.assign(me.worlds.find(x => x.nation === w.nation) ?? {}, w);
      dirty(false); tags.value = w.config.alliances.join(', '); status.textContent = t('Saved');
    } catch (err) { status.textContent = message(err) }
    save.disabled = false;
  };
  try { found(list, await call('/world/found', { nation: w.nation }), { el, t, locale }) } catch (err) { list.lastChild.textContent = message(err) }
}

function found(box, f, { el, t, locale }) {
  const time = s => new Date(s * 1000).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' }), num = n => n.toLocaleString(locale());
  const only = el('input', { type: 'checkbox', onchange: () => draw() }), rows = el('div', { id: 'world-rows' });
  const draw = () => rows.replaceChildren(...f.rows.filter(r => !only.checked || r.why !== 'alliance').map(r => el('details', { className: r.why },
    el('summary', {}, el('b', {}, r.name), el('span', { className: 'tag' }, r.tag ? t('Alliance: {0}', r.tag) : t('No alliance')), el('span', {}, t('Level {0}', r.level ?? '?')), el('span', {}, `X ${r.x} Y ${r.y}`),
      r.troops === null ? el('span', {}, t('Not scouted yet')) : el('span', { className: /troops|both/.test(r.why) ? 'bad' : '' }, r.limit === null ? t('{0} troops', num(r.troops)) : t('{0} troops, {1} allowed', num(r.troops), num(r.limit))),
      r.top ? el('span', { className: /level|both/.test(r.why) ? 'bad' : '' }, r.most ? t('Troop level {0}, {1} allowed', r.top, r.most) : t('Troop level {0}', r.top)) : null),
    el('p', {}, t({ troops: 'More troops than allowed for this level', level: 'Troops of a higher level than allowed', both: 'Too many troops, and of a higher level than allowed' }[r.why] ?? 'Alliance is not on the list')), ...r.info.map(x => el('p', { className: 'note' }, x)), r.at ? el('p', { className: 'note' }, t('Scouted {0}', time(r.at))) : null)));
  draw();
  box.replaceChildren(el('h3', {}, t('Found')), el('p', { className: 'note' }, f.at ? t('Map done in this round: {0}%. Cities seen: {1}. Last change: {2}.', f.done, num(f.seen), time(f.at)) : t('The bot has not scanned this world yet.')),
    ...f.rows.length ? [el('label', { className: 'check' }, only, t('Only cities that break a troop rule')), rows] : []);
}
