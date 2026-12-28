/** Screen Y02, your data and privacy, as built: what we keep, a copy to download, and deleting the account. */
import type { FieldError } from '../../platform/forms';
import { formatDate, formatMoment, maskEmail, num } from '../../platform/text';
import { StatusPage } from '../../views/errors';
import { Alert, Button, Card, Crumbs, CsrfField, ErrorSummary, errFor, FileField, Icon, KeyValue, LinkButton, RadioList, TextArea, TextField } from '../../views/ui';
import { DeleteWaiting } from '../identity';
import type { CheckView } from './emailed-desk';
import { ASK, ASK_KINDS, askLabel, DELETION, EMAILED, EXPORT_PARTS, type ExportPart, fileSize, isNomineeKind, NOMINEE, NOMINEE_KINDS, PART_LABEL, reviewsFate } from './domain';
import type { PrivacyFacts } from './service';

/** What we keep, why, for how long and who sees it. Only what the code really does: the privacy notice says the same. */
const KEEPS: [string, string, string, string][] = [
  ['Your account: name, email, company, language', 'To sign you in and send your emails', 'Until you delete your account', 'You. Moderators see only the part of your email after the @'],
  ['Your reviews', 'To show buyers what you think', 'Until you or a moderator take them down', 'Everyone, under the name you chose'],
  ['Proof files', 'To check that you use the product', 'Until a moderator decides, never more than 30 days', 'Only the moderator deciding your review'],
  ['Reports you sent', 'To check reviews people flag', 'Kept as our record of the decision', 'Our moderators'],
  ['Helpful votes', 'To order reviews by “Most helpful”', 'Until you take a vote back. Its network and device: 30 days', 'Everyone sees only the counts'],
  ['Sign-in records and device signals', 'To stop fake reviews and account theft', 'Devices: 30 days after you sign out. The rest: until you delete your account', 'Our checks. Never businesses'],
  ['Your nominee, if you name one', 'So they can use your data rights if you die or can’t act for yourself', 'Until you remove them or they say no', 'Only you and our privacy team'],
  ['Privacy requests you send us', 'To answer them', 'One year after our answer', 'Our privacy team'],
  ['Review drafts you saved', 'To let you finish a review later', '30 days after you last save it', 'Only you'],
  ['Questions you ask and answers you write', 'To help buyers decide', 'Until a moderator removes them or you delete your account. Kept under “Former member” if you keep your reviews', 'Everyone, under the name you chose'],
  ['An order a business told us was delivered: your first name, email and order number', 'To ask you for a review once, when the business set that up', 'Name and email: until you’re asked or won’t be, 60 days at most. The rest: 90 days', 'The business that sent it'],
  ['Review invites a business sent you', 'To send the invite and tell if a review came from it', '30 days after the invite ends', 'The business that invited you: whether you opened it and reviewed'],
];

export interface PrivacyForms {
  parts: ExportPart[];
  keep: string;
  word: string;
  downloadErrors: FieldError[];
  deleteErrors: FieldError[];
  /** A request turned down before the code step, such as too many copies. */
  downloadNote?: string;
  askKind: string;
  askBody: string;
  askErrors: FieldError[];
  askNote?: string;
  nomineeName: string;
  nomineeEmail: string;
  nomineeErrors: FieldError[];
}

export const freshForms = (): PrivacyForms => ({
  parts: [...EXPORT_PARTS], keep: 'keep', word: '', downloadErrors: [], deleteErrors: [], askKind: '', askBody: '', askErrors: [], nomineeName: '', nomineeEmail: '', nomineeErrors: [],
});

