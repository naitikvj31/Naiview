/** The public API's limits, scopes and errors, and how a page of results is continued. No database here. */
import type { FieldError } from '../../platform/forms';
import { SCOPES, type Scope } from './tables';

export const API = {
  /** Requests a minute for one key. The one place it is set, so it can follow the plan. */
  perMinute: 60,
  keysPerBusiness: 5,
  /** A replaced key keeps working this long. */
  overlapHours: 24,
  /** A repeated POST gets its first answer back for this long. */
  replayHours: 24,
  /** A request still being worked on after this long was cut off, and may be finished by a new one. */
  stuckSec: 60,
  /** Wrong keys from one network in a minute, and how long wrong keys from it are then turned away. */
  badKeysPerMinute: 20,
  slowdownSec: 15 * 60,
  bodyBytes: 16 * 1024,
  pageDefault: 20,
  pageMax: 50,
  /** Invites tried a day by one business. The plan's monthly number is far lower; this stops lists being tested. */
  inviteTriesPerDay: 200,
  nameMax: 40,
  /** "Last used" moves at most this often, so reading doesn't write each time. */
  usedEveryMin: 5,
} as const;

export const KEY_SHAPE = /^nvsk_[A-Za-z0-9_-]{43}$/;

export const SCOPE_LABEL: Record<Scope, [name: string, help: string]> = {
  'listings:read': ['Read listings', 'Your products and their ratings.'],
  'reviews:read': ['Read reviews', 'Published reviews and your replies.'],
  'leads:read': ['Read leads', 'Buyers’ names, emails and messages. Only for a system that needs them.'],
  'invites:write': ['Send invites', 'Ask customers for a review, and see how far each invite got.'],
  'conversions:write': ['Report conversions', 'Tell us what a visit led to.'],
};

export interface KeyForm {
  name: string;
  scopes: string[];
}

export function checkKeyForm(f: KeyForm): { ok: true; name: string; scopes: Scope[] } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const name = f.name.replace(/\s+/g, ' ').trim();
  if (!name) errors.push({ field: 'name', message: 'Name the system that will use this key, like “CRM”.' });
  else if ([...name].length > API.nameMax) errors.push({ field: 'name', message: `Keep the name to ${API.nameMax} characters.` });
  else if (/nvsk_/i.test(name)) errors.push({ field: 'name', message: 'Never put a key in its name.' });
  const scopes = SCOPES.filter((s) => f.scopes.includes(s));
  if (!scopes.length) errors.push({ field: 'scopes', message: 'Choose at least one thing this key may do.' });
  return errors.length ? { ok: false, errors } : { ok: true, name, scopes };
}

// ---- Errors -------------------------------------------------------------------------------------------------

export type Retry = 'no' | 'wait' | 'yes';

/** Every error the API gives. A code never changes its meaning; the words may. */
export const PROBLEMS = {
  invalid_json: { status: 400, title: 'The body isn’t valid JSON', fix: 'Send one JSON object.', retry: 'no' },
  idempotency_key_required: { status: 400, title: 'The Idempotency-Key header is missing', fix: 'Send a new random value, such as a UUID, with every POST. Use 8 to 200 letters, numbers, dashes or underscores.', retry: 'no' },
  missing_key: { status: 401, title: 'There’s no API key', fix: 'Send your key in the Authorization header, after the word Bearer.', retry: 'no' },
  invalid_key: { status: 401, title: 'The API key doesn’t work', fix: 'It may be mistyped, replaced or stopped. Check it on your API keys page.', retry: 'no' },
  missing_scope: { status: 403, title: 'This key isn’t allowed to do this', fix: 'Make a key with the scope named in detail.', retry: 'no' },
  invites_paused: { status: 403, title: 'Your invites are paused', fix: 'The detail says until when. Your invites page says why.', retry: 'no' },
  collection_closed: { status: 403, title: 'Review collection is closed', fix: 'The detail says until when. Reading still works.', retry: 'no' },
  plan_limit_reached: { status: 403, title: 'This month’s invites are used', fix: 'The detail says when more come.', retry: 'no' },
  not_found: { status: 404, title: 'There’s nothing here', fix: 'Check the address and the id. Other businesses’ data gives this answer too.', retry: 'no' },
  method_not_allowed: { status: 405, title: 'This address doesn’t take that method', fix: 'The Allow header lists the ones it takes.', retry: 'no' },
  request_in_progress: { status: 409, title: 'The same request is still running', fix: 'Wait the seconds in Retry-After, then send it again with the same Idempotency-Key.', retry: 'wait' },
  invite_already_open: { status: 409, title: 'This customer already has an open invite', fix: 'Nothing to do. We remind them if your message has a reminder.', retry: 'no' },
  asked_recently: { status: 409, title: 'This customer was asked too recently', fix: 'We ask one person about one product once in 90 days, and send them 2 invites in 30 days at most, from all businesses together.', retry: 'no' },
  opted_out: { status: 409, title: 'This customer doesn’t want invites', fix: 'Don’t ask them again.', retry: 'no' },
  click_expired: { status: 410, title: 'The click ID is too old', fix: 'Click IDs work for 30 days. Report conversions as they happen.', retry: 'no' },
  body_too_large: { status: 413, title: 'The body is too big', fix: `Send ${API.bodyBytes / 1024} KB at most.`, retry: 'no' },
  unsupported_media_type: { status: 415, title: 'The body isn’t marked as JSON', fix: 'Send Content-Type: application/json.', retry: 'no' },
  invalid_fields: { status: 422, title: 'Some fields need fixing', fix: 'Fix every field in errors, then send it again.', retry: 'no' },
  personal_data_not_allowed: { status: 422, title: 'Personal data isn’t allowed here', fix: 'Leave out names, emails and phone numbers. The click ID is all we need.', retry: 'no' },
  idempotency_key_reused: { status: 422, title: 'This Idempotency-Key was used for a different request', fix: 'Use a new one for each new request.', retry: 'no' },
  rate_limited: { status: 429, title: 'Too many requests', fix: 'Wait the seconds in Retry-After.', retry: 'wait' },
  too_many_bad_keys: { status: 429, title: 'Too many wrong keys from your network', fix: 'Wait the seconds in Retry-After. Keys that work aren’t slowed down.', retry: 'wait' },
  server_error: { status: 500, title: 'Something went wrong on our side', fix: 'Try again after 1, 2, 4, 8 and 16 seconds, with the same Idempotency-Key. If it stays, send support the request_id.', retry: 'yes' },
} as const satisfies Record<string, { status: number; title: string; fix: string; retry: Retry }>;
export type ProblemCode = keyof typeof PROBLEMS;

export interface ProblemMore {
  detail?: string;
  errors?: FieldError[];
  retryAfterSec?: number;
}

/** Stops a request with one of the errors above. */
export class Refusal extends Error {
  constructor(
    readonly code: ProblemCode,
    readonly more: ProblemMore = {},
  ) {
    super(code);
  }
}

export const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,200}$/;

// ---- Pages of results ---------------------------------------------------------------------------------------

export interface Cursor {
  at: Date;
  id: string;
}

/** Where a page ended: a time and a public id, both already in the page itself. */
export const writeCursor = (c: Cursor): string => btoa(`${c.at.getTime()}.${c.id}`).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export function readCursor(s: string): Cursor | null {
  let text: string;
  try {
    text = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  } catch {
    return null;
  }
  const m = /^(\d{12,14})\.([0-9a-z]{4,20})$/.exec(text);
  return m ? { at: new Date(Number(m[1])), id: m[2]! } : null;
}
