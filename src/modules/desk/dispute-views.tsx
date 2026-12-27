/** Ownership disputes on the desk (F03-F05): the list, and one dispute with both sides' documents and the decision. */
import type { FieldError } from '../../platform/forms';
import { formatDate, num } from '../../platform/text';
import { Alert, Button, Card, Chip, CsrfField, ErrorSummary, errFor, KeyValue, RadioList, TextArea } from '../../views/ui';
import { describeFile } from '../reviews';
import { type DeskDispute, DISPUTE, type DisputeLine } from '../vendors';

const ENDED: Record<string, string> = { kept: 'Team kept', moved: 'Moved to the claimant', withdrawn: 'Withdrawn' };

function State(props: { status: string; ready: boolean; due: Date; endedAt: Date | null }) {
  if (props.status !== 'open') {
    return (
      <Chip tone={props.status === 'withdrawn' ? 'neutral' : 'ok'}>
        {ENDED[props.status] ?? props.status} {props.endedAt ? formatDate(props.endedAt) : ''}
      </Chip>
    );
  }
  return props.ready ? <Chip tone="warn">Ready to decide</Chip> : <Chip tone="neutral">Documents due {formatDate(props.due)}</Chip>;
}

export function DisputesPage(props: { items: DisputeLine[]; counts: { open: number; ended: number }; show: 'open' | 'ended'; done?: string }) {
  const tabs = [
    { show: 'open', label: 'Open', n: props.counts.open, href: '/ownership-disputes' },
    { show: 'ended', label: 'Ended', n: props.counts.ended, href: '/ownership-disputes?show=ended' },
  ];
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Ownership disputes</h1>
          <p class="sub">Someone with a work email at a claimed page’s domain says it’s theirs. Both sides have {DISPUTE.docDays} days to send documents; then you decide.</p>
        </div>
      </div>
      {props.done ? (
        <Alert tone="ok" role="status">
          {props.done}
        </Alert>
      ) : null}
      <nav aria-label="Show" class="desk-filters">
        {tabs.map((t) => (
          <a href={t.href} class="desk-filter" aria-current={t.show === props.show ? 'true' : undefined}>
            {t.label} <span class="desk-filter-n">{num(t.n)}</span>
          </a>
        ))}
      </nav>
      {props.items.length === 0 ? (
        <Card>
          <p class="p">{props.show === 'open' ? 'No open disputes.' : 'None ended yet. Each is deleted a year after it ends.'}</p>
        </Card>
      ) : (
        <ul class="stack scam-list">
          {props.items.map((x) => (
            <li>
              <Card>
                <div class="row row-between">
                  <h2 class="h3">
                    <a href={`/ownership-disputes/${x.ref}`}>{x.ref}</a>
                  </h2>
                  <State status={x.status} ready={x.ready} due={x.docsDueAt} endedAt={x.endedAt} />
                </div>
                <p class="small">
                  {x.product} · {x.business} · opened {formatDate(x.createdAt)}
                </p>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <p class="small">{props.show === 'open' ? 'Soonest due first.' : 'Newest first.'} The 100 first are shown.</p>
    </>
  );
}

function Files(props: { x: DeskDispute; side: 'claimant' | 'business'; label: string }) {
  const files = props.x.files.filter((f) => f.side === props.side);
  return (
    <div class="stack stack-sm">
      <h3 class="h3">From the {props.side}</h3>
      {files.length ? (
        <ul class="stack stack-sm">
          {files.map((f, i) => (
            <li>
              <a href={`/ownership-disputes/${props.x.d.ref}/files/${f.id}`}>
                {props.label} file {i + 1}
              </a>{' '}
              · {describeFile(f)} · added {formatDate(f.createdAt)}
            </li>
          ))}
        </ul>
      ) : (
        <p class="small">Nothing yet.</p>
      )}
    </div>
  );
}

export interface DecideValues {
  outcome: string;
  note: string;
}

export function DisputeCasePage(props: { x: DeskDispute; siteUrl: string; conflict: string | null; decidedBy: string | null; values: DecideValues; errors: FieldError[]; csrf: string }) {
  const { x } = props;
  const { d, listing, vendor, claimant } = x;
  const since = (at: Date | null) => (at ? formatDate(at) : 'Unknown');
  return (
    <div class="stack stack-lg">
      <div class="desk-head">
        <div>
          <h1 class="h1">{d.ref}</h1>
          <p class="sub">Who owns {listing.name}</p>
        </div>
        <State status={d.status} ready={x.ready} due={d.docsDueAt} endedAt={d.endedAt} />
      </div>
      <ErrorSummary errors={props.errors} />
      <Card>
        <KeyValue
          rows={[
            ['Page', <a href={`${props.siteUrl}/products/${listing.slug}/reviews`}>{listing.name}</a>],
            ['Business', `${vendor.name} · ${vendor.domain}`],
            ['Opened', formatDate(d.createdAt)],
            ['Documents due', formatDate(d.docsDueAt)],
          ]}
        />
      </Card>
      <Card>
        <h2 class="h2">Claimant</h2>
        <KeyValue
          rows={[
            ['Name', claimant.name],
            ['Email at', claimant.emailDomain || 'Unknown'],
            ['On NaiView since', since(claimant.since)],
            ['On the team', claimant.team ?? 'No'],
          ]}
        />
        <h3 class="h3">What they wrote</h3>
        <p class="p pre scam-body">{d.reason}</p>
      </Card>
      <Card>
        <h2 class="h2">The team now</h2>
        {x.team.length ? (
          <ul class="stack stack-sm">
            {x.team.map((m) => (
              <li>
                {m.name} · {m.role} · email at {m.emailDomain || 'unknown'} · on NaiView since {since(m.since)}
              </li>
            ))}
          </ul>
        ) : (
          <p class="p">Nobody is active on the team.</p>
        )}
      </Card>
      {d.status === 'open' ? (
        <>
          <Card>
            <h2 class="h2">Documents</h2>
            <Files x={x} side="claimant" label="Claimant" />
            <Files x={x} side="business" label="Business" />
            <p class="small">Each opening is in the audit log. Every file is deleted when you decide.</p>
          </Card>
          <Card>
            <h2 class="h2">Decide</h2>
            {props.conflict ? (
              <Alert tone="warn" title="Someone else decides this one">
                {props.conflict}
              </Alert>
            ) : !x.ready ? (
              <Alert tone="info" title={`Documents are due ${formatDate(d.docsDueAt)}`}>
                You can decide once both sides have sent theirs, or after that date.
              </Alert>
            ) : (
              <form method="post" action={`/ownership-disputes/${d.ref}/decide`} class="stack">
                <CsrfField token={props.csrf} />
                <RadioList
                  id="outcome"
                  legend="Who manages the page?"
                  options={[
                    ['keep', 'Keep the current team'],
                    ['move', 'Move it to the claimant: they become the owner, and everyone else leaves the team'],
                  ]}
                  value={props.values.outcome}
                  error={errFor(props.errors, 'outcome')}
                />
                <TextArea
                  id="note"
                  label="Why, for the audit log"
                  hint={`Neither side sees it. ${DISPUTE.noteMin} to ${DISPUTE.noteMax} characters.`}
                  value={props.values.note}
                  error={errFor(props.errors, 'note')}
                  rows={4}
                  maxlength={DISPUTE.noteMax}
                />
                <p class="small">Both sides get the decision by email, and every document is deleted.</p>
                <div>
                  <Button>Decide</Button>
                </div>
              </form>
            )}
          </Card>
        </>
      ) : (
        <Card>
          <h2 class="h2">{ENDED[d.status] ?? d.status}</h2>
          {d.status === 'withdrawn' ? (
            <p class="p">The claimant withdrew it on {since(d.endedAt)}.</p>
          ) : (
            <>
              <p class="p">
                Decided by {props.decidedBy ?? 'a former staff member'} on {since(d.endedAt)}.
              </p>
              <p class="p pre">{d.note}</p>
            </>
          )}
          <p class="small">The documents are deleted.</p>
        </Card>
      )}
    </div>
  );
}
