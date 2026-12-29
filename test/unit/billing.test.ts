/** Money, tax, dates and GSTINs: whole cents everywhere, and nothing lost to rounding. */
import { describe, expect, it } from 'vitest';
import {
  amountsFor, checkDetails, financialYear, inPaise, invoiceNumber, keepSince, limitsFor, money, nextEnd, numberFromSlug, numberSlug, priceOf, prorate, readCents, readRate, refundPart, retryAt, rupees, safeLabel, share, taxOf, taxOn,
} from '../../src/modules/billing/domain';
import { gstinCheck, readGstin } from '../../src/platform/gstin';

const SELLER = `27ABCDE1234F1Z${gstinCheck('27ABCDE1234F1Z')}`;
const KA = `29ABCDE1234F1Z${gstinCheck('29ABCDE1234F1Z')}`;
const at = (s: string) => new Date(s);

describe('GSTIN', () => {
  it('takes one whose last character fits the rest', () => {
    // The published example number.
    expect(gstinCheck('27AAPFU0939F1Z')).toBe('V');
    expect(readGstin(' 27aapfu0939f1zv ')).toEqual({ ok: true, gstin: '27AAPFU0939F1ZV', state: '27' });
  });
  it('says what is wrong with the others', () => {
    expect(readGstin('27AAPFU0939F1ZW')).toMatchObject({ ok: false, why: 'check' });
    expect(readGstin('27AAPFU0939F1Z')).toMatchObject({ ok: false, why: 'format' });
    const zero = '00AAPFU0939F1Z';
    expect(readGstin(zero + gstinCheck(zero))).toMatchObject({ ok: false, why: 'state' });
  });
  it('must be for the state chosen, and only for India', () => {
    const form = { legalName: 'Brightdesk Labs', address: '1 Example Road, India', country: 'IN', state: '29', gstin: SELLER, email: 'accounts@brightdesk.example' };
    expect(checkDetails(form)).toMatchObject({ ok: false, errors: [{ field: 'gstin' }] });
    expect(checkDetails({ ...form, state: '27' })).toMatchObject({ ok: true, value: { gstin: SELLER, state: '27' } });
    expect(checkDetails({ ...form, country: 'US' })).toMatchObject({ ok: false, errors: [{ field: 'gstin' }] });
    expect(checkDetails({ ...form, country: 'US', gstin: '' })).toMatchObject({ ok: true, value: { gstin: null, state: null } });
  });
});

describe('tax', () => {
  const buyer = (gstin: string | null, country = 'IN') => ({ gstin, country });
  it('is CGST and SGST in our state, IGST in another, and none without a GSTIN or outside India', () => {
    expect(taxOn(60_000, buyer(SELLER), SELLER)).toEqual({ cgst: 5_400, sgst: 5_400, igst: 0 });
    expect(taxOn(60_000, buyer(KA), SELLER)).toEqual({ cgst: 0, sgst: 0, igst: 10_800 });
    expect(taxOn(60_000, buyer(null), SELLER)).toEqual({ cgst: 0, sgst: 0, igst: 0 });
    expect(taxOn(60_000, buyer(null, 'US'), SELLER)).toEqual({ cgst: 0, sgst: 0, igst: 0 });
  });
  it('rounds to the nearest cent, halves up, and the two halves stay equal', () => {
    expect(taxOn(50, buyer(SELLER), SELLER)).toEqual({ cgst: 5, sgst: 5, igst: 0 });
    expect(taxOn(37_419, buyer(KA), SELLER).igst).toBe(6_735);
    for (const net of [1, 5, 11, 333, 12_345, 1_000_000]) {
      const a = amountsFor(net, buyer(SELLER), SELLER);
      expect(a.cgstCents).toBe(a.sgstCents);
      expect(a.totalCents).toBe(net + taxOf(a));
    }
  });
  it('gives back exactly what was paid when a refund goes in pieces', () => {
    for (const gstin of [SELLER, KA, null]) {
      const paid = amountsFor(37_419, buyer(gstin), SELLER);
      const cuts = [1, 9_999, 12_345, paid.totalCents - 1 - 9_999 - 12_345];
      const sum = { netCents: 0, cgstCents: 0, sgstCents: 0, igstCents: 0, totalCents: 0 };
      let before = 0;
      for (const cut of cuts) {
        const part = refundPart(paid, before, cut);
        expect(part.netCents + taxOf(part)).toBe(cut);
        for (const k of Object.keys(sum) as (keyof typeof sum)[]) sum[k] += part[k];
        before += cut;
      }
      expect(sum).toEqual(paid);
    }
  });
});

