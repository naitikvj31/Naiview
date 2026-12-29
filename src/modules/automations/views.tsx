/** Screens T01 to T04: the list, the recipes, the form, the run log, and the two connections. */
import type { Child } from 'hono/jsx';
import type { FieldError } from '../../platform/forms';
import { formatDate, formatMoment, num } from '../../platform/text';
import { zoneLabel } from '../../platform/zone';
import { Alert, Button, Card, Checkbox, Chip, Crumbs, CsrfField, ErrorSummary, errFor, Icon, KeyValue, LinkButton, SelectField, TextField, type Tone } from '../../views/ui';
import type { ListingRow } from '../catalog';
import { ACTION_NAME, actionsFor, type AutoForm, AUTO, checksLine, RECIPES, thenLine, TRIGGER_HELP, TRIGGER_NAME, WEEKDAYS, whenLine } from './domain';
import type { HookRow, KeyRow } from './connect';
import { type AutomationRow, specOf } from './runs';
import type { RunRow, RunView, StepRow } from './service';
import { type RunState, TRIGGERS } from './tables';

export const baseOf = (l: ListingRow) => `/business/listings/${l.slug}/automations`;

const STATE: Record<RunState, [string, Tone]> = { waiting: ['Waiting', 'blue'], done: ['Done', 'ok'], failed: ['Failed', 'bad'], skipped: ['Skipped', 'neutral'] };
const StateChip = (props: { state: RunState }) => <Chip tone={STATE[props.state][1]}>{STATE[props.state][0]}</Chip>;

const Tick = (props: { icon: 'check' | 'x'; children: Child }) => (
  <li>
    <Icon name={props.icon} size={16} />
    <span>{props.children}</span>
  </li>
);

