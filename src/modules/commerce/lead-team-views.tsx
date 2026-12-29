/** Requests shared out in a team: who has one, the follow-up and note, My day (V01) and who gets requests (V02). */
import type { Child } from 'hono/jsx';
import type { FieldError } from '../../platform/forms';
import { formatDate, plural, publicDate } from '../../platform/text';
import { zoneLabel } from '../../platform/zone';
import { Alert, Button, Card, Checkbox, Chip, Crumbs, CsrfField, ErrorSummary, errFor, LinkButton, SelectField, Stat, TextArea, TextField } from '../../views/ui';
import { type ListingRow, TEAM_SIZES } from '../catalog';
import { DEMO, type WeekForm } from './demo-rules';
import { weekText } from './demo-views';
import { LEAD, LEAD_KIND_LABEL } from './domain';
import { covers, type LeadRule, RULES, type RuleChoices, type RuleForm } from './lead-rules';
import type { DayItem, MyDay, PlanForm } from './lead-team';
import { StatusChip } from './lead-views';

type People = { id: string; name: string }[];

export function AssignCard(props: { action: string; people: People; holder: string | null; canAssign: boolean; error?: string; csrf: string }) {
  if (!props.canAssign) return null;
  return (
    <form method="post" action={props.action} class="stack stack-sm">
      <CsrfField token={props.csrf} />
      <SelectField
        id="to"
        label="Who has it"
        options={props.people.map((p) => [p.id, p.name])}
        value={props.holder ?? ''}
        placeholder="Nobody yet"
        hint="Owners, admins and editors on your team. We email them, and they see this buyer’s details."
        error={props.error}
      />
      <div>
        <Button kind="secondary">Save who has it</Button>
      </div>
    </form>
  );
}

export function PlanCard(props: { action: string; plan: PlanForm; open: boolean; errors: FieldError[]; csrf: string }) {
  return (
    <form method="post" action={props.action} class="stack stack-sm" novalidate>
      <CsrfField token={props.csrf} />
      {props.open ? (
        <TextField id="followUp" type="date" label="Follow up on" value={props.plan.followUp} optional hint="On that day it’s under Due in My day, for whoever has the request." error={errFor(props.errors, 'followUp')} />
      ) : null}
      <TextArea
        id="note"
        label="Private note"
        value={props.plan.note}
        optional
        rows={4}
        maxlength={LEAD.noteMax}
        hint="Buyers don’t see it here, but it is about them: it goes in the copy of their data they can download, and is deleted with their details."
        error={errFor(props.errors, 'note')}
      />
      <div>
        <Button kind="secondary">{props.open ? 'Save follow-up and note' : 'Save note'}</Button>
      </div>
    </form>
  );
}

/** A calendar day, the same day whatever zone the reader is in. */
const dayText = (ymd: string) => publicDate(new Date(`${ymd}T00:00:00Z`));

function When(props: { on: string | null; today: string }) {
  if (!props.on) return <>No date</>;
  const late = Math.round((Date.parse(props.today) - Date.parse(props.on)) / 86_400_000);
  return (
    <>
      {dayText(props.on)}
      {late === 0 ? <Chip tone="blue">Today</Chip> : late > 0 ? <Chip tone="warn">{plural(late, 'day')} late</Chip> : null}
    </>
  );
}

