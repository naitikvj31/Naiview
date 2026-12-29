/** Agency pages: the agency's own workspace (C05, J05) and a business's page about the agencies it lets in. */
import type { Child } from 'hono/jsx';
import type { FieldError } from '../../platform/forms';
import { formatDate, formatMoment, plural } from '../../platform/text';
import { Alert, Button, Card, Checkbox, Chip, Crumbs, CsrfField, ErrorSummary, errFor, Icon, KeyValue, LinkButton, LogoTile, TextArea, TextField } from '../../views/ui';
import type { ListingRow } from '../catalog';
import type { AccessLine, AgencyRow, LogLine, Seat } from './agency';
import { AGENCY, type EndedHow, type Task, TASK_HELP, TASK_LINKS, TASK_NAME, taskList, TASKS } from './agency-domain';

export interface Person {
  id: string;
  name: string;
  local: string;
  role: 'owner' | 'member';
  status: 'active' | 'requested';
  since: Date;
}

const HOW: Record<EndedHow, string> = { owner: 'ended by the business', agency: 'ended by the agency', time: 'the time ran out', removed: 'NaiView removed the agency', closed: 'the agency closed' };

function StateChip(props: { a: AccessLine }) {
  const { a } = props;
  if (a.state === 'on') return <Chip tone="ok">Working</Chip>;
  if (a.state === 'waiting') return <Chip tone="warn">Waiting for an answer</Chip>;
  return <Chip>{a.how === 'declined' ? 'Turned down' : a.how === 'withdrawn' ? 'Taken back' : a.startedAt ? 'Ended' : 'No answer'}</Chip>;
}

