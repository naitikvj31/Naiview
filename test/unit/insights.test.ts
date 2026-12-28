import { describe, expect, it } from 'vitest';
import { biggestDrop, change, type Fact, incentiveCheck, insightsCsv, invitedBy, sourcesByMonth, summarize } from '../../src/modules/insights/domain';

const at = new Date('2026-12-10T00:00:00Z');
const fact = (o: Partial<Fact> = {}): Fact => ({ id: 'r', rating: 4, parts: { support: 4, setup: 0 }, needAnswers: {}, featureThumbs: {}, extraAnswers: [], recommendScore: 9, source: 'organic', companySizeBand: '11_50', publishedAt: at, ...o });
const PARTS: [string, string][] = [['support', 'Support'], ['setup', 'Getting started']];
const SOURCES: [string, string][] = [['organic', 'Organic'], ['incentivized', 'Incentivized']];
const SIZES: [string, string][] = [['11_50', '11–50 people'], ['1_10', '1–10 people']];

describe('summarize', () => {
  it('shows no average for a group under 5, and leaves out “Didn’t use it”', () => {
    const s = summarize([fact(), fact(), fact(), fact(), fact({ rating: 2, parts: { support: 2, setup: 5 }, recommendScore: 3 })], PARTS, SOURCES, SIZES);
    expect(s.avg).toBe(3.6);
    expect(s.recommend).toBe(0.8);
    expect(s.parts).toEqual([
      { key: 'support', label: 'Support', count: 5, avg: 3.6 },
      { key: 'setup', label: 'Getting started', count: null, avg: null },
    ]);
    expect(s.sizes).toEqual([{ key: '11_50', label: '11–50 people', count: 5, avg: 3.6 }]);
    expect(s.sources[1]).toEqual({ key: 'incentivized', label: 'Incentivized', count: null, avg: null });
  });

  it('shares who say a need is met, from 5 answers, leaving out reviewers who never had it', () => {
    const needs = [
      { id: 'n1', name: 'Works with Tally', promised: true },
      { id: 'n2', name: 'WhatsApp follow-ups', promised: false },
    ];
    const facts = [...Array.from({ length: 4 }, () => fact({ needAnswers: { n1: true, n2: true } })), fact({ needAnswers: { n1: false } }), fact()];
    expect(summarize(facts, PARTS, SOURCES, SIZES, needs).needs).toEqual([
      { key: 'n1', label: 'Works with Tally', promised: true, count: 5, works: 0.8 },
      { key: 'n2', label: 'WhatsApp follow-ups', promised: false, count: null, works: null },
    ]);
  });

  it('shows no average or recommend share under 5 reviews', () => {
    const s = summarize([fact(), fact()], PARTS, SOURCES, SIZES);
    expect([s.count, s.avg, s.recommend]).toEqual([2, null, null]);
  });
});

describe('biggestDrop', () => {
  it('names the step where most people stop, the first one on a tie', () => {
    expect(biggestDrop({ sent: 48, opened: 31, used: 19, published: 17 })).toMatchObject({ from: 'Sent', to: 'Opened', a: 48, b: 31 });
    expect(biggestDrop({ sent: 10, opened: 9, used: 3, published: 3 })).toMatchObject({ from: 'Opened', to: 'Sent a review' });
    expect(biggestDrop({ sent: 4, opened: 4, used: 4, published: 4 })).toBeNull();
  });
});

describe('incentiveCheck', () => {
  it('flags more than half incentivized, and incentivized reviews 0.5 stars above the rest', () => {
    const inc = (n: number, rating: number) => Array.from({ length: n }, () => fact({ source: 'incentivized', rating }));
    const org = (n: number, rating: number) => Array.from({ length: n }, () => fact({ rating }));
    expect(incentiveCheck([...inc(6, 4), ...org(5, 4)])).toMatchObject({ overShare: true, gated: false, incentivized: 6, gap: 0 });
    expect(incentiveCheck([...inc(5, 5), ...org(6, 4)])).toMatchObject({ overShare: false, gated: true, gap: 1 });
    expect(incentiveCheck([...inc(2, 5), ...org(6, 3)])).toMatchObject({ incentivized: null, gap: null, gated: false });
  });
});

