/** The Node server's own timers: the same jobs the Worker's cron triggers run, one at a time, with a clean stop. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CRONS } from '../../src/app';
import { startCrons } from '../../src/crons';
import { announcements } from '../../src/modules/notices/tables';
import { uuidv7 } from '../../src/platform/crypto';
import { makeEnv, type TestEnv } from '../helpers';

const MIN = 60_000;
let env: TestEnv;
beforeAll(async () => {
  env = await makeEnv();
});
afterAll(() => env.close());
beforeEach(() => void vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] }));
afterEach(() => void vi.useRealTimers());

/** Jobs that end only when told to. */
function slowJobs() {
  const started: string[] = [];
  const ends: (() => void)[] = [];
  const run = (_: unknown, cron: string) => {
    started.push(cron);
    return new Promise<void>((resolve) => void ends.push(resolve));
  };
  const finish = async () => {
    ends.shift()!();
    await vi.advanceTimersByTimeAsync(0);
  };
  return { started, run, finish };
}

describe('scheduled jobs on the Node server', () => {
  it('sends an approved policy notice within 5 minutes', async () => {
    await env.deps.db.insert(announcements).values({
      id: uuidv7(), ref: 'PN-NODE01', kind: 'terms', changes: ['Backups are kept for 14 days, down from 30.'], effectiveOn: '2027-02-01', status: 'approved',
      createdBy: uuidv7(), createdAt: env.clock.now, decidedBy: uuidv7(), decidedAt: env.clock.now,
    });
    const crons = startCrons(env.deps);
    await vi.advanceTimersByTimeAsync(5 * MIN);
    await crons.stop();
    expect(env.mailer.sent.filter((m) => m.kind === 'B16').length).toBeGreaterThan(0);
  });

  it('runs one job at a time, and still runs housekeeping when both fall due on the hour', async () => {
    const { started, run, finish } = slowJobs();
    const crons = startCrons(env.deps, run);
    await vi.advanceTimersByTimeAsync(60 * MIN);
    // The first delivery never ended, so the eleven due since are skipped.
    expect(started).toEqual([CRONS.deliver]);
    await finish();
    expect(started).toEqual([CRONS.deliver, CRONS.housekeeping]);
    await vi.advanceTimersByTimeAsync(5 * MIN);
    expect(started).toHaveLength(2);
    await finish();
    expect(started).toEqual([CRONS.deliver, CRONS.housekeeping, CRONS.deliver]);
    await finish();
    await crons.stop();
  });

  it('waits for the running job when it stops, and starts nothing after', async () => {
    const { started, run, finish } = slowJobs();
    const crons = startCrons(env.deps, run);
    await vi.advanceTimersByTimeAsync(60 * MIN);
    let stopped = false;
    const stopping = crons.stop().then(() => void (stopped = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(stopped).toBe(false);
    await finish();
    await stopping;
    await vi.advanceTimersByTimeAsync(60 * MIN);
    expect(started).toEqual([CRONS.deliver]);
  });

  it('logs a job that fails and runs it again next time', async () => {
    env.logs.length = 0;
    const run = vi.fn().mockRejectedValueOnce(new Error('database away')).mockResolvedValue(undefined);
    const crons = startCrons(env.deps, run);
    await vi.advanceTimersByTimeAsync(10 * MIN);
    await crons.stop();
    expect(run).toHaveBeenCalledTimes(2);
    expect(env.logs).toEqual([{ level: 'error', msg: 'scheduled job failed', fields: { job: 'deliver', error: 'Error: database away' } }]);
  });
});
