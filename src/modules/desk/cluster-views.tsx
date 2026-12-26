/** Fraud signals: clusters (F02). The list, one cluster, marking it normal, and acting on a review ring (O04). */
import type { FieldError } from '../../platform/forms';
import { formatDate, formatMoment, num, plural } from '../../platform/text';
import { Alert, Button, Card, Chip, CsrfField, Icon, KeyValue, SelectField, Stat, TextArea } from '../../views/ui';
import { reviewRef, STATUS_LABEL } from '../reviews';
import { type Cluster, CLUSTERS, clusterEvidence, NORMAL_REASONS, reasonLabel, RING, type RingCase, type RingResult } from '../trust';
import { howLong } from './views';

export interface ClusterForm {
  reason?: string;
  note?: string;
  lock?: boolean;
  takeDown?: boolean;
  pause?: boolean;
  ringNote?: string;
}

/** The business a ring helped, and the subject of the email its owners would get (G16). */
type Pause = { business: string; subject: string } | null;

const and = (parts: (string | null)[]) => new Intl.ListFormat('en-GB', { type: 'conjunction' }).format(parts.filter((p): p is string => !!p));

/** After a ring action, by the `done` in the address. */
export const RING_DONE = {
  asked: ['info', 'Asked. A trust lead other than you approves it before anything changes.'],
  waiting: ['info', 'A ring case for this cluster already waits for a second approver.'],
  approved: ['ok', 'Approved and done. Each person is told by email and can appeal.'],
  own: ['bad', 'You asked for this, so a trust lead other than you approves it.'],
  sent_back: ['info', 'Sent back. Nothing changed.'],
  none: ['info', 'Nothing waits for approval on this cluster.'],
} as const;

const WAITING = new Set(['submitted', 'screening', 'in_review', 'needs_info']);
const SHOWN = new Set(['published', 'flagged']);

/** What a ring action would take down now: waiting reviews and published ones, of the reviews named. An appeal keeps its own. */
function canTakeDown(c: Cluster, only?: string[]) {
  const named = only ? new Set(only) : null;
  const rs = c.reviews.filter((r) => !named || named.has(r.publicId));
  const open = rs.filter((r) => WAITING.has(r.status) || SHOWN.has(r.status));
  const free = open.filter((r) => !r.appealing);
  return { waiting: free.filter((r) => WAITING.has(r.status)).length, shown: free.filter((r) => SHOWN.has(r.status)).length, appealing: open.length - free.length };
}

function askText(ring: { lockAccounts: boolean; takeDown: boolean; pauseFor: string | null }, accounts: number, reviews: number, business: string | null): string {
  return and([
    ring.lockAccounts ? `lock ${plural(accounts, 'account')}` : null,
    ring.takeDown ? `take down ${plural(reviews, 'review')}` : null,
    ring.pauseFor ? `pause ${business ?? 'the business'}’s review invites for 30 days` : null,
  ]);
}

function resultText(r: RingResult | null, business: string | null): string {
  if (!r) return '';
  const parts = [
    r.locked ? `${plural(r.locked, 'account')} locked` : null,
    r.rejected ? `${plural(r.rejected, 'waiting review')} not published` : null,
    r.removed ? `${plural(r.removed, 'published review')} removed, with a note on the page` : null,
    r.left ? `${plural(r.left, 'review')} left to its appeal` : null,
    r.pausedUntil ? `review invites for ${business ?? 'the business'} paused until ${formatDate(new Date(r.pausedUntil))}` : null,
  ].filter(Boolean);
  return parts.length ? `${parts.join('; ')}.` : 'Nothing was left to change: the accounts and reviews were already dealt with.';
}

type Names = Map<string, { name: string; slug: string }>;

const linkedBy = (c: Cluster) => (c.kind === 'network' ? 'One network' : 'One device');
const clusterHref = (c: Cluster) => `/clusters/${c.kind}/${c.hash}`;

function StateChip(props: { c: Cluster }) {
  const { c } = props;
  if (c.state === 'normal') return <Chip tone="ok">Normal: {reasonLabel(c.note!.reason).toLowerCase()}</Chip>;
  if (c.state === 'ring') return <Chip tone="bad">Ring: acted on</Chip>;
  if (c.ring?.state === 'waiting') return <Chip tone="warn">Waiting for a second approver</Chip>;
  return c.state === 'look' ? <Chip tone="warn">Same product within {CLUSTERS.sameProductDays} days</Chip> : <Chip tone="neutral">Different products</Chip>;
}

