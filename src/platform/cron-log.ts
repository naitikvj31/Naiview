/** What the scheduled jobs did (section 81): written by the run itself, so it works the same on Cloudflare and on Node. */
import { desc, eq, lt, sql } from 'drizzle-orm';
import { uuidv7 } from './crypto';
import type { Db } from './db/client';
import { cronJobs, cronRuns } from './db/tables';
import type { Deps } from './deps';
import { safeError } from './safe-error';

const MIN = 60_000;
const KEEP_DAYS = 7;
const SHOWN = 10;

/** How often each job should run, and how long without a start counts as late: two or three missed runs. */
export const JOBS = {
  deliver: { label: 'Deliver events and email', everyMin: 5, lateAfterMin: 15 },
  housekeeping: { label: 'Housekeeping', everyMin: 60, lateAfterMin: 125 },
} as const;
export type JobName = keyof typeof JOBS;

export interface RunResult {
  note: string;
  /** Something in it failed, though the job went on. */
  problem?: string;
}

/** Runs the job and records it. A record that can't be written never stops the job. */
export async function recordRun(deps: Deps, job: JobName, run: () => Promise<RunResult>): Promise<void> {
  const { db } = deps;
  const startedAt = deps.now();
  const quiet = async (write: () => Promise<unknown>) => {
    try {
      await write();
    } catch (err) {
      deps.log('warn', 'job run not recorded', { job, error: safeError(err) });
    }
  };
  // A run the server killed leaves no result, so the next start marks it.
  const died = sql`${cronJobs.finishedAt} is null or ${cronJobs.finishedAt} < ${cronJobs.startedAt}`;
  await quiet(() =>
    db
      .insert(cronJobs)
      .values({ job, firstAt: startedAt, startedAt })
      .onConflictDoUpdate({
        target: cronJobs.job,
        set: {
          startedAt,
          failedAt: sql`case when ${died} then ${cronJobs.startedAt} else ${cronJobs.failedAt} end`,
          lastError: sql`case when ${died} then 'Started but never finished' else ${cronJobs.lastError} end`,
        },
      }),
  );
  const from = Date.now();
  const finish = async (note: string, problem?: string) => {
    const finishedAt = deps.now();
    const ms = Date.now() - from;
    await db.update(cronJobs).set({ finishedAt, ms, note, ...(problem ? { failedAt: finishedAt, lastError: problem } : { okAt: finishedAt }) }).where(eq(cronJobs.job, job));
    await db.insert(cronRuns).values({ id: uuidv7(startedAt.getTime()), job, startedAt, ms, ok: !problem, note: problem ?? note });
  };
  let result: RunResult;
  try {
    result = await run();
  } catch (err) {
    const problem = safeError(err);
    await quiet(() => finish(problem, problem));
    throw err;
  }
  await quiet(() => finish(result.note, result.problem));
}

type JobRow = typeof cronJobs.$inferSelect;
export type JobState = 'ok' | 'failed' | 'late' | 'never';

export interface JobView {
  job: JobName;
  state: JobState;
  row: JobRow | null;
}

/** A job that has never run is late once the other one has been running longer than it should wait. */
export async function jobStates(db: Db, now: Date): Promise<JobView[]> {
  const rows = new Map((await db.select().from(cronJobs)).map((r) => [r.job, r]));
  const first = Math.min(...[...rows.values()].map((r) => r.firstAt.getTime()));
  return (Object.keys(JOBS) as JobName[]).map((job) => {
    const row = rows.get(job) ?? null;
    const late = now.getTime() - (row?.startedAt.getTime() ?? first) > JOBS[job].lateAfterMin * MIN;
    const failed = row?.failedAt && (!row.okAt || row.failedAt > row.okAt);
    return { job, row, state: late ? 'late' : !row ? 'never' : failed ? 'failed' : 'ok' };
  });
}

export const recentRuns = (db: Db, job: JobName) => db.select().from(cronRuns).where(eq(cronRuns.job, job)).orderBy(desc(cronRuns.startedAt)).limit(SHOWN);

export async function sweepCronRuns(db: Db, now: Date): Promise<number> {
  const gone = await db.delete(cronRuns).where(lt(cronRuns.startedAt, new Date(now.getTime() - KEEP_DAYS * 24 * 60 * MIN))).returning({ one: sql<number>`1` });
  return gone.length;
}
