// Subscriptions through Stripe. Stripe keeps the truth; the account holds a copy that is
// read again when somebody opens the page and, for the bot, once an hour. No webhook needed.
//
// A player chooses the cities to pay for and pays for that number of places; the cities that were chosen first have them.
// The quantity at Stripe is what the next renewal will cost. A city that goes, or is not chosen any more, lowers it without money
// back: its place stays paid until the renewal, noted in the metadata of the subscription as
// {places, until}. A city too many gets a place only after the player agrees to the price ('/pay/more').
import { PLANS } from '../public/schema.js';

const HOUR = 36e5, GRACE = 86400; // a renewal gets a day (in seconds) to go through before the bot stops
const VERSION = '2026-12-16.endive', NAMED = '2026-08-26.dahlia'; // NAMED: the last one in which a payment page can name Bancontact for a subscription

export class Fail extends Error { constructor(status, code) { super(code); this.status = status } }

// Test keys only, on purpose: a live key does nothing, so no real money can be taken by accident.
export const pays = env => /^(sk|rk)_test_/.test(env.STRIPE_KEY ?? '');

async function stripe(env, method, path, params = {}, version = VERSION, once) {
  const form = new URLSearchParams(params), get = method === 'GET';
  let r, body;
  try {
    r = await fetch(`${env.STRIPE_API ?? 'https://api.stripe.com'}/v1${path}${get ? '?' + form : ''}`, {
      method, body: get ? undefined : form, signal: AbortSignal.timeout(10000),
      headers: { Authorization: 'Bearer ' + env.STRIPE_KEY, 'Stripe-Version': version, ...(once && { 'Idempotency-Key': once }) } });
    body = await r.json();
  } catch (e) { console.error('Stripe', path, e); throw new Fail(502, 'pay') }
  if (!r.ok) { console.error('Stripe', path, r.status, body.error?.code, body.error?.message); throw r.status === 402 ? new Fail(402, 'card') : Object.assign(new Fail(502, 'pay'), { refused: r.status === 400 }) }
  return body;
}

const good = s => s.status === 'active' || s.status === 'trialing' || s.underway;
// every subscription that can still charge
async function running(env, customer) {
  const all = (await stripe(env, 'GET', '/subscriptions', { customer, status: 'all', limit: 100 })).data
    .filter(s => good(s) || ['past_due', 'unpaid', 'paused'].includes(s.status));
  // A direct debit takes days, and Stripe can call that past due: as long as the money is on its way it counts as paid.
  for (const s of all) if (s.status === 'past_due' && s.latest_invoice) {
    const { data } = await stripe(env, 'GET', '/invoice_payments', { invoice: s.latest_invoice, status: 'open', 'expand[0]': 'data.payment.payment_intent' });
    s.underway = data.some(p => p.payment.payment_intent?.status === 'processing');
  }
  return all;
}

const count = async (env, a) => (await env.DB.prepare('SELECT count(*) AS n FROM city WHERE account = ? AND chosen > 0').bind(a.id).first()).n;
const item = s => s.items.data[0];
function places(s) { // paid for in this period
  const { quantity, current_period_end } = item(s), kept = s.metadata;
  return Number(kept.until) === current_period_end ? Math.max(quantity, Number(kept.places)) : quantity;
}

async function sync(env, a) {
  const all = await running(env, a.customer), s = all.find(good), sub = { until: 0, ending: false, late: all.length > 0 && !s, places: 0 };
  if (s) {
    const { id, current_period_end: until, price } = item(s), have = places(s);
    let { quantity } = item(s);
    const next = Math.max(1, Math.min(await count(env, a), have)); // what to renew
    if (next !== quantity) await stripe(env, 'POST', '/subscriptions/' + s.id, { 'items[0][id]': id, 'items[0][quantity]': next, proration_behavior: 'none',
      'metadata[places]': have, 'metadata[until]': until }).then(() => { quantity = next }, () => { }); // else the next time
    Object.assign(sub, { until, ending: s.cancel_at_period_end || !!s.cancel_at, places: have, next: quantity,
      plan: Object.keys(PLANS).find(k => PLANS[k].months === price.recurring.interval_count) });
  }
  a.sub = JSON.stringify(sub); a.checked = Date.now();
  await env.DB.prepare('UPDATE account SET sub = ?, checked = ? WHERE id = ?').bind(a.sub, a.checked, a.id).run();
  return all;
}

