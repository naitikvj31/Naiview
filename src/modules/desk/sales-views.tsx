/** What the sales team sees (N01 to N03): the pipeline, one lead, proposals, and the do-not-contact list. */
import type { AuditRow } from '../../platform/store';
import type { FieldError } from '../../platform/forms';
import { formatDate, formatMonth, formatMoment, formatUsd, listText, num, plural, publicDate } from '../../platform/text';
import { inZone } from '../../platform/zone';
import { Alert, Bar, Button, Card, Chip, CsrfField, ErrorSummary, errFor, Icon, KeyValue, LinkButton, RatingLine, SelectField, Stat, TextArea, TextField, type Tone } from '../../views/ui';
import {
  approversFor, CONSENTS, type ContactForm, type ContactView, CYCLES, type DealNote, DECLINE_REASONS, type DeskProposal, HOLD_REASONS, type ImportForm, type ImportSkip, KEEP, labelIn, LOST_REASONS, type LeadRow, lostLabel, type MonthPulse,
  NEVER_BUYS, type NoteView, SAME_FOR_ALL, type OfferForm, type PipelineFilter, type PlanForm, planLine, type PublicFacts, SALES, SALES_PLANS, SOURCES, STAGE_NAME, STAGES, type Stage,
} from '../sales';

type Person = { id: string; name: string };
type Names = Map<string, string>;
const who = (names: Names, id: string | null) => (id && names.get(id)) || 'Someone who left';
const pick = (list: readonly (readonly [string, string])[]) => list.map(([k, l]): [string, string] => [k, l]);

export const NO_CONTACT_FORM: ContactForm = { name: '', job: '', email: '', phone: '', source: '', reason: '', emailConsent: '', phoneConsent: '' };
export const NO_OFFER: OfferForm = { contact: '', plan: '', cycle: '', products: '', discount: '' };

const STAGE_TONE: Record<Stage, Tone> = { new: 'neutral', contacted: 'blue', demo_booked: 'blue', proposal_sent: 'teal', won: 'ok', lost: 'neutral' };
const STATUS: Record<DeskProposal['p']['status'], [string, Tone]> = {
  waiting: ['Waiting for approval', 'warn'],
  ready: ['Ready to send', 'blue'],
  sent: ['Sent', 'teal'],
  accepted: ['Accepted', 'ok'],
  declined: ['Declined', 'neutral'],
  refused: ['Discount refused', 'bad'],
  withdrawn: ['Withdrawn', 'neutral'],
  expired: ['Ended', 'neutral'],
};
const StatusChip = (props: { x: DeskProposal }) => {
  const [label, tone] = STATUS[props.x.ended ? 'expired' : props.x.p.status];
  return <Chip tone={tone}>{label}</Chip>;
};
/** A calendar day has no time zone: read it as written. */
const day = (ymd: string) => publicDate(new Date(`${ymd}T00:00:00Z`));
const Done = (props: { text?: string }) =>
  props.text ? (
    <Alert tone="ok" role="status">
      {props.text}
    </Alert>
  ) : null;

const NextStep = (props: { lead: LeadRow; today: string }) => {
  const { next, nextOn, stage } = props.lead;
  if (!next || !nextOn) return <span class="muted">{stage === 'won' || stage === 'lost' ? 'None' : 'No next step'}</span>;
  const late = nextOn < props.today && stage !== 'won' && stage !== 'lost';
  return (
    <span>
      {next}
      <br />
      <span class={late ? 'small late' : 'small'}>{late ? `Late, was ${day(nextOn)}` : day(nextOn)}</span>
    </span>
  );
};

function filterLink(f: PipelineFilter, change: Partial<PipelineFilter>): string {
  const v = { ...f, page: 0, ...change };
  const q = new URLSearchParams();
  if (v.stage !== 'open') q.set('stage', v.stage);
  if (v.owner) q.set('owner', v.owner);
  if (v.next) q.set('next', v.next);
  if (v.q) q.set('q', v.q);
  if (v.page) q.set('page', String(v.page));
  return q.size ? `/sales?${q}` : '/sales';
}

/** The board's four numbers (N01): this month against its target, demos booked, and the last 90 days. */
function Pulse(props: { pulse: MonthPulse }) {
  const p = props.pulse;
  const left = `${plural(p.daysLeft, 'day')} left`;
  const closed = p.won90 + p.lost90;
  return (
    <div class="desk-stats">
      <Stat label="New MRR this month" value={formatUsd(p.wonCents)} note={p.targetCents ? `Target ${formatUsd(p.targetCents)} · ${left}` : `No target yet · ${left}`} />
      <Stat label="Demos booked" value={p.demos} note="Leads at that stage now" />
      <Stat label="Win rate, 90 days" value={closed ? `${Math.round((p.won90 / closed) * 100)}%` : 'None closed'} note={`${num(p.won90)} won, ${num(p.lost90)} lost`} />
      <Stat label="Average deal" value={p.won90 ? formatUsd(Math.round(p.won90Cents / p.won90)) : 'None won'} note="A month, won in 90 days" />
    </div>
  );
}

