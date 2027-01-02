// Everything a city can be set to. Used by the page (to draw the form) and by the Cloudflare
// Worker (to check what is saved). The bot has its own list of the same settings: bot/online.py.
import { BUILDINGS, STRENGTH } from './advice.js';
// What a subscription costs: every so many months, in euro cents for each city: [up to so many cities, cents].
// The price of a row counts for all cities of the player.
export const PLANS = {
  month: { months: 1, tiers: [[4, 1000], [9, 800], [Infinity, 750]] },
  half: { months: 6, tiers: [[4, 5000], [9, 4000], [Infinity, 3750]] },
};
export const total = (plan, cities) => cities * PLANS[plan].tiers.find(([most]) => cities <= most)[1];

// How a player logs in to the game. Only the kind and a nickname are kept, never a password.
export const LOGINS = [['', 'Not filled in'], ['facebook', 'Facebook'], ['google', 'Google'], ['game', 'Game account'], ['other', 'Something else']];

const RES = [['food', 'Food'], ['oil', 'Oil'], ['steel', 'Steel'], ['mineral', 'Minerals']];
const ROMAN = ['All levels', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const HALF_HOURS = Array.from({ length: 48 }, (_, i) => [i * 30, `${i >> 1}:${i % 2 ? 30 : '00'}`]); // minutes after 0:00
export const KINDS = ['Camp', 'Factory', 'Workshop'];

// The texts are in English here; words.js has the other languages.
const task = (key, label, help) => ({ type: 'task', key, label, help });
const bool = (path, def, label, help) => ({ type: 'bool', path, def, label, help });
const main = (...x) => ({ ...bool(...x), main: true }); // a switch of its own, also on the overview
const int = (path, def, min, max, label, after = '') => ({ type: 'int', path, def, min, max, label, after });
// How often a task runs, in minutes. null: not known here yet; the bot then keeps its own time and tells it (bot/online.py, tell).
const every = (task, usual) => ({ ...int(task + '.interval', null, 1, 1440, 'Runs every', 'minutes'), usual });
const pick = (path, def, label, options) => ({ type: 'pick', path, def, label, options });
const many = (path, def, label, options) => ({ type: 'many', path, def, label, options });
const order = (path, def, label, options) => ({ type: 'order', path, def, label, options });

export const SECTIONS = [
  { title: 'Gathering', items: [
    task('gather', 'Gather resources', 'Sends free fleets to resources on the world map.'),
    every('gather', 10),
    bool('gather.daily_goals', true, 'Daily goals first', 'First 25,000 food, 25,000 oil, 5,000 steel and 2,500 minerals.'),
    order('gather.resources', ['food', 'oil', 'steel', 'mineral', 'ore'], 'What to gather, most wanted first', [...RES, ['gold', 'Gold'], ['ore', 'Power ore']]),
    bool('gather.prefer_alliance_mines', true, 'Alliance mines first', 'Only mines where nobody is gathering.'),
    bool('gather.split_troops', true, 'Share the troops evenly over the fleets'),
    int('gather.max_level', 6, 1, 6, 'Start at tile level'),
    int('gather.min_level', 1, 1, 6, 'Go down to tile level'),
    int('gather.max_marches', 4, 1, 5, 'Fleets at a time'),
    pick('gather.max_troop_level', 0, 'Use troops up to level', ROMAN.map((t, i) => [i, t]))] },
  { title: 'Monsters', items: [
    task('monsters', 'Attack monsters', 'Goes one level up after each win.'),
    every('monsters', 5),
    int('monsters.armies', 1, 1, 5, 'Armies at the same time'),
    int('monsters.min_level', 1, 1, 35, 'From level'),
    int('monsters.max_level', 5, 1, 35, 'To level'),
    bool('monsters.daily_goal', true, 'At least 5 monsters a day', 'Also takes lower levels while the daily quest is not done.'),
    bool('monsters.use_items', false, 'Use fuel from the bag when mobility runs out', 'Only fuel you already have.'),
    int('monsters.fuel20', 5, 0, 100, 'Fuel (20)', 'per day at most'),
    int('monsters.fuel50', 2, 0, 100, 'Fuel (50)', 'per day at most'),
    int('monsters.pause_minutes', 60, 5, 1440, 'Without mobility, stop for', 'minutes'),
    int('monsters.resume_at', 50, 10, 100, 'Start again at mobility')] },
  { title: 'City Ruins', items: [
    task('ruins_explore', 'Explore the ruins', 'Each zone twice a day, at a level you have won before.'),
    many('ruins_explore.zones', ['refugee', 'academy', 'capital', 'industry', 'military'], 'Zones', [['refugee', 'Refugee Rescue'],
      ['academy', 'Academy Action'], ['capital', 'Capital Capture'], ['industry', 'Industrial Recovery'], ['military', 'Military Zone']]),
    task('ruins_rally', 'Rally on the ruins', 'Two a day, with one army. Your alliance sees them.'),
    pick('ruins_rally.mode', 'join', 'Rallies', [['join', 'Join those of my alliance'], ['start', 'Start one myself'], ['both', 'Join one, otherwise start one']]),
    pick('ruins_rally.minutes', 5, 'My own rally waits', [[5, '5 minutes'], [10, '10 minutes'], [30, '30 minutes']])] },
  { title: 'Troops', items: [
    task('recruit', 'Train troops', 'Collects finished troops and trains new ones.'),
    every('recruit', 10),
    { type: 'buildings', path: 'recruit.buildings', label: 'Buildings' },
    bool('recruit.speedups', false, 'Finish trainings with speedups', 'Only speedups you already have. Uses resources faster.'),
    ...[['r', 'Recruitment', [300, 20, 5, 2]], ['g', 'General', [30, 0, 0, 0]]].flatMap(([k, name, def]) =>
      [[5, '5 min'], [60, '1 hour'], [120, '2 hours'], [480, '8 hours']].map(([m, t], i) =>
        int(`recruit.${k}${m}`, def[i], 0, 999, ['{0} speedup, {1}', name, t], 'per day at most'))),
    int('recruit.speedup_waste', 30, 0, 480, 'Waste at most', 'minutes per training'),
    task('heal', 'Heal wounded troops', 'Costs resources.'),
    every('heal', 10)] },
  { title: 'City resources', items: [
    task('collect', 'Collect from the buildings in the city'),
    every('collect', 30),
    many('collect.resources', RES.map(r => r[0]), 'From', [['food', 'Farms'], ['oil', 'Refineries'], ['steel', 'Steel mills'], ['mineral', 'Mineral mines']]),
    task('harvest', 'Use the Harvest skill', 'Only if you have learned it.'),
    task('market_sell', 'Sell at the Black Market', 'Sells for Cash, once per refresh of the market.'),
    many('market_sell.resources', RES.map(r => r[0]), 'Sell', RES),
    task('depot_sale', 'Free offers of the Depot'),
    pick('depot_sale.resource', 'food', 'Take', [['food', 'Food'], ['oil', 'Oil'], ['steel', 'Steel'], ['crystal', 'Power ore']]),
    task('ranking', 'Collect the Ranking reward')] },
  { title: 'Daily', note: 'Small jobs that give something for free every day.', items: [
    task('daily_login', 'Take the daily login reward', 'Once per game day.'),
    task('alliance_gifts', 'Collect the alliance gifts', 'Looks every half hour.'),
    task('alliance_decoration', 'Donate to the Alliance Decoration', 'Only when it is free. Looks every hour.'),
    task('officer_recruit', 'Recruit an officer when it is free', 'Only while the icon Recruit shows in your city, one officer each time.'),
    task('island_visit', 'Visit the first island in the list', 'Once per game day.'),
    task('antique_explore', 'Explore antiques', 'Only the free explorations.'),
    task('iron_grip', "Attack Doom's Iron Grip", 'Every Tuesday: the 10 attacks, one at a time, with healing in between. Gathering, monsters and ruins wait for it, 3 hours at most.'),
    task('tyrannosaurus', 'Join the dino rallies (Tyrannosaurus Invasion)', "Every Wednesday: keeps the game's Auto-Join on until you have all 10 rewards. One fleet stays home for it.")] },
  { title: 'Alliance', items: [
    task('alliance_help', 'Help the alliance', 'Presses Help All.'),
    every('alliance_help', 2),
    task('alliance_donate', 'Donate to alliance technology', 'Donates steel.'),
    every('alliance_donate', 60),
    int('alliance_donate.max_donations', 20, 1, 50, 'Donations each time, at most'),
    task('alliance_institute', 'Give Tech Chips to the Alliance Institute'),
    int('alliance_institute.max_chips', 50, 1, 50, 'Tech Chips per day, at most'),
    task('elite_zombie', 'Challenge Elite Zombie', 'The 2 free battles a day. No troops are lost.')] },
  { title: 'Uranium', note: 'From city level 30.', items: [
    task('uranium', 'Collect uranium'),
    every('uranium', 60),
    task('deep_mining', 'Deep mining', 'Takes the best mine that nobody holds. Never attacks players.'),
    int('deep_mining.collect_after', 12, 1, 48, 'Collect from the mine after', 'hours')] },
  { title: 'World battle', note: 'Every second Sunday, when two worlds fight.', items: [
    main('world_battle.troops_home', false, 'Keep the troops home', 'Calls back the fleets and sends none until it is over.'),
    task('shield', 'Keep a Peace Shield up', 'Uses free charges first, then shields from your bag.'),
    task('attack_shield', 'Put up a Peace Shield when attacked', 'On every day: when the light on the Recon Center is red and this city is on the right in Alliance Battles. Only shields you already have. The bot sees only the city that is open, and nothing while it is stopped or paused.'),
    { type: 'week', path: 'world_battle.week', def: null, label: 'Next battle', after: 'and then every 2 weeks', always: true },
    { ...int('world_battle.hours_before', null, 0, 72, 'Start', 'hours before that Sunday starts'), usual: 6, always: true },
    { ...int('world_battle.until', null, 1, 24, 'End at', "o'clock on Sunday (24 = midnight)"), usual: 24, always: true }] },
  { title: 'World scan', note: 'Finds cities in your world that break the rules. The rules and the results are at the top, under World scan.', items: [
    main('world_scan.scan', false, 'Scan the world with this city', 'It looks at the map and sends the scouts; more cities in the same world share the work. Only with the game in English.')] },
  { title: 'Special events', note: 'The bot stops 5 minutes before the event, also for your other cities in the same BlueStacks, and goes on by itself afterwards. So it does not throw you out while you play.', items: [
    main('event_pause.elite_wars', false, 'Stop during Elite Wars', 'The bot reads the start in the game and goes on 50 minutes after it. Only with the game in English.'),
    ...[['doom_arena', 'doom', 'Stop during Doom Arena'], ['zombie_uprise', 'zombie', 'Stop during Zombie Uprise']].flatMap(([event, name, label]) => [
      main('event_pause.' + event, false, label, 'The game does not tell the bot when, so fill in when your alliance does it.'),
      pick(`event_pause.${name}_day`, 7, 'Day', [[7, 'Every day'], ...DAYS.map((d, i) => [i, d])]),
      pick(`event_pause.${name}_at`, 840, 'Starts at (server time, the game day starts at 0:00)', HALF_HOURS),
      int(`event_pause.${name}_minutes`, 60, 10, 240, 'Stop for', 'minutes')])] },
];
// World battles are every second Sunday: week 0 = 13 December 2026 and on, week 1 = the Sundays in between.
// The next one from today (this computer's date), as a Date.
export function battle(week, today = new Date()) {
  const day = Math.floor(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) / 864e5), first = 20800 + week * 7;
  return new Date((first + Math.ceil((day - first) / 14) * 14) * 864e5); // midnight UTC of that day
}
// The levels of the buildings, for the tab Advice. The player fills them in; 0 = not filled in. The bot does nothing with them.
export const LEVELS = BUILDINGS.map(([key, label]) => int('levels.' + key, 0, 0, 60, label));
// The scores of the game's Strength Analysis, for the same tab.
export const SCORES = STRENGTH.map(([key, label]) => int('strength.' + key, 0, 0, 2000, label));
export const ITEMS = [...SECTIONS.flatMap(s => s.items), ...LEVELS, ...SCORES];
// the order in which the bot runs them
export const TASKS = ['shield', 'alliance_help', 'alliance_donate', 'alliance_institute', 'elite_zombie', 'heal', 'ruins_rally', 'ruins_explore', 'monsters',
  'gather', 'recruit', 'collect', 'harvest', 'market_sell', 'depot_sale', 'ranking', 'uranium', 'deep_mining',
  'daily_login', 'alliance_gifts', 'alliance_decoration', 'officer_recruit', 'island_visit', 'antique_explore', 'attack_shield', 'iron_grip', 'tyrannosaurus'];

