/** Help articles say only what the code does: every number in them is checked against the rule it describes. */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AUTO, readOrder } from '../../src/modules/automations/domain';
import { MAX_PROMISES } from '../../src/modules/catalog/tables';
import { VISITS } from '../../src/modules/commerce/domain';
import { ARTICLES, type Article, articleDescription, checkFeedback, HELP, readingMinutes, searchArticles } from '../../src/modules/help/domain';
import { EMAIL_CHANGE } from '../../src/modules/identity/email-change';
import { INVITE } from '../../src/modules/invites/domain';
import { NOTICE } from '../../src/modules/notices/domain';
import { DELETION, EXPORT } from '../../src/modules/privacy/domain';
import { DRAFT } from '../../src/modules/reviews/drafts';
import { DISPUTE } from '../../src/modules/vendors/disputes';
import { DESK, EDIT_WINDOW_DAYS, EDITS_ALLOWED, REPLY_MAX, REPLY_MIN, REPLY_RATE, REQUEST } from '../../src/modules/reviews/domain';
import { num } from '../../src/platform/text';
import { HOOK_TIMEOUT_MS, signHook } from '../../src/platform/webhooks';

const said = (slug: string) => {
  const a = ARTICLES.find((x) => x.slug === slug) as Article;
  return [a.title, ...a.steps].join(' ');
};

describe('articles match the rules', () => {
  it('has unique slugs and something for each role', () => {
    expect(new Set(ARTICLES.map((a) => a.slug)).size).toBe(ARTICLES.length);
    expect(ARTICLES.filter((a) => a.role === 'reviewers').length).toBeGreaterThanOrEqual(6);
    expect(ARTICLES.filter((a) => a.role === 'businesses').length).toBeGreaterThanOrEqual(6);
    for (const a of ARTICLES) expect(a.slug).toMatch(/^[a-z0-9-]+$/);
  });

  it('gives each page a title and description of the lengths search shows', () => {
    for (const a of ARTICLES) {
      expect(`${a.title} | NaiView`.length, a.slug).toBeGreaterThanOrEqual(30);
      expect(`${a.title} | NaiView`.length, a.slug).toBeLessThanOrEqual(60);
      expect(articleDescription(a).length, a.slug).toBeGreaterThanOrEqual(70);
      expect(articleDescription(a).length, a.slug).toBeLessThanOrEqual(155);
      expect(a.steps.join(' ').startsWith(articleDescription(a)), a.slug).toBe(true);
    }
  });

  it('uses the real numbers', () => {
    expect(said('why-is-my-review-being-checked')).toContain(`${DESK.dueHours} hours`);
    expect(said('why-is-my-review-being-checked')).toContain(`${DESK.proofDays} days`);
    expect(said('fix-a-review-we-sent-back')).toContain(`within ${DESK.fixDays} days`);
    expect(said('edit-a-published-review')).toContain(`up to ${EDITS_ALLOWED} times in ${EDIT_WINDOW_DAYS} days`);
    expect(said('appeal-a-decision')).toContain(`within ${DESK.appealDays} days`);
    expect(said('download-or-delete-your-data')).toContain(`twice in ${EXPORT.windowDays} days`);
    expect(EXPORT.perWindow).toBe(2);
    expect(said('download-or-delete-your-data')).toContain(`works for ${EXPORT.linkDays} days`);
    expect(said('download-or-delete-your-data')).toContain(`${DELETION.graceDays} days to change your mind`);
    expect(said('change-your-email')).toContain(`waits ${EMAIL_CHANGE.waitHours} hours, or ${EMAIL_CHANGE.newDeviceWaitHours} from a browser new`);
    expect(said('invite-customers')).toContain(`up to ${num(INVITE.rowsMax)} rows`);
    expect(said('invite-customers')).toContain(`${INVITE.perMonth} invites a month`);
    expect(said('finish-a-review-later')).toContain(`within ${DRAFT.keepDays} days`);
    expect(said('finish-a-review-later')).toContain(`once after ${DRAFT.remindDays} days`);
    expect(said('dispute-who-owns-a-page')).toContain(`within ${DISPUTE.docDays} days`);
    expect(said('dispute-who-owns-a-page')).toContain(`open ${DISPUTE.perPerson} disputes in 30 days, and wait ${DISPUTE.againDays} days`);
    expect(said('hear-about-policy-changes')).toContain(`at least ${NOTICE.leadDays} days before`);
    expect(said('invite-customers')).toContain(`at most ${INVITE.perPersonIn30Days} invite emails in 30 days`);
    expect(said('reply-to-reviews')).toContain(`${REPLY_MIN} to ${num(REPLY_MAX)} characters`);
    expect(said('reply-to-reviews')).toContain(`within ${REPLY_RATE.graceDays} days over the last 12 months`);
    expect(REPLY_RATE.windowDays).toBe(365);
    expect(said('report-a-review-as-a-business')).toContain(`${REQUEST.answerDays} days to answer`);
    expect(said('report-a-review-as-a-business')).toContain(`within ${REQUEST.decideDays} working days`);
    expect(said('promises')).toContain(`up to ${MAX_PROMISES} things`);
    expect(said('website-links-and-visits')).toContain(`last ${VISITS.days} days`);
  });

  it('describes webhooks as they work, with code that checks a real signature', async () => {
    const text = said('webhooks');
    expect(text).toContain(`within ${HOOK_TIMEOUT_MS / 1000} seconds`);
    expect(text).toContain(`${AUTO.hookAfterMin.length} times over ${AUTO.hookAfterMin.at(-1)! / 60} hours`);
    expect(text).toContain(`two v1 values for ${AUTO.overlapHours} hours`);
    const [check, , order] = ARTICLES.find((a) => a.slug === 'webhooks')!.code!;
    const js = check!.text.replace(/^import .*$/m, '').replace('export function', 'return function');
    const isFromNaiView = new Function('createHmac', 'timingSafeEqual', js)(createHmac, timingSafeEqual) as (h: string, b: string, s: string) => boolean;
    const body = '{"id":"1"}';
    const now = new Date();
    expect(isFromNaiView(await signHook(['new', 'old'], now, body), body, 'old')).toBe(true);
    expect(isFromNaiView(await signHook(['new'], now, body), body, 'old')).toBe(false);
    expect(isFromNaiView(await signHook(['new'], now, body), `${body} `, 'new')).toBe(false);
    expect(isFromNaiView(await signHook(['new'], new Date(now.getTime() - 600_000), body), body, 'new')).toBe(false);
    expect(readOrder(JSON.parse(/-d '([\s\S]+)'$/.exec(order!.text)![1]!)).ok).toBe(true);
  });

  it('never mentions what isn’t built', () => {
    const all = ARTICLES.map((a) => [a.title, a.kw, ...a.steps].join(' ')).join(' ').toLowerCase();
    for (const missing of ['reward', 'gift card', 'widget', 'api key', 'invoice download', 'gst', 'password reset', 'chat with']) expect(all).not.toContain(missing);
  });
});

