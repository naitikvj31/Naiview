/** Screens B06 (write a review), the sent page, My reviews, reports (K04), and the review card used on product pages. */
import type { Child } from 'hono/jsx';
import type { FieldError } from '../../platform/forms';
import { langAttr } from '../../platform/lang';
import { formatDate, formatMonth, num, plural } from '../../platform/text';
import { known, t, tn, tx } from '../../platform/words';
import {
  Alert, Bar, Button, Card, Checkbox, Chip, Crumbs, CsrfField, ErrorSummary, errFor, Icon, KeyValue, LinkButton, LogoTile, Own, RadioList, Segmented,
  SelectField, Stars, Stat, TextArea, TextField,
} from '../../views/ui';
import {
  APPEAL_MAX, APPEAL_MIN, COMPANY_SIZE, describeFile, DISPLAY, DURATION, FREQUENCY, INDUSTRY, labelOf, NEED_ANSWERS, PARTS, REPORT_MAX, REPORT_MIN, REPORT_REASON_TEXT, type ReviewForm,
  RELATIONSHIP, ROLES, STAR_WORDS, STEPS, type StepError, starsDisagree, THUMB_ANSWERS, writingSuggestions, FEATURE_THUMBS_MAX,
  proofOf, reportPriority, REQUEST, reviewRef, EDIT_REASON_OPTS, EDIT_WINDOW_DAYS, EDITS_ALLOWED, type EditForm, STARS_AFTER_REPLY_DAYS, BADGE_RULES, COPY_NOTE, partsDown, type ReviewPart,
} from './domain';
import { EXTRA_CHOICES, type ExtraAnswer, extraAnswerText, type ExtraQuestion } from './question-rules';
import type { EditRow, EditState } from './edits';
import { needName, type NeedRow } from '../catalog';
import type { DecisionView } from './moderation';
import type { ProofRow } from './proofs';
import type { BadgeView, ReviewerHome } from './badges';
import type { ProfileView } from './profile';
import type { ReplyRow, ReportRow, ReviewRow } from './repo';
import { type EditStatus, type ReportReason, REVIEWER_BADGES } from './tables';

export interface ListingSummary {
  slug: string;
  name: string;
  companyName: string;
  categoryName: string;
  logoColor: string;
  logo: string | null;
  priceNote: string | null;
  /** The product's features, for thumbs up or down. */
  features: string[];
}

function Stepper(props: { bad: Set<number> }) {
  return (
    <ol class="stepper" aria-label="Steps">
      {STEPS.map((label, i) => (
        <li class={`${i === 0 ? 'on' : ''} ${props.bad.has(i + 1) ? 'bad' : ''}`}>
          <a href={`#step-${i + 1}`}>
            <span class="dot">{i + 1}</span>
            <span class="step-label">{label}</span>
          </a>
        </li>
      ))}
    </ol>
  );
}

function Step(props: { n: number; title: string; children: Child }) {
  return (
    <section class="wstep" id={`step-${props.n}`} aria-labelledby={`step-${props.n}-title`}>
      <h2 class="wstep-title" id={`step-${props.n}-title`}>
        <span class="visually-hidden">Step {props.n} of 5: </span>
        {props.title}
      </h2>
      {props.children}
    </section>
  );
}

