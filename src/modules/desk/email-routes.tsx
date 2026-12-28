/** Email templates (A06): every email NaiView sends, and each one's words with its sample values. Read only. */
import { Hono } from 'hono';
import type { AppEnv } from '../../platform/http/context';
import { renderDesk } from '../../views/desk';
import { previewEmail } from '../../views/email/send';
import { EMAILS, type EmailKey, GROUPS } from '../../views/email/templates';
import { notFound } from '../../views/errors';
import { requireStaff } from '../staff';
import { EmailListPage, EmailPreviewPage } from './email-views';
import { EMAIL_VIEW, shell } from './shell';

const isKey = (k: string): k is EmailKey => Object.hasOwn(EMAILS, k);

export function emailRoutes() {
  const r = new Hono<AppEnv>();
  const seen = requireStaff(EMAIL_VIEW);

  r.get('/emails', seen, async (c) => {
    const group = c.req.query('group') ?? '';
    const pick = Object.hasOwn(GROUPS, group) ? (group as keyof typeof GROUPS) : null;
    const rows = (Object.keys(EMAILS) as EmailKey[]).map((k) => ({ key: k, ...EMAILS[k] })).filter((e) => !pick || e.group === pick);
    return renderDesk(c, 'Email templates', <EmailListPage rows={rows} group={pick} />, { shell: await shell(c, '/emails') });
  });

  r.get('/emails/:key', seen, async (c) => {
    const key = c.req.param('key');
    if (!isKey(key)) return notFound(c);
    const e = EMAILS[key];
    const words = previewEmail(c.var.deps, { key, values: e.sample } as never);
    return renderDesk(c, `${e.id} ${e.name}`, <EmailPreviewPage k={key} e={e} words={words} />, { shell: await shell(c, '/emails') });
  });

  return r;
}
