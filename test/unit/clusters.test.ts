/** Fraud-signal clusters (F02): who forms one, which come first, and a note that holds until the next review. */
import { describe, expect, it } from 'vitest';
import { checkClusterNote, clusterEvidence, findClusters } from '../../src/modules/trust';
import type { SharedReview } from '../../src/modules/trust/clusters';

const NET = 'a'.repeat(64);
const DEV = 'b'.repeat(64);
const DAY = 86_400_000;
const T0 = new Date('2026-12-21T06:00:00Z').getTime();
let n = 0;
const r = (o: Partial<SharedReview> & { author: string; listing: string; day: number }): SharedReview => ({
  publicId: `p${++n}`,
  listingId: o.listing,
  authorId: o.author,
  displayName: o.author,
  rating: o.rating ?? 5,
  status: o.status ?? 'published',
  createdAt: new Date(T0 - o.day * DAY),
  ipPrefixHash: o.ipPrefixHash === undefined ? NET : o.ipPrefixHash,
  deviceHash: o.deviceHash ?? null,
});

describe('clusters', () => {
  it('shows what the accounts also share, how close their reviews are and the stars per product (O04)', () => {
    const rows = [
      r({ author: 'a', listing: 'x', day: 1, deviceHash: DEV }),
      r({ author: 'b', listing: 'x', day: 2, deviceHash: DEV }),
      r({ author: 'c', listing: 'y', day: 3, rating: 1 }),
    ];
    const [c] = findClusters(rows, []);
    expect(clusterEvidence(c!)).toEqual({
      alsoShared: 2,
      spanMs: 2 * DAY,
      stars: [
        { listingId: 'x', n: 2, high: 2, low: 0 },
        { listingId: 'y', n: 1, high: 0, low: 1 },
      ],
    });
    expect(clusterEvidence(findClusters(rows.map((x) => ({ ...x, deviceHash: null })), [])[0]!).alsoShared).toBe(0);
  });

  it('needs 3 accounts on a network and 2 on a device', () => {
    expect(findClusters([r({ author: 'a', listing: 'x', day: 1 }), r({ author: 'b', listing: 'y', day: 2 })], [])).toEqual([]);
    const device = findClusters([r({ author: 'a', listing: 'x', day: 1, ipPrefixHash: null, deviceHash: DEV }), r({ author: 'b', listing: 'y', day: 2, ipPrefixHash: null, deviceHash: DEV })], []);
    expect(device.map((c) => [c.kind, c.ref, c.accounts])).toEqual([['device', 'D-BBBBBB', 2]]);
  });

  it('lists accounts reviewing one product within 7 days first; different products are likely ordinary', () => {
    const shared = [r({ author: 'a', listing: 'x', day: 1 }), r({ author: 'b', listing: 'y', day: 2 }), r({ author: 'c', listing: 'z', day: 3 })];
    expect(findClusters(shared, [])[0]).toMatchObject({ ref: 'N-AAAAAA', accounts: 3, state: 'shared', sameProduct: false });
    const apart = [...shared, r({ author: 'd', listing: 'x', day: 12 })];
    expect(findClusters(apart, [])[0]!.state).toBe('shared');
    const close = [...shared, r({ author: 'd', listing: 'x', day: 6, status: 'in_review' })];
    const [c] = findClusters(close, []);
    expect(c).toMatchObject({ state: 'look', accounts: 4, held: 1, live: 3 });
    expect(c!.products[0]).toEqual({ listingId: 'x', n: 2 });
    expect(c!.reviews[0]!.createdAt.getTime()).toBe(T0 - DAY);
  });

  it('stays normal after a note until a newer review arrives', () => {
    const rows = [r({ author: 'a', listing: 'x', day: 1 }), r({ author: 'b', listing: 'x', day: 2 }), r({ author: 'c', listing: 'y', day: 3 })];
    const note = { kind: 'network' as const, hash: NET, reason: 'office', note: 'Colleagues at one company.', staffId: 'm', at: new Date(T0) };
    expect(findClusters(rows, [note])[0]!.state).toBe('normal');
    const later = [...rows, r({ author: 'e', listing: 'z', day: -1 })];
    expect(findClusters(later, [note])[0]!.state).toBe('look');
  });

  it('puts the ones to look at first, then the most accounts', () => {
    const other = 'c'.repeat(64);
    const rows = [
      ...['a', 'b', 'c', 'd'].map((a, i) => r({ author: a, listing: `l${i}`, day: i + 1, ipPrefixHash: other })),
      r({ author: 'e', listing: 'x', day: 1 }),
      r({ author: 'f', listing: 'x', day: 2 }),
      r({ author: 'g', listing: 'y', day: 3 }),
    ];
    expect(findClusters(rows, []).map((c) => c.ref)).toEqual(['N-AAAAAA', 'N-CCCCCC']);
  });

  it('needs a reason and a note of 10 to 300 characters', () => {
    expect(checkClusterNote({ reason: 'nope', note: 'short' }).map((e) => e.message)).toEqual(['Choose what this network or device is.', 'Write 10 to 300 characters on what you checked. You have 5.']);
    expect(checkClusterNote({ reason: 'college', note: 'Same college Wi-Fi, four different products.' })).toEqual([]);
  });
});