function Suggestions(props: { form: ReviewForm }) {
  const s = writingSuggestions(props.form);
  return (
    <div class="stack">
      <h2 class="h3">Your writing suggestions</h2>
      <p class="small">These update as you type. They never block sending.</p>
      <p class="strong" id="sugg-label" aria-live="polite">
        {s.label} ({s.done} of 5)
      </p>
      <span class="sugg-meter" aria-hidden="true">
        <i id="sugg-meter" class={`w${s.done * 20}`}></i>
      </span>
      <ul class="sugg" id="sugg">
        {s.items.map((it) => (
          <li data-check={it.key} class={it.done ? 'done' : ''}>
            <span class="mark">
              <Icon name="check" size={12} />
            </span>
            {it.label}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Adding a proof file: on the review form, when changing a review, and with an appeal. */
function ProofField(props: { title: string; text: string; proof?: ProofRow; error?: string; lock?: string }) {
  return (
    <section class="proof" aria-labelledby="proof-title">
      <div>
        <h3 class="h3" id="proof-title">
          {props.title} <span class="opt">(optional)</span>
        </h3>
        <p class="p" id="h-proof">
          {props.text}
        </p>
      </div>
      {props.proof ? (
        <div class="proof-file">
          <Icon name="file" size={22} />
          <span class="grow">
            <span class="strong">File added.</span> {describeFile(props.proof)}
          </span>
          <Button kind="ghost" size="sm" name="intent" value="drop_proof">
            Remove
          </Button>
        </div>
      ) : null}
      <label class={`proof-pick ${props.error ? 'bad' : ''}`}>
        <Icon name="upload" />
        <span data-proof-label aria-live="polite">
          {props.proof ? 'Choose another file' : 'Choose a file'}
        </span>
        <input
          type="file"
          id="f-proof"
          name="proof"
          accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
          aria-invalid={props.error ? 'true' : undefined}
          aria-describedby="h-proof proof-rules proof-error"
        />
      </label>
      <span class="err" id="proof-error" hidden={!props.error}>
        <Icon name="alert" size={14} />
        <span data-proof-error>{props.error}</span>
      </span>
      <p class="small" id="proof-rules">
        PDF, JPG, PNG or WebP, up to 5 MB. You can hide prices and bank details first.
      </p>
      <p class="proof-lock">
        <Icon name="lock" />
        <span>{props.lock ?? 'Only our moderator opens it. We delete the file as soon as they decide.'}</span>
      </p>
    </section>
  );
}

/** What a moderator asked for, when the form changes a review that was already sent. */
export interface FixRequest {
  action: string;
  reasonText: string;
  note: string;
  due: Date | null;
  wantsProof: boolean;
  /** Proof was accepted before: no need to ask again. */
  proven: boolean;
  /** Parts a copyright notice keeps down, and where the writer can answer it. */
  down: ReviewPart[];
  counterPath: string;
}

/** A part the legal desk took down: the writer can't change it here, only answer the notice. */
const PartDown = (props: { label: string; href: string }) => (
  <div class="field">
    <p class="label">{props.label}</p>
    <p class="p">{COPY_NOTE}</p>
    <p class="small">
      You can’t change this part while it’s down. <a href={props.href}>See the notice</a>.
    </p>
  </div>
);

/** Patang Labs’ invite, Meghdoot’s invite. */
const owns = (name: string) => (/s$/i.test(name) ? `${name}’` : `${name}’s`);

const PART_ASK: Record<ReviewPart, string> = {
  title: 'Title',
  likes: 'What does it do well for you?',
  dislikes: 'Where does it let you down?',
  problem: 'What changed after you started using it?',
};

/** The question bank's extra questions: all optional, and named by id so a change to the bank can't mix up answers. */
function Extras(props: { extras: ExtraQuestion[]; form: ReviewForm; company: string; product: string }) {
  if (!props.extras.length) return null;
  return (
    <fieldset class="fs" id="f-extras">
      <legend>
        A little more about {props.product}
        <span class="opt"> (optional)</span>
      </legend>
      <span class="hint">Answer any you like. They don’t show on your public review; {props.company} sees totals only, once 5 people have answered.</span>
      <div class="need-asks">
        {props.extras.map((q) => (
          <div class="need-ask">
            <span class="label" id={`l-extra_${q.id}`}>{q.text}</span>
            <div class={`seg ${q.kind === 'stars' ? 'seg-num' : 'seg-3'}`} role="radiogroup" aria-labelledby={`l-extra_${q.id}`}>
              {EXTRA_CHOICES[q.kind].map(([v, t]) => (
                <label>
                  <input type="radio" name={`extra_${q.id}`} value={v} checked={props.form.extras[q.id] === v} />
                  <span>{t}</span>
                </label>
              ))}
            </div>
          </div>
        ))}
      </div>
    </fieldset>
  );
}

/** What the writer answered to the extra questions, for the writer only. */
function ExtraAnswers(props: { answers: ExtraAnswer[] }) {
  if (!props.answers.length) return null;
  return (
    <section class="stack stack-sm" aria-labelledby="more-answers">
      <h2 class="h2" id="more-answers">
        Your other answers
      </h2>
      <Card>
        <KeyValue rows={props.answers.map((a) => [a.text, extraAnswerText(a)])} />
        <p class="small">These don’t show on your public review.</p>
      </Card>
    </section>
  );
}

export function WritePage(props: {
  listing: ListingSummary;
  needs: NeedRow[];
  extras: ExtraQuestion[];
  form: ReviewForm;
  errors: StepError[];
  csrf: string;
  startToken: string;
  preview?: { displayName: string } | null;
  notice?: Child;
  proof?: ProofRow;
  fix?: FixRequest;
  /** The step to open first; the script otherwise opens the first one with a problem. */
  at?: number;
  /** The review invite this came through (its link id). */
  invite?: string | null;
  /** When the draft shown was saved. */
  draftAt?: Date;
}) {
  const { listing: l, form: f, errors: e, fix } = props;
  const bad = new Set(e.map((x) => x.step));
  const action = fix?.action ?? `/products/${l.slug}/write`;
  const down = (part: ReviewPart) => (fix?.down.includes(part) ? <PartDown label={PART_ASK[part]} href={fix.counterPath} /> : null);
  const ratingNum = Number(f.rating);
  const recNum = f.recommend === '' ? -1 : Number(f.recommend);
  return (
    <div class="wrap wrap-form">
      <div class="stack stack-sm">
        <h1 class="h1">{fix ? `Change your review of ${l.name}` : `Write a review of ${l.name}`}</h1>
        <p class="sub">
          {fix ? 'Everything you wrote is still here. Change what is asked and send it again.' : 'About 4 minutes, 5 steps. Your name shows as you choose; your email is never public.'}
        </p>
      </div>
      {fix ? (
        <Alert tone="warn" title={fix.wantsProof ? `Show us you use ${l.name}` : 'What to change'}>
          <p>We can’t publish your review yet because {fix.reasonText}</p>
          {fix.note ? <p>From the moderator: “{fix.note}”</p> : null}
          {fix.due ? <p>Send it by {formatDate(fix.due)}.</p> : null}
        </Alert>
      ) : null}
      {props.invite && !fix ? (
        <Alert tone="info">
          You’re reviewing {l.name} through {owns(l.companyName)} invite. Your review shows “Invited by the business”. {l.companyName} can’t see it before it’s published.
        </Alert>
      ) : null}
      {props.notice ?? (props.draftAt && !fix ? <Alert tone="info">Your draft from {formatDate(props.draftAt)} is back. The honesty tick is asked again when you send it.</Alert> : null)}
      <div class="two-col">
        <div class="main">
          <Card>
            <Stepper bad={bad} />
            <ErrorSummary errors={e} title={e.length ? `Fix ${e.length === 1 ? '1 thing' : `${e.length} things`} before you send:` : undefined} />
            <form method="post" action={action} id="write-form" class="stack stack-lg" enctype="multipart/form-data" data-open={props.at} novalidate>
              <CsrfField token={props.csrf} />
              <input type="hidden" name="t" value={props.startToken} />
              {props.invite && !fix ? <input type="hidden" name="invite" value={props.invite} /> : null}

              <Step n={1} title={`About you and how you use ${l.name}`}>
                <Segmented
                  id="relationship"
                  legend={`How do you know ${l.name}?`}
                  hint="Pick one. Employees, competitors and resellers can’t review it."
                  options={RELATIONSHIP(l.companyName)}
                  value={f.relationship}
                  error={errFor(e, 'relationship')}
                />
                <div class="fields">
                  <SelectField id="role" label="Your role with it" options={ROLES} value={f.role} error={errFor(e, 'role')} />
                  <SelectField id="frequency" label="How often you use it" options={FREQUENCY} value={f.frequency} error={errFor(e, 'frequency')} />
                </div>
                <Segmented id="duration" legend="How long have you used it?" options={DURATION} value={f.duration} error={errFor(e, 'duration')} />
                <div class="fields">
                  <SelectField id="companySize" label="Company size" options={COMPANY_SIZE} value={f.companySize} error={errFor(e, 'companySize')} optional />
                  <SelectField id="industry" label="Industry" options={INDUSTRY} value={f.industry} error={errFor(e, 'industry')} optional />
                </div>
              </Step>

              <Step n={2} title="Does it do the job?">
                {props.needs.length ? (
                  <fieldset class="fs">
                    <legend>What does {l.name} do for you?</legend>
                    <span class="hint">One tap each. Skip anything you never needed.</span>
                    <div class="need-asks">
                      {props.needs.map((n) => (
                        <div class="need-ask">
                          <span class="label" id={`l-need_${n.slug}`}>{n.name}</span>
                          <div class="seg seg-3" role="radiogroup" aria-labelledby={`l-need_${n.slug}`}>
                            {NEED_ANSWERS.map(([v, t]) => (
                              <label>
                                <input type="radio" name={`need_${n.slug}`} value={v} checked={f.needs[n.id] === v} />
                                <span>{t}</span>
                              </label>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </fieldset>
                ) : null}
                <Segmented
                  id="rating"
                  legend="Overall, how would you rate it?"
                  hint="5 Excellent: hard to fault · 4 Good: small problems · 3 Average: clear gaps · 2 Below average: costs us time · 1 Poor: doesn’t do the job"
                  options={[5, 4, 3, 2, 1].map((n) => [String(n), `${n} ★ ${STAR_WORDS[n]![0]}`] as [string, string])}
                  value={f.rating}
                  error={errFor(e, 'rating')}
                  class="seg-stars"
                />
                <Segmented
                  id="recommend"
                  legend="Would you recommend it to a business like yours?"
                  hint="0 is never, 10 is without a doubt."
                  options={Array.from({ length: 11 }, (_, i) => [String(i), String(i)] as [string, string])}
                  value={f.recommend}
                  error={errFor(e, 'recommend')}
                  class="seg-num"
                />
                <div id="mismatch" hidden={!(ratingNum && recNum >= 0 && starsDisagree(ratingNum, recNum))}>
                  <Alert tone="warn">Your stars and your 0 to 10 answer point different ways. That’s fine if it’s what you mean; check them once.</Alert>
                </div>
              </Step>

              <Step n={3} title="Rate each part">
                <fieldset class="fs">
                  <legend>How good is it at each of these?</legend>
                  <span class="hint">1 is poor, 5 is excellent. Choose “Didn’t use it” for anything you haven’t used.</span>
                  <div>
                    {PARTS.map(([key, label]) => (
                      <div class="part-row">
                        <span class="label" id={`l-part_${key}`}>{label}</span>
                        <div class="stack-xs stack">
                          <div class={`seg seg-num ${errFor(e, `part_${key}`) ? 'seg-invalid' : ''}`} role="radiogroup" aria-labelledby={`l-part_${key}`} id={`f-part_${key}`}>
                            {['1', '2', '3', '4', '5', 'na'].map((v) => (
                              <label>
                                <input type="radio" name={`part_${key}`} value={v} checked={f.parts[key] === v} />
                                <span>{v === 'na' ? 'Didn’t use it' : v}</span>
                              </label>
                            ))}
                          </div>
                          {errFor(e, `part_${key}`) ? (
                            <span class="err">
                              <Icon name="alert" size={14} />
                              {errFor(e, `part_${key}`)}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                </fieldset>
                {l.features.length ? (
                  <fieldset class="fs" id="f-features">
                    <legend>
                      Features you used<span class="opt"> (optional)</span>
                    </legend>
                    <span class="hint">Thumbs up or down on up to {FEATURE_THUMBS_MAX}. Leave the rest.</span>
                    {errFor(e, 'features') ? (
                      <span class="err">
                        <Icon name="alert" size={14} />
                        {errFor(e, 'features')}
                      </span>
                    ) : null}
                    <div class="need-asks">
                      {l.features.map((name, i) => (
                        <div class="need-ask">
                          <span class="label" id={`l-feat_${i}`}>{name}</span>
                          <div class="seg seg-3" role="radiogroup" aria-labelledby={`l-feat_${i}`}>
                            {THUMB_ANSWERS.map(([v, t]) => (
                              <label>
                                <input type="radio" name={`feat_${i}`} value={v} checked={f.features[name] === v} />
                                <span>{t}</span>
                              </label>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </fieldset>
                ) : null}
                <Extras extras={props.extras} form={f} company={l.companyName} product={l.name} />
              </Step>

              <Step n={4} title="In your words">
                {down('title') ?? <TextField id="title" label="Title" hint="10 to 80 characters. Sum up your experience." value={f.title} error={errFor(e, 'title')} maxlength={120} />}
                {down('likes') ?? <TextArea id="likes" label="What does it do well for you?" value={f.likes} error={errFor(e, 'likes')} minChars={40} maxlength={2200} placeholder="For example: The WhatsApp inbox saves our sales team about an hour a day." />}
                {down('dislikes') ?? <TextArea id="dislikes" label="Where does it let you down?" value={f.dislikes} error={errFor(e, 'dislikes')} minChars={20} maxlength={2200} />}
                {down('problem') ?? <TextArea id="problem" label="What changed after you started using it?" value={f.problem} error={errFor(e, 'problem')} maxlength={2200} optional />}
              </Step>

              <Step n={5} title="Check and send">
                {fix?.proven ? (
                  <Alert tone="ok">Your proof was accepted and the file is deleted. You don’t need to add it again.</Alert>
                ) : (
                  <ProofField
                    title="Show you use it"
                    text={`Add an invoice, a receipt, or a screenshot of your ${l.name} account. Once checked, your review says “Proof of use”.`}
                    proof={props.proof}
                    error={errFor(e, 'proof')}
                  />
                )}
                <Segmented
                  id="outsideReward"
                  legend="Did anyone outside NaiView give or offer you anything for this review?"
                  hint="For example a gift card, a discount or a free month from the business or anyone else."
                  options={[['no', 'No'], ['yes', 'Yes']]}
                  value={f.outsideReward}
                  error={errFor(e, 'outsideReward')}
                />
                <Segmented id="display" legend="How your name shows" options={DISPLAY} value={f.display} error={errFor(e, 'display')} />
                {props.preview ? <Preview form={f} displayName={props.preview.displayName} productName={l.name} /> : null}
                <Checkbox
                  id="honest"
                  checked={f.honest}
                  error={errFor(e, 'honest')}
                  label="I wrote this review myself, about my own experience. Nobody paid me or told me what to write, and I don’t work for this business, a competitor or a reseller."
                />
                <div class="form-actions">
                  <Button kind="secondary" name="intent" value="preview" icon="eye">
                    Preview
                  </Button>
                  <Button name="intent" value="send" iconRight="arrow">
                    {fix ? 'Send it again' : 'Send review'}
                  </Button>
                </div>
              </Step>
            </form>
          </Card>
        </div>
        <div class="side">
          <Card class="sticky-side">
            <div class="row row-top">
              <LogoTile name={l.name} color={l.logoColor} logo={l.logo} size="sm" />
              <div class="stack-xs stack grow">
                <span class="strong">{l.name}</span>
                <span class="small">
                  {l.companyName} · {l.categoryName}
                  {l.priceNote ? ` · ${l.priceNote}` : ''}
                </span>
              </div>
            </div>
            <Suggestions form={f} />
            {fix ? null : (
              <div class="stack stack-sm">
                <h2 class="h3">Finish later</h2>
                <p class="small">Only you can see a draft. It stays for 30 days after you save it.</p>
                <div class="row">
                  <Button kind="secondary" size="sm" name="intent" value="save" form="write-form" icon="file">
                    Save draft
                  </Button>
                  {props.draftAt ? (
                    <Button kind="ghost" size="sm" name="intent" value="discard" form="write-form">
                      Delete draft
                    </Button>
                  ) : null}
                </div>
              </div>
            )}
            <div class="stack">
              <h2 class="h3">Not allowed</h2>
              <ul class="checklist cons">
                <li>
                  <Icon name="x" /> Reviewing your employer, a competitor or a partner
                </li>
                <li>
                  <Icon name="x" /> Rewards from outside NaiView
                </li>
                <li>
                  <Icon name="x" /> Phone numbers, emails, links or other people’s names
                </li>
              </ul>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

function Preview(props: { form: ReviewForm; displayName: string; productName: string }) {
  const f = props.form;
  return (
    <div class="preview stack" aria-label="Preview of your review">
      <p class="small">Preview: this is how your review of {props.productName} will look once it’s checked.</p>
      <div class="review">
        <div class="who">
          <span class="avatar" aria-hidden="true">{initials(props.displayName)}</span>
          <div class="stack-xs stack">
            <span class="who-name">{props.displayName}</span>
            <span class="small">{[labelOf(ROLES, f.role), labelOf(COMPANY_SIZE, f.companySize), labelOf(INDUSTRY, f.industry)].filter(Boolean).join(' · ')}</span>
          </div>
        </div>
        <div class="row row-sm">
          <Stars rating={Number(f.rating) || 0} />
          <Chip icon="check">Email confirmed</Chip>
        </div>
        <p class="review-title">{f.title}</p>
        <dl>
          <div>
            <dt>Does well</dt>
            <dd>{f.likes}</dd>
          </div>
          <div>
            <dt>Lets them down</dt>
            <dd>{f.dislikes}</dd>
          </div>
          {f.problem.trim() ? (
            <div>
              <dt>What changed</dt>
              <dd>{f.problem}</dd>
            </div>
          ) : null}
        </dl>
      </div>
    </div>
  );
}

function initials(name: string): string {
  const parts = name.replace(/\./g, '').split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || 'NV';
}

const STATUS_COPY: Record<string, { tone: 'ok' | 'info' | 'warn' | 'bad'; title: string; text: string }> = {
  published: { tone: 'ok', title: 'Your review is live', text: 'Thank you. It now counts in the product’s rating.' },
  in_review: { tone: 'info', title: 'Thank you. Your review is being checked', text: 'Most reviews are checked within 24 hours. We will email you when it is live, or if we need anything.' },
  submitted: { tone: 'info', title: 'Thank you. Your review is being checked', text: 'Most reviews are checked within 24 hours. We will email you when it is live, or if we need anything.' },
  screening: { tone: 'info', title: 'Thank you. Your review is being checked', text: 'Most reviews are checked within 24 hours. We will email you when it is live, or if we need anything.' },
  needs_info: { tone: 'warn', title: 'We need something from you', text: 'Check your email: we asked for proof or a small change.' },
  rejected: { tone: 'bad', title: 'This review can’t be published', text: 'The reason is below. If you think we got it wrong, write to trust@naiview.com with your review number.' },
};

export const STATUS_LABEL: Record<string, [string, 'ok' | 'blue' | 'warn' | 'bad' | 'neutral']> = {
  draft: ['Draft', 'neutral'],
  submitted: ['Being checked', 'blue'],
  screening: ['Being checked', 'blue'],
  in_review: ['Being checked', 'blue'],
  needs_info: ['Needs your reply', 'warn'],
  published: ['Live', 'ok'],
  flagged: ['Hidden while we check', 'warn'],
  rejected: ['Not published', 'bad'],
  removed: ['Removed', 'bad'],
  withdrawn: ['Withdrawn', 'neutral'],
};

/** The writer deletes their own review (K05), after ticking that they understand it can't be undone. */
export function DeleteReviewPage(props: { review: ReviewRow; product: string; error?: string; csrf: string }) {
  const r = props.review;
  const live = r.status === 'published' || r.status === 'flagged';
  return (
    <div class="wrap wrap-narrow stack stack-lg">
      <Crumbs items={[{ name: 'My reviews', href: '/account/reviews' }, { name: 'Delete review' }]} />
      <h1 class="h1">Delete your {props.product} review?</h1>
      {props.error ? (
        <Alert tone="bad" role="alert">
          {props.error}
        </Alert>
      ) : null}
      <Card class="stack stack-md">
        <div class="stack stack-xs">
          <Stars rating={r.rating} size={14} />
          <p class="p strong">{r.title || 'Your review'}</p>
        </div>
        <p class="p">
          {live ? 'It leaves the product page within 15 minutes and the rating updates.' : 'We stop checking it and it won’t be published.'} The business’s reply, helpful votes and any proof
          you added go with it. This can’t be undone.
        </p>
        <form method="post" action={`/account/reviews/${r.publicId}/delete`} class="stack stack-md" novalidate>
          <CsrfField token={props.csrf} />
          <Checkbox id="confirm" label="I understand this can’t be undone" error={props.error?.startsWith('Tick') ? props.error : undefined} />
          <div class="row">
            <Button kind="danger">Delete review</Button>
            <LinkButton href="/account/reviews" kind="secondary">
              Keep it
            </LinkButton>
          </div>
        </form>
      </Card>
    </div>
  );
}

/** What this person sees about one of their reviews: where it is, what we asked for, and what they can do next. */
export function SentPage(props: { review: ReviewRow; listing: { name: string; slug: string }; reasons: string[]; decision: DecisionView | null; hasProof: boolean }) {
  const r = props.review;
  const d = props.decision;
  const appealing = d?.appeal && !d.appeal.decided;
  const copy = { ...(STATUS_COPY[r.status] ?? STATUS_COPY.in_review!) };
  const asked = r.status === 'needs_info' && d;
  const refused = r.status === 'rejected' && d;
  if (asked) {
    copy.title = d.reason === 'no_proof' ? `Show us you use ${props.listing.name}` : 'Your review needs one change';
    copy.text = `We can’t publish it yet because ${d.reasonText}`;
  } else if (refused) {
    copy.text = `We can’t publish it because ${d.reasonText}`;
  } else if (appealing) {
    copy.title = 'Your appeal is in';
    copy.text = `Someone who wasn’t involved in the first decision will answer by ${formatDate(d.appeal!.dueAt)}.`;
  } else if (r.status === 'published' && r.proofMethod) {
    copy.text = `It shows “Proof of use · ${proofOf(r)}” and counts in the product’s rating. The file you added is deleted.`;
  }
  if (r.status === 'published' && r.withheldIn === 'IN') copy.text = 'A government order told us to hide it from visitors in India. People in other countries still see it.';
  return (
    <div class="status">
      <span class={`status-ic ${copy.tone === 'bad' ? 'bad' : copy.tone === 'warn' ? 'warn' : ''}`}>
        <Icon name={copy.tone === 'bad' || copy.tone === 'warn' ? 'alert' : 'check'} size={28} />
      </span>
      <h1 class="h1">{copy.title}</h1>
      <p class="sub">{copy.text}</p>
      {(asked || refused) && d.note ? <p class="p">From the moderator: “{d.note}”</p> : null}
      {asked && d.replyBy ? <p class="p">Send it by {formatDate(d.replyBy)}.</p> : null}
      {props.hasProof ? (
        <p class="proof-lock">
          <Icon name="lock" />
          <span>Your file is waiting for the moderator. We delete it as soon as they decide.</span>
        </p>
      ) : null}
      {props.reasons.length && !d ? (
        <ul class="checklist cons">
          {props.reasons.map((t) => (
            <li>
              <Icon name="x" /> {t}
            </li>
          ))}
        </ul>
      ) : null}
      {refused && d.appeal?.decided ? <p class="p">We read your appeal, and the decision is final.</p> : null}
      <p class="p">
        Your reference: <span class="ref">{reviewRef(r.publicId)}</span>
      </p>
      <div class="row">
        {asked ? <LinkButton href={`/account/reviews/${r.publicId}/fix`}>{d.reason === 'no_proof' ? 'Add proof' : 'Change my review'}</LinkButton> : null}
        {d?.canAppeal && refused ? <LinkButton href={`/appeals/new?d=${d.ref}`}>Ask us to look again</LinkButton> : null}
        <LinkButton href={`/products/${props.listing.slug}/reviews`} kind={asked || refused ? 'secondary' : 'primary'}>
          Back to {props.listing.name}
        </LinkButton>
        <LinkButton href="/account/reviews" kind="secondary">
          My reviews
        </LinkButton>
        {r.status === 'published' ? (
          <LinkButton href={`/account/reviews/${r.publicId}/edit`} kind="secondary">
            Edit your review
          </LinkButton>
        ) : null}
      </div>
      {r.status === 'published' ? (
        <section class="stack stack-sm" aria-labelledby="seen">
          <h2 class="h2" id="seen">
            What buyers see
          </h2>
          <ReviewCard review={r} voteCounts />
        </section>
      ) : null}
      <ExtraAnswers answers={r.extraAnswers} />
      {asked && d.canAppeal && d.reason !== 'no_proof' ? (
        <p class="small">
          Think we got this wrong? <a href={`/appeals/new?d=${d.ref}`}>Ask us to look again</a>.
        </p>
      ) : null}
    </div>
  );
}

/** One appeal against a decision about your own review. */
export function AppealPage(props: { decision: DecisionView; listingName: string; body: string; errors: FieldError[]; csrf: string; proof?: ProofRow; askProof: boolean }) {
  const d = props.decision;
  return (
    <div class="wrap wrap-slim">
      <div class="stack stack-sm">
        <p class="small">
          Decision {d.ref} · {props.listingName}
        </p>
        <h1 class="h1">Ask us to look again</h1>
        <p class="sub">Someone who wasn’t involved reads your appeal and answers within 5 working days. You can appeal once.</p>
      </div>
      <Alert tone="warn" title="Why it wasn’t published">
        <p>We couldn’t publish it because {d.reasonText}</p>
        {d.note ? <p>From the moderator: “{d.note}”</p> : null}
      </Alert>
      <ErrorSummary errors={props.errors} />
      <form method="post" action={`/appeals/new?d=${d.ref}`} class="stack stack-lg" enctype="multipart/form-data" novalidate>
        <CsrfField token={props.csrf} />
        <TextArea
          id="body"
          label="What did we get wrong?"
          hint={`${APPEAL_MIN} to ${num(APPEAL_MAX)} characters`}
          value={props.body}
          error={errFor(props.errors, 'body')}
          rows={5}
          maxlength={APPEAL_MAX + 200}
          minChars={APPEAL_MIN}
        />
        {props.askProof ? (
          <ProofField title="Add proof" text={`An invoice, a receipt, or a screenshot of your ${props.listingName} account can help.`} proof={props.proof} error={errFor(props.errors, 'proof')} />
        ) : null}
        <div class="form-actions">
          <Button name="intent" value="send">
            Send appeal
          </Button>
        </div>
      </form>
    </div>
  );
}

/** A business asked to remove this review: the writer may answer once, with a note, a file or both (C13). */
export function RespondPage(props: { review: ReviewRow; listingName: string; reason: string; respondBy: Date; answer: string; errors: FieldError[]; csrf: string; proof?: ProofRow }) {
  const hidden = props.review.status === 'flagged';
  return (
    <div class="wrap wrap-slim">
      <div class="stack stack-sm">
        <p class="small">
          Review {reviewRef(props.review.publicId)} · {props.listingName}
        </p>
        <h1 class="h1">Someone asked us to remove your review</h1>
        <p class="sub">They say: “{props.reason}.” We don’t share who asked.</p>
      </div>
      <Alert tone="info">
        <p>
          {hidden ? 'Your review is hidden while we look.' : 'Your review is still up.'} Answer by <strong>{formatDate(props.respondBy)}</strong> if you want to. A senior moderator decides either way.
        </p>
      </Alert>
      <ErrorSummary errors={props.errors} />
      <form method="post" action={`/account/reviews/${props.review.publicId}/respond`} class="stack stack-lg" enctype="multipart/form-data" novalidate>
        <CsrfField token={props.csrf} />
        <TextArea id="answer" label="Anything we should know?" optional hint={`Up to ${num(REQUEST.answerMax)} characters`} value={props.answer} error={errFor(props.errors, 'answer')} rows={5} maxlength={REQUEST.answerMax + 200} />
        <ProofField
          title="Add proof"
          text="An invoice, or a screenshot of you signed in. You can hide the prices."
          proof={props.proof}
          error={errFor(props.errors, 'proof')}
          lock="Only the senior moderator opens it. Deleted as soon as they decide."
        />
        <div class="form-actions">
          <Button name="intent" value="send">
            Send my answer
          </Button>
        </div>
        <p class="small">You can answer once.</p>
      </form>
    </div>
  );
}

export function AnsweredPage(props: { listingName: string; dueAt: Date | null; back: string }) {
  return (
    <div class="status">
      <span class="status-ic">
        <Icon name="check" size={28} />
      </span>
      <h1 class="h1">{props.dueAt ? 'We’ve got your answer' : 'This request is closed'}</h1>
      <p class="sub">
        {props.dueAt
          ? `A senior moderator will decide on your ${props.listingName} review by ${formatDate(props.dueAt)} and email you.`
          : 'You’ve answered already, or the time to answer has passed. We’ll email you the decision.'}
      </p>
      <LinkButton href={props.back}>Back to my reviews</LinkButton>
    </div>
  );
}

/** A review invite still open for this person (R01). */
export interface WaitingInvite {
  id: string;
  product: string;
  company: string;
  invitedAt: Date;
  expiresAt: Date;
}

const DAY_MS = 86_400_000;
const ago = (days: number) => (days <= 0 ? 'today' : `${plural(days, 'day')} ago`);

function InvitesWaiting(props: { invites: WaitingInvite[]; csrf: string; now: Date }) {
  return (
    <section class="stack stack-md" aria-labelledby="invites">
      <h2 class="h2" id="invites">
        Invites waiting for you
      </h2>
      <ul class="stack stack-sm">
        {props.invites.map((i) => {
          const left = Math.max(1, Math.ceil((i.expiresAt.getTime() - props.now.getTime()) / DAY_MS));
          return (
            <li>
              <Card>
                <div class="row row-between">
                  <div class="stack stack-xs">
                    <h3 class="h3">
                      {i.product}, from {i.company}
                    </h3>
                    <p class="small muted">
                      Invited {ago(Math.floor((props.now.getTime() - i.invitedAt.getTime()) / DAY_MS))} · ends in {plural(left, 'day')}
                    </p>
                  </div>
                  <div class="row">
                    <LinkButton href={`/r/continue/${i.id}`} size="sm" label={`Start your ${i.product} review`}>
                      Start
                    </LinkButton>
                    <form method="post" action={`/account/invites/${i.id}/not-mine`}>
                      <CsrfField token={props.csrf} />
                      <Button kind="secondary" size="sm" label={`Not a customer of ${i.company}`}>
                        Not a customer
                      </Button>
                    </form>
                  </div>
                </div>
              </Card>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function MyReviewsPage(props: {
  items: { review: ReviewRow; listingName: string; listingSlug: string }[];
  home: ReviewerHome;
  firstName: string | null;
  profileHandle: string | null;
  flash?: string;
  invites: WaitingInvite[];
  csrf: string;
  now: Date;
}) {
  const { facts, badges, progress, helpfulLately } = props.home;
  const trusted = badges.find((b) => b.badge === 'trusted');
  const next = REVIEWER_BADGES.find((b) => !badges.some((x) => x.badge === b));
  const nextNote = trusted && trusted.level < 3 ? 'Next: Trusted reviewer, level 3' : next ? `Next: ${BADGE_RULES[next].name}` : 'Every badge earned';
  return (
    <div class="wrap wrap-narrow stack stack-lg">
      {props.flash ? <Alert tone="ok" role="status">{props.flash}</Alert> : null}
      <div class="row row-between">
        <div class="stack stack-xs">
          <h1 class="h1">{props.firstName ? `Hi ${props.firstName}` : 'My reviews'}</h1>
          <p class="sub">Your reviews, invites and badges in one place.</p>
        </div>
        <LinkButton href="/write-a-review" icon="star">
          Write a review
        </LinkButton>
      </div>
      <div class="desk-stats">
        <Stat label="Reviews live" value={facts.live} note={facts.liveWithProof ? `${num(facts.liveWithProof)} with proof of use` : 'Add proof to a review to count it'} />
        <Stat label="Helpful votes" value={facts.helpful} note={`${num(helpfulLately)} in the last 30 days`} />
        <Stat label="Badges" value={badges.length} note={nextNote} />
      </div>
      {props.invites.length ? <InvitesWaiting invites={props.invites} csrf={props.csrf} now={props.now} /> : null}
      <section class="stack stack-md" aria-labelledby="mine">
        <h2 class="h2" id="mine">My reviews</h2>
        {props.items.length === 0 ? (
          <Card>
            <p class="p">You haven’t written a review yet. Reviews help other buyers choose, and every one is checked before it goes live.</p>
          </Card>
        ) : (
          <div class="tbl-wrap">
            <table class="tbl">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Your rating</th>
                  <th>Status</th>
                  <th>Written</th>
                </tr>
              </thead>
              <tbody>
                {props.items.map(({ review: r, listingName, listingSlug }) => {
                  const [label, tone] = STATUS_LABEL[r.status] ?? ['Unknown', 'neutral'];
                  return (
                    <tr>
                      <td>
                        <a href={`/reviews/sent/${r.publicId}`}>{listingName}</a>
                        <div class="small">{r.title}</div>
                        <a class="small" href={`/products/${listingSlug}/reviews`}>
                          Product page
                        </a>
                      </td>
                      <td>
                        <Stars rating={r.rating} size={14} />
                      </td>
                      <td>
                        <Chip tone={tone}>{label}</Chip>
                        {r.withheldIn === 'IN' && r.status === 'published' ? <div class="small">Hidden in India by a government order</div> : null}
                        {r.status === 'published' && helpfulLine(r) ? <div class="small">{helpfulLine(r)}</div> : null}
                        <span class="row small">
                          {r.status === 'published' ? (
                            <a href={`/account/reviews/${r.publicId}/edit`} aria-label={`Edit your ${listingName} review`}>
                              Edit
                            </a>
                          ) : null}
                          {r.status !== 'removed' && r.status !== 'withdrawn' ? (
                            <a href={`/account/reviews/${r.publicId}/delete`} aria-label={`Delete your ${listingName} review`}>
                              Delete
                            </a>
                          ) : null}
                        </span>
                      </td>
                      <td>{formatDate(r.createdAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section class="stack stack-md" id="badges" aria-labelledby="badges-h">
        <div class="row row-between">
          <h2 class="h2" id="badges-h">Badges</h2>
          <a class="small" href="/trust/reviewer-badges">
            How badges work
          </a>
        </div>
        <div class="tile-grid">
          {REVIEWER_BADGES.flatMap((type) => {
            const earned = badges.filter((b) => b.badge === type);
            const step = progress[type];
            const showStep = earned.length === 0 || (type === 'trusted' && earned[0]!.level < 3);
            const cards = earned.length ? earned : [null];
            return cards.map((b) => <BadgeCard type={type} badge={b} step={showStep ? step : null} />);
          })}
        </div>
      </section>
      <section class="stack stack-md" aria-labelledby="seen">
        <h2 class="h2" id="seen">How buyers see you</h2>
        <Card class="stack stack-sm">
          {props.profileHandle ? (
            <>
              <p class="p">Your public profile shows your name, your live reviews under that name, and your badges.</p>
              <div class="row">
                <LinkButton href={`/reviewers/${props.profileHandle}`} kind="secondary">
                  See your profile
                </LinkButton>
                <a href="/account#profile">Edit profile</a>
              </div>
            </>
          ) : (
            <>
              <p class="p">Your public profile is off, so buyers see only the name on each review. Turn it on to show your reviews and badges together.</p>
              <div>
                <LinkButton href="/account#profile" kind="secondary">
                  Turn on your profile
                </LinkButton>
              </div>
            </>
          )}
        </Card>
      </section>
    </div>
  );
}

function BadgeCard(props: { type: BadgeView['badge']; badge: BadgeView | null; step: { done: number; of: number; note?: string } | null }) {
  const { badge, step } = props;
  return (
    <Card class="stack stack-sm">
      <div class="row row-between">
        <h3 class="h3">{badge ? badge.name : BADGE_RULES[props.type].name}</h3>
        {badge ? (
          <Chip tone="ok" icon="check">
            Earned {formatDate(badge.earnedAt)}
          </Chip>
        ) : null}
      </div>
      <p class="small">{BADGE_RULES[props.type].rule}</p>
      {step ? (
        <div class="row">
          <Bar pct={(step.done / step.of) * 100} tone="teal" />
          <span class="small">
            {num(step.done)} of {num(step.of)} done
          </span>
        </div>
      ) : null}
      {step?.note ? <p class="small">{step.note}</p> : null}
    </Card>
  );
}

// ---- Editing a published review (K09) ---------------------------------------------------------------

const VERSION_STATE: Record<EditStatus, [string, 'ok' | 'neutral' | 'warn' | 'bad']> = {
  checking: ['Being checked', 'warn'],
  in_review: ['Being checked', 'warn'],
  published: ['Earlier', 'neutral'],
  rejected: ['Not published', 'bad'],
  replaced: ['Replaced', 'neutral'],
};

interface Version {
  name: string;
  state: [string, 'ok' | 'neutral' | 'warn' | 'bad'];
  meta: string;
}

/** Newest first: the first version, then every edit. The newest published one is the live version. */
function versionsOf(review: ReviewRow, edits: EditRow[]): Version[] {
  const oldest = edits.toReversed();
  const first = oldest[0]?.before ?? { rating: review.rating };
  const lastPublished = edits.find((e) => e.status === 'published');
  const stars = (n: number) => `${n} ${n === 1 ? 'star' : 'stars'}`;
  const list: Version[] = [
    { name: `Version 1 · ${stars(first.rating)}`, state: lastPublished ? ['Earlier', 'neutral'] : ['Live', 'ok'], meta: `Published ${review.publishedAt ? formatDate(review.publishedAt) : ''}` },
    ...oldest.map((e, i) => ({
      name: `Version ${i + 2} · ${stars(e.rating)}`,
      state: e === lastPublished ? (['Live', 'ok'] as Version['state']) : VERSION_STATE[e.status],
      meta: `${e.status === 'published' && e.decidedAt ? `Published ${formatDate(e.decidedAt)}` : `Sent ${formatDate(e.createdAt)}`}`,
    })),
  ];
  return list.toReversed();
}

const SENT_COPY: Record<string, [title: string, text: string]> = {
  published: ['Your edit is live', 'Buyers now see the new version, marked “Edited” with today’s date.'],
  in_review: ['Your edit is in', 'A moderator checks it, usually within 24 hours. The live version stays up meanwhile, and we email you when the new one goes live.'],
  checking: ['Your edit is in', 'A moderator checks it, usually within 24 hours. The live version stays up meanwhile, and we email you when the new one goes live.'],
  rejected: ['Your edit didn’t pass our checks', 'The live version stays as it was. You can change the edit and send it again.'],
};

export function EditReviewPage(props: {
  review: ReviewRow;
  listing: { name: string; companyName: string };
  reply?: ReplyRow;
  state: EditState;
  form: EditForm;
  errors: FieldError[];
  csrf: string;
  sent?: string | null;
  offered?: boolean;
}) {
  const { review: r, listing: l, state, form: f, errors: e } = props;
  const sent = props.sent ? SENT_COPY[props.sent] : undefined;
  const personFirst = state.edits[0]?.personFirst === 'stars_after_reply' && props.sent !== 'published' && props.sent !== 'rejected';
  const reasons = EDIT_REASON_OPTS(l.companyName);
  const isDown = partsDown(r);
  const down = (part: ReviewPart) => (isDown.includes(part) ? <PartDown label={PART_ASK[part]} href={`/account/reviews/${r.publicId}/counter-notice`} /> : null);
  return (
    <div class="wrap wrap-form">
      <div class="stack stack-sm">
        <h1 class="h1">Edit your {l.name} review</h1>
        <p class="sub">Fix a mistake, add detail, or tell buyers your experience changed.</p>
      </div>
      {sent ? (
        <Alert tone={props.sent === 'rejected' ? 'warn' : 'ok'} title={sent[0]} role="status">
          {sent[1]}
          {personFirst ? ` Your stars went up within ${STARS_AFTER_REPLY_DAYS} days of a reply from ${l.companyName}, so a moderator checks this edit before it goes live. That’s routine; it doesn’t mean you did anything wrong.` : ''}
        </Alert>
      ) : null}
      {props.offered ? (
        <Alert tone="bad" title="We can’t publish this edit" role="alert">
          A business may ask you to update your review, but it may not offer or give you anything for it. Your review stays as it is. Please tell us what was offered at{' '}
          <a href="mailto:trust@naiview.com">trust@naiview.com</a>.
        </Alert>
      ) : null}
      <ErrorSummary errors={e} />
      <div class="two-col">
        <div class="main stack">
          <Card label="Live now">
            <div class="row row-sm">
              <h2 class="h3">Live now</h2>
              <Chip tone="ok" icon="check">
                {r.editedAt ? `Edited ${formatDate(r.editedAt)}` : `Published ${r.publishedAt ? formatDate(r.publishedAt) : ''}`}
              </Chip>
            </div>
            <ReviewCard review={r} reply={props.reply} bare />
          </Card>
          {state.opensAt ? (
            <Alert tone="warn" title="No more edits for now">
              You’ve edited this review {EDITS_ALLOWED} times in {EDIT_WINDOW_DAYS} days, the most we allow. You can edit it again from {formatDate(state.opensAt)}.
            </Alert>
          ) : (
            <Card label="Edit your review">
              <form method="post" action={`/account/reviews/${r.publicId}/edit`} class="stack" novalidate>
                <CsrfField token={props.csrf} />
                <div class="stack stack-xs">
                  <h2 class="h3">Edit your review</h2>
                  <p class="small">Change what you need. The live version stays up until your edit passes checks.</p>
                </div>
                {state.open ? <Alert tone="info">Your last edit is still being checked. If you send a new one, it replaces that edit.</Alert> : null}
                <Segmented
                  id="rating"
                  legend="Overall rating"
                  options={[5, 4, 3, 2, 1].map((n) => [String(n), `${n} ★ ${STAR_WORDS[n]![0]}`] as [string, string])}
                  value={f.rating}
                  error={errFor(e, 'rating')}
                  class="seg-stars"
                />
                {down('likes') ?? <TextArea id="likes" label="What does it do well for you?" value={f.likes} error={errFor(e, 'likes')} minChars={40} maxlength={2200} />}
                {down('dislikes') ?? <TextArea id="dislikes" label="Where does it let you down?" value={f.dislikes} error={errFor(e, 'dislikes')} minChars={20} maxlength={2200} />}
                <SelectField id="reason" label="Why are you editing?" options={reasons} value={f.reason} error={errFor(e, 'reason')} />
                <div data-show-if="f-reason=asked">
                  <RadioList
                    id="offered"
                    legend={`Did ${l.companyName} offer or give you anything for the change?`}
                    hint={`Money, a discount, a gift, a free month or a favour. Answer only if ${l.companyName} asked you to update it.`}
                    options={[['no', 'No'], ['yes', 'Yes']]}
                    value={f.offered}
                    error={errFor(e, 'offered')}
                  />
                </div>
                <p class="small">Buyers will see “Edited” and the date{f.reason === 'asked' ? `, and “Updated after ${l.companyName} asked”` : ''}.</p>
                <div class="row">
                  <Button icon="check">Send edit</Button>
                  <LinkButton href="/account/reviews" kind="ghost">
                    Cancel
                  </LinkButton>
                </div>
              </form>
            </Card>
          )}
        </div>
        <div class="side stack">
          <Card label="Versions">
            <h2 class="h3">Versions</h2>
            <ul class="versions">
              {versionsOf(r, state.edits).map((v) => (
                <li>
                  <span class="strong">{v.name}</span>
                  <Chip tone={v.state[1]}>{v.state[0]}</Chip>
                  <span class="small">{v.meta}</span>
                </li>
              ))}
            </ul>
            <p class="small">Only you and NaiView moderators see earlier versions.</p>
          </Card>
          <Card label="Rules for edits">
            <h2 class="h3">Rules for edits</h2>
            <ul class="checklist">
              {[
                'Edit any time. Each edit is checked like a new review',
                `Up to ${EDITS_ALLOWED} edits in ${EDIT_WINDOW_DAYS} days. A new edit replaces one still being checked`,
                'Buyers see “Edited” and the date',
                'A business may ask you to update after fixing a problem, but may not offer anything for it',
                `Stars raised within ${STARS_AFTER_REPLY_DAYS} days of a business reply: a moderator checks the edit first`,
                'Edits asked for by the business are labelled, so buyers know',
              ].map((t) => (
                <li>
                  <Icon name="check" /> {t}
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}

const PART_LABEL = Object.fromEntries(PARTS);

/** "the same day", "1 day later", "12 days later": how long the business took to answer. */
function replyDelay(review: ReviewRow, reply: ReplyRow): string {
  const days = Math.floor((reply.createdAt.getTime() - (review.publishedAt ?? review.createdAt).getTime()) / 86_400_000);
  return days <= 0 ? t('the same day') : tn(days, '{n} day later', '{n} days later');
}

/**
 * A published review as buyers see it, with the business's reply (section 8). `children` adds tools below it, such as
 * the business's reply form; `report` is where its Report link goes: the public form, or the business's own in its inbox.
 */
/** "24 people found it helpful, 3 didn’t", or null before anyone voted. */
function helpfulLine(r: Pick<ReviewRow, 'helpfulCount' | 'notHelpfulCount'>): string | null {
  const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;
  if (r.helpfulCount && r.notHelpfulCount) return `${people(r.helpfulCount)} found it helpful, ${r.notHelpfulCount} didn’t`;
  if (r.helpfulCount) return `${people(r.helpfulCount)} found it helpful`;
  if (r.notHelpfulCount) return `${people(r.notHelpfulCount)} didn’t find it helpful`;
  return null;
}

/**
 * Yes and No are links to the vote page, so they work on a cached page and without JavaScript. With it, app.js saves
 * the vote in place. A business sees only the counts on its own reviews.
 */
function Votes(props: { review: ReviewRow; counts?: boolean }) {
  const r = props.review;
  if (props.counts) {
    const line = helpfulLine(r);
    return line ? <span class="small">{line}</span> : null;
  }
  const href = `/reviews/${r.publicId}/helpful`;
  return (
    <div class="vote" role="group" aria-label={t('Was this review by {name} helpful?', { name: r.displayName })}>
      <span class="vote-q" aria-hidden="true">
        {t('Was this review helpful?')}
      </span>
      <a class="vote-btn vote-yes" href={href} rel="nofollow" data-vote="yes">
        <span>
          {t('Yes')} (<span data-count>{r.helpfulCount}</span>)
        </span>
      </a>
      <a class="vote-btn vote-no" href={href} rel="nofollow" data-vote="no">
        <span>
          {t('No')} (<span data-count>{r.notHelpfulCount}</span>)
        </span>
      </a>
    </div>
  );
}

/** The writer's own words, never translated; only NaiView's note where a part was taken down has a Hindi version. */
const wrote = (text: string): string => (text === COPY_NOTE ? t(COPY_NOTE) : text);

export function ReviewCard(props: {
  review: ReviewRow; needs?: NeedRow[]; reply?: ReplyRow; report?: string; voteCounts?: boolean; bare?: boolean; children?: Child;
  /** The writer's public profile, when it is on and shows this card's name. */
  profile?: string;
}) {
  const r = props.review;
  const answered = (props.needs ?? []).filter((n) => r.needAnswers[n.id] !== undefined);
  const reply = props.reply;
  const meta = [labelOf(ROLES, r.reviewerRole), labelOf(COMPANY_SIZE, r.companySizeBand), labelOf(INDUSTRY, r.industry)].flatMap((x) => (x ? [known(x)] : [])).join(' · ');
  const used = labelOf(DURATION, r.usageDuration);
  const proof = known(proofOf(r));
  const parts = Object.entries(r.parts).filter(([, v]) => v > 0);
  const thumbs = Object.entries(r.featureThumbs);
  const liked = thumbs.filter(([, up]) => up).map(([name]) => name);
  const disliked = thumbs.filter(([, up]) => !up).map(([name]) => name);
  return (
    <article class={props.bare ? 'review' : 'card review'} id={`r-${r.publicId}`}>
      <div class="review-head">
        <div class="who">
          <span class="avatar" aria-hidden="true">{initials(r.displayName)}</span>
          <div class="stack-xs stack">
            {props.profile ? (
              <a href={props.profile} class="who-name">
                {r.displayName}
              </a>
            ) : (
              <span class="who-name">{r.displayName}</span>
            )}
            <span class="small">{meta || t('Reviewer')}</span>
          </div>
        </div>
        <div class="chips">
          {r.verificationLevel >= 3 ? (
            <Chip tone="ok" icon="shield">
              {t('Proof of use')} · {proof}
            </Chip>
          ) : r.verificationLevel === 2 ? (
            <Chip tone="ok" icon="shield">
              {t('Verified')} · {proof}
            </Chip>
          ) : r.verificationLevel === 1 ? (
            <Chip icon="check">{t('Email confirmed')}</Chip>
          ) : (
            <Chip>{t('Not verified')}</Chip>
          )}
          {r.source === 'invited' ? <Chip tone="blue">{t('Invited by the business')}</Chip> : null}
          {r.source === 'incentivized' ? <Chip tone="warn">{t('Incentivized')}</Chip> : null}
          {r.editAskedBy ? <Chip tone="neutral">{t('Updated after {name} asked', { name: r.editAskedBy })}</Chip> : null}
          {r.withheldIn === 'IN' ? <Chip tone="neutral">{t('Hidden in India by a government order')}</Chip> : null}
        </div>
      </div>
      <div class="row row-sm">
        <Stars rating={r.rating} />
        <span class="small">
          {r.publishedAt ? formatDate(r.publishedAt) : ''}
          {used ? ` · ${t('Used for {time}', { time: known(used).toLowerCase() })}` : ''}
          {r.editedAt ? ` · ${t('Edited {date}', { date: formatDate(r.editedAt) })}` : ''}
        </span>
      </div>
      <h3 class="review-title" lang={langAttr(r.title)}>
        {r.title}
      </h3>
      <dl>
        <div>
          <dt>{t('Does well')}</dt>
          <dd lang={langAttr(wrote(r.likesText))}>{wrote(r.likesText)}</dd>
        </div>
        <div>
          <dt>{t('Lets them down')}</dt>
          <dd lang={langAttr(wrote(r.dislikesText))}>{wrote(r.dislikesText)}</dd>
        </div>
        {r.problemText ? (
          <div>
            <dt>{t('What changed')}</dt>
            <dd lang={langAttr(wrote(r.problemText))}>{wrote(r.problemText)}</dd>
          </div>
        ) : null}
      </dl>
      {answered.length ? (
        <ul class="chips need-answers" aria-label={t('Does it do the job?')}>
          {answered.map((n) => (
            <li>
              <Chip tone={r.needAnswers[n.id] ? 'ok' : 'neutral'} icon={r.needAnswers[n.id] ? 'check' : 'x'}>
                <span class="visually-hidden">{r.needAnswers[n.id] ? t('Works:') : t('Doesn’t work:')} </span>
                <Own text={needName(n)} />
              </Chip>
            </li>
          ))}
        </ul>
      ) : null}
      {parts.length ? (
        <p class="small">
          {parts.map(([k, v]) => `${known(PART_LABEL[k] ?? k)} ${v}/5`).join(' · ')} · {t('Would recommend: {n}/10', { n: r.recommendScore })}
        </p>
      ) : null}
      {thumbs.length ? (
        <p class="small">
          {liked.length ? tx('Liked: {features}', { features: <Own text={liked.join(', ')} /> }) : null}
          {liked.length && disliked.length ? ' · ' : null}
          {disliked.length ? tx('Didn’t like: {features}', { features: <Own text={disliked.join(', ')} /> }) : null}
        </p>
      ) : null}
      {reply ? (
        <section class="reply" aria-label={t('Reply from {name}', { name: reply.vendorName })}>
          <p class="reply-head">
            <Icon name="chat" size={16} /> {t('Reply from {name}', { name: reply.vendorName })}
            <span class="small">
              {' '}
              · {replyDelay(r, reply)}
              {reply.editedAt ? ` · ${t('Edited {date}', { date: formatDate(reply.editedAt) })}` : ''}
            </span>
          </p>
          <p class="reply-body" lang={langAttr(reply.body)}>
            {reply.body}
          </p>
        </section>
      ) : null}
      {props.children}
      {props.bare ? null : (
        <div class="review-foot">
          <Votes review={r} counts={props.voteCounts} />
          <a href={props.report ?? `/reviews/${r.publicId}/report`} rel="nofollow" class="small link-quiet" aria-label={t('Report this review by {name}', { name: r.displayName })}>
            <Icon name="flag" size={14} /> {t('Report this review')}
          </a>
          <p class="vote-note small" role="status"></p>
        </div>
      )}
    </article>
  );
}

// ---- Reports (K04) ---------------------------------------------------------------------------------

type Crumb = { name: string; href?: string };

/** The review being reported, short enough to keep the form in view. */
function ReviewQuote(props: { review: ReviewRow }) {
  const r = props.review;
  return (
    <figure class="card quote">
      <div class="row row-sm">
        <Stars rating={r.rating} />
        <span class="small">
          {r.displayName}
          {r.publishedAt ? ` · ${formatDate(r.publishedAt)}` : ''}
        </span>
      </div>
      <blockquote class="review-title">{r.title}</blockquote>
    </figure>
  );
}

export function ReportPage(props: {
  review: ReviewRow;
  listingName: string;
  crumbs: Crumb[];
  kind: 'member' | 'vendor';
  reasons: readonly ReportReason[];
  action: string;
  back: string;
  form: { reason: string; details: string };
  errors: FieldError[];
  csrf: string;
}) {
  const vendor = props.kind === 'vendor';
  return (
    <div class="wrap wrap-slim">
      <Crumbs items={props.crumbs} />
      <div class="stack stack-sm">
        <h1 class="h1">{vendor ? 'Report a review to the Trust desk' : 'Report this review'}</h1>
        <p class="sub">
          {vendor
            ? `A person at NaiView checks every report about ${props.listingName}, and a review is never removed for being negative. It stays up while we check, unless it shares personal details or threatens someone.`
            : `A person at NaiView checks every report, and the writer is not told who reported it. The review stays up while we check, unless it shares personal details or threatens someone.`}
        </p>
      </div>
      <ReviewQuote review={props.review} />
      <ErrorSummary errors={props.errors} />
      <form method="post" action={props.action} class="stack" novalidate>
        <CsrfField token={props.csrf} />
        <RadioList
          id="reason"
          legend="What is wrong with this review?"
          options={props.reasons.map((r) => [r, REPORT_REASON_TEXT[r]])}
          value={props.form.reason}
          error={errFor(props.errors, 'reason')}
        />
        <TextArea
          id="details"
          label="What should the person checking look at?"
          hint={
            vendor
              ? `${REPORT_MIN} to ${REPORT_MAX} characters. Only NaiView’s Trust desk reads this. Say what records you checked, for example that no customer by this name or company exists.`
              : `${REPORT_MIN} to ${REPORT_MAX} characters. Only NaiView’s Trust desk reads this.`
          }
          value={props.form.details}
          error={errFor(props.errors, 'details')}
          rows={5}
          maxlength={REPORT_MAX + 100}
          minChars={REPORT_MIN}
        />
        <p class="small">We decide within 5 working days. Reports of personal details, threats or extortion are decided within 24 hours.</p>
        <div class="form-actions">
          <LinkButton href={props.back} kind="ghost">
            Cancel
          </LinkButton>
          <Button icon="flag">Send report</Button>
        </div>
      </form>
    </div>
  );
}

export function ReportSentPage(props: { report: ReportRow; already: boolean; back: string; backLabel: string }) {
  const r = props.report;
  return (
    <div class="status">
      <span class="status-ic">
        <Icon name="check" size={28} />
      </span>
      <h1 class="h1">{props.already ? 'You already reported this review' : 'Report sent'}</h1>
      <p class="sub">
        {props.already
          ? `You reported it on ${formatDate(r.createdAt)}: “${REPORT_REASON_TEXT[r.reason]}”. Each person can report a review once.`
          : `${r.reporterKind === 'vendor' ? '' : 'Thank you. '}${
              reportPriority(r.reason) === 'urgent' ? 'We check reports like this first, and may hide the review while we do.' : 'The review stays up while a person at NaiView checks it.'
            }${r.reporterKind === 'vendor' ? ' We’ll tell its writer, without saying who asked, and give them 7 days to answer.' : ''}`}{' '}
        {r.status === 'open' ? `We will decide by ${formatDate(r.dueAt)} and tell you what we decided.` : 'We have decided on it and told you what we decided.'}
      </p>
      <LinkButton href={props.back}>{props.backLabel}</LinkButton>
    </div>
  );
}

const SAVED: Record<'yes' | 'no' | 'none', string> = {
  yes: 'Saved: you found it helpful.',
  no: 'Saved: you didn’t find it helpful.',
  none: 'Your vote is taken back.',
};

/** The vote page (board 35): the no-JavaScript way to vote, and where app.js takes its form from. */
export function VotePage(props: {
  review: ReviewRow;
  listingName: string;
  vote: 'yes' | 'no' | null;
  saved: 'yes' | 'no' | 'none' | null;
  action: string;
  back: string;
  csrf: string;
}) {
  const r = props.review;
  const pill = (v: 'yes' | 'no') => (
    <button type="submit" name="vote" value={v} class={`vote-btn vote-${v}`} aria-pressed={props.vote === v ? 'true' : 'false'}>
      {v === 'yes' ? 'Yes' : 'No'}
    </button>
  );
  return (
    <div class="wrap wrap-confirm">
      <Card class="stack">
        {props.saved ? (
          <Alert tone="ok" role="status">
            {SAVED[props.saved]}
          </Alert>
        ) : null}
        <h1 class="h1">Was this review helpful?</h1>
        <div class="vote-review stack-xs stack">
          <Stars rating={r.rating} />
          <p class="strong">{r.title}</p>
          <p class="small">
            {r.displayName} · {props.listingName}
          </p>
        </div>
        <form method="post" action={props.action} id="vote-form" class="stack" data-yes={String(r.helpfulCount)} data-no={String(r.notHelpfulCount)}>
          <CsrfField token={props.csrf} />
          <div class="vote-pair">
            {pill('yes')}
            {pill('no')}
          </div>
          {props.vote ? (
            <Button kind="secondary" name="vote" value="none" block>
              Take my vote back
            </Button>
          ) : null}
        </form>
        <p class="small">Votes change the order under “Most helpful”, never the stars.</p>
        <a class="small" href={props.back}>
          ← Back to {props.listingName} reviews
        </a>
      </Card>
    </div>
  );
}

/** Why this person can't vote, in the line app.js shows under the review. */
export function NoVotePage(props: { title: string; why: string; action: Child }) {
  return (
    <div class="status">
      <span class="status-ic">
        <Icon name="info" size={28} />
      </span>
      <h1 class="h1">{props.title}</h1>
      <p class="sub" id="vote-why">
        {props.why}
      </p>
      {props.action}
    </div>
  );
}

// ---- Public reviewer profile (B07) -----------------------------------------------------------------

export function ReviewerPage(props: { profile: ProfileView; mine: boolean }) {
  const p = props.profile;
  return (
    <div class="wrap wrap-narrow stack stack-lg">
      <Crumbs items={[{ name: 'Home', href: '/' }, { name: p.name }]} />
      <Card class="stack stack-md">
        <div class="who">
          <span class="avatar" aria-hidden="true">
            {initials(p.name)}
          </span>
          <div class="stack-xs stack">
            <h1 class="h1">{p.name}</h1>
            <span class="small">On NaiView since {formatMonth(p.since)}</span>
          </div>
        </div>
        <div class="chips">
          <Chip icon="check">Email confirmed</Chip>
          {p.withProof ? (
            <Chip tone="ok" icon="shield">
              Proof of use on {plural(p.withProof, 'review')}
            </Chip>
          ) : null}
          {p.badges.map((b) => (
            <Chip tone="teal" icon="star">
              {b.name}
            </Chip>
          ))}
        </div>
        {p.badges.length ? (
          <p class="small">
            Badges come from live reviews by rule, never from payment. <a href="/trust/reviewer-badges">How badges work</a>
          </p>
        ) : null}
        <p class="p">
          {plural(p.items.length, 'review')} · {plural(p.helpful, 'helpful vote')} · {plural(p.categories, 'category', 'categories')}
        </p>
        {props.mine ? (
          <div>
            <LinkButton href="/account#profile" kind="secondary">
              Manage my profile
            </LinkButton>
          </div>
        ) : null}
      </Card>
      <h2 class="h2">Reviews ({p.items.length})</h2>
      {p.items.length === 0 ? (
        <Card>
          <p class="p">No reviews under this name yet.</p>
        </Card>
      ) : (
        p.items.map((i) => (
          <article class="card stack stack-sm">
            <p class="small">
              <a href={`/products/${i.product.slug}/reviews`}>{i.product.name}</a>
              {i.category ? ` · ${i.category}` : ''}
            </p>
            <ReviewCard review={i.review} bare />
            <p class="small">
              {plural(i.review.helpfulCount, 'person', 'people')} found it helpful. Vote or report it on the{' '}
              <a href={`/products/${i.product.slug}/reviews?sort=recent#r-${i.review.publicId}`}>{i.product.name} page</a>.
            </p>
          </article>
        ))
      )}
      <p class="small">
        {p.name} chose to show this profile. It lists only reviews written under this name; a review posted anonymously or under another name is never
        linked to it. Every review on NaiView is screened before it goes live.
      </p>
    </div>
  );
}