describe('dates', () => {
  it('goes back to the 31st after a short month', () => {
    const feb = nextEnd(at('2027-01-31T10:00:00Z'), 31, 'month');
    expect(feb.toISOString()).toBe('2027-02-28T10:00:00.000Z');
    expect(nextEnd(feb, 31, 'month').toISOString()).toBe('2027-03-31T10:00:00.000Z');
    expect(nextEnd(at('2028-02-29T10:00:00Z'), 29, 'year').toISOString()).toBe('2029-02-28T10:00:00.000Z');
    expect(nextEnd(at('2026-12-15T10:00:00Z'), 15, 'month').toISOString()).toBe('2027-01-15T10:00:00.000Z');
  });
  it('charges an upgrade for the days left, today included', () => {
    const start = at('2026-12-21T06:00:00Z');
    const end = at('2027-01-21T06:00:00Z');
    expect(prorate('starter', 'growth', 'month', start, end, start)).toEqual({ days: 31, daysLeft: 31, netCents: 40_000 });
    expect(prorate('starter', 'growth', 'month', start, end, at('2026-12-23T05:00:00Z'))).toEqual({ days: 31, daysLeft: 30, netCents: 38_710 });
    expect(prorate('starter', 'growth', 'month', start, end, at('2026-12-23T06:00:00Z'))).toEqual({ days: 31, daysLeft: 29, netCents: 37_419 });
    expect(prorate('starter', 'growth', 'month', start, end, at('2027-01-21T05:59:59Z')).daysLeft).toBe(1);
    expect(prorate('growth', 'scale', 'year', start, at('2027-12-21T06:00:00Z'), start).netCents).toBe(400_000);
  });
  it('tries again on days 1, 3 and 6, all inside the 7 days', () => {
    const t = at('2026-12-21T06:00:00Z');
    expect([0, 1, 2, 3].map((n) => retryAt(t, n)?.toISOString().slice(0, 10) ?? null)).toEqual(['2026-12-22', '2026-12-24', '2026-12-27', null]);
  });
  it('starts India’s financial year on 1 April, India time', () => {
    expect(financialYear(at('2027-03-31T18:29:59Z'))).toBe('26-27');
    expect(financialYear(at('2027-03-31T18:30:00Z'))).toBe('27-28');
    expect(keepSince(at('2027-01-01T00:00:00Z')).toISOString()).toBe('2018-03-31T18:30:00.000Z');
  });
});

describe('amounts and numbers', () => {
  it('prices a year at 10 months', () => {
    expect([priceOf('starter', 'month'), priceOf('growth', 'year'), priceOf('scale', 'year')]).toEqual([20_000, 600_000, 1_000_000]);
  });
  it('stays exact past where decimals would slip', () => {
    expect(share(1, 1, 2)).toBe(1);
    expect(share(9_999_999, 9_999_999, 10_000)).toBe(9_999_998_000);
    expect(inPaise(70_800, 842_000)).toBe(5_961_360);
    expect(rupees(5_961_360)).toBe('₹59,613.60');
    expect(money(123_456_789)).toBe('$1,234,567.89');
  });
  it('reads what people type, and nothing else', () => {
    expect([readCents('$1,000.5'), readCents('0.01'), readCents('1.005'), readCents('-5'), readCents('1e3')]).toEqual([100_050, 1, null, null, null]);
    expect([readRate('84.2'), readRate('84.2015'), readRate('1.2'), readRate('84,2')]).toEqual([842_000, 842_015, null, null]);
  });
  it('turns an invoice number into an address and back', () => {
    const n = invoiceNumber('NV/26-27', 7);
    expect([n, numberSlug(n), numberFromSlug('NV-26-27-0007'), numberFromSlug('NV-26-27-7')]).toEqual(['NV/26-27/0007', 'NV-26-27-0007', n, null]);
  });
  it('never keeps a label that could hold a card number or a UPI ID', () => {
    expect(safeLabel('Card ending 4242')).toBe('Card ending 4242');
    for (const l of ['4242424242424242', '4242 4242 4242 4242', 'asha@okbank']) expect(safeLabel(l)).toBe('Saved payment method');
  });
});

describe('limits', () => {
  const now = at('2026-12-21T06:00:00Z');
  it('never go under what every business had before plans, until the day is set', () => {
    expect(limitsFor('free', null, now)).toEqual({ seats: 10, invitesPerMonth: 50, automations: 10, runsPerMonth: 100 });
    expect(limitsFor('starter', at('2027-01-01T00:00:00Z'), now)).toEqual({ seats: 10, invitesPerMonth: 500, automations: 10, runsPerMonth: 1_000 });
    expect(limitsFor('free', now, now).seats).toBe(1);
  });
});
