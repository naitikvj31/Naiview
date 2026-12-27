import { primaryKey, pgSchema, timestamp, uuid } from 'drizzle-orm/pg-core';

export const promisesSchema = pgSchema('promises');
const ts = (name: string) => timestamp(name, { withTimezone: true });

/**
 * A promise first counted as kept, so its owners and admins heard (G08). It stays if the badge lapses later: a promise
 * that dips and comes back isn't announced twice.
 */
export const keptBadges = promisesSchema.table(
  'kept_badges',
  {
    listingId: uuid('listing_id').notNull(),
    needId: uuid('need_id').notNull(),
    toldAt: ts('told_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.listingId, t.needId] })],
);