// What the bot counts per day, in the order of the card Today: [key, name]. See bot/counters.py there.
const named = key => [key, ITEMS.find(f => f.key === key).label];
export const COUNTERS = new Map([['tyrannosaurus', 'Tyrannosaurus Invasion'], ['iron_grip', "Doom's Iron Grip"], ['mother_of_doom', 'Mother of Doom'],
  ...['elite_zombie', 'deep_mining', 'ruins_explore', 'ruins_rally', 'alliance_institute', 'ranking', 'depot_sale', 'daily_login', 'island_visit', 'alliance_donate', 'alliance_decoration', 'officer_recruit', 'antique_explore'].map(named),
  ...ITEMS.filter(f => /^(monsters\.fuel|recruit\.[rg])\d/.test(f.path)).map(f => [f.path.split('.')[1], f.label])]);
// The counts of a city as the bot sent them, only what is known here: {key: [done, most]}; null = not seen yet, or no limit.
export function counts(input) {
  const ok = n => Number.isInteger(n) && n >= 0 && n < 1e5, out = {};
  for (const key of COUNTERS.keys()) {
    const v = input && Object.hasOwn(input, key) && input[key];
    if (Array.isArray(v) && v.length === 2 && (v[0] === null || ok(v[0])) && (v[1] === null || ok(v[1]))) out[key] = v;
  }
  return out;
}

