/** Requests to a business (B04): the buyer's form and list, and the business's inbox. */
import type { FieldError } from '../../platform/forms';
import { formatDate, plural } from '../../platform/text';
import { Alert, Button, Card, Checkbox, Chip, Crumbs, CsrfField, ErrorSummary, errFor, LinkButton, RadioList, SelectField, Stat, TextArea, TextField } from '../../views/ui';
import type { ListingRow } from '../catalog';
import { LEAD, LEAD_KIND_LABEL, LEAD_KIND_NOTE, LEAD_MOVES, LEAD_STATUS_LABEL, type LeadDetails } from './domain';
import { LEAD_KINDS, type LeadKind, type LeadStatus } from './tables';

const TONE: Record<LeadStatus, 'neutral' | 'teal' | 'ok' | 'warn' | 'bad' | 'blue'> = {
  new: 'blue',
  contacted: 'teal',
  qualified: 'teal',
  won: 'ok',
  lost: 'neutral',
  withdrawn: 'neutral',
};

const StatusChip = (props: { status: LeadStatus }) => <Chip tone={TONE[props.status]}>{LEAD_STATUS_LABEL[props.status]}</Chip>;

/** What the buyer sees: whether the business has got back to them, never its sales labels. */
const BUYER_STATUS: Record<LeadStatus, string> = { new: 'Sent', contacted: 'Replied', qualified: 'Replied', won: 'Replied', lost: 'Closed', withdrawn: 'Withdrawn' };

export function RequestPage(props: {
  listing: ListingRow;
  you: { name: string; email: string };
  form: { kind: string; company: string; phone: string; message: string; consent: boolean };
  errors: FieldError[];
  csrf: string;
}) {
  const l = props.listing;
  const f = props.form;
  return (
    <div class="wrap wrap-narrow stack stack-lg">
      <Crumbs items={[{ name: 'Home', href: '/' }, { name: l.name, href: `/products/${l.slug}/reviews` }, { name: 'Ask for a demo' }]} />
      <div class="stack stack-xs">
        <h1 class="h1">Ask {l.companyName} for a demo</h1>
        <p class="sub">Your details go only to {l.companyName}, only for this request.</p>
      </div>
      <ErrorSummary errors={props.errors} />
      <form method="post" class="stack stack-md" novalidate>
        <CsrfField token={props.csrf} />
        <RadioList
          id="kind"
          legend="What would you like?"
          options={LEAD_KINDS.map((k) => [k, `${LEAD_KIND_LABEL[k]}: ${LEAD_KIND_NOTE[k]}`])}
          value={f.kind}
          error={errFor(props.errors, 'kind')}
        />
        <Card class="stack stack-xs">
          <h2 class="h3">They get</h2>
          <p class="p">
            {props.you.name}, {props.you.email}
          </p>
          <p class="small">From your account. They reply to this email.</p>
        </Card>
        <TextField id="company" label="Company" value={f.company} optional maxlength={LEAD.companyMax} autocomplete="organization" error={errFor(props.errors, 'company')} />
        <TextField id="phone" label="Phone" type="tel" value={f.phone} optional autocomplete="tel" inputmode="tel" hint="Only if you want a call." error={errFor(props.errors, 'phone')} />
        <TextArea id="message" label="What do you want to see?" value={f.message} optional rows={4} maxlength={LEAD.messageMax} hint="Helps them prepare." error={errFor(props.errors, 'message')} />
        <Checkbox
          id="consent"
          checked={f.consent}
          label={`Share my details with ${l.companyName} for this request`}
          hint="They may contact you about this request only. Withdraw it any time from your account, and they lose your details."
          error={errFor(props.errors, 'consent')}
        />
        <div>
          <Button>Send request</Button>
        </div>
        <p class="small">There are no time slots here yet: {l.companyName} replies by email to set a time. Asking is free, and it never changes ratings or rank.</p>
      </form>
    </div>
  );
}

/** Why a request can't be sent from here. */
export function NoRequestPage(props: { listing: ListingRow; why: 'unclaimed' | 'paused' | 'own'; sentOn?: Date }) {
  const l = props.listing;
  const text = {
    unclaimed: `${l.companyName} hasn’t claimed this page, so nobody would get your request.`,
    paused: `${l.companyName} isn’t taking requests on NaiView right now.`,
    own: 'This is your business’s page. Requests come from buyers.',
  }[props.why];
  return (
    <div class="wrap wrap-narrow stack stack-lg">
      <Crumbs items={[{ name: 'Home', href: '/' }, { name: l.name, href: `/products/${l.slug}/reviews` }, { name: 'Ask for a demo' }]} />
      <h1 class="h1">You can’t ask {l.companyName} here</h1>
      <Card class="stack stack-sm">
        <p class="p">{text}</p>
        <div>
          <LinkButton href={`/products/${l.slug}/reviews`} kind="secondary">
            Back to {l.name}
          </LinkButton>
        </div>
      </Card>
    </div>
  );
}

