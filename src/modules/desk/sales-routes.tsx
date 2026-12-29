/** NaiView's sales desk (N01 to N03): the pipeline, one lead, proposals, and the do-not-contact list. */
import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { bool, type FieldError, str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { hitLimit } from '../../platform/store';
import { localDay, TEAM_ZONE } from '../../platform/zone';
import { renderDesk } from '../../views/desk';
import { notFound } from '../../views/errors';
import {
  activityOf, addContact, addLead, addNote, allNotes, approveProposal, approversFor, askProposal, canApprove, changeConsent, checkConsent, checkContact, checkImport, checkLead, checkNote, checkOffer, checkPlan, checkTarget,
  contactsOf, giveLead, importLeads, isManager, isStage, isStopped, LOST_REASONS, type LostReason, leadByRef, type LeadRow, mayWork, monthPulse, moveStage, notesOf, openLeadAt, pipeline, type PipelineFilter, proposalByRef,
  proposalList, publicFacts, readAddress, refuseProposal, removeContact, SALES, savePlan, type Seller, sellers, sendProposal, setTarget, showContact, stopAddress, stopCount, withdrawProposal,
} from '../sales';
import { namesOf, requireStaff } from '../staff';
import { DealNotesPage, DoNotContactPage, ImportPage, type LeadForms, LeadPage, NewLeadPage, NO_CONTACT_FORM, NO_OFFER, PipelinePage, ProposalDeskPage, ProposalsPage } from './sales-views';
import { BIG_DISCOUNTS, DEAL_NOTES, SALES_DESK, shell } from './shell';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const LEAD_DONE: Record<string, string> = {
  added: 'Lead added. It’s yours.',
  plan: 'Saved.',
  stage: 'Stage changed.',
  given: 'Lead handed over.',
  note: 'Note added.',
  contact: 'Contact added.',
  consent: 'Consent saved.',
  removed: 'Contact deleted.',
  stopped: 'Contact deleted, and on the do-not-contact list.',
};
const PROPOSAL_DONE: Record<string, string> = {
  asked: 'Proposal made. Nothing is sent yet.',
  approved: 'Approved.',
  refused: 'Refused. The seller can make a new one.',
  withdrawn: 'Withdrawn. Its link no longer works.',
  sent: 'Sent. The link works for 14 days.',
};
const PROPOSAL_PROBLEM: Record<string, string> = {
  gone: 'Someone already changed this proposal.',
  not_you: 'You can’t approve this one. It needs someone other than the seller, and a different person for each approval.',
  contact: 'This contact hasn’t agreed to emails, or asked us to stop. Nothing was sent.',
};

const pageOf = (v: string | undefined) => (/^\d{1,3}$/.test(v ?? '') ? Number(v) : 0);
const me = (c: Ctx): Seller => ({ id: c.var.staff!.memberId, role: c.var.staff!.role! });
type Body = Record<string, unknown>;

/** A stolen session can't empty or rewrite the pipeline in one go. */
const limited = createMiddleware<AppEnv>(async (c, next) => {
  const deps = c.var.deps;
  if (!(await hitLimit(deps.db, `sales-change:${c.var.staff!.memberId}`, SALES.changesPerHour, 3600, deps.now())).ok) return c.text('Too many changes this hour. Try again later.', 429);
  await next();
});

export function salesRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(SALES_DESK);
  const withAdmins = requireStaff([...SALES_DESK, ...BIG_DISCOUNTS]);

  // ---- Pipeline ----

  const pipelinePage = async (c: Ctx, o: { target?: string; errors?: FieldError[] } = {}) => {
    const deps = c.var.deps;
    const who = me(c);
    const now = deps.now();
    const stage = c.req.query('stage') ?? '';
    const owner = c.req.query('owner') ?? '';
    const next = c.req.query('next') ?? '';
    const f: PipelineFilter = {
      stage: isStage(stage) || stage === 'all' ? stage : 'open',
      owner: owner === 'me' ? who.id : UUID.test(owner) ? owner : '',
      next: next === 'late' || next === 'none' ? next : '',
      q: (c.req.query('q') ?? '').trim().slice(0, 80),
      page: pageOf(c.req.query('page')),
    };
    const today = localDay(now, TEAM_ZONE);
    const [list, pulse, team] = await Promise.all([pipeline(deps.db, f, today), monthPulse(deps.db, now), sellers(deps)]);
    const names = await namesOf(deps, [...new Set(list.rows.map((l) => l.ownerId))]);
    return renderDesk(
      c, 'Pipeline',
      <PipelinePage f={f} list={list} pulse={pulse} team={team} names={names} today={today} manager={isManager(who)} target={o.target} errors={o.errors ?? []} done={c.req.query('done') === 'target' ? 'Target saved.' : undefined} csrf={csrfToken(c)} />,
      { shell: await shell(c, '/sales'), status: o.errors?.length ? 422 : 200 },
    );
  };
  r.get('/sales', only, (c) => pipelinePage(c));

  r.post('/sales/target', requireStaff(SALES_DESK.filter((x) => x !== 'sales')), limited, async (c) => {
    const typed = str(await c.req.parseBody(), 'target', 20);
    const v = checkTarget(typed);
    if (!v.ok) return pipelinePage(c, { target: typed, errors: v.errors });
    await setTarget(c.var.deps, me(c), v.value);
    return c.redirect('/sales?done=target', 303);
  });

  const newPage = async (c: Ctx, form = { company: '', website: '', value: '' }, errors: FieldError[] = [], other?: LeadRow) =>
    renderDesk(c, 'New lead', <NewLeadPage form={form} errors={errors} other={other} csrf={csrfToken(c)} />, { shell: await shell(c, '/sales'), status: errors.length || other ? 422 : 200 });
  r.get('/sales/new', only, (c) => newPage(c));

  r.post('/sales/new', only, limited, async (c) => {
    const b = await c.req.parseBody();
    const form = { company: str(b, 'company', 200), website: str(b, 'website', 300), value: str(b, 'value', 20) };
    const v = checkLead(form);
    if (!v.ok) return newPage(c, form, v.errors);
    const lead = await addLead(c.var.deps, me(c), v.value);
    if (lead) return c.redirect(`/sales/leads/${lead.ref}?done=added`, 303);
    return newPage(c, form, [], (await openLeadAt(c.var.deps.db, v.value.domain)) ?? undefined);
  });

  const importPage = async (c: Ctx, o: Partial<Parameters<typeof ImportPage>[0]> = {}) =>
    renderDesk(c, 'Import leads', <ImportPage form={o.form ?? { rows: '', source: '', reason: '' }} errors={o.errors ?? []} result={o.result} csrf={csrfToken(c)} />, { shell: await shell(c, '/sales/import'), status: o.errors?.length ? 422 : 200 });
  r.get('/sales/import', only, (c) => importPage(c));

  r.post('/sales/import', only, limited, async (c) => {
    const b = await c.req.parseBody();
    const form = { rows: str(b, 'rows', 60_000), source: str(b, 'source', 20), reason: str(b, 'reason', 20) };
    const v = checkImport(form);
    if (!v.ok) return importPage(c, { form, errors: v.errors });
    return importPage(c, { result: await importLeads(c.var.deps, me(c), v.value) });
  });

  // ---- One lead ----

  const leadPage = async (c: Ctx, forms: LeadForms = {}, status: 200 | 422 = 200) => {
    const deps = c.var.deps;
    const who = me(c);
    const lead = await leadByRef(deps.db, c.req.param('ref') ?? '');
    if (!lead) return notFound(c);
    const mine = mayWork(who, lead);
    const [facts, activity, offers, team, contacts, notes] = await Promise.all([
      publicFacts(deps.db, lead.domain),
      activityOf(deps.db, lead.ref),
      proposalList(deps, { leadId: lead.id }),
      isManager(who) ? sellers(deps) : [],
      mine ? contactsOf(deps, lead, forms.shown) : [],
      mine ? notesOf(deps, lead.id) : [],
    ]);
    const names = await namesOf(deps, [...new Set([lead.ownerId, ...activity.flatMap((a) => (a.actorId ? [a.actorId] : [])), ...notes.map((n) => n.authorId)])]);
    return renderDesk(
      c, lead.company,
      <LeadPage
        lead={lead} mine={mine} manager={isManager(who)} facts={facts} activity={activity} offers={offers} team={team} contacts={contacts} notes={notes} names={names} today={localDay(deps.now(), TEAM_ZONE)}
        site={deps.config.siteUrl} forms={forms} errors={forms.errors ?? []} done={LEAD_DONE[c.req.query('done') ?? '']} csrf={csrfToken(c)}
      />,
      { shell: await shell(c, '/sales'), status },
    );
  };
  r.get('/sales/leads/:ref', only, (c) => leadPage(c));

  const back = (c: Ctx, done: string) => c.redirect(`/sales/leads/${c.req.param('ref')}?done=${done}`, 303);
  /** A form on the lead's page: runs, then goes back to it, or shows it again with what to fix. Not yours: not found. */
  const onLead = (path: string, done: string, run: (c: Ctx, b: Body, ref: string) => Promise<LeadForms | 'ok' | 'gone'>) =>
    r.post(`/sales/leads/:ref${path}`, only, limited, async (c) => {
      const res = await run(c, await c.req.parseBody(), c.req.param('ref') ?? '');
      return res === 'gone' ? notFound(c) : res === 'ok' ? back(c, done) : leadPage(c, res, 422);
    });

  onLead('/plan', 'plan', async (c, b, ref) => {
    const plan = { value: str(b, 'value', 20), next: str(b, 'next', 500), nextOn: str(b, 'nextOn', 20) };
    const v = checkPlan(plan);
    return v.ok ? savePlan(c.var.deps, me(c), ref, v.value) : { plan, errors: v.errors };
  });

  onLead('/stage', 'stage', async (c, b, ref) => {
    const stage = str(b, 'stage', 20);
    const lost = str(b, 'lost', 20);
    if (!isStage(stage)) return { errors: [{ field: 'stage', message: 'Choose a stage.' }] };
    const reason = stage === 'lost' ? LOST_REASONS.find(([k]) => k === lost)?.[0] : null;
    if (reason === undefined) return { stage, errors: [{ field: 'lost', message: 'Choose why it was lost.' }] };
    const res = await moveStage(c.var.deps, me(c), ref, stage, reason as LostReason | null);
    if (res === 'unsent') return { stage, errors: [{ field: 'stage', message: 'Send a proposal first.' }] };
    if (res === 'other') return { stage, errors: [{ field: 'stage', message: 'Another open lead has this website. Work on that one.' }] };
    return res;
  });

  r.post('/sales/leads/:ref/owner', requireStaff(SALES_DESK.filter((x) => x !== 'sales')), limited, async (c) => {
    const res = await giveLead(c.var.deps, me(c), c.req.param('ref'), str(await c.req.parseBody(), 'owner', 40));
    return res === 'gone' ? notFound(c) : res === 'ok' ? back(c, 'given') : leadPage(c, { errors: [{ field: 'owner', message: 'Choose someone on the sales team.' }] }, 422);
  });

  onLead('/notes', 'note', async (c, b, ref) => {
    const note = str(b, 'note', SALES.noteMax * 4);
    const v = checkNote(note);
    return v.ok ? addNote(c.var.deps, me(c), ref, v.value) : { note, errors: v.errors };
  });

  onLead('/contacts', 'contact', async (c, b, ref) => {
    const contact = { ...NO_CONTACT_FORM };
    for (const k of Object.keys(contact) as (keyof typeof contact)[]) contact[k] = str(b, k, 300);
    const v = checkContact(contact);
    if (!v.ok) return { contact, errors: v.errors };
    const res = await addContact(c.var.deps, me(c), ref, v.value);
    if (res === 'ok' || res === 'gone') return res;
    const message = { stopped: 'This person is on the do-not-contact list. Nothing was saved.', twice: 'This lead already has a contact with that email or phone.', full: `A lead holds up to ${SALES.contactsMax} contacts. Delete one you no longer need.` }[res];
    return { contact: res === 'stopped' ? undefined : contact, errors: [{ field: 'email', message }] };
  });

  // The page comes straight back with the address on it, so the address never sits in a link or the browser's history.
  r.post('/sales/leads/:ref/contacts/:id/show', only, limited, async (c) => {
    const id = c.req.param('id');
    const res = UUID.test(id) ? await showContact(c.var.deps, me(c), c.req.param('ref'), id) : 'gone';
    if (res === 'limit') return c.text('Too many contacts opened this hour. Try again later.', 429);
    return res === 'ok' ? leadPage(c, { shown: id }) : notFound(c);
  });

  onLead('/contacts/:id/consent', 'consent', async (c, b, ref) => {
    const id = c.req.param('id') ?? '';
    if (!UUID.test(id)) return 'gone';
    let errors: FieldError[] = [];
    const res = await changeConsent(c.var.deps, me(c), ref, id, (has) => {
      const v = checkConsent({ emailConsent: str(b, 'emailConsent', 20), phoneConsent: str(b, 'phoneConsent', 20) }, has);
      if (!v.ok) errors = v.errors.map((e) => ({ field: `${e.field}-${id}`, message: e.message }));
      return v.ok ? v.value : null;
    });
    return res === 'bad' ? { errors } : res;
  });

  const remove = (path: string, stop: boolean) =>
    onLead(`/contacts/:id/${path}`, stop ? 'stopped' : 'removed', async (c, _b, ref) => {
      const id = c.req.param('id') ?? '';
      return UUID.test(id) && (await removeContact(c.var.deps, me(c), ref, id, stop)) ? 'ok' : 'gone';
    });
  remove('delete', false);
  remove('stop', true);

  r.post('/sales/leads/:ref/proposals', only, limited, async (c) => {
    const b = await c.req.parseBody();
    const offer = { ...NO_OFFER };
    for (const k of Object.keys(offer) as (keyof typeof offer)[]) offer[k] = str(b, k, 40);
    const v = checkOffer(offer);
    const errors: FieldError[] = v.ok ? [] : v.errors;
    if (!UUID.test(offer.contact)) errors.unshift({ field: 'contact', message: 'Choose who gets it.' });
    if (!v.ok || errors.length) return leadPage(c, { offer, errors }, 422);
    const res = await askProposal(c.var.deps, me(c), c.req.param('ref'), offer.contact, v.value);
    if (res.kind === 'ok') return c.redirect(`/sales/proposals/${res.ref}?done=asked`, 303);
    if (res.kind === 'gone') return notFound(c);
    const message = { closed: 'This lead is closed. Move it to an open stage first.', contact: 'This contact hasn’t agreed to emails.', open: 'This lead already has a proposal. Withdraw it first.' }[res.kind];
    return leadPage(c, { offer, errors: [{ field: 'contact', message }] }, 422);
  });

  // ---- Proposals ----

  r.get('/sales/proposals', only, async (c) => {
    const deps = c.var.deps;
    const items = await proposalList(deps);
    const names = await namesOf(deps, [...new Set(items.map((x) => x.p.askedBy))]);
    const who = me(c);
    return renderDesk(c, 'Proposals', <ProposalsPage items={items} names={names} yours={(p) => !!canApprove(who, p)} />, { shell: await shell(c, '/sales/proposals') });
  });

  /** Admins open only a discount that needs them; the rest of sales isn't theirs. */
  const found = async (c: Ctx) => {
    const x = await proposalByRef(c.var.deps, c.req.param('ref') ?? '');
    return x && (SALES_DESK.includes(c.var.staff!.role!) || approversFor(x.p.discount) === 'manager_admin') ? x : null;
  };

  const proposalPage = async (c: Ctx, problem?: string) => {
    const deps = c.var.deps;
    const x = await found(c);
    if (!x) return notFound(c);
    const who = me(c);
    const { p, lead } = x;
    const mine = mayWork(who, lead);
    const selling = SALES_DESK.includes(who.role);
    const [names, contacts] = await Promise.all([
      namesOf(deps, [...new Set([p.askedBy, p.managerBy, p.adminBy, p.refusedBy, p.sentBy].filter((v): v is string => !!v))]),
      mine ? contactsOf(deps, lead) : [],
    ]);
    return renderDesk(
      c, `Proposal ${p.ref}`,
      <ProposalDeskPage x={x} names={names} to={contacts.find((k) => k.id === p.contactId)} mine={mine} selling={selling} approve={canApprove(who, p)} asked={p.askedBy === who.id} problem={problem} done={PROPOSAL_DONE[c.req.query('done') ?? '']} csrf={csrfToken(c)} />,
      { shell: await shell(c, selling ? '/sales/proposals' : '/approvals'), status: problem ? 422 : 200 },
    );
  };
  r.get('/sales/proposals/:ref', withAdmins, (c) => proposalPage(c));

  const step = (path: string, who: typeof only, done: string, run: typeof sendProposal | typeof approveProposal) =>
    r.post(`/sales/proposals/:ref/${path}`, who, limited, async (c) => {
      if (!(await found(c))) return notFound(c);
      const res = await run(c.var.deps, me(c), c.req.param('ref') ?? '');
      return res === 'ok' ? c.redirect(`/sales/proposals/${c.req.param('ref')}?done=${done}`, 303) : proposalPage(c, PROPOSAL_PROBLEM[res]);
    });
  step('approve', withAdmins, 'approved', approveProposal);
  step('refuse', withAdmins, 'refused', refuseProposal);
  step('send', only, 'sent', sendProposal);
  step('withdraw', only, 'withdrawn', withdrawProposal);

  // ---- Do not contact ----

  const stopPage = async (c: Ctx, o: { address?: string; errors?: FieldError[]; done?: string } = {}) =>
    renderDesk(c, 'Do not contact', <DoNotContactPage total={await stopCount(c.var.deps.db)} address={o.address ?? ''} errors={o.errors ?? []} done={o.done} csrf={csrfToken(c)} />, { shell: await shell(c, '/sales/do-not-contact'), status: o.errors?.length ? 422 : 200 });
  r.get('/sales/do-not-contact', only, (c) => stopPage(c));

  r.post('/sales/do-not-contact', only, limited, async (c) => {
    const b = await c.req.parseBody();
    const typed = str(b, 'address', 300);
    const a = readAddress(typed);
    if (!a) return stopPage(c, { address: typed, errors: [{ field: 'address', message: 'Enter an email address, or a phone number that starts with + and the country code.' }] });
    if (!bool(b, 'add')) return stopPage(c, { address: typed, done: (await isStopped(c.var.deps, a)) ? 'On the list. Don’t write or call.' : 'Not on the list.' });
    await stopAddress(c.var.deps, me(c).id, a);
    return stopPage(c, { done: 'Added. Any contact with that address is deleted, on every lead.' });
  });

  // ---- The trust lead's check ----

  r.get('/sales/notes', requireStaff(DEAL_NOTES), async (c) => {
    const page = pageOf(c.req.query('page'));
    const { notes, more } = await allNotes(c.var.deps, page);
    const names = await namesOf(c.var.deps, [...new Set(notes.map((n) => n.authorId))]);
    return renderDesk(c, 'Sales notes', <DealNotesPage notes={notes} names={names} page={page} more={more} />, { shell: await shell(c, '/sales/notes') });
  });

  return r;
}
