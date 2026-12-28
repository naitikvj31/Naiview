import type { Child } from 'hono/jsx';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { Ctx } from '../platform/http/context';
import { currentLang, englishPath, hasHindi, hindiPath, to } from '../platform/lang';
import { Document, type PageMeta } from './layout';

export type Meta = Omit<PageMeta, 'assetVersion' | 'siteUrl' | 'isDev' | 'zone' | 'hindi' | 'otherLang'>;

export function render(c: Ctx, meta: Meta, body: Child, status: ContentfulStatusCode = 200) {
  const cfg = c.var.deps.config;
  const zone = !!c.var.viewer || c.req.path.startsWith('/signin');
  const url = new URL(c.req.url);
  const page = englishPath(url.pathname);
  // Only a page that opens in both languages names the other: 422 is the compare picker saying what to change.
  const both = cfg.hindi && (status === 200 || status === 422) && hasHindi(page);
  const other = both ? (currentLang() === 'hi' ? page : hindiPath(page)) + url.search : undefined;
  // Pages give their English address; each language is its own canonical page (section 16).
  const english = meta.canonical;
  const canonical = english && cfg.siteUrl + to(english.slice(cfg.siteUrl.length));
  const hindi = both && english ? { en: english, hi: cfg.siteUrl + hindiPath(english.slice(cfg.siteUrl.length)) } : undefined;
  return c.html(
    <Document meta={{ ...meta, canonical, hindi, otherLang: other, zone, assetVersion: cfg.assetVersion, siteUrl: cfg.siteUrl, isDev: cfg.env !== 'production' }}>{body}</Document>,
    status,
  );
}

export function absUrl(c: Ctx, path: string): string {
  return `${c.var.deps.config.siteUrl}${path}`;
}
