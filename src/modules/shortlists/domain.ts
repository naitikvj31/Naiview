/** Shortlists (screen B15): pure rules. */
import { charCount, tidyText } from '../../platform/text';

export const SHORTLIST = { max: 10, noteMax: 200, writesPerHour: 120 };

export const MSG = {
  full: `Your shortlist has ${SHORTLIST.max} products, the most it holds. Remove one first.`,
  note: `Keep the note to ${SHORTLIST.noteMax} characters.`,
  busy: 'Too many changes in an hour. Try again later.',
};

export function checkNote(input: string): { ok: true; note: string } | { ok: false; message: string } {
  const note = tidyText(input).replace(/\n+/g, ' ');
  return charCount(note) > SHORTLIST.noteMax ? { ok: false, message: MSG.note } : { ok: true, note };
}