function Top(props: { l: ListingRow; title: string; sub: string; at?: { name: string; href?: string }[]; flash?: string; refused?: string }) {
  const { l } = props;
  const items = [{ name: 'Your listings', href: '/business' }, { name: l.name, href: `/business/listings/${l.slug}` }, { name: 'Automations', href: baseOf(l) }, ...(props.at ?? [])];
  return (
    <>
      <Crumbs items={items} />
      <div class="stack stack-sm">
        <h1 class="h1">{props.title}</h1>
        <p class="sub">{props.sub}</p>
      </div>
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

// ---- T01 ----------------------------------------------------------------------------------------------------

export function ListPage(props: {
  listing: ListingRow;
  canEdit: boolean;
  rows: AutomationRow[];
  last: Map<string, RunRow>;
  total: number;
  /** The plan's automations, and runs a month. */
  most: number;
  month: { used: number; next: Date; most: number };
  hook?: HookRow;
  orderKey?: KeyRow;
  flash?: string;
  refused?: string;
  csrf: string;
}) {
  const { listing: l, rows } = props;
  const base = baseOf(l);
  const full = props.total >= props.most;
  return (
    <div class="wrap">
      <Top l={l} title="Automations" sub={`What NaiView does for ${l.name} on its own.`} flash={props.flash} refused={props.refused} />
      {props.canEdit ? (
        <div class="row">
          {full ? null : (
            <LinkButton href={`${base}/recipes`} icon="plus">
              New automation
            </LinkButton>
          )}
          <LinkButton href={`${base}/log`} kind="secondary">
            Run log
          </LinkButton>
          <LinkButton href={`${base}/webhooks`} kind="secondary">
            Webhook and order key
          </LinkButton>
        </div>
      ) : (
        <>
          <Alert tone="info">Your role can see automations but not change them. An owner or admin can.</Alert>
          <div>
            <LinkButton href={`${base}/log`} kind="secondary">
              Run log
            </LinkButton>
          </div>
        </>
      )}
      {props.hook?.pausedAt ? (
        <Alert tone="warn" title="Your webhook is paused">
          Automations that call it fail until {props.canEdit ? 'you resume' : 'an owner or admin resumes'} it.
        </Alert>
      ) : null}
      <div class="two-col">
        <div class="main">
          {rows.length ? (
            rows.map((a) => {
              const s = specOf(a);
              const last = props.last.get(a.id);
              const checks = checksLine(s.checks);
              return (
                <Card tag="article">
                  <div class="row row-between row-top">
                    <h2 class="h3">{a.name}</h2>
                    <Chip tone={a.enabled ? 'ok' : 'neutral'}>{a.enabled ? 'On' : 'Off'}</Chip>
                  </div>
                  <KeyValue
                    rows={[
                      ['When', whenLine(s)],
                      ...(checks ? [['Check', checks] as [string, string]] : []),
                      ['Then', thenLine(s)],
                      ...(a.enabled && a.nextAt ? [['Next', formatMoment(a.nextAt)] as [string, string]] : []),
                      ['Last run', last ? <a href={`${base}/log/${last.id}`}>{`${STATE[last.state][0]}, ${formatMoment(last.createdAt)}`}</a> : 'Not yet'],
                    ]}
                  />
                  {props.canEdit ? (
                    <div class="row row-sm">
                      <LinkButton href={`${base}/${a.id}`} kind="secondary" size="sm" label={`Edit ${a.name}`}>
                        Edit
                      </LinkButton>
                      <form method="post" action={`${base}/${a.id}/${a.enabled ? 'off' : 'on'}`}>
                        <CsrfField token={props.csrf} />
                        <Button kind="soft" size="sm" label={`${a.enabled ? 'Turn off' : 'Turn on'} ${a.name}`}>
                          {a.enabled ? 'Turn off' : 'Turn on'}
                        </Button>
                      </form>
                    </div>
                  ) : null}
                </Card>
              );
            })
          ) : (
            <Card>
              <h2 class="h2">No automations yet</h2>
              <p class="p">Start from a recipe and change what you like.</p>
              {props.canEdit ? (
                <div>
                  <LinkButton href={`${base}/recipes`} kind="secondary">
                    See recipes
                  </LinkButton>
                </div>
              ) : null}
            </Card>
          )}
        </div>
        <div class="side">
          <Card>
            <h2 class="h2">This month</h2>
            <KeyValue
              rows={[
                ['Runs', `${num(props.month.used)} of ${num(props.month.most)}`],
                ['Automations', `${props.total} of ${props.most}, on all your pages`],
                ['Counts reset', formatDate(props.month.next)],
              ]}
            />
            <p class="small">Runs over the limit wait for next month. Weekly numbers are skipped instead.</p>
          </Card>
          <Card>
            <h2 class="h2">What they can’t do</h2>
            <ul class="checks checks-never">
              <Tick icon="x">Pick customers by how they feel. Every customer who matches the order rules is asked</Tick>
              <Tick icon="x">Offer anything for a review</Tick>
              <Tick icon="x">Email a customer who said stop, or more than twice in 30 days</Tick>
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}

// ---- T03 ----------------------------------------------------------------------------------------------------

/** `most`: the plan's number, when every one is used. */
export const fullText = (most: number) => `You have ${most} automations, the most your plan allows. Delete one to add another.`;

export function RecipesPage(props: { listing: ListingRow; most: number | null }) {
  const base = baseOf(props.listing);
  return (
    <div class="wrap">
      <Top l={props.listing} title="Recipes" sub="Pick one, check it, turn it on." at={[{ name: 'Recipes' }]} refused={props.most !== null ? fullText(props.most) : undefined} />
      <div class="cards">
        {RECIPES.map((r) => (
          <Card tag="article">
            <h2 class="h3">{r.title}</h2>
            <p class="p">{r.text}</p>
            <div>
              <LinkButton href={`${base}/new?recipe=${r.key}`} kind="secondary" size="sm" label={`Use recipe: ${r.title}`}>
                Use recipe
              </LinkButton>
            </div>
          </Card>
        ))}
      </div>
      <Card>
        <h2 class="h2">Start from nothing</h2>
        <p class="p">Choose what sets it off. You choose the rest on the next page.</p>
        <ul class="link-list">
          {TRIGGERS.map((t) => (
            <li>
              <a href={`${base}/new?when=${t}`}>{TRIGGER_NAME[t]}</a>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

// ---- T02 ----------------------------------------------------------------------------------------------------

/** Checkboxes under one field: several can be ticked. */
function Boxes(props: { id: string; legend: string; hint?: string; options: [string, string][]; chosen: string[]; error?: string }) {
  const by = [props.hint ? `h-${props.id}` : '', props.error ? `e-${props.id}` : ''].filter(Boolean).join(' ') || undefined;
  return (
    <fieldset class="fs" id={`f-${props.id}`} aria-describedby={by}>
      <legend>{props.legend}</legend>
      {props.hint ? (
        <span class="hint" id={`h-${props.id}`}>
          {props.hint}
        </span>
      ) : null}
      <div class="check-stack">
        {props.options.map(([v, t]) => (
          <label class="check">
            <input type="checkbox" name={props.id} value={v} checked={props.chosen.includes(v)} />
            <span>{t}</span>
          </label>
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

const HOURS = Array.from({ length: 24 }, (_, h): [string, string] => [String(h), `${String(h).padStart(2, '0')}:00`]);

export function FormPage(props: {
  listing: ListingRow;
  /** Null for a new one. */
  automation: AutomationRow | null;
  form: AutoForm;
  errors: FieldError[];
  refused?: string;
  team: { id: string; name: string; role: string }[];
  zone: string;
  hook?: HookRow;
  orderKey?: KeyRow;
  flash?: string;
  csrf: string;
}) {
  const { listing: l, form: f, errors: e, automation: a } = props;
  const base = baseOf(l);
  const allowed = actionsFor(f.trigger);
  const canAsk = f.trigger === 'order';
  const timed = f.trigger !== 'weekly' && f.trigger !== 'waiting';
  return (
    <div class="wrap">
      <Top l={l} title={a ? a.name : 'New automation'} sub={TRIGGER_NAME[f.trigger] + '. ' + TRIGGER_HELP[f.trigger]} at={[{ name: a ? 'Edit' : 'New' }]} flash={props.flash} refused={props.refused} />
      <div class="two-col">
        <div class="main">
          <form method="post" action={a ? `${base}/${a.id}` : `${base}/new`} class="stack" novalidate>
            <CsrfField token={props.csrf} />
            <input type="hidden" name="when" value={f.trigger} />
            <ErrorSummary errors={e} />
            <Card label="Name and trigger">
              <TextField id="name" label="Name" hint="3 to 60 characters. Your team sees it." value={f.name} error={errFor(e, 'name')} maxlength={80} autocomplete="off" />
              {f.trigger === 'review' ? (
                <Boxes
                  id="stars"
                  legend="Only these stars"
                  hint="Tick none for every review. If you choose stars, it can only email your team."
                  options={[5, 4, 3, 2, 1].map((n) => [String(n), `${n} ${n === 1 ? 'star' : 'stars'}`])}
                  chosen={f.stars}
                  error={errFor(e, 'stars')}
                />
              ) : null}
              {f.trigger === 'waiting' ? (
                <TextField id="days" label="Days without a reply" hint={`1 to ${AUTO.replyDaysMax}. Reviews already waiting longer than that aren’t sent.`} value={f.days} error={errFor(e, 'days')} inputmode="numeric" maxlength={2} autocomplete="off" />
              ) : null}
              {f.trigger === 'weekly' ? (
                <div class="fields">
                  <SelectField id="weekday" label="Day" options={WEEKDAYS.map((d, i) => [String(i), d])} value={f.weekday} error={errFor(e, 'weekday')} />
                  <SelectField id="hour" label="Hour" hint={`${zoneLabel(props.zone)} time.`} options={HOURS} value={f.hour} error={errFor(e, 'hour')} />
                </div>
              ) : null}
            </Card>
            {canAsk ? (
              <Card label="Only some orders">
                <div class="stack stack-xs">
                  <h2 class="h2">Only some orders</h2>
                  <p class="p">Leave these empty for every order. Only facts about the order can be checked, never how the customer feels.</p>
                </div>
                <div class="fields">
                  <TextField id="min_value" label="Worth at least" hint="A number, like 50." value={f.minValue} error={errFor(e, 'min_value')} inputmode="decimal" maxlength={12} optional autocomplete="off" />
                  <TextField id="currency" label="Currency" hint="3 letters, like USD." value={f.currency} error={errFor(e, 'currency')} maxlength={3} autocomplete="off" />
                  <TextField id="product" label="Item ordered" hint="Exactly as your system sends it." value={f.product} error={errFor(e, 'product')} maxlength={100} optional autocomplete="off" />
                  <TextField id="country" label="Country" hint="2 letters, like IN." value={f.country} error={errFor(e, 'country')} maxlength={2} optional autocomplete="off" />
                </div>
              </Card>
            ) : null}
            {timed ? (
              <Card label="Wait">
                <div class="stack stack-xs">
                  <h2 class="h2">Wait</h2>
                  <p class="p">0 runs it at once. {AUTO.waitDaysMax} days at most.</p>
                </div>
                <div class="fields">
                  <TextField id="wait" label="How long" value={f.wait} error={errFor(e, 'wait')} inputmode="numeric" maxlength={3} autocomplete="off" />
                  <SelectField id="wait_unit" label="Hours or days" options={[['hours', 'Hours'], ['days', 'Days']]} value={f.waitUnit} />
                </div>
                {canAsk ? <p class="small">Review invites also wait for daytime, 10:00 to 19:00 {zoneLabel(props.zone)} time.</p> : null}
              </Card>
            ) : null}
            <Card label="Actions">
              <Boxes id="actions" legend="What it does" hint="Choose one or two." options={allowed.map((k) => [k, ACTION_NAME[k]])} chosen={f.actions} error={errFor(e, 'actions')} />
              <Boxes id="to" legend="Who gets the email" hint="Used only if it emails your team." options={props.team.map((p) => [p.id, `${p.name}, ${p.role}`])} chosen={f.to} error={errFor(e, 'to')} />
              {props.hook ? (
                <p class="small">Your webhook goes to {props.hook.host}.</p>
              ) : (
                <p class="small">
                  To call your own system, <a href={`${base}/webhooks`}>add its address</a> first.
                </p>
              )}
            </Card>
            {canAsk ? (
              <Card label="Before customers are asked">
                <div class="stack stack-xs">
                  <h2 class="h2">Before customers are asked</h2>
                  <p class="p">Needed if it sends review invites.</p>
                </div>
                <Checkbox id="everyone" label="Our system sends every delivered order, not only happy customers." checked={f.everyone} error={errFor(e, 'everyone')} />
                <Checkbox id="permission" label="These customers agreed to get our emails." checked={f.permission} error={errFor(e, 'permission')} />
                <Checkbox id="no_reward" label="We don’t offer money, discounts or gifts for a review." checked={f.noReward} error={errFor(e, 'no_reward')} />
              </Card>
            ) : null}
            <div class="row">
              <Button>{a ? 'Save changes' : 'Save and turn on'}</Button>
              <LinkButton href={base} kind="ghost">
                Cancel
              </LinkButton>
            </div>
          </form>
          {a ? (
            <Card label="Delete">
              <h2 class="h2">Delete this automation</h2>
              <p class="p">Anything still waiting is cancelled. Past runs stay in the log for {AUTO.keepDays} days.</p>
              <form method="post" action={`${base}/${a.id}/delete`}>
                <CsrfField token={props.csrf} />
                <Button kind="danger">Delete automation</Button>
              </form>
            </Card>
          ) : null}
        </div>
        <div class="side">
          {canAsk ? (
            <Card>
              <h2 class="h2">Where orders come from</h2>
              <p class="p">
                {props.orderKey ? 'Your system sends them with your order key.' : 'Your own system sends them. It needs an order key first.'} <a href={`${base}/webhooks#orders`}>{props.orderKey ? 'See the key' : 'Make an order key'}</a>
              </p>
            </Card>
          ) : null}
          <Card>
            <h2 class="h2">Good to know</h2>
            <ul class="checks">
              <Tick icon="check">The same review, order or week never runs an automation twice</Tick>
              <Tick icon="check">Runs already started keep the steps they started with</Tick>
              <Tick icon="check">Turning it off cancels what’s waiting</Tick>
              {canAsk ? <Tick icon="check">Invites use your plan’s monthly review invites, and follow the same rules as ones you send by hand</Tick> : null}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}

// ---- T04 ----------------------------------------------------------------------------------------------------

export function LogPage(props: { listing: ListingRow; rows: RunRow[]; state?: RunState; automation?: AutomationRow; next: string | null }) {
  const { listing: l } = props;
  const base = baseOf(l);
  const q = (state?: string) => {
    const p = new URLSearchParams({ ...(state ? { state } : {}), ...(props.automation ? { automation: props.automation.id } : {}) }).toString();
    return p ? `${base}/log?${p}` : `${base}/log`;
  };
  return (
    <div class="wrap">
      <Top l={l} title="Run log" sub={`Every run${props.automation ? ` of “${props.automation.name}”` : ''} in the last ${AUTO.keepDays} days, newest first.`} at={[{ name: 'Run log' }]} />
      <nav class="tabs" aria-label="Filter runs">
        {([undefined, 'waiting', 'done', 'failed', 'skipped'] as const).map((s) => (
          <a href={q(s)} aria-current={props.state === s ? 'page' : undefined}>
            {s ? STATE[s][0] : 'All'}
          </a>
        ))}
      </nav>
      {props.rows.length ? (
        <Card>
          <div class="tbl-wrap" tabindex={0} role="region" aria-label="Runs">
            <table class="tbl">
              <thead>
                <tr>
                  <th>Automation</th>
                  <th>Started</th>
                  <th>Result</th>
                  <th>Note</th>
                </tr>
              </thead>
              <tbody>
                {props.rows.map((r) => (
                  <tr>
                    <td>
                      <a href={`${base}/log/${r.id}`} aria-label={`${r.name}, ${formatMoment(r.createdAt)}`}>
                        {r.name}
                      </a>
                    </td>
                    <td class="nowrap">{formatMoment(r.createdAt)}</td>
                    <td>
                      <StateChip state={r.state} />
                    </td>
                    <td>{r.note ?? (r.state === 'waiting' && r.nextAt ? `Next step ${formatMoment(r.nextAt)}` : '')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {props.next ? (
            <div class="pager">
              <a href={props.next}>Older runs</a>
            </div>
          ) : null}
        </Card>
      ) : (
        <Card>
          <p class="p">{props.state ? 'No runs like that.' : 'Nothing has run yet.'}</p>
        </Card>
      )}
    </div>
  );
}

function StepCard(props: { step: StepRow }) {
  const s = props.step;
  return (
    <li class="stack stack-xs">
      <div class="row row-between">
        <h3 class="h3">
          {s.n}. {ACTION_NAME[s.kind]}
        </h3>
        <StateChip state={s.state} />
      </div>
      {s.note ? <p class="p">{s.note}</p> : null}
      {s.fix ? (
        <p class="p">
          <strong>Fix:</strong> {s.fix}
        </p>
      ) : null}
      <p class="small">
        {[s.tries > 1 ? `${s.tries} tries` : '', s.state === 'waiting' && s.nextAt ? `${s.tries ? 'Next try' : 'Due'} ${formatMoment(s.nextAt)}` : '', s.doneAt ? formatMoment(s.doneAt) : ''].filter(Boolean).join(' · ')}
      </p>
    </li>
  );
}

export function RunPage(props: { listing: ListingRow; view: RunView; canEdit: boolean; exists: boolean; flash?: string; csrf: string }) {
  const { listing: l, view: v } = props;
  const base = baseOf(l);
  const r = v.run;
  const checks = checksLine(r.spec.checks);
  return (
    <div class="wrap">
      <Top l={l} title={r.name} sub={`Set off on ${formatMoment(r.createdAt)}.`} at={[{ name: 'Run log', href: `${base}/log` }, { name: 'Run' }]} flash={props.flash} />
      <div class="two-col">
        <div class="main">
          <Card>
            <div class="row row-between">
              <h2 class="h2">Steps</h2>
              <StateChip state={r.state} />
            </div>
            {r.note ? <p class="p">{r.note}</p> : null}
            <ol class="stack">
              {v.steps.map((s) => (
                <StepCard step={s} />
              ))}
            </ol>
            {props.canEdit && props.exists && r.state === 'failed' ? (
              <form method="post" action={`${base}/log/${r.id}/retry`}>
                <CsrfField token={props.csrf} />
                <Button kind="secondary">Try the failed step again</Button>
                <p class="small">Steps that worked aren’t repeated.</p>
              </form>
            ) : null}
          </Card>
        </div>
        <div class="side">
          <Card>
            <h2 class="h2">This run</h2>
            <KeyValue
              rows={[
                ['When', whenLine(r.spec)],
                ...(checks ? [['Check', checks] as [string, string]] : []),
                ...(v.order ? [['Order', v.order] as [string, string]] : []),
                ...(r.finishedAt ? [['Finished', formatMoment(r.finishedAt)] as [string, string]] : []),
                ['Deleted from the log', formatDate(new Date(r.createdAt.getTime() + AUTO.keepDays * 86_400_000))],
              ]}
            />
            {props.canEdit && props.exists ? <a href={`${base}/${r.automationId}`}>Edit the automation</a> : null}
          </Card>
        </div>
      </div>
    </div>
  );
}

// ---- Webhook and order key ----------------------------------------------------------------------------------

const Once = (props: { what: string; value: string }) => (
  <Alert tone="warn" title={`Copy your ${props.what} now`} role="status">
    <p class="mail-text">
      <code>{props.value}</code>
    </p>
    <p>We show it once. If you lose it, replace it.</p>
  </Alert>
);

export function ConnectPage(props: {
  listing: ListingRow;
  hook?: HookRow;
  orderKey?: KeyRow;
  url: string;
  urlError?: string;
  siteUrl: string;
  now: Date;
  /** Shown in this answer only. */
  secret?: string;
  newKey?: string;
  flash?: string;
  refused?: string;
  csrf: string;
}) {
  const { listing: l, hook: h, orderKey: k } = props;
  const base = `${baseOf(l)}/webhooks`;
  const Post = (p: { to: string; label: string; kind?: 'secondary' | 'danger' | 'primary' }) => (
    <form method="post" action={`${base}/${p.to}`}>
      <CsrfField token={props.csrf} />
      <Button kind={p.kind ?? 'secondary'} size="sm">
        {p.label}
      </Button>
    </form>
  );
  const overlap = (until: Date | null) => (until && until > props.now ? <p class="small">The one before it works until {formatMoment(until)}.</p> : null);
  return (
    <div class="wrap">
      <Top l={l} title="Webhook and order key" sub="Connect your own system: we call it, or it tells us an order was delivered." at={[{ name: 'Webhook and order key' }]} flash={props.flash} refused={props.refused} />
      <p class="p">
        <a href="/help/webhooks">How webhooks work, with code to check the signature</a>. To read reviews and send invites from your system, see <a href="/developers">the API</a>.
      </p>
      <Card id="webhook">
        <div class="row row-between">
          <h2 class="h2">Your webhook</h2>
          {h ? <Chip tone={h.pausedAt ? 'warn' : 'ok'}>{h.pausedAt ? 'Paused' : 'On'}</Chip> : null}
        </div>
        <p class="p">We send a signed call to this address when an automation says so. One address for {l.name}.</p>
        {props.secret ? <Once what="signing secret" value={props.secret} /> : null}
        <form method="post" action={base} class="stack" novalidate>
          <CsrfField token={props.csrf} />
          <TextField id="url" label="Address" type="url" hint="Starts with https:// and can be reached from the internet." value={props.url} error={props.urlError} maxlength={600} autocomplete="off" placeholder="https://hooks.yourcompany.example/naiview" />
          <div>
            <Button>{h ? 'Save address' : 'Add webhook'}</Button>
          </div>
        </form>
        {h ? (
          <>
            {overlap(h.prevUntil)}
            <div class="row row-sm">
              <Post to="test" label="Send a test" />
              <Post to={h.pausedAt ? 'resume' : 'pause'} label={h.pausedAt ? 'Resume webhook' : 'Pause webhook'} />
              <Post to="secret" label="Replace signing secret" />
              <Post to="remove" label="Remove webhook" kind="danger" />
            </div>
          </>
        ) : null}
      </Card>
      <Card id="orders">
        <h2 class="h2">Order key</h2>
        <p class="p">Your system uses it to say an order was delivered, so an automation can ask that customer for a review.</p>
        {props.newKey ? <Once what="order key" value={props.newKey} /> : null}
        {k ? (
          <>
            <KeyValue rows={[['Key', `Ends in ${k.last4}`], ['Made', formatDate(k.createdAt)], ['Last order', k.usedAt ? formatMoment(k.usedAt) : 'None yet']]} />
            {overlap(k.prevUntil)}
            <div class="row row-sm">
              <Post to="key" label="Replace order key" />
              <Post to="key/stop" label="Stop order key" kind="danger" />
            </div>
          </>
        ) : (
          <div>
            <Post to="key" label="Make an order key" kind="primary" />
          </div>
        )}
        <p class="small">
          Send it to <code>POST {props.siteUrl}/hooks/orders</code> in an <code>Authorization: Bearer</code> header. A customer’s name and email are encrypted, and deleted once nobody is waiting to be asked, {AUTO.customerDays} days at most.
        </p>
      </Card>
    </div>
  );
}
