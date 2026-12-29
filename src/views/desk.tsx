/** The staff desk's page frame (screens A01 and A03): a separate site, never indexed, never cached. */
import type { Child } from 'hono/jsx';
import { raw } from 'hono/html';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { Ctx } from '../platform/http/context';
import { csrfToken } from '../platform/http/middleware';
import { Icon, type IconName, Logo } from './ui';

interface DeskNavItem {
  label: string;
  href: string;
  icon: IconName;
  count?: number;
}

export interface DeskShell {
  name: string;
  initials: string;
  roleName: string;
  /** The sales team's desk goes by its own name. */
  desk: 'Trust desk' | 'Sales desk';
  /** Only people with more than one role can switch. */
  canSwitch: boolean;
  nav: { title: string; items: DeskNavItem[] }[];
  /** The nav item's href that matches this page. */
  current?: string;
}

function DeskDocument(props: { title: string; v: string; csrf: string; children: Child }) {
  return (
    <>
      {raw('<!DOCTYPE html>')}
      <html lang="en-IN">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>{props.title}</title>
          <meta name="robots" content="noindex, nofollow" />
          <meta name="csrf-token" content={props.csrf} />
          <meta name="theme-color" content="#0F5F5C" />
          <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
          <link rel="preload" href="/assets/fonts/inter-latin.woff2" as="font" type="font/woff2" crossorigin="anonymous" />
          <link rel="stylesheet" href={`/assets/app.css?v=${props.v}`} />
          <link rel="stylesheet" href={`/assets/business.css?v=${props.v}`} />
          <script src={`/assets/passkey.js?v=${props.v}`} defer></script>
          <script src={`/assets/zone.js?v=${props.v}`} defer></script>
        </head>
        <body class="desk">
          <a href="#main" class="skip">
            Skip to content
          </a>
          {props.children}
        </body>
      </html>
    </>
  );
}

function SignOut(props: { csrf: string }) {
  return (
    <form method="post" action="/signout" class="desk-out">
      <input type="hidden" name="_csrf" value={props.csrf} />
      <button type="submit" class="btn btn-ghost btn-sm">
        <Icon name="logout" size={16} />
        Sign out
      </button>
    </form>
  );
}

function Side(props: { shell: DeskShell; csrf: string }) {
  const s = props.shell;
  return (
    <aside class="desk-side" aria-label={s.desk}>
      <Logo sub={s.desk} />
      <div class="desk-me">
        <span class="avatar" aria-hidden="true">
          {s.initials}
        </span>
        <div class="grow">
          <div class="strong">{s.name}</div>
          <div class="small">Signed in as {s.roleName}</div>
          {s.canSwitch ? (
            <a href="/signin/role" class="small">
              Switch role
            </a>
          ) : null}
        </div>
      </div>
      <nav aria-label="Desk" class="desk-nav">
        {s.nav.map((g) => (
          <div class="desk-nav-group">
            <div class="desk-nav-title">{g.title}</div>
            {g.items.map((i) => (
              <a href={i.href} aria-current={s.current === i.href ? 'page' : undefined}>
                <Icon name={i.icon} size={18} />
                <span class="grow">{i.label}</span>
                {i.count !== undefined ? <span class="desk-count">{i.count}</span> : null}
              </a>
            ))}
          </div>
        ))}
      </nav>
      <SignOut csrf={props.csrf} />
      <p class="small muted">You see the areas your role works in.</p>
    </aside>
  );
}

/** Phones get a top bar; the same links open from the menu. */
function PhoneTop(props: { shell: DeskShell; csrf: string }) {
  return (
    <header class="desk-top">
      <details class="menu">
        <summary class="icon-btn" aria-label="Desk menu">
          <Icon name="menu" size={18} />
        </summary>
        <div class="menu-panel">
          {props.shell.nav.flatMap((g) => g.items).map((i) => (
            <a href={i.href} aria-current={props.shell.current === i.href ? 'page' : undefined}>
              {i.label}
              {i.count !== undefined ? ` (${i.count})` : ''}
            </a>
          ))}
          {props.shell.canSwitch ? <a href="/signin/role">Switch role</a> : null}
          <SignOut csrf={props.csrf} />
        </div>
      </details>
      <Logo sub={props.shell.desk} />
      <span class="chip chip-teal">{props.shell.roleName}</span>
    </header>
  );
}

/** A desk page. With a shell it has the signed-in sidebar; without one it is a signed-out page such as sign-in. */
export function renderDesk(c: Ctx, title: string, body: Child, opts: { shell?: DeskShell; status?: ContentfulStatusCode } = {}) {
  const cfg = c.var.deps.config;
  const csrf = csrfToken(c);
  const page = opts.shell ? (
    <div class="desk-shell">
      <PhoneTop shell={opts.shell} csrf={csrf} />
      <Side shell={opts.shell} csrf={csrf} />
      <main id="main" tabindex={-1} class="desk-main">
        {body}
      </main>
    </div>
  ) : (
    <main id="main" tabindex={-1}>
      {body}
    </main>
  );
  return c.html(
    <DeskDocument title={`${title} | NaiView ${opts.shell?.desk ?? 'Trust desk'}`} v={cfg.assetVersion} csrf={csrf}>
      {page}
    </DeskDocument>,
    opts.status ?? 200,
  );
}
