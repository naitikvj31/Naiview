/** Fraud signals: clusters (F02). The list, one cluster, and marking a shared network or device normal. */
import type { FieldError } from '../../platform/forms';
import { formatDate, formatMoment, num, plural } from '../../platform/text';
import { Alert, Button, Card, Chip, CsrfField, KeyValue, SelectField, Stat, TextArea } from '../../views/ui';
import { reviewRef, STATUS_LABEL } from '../reviews';
import { type Cluster, CLUSTERS, NORMAL_REASONS, reasonLabel } from '../trust';

type Names = Map<string, { name: string; slug: string }>;

const linkedBy = (c: Cluster) => (c.kind === 'network' ? 'One network' : 'One device');
const clusterHref = (c: Cluster) => `/clusters/${c.kind}/${c.hash}`;

function StateChip(props: { c: Cluster }) {
  const { c } = props;
  if (c.state === 'normal') return <Chip tone="ok">Normal: {reasonLabel(c.note!.reason).toLowerCase()}</Chip>;
  return c.state === 'look' ? <Chip tone="warn">Same product within {CLUSTERS.sameProductDays} days</Chip> : <Chip tone="neutral">Different products</Chip>;
}

function products(c: Cluster, names: Names): string {
  const top = c.products.slice(0, 3).map((p) => `${names.get(p.listingId)?.name ?? 'A product no longer listed'} (${p.n})`);
  return c.products.length > 3 ? `${top.join(', ')} and ${c.products.length - 3} more` : top.join(', ');
}

const RULES = [
  `${CLUSTERS.deviceAccounts} or more accounts on one device`,
  `${CLUSTERS.networkAccounts} or more accounts on one network (a /24 or /48 block)`,
  `Listed first when two of them review one product within ${CLUSTERS.sameProductDays} days`,
];

export function ClustersPage(props: { clusters: Cluster[]; names: Names; show: 'open' | 'normal'; done?: string }) {
  const open = props.clusters.filter((c) => c.state !== 'normal');
  const normal = props.clusters.filter((c) => c.state === 'normal');
  const items = props.show === 'open' ? open : normal;
  const tabs = [
    { show: 'open', label: 'Open', n: open.length, href: '/clusters' },
    { show: 'normal', label: 'Marked normal', n: normal.length, href: '/clusters?show=normal' },
  ];
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Fraud signals: clusters</h1>
          <p class="sub">Accounts tied by one network or one device in the last {CLUSTERS.windowDays} days. Nothing here hides or rejects a review: decide reviews in the review queue.</p>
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
          <p class="p">{props.show === 'open' ? 'No open clusters.' : 'Nothing marked normal in the last 30 days.'}</p>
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

export function ClusterPage(props: { c: Cluster; names: Names; siteUrl: string; canClose: boolean; csrf: string; errors?: FieldError[]; form?: { reason?: string; note?: string } }) {
  const { c, names } = props;
  const err = (f: string) => props.errors?.find((e) => e.field === f)?.message;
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
      {props.errors?.length ? (
        <Alert tone="bad" role="alert" title="Not marked yet">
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
      {c.state === 'normal' ? null : props.canClose ? (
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
        <p class="small">Senior moderators and trust leads mark a cluster normal.</p>
      )}
    </>
  );
}