describe('sourcesByMonth', () => {
  it('counts the last six months by source, with no number for a source under 5', () => {
    const many = (n: number, source: string, day: string) => Array.from({ length: n }, () => fact({ source, publishedAt: new Date(`${day}T12:00:00Z`) }));
    const months = sourcesByMonth([...many(5, 'organic', '2026-12-01'), ...many(4, 'incentivized', '2026-12-09'), ...many(6, 'organic', '2026-07-01'), ...many(9, 'organic', '2026-06-30')], SOURCES, at);
    expect(months.map((m) => m.from.toISOString().slice(0, 7))).toEqual(['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
    expect(months[0]!.sources).toEqual([{ key: 'organic', label: 'Organic', count: 6 }]);
    expect(months[1]!.sources).toEqual([]);
    expect(months[5]!.sources).toEqual([{ key: 'organic', label: 'Organic', count: 5 }, { key: 'incentivized', label: 'Incentivized', count: null }]);
  });
});

describe('invitedBy', () => {
  const facts = (n: number, k: string, rating: number) => Array.from({ length: n }, (_, i) => fact({ id: `${k}${i}`, source: 'invited', rating }));
  const ways = { emails: new Set(facts(9, 'e', 5).map((f) => f.id)), links: new Set(facts(9, 'l', 5).map((f) => f.id)) };
  it('splits invited reviews by how the customer was asked', () => {
    expect(invitedBy([...facts(6, 'e', 5), ...facts(5, 'l', 3), fact({ id: 'e8', source: 'organic' })], ways)).toEqual([
      { key: 'emails', label: 'Invite emails', count: 6, avg: 5 },
      { key: 'links', label: 'Review links and QR codes', count: 5, avg: 3 },
    ]);
  });
  it('shows nothing when a small group could be worked out from the total', () => {
    expect(invitedBy([...facts(6, 'e', 5), ...facts(2, 'l', 3)], ways)).toBeNull();
    expect(invitedBy([], ways)).toBeNull();
  });
});

describe('change', () => {
  it('says which way and from what', () => {
    expect(change(4.1, 3.9)).toBe('Up 0.2 from 3.9');
    expect(change(3.8, 4.2)).toBe('Down 0.4 from 4.2');
    expect(change(4, 4)).toBe('Same as the period before');
    expect(change(4, null)).toBeNull();
  });
});

describe('insightsCsv', () => {
  it('quotes commas and quotes, and stops a cell running as a formula', () => {
    const s = summarize([fact()], [['support', '=1+1'], ['setup', '-Setup']], SOURCES, SIZES);
    const csv = insightsCsv({ name: 'Patang "CRM", India', period: '30d', from: at, to: at, summary: s, months: [], sourceMonths: [], invited: null, funnel: { sent: 0, opened: 0, used: 0, published: 0 } });
    const [title, header] = csv.split('\r\n');
    expect(title).toBe('"Review insights for Patang ""CRM"", India, last 30 days: 2026-12-10 to 2026-12-10"');
    expect(header).toBe('Group,Name,Reviews or answers,Value');
    expect(csv).toContain("Part,'=1+1,Under 5,");
    expect(csv).toContain("Part,'-Setup,Under 5,");
    expect(csv).toContain('Overall,Average stars,Under 5,');
  });
});

describe('feature thumbs', () => {
  it('show a share only from 5 thumbs, count only the features asked about, and reach the CSV safely', () => {
    const up = (n: number, name: string, v = true) => Array.from({ length: n }, () => fact({ featureThumbs: { [name]: v } }));
    const facts = [...up(4, 'Mobile app'), ...up(1, 'Mobile app', false), ...up(4, 'Reports'), ...up(3, 'Gone feature')];
    const s = summarize(facts, PARTS, SOURCES, SIZES, [], ['Mobile app', 'Reports', '=HYPERLINK("x")']);
    expect(s.features).toEqual([
      { label: 'Mobile app', count: 5, liked: 0.8 },
      { label: 'Reports', count: null, liked: null },
      { label: '=HYPERLINK("x")', count: null, liked: null },
    ]);
    const csv = insightsCsv({ name: 'Patang CRM', period: '30d', from: at, to: at, summary: s, months: [], sourceMonths: [], invited: null, funnel: { sent: 0, opened: 0, used: 0, published: 0 } });
    expect(csv).toContain('Feature,Mobile app,5,80% liked it');
    expect(csv).toContain('Feature,Reports,Under 5,');
    expect(csv).toContain(`Feature,"'=HYPERLINK(""x"")",Under 5,`);
    expect(csv).not.toContain('Gone feature');
  });
});
