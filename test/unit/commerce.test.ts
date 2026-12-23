/** Requests to a business (B04): what the form accepts. */
import { describe, expect, it } from 'vitest';
import { checkLead, leadRef, tidyPhone } from '../../src/modules/commerce/domain';

const ok = { kind: 'demo', company: '', phone: '', message: '', consent: true };
const fields = (f: Partial<typeof ok>) => checkLead({ ...ok, ...f }).map((e) => e.field);

describe('checkLead', () => {
  it('needs a known kind and the box ticked; the rest is optional', () => {
    expect(fields({})).toEqual([]);
    expect(fields({ kind: 'pricing' })).toEqual([]);
    expect(fields({ kind: 'lunch' })).toEqual(['kind']);
    expect(fields({ consent: false })).toEqual(['consent']);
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