const whole = (v, min, max, def) => typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : def;
const building = (name, enabled = true) => ({ name, enabled, level: 0, troop: 1, amount: 0 });

// Returns complete, valid settings, whatever goes in. v 2: with the daily tasks, v 3: with attack_shield, v 4: with iron_grip and
// tyrannosaurus; for what an older version does not have the bot goes by its own window. A setting that is null here is not
// known yet: there the window counts too.
// level 0 = highest, amount 0 = as many as possible.
export function clean(input) {
  const inp = input && typeof input === 'object' ? input : {}, out = { v: 4, tasks: TASKS.filter(t => Array.isArray(inp.tasks) && inp.tasks.includes(t)) };
  for (const f of ITEMS) {
    if (!f.path) continue;
    const [a, b] = f.path.split('.'), v = Object.hasOwn(inp, a) ? inp[a]?.[b] : undefined, keys = f.options?.map(o => o[0]);
    (out[a] ??= {})[b] = f.type === 'bool' ? (typeof v === 'boolean' ? v : f.def)
      : f.type === 'int' ? whole(v, f.min, f.max, f.def)
      : f.type === 'week' ? (v === 0 || v === 1 ? v : f.def)
      : f.type === 'pick' ? (keys.includes(v) ? v : f.def)
      : f.type === 'many' ? (Array.isArray(v) ? keys.filter(k => v.includes(k)) : [...f.def])
      : f.type === 'order' ? (Array.isArray(v) ? [...new Set(v)].filter(k => keys.includes(k)) : [...f.def])
      : buildings(v);
  }
  return out;
}
// One setting by its path: 'task.gather' (on or off) or 'gather.max_level'.
export const PATHS = [...TASKS.map(t => 'task.' + t), ...ITEMS.filter(f => f.path).map(f => f.path)];
export function get(config, path) {
  const [a, b] = path.split('.');
  return a === 'task' ? config.tasks.includes(b) : config[a][b];
}
export function put(config, path, value) {
  const [a, b] = path.split('.');
  if (a === 'task') config.tasks = TASKS.filter(t => t === b ? value : config.tasks.includes(t));
  else config[a][b] = value;
}
export const equal = (x, y) => JSON.stringify(x) === JSON.stringify(y);
// Two places changed the settings: `now` with what was changed between `was` and `mine`.
export function merge(now, was, mine) {
  const out = clean(now);
  was = clean(was); mine = clean(mine);
  for (const p of PATHS) if (!equal(get(was, p), get(mine, p))) put(out, p, get(mine, p));
  return clean(out);
}
function buildings(v) {
  if (!Array.isArray(v)) return ['Camp 1', 'Camp 2', 'Factory 1', 'Factory 2', 'Workshop 1'].map(n => building(n));
  const count = {};
  return v.slice(0, 9).flatMap(b => {
    const kind = KINDS.find(k => String(b?.name).startsWith(k));
    if (!kind) return [];
    count[kind] = (count[kind] ?? 0) + 1;
    return [{ name: `${kind} ${count[kind]}`, enabled: b.enabled !== false, level: whole(b.level, 0, 10, 0), troop: b.troop === 2 ? 2 : 1, amount: whole(b.amount, 0, 1e6, 0) }];
  });
}