/** Only managers set the target, so only they get the form and the bar. */
function Target(props: { pulse: MonthPulse; value?: string; errors: FieldError[]; csrf: string }) {
  const p = props.pulse;
  const pct = p.targetCents ? Math.round((p.wonCents / p.targetCents) * 100) : 0;
  const month = inZone('UTC', () => formatMonth(new Date(`${p.month}-01T00:00:00Z`)));
  return (
    <Card class="stack" label="Target">
      <h2 class="h2">Target for {month}</h2>
      {p.targetCents ? (
        <>
          <p class="p">
            <strong>{formatUsd(p.wonCents)}</strong> a month won of {formatUsd(p.targetCents)}, {num(pct)}%.
          </p>
          <Bar pct={pct} tone="teal" />
        </>
      ) : (
        <p class="p">No target set yet. {formatUsd(p.wonCents)} a month won so far.</p>
      )}
      <form method="post" action="/sales/target" class="filterbar" novalidate>
        <CsrfField token={props.csrf} />
        <TextField id="target" label="New revenue a month, in US dollars" value={props.value ?? (p.targetCents ? String(p.targetCents / 100) : '')} inputmode="numeric" maxlength={12} error={errFor(props.errors, 'target')} />
        <Button kind="secondary">Save target</Button>
      </form>
    </Card>
  );
}

