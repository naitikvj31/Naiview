/** The new-listing form's rules (VendorOnboarding): what counts as a website, and what a name or line may hold. */
import { describe, expect, it } from 'vitest';
import { checkNewListing } from '../../src/modules/catalog';

const CAT = 'c1';
const base = { name: 'Kosh Ledger', company: 'Kosh Labs', website: 'koshledger.example', category: CAT, type: 'software', tagline: 'Sales ledger for small distributors.' };
const check = (o: Partial<typeof base>) => checkNewListing({ ...base, ...o }, new Set([CAT]));
const domainOf = (website: string) => {
  const r = check({ website });
  return r.ok ? r.value.domain : null;
};

describe('new listing rules', () => {
  it('reads the website’s host, without www, path or case', () => {
    expect(domainOf('koshledger.example')).toBe('koshledger.example');
    expect(domainOf('https://www.KoshLedger.example/pricing?x=1')).toBe('koshledger.example');
    expect(domainOf('http://app.koshledger.example')).toBe('app.koshledger.example');
  });

  it('refuses what isn’t a public website', () => {
    for (const w of ['', 'localhost', '192.168.1.10', 'ftp://koshledger.example', 'https://user:pw@koshledger.example', 'koshledger.example:8080', 'kosh ledger.example', 'javascript:alert(1)', 'a.b']) {
      expect(domainOf(w), w).toBeNull();
    }
  });

  it('keeps names, companies and lines short, and free of contact details', () => {
    expect(check({ name: 'K' }).ok).toBe(false);
    expect(check({ name: '!!!' }).ok).toBe(false);
    expect(check({ company: 'mail sales@kosh.example' }).ok).toBe(false);
    expect(check({ tagline: 'Visit www.kosh.example today for a demo' }).ok).toBe(false);
    expect(check({ type: 'd2c' }).ok).toBe(false);
    expect(check({ category: 'other' }).ok).toBe(false);
    const ok = check({ name: '  Kosh   Ledger ', tagline: 'Sales ledger\nfor small distributors.' });
    expect(ok.ok && ok.value.name).toBe('Kosh Ledger');
    expect(ok.ok && ok.value.tagline).toBe('Sales ledger for small distributors.');
  });
});