function products(c: Cluster, names: Names): string {
  const top = c.products.slice(0, 3).map((p) => `${names.get(p.listingId)?.name ?? 'A product no longer listed'} (${p.n})`);
  return c.products.length > 3 ? `${top.join(', ')} and ${c.products.length - 3} more` : top.join(', ');
}

/** O04's evidence, from what the cluster's own reviews share. Proof files are deleted after a decision, so they aren't compared. */
function Evidence(props: { c: Cluster; names: Names }) {
  const { c } = props;
  const e = clusterEvidence(c);
  const name = (id: string) => props.names.get(id)?.name ?? 'a product no longer listed';
  const [other, Other] = c.kind === 'network' ? ['device', 'Device'] : ['network', 'Network'];
  const pattern = e.stars.slice(0, 3).map((s) => {
    const of = `${plural(s.n, 'review')} of ${name(s.listingId)}`;
    const all = s.n > 1 ? 'all ' : '';
    if (s.high === s.n) return `${of}, ${all}with 4 or 5 stars`;
    if (s.low === s.n) return `${of}, ${all}with 1 or 2 stars`;
    return `${of}: ${num(s.high)} with 4 or 5 stars, ${num(s.low)} with 1 or 2`;
  });
  const praised = e.stars.find((s) => s.n >= 2 && s.high === s.n);
  const panned = e.stars.find((s) => s.low === s.n);
  return (
    <Card label="Evidence">
      <h2 class="h2">Evidence</h2>
      {praised && panned ? (
        <p class="p">
          High stars for {name(praised.listingId)} and low stars for {name(panned.listingId)}, from the same accounts.
        </p>
      ) : null}
      <div class="tbl-wrap">
        <table class="tbl">
          <thead>
            <tr>
              <th>Signal</th>
              <th>What we found</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">{c.kind === 'network' ? 'Network' : 'Device'}</th>
              <td>
                All {num(c.accounts)} accounts used one {c.kind}
              </td>
            </tr>
            {e.alsoShared ? (
              <tr>
                <th scope="row">{Other}</th>
                <td>
                  {num(e.alsoShared)} of {num(c.accounts)} accounts also used one {other}
                </td>
              </tr>
            ) : null}
            <tr>
              <th scope="row">Timing</th>
              <td>
                {plural(c.reviews.length, 'review')} written within {howLong(e.spanMs)}
              </td>
            </tr>
            <tr>
              <th scope="row">Pattern</th>
              <td>
                {pattern.join('; ')}
                {e.stars.length > 3 ? `; and ${plural(e.stars.length - 3, 'more product')}` : ''}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="small">Ring signals never act alone: a person decides, and acting on a ring takes a second trust lead.</p>
    </Card>
  );
}

const RULES = [
  `${CLUSTERS.deviceAccounts} or more accounts on one device`,
  `${CLUSTERS.networkAccounts} or more accounts on one network (a /24 or /48 block)`,
  `Listed first when two of them review one product within ${CLUSTERS.sameProductDays} days`,
];

