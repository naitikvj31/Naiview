/** Account recovery (J09): the rules and the words. No database here. */

export const RECOVERY = {
  /** The safety wait. Support can't shorten it. */
  waitHours: 72,
  /** Wrong answers before a person takes over. */
  wrongMax: 2,
  /** The asking browser has this long to answer the question. */
  askMinutes: 30,
  /** Recoveries one account may start in a day. */
  perDay: 3,
  /** How many products the question offers, besides “None of these”. */
  choices: 4,
  /** A person checks a case within this many working days. */
  personDays: 3,
} as const;

export type Lost = 'email' | 'second_step' | 'taken';
export const LOST: [key: Lost, title: string, hint: string][] = [
  ['second_step', 'My passkey or authenticator app', 'And my backup codes. You still get our email codes.'],
  ['email', 'My email', 'You can’t get our codes any more.'],
  ['taken', 'Someone else is using my account', 'We sign everyone out now and remove the password and passkeys.'],
];

export const NONE = 'none';

export const RECOVERY_MSG = {
  choose: 'Choose what you can’t reach.',
  pick: 'Choose an answer.',
  wrongOnce: `That answer doesn’t match. You have 1 try left, then a person checks your request, which takes up to ${RECOVERY.personDays} working days.`,
  file: 'Attach a GST certificate or a letter signed by a director.',
  limited: 'You’ve started recovery 3 times today. Try again tomorrow.',
  gone: 'This recovery page has ended. Sign in again to start over.',
} as const;

/** The 72-hour wait, from now. */
export const dueFrom = (now: Date): Date => new Date(now.getTime() + RECOVERY.waitHours * 3_600_000);

/** A fair shuffle, from random numbers the caller supplies, so tests can fix them. */
function shuffle<T>(items: T[], rand: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** The question's choices: the right product (if any) and others, shuffled, then “None of these” last. */
export function questionChoices(right: { id: string; label: string } | null, others: { id: string; label: string }[], rand: () => number): { id: string; label: string }[] {
  const pool = shuffle(
    others.filter((o) => o.id !== right?.id),
    rand,
  ).slice(0, right ? RECOVERY.choices - 1 : RECOVERY.choices);
  return [...shuffle(right ? [right, ...pool] : pool, rand), { id: NONE, label: 'None of these' }];
}
