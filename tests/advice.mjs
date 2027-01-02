// The advice, against tests/advice_cases.json: the same file as in the bot's repository, so both give the same. Usage: node tests/advice.mjs
import { readFileSync } from 'node:fs';
import { advise } from '../public/advice.js';
import { clean } from '../public/schema.js';

let bad = 0;
for (const { name, levels, strength, tasks, resources, want } of JSON.parse(readFileSync(new URL('advice_cases.json', import.meta.url), 'utf8'))) {
  const got = advise(clean({ levels, strength, tasks, gather: { resources } })).filter(x => !['habits', 'officers'].includes(x.group)).map(x => [x.group, x.id, ...x.why.slice(1)].join(' '));
  if (JSON.stringify(got) !== JSON.stringify(want)) { bad++; console.log(name, '\n  got ', JSON.stringify(got), '\n  want', JSON.stringify(want)) }
}
if (bad) process.exit(1);
console.log('The advice is right');
