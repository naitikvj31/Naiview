/** Help center pages (screen H01). Work without scripts. */
import { formatDate, plural } from '../../platform/text';
import { type Level, STATUS_PATH, TONE } from '../status';
import { Alert, Button, Card, Chip, Crumbs, CsrfField, ErrorSummary, errFor, type FieldError, Icon, LinkButton, RadioList, TextArea, TextField } from '../../views/ui';
import { type Article, HELP, REASON_LABEL, REASONS, readingMinutes, ROLE_LABEL, ROLES, type Role } from './domain';

export const PATH = '/help';

/** On every help page (section 71). */
function Safety() {
  return (
    <Card label="NaiView support never asks">
      <p class="p">
        <Icon name="shield" size={16} /> NaiView support never asks for your password, a code, your card number, or for you to install an app or pay a person.
      </p>
      <a href="/trust/is-this-naiview">Is this really NaiView?</a>
    </Card>
  );
}

function Contact() {
  return (
    <Card label="Still stuck?">
      <h2 class="h2">Still stuck?</h2>
      <p class="p">Write to support and a person replies within 2 working days. Say what you tried, and leave out passwords, codes and card numbers.</p>
      <div class="row">
        <LinkButton href="/support/new" kind="secondary" icon="mail">
          Contact support
        </LinkButton>
        <a href="/support/cases">My tickets</a>
      </div>
    </Card>
  );
}

function ArticleList(props: { items: Article[] }) {
  return (
    <nav class="link-list" aria-label="Articles">
      {props.items.map((a) => (
        <a href={`${PATH}/${a.slug}`}>{a.title}</a>
      ))}
    </nav>
  );
}

function Search(props: { q: string; error?: string }) {
  return (
    <form method="get" action={PATH} role="search" class="stack" novalidate>
      <TextField id="q" label="Search help articles" value={props.q} error={props.error} maxlength={100} autocomplete="off" placeholder="For example: edit my review" />
      <div>
        <Button icon="search">Search help</Button>
      </div>
    </form>
  );
}

/** What the status page says now, so nobody files a case about a known problem. */
function StatusLine(props: { status: { level: Level; title: string | null } }) {
  const s = props.status;
  const text = s.level === 'ok' ? 'All systems working' : s.level === 'maintenance' ? 'Planned maintenance under way' : (s.title ?? 'More than one problem right now');
  return (
    <p class="small">
      <Chip tone={TONE[s.level]}>{text}</Chip> <a href={STATUS_PATH}>NaiView status</a>
    </p>
  );
}

export function HelpHome(props: { status: { level: Level; title: string | null }; role: Role; q: string; results: Article[] | null; tooShort: boolean; items: Article[] }) {
  const searching = props.results !== null;
  return (
    <div class="wrap">
      <div class="stack stack-sm">
        <h1 class="h1">How can we help?</h1>
        <p class="sub">Short answers about reviews, your account and your business page.</p>
        <StatusLine status={props.status} />
      </div>
      <div class="two-col">
        <div class="main">
          <Card label="Help articles">
            <Search q={props.q} error={props.tooShort ? `Type at least ${HELP.searchMin} letters.` : undefined} />
            {searching ? (
              <>
                <h2 class="h2" aria-live="polite">
                  {plural(props.results!.length, 'article')} for “{props.q}”
                </h2>
                {props.results!.length ? (
                  <ArticleList items={props.results!} />
                ) : (
                  <p class="p">
                    No articles match “{props.q}”. Try other words, or <a href="/support/new">contact support</a>.
                  </p>
                )}
                <a href={PATH}>All articles</a>
              </>
            ) : (
              <>
                <nav class="tabs" aria-label="Articles for">
                  {ROLES.map((r) => (
                    <a href={r === 'reviewers' ? PATH : `${PATH}?for=${r}`} aria-current={r === props.role ? 'page' : undefined}>
                      {ROLE_LABEL[r]}
                    </a>
                  ))}
                </nav>
                <ArticleList items={props.items} />
              </>
            )}
          </Card>
        </div>
        <div class="side">
          <Contact />
          <Safety />
        </div>
      </div>
    </div>
  );
}

