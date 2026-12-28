import { clean } from '../public/schema.js';
import { Fail } from './pay.js';

// Change the settings of a city of this account: make(settings, row) gives the new ones, or nothing to leave it.
// Again when somebody else saved in between, so that no change gets lost.
export async function change(env, id, account, make, more = {}) {
  const names = Object.keys(more);
  for (let i = 0; i < 5; i++) {
    const c = await env.DB.prepare('SELECT * FROM city WHERE id = ? AND account = ?').bind(id, account).first();
    if (!c) throw new Fail(404, 'gone');
    const config = make(clean(JSON.parse(c.config)), c);
    if (!config) return c;
    const r = await env.DB.prepare(`UPDATE city SET config = ?, updated = ?${names.map(n => `, ${n} = ?`).join('')} WHERE id = ? AND account = ? AND config = ? AND updated = ? RETURNING *`)
      .bind(JSON.stringify(config), new Date().toISOString(), ...Object.values(more), id, account, c.config, c.updated).first();
    if (r) return r;
  }
  throw new Fail(503, 'busy');
}
