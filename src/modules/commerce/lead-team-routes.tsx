/** My day (V01), who gets requests (V02), and giving one to a teammate with a follow-up and a note. */
import type { Hono } from 'hono';
import { str } from '../../platform/forms';
import { type AppEnv, type Ctx, readerZone } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { hitLimit } from '../../platform/store';
import type { FieldError } from '../../platform/forms';
import { localDay } from '../../platform/zone';
import { notFound, tooMany } from '../../views/errors';
import { render } from '../../views/render';
import { type ListingRow, listingBySlug, listingsOfVendor } from '../catalog';
import { requireViewer } from '../identity';
import { requestPeople } from '../vendors';
import { addRule, changeRule, checkRule, type RuleChoices, type RuleForm, RULES, rulesOf, whoGets } from './lead-rules';
import { assignLead, checkPlan, myDay, type PlanForm, planLead } from './lead-team';
import { MyDayPage, RulesPage, type TryForm } from './lead-team-views';
import { LeadPage } from './lead-views';
import * as leads from './leads';

const NOINDEX = { robots: 'noindex, nofollow' as const, area: 'business' as const };
const SAVES_PER_DAY = 300;
const DONE: Record<string, string> = { added: 'Rule added at the bottom.', up: 'Rule moved up.', removed: 'Rule removed.' };

export async function leadPage(c: Ctx, l: ListingRow, access: leads.LeadAccess, publicId: string, extra: { flash?: string; plan?: PlanForm; errors?: FieldError[] } = {}) {
  const deps = c.var.deps;
  const lead = await leads.leadOf(deps, l.id, publicId, access === 'all' ? undefined : c.var.viewer!.id);
  if (!lead) return notFound(c);
  const people = access === 'all' ? await requestPeople(deps, l.vendorId!) : [];
  // Someone who just left holds it until the event that hands it back has run: show it as nobody's.
  const holder = people.some((p) => p.id === lead.assignedTo) ? lead.assignedTo : null;
  return render(
    c,
    { ...NOINDEX, title: `Request ${lead.ref} for ${l.name} | NaiView` },
    <LeadPage listing={l} lead={lead} access={access} people={people} holder={holder} csrf={csrfToken(c)} {...extra} />,
    extra.errors?.length ? 422 : 200,
  );
}

