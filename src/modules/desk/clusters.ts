/** Fraud signals: clusters (F02). Reviews come from reviews, the grouping and notes from trust. */
import type { Deps } from '../../platform/deps';
import { listingsByIds } from '../catalog';
import { sharedPlaceReviews } from '../reviews';
import { type Cluster, CLUSTERS, clusterNoteRows, findClusters, ringCasesSince } from '../trust';

export async function loadClusters(deps: Pick<Deps, 'db' | 'now'>): Promise<Cluster[]> {
  const since = new Date(deps.now().getTime() - CLUSTERS.windowDays * 86_400_000);
  const [rows, notes, rings] = await Promise.all([
    sharedPlaceReviews(deps.db, since, { network: CLUSTERS.networkAccounts, device: CLUSTERS.deviceAccounts }),
    clusterNoteRows(deps.db),
    ringCasesSince(deps.db, since),
  ]);
  return findClusters(rows, notes, rings);
}

/** Product names and slugs for the clusters on a page. */
export async function productNames(deps: Pick<Deps, 'db'>, clusters: Cluster[]): Promise<Map<string, { name: string; slug: string }>> {
  const ids = [...new Set(clusters.flatMap((c) => c.products.map((p) => p.listingId)))];
  return new Map((await listingsByIds(deps.db, ids)).map((l) => [l.id, { name: l.name, slug: l.slug }]));
}
