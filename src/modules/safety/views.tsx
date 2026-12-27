/** Screen Y06: “Is this really NaiView?” */
import type { Child } from 'hono/jsx';
import { num } from '../../platform/text';
import { Alert, Button, Card, CsrfField, ErrorSummary, errFor, type FieldError, type HumanAsk, HumanCheck, Icon, KeyValue, LinkButton, RadioList, TextArea, TextField } from '../../views/ui';
import { ASKS, GRIEVANCE, GRIEVANCE_TOPICS, type GrievanceForm, reportNumber, SCAM, type Verdict } from './domain';
import { SEC_REPORT, SECURITY_REPORT_PATH, type SecurityReportForm } from './security-domain';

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

export const GRIEVANCE_PATH = '/trust/grievance';
export const GRIEVANCE_EMAIL = 'grievance@naiview.com';

export interface GrievanceSent {
  caseId: string;
  maskedEmail: string;
  due: string;
}

export function GrievancePage(props: {
  officer: string | null; csrf: string; form: GrievanceForm; errors: FieldError[]; sent?: GrievanceSent; refused?: string; human?: HumanAsk;
}) {
  const f = props.form;
  return (
    <div class="wrap">
      <div class="stack stack-sm">
        <h1 class="h1">Complain to our Grievance Officer</h1>
        <p class="sub">About a review or reply, your personal data, or a decision on your account. You get a case number by email at once, and a decision within {GRIEVANCE.days} days.</p>
      </div>
      <div class="two-col">
        <div class="main">
          <Card label="Send a grievance" id="grievance">
            <h2 class="h2">Send a grievance</h2>
            {props.sent ? (
              <Alert tone="ok" role="status" title={`Thank you. Your case is ${props.sent.caseId}.`}>
                We emailed {props.sent.maskedEmail} to confirm. Our decision comes by {props.sent.due}.
              </Alert>
            ) : null}
            {props.refused ? (
              <Alert tone="bad" role="alert">
                {props.refused}
              </Alert>
            ) : null}
            <ErrorSummary errors={props.errors} />
            <form method="post" action={`${GRIEVANCE_PATH}#grievance`} class="stack" id="grievance-form" novalidate>
              <CsrfField token={props.csrf} />
              <RadioList id="topic" legend="What is it about?" options={GRIEVANCE_TOPICS.map(([k, t]) => [k, t])} value={f.topic} error={errFor(props.errors, 'topic')} />
              <TextField id="link" label="Link to it" optional hint="The NaiView page it’s about, if there is one." value={f.link} error={errFor(props.errors, 'link')} maxlength={300} inputmode="url" autocomplete="off" />
              <TextArea
                id="body"
                label="What happened, and what should we do?"
                hint={`${GRIEVANCE.bodyMin} to ${num(GRIEVANCE.bodyMax)} characters.`}
                value={f.body}
                error={errFor(props.errors, 'body')}
                rows={6}
                maxlength={GRIEVANCE.bodyMax}
              />
              <TextField id="name" label="Your name" value={f.name} error={errFor(props.errors, 'name')} maxlength={80} autocomplete="name" />
              <TextField id="email" label="Your email" type="email" hint="For the case number and our decision." value={f.email} error={errFor(props.errors, 'email')} maxlength={254} autocomplete="email" inputmode="email" />
              {props.human ? <HumanCheck {...props.human} why="Many complaints are coming from this network, so we check you’re a person first." /> : null}
              <div>
                <Button icon="mail">Send to the Grievance Officer</Button>
              </div>
            </form>
          </Card>
        </div>
        <div class="side">
          <Card label="Grievance Officer">
            <h2 class="h2">Grievance Officer</h2>
            <KeyValue
              rows={[
                ...(props.officer ? [['Name', props.officer] as [string, string]] : []),
                ['Email', GRIEVANCE_EMAIL],
                ['Case number', 'Within 24 hours, by email'],
                ['Decision', `Within ${GRIEVANCE.days} days`],
              ]}
            />
          </Card>
          <Card label="Faster for one review">
            <h2 class="h2">Faster for one review</h2>
            <p class="p">Use “Report this review” under it. A moderator looks at reports first, often the same day.</p>
            <p class="p">For a copy of your data or to delete your account, use your privacy page.</p>
            <LinkButton href="/account/privacy" kind="ghost" iconRight="arrow">
              Your data and privacy
            </LinkButton>
          </Card>
          <Card label="If you disagree">
            <h2 class="h2">If you disagree</h2>
            <p class="p">You can appeal our decision to the Grievance Appellate Committee at gac.gov.in within 30 days.</p>
            <p class="p">About your personal data, you can also complain to the Data Protection Board of India.</p>
          </Card>
        </div>
      </div>
    </div>
  );
}

