/** The question bank (K11): the review form's extra questions, what waits for a second person, and the rules. */
import type { FieldError } from '../../platform/forms';
import { formatDate, formatMoment, plural } from '../../platform/text';
import { Alert, Button, Card, Chip, CsrfField, ErrorSummary, errFor, Icon, KeyValue, RadioList, SelectField, TextArea, TextField } from '../../views/ui';
import type { CategoryRow } from '../catalog';
import { BANK, type BankChange, type BankQuestion, changeWhat, KIND_NAME, PARTS } from '../reviews';

export interface BankForm {
  text: string;
  kind: string;
  place: string;
  why: string;
}

interface WaitingLine {
  w: BankChange;
  by: string;
  mine: boolean;
  /** Its words today, for a change to a question already on the form. */
  now: string | null;
  scope: string;
}

interface BankPageProps {
  categories: CategoryRow[];
  /** Null: the questions asked in every category. */
  category: CategoryRow | null;
  questions: BankQuestion[];
  answers: Map<string, number>;
  waiting: WaitingLine[];
  editing: BankQuestion | null;
  form: BankForm;
  errors: FieldError[];
  last: { at: Date; by: string; approver: string } | null;
  done?: { text: string; ok: boolean };
  csrf: string;
}

const EVERY = 'Every category';