export function ClustersPage(props: { clusters: Cluster[]; names: Names; show: 'open' | 'ring' | 'normal'; done?: string }) {
  const open = props.clusters.filter((c) => c.state === 'look' || c.state === 'shared');
  const acted = props.clusters.filter((c) => c.state === 'ring');
  const normal = props.clusters.filter((c) => c.state === 'normal');
  const items = props.show === 'open' ? open : props.show === 'ring' ? acted : normal;
  const tabs = [
    { show: 'open', label: 'Open', n: open.length, href: '/clusters' },
    { show: 'ring', label: 'Acted on', n: acted.length, href: '/clusters?show=ring' },
    { show: 'normal', label: 'Marked normal', n: normal.length, href: '/clusters?show=normal' },
  ];
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Fraud signals: clusters</h1>
          <p class="sub">Accounts tied by one network or one device in the last {CLUSTERS.windowDays} days. Nothing here changes a review until a second trust lead approves acting on a ring.</p>
        </div>
      </div>
      {props.done ? (
        <Alert tone="info" role="status">
          {props.done}
        </Alert>
      ) : null}
      <div class="cards cards-stats">
        <Stat label="Open clusters" value={open.length} note={`${num(open.filter((c) => c.state === 'look').length)} with one product reviewed close together`} />
        <Stat label="Accounts in them" value={open.reduce((t, c) => t + c.accounts, 0)} note="One account can be in a network and a device cluster" />
        <Stat label="Reviews waiting" value={open.reduce((t, c) => t + c.held, 0)} note="Not public until decided" />
        <Stat label="Marked normal" value={normal.length} note="Offices, colleges, mobile networks" />
      </div>
      <nav aria-label="Show" class="desk-filters">
        {tabs.map((t) => (
          <a href={t.href} class="desk-filter" aria-current={t.show === props.show ? 'true' : undefined}>
            {t.label} <span class="desk-filter-n">{num(t.n)}</span>
          </a>
        ))}
      </nav>
      {items.length === 0 ? (
        <Card>
          <p class="p">{props.show === 'open' ? 'No open clusters.' : props.show === 'ring' ? 'No ring acted on in the last 30 days.' : 'Nothing marked normal in the last 30 days.'}</p>
        </Card>
      ) : (
        <Card label="Clusters">
          <div class="tbl-wrap">
            <table class="tbl">
              <thead>
                <tr>
                  <th>Cluster</th>
                  <th>Linked by</th>
                  <th class="num">Accounts</th>
                  <th class="num">Reviews</th>
                  <th>Products</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {items.map((c) => (
                  <tr>
                    <td>
                      <a href={clusterHref(c)}>{c.ref}</a>
                    </td>
                    <td>{linkedBy(c)}</td>
                    <td class="num">{num(c.accounts)}</td>
                    <td class="num">{num(c.reviews.length)}</td>
                    <td>{products(c, props.names)}</td>
                    <td>
                      <StateChip c={c} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      <Card label="When accounts form a cluster">
        <h2 class="h2">When accounts form a cluster</h2>
        <ul class="checks">
          {RULES.map((r) => (
            <li>{r}</li>
          ))}
        </ul>
        <p class="small">Shared networks are normal. Offices, colleges and mobile networks put many people behind one address. A cluster matters when its accounts review the same business close together, with similar text.</p>
      </Card>
    </>
  );
}

function ActedOn(props: { ring: RingCase; who: (id: string | null) => string; kind: string; business: string | null }) {
  const { ring, who } = props;
  return (
    <Card label="Ring acted on">
      <h2 class="h2">Ring acted on</h2>
      <KeyValue
        rows={[
          ['Asked by', `${who(ring.askedBy)}, ${formatMoment(ring.askedAt)}`],
          ['Approved by', `${who(ring.decidedBy)}, ${formatMoment(ring.decidedAt!)}`],
          ['Why', ring.note],
          ['Done', resultText(ring.result, props.business)],
        ]}
      />
      <p class="small">Each person was told by email and can appeal. A review from this {props.kind} after now opens the cluster again.</p>
    </Card>
  );
}

function Waiting(props: { c: Cluster; ring: RingCase; who: (id: string | null) => string; mine: boolean; canApprove: boolean; csrf: string; now: Date; business: string | null }) {
  const { c, ring } = props;
  const n = canTakeDown(c, ring.reviewIds);
  const what = askText(ring, ring.userIds.length, n.waiting + n.shown, props.business);
  const href = `/clusters/${c.kind}/${c.hash}/ring`;
  return (
    <Card label="Waiting for a second approver">
      <h2 class="h2">Waiting for a second approver</h2>
      <KeyValue
        rows={[
          ['Asked', `${props.who(ring.askedBy)}, ${howLong(props.now.getTime() - ring.askedAt.getTime())} ago`],
          ['Approving will', `${what.replace(/^./, (ch) => ch.toUpperCase())}.`],
          ['Why', ring.note],
        ]}
      />
      <p class="p">
        {props.mine
          ? 'You asked, so a trust lead other than you approves it. Nothing changes until they do.'
          : props.canApprove
            ? 'Each person is told by email and can appeal. Locked accounts are signed out at once.'
            : 'A trust lead approves it. Nothing changes until they do.'}
      </p>
      {props.mine || props.canApprove ? (
        <div class="row">
          {props.canApprove && !props.mine ? (
            <form method="post" action={`${href}/approve`}>
              <CsrfField token={props.csrf} />
              <Button>Approve: {what}</Button>
            </form>
          ) : null}
          <form method="post" action={`${href}/send-back`}>
            <CsrfField token={props.csrf} />
            <Button kind="secondary">{props.mine ? 'Take it back' : 'Send back'}</Button>
          </form>
        </div>
      ) : null}
    </Card>
  );
}

function AskRing(props: { c: Cluster; who: (id: string | null) => string; csrf: string; form?: ClusterForm; err: (f: string) => string | undefined; pause: Pause }) {
  const { c, form, err } = props;
  const n = canTakeDown(c);
  const sentBack = c.ring?.state === 'sent_back' ? c.ring : null;
  const down = [
    n.waiting ? `${num(n.waiting)} waiting won’t be published` : null,
    n.shown ? `${num(n.shown)} published come down with a note on the page` : null,
    n.appealing ? `${num(n.appealing)} with an appeal waiting ${n.appealing === 1 ? 'is' : 'are'} left to the appeal` : null,
  ].filter(Boolean);
  return (
    <Card label="Act on this ring">
      <h2 class="h2">Act on this ring</h2>
      <p class="p">Choose what happens once a trust lead other than you approves. Until then, nothing changes.</p>
      {sentBack ? (
        <p class="small">
          Sent back by {props.who(sentBack.decidedBy)}, {formatMoment(sentBack.decidedAt!)}.
        </p>
      ) : null}
      <form method="post" action={`/clusters/${c.kind}/${c.hash}/ring`} class="stack" novalidate>
        <CsrfField token={props.csrf} />
        <fieldset class="fs choices" id="f-act" aria-describedby={err('act') ? 'e-act' : undefined}>
          <legend>Proposed actions</legend>
          <label class="check">
            <input type="checkbox" name="lock" value="yes" checked={form?.lock} />
            <span>
              <span class="strong">Lock {plural(c.accounts, 'account')}</span>
              <br />
              <span class="small">They’re signed out, can’t write reviews, and can appeal once.</span>
            </span>
          </label>
          {n.waiting + n.shown ? (
            <label class="check">
              <input type="checkbox" name="takeDown" value="yes" checked={form?.takeDown} />
              <span>
                <span class="strong">Take down {plural(n.waiting + n.shown, 'review')}</span>
                <br />
                <span class="small">{down.join('; ')}. Each writer can appeal.</span>
              </span>
            </label>
          ) : null}
          {props.pause ? (
            <label class="check">
              <input type="checkbox" name="pause" value="yes" checked={form?.pause} />
              <span>
                <span class="strong">Pause {props.pause.business}’s review invites for 30 days</span>
                <br />
                <span class="small">The ring helped its product. Its owners get an email: “{props.pause.subject}”. Review links and QR codes keep working.</span>
              </span>
            </label>
          ) : null}
          {err('act') ? (
            <span class="err" id="e-act">
              <Icon name="alert" size={14} />
              {err('act')}
            </span>
          ) : null}
        </fieldset>
        <TextArea id="ringNote" label="Why this is a ring" rows={4} maxlength={RING.noteMax} minChars={RING.noteMin} value={form?.ringNote} error={err('ringNote')} hint="The trust lead who approves reads this. The audit log keeps it." />
        <div>
          <Button>Ask for approval</Button>
        </div>
      </form>
    </Card>
  );
}

export function ClusterPage(props: {
  c: Cluster;
  names: Names;
  staff: Map<string, string>;
  pause: Pause;
  /** The business a ring case pauses, or paused, by its company name. */
  pausedBusiness: string | null;
  me: string;
  siteUrl: string;
  canClose: boolean;
  canApprove: boolean;
  csrf: string;
  errors?: FieldError[];
  form?: ClusterForm;
  done?: keyof typeof RING_DONE;
  now: Date;
}) {
  const { c, names } = props;
  const err = (f: string) => props.errors?.find((e) => e.field === f)?.message;
  const who = (id: string | null) => (id === props.me ? 'You' : (id && props.staff.get(id)) || 'A former colleague');
  const waiting = c.ring?.state === 'waiting' ? c.ring : null;
  const open = c.state === 'look' || c.state === 'shared';
  const ringForm = props.errors?.some((e) => e.field === 'act' || e.field === 'ringNote');
  const done = props.done ? RING_DONE[props.done] : null;
  return (
    <>
      <div class="desk-head">
        <div>
          <p class="small">
            <a href="/clusters">Fraud signals: clusters</a>
          </p>
          <h1 class="h1">Cluster {c.ref}</h1>
          <p class="sub">
            {linkedBy(c)}, {plural(c.accounts, 'account')}, {plural(c.reviews.length, 'review')} in the last {CLUSTERS.windowDays} days.
          </p>
        </div>
        <StateChip c={c} />
      </div>
      {done ? (
        <Alert tone={done[0]} role="status">
          {done[1]}
        </Alert>
      ) : null}
      {props.errors?.length ? (
        <Alert tone="bad" role="alert" title={ringForm ? 'Not asked yet' : 'Not marked yet'}>
          <p>Fix what’s marked below.</p>
        </Alert>
      ) : null}
      <Card label="Summary">
        <KeyValue
          rows={[
            ['Linked by', c.kind === 'network' ? 'One network: the same /24 or /48 block, stored only as a code' : 'One device, stored only as a code'],
            ['Reviews', `${num(c.held)} waiting, ${num(c.live)} live, ${num(c.reviews.length - c.held - c.live)} not published`],
            ['Products', products(c, names)],
            ['Last review', formatMoment(c.last)],
            ...(c.note ? ([['Marked normal', `${reasonLabel(c.note.reason)}, ${formatDate(c.note.at)}: ${c.note.note}`]] as [string, string][]) : []),
          ]}
        />
      </Card>
      <Evidence c={c} names={names} />
      <Card label="Reviews in this cluster">
        <h2 class="h2">Reviews in this cluster</h2>
        <div class="tbl-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>Review</th>
                <th>Product</th>
                <th class="num">Stars</th>
                <th>Status</th>
                <th>Name shown</th>
                <th>Written</th>
              </tr>
            </thead>
            <tbody>
              {c.reviews.map((r) => {
                const p = names.get(r.listingId);
                return (
                  <tr>
                    <td>
                      {r.status === 'published' && p ? (
                        <a href={`${props.siteUrl}/products/${p.slug}/reviews#r-${r.publicId}`}>{reviewRef(r.publicId)}</a>
                      ) : r.status === 'published' ? (
                        reviewRef(r.publicId)
                      ) : (
                        <a href={`/reviews/${r.publicId}`}>{reviewRef(r.publicId)}</a>
                      )}
                    </td>
                    <td>{p?.name ?? 'A product no longer listed'}</td>
                    <td class="num">{r.rating}</td>
                    <td>{STATUS_LABEL[r.status]?.[0] ?? r.status}</td>
                    <td>{r.displayName}</td>
                    <td>{formatMoment(r.createdAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
      {c.state === 'ring' && c.ring ? <ActedOn ring={c.ring} who={who} kind={c.kind} business={props.pausedBusiness} /> : null}
      {open && waiting ? (
        <Waiting c={c} ring={waiting} who={who} mine={waiting.askedBy === props.me} canApprove={props.canApprove} csrf={props.csrf} now={props.now} business={props.pausedBusiness} />
      ) : null}
      {open && !waiting && props.canClose ? <AskRing c={c} who={who} csrf={props.csrf} form={props.form} err={err} pause={props.pause} /> : null}
      {!open || waiting ? null : props.canClose ? (
        <Card label="Mark as normal">
          <h2 class="h2">Mark as normal</h2>
          <p class="p">Only when the accounts are unrelated people, like colleagues or classmates. A review from it after today opens the cluster again.</p>
          <form method="post" action={`${clusterHref(c)}/normal`} class="stack" novalidate>
            <CsrfField token={props.csrf} />
            <SelectField id="reason" label="What is it?" placeholder="Choose" options={NORMAL_REASONS.map(([k, v]) => [k, v])} value={props.form?.reason} error={err('reason')} />
            <TextArea id="note" label="What you checked" rows={3} maxlength={CLUSTERS.noteMax} minChars={CLUSTERS.noteMin} value={props.form?.note} error={err('note')} hint="The note is kept 60 days. The audit log keeps your name and the reason." />
            <div>
              <Button kind="secondary">Mark normal</Button>
            </div>
          </form>
        </Card>
      ) : (
        <p class="small">Senior moderators and trust leads mark a cluster normal or ask to act on a ring.</p>
      )}
    </>
  );
}
