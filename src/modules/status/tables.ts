import { sql } from 'drizzle-orm';
import { check, index, jsonb, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { Impact, IncidentState, Part } from './domain';

export const status = pgSchema('status');

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/** Problems and planned maintenance on the public status page (Q03). No personal data; deleted 400 days after they end. */
export const incidents = status.table(
  'incidents',
  {
    id: uuid('id').primaryKey(),
    kind: text('kind').notNull().$type<'incident' | 'maintenance'>(),
    title: text('title').notNull(),
    impact: text('impact').$type<Impact>(),
    parts: jsonb('parts').notNull().$type<Part[]>(),
    state: text('state').$type<IncidentState>(),
    startsAt: ts('starts_at').notNull(),
    endsAt: ts('ends_at'),
    doneAt: ts('done_at'),
    review: text('review'),
    createdBy: uuid('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    check('incidents_kind_ck', sql`${t.kind} in ('incident','maintenance')`),
    check('incidents_impact_ck', sql`(${t.kind} = 'incident' and ${t.impact} in ('slow','partial','down')) or (${t.kind} = 'maintenance' and ${t.impact} is null)`),
    check('incidents_state_ck', sql`(${t.kind} = 'incident' and ${t.state} in ('investigating','identified','monitoring','resolved')) or (${t.kind} = 'maintenance' and ${t.state} is null)`),
    index('incidents_starts_idx').on(t.startsAt),
  ],
);

/** What the team said, in order. Shown on the page and in the feed. */
export const incidentUpdates = status.table(
  'incident_updates',
  {
    id: uuid('id').primaryKey(),
    incidentId: uuid('incident_id')
      .notNull()
      .references(() => incidents.id, { onDelete: 'cascade' }),
    state: text('state').notNull(),
    body: text('body').notNull(),
    staffId: uuid('staff_id').notNull(),
    at: ts('at').notNull(),
  },
  (t) => [index('incident_updates_incident_idx').on(t.incidentId, t.at)],
);
