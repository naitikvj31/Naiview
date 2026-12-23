/** Support desk (H04): reply to cases, show a contact with a logged reason, assign a case, hand cases over, pass a case to a team. */
import { Hono } from 'hono';
import { type FieldError, str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { charCount, tidyText } from '../../platform/text';
import { renderDesk } from '../../views/desk';
import { notFound } from '../../views/errors';
import { activeWith, requireStaff } from '../staff';
import { isListed, listingsOfVendor } from '../catalog';
import { widgetCode } from '../promises';
import { publishedFacts } from '../reviews';
import { ROLE_NAMES, teamPeople } from '../vendors';
import { accessForCase, ACCESS_AREA_LABEL, type AccessArea, askAccess, openAccess, addNote, type After, assignCase, asksForSecret, checkText, deskCase, deskCounts, deskFile, deskList, type DeskShow, DESK_SHOWS, deskStats, escalate, moveCases, revealContact, SAVED, staffReply, SUPPORT, TEAM_LABEL } from '../support';
import { shell, SUPPORT_DESK } from './shell';
import { AccessViewPage } from './access-views';
import { SupportCasePage, SupportQueuePage } from './support-views';

const DONE: Record<string, string> = {
  sent: 'Reply sent. They have it by email and on their case page.',
  passed: 'Passed on. The customer was told which team has it.',
  closed: 'That case is closed, so it takes no more replies.',
  noted: 'Note added. Only staff see it.',
  asked: 'Asked. They have it as a reply, and the owners see it on their Support access page.',
  assigned: 'Assigned. We emailed them.',
  yours: 'It’s yours now.',
  same: 'They already have it.',
};
const QUEUE_DONE: Record<string, string> = { moved: 'Handed over. We emailed them the list.' };
const CHOOSE = 'Choose someone on the support desk.';
const ASKS_SECRET = 'Never ask for passwords or codes. The case already comes from their signed-in account.';
const SECURITY = 'Security decides an account takeover. Pass it to Security first.';

export function supportDeskRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(SUPPORT_DESK);

  const deskPeople = (c: Ctx) => activeWith(c.var.deps, SUPPORT_DESK);

  const queuePage = async (c: Ctx, show: DeskShow, errors: FieldError[] = [], status: 200 | 422 = 200) => {
    const me = c.var.staff!.memberId;
    const [items, counts, stats, people] = await Promise.all([deskList(c.var.deps, show, { staffId: me }), deskCounts(c.var.deps, me), deskStats(c.var.deps), deskPeople(c)]);
    return renderDesk(
      c,
      'Support desk',
      <SupportQueuePage
        items={items}
        counts={counts}
        show={show}
        stats={stats}
        now={c.var.deps.now()}
        teammates={people.filter((p) => p.id !== me)}
        done={QUEUE_DONE[c.req.query('done') ?? '']}
        errors={errors}
        csrf={csrfToken(c)}
      />,
      { shell: await shell(c, '/support'), status },
    );
  };

  r.get('/support', only, (c) => {
    const show = (DESK_SHOWS as string[]).includes(c.req.query('show') ?? '') ? (c.req.query('show') as DeskShow) : 'open';
    return queuePage(c, show);
  });

  r.post('/support/handover', only, async (c) => {
    const me = c.var.staff!.memberId;
    const to = str(await c.req.parseBody(), 'to', 40);
    if (to === me || !(await deskPeople(c)).some((p) => p.id === to)) return queuePage(c, 'mine', [{ field: 'to', message: CHOOSE }], 422);
    await moveCases(c.var.deps, me, me, to);
    return c.redirect('/support?show=mine&done=moved', 303);
  });

  const casePage = async (c: Ctx, o: { contact?: string; errors?: FieldError[]; values?: Record<string, string> } = {}, status: 200 | 409 | 422 = 200) => {
    const found = await deskCase(c.var.deps, c.req.param('ref') ?? '');
    if (!found) return notFound(c);
    const [access, people] = await Promise.all([found.vendorId ? accessForCase(c.var.deps, found.ref, found.vendorId) : null, deskPeople(c)]);
    return renderDesk(
      c,
      found.ref,
      <SupportCasePage
        c={found}
        access={access}
        now={c.var.deps.now()}
        contact={o.contact}
        done={DONE[c.req.query('done') ?? '']}
        errors={o.errors ?? []}
        values={o.values ?? {}}
        csrf={csrfToken(c)}
        people={people}
      />,
      { shell: await shell(c, '/support'), status },
    );
  };

  r.get('/support/cases/:ref', only, (c) => {
    const saved = SAVED.find(([k]) => k === c.req.query('saved'));
    return casePage(c, { values: saved ? { saved: saved[0], body: saved[2] } : {} });
  });

  r.get('/support/cases/:ref/files/:id', only, async (c) => {
    const file = await deskFile(c.var.deps, c.var.staff!.memberId, c.req.param('ref'), c.req.param('id'));
    if (!file) return notFound(c);
    // Shown, never saved: no download name, no cache, and the type we found in the bytes, not the one the sender claimed.
    return c.body(file.bytes, 200, { 'Content-Type': file.contentType, 'Content-Disposition': 'inline', 'Cache-Control': 'private, no-store' });
  });

  r.post('/support/cases/:ref/reply', only, async (c) => {
    const b = await c.req.parseBody();
    const body = tidyText(str(b, 'body', SUPPORT.replyMax * 4));
    const after = str(b, 'after', 10);
    const errors = [checkText('body', body, SUPPORT.replyMin, SUPPORT.replyMax, 'Write the reply')].filter((e): e is FieldError => !!e);
    if (!errors.length && asksForSecret(body)) errors.push({ field: 'body', message: ASKS_SECRET });
    if (!['open', 'waiting', 'solved'].includes(after)) errors.push({ field: 'after', message: 'Choose what happens after sending.' });
    if (errors.length) return casePage(c, { errors, values: { body, after } }, 422);
    const done = await staffReply(c.var.deps, c.var.staff!.memberId, c.req.param('ref'), body, after as After);
    if (done === 'gone') return notFound(c);
    if (done === 'security') return casePage(c, { errors: [{ field: 'after', message: SECURITY }], values: { body, after } }, 409);
    return c.redirect(`/support/cases/${c.req.param('ref')}?done=${done}`, 303);
  });

  r.post('/support/cases/:ref/note', only, async (c) => {
    const note = tidyText(str(await c.req.parseBody(), 'note', SUPPORT.replyMax * 4));
    const error = checkText('note', note, SUPPORT.replyMin, SUPPORT.replyMax, 'Write the note');
    if (error) return casePage(c, { errors: [error], values: { note } }, 422);
    const ok = await addNote(c.var.deps, c.var.staff!.memberId, c.req.param('ref'), note);
    return ok ? c.redirect(`/support/cases/${c.req.param('ref')}?done=noted`, 303) : notFound(c);
  });

  r.post('/support/cases/:ref/access', only, async (c) => {
    const area = str(await c.req.parseBody(), 'area', 12);
    if (!ACCESS_AREA_LABEL[area]) return casePage(c, { errors: [{ field: 'area', message: 'Choose what you need to see.' }] }, 422);
    const done = await askAccess(c.var.deps, c.var.staff!.memberId, c.req.param('ref'), area as AccessArea);
    if (done === 'gone' || done === 'not_business') return notFound(c);
    if (done === 'asked') return c.redirect(`/support/cases/${c.req.param('ref')}?done=asked`, 303);
    const message = done === 'active' ? 'Access is already on for this business.' : 'Only an open case can ask for access.';
    return casePage(c, { errors: [{ field: 'area', message }], values: { area } }, 409);
  });

  // The business, view only, while its owners allow it. Every page opened here is on their log.
  r.get('/support/access/:id', only, async (c) => {
    const page = c.req.query('page') === 'team' ? 'team' : 'products';
    const deps = c.var.deps;
    const on = await openAccess(deps, c.req.param('id'), c.var.staff!.memberId, page === 'team' ? 'Team' : 'Products');
    if (!on || (page === 'team' && on.area !== 'dashboard')) return renderDesk(c, 'Access ended', <AccessEnded />, { shell: await shell(c, '/support'), status: 403 });
    const site = deps.config.siteUrl;
    const products =
      page === 'products'
        ? await Promise.all(
            (await listingsOfVendor(deps.db, on.vendorId)).map(async (l) => {
              const facts = on.area === 'dashboard' ? await publishedFacts(deps.db, l.id) : [];
              return {
                name: l.name, slug: l.slug, state: l.state, live: isListed(l), publicUrl: `${site}/products/${l.slug}/reviews`, reviews: facts.length,
                average: facts.length ? facts.reduce((s, f) => s + f.rating, 0) / facts.length : null, widget: widgetCode(site, l.slug, 'grid', '0'),
              };
            }),
          )
        : [];
    const team = page === 'team' ? (await teamPeople(deps, on.vendorId)).map((t) => ({ name: t.name, role: ROLE_NAMES[t.role] })) : [];
    return renderDesk(c, on.business, <AccessViewPage id={c.req.param('id')} business={on.business} area={on.area} ref={on.ref} endsAt={on.endsAt} page={page} products={products} team={team} />, {
      shell: await shell(c, '/support'),
    });
  });

  r.post('/support/cases/:ref/contact', only, async (c) => {
    const reason = tidyText(str(await c.req.parseBody(), 'reason', SUPPORT.contactWhyMax * 4));
    const n = charCount(reason);
    if (n < SUPPORT.contactWhyMin || n > SUPPORT.contactWhyMax) {
      return casePage(c, { errors: [{ field: 'reason', message: `Give a reason of ${SUPPORT.contactWhyMin} to ${SUPPORT.contactWhyMax} characters. It is logged.` }], values: { reason } }, 422);
    }
    const email = await revealContact(c.var.deps, c.var.staff!.memberId, c.req.param('ref'), reason);
    return email ? casePage(c, { contact: email }) : notFound(c);
  });

  r.post('/support/cases/:ref/assign', only, async (c) => {
    const me = c.var.staff!.memberId;
    const to = str(await c.req.parseBody(), 'to', 40);
    if (!(await deskPeople(c)).some((p) => p.id === to)) return casePage(c, { errors: [{ field: 'to', message: CHOOSE }], values: { to } }, 422);
    const done = await assignCase(c.var.deps, me, c.req.param('ref'), to);
    if (done === 'gone') return notFound(c);
    if (done === 'not_open') return casePage(c, { errors: [{ field: 'to', message: 'Only an open or waiting case can be assigned.' }], values: { to } }, 409);
    return c.redirect(`/support/cases/${c.req.param('ref')}?done=${done === 'same' ? 'same' : to === me ? 'yours' : 'assigned'}`, 303);
  });

  r.post('/support/cases/:ref/escalate', only, async (c) => {
    const b = await c.req.parseBody();
    const team = str(b, 'team', 20);
    const why = tidyText(str(b, 'why', SUPPORT.escalateMax * 4));
    const errors: FieldError[] = [];
    if (!TEAM_LABEL[team]) errors.push({ field: 'team', message: 'Choose the team.' });
    const whyError = checkText('why', why, SUPPORT.escalateMin, SUPPORT.escalateMax, 'Say why');
    if (whyError) errors.push(whyError);
    if (errors.length) return casePage(c, { errors, values: { team, why } }, 422);
    const done = await escalate(c.var.deps, c.var.staff!.memberId, c.req.param('ref'), team, why);
    if (done === 'gone') return notFound(c);
    if (done === 'passed') return c.redirect(`/support/cases/${c.req.param('ref')}?done=passed`, 303);
    const message = done === 'security' ? 'An account takeover goes to Security.' : 'Only an open case can be passed on.';
    return casePage(c, { errors: [{ field: 'team', message }], values: { team, why } }, 409);
  });

  return r;
}

function AccessEnded() {
  return (
    <>
      <h1 class="h1">Access ended</h1>
      <p class="p">The owners ended it, its time ran out, or it never covered this page. Ask them again from the case if you still need to look.</p>
      <p class="p">
        <a href="/support">Back to the support desk</a>
      </p>
    </>
  );
}