export function ArticlePage(props: { a: Article; csrf: string }) {
  const a = props.a;
  return (
    <div class="wrap">
      <Crumbs items={[{ name: 'Help center', href: PATH }, { name: ROLE_LABEL[a.role], href: a.role === 'reviewers' ? PATH : `${PATH}?for=${a.role}` }, { name: a.title }]} />
      <div class="two-col">
        <div class="main">
          <Card tag="article" label={a.title}>
            <div class="stack stack-xs">
              <h1 class="h1">{a.title}</h1>
              <p class="small muted">
                Updated {formatDate(new Date(`${a.updated}T12:00:00Z`))} · {plural(readingMinutes(a), 'minute')} read
              </p>
            </div>
            <ol class="steps-list">
              {a.steps.map((s) => (
                <li>{s}</li>
              ))}
            </ol>
            {(a.code ?? []).map((x) => (
              <>
                <h2 class="h3">{x.title}</h2>
                <div class="preview tbl-wrap" tabindex={0} role="region" aria-label={x.title}>
                  <pre>
                    <code>{x.text}</code>
                  </pre>
                </div>
              </>
            ))}
            <div>
              <LinkButton href={a.go.href} iconRight="arrow">
                {a.go.label}
              </LinkButton>
            </div>
          </Card>
          <Card label="Was this helpful?" id="feedback">
            <form method="post" action={`${PATH}/${a.slug}/feedback`} class="stack">
              <CsrfField token={props.csrf} />
              <h2 class="h2">Was this helpful?</h2>
              <div class="row">
                <Button kind="secondary" name="said" value="yes" icon="check">
                  Yes
                </Button>
                <Button kind="secondary" name="said" value="no" icon="x">
                  No
                </Button>
              </div>
            </form>
          </Card>
        </div>
        <div class="side">
          <Contact />
          <Safety />
        </div>
      </div>
    </div>
  );
}

export interface NoValues {
  why: string;
  comment: string;
}

/** After “No”: what went wrong. Also where a “Yes” or a sent “No” says thanks. */
export function FeedbackPage(props: { a: Article; csrf: string; done: 'yes' | 'no' | null; values: NoValues; errors: FieldError[]; refused?: boolean }) {
  const a = props.a;
  return (
    <div class="wrap wrap-narrow">
      <Crumbs items={[{ name: 'Help center', href: PATH }, { name: a.title, href: `${PATH}/${a.slug}` }, { name: 'Feedback' }]} />
      {props.done ? (
        <Card label="Thank you">
          <h1 class="h2">Feedback on “{a.title}”</h1>
          <Alert tone="ok" role="status" title={props.done === 'yes' ? 'Thanks, glad it helped.' : 'Thanks for telling us.'}>
            {props.done === 'no' ? <p>The help team reads every “No” and updates the article within a week.</p> : null}
          </Alert>
          <div class="row">
            <LinkButton href={`${PATH}/${a.slug}`} kind="secondary">
              Back to the article
            </LinkButton>
            <LinkButton href={PATH} kind="ghost">
              All help articles
            </LinkButton>
          </div>
        </Card>
      ) : (
        <Card label="What went wrong?">
          <h1 class="h2">What went wrong with “{a.title}”?</h1>
          {props.refused ? (
            <Alert tone="warn" role="alert" title="Too many answers from this connection">
              <p>Try again in an hour.</p>
            </Alert>
          ) : null}
          <ErrorSummary errors={props.errors} />
          <form method="post" action={`${PATH}/${a.slug}/feedback`} class="stack" novalidate>
            <CsrfField token={props.csrf} />
            <input type="hidden" name="said" value="no" />
            <RadioList id="why" legend="What went wrong?" options={REASONS.map((r) => [r, REASON_LABEL[r]])} value={props.values.why} error={errFor(props.errors, 'why')} />
            <TextArea
              id="comment"
              label="Anything else?"
              optional
              hint={`Up to ${HELP.commentMax} characters. Don’t include passwords, codes or contact details.`}
              value={props.values.comment}
              error={errFor(props.errors, 'comment')}
              maxlength={HELP.commentMax}
              rows={3}
            />
            <div>
              <Button>Send feedback</Button>
            </div>
          </form>
        </Card>
      )}
      <Safety />
    </div>
  );
}
