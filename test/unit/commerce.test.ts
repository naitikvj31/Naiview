/** Requests to a business (B04): what the form accepts. */
import { describe, expect, it } from 'vitest';
import { checkLead, leadRef, tidyPhone } from '../../src/modules/commerce/domain';
import { covers, whoGets } from '../../src/modules/commerce/lead-rules';

const ok = { kind: 'demo', company: '', phone: '', message: '', size: '', language: '', consent: true };
const fields = (f: Partial<typeof ok>) => checkLead({ ...ok, ...f }, ['English', 'Hindi']).map((e) => e.field);

describe('checkLead', () => {
  it('needs a known kind and the box ticked; the rest is optional', () => {
    expect(fields({})).toEqual([]);
    expect(fields({ kind: 'pricing' })).toEqual([]);
    expect(fields({ kind: 'lunch' })).toEqual(['kind']);
    expect(fields({ consent: false })).toEqual(['consent']);
  });

  it('takes a size and language only from the lists', () => {
    expect(fields({ size: '11-50', language: 'Hindi' })).toEqual([]);
    expect(fields({ size: '12', language: 'French' })).toEqual(['size', 'language']);
  });

  it('caps the company and the message', () => {
    expect(fields({ company: 'x'.repeat(100), message: 'y'.repeat(1000) })).toEqual([]);
    expect(fields({ company: 'x'.repeat(101), message: 'y'.repeat(1001) })).toEqual(['company', 'message']);
  });
});

describe('tidyPhone', () => {
  it('takes numbers as people write them, with 7 to 15 digits', () => {
    expect(tidyPhone('')).toBe('');
    expect(tidyPhone(' +91  98200-12345 ')).toBe('+91 98200-12345');
    expect(tidyPhone('(020) 2612 3456')).toBe('(020) 2612 3456');
    expect(tidyPhone('123456')).toBeNull();
    expect(tidyPhone('+1234567890123456')).toBeNull();
    expect(tidyPhone('98200 1234 ext 5')).toBeNull();
    expect(tidyPhone('9+8200')).toBeNull();
  });

  it('names a request L- and its code', () => {
    expect(leadRef('6c3h2k')).toBe('L-6C3H2K');
  });
});

describe('lead rules', () => {
  const rule = (size: string | null, language: string | null, listingId: string | null, ...people: [string, number][]) => ({ id: 'r', size, language, listingId, people: people.map(([userId, lastTurn]) => ({ userId, lastTurn })) });
  const facts = { size: '11-50', language: 'Hindi', listingId: 'a' };

  it('go to the first match with someone active on it, longest since a turn first', () => {
    const rules = [rule('1-10', null, null, ['x', 0]), rule(null, 'Hindi', null, ['gone', 0]), rule(null, null, 'a', ['p', 3], ['q', 2])];
    expect(whoGets(rules, facts, new Set(['x', 'p', 'q']))).toEqual({ rule: 3, userId: 'q' });
    expect(whoGets(rules, facts, new Set())).toBeNull();
  });

  it('know when an earlier rule takes everything a later one would', () => {
    expect(covers(rule(null, null, null), rule('1-10', null, 'a'))).toBe(true);
    expect(covers(rule('1-10', null, null), rule('1-10', 'Hindi', null))).toBe(true);
    expect(covers(rule('1-10', null, null), rule(null, 'Hindi', null))).toBe(false);
  });
});
