/** Demos at a set time: picking one, booking it, its page for each side, and what a business and its hosts set up. */
import type { Child } from 'hono/jsx';
import type { FieldError } from '../../platform/forms';
import { plural, publicDate } from '../../platform/text';
import { currentZone, localDay, ZONES, zoneLabel } from '../../platform/zone';
import { Alert, Button, Card, Checkbox, Chip, Crumbs, CsrfField, ErrorSummary, errFor, KeyValue, LinkButton, RadioList, SelectField, TextArea, TextField } from '../../views/ui';
import type { ListingRow } from '../catalog';
import { answersEnd, type HoursForm, OUTCOME_LABEL, RESULT_LABEL, slotKey, WEEKDAYS, type WeekForm } from './demo-rules';
import { type DayDemo, type DemoView, type Meeting, MEETING_TABS, type MeetingTab, type Side } from './demos';
import { DEMO, type LeadForm } from './domain';
import { BuyerCard, LeadFields } from './lead-views';
import type { CapForm, LeadHoursForm } from './lead-rules';
import { DEMO_OUTCOMES } from './tables';

const CLOCKS = new Map<string, Intl.DateTimeFormat>();
const styled = (style: string, o: Intl.DateTimeFormatOptions) => (d: Date): string => {
  const zone = currentZone();
  const key = `${style} ${zone}`;
  let f = CLOCKS.get(key);
  if (!f) CLOCKS.set(key, (f = new Intl.DateTimeFormat('en-GB', { ...o, timeZone: zone })));
  return f.format(d).replace(',', '');
};
/** "9:30 am" and "Tue 23 Dec", in the reader's zone. */
const clockText = styled('clock', { hour: 'numeric', minute: '2-digit', hour12: true });
const dayText = styled('day', { weekday: 'short', day: 'numeric', month: 'short' });
const whenText = (d: Date): string => `${dayText(d)}, ${clockText(d)}`;
/** The day only where it differs: a call can cross midnight. */
const spanText = (a: Date, b: Date): string => `${whenText(a)} to ${dayText(a) === dayText(b) ? clockText(b) : whenText(b)}`;
const minutesOf = (a: Date, b: Date): number => (b.getTime() - a.getTime()) / 60_000;

const zoneOptions = (zone: string): [string, string][] => (ZONES.some(([z]) => z === zone) ? ZONES : [[zone, zoneLabel(zone)], ...ZONES]);

export interface ZoneShown {
  zone: string;
  /** From the visitor's country, not their browser: the page looks again once the browser has said. */
  guessed: boolean;
  /** Chosen on this page, so its links carry it. */
  picked: boolean;
}
const carry = (z: ZoneShown): string => (z.picked ? `&tz=${encodeURIComponent(z.zone)}` : '');

