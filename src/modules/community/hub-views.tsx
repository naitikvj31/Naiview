/** The community: the hub, a category's questions, one of them with its answers, and the signed-in forms. The public pages are cached, so they hold no forms. */
import type { FieldError } from '../../platform/forms';
import { formatDate, num, plural } from '../../platform/text';
import { Alert, Button, Card, Chip, Crumbs, CsrfField, ErrorSummary, errFor, Icon, LinkButton, RadioList, SelectField, TextArea, TextField } from '../../views/ui';
import type { CategoryRow, NeedRow } from '../catalog';
import { type About, answerLine, type TopicStanding } from './about';
import { COMMUNITY_PATH, cut, QA, shownAs, topicPath } from './domain';
import type { FollowLine } from './follow';
import type { AnswerRow, QuestionRow } from './repo';
import { MAX_PRODUCTS } from './tables';
import { AnswerCard, HideName, Pager } from './views';

export interface HubLine {
  q: QuestionRow;
  answers: number;
  /** "Patang CRM", or "CRM software". */
  about: string;
  path: string;
}

export interface Named {
  id: string;
  name: string;
  slug: string;
}

const HOME = { name: 'Home', href: '/' };
const HUB = { name: 'Community', href: COMMUNITY_PATH };

export function hubCrumbs(category?: CategoryRow | null, last?: string) {
  return <Crumbs items={[HOME, HUB, ...(category ? [{ name: category.name, href: topicPath(category.slug) }] : []), ...(last ? [{ name: last }] : [])]} />;
}

const askedBy = (q: QuestionRow) => `${q.authorName}${q.company ? `, works at ${q.company}` : ''}`;

