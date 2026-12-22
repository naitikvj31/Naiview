/** Screen Y06: “Is this really NaiView?” */
import type { Child } from 'hono/jsx';
import { num } from '../../platform/text';
import { Alert, Button, Card, CsrfField, ErrorSummary, errFor, type FieldError, Icon, KeyValue, LinkButton, TextArea, TextField } from '../../views/ui';
import { ASKS, reportNumber, SCAM, type Verdict } from './domain';

export const PATH = '/trust/is-this-naiview';

const EXAMPLES = ['account@naiview.com', 'offers@naiveiw.com', 'http://naiview.com/r/abc', '+91 98765 43210'];

function Result(props: { v: Verdict | null }) {
  const v = props.v;
  if (!v) return <Alert tone="warn" role="status">You’ve checked a lot from this connection. Try again in an hour.</Alert>;
  const say = (tone: 'ok' | 'warn' | 'bad', title: string, text: Child) => (
    <Alert tone={tone} role="status" title={title}>
      {text}
    </Alert>
  );
  switch (v.kind) {
    case 'staff':
      return say('ok', 'Real', 'This is a NaiView team address. Even so, NaiView never asks for money to change a review.');
    case 'sender':
      return say('ok', 'Real', `NaiView sends ${v.what} from ${v.address}. It never asks for money, a password or a code.`);
    case 'ours-unknown':
      return say('bad', 'Not NaiView', `Nobody at NaiView uses ${v.address}. Don’t reply, and report it below.`);
    case 'lookalike':
      return say('bad', 'Not NaiView', `${v.host} looks like NaiView but isn’t. Don’t click, reply or pay, and report it below.`);
    case 'ours-link':
      return v.https
        ? say('ok', 'Our address', 'This is naiview.com. To be safe, type naiview.com yourself rather than clicking a link.')
        : say('warn', 'Our address, but check it', 'Real NaiView links always start with https. Type naiview.com yourself rather than clicking this one.');
    case 'other':
      return say('bad', 'Not NaiView', `${v.host} isn’t ours. Every real NaiView link and email is on naiview.com.`);
    case 'phone':
      return say('bad', 'Not NaiView', 'NaiView has no phone line, so this number isn’t us. We never call to ask for money, a password or a code.');
    default:
      return say('warn', 'We couldn’t read that', 'Paste an email address, a web link or a phone number.');
  }
}

const NEVER = [
  'Asks for money to remove, hide or improve a review',
  'Sells stars, rankings or awards',
  'Asks for your password or a code',
  'Asks you to pay a person by UPI, a gift card or crypto',
  'Calls you on the phone',
];

export interface ReportValues {
  text: string;
  email: string;
  asked: string[];
}

export function ScamCheckPage(props: { q: string; verdict?: Verdict | null; csrf: string; report: ReportValues; errors: FieldError[]; sent?: number; refused?: string }) {
  const r = props.report;
  return (
    <div class="wrap">
      <div class="stack stack-sm">
        <h1 class="h1">Is this really NaiView?</h1>
        <p class="sub">Scammers copy review sites to charge businesses for “removing bad reviews”. Check here before you reply, click or pay.</p>
      </div>
      <div class="two-col">
        <div class="main">
          <Card label="Check an email, link or phone number" id="check">
            <h2 class="h2">Check an email, link or phone number</h2>
            <form method="get" action={`${PATH}#check`} class="stack" novalidate>
              <TextField id="q" label="Paste what you got" hint="An email address, a web link or a phone number that says it is NaiView." value={props.q} maxlength={500} autocomplete="off" />
              <div>
                <Button icon="search">Check</Button>
              </div>
            </form>
            {props.verdict !== undefined ? <Result v={props.verdict} /> : null}
            <p class="small">
              Try:{' '}
              {EXAMPLES.map((e, i) => (
                <>
                  {i ? ', ' : ''}
                  <a href={`${PATH}?q=${encodeURIComponent(e)}#check`} rel="nofollow">
                    {e}
                  </a>
                </>
              ))}
            </p>
          </Card>
          <Card label="What did they ask for?" class="scam-asks">
            <div class="stack stack-xs">
              <h2 class="h2">What did they ask for?</h2>
              <p class="small">Tick anything that happened. It goes with your report below.</p>
            </div>
            <div class="stack stack-xs">
              {ASKS.map(([k, label]) => (
                <label class="check-inline">
                  <input type="checkbox" name="asked" value={k} form="report-form" checked={r.asked.includes(k)} />
                  <span>{label}</span>
                </label>
              ))}
            </div>
            <div class="scam-alert">
              <Alert tone="bad" title="This is a scam, whoever sent it">
                NaiView never does any of these. Don’t pay or share anything, and report it below.
              </Alert>
            </div>
          </Card>
          <Card label="Report it" id="report">
            <div class="stack stack-xs">
              <h2 class="h2">Report it</h2>
              <p class="small">A person at NaiView reads every report.</p>
            </div>
            {props.sent ? (
              <Alert tone="ok" role="status" title={`Thank you. Your report is ${reportNumber(props.sent)}.`}>
                Keep the number if you write to us about it.
              </Alert>
            ) : null}
            {props.refused ? (
              <Alert tone="bad" role="alert">
                {props.refused}
              </Alert>
            ) : null}
            <ErrorSummary errors={props.errors} />
            <form method="post" action={`${PATH}/report#report`} class="stack" id="report-form" novalidate>
              <CsrfField token={props.csrf} />
              <TextArea
                id="text"
                label="What happened?"
                hint={`${SCAM.reportMin} to ${num(SCAM.reportMax)} characters. Include the sender and what they asked for.`}
                value={r.text}
                error={errFor(props.errors, 'text')}
                rows={5}
                maxlength={SCAM.reportMax}
              />
              <TextField id="email" label="Your email" optional type="email" hint="So a person can write back to you." value={r.email} error={errFor(props.errors, 'email')} maxlength={254} autocomplete="email" inputmode="email" />
              <div>
                <Button icon="flag">Send report</Button>
              </div>
            </form>
          </Card>
        </div>
        <div class="side">
          <Card label="NaiView never">
            <h2 class="h2">NaiView never</h2>
            <ul class="checks checks-never">
              {NEVER.map((t) => (
                <li>
                  <Icon name="x" size={16} />
                  <span>{t}</span>
                </li>
              ))}
            </ul>
          </Card>
          <Card label="Real NaiView contacts">
            <h2 class="h2">Real NaiView contacts</h2>
            <KeyValue
              rows={[
                ['Website', 'naiview.com'],
                ['Email from', '@naiview.com and @invite.naiview.com'],
                ['Phone', 'None. We don’t call.'],
              ]}
            />
            <p class="small">Paying NaiView? Only ever inside your NaiView account, never to a person or by a link someone sends you.</p>
            <LinkButton href="/trust/how-we-check" kind="ghost" iconRight="arrow">
              How we check reviews
            </LinkButton>
          </Card>
        </div>
      </div>
    </div>
  );
}