/** Free times by day, a few days to a page. Every time is a plain link. */
function TimeList(props: { times: Date[]; page: number; zone: ZoneShown; path: string }) {
  const days = new Map<string, Date[]>();
  for (const t of props.times) {
    const day = localDay(t, props.zone.zone);
    days.set(day, [...(days.get(day) ?? []), t]);
  }
  const pages = Math.ceil(days.size / DAYS_SHOWN);
  const page = Math.min(Math.max(1, props.page), Math.max(1, pages));
  const shown = [...days.values()].slice((page - 1) * DAYS_SHOWN, page * DAYS_SHOWN);
  const more = carry(props.zone);
  return (
    <div class="stack stack-md" data-tz-auto={props.zone.guessed ? '' : undefined}>
      <form method="get" class="row">
        <SelectField id="tz" label="Time zone" options={zoneOptions(props.zone.zone)} value={props.zone.zone} autosubmit />
        <button type="submit" class="btn btn-secondary btn-sm" data-js-hide>
          Show in this zone
        </button>
      </form>
      {shown.map((times) => (
        <section class="stack stack-sm" aria-label={dayText(times[0]!)}>
          <h2 class="h3">{dayText(times[0]!)}</h2>
          <div class="chips">
            {times.map((t) => (
              <LinkButton href={`${props.path}?at=${slotKey(t)}${more}`} kind="secondary" size="sm" rel="nofollow">
                {clockText(t)}
                <span class="visually-hidden"> on {dayText(t)}</span>
              </LinkButton>
            ))}
          </div>
        </section>
      ))}
      {pages > 1 ? (
        <nav class="row" aria-label="More days">
          {page > 1 ? (
            <LinkButton href={`${props.path}?page=${page - 1}${more}`} kind="ghost" size="sm">
              Earlier days
            </LinkButton>
          ) : null}
          {page < pages ? (
            <LinkButton href={`${props.path}?page=${page + 1}${more}`} kind="ghost" size="sm">
              Later days
            </LinkButton>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}
const DAYS_SHOWN = 5;

const demoCrumbs = (l: ListingRow) => <Crumbs items={[{ name: 'Home', href: '/' }, { name: l.name, href: `/products/${l.slug}/reviews` }, { name: 'Book a demo' }]} />;

function DemoFacts(props: { listing: ListingRow; minutes: number }) {
  return (
    <Card>
      <KeyValue
        rows={[
          ['Product', props.listing.name],
          ['Host', props.listing.companyName],
          ['Length', plural(props.minutes, 'minute')],
          ['Where', 'Video call. The link opens on your booking an hour before.'],
          ['Cost', 'Free'],
        ]}
      />
    </Card>
  );
}

export function PickTimePage(props: { listing: ListingRow; minutes: number; times: Date[]; page: number; zone: ZoneShown; gone: boolean }) {
  const l = props.listing;
  const path = `/products/${l.slug}/demo`;
  return (
    <div class="wrap wrap-narrow stack stack-lg">
      {demoCrumbs(l)}
      {props.gone ? (
        <Alert tone="warn" role="status">
          That time is taken. Choose another.
        </Alert>
      ) : null}
      <div class="stack stack-xs">
        <h1 class="h1">Book a free demo</h1>
        <p class="sub">Pick a time that suits you. Your details go only to {l.companyName}, only for this meeting.</p>
      </div>
      <DemoFacts listing={l} minutes={props.minutes} />
      {props.times.length ? (
        <>
          <TimeList times={props.times} page={props.page} zone={props.zone} path={path} />
          <p class="small">If someone books your time first, we tell you and keep what you typed.</p>
        </>
      ) : (
        <Card>
          <p class="p">Every time in the next {DEMO.aheadDays} days is taken. Send a request instead, and they reply by email.</p>
        </Card>
      )}
      <div class="stack stack-xs">
        <p class="small">No time that suits you, or only want prices?</p>
        <div>
          <LinkButton href={`${path}?ask=1`} kind="secondary">
            Send a request instead
          </LinkButton>
        </div>
      </div>
    </div>
  );
}

export function BookDemoPage(props: {
  listing: ListingRow;
  minutes: number;
  at: Date | null;
  /** After a time was taken: others to choose from, so nothing typed is lost. */
  others: Date[];
  zone: ZoneShown;
  you: { name: string; email: string };
  form: LeadForm;
  errors: FieldError[];
  csrf: string;
}) {
  const l = props.listing;
  const path = `/products/${l.slug}/demo`;
  return (
    <div class="wrap wrap-narrow stack stack-lg">
      {demoCrumbs(l)}
      <div class="stack stack-xs">
        <h1 class="h1">Book a free demo</h1>
        {props.at ? (
          <p class="sub">
            {spanText(props.at, new Date(props.at.getTime() + props.minutes * 60_000))}, {zoneLabel(props.zone.zone)} time. <a href={`${path}${props.zone.picked ? `?tz=${encodeURIComponent(props.zone.zone)}` : ''}`}>Choose another time</a>
          </p>
        ) : null}
      </div>
      <ErrorSummary errors={props.errors} />
      <form method="post" action={path} class="stack stack-md" novalidate>
        <CsrfField token={props.csrf} />
        {props.zone.picked ? <input type="hidden" name="tz" value={props.zone.zone} /> : null}
        {props.at ? (
          <input type="hidden" name="at" value={slotKey(props.at)} />
        ) : (
          <SelectField id="at" label={`Another time (${zoneLabel(props.zone.zone)})`} options={props.others.map((t) => [slotKey(t), whenText(t)])} error={errFor(props.errors, 'at')} />
        )}
        <h2 class="h2">Your details</h2>
        <BuyerCard you={props.you} />
        <LeadFields listing={l} form={props.form} errors={props.errors} meeting />
        <div>
          <Button>Confirm booking</Button>
        </div>
        <p class="small">We email you both, and remind you a day and an hour before. You can move or cancel it until it starts. It never changes ratings or rank.</p>
      </form>
    </div>
  );
}

const home = (side: Side) => (side === 'buyer' ? '/account/demos' : '/business/demos');

const crumbsFor = (v: DemoView, last: string) => (
  <Crumbs
    items={[
      ...(v.side === 'buyer' ? [{ name: 'Account', href: '/account' }, { name: 'My requests', href: '/account/requests' }] : [{ name: 'Your listings', href: '/business' }, { name: 'My day', href: '/business/my-day' }]),
      ...(last === 'Demo' ? [] : [{ name: 'Demo', href: `${home(v.side)}/${v.publicId}` }]),
      { name: last },
    ]}
  />
);

const buyerName = (v: DemoView) => v.details?.name ?? 'the buyer';

function state(v: DemoView): { text: string; tone: 'ok' | 'neutral' | 'blue' } {
  if (v.status === 'cancelled') return { text: 'Cancelled', tone: 'neutral' };
  if (v.startsAt > v.now) return { text: 'Booked', tone: 'ok' };
  if (v.endsAt > v.now) return { text: 'On now', tone: 'blue' };
  return { text: RESULT_LABEL[v.result], tone: v.result === 'held' ? 'ok' : 'neutral' };
}

export function DemoPage(props: { v: DemoView; errors: FieldError[]; note: string; csrf: string; flash?: { tone: 'ok' | 'warn'; text: string } }) {
  const { v, csrf } = props;
  const l = v.listing;
  const here = `${home(v.side)}/${v.publicId}`;
  const s = state(v);
  const d = v.details;
  const buyer = v.side === 'buyer';
  return (
    <div class="wrap wrap-narrow stack stack-lg">
      {crumbsFor(v, 'Demo')}
      {props.flash ? (
        <Alert tone={props.flash.tone} role="status">
          {props.flash.text}
        </Alert>
      ) : null}
      <ErrorSummary errors={props.errors} />
      <div class="stack stack-xs">
        <div class="row row-between">
          <h1 class="h1">
            Demo of {l.name} with {buyer ? l.companyName : buyerName(v)}
          </h1>
          <Chip tone={s.tone}>{s.text}</Chip>
        </div>
        <p class="sub">
          {spanText(v.startsAt, v.endsAt)}, {zoneLabel(currentZone())} time
        </p>
      </div>

      {v.can.answer ? (
        <Card class="stack stack-sm">
          <h2 class="h2">
            Did your demo with {l.companyName} happen on {dayText(v.startsAt)} at {clockText(v.startsAt)}?
          </h2>
          <p class="small">
            {v.buyerSays ? `You said ${v.buyerSays}. ` : ''}
            {l.companyName} sees your answer. Without one by {whenText(answersEnd(v.endsAt))}, we go by what they say.
          </p>
          <form method="post" action={`${here}/happened`} class="row">
            <CsrfField token={csrf} />
            <Button name="happened" value="yes" kind={v.buyerSays === 'yes' ? undefined : 'secondary'}>
              Yes, it happened
            </Button>
            <Button name="happened" value="no" kind={v.buyerSays === 'no' ? undefined : 'secondary'}>
              No, it didn’t
            </Button>
          </form>
        </Card>
      ) : null}

      {v.can.mark ? (
        <Card class="stack stack-sm">
          <h2 class="h2">How did the demo with {d?.company || buyerName(v)} go?</h2>
          <form method="post" action={`${here}/outcome`} class="stack stack-sm">
            <CsrfField token={csrf} />
            <RadioList
              id="outcome"
              legend="What happened"
              hint={`Mark it within ${DEMO.markHours} hours. You can change it until ${whenText(answersEnd(v.endsAt))}. We ask the buyer too.`}
              options={DEMO_OUTCOMES.map((o) => [o, OUTCOME_LABEL[o]])}
              value={v.outcome ?? undefined}
              error={errFor(props.errors, 'outcome')}
            />
            <div>
              <Button>Save outcome</Button>
            </div>
          </form>
          {v.buyerSays ? (
            <p class="small">The buyer says it {v.buyerSays === 'yes' ? 'happened' : 'didn’t happen'}.</p>
          ) : v.outcome === 'held' || v.outcome === 'no_show' ? (
            <p class="small">
              Waiting for {buyerName(v)} to confirm. We ask them: “Did your demo with {l.companyName} happen on {dayText(v.startsAt)} at {clockText(v.startsAt)}?” With no answer by {whenText(answersEnd(v.endsAt))}, what you said stands.
            </p>
          ) : null}
        </Card>
      ) : null}

      <Card class="stack stack-sm">
        <KeyValue
          rows={[
            ['Length', plural(minutesOf(v.startsAt, v.endsAt), 'minute')],
            [buyer ? 'With' : 'Host', `${v.hostName}${buyer ? ` of ${l.companyName}` : ''}`],
            ...(d
              ? ([
                  ['Buyer', d.name],
                  ['Email', <a href={`mailto:${d.email}`}>{d.email}</a>],
                  ['Company', d.company || 'Not given'],
                  ['Company size', d.size ? `${d.size} people` : 'Not given'],
                  ...(d.language ? ([['Language', d.language]] as [string, Child][]) : []),
                  ['Phone', d.phone || 'Not given'],
                  ['Wants to see', d.message || 'Nothing written'],
                ] as [string, Child][])
              : []),
          ]}
        />
        {!buyer && !d ? <p class="p">The buyer took their request back, or it is over a year old, so their details are deleted.</p> : null}
        {v.can.change || v.can.join ? (
          <>
            <div class="row">
              {v.can.join ? (
                <LinkButton href={`${here}/join`} icon="external">
                  Join the call
                </LinkButton>
              ) : null}
              <LinkButton href={`${here}/calendar.ics`} kind="secondary" icon="calendar">
                Add to your calendar
              </LinkButton>
              {v.can.change ? (
                <LinkButton href={`${here}/move`} kind="secondary">
                  Reschedule
                </LinkButton>
              ) : null}
            </div>
            {v.can.join ? null : <p class="small">{buyer || v.isHost ? 'The Join button opens here 1 hour before.' : `Only ${v.hostName} and the buyer can join.`}</p>}
            {buyer && v.can.change ? <p class="small">We remind you by email 24 hours and 1 hour before. After the call, we ask you one question: did it happen?</p> : null}
          </>
        ) : null}
        {v.can.rebook ? (
          <div>
            <LinkButton href={`${here}/move`}>Book another time</LinkButton>
          </div>
        ) : null}
        {!buyer && d && v.leadId ? (
          <p class="small">
            <a href={`/business/listings/${l.slug}/leads/${v.leadId}`}>Open the request</a> for its status, follow-up and private note.
          </p>
        ) : null}
      </Card>

      {v.can.change ? (
        <Card class="stack stack-sm">
          <h2 class="h2">Cancel it</h2>
          <form method="post" action={`${here}/cancel`} class="stack stack-sm" novalidate>
            <CsrfField token={csrf} />
            <TextArea id="note" label={buyer ? `A note to ${l.companyName}` : 'A note to the buyer'} value={props.note} optional rows={2} maxlength={DEMO.noteMax} hint="It goes in the email that tells them, and we don’t keep it." error={errFor(props.errors, 'note')} />
            <div>
              <Button kind="secondary">Cancel meeting</Button>
            </div>
          </form>
        </Card>
      ) : null}
      {buyer ? (
        <p class="small">
          {l.companyName} has the details you shared for this demo. <a href="/account/requests">Withdraw the request</a>, and they lose them.
        </p>
      ) : (
        <p class="small">Their details are for this demo only: don’t add them to mailing lists.</p>
      )}
    </div>
  );
}

export function MoveDemoPage(props: { v: DemoView; free: { minutes: number; times: Date[] } | null; at: Date | null; gone: boolean; page: number; zone: ZoneShown; csrf: string }) {
  const { v, at } = props;
  const again = v.status === 'cancelled';
  const here = `${home(v.side)}/${v.publicId}`;
  const title = again ? 'Book another time' : 'Move the demo';
  const times = props.free?.times ?? [];
  return (
    <div class="wrap wrap-narrow stack stack-lg">
      {crumbsFor(v, title)}
      {props.gone ? (
        <Alert tone="warn" role="status">
          That time is taken. Choose another.
        </Alert>
      ) : null}
      <div class="stack stack-xs">
        <h1 class="h1">{title}</h1>
        <p class="sub">
          {v.listing.name}, {again ? 'cancelled for' : 'booked for'} {whenText(v.startsAt)}
          {again ? '' : `, with ${v.hostName}`}.
        </p>
      </div>
      {at ? (
        <Card class="stack stack-sm">
          <h2 class="h2">
            {spanText(at, new Date(at.getTime() + props.free!.minutes * 60_000))}, {zoneLabel(props.zone.zone)} time
          </h2>
          <form method="post" action={`${here}/move`} class="row">
            <CsrfField token={props.csrf} />
            <input type="hidden" name="at" value={slotKey(at)} />
            <Button>{again ? 'Book this time' : 'Move it to this time'}</Button>
            <LinkButton href={`${here}/move${props.zone.picked ? `?tz=${encodeURIComponent(props.zone.zone)}` : ''}`} kind="ghost">
              Choose another time
            </LinkButton>
          </form>
          <p class="small">We email you both the new time.</p>
        </Card>
      ) : times.length ? (
        <TimeList times={times} page={props.page} zone={props.zone} path={`${here}/move`} />
      ) : (
        <Card>
          <p class="p">There are no other free times right now.{again ? '' : ' Keep this one, or cancel it.'}</p>
        </Card>
      )}
    </div>
  );
}

/** Opening and closing times for each weekday. Works as plain fields; an empty pair is a day off. */
function WeekFields(props: { week: WeekForm; errors: FieldError[] }) {
  return (
    <>
      {WEEKDAYS.map((name, i) => (
        <div class="fields">
          <TextField id={`from-${i}`} type="time" label={`${name} from`} value={props.week[i]?.from} error={errFor(props.errors, `from-${i}`)} />
          <TextField id={`to-${i}`} type="time" label={`${name} to`} value={props.week[i]?.to} error={errFor(props.errors, `to-${i}`)} />
        </div>
      ))}
    </>
  );
}

const requestCrumbs = (l: ListingRow, last: string) => (
  <Crumbs items={[{ name: 'Your listings', href: '/business' }, { name: l.name, href: `/business/listings/${l.slug}` }, { name: 'Requests', href: `/business/listings/${l.slug}/leads` }, { name: last }]} />
);

const LENGTHS = DEMO.lengths.map((m): [string, string] => [String(m), `${m} minutes`]);
const NOTICES = DEMO.notices.map((h): [string, string] => [String(h), h < 24 ? `${h} hours` : h === 24 ? '1 day' : `${h / 24} days`]);
const day = (ymd: string) => publicDate(new Date(`${ymd}T00:00:00Z`));

export function DemoHoursPage(props: { listing: ListingRow; on: boolean; form: HoursForm; errors: FieldError[]; hosts: { name: string; hasLink: boolean; demosADay: number }[]; csrf: string; flash?: string }) {
  const l = props.listing;
  const f = props.form;
  const here = `/business/listings/${l.slug}/leads/hours`;
  const ready = props.hosts.filter((h) => h.hasLink && h.demosADay > 0);
  const waiting = props.hosts.filter((h) => !h.hasLink);
  return (
    <div class="wrap wrap-narrow stack stack-lg">
      {requestCrumbs(l, 'Demo times')}
      {props.flash ? (
        <Alert tone="ok" role="status">
          {props.flash}
        </Alert>
      ) : null}
      <div class="stack stack-xs">
        <h1 class="h1">Demo times for {l.name}</h1>
        <p class="sub">Set your hours, and buyers book a free time themselves. Without them, buyers send a request and you agree a time by email.</p>
      </div>
      <Card class="stack stack-sm">
        <h2 class="h2">Who takes demos</h2>
        {ready.length ? <p class="p">Ready: {ready.map((h) => h.name).join(', ')}.</p> : <p class="p">Nobody yet, so buyers still see the request form. Each host adds their own meeting link.</p>}
        {waiting.length ? <p class="small">No meeting link yet: {waiting.map((h) => h.name).join(', ')}. They add it in My day.</p> : null}
        <div class="row">
          <LinkButton href="/business/my-day/link" kind="secondary">
            Add my meeting link
          </LinkButton>
          <LinkButton href={`/business/listings/${l.slug}/leads/team`} kind="secondary">
            Set daily limits
          </LinkButton>
        </div>
      </Card>
      <ErrorSummary errors={props.errors} />
      <form method="post" action={here} class="stack stack-md" novalidate>
        <CsrfField token={props.csrf} />
        <SelectField id="zone" label="Your time zone" options={zoneOptions(f.zone)} value={f.zone} hint="Buyers see times in theirs." error={errFor(props.errors, 'zone')} />
        <div class="fields">
          <SelectField id="minutes" label="Length" options={LENGTHS} value={f.minutes} error={errFor(props.errors, 'minutes')} />
          <SelectField id="notice" label="Notice you need" options={NOTICES} value={f.notice} error={errFor(props.errors, 'notice')} />
        </div>
        <fieldset class="fs stack stack-sm">
          <legend>Weekly hours</legend>
          <span class="hint">Leave both times empty for a day off. Buyers can book up to {DEMO.aheadDays} days ahead.</span>
          <WeekFields week={f.week} errors={props.errors} />
        </fieldset>
        <fieldset class="fs stack stack-sm">
          <legend>Days off</legend>
          <span class="hint">Holidays and leave. Demos already booked stay: move or cancel those yourself.</span>
          {f.daysOff.map((d) => (
            <Checkbox id={`off-${d}`} name="off" value={d} label={day(d)} checked />
          ))}
          {f.daysOff.length ? <span class="hint">Untick a day to open it again.</span> : null}
          <div class="fields">
            <TextField id="offFrom" type="date" label="Add a day off" value={f.offFrom} optional error={errFor(props.errors, 'offFrom')} />
            <TextField id="offTo" type="date" label="Last day, for more than one" value={f.offTo} optional error={errFor(props.errors, 'offTo')} />
          </div>
        </fieldset>
        <div>
          <Button>Save demo times</Button>
        </div>
      </form>
      {props.on ? (
        <Card class="stack stack-sm">
          <h2 class="h2">Stop demo times</h2>
          <p class="p">Buyers go back to the request form. Demos already booked stay.</p>
          <form method="post" action={`${here}/stop`}>
            <CsrfField token={props.csrf} />
            <Button kind="secondary">Stop taking bookings</Button>
          </form>
        </Card>
      ) : null}
    </div>
  );
}

/** Working hours for requests, passing on, and how much each person gets in a day: for the whole business. */
export function LeadTeamPage(props: { listing: ListingRow; on: boolean; hours: LeadHoursForm; caps: (CapForm & { name: string; hasLink: boolean })[]; errors: FieldError[]; csrf: string; flash?: string }) {
  const l = props.listing;
  const here = `/business/listings/${l.slug}/leads/team`;
  return (
    <div class="wrap wrap-narrow stack stack-lg">
      {requestCrumbs(l, 'Working hours and limits')}
      {props.flash ? (
        <Alert tone="ok" role="status">
          {props.flash}
        </Alert>
      ) : null}
      <div class="stack stack-xs">
        <h1 class="h1">Working hours and daily limits</h1>
        <p class="sub">For all products of {l.companyName}.</p>
      </div>
      <ErrorSummary errors={props.errors} />
      <Card class="stack stack-md">
        <div class="stack stack-xs">
          <h2 class="h2">Daily limits</h2>
          <p class="small">Someone at their limit is skipped until the next day. Demos: 0 means none. Requests: empty means no limit, and it counts only what rules hand out.</p>
        </div>
        <form method="post" action={`${here}/limits`} class="stack stack-md" novalidate>
          <CsrfField token={props.csrf} />
          {props.caps.map((p) => (
            <fieldset class="fs">
              <legend>
                {p.name}
                {p.hasLink ? '' : ' (no meeting link yet)'}
              </legend>
              <input type="hidden" name="who" value={p.userId} />
              <div class="fields">
                <TextField id={`demos-${p.userId}`} label="Demos a day" inputmode="numeric" value={p.demos} maxlength={3} error={errFor(props.errors, `demos-${p.userId}`)} />
                <TextField id={`requests-${p.userId}`} label="Requests a day" inputmode="numeric" value={p.requests} maxlength={3} optional error={errFor(props.errors, `requests-${p.userId}`)} />
              </div>
            </fieldset>
          ))}
          <div>
            <Button>Save limits</Button>
          </div>
        </form>
      </Card>
      <Card class="stack stack-md">
        <div class="stack stack-xs">
          <h2 class="h2">When you answer requests</h2>
          <p class="small">{props.on ? 'A buyer who asks outside these hours is told when you open.' : 'Not set yet. Once it is, a buyer who asks outside these hours is told when you open.'}</p>
        </div>
        <form method="post" action={here} class="stack stack-md" novalidate>
          <CsrfField token={props.csrf} />
          <SelectField id="zone" label="Your time zone" options={zoneOptions(props.hours.zone)} value={props.hours.zone} error={errFor(props.errors, 'zone')} />
          <WeekFields week={props.hours.week} errors={props.errors} />
          <Checkbox
            id="passOn"
            label={`Pass a request on after ${DEMO.requestsAnswerIn} minutes without an answer`}
            checked={props.hours.passOn}
            hint="Only within these hours, and only to others on the same rule. The first person then no longer sees it. After the last one, your owners and admins have it."
          />
          <div>
            <Button>Save working hours</Button>
          </div>
        </form>
      </Card>
    </div>
  );
}

export function MyLinkPage(props: { teams: { vendorId: string; name: string; link: string; error?: string }[]; csrf: string; flash?: string }) {
  return (
    <div class="wrap wrap-narrow stack stack-lg">
      <Crumbs items={[{ name: 'Your listings', href: '/business' }, { name: 'My day', href: '/business/my-day' }, { name: 'My meeting link' }]} />
      {props.flash ? (
        <Alert tone="ok" role="status">
          {props.flash}
        </Alert>
      ) : null}
      <div class="stack stack-xs">
        <h1 class="h1">My meeting link</h1>
        <p class="sub">With a link, you take demos your business’s hours allow. Buyers who book with you see your name, and the link from an hour before.</p>
      </div>
      {props.teams.map((t) => (
        <Card class="stack stack-sm">
          <h2 class="h2">{t.name}</h2>
          <form method="post" action="/business/my-day/link" class="stack stack-sm" novalidate>
            <CsrfField token={props.csrf} />
            <input type="hidden" name="vendor" value={t.vendorId} />
            <TextField id={`link-${t.vendorId}`} name="link" type="url" label={`Link for ${t.name} demos`} value={t.link} maxlength={DEMO.linkMax} hint="Google Meet, Zoom, Microsoft Teams, Webex, Whereby or Jitsi, or a page on your own website. Use a room with a waiting room. Empty: no demos for you." error={t.error} />
            <div>
              <Button>
                Save<span class="visually-hidden"> the link for {t.name}</span>
              </Button>
            </div>
          </form>
        </Card>
      ))}
      <p class="small">Stored encrypted. Your teammates see that you have a link, never the link itself.</p>
    </div>
  );
}

/** My day: today's calls with what the buyer wrote, the ones to mark, and the next week. */
export function DemoSections(props: { demos: { today: DayDemo[]; soon: DayDemo[]; toMark: DayDemo[] } }) {
  const { today, soon, toMark } = props.demos;
  if (!today.length && !soon.length && !toMark.length) return null;
  const link = (x: DayDemo) => <a href={`/business/demos/${x.publicId}`}>{x.details?.name ?? 'A buyer'}</a>;
  return (
    <>
      <section class="stack stack-sm" aria-labelledby="demos">
        <h2 class="h2" id="demos">
          Demos today ({today.length})
        </h2>
        {today.length === 0 ? <p class="small">No demos today.</p> : null}
        {today.map((x) => (
          <Card class="stack stack-xs">
            <h3 class="h3">
              {clockText(x.startsAt)} to {clockText(x.endsAt)}: {link(x)}
            </h3>
            <p class="small">{[x.product, x.details?.company, x.details?.size && `${x.details.size} people`, x.details?.language].filter(Boolean).join(' · ')}</p>
            <p class="p">{x.details?.message ? `From the booking: “${x.details.message}”` : 'They didn’t say what they want to see.'}</p>
            <div class="row">
              {x.join ? (
                <LinkButton href={`/business/demos/${x.publicId}/join`} icon="external" size="sm">
                  Join the call<span class="visually-hidden"> with {x.details?.name ?? 'the buyer'}</span>
                </LinkButton>
              ) : null}
              <LinkButton href={`/business/demos/${x.publicId}`} kind="secondary" size="sm">
                After the demo<span class="visually-hidden"> with {x.details?.name ?? 'the buyer'}, {clockText(x.startsAt)}</span>
              </LinkButton>
            </div>
          </Card>
        ))}
      </section>
      {toMark.length ? (
        <section class="stack stack-sm" aria-labelledby="mark">
          <h2 class="h2" id="mark">
            Say how it went ({toMark.length})
          </h2>
          <ul class="groups">
            {toMark.map((x) => (
              <li>
                <span class="row row-between">
                  <span>
                    {whenText(x.startsAt)}: {x.details?.name ?? 'A buyer'}, {x.product} {x.late ? <Chip tone="warn">Over {DEMO.markHours} hours</Chip> : null}
                  </span>
                  <LinkButton href={`/business/demos/${x.publicId}`} kind="secondary" size="sm">
                    Mark it<span class="visually-hidden"> for {x.details?.name ?? 'the buyer'}, {whenText(x.startsAt)}</span>
                  </LinkButton>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {soon.length ? (
        <section class="stack stack-sm" aria-labelledby="soon">
          <h2 class="h2" id="soon">
            Next 7 days ({soon.length})
          </h2>
          <ul class="list">
            {soon.map((x) => (
              <li>
                {whenText(x.startsAt)}: {link(x)}, {x.product}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

/** "Monday to Friday, 09:00 to 17:00; Saturday, 10:00 to 14:00". */
export function weekText(week: WeekForm): string {
  const parts: string[] = [];
  for (let i = 0; i < 7; i++) {
    const d = week[i]!;
    if (!d.from) continue;
    let j = i;
    while (j + 1 < 7 && week[j + 1]!.from === d.from && week[j + 1]!.to === d.to) j++;
    parts.push(`${WEEKDAYS[i]}${j > i ? ` to ${WEEKDAYS[j]}` : ''}, ${d.from} to ${d.to}`);
    i = j;
  }
  return parts.join('; ');
}

const TAB_LABEL: Record<MeetingTab, string> = { upcoming: 'Upcoming', past: 'Past', cancelled: 'Cancelled' };

export function MeetingsPage(props: { listing: ListingRow; tab: MeetingTab; items: Meeting[]; counts: Record<MeetingTab, number>; hours: { zone: string; week: WeekForm; minutes: number; notice: number; daysOff: number } | null; all: boolean; now: Date }) {
  const l = props.listing;
  const base = `/business/listings/${l.slug}`;
  const h = props.hours;
  const buyer = (m: Meeting) => (
    <td>
      <a href={`/business/demos/${m.publicId}`}>{m.buyer ?? 'Details deleted'}</a>
      {m.company ? <div class="small">{m.company}</div> : null}
    </td>
  );
  const when = (m: Meeting) => <td data-label={`When (${zoneLabel(currentZone())})`}>{whenText(m.startsAt)}</td>;
  return (
    <div class="wrap stack stack-lg">
      <Crumbs items={[{ name: 'Your listings', href: '/business' }, { name: l.name, href: base }, { name: 'Meetings' }]} />
      <div class="stack stack-xs">
        <h1 class="h1">Meetings</h1>
        <p class="sub">Buyers book demos of {l.name} from your page. NaiView keeps the times, sends the reminders and asks both sides how it went.{props.all ? '' : ' You see the demos you host.'}</p>
      </div>
      <nav class="tabs" aria-label="Which meetings">
        {MEETING_TABS.map((t) => (
          <a href={`${base}/demos?tab=${t}`} aria-current={props.tab === t ? 'page' : undefined}>
            {TAB_LABEL[t]} ({props.counts[t]})
          </a>
        ))}
      </nav>
      {props.items.length === 0 ? (
        <Card>
          <p class="p">{{ upcoming: 'No demos booked yet.', past: 'No demos have taken place yet.', cancelled: 'No demos were cancelled.' }[props.tab]}</p>
        </Card>
      ) : (
        <div class="tbl-wrap">
          <table class="tbl tbl-cards">
            <thead>
              <tr>
                <th>Buyer</th>
                <th>When ({zoneLabel(currentZone())})</th>
                {props.tab === 'upcoming' ? <th>Host</th> : null}
                <th>{props.tab === 'past' ? 'Held?' : props.tab === 'cancelled' ? 'Cancelled by' : 'Status'}</th>
                {props.tab === 'past' ? <th>What the host said</th> : null}
              </tr>
            </thead>
            <tbody>
              {props.items.map((m) => (
                <tr>
                  {buyer(m)}
                  {when(m)}
                  {props.tab === 'upcoming' ? <td data-label="Host">{m.host}</td> : null}
                  {props.tab === 'upcoming' ? (
                    <td data-label="Status">{m.startsAt <= props.now ? <Chip tone="blue">On now</Chip> : <Chip tone="ok">Booked</Chip>}</td>
                  ) : props.tab === 'past' ? (
                    <>
                      <td data-label="Held?">
                        <Chip tone={m.result === 'held' ? 'ok' : 'neutral'}>{RESULT_LABEL[m.result]}</Chip>
                      </td>
                      <td data-label="What the host said">{m.outcome ? OUTCOME_LABEL[m.outcome] : 'Not marked yet'}</td>
                    </>
                  ) : (
                    <td data-label="Cancelled by">{m.cancelledBy === 'buyer' ? 'The buyer' : 'Your team'}</td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {props.tab === 'past' ? <p class="small">A demo counts as held when one side says so and the other doesn’t say no within {DEMO.answerDays} days. Nothing is charged for demos.</p> : null}
      {props.all ? (
        <Card class="stack stack-sm">
          <h2 class="h2">Availability</h2>
          {h ? (
            <KeyValue
              rows={[
                ['Days and hours', `${weekText(h.week)} (${zoneLabel(h.zone)})`],
                ['Length', plural(h.minutes, 'minute')],
                ['Book at least', h.notice < 24 ? `${plural(h.notice, 'hour')} ahead` : `${plural(h.notice / 24, 'day')} ahead`],
                ['Days off', h.daysOff ? plural(h.daysOff, 'day') : 'None'],
                ['Reminders', 'Email, 24 hours and 1 hour before'],
              ]}
            />
          ) : (
            <p class="p">No demo times yet, so buyers send a request and you agree a time by email.</p>
          )}
          <div class="row">
            <LinkButton href={`${base}/leads/hours`} kind="secondary">
              {h ? 'Edit availability' : 'Set demo times'}
            </LinkButton>
            <LinkButton href={`${base}/leads/team`} kind="ghost">
              Most a day per host
            </LinkButton>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