/** The hub, or one category's part of it. */
export function HubPage(props: {
  category: CategoryRow | null;
  needs: NeedRow[];
  need: NeedRow | null;
  categories: CategoryRow[];
  items: HubLine[];
  total: number;
  unanswered: number;
  /** The Unanswered tab is open. */
  waiting: boolean;
  page: number;
  pages: number;
}) {
  const { category: cat, need } = props;
  const base = cat ? topicPath(cat.slug) : COMMUNITY_PATH;
  const href = (o: { waiting?: boolean; page?: number; need?: string }) => {
    const p = new URLSearchParams();
    if (o.need) p.set('need', o.need);
    if (o.waiting) p.set('show', 'unanswered');
    if (o.page && o.page > 1) p.set('page', String(o.page));
    return p.size ? `${base}?${p}` : base;
  };
  const askPath = cat ? `${COMMUNITY_PATH}/ask?category=${cat.slug}` : `${COMMUNITY_PATH}/ask`;
  return (
    <div class="wrap wrap-narrow">
      {hubCrumbs(cat)}
      <div class="list-head">
        <div class="stack stack-sm">
          <h1 class="h1">{cat ? `Questions about ${cat.listName}` : 'Community'}</h1>
          <p class="sub">{cat ? 'Ask what you want to know before you choose. Other members and the businesses can answer.' : 'Ask people who use business software what you want to know before you buy.'}</p>
        </div>
        <div class="row row-sm">
          {cat ? (
            <LinkButton href={`${base}/follow`} rel="nofollow" kind="secondary">
              Follow this category
            </LinkButton>
          ) : null}
          <LinkButton href={askPath} icon="plus">
            Ask a question
          </LinkButton>
        </div>
      </div>
      <nav class="tabs" aria-label="Questions to show">
        <a href={href({ need: need?.slug })} aria-current={props.waiting ? undefined : 'page'}>
          Latest ({num(props.total)})
        </a>
        <a href={href({ need: need?.slug, waiting: true })} aria-current={props.waiting ? 'page' : undefined}>
          Unanswered ({num(props.unanswered)})
        </a>
      </nav>
      <div class="two-col">
        <div class="main">
          {need ? (
            <p class="p">
              Questions about “{need.name}”. <a href={href({ waiting: props.waiting })}>Show all</a>
            </p>
          ) : null}
          {props.items.length ? (
            <Card label={props.waiting ? 'Questions with no answer yet' : 'Latest questions'}>
              <ul class="versions">
                {props.items.map((x) => (
                  <li>
                    <a href={x.path} class="strong scam-body">
                      {x.q.body}
                    </a>
                    <Chip tone={x.answers ? 'ok' : 'neutral'}>{x.answers ? plural(x.answers, 'answer') : 'No answers yet'}</Chip>
                    <span class="small">
                      {x.about} · {askedBy(x.q)} · {formatDate(x.q.createdAt)}
                      {x.q.choices ? ' · Poll' : ''}
                      {x.q.acceptedAnswerId ? ' · Has an accepted answer' : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : (
            <Card>
              <p class="p">{props.waiting && props.total ? 'Every question here has an answer.' : 'No questions here yet. Ask the first one.'}</p>
            </Card>
          )}
          <Pager page={props.page} pages={props.pages} href={(page) => href({ need: need?.slug, waiting: props.waiting, page })} />
        </div>
        <div class="side">
          {cat && props.needs.length ? (
            <Card>
              <h2 class="h2">By need</h2>
              <div class="link-list">
                {props.needs.map((n) => (
                  <a href={href({ need: n.slug })} rel="nofollow" aria-current={n.id === need?.id ? 'true' : undefined}>
                    {n.name}
                  </a>
                ))}
              </div>
            </Card>
          ) : null}
          {cat ? (
            <Card>
              <h2 class="h2">Looking for reviews?</h2>
              <p class="p">
                <a href={`/categories/${cat.slug}`}>Compare {cat.listName}</a> by what reviewers say.
              </p>
            </Card>
          ) : (
            <Card>
              <h2 class="h2">By category</h2>
              <div class="link-list">
                {props.categories.map((c) => (
                  <a href={topicPath(c.slug)}>{c.name}</a>
                ))}
              </div>
            </Card>
          )}
          <Card>
            <h2 class="h2">How it works</h2>
            <p class="p">Anyone can read. Sign in to ask or answer. A business’s answer always says so, and nothing here changes a product’s rating or rank.</p>
            <p class="p">
              <a href="/trust/guidelines#questions">What isn’t allowed</a>
            </p>
          </Card>
        </div>
      </div>
    </div>
  );
}

function QuestionCard(props: { q: QuestionRow; category: CategoryRow; need: NeedRow | null; h1?: boolean; report: boolean; base: string }) {
  const { q } = props;
  return (
    <Card id="question">
      {props.h1 ? <h1 class="h1 scam-body">{q.body}</h1> : <p class="strong scam-body">{q.body}</p>}
      {q.details ? <p class="reply-body">{q.details}</p> : null}
      <div class="row row-between">
        <p class="small">
          Asked by {askedBy(q)} on {formatDate(q.createdAt)} · {props.category.name}
          {props.need ? ` · ${props.need.name}` : ''}
        </p>
        {props.report ? (
          <a href={`${props.base}/report`} rel="nofollow" class="small link-quiet">
            <Icon name="flag" size={14} /> Report this question
          </a>
        ) : null}
      </div>
    </Card>
  );
}

const linesOf = (a: AnswerRow, about: About, named: Named[], reviewed: Set<string>): string[] => [
  ...[answerLine(a, about, false)].filter((x) => x !== null),
  // A name hidden on purpose could be guessed from the products its writer reviewed.
  ...(a.anonymous ? [] : named.filter((p) => reviewed.has(`${a.authorId} ${p.id}`)).map((p) => `Reviewed ${p.name}`)),
];

/** Votes for each choice; null while there are too few to show. */
type Tally = { total: number; each: number[] } | null;

function Poll(props: { q: QuestionRow; choices: string[]; tally: Tally }) {
  const { tally } = props;
  return (
    <Card id="poll">
      <h2 class="h2">Poll</h2>
      <ul class="versions">
        {props.choices.map((choice, i) => (
          <li>
            <span class="scam-body">{choice}</span>
            {tally ? <span class="strong">{Math.round((tally.each[i]! / tally.total) * 100)}%</span> : null}
            {tally ? <span class="small">{plural(tally.each[i]!, 'vote')}</span> : null}
          </li>
        ))}
      </ul>
      <p class="small">{tally ? `${plural(tally.total, 'vote')} in all. New ones can take 5 minutes to show.` : `Counts show from ${QA.votesShown} votes.`} A poll never changes a rating or a rank.</p>
      <div>
        <LinkButton href={`${base(props.q)}/vote`} rel="nofollow" kind="secondary">
          Vote
        </LinkButton>
      </div>
    </Card>
  );
}

interface ThreadProps {
  about: About;
  category: CategoryRow;
  need: NeedRow | null;
  question: QuestionRow;
  answers: AnswerRow[];
  /** Listed products the answers name. */
  products: Named[];
  /** "author listing" pairs with a live review. */
  reviewed: Set<string>;
  tally: Tally;
}

const base = (q: QuestionRow) => `${COMMUNITY_PATH}/${q.publicId}`;
const namedIn = (a: AnswerRow, products: Named[]) => a.products.flatMap((id) => products.filter((p) => p.id === id));

/** One question with its answers, the same for everyone who opens it. */
export function TopicQuestionPage(props: ThreadProps) {
  const { question: q, category } = props;
  return (
    <div class="wrap wrap-slim">
      {hubCrumbs(category, cut(q.body, 40))}
      <QuestionCard q={q} category={category} need={props.need} h1 report base={base(q)} />
      {q.choices ? <Poll q={q} choices={q.choices} tally={props.tally} /> : null}
      <section class="stack" aria-labelledby="answers-h">
        <h2 class="h2" id="answers-h">
          {props.answers.length ? plural(props.answers.length, 'answer') : 'No answers yet'}
        </h2>
        {props.answers.map((a, i) => {
          const named = namedIn(a, props.products);
          return (
            <AnswerCard
              answer={a}
              n={i + 1}
              lines={linesOf(a, props.about, named, props.reviewed)}
              named={named}
              accepted={a.id === q.acceptedAnswerId}
              accept=""
              report={`${base(q)}/answers/${a.publicId}/report`}
              asker={false}
              csrf={null}
              reported={false}
              own={false}
            />
          );
        })}
      </section>
      <Card id="answer">
        <h2 class="h2">Know the answer?</h2>
        <p class="p">Say what works for you. You can name products listed on NaiView.</p>
        <div class="row">
          <LinkButton href={`${base(q)}/answer`} rel="nofollow">
            Answer this question
          </LinkButton>
          <LinkButton href={`${base(q)}/follow`} rel="nofollow" kind="secondary">
            Follow it
          </LinkButton>
        </div>
        {props.answers.length ? (
          <p class="small">
            Did you ask it? <a href={`${base(q)}/answer#choose`} rel="nofollow">Mark the answer that helped</a>
          </p>
        ) : null}
      </Card>
      <p class="small">
        <a href={topicPath(category.slug)}>All questions about {category.listName}</a> · <a href="/trust/guidelines#questions">What isn’t allowed</a>
      </p>
    </div>
  );
}

/** Shown beside every form: who the post will be from, and the choice to leave the name out. */
function ShownAs(props: { name: string; line: string | null; mayHide: boolean; hidden: boolean; errors: FieldError[] }) {
  return (
    <>
      {props.mayHide ? <HideName checked={props.hidden} error={errFor(props.errors, 'anonymous')} /> : null}
      <p class="small">{shownAs(props.name, props.line)}</p>
    </>
  );
}

export interface AnswerForm {
  answer: string;
  products: string;
  anonymous: boolean;
}
export const NO_ANSWER: AnswerForm = { answer: '', products: '', anonymous: false };

/** The signed-in side of a question: write an answer, or, for the person who asked, choose the one that helped. */
export function TakePartPage(
  props: ThreadProps & {
    can: TopicStanding;
    viewerId: string;
    mine: AnswerRow | undefined;
    reported: Set<string>;
    mayHide: boolean;
    name: string;
    csrf: string;
    form: AnswerForm;
    errors: FieldError[];
    done?: string;
  },
) {
  const { question: q, category, can } = props;
  const asker = q.authorId === props.viewerId;
  const why =
    can.kind === 'staff'
      ? 'Staff accounts can’t ask or answer questions.'
      : can.kind === 'insider'
        ? `You work at ${can.company}, or you’re asking to join its team, and it has a product in this category. Its owners, admins and editors on NaiView answer here.`
        : null;
  const note = asker
    ? null
    : props.mine?.status === 'live'
      ? `You answered this on ${formatDate(props.mine.createdAt)}.`
      : props.mine
        ? 'A moderator removed your answer here, so you can’t answer this question again.'
        : why;
  const line = can.kind === 'business' ? `Answer from ${can.company}` : can.kind === 'member' && can.company ? `Works at ${can.company}` : null;
  return (
    <div class="wrap wrap-slim">
      {hubCrumbs(category, asker ? 'Your question' : 'Your answer')}
      {props.done ? (
        <Alert tone="ok" role="status">
          {props.done}
        </Alert>
      ) : null}
      <h1 class="h1">{asker ? 'Your question' : note ? 'This question' : 'Answer this question'}</h1>
      <QuestionCard q={q} category={category} need={props.need} report={false} base={base(q)} />
      {asker ? (
        <section class="stack" id="choose" aria-labelledby="choose-h">
          <h2 class="h2" id="choose-h">
            {props.answers.length ? 'Which answer helped?' : 'No answers yet'}
          </h2>
          <p class="p">{props.answers.length ? 'Mark one and it shows first for the next buyer.' : 'When answers come, mark the one that helped here.'}</p>
          {props.answers.map((a, i) => {
            const named = namedIn(a, props.products);
            return (
              <AnswerCard
                answer={a}
                n={i + 1}
                lines={linesOf(a, props.about, named, props.reviewed)}
                named={named}
                accepted={a.id === q.acceptedAnswerId}
                accept={`${base(q)}/accept`}
                report={`${base(q)}/answers/${a.publicId}/report`}
                asker
                csrf={props.csrf}
                reported={props.reported.has(a.id)}
                own={false}
              />
            );
          })}
        </section>
      ) : note ? (
        <Card>
          <p class="p">{note}</p>
        </Card>
      ) : (
        <Card id="answer">
          <form method="post" action={`${base(q)}/answer`} class="stack" novalidate>
            <CsrfField token={props.csrf} />
            <ErrorSummary errors={props.errors} />
            <TextArea
              id="answer"
              label="What you know about this"
              rows={6}
              maxlength={QA.answerMax}
              minChars={QA.answerMin}
              value={props.form.answer}
              hint="Say what you use and how, so the asker can judge your answer."
              error={errFor(props.errors, 'answer')}
            />
            <TextField
              id="products"
              label="Products you name"
              optional
              maxlength={300}
              value={props.form.products}
              hint={`Up to ${MAX_PRODUCTS} listed on NaiView, with commas between them. Each shows as a link.`}
              error={errFor(props.errors, 'products')}
            />
            <ShownAs name={props.name} line={line} mayHide={props.mayHide} hidden={props.form.anonymous} errors={props.errors} />
            <Button>Post answer</Button>
          </form>
        </Card>
      )}
      <p class="small">
        <a href={props.about.path}>Back to the question page</a>. A change can take a minute to show there.
      </p>
    </div>
  );
}

/** Which category, before the form: its needs depend on it. */
export function AskWherePage(props: { categories: CategoryRow[] }) {
  return (
    <div class="wrap wrap-slim">
      {hubCrumbs(null, 'Ask a question')}
      <div class="stack stack-sm">
        <h1 class="h1">What is your question about?</h1>
        <p class="sub">
          For one product, ask on its own page: <a href="/search">find the product</a>, then open Questions.
        </p>
      </div>
      <Card>
        <h2 class="h2">A category</h2>
        <div class="link-list">
          {props.categories.map((c) => (
            <a href={`${COMMUNITY_PATH}/ask?category=${c.slug}`}>{c.name}</a>
          ))}
        </div>
      </Card>
    </div>
  );
}

export interface AskForm {
  question: string;
  details: string;
  need: string;
  choices: string;
  anonymous: boolean;
}
export const NO_ASK: AskForm = { question: '', details: '', need: '', choices: '', anonymous: false };

export function AskPage(props: { category: CategoryRow; needs: NeedRow[]; can: TopicStanding; mayHide: boolean; name: string; csrf: string; form: AskForm; errors: FieldError[] }) {
  const { category, can, errors, form } = props;
  const why =
    can.kind === 'staff'
      ? 'Staff accounts can’t ask or answer questions.'
      : can.kind === 'business'
        ? `${can.company} has a product in this category, so you can answer questions here but not ask them.`
        : can.kind === 'insider'
          ? `You work at ${can.company}, or you’re asking to join its team, and it has a product in this category, so you can’t ask here.`
          : null;
  return (
    <div class="wrap wrap-slim">
      {hubCrumbs(category, 'Ask a question')}
      <h1 class="h1">Ask about {category.listName}</h1>
      <Card id="ask">
        {why ? (
          <p class="p">{why}</p>
        ) : (
          <form method="post" action={`${COMMUNITY_PATH}/ask?category=${category.slug}`} class="stack" novalidate>
            <CsrfField token={props.csrf} />
            <ErrorSummary errors={errors} />
            <TextArea
              id="question"
              label="Your question"
              rows={2}
              maxlength={QA.questionMax}
              minChars={QA.questionMin}
              value={form.question}
              hint="For example: Which one works when the internet is down?"
              error={errFor(errors, 'question')}
            />
            <TextArea
              id="details"
              label="Details"
              optional
              rows={4}
              maxlength={QA.detailsMax}
              value={form.details}
              hint="What you use now, your team size, or what you need it for."
              error={errFor(errors, 'details')}
            />
            <TextArea
              id="choices"
              label="Poll choices"
              optional
              rows={3}
              maxlength={400}
              value={form.choices}
              hint={`To make it a poll too: ${QA.choicesMin} to ${QA.choicesMax} choices, one on each line. You can’t change them later.`}
              error={errFor(errors, 'choices')}
            />
            {props.needs.length ? (
              <SelectField id="need" label="Is it about one of these needs?" optional placeholder="No, or not sure" options={props.needs.map((n): [string, string] => [n.slug, n.name])} value={form.need} error={errFor(errors, 'need')} />
            ) : null}
            <ShownAs name={props.name} line={can.kind === 'member' && can.company ? `Works at ${can.company}` : null} mayHide={props.mayHide} hidden={form.anonymous} errors={errors} />
            <Button>Post question</Button>
          </form>
        )}
      </Card>
    </div>
  );
}

/** One button: follow, or stop. The public pages are the same for everyone, so the choice lives here. */
export function FollowPage(props: { category: CategoryRow | null; what: 'question' | 'category'; name: string; back: string; action: string; following: boolean; own: boolean; emails: boolean; csrf: string; error?: string }) {
  const { what, following } = props;
  const wins = what === 'question' ? 'it gets an answer' : 'someone asks a question in it';
  return (
    <div class="wrap wrap-slim">
      {hubCrumbs(props.category, following ? 'Following' : 'Follow')}
      <h1 class="h1">{props.own ? 'This is your question' : following ? `You follow this ${what}` : `Follow this ${what}?`}</h1>
      <Card>
        <p class="strong scam-body">{props.name}</p>
        {props.error ? <Alert tone="warn" role="alert">{props.error}</Alert> : null}
        {props.own ? (
          <p class="p">We already email you about answers to your own questions, unless you turned that off in your account.</p>
        ) : (
          <>
            <p class="p">
              {props.emails
                ? `We email you when ${wins}, once a day at most for everything you follow. Each email has a link that stops them.`
                : 'Your emails about what you follow are off. You can turn them on in your account.'}
            </p>
            <form method="post" action={props.action}>
              <CsrfField token={props.csrf} />
              <input type="hidden" name="on" value={following ? 'no' : 'yes'} />
              <Button kind={following ? 'secondary' : 'primary'}>{following ? 'Stop following' : `Follow this ${what}`}</Button>
            </form>
          </>
        )}
      </Card>
      <p class="small">
        <a href={props.back}>Back to the {what === 'question' ? 'question' : 'questions'}</a> · <a href="/account/follows">Everything you follow</a>
      </p>
    </div>
  );
}

export function FollowsPage(props: { items: FollowLine[]; csrf: string }) {
  return (
    <div class="wrap wrap-slim">
      <Crumbs items={[HOME, { name: 'Your account', href: '/account' }, { name: 'What you follow' }]} />
      <div class="stack stack-sm">
        <h1 class="h1">What you follow</h1>
        <p class="sub">
          We email you what’s new, once a day at most. <a href="/account#emails">Change your emails</a>
        </p>
      </div>
      <Card>
        {props.items.length ? (
          <ul class="versions">
            {props.items.map((x) => (
              <li>
                <a href={x.path} class="strong scam-body">
                  {x.name}
                </a>
                <form method="post" action={x.action}>
                  <CsrfField token={props.csrf} />
                  <input type="hidden" name="on" value="no" />
                  <input type="hidden" name="from" value="list" />
                  <Button kind="secondary" size="sm" label={`Stop following ${x.name}`}>
                    Stop following
                  </Button>
                </form>
                <span class="small">
                  {x.kind === 'question' ? 'Question' : 'Category'} · since {formatDate(x.since)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p class="p">
            Nothing yet. Open a question or a category in the <a href={COMMUNITY_PATH}>community</a> and follow it.
          </p>
        )}
      </Card>
    </div>
  );
}

export function VotePage(props: { category: CategoryRow; q: QuestionRow; choices: string[]; path: string; voted: number | null; why: string | null; csrf: string; errors: FieldError[] }) {
  const { q, choices, voted } = props;
  return (
    <div class="wrap wrap-slim">
      {hubCrumbs(props.category, 'Vote')}
      <h1 class="h1 scam-body">{q.body}</h1>
      <Card>
        {voted !== null ? (
          <p class="p" role="status">
            You voted for “{choices[voted]}”.
          </p>
        ) : props.why ? (
          <p class="p">{props.why}</p>
        ) : (
          <form method="post" action={`${base(q)}/vote`} class="stack" novalidate>
            <CsrfField token={props.csrf} />
            <ErrorSummary errors={props.errors} />
            <RadioList id="choice" legend="Your vote" hint="One vote each, and it can’t be changed. Readers see only totals." options={choices.map((x, i): [string, string] => [String(i), x])} error={errFor(props.errors, 'choice')} />
            <Button>Send vote</Button>
          </form>
        )}
      </Card>
      <p class="small">
        <a href={props.path}>Back to the question page</a>
      </p>
    </div>
  );
}
