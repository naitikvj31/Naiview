import type { Child } from 'hono/jsx';
import { raw } from 'hono/html';
import { currentLang, to } from '../platform/lang';
import { pageScriptWords, t, type Label } from '../platform/words';
import { Icon, type IconName, Logo, LinkButton } from './ui';

export interface PageMeta {
  title: string;
  description?: string;
  /** Absolute canonical URL. Omit on private pages. */
  canonical?: string;
  /** The page's two addresses, when it exists in both languages. */
  hindi?: { en: string; hi: string };
  /** Where the language link goes: this page in the other language. */
  otherLang?: string;
  /** Section 87: thin or private pages wait with "noindex, follow". */
  robots?: 'index, follow' | 'noindex, follow' | 'noindex, nofollow';
  jsonLd?: unknown[];
  /** Which bottom tab is current on phones. */
  tab?: 'home' | 'search' | 'categories' | 'account' | null;
  /** Someone is signed in, or signing in: their browser's time zone is kept. */
  zone?: boolean;
  /** Business pages use the business header. */
  area?: 'public' | 'business' | 'bare';
  assetVersion: string;
  /** Site address without a trailing slash, for absolute image URLs. */
  siteUrl: string;
  isDev?: boolean;
  /** Replaces the phone tab bar, e.g. the product page's Visit website bar. */
  phoneBar?: Child;
  ogType?: 'website' | 'article';
  /** Only the two pages with a passkey button load its script, so no other page pays for it. */
  passkeys?: boolean;
}

