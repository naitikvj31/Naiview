/** The API keys page and the developer page. The developer page is printed from the same definitions the routes use. */
import type { Child } from 'hono/jsx';
import type { FieldError } from '../../platform/forms';
import { formatDate, formatMoment, listText } from '../../platform/text';
import { HOOK_TIMEOUT_MS } from '../../platform/webhooks';
import { Alert, Button, Card, Checkbox, Chip, Crumbs, CsrfField, ErrorSummary, errFor, LinkButton, Stat, TextField } from '../../views/ui';
import { AUTO } from '../automations';
import type { ListingRow } from '../catalog';
import { anchorOf, type Endpoint, ENDPOINTS } from './contract';
import { API, type KeyForm, PROBLEMS, type Retry, SCOPE_LABEL } from './domain';
import type { ApiKeyRow } from './keys';
import { fieldsOf } from './openapi';
import { SCOPES } from './tables';

export function PickBusinessPage(props: { businesses: { vendorId: string; name: string }[] }) {
  return (
    <div class="wrap wrap-narrow">
      <Crumbs items={[{ name: 'Your listings', href: '/business' }, { name: 'API keys' }]} />
      <h1 class="h1">Choose a business</h1>
      <Card>
        <ul class="list">
          {props.businesses.map((b) => (
            <li>
              <a href={`/business/api/${b.vendorId}`}>API keys for {b.name}</a>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

// ---- D01: keys ----------------------------------------------------------------------------------------------

function KeyRow(props: { k: ApiKeyRow; base: string; by: string | null; now: Date; csrf: string }) {
  const { k } = props;
  const Post = (p: { to: string; label: string; kind: 'secondary' | 'danger' }) => (
    <form method="post" action={`${props.base}/keys/${k.id}/${p.to}`}>
      <CsrfField token={props.csrf} />
      <Button kind={p.kind} size="sm">
        {p.label}
      </Button>
    </form>
  );
  return (
    <tr id={`k-${k.id}`}>
      <td>
        <span class="strong">{k.name}</span>
        {props.by ? null : (
          <div>
            <Chip tone="warn">Its maker left the team</Chip>
            <p class="small">They may still have this key. Replace it, then stop using the old one.</p>
          </div>
        )}
      </td>
      <td>
        Ends in <code>{k.last4}</code>
        {k.prevUntil && k.prevUntil > props.now ? <div class="small">The one before it works until {formatMoment(k.prevUntil)}.</div> : null}
      </td>
      <td>{listText(k.scopes.map((s, i) => (i ? SCOPE_LABEL[s][0].toLowerCase() : SCOPE_LABEL[s][0])))}</td>
      <td>{k.usedAt ? formatMoment(k.usedAt) : 'Not yet'}</td>
      <td>
        {formatDate(k.createdAt)}
        {props.by ? <div class="small">by {props.by}</div> : null}
      </td>
      <td>
        <div class="row row-sm">
          <Post to="replace" label={`Replace ${k.name}`} kind="secondary" />
          <Post to="stop" label={`Stop ${k.name}`} kind="danger" />
        </div>
      </td>
    </tr>
  );
}

export function KeysPage(props: {
  business: string;
  base: string;
  rows: ApiKeyRow[];
  listings: ListingRow[];
  /** Everyone on the team now, by user id. */
  team: Map<string, string>;
  now: Date;
  siteUrl: string;
  form: KeyForm;
  errors: FieldError[];
  /** Shown in this answer only. */
  made?: { name: string; key: string };
  flash?: string;
  refused?: string;
  csrf: string;
}) {
  const scopesError = errFor(props.errors, 'scopes');
  const lastUsed = props.rows.reduce<Date | null>((at, k) => (k.usedAt && (!at || k.usedAt > at) ? k.usedAt : at), null);
  const first = props.listings[0];
  return (
    <div class="wrap">
      <Crumbs items={[{ name: 'Your listings', href: '/business' }, { name: 'API keys' }]} />
      <div class="row row-between row-top">
        <div class="stack stack-sm">
          <h1 class="h1">API keys</h1>
          <p class="sub">Let your own system read {props.business}’s reviews and leads, send invites and report conversions.</p>
        </div>
        <div class="row row-sm">
          <LinkButton href="/developers#errors" kind="secondary">
            Errors and retries
          </LinkButton>
          <LinkButton href="/developers" kind="secondary" iconRight="arrow">
            API docs
          </LinkButton>
        </div>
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
      {props.made ? (
        <Alert tone="teal" title={`Copy the key for ${props.made.name} now. We don’t show it again.`}>
          <code class="code">{props.made.key}</code>
        </Alert>
      ) : null}
      <div class="cards cards-stats">
        <Stat label="Keys" value={`${props.rows.length} of ${API.keysPerBusiness}`} note={props.rows.length < API.keysPerBusiness ? 'You can make more' : 'Stop one to make another'} />
        <Stat label="Limit" value={`${API.perMinute} a minute`} note="For each key" />
        <Stat label="Last call" value={lastUsed ? formatMoment(lastUsed) : 'None yet'} note="With any of your keys" />
      </div>
      <div class="two-col">
        <div class="main">
          {props.rows.length ? (
            <Card id="keys">
              <h2 class="h2">Your keys</h2>
              <div class="tbl-wrap">
                <table class="tbl">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Key</th>
                      <th>Can</th>
                      <th>Last used</th>
                      <th>Made</th>
                      <th>
                        <span class="visually-hidden">Change</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {props.rows.map((k) => (
                      <KeyRow k={k} base={props.base} by={(k.createdBy && props.team.get(k.createdBy)) || null} now={props.now} csrf={props.csrf} />
                    ))}
                  </tbody>
                </table>
              </div>
              <p class="small">Making or replacing a key needs two-step sign-in. Stopping one works at once.</p>
            </Card>
          ) : null}
          {props.rows.length < API.keysPerBusiness ? (
            <Card id="new">
              <h2 class="h2">Make a key</h2>
              <ErrorSummary errors={props.errors} />
              <form method="post" action={props.base} class="stack" novalidate>
                <CsrfField token={props.csrf} />
                <TextField id="name" label="What will use it" hint="Only your team sees this, like “CRM” or “Online shop”." value={props.form.name} error={errFor(props.errors, 'name')} maxlength={API.nameMax} autocomplete="off" />
                <fieldset class="stack stack-sm" id="f-scopes" tabindex={-1} aria-describedby={scopesError ? 'e-scopes' : undefined}>
                  <legend class="label">What it may do</legend>
                  {SCOPES.map((s) => (
                    <Checkbox id={`scope-${s.replace(':', '-')}`} name="scopes" value={s} label={SCOPE_LABEL[s][0]} hint={SCOPE_LABEL[s][1]} checked={props.form.scopes.includes(s)} />
                  ))}
                  {scopesError ? (
                    <p class="err" id="e-scopes">
                      {scopesError}
                    </p>
                  ) : null}
                </fieldset>
                <p class="small">Tick only what the system needs. Making a key needs two-step sign-in.</p>
                <div>
                  <Button>Make key</Button>
                </div>
              </form>
            </Card>
          ) : null}
          {first ? (
            <Card id="quickstart">
              <h2 class="h2">Quickstart</h2>
              <p class="p">Your newest reviews of {first.name}, with the key in your shell as NAIVIEW_KEY:</p>
              <div class="preview tbl-wrap" tabindex={0} role="region" aria-label="A first call">
                <pre>
                  <code>{`curl "${props.siteUrl}/v1/listings/${first.id}/reviews?limit=5" \\\n  -H "Authorization: Bearer $NAIVIEW_KEY"`}</code>
                </pre>
              </div>
              <p class="small">Every answer has the overall rating and the filter you used, so you can always show both beside a filtered list.</p>
            </Card>
          ) : null}
        </div>
        <div class="side">
          <Card>
            <h2 class="h2">Use it safely</h2>
            <ul class="list">
              <li>Keep it on your server, never in a web page or an app.</li>
              <li>Replace it when someone who has seen it leaves.</li>
              <li>A key opens only {props.business}’s listings.</li>
            </ul>
          </Card>
          {props.listings.length ? (
            <Card id="ids">
              <h2 class="h2">Listing ids</h2>
              <p class="p">The API asks for these.</p>
              <dl class="stack stack-sm">
                {props.listings.map((l) => (
                  <div>
                    <dt class="strong">{l.name}</dt>
                    <dd>
                      <code class="code">{l.id}</code>
                    </dd>
                  </div>
                ))}
              </dl>
            </Card>
          ) : null}
          {props.listings.length ? (
            <Card id="webhooks">
              <h2 class="h2">Webhooks</h2>
              <p class="p">To hear about new reviews and requests as they happen, add a webhook in each listing’s automations.</p>
              <ul class="list">
                {props.listings.map((l) => (
                  <li>
                    <a href={`/business/listings/${l.slug}/automations/webhooks`}>Webhook for {l.name}</a>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}

// ---- The developer page ---------------------------------------------------------------------------------------

function Code(props: { title: string; text: string }) {
  return (
    <>
      <h4 class="h4">{props.title}</h4>
      <div class="preview tbl-wrap" tabindex={0} role="region" aria-label={props.title}>
        <pre>
          <code>{props.text}</code>
        </pre>
      </div>
    </>
  );
}

const pretty = (v: unknown) => JSON.stringify(v, null, 2);

/** A call to copy. The key comes from the shell, so it is never pasted into a file or a chat by mistake. */
function curlFor(site: string, e: Endpoint): string {
  const lines = [`curl${e.body ? ' -X POST' : ''} "${site}${e.example.path}"`, '-H "Authorization: Bearer $NAIVIEW_KEY"'];
  if (e.body) lines.push('-H "Idempotency-Key: $(uuidgen)"', '-H "Content-Type: application/json"', `-d '${pretty(e.example.body)}'`);
  return lines.join(' \\\n  ');
}

function EndpointCard(props: { id: string; e: Endpoint; site: string }) {
  const { id, e } = props;
  const fields = [...fieldsOf(e.params, 'address'), ...fieldsOf(e.query, 'query'), ...(e.body ? fieldsOf(e.body, 'body') : [])];
  return (
    <Card id={anchorOf(id)} label={e.title}>
      <h3 class="h3">{e.title}</h3>
      <p class="p">
        <code>
          {e.method.toUpperCase()} {e.path}
        </code>
      </p>
      <p class="p">{e.about}</p>
      <p class="small">
        Scope: <code>{e.scope}</code>
        {e.problems.length ? <> · Its own errors: {e.problems.map((p, i) => <>{i ? ', ' : ''}<a href={`#${anchorOf(p)}`}>{p}</a></>)}</> : null}
      </p>
      {fields.length ? (
        <div class="tbl-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>Field</th>
                <th>Where</th>
                <th>What it is</th>
              </tr>
            </thead>
            <tbody>
              {fields.map((f) => (
                <tr>
                  <td>
                    <code>{f.name}</code>
                  </td>
                  <td>
                    {f.place}
                    {f.required ? ', required' : ''}
                  </td>
                  <td>{f.words}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <Code title={`Call: ${e.title.toLowerCase()}`} text={curlFor(props.site, e)} />
      <Code title={`Answer (${e.status}): ${e.title.toLowerCase()}`} text={pretty(e.example.answer)} />
    </Card>
  );
}

const RETRY: Record<Retry, string> = { no: 'No', wait: 'After the wait', yes: 'Yes, a few times' };
const Section = (props: { id: string; title: string; children: Child }) => (
  <section class="stack" id={props.id} aria-label={props.title}>
    <h2 class="h2">{props.title}</h2>
    {props.children}
  </section>
);
const PARTS = [['start', 'Getting started'], ['keys', 'Keys'], ['endpoints', 'Endpoints'], ['requests', 'Limits and repeats'], ['errors', 'Errors'], ['webhooks', 'Webhooks']] as const;

export function DevelopersPage(props: { siteUrl: string }) {
  const site = props.siteUrl;
  const all = Object.entries(ENDPOINTS) as [string, Endpoint][];
  return (
    <div class="wrap">
      <Crumbs items={[{ name: 'For businesses', href: '/for-businesses' }, { name: 'Developers' }]} />
      <div class="stack stack-sm">
        <h1 class="h1">NaiView API</h1>
        <p class="sub">Read your reviews and leads, send review invites and report conversions from your own system.</p>
      </div>
      <nav class="row row-sm" aria-label="On this page">
        {PARTS.map(([id, name]) => (
          <a href={`#${id}`}>{name}</a>
        ))}
      </nav>

      <Section id="start" title="Getting started">
        <Card>
          <ol class="steps-list">
            <li>
              Claim your listing, then open <a href="/business/api">API keys</a>. Owners and admins with two-step sign-in can make one.
            </li>
            <li>Copy the key when it shows, and your listing’s id from the same page.</li>
            <li>Put the key in your shell or your server’s secrets, and make your first call.</li>
          </ol>
          <Code title="Your first call" text={`export NAIVIEW_KEY="nvsk_your_key"\n\n${curlFor(site, ENDPOINTS.get_listing)}`} />
          <p class="p">
            Everything is JSON over https. Times are in UTC. The version is in the address: we may add fields to <code>/v1</code>, so ignore ones you don’t know, but we don’t rename or remove them.
          </p>
          <p class="p">
            The whole API is also an <a href="/developers/openapi.json">OpenAPI 3.1 file</a>, for tools that read one.
          </p>
        </Card>
      </Section>

      <Section id="keys" title="Keys">
        <Card>
          <ul class="list">
            <li>
              Send the key in every call: <code>Authorization: Bearer nvsk_…</code>. Nothing else lets a call in, not even being signed in.
            </li>
            <li>Keep it on a server. Anyone who has it can do what it may do.</li>
            <li>A key opens your own claimed listings. Everything else answers 404.</li>
            <li>We show it once and keep only a hash of it, so we can’t send it to you again.</li>
            <li>Replace a key any time. The old one works for {API.overlapHours} more hours, so you can switch without a break. Stopping a key works at once.</li>
            <li>Keys stop if your business loses its listing or its team, or while no owner’s account can sign in.</li>
          </ul>
          <div class="tbl-wrap">
            <table class="tbl">
              <thead>
                <tr>
                  <th>Scope</th>
                  <th>What it allows</th>
                </tr>
              </thead>
              <tbody>
                {SCOPES.map((s) => (
                  <tr>
                    <td>
                      <code>{s}</code>
                    </td>
                    <td>{SCOPE_LABEL[s][1]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </Section>

      <Section id="endpoints" title="Endpoints">
        {all.map(([id, e]) => (
          <EndpointCard id={id} e={e} site={site} />
        ))}
      </Section>

      <Section id="requests" title="Limits and repeats">
        <Card>
          <ul class="list">
            <li>
              Each key can make {API.perMinute} requests a minute. Every answer to a working key says where you are: <code>RateLimit-Limit</code>, <code>RateLimit-Remaining</code> and <code>RateLimit-Reset</code>, in seconds.
            </li>
            <li>
              Lists come {API.pageDefault} at a time, {API.pageMax} at most. Send <code>next_cursor</code> as <code>cursor</code> until it is null.
            </li>
            <li>
              Every POST needs an <code>Idempotency-Key</code>: a new random value for each new request. If no answer comes back, send the same request with the same key. It can’t happen twice: for {API.replayHours} hours you get the first answer again, marked <code>Idempotent-Replayed: true</code>.
            </li>
            <li>A refused request changes nothing and isn’t kept, so you can fix it and use the same key.</li>
            <li>
              After {API.badKeysPerMinute} wrong keys in a minute from one network, wrong keys from it get 429 for {API.slowdownSec / 60} minutes. Working keys aren’t slowed.
            </li>
          </ul>
        </Card>
      </Section>

      <Section id="errors" title="Errors">
        <Card>
          <p class="p">
            Errors are <code>application/problem+json</code> (RFC 9457). Check <code>code</code>: it never changes, while the words may. A 422 lists every field to fix in <code>errors</code>. If you write to support, send the <code>request_id</code>.
          </p>
          <ul class="list">
            <li>An error never holds a key, another business’s data or anything about our own systems.</li>
            <li>Another business’s ids answer 404, the same as ids that don’t exist, so ids can’t be tested.</li>
          </ul>
          <Code title="An error" text={pretty({ type: `${site}/developers#invalid-fields`, title: PROBLEMS.invalid_fields.title, status: 422, detail: PROBLEMS.invalid_fields.fix, code: 'invalid_fields', request_id: '4k7m2q9xwz3h', errors: [{ field: 'stars', message: 'Use a whole number from 1 to 5.' }] })} />
          <div class="tbl-wrap">
            <table class="tbl">
              <thead>
                <tr>
                  <th>Status</th>
                  <th>Code</th>
                  <th>What to do</th>
                  <th>Try again?</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(PROBLEMS).map(([code, p]) => (
                  <tr id={anchorOf(code)}>
                    <td>{p.status}</td>
                    <td>
                      <code>{code}</code>
                    </td>
                    <td>
                      {p.title}. {p.fix}
                    </td>
                    <td>{RETRY[p.retry]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </Section>

      <Section id="webhooks" title="Webhooks">
        <Card>
          <p class="p">
            Instead of asking again and again, let us call you: when a review goes live, waits for a reply or has a decision, a buyer sends a request, you earn an award or keep a promise, or a week ends. Add an address in your listing’s Automations, then choose “Call your webhook”.
          </p>
          <ul class="list">
            <li>
              Each call is a signed POST. Answer with a 2xx code within {HOOK_TIMEOUT_MS / 1000} seconds, and do the work after.
            </li>
            <li>
              A failed call is tried {AUTO.hookAfterMin.length} times over {AUTO.hookAfterMin.at(-1)! / 60} hours. Then the webhook pauses and we email the owners.
            </li>
            <li>
              The same event keeps its <code>id</code>. Skip one you’ve seen.
            </li>
          </ul>
          <Code title="Check a signature (Node.js)" text={CHECK_SIGNATURE} />
          <p class="p">
            <a href="/help/webhooks">See what a webhook call looks like</a>, and how to tell us an order was delivered.
          </p>
        </Card>
      </Section>
    </div>
  );
}

const CHECK_SIGNATURE = `import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';

const secret = process.env.NAIVIEW_WEBHOOK_SECRET;

// The header is t=<seconds>,v1=<signature>. While a secret is being
// replaced there are two v1 values, and either may match.
export function isFromNaiView(header, body, secret) {
  const parts = header.split(',').map((p) => p.split('='));
  const time = parts.find(([k]) => k === 't')?.[1];
  if (!time || Math.abs(Date.now() / 1000 - Number(time)) > 300) return false;
  const want = createHmac('sha256', secret).update(time + '.' + body).digest();
  return parts
    .filter(([k]) => k === 'v1')
    .some(([, v]) => {
      const got = Buffer.from(v, 'hex');
      return got.length === want.length && timingSafeEqual(got, want);
    });
}

createServer(async (req, res) => {
  // Check the raw body, before any JSON parsing.
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = Buffer.concat(chunks).toString('utf8');
  const ok = isFromNaiView(req.headers['naiview-signature'] ?? '', body, secret);
  res.writeHead(ok ? 200 : 401).end();
  if (ok) console.log(JSON.parse(body).type);
}).listen(8080);`;
