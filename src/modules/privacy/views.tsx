/** Screen Y02, your data and privacy, as built: what we keep, a copy to download, and deleting the account. */
import type { FieldError } from '../../platform/forms';
import { formatDate, formatMoment, num } from '../../platform/text';
import { Alert, Button, Card, Crumbs, CsrfField, ErrorSummary, errFor, Icon, LinkButton, RadioList, TextArea, TextField } from '../../views/ui';
import { DeleteWaiting } from '../identity';
import { ASK, ASK_KINDS, askLabel, EXPORT_PARTS, type ExportPart, PART_LABEL, reviewsFate } from './domain';
import type { PrivacyFacts } from './service';

/** What we keep, why, for how long and who sees it. Only what the code really does: the privacy notice says the same. */
const KEEPS: [string, string, string, string][] = [
  ['Your account: name, email, company', 'To sign you in and send your emails', 'Until you delete your account', 'You. Moderators see only the part of your email after the @'],
  ['Your reviews', 'To show buyers what you think', 'Until you or a moderator take them down', 'Everyone, under the name you chose'],
  ['Proof files', 'To check that you use the product', 'Until a moderator decides, never more than 30 days', 'Only the moderator deciding your review'],
  ['Reports you sent', 'To check reviews people flag', 'Kept as our record of the decision', 'Our moderators'],
  ['Helpful votes', 'To order reviews by “Most helpful”', 'Until you take a vote back. Its network and device: 30 days', 'Everyone sees only the counts'],
  ['Sign-in records and device signals', 'To stop fake reviews and account theft', 'Devices: 30 days after you sign out. The rest: until you delete your account', 'Our checks. Never businesses'],
  ['Review drafts you saved', 'To let you finish a review later', '30 days after you last save it', 'Only you'],
  ['Questions you ask and answers you write', 'To help buyers decide', 'Until a moderator removes them or you delete your account. Kept under “Former member” if you keep your reviews', 'Everyone, under the name you chose'],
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
}

export const freshForms = (): PrivacyForms => ({ parts: [...EXPORT_PARTS], keep: 'keep', word: '', downloadErrors: [], deleteErrors: [], askKind: '', askBody: '', askErrors: [] });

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
                {a.ref} · {askLabel(a.kind)}
              </p>
              {a.status === 'open' ? (
                <p class="small">
                  Sent {formatDate(a.createdAt)}. We’ll answer by {formatDate(a.dueAt)}.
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

function Copies(props: { facts: PrivacyFacts; now: Date }) {
  if (!props.facts.copies.length) return null;
  return (
    <div class="stack-sm stack">
      <h3 class="h3">Your copies</h3>
      <ul class="copies">
        {props.facts.copies.map((c) => {
          const live = c.status === 'ready' && c.expiresAt && c.expiresAt > props.now;
          return (
            <li>
              <div class="stack-xs stack">
                <strong>Asked {formatDate(c.createdAt)}</strong>
                <span class="p">
                  {c.status === 'preparing' ? 'Getting it ready. We’ll email you.' : live ? `Ready until ${formatMoment(c.expiresAt!)}` : `The link ended on ${formatDate(c.expiresAt ?? c.createdAt)}`}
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
        </div>
        <div class="side">
          <Rights />
        </div>
      </div>
    </div>
  );
}

/** "Keep my account" from an email link: opening it only asks; the button keeps the account. */
export function KeepPage(props: { at: Date; csrf: string }) {
  return (
    <div class="wrap wrap-confirm">
      <div class="stack-sm stack">
        <h1 class="h1">Keep your account?</h1>
        <p class="sub">We’ll erase it on {formatDate(props.at)} unless you keep it. Keeping it changes nothing else.</p>
      </div>
      <form method="post" action="/account/delete/cancel" class="row">
        <CsrfField token={props.csrf} />
        <Button size="lg">Keep my account</Button>
        <a href="/account/privacy">Not now</a>
      </form>
    </div>
  );
}
