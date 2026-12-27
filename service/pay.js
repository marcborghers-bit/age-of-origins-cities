// Subscriptions through Stripe. Stripe keeps the truth; the account holds a copy that is
// read again when somebody opens the page and, for the bot, once an hour. No webhook needed.
import { PLANS } from '../public/schema.js';

const HOUR = 36e5, GRACE = 86400; // a renewal gets a day (in seconds) to go through before the bot stops
const VERSION = '2026-12-16.endive', NAMED = '2026-08-26.dahlia'; // NAMED: the last one in which a payment page can name Bancontact for a subscription

export class Fail extends Error { constructor(status, code) { super(code); this.status = status } }

// Test keys only, on purpose: a live key does nothing, so no real money can be taken by accident.
export const pays = env => /^(sk|rk)_test_/.test(env.STRIPE_KEY ?? '');

async function stripe(env, method, path, params = {}, version = VERSION) {
  const form = new URLSearchParams(params), get = method === 'GET';
  let r, body;
  try {
    r = await fetch(`${env.STRIPE_API ?? 'https://api.stripe.com'}/v1${path}${get ? '?' + form : ''}`, {
      method, body: get ? undefined : form, signal: AbortSignal.timeout(10000),
      headers: { Authorization: 'Bearer ' + env.STRIPE_KEY, 'Stripe-Version': version } });
    body = await r.json();
  } catch (e) { console.error('Stripe', path, e); throw new Fail(502, 'pay') }
  if (!r.ok) { console.error('Stripe', path, r.status, body.error?.code, body.error?.message); throw Object.assign(new Fail(502, 'pay'), { refused: r.status === 400 }) }
  return body;
}

const good = s => s.status === 'active' || s.status === 'trialing';
// every subscription that can still charge
const running = async (env, customer) => (await stripe(env, 'GET', '/subscriptions', { customer, status: 'all', limit: 100 })).data
  .filter(s => good(s) || ['past_due', 'unpaid', 'paused'].includes(s.status));

async function sync(env, a) {
  const all = await running(env, a.customer), ok = all.filter(good);
  const sub = { until: Math.max(0, ...ok.flatMap(s => s.items.data.map(i => i.current_period_end))),
    ending: ok.length > 0 && ok.every(s => s.cancel_at_period_end || !!s.cancel_at), late: all.length > 0 && !ok.length };
  a.sub = JSON.stringify(sub); a.checked = Date.now();
  await env.DB.prepare('UPDATE account SET sub = ?, checked = ? WHERE id = ?').bind(a.sub, a.checked, a.id).run();
  return all;
}

export function paid(a) {
  const s = JSON.parse(a.sub);
  return !!a.admin || (s.until ?? 0) + (s.ending ? 0 : GRACE) > Date.now() / 1000;
}
// for the page: null = payments are off
export async function state(env, a, fresh) {
  if (!pays(env)) return null;
  if (a.admin) return { free: true };
  if (a.customer && (fresh || a.checked < Date.now() - 6e4)) await sync(env, a).catch(() => { }); // else the last copy
  return { until: 0, ending: false, late: false, ...JSON.parse(a.sub), on: paid(a) };
}
// for the bot: ask again about the accounts that were not looked at for an hour, a few at a time
export async function refresh(env, accounts) {
  const old = accounts.filter(a => a.customer && !a.admin && a.checked < Date.now() - HOUR).sort((a, b) => a.checked - b.checked);
  await Promise.all(old.slice(0, 10).map(a => sync(env, a).catch(() => { })));
}

async function price(env, plan) {
  const { cents, months } = PLANS[plan], lookup_key = `aoo_${months}m_${cents}_eur_citywatch`; // a price keeps its product and so its name
  const { data } = await stripe(env, 'GET', '/prices', { 'lookup_keys[]': lookup_key, active: true, limit: 1 });
  return (data[0] ?? await stripe(env, 'POST', '/prices', { lookup_key, currency: 'eur', unit_amount: cents, 'recurring[interval]': 'month',
    'recurring[interval_count]': months, 'product_data[name]': `City Watch, ${months === 1 ? 'monthly' : `every ${months} months`}` })).id;
}
async function closeOpen(env, customer) { // a payment page left open in another tab must not pay twice
  const { data } = await stripe(env, 'GET', '/checkout/sessions', { customer, status: 'open', limit: 100 });
  await Promise.all(data.map(s => stripe(env, 'POST', `/checkout/sessions/${s.id}/expire`)));
}

export const PAY = {
  // to the payment page of Stripe
  async '/pay'(env, b, me, origin) {
    if (!pays(env) || me.admin || !Object.hasOwn(PLANS, b.plan)) throw new Fail(400, 'plan');
    if (!me.customer) {
      const c = await stripe(env, 'POST', '/customers', { description: me.name, 'metadata[account]': me.id });
      await env.DB.prepare('UPDATE account SET customer = ? WHERE id = ? AND customer IS NULL').bind(c.id, me.id).run();
      me.customer = (await env.DB.prepare('SELECT customer FROM account WHERE id = ?').bind(me.id).first()).customer;
    }
    if ((await sync(env, me)).length) throw new Fail(409, 'paid');
    await closeOpen(env, me.customer);
    const session = { mode: 'subscription', customer: me.customer, 'line_items[0][price]': await price(env, b.plan),
      'line_items[0][quantity]': 1, success_url: origin + '/?paid', cancel_url: origin + '/', expires_at: Math.floor(Date.now() / 1000) + 3600 };
    // Bancontact pays the first time, Stripe then collects by SEPA direct debit. If the Stripe account cannot do that: whatever it can.
    const s = await stripe(env, 'POST', '/checkout/sessions', { ...session, 'payment_method_types[0]': 'card', 'payment_method_types[1]': 'bancontact' }, NAMED)
      .catch(e => { if (e.refused) return stripe(env, 'POST', '/checkout/sessions', session); throw e });
    return { url: s.url };
  },
  // stop: true = no more charges, the time that was paid for stays; false = go on after all
  async '/pay/stop'(env, b, me) {
    if (typeof b.stop !== 'boolean' || !me.customer) throw new Fail(400, 'plan');
    for (const s of await running(env, me.customer)) {
      if (good(s)) await stripe(env, 'POST', '/subscriptions/' + s.id, { cancel_at_period_end: b.stop });
      else if (b.stop) await stripe(env, 'DELETE', '/subscriptions/' + s.id); // not paid: nothing left to run out
    }
    return state(env, me, true);
  },
  // to the page of Stripe with the card and the invoices
  async '/pay/card'(env, b, me, origin) {
    if (!me.customer) throw new Fail(400, 'plan');
    const { data } = await stripe(env, 'GET', '/billing_portal/configurations', { active: true, limit: 1 });
    const configuration = (data[0] ?? await stripe(env, 'POST', '/billing_portal/configurations', {
      'features[invoice_history][enabled]': true, 'features[payment_method_update][enabled]': true })).id;
    return { url: (await stripe(env, 'POST', '/billing_portal/sessions', { customer: me.customer, configuration, return_url: origin + '/' })).url };
  },
};
// before an account goes: never keep charging somebody who is not here any more
export async function stopAll(env, customer) {
  await closeOpen(env, customer);
  for (const s of await running(env, customer)) await stripe(env, 'DELETE', '/subscriptions/' + s.id);
}
