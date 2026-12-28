/** The SEO console (G05): what search engines may list, what keeps pages out, moved addresses, and crawling. */
import type { FieldError } from '../../platform/forms';
import { formatDate, plural } from '../../platform/text';
import { Alert, Button, Card, Chip, CsrfField, ErrorSummary, errFor, Stat, TextField, type Tone } from '../../views/ui';
import type { RedirectForm, SeoConsole, SeoIssue } from '../discovery';

/** A redirect added by hand, as the console lists it. */
export interface RedirectLine {
  id: string;
  from: string;
  to: string;
  by: string;
  at: Date;
  removable: boolean;
  keptUntil: Date;
}

const LEVEL: Record<SeoIssue['level'], [string, Tone]> = { high: ['High', 'bad'], medium: ['Medium', 'warn'], low: ['Low', 'neutral'] };

export function SeoConsolePage(props: {
  d: SeoConsole;
  moves: { from: string; to: string; at: Date }[];
  redirects: RedirectLine[];
  blocked: string[];
  checkedAt: Date;
  site: string;
  /** Hindi pages are on. */
  hindi: boolean;
  csrf: string;
  form: RedirectForm;
  errors: FieldError[];
  done?: string;
}) {
  const d = props.d;
  const indexed = d.types.reduce((t, x) => t + x.indexed, 0);
  const waiting = d.types.reduce((t, x) => t + x.waiting, 0);
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">SEO console</h1>
          <p class="sub">What search engines may list, what keeps pages out, and what to fix next. Worked out from NaiView’s own rules each time the page opens.</p>
        </div>
      </div>
      <div class="cards cards-stats">
        <Stat label="Pages search may list" value={indexed.toLocaleString('en-US')} note={`In ${plural(d.sitemapFiles, 'sitemap file')}`} />
        <Stat label="Pages waiting" value={waiting.toLocaleString('en-US')} note="Shown with noindex, follow" />
        <Stat label="Issues" value={String(d.issues.length)} note={d.issues.length ? `${d.issues.filter((i) => i.level === 'high').length} high` : 'Nothing to fix'} />
      </div>
      <Card class="stack stack-sm" label="Search data">
        <h2 class="h2">Clicks, positions and tracked searches</h2>
        <p class="small">
          These come from Google Search Console, which isn’t connected yet: it needs the founder to prove naiview.com with Google. Until then this page shows only what NaiView
          works out itself.
        </p>
      </Card>
      <Card class="stack stack-sm" label="Page types">
        <h2 class="h2">Page types</h2>
        <div class="tbl-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>Type</th>
                <th>Address</th>
                <th>Listed in search when</th>
                <th class="num">Listed</th>
                <th class="num">Waiting</th>
              </tr>
            </thead>
            <tbody>
              {d.types.map((t) => (
                <tr>
                  <td class="strong">{t.type}</td>
                  <td>
                    <code>{t.example}</code>
                  </td>
                  <td>{t.rule}</td>
                  <td class="num">{t.indexed.toLocaleString('en-US')}</td>
                  <td class="num">{t.waiting.toLocaleString('en-US')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card class="stack stack-md" label="Issues">
        <div class="row row-between">
          <h2 class="h2">Issues</h2>
          <a href="/seo">Check again now</a>
        </div>
        {d.issues.length ? (
          d.issues.map((i) => (
            <div class="stack stack-xs">
              <h3 class="h3">
                <Chip tone={LEVEL[i.level][1]}>{LEVEL[i.level][0]}</Chip> {i.title}
              </h3>
              <p class="small">
                <strong>What’s wrong:</strong> {i.what}
              </p>
              <p class="small">
                <strong>Fix:</strong> {i.fix} <strong>Owner:</strong> {i.owner}.
              </p>
              {i.items.length ? (
                <ul class="small">
                  {i.items.map((x) => (
                    <li>{x}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ))
        ) : (
          <p class="small">No issues. Every page that may be listed is in a sitemap.</p>
        )}
        <p class="small">Checked {formatDate(props.checkedAt)}.</p>
      </Card>
      <Card class="stack stack-sm" label="Redirects" id="redirects">
        <h2 class="h2">Redirects (301)</h2>
        <p class="small">
          For pages that moved inside naiview.com, never to another site. A redirect answers only where the old address would show “page not found”, so it never hides a page that works. It stays at least a year; one added by mistake can be removed the same day.
        </p>
        {props.done ? (
          <Alert tone="ok" role="status">
            {props.done}
          </Alert>
        ) : null}
        <form method="post" action="/seo/redirects" class="stack stack-sm" novalidate>
          <CsrfField token={props.csrf} />
          <ErrorSummary errors={props.errors} />
          <div class="note-form">
            <TextField id="from" label="From" value={props.form.from} hint="The old address, like /guides/old-page" maxlength={300} error={errFor(props.errors, 'from')} class="note-field" />
            <TextField id="to" label="To" value={props.form.to} hint="Where it moved, like /categories/crm" maxlength={300} error={errFor(props.errors, 'to')} class="note-field" />
            <Button>Add redirect</Button>
          </div>
        </form>
        {props.redirects.length ? (
          <div class="tbl-wrap">
            <table class="tbl">
              <caption class="small">Added by hand</caption>
              <thead>
                <tr>
                  <th>From</th>
                  <th>To</th>
                  <th>Added</th>
                  <th>
                    <span class="visually-hidden">Action</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {props.redirects.map((x) => (
                  <tr>
                    <td>
                      <code>{x.from}</code>
                    </td>
                    <td>
                      <code>{x.to}</code>
                    </td>
                    <td>
                      {formatDate(x.at)} by {x.by}
                    </td>
                    <td>
                      {x.removable ? (
                        <form method="post" action={`/seo/redirects/${x.id}/remove`}>
                          <CsrfField token={props.csrf} />
                          <Button kind="secondary" size="sm" label={`Remove the redirect from ${x.from}`}>
                            Remove
                          </Button>
                        </form>
                      ) : (
                        <span class="small">Stays until {formatDate(x.keptUntil)}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p class="small">No redirects added by hand yet.</p>
        )}
        <h3 class="h3">When a product’s address changes</h3>
        <p class="small">Made on their own: the old address answers 301 to the new one.</p>
        {props.moves.length ? (
          <div class="tbl-wrap">
            <table class="tbl">
              <thead>
                <tr>
                  <th>From</th>
                  <th>To</th>
                  <th>Since</th>
                </tr>
              </thead>
              <tbody>
                {props.moves.map((m) => (
                  <tr>
                    <td>
                      <code>/products/{m.from}</code>
                    </td>
                    <td>
                      <code>/products/{m.to}</code>
                    </td>
                    <td>{formatDate(m.at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p class="small">No product has changed its address yet.</p>
        )}
      </Card>
      <Card class="stack stack-sm" label="Crawling and indexing">
        <h2 class="h2">Crawling and indexing</h2>
        <dl class="desk-words">
          <div>
            <dt>Sitemaps</dt>
            <dd>
              <a href={`${props.site}/sitemap.xml`}>One per page type</a>, under 50,000 addresses each, with the real last-changed date. Products split across{' '}
              {plural(d.productFiles, 'file')}.
            </dd>
          </div>
          <div>
            <dt>robots.txt</dt>
            <dd>Blocks {props.blocked.join(', ')}. Everything else that’s public is open.</dd>
          </div>
          <div>
            <dt>Canonical</dt>
            <dd>On every public page. Filters and sorting point to the main page.</dd>
          </div>
          <div>
            <dt>Languages</dt>
            <dd>
              {props.hindi
                ? 'hreflang en-IN, hi-IN and x-default, between buyer pages in English and the same pages in Hindi under /hi. Every other page is in English.'
                : 'hreflang en-IN and x-default. Buyer pages are built in Hindi too, but stay off until a person who reads Hindi has checked the words: /hi answers 404 and nothing links to it.'}
            </dd>
          </div>
          <div>
            <dt>AI search</dt>
            <dd>
              <a href={`${props.site}/llms.txt`}>llms.txt</a> lists the main pages and how ratings work.
            </dd>
          </div>
          <div>
            <dt>Same for everyone</dt>
            <dd>Crawlers get the same page as people, with no hidden text.</dd>
          </div>
        </dl>
      </Card>
    </>
  );
}
