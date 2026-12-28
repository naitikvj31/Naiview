/** The Worker's cron jobs on a timer, for the Node server, which has no cron triggers. */
import { CRONS, runScheduled } from './app';
import type { Deps } from './platform/deps';
import { safeError } from './platform/safe-error';

type Job = keyof typeof CRONS;
const EVERY_MS: Record<Job, number> = { deliver: 5 * 60_000, housekeeping: 60 * 60_000 };

/**
 * One job runs at a time. Both fall due on the hour, so the second waits its turn; a job still waiting or running when
 * it falls due again is skipped.
 */
export function startCrons(deps: Deps, run: typeof runScheduled = runScheduled): { stop(): Promise<void> } {
  const pending = new Set<Job>();
  let stopped = false;
  let last: Promise<void> = Promise.resolve();

  const start = async (job: Job) => {
    try {
      if (!stopped) await run(deps, CRONS[job]);
    } catch (err) {
      deps.log('error', 'scheduled job failed', { job, error: safeError(err) });
    } finally {
      pending.delete(job);
    }
  };
  const due = (job: Job) => {
    if (pending.has(job)) return;
    pending.add(job);
    last = last.then(() => start(job));
  };
  const timers = (Object.keys(EVERY_MS) as Job[]).map((job) => setInterval(due, EVERY_MS[job], job));

  return {
    /** Starts nothing more, and waits for the job that is running: the database closes next. */
    async stop() {
      stopped = true;
      for (const t of timers) clearInterval(t);
      await last;
    },
  };
}
