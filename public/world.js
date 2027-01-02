// The world scan: its settings and what the bot found, per world (nation number) and not per city.
import { TOP_LEVEL, cleanWorld, worldProblem } from './schema.js';

export const worldTexts = { changed_world: 'These settings were changed in the meantime, here or in the bot. Reload the page.' };

export const worldButtons = (me, now, go, { t, button, el }) => me.worlds.map(w => {
  const b = button(w.nation === now, () => go(w), t('World scan'), el('small', {}, t(w.config.on ? 'Nation #{0}' : 'Nation #{0}, off', w.nation)));
  b.classList.add('world');
  return b;
});

export async function world(form, me, w, { el, t, call, message, locale, dirty }) {
  const c = structuredClone(w.config), status = el('p', { role: 'status' }, t(w.updated ? 'Saved {0}' : 'Not set up yet', w.updated && new Date(w.updated).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' })));
  const touch = () => { dirty(true); status.textContent = t('Not saved yet') }, save = el('button', { className: 'main' }, t('Save'));
  const on = el('input', { type: 'checkbox', role: 'switch', checked: c.on, id: 'world-on', onchange: () => { c.on = on.checked; touch() } });
  const tags = el('input', { id: 'world-tags', value: c.alliances.join(', '), maxLength: 2000, autocomplete: 'off', spellcheck: false, placeholder: 'ABC, XYZ', oninput: () => { c.alliances = tags.value.split(/[,;\s]+/); touch() } });
  const box = el('div', { id: 'world-limits' });
  const limits = () => box.replaceChildren(...Array.from({ length: TOP_LEVEL - c.min_level + 1 }, (_, i) => {
    const level = c.min_level + i, n = el('input', { type: 'number', inputMode: 'numeric', min: 0, max: 1e9, value: c.limits[level] ?? '', placeholder: t('no limit'),
      oninput: () => { if (n.value === '') delete c.limits[level]; else c.limits[level] = Number(n.value); touch() } });
    return el('label', {}, t('Level {0}', level), n);
  }));
  const least = el('input', { id: 'world-min', type: 'number', inputMode: 'numeric', min: 1, max: TOP_LEVEL, value: c.min_level, oninput: touch,
    onchange: () => { c.min_level = Math.min(TOP_LEVEL, Math.max(1, Math.round(Number(least.value) || 1))); least.value = c.min_level; limits() } });
  limits();
  const list = el('section', { className: 'card', id: 'world-found' }, el('h3', {}, t('Found')), el('p', { className: 'note' }, t('Loading…')));
  form.replaceChildren(el('h2', {}, t('World scan, nation #{0}', w.nation)),
    el('div', { className: 'card' }, el('label', { className: 'switch' }, on, el('span', {}, el('b', {}, t('Scan this world')),
      el('small', {}, t('The bot looks at the whole map in parts, between its other work, and scouts cities of other alliances. Never while your own city has a Peace Shield.')))),
      el('label', { htmlFor: 'world-tags' }, t('Alliances that are allowed (the letters between brackets)')), tags, el('p', { className: 'note' }, t('Their cities are never scouted. Put a comma between two alliances, and do not forget your own.')),
      el('div', { className: 'row' }, el('label', { htmlFor: 'world-min' }, t('Scout cities from level')), least),
      el('fieldset', {}, el('legend', {}, t('Most troops allowed, by city level')), el('p', { className: 'note' }, t('Leave a level empty for no limit.')), box)),
    list, el('div', { className: 'bar' }, status, save));
  form.hidden = false;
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
  const draw = () => rows.replaceChildren(...f.rows.filter(r => !only.checked || r.why === 'troops').map(r => el('details', { className: r.why },
    el('summary', {}, el('b', {}, `${r.tag && `(${r.tag}) `}${r.name}`), el('span', {}, t('Level {0}', r.level ?? '?')), el('span', {}, `X ${r.x} Y ${r.y}`),
      el('span', {}, r.troops === null ? t('Not scouted yet') : r.limit === null ? t('{0} troops', num(r.troops)) : t('{0} troops, {1} allowed', num(r.troops), num(r.limit)))),
    el('p', {}, t(r.why === 'troops' ? 'More troops than allowed for this level' : 'Alliance is not on the list')), ...r.info.map(x => el('p', { className: 'note' }, x)), r.at ? el('p', { className: 'note' }, t('Scouted {0}', time(r.at))) : null)));
  draw();
  box.replaceChildren(el('h3', {}, t('Found')), el('p', { className: 'note' }, f.at ? t('Map done in this round: {0}%. Cities seen: {1}. Last change: {2}.', f.done, num(f.seen), time(f.at)) : t('The bot has not scanned this world yet.')),
    ...f.rows.length ? [el('label', { className: 'check' }, only, t('Only cities with too many troops')), rows] : []);
}
