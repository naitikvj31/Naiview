import type { Child } from 'hono/jsx';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { Ctx } from '../platform/http/context';
import { Document, type PageMeta } from './layout';

export type Meta = Omit<PageMeta, 'assetVersion' | 'siteUrl' | 'isDev'>;

export function render(c: Ctx, meta: Meta, body: Child, status: ContentfulStatusCode = 200) {
  const cfg = c.var.deps.config;
  return c.html(
    <Document meta={{ ...meta, assetVersion: cfg.assetVersion, siteUrl: cfg.siteUrl, isDev: cfg.env !== 'production' }}>{body}</Document>,
    status,
  );
}

export function absUrl(c: Ctx, path: string): string {
  return `${c.var.deps.config.siteUrl}${path}`;
}