export function paid(a) {
  const s = JSON.parse(a.sub);
  return !!a.admin || (s.until ?? 0) + (s.ending ? 0 : GRACE) > Date.now() / 1000;
}
// is this city paid for? {chosen, nth}, see NTH
export const covers = (a, c) => !!a.admin || c.chosen > 0 && paid(a) && c.nth <= JSON.parse(a.sub).places;
export const NTH = 'row_number() OVER (PARTITION BY account, chosen > 0 ORDER BY chosen, city.rowid) AS nth'; // chosen as number so many, from 1
// for the page: null = payments are off; unpaid = cities that were chosen but have no place
export async function state(env, a, fresh) {
  if (!pays(env)) return null;
  if (a.admin) return { free: true };
  if (a.customer && (fresh || a.checked < Date.now() - 6e4)) await sync(env, a).catch(() => { }); // else the last copy
  const { results } = await env.DB.prepare(`SELECT id, chosen, ${NTH} FROM city WHERE account = ? AND chosen > 0`).bind(a.id).all();
  return { until: 0, ending: false, late: false, places: 0, ...JSON.parse(a.sub), on: paid(a), unpaid: results.filter(c => !covers(a, c)).map(c => c.id) };
}
// for the bot: ask again about the accounts that were not looked at for an hour, a few at a time
export async function refresh(env, accounts) {
  const old = accounts.filter(a => a.customer && !a.admin && a.checked < Date.now() - HOUR).sort((a, b) => a.checked - b.checked);
  await Promise.all(old.slice(0, 10).map(a => sync(env, a).catch(() => { })));
}

async function price(env, plan) {
  const { months, tiers } = PLANS[plan], lookup_key = `aoo_${months}m_${tiers.map(t => t[1]).join('_')}_eur_cw`; // a price keeps its product and so its name
  const steps = tiers.flatMap(([most, cents], i) => [[`tiers[${i}][up_to]`, most === Infinity ? 'inf' : most], [`tiers[${i}][unit_amount]`, cents]]);
  const { data } = await stripe(env, 'GET', '/prices', { 'lookup_keys[]': lookup_key, active: true, limit: 1 });
  return (data[0] ?? await stripe(env, 'POST', '/prices', { lookup_key, currency: 'eur', billing_scheme: 'tiered', tiers_mode: 'volume', ...Object.fromEntries(steps), 'recurring[interval]': 'month',
    'recurring[interval_count]': months, 'product_data[name]': 'City Watch' })).id;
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
    const session = { mode: 'subscription', locale: me.lang || 'auto', customer: me.customer, 'line_items[0][price]': await price(env, b.plan),
      'line_items[0][quantity]': Math.max(1, await count(env, me)), 'subscription_data[billing_mode][type]': 'flexible', // a change is then settled with what was really paid
      success_url: origin + '/?paid', cancel_url: origin + '/', expires_at: Math.floor(Date.now() / 1000) + 3600 };
    // Bancontact pays the first time, Stripe then collects by SEPA direct debit. If the Stripe account cannot do that: whatever it can.
    const s = await stripe(env, 'POST', '/checkout/sessions', { ...session, 'payment_method_types[0]': 'card', 'payment_method_types[1]': 'bancontact' }, NAMED)
      .catch(e => { if (e.refused) return stripe(env, 'POST', '/checkout/sessions', session); throw e });
    return { url: s.url };
  },
  // places for all chosen cities, for the rest of this period: first asks the price, {cities, at} then agrees to it
  async '/pay/more'(env, b, me) {
    if (!pays(env) || !me.customer) throw new Fail(400, 'plan');
    const s = (await sync(env, me)).find(good), cities = await count(env, me), time = Math.floor(Date.now() / 1000);
    if (!s || cities <= places(s)) throw new Fail(409, 'changed');
    const items = { 'items[0][id]': item(s).id, 'items[0][quantity]': cities };
    if (b.at === undefined) {
      const inside = Object.fromEntries(Object.entries({ ...items, proration_behavior: 'always_invoice', proration_date: time }).map(([k, v]) => ['subscription_details[' + k.replace(/^\w+/, '$&]'), v]));
      const { lines } = await stripe(env, 'POST', '/invoices/create_preview', { customer: me.customer, subscription: s.id, ...inside });
      const now = lines.data.filter(l => (l.parent.subscription_item_details ?? l.parent.invoice_item_details)?.proration).reduce((sum, l) => sum + l.amount, 0);
      return { cities, at: time, now };
    }
    // the price of `at` holds for a quarter of an hour; not for a time to come, that would be cheaper
    if (b.cities !== cities || !Number.isInteger(b.at) || b.at > time || b.at < time - 900) throw new Fail(409, 'changed');
    const change = how => stripe(env, 'POST', '/subscriptions/' + s.id, { ...items, proration_behavior: 'always_invoice', proration_date: b.at, payment_behavior: how, 'expand[0]': 'latest_invoice' },
      VERSION, [s.id, cities, b.at, how].join('-')); // a double click pays once
    // A card: the place comes with the money. Direct debit takes days and cannot do that, so there it comes at once.
    const r = await change('pending_if_incomplete').catch(e => { if (e.refused) return change('allow_incomplete'); throw e });
    if (r.pending_update) return { url: r.latest_invoice.hosted_invoice_url }; // the bank wants the player to agree, or the card was refused
    return { pay: await state(env, me, true) };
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
    return { url: (await stripe(env, 'POST', '/billing_portal/sessions', { customer: me.customer, configuration, locale: me.lang || 'auto', return_url: origin + '/' })).url };
  },
};
// before an account goes: never keep charging somebody who is not here any more
export async function stopAll(env, customer) {
  await closeOpen(env, customer);
  for (const s of await running(env, customer)) await stripe(env, 'DELETE', '/subscriptions/' + s.id);
}
