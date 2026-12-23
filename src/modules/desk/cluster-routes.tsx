/** Fraud signals: clusters (F02). Moderators read them; senior moderators and trust leads mark one normal. */
import { Hono } from 'hono';
import type { FieldError } from '../../platform/forms';
import { str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { renderDesk } from '../../views/desk';
import { checkClusterNote, type ClusterKind, markClusterNormal } from '../trust';
import { requireStaff } from '../staff';
import { ClusterPage, ClustersPage } from './cluster-views';
import { loadClusters, productNames } from './clusters';
import { CLUSTER_CLOSERS, DECIDERS, shell } from './shell';

const HASH = /^[0-9a-f]{64}$/;
const kindOf = (k: string): ClusterKind | null => (k === 'network' || k === 'device' ? k : null);

async function one(c: Ctx, errors?: FieldError[], form?: { reason?: string; note?: string }) {
  const kind = kindOf(c.req.param('kind') ?? '');
  const hash = c.req.param('hash') ?? '';
  if (!kind || !HASH.test(hash)) return c.notFound();
  const found = (await loadClusters(c.var.deps)).find((x) => x.kind === kind && x.hash === hash);
  if (!found) return c.redirect('/clusters?done=gone', 303);
  const canClose = CLUSTER_CLOSERS.includes(c.var.staff!.role!);
  return renderDesk(c, `Cluster ${found.ref}`, <ClusterPage c={found} names={await productNames(c.var.deps, [found])} siteUrl={c.var.deps.config.siteUrl} canClose={canClose} csrf={csrfToken(c)} errors={errors} form={form} />, {
    shell: await shell(c, '/clusters'),
    status: errors?.length ? 422 : 200,
  });
}

export function clusterRoutes() {
  const r = new Hono<AppEnv>();

  r.get('/clusters', requireStaff(DECIDERS), async (c) => {
    const clusters = await loadClusters(c.var.deps);
    const done = c.req.query('done');
    const note = done === 'normal' ? 'Marked normal. A review from it after now opens it again.' : done === 'gone' ? 'That cluster has no reviews in the last 30 days any more.' : undefined;
    const show = c.req.query('show') === 'normal' ? 'normal' : 'open';
    return renderDesk(c, 'Fraud signals: clusters', <ClustersPage clusters={clusters} names={await productNames(c.var.deps, clusters)} show={show} done={note} />, { shell: await shell(c, '/clusters') });
  });

  r.get('/clusters/:kind/:hash', requireStaff(DECIDERS), (c) => one(c));

  r.post('/clusters/:kind/:hash/normal', requireStaff(CLUSTER_CLOSERS), async (c) => {
    const kind = kindOf(c.req.param('kind'));
    const hash = c.req.param('hash');
    if (!kind || !HASH.test(hash)) return c.notFound();
    const body = await c.req.parseBody();
    const form = { reason: str(body, 'reason', 20), note: str(body, 'note', 2000) };
    const errors = checkClusterNote(form);
    if (errors.length) return one(c, errors, form);
    if (!(await loadClusters(c.var.deps)).some((x) => x.kind === kind && x.hash === hash)) return c.redirect('/clusters?done=gone', 303);
    await markClusterNormal(c.var.deps, c.var.staff!.memberId, kind, hash, form);
    return c.redirect('/clusters?done=normal', 303);
  });

  return r;
}