function DayList(props: { id: string; title: string; note: string; empty: string; items: DayItem[]; today: string }) {
  return (
    <section class="stack stack-sm" aria-labelledby={props.id}>
      <div class="stack stack-xs">
        <h2 class="h2" id={props.id}>
          {props.title} ({props.items.length})
        </h2>
        <p class="small">{props.items.length ? props.note : props.empty}</p>
      </div>
      {props.items.length ? (
        <div class="tbl-wrap">
          <table class="tbl tbl-cards">
            <thead>
              <tr>
                <th>Who</th>
                <th>Wants</th>
                <th>Status</th>
                <th>Follow up</th>
                <th>Received</th>
              </tr>
            </thead>
            <tbody>
              {props.items.map((x) => (
                <tr>
                  <td>
                    <a href={`/business/listings/${x.slug}/leads/${x.publicId}`}>{x.name}</a>
                    {x.company ? <div class="small">{x.company}</div> : null}
                  </td>
                  <td data-label="Wants">
                    {LEAD_KIND_LABEL[x.kind]}
                    <div class="small">{x.product}</div>
                  </td>
                  <td data-label="Status">
                    <StatusChip status={x.status} />
                  </td>
                  <td data-label="Follow up">
                    <div class="row row-sm">
                      <When on={x.followUpOn} today={props.today} />
                    </div>
                  </td>
                  <td data-label="Received">{formatDate(x.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

export interface TeamHours {
  company: string;
  zone: string;
  week: WeekForm;
  passOn: boolean;
}

export function MyDayPage(props: { day: MyDay; counts: { demos: number; toMark: number }; teams: TeamHours[]; demos: Child }) {
  const d = props.day;
  const overdue = d.due.filter((x) => x.followUpOn && x.followUpOn < d.today).length;
  return (
    <div class="wrap stack stack-lg">
      <Crumbs items={[{ name: 'Your listings', href: '/business' }, { name: 'My day' }]} />
      <div class="stack stack-xs">
        <h1 class="h1">My day</h1>
        <p class="sub">{dayText(d.today)}. Demos and buyer requests you have, across your products.</p>
      </div>
      <div class="desk-stats">
        <Stat label="Demos today" value={props.counts.demos} note={props.counts.toMark ? `${props.counts.toMark} to mark` : 'All marked'} />
        <Stat label="Follow-ups due" value={d.due.length} note={overdue ? `${overdue} overdue` : 'None overdue'} />
        <Stat label="New requests" value={d.fresh.length} note="Not answered yet" />
      </div>
      <div>
        <LinkButton href="/business/my-day/link" kind="secondary" icon="link">
          My meeting link
        </LinkButton>
      </div>
      {props.demos}
      <DayList id="due" title="Due" note="Your follow-ups for today, and any you missed." empty="Nothing to follow up today." items={d.due} today={d.today} />
      <DayList id="new" title="New for you" note="Not answered yet. Oldest first." empty="No new requests." items={d.fresh} today={d.today} />
      <DayList id="later" title="Later" note="Open, with nothing due today." empty="Nothing else is open." items={d.later} today={d.today} />
      {d.seesFree ? <DayList id="free" title="Nobody has these" note="Open one to give it to someone, or take it yourself." empty="Every open request has someone." items={d.free} today={d.today} /> : null}
      <Card class="stack stack-sm">
        <h2 class="h2">Your team’s rules</h2>
        <ul class="list">
          {props.teams.map((t) => (
            <li>
              {props.teams.length > 1 ? `${t.company}: reply` : 'Reply'} to a new request within 1 hour, {weekText(t.week)} ({zoneLabel(t.zone)} time).
              {t.passOn ? ` One you don’t take within ${DEMO.requestsAnswerIn} working minutes goes to the next person.` : ''}
            </li>
          ))}
          <li>Mark every demo within {DEMO.markHours} hours: it happened, the buyer did not join, it moved, or you cancelled.</li>
          <li>Never promise anything about reviews or ratings.</li>
        </ul>
      </Card>
    </div>
  );
}

export interface TryForm {
  size: string;
  language: string;
  product: string;
}

export function RulesPage(props: {
  listing: ListingRow;
  rules: LeadRule[];
  choices: RuleChoices;
  form: RuleForm;
  errors: FieldError[];
  tried: { form: TryForm; answer: { rule: number; userId: string } | null } | null;
  /** The rule being changed, instead of a new one. */
  editing: string | null;
  csrf: string;
  flash?: string;
}) {
  const l = props.listing;
  const c = props.choices;
  const at = props.rules.findIndex((r) => r.id === props.editing);
  const here = `/business/listings/${l.slug}/leads/rules`;
  const nameOf = (id: string) => c.people.find((p) => p.id === id)?.name;
  const sizes: [string, string][] = TEAM_SIZES.map((s) => [s, `${s} people`]);
  const languages: [string, string][] = c.languages.map((x) => [x, x]);
  const products: [string, string][] = c.products.map((p) => [p.id, p.name]);
  const says = (r: LeadRule) => {
    const parts = [
      r.size ? `Company of ${r.size} people` : '',
      r.language ? `Call in ${r.language}` : '',
      r.listingId ? `About ${c.products.find((p) => p.id === r.listingId)?.name ?? 'a product you no longer have'}` : '',
    ].filter(Boolean);
    return parts.join(' · ') || 'Any request';
  };
  return (
    <div class="wrap wrap-narrow stack stack-lg">
      <Crumbs items={[{ name: 'Your listings', href: '/business' }, { name: l.name, href: `/business/listings/${l.slug}` }, { name: 'Requests', href: `/business/listings/${l.slug}/leads` }, { name: 'Who gets requests' }]} />
      {props.flash ? (
        <Alert tone="ok" role="status">
          {props.flash}
        </Alert>
      ) : null}
      <div class="stack stack-xs">
        <h1 class="h1">Who gets requests</h1>
        <p class="sub">For all products of {l.companyName}. Rules are checked from the top, and the first match wins. With no match, your owners and admins share the request, and a booked demo goes to whoever is free with the fewest that week.</p>
      </div>
      <div>
        <LinkButton href={`/business/listings/${l.slug}/leads/team`} kind="secondary">
          Working hours and daily limits
        </LinkButton>
      </div>
      <ErrorSummary errors={props.errors} />

      {props.rules.length === 0 ? (
        <Card>
          <p class="p">No rules yet, so every new request goes to your owners and admins.</p>
        </Card>
      ) : (
        <ol class="team-list stack stack-sm" aria-label="Rules">
          {props.rules.map((r, i) => {
            const people = r.people.map((p) => nameOf(p.userId)).filter((n) => n !== undefined);
            const above = props.rules.slice(0, i).findIndex((e) => e.people.some((p) => nameOf(p.userId)) && covers(e, r));
            return (
              <li>
                <Card class="stack stack-sm">
                  <div class="stack stack-xs">
                    <h2 class="h3">
                      {i + 1}. {says(r)}
                    </h2>
                    <p class="p">
                      {people.length === 0 ? 'Nobody left on it, so it is skipped.' : people.length === 1 ? `Goes to ${people[0]}` : `Takes turns: ${people.join(', ')}`}
                    </p>
                    {above >= 0 ? <p class="small">Never used: rule {above + 1} takes these first.</p> : null}
                  </div>
                  <div class="row">
                    {i > 0 ? (
                      <form method="post" action={`${here}/${r.id}/up`}>
                        <CsrfField token={props.csrf} />
                        <Button kind="secondary" size="sm">
                          Move up<span class="visually-hidden"> rule {i + 1}</span>
                        </Button>
                      </form>
                    ) : null}
                    <LinkButton href={`${here}?edit=${r.id}#rule`} kind="secondary" size="sm">
                      Change<span class="visually-hidden"> rule {i + 1}</span>
                    </LinkButton>
                    <form method="post" action={`${here}/${r.id}/remove`}>
                      <CsrfField token={props.csrf} />
                      <Button kind="secondary" size="sm">
                        Remove<span class="visually-hidden"> rule {i + 1}</span>
                      </Button>
                    </form>
                  </div>
                </Card>
              </li>
            );
          })}
        </ol>
      )}

      <Card class="stack stack-md">
        <div class="stack stack-xs">
          <h2 class="h2" id="try">
            Try it
          </h2>
          <p class="small">See who would get a request now. Nothing is sent, and nobody’s turn is used.</p>
        </div>
        {props.tried ? (
          <Alert tone="info" role="status">
            {props.tried.answer ? `Rule ${props.tried.answer.rule} gives it to ${nameOf(props.tried.answer.userId)}.` : 'No rule matches. Your owners and admins share it.'}
          </Alert>
        ) : null}
        <form method="get" action={`${here}#try`} class="stack stack-md">
          <input type="hidden" name="try" value="1" />
          <SelectField id="try-size" name="size" label="Buyer’s company size" options={sizes} value={props.tried?.form.size} placeholder="Not given" />
          {languages.length ? <SelectField id="try-language" name="language" label="Buyer’s language" options={languages} value={props.tried?.form.language} placeholder="Not given" /> : null}
          <SelectField id="try-product" name="product" label="Product asked about" options={products} value={props.tried?.form.product ?? l.id} placeholder="Choose a product" />
          <div>
            <Button kind="secondary">See who gets it</Button>
          </div>
        </form>
      </Card>

      {at < 0 && props.rules.length >= RULES.max ? (
        <Alert tone="info">You have {RULES.max} rules, the most there can be. Remove one to add another.</Alert>
      ) : (
        <Card class="stack stack-md" id="rule">
          <h2 class="h2">{at < 0 ? 'Add a rule' : `Change rule ${at + 1}`}</h2>
          <form method="post" action={at < 0 ? here : `${here}/${props.editing}`} class="stack stack-md" novalidate>
            <CsrfField token={props.csrf} />
            <SelectField id="size" label="Company size" options={sizes} value={props.form.size} placeholder="Any size" error={errFor(props.errors, 'size')} />
            {languages.length ? (
              <SelectField id="language" label="Language" options={languages} value={props.form.language} placeholder="Any language" hint="From your product pages. Buyers choose one if a page lists two or more." error={errFor(props.errors, 'language')} />
            ) : null}
            <SelectField id="product" label="Product" options={products} value={props.form.product} placeholder="Any product" error={errFor(props.errors, 'product')} />
            <fieldset class="fs" id="f-who">
              <legend>Goes to</legend>
              <span class="hint">Choose two or more and they take turns. Owners, admins and editors can answer requests.</span>
              {c.people.map((p) => (
                <Checkbox id={`who-${p.id}`} name="who" value={p.id} label={p.name} checked={props.form.who.includes(p.id)} />
              ))}
              {errFor(props.errors, 'who') ? <span class="err">{errFor(props.errors, 'who')}</span> : null}
            </fieldset>
            <div class="row">
              <Button>{at < 0 ? 'Add rule' : 'Save rule'}</Button>
              {at < 0 ? null : (
                <LinkButton href={here} kind="ghost">
                  Keep it as it is
                </LinkButton>
              )}
            </div>
          </form>
        </Card>
      )}
    </div>
  );
}
