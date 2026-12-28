/**
 * "Order delivered" from a business's own system. The key in the header is the only thing that lets a call in, so a
 * wrong one gets the same answer whatever is wrong with it.
 */
import { and, count, eq, isNotNull } from 'drizzle-orm';
import { uuidv7 } from '../../platform/crypto';
import type { Deps } from '../../platform/deps';
import { audit, hitLimit, limitReached } from '../../platform/store';
import { isListed, listingById } from '../catalog';
import { emailKey } from '../identity';
import { checkEmail, cleanFirstName } from '../invites';
import { provedDomain } from '../vendors';
import { findKey } from './connect';
import { AUTO, readOrder, unmetCheck } from './domain';
import { enabledFor, startRun } from './runs';
import { orderKeys, orders } from './tables';

export type OrderAnswer =
  | { status: 202 }
  | { status: 401 }
  | { status: 422 | 409; field?: string; message: string }
  | { status: 429; retryAfterSec: number; message: string };

const DAY_SEC = 86_400;

export async function takeOrder(deps: Deps, o: { authorization: string; network: string; body: () => Promise<string> }): Promise<OrderAnswer> {
  const { db } = deps;
  const now = deps.now();
  const key = await findKey(deps, /^Bearer (\S+)$/i.exec(o.authorization)?.[1] ?? '');
  const listing = key ? await listingById(db, key.listingId) : undefined;
  if (!key || !listing || listing.vendorId !== key.vendorId || listing.state !== 'claimed') {
    // Counted only for wrong keys: a business behind a shared address is never blocked by someone else's guesses.
    const miss = `order-key-miss:${o.network}`;
    if (await limitReached(db, miss, AUTO.wrongKeysPer15Min, 900, now)) return { status: 429, retryAfterSec: 900, message: 'Too many wrong keys from your network. Try again in 15 minutes.' };
    await hitLimit(db, miss, AUTO.wrongKeysPer15Min, 900, now);
    return { status: 401 };
  }
  const minute = await hitLimit(db, `orders-minute:${key.listingId}`, AUTO.ordersPerMinute, 60, now);
  if (!minute.ok) return { status: 429, retryAfterSec: minute.retryAfterSec, message: `Send ${AUTO.ordersPerMinute} orders a minute at most.` };
  const day = await hitLimit(db, `orders-day:${key.listingId}`, AUTO.ordersPerDay, DAY_SEC, now);
  if (!day.ok) return { status: 429, retryAfterSec: day.retryAfterSec, message: `Send ${AUTO.ordersPerDay} orders a day at most.` };

  let raw: unknown;
  try {
    raw = JSON.parse(await o.body());
  } catch {
    return { status: 422, field: 'body', message: 'Send one JSON object.' };
  }
  const read = readOrder(raw);
  if (!read.ok) return { status: 422, field: read.field, message: read.message };
  const { ref, facts } = read.value;
  const name = cleanFirstName(read.value.firstName);
  if (!name.ok) return { status: 422, field: 'customer.first_name', message: name.message };
  const email = checkEmail(read.value.email, { own: await provedDomain(deps, key.vendorId), staff: deps.config.staffDomain });
  if (!email.ok) return { status: 422, field: 'customer.email', message: email.message };
  if (!isListed(listing)) return { status: 409, message: 'This product’s page isn’t public, so nobody can be asked about it.' };

  const waiting = await enabledFor(db, listing.id, 'order');
  // With nothing to use them, a customer's details have no reason to be here.
  if (!waiting.length) return { status: 409, message: 'No automation is on for delivered orders, so nothing was kept. Turn one on, then send it again.' };
  const [pending] = await db.select({ n: count() }).from(orders).where(and(eq(orders.listingId, listing.id), isNotNull(orders.customerEnc)));
  if ((pending?.n ?? 0) >= AUTO.ordersWaiting) return { status: 429, retryAfterSec: 3600, message: `${AUTO.ordersWaiting} orders are waiting already. Try again later.` };

  const refHash = await deps.keys.hash('order-ref', `${listing.id}:${ref}`);
  const emailHash = await emailKey(deps, email.value);
  // Only an invite needs to know who the customer is.
  const needed = waiting.some((a) => a.actions.some((x) => x.kind === 'invite') && !unmetCheck(a.checks, facts));
  const customerEnc = needed ? await deps.keys.encrypt(JSON.stringify({ firstName: name.value, email: email.value })) : null;
  const refEnc = await deps.keys.encrypt(ref);
  await db.transaction(async (tx) => {
    const id = uuidv7(now.getTime());
    const [row] = await tx
      .insert(orders)
      .values({ id, listingId: listing.id, vendorId: key.vendorId, refHash, refEnc, emailHash: needed ? emailHash : null, customerEnc, facts, receivedAt: now, wipedAt: needed ? null : now })
      .onConflictDoNothing({ target: [orders.listingId, orders.refHash] })
      .returning({ id: orders.id });
    // A system that sends an order twice, or tries again after a lost answer, starts nothing new.
    if (!row) return;
    let started = 0;
    for (const a of waiting) if (a.vendorId === key.vendorId && (await startRun(tx, a, { key: `order:${id}`, subject: {}, order: { id, facts } }, now))) started++;
    await tx.update(orderKeys).set({ usedAt: now }).where(eq(orderKeys.listingId, listing.id));
    await audit(tx, { actorId: null, actorKind: 'system', action: 'automation.order_received', target: `listing:${listing.id}`, detail: { orderId: id, automations: started } }, now);
  });
  return { status: 202 };
}
