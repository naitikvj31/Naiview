/** Support access (Y05) for a business's team: owners let support look, for one case and a set time, and see every page support opened. */
import type { FieldError } from '../../platform/forms';
import { formatMoment } from '../../platform/text';
import { Alert, Button, Card, Chip, Crumbs, CsrfField, ErrorSummary, errFor, LinkButton, RadioList, SelectField } from '../../views/ui';
import type { AccessPage, LogLine } from './access';
import { ACCESS, ACCESS_AREA_LABEL, ACCESS_AREAS } from './domain';

const area = (a: string) => (ACCESS_AREA_LABEL[a] ?? a).toLowerCase();
const hoursLabel = (h: number) => (h === 1 ? '1 hour' : `${h} hours`);
const names = (list: string[]) => (list.length < 2 ? (list[0] ?? 'an owner') : `${list.slice(0, -1).join(', ')} or ${list.at(-1)}`);

function Line(props: { line: LogLine }) {
  const l = props.line;
  const [text, sub] =
    l.kind === 'start'
      ? [`${l.by} let support see ${area(l.area)} for case ${l.ref}`, `${formatMoment(l.at)}, until ${formatMoment(l.endsAt)}`]
      : l.kind === 'page'
        ? [`${l.by} from support opened ${l.page}`, formatMoment(l.at)]
        : [l.how === 'owner' ? 'An owner ended access' : 'Access ended when its time was up', formatMoment(l.at)];
  return (
    <li>
      <span class="strong">{text}</span>
      <br />
      <span class="small">{sub}</span>
    </li>
  );
}

export function SupportAccessPage(props: { p: AccessPage; done?: string; refused?: string; errors: FieldError[]; values: Record<string, string>; csrf: string }) {
  const { p, values: v } = props;
  const base = `/business/support-access/${p.vendor.id}`;
  return (
    <div class="wrap">
      <Crumbs items={[{ name: 'Your listings', href: '/business' }, { name: 'Team', href: `/business/team/${p.vendor.id}` }, { name: 'Support access' }]} />
      <div class="stack stack-sm">
        <h1 class="h1">Support access</h1>
        <p class="sub">You decide if NaiView support can look at {p.vendor.name}’s account, what they see and for how long.</p>
      </div>
      {props.done ? (
        <Alert tone="ok" role="status">
          {props.done}
        </Alert>
      ) : null}
      {props.refused ? (
        <Alert tone="bad" role="alert">
          {props.refused}
        </Alert>
      ) : null}
      <ErrorSummary errors={props.errors} />
      <div class="two-col">
        <div class="main">
          {p.ask ? (
            <Alert tone="warn" title={`${p.ask.by} from NaiView support asked to look`}>
              Case {p.ask.ref}: “{p.ask.subject}”. They need to see {area(p.ask.area)}.
            </Alert>
          ) : null}
          {p.active ? (
            <Card label="Access now">
              <h2 class="h2">
                Access now <Chip tone="warn">On</Chip>
              </h2>
              <p class="p">
                Support can see {area(p.active.area)} for case {p.active.ref} until {formatMoment(p.active.endsAt)}. {p.active.by} allowed it.
              </p>
              {p.isOwner ? (
                <form method="post" action={`${base}/end`}>
                  <CsrfField token={props.csrf} />
                  <Button kind="danger">End access now</Button>
                </form>
              ) : (
                <p class="small">Only an owner can end it early: {names(p.owners)}.</p>
              )}
            </Card>
          ) : (
            <Card label="Give support access">
              <h2 class="h2">Give support access</h2>
              <p class="small">Nobody from NaiView can see your account right now.</p>
              {!p.isOwner ? (
                <p class="p">Only an owner can give access. Ask {names(p.owners)}.</p>
              ) : !p.cases.length ? (
                <>
                  <p class="p">Access is for an open support case, so support knows why they are looking.</p>
                  <div>
                    <LinkButton href={`/support/new?as=business&b=${p.vendor.id}`} kind="secondary" icon="mail">
                      Contact support
                    </LinkButton>
                  </div>
                </>
              ) : (
                <form method="post" action={`${base}/give`} class="stack" novalidate>
                  <CsrfField token={props.csrf} />
                  <SelectField
                    id="case"
                    label="Support case"
                    options={p.cases.map((c): [string, string] => [c.ref, `${c.ref} · ${c.subject}`])}
                    placeholder="Choose…"
                    value={v.case ?? p.ask?.ref ?? (p.cases.length === 1 ? p.cases[0]!.ref : '')}
                    error={errFor(props.errors, 'case')}
                  />
                  <RadioList id="area" legend="What support can see" options={ACCESS_AREAS} value={v.area ?? p.ask?.area ?? ''} error={errFor(props.errors, 'area')} />
                  <RadioList id="hours" legend="For how long" options={ACCESS.hours.map((h): [string, string] => [String(h), hoursLabel(h)])} value={v.hours ?? '1'} error={errFor(props.errors, 'hours')} />
                  <p class="small">Support can only look. They can’t change anything or sign in as you.</p>
                  <div>
                    <Button>Give access</Button>
                  </div>
                </form>
              )}
            </Card>
          )}
          <Card label="What support did">
            <h2 class="h2">What support did</h2>
            <p class="small">Every page support opens, as it happens. Kept for 12 months.</p>
            {p.log.length ? (
              <ol class="stack stack-sm">
                {p.log.map((l) => (
                  <Line line={l} />
                ))}
              </ol>
            ) : (
              <p class="p">Nothing yet.</p>
            )}
          </Card>
        </div>
        <div class="side">
          <Card label="Never shown to support">
            <h2 class="h2">Never shown to support</h2>
            <p class="p">Even with access: card and bank details, your customers’ emails and phone numbers, and reviewers’ details and proof.</p>
          </Card>
          <Card label="How support access works">
            <h2 class="h2">How support access works</h2>
            <ul class="list">
              <li>NaiView staff can’t see your account unless an owner allows it.</li>
              <li>Access ends by itself, after {ACCESS.hours.at(-1)} hours at most.</li>
              <li>Support sees “Viewing {p.vendor.name} with permission” and can’t sign in as you.</li>
              <li>Every owner gets an email when access starts and when it ends.</li>
            </ul>
            <div>
              <LinkButton href={`/business/security/${p.vendor.id}`} kind="secondary" icon="lock">
                Company security
              </LinkButton>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

export function AccessChooser(props: { businesses: { vendorId: string; name: string }[] }) {
  return (
    <div class="wrap wrap-narrow">
      <h1 class="h1">Support access</h1>
      <p class="sub">Choose the business.</p>
      <Card>
        <nav class="link-list" aria-label="Businesses">
          {props.businesses.map((b) => (
            <a href={`/business/support-access/${b.vendorId}`}>{b.name}</a>
          ))}
        </nav>
      </Card>
    </div>
  );
}