/** Escape JSON for a <script> data block so text like "</script>" can never close it. */
function jsonForScript(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/** To this page in the other language, named in that language. The label differs by place: no two links share a name. */
function LangLink(props: { href: string | undefined; hi: string; en: string; class?: string }) {
  if (!props.href) return null;
  const inHindi = currentLang() === 'hi';
  return (
    <a href={props.href} lang={inHindi ? 'en' : 'hi'} class={props.class}>
      {inHindi ? props.en : props.hi}
    </a>
  );
}

function Header(props: { area: 'public' | 'business'; otherLang?: string }) {
  const biz = props.area === 'business';
  const nav: [Label, string][] = biz
    ? [['Why NaiView', '/for-businesses'], ['Your listings', '/business'], ['Find your business', '/business/claim']]
    : [['Categories', '/categories'], ['Compare', '/compare'], ['For businesses', '/for-businesses']];
  return (
    <header class="hdr">
      <div class="hdr-in">
        <Logo sub={biz ? 'for businesses' : undefined} />
        {!biz ? (
          <form role="search" action={to('/search')} method="get" class="hsearch">
            <Icon name="search" size={18} />
            <input
              type="search"
              name="q"
              aria-label={t('Search products, services and categories')}
              placeholder={t('Search products, services, categories')}
              maxlength={100}
              autocomplete="off"
            />
          </form>
        ) : null}
        <nav aria-label={t('Main')} class="hnav">
          {nav.map(([x, h]) => (
            <a href={to(h)}>{t(x)}</a>
          ))}
          <LangLink href={props.otherLang} hi="हिन्दी" en="English" />
        </nav>
        <div class="hact">
          <LinkButton href="/account" kind="secondary" class="js-account">
            {t('Sign in')}
          </LinkButton>
          {biz ? (
            <LinkButton href="/business/claim">{t('Claim your listing')}</LinkButton>
          ) : (
            <LinkButton href="/write-a-review">{t('Write a review')}</LinkButton>
          )}
        </div>
        <div class="hmob">
          <a href={to('/search')} class="icon-btn" aria-label={t('Search')}>
            <Icon name="search" size={18} />
          </a>
          <LangLink href={props.otherLang} hi="हिं" en="EN" class="btn btn-secondary" />
          <details class="menu">
            <summary class="icon-btn" aria-label={t('Menu')}>
              <Icon name="menu" size={18} />
            </summary>
            <div class="menu-panel">
              {nav.map(([x, h]) => (
                <a href={to(h)}>{t(x)}</a>
              ))}
              <a href="/write-a-review">{t('Write a review')}</a>
              <a href="/account" class="js-account">
                {t('Sign in')}
              </a>
            </div>
          </details>
        </div>
      </div>
    </header>
  );
}

const FOOTER: [Label, [Label, string][]][] = [
  ['For buyers', [['Browse categories', '/categories'], ['Compare products', '/compare'], ['Search', '/search'], ['Community', '/community'], ['Write a review', '/write-a-review']]],
  ['For businesses', [['Why list on NaiView', '/for-businesses'], ['Plans', '/for-businesses#plans'], ['Claim your listing', '/business/claim'], ['Your listings', '/business']]],
  ['Trust', [['How we check reviews', '/trust/how-we-check'], ['Review guidelines', '/trust/guidelines'], ['Is this really NaiView?', '/trust/is-this-naiview'], ['Report a security issue', '/trust/security/report']]],
  ['Company', [['Help center', '/help'], ['NaiView status', '/status'], ['Terms', '/terms'], ['Privacy', '/privacy'], ['Your data and privacy', '/account/privacy'], ['Grievance Officer', '/trust/grievance']]],
];

function Footer(props: { isDev?: boolean; otherLang?: string }) {
  return (
    <footer class="ftr">
      <div class="ftr-in">
        <div class="ftr-cols">
          <div class="ftr-brand">
            <Logo />
            <p>{t('Reviews you can check. Every review is screened before it goes live, and money never changes a rating.')}</p>
            <LangLink href={props.otherLang} hi="हिन्दी में पढ़ें" en="Read in English" />
          </div>
          {FOOTER.map(([title, links]) => (
            <div class="ftr-col">
              <h2>{t(title)}</h2>
              {links.map(([x, h]) => (
                <a href={to(h)}>{t(x)}</a>
              ))}
            </div>
          ))}
        </div>
        <p class="small">
          © 2026 NaiView.{props.isDev ? ` ${t('Development build: every company, person and review here is sample data.')}` : ''}
        </p>
      </div>
    </footer>
  );
}

function PhoneTabs(props: { current: PageMeta['tab'] }) {
  const tabs: [NonNullable<PageMeta['tab']>, Label, IconName, string][] = [
    ['home', 'Home', 'home', '/'],
    ['search', 'Search', 'search', '/search'],
    ['categories', 'Categories', 'grid', '/categories'],
    ['account', 'Account', 'user', '/account'],
  ];
  return (
    <nav class="ptabs" aria-label={t('Main')}>
      {tabs.map(([k, label, icon, href]) => (
        <a href={to(href)} aria-current={props.current === k ? 'page' : undefined}>
          <Icon name={icon} size={22} />
          {t(label)}
        </a>
      ))}
    </nav>
  );
}

export function Document(props: { meta: PageMeta; children: Child }) {
  const m = props.meta;
  const v = m.assetVersion;
  const area = m.area ?? 'public';
  const hi = currentLang() === 'hi';
  return (
    <>
      {raw('<!DOCTYPE html>')}
      <html lang={hi ? 'hi-IN' : 'en-IN'}>
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>{m.title}</title>
          {m.description ? <meta name="description" content={m.description} /> : null}
          <meta name="robots" content={m.robots ?? 'noindex, nofollow'} />
          {m.canonical ? <link rel="canonical" href={m.canonical} /> : null}
          {m.canonical ? <link rel="alternate" hreflang="en-IN" href={m.hindi?.en ?? m.canonical} /> : null}
          {m.hindi ? <link rel="alternate" hreflang="hi-IN" href={m.hindi.hi} /> : null}
          {m.canonical ? <link rel="alternate" hreflang="x-default" href={m.hindi?.en ?? m.canonical} /> : null}
          <meta property="og:site_name" content="NaiView" />
          <meta property="og:title" content={m.title} />
          {m.description ? <meta property="og:description" content={m.description} /> : null}
          {m.canonical ? <meta property="og:url" content={m.canonical} /> : null}
          <meta property="og:type" content={m.ogType ?? 'website'} />
          <meta property="og:image" content={`${m.siteUrl}/assets/og-v1.png`} />
          <meta property="og:image:width" content="1200" />
          <meta property="og:image:height" content="630" />
          <meta property="og:image:alt" content={t('NaiView: reviews you can check, for business software and services in India.')} />
          <meta property="og:locale" content={hi ? 'hi_IN' : 'en_IN'} />
          <meta name="twitter:card" content="summary_large_image" />
          <meta name="theme-color" content="#0F5F5C" />
          <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
          <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
          <link rel="preload" href="/assets/fonts/inter-latin.woff2" as="font" type="font/woff2" crossorigin="anonymous" />
          <link rel="stylesheet" href={`/assets/app.css?v=${v}`} />
          <script src={`/assets/app.js?v=${v}`} defer></script>
          {hi ? (
            <>
              <link rel="stylesheet" href={`/assets/hi.css?v=${v}`} />
              <script type="application/json" id="hi-words">
                {raw(jsonForScript(pageScriptWords()))}
              </script>
              <script src={`/assets/hi.js?v=${v}`} defer></script>
            </>
          ) : null}
          {m.passkeys ? <script src={`/assets/passkey.js?v=${v}`} defer></script> : null}
          {m.zone ? <script src={`/assets/zone.js?v=${v}`} defer></script> : null}
          {m.area === 'business' ? (
            <>
              <link rel="stylesheet" href={`/assets/business.css?v=${v}`} />
              <script src={`/assets/business.js?v=${v}`} defer></script>
            </>
          ) : null}
          {(m.jsonLd ?? []).map((d) => (
            <script type="application/ld+json">{raw(jsonForScript(d))}</script>
          ))}
        </head>
        <body class={`area-${area}`}>
          <a href="#main" class="skip">
            {t('Skip to content')}
          </a>
          {area !== 'bare' ? <Header area={area} otherLang={m.otherLang} /> : null}
          <main id="main" tabindex={-1}>
            {props.children}
          </main>
          {area !== 'bare' ? <Footer isDev={m.isDev} otherLang={m.otherLang} /> : null}
          {area === 'public' ? (m.phoneBar ? <div class="pbar">{m.phoneBar}</div> : <PhoneTabs current={m.tab ?? null} />) : null}
        </body>
      </html>
    </>
  );
}