function Waiting(props: { lines: WaitingLine[]; csrf: string }) {
  return (
    <Card tag="section" label="Waiting for a second person" class="stack">
      <h2 class="h2">Waiting for a second person</h2>
      <ul class="stack">
        {props.lines.map(({ w, by, mine, now, scope }) => (
          <li class="stack stack-sm" id={w.ref}>
            <span class="row row-sm">
              <span class="strong">{w.ref}</span>
              {mine ? <Chip tone="neutral">You asked</Chip> : null}
            </span>
            <span>{changeWhat(w)}</span>
            <KeyValue
              rows={[
                ...(w.what === 'change' && now && now !== w.text ? [['Now', now] as [string, string]] : []),
                ['Asked in', scope],
                ['Answered with', KIND_NAME[w.kind]],
                ...(w.place ? [['New place', String(w.place)] as [string, string]] : []),
                ['Why', w.reason],
              ]}
            />
            <span class="small">
              Asked by {by}, {formatMoment(w.askedAt)}.
            </span>
            <span class="row row-sm">
              {mine ? null : (
                <form method="post" action={`/question-bank/changes/${w.ref}/approve`}>
                  <CsrfField token={props.csrf} />
                  <Button size="sm" label={`Approve ${w.ref}`}>
                    Approve
                  </Button>
                </form>
              )}
              <form method="post" action={`/question-bank/changes/${w.ref}/close`}>
                <CsrfField token={props.csrf} />
                <Button size="sm" kind="secondary" label={`${mine ? 'Withdraw' : 'Turn down'} ${w.ref}`}>
                  {mine ? 'Withdraw' : 'Turn down'}
                </Button>
              </form>
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Why(props: { value: string; error?: string }) {
  return <TextArea id="why" label="Why?" hint={`${BANK.whyMin} to ${BANK.whyMax} characters. The second person reads this.`} value={props.value} rows={2} maxlength={BANK.whyMax} error={props.error} />;
}

const Wording = (props: { value: string; error?: string; hint: string }) => (
  <TextField id="text" label="Name" hint={props.hint} value={props.value} maxlength={BANK.textMax + 20} placeholder="Mobile app" autocomplete="off" error={props.error} />
);

export function BankPage(props: BankPageProps) {
  const { category: cat, questions, waiting, editing: q, form, errors: e } = props;
  const scope = cat?.slug ?? 'all';
  const base = `/question-bank?category=${scope}`;
  const name = cat?.name ?? EVERY;
  const live = questions.filter((x) => x.state === 'live');
  const asked = new Set(waiting.map((l) => l.w.questionId));
  const places = live.filter((x) => x.categoryId === (q?.categoryId ?? null));
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Question bank</h1>
          <p class="sub">Extra questions reviewers can answer, per category. All are optional.</p>
        </div>
        <form method="get" action="/question-bank" class="row">
          <SelectField id="category" label="Category" autosubmit value={scope} options={[['all', EVERY], ...props.categories.map((c): [string, string] => [c.slug, c.name])]} />
          <button type="submit" class="btn btn-secondary" data-js-hide>
            Show
          </button>
        </form>
      </div>
      {props.done ? (
        <Alert tone={props.done.ok ? 'ok' : 'warn'} role="status">
          {props.done.text}
        </Alert>
      ) : null}
      <ErrorSummary errors={e} />
      <div class="desk-grid">
        <div class="stack stack-lg">
          {waiting.length ? <Waiting lines={waiting} csrf={props.csrf} /> : null}
          <Card tag="section" label="Questions" class="stack">
            <div class="row row-between">
              <h2 class="h2">
                {name}: {plural(live.length, 'extra question')}
              </h2>
              <span class="small">
                {live.length} of {BANK.perReview} on a review
              </span>
            </div>
            {questions.length ? (
              <ul class="stack">
                {questions.map((x) => (
                  <li class="row row-between">
                    <span class="stack stack-xs grow">
                      <span class="strong">{x.text}</span>
                      <span class="small">
                        {KIND_NAME[x.kind]} · {plural(props.answers.get(x.id) ?? 0, 'answer')}
                        {cat && !x.categoryId ? ' · asked in every category' : ''}
                      </span>
                    </span>
                    {asked.has(x.id) ? <Chip tone="warn">Change waiting</Chip> : x.state === 'live' ? <Chip tone="ok">Live</Chip> : <Chip tone="neutral">Off</Chip>}
                    {asked.has(x.id) ? null : (
                      <a href={`/question-bank?category=${x.categoryId ? scope : 'all'}&edit=${x.id}#change`} class="btn btn-secondary btn-sm">
                        {x.state === 'live' ? 'Change' : 'Turn on'}
                        <span class="visually-hidden"> {x.text}</span>
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p class="p">{cat ? 'No extra questions. The form asks only the core questions.' : 'No question is asked in every category.'}</p>
            )}
          </Card>
          <Card tag="section" label={q ? 'Change a question' : 'Add a question'} id="change" class="stack">
            <h2 class="h2">{q ? (q.state === 'off' ? `Turn on “${q.text}”` : `Change “${q.text}”`) : 'Add a question'}</h2>
            <p class="small">
              {!q
                ? cat
                  ? `Asked on reviews in ${cat.name}. To ask it everywhere, choose “${EVERY}” first.`
                  : 'Asked on reviews in every category.'
                : q.state === 'off'
                  ? 'It goes back on the form in the same words, after the others.'
                  : 'New words start a new question with its own answers. Old reviews keep the words they answered.'}
            </p>
            <form method="post" action={q ? `/question-bank/questions/${q.id}?category=${scope}#change` : `${base}#change`} class="stack" novalidate>
              <CsrfField token={props.csrf} />
              {q ? null : <RadioList id="kind" legend="Answered with" options={[['stars', '1 to 5 stars, or “Didn’t use it”'], ['thumbs', 'Thumbs up or down, or “Didn’t use it”']]} value={form.kind} error={errFor(e, 'kind')} />}
              {q?.state === 'off' ? null : <Wording value={form.text} error={errFor(e, 'text')} hint={`What reviewers see, ${BANK.textMin} to ${BANK.textMax} characters. Neutral words only.`} />}
              {q?.state === 'live' && places.length > 1 ? (
                <SelectField id="place" label="Place" hint={cat ? 'Questions for every category always come first.' : undefined} options={places.map((_, i): [string, string] => [String(i + 1), String(i + 1)])} value={form.place} error={errFor(e, 'place')} />
              ) : null}
              {q?.state === 'off' && errFor(e, 'text') ? <Alert tone="bad">{errFor(e, 'text')}</Alert> : null}
              <Why value={form.why} error={errFor(e, 'why')} />
              <div class="row row-sm">
                <Button name="go" value={q ? (q.state === 'off' ? 'on' : 'change') : 'add'}>
                  Send for approval
                </Button>
                {q?.state === 'live' ? (
                  <Button kind="secondary" name="go" value="off">
                    Ask to turn it off
                  </Button>
                ) : null}
                {q ? (
                  <a href={base} class="btn btn-ghost">
                    Cancel
                  </a>
                ) : null}
              </div>
            </form>
          </Card>
          <Card tag="section" label="Core questions" class="stack stack-sm">
            <div class="row row-between">
              <h2 class="h2">Core questions</h2>
              <span class="small">Same in every category</span>
            </div>
            <ul class="checks">
              {[
                'Overall stars, 1 to 5, and how strongly they recommend it, 0 to 10',
                `Stars for each part: ${PARTS.map(([, label]) => label.toLowerCase()).join(', ')}`,
                'Title, what it does well, where it lets them down, what changed',
                'How they know the product, role, how often, how long, proof, outside rewards',
              ].map((t) => (
                <li>
                  <Icon name="check" size={16} />
                  <span>{t}</span>
                </li>
              ))}
            </ul>
            <p class="small">Scores, search data and moderation depend on these, so they’re fixed and can’t be changed or turned off here. A category’s needs are on Needs, and features come from each listing.</p>
          </Card>
        </div>
        <Card tag="section" label="Rules" class="stack stack-sm">
          <h2 class="h2">Rules</h2>
          <ul class="checks">
            {[
              `At most ${BANK.perReview} extra questions on a review, those for every category included`,
              'Neutral words. No “best”, “love” or “amazing”',
              'Never personal data: no phone, salary, religion, caste, age or address',
              'No name that is already a question, a part or a need on the form',
              'A second person approves every change',
              'Changes apply to new reviews only. Old reviews keep the questions they answered',
              'Answers don’t show to buyers or change a rating. The writer, our moderators and the business’s totals have them',
            ].map((t) => (
              <li>
                <Icon name="check" size={16} />
                <span>{t}</span>
              </li>
            ))}
          </ul>
          {props.last ? (
            <p class="small">
              Last change {formatDate(props.last.at)} by {props.last.by}, approved by {props.last.approver}
            </p>
          ) : null}
          <a href="/approvals">All approvals</a>
          <a href="/categories">All categories</a>
        </Card>
      </div>
    </>
  );
}
