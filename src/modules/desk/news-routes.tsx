/** The newsletter (M01) and transparency reports (M03): one person writes or starts each, another approves it. */
import { Hono } from 'hono';
import { type FieldError, str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { renderDesk } from '../../views/desk';
import { newsReaderCount } from '../identity';
import {
  approveIssue, checkIssue, closedPeriods, countPeriod, type DeskIssue, type IssueForm, issueList, issueMonths, monthLabel, newsletterPreview, periodById, reportPreview, startReport, withdrawIssue, writeIssue,
} from '../news';
import { namesOf, requireStaff } from '../staff';
import { type IssueLine, NewsletterPage, TransparencyDeskPage } from './news-views';
import { NEWS_DESK, shell } from './shell';

const DONE: Record<string, { text: string; ok: boolean }> = {
  asked: { text: 'Sent for approval. Someone else on the desk approves it, and nothing goes out until they do.', ok: true },
  started: { text: 'Started. Someone else on the desk checks the numbers and approves it. Until then its page stays down.', ok: true },
  approved: { text: 'Approved. The emails start within the hour.', ok: true },
  published: { text: 'Approved. The report is on the site now, and the emails start within the hour.', ok: true },
  withdrawn: { text: 'Withdrawn. Nothing was sent.', ok: true },
  same: { text: 'You wrote or started this one, so someone else approves it.', ok: false },
  late: { text: 'Its month has passed. Withdraw it and write one for this month.', ok: false },
  gone: { text: 'Someone already changed that one.', ok: false },
};

const NO_ISSUE: IssueForm = { month: '', lead: '', items: '', path: '' };
const NL = ':ref{NL-[0-9A-Z]{6}}';
const TR = ':ref{TR-[0-9A-Z]{6}}';

async function people(c: Ctx, items: DeskIssue[]) {
  const me = c.var.staff!.memberId;
  const names = await namesOf(c.var.deps, [...new Set(items.flatMap((i) => (i.decidedBy ? [i.createdBy, i.decidedBy] : [i.createdBy])))]);
  const who = (id: string) => (id === me ? 'you' : (names.get(id) ?? 'a former colleague'));
  return (i: DeskIssue) => ({ by: who(i.createdBy), decider: i.decidedBy ? who(i.decidedBy) : null, mine: i.createdBy === me });
}

const live = (i: DeskIssue) => i.status !== 'withdrawn';

export function newsDeskRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(NEWS_DESK);

  const newsletter = async (c: Ctx, o: { form?: IssueForm; errors?: FieldError[]; preview?: boolean } = {}) => {
    const deps = c.var.deps;
    const [items, readers] = await Promise.all([issueList(deps.db, 'newsletter'), newsReaderCount(deps.db)]);
    const of = await people(c, items);
    const lines: IssueLine[] = items.map((i) => ({
      i,
      ...of(i),
      email: live(i) && i.month && i.lead && i.items && i.path ? newsletterPreview(deps, { month: i.month, lead: i.lead, items: i.items, path: i.path }) : null,
    }));
    const taken = new Set(items.filter(live).map((i) => i.month));
    const form = o.form ?? NO_ISSUE;
    const checked = o.preview ? checkIssue(form, deps.now()) : null;
    return renderDesk(
      c,
      'Newsletter',
      <NewsletterPage
        items={lines}
        readers={readers}
        months={issueMonths(deps.now())
          .filter((m) => !taken.has(m) || m === form.month)
          .map((m) => [m, monthLabel(m)])}
        form={form}
        errors={o.errors ?? (checked && !checked.ok ? checked.errors : [])}
        preview={checked?.ok ? newsletterPreview(deps, checked.value) : null}
        csrf={csrfToken(c)}
        siteUrl={deps.config.siteUrl}
        done={DONE[c.req.query('done') ?? '']}
      />,
      { shell: await shell(c, '/newsletter'), status: o.errors?.length || (checked && !checked.ok) ? 422 : 200 },
    );
  };

  r.get('/newsletter', only, (c) => newsletter(c));

  r.post('/newsletter', only, async (c) => {
    const b = await c.req.parseBody();
    const form: IssueForm = { month: str(b, 'month', 10), lead: str(b, 'lead', 400), items: str(b, 'items', 2000), path: str(b, 'path', 400) };
    if (str(b, 'go', 10) === 'preview') return newsletter(c, { form, preview: true });
    const v = checkIssue(form, c.var.deps.now());
    if (!v.ok) return newsletter(c, { form, errors: v.errors });
    const ref = await writeIssue(c.var.deps, c.var.staff!.memberId, v.value);
    if (!ref) return newsletter(c, { form, errors: [{ field: 'month', message: `${monthLabel(v.value.month)} already has an issue. Withdraw it first, or choose another month.` }] });
    return c.redirect(`/newsletter?done=asked#${ref}`, 303);
  });

  r.post(`/newsletter/${NL}/approve`, only, async (c) => {
    const ref = c.req.param('ref');
    const res = await approveIssue(c.var.deps, c.var.staff!.memberId, ref);
    return c.redirect(`/newsletter?done=${res}#${ref}`, 303);
  });

  r.post(`/newsletter/${NL}/withdraw`, only, async (c) => {
    const ref = c.req.param('ref');
    const ok = await withdrawIssue(c.var.deps, c.var.staff!.memberId, ref);
    return c.redirect(`/newsletter?done=${ok ? 'withdrawn' : 'gone'}#${ref}`, 303);
  });

  const reports = async (c: Ctx, o: { period?: string; errors?: FieldError[] } = {}) => {
    const deps = c.var.deps;
    const [items, readers] = await Promise.all([issueList(deps.db, 'report'), newsReaderCount(deps.db)]);
    const of = await people(c, items);
    const lines: IssueLine[] = [];
    // Counted one at a time: a waiting report shows today's numbers, and there are only ever a few.
    for (const i of items) {
      const period = i.period ? periodById(i.period) : null;
      const numbers = period && i.status === 'waiting' ? await countPeriod(deps.db, period) : i.numbers;
      lines.push({ i, ...of(i), numbers, email: period && numbers && live(i) ? reportPreview(deps, period, numbers) : null });
    }
    const taken = new Set(items.filter(live).map((i) => i.period));
    return renderDesk(
      c,
      'Transparency reports',
      <TransparencyDeskPage
        items={lines}
        open={closedPeriods(deps.now())
          .filter((p) => !taken.has(p.id))
          .map((p) => [p.id, p.label])}
        readers={readers}
        period={o.period ?? ''}
        errors={o.errors ?? []}
        csrf={csrfToken(c)}
        siteUrl={deps.config.siteUrl}
        done={DONE[c.req.query('done') ?? '']}
      />,
      { shell: await shell(c, '/transparency-reports'), status: o.errors?.length ? 422 : 200 },
    );
  };

  r.get('/transparency-reports', only, (c) => reports(c));

  r.post('/transparency-reports', only, async (c) => {
    const id = str(await c.req.parseBody(), 'period', 10);
    const period = closedPeriods(c.var.deps.now()).find((p) => p.id === id);
    if (!period) return reports(c, { period: id, errors: [{ field: 'period', message: 'Choose a half-year that has ended.' }] });
    const ref = await startReport(c.var.deps, c.var.staff!.memberId, period);
    if (!ref) return reports(c, { period: id, errors: [{ field: 'period', message: `${period.label} already has a report.` }] });
    return c.redirect(`/transparency-reports?done=started#${ref}`, 303);
  });

  r.post(`/transparency-reports/${TR}/approve`, only, async (c) => {
    const ref = c.req.param('ref');
    const res = await approveIssue(c.var.deps, c.var.staff!.memberId, ref);
    return c.redirect(`/transparency-reports?done=${res === 'approved' ? 'published' : res}#${ref}`, 303);
  });

  r.post(`/transparency-reports/${TR}/withdraw`, only, async (c) => {
    const ref = c.req.param('ref');
    const ok = await withdrawIssue(c.var.deps, c.var.staff!.memberId, ref);
    return c.redirect(`/transparency-reports?done=${ok ? 'withdrawn' : 'gone'}#${ref}`, 303);
  });

  return r;
}