// What has to be put right before saving: [[section title, text]].
export function problems(c) {
  const on = t => c.tasks.includes(t), out = [], say = (bad, where, text) => bad && out.push([where, text]);
  say(on('gather') && !c.gather.resources.length, 'Gathering', 'Pick at least one resource to gather.');
  say(c.gather.min_level > c.gather.max_level, 'Gathering', 'The lowest tile level is above the level to start at.');
  say(c.monsters.min_level > c.monsters.max_level, 'Monsters', 'The from level is above the to level.');
  say(c.monsters.use_items && !c.monsters.fuel20 && !c.monsters.fuel50, 'Monsters', 'Allow at least one fuel per day, or switch fuel off.');
  say(on('ruins_explore') && !c.ruins_explore.zones.length, 'City Ruins', 'Pick at least one zone to explore.');
  say(on('recruit') && !c.recruit.buildings.some(b => b.enabled), 'Troops', 'Switch on at least one building.');
  say(on('collect') && !c.collect.resources.length, 'City resources', 'Pick at least one kind of building to collect from.');
  say(on('market_sell') && !c.market_sell.resources.length, 'City resources', 'Pick at least one resource to sell.');
  return out;
}

// ---- the world scan: settings per world (nation number), for all cities of the player there. The same in bot/world.py.
export const TOP_LEVEL = 50, TOP_TROOP = 10, MAX_TROOPS = 1e9, MAX_ALLIANCES = 200, MAX_FOUND = 500;
// alliances: the tags that are left alone. limits: {city level: most troops in all}, a level without one has no limit.
// tops: {city level: the highest level its troops may have}.
// min_level, max_level: cities below or above it are not scouted. 41 is the highest level in the game (Jan 2027).
export function cleanWorld(input) {
  const inp = input && typeof input === 'object' ? input : {}, limits = {}, tops = {};
  for (let l = 1; l <= TOP_LEVEL; l++) {
    const v = inp.limits && Object.hasOwn(inp.limits, l) ? inp.limits[l] : null;
    if (Number.isInteger(v) && v >= 0 && v <= MAX_TROOPS) limits[l] = v;
  }
  for (let l = 1; l <= TOP_LEVEL; l++) {
    const v = inp.tops && Object.hasOwn(inp.tops, l) ? inp.tops[l] : null;
    if (Number.isInteger(v) && v >= 1 && v <= TOP_TROOP) tops[l] = v;
  }
  const tags = Array.isArray(inp.alliances) ? inp.alliances.filter(a => typeof a === 'string').map(a => a.normalize('NFC').replace(/[()\p{C}\s]/gu, '')).filter(a => a && a.length <= 10) : [];
  const low = whole(inp.min_level, 1, TOP_LEVEL, 15);
  return { alliances: [...new Set(tags)].slice(0, MAX_ALLIANCES), limits, tops, min_level: low, max_level: Math.max(low, whole(inp.max_level, 1, TOP_LEVEL, 41)) };
}
// Without a list every city would be scouted, also those of your own alliance.
export const worldProblem = w => !w.alliances.length ? 'Fill in at least one alliance, your own for example. All others get scouted.' : '';
// What the bot found: {at, start, done (0-100), rows}. top: the highest level of its troops, most: the highest it may have.
// why: 'troops' = more than the limit, 'level' = troops of too high a level, 'both', 'alliance' = only not on the list.
export function cleanFound(input) {
  const inp = input && typeof input === 'object' ? input : {}, text = (v, n) => typeof v === 'string' ? v.replace(/\p{C}/gu, '').slice(0, n) : '';
  const int = (v, max) => Number.isInteger(v) && v >= 0 && v <= max ? v : null;
  const rows = (Array.isArray(inp.rows) ? inp.rows : []).filter(r => r && typeof r === 'object' && int(r.x, 9999) !== null && int(r.y, 9999) !== null).slice(0, MAX_FOUND).map(r => ({
    x: r.x, y: r.y, level: int(r.level, 99), tag: text(r.tag, 10), name: text(r.name, 40), troops: int(r.troops, 1e12), limit: int(r.limit, MAX_TROOPS), top: int(r.top, 99), most: int(r.most, 99),
    why: ['troops', 'level', 'both'].includes(r.why) ? r.why : 'alliance', at: int(r.at, 1e11), info: (Array.isArray(r.info) ? r.info : []).slice(0, 30).map(t => text(t, 120)).filter(Boolean) }));
  return { at: int(inp.at, 1e11), round: int(inp.round, 1e6) ?? 0, done: int(inp.done, 100) ?? 0, seen: int(inp.seen, 1e7) ?? 0, rows };
}
