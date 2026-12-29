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
import { weekForm } from './demo-rules';
import { demosOf } from './demos';
import { DemoSections } from './demo-views';
import { addRule, changeRule, checkRule, editRule, fullToday, hoursOfTeams, leadHoursOf, type RuleChoices, type RuleForm, RULES, rulesOf, whoGets } from './lead-rules';
import { acceptLead, assignLead, checkPlan, myDay, type PlanForm, planLead } from './lead-team';
import { MyDayPage, RulesPage, type TryForm } from './lead-team-views';
import { LeadPage } from './lead-views';
import * as leads from './leads';

const NOINDEX = { robots: 'noindex, nofollow' as const, area: 'business' as const };
const SAVES_PER_DAY = 300;
const DONE: Record<string, string> = { added: 'Rule added at the bottom.', up: 'Rule moved up.', changed: 'Rule changed.', removed: 'Rule removed.' };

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
    <LeadPage listing={l} lead={lead} access={access} people={people} holder={holder} mine={lead.assignedTo === c.var.viewer!.id} csrf={csrfToken(c)} {...extra} />,
    extra.errors?.length ? 422 : 200,
  );
}

export function leadTeamRoutes(r: Hono<AppEnv>) {
  r.get('/business/my-day', requireViewer('business'), async (c) => {
    const { zone } = readerZone(c);
    const { deps } = c.var;
    const [day, demos, hours] = await Promise.all([myDay(deps, c.var.viewer!.id, zone), demosOf(deps, c.var.viewer!.id, zone), hoursOfTeams(deps, c.var.viewer!.id)]);
    if (!day) return notFound(c);
    const teams = await Promise.all(hours.map(async (h) => ({ company: (await listingsOfVendor(deps.db, h.vendorId))[0]?.companyName ?? 'Your business', zone: h.zone, week: weekForm(h.week), passOn: h.passOn })));
    const counts = { demos: demos.today.length, toMark: demos.toMark.length };
    return render(c, { ...NOINDEX, title: 'My day: demos and buyer requests | NaiView' }, <MyDayPage day={day} counts={counts} teams={teams} demos={<DemoSections demos={demos} />} />);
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

  async function rulesPage(c: Ctx, l: ListingRow, form: RuleForm | null, errors: FieldError[], editing: string | null = c.req.query('edit') ?? null) {
    const [rules, choices] = await Promise.all([rulesOf(c.var.deps.db, l.vendorId!), choicesFor(c, l.vendorId!)]);
    const rule = rules.find((r) => r.id === editing);
    const shown = form ?? (rule ? { size: rule.size ?? '', language: rule.language ?? '', product: rule.listingId ?? '', who: rule.people.map((p) => p.userId) } : NO_RULE);
    let tried: { form: TryForm; answer: ReturnType<typeof whoGets> } | null = null;
    if (c.req.query('try') === '1') {
      const q = (k: string) => (c.req.query(k) ?? '').slice(0, 60);
      const f = { size: q('size'), language: q('language'), product: q('product') };
      const full = await fullToday(c.var.deps.db, l.vendorId!, (await leadHoursOf(c.var.deps.db, l.vendorId!))?.zone ?? 'UTC', c.var.deps.now());
      tried = { form: f, answer: whoGets(rules, { size: f.size, language: f.language, listingId: f.product }, new Set(choices.people.filter((p) => !full.has(p.id)).map((p) => p.id))) };
    }
    return render(
      c,
      { ...NOINDEX, title: `Who gets requests for ${l.name} | NaiView` },
      <RulesPage listing={l} rules={rules} choices={choices} form={shown} errors={errors} tried={tried} editing={rule?.id ?? null} csrf={csrfToken(c)} flash={DONE[c.req.query('done') ?? '']} />,
      errors.length ? 422 : 200,
    );
  }

  r.get('/business/listings/:slug/leads/rules', requireViewer('business'), async (c) => {
    const found = await load(c);
    return found?.access === 'all' ? rulesPage(c, found.l, null, []) : notFound(c);
  });

  // A new rule, or with :rule, one changed where it stands.
  for (const path of ['/business/listings/:slug/leads/rules', '/business/listings/:slug/leads/rules/:rule']) {
    r.post(path, requireViewer('business'), async (c) => {
      const found = await load(c);
      if (found?.access !== 'all') return notFound(c);
      const id = c.req.param('rule') ?? null;
      const vendorId = found.l.vendorId!;
      const body = await c.req.parseBody({ all: true });
      const one = (k: string) => (typeof body[k] === 'string' ? body[k].slice(0, 60) : '');
      const form: RuleForm = { size: one('size'), language: one('language'), product: one('product'), who: [body.who ?? []].flat().filter((v) => typeof v === 'string').slice(0, 50) };
      if (id && !(await rulesOf(c.var.deps.db, vendorId)).some((x) => x.id === id)) return notFound(c);
      const errors = checkRule(form, await choicesFor(c, vendorId));
      if (errors.length) return rulesPage(c, found.l, form, errors, id);
      const limit = await spend(c, 'lead-rules', RULES.changesPerDay);
      if (!limit.ok) return tooMany(c, limit.retryAfterSec, 'rule changes');
      const done = id ? await editRule(c.var.deps, c.var.viewer!.id, vendorId, id, form) : (await addRule(c.var.deps, c.var.viewer!.id, vendorId, form)) ? 'ok' : 'left';
      if (done === 'gone') return notFound(c);
      if (done === 'left') return rulesPage(c, found.l, form, [{ field: 'who', message: `Someone just left the team, or you already have ${RULES.max} rules. Check and try again.` }], id);
      return c.redirect(`/business/listings/${found.l.slug}/leads/rules?done=${id ? 'changed' : 'added'}`, 303);
    });
  }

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
    const done = await assignLead(c.var.deps, c.var.viewer!.id, found.l.id, c.req.param('id'), to || null);
    if (done === 'gone') return notFound(c);
    if (done === 'busy') return leadPage(c, found.l, 'all', c.req.param('id'), { errors: [{ field: 'to', message: 'This request has a demo booked. Choose someone who takes demos and is free then, or move the demo first.' }] });
    return c.redirect(`/business/listings/${found.l.slug}/leads/${c.req.param('id')}?saved=who`, 303);
  });

  r.post('/business/listings/:slug/leads/:id/accept', requireViewer('business'), async (c) => {
    const found = await load(c);
    if (!found || !(await acceptLead(c.var.deps, c.var.viewer!.id, found.l.id, c.req.param('id')))) return notFound(c);
    return c.redirect(`/business/listings/${found.l.slug}/leads/${c.req.param('id')}?saved=yours`, 303);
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
