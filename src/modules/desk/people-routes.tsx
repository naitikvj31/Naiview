/** People and accounts (Z02, Z03): support and trust leads find a member; trust leads lock and unlock accounts, and ask to ban one (B14). */
import { Hono } from 'hono';
import { str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { audit, hitLimit } from '../../platform/store';
import { charCount } from '../../platform/text';
import { renderDesk } from '../../views/desk';
import { askBan, BAN, banOfPerson, findPeople, lockAccount, PASSWORD, personFor, sendResetByStaff, signOutEverywhere, unlockAccount } from '../identity';
import { deskDecline, deskStartWait, openRecoveryOf, RECOVERY } from '../privacy';
import { liveReviewCount } from '../reviews';
import { requireStaff } from '../staff';
import { PeoplePage, type PersonForms, PersonPage, REASON } from './people-views';
import { LOCK, PEOPLE, shell } from './shell';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Searches a staff member makes in an hour: plenty for support work, too few to walk the member list. */
const SEARCHES_PER_HOUR = 120;

const DONE: Record<string, string> = {
  signout: 'Signed out everywhere.',
  locked: 'Account locked. Every session ended.',
  unlocked: 'Account unlocked.',
  reset: `Reset link sent to their address. It works for ${PASSWORD.resetMin} minutes.`,
  waiting: `The ${RECOVERY.waitHours}-hour wait started. We emailed their address with a link to stop it.`,
  declined: 'Recovery turned down. Your reason went to them on the case.',
  ban_asked: 'Ban asked for. Nothing changes until a second trust lead approves it.',
};

function reasonOf(raw: string): { ok: true; reason: string } | { ok: false; error: string } {
  const reason = raw.trim().replace(/\s+/g, ' ');
  const n = charCount(reason);
  if (n < REASON.min) return { ok: false, error: `Write a reason of at least ${REASON.min} characters.` };
  if (n > REASON.max) return { ok: false, error: `Keep the reason under ${REASON.max} characters.` };
  return { ok: true, reason };
}

async function personPage(c: Ctx, id: string, forms: PersonForms = { form: '', reason: '' }, status: 200 | 422 = 200) {
  const deps = c.var.deps;
  const person = await personFor(deps, id);
  if (!person) return c.notFound();
  return renderDesk(
    c,
    person.name ?? 'Person',
    <PersonPage
      person={person}
      live={await liveReviewCount(deps.db, id)}
      recovery={await openRecoveryOf(deps, id)}
      canLock={LOCK.includes(c.var.staff!.role!)}
      ban={await banOfPerson(deps.db, id)}
      forms={forms}
      csrf={csrfToken(c)}
      done={DONE[c.req.query('done') ?? '']}
    />,
    { shell: await shell(c, '/people'), status },
  );
}

/** Also behind “Go to anything” when someone types an email. */
export async function searchPeople(c: Ctx, q: string) {
  const deps = c.var.deps;
  let lines = null;
  if (q) {
    const now = deps.now();
    if (!(await hitLimit(deps.db, `people-search:${c.var.staff!.memberId}`, SEARCHES_PER_HOUR, 3600, now)).ok) return c.text('Too many searches this hour. Try again later.', 429);
    lines = await findPeople(deps, q);
    // The search itself is logged, not what was typed: a typed address is personal data.
    await audit(deps.db, { actorId: c.var.staff!.memberId, actorKind: 'staff', action: 'people.searched', target: 'people', detail: { by: q.includes('@') ? 'email' : 'name', found: lines.length } }, now);
  }
  return renderDesk(c, 'People and accounts', <PeoplePage q={q} lines={lines} csrf={csrfToken(c)} />, { shell: await shell(c, '/people') });
}

export function peopleRoutes() {
  const r = new Hono<AppEnv>();
  const seen = requireStaff(PEOPLE);
  const lockers = requireStaff(LOCK);

  r.get('/people', seen, async (c) => renderDesk(c, 'People and accounts', <PeoplePage q="" lines={null} csrf={csrfToken(c)} />, { shell: await shell(c, '/people') }));

  // A search is posted, not put in the address, so a typed email never lands in history or request logs.
  r.post('/people', seen, async (c) => searchPeople(c, str(await c.req.parseBody(), 'q', 254).trim()));

  r.get('/people/:id', seen, async (c) => {
    const id = c.req.param('id');
    if (!UUID.test(id)) return c.notFound();
    await audit(c.var.deps.db, { actorId: c.var.staff!.memberId, actorKind: 'staff', action: 'people.viewed', target: `user:${id}` }, c.var.deps.now());
    return personPage(c, id);
  });

  type Run = (deps: Ctx['var']['deps'], a: { userId: string; by: string; reason: string }) => Promise<boolean | number | null>;
  const act = (form: Exclude<PersonForms['form'], ''>, run: Run, done: string, nothing: string) => async (c: Ctx) => {
    const id = c.req.param('id') ?? '';
    if (!UUID.test(id)) return c.notFound();
    const raw = str(await c.req.parseBody(), 'reason', REASON.max * 2);
    const checked = reasonOf(raw);
    if (!checked.ok) return personPage(c, id, { form, reason: raw, error: checked.error }, 422);
    const res = await run(c.var.deps, { userId: id, by: c.var.staff!.memberId, reason: checked.reason });
    if (res === false || res === null) return personPage(c, id, { form, reason: raw, error: nothing }, 422);
    return c.redirect(`/people/${id}?done=${done}`, 303);
  };

  r.post('/people/:id/signout', seen, act('signout', signOutEverywhere, 'signout', 'This account no longer exists.'));
  r.post('/people/:id/reset', seen, act('reset', sendResetByStaff, 'reset', `No link sent: they have no password, the account is locked, or ${PASSWORD.resetsPerHourPerEmail} links already went out this hour.`));
  r.post('/people/:id/lock', lockers, act('lock', lockAccount, 'locked', 'This account is already locked.'));
  r.post('/people/:id/unlock', lockers, act('unlock', unlockAccount, 'unlocked', 'This account isn’t locked.'));

  r.post('/people/:id/ban', lockers, async (c) => {
    const id = c.req.param('id');
    if (!UUID.test(id)) return c.notFound();
    const body = await c.req.parseBody();
    const ask = { reason: str(body, 'banReason', 20), note: str(body, 'banNote', BAN.noteMax * 4) };
    const res = await askBan(c.var.deps, { userId: id, by: c.var.staff!.memberId, ...ask });
    if (res.kind === 'ok') return c.redirect(`/people/${id}?done=ban_asked`, 303);
    const errors = res.kind === 'invalid' ? res.errors : [{ field: 'banReason', message: res.message }];
    return personPage(c, id, { form: 'ban', reason: '', ban: { ...ask, errors } }, 422);
  });
  r.post('/people/:id/recovery/wait', seen, act('recover', deskStartWait, 'waiting', 'This recovery isn’t waiting for a person any more.'));
  r.post('/people/:id/recovery/decline', seen, act('decline', deskDecline, 'declined', 'This recovery isn’t waiting for a person any more.'));

  return r;
}