export function leadTeamRoutes(r: Hono<AppEnv>) {
  r.get('/business/my-day', requireViewer('business'), async (c) => {
    const day = await myDay(c.var.deps, c.var.viewer!.id, readerZone(c).zone);
    return day ? render(c, { ...NOINDEX, title: 'My day: buyer requests to answer | NaiView' }, <MyDayPage day={day} />) : notFound(c);
  });

  async function load(c: Ctx) {
    const l = await listingBySlug(c.var.deps.db, c.req.param('slug') ?? '');
    const access = l && (await leads.leadAccess(c.var.deps, c.var.viewer!.id, l));
    return access && access !== 'count' ? { l, access } : null;
  }

  const spend = (c: Ctx, what: string, max: number) => hitLimit(c.var.deps.db, `${what}:${c.var.viewer!.id}`, max, 86_400, c.var.deps.now());

  async function choicesFor(c: Ctx, vendorId: string): Promise<RuleChoices> {
    const [ls, people] = await Promise.all([listingsOfVendor(c.var.deps.db, vendorId), requestPeople(c.var.deps, vendorId)]);
    const mine = ls.filter((l) => l.state !== 'draft');
    return { people, products: mine.map((l) => ({ id: l.id, name: l.name })), languages: [...new Set(mine.flatMap((l) => l.attributes.languages ?? []))].sort() };
  }

  const NO_RULE: RuleForm = { size: '', language: '', product: '', who: [] };

  async function rulesPage(c: Ctx, l: ListingRow, form: RuleForm, errors: FieldError[]) {
    const [rules, choices] = await Promise.all([rulesOf(c.var.deps.db, l.vendorId!), choicesFor(c, l.vendorId!)]);
    let tried: { form: TryForm; answer: ReturnType<typeof whoGets> } | null = null;
    if (c.req.query('try') === '1') {
      const q = (k: string) => (c.req.query(k) ?? '').slice(0, 60);
      const f = { size: q('size'), language: q('language'), product: q('product') };
      tried = { form: f, answer: whoGets(rules, { size: f.size, language: f.language, listingId: f.product }, new Set(choices.people.map((p) => p.id))) };
    }
    return render(
      c,
      { ...NOINDEX, title: `Who gets requests for ${l.name} | NaiView` },
      <RulesPage listing={l} rules={rules} choices={choices} form={form} errors={errors} tried={tried} csrf={csrfToken(c)} flash={DONE[c.req.query('done') ?? '']} />,
      errors.length ? 422 : 200,
    );
  }

  r.get('/business/listings/:slug/leads/rules', requireViewer('business'), async (c) => {
    const found = await load(c);
    return found?.access === 'all' ? rulesPage(c, found.l, NO_RULE, []) : notFound(c);
  });

  r.post('/business/listings/:slug/leads/rules', requireViewer('business'), async (c) => {
    const found = await load(c);
    if (found?.access !== 'all') return notFound(c);
    const body = await c.req.parseBody({ all: true });
    const one = (k: string) => (typeof body[k] === 'string' ? body[k].slice(0, 60) : '');
    const form: RuleForm = { size: one('size'), language: one('language'), product: one('product'), who: [body.who ?? []].flat().filter((v) => typeof v === 'string').slice(0, 50) };
    const errors = checkRule(form, await choicesFor(c, found.l.vendorId!));
    if (errors.length) return rulesPage(c, found.l, form, errors);
    const limit = await spend(c, 'lead-rules', RULES.changesPerDay);
    if (!limit.ok) return tooMany(c, limit.retryAfterSec, 'rule changes');
    if (!(await addRule(c.var.deps, c.var.viewer!.id, found.l.vendorId!, form))) {
      return rulesPage(c, found.l, form, [{ field: 'who', message: `Someone just left the team, or you already have ${RULES.max} rules. Check and try again.` }]);
    }
    return c.redirect(`/business/listings/${found.l.slug}/leads/rules?done=added`, 303);
  });

  for (const what of ['up', 'remove'] as const) {
    r.post(`/business/listings/:slug/leads/rules/:rule/${what}`, requireViewer('business'), async (c) => {
      const found = await load(c);
      if (found?.access !== 'all') return notFound(c);
      const limit = await spend(c, 'lead-rules', RULES.changesPerDay);
      if (!limit.ok) return tooMany(c, limit.retryAfterSec, 'rule changes');
      if (!(await changeRule(c.var.deps, c.var.viewer!.id, found.l.vendorId!, c.req.param('rule') ?? '', what))) return notFound(c);
      return c.redirect(`/business/listings/${found.l.slug}/leads/rules?done=${what === 'up' ? 'up' : 'removed'}`, 303);
    });
  }

  r.post('/business/listings/:slug/leads/:id/assign', requireViewer('business'), async (c) => {
    const found = await load(c);
    if (found?.access !== 'all') return notFound(c);
    const to = str(await c.req.parseBody(), 'to', 60);
    const limit = await spend(c, 'lead-saves', SAVES_PER_DAY);
    if (!limit.ok) return tooMany(c, limit.retryAfterSec, 'saves');
    if (to && !(await requestPeople(c.var.deps, found.l.vendorId!)).some((p) => p.id === to)) return notFound(c);
    if (!(await assignLead(c.var.deps, c.var.viewer!.id, found.l.id, c.req.param('id'), to || null))) return notFound(c);
    return c.redirect(`/business/listings/${found.l.slug}/leads/${c.req.param('id')}?saved=who`, 303);
  });

  r.post('/business/listings/:slug/leads/:id/plan', requireViewer('business'), async (c) => {
    const found = await load(c);
    if (!found) return notFound(c);
    const { l, access } = found;
    const id = c.req.param('id');
    const only = access === 'all' ? undefined : c.var.viewer!.id;
    const lead = await leads.leadOf(c.var.deps, l.id, id, only);
    if (!lead?.details) return notFound(c);
    const body = await c.req.parseBody();
    const plan: PlanForm = { followUp: leads.isOpen(lead.status) ? str(body, 'followUp', 20) : '', note: str(body, 'note', 4000) };
    const errors = checkPlan(plan, localDay(c.var.deps.now(), readerZone(c).zone), lead.followUpOn);
    if (errors.length) return leadPage(c, l, access, id, { plan, errors });
    const limit = await spend(c, 'lead-saves', SAVES_PER_DAY);
    if (!limit.ok) return tooMany(c, limit.retryAfterSec, 'saves');
    if (!(await planLead(c.var.deps, c.var.viewer!.id, l.id, id, plan, only))) return notFound(c);
    return c.redirect(`/business/listings/${l.slug}/leads/${id}?saved=plan`, 303);
  });
}
