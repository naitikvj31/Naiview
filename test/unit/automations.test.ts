/** The rules of automations: no review gating, whatever the form says, and an order read strictly. */
import { describe, expect, it } from 'vitest';
import { AUTO, type AutoForm, blankForm, brokenRule, checkForm, nextWeekly, readOrder, RECIPES, unmetCheck } from '../../src/modules/automations/domain';
import type { Spec } from '../../src/modules/automations/tables';

const TEAM = ['u1', 'u2'];
const ask = (o: Partial<AutoForm> = {}): AutoForm => ({ ...blankForm('order'), name: 'Ask after delivery', actions: ['invite'], everyone: true, permission: true, noReward: true, ...o });
const errors = (f: AutoForm) => {
  const r = checkForm(f, TEAM);
  return r.ok ? {} : Object.fromEntries(r.errors.map((e) => [e.field, e.message]));
};
const spec = (o: Partial<Spec>): Spec => ({ trigger: 'order', setting: {}, checks: {}, waitHours: 0, actions: [{ kind: 'invite' }], ...o });

describe('no review gating', () => {
  it('lets stars choose only what the team hears', () => {
    const low = { ...blankForm('review'), name: 'Low ratings', stars: ['1', '2'], to: ['u1'] };
    expect(checkForm({ ...low, actions: ['email'] }, TEAM).ok).toBe(true);
    expect(errors({ ...low, actions: ['webhook'] })).toHaveProperty('actions');
    expect(errors({ ...low, actions: ['email', 'webhook'] })).toHaveProperty('actions');
    expect(errors({ ...low, actions: ['invite'] })).toHaveProperty('actions');
  });

  it('refuses a check that guesses how a customer feels', () => {
    for (const product of ['Happy customers', 'NPS 9', 'csat_high', '5 stars', 'satisfied', 'Promoters', 'positive-feedback']) expect(errors(ask({ product })).product).toContain('guess how a customer feels');
    expect(checkForm(ask({ product: 'Clay pot, large' }), TEAM).ok).toBe(true);
  });

  it('checks the same rules when it runs, whatever is stored', () => {
    expect(brokenRule(spec({}))).toBeNull();
    expect(brokenRule(spec({ setting: { stars: [5] } }))).toBeTruthy();
    expect(brokenRule(spec({ trigger: 'review' }))).toBeTruthy();
    expect(brokenRule(spec({ trigger: 'review', setting: { stars: [5] }, actions: [{ kind: 'webhook' }] }))).toBeTruthy();
    expect(brokenRule(spec({ checks: { nps: 9 } as never }))).toBeTruthy();
    expect(brokenRule(spec({ checks: { product: 'happy' } }))).toBeTruthy();
    expect(brokenRule(spec({ actions: [{ kind: 'invite' }, { kind: 'invite' }] }))).toBeTruthy();
  });

  it('needs all three confirmations before it can ask a customer', () => {
    expect(Object.keys(errors(ask({ everyone: false, permission: false, noReward: false }))).sort()).toEqual(['everyone', 'no_reward', 'permission']);
  });
});

describe('the form', () => {
  it('says what to fix, field by field', () => {
    expect(Object.keys(errors({ ...blankForm('waiting'), days: '0', actions: ['email'] })).sort()).toEqual(['days', 'name', 'to']);
    expect(errors(ask({ wait: '31', waitUnit: 'days' }))).toHaveProperty('wait');
    expect(errors(ask({ minValue: '-1' }))).toHaveProperty('min_value');
    expect(errors(ask({ country: 'India' }))).toHaveProperty('country');
  });

  it('emails only people on the team', () => {
    const r = checkForm({ ...blankForm('review'), name: 'New reviews', actions: ['email'], to: ['u1', 'stranger'] }, TEAM);
    expect(r.ok && r.spec.actions).toEqual([{ kind: 'email', to: ['u1'] }]);
  });

  it('has recipes that are whole once people and confirmations are chosen', () => {
    for (const r of RECIPES) expect(errors({ ...r.form, to: ['u1'], everyone: true, permission: true, noReward: true })).toEqual({});
  });
});

describe('orders', () => {
  const good = { event: 'order.delivered', order_id: 'A-1001', consent: true, customer: { first_name: 'Meera', email: 'meera@buyers.example' }, order: { value: 50, currency: 'USD', product: 'Clay pot', country: 'IN' } };
  const field = (o: unknown) => {
    const r = readOrder(o);
    return r.ok ? null : r.field;
  };

  it('reads a good one', () => {
    expect(readOrder(good)).toEqual({ ok: true, value: { ref: 'A-1001', firstName: 'Meera', email: 'meera@buyers.example', facts: { value: 50, currency: 'USD', product: 'Clay pot', country: 'IN' } } });
  });

  it('refuses anything else by name, a rating or a phone number included', () => {
    expect(field({ ...good, rating: 5 })).toBe('rating');
    expect(field({ ...good, customer: { ...good.customer, phone: '1' } })).toBe('customer.phone');
    expect(field({ ...good, order: { nps: 9 } })).toBe('order.nps');
    expect(field({ ...good, consent: 'yes' })).toBe('consent');
    expect(field({ ...good, consent: undefined })).toBe('consent');
    expect(field({ ...good, order_id: '' })).toBe('order_id');
    expect(field([good])).toBe('body');
    expect(field(null)).toBe('body');
  });

  it('names the fact that didn’t match', () => {
    expect(unmetCheck({ minValue: 60, currency: 'USD' }, good.order)).toContain('USD 60');
    expect(unmetCheck({ minValue: 10, currency: 'EUR' }, good.order)).toContain('EUR 10');
    expect(unmetCheck({ product: 'clay pot', country: 'IN' }, good.order)).toBeNull();
    expect(unmetCheck({ country: 'NP' }, good.order)).toContain('NP');
  });
});

describe('every week', () => {
  it('follows the zone’s own clock, and never picks a time that has passed', () => {
    // Monday 11:30 in India.
    const now = new Date('2026-12-21T06:00:00Z');
    expect(nextWeekly(now, 'Asia/Kolkata', 1, 9).toISOString()).toBe('2026-12-28T03:30:00.000Z');
    expect(nextWeekly(now, 'Asia/Kolkata', 1, 12).toISOString()).toBe('2026-12-21T06:30:00.000Z');
    expect(nextWeekly(now, 'UTC', 0, 0).toISOString()).toBe('2026-12-27T00:00:00.000Z');
  });
});

it('tries a webhook 6 times over 24 hours', () => {
  expect(AUTO.hookAfterMin).toHaveLength(6);
  expect(AUTO.hookAfterMin.at(-1)).toBe(24 * 60);
});
