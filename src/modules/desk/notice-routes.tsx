/** Policy notices (B16, B17): one person announces a change to the terms, the privacy notice or the subprocessors; another approves. */
import { Hono } from 'hono';
import { type FieldError, str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { renderDesk } from '../../views/desk';
import { announce, approveNotice, checkPolicy, checkSubprocessor, dayLabel, earliestDay, followerCount, noticeList, type PolicyForm, type SubprocessorForm, withdrawNotice } from '../notices';
import { namesOf, requireStaff } from '../staff';
import { PolicyNoticesPage } from './notice-views';
import { POLICY_DESK, shell } from './shell';

const DONE: Record<string, { text: string; ok: boolean }> = {
  announced: { text: 'Announced. Someone else on the desk approves it, and nothing is sent until they do.', ok: true },
  approved: { text: 'Approved. The page shows it now, and the emails start within the hour.', ok: true },
  withdrawn: { text: 'Withdrawn. Nothing was sent.', ok: true },
  same: { text: 'You announced this one, so someone else approves it.', ok: false },
  late: { text: 'Its date is now less than 30 days away. Withdraw it and announce it again with a later date.', ok: false },
  gone: { text: 'Someone already changed that one.', ok: false },
};

const NO_POLICY: PolicyForm = { doc: '', changes: '', date: '' };
const NO_SUB: SubprocessorForm = { company: '', purpose: '', data: '', region: '', date: '' };
const REF = ':ref{PN-[0-9A-Z]{6}}';

export function noticeDeskRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(POLICY_DESK);

  const view = async (c: Ctx, o: { policy?: PolicyForm; sub?: SubprocessorForm; errors?: FieldError[] } = {}) => {
    const deps = c.var.deps;
    const me = c.var.staff!.memberId;
    const [items, followers] = await Promise.all([noticeList(deps), followerCount(deps.db)]);
    const names = await namesOf(deps, [...new Set(items.flatMap((n) => (n.decidedBy ? [n.createdBy, n.decidedBy] : [n.createdBy])))]);
    const who = (id: string) => (id === me ? 'you' : (names.get(id) ?? 'a former colleague'));
    const lines = items.map((n) => ({ n, by: who(n.createdBy), decider: n.decidedBy ? who(n.decidedBy) : null, mine: n.createdBy === me }));
    return renderDesk(
      c,
      'Policy notices',
      <PolicyNoticesPage
        items={lines}
        followers={followers}
        earliest={dayLabel(earliestDay(deps.now()))}
        csrf={csrfToken(c)}
        policy={o.policy ?? NO_POLICY}
        sub={o.sub ?? NO_SUB}
        errors={o.errors ?? []}
        done={DONE[c.req.query('done') ?? '']}
      />,
      { shell: await shell(c, '/policy-notices'), status: o.errors?.length ? 422 : 200 },
    );
  };

  r.get('/policy-notices', only, (c) => view(c));

  r.post('/policy-notices/policy', only, async (c) => {
    const b = await c.req.parseBody();
    const policy: PolicyForm = { doc: str(b, 'doc', 20), changes: str(b, 'changes', 1500), date: str(b, 'policy_date', 20) };
    const v = checkPolicy(policy, c.var.deps.now());
    if (!v.ok) return view(c, { policy, errors: v.errors });
    const ref = await announce(c.var.deps, c.var.staff!.memberId, v.value);
    return c.redirect(`/policy-notices?done=announced#${ref}`, 303);
  });

  r.post('/policy-notices/subprocessor', only, async (c) => {
    const b = await c.req.parseBody();
    const sub: SubprocessorForm = { company: str(b, 'company', 200), purpose: str(b, 'purpose', 400), data: str(b, 'data', 400), region: str(b, 'region', 200), date: str(b, 'sub_date', 20) };
    const v = checkSubprocessor(sub, c.var.deps.now());
    if (!v.ok) return view(c, { sub, errors: v.errors });
    const ref = await announce(c.var.deps, c.var.staff!.memberId, v.value);
    return c.redirect(`/policy-notices?done=announced#${ref}`, 303);
  });

  r.post(`/policy-notices/${REF}/approve`, only, async (c) => {
    const ref = c.req.param('ref');
    const res = await approveNotice(c.var.deps, c.var.staff!.memberId, ref);
    return c.redirect(`/policy-notices?done=${res}#${ref}`, 303);
  });

  r.post(`/policy-notices/${REF}/withdraw`, only, async (c) => {
    const ref = c.req.param('ref');
    const ok = await withdrawNotice(c.var.deps, c.var.staff!.memberId, ref);
    return c.redirect(`/policy-notices?done=${ok ? 'withdrawn' : 'gone'}#${ref}`, 303);
  });

  return r;
}
