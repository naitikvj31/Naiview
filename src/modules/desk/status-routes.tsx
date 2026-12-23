/** Status page posts (Q03): admins and trust leads post problems and maintenance, and every change is audited. */
import { Hono } from 'hono';
import { type FieldError, str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { currentZone } from '../../platform/zone';
import { renderDesk } from '../../views/desk';
import { notFound } from '../../views/errors';
import { requireStaff } from '../staff';
import {
  checkIncident,
  checkMaintenance,
  checkNote,
  checkReview,
  checkUpdate,
  closeMaintenance,
  incidentById,
  type IncidentForm,
  loadStatus,
  type MaintenanceForm,
  planMaintenance,
  postIncident,
  postUpdate,
  STATUS,
  STATUS_PATH,
  type UpdateForm,
  writeReview,
} from '../status';
import { shell, STATUS_POSTERS } from './shell';
import { IncidentPage, IncidentsPage, NewIncidentPage } from './status-views';

const DONE: Record<string, string> = {
  posted: 'Posted. It’s on the public status page now.',
  planned: 'Planned. It’s on the public status page now.',
  updated: 'Update posted.',
  fixed: 'Marked fixed. Write the review within 5 working days.',
  review: 'Review saved. It shows under Past incidents.',
  cancelled: 'Cancelled. It’s off the public page.',
  ended: 'Marked done.',
  gone: 'Someone already changed that one.',
};

const parts = (body: Record<string, unknown>): string[] =>
  ([] as unknown[]).concat(body.parts ?? []).filter((x): x is string => typeof x === 'string').slice(0, 10);

export function statusDeskRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(STATUS_POSTERS);

  r.get('/incidents', only, async (c) => {
    const data = await loadStatus(c.var.deps);
    return renderDesk(c, 'Status page', <IncidentsPage data={data} now={c.var.deps.now()} publicUrl={`${c.var.deps.config.siteUrl}${STATUS_PATH}`} done={DONE[c.req.query('done') ?? '']} />, {
      shell: await shell(c, '/incidents'),
    });
  });

  const kindOf = (c: Ctx) => (c.req.query('kind') === 'maintenance' ? 'maintenance' : 'incident');
  const newPage = async (c: Ctx, form: IncidentForm | MaintenanceForm, errors: FieldError[] = []) =>
    renderDesk(c, kindOf(c) === 'incident' ? 'Post a problem' : 'Plan maintenance', <NewIncidentPage kind={kindOf(c)} form={form} errors={errors} csrf={csrfToken(c)} />, {
      shell: await shell(c, '/incidents'),
      status: errors.length ? 422 : 200,
    });

  r.get('/incidents/new', only, (c) =>
    newPage(c, kindOf(c) === 'incident' ? { title: '', parts: [], impact: '', started: '', body: '' } : { title: '', parts: [], starts: '', ends: '', body: '' }),
  );

  r.post('/incidents/new', only, async (c) => {
    const deps = c.var.deps;
    const body = await c.req.parseBody({ all: true });
    const common = { title: str(body, 'title', STATUS.titleMax * 4), parts: parts(body), body: str(body, 'body', STATUS.bodyMax * 4) };
    const staffId = c.var.staff!.memberId;
    if (kindOf(c) === 'incident') {
      const form: IncidentForm = { ...common, impact: str(body, 'impact', 20), started: str(body, 'started', 40) };
      const checked = checkIncident(form, deps.now(), currentZone());
      if (!checked.ok) return newPage(c, form, checked.errors);
      const id = await postIncident(deps, staffId, checked.value);
      return c.redirect(`/incidents/${id}?done=posted`, 303);
    }
    const form: MaintenanceForm = { ...common, starts: str(body, 'starts', 40), ends: str(body, 'ends', 40) };
    const checked = checkMaintenance(form, deps.now(), currentZone());
    if (!checked.ok) return newPage(c, form, checked.errors);
    const id = await planMaintenance(deps, staffId, checked.value);
    return c.redirect(`/incidents/${id}?done=planned`, 303);
  });

  const page = async (c: Ctx, o: { update?: UpdateForm; review?: string; close?: string; errors?: FieldError[] } = {}) => {
    const found = await incidentById(c.var.deps, c.req.param('id') ?? '');
    if (!found) return notFound(c);
    return renderDesk(
      c,
      found.item.title,
      <IncidentPage item={found.item} updates={found.updates} now={c.var.deps.now()} csrf={csrfToken(c)} {...o} errors={o.errors ?? []} done={DONE[c.req.query('done') ?? '']} />,
      { shell: await shell(c, '/incidents'), status: o.errors?.length ? 422 : 200 },
    );
  };

  r.get('/incidents/:id', only, (c) => page(c));

  r.post('/incidents/:id/update', only, async (c) => {
    const body = await c.req.parseBody();
    const form: UpdateForm = { state: str(body, 'state', 20), impact: str(body, 'impact', 20), body: str(body, 'body', STATUS.bodyMax * 4) };
    const checked = checkUpdate(form);
    if (!checked.ok) return page(c, { update: form, errors: checked.errors });
    const id = c.req.param('id');
    const ok = await postUpdate(c.var.deps, c.var.staff!.memberId, id, checked.value);
    return c.redirect(`/incidents/${id}?done=${!ok ? 'gone' : checked.value.state === 'resolved' ? 'fixed' : 'updated'}`, 303);
  });

  r.post('/incidents/:id/review', only, async (c) => {
    const review = str(await c.req.parseBody(), 'review', STATUS.reviewMax * 4);
    const checked = checkReview(review);
    if (!checked.ok) return page(c, { review, errors: checked.errors });
    const id = c.req.param('id');
    const ok = await writeReview(c.var.deps, c.var.staff!.memberId, id, checked.value);
    return c.redirect(`/incidents/${id}?done=${ok ? 'review' : 'gone'}`, 303);
  });

  r.post('/incidents/:id/close', only, async (c) => {
    const deps = c.var.deps;
    const id = c.req.param('id');
    const found = await incidentById(deps, id);
    if (!found || found.item.kind !== 'maintenance') return notFound(c);
    const last = str(await c.req.parseBody(), 'body', STATUS.bodyMax * 4);
    if (found.item.startsAt <= deps.now()) {
      const checked = checkNote(last);
      if (!checked.ok) return page(c, { close: last, errors: checked.errors });
      const out = await closeMaintenance(deps, c.var.staff!.memberId, id, checked.value);
      return c.redirect(`/incidents/${id}?done=${out === 'done' ? 'ended' : 'gone'}`, 303);
    }
    const out = await closeMaintenance(deps, c.var.staff!.memberId, id, '');
    return c.redirect(`/incidents?done=${out === 'cancelled' ? 'cancelled' : 'gone'}`, 303);
  });

  return r;
}
