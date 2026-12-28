/** Error pages (screen Q01): plain words, what to do next, and a reference for support. */
import type { Child } from 'hono/jsx';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { Ctx } from '../platform/http/context';
import { known, t, tn, tx } from '../platform/words';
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
          {tx('Reference {ref}. Give this to support if you contact us.', { ref: <span class="ref">{props.reference}</span> })}
        </p>
      ) : null}
    </div>
  );
}

function ref(c: Ctx) {
  return `NV-${c.var.requestId}`;
}

export function notFound(c: Ctx) {
  return render(
    c,
    { title: `${t('Page not found')} | NaiView`, robots: 'noindex, nofollow' },
    <StatusPage
      icon="search"
      tone="warn"
      title={t('We couldn’t find that page')}
      reference={ref(c)}
      actions={
        <>
          <LinkButton href="/">{t('Go to the home page')}</LinkButton>
          <LinkButton href="/search" kind="secondary" icon="search">
            {t('Search NaiView')}
          </LinkButton>
        </>
      }
    >
      <p class="sub">{t('The address may be mistyped, or the page may be gone. Try searching for the product or category.')}</p>
    </StatusPage>,
    404,
  );
}

export function forbidden(c: Ctx, kind: 'csrf' | 'denied' = 'denied') {
  const csrf = kind === 'csrf';
  return render(
    c,
    { title: `${csrf ? t('This form expired') : t('You can’t open this page')} | NaiView`, robots: 'noindex, nofollow' },
    <StatusPage
      icon="lock"
      tone="bad"
      title={csrf ? t('This form expired') : t('You can’t open this page')}
      reference={ref(c)}
      actions={<LinkButton href="/">{t('Go to the home page')}</LinkButton>}
    >
      <p class="sub">
        {csrf
          ? t('For your safety we only accept forms sent from a NaiView page in this browser. Go back, reload the page and send it again.')
          : t('Your account doesn’t have access to this page. If you think it should, ask the owner of the business account.')}
      </p>
    </StatusPage>,
    403,
  );
}

export function tooMany(c: Ctx, retryAfterSec: number, what = 'tries') {
  const minutes = Math.max(1, Math.ceil(retryAfterSec / 60));
  c.header('Retry-After', String(retryAfterSec));
  return render(
    c,
    { title: `${t('Please wait a moment')} | NaiView`, robots: 'noindex, nofollow' },
    <StatusPage icon="clock" tone="warn" title={t('Please wait a moment')} reference={ref(c)} actions={<LinkButton href="/">{t('Go to the home page')}</LinkButton>}>
      <p class="sub">
        {tn(minutes, 'Too many {what} from this connection. Try again in {n} minute. You can still browse and read reviews.', 'Too many {what} from this connection. Try again in {n} minutes. You can still browse and read reviews.', { what: known(what) })}
      </p>
    </StatusPage>,
    429,
  );
}

export function serverError(c: Ctx, status: ContentfulStatusCode = 500) {
  return render(
    c,
    { title: `${t('Something went wrong')} | NaiView`, robots: 'noindex, nofollow' },
    <StatusPage icon="alert" tone="bad" title={t('Something went wrong on our side')} reference={ref(c)} actions={<LinkButton href="/">{t('Go to the home page')}</LinkButton>}>
      <p class="sub">{t('It isn’t your fault. Try again in a minute. If it keeps happening, email support@naiview.com with the reference below.')}</p>
    </StatusPage>,
    status,
  );
}
