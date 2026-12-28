/** Sign-in history (X07): the person's own sign-ins and confirmations of the last 7 days, on their account page. */
import type { Deps } from '../../platform/deps';
import { auditTrail } from '../../platform/store';
import { SIGN_IN_HISTORY, SIGN_IN_METHODS } from './domain';
import * as repo from './repo';
import { CONFIRM_WHAT, placeOf } from './service';
import { ACT_TEXT } from './two-step-domain';

const DAY = 86_400_000;

interface HistoryLine {
  at: Date;
  device: string;
  /** The country's name, never a city. */
  place: string;
  how: string;
  /** `new_browser`: the first sign-in to this account from that browser. `what`: what a confirmation was for. */
  result: { kind: 'signed_in' | 'new_browser' } | { kind: 'confirmed'; what: string | null };
}

/** `cut`: there were more in the window than the card shows. */
export interface SignInList {
  lines: HistoryLine[];
  cut: boolean;
}

const VIA: Record<string, string> = { app: 'Authenticator app', backup: 'Backup code', passkey: 'Passkey' };
// The confirm page's words, except where they point at something on that page.
const STEP_FOR: Record<string, string> = { ...ACT_TEXT, recent: 'make a business change', passkey: 'remove a passkey' };
const CODE_FOR: Record<string, string> = CONFIRM_WHAT;

/** Newest first. Two queries, side by side: the sessions in the window, and the confirmations. */
export async function signInHistory(deps: Pick<Deps, 'db' | 'now'>, userId: string): Promise<SignInList> {
  const since = new Date(deps.now().getTime() - SIGN_IN_HISTORY.days * DAY);
  const [sessions, confirmations] = await Promise.all([
    repo.sessionsSince(deps.db, userId, since),
    auditTrail(deps.db, `user:${userId}`, ['confirm.passed', 'confirm.second_step'], SIGN_IN_HISTORY.rows + 1, since),
  ]);
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const confirmed = confirmations.reverse().map((r): HistoryLine => {
    const s = byId.get(String(r.detail.session));
    const step = r.action === 'confirm.second_step';
    const what = step ? STEP_FOR[String(r.detail.for).split(':')[0]!] : CODE_FOR[String(r.detail.for)];
    return {
      at: r.at,
      device: s ? (s.userAgent ?? 'A browser') : 'Not known',
      place: placeOf(s?.country),
      how: step ? (VIA[String(r.detail.via)] ?? 'Not known') : 'Email code',
      result: { kind: 'confirmed', what: what ?? null },
    };
  });
  const signIns = sessions
    .filter((s) => s.createdAt >= since)
    .map((s): HistoryLine => ({
      at: s.createdAt,
      device: s.userAgent ?? 'A browser',
      place: placeOf(s.country),
      how: s.signInMethod ? SIGN_IN_METHODS[s.signInMethod] : 'Not known',
      result: { kind: s.newDevice ? 'new_browser' : 'signed_in' },
    }));
  // A confirmation comes after the sign-in it was given in, so at the same moment it goes first.
  const all = [...confirmed, ...signIns].sort((a, b) => b.at.getTime() - a.at.getTime());
  return { lines: all.slice(0, SIGN_IN_HISTORY.rows), cut: all.length > SIGN_IN_HISTORY.rows };
}