export function AlreadyAskedPage(props: { listing: ListingRow; sentOn: Date }) {
  const l = props.listing;
  return (
    <div class="wrap wrap-narrow stack stack-lg">
      <Crumbs items={[{ name: 'Home', href: '/' }, { name: l.name, href: `/products/${l.slug}/reviews` }, { name: 'Ask for a demo' }]} />
      <h1 class="h1">You already asked {l.companyName}</h1>
      <Card class="stack stack-sm">
        <p class="p">
          You sent them a request on {formatDate(props.sentOn)}. You can ask again {LEAD.againDays} days after that, or withdraw it now.
        </p>
        <div>
          <LinkButton href="/account/requests">See my requests</LinkButton>
        </div>
      </Card>
    </div>
  );
}

export function MyRequestsPage(props: {
  items: { ref: string; publicId: string; kind: LeadKind; status: LeadStatus; createdAt: Date; product: string; slug: string; business: string }[];
  flash?: string;
  csrf: string;
}) {
  return (
    <div class="wrap wrap-narrow stack stack-lg">
      {props.flash ? (
        <Alert tone="ok" role="status">
          {props.flash}
        </Alert>
      ) : null}
      <div class="stack stack-xs">
        <h1 class="h1">My requests</h1>
        <p class="sub">Demos and pricing calls you asked businesses for. Withdraw one and the business loses your details.</p>
      </div>
      {props.items.length === 0 ? (
        <Card>
          <p class="p">No requests yet. Ask for a demo from any claimed product’s page.</p>
        </Card>
      ) : (
        <div class="tbl-wrap">
          <table class="tbl tbl-cards">
            <thead>
              <tr>
                <th>Product</th>
                <th>Asked for</th>
                <th>Status</th>
                <th>Sent</th>
                <th>
                  <span class="visually-hidden">Withdraw</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {props.items.map((r) => (
                <tr>
                  <td>
                    <a href={`/products/${r.slug}/reviews`}>{r.product}</a>
                    <div class="small">
                      {r.business} · {r.ref}
                    </div>
                  </td>
                  <td>{LEAD_KIND_LABEL[r.kind]}</td>
                  <td>
                    <Chip tone={r.status === 'new' ? 'blue' : r.status === 'withdrawn' ? 'neutral' : 'teal'}>{BUYER_STATUS[r.status]}</Chip>
                  </td>
                  <td>{formatDate(r.createdAt)}</td>
                  <td>
                    {r.status === 'withdrawn' ? (
                      <span class="small">Details deleted</span>
                    ) : (
                      <form method="post" action={`/account/requests/${r.publicId}/withdraw`}>
                        <CsrfField token={props.csrf} />
                        <Button kind="secondary" size="sm">
                          Withdraw<span class="visually-hidden"> the request to {r.business}</span>
                        </Button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

const base = (l: ListingRow) => `/business/listings/${l.slug}`;

export function LeadsPage(props: {
  listing: ListingRow;
  access: 'all' | 'count';
  counts: { all: number; fresh: number };
  items: { ref: string; publicId: string; kind: LeadKind; status: LeadStatus; createdAt: Date; details: LeadDetails | null }[];
  paused: boolean;
  csrf: string;
  flash?: string;
}) {
  const l = props.listing;
  return (
    <div class="wrap stack stack-lg">
      <Crumbs items={[{ name: 'Your listings', href: '/business' }, { name: l.name, href: base(l) }, { name: 'Requests' }]} />
      {props.flash ? (
        <Alert tone="ok" role="status">
          {props.flash}
        </Alert>
      ) : null}
      <div class="stack stack-xs">
        <h1 class="h1">Requests for {l.name}</h1>
        <p class="sub">Buyers who asked for a demo or a pricing call from your page. Free while NaiView starts.</p>
      </div>
      <div class="desk-stats">
        <Stat label="Requests" value={props.counts.all} note="All time" />
        <Stat label="New" value={props.counts.fresh} note={props.counts.fresh ? 'Not answered yet' : 'All answered'} />
        <Stat label="Taking requests" value={props.paused ? 'Off' : 'On'} note={props.paused ? 'The button is hidden on your page' : 'Buyers see Ask for a demo'} />
      </div>
      {props.access === 'count' ? (
        <Alert tone="info">Only owners and admins see who asked. Ask one of them to add you as an admin.</Alert>
      ) : (
        <>
          <form method="post" action={`${base(l)}/leads/pause`} class="row">
            <CsrfField token={props.csrf} />
            <input type="hidden" name="paused" value={props.paused ? 'no' : 'yes'} />
            <Button kind="secondary">{props.paused ? 'Take requests again' : 'Stop taking requests'}</Button>
          </form>
          {props.items.length === 0 ? (
            <Card>
              <p class="p">No requests yet. They show here, and we email your owners and admins, as soon as a buyer asks.</p>
            </Card>
          ) : (
            <div class="tbl-wrap">
              <table class="tbl tbl-cards">
                <thead>
                  <tr>
                    <th>Who</th>
                    <th>Wants</th>
                    <th>Status</th>
                    <th>Received</th>
                  </tr>
                </thead>
                <tbody>
                  {props.items.map((r) => (
                    <tr>
                      <td>
                        <a href={`${base(l)}/leads/${r.publicId}`}>{r.details ? r.details.name : 'Withdrawn by the buyer'}</a>
                        <div class="small">
                          {r.details?.company ? `${r.details.company} · ` : ''}
                          {r.ref}
                        </div>
                      </td>
                      <td>{LEAD_KIND_LABEL[r.kind]}</td>
                      <td>
                        <StatusChip status={r.status} />
                      </td>
                      <td>{formatDate(r.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      <p class="small">
        {plural(props.counts.all, 'request')} so far. Use a buyer’s details only for their request. A withdrawn request, or one over a year old, keeps its status but
        loses the details.
      </p>
    </div>
  );
}

export function LeadPage(props: {
  listing: ListingRow;
  lead: { ref: string; publicId: string; kind: LeadKind; status: LeadStatus; createdAt: Date; updatedAt: Date; details: LeadDetails | null };
  csrf: string;
  flash?: string;
}) {
  const l = props.listing;
  const r = props.lead;
  const d = r.details;
  return (
    <div class="wrap wrap-narrow stack stack-lg">
      <Crumbs items={[{ name: 'Your listings', href: '/business' }, { name: l.name, href: base(l) }, { name: 'Requests', href: `${base(l)}/leads` }, { name: r.ref }]} />
      {props.flash ? (
        <Alert tone="ok" role="status">
          {props.flash}
        </Alert>
      ) : null}
      <div class="row row-between">
        <h1 class="h1">{d ? d.name : 'A withdrawn request'}</h1>
        <StatusChip status={r.status} />
      </div>
      <p class="sub">
        {LEAD_KIND_LABEL[r.kind]} of {l.name}, asked on {formatDate(r.createdAt)} · {r.ref}
      </p>
      {d ? (
        <>
          <Card class="stack stack-sm">
            <dl class="stack stack-sm">
              <div class="stack stack-xs">
                <dt class="small">Email</dt>
                <dd>
                  <a href={`mailto:${d.email}`}>{d.email}</a>
                </dd>
              </div>
              <div class="stack stack-xs">
                <dt class="small">Company</dt>
                <dd>{d.company || 'Not given'}</dd>
              </div>
              <div class="stack stack-xs">
                <dt class="small">Phone</dt>
                <dd>{d.phone ? <a href={`tel:${d.phone.replace(/[^0-9+]/g, '')}`}>{d.phone}</a> : 'Not given'}</dd>
              </div>
              <div class="stack stack-xs">
                <dt class="small">What they want to see</dt>
                <dd>{d.message || 'Nothing written'}</dd>
              </div>
            </dl>
          </Card>
          <form method="post" action={`${base(l)}/leads/${r.publicId}/status`} class="stack stack-sm">
            <CsrfField token={props.csrf} />
            <SelectField id="status" label="Status" options={LEAD_MOVES.map((s) => [s, LEAD_STATUS_LABEL[s]])} value={r.status} hint="Your team sees it. The buyer sees only Sent, Replied or Closed." />
            <div>
              <Button kind="secondary">Save status</Button>
            </div>
          </form>
        </>
      ) : (
        <Card>
          <p class="p">The buyer withdrew this request, or it is over a year old, so their details are deleted.</p>
        </Card>
      )}
      <p class="small">Their details are for this request only: don’t add them to mailing lists.</p>
    </div>
  );
}