function AskCard(props: { facts: PrivacyFacts; forms: PrivacyForms; csrf: string }) {
  const f = props.forms;
  return (
    <Card id="ask" label="Ask us about your data">
      <div>
        <h2 class="h2">Ask us about your data</h2>
        <p class="p">For anything you can’t do on this page. We answer within {ASK.days} days, by email and here.</p>
      </div>
      {props.facts.asks.length ? (
        <ul class="job-rows stack stack-sm">
          {props.facts.asks.map((a) => (
            <li>
              <p class="p strong">
                {a.ref} · {isNomineeKind(a.kind) ? `As a nominee: ${askLabel(a.kind)}` : askLabel(a.kind)}
              </p>
              {a.status === 'open' && isNomineeKind(a.kind) && !a.proofAt ? (
                <p class="small">
                  We need proof before we can act. <a href={`/account/privacy/requests/${a.ref}/proof`}>Send proof for {a.ref}</a>
                </p>
              ) : a.status === 'open' ? (
                <p class="small">
                  Sent {formatDate(a.arrivedAt ?? a.createdAt)}. We’ll answer by {formatDate(a.dueAt)}.
                </p>
              ) : (
                <p class="small pre">
                  Answered {a.answeredAt ? formatDate(a.answeredAt) : ''}: {a.answer}
                </p>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      <form method="post" action="/account/privacy/ask" class="stack" novalidate>
        <CsrfField token={props.csrf} />
        <ErrorSummary errors={f.askErrors} />
        {f.askNote ? <Alert tone="warn">{f.askNote}</Alert> : null}
        <RadioList id="kind" legend="What would you like us to do?" options={ASK_KINDS.map(([k, l]): [string, string] => [k, l])} value={f.askKind} error={errFor(f.askErrors, 'kind')} />
        <TextArea
          id="body"
          label="Tell us more"
          hint={`What it is and where you saw it. ${ASK.bodyMin} to ${num(ASK.bodyMax)} characters.`}
          value={f.askBody}
          error={errFor(f.askErrors, 'body')}
          rows={5}
          maxlength={ASK.bodyMax}
        />
        <div>
          <Button>Send request</Button>
        </div>
      </form>
    </Card>
  );
}

function NomineeCard(props: { facts: PrivacyFacts; forms: PrivacyForms; csrf: string }) {
  const n = props.facts.nominee;
  const f = props.forms;
  return (
    <Card id="nominee" label="Your nominee">
      <div>
        <h2 class="h2">Your nominee</h2>
        <p class="p">If you die or can’t act for yourself, the person you name can ask us to delete your account or send them a copy of your data. We ask them for proof first.</p>
      </div>
      {n ? (
        <>
          {f.nomineeErrors.length ? <Alert tone="warn">{f.nomineeErrors.map((e) => e.message).join(' ')}</Alert> : null}
          <KeyValue rows={[['Name', n.name], ['Email', maskEmail(n.email)], ['Named', formatDate(n.namedAt)]]} />
          <form method="post" action="/account/privacy/nominee/remove" class="stack">
            <CsrfField token={props.csrf} />
            <p class="small">To name someone else, remove them first.</p>
            <div>
              <Button kind="secondary">Remove nominee</Button>
            </div>
          </form>
        </>
      ) : (
        <form method="post" action="/account/privacy/nominee" class="stack" novalidate>
          <CsrfField token={props.csrf} />
          <ErrorSummary errors={f.nomineeErrors} />
          <TextField id="nomineeName" label="Their full name" value={f.nomineeName} error={errFor(f.nomineeErrors, 'nomineeName')} maxlength={NOMINEE.nameMax} autocomplete="off" />
          <TextField id="nomineeEmail" type="email" label="Their email" hint="We email them once to say you named them, with a link to say no." value={f.nomineeEmail} error={errFor(f.nomineeErrors, 'nomineeEmail')} autocomplete="off" />
          <div>
            <Button>Name nominee</Button>
          </div>
        </form>
      )}
    </Card>
  );
}

/** Copies the desk made for this person as someone else's nominee. */
function NomineeCopies(props: { facts: PrivacyFacts; now: Date }) {
  if (!props.facts.nomineeCopies.length) return null;
  return (
    <Card id="nominee-copies" label="Copies for you as a nominee">
      <h2 class="h2">Copies for you as a nominee</h2>
      <ul class="copies">
        {props.facts.nomineeCopies.map((c) => {
          const live = c.status === 'ready' && c.expiresAt && c.expiresAt > props.now;
          return (
            <li>
              <div class="stack-xs stack">
                <strong>Made {formatDate(c.createdAt)}</strong>
                <span class="p">{c.status === 'preparing' ? 'Getting it ready.' : live ? `Ready until ${formatMoment(c.expiresAt!)}` : `The link ended on ${formatDate(c.expiresAt ?? c.createdAt)}`}</span>
              </div>
              {live ? (
                <LinkButton href={`/account/privacy/copies/${c.id}`} kind="secondary" icon="download" label={`Download the copy made ${formatDate(c.createdAt)}`}>
                  Download
                </LinkButton>
              ) : null}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function Copies(props: { facts: PrivacyFacts; now: Date }) {
  if (!props.facts.copies.length) return null;
  return (
    <div class="stack-sm stack">
      <h3 class="h3">Your copies</h3>
      <ul class="copies">
        {props.facts.copies.map((c) => {
          const live = !c.toUserId && !c.byLink && c.status === 'ready' && c.expiresAt && c.expiresAt > props.now;
          if (c.toUserId) {
            return (
              <li>
                <div class="stack-xs stack">
                  <strong>Made for your nominee {formatDate(c.createdAt)}</strong>
                  <span class="p">Your nominee sent us proof, so we made a copy only they can download. Not you? Write to privacy@naiview.com today.</span>
                </div>
              </li>
            );
          }
          return (
            <li>
              <div class="stack-xs stack">
                <strong>Asked {formatDate(c.createdAt)}</strong>
                <span class="p">
                  {c.byLink ? 'Sent as a link to your email address.' : c.status === 'preparing' ? 'Getting it ready. We’ll email you.' : live ? `Ready until ${formatMoment(c.expiresAt!)}` : `The link ended on ${formatDate(c.expiresAt ?? c.createdAt)}`}
                </span>
              </div>
              {live ? (
                <LinkButton href={`/account/privacy/copies/${c.id}`} kind="secondary" icon="download">
                  Download
                </LinkButton>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function DownloadCard(props: { facts: PrivacyFacts; forms: PrivacyForms; csrf: string; now: Date }) {
  const f = props.forms;
  return (
    <Card id="download">
      <div>
        <h2 class="h2">Download your data</h2>
        <p class="p">One ZIP file. We email you when it’s ready, within 24 hours. You can ask twice in 30 days.</p>
      </div>
      <ErrorSummary errors={f.downloadErrors} />
      {props.facts.askAgainOn ? (
        <Alert tone="info">You’ve asked twice in 30 days. You can ask again on {formatDate(props.facts.askAgainOn)}.</Alert>
      ) : (
        <form method="post" action="/account/privacy/download" class="stack" novalidate>
          <CsrfField token={props.csrf} />
          <fieldset class="fs" id="f-parts" aria-describedby={errFor(f.downloadErrors, 'parts') ? 'e-parts' : undefined}>
            <legend>What to include</legend>
            <div class="check-stack">
              {EXPORT_PARTS.map((p) => (
                <label class="check">
                  <input type="checkbox" name="part" value={p} checked={f.parts.includes(p)} />
                  <span>{PART_LABEL[p][0]}</span>
                </label>
              ))}
            </div>
            {errFor(f.downloadErrors, 'parts') ? (
              <span class="err" id="e-parts">
                <Icon name="alert" size={14} />
                {errFor(f.downloadErrors, 'parts')}
              </span>
            ) : null}
          </fieldset>
          {f.downloadNote ? <Alert tone="warn">{f.downloadNote}</Alert> : null}
          <div class="row privacy-actions">
            <Button icon="download">Request download</Button>
            <span class="small">We’ll ask you to confirm it’s you first.</span>
          </div>
        </form>
      )}
      <Copies facts={props.facts} now={props.now} />
    </Card>
  );
}

function DeleteCard(props: { facts: PrivacyFacts; forms: PrivacyForms; csrf: string }) {
  const { facts, forms: f } = props;
  const live = facts.liveReviews;
  return (
    <Card id="delete">
      <div>
        <h2 class="h2">Delete your account</h2>
        <p class="p">We erase it 30 days after you confirm. Until then, sign in and choose Keep my account.</p>
      </div>
      {facts.ownedAlone.length ? (
        <Alert tone="warn" title={`You’re the only owner of ${facts.ownedAlone.join(', ')} on NaiView`}>
          <p>
            Deleting your account would leave the business page with no one in charge. Hand it over first: on <a href="/business/team">your team page</a>, make someone an admin,
            then make them the owner.
          </p>
        </Alert>
      ) : (
        <form method="post" action="/account/privacy/delete" class="stack" novalidate>
          <CsrfField token={props.csrf} />
          <ErrorSummary errors={f.deleteErrors} />
          {live > 0 ? (
            <RadioList
              id="keep"
              legend={live === 1 ? 'Your published review' : `Your ${live} published reviews`}
              hint={live === 1 ? 'It helps other buyers, so you can leave it up without your name.' : 'They help other buyers, so you can leave them up without your name.'}
              options={[
                ['keep', live === 1 ? 'Keep it, under the name “Former member”' : 'Keep them, under the name “Former member”'],
                ['delete', live === 1 ? 'Delete it too' : 'Delete them too'],
              ]}
              value={f.keep}
              error={errFor(f.deleteErrors, 'keep')}
            />
          ) : null}
          <TextField id="word" label="Type DELETE to confirm" value={f.word} autocomplete="off" maxlength={20} error={errFor(f.deleteErrors, 'word')} class="field-word" />
          <div class="row privacy-actions">
            <Button kind="danger" icon="trash">
              Delete my account
            </Button>
            <span class="small">We’ll ask you to confirm it’s you first.</span>
          </div>
        </form>
      )}
    </Card>
  );
}

function Rights() {
  return (
    <Card>
      <h2 class="h2">Your rights</h2>
      <ul class="checklist small-list">
        <li>
          <Icon name="check" size={16} />
          See, correct, download or delete your data
        </li>
        <li>
          <Icon name="check" size={16} />
          Take back any choice as easily as you gave it
        </li>
        <li>
          <Icon name="check" size={16} />
          Name a nominee to use these rights if you die or can’t act for yourself
        </li>
        <li>
          <Icon name="check" size={16} />
          Ask us on this page or at privacy@naiview.com. We reply within 15 days
        </li>
        <li>
          <Icon name="check" size={16} />
          Not happy with our answer? Complain to your data protection authority: in India, the Data Protection Board
        </li>
      </ul>
      <div class="link-list">
        <a href="/account#emails">
          Email choices <Icon name="arrow" size={16} />
        </a>
        <a href="/privacy/choices">
          Visit tags <Icon name="arrow" size={16} />
        </a>
        <a href="/privacy">
          Privacy notice <Icon name="arrow" size={16} />
        </a>
      </div>
    </Card>
  );
}

export function PrivacyPage(props: { facts: PrivacyFacts; forms: PrivacyForms; flash?: string; csrf: string; now: Date }) {
  const { facts } = props;
  return (
    <div class="wrap wrap-narrow">
      {props.flash ? (
        <Alert tone="ok" role="status">
          {props.flash}
        </Alert>
      ) : null}
      <div class="stack-sm stack">
        <Crumbs items={[{ name: 'Your account', href: '/account' }, { name: 'Your data and privacy' }]} />
        <h1 class="h1">Your data and privacy</h1>
        <p class="sub">See what we keep about you, take a copy of it, or delete your account.</p>
      </div>
      {facts.deletion ? <DeleteWaiting at={facts.deletion.at} keepNote={reviewsFate(facts.deletion.keepReviews, facts.liveReviews) ?? undefined} csrf={props.csrf} /> : null}
      <div class="two-col">
        <div class="main">
          <Card>
            <div>
              <h2 class="h2">What we keep</h2>
              <p class="p">Only what we need, each part for a reason and a set time.</p>
            </div>
            <div class="tbl-wrap keep-table">
              <table class="tbl">
                <thead>
                  <tr>
                    <th scope="col">What</th>
                    <th scope="col">Why</th>
                    <th scope="col">How long</th>
                    <th scope="col">Who sees it</th>
                  </tr>
                </thead>
                <tbody>
                  {KEEPS.map(([w, y, l, s]) => (
                    <tr>
                      <th scope="row">{w}</th>
                      <td>{y}</td>
                      <td>{l}</td>
                      <td>{s}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <dl class="keep-list">
              {KEEPS.map(([w, y, l, s]) => (
                <div>
                  <dt>{w}</dt>
                  <dd>
                    {y}. {l}.
                  </dd>
                  <dd>Who sees it: {s}.</dd>
                </div>
              ))}
            </dl>
          </Card>
          <DownloadCard facts={facts} forms={props.forms} csrf={props.csrf} now={props.now} />
          {facts.deletion ? null : <DeleteCard facts={facts} forms={props.forms} csrf={props.csrf} />}
          <AskCard facts={facts} forms={props.forms} csrf={props.csrf} />
          <NomineeCard facts={facts} forms={props.forms} csrf={props.csrf} />
          <NomineeCopies facts={facts} now={props.now} />
        </div>
        <div class="side">
          <Rights />
        </div>
      </div>
    </div>
  );
}

/** "Keep my account" from an email link: opening it only asks; the button keeps the account. */
export function KeepPage(props: { at: Date; action: string; back?: string; csrf: string }) {
  return (
    <div class="wrap wrap-confirm">
      <div class="stack-sm stack">
        <h1 class="h1">Keep your account?</h1>
        <p class="sub">We’ll erase it on {formatDate(props.at)} unless you keep it. Keeping it changes nothing else.</p>
      </div>
      <form method="post" action={props.action} class="row">
        <CsrfField token={props.csrf} />
        <Button size="lg">Keep my account</Button>
        {props.back ? <a href={props.back}>Not now</a> : null}
      </form>
    </div>
  );
}

export function KeptPage() {
  return (
    <StatusPage icon="check" tone="teal" title="Your account is kept">
      <p class="sub">We won’t delete it. Nothing else changed, and we’ve emailed you to say so.</p>
    </StatusPage>
  );
}

/** One page for every link that was used, replaced or timed out, so it says nothing about the account. */
export function LinkEndedPage() {
  return (
    <StatusPage icon="clock" tone="warn" title="This link has ended">
      <p class="sub">It was used already, a newer one replaced it, or its time ran out. If you still need something done with your data, email privacy@naiview.com.</p>
    </StatusPage>
  );
}

/** Someone who can't sign in says whether the request emailed to us is theirs (B22). */
export function CheckPage(props: { v: Extract<CheckView, { state: 'open' }>; token: string; keep: string; errors: FieldError[]; problem?: string; csrf: string }) {
  const { v } = props;
  const del = v.kind === 'emailed_delete';
  return (
    <div class="wrap wrap-narrow stack stack-lg">
      <div class="stack-sm stack">
        <h1 class="h1">Is this request yours?</h1>
        <p class="sub">{del ? 'Someone emailed us to delete your NaiView account.' : 'Someone emailed us for a copy of your NaiView data.'} We do nothing until you say yes here.</p>
      </div>
      <ErrorSummary errors={props.errors} />
      {props.problem ? <Alert tone="warn">{props.problem}</Alert> : null}
      <Card>
        <KeyValue rows={[['Request', v.ref], ['Asked for', askLabel(v.kind)], ['We got it', formatDate(v.arrivedAt)]]} />
        <form method="post" action={`/privacy/request/${props.token}`} class="stack" novalidate>
          <CsrfField token={props.csrf} />
          {del && v.liveReviews > 0 ? (
            <RadioList
              id="keep"
              legend={v.liveReviews === 1 ? 'Your published review' : `Your ${v.liveReviews} published reviews`}
              options={[
                ['keep', v.liveReviews === 1 ? 'Keep it, under the name “Former member”' : 'Keep them, under the name “Former member”'],
                ['delete', v.liveReviews === 1 ? 'Delete it too' : 'Delete them too'],
              ]}
              value={props.keep}
              error={errFor(props.errors, 'keep')}
            />
          ) : null}
          <p class="p">
            {del
              ? `If you say yes, a second person on our team checks it. Then we email you the date, ${DELETION.graceDays} days later, with a link to keep the account until then.`
              : `If you say yes, we email a link to this same address. It works once, for ${EMAILED.copyHours} hours. Our staff can’t open the copy.`}
          </p>
          <div class="row">
            <Button name="answer" value="yes" kind={del ? 'danger' : undefined}>
              {del ? 'Yes, delete my account' : 'Yes, send my copy'}
            </Button>
            <Button name="answer" value="no" kind="secondary">
              This wasn’t me
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}

const ANSWERED: Record<'copy' | 'delete' | 'not_me' | 'signin', [string, string]> = {
  copy: ['We’re getting your copy ready', 'We’ll email you a link to download it, within 24 hours.'],
  delete: ['We have your yes', 'A second person on our team checks the request. When they approve it, we email you the date your account goes and a link to keep it.'],
  not_me: ['Thanks for telling us', 'We closed the request and did nothing with your account. If someone may be reading your email, change its password.'],
  signin: ['You can sign in again', 'Your account isn’t banned any more, so we didn’t go ahead. Sign in, and ask from Your data and privacy.'],
};

export function CheckAnsweredPage(props: { kind: keyof typeof ANSWERED }) {
  const [title, text] = ANSWERED[props.kind];
  return (
    <StatusPage icon="check" tone="teal" title={title} actions={props.kind === 'signin' ? <LinkButton href="/signin?next=/account/privacy">Sign in</LinkButton> : null}>
      <p class="sub">{text}</p>
    </StatusPage>
  );
}

/** Opening the link shows this page; only the button uses it up, so a mail scanner that opens links can't. */
export function CopyLinkPage(props: { token: string; until: Date; size: number; csrf: string }) {
  return (
    <div class="wrap wrap-confirm">
      <div class="stack-sm stack">
        <h1 class="h1">Download your data</h1>
        <p class="sub">
          One ZIP file, {fileSize(props.size)}. This link works once, until {formatMoment(props.until)}. We delete the file as soon as you download it.
        </p>
      </div>
      <form method="post" action={`/privacy/copy/${props.token}`} class="row">
        <CsrfField token={props.csrf} />
        <Button size="lg" icon="download">
          Download the ZIP file
        </Button>
      </form>
    </div>
  );
}

/** Someone named as a nominee asks us to act. */
export function NomineeAskPage(props: { email: string; kind: string; body: string; errors: FieldError[]; csrf: string }) {
  return (
    <div class="wrap wrap-narrow stack stack-lg">
      <div class="stack-sm stack">
        <h1 class="h1">Act as someone’s nominee</h1>
        <p class="sub">If someone named you as their nominee and has died or can’t act for themselves, you can ask us to delete their NaiView account or send you a copy of their data.</p>
      </div>
      <Card>
        <form method="post" action="/account/privacy/act-as-nominee" class="stack" novalidate>
          <CsrfField token={props.csrf} />
          <ErrorSummary errors={props.errors} />
          <TextField id="theirEmail" type="email" label="The email address of their NaiView account" value={props.email} error={errFor(props.errors, 'theirEmail')} autocomplete="off" />
          <RadioList id="kind" legend="What would you like us to do?" options={NOMINEE_KINDS.map(([k, l]): [string, string] => [k, l])} value={props.kind} error={errFor(props.errors, 'kind')} />
          <TextArea id="body" label="Anything we should know (optional)" value={props.body} error={errFor(props.errors, 'body')} rows={4} maxlength={NOMINEE.bodyMax} />
          <p class="small">Next, we email you a link to send proof, such as a death certificate. We reply within {NOMINEE.replyDays} days of getting it.</p>
          <div>
            <Button>Send request</Button>
          </div>
        </form>
      </Card>
    </div>
  );
}

/** The same page whether or not that account named them, so nobody can test which addresses have accounts. */
export function NomineeSentPage(props: { email: string }) {
  return (
    <StatusPage icon="mail" tone="teal" title="Request sent" actions={<LinkButton href="/account/privacy#ask" kind="secondary">Your requests</LinkButton>}>
      <p class="sub">If {props.email} named you as its nominee, we’ve emailed you how to send proof, and the request is on your privacy page. If you get no email, that account didn’t name your email address.</p>
    </StatusPage>
  );
}

export function NomineeDeclinePage(props: { token: string; done: boolean; current: boolean; csrf: string }) {
  if (props.done || !props.current) {
    return (
      <StatusPage icon="check" tone="teal" title="You’re not their nominee">
        <p class="sub">We’ve deleted your name and email from their account and told them, so they can name someone else.</p>
      </StatusPage>
    );
  }
  return (
    <StatusPage icon="user" tone="teal" title="Stop being a nominee?">
      <p class="sub">Someone named you as their nominee on NaiView. If you say no, we delete your name and email from their account and let them know.</p>
      <form method="post" action="/privacy/nominee/decline">
        <CsrfField token={props.csrf} />
        <input type="hidden" name="t" value={props.token} />
        <Button>I don’t want to be a nominee</Button>
      </form>
    </StatusPage>
  );
}

export function NomineeProofPage(props: { ref: string; kind: string; proofAt: Date | null; answered: boolean; error?: string; csrf: string }) {
  return (
    <div class="wrap wrap-narrow stack stack-lg">
      <div class="stack-sm stack">
        <h1 class="h1">Send proof for {props.ref}</h1>
        <p class="sub">{askLabel(props.kind)}. Before we act, we need proof that the person has died or can’t act for themselves, such as a death certificate or a court or medical document.</p>
      </div>
      {props.answered ? (
        <Alert tone="info">We’ve answered this request. Its answer is on your privacy page.</Alert>
      ) : (
        <Card>
          {props.proofAt ? <Alert tone="ok">We got your proof on {formatDate(props.proofAt)}. Send another file only to replace it.</Alert> : null}
          <form method="post" action={`/account/privacy/requests/${props.ref}/proof`} class="stack" enctype="multipart/form-data" novalidate>
            <CsrfField token={props.csrf} />
            <ErrorSummary errors={props.error ? [{ field: 'proof', message: props.error }] : []} />
            <FileField id="proof" label="Proof file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" hint="PDF, JPG or PNG, up to 5 MB. Only our privacy team can open it, and we delete it once we answer." error={props.error} />
            <div>
              <Button icon="upload">Send proof</Button>
            </div>
          </form>
        </Card>
      )}
    </div>
  );
}