describe('search and reading time', () => {
  it('ranks title matches first and ignores one-letter words', () => {
    expect(searchArticles('edit')[0]!.slug).toBe('edit-a-published-review');
    expect(searchArticles('a')).toEqual([]);
    expect(searchArticles('QR')[0]!.slug).toBe('print-a-qr-code');
    expect(searchArticles('scam').map((a) => a.slug)).toContain('is-this-really-naiview');
  });

  it('reads every article in about a minute', () => {
    for (const a of ARTICLES) expect(readingMinutes(a)).toBe(1);
  });
});

describe('feedback', () => {
  it('takes a yes as it is', () => {
    expect(checkFeedback({ said: 'yes', why: '', comment: 'anything' })).toEqual({ ok: true, value: { helpful: true } });
  });

  it('needs a reason for a no, and keeps secrets and contact details out', () => {
    expect(checkFeedback({ said: 'no', why: '', comment: '' }).ok).toBe(false);
    expect(checkFeedback({ said: 'no', why: 'sideways', comment: '' }).ok).toBe(false);
    for (const bad of ['my password is hunter2', 'OTP was wrong', 'code 123456', 'card 4111 1111 1111 1111', 'mail me at a@b.example', 'x'.repeat(HELP.commentMax + 1)]) {
      expect(checkFeedback({ said: 'no', why: 'other', comment: bad }).ok, bad).toBe(false);
    }
    expect(checkFeedback({ said: 'no', why: 'outdated', comment: '  The menu moved.  ' })).toEqual({ ok: true, value: { helpful: false, reason: 'outdated', comment: 'The menu moved.' } });
    expect(checkFeedback({ said: 'no', why: 'unclear', comment: '' })).toEqual({ ok: true, value: { helpful: false, reason: 'unclear', comment: null } });
  });
});
