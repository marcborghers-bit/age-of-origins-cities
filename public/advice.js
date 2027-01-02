// What makes a city stronger: worked out from the levels of its buildings and from what the bot does there.
// The same in the bot (bot/advice.py); tests/advice_cases.json is the same file in both repositories.
// From guides by players, read on 2 January 2027: aozcodes.com (what each level needs and opens) and ageoforiginshandbook.com.
// Names of buildings stay English, as in the game.
export const GUIDES = [['aozcodes.com', 'https://aozcodes.com/buildings/main-hall/'], ['ageoforiginshandbook.com', 'https://ageoforiginshandbook.com/guides/aoo-building-priority-guide']];
export const BUILDINGS = [['main_hall', 'Main Hall'], ['city_wall', 'City Wall'], ['garage', 'Garage'], ['academy', 'Academy'], ['hospital', 'Hospital'], ['embassy', 'Embassy'],
  ['depot', 'Depot'], ['recon_center', 'Recon Center'], ['training_grounds', 'Training Grounds'], ['camp', 'Camp'], ['factory', 'Factory'], ['workshop', 'Workshop']];
export const NAMES = { ...Object.fromEntries(BUILDINGS), steel_mill: 'Steel Mill', mineral_mine: 'Mineral Mine', medic_station: 'Medic Station' };
export const HIGHEST = 41; // of the Main Hall, as far as the guides know
// From level 6 on the Main Hall needs this building one level below its own new level, and always the City Wall too.
const NEEDS = ['garage', 'camp', 'depot', 'training_grounds', 'academy', 'garage', 'hospital', 'recon_center', 'embassy', 'garage', 'steel_mill', 'hospital', 'training_grounds', 'depot', 'academy',
  'mineral_mine', 'medic_station', 'factory', 'embassy', 'depot', 'recon_center', 'hospital', 'academy', 'garage', 'workshop', 'recon_center', 'garage', 'depot', 'embassy', 'hospital', 'garage', 'depot',
  'embassy', 'hospital', 'garage', 'embassy'];
// At which level a building opens troops: [its level, theirs].
const TROOPS = {
  camp: [[4, 2], [7, 3], [10, 4], [13, 5], [16, 6], [19, 7], [22, 8], [26, 9], [30, 10], [33, 11], [36, 12], [39, 13]],
  factory: [[4, 2], [7, 3], [10, 4], [13, 5], [16, 6], [19, 7], [22, 8], [26, 9], [30, 10], [34, 11], [37, 12], [40, 13]],
  workshop: [[13, 5], [16, 6], [19, 7], [22, 8], [26, 9], [30, 10], [35, 11], [38, 12], [41, 13]],
};
const RECON = [[12, 'Scout reports then show which troops are in a city.'], [19, 'Scout reports then show exactly how many troops are in a city.'],
  [20, 'All your fleets get a speed bonus of {0}%.', 10], [32, 'All your fleets get a speed bonus of {0}%.', 15], [34, 'All your fleets get a speed bonus of {0}%.', 25]];
// The six parts of the game's own Strength Analysis, the order within one grade, and what raises them. From 650 on (grade S) a part is fine.
export const STRENGTH = [
  ['equipment', 'Equipment', 'Bring every piece to purple, then try for gold, attack pieces first. Gold fails at least half the time, so never risk rare parts.'],
  ['titan', 'Titan', 'Put everything into the female Titan first. Her level must be twice the level of a talent, and the Titan Bay limits it.'],
  ['warplane', 'Warplane', 'Fill every plane slot, then put the materials into the plane that goes with your main army.'],
  ['officer', 'Officer', 'Make the fighting officers of your main army stronger first, and take every free recruit.'],
  ['construction', 'Construction', 'This is probably about your buildings: follow the first part of this page.'],
  ['biochemical', 'Biochemical', 'Give the healing vials to Lucy first. Biochemical Technology then makes your zombie troops stronger.']];
const GRADES = [100, 300, 450, 650];
const OFFICERS = [['Attacking', 'Zeus, Tifa, Alexandria'],
  ['Attacking other players', 'Zeus, Tifa, Alexandria, Maria'],
  ['Defending your city', 'Alexandria, Kingsley'],
  ['Rallies', 'Saki'],
  ['Research', 'Doc Gray, Hacker'],
  ['Building', 'F. Medici'],
  ['Training troops', 'Loreline, Sergeant Barney'],
  ['Gathering', 'I. Medici'],
  ['Healing many wounded', 'Doc Gray, Saki']];
const MOST = 5; // in the second part; the next one appears when one is done

export const GROUPS = { first: 'First: the next level of the Main Hall', then: 'Then: a stronger army and a safer city', strength: "The game's Strength Analysis", bot: 'The bot can do this for you',
  officers: 'Which officers to appoint before you start', habits: 'Good habits' };
const SWITCHES = [['recruit', 'Troops', 'A training building that stands still is lost time.'], ['heal', 'Troops', 'Wounded troops take places in the Hospital, and you miss them in a fight.'],
  ['gather', 'Gathering', 'Without resources your builders stand still.'], ['ruins_explore', 'City Ruins', 'You rescue refugees there, and they raise the prosperity of your city.'],
  ['alliance_donate', 'Alliance', 'Better alliance technology also makes your city stronger.'], ['officer_recruit', 'Daily', 'Free officers, and parts to make the ones you have stronger.'],
  ['attack_shield', 'World battle', 'Every attack costs you troops and resources.']];
