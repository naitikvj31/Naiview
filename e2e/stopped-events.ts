/** Run before the server starts: events that stopped and one server error, which no visitor can cause on purpose. */
import { uuidv7 } from '../src/platform/crypto';
import { errorHours, errorRefs, outbox } from '../src/platform/db/tables';
import { openDatabase } from '../src/platform/db/node';

const handle = await openDatabase(undefined, process.env.PGLITE_DIR!);
const now = new Date();
// Their review is not there, so trying again works and does nothing.
const event = (mailSent: number) => ({ id: uuidv7(), topic: 'review.moved', payload: { reviewId: uuidv7(), fromListingId: uuidv7(), listingId: uuidv7() }, createdAt: now, attempts: 8, mailSent, lastError: 'SES refused C17: 400 MessageRejected' });
await handle.db.insert(outbox).values([event(0), event(0), event(1)]);
const error = { site: 'site', route: 'GET /products/:slug/reviews' };
await handle.db.insert(errorRefs).values({ ...error, ref: 'e2e7f3k1142a', error: 'Database error 57014', at: now });
await handle.db.insert(errorHours).values({ ...error, hour: new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000), count: 3, lastError: 'Database error 57014', firstAt: now, lastAt: now });
await handle.close();
