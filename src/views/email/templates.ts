/**
 * Every NaiView email, by its inventory id (blueprint section 91), one file per group in groups/.
 *
 * Each template carries fictional sample values. The canvas designs (scripts/email-designs.ts) and the tests render
 * the samples, so what the canvas shows is exactly what the code sends.
 *
 * How the words are written: what happened, what the reader can do, by when. Each line earns its place: short
 * sentences, plain words, real numbers and dates. Nothing in the body repeats the subject. No bold for emphasis, no
 * "Note:" labels, no filler such as "thank you for your patience". Money is in US dollars. C06, C07 and REASON_TEXT
 * (groups/c-reviews.ts) carry the rejection text of blueprint section 26: change the two together.
 */
import { emailsA } from './groups/a-sign-in';
import { emailsB } from './groups/b-account';
import { emailsC } from './groups/c-reviews';
import { emailsD } from './groups/d-reports';
import { emailsE } from './groups/e-invites';
import { emailsF } from './groups/f-business';
import { emailsG } from './groups/g-reputation';
import { emailsH } from './groups/h-leads';
import { emailsI } from './groups/i-billing';
import { emailsJ } from './groups/j-support';
import { emailsK } from './groups/k-team';
import { emailsL } from './groups/l-legal';
import { emailsM } from './groups/m-news';

export { GROUPS } from './kit';
export { BAN_REASON_TEXT } from './groups/b-account';
export { ORDER_REASON_TEXT, REVIEW_REASON_TEXT } from './groups/c-reviews';

/** All designed emails, in inventory order. Keys are what code uses: EMAILS.A01.build(...). */
export const EMAILS = {
  ...emailsA,
  ...emailsB,
  ...emailsC,
  ...emailsD,
  ...emailsE,
  ...emailsF,
  ...emailsG,
  ...emailsH,
  ...emailsI,
  ...emailsJ,
  ...emailsK,
  ...emailsL,
  ...emailsM,
};

export type EmailKey = keyof typeof EMAILS;
