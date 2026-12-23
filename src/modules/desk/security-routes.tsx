/** Security incidents (X06): open one, work it, and keep every legal clock in sight. Admins and trust leads only. */
import { Hono } from 'hono';
import type { FieldError } from '../../platform/forms';
import { str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { currentZone } from '../../platform/zone';
import { renderDesk } from '../../views/desk';
import { notFound } from '../../views/errors';
import {
  addStep,
  assessIncident,
  checkAssess,
  checkNotice,
  checkOpen,
  checkReview,
  checkStep,
  closeBlock,
  closeIncident,
  containIncident,
  incidentByNumber,
  incidentCounts,
  incidentList,
  incidentRef,
  type OpenForm,
  openIncident,
  openParties,
  recordNotice,
  reopenIncident,
  setRoles,
} from '../safety';
import { requireStaff, teamOf } from '../staff';
import { type FileForm, type FileValues, IncidentFilePage, OpenIncidentPage, SecurityIncidentsPage } from './security-views';
import { SECURITY, shell } from './shell';

const DONE: Record<string, string> = {
  opened: 'Incident opened. The CERT-In clock runs from when it was noticed.',
  step: 'Added to the timeline.',
  assess: 'Saved.',
  notice: 'Saved. The clock shows it.',
  settled: 'Someone already recorded that one.',
  roles: 'Roles saved.',
  contained: 'Marked contained.',
  reopened: 'Reopened.',
  closed: 'Incident closed.',
  'contain-first': 'Mark it contained first.',
  gone: 'That incident is closed, so it can’t change.',
};

const EMPTY: OpenForm = { title: '', severity: '', noticed: '', summary: '', breach: 'unknown' };

export function securityRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(SECURITY);
  const back = (n: number, done: string, at = '') => `/security-incidents/${n}?done=${done}${at}`;

  r.get('/security-incidents', only, async (c) => {
    const show = c.req.query('show') === 'closed' ? 'closed' : 'active';
    const [items, counts] = await Promise.all([incidentList(c.var.deps, show), incidentCounts(c.var.deps)]);
    return renderDesk(c, 'Security incidents', <SecurityIncidentsPage items={items} counts={counts} show={show} now={c.var.deps.now()} />, {
      shell: await shell(c, '/security-incidents'),
    });
  });

  const openPage = async (c: Ctx, form: OpenForm, errors: FieldError[]) =>
    renderDesk(c, 'Open an incident', <OpenIncidentPage form={form} errors={errors} csrf={csrfToken(c)} />, {
      shell: await shell(c, '/security-incidents'),
      status: errors.length ? 422 : 200,
    });

  r.get('/security-incidents/new', only, (c) => openPage(c, EMPTY, []));

  r.post('/security-incidents/new', only, async (c) => {
    const b = await c.req.parseBody();
    const form: OpenForm = { title: str(b, 'title', 400), severity: str(b, 'severity', 10), noticed: str(b, 'noticed', 40), summary: str(b, 'summary', 5000), breach: str(b, 'breach', 10) };
    const v = checkOpen(form, c.var.deps.now(), currentZone());
    if (!v.ok) return openPage(c, form, v.errors);
    const n = await openIncident(c.var.deps, c.var.staff!.memberId, v.value);
    return c.redirect(back(n, 'opened'), 303);
  });

  const num = (c: Ctx) => Number(c.req.param('n'));

  const filePage = async (c: Ctx, o: { form?: FileForm; values?: FileValues; errors?: FieldError[] } = {}) => {
    const file = await incidentByNumber(c.var.deps, num(c));
    if (!file) return notFound(c);
    const team = (await teamOf(c.var.deps)).filter((m) => m.state === 'active').map((m): [string, string] => [m.id, m.name]);
    return renderDesk(
      c,
      incidentRef(file.x.number),
      <IncidentFilePage file={file} now={c.var.deps.now()} team={team} csrf={csrfToken(c)} form={o.form} values={o.values ?? {}} errors={o.errors ?? []} done={DONE[c.req.query('done') ?? '']} />,
      { shell: await shell(c, '/security-incidents'), status: o.errors?.length ? 422 : 200 },
    );
  };

  r.get('/security-incidents/:n{[0-9]{1,9}}', only, (c) => filePage(c));

  r.post('/security-incidents/:n{[0-9]{1,9}}/step', only, async (c) => {
    const b = await c.req.parseBody();
    const step = { at: str(b, 'at', 40), step: str(b, 'step', 400), detail: str(b, 'detail', 2000) };
    const v = checkStep(step, c.var.deps.now(), currentZone());
    if (!v.ok) return filePage(c, { form: 'step', values: { step }, errors: v.errors });
    const ok = await addStep(c.var.deps, c.var.staff!.memberId, num(c), v.value);
    return c.redirect(back(num(c), ok ? 'step' : 'gone', '#timeline'), 303);
  });

  r.post('/security-incidents/:n{[0-9]{1,9}}/assess', only, async (c) => {
    const b = await c.req.parseBody();
    const assess = { severity: str(b, 'severity', 10), breach: str(b, 'breach', 10), impact: str(b, 'impact', 3000) };
    const v = checkAssess(assess);
    if (!v.ok) return filePage(c, { form: 'assess', values: { assess }, errors: v.errors });
    const ok = await assessIncident(c.var.deps, c.var.staff!.memberId, num(c), v.value);
    return c.redirect(back(num(c), ok ? 'assess' : 'gone'), 303);
  });

  r.post('/security-incidents/:n{[0-9]{1,9}}/notice', only, async (c) => {
    const file = await incidentByNumber(c.var.deps, num(c));
    if (!file) return notFound(c);
    const b = await c.req.parseBody();
    const notice = { party: str(b, 'party', 20), how: str(b, 'how', 10), at: str(b, 'notice-at', 40), note: str(b, 'note', 1500) };
    const v = checkNotice(notice, openParties(file.x), c.var.deps.now(), currentZone());
    if (!v.ok) return filePage(c, { form: 'notice', values: { notice }, errors: v.errors });
    const res = await recordNotice(c.var.deps, c.var.staff!.memberId, num(c), v.value);
    return c.redirect(back(num(c), res === 'ok' ? 'notice' : res, '#clocks'), 303);
  });

  r.post('/security-incidents/:n{[0-9]{1,9}}/roles', only, async (c) => {
    const b = await c.req.parseBody();
    const roles = { lead: str(b, 'lead', 40), comms: str(b, 'comms', 40), scribe: str(b, 'scribe', 40) };
    const wrong = (message: string) => filePage(c, { form: 'roles', values: { roles }, errors: [{ field: 'lead', message }] });
    if (!roles.lead) return wrong('Choose who leads.');
    const res = await setRoles(c.var.deps, c.var.staff!.memberId, num(c), { lead: roles.lead, comms: roles.comms || null, scribe: roles.scribe || null });
    if (res === 'not-staff') return wrong('Choose people who are on the team.');
    return c.redirect(back(num(c), res === 'ok' ? 'roles' : 'gone'), 303);
  });

  r.post('/security-incidents/:n{[0-9]{1,9}}/contain', only, async (c) => {
    const ok = await containIncident(c.var.deps, c.var.staff!.memberId, num(c));
    return c.redirect(back(num(c), ok ? 'contained' : 'gone'), 303);
  });

  r.post('/security-incidents/:n{[0-9]{1,9}}/reopen', only, async (c) => {
    const ok = await reopenIncident(c.var.deps, c.var.staff!.memberId, num(c));
    return c.redirect(back(num(c), ok ? 'reopened' : 'gone'), 303);
  });

  r.post('/security-incidents/:n{[0-9]{1,9}}/close', only, async (c) => {
    const file = await incidentByNumber(c.var.deps, num(c));
    if (!file) return notFound(c);
    if (file.x.state !== 'contained') return c.redirect(back(num(c), file.x.state === 'open' ? 'contain-first' : 'gone'), 303);
    const review = str(await c.req.parseBody(), 'review', 12_000);
    const block = closeBlock(file.x, c.var.deps.now());
    if (block) return filePage(c, { form: 'close', values: { review }, errors: [{ field: 'review', message: block }] });
    const v = checkReview(review, file.x.severity);
    if (!v.ok) return filePage(c, { form: 'close', values: { review }, errors: v.errors });
    const ok = await closeIncident(c.var.deps, c.var.staff!.memberId, num(c), v.value);
    return c.redirect(back(num(c), ok ? 'closed' : 'gone'), 303);
  });

  return r;
}