function Log(props: { title: string; note: string; log: LogLine[] }) {
  return (
    <Card label={props.title}>
      <h2 class="h2">{props.title}</h2>
      <p class="small">{props.note}</p>
      {props.log.length ? (
        <ol class="stack stack-sm">
          {props.log.map((l) => (
            <li>
              <span class="strong">{l.who}</span>
              <br />
              {l.what}
              {l.product ? ` for ${l.product}` : ''}
              <br />
              <span class="small">{formatMoment(l.at)}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p class="p">Nothing yet.</p>
      )}
    </Card>
  );
}

function Post(props: { action: string; csrf: string; children: Child }) {
  return (
    <form method="post" action={props.action}>
      <CsrfField token={props.csrf} />
      {props.children}
    </form>
  );
}

function Notes(props: { flash?: string; refused?: string }) {
  return (
    <>
      {props.flash ? (
        <Alert tone="ok" role="status">
          {props.flash}
        </Alert>
      ) : null}
      {props.refused ? (
        <Alert tone="bad" role="alert">
          {props.refused}
        </Alert>
      ) : null}
    </>
  );
}

const RULES = [
  'Never write, buy, edit or remove reviews, for any client.',
  'Never contact reviewers outside NaiView.',
  'Invites go only through the client’s one-time links and message.',
  `Access ends after ${AGENCY.accessDays} days unless the owner renews it.`,
  'Everyone has their own sign-in, with two-step sign-in on. No shared passwords.',
  'Nobody at the agency can review a client, vote on its reviews or report them. That lasts a year after the work ends.',
];

function RulesCard() {
  return (
    <Card label="Rules for agencies">
      <h2 class="h2">Rules for agencies</h2>
      <ul class="list">
        {RULES.map((r) => (
          <li>{r}</li>
        ))}
      </ul>
      <p class="small">Break a rule and we remove the agency, and tell every client why.</p>
    </Card>
  );
}

// ---- The agency's side ------------------------------------------------------------------------------------

/** No place at an agency yet: join the one at the person's email domain, or set one up. */
export function AgencyStartPage(props: { emailDomain: string; emailMasked: string; found: AgencyRow | null; asked: Seat | null; form: { name: string; website: string }; errors: FieldError[]; flash?: string; csrf: string }) {
  const { found, asked, errors: e } = props;
  return (
    <div class="wrap wrap-narrow">
      <div class="stack stack-sm">
        <h1 class="h1">Work for businesses on NaiView</h1>
        <p class="sub">For agencies that look after reviews for other businesses. Each business decides what you can do, and can end it any time.</p>
      </div>
      <Notes flash={props.flash} />
      {asked ? (
        <Card label="Waiting to join">
          <h2 class="h2">Waiting to join {asked.agency.name}</h2>
          <p class="p">One of its owners lets you in from their agency page.</p>
        </Card>
      ) : found?.status === 'removed' ? (
        <Alert tone="warn" title={`NaiView removed ${found.name}`}>
          Nobody at {found.domain} can work for businesses here. <a href="/support/new">Contact support</a> if you think that’s wrong.
        </Alert>
      ) : found?.status === 'active' ? (
        <Card label="Join your agency">
          <h2 class="h2">{found.name} is on NaiView</h2>
          <p class="p">
            Your email, {props.emailMasked}, is at {found.domain}. Ask to join, and one of its owners lets you in.
          </p>
          <Post action="/business/agency/join" csrf={props.csrf}>
            <Button icon="users">Ask to join</Button>
          </Post>
        </Card>
      ) : (
        <Card label="Set up your agency">
          <div class="stack stack-xs">
            <h2 class="h2">Set up your agency</h2>
            <p class="p">Your work email proves you work there. You’re signed in as {props.emailMasked}.</p>
          </div>
          <ErrorSummary errors={e} />
          <form method="post" action="/business/agency" class="stack" novalidate>
            <CsrfField token={props.csrf} />
            <TextField id="name" label="Agency name" hint="Businesses see it on your requests and in their log." value={props.form.name} error={errFor(e, 'name')} maxlength={80} autocomplete="organization" />
            <TextField id="website" label="Website" hint="Your email must be at this address." value={props.form.website} error={errFor(e, 'website')} maxlength={200} inputmode="url" autocomplete="url" placeholder={props.emailDomain} />
            <p class="small">You need two-step sign-in on. We ask for it next if it’s off.</p>
            <div>
              <Button>Set up agency</Button>
            </div>
          </form>
        </Card>
      )}
      <RulesCard />
    </div>
  );
}

export function AgencyHomePage(props: { seat: Seat; me: string; clients: AccessLine[]; people: Person[]; flash?: string; refused?: string; csrf: string }) {
  const { seat, clients, people } = props;
  const owner = seat.role === 'owner';
  const joined = people.filter((p) => p.status === 'active');
  const asking = people.filter((p) => p.status === 'requested');
  const owners = joined.filter((p) => p.role === 'owner').length;
  const now = clients.filter((c) => c.state !== 'over');
  const past = clients.filter((c) => c.state === 'over');
  return (
    <div class="wrap">
      <div class="row row-between">
        <div class="stack stack-sm">
          <h1 class="h1">{seat.agency.name}</h1>
          <p class="sub">Your agency workspace · {seat.agency.domain}</p>
        </div>
        <LinkButton href="/business/agency/ask" icon="search">
          Ask a business for access
        </LinkButton>
      </div>
      <Notes flash={props.flash} refused={props.refused} />
      <div class="two-col">
        <div class="main">
          <Card label="Clients">
            <h2 class="h2">Clients</h2>
            {now.length ? (
              <ul class="stack">
                {now.map((c) => (
                  <li class="stack stack-xs">
                    <div class="row row-between">
                      <a class="strong" href={`/business/agency/clients/${c.id}`}>
                        {c.business}
                      </a>
                      <StateChip a={c} />
                    </div>
                    <span class="small">
                      {taskList(c.state === 'on' ? c.tasks : c.asked)} · {c.state === 'on' ? `until ${formatDate(c.endsAt!)}` : `they have until ${formatDate(c.answerBy)}`}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p class="p">No clients yet. Ask a business for access, and its owner decides what you can do.</p>
            )}
            <p class="small">
              You sign in as yourself. Clients never share their password with you, and everything you do shows as “{seat.agency.name} · {people.find((p) => p.id === props.me)?.name ?? 'your name'}” in their log.
            </p>
          </Card>
          {past.length ? (
            <Card label="Past clients and requests">
              <h2 class="h2">Past clients and requests</h2>
              <ul class="stack stack-sm">
                {past.map((c) => (
                  <li class="row row-between">
                    <span>
                      <a href={`/business/agency/clients/${c.id}`} aria-label={`${c.business}, asked ${formatDate(c.askedAt)}`}>
                        {c.business}
                      </a>
                      {c.endedAt ? <span class="small"> · {formatDate(c.endedAt)}</span> : null}
                    </span>
                    <StateChip a={c} />
                  </li>
                ))}
              </ul>
              <p class="small">Kept for 12 months.</p>
            </Card>
          ) : null}
        </div>
        <div class="side">
          <Card label="People">
            <h2 class="h2">People</h2>
            <p class="small">Up to {AGENCY.peopleMax}. Anyone with an email at {seat.agency.domain} can sign in and ask to join at naiview.com/business/agency.</p>
            {asking.map((p) => (
              <Alert tone="info" title={`${p.name} asks to join`}>
                <span class="small">Their email starts with {p.local}@.</span>
                {owner ? (
                  <div class="row">
                    <Post action={`/business/agency/people/${p.id}/approve`} csrf={props.csrf}>
                      <Button size="sm">Let {p.name} in</Button>
                    </Post>
                    <Post action={`/business/agency/people/${p.id}/decline`} csrf={props.csrf}>
                      <Button size="sm" kind="secondary">
                        Turn {p.name} down
                      </Button>
                    </Post>
                  </div>
                ) : null}
              </Alert>
            ))}
            <ul class="stack stack-sm">
              {joined.map((p) => (
                <li class="stack stack-xs">
                  <span>
                    <span class="strong">{p.name}</span> {p.role === 'owner' ? <Chip>Owner</Chip> : null}
                  </span>
                  {owner && p.role !== 'owner' ? (
                    <div class="row">
                      <Post action={`/business/agency/people/${p.id}/owner`} csrf={props.csrf}>
                        <Button size="sm" kind="secondary">
                          Make {p.name} an owner
                        </Button>
                      </Post>
                      <Post action={`/business/agency/people/${p.id}/remove`} csrf={props.csrf}>
                        <Button size="sm" kind="secondary" class="btn-text-bad">
                          Remove {p.name}
                        </Button>
                      </Post>
                    </div>
                  ) : p.id === props.me && (!owner || owners > 1) ? (
                    <Post action={`/business/agency/people/${p.id}/remove`} csrf={props.csrf}>
                      <Button size="sm" kind="secondary" class="btn-text-bad">
                        Leave this agency
                      </Button>
                    </Post>
                  ) : null}
                </li>
              ))}
            </ul>
          </Card>
          <RulesCard />
          {owner ? (
            <Card label="Close the agency">
              <h2 class="h2">Close the agency</h2>
              <details>
                <summary>What happens</summary>
                <div class="stack stack-sm">
                  <p class="p">Every client’s access ends at once and everyone here loses their place. Clients get an email.</p>
                  <Post action="/business/agency/close" csrf={props.csrf}>
                    <Button kind="danger">Close {seat.agency.name}</Button>
                  </Post>
                </div>
              </details>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function AskSearchPage(props: { q: string; found: ListingRow[] }) {
  const { q, found } = props;
  return (
    <div class="wrap wrap-narrow">
      <Crumbs items={[{ name: 'Your agency', href: '/business/agency' }, { name: 'Ask for access' }]} />
      <div class="stack stack-sm">
        <h1 class="h1">Ask a business for access</h1>
        <p class="sub">Find one of its products. Its owner gets an email and decides.</p>
      </div>
      <form method="get" action="/business/agency/ask" class="big-search" role="search">
        <label class="box">
          <Icon name="search" />
          <span class="visually-hidden">Find the business</span>
          <input type="search" name="q" value={q} placeholder="A product or company name" maxlength={80} />
        </label>
        <button type="submit" class="btn btn-lg">
          Search
        </button>
      </form>
      {q && !found.length ? <Alert tone="info">We couldn’t find “{q}”. A business must be on NaiView, with its page claimed, before you can ask it.</Alert> : null}
      <div class="stack">
        {found.map((l) => (
          <Card class="card-tight">
            <div class="row">
              <LogoTile name={l.name} color={l.logoColor} logo={l.logo} size="sm" />
              <div class="stack-xs stack grow">
                <span class="strong">{l.name}</span>
                <span class="small">
                  {l.companyName} · {l.websiteDomain}
                </span>
              </div>
              {l.state === 'claimed' ? (
                <LinkButton href={`/business/agency/ask/${l.slug}`} size="sm" label={`Ask ${l.companyName} about ${l.name}`}>
                  Ask {l.companyName}
                </LinkButton>
              ) : (
                <Chip>Not claimed yet</Chip>
              )}
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}

function TaskBoxes(props: { id: string; legend: string; tasks: readonly Task[]; picked: Task[]; error?: string }) {
  return (
    <fieldset class="fs" id={`f-${props.id}`}>
      <legend>{props.legend}</legend>
      <div class="stack stack-sm">
        {props.tasks.map((t) => (
          <Checkbox id={`${props.id}-${t}`} name="tasks" value={t} label={TASK_NAME[t]} hint={TASK_HELP[t]} checked={props.picked.includes(t)} />
        ))}
      </div>
      {props.error ? (
        <span class="err" id={`e-${props.id}`}>
          <Icon name="alert" size={14} />
          {props.error}
        </span>
      ) : null}
    </fieldset>
  );
}

export function AskPage(props: { listing: ListingRow; agency: string; form: { tasks: Task[]; reason: string }; errors: FieldError[]; blocked?: string; csrf: string }) {
  const { listing: l, form: f, errors: e } = props;
  return (
    <div class="wrap wrap-narrow">
      <Crumbs items={[{ name: 'Your agency', href: '/business/agency' }, { name: 'Ask for access', href: '/business/agency/ask' }, { name: l.companyName }]} />
      <div class="stack stack-sm">
        <h1 class="h1">Ask {l.companyName} for access</h1>
        <p class="sub">The owners get an email from NaiView, choose what you can do, and can end it any time. Access covers every {l.companyName} product on NaiView.</p>
      </div>
      {props.blocked ? (
        <>
          <Alert tone="warn" role="alert">
            {props.blocked}
          </Alert>
          <div>
            <LinkButton href="/business/agency" kind="secondary">
              Back to your agency
            </LinkButton>
          </div>
        </>
      ) : (
        <Card label="Your request">
          <ErrorSummary errors={e} />
          <form method="post" action={`/business/agency/ask/${l.slug}`} class="stack" novalidate>
            <CsrfField token={props.csrf} />
            <TaskBoxes id="tasks" legend="What you’ll do for them" tasks={TASKS} picked={f.tasks} error={errFor(e, 'tasks')} />
            <p class="small">Billing, team and security are never offered to an agency.</p>
            <TextArea id="reason" label="Why they should say yes" hint={`${AGENCY.reason[0]} to ${AGENCY.reason[1]} characters. The owners see this. Leave out links and contact details.`} value={f.reason} error={errFor(e, 'reason')} rows={4} maxlength={AGENCY.reason[1] + 100} />
            <p class="small">
              They see your name, {props.agency} and its website. A request ends after {AGENCY.requestDays} days. Access lasts {AGENCY.accessDays} days unless they renew it.
            </p>
            <div>
              <Button icon="mail">Send request</Button>
            </div>
          </form>
        </Card>
      )}
    </div>
  );
}

export function ClientPage(props: { a: AccessLine; products: ListingRow[]; log: LogLine[]; flash?: string; csrf: string }) {
  const { a } = props;
  return (
    <div class="wrap">
      <Crumbs items={[{ name: 'Your agency', href: '/business/agency' }, { name: a.business }]} />
      <div class="stack stack-sm">
        <h1 class="h1">{a.business}</h1>
        <div class="chips">
          <StateChip a={a} />
        </div>
      </div>
      <Notes flash={props.flash} />
      <div class="two-col">
        <div class="main">
          {a.state === 'on' ? (
            props.products.map((l) => (
              <Card label={l.name}>
                <div class="row">
                  <LogoTile name={l.name} color={l.logoColor} logo={l.logo} size="sm" />
                  <h2 class="h2">{l.name}</h2>
                </div>
                <div class="row">
                  {a.tasks.flatMap((t) =>
                    TASK_LINKS[t].map(([label, path]) => (
                      <LinkButton href={`/business/listings/${l.slug}${path}`} kind="secondary" label={`${label} for ${l.name}`}>
                        {label}
                      </LinkButton>
                    )),
                  )}
                </div>
              </Card>
            ))
          ) : a.state === 'waiting' ? (
            <Card label="Your request">
              <h2 class="h2">Your request</h2>
              <p class="p">“{a.reason}”</p>
              <p class="small">
                {a.business} has until {formatDate(a.answerBy)} to answer. We email you either way.
              </p>
            </Card>
          ) : (
            <Card label="No access">
              <h2 class="h2">You don’t work with {a.business} now</h2>
              <p class="p">{a.endedHow ? `It’s over: ${HOW[a.endedHow]}.` : 'They turned the request down.'}</p>
            </Card>
          )}
          <Log title="What was done" note={`${a.business} sees this too. Kept for 12 months.`} log={props.log} />
        </div>
        <div class="side">
          <Card label="Access">
            <h2 class="h2">Access</h2>
            <KeyValue
              rows={[
                [a.state === 'on' ? 'What you can do' : 'Asked for', taskList(a.state === 'on' ? a.tasks : a.asked)],
                ['Asked by', a.askedBy],
                ['Asked', formatDate(a.askedAt)],
                ...(a.givenBy ? ([['Given by', a.givenBy]] as [string, Child][]) : []),
                ...(a.startedAt ? ([['Started', formatDate(a.startedAt)]] as [string, Child][]) : []),
                ...(a.state === 'on' ? ([['Ends', formatDate(a.endsAt!)]] as [string, Child][]) : []),
              ]}
            />
            {a.state === 'over' ? null : (
              <Post action={`/business/agency/clients/${a.id}/end`} csrf={props.csrf}>
                <Button kind="secondary" class="btn-text-bad">
                  {a.state === 'waiting' ? 'Take the request back' : `Stop working for ${a.business}`}
                </Button>
              </Post>
            )}
          </Card>
          <RulesCard />
        </div>
      </div>
    </div>
  );
}

// ---- The business's side ----------------------------------------------------------------------------------

export function AgenciesPage(props: {
  vendor: { id: string; name: string };
  isOwner: boolean;
  owners: string[];
  lines: AccessLine[];
  people: Map<string, Person[]>;
  log: LogLine[];
  /** The access whose form had a problem, and what it was. */
  problem?: { id: string; message: string };
  flash?: string;
  refused?: string;
  csrf: string;
}) {
  const { vendor: v } = props;
  const base = `/business/agencies/${v.id}`;
  const waiting = props.lines.filter((l) => l.state === 'waiting');
  const on = props.lines.filter((l) => l.state === 'on');
  const past = props.lines.filter((l) => l.state === 'over');
  const names = (id: string) => (props.people.get(id) ?? []).filter((p) => p.status === 'active').map((p) => p.name);
  const err = (id: string) => (props.problem?.id === id ? props.problem.message : undefined);
  return (
    <div class="wrap">
      <Crumbs items={[{ name: 'Your listings', href: '/business' }, { name: 'Team', href: `/business/team/${v.id}` }, { name: 'Agencies' }]} />
      <div class="stack stack-sm">
        <h1 class="h1">Agencies</h1>
        <p class="sub">Let an agency do some of {v.name}’s work on NaiView. An owner chooses the tasks and can end it at once.</p>
      </div>
      <Notes flash={props.flash} refused={props.refused} />
      {props.isOwner ? null : <Alert tone="info">Only an owner can answer a request or change access: {props.owners.join(', ') || 'nobody yet'}.</Alert>}
      <div class="two-col">
        <div class="main">
          {waiting.map((a) => (
            <Card label={`Request from ${a.agency}`}>
              <h2 class="h2">
                {a.agency} asks for access <Chip tone="warn">Answer by {formatDate(a.answerBy)}</Chip>
              </h2>
              <p class="p">“{a.reason}”</p>
              <p class="small">
                {a.askedBy}, who proved they work at {a.domain}. Asked {formatDate(a.askedAt)}. They want: {taskList(a.asked).toLowerCase()}.
              </p>
              {props.isOwner ? (
                <form method="post" action={`${base}/${a.id}/approve`} class="stack" novalidate>
                  <CsrfField token={props.csrf} />
                  <TaskBoxes id={`give-${a.id}`} legend="What they can do" tasks={a.asked} picked={[]} error={err(a.id)} />
                  <p class="small">Tick only what you want done. Access lasts {AGENCY.accessDays} days, and you can end it any time.</p>
                  <div class="row">
                    <Button>Allow {a.agency}</Button>
                    <Button kind="secondary" formaction={`${base}/${a.id}/decline`}>
                      Turn {a.agency} down
                    </Button>
                  </div>
                </form>
              ) : null}
            </Card>
          ))}
          {on.map((a) => (
            <Card label={a.agency}>
              <h2 class="h2">
                {a.agency} <Chip tone="ok">Has access</Chip>
              </h2>
              <p class="p">
                {taskList(a.tasks)}. Until {formatDate(a.endsAt!)}.
              </p>
              <p class="small">
                {a.domain} · {plural(names(a.agencyId).length, 'person', 'people')}: {names(a.agencyId).join(', ') || 'nobody'}
              </p>
              {props.isOwner ? (
                <>
                  <div class="row">
                    <Post action={`${base}/${a.id}/renew`} csrf={props.csrf}>
                      <Button kind="secondary">Renew {a.agency} for {AGENCY.accessDays} days</Button>
                    </Post>
                    <Post action={`${base}/${a.id}/end`} csrf={props.csrf}>
                      <Button kind="danger">End {a.agency}’s access now</Button>
                    </Post>
                  </div>
                  <details open={!!err(a.id)}>
                    <summary>Change what {a.agency} can do</summary>
                    <form method="post" action={`${base}/${a.id}/tasks`} class="stack" novalidate>
                      <CsrfField token={props.csrf} />
                      <TaskBoxes id={`tasks-${a.id}`} legend={`Tasks for ${a.agency}`} tasks={TASKS} picked={a.tasks} error={err(a.id)} />
                      <div>
                        <Button kind="secondary">Save tasks for {a.agency}</Button>
                      </div>
                    </form>
                  </details>
                </>
              ) : null}
            </Card>
          ))}
          {waiting.length || on.length ? null : (
            <Card label="No agencies">
              <h2 class="h2">No agency can work on your page</h2>
              <p class="p">
                Ask your agency to sign up at <span class="strong">naiview.com/business/agency</span> and send you a request. It shows here, and every owner gets an email.
              </p>
            </Card>
          )}
          <Log title="What agencies did" note="Every change they make, with the person’s name, and what your owners decided. Kept for 12 months." log={props.log} />
          {past.length ? (
            <Card label="Past agencies">
              <h2 class="h2">Past agencies</h2>
              <ul class="stack stack-sm">
                {past.map((a) => (
                  <li class="row row-between">
                    <span>
                      <span class="strong">{a.agency}</span>
                      <span class="small">
                        {' '}
                        · {a.endedAt ? formatDate(a.endedAt) : ''}
                        {a.startedAt && a.endedHow ? `, ${HOW[a.endedHow]}` : ''}
                      </span>
                    </span>
                    <StateChip a={a} />
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>
        <div class="side">
          <Card label="Never open to an agency">
            <h2 class="h2">Never open to an agency</h2>
            <p class="p">Billing, your team, security, automations, API keys, listing details, and requests from buyers with their contact details.</p>
          </Card>
          <Card label="How agency access works">
            <h2 class="h2">How agency access works</h2>
            <ul class="list">
              <li>It doesn’t use a place on your team.</li>
              <li>Everyone at the agency signs in as themselves, with two-step sign-in on.</li>
              <li>It ends after {AGENCY.accessDays} days unless an owner renews it. We email you {AGENCY.remindDays} days before.</li>
              <li>Nobody at the agency can review your products or vote on your reviews.</li>
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
