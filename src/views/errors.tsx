/** Error pages (screen Q01): plain words, what to do next, and a reference for support. */
import type { Child } from 'hono/jsx';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { Ctx } from '../platform/http/context';
import { render } from './render';
import { Icon, type IconName, LinkButton } from './ui';

export function StatusPage(props: {
  icon: IconName; tone?: 'bad' | 'warn' | 'teal'; title: string; children: Child; reference?: string; actions?: Child;
}) {
  return (
    <div class="status">
      <span class={`status-ic ${props.tone === 'teal' ? '' : props.tone ?? ''}`}>
        <Icon name={props.icon} size={28} />
      </span>
      <h1 class="h1">{props.title}</h1>
      <div class="stack">{props.children}</div>
      {props.actions ? <div class="row">{props.actions}</div> : null}
      {props.reference ? (
        <p class="small">
          Reference <span class="ref">{props.reference}</span>. Give this to support if you contact us.
        </p>
      ) : null}
    </div>
  );
}

function ref(c: Ctx) {
  return `NV-${c.var.requestId}`;
}

/** The desk shares these pages, but the public header, footer and links would all lead to pages the desk doesn't have. */
function onDesk(c: Ctx): boolean {
  return new URL(c.req.url).hostname === new URL(c.var.deps.config.adminUrl).hostname;
}

function deskOr(c: Ctx) {
  const desk = onDesk(c);
  return {
    desk,
    area: desk ? ({ area: 'bare' } as const) : {},
    home: <LinkButton href="/">{desk ? 'Go to the desk home' : 'Go to the home page'}</LinkButton>,
  };
}

export function notFound(c: Ctx) {
  const d = deskOr(c);
  return render(
    c,
    { title: 'Page not found | NaiView', robots: 'noindex, nofollow', ...d.area },
    <StatusPage
      icon="search"
      tone="warn"
      title="We couldn’t find that page"
      reference={ref(c)}
      actions={
        d.desk ? (
          d.home
        ) : (
          <>
            {d.home}
            <LinkButton href="/search" kind="secondary" icon="search">
              Open search
            </LinkButton>
            <LinkButton href="/help" kind="ghost">
              Help center
            </LinkButton>
          </>
        )
      }
    >
      <p class="sub">The address may be mistyped, or the page may be gone.{d.desk ? '' : ' Try searching for the product or category.'}</p>
    </StatusPage>,
    404,
  );
}

/** `why` says more than the general words, such as which role was refused; `also` is one more way on. */
export function forbidden(c: Ctx, kind: 'csrf' | 'denied' = 'denied', why?: string, also?: Child) {
  const csrf = kind === 'csrf';
  const d = deskOr(c);
  return render(
    c,
    { title: csrf ? 'This form expired | NaiView' : 'You can’t open this page | NaiView', robots: 'noindex, nofollow', ...d.area },
    <StatusPage icon="lock" tone="bad" title={csrf ? 'This form expired' : 'You can’t open this page'} reference={ref(c)} actions={<>{d.home}{also}</>}>
      <p class="sub">
        {csrf
          ? 'For your safety we only accept forms sent from a NaiView page in this browser. Go back, reload the page and send it again.'
          : why ??
            (d.desk
              ? 'Your roles don’t include this page. If you need it, ask an admin.'
              : 'Your account doesn’t have access to this page. If you think it should, ask the owner of the business account.')}
      </p>
    </StatusPage>,
    403,
  );
}

export function badRequest(c: Ctx) {
  const d = deskOr(c);
  return render(
    c,
    { title: 'Something in the request was wrong | NaiView', robots: 'noindex, nofollow', ...d.area },
    <StatusPage icon="alert" tone="warn" title="We couldn’t read that request" reference={ref(c)} actions={d.home}>
      <p class="sub">Go back, check the form and try again.</p>
    </StatusPage>,
    400,
  );
}

/** A body too big to read. A form gets a page that says what to change; anything else, such as JSON, only the status. */
export function tooLarge(c: Ctx, title: string, words: string) {
  if (!/^(multipart\/form-data|application\/x-www-form-urlencoded)/i.test(c.req.header('content-type') ?? '')) return c.text('Too large', 413);
  const d = deskOr(c);
  return render(
    c,
    { title: `${title} | NaiView`, robots: 'noindex, nofollow', ...d.area },
    <StatusPage icon="alert" tone="warn" title={title} reference={ref(c)} actions={d.home}>
      <p class="sub">{words}</p>
    </StatusPage>,
    413,
  );
}

export function tooMany(c: Ctx, retryAfterSec: number, what = 'tries') {
  const minutes = Math.max(1, Math.ceil(retryAfterSec / 60));
  const d = deskOr(c);
  c.header('Retry-After', String(retryAfterSec));
  return render(
    c,
    { title: 'Please wait a moment | NaiView', robots: 'noindex, nofollow', ...d.area },
    <StatusPage icon="clock" tone="warn" title="Please wait a moment" reference={ref(c)} actions={d.home}>
      <p class="sub">
        Too many {what} from this connection. Try again in {minutes} {minutes === 1 ? 'minute' : 'minutes'}.{d.desk ? '' : ' You can still browse and read reviews.'}
      </p>
    </StatusPage>,
    429,
  );
}

export function serverError(c: Ctx, status: ContentfulStatusCode = 500) {
  const d = deskOr(c);
  return render(
    c,
    { title: 'Something went wrong | NaiView', robots: 'noindex, nofollow', ...d.area },
    <StatusPage
      icon="alert"
      tone="bad"
      title="Something went wrong on our side"
      reference={ref(c)}
      actions={
        <>
          {d.home}
          {d.desk ? null : (
            <LinkButton href="/status" kind="secondary">
              Status page
            </LinkButton>
          )}
        </>
      }
    >
      <p class="sub">It isn’t your fault. Try again in a minute. If it keeps happening, email support@naiview.com with the reference below.</p>
    </StatusPage>,
    status,
  );
}
