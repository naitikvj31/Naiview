/**
 * Fraud signals: clusters (F02) and acting on a review ring (O04). Moderators read them; senior moderators and trust
 * leads mark one normal or ask to act on it; a second trust lead approves the action.
 */
import { Hono } from 'hono';
import { randomId } from '../../platform/crypto';
import type { FieldError } from '../../platform/forms';
import { bool, str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { renderDesk } from '../../views/desk';
import { emailDate, previewEmail } from '../../views/email/send';
import { listingById } from '../catalog';
import { holdAccounts, lockAccounts } from '../identity';
import { INVITE, pauseInvites } from '../invites';
import { takeDownRing } from '../reviews';
import { namesOf, requireStaff } from '../staff';
import { approveRing, askRing, checkClusterNote, checkRingAsk, type ClusterKind, markClusterNormal, RING, sendBackRing } from '../trust';
import { ClusterPage, type ClusterForm, ClustersPage, RING_DONE } from './cluster-views';
import { helpedBusiness, loadClusters, productNames } from './clusters';
import { CLUSTER_CLOSERS, DECIDERS, LOCK, shell } from './shell';

const HASH = /^[0-9a-f]{64}$/;
const kindOf = (k: string): ClusterKind | null => (k === 'network' || k === 'device' ? k : null);
const keyOf = (c: Ctx) => {
  const kind = kindOf(c.req.param('kind') ?? '');
  const hash = c.req.param('hash') ?? '';
  return kind && HASH.test(hash) ? { kind, hash, href: `/clusters/${kind}/${hash}` } : null;
};

/** What a ring's locked accounts are told, at sign-in and in their email (B13). */
const LOCK_REASON: Record<ClusterKind, string> = {
  network: 'it was one of several accounts on one network writing reviews together.',
  device: 'it was one of several accounts on one device writing reviews together.',
};

async function one(c: Ctx, errors?: FieldError[], form?: ClusterForm) {
  const key = keyOf(c);
  if (!key) return c.notFound();
  const found = (await loadClusters(c.var.deps)).find((x) => x.kind === key.kind && x.hash === key.hash);
  if (!found) return c.redirect('/clusters?done=gone', 303);
  const deps = c.var.deps;
  const role = c.var.staff!.role!;
  const ring = found.ring;
  const [staff, helped, paused] = await Promise.all([
    namesOf(deps, ring ? [ring.askedBy, ...(ring.decidedBy ? [ring.decidedBy] : [])] : []),
    helpedBusiness(deps, found),
    ring?.pauseFor ? listingById(deps.db, ring.pauseFor) : null,
  ]);
  // The subject its owners would get (G16), so the asker sees it before asking.
  const until = emailDate(new Date(deps.now().getTime() + INVITE.pauseDays * 86_400_000));
  const pause = helped ? { business: helped.business, subject: previewEmail(deps, { key: 'G16', values: { firstName: 'there', business: helped.business, until, caseId: 'S-XXXXXX' } }).subject } : null;
  const done = c.req.query('done');
  return renderDesk(
    c,
    `Cluster ${found.ref}`,
    <ClusterPage
      c={found}
      names={await productNames(c.var.deps, [found])}
      staff={staff}
      pause={pause}
      pausedBusiness={paused?.companyName ?? null}
      me={c.var.staff!.memberId}
      siteUrl={c.var.deps.config.siteUrl}
      canClose={CLUSTER_CLOSERS.includes(role)}
      canApprove={LOCK.includes(role)}
      csrf={csrfToken(c)}
      errors={errors}
      form={form}
      done={done && done in RING_DONE ? (done as keyof typeof RING_DONE) : undefined}
      now={c.var.deps.now()}
    />,
    { shell: await shell(c, '/clusters'), status: errors?.length ? 422 : 200 },
  );
}

export function clusterRoutes() {
  const r = new Hono<AppEnv>();

  r.get('/clusters', requireStaff(DECIDERS), async (c) => {
    const clusters = await loadClusters(c.var.deps);
    const done = c.req.query('done');
    const note = done === 'normal' ? 'Marked normal. A review from it after now opens it again.' : done === 'gone' ? 'That cluster has no reviews in the last 30 days any more.' : undefined;
    const q = c.req.query('show');
    const show = q === 'normal' || q === 'ring' ? q : 'open';
    return renderDesk(c, 'Fraud signals: clusters', <ClustersPage clusters={clusters} names={await productNames(c.var.deps, clusters)} show={show} done={note} />, { shell: await shell(c, '/clusters') });
  });

  r.get('/clusters/:kind/:hash', requireStaff(DECIDERS), (c) => one(c));

  r.post('/clusters/:kind/:hash/normal', requireStaff(CLUSTER_CLOSERS), async (c) => {
    const key = keyOf(c);
    if (!key) return c.notFound();
    const body = await c.req.parseBody();
    const form = { reason: str(body, 'reason', 20), note: str(body, 'note', 2000) };
    const errors = checkClusterNote(form);
    if (errors.length) return one(c, errors, form);
    const found = (await loadClusters(c.var.deps)).find((x) => x.kind === key.kind && x.hash === key.hash);
    if (!found) return c.redirect('/clusters?done=gone', 303);
    // A ring case is decided first: approved, or sent back.
    if (found.ring?.state === 'waiting') return c.redirect(`${key.href}?done=waiting`, 303);
    await markClusterNormal(c.var.deps, c.var.staff!.memberId, key.kind, key.hash, form);
    return c.redirect('/clusters?done=normal', 303);
  });

  r.post('/clusters/:kind/:hash/ring', requireStaff(CLUSTER_CLOSERS), async (c) => {
    const key = keyOf(c);
    if (!key) return c.notFound();
    const body = await c.req.parseBody();
    const form = { lock: bool(body, 'lock'), takeDown: bool(body, 'takeDown'), pause: bool(body, 'pause'), ringNote: str(body, 'ringNote', RING.noteMax * 2) };
    const found = (await loadClusters(c.var.deps)).find((x) => x.kind === key.kind && x.hash === key.hash);
    if (!found) return c.redirect('/clusters?done=gone', 303);
    if (found.state === 'normal' || found.state === 'ring') return c.redirect(key.href, 303);
    const checked = checkRingAsk({ ...form, note: form.ringNote }, (await helpedBusiness(c.var.deps, found))?.listingId ?? null);
    if (!checked.ok) return one(c, checked.errors, form);
    const asked = await askRing(c.var.deps, c.var.staff!.memberId, found, checked.value);
    return c.redirect(`${key.href}?done=${asked ? 'asked' : 'waiting'}`, 303);
  });

  r.post('/clusters/:kind/:hash/ring/approve', requireStaff(LOCK), async (c) => {
    const key = keyOf(c);
    if (!key) return c.notFound();
    const me = c.var.staff!.memberId;
    const res = await approveRing(c.var.deps, me, key.kind, key.hash, async (tx, x, now) => {
      // Taking a review down writes to the audit log, so the accounts are held first, as a single lock does.
      if (x.lockAccounts) await holdAccounts(tx, x.userIds);
      const taken = x.takeDown ? await takeDownRing(tx, me, x.reviewIds, x.ref, now) : { rejected: 0, removed: 0, left: 0 };
      const locked = x.lockAccounts ? await lockAccounts(tx, me, x.userIds, LOCK_REASON[key.kind], now) : 0;
      // The business as it is now: a product given up since the ask has no one to tell.
      const l = x.pauseFor ? await listingById(tx, x.pauseFor) : undefined;
      const until = l?.vendorId ? await pauseInvites(tx, { vendorId: l.vendorId, listingId: l.id, caseId: `S-${randomId(6).toUpperCase()}`, by: me }, now) : null;
      return { locked, ...taken, ...(until ? { pausedUntil: until.toISOString() } : {}) };
    });
    const done = res.kind === 'done' ? 'approved' : res.kind === 'same-person' ? 'own' : 'none';
    return c.redirect(`${key.href}?done=${done}`, 303);
  });

  r.post('/clusters/:kind/:hash/ring/send-back', requireStaff(CLUSTER_CLOSERS), async (c) => {
    const key = keyOf(c);
    if (!key) return c.notFound();
    const me = c.var.staff!.memberId;
    // The asker takes it back; anyone else turning it down is a trust lead, who could have approved it.
    const ok = await sendBackRing(c.var.deps, me, key.kind, key.hash, (askedBy) => askedBy === me || LOCK.includes(c.var.staff!.role!));
    return c.redirect(`${key.href}?done=${ok ? 'sent_back' : 'none'}`, 303);
  });

  return r;
}