export interface SecuritySent {
  caseId: string;
  due: string;
}

/** The trust center's form for security problems (J10). */
export function SecurityReportPage(props: { csrf: string; form: SecurityReportForm; errors: FieldError[]; sent?: SecuritySent; refused?: string }) {
  const f = props.form;
  return (
    <div class="wrap">
      <div class="stack stack-sm">
        <h1 class="h1">Report a security problem</h1>
        <p class="sub">Found a weakness in NaiView? Tell us here. A person on our security team reads every report and, if you leave an email, replies within {SEC_REPORT.answerWorkingDays} working days.</p>
      </div>
      <div class="two-col">
        <div class="main">
          <Card label="Send a report" id="report">
            <h2 class="h2">Send a report</h2>
            {props.sent ? (
              <Alert tone="ok" role="status" title={`Thank you. Your case is ${props.sent.caseId}.`}>
                If you left an email, we’ve sent the case number there and will reply by {props.sent.due}.
              </Alert>
            ) : null}
            {props.refused ? (
              <Alert tone="bad" role="alert">
                {props.refused}
              </Alert>
            ) : null}
            <ErrorSummary errors={props.errors} />
            <form method="post" action={`${SECURITY_REPORT_PATH}#report`} class="stack" id="security-form" novalidate>
              <CsrfField token={props.csrf} />
              <TextField id="title" label="The problem in one line" hint="Like “Stored script in a business name field”." value={f.title} error={errFor(props.errors, 'title')} maxlength={SEC_REPORT.titleMax} autocomplete="off" />
              <TextArea
                id="body"
                label="What you found"
                hint={`The steps to see it, what you expected and what happened. Leave out other people’s data. ${SEC_REPORT.bodyMin} to ${num(SEC_REPORT.bodyMax)} characters.`}
                value={f.body}
                error={errFor(props.errors, 'body')}
                rows={8}
                maxlength={SEC_REPORT.bodyMax}
              />
              <TextField id="place" label="Page or URL" optional hint="Where it happens, if it’s one place." value={f.place} error={errFor(props.errors, 'place')} maxlength={SEC_REPORT.placeMax} autocomplete="off" />
              <TextField id="email" label="Your email" optional type="email" hint="For the case number and our reply." value={f.email} error={errFor(props.errors, 'email')} maxlength={254} autocomplete="email" inputmode="email" />
              <div>
                <Button icon="mail">Send the report</Button>
              </div>
            </form>
          </Card>
        </div>
        <div class="side">
          <Card label="Before you test">
            <h2 class="h2">Before you test</h2>
            <ul class="list">
              <li>Use only accounts you own, and don’t open, change or delete other people’s data.</li>
              <li>Don’t slow down or break the service, and don’t send spam.</li>
              <li>Keep the details private until we’ve fixed it.</li>
            </ul>
            <p class="p">We won’t take legal action against research done this way. We don’t pay rewards for reports.</p>
          </Card>
          <Card label="Other ways to reach us">
            <h2 class="h2">Other ways to reach us</h2>
            <p class="p">Email security@naiview.com. For a scam using our name, use “Is this really NaiView?” instead.</p>
            <LinkButton href={PATH} kind="ghost" iconRight="arrow">
              Check a message
            </LinkButton>
          </Card>
        </div>
      </div>
    </div>
  );
}