export function PipelinePage(props: {
  f: PipelineFilter; list: { rows: LeadRow[]; more: boolean; counts: Record<Stage, number> }; pulse: MonthPulse; team: Person[]; names: Names; today: string; manager: boolean;
  target?: string; errors: FieldError[]; done?: string; csrf: string;
}) {
  const { f, list, pulse } = props;
  const all = Object.values(list.counts).reduce((a, b) => a + b, 0);
  const tabs: [PipelineFilter['stage'], string, number][] = [
    ['open', 'Open', all - list.counts.won - list.counts.lost],
    ...STAGES.map(([k, l]): [Stage, string, number] => [k, l, list.counts[k]]),
    ['all', 'All', all],
  ];
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Pipeline</h1>
          <p class="sub">NaiView’s own sales team. Businesses buying NaiView plans.</p>
        </div>
        <LinkButton href="/sales/new" icon="plus">
          New lead
        </LinkButton>
      </div>
      <Done text={props.done} />
      <ErrorSummary errors={props.errors} />
      <Pulse pulse={pulse} />
      {props.manager ? <Target pulse={pulse} value={props.target} errors={props.errors} csrf={props.csrf} /> : null}
      <nav aria-label="Stage" class="desk-filters">
        {tabs.map(([k, l, n]) => (
          <a href={filterLink(f, { stage: k })} class="desk-filter" aria-current={k === f.stage ? 'true' : undefined}>
            {l} <span class="desk-filter-n">{num(n)}</span>
          </a>
        ))}
      </nav>
      <form method="get" action="/sales" class="filterbar" aria-label="Filter leads">
        {f.stage === 'open' ? null : <input type="hidden" name="stage" value={f.stage} />}
        <TextField id="q" label="Company or website" value={f.q} maxlength={80} />
        <SelectField id="owner" label="Owner" options={props.team.map((t): [string, string] => [t.id, t.name])} value={f.owner} placeholder="Anyone" />
        <SelectField id="next" label="Next step" options={[['late', 'Late'], ['none', 'Not set']]} value={f.next} placeholder="Any" />
        <Button kind="secondary">Filter</Button>
      </form>
      {list.rows.length === 0 ? (
        <Card>
          <p class="p">{f.stage === 'open' && !f.owner && !f.next && !f.q ? 'No open leads. Add the first one.' : 'No leads match.'}</p>
        </Card>
      ) : (
        <div class="tbl-wrap desk-table">
          <table class="tbl tbl-cards">
            <thead>
              <tr>
                <th scope="col">Company</th>
                <th scope="col">Stage</th>
                <th scope="col">Value a month</th>
                <th scope="col">Next step</th>
                <th scope="col">Owner</th>
              </tr>
            </thead>
            <tbody>
              {list.rows.map((l) => (
                <tr>
                  <td data-label="Company">
                    <span>
                      <a href={`/sales/leads/${l.ref}`} class="strong">
                        {l.company}
                      </a>
                      <br />
                      <span class="small">{l.domain}</span>
                    </span>
                  </td>
                  <td data-label="Stage">
                    <span>
                      <Chip tone={STAGE_TONE[l.stage]}>{STAGE_NAME[l.stage]}</Chip>
                      {l.stage === 'lost' ? <span class="small"> {lostLabel(l.lostReason)}</span> : null}
                    </span>
                  </td>
                  <td data-label="Value a month">{l.valueCents ? formatUsd(l.valueCents) : 'Not set'}</td>
                  <td data-label="Next step">
                    <NextStep lead={l} today={props.today} />
                  </td>
                  <td data-label="Owner">{who(props.names, l.ownerId)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {f.page || list.more ? (
        <nav class="pager" aria-label="Pages">
          {f.page ? (
            <LinkButton href={filterLink(f, { page: f.page - 1 })} kind="secondary" size="sm">
              Previous
            </LinkButton>
          ) : null}
          <span class="small">Page {num(f.page + 1)}</span>
          {list.more ? (
            <LinkButton href={filterLink(f, { page: f.page + 1 })} kind="secondary" size="sm">
              Next
            </LinkButton>
          ) : null}
        </nav>
      ) : null}
      <p class="small">{NEVER_SELLS}</p>
    </>
  );
}

const NEVER_SELLS = 'Sales never sells ratings, review removals, badges or faster moderation. Every proposal says so, and the trust lead can read every sales note.';

const Back = (props: { here: string }) => (
  <p class="small">
    <a href="/sales">All leads</a> › {props.here}
  </p>
);

export function NewLeadPage(props: { form: { company: string; website: string; value: string }; errors: FieldError[]; other?: LeadRow; csrf: string }) {
  const { form: f, errors: e } = props;
  return (
    <>
      <Back here="New lead" />
      <div class="desk-head">
        <div>
          <h1 class="h1">New lead</h1>
          <p class="sub">It’s yours once you add it. People and notes come next.</p>
        </div>
      </div>
      <ErrorSummary errors={e} />
      {props.other ? (
        <Alert tone="warn" title="Already in the pipeline" role="alert">
          <p>
            Someone works this website already: <a href={`/sales/leads/${props.other.ref}`}>{props.other.company}</a>.
          </p>
        </Alert>
      ) : null}
      <Card>
        <form method="post" action="/sales/new" class="stack" novalidate>
          <CsrfField token={props.csrf} />
          <TextField id="company" label="Company" value={f.company} maxlength={80} error={errFor(e, 'company')} />
          <TextField id="website" label="Website" value={f.website} placeholder="brightdesk.example" inputmode="url" maxlength={200} error={errFor(e, 'website')} />
          <TextField id="value" label="Value a month, in US dollars" optional value={f.value} inputmode="numeric" maxlength={12} error={errFor(e, 'value')} />
          <div>
            <Button>Add lead</Button>
          </div>
        </form>
      </Card>
    </>
  );
}

const SKIPPED: Record<ImportSkip, string> = { stopped: 'on the do-not-contact list', open: 'already has an open lead' };

export function ImportPage(props: { form: ImportForm; errors: FieldError[]; result?: { added: number; skipped: { row: number; why: ImportSkip }[] }; csrf: string }) {
  const { form: f, errors: e, result: r } = props;
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Import leads</h1>
          <p class="sub">Up to {SALES.importMax} rows at a time. Each row is a company and one person there.</p>
        </div>
      </div>
      {r ? (
        <Alert tone={r.added ? 'ok' : 'warn'} title={r.added ? `${plural(r.added, 'lead')} added. They’re yours.` : 'No leads added.'} role="status">
          {r.skipped.length ? (
            <ul class="small-list">
              {r.skipped.map((s) => (
                <li>
                  Row {s.row}: {SKIPPED[s.why]}
                </li>
              ))}
            </ul>
          ) : null}
        </Alert>
      ) : null}
      <ErrorSummary errors={e} />
      <Card>
        <form method="post" action="/sales/import" class="stack" novalidate>
          <CsrfField token={props.csrf} />
          <TextArea id="rows" label="Rows" value={f.rows} rows={10} hint="Company, website, name, job title, email, phone. Paste them from a spreadsheet in that order." error={errFor(e, 'rows')} />
          <SelectField id="source" label="Where the contacts came from" options={pick(SOURCES)} value={f.source} error={errFor(e, 'source')} />
          <SelectField id="reason" label="Why we need to hold them" options={pick(HOLD_REASONS)} value={f.reason} error={errFor(e, 'reason')} />
          <p class="small">
            Every row is checked against the do-not-contact list. An import never counts as consent: anyone who hasn’t agreed within {KEEP.noConsentDays} days is deleted. Don’t import a bought list.
          </p>
          <div>
            <Button>Import</Button>
          </div>
        </form>
      </Card>
    </>
  );
}

export interface LeadForms {
  plan?: PlanForm;
  stage?: string;
  note?: string;
  contact?: ContactForm;
  offer?: OfferForm;
  /** The contact whose full address was just asked for. */
  shown?: string;
  errors?: FieldError[];
}

const REASON_FOR: Record<string, string> = Object.fromEntries([...LOST_REASONS, ...DECLINE_REASONS]);

/** One line of the record, in words. */
function said(a: AuditRow): string {
  const d = (a.detail ?? {}) as Record<string, string | number | boolean | null>;
  const stage = (k: unknown) => STAGE_NAME[k as Stage] ?? '';
  const words: Record<string, () => string> = {
    'sales.lead_added': () => 'added the lead',
    'sales.lead_planned': () => 'changed the value or next step',
    'sales.lead_given': () => 'handed the lead over',
    'sales.stage_changed': () => `moved it from ${stage(d.from)} to ${stage(d.to)}${d.why ? `: ${lostLabel(String(d.why)).toLowerCase()}` : ''}`,
    'sales.note_added': () => 'wrote a note',
    'sales.contact_added': () => 'added a contact',
    'sales.contact_deleted': () => 'deleted a contact',
    'sales.contact_stopped': () => 'put a contact on the do-not-contact list',
    'sales.consent_changed': () => 'changed a contact’s consent',
    'sales.proposal_asked': () => `made proposal ${d.proposal}${d.discount ? ` with ${d.discount}% off` : ''}`,
    'sales.proposal_approved': () => `approved ${d.discount}% off ${d.proposal}`,
    'sales.proposal_refused': () => `refused ${d.discount}% off ${d.proposal}`,
    'sales.proposal_withdrawn': () => `withdrew ${d.proposal}`,
    'sales.proposal_sent': () => `sent ${d.proposal}`,
    'sales.proposal_accepted': () => `accepted ${d.proposal}`,
    'sales.proposal_declined': () => `declined ${d.proposal}: ${(REASON_FOR[String(d.why)] ?? '').toLowerCase()}`,
  };
  return words[a.action]?.() ?? a.action;
}

function WhyNow(props: { facts: PublicFacts[]; domain: string; site: string }) {
  return (
    <Card class="stack" label="Why now">
      <h2 class="h2">Why now</h2>
      <p class="small">Only what anyone can see on NaiView.</p>
      {props.facts.length ? (
        <ul class="stack">
          {props.facts.map((f) => (
            <li class="stack stack-xs">
              <a href={`${props.site}/products/${f.slug}`} class="strong">
                {f.name}
              </a>
              <RatingLine avg={f.average} count={f.reviews} />
              <span>{f.claimed ? 'Someone runs this page.' : 'Nobody has claimed this page.'}</span>
              <span>{f.missing.length ? `The page doesn’t show ${listText(f.missing)}.` : 'The page has prices, a logo, a description and features.'}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p class="p">No product on NaiView has the website {props.domain} yet.</p>
      )}
    </Card>
  );
}

const agreed = (held: string | null, consent: string | null, what: string) => (held ? `${what}: ${consent ? labelIn(CONSENTS, consent).toLowerCase() : 'not agreed'}` : null);

function Contact(props: { k: ContactView; path: string; shown: boolean; errors: FieldError[]; csrf: string }) {
  const { k, errors: e } = props;
  const path = `${props.path}/contacts/${k.id}`;
  const consent = [agreed(k.email, k.emailConsent, 'Email'), agreed(k.phone, k.phoneConsent, 'Calls')].filter(Boolean).join(' · ');
  const bad = e.some((x) => x.field.endsWith(k.id));
  return (
    <li class="stack stack-sm proof-row">
      <div class="row row-between">
        <span>
          <strong>{k.name}</strong>
          {k.job ? `, ${k.job}` : ''}
        </span>
        {props.shown ? null : (
          <form method="post" action={`${path}/show`}>
            <CsrfField token={props.csrf} />
            <Button kind="secondary" size="sm" icon="eye" label={`Show ${k.name}’s details`}>
              Show
            </Button>
          </form>
        )}
      </div>
      <p class="p">{[k.email, k.phone].filter(Boolean).join(' · ')}</p>
      <p class="small">
        {consent}
        {k.consentAt ? ` (${formatDate(k.consentAt)})` : ''}
        <br />
        {k.source}. {k.reason}. Deleted on {formatDate(k.goesOn)} unless something changes.
      </p>
      <details open={bad}>
        <summary>Change {k.name}’s consent, or delete</summary>
        <div class="stack">
          <form method="post" action={`${path}/consent`} class="stack" novalidate>
            <CsrfField token={props.csrf} />
            {k.email ? (
              <SelectField id={`emailConsent-${k.id}`} name="emailConsent" label="Agreed to emails" options={pick(CONSENTS)} value={k.emailConsent ?? ''} placeholder="No" error={errFor(e, `emailConsent-${k.id}`)} />
            ) : null}
            {k.phone ? (
              <SelectField id={`phoneConsent-${k.id}`} name="phoneConsent" label="Agreed to calls" options={pick(CONSENTS)} value={k.phoneConsent ?? ''} placeholder="No" error={errFor(e, `phoneConsent-${k.id}`)} />
            ) : null}
            <div>
              <Button kind="secondary" size="sm" label={`Save consent for ${k.name}`}>
                Save consent
              </Button>
            </div>
          </form>
          <form method="post" action={`${path}/delete`} class="row row-sm">
            <CsrfField token={props.csrf} />
            <Button kind="ghost" size="sm" label={`Delete ${k.name}`}>
              Delete
            </Button>
            <Button kind="danger" size="sm" formaction={`${path}/stop`} label={`Delete and never contact again: ${k.name}`}>
              Delete and never contact again
            </Button>
          </form>
        </div>
      </details>
    </li>
  );
}

function Contacts(props: { contacts: ContactView[]; path: string; forms: LeadForms; errors: FieldError[]; csrf: string }) {
  const { errors: e } = props;
  const f = props.forms.contact ?? NO_CONTACT_FORM;
  const bad = !!props.forms.contact || (e.some((x) => x.field === 'email') && !props.forms.offer);
  return (
    <Card class="stack" label="Contacts">
      <h2 class="h2">Contacts</h2>
      {props.contacts.length ? (
        <ul class="stack">
          {props.contacts.map((k) => (
            <Contact k={k} path={props.path} shown={props.forms.shown === k.id} errors={e} csrf={props.csrf} />
          ))}
        </ul>
      ) : (
        <p class="p">Nobody yet.</p>
      )}
      <details open={bad || props.contacts.length === 0}>
        <summary>Add a contact</summary>
        <form method="post" action={`${props.path}/contacts`} class="stack" novalidate>
          <CsrfField token={props.csrf} />
          <TextField id="name" label="Name" value={f.name} maxlength={80} autocomplete="off" error={errFor(e, 'name')} />
          <TextField id="job" label="Job title" optional value={f.job} maxlength={80} autocomplete="off" error={errFor(e, 'job')} />
          <TextField id="email" label="Work email" type="email" value={f.email} maxlength={254} autocomplete="off" error={errFor(e, 'email')} />
          <SelectField id="emailConsent" label="Agreed to emails?" options={pick(CONSENTS)} value={f.emailConsent} placeholder="No" error={errFor(e, 'emailConsent')} />
          <TextField id="phone" label="Phone" optional type="tel" value={f.phone} maxlength={30} autocomplete="off" hint="With the country code, like +91 98765 43210." error={errFor(e, 'phone')} />
          <SelectField id="phoneConsent" label="Agreed to calls?" options={pick(CONSENTS)} value={f.phoneConsent} placeholder="No" error={errFor(e, 'phoneConsent')} />
          <SelectField id="source" label="Where it came from" options={pick(SOURCES)} value={f.source} error={errFor(e, 'source')} />
          <SelectField id="reason" label="Why we need to hold it" options={pick(HOLD_REASONS)} value={f.reason} error={errFor(e, 'reason')} />
          <div>
            <Button kind="secondary">Add contact</Button>
          </div>
        </form>
      </details>
      <p class="small">
        We email only people who agreed. Stored encrypted. Deleted after {KEEP.noConsentDays} days if they haven’t agreed to hear from us, {KEEP.quietDays} days with nothing new on the lead, or {KEEP.closedDays} days after it’s won or lost.
      </p>
    </Card>
  );
}

/** Who approves a discount (N03). The service and the database hold the same rule. */
const Approvers = () => (
  <div class="tbl-wrap">
    <table class="tbl">
      <caption class="small">Discount approvals</caption>
      <thead>
        <tr>
          <th scope="col">Discount</th>
          <th scope="col">Who approves</th>
        </tr>
      </thead>
      <tbody>
        {APPROVERS.map(([d, w]) => (
          <tr>
            <td>{d}</td>
            <td>{w}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);
const APPROVERS: [string, string][] = [
  ['0–10%', 'You'],
  ['11–20%', 'A sales manager'],
  ['21–30%', 'A sales manager and an admin'],
  ['Over 30%', 'Not allowed'],
];

function OfferCard(props: { offers: DeskProposal[]; contacts: ContactView[]; mine: boolean; closed: boolean; path: string; forms: LeadForms; errors: FieldError[]; csrf: string }) {
  const { errors: e } = props;
  const f = props.forms.offer ?? NO_OFFER;
  const open = props.offers.some((x) => !x.ended && ['waiting', 'ready', 'sent'].includes(x.p.status));
  const able = props.contacts.filter((k) => k.email && k.emailConsent);
  return (
    <Card class="stack" label="Proposals">
      <h2 class="h2">Proposals</h2>
      {props.offers.length ? (
        <ul class="stack stack-sm">
          {props.offers.map((x) => (
            <li class="row row-between">
              <span>
                <a href={`/sales/proposals/${x.p.ref}`}>{x.p.ref}</a>
                <br />
                <span class="small">
                  {planLine(x.p)}, {formatUsd(x.p.priceCents)}
                  {x.p.discount ? `, ${x.p.discount}% off` : ''}
                </span>
              </span>
              <StatusChip x={x} />
            </li>
          ))}
        </ul>
      ) : null}
      {!props.mine || open || props.closed ? (
        props.offers.length ? null : <p class="p">None yet.</p>
      ) : able.length === 0 ? (
        <p class="p">To make one, add a contact who agreed to emails.</p>
      ) : (
        <form method="post" action={`${props.path}/proposals`} class="stack" novalidate>
          <CsrfField token={props.csrf} />
          <SelectField id="contact" label="Send it to" options={able.map((k): [string, string] => [k.id, k.name])} value={f.contact || (able.length === 1 ? able[0]!.id : '')} error={errFor(e, 'contact')} />
          <SelectField
            id="plan" label="Plan" value={f.plan} error={errFor(e, 'plan')}
            options={Object.entries(SALES_PLANS).map(([k, p]): [string, string] => [k, `${p.name}, ${formatUsd(p.monthCents)} a month, ${p.products ? `up to ${p.products} products` : 'any number of products'}`])}
          />
          <SelectField id="cycle" label="Billing" options={pick(CYCLES)} value={f.cycle} error={errFor(e, 'cycle')} />
          <TextField id="products" label="Products covered" value={f.products} inputmode="numeric" maxlength={4} error={errFor(e, 'products')} />
          <TextField
            id="discount" label="Discount, %" optional value={f.discount} inputmode="numeric" maxlength={3} error={errFor(e, 'discount')}
            hint="Up to 10% on your own; more needs approval."
          />
          <Approvers />
          <div>
            <Button>Make the proposal</Button>
          </div>
        </form>
      )}
    </Card>
  );
}

export function LeadPage(props: {
  lead: LeadRow; mine: boolean; manager: boolean; facts: PublicFacts[]; activity: AuditRow[]; offers: DeskProposal[]; team: Person[]; contacts: ContactView[]; notes: NoteView[]; names: Names; today: string;
  site: string; forms: LeadForms; errors: FieldError[]; done?: string; csrf: string;
}) {
  const { lead: l, forms, errors: e, names } = props;
  const path = `/sales/leads/${l.ref}`;
  const closed = l.stage === 'won' || l.stage === 'lost';
  const plan = forms.plan ?? { value: l.valueCents ? String(l.valueCents / 100) : '', next: l.next ?? '', nextOn: l.nextOn ?? '' };
  return (
    <>
      <Back here={l.ref} />
      <div class="desk-head">
        <div>
          <h1 class="h1">{l.company}</h1>
          <p class="sub">
            {l.domain} · {who(names, l.ownerId)}’s lead
          </p>
        </div>
        <Chip tone={STAGE_TONE[l.stage]}>{l.stage === 'lost' ? `Lost: ${lostLabel(l.lostReason)}` : STAGE_NAME[l.stage]}</Chip>
      </div>
      <Done text={props.done} />
      <ErrorSummary errors={e} />
      <div class="desk-grid">
        <div class="stack stack-lg">
          <WhyNow facts={props.facts} domain={l.domain} site={props.site} />
          {props.mine ? (
            <Contacts contacts={props.contacts} path={path} forms={forms} errors={e} csrf={props.csrf} />
          ) : (
            <Card>
              <p class="p">Only {who(names, l.ownerId)} and sales managers see this lead’s contacts and notes, or change it.</p>
            </Card>
          )}
          {props.mine ? (
            <Card class="stack" label="Notes">
              <h2 class="h2">Notes</h2>
              <form method="post" action={`${path}/notes`} class="stack" novalidate>
                <CsrfField token={props.csrf} />
                <TextArea id="note" label="Add a note" value={forms.note} rows={3} hint="The trust lead reads these. Never promise anything about reviews, ratings or badges." error={errFor(e, 'note')} />
                <div>
                  <Button kind="secondary">Save note</Button>
                </div>
              </form>
              {props.notes.length ? (
                <ul class="history">
                  {props.notes.map((n) => (
                    <li>
                      <p class="small">
                        <strong>{who(names, n.authorId)}</strong> · {formatMoment(n.at)}
                      </p>
                      <p class="p pre">{n.body}</p>
                    </li>
                  ))}
                </ul>
              ) : null}
            </Card>
          ) : null}
          <Card class="stack" label="Activity">
            <h2 class="h2">Activity</h2>
            <ol class="history">
              {props.activity.map((a) => (
                <li>
                  <strong>{a.actorKind === 'user' ? 'The business' : who(names, a.actorId)}</strong> {said(a)}
                  <br />
                  <span class="small">{formatMoment(a.at)}</span>
                </li>
              ))}
            </ol>
          </Card>
        </div>
        <div class="stack stack-lg">
          {props.mine ? (
            <Card class="stack" label="Next step">
              <h2 class="h2">Next step</h2>
              {l.next ? (
                <p class="p">
                  <NextStep lead={l} today={props.today} />
                </p>
              ) : null}
              <form method="post" action={`${path}/plan`} class="stack" novalidate>
                <CsrfField token={props.csrf} />
                <TextField id="next" label="What happens next" value={plan.next} maxlength={120} error={errFor(e, 'next')} />
                <TextField id="nextOn" label="On" type="date" value={plan.nextOn} error={errFor(e, 'nextOn')} />
                <TextField id="value" label="Value a month, in US dollars" value={plan.value} inputmode="numeric" maxlength={12} error={errFor(e, 'value')} />
                <div>
                  <Button kind="secondary">Save next step</Button>
                </div>
              </form>
            </Card>
          ) : (
            <Card label="Next step">
              <h2 class="h2">Next step</h2>
              <p class="p">
                <NextStep lead={l} today={props.today} />
              </p>
              <p class="small">{l.valueCents ? `${formatUsd(l.valueCents)} a month` : 'No value set'}</p>
            </Card>
          )}
          {props.mine ? (
            <Card class="stack" label="Stage">
              <h2 class="h2">Stage</h2>
              <form method="post" action={`${path}/stage`} class="stack" novalidate>
                <CsrfField token={props.csrf} />
                <SelectField id="stage" label="Move to" options={pick(STAGES)} value={forms.stage ?? l.stage} error={errFor(e, 'stage')} />
                <SelectField id="lost" label="Why, if it’s lost" options={pick(LOST_REASONS)} value={l.lostReason ?? ''} error={errFor(e, 'lost')} />
                <p class="small">Marking it lost withdraws any open proposal.</p>
                <div>
                  <Button kind="secondary">Change stage</Button>
                </div>
              </form>
            </Card>
          ) : null}
          <OfferCard offers={props.offers} contacts={props.contacts} mine={props.mine} closed={closed} path={path} forms={forms} errors={e} csrf={props.csrf} />
          <Alert tone="warn">
            Don’t discuss any review’s content, approval or removal. Send those questions to <a href={`${props.site}/support/new`}>NaiView support</a>, under Reviews and replies. The trust lead reads every sales note.
          </Alert>
          {props.manager ? (
            <Card class="stack" label="Owner">
              <h2 class="h2">Owner</h2>
              <form method="post" action={`${path}/owner`} class="stack" novalidate>
                <CsrfField token={props.csrf} />
                <SelectField id="owner" label="Hand it to" options={props.team.map((t): [string, string] => [t.id, t.name])} value={l.ownerId} error={errFor(e, 'owner')} />
                <div>
                  <Button kind="secondary">Hand over</Button>
                </div>
              </form>
            </Card>
          ) : null}
        </div>
      </div>
    </>
  );
}

export function ProposalsPage(props: { items: DeskProposal[]; names: Names; yours: (p: DeskProposal['p']) => boolean }) {
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Proposals</h1>
          <p class="sub">The latest 100. Make one from a lead.</p>
        </div>
      </div>
      {props.items.length === 0 ? (
        <Card>
          <p class="p">No proposals yet.</p>
        </Card>
      ) : (
        <div class="tbl-wrap desk-table">
          <table class="tbl tbl-cards">
            <thead>
              <tr>
                <th scope="col">Proposal</th>
                <th scope="col">Offer</th>
                <th scope="col">Status</th>
                <th scope="col">Seller</th>
              </tr>
            </thead>
            <tbody>
              {props.items.map((x) => (
                <tr>
                  <td data-label="Proposal">
                    <span>
                      <a href={`/sales/proposals/${x.p.ref}`} class="strong">
                        {x.p.ref}
                      </a>
                      <br />
                      <span class="small">{x.lead.company}</span>
                    </span>
                  </td>
                  <td data-label="Offer">
                    {planLine(x.p)}, {formatUsd(x.p.priceCents)}
                    {x.p.discount ? `, ${x.p.discount}% off` : ''}
                  </td>
                  <td data-label="Status">
                    <span class="row row-sm">
                      <StatusChip x={x} />
                      {props.yours(x.p) ? <Chip tone="warn">You can approve</Chip> : null}
                    </span>
                  </td>
                  <td data-label="Seller">{who(props.names, x.p.askedBy)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

export function ProposalDeskPage(props: {
  x: DeskProposal; names: Names; to?: ContactView; mine: boolean; selling: boolean; approve: 'manager' | 'admin' | null; asked: boolean; problem?: string; done?: string; csrf: string;
}) {
  const { x, names } = props;
  const { p, lead } = x;
  const path = `/sales/proposals/${p.ref}`;
  const per = p.cycle === 'yearly' ? 'a year' : 'a month';
  const needs = approversFor(p.discount);
  const status = x.ended ? 'expired' : p.status;
  const live = status === 'waiting' || status === 'ready' || status === 'sent';
  return (
    <>
      <p class="small">
        {props.selling ? <a href="/sales/proposals">All proposals</a> : <a href="/approvals">All approvals</a>} › {p.ref}
      </p>
      <div class="desk-head">
        <div>
          <h1 class="h1">Proposal for {lead.company}</h1>
          <p class="sub">
            {p.ref} · asked by {who(names, p.askedBy)}, {formatMoment(p.askedAt)}
          </p>
        </div>
        <StatusChip x={x} />
      </div>
      <Done text={props.done} />
      {props.problem ? (
        <Alert tone="bad" role="alert">
          {props.problem}
        </Alert>
      ) : null}
      <Card class="stack" label="The offer">
        <h2 class="h2">The offer</h2>
        <KeyValue
          rows={[
            ['Plan', SALES_PLANS[p.plan].name],
            ['Billing', labelIn(CYCLES, p.cycle)],
            ['Covers', plural(p.products, 'product')],
            ['List price', `${formatUsd(p.listCents)} ${per}`],
            ['Discount', p.discount ? `${p.discount}%` : 'None'],
            ['You pay', <strong>{`${formatUsd(p.priceCents)} ${per}`}</strong>],
            ...(props.to ? ([['Goes to', `${props.to.name}, ${props.to.email ?? 'no email'}`]] as [string, string][]) : []),
            ...(p.sentAt && p.expiresAt ? ([['Sent', formatMoment(p.sentAt)], ['Valid until', formatMoment(p.expiresAt)]] as [string, string][]) : []),
            ...(p.answeredAt ? ([['Answered', formatMoment(p.answeredAt)]] as [string, string][]) : []),
            ...(p.declineReason ? ([['Why they declined', labelIn(DECLINE_REASONS, p.declineReason)]] as [string, string][]) : []),
          ]}
        />
        <p class="small">
          {NEVER_BUYS} {SAME_FOR_ALL}
        </p>
        {props.selling ? (
          <p class="small">
            <a href={`/sales/leads/${lead.ref}`}>Open the lead</a>
          </p>
        ) : null}
      </Card>
      {needs === 'none' ? null : (
        <Card class="stack" label="Approvals">
          <h2 class="h2">Approvals</h2>
          <ul class="checklist">
            <li>
              <Icon name={p.managerBy ? 'check' : 'clock'} /> Sales manager: {p.managerBy ? who(names, p.managerBy) : 'not yet'}
            </li>
            {needs === 'manager_admin' ? (
              <li>
                <Icon name={p.adminBy ? 'check' : 'clock'} /> Admin: {p.adminBy ? who(names, p.adminBy) : 'not yet'}
              </li>
            ) : null}
          </ul>
          {p.refusedBy ? <p class="p">{who(names, p.refusedBy)} refused it.</p> : null}
          {props.approve ? (
            <form method="post" action={`${path}/approve`} class="row row-sm">
              <CsrfField token={props.csrf} />
              <Button>Approve {p.discount}% off</Button>
              <Button kind="secondary" formaction={`${path}/refuse`}>
                Refuse the discount
              </Button>
            </form>
          ) : p.status === 'waiting' ? (
            <p class="small">{props.asked ? 'You asked for this, so someone else approves it.' : 'It waits for someone else. Nobody approves their own discount, or gives both approvals.'}</p>
          ) : null}
        </Card>
      )}
      {props.mine && live ? (
        <Card class="stack" label="What’s next">
          <h2 class="h2">{status === 'ready' ? 'Send it' : 'Take it back'}</h2>
          {status === 'ready' ? <p class="p">We email the offer with a private link. The business has {SALES.proposalDays} days to answer.</p> : null}
          <form method="post" action={`${path}/${status === 'ready' ? 'send' : 'withdraw'}`} class="row row-sm">
            <CsrfField token={props.csrf} />
            {status === 'ready' ? <Button icon="mail">Send the proposal</Button> : null}
            <Button kind="secondary" formaction={`${path}/withdraw`}>
              Withdraw
            </Button>
          </form>
        </Card>
      ) : null}
      {status === 'accepted' ? <Alert tone="ok">Get in touch to set up payment, then mark the lead won.</Alert> : null}
    </>
  );
}

export function DoNotContactPage(props: { total: number; address: string; errors: FieldError[]; done?: string; csrf: string }) {
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Do not contact</h1>
          <p class="sub">{plural(props.total, 'address', 'addresses')} we never write to or call.</p>
        </div>
      </div>
      <Done text={props.done} />
      <ErrorSummary errors={props.errors} />
      <Card class="stack">
        <form method="post" action="/sales/do-not-contact" class="stack" novalidate>
          <CsrfField token={props.csrf} />
          <TextField id="address" label="Email or phone" value={props.address} maxlength={254} autocomplete="off" hint="A phone number starts with + and the country code." error={errFor(props.errors, 'address')} />
          <div class="row row-sm">
            <Button name="add" value="no" kind="secondary">
              Check
            </Button>
            <Button name="add" value="yes">Add to the list</Button>
          </div>
        </form>
        <p class="small">We keep only a coded form, so nobody can read the list. Every contact you add or import is checked against it. An address never comes off: the person asked us to stop.</p>
      </Card>
    </>
  );
}

export function DealNotesPage(props: { notes: DealNote[]; names: Names; page: number; more: boolean }) {
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Sales notes</h1>
          <p class="sub">Every note sales wrote, newest first. Check that nobody promised a business anything about its reviews.</p>
        </div>
      </div>
      <Card>
        {props.notes.length ? (
          <ul class="history">
            {props.notes.map((n) => (
              <li>
                <p class="small">
                  <strong>{n.company}</strong> ({n.ref}) · {who(props.names, n.authorId)} · {formatMoment(n.at)}
                </p>
                <p class="p pre">{n.body}</p>
              </li>
            ))}
          </ul>
        ) : (
          <p class="p">No notes yet.</p>
        )}
      </Card>
      {props.page || props.more ? (
        <nav class="pager" aria-label="Pages">
          {props.page ? (
            <LinkButton href={`/sales/notes?page=${props.page - 1}`} kind="secondary" size="sm">
              Newer notes
            </LinkButton>
          ) : null}
          {props.more ? (
            <LinkButton href={`/sales/notes?page=${props.page + 1}`} kind="secondary" size="sm">
              Older notes
            </LinkButton>
          ) : null}
        </nav>
      ) : null}
    </>
  );
}