const HABITS = [
  ['research', 'Keep the Academy busy: first construction and research speed, then fleet size and attack', 'What saves time helps with everything that comes after it.'],
  ['fighters', 'Make a few fighting officers strong, not all of them', 'Players often pick Tifa, Zeus and Alexandria.'],
  ['commander', 'Finish large upgrades on the right day of Strongest Commander', 'Save speedups for that day. The same upgrade then also earns you rewards.'],
  ['fleet', 'Build a fleet around long-range troops, with melee troops in front', 'The front takes the hits. If many long-range troops die, the front is too thin.'],
  ['equipment', 'Go for purple equipment first, and for gold after that', 'Green and blue are soon replaced. An upgrade can fail, and then the materials are gone.'],
  ['packs', 'Open resource packs only when you need them', 'Attackers cannot take what is still in a pack.']];

// config: the complete settings of a city (clean in schema.js); label(task): what the switch of a task is called.
// [{group, id, text, why, to}]: text and why are [English text, ...parts], to = the tab with the setting.
export function advise(config, label = x => x) {
  const level = config.levels, hall = level.main_hall, next = hall + 1, out = [], needed = new Set();
  const say = (group, id, text, why, to) => out.push({ group, id, text: [text].flat().map(String), why: [why].flat().map(String), to });
  const up = (group, kind, key, to, why) => say(group, `${kind}:${key}:${to}`, ['Upgrade {0} to level {1}', NAMES[key], to], why);
  if (hall >= HIGHEST) say('first', 'top', ['The guides know the Main Hall up to level {0}', HIGHEST], 'Look in the game if there is a higher one.');
  else if (hall) {
    for (const key of ['city_wall', NEEDS[next - 6]]) {
      if (!key || next < 3) continue;
      needed.add(key);
      if (level[key]) { if (level[key] < hall) up('first', 'need', key, hall, ['The Main Hall needs it for level {0}. Now it is at level {1}.', next, level[key]]) }
      else say('first', `look:${key}:${hall}`, ['Check that {0} is at level {1}', NAMES[key], hall], ['The Main Hall needs it for level {0}.', next]);
    }
    if (!out.some(x => x.id.startsWith('need'))) up('first', 'hall', 'main_hall', next, 'Most other buildings cannot go higher than the Main Hall.');
    if (hall >= 28 && hall <= 30) say('first', 'core', 'Save food, oil, steel and minerals for the Core Mining Station', 'It gives the uranium that the Main Hall costs from level 31 on. It opens at city level 30, once your nation has 30 cities of that level.');
  }
  const then = (key, most, lag, why) => { const to = Math.min(hall, most); if (level[key] && !needed.has(key) && to - level[key] >= lag) up('then', 'up', key, to, why) };
  for (const [key, steps] of Object.entries(TROOPS)) {
    const best = steps.findLast(([at]) => at <= hall);
    if (best && level[key] && level[key] < best[0] && !needed.has(key)) up('then', 'troops', key, best[0], ['It opens troops of level {0}.', best[1]]);
  }
  then('garage', HIGHEST, 1, 'Every level makes your fleets larger, for gathering and for fighting.');
  then('hospital', HIGHEST, 2, 'When the Hospital is full, wounded troops die. Upgrade the Medic Stations first: that is faster and cheaper.');
  then('academy', HIGHEST, 2, 'It opens better technology.');
  then('embassy', HIGHEST, 2, ['Your alliance can then help {0} times with an upgrade. Now {1} times.', Math.min(hall, HIGHEST) + 4, level.embassy + 4]);
  const recon = RECON.findLast(([at]) => at <= hall);
  if (recon && level.recon_center && level.recon_center < recon[0] && !needed.has('recon_center')) up('then', 'up', 'recon_center', recon[0], recon.slice(1));
  then('training_grounds', 30, 2, 'You train more troops at a time, and faster.');
  then('depot', HIGHEST, 2, 'It keeps more of your resources safe from attackers.');
  const late = out.filter(x => x.group === 'then').slice(MOST);
  const grade = score => GRADES.filter(g => g <= score).length;
  const weak = STRENGTH.map(([key, name, why]) => ({ key, name, why, score: config.strength[key] })).filter(x => x.score && x.score < GRADES.at(-1)).sort((a, b) => grade(a.score) - grade(b.score)).slice(0, 3);
  for (const x of weak) say('strength', 'weak:' + x.key, ['Make this stronger: {0}, now {1}', x.name, x.score], x.why);
  if (weak.some(x => ['titan', 'warplane'].includes(x.key))) say('strength', 'bounty', 'Save materials for Titans and warplanes for Alliance Bounty', 'Spending them during that monthly event also earns rewards for your alliance.');
  const on = (task, to, why) => config.tasks.includes(task) || say('bot', 'on:' + task, ['Switch on: {0}', label(task)], why, to);
  for (const x of SWITCHES) on(...x);
  if (hall >= 30) on('uranium', 'Uranium', 'Every level of the Main Hall from 31 on costs uranium, and the mine stops when it is full.');
  if (config.tasks.includes('gather') && !config.gather.resources.includes('ore')) say('bot', 'ore', 'Gather power ore too', 'You need it for better equipment.', 'Gathering');
  for (const [use, names] of OFFICERS) say('officers', use, use, ['{0}', names]);
  for (const x of HABITS) say('habits', ...x);
  return out.filter(x => !late.includes(x));
}
