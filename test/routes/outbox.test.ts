/** Outbox delivery: a failed handler is retried without running the ones before it again, so their emails go once. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { outbox } from '../../src/platform/db/tables';
import { EventBus } from '../../src/platform/events';
import { emit } from '../../src/platform/store';
import { makeEnv, type TestEnv } from '../helpers';

let env: TestEnv;
beforeAll(async () => {
  env = await makeEnv();
});
afterAll(() => env.close());

describe('retrying an event', () => {
  it('starts at the handler that failed', async () => {
    const runs: string[] = [];
    let failed = false;
    const bus = new EventBus()
      .on('test.retry', async () => void runs.push('first'))
      .on('test.retry', async () => {
        runs.push('second');
        if (!failed) {
          failed = true;
          throw new Error('mail server down');
        }
      })
      .on('test.retry', async () => void runs.push('third'));
    await emit(env.deps.db, 'test.retry', {}, env.deps.now());

    expect(await bus.drain(env.deps)).toBe(0);
    const [row] = await env.deps.db.select().from(outbox).where(eq(outbox.topic, 'test.retry'));
    expect(row).toMatchObject({ attempts: 1, handled: 1, lastError: 'mail server down', sentAt: null });

    expect(await bus.drain(env.deps)).toBe(1);
    expect(runs).toEqual(['first', 'second', 'second', 'third']);
    const [sent] = await env.deps.db.select().from(outbox).where(eq(outbox.id, row!.id));
    expect(sent!.sentAt).not.toBeNull();
  });
});
