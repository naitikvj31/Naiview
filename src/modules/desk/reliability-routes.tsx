/** Reliability (Q05): admins see queues, scheduled jobs and server errors, and act on events that stopped. */
import { Hono } from 'hono';
import { JOBS, jobStates, type JobName, recentRuns } from '../../platform/cron-log';
import { type FieldError, str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { dropEvent, mustRun, QUEUE, queueState, retryEvent, retryTopic, stoppedCount, stoppedEvents } from '../../platform/queue';
import { errorByRef, errorsToday } from '../../platform/server-errors';
import { audit, hitLimit } from '../../platform/store';
import { charCount, containsContactDetails, plural, tidyText } from '../../platform/text';
import { renderDesk } from '../../views/desk';
import { notFound } from '../../views/errors';
import { requireStaff } from '../staff';
import { RELIABILITY_PATH, reliabilitySignals } from './reliability';
import { type Lookup, ReliabilityPage, TopicPage } from './reliability-views';
import { RELIABILITY, shell } from './shell';

const TOPIC = /^[a-z0-9_.-]{1,60}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const REF = /^(?:NV-)?([A-Za-z0-9-]{8,64})$/i;
const LOOKUPS_AN_HOUR = 60;

const DONE: Record<string, string> = {
  dropped: 'Dropped. The audit log keeps your note.',
  gone: 'Someone already handled that one, or it is being tried now.',
  repeat: 'Not tried: it may send an email again. Say yes to that first.',
};

export function reliabilityRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(RELIABILITY);

  const page = async (c: Ctx, lookup: Lookup = { ref: '' }) => {
    const { db, now } = c.var.deps;
    const at = now();
    const names = Object.keys(JOBS) as JobName[];
    const [queue, errors, jobs, signals, ...runs] = await Promise.all([queueState(db), errorsToday(db, at), jobStates(db, at), reliabilitySignals(c.var.deps), ...names.map((n) => recentRuns(db, n))]);
    return renderDesk(
      c,
      'Reliability',
      <ReliabilityPage queue={queue} errors={errors} jobs={jobs} runs={new Map(names.map((n, i) => [n, runs[i]!]))} signals={signals} lookup={lookup} now={at} csrf={csrfToken(c)} />,
      { shell: await shell(c, RELIABILITY_PATH), status: lookup.error ? 422 : 200 },
    );
  };

  r.get(RELIABILITY_PATH, only, (c) => page(c));

  r.post(`${RELIABILITY_PATH}/lookup`, only, async (c) => {
    const { db } = c.var.deps;
    const now = c.var.deps.now();
    const by = c.var.staff!.memberId;
    const typed = str(await c.req.parseBody(), 'ref', 80).trim();
    const ref = REF.exec(typed)?.[1];
    if (!ref) return page(c, { ref: typed, error: 'Enter the reference from the error page, like NV-7f3k1142abcd.' });
    if (!(await hitLimit(db, `error-lookup:${by}`, LOOKUPS_AN_HOUR, 3600, now)).ok) return page(c, { ref: typed, error: `You can look up ${LOOKUPS_AN_HOUR} references an hour. Try again later.` });
    const found = await errorByRef(db, ref, now);
    await db.transaction((tx) => audit(tx, { actorId: by, actorKind: 'staff', action: 'reliability.looked_up', target: `error:${ref}`, detail: { found: !!found } }, now));
    return page(c, { ref: typed, found });
  });

  const topicPage = async (c: Ctx, o: { drop?: { id: string; note: string }; errors?: FieldError[] } = {}) => {
    const topic = c.req.param('topic') ?? '';
    if (!TOPIC.test(topic)) return notFound(c);
    const { db } = c.var.deps;
    const [events, count] = await Promise.all([stoppedEvents(db, topic), stoppedCount(db, topic)]);
    const done = c.req.query('done') ?? '';
    const tried = Number(c.req.query('n'));
    const said = done === 'tried' && Number.isSafeInteger(tried) && tried >= 0 ? (tried ? `Trying ${plural(tried, 'event')} again. Any that fail come back here.` : 'Nothing to try.') : DONE[done];
    // A topic with nothing stopped has a page only right after someone cleared it.
    if (!count.n && !said) return notFound(c);
    return renderDesk(c, `Stopped: ${topic}`, <TopicPage topic={topic} events={events} count={count} keep={mustRun(topic)} drop={o.drop} errors={o.errors ?? []} now={c.var.deps.now()} csrf={csrfToken(c)} done={said} />, {
      shell: await shell(c, RELIABILITY_PATH),
      status: o.errors?.length ? 422 : 200,
    });
  };
  const back = (c: Ctx, done: string, n?: number) => c.redirect(`${RELIABILITY_PATH}/events/${c.req.param('topic')}?done=${done}${n === undefined ? '' : `&n=${n}`}`, 303);

  r.get(`${RELIABILITY_PATH}/events/:topic`, only, (c) => topicPage(c));

  r.post(`${RELIABILITY_PATH}/events/:topic/retry`, only, async (c) => {
    const topic = c.req.param('topic');
    if (!TOPIC.test(topic)) return notFound(c);
    const repeatOk = str(await c.req.parseBody(), 'repeat', 5) === 'yes';
    return back(c, 'tried', await retryTopic(c.var.deps.db, c.var.staff!.memberId, topic, repeatOk, c.var.deps.now()));
  });

  r.post(`${RELIABILITY_PATH}/events/:topic/:id/retry`, only, async (c) => {
    const { topic, id } = c.req.param();
    if (!TOPIC.test(topic) || !UUID.test(id)) return notFound(c);
    const repeatOk = str(await c.req.parseBody(), 'repeat', 5) === 'yes';
    const out = await retryEvent(c.var.deps.db, c.var.staff!.memberId, topic, id, repeatOk, c.var.deps.now());
    return out === 'done' ? back(c, 'tried', 1) : back(c, out);
  });

  r.post(`${RELIABILITY_PATH}/events/:topic/:id/drop`, only, async (c) => {
    const { topic, id } = c.req.param();
    if (!TOPIC.test(topic) || !UUID.test(id) || mustRun(topic)) return notFound(c);
    const note = tidyText(str(await c.req.parseBody(), 'note', QUEUE.noteMax * 4));
    const length = charCount(note);
    const message =
      length < QUEUE.noteMin || length > QUEUE.noteMax ? `Say why in ${QUEUE.noteMin} to ${QUEUE.noteMax} characters.` : containsContactDetails(note) ? 'Leave out emails, phone numbers and links: the audit log can’t be edited.' : null;
    if (message) return topicPage(c, { drop: { id, note }, errors: [{ field: `note-${id}`, message }] });
    const out = await dropEvent(c.var.deps.db, c.var.staff!.memberId, topic, id, note, c.var.deps.now());
    return back(c, out === 'done' ? 'dropped' : 'gone');
  });

  return r;
}
