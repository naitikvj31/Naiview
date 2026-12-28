/** What needs an admin on the Reliability page (Q05), for its alerts, the menu's count, My work and the desk's home. */
import { JOBS, jobStates } from '../../platform/cron-log';
import type { Deps } from '../../platform/deps';
import { queuePulse } from '../../platform/queue';
import { errorsLately } from '../../platform/server-errors';
import { num, plural } from '../../platform/text';

const MIN = 60_000;

export const RELIABILITY_PATH = '/reliability';

/** An event waits minutes at most: delivery runs after each change and every 5 minutes. */
const WAIT_MIN = 15;
/** This many server errors in an hour or two is more than one person's bad luck. */
const ERRORS = 10;

export interface Signal {
  title: string;
  why: string;
  since: Date;
  href: string;
  action: string;
}

export async function reliabilitySignals(deps: Pick<Deps, 'db' | 'now'>): Promise<Signal[]> {
  const now = deps.now();
  const [queue, jobs, errors] = await Promise.all([queuePulse(deps.db), jobStates(deps.db, now), errorsLately(deps.db, now)]);
  const out: Signal[] = [];
  if (queue.stopped) {
    out.push({
      title: queue.stopped >= 100 ? '100 or more events stopped' : `${plural(queue.stopped, 'event')} stopped`,
      why: 'Each failed 8 times and waits for you to try it again or drop it.',
      since: queue.stoppedSince ?? now,
      href: `${RELIABILITY_PATH}#queues`,
      action: 'See stopped events',
    });
  }
  if (queue.oldest && now.getTime() - queue.oldest.getTime() > WAIT_MIN * MIN) {
    out.push({ title: 'Events are waiting too long', why: `The oldest has waited over ${WAIT_MIN} minutes. Emails may be late.`, since: queue.oldest, href: `${RELIABILITY_PATH}#queues`, action: 'See the queue' });
  }
  for (const j of jobs) {
    const name = JOBS[j.job].label;
    if (j.state === 'late') {
      out.push({ title: `Scheduled job late: ${name}`, why: `It should run every ${JOBS[j.job].everyMin} minutes.`, since: j.row?.startedAt ?? now, href: `${RELIABILITY_PATH}#jobs`, action: 'See the late job' });
    } else if (j.state === 'failed') {
      out.push({ title: `Scheduled job failed: ${name}`, why: `${j.row?.lastError ?? 'No reason recorded'}.`, since: j.row?.failedAt ?? now, href: `${RELIABILITY_PATH}#jobs`, action: 'See the failed job' });
    }
  }
  if (errors.n >= ERRORS) {
    out.push({ title: `${num(errors.n)} server errors in the last 2 hours`, why: 'People saw “Something went wrong on our side”.', since: errors.since, href: `${RELIABILITY_PATH}#errors`, action: 'See the errors' });
  }
  return out;
}
