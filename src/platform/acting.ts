import { AsyncLocalStorage } from 'node:async_hooks';
import type { Db } from './db/client';

/**
 * Someone working in an account that isn't theirs: an agency person in a client's. While a request runs for them, every
 * audit entry they cause says so and checks their access again, so no service has to remember to.
 */
export interface Acting {
  userId: string;
  /** Goes into each audit entry's detail. */
  detail: Record<string, string>;
  /** Reads the access again under a lock, inside the transaction that writes. False stops the write. */
  stillAllowed: (tx: Db) => Promise<boolean>;
  /** Whether this address is open to them, so a page never links to one they would be refused. */
  mayOpen: (path: string) => boolean;
  logged: boolean;
}

const current = new AsyncLocalStorage<Acting>();

export const actAs = <T>(a: Acting, fn: () => T): T => current.run(a, fn);
export const actingNow = (): Acting | undefined => current.getStore();

/** For links on pages an agency can open: true for the business's own people. */
export const mayOpen = (path: string): boolean => current.getStore()?.mayOpen(path) ?? true;
