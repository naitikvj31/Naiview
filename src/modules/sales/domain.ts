/** Rules of NaiView's own sales desk (section 33, N01 to N03): stages, contacts, proposals and who approves a discount. Pure. */
import type { FieldError } from '../../platform/forms';
import type { StaffRole } from '../../platform/roles';
import { charCount, containsEmail, containsPhone, FIRST_NAME, normalizeDomain, normalizeEmail, parseCsv, tidyText } from '../../platform/text';
import { PLANS, YEAR_MONTHS } from '../billing';

export const DAY_MS = 86_400_000;

/** What sales can offer: billing's paid plans and prices, so a proposal and the checkout never disagree. `products` null: no limit. */
export const SALES_PLANS = {
  starter: { name: PLANS.starter.name, monthCents: PLANS.starter.monthCents, products: 3 },
  growth: { name: PLANS.growth.name, monthCents: PLANS.growth.monthCents, products: 15 },
  scale: { name: PLANS.scale.name, monthCents: PLANS.scale.monthCents, products: null },
} as const satisfies Record<string, { name: string; monthCents: number; products: number | null }>;
export type SalesPlan = keyof typeof SALES_PLANS;

export const CYCLES = [['monthly', 'Monthly'], ['yearly', `Yearly, the price of ${YEAR_MONTHS} months`]] as const;
export type Cycle = (typeof CYCLES)[number][0];

export const NEVER_BUYS = 'What this plan never buys: ratings, review removals, badges or faster moderation.';
export const SAME_FOR_ALL = 'These are the same for every business, paying or not.';

/**
 * Deletion rules. Buying software for a business can take half a year, so a contact stays 180 days after the lead last
 * moved, and 90 days once it is won or lost, for the handover or a last question. Someone who never agreed to hear from
 * us stays 30 days, the time to ask them once. The lead itself, with its notes and proposals, goes after two quiet years.
 */
export const KEEP = { noConsentDays: 30, quietDays: 180, closedDays: 90, leadDays: 730 } as const;

export const SALES = {
  proposalDays: 14,
  page: 50,
  noteMax: 2000,
  importMax: 100,
  contactsMax: 20,
  /** Changes one person makes in an hour, and full addresses they open. Far above real use; each caps a stolen session. */
  changesPerHour: 200,
  showsPerHour: 40,
  answersPerHour: 20,
  targetMaxUsd: 10_000_000,
  valueMaxUsd: 100_000,
} as const;

export const STAGES = [
  ['new', 'New'],
  ['contacted', 'Contacted'],
  ['demo_booked', 'Demo booked'],
  ['proposal_sent', 'Proposal sent'],
  ['won', 'Won'],
  ['lost', 'Lost'],
] as const;
export type Stage = (typeof STAGES)[number][0];
export const STAGE_NAME = Object.fromEntries(STAGES) as Record<Stage, string>;
export const isStage = (v: string): v is Stage => STAGES.some(([k]) => k === v);
export const isClosed = (s: Stage): boolean => s === 'won' || s === 'lost';

export const LOST_REASONS = [
  ['price', 'The price'],
  ['timing', 'Not the right time'],
  ['free_enough', 'The Free plan is enough'],
  ['missing', 'Something they need isn’t built'],
  ['other_tool', 'They chose another tool'],
  ['no_answer', 'They never answered'],
  ['asked_reviews', 'They wanted a say in their reviews'],
] as const;
export type LostReason = (typeof LOST_REASONS)[number][0];
export const lostLabel = (r: string | null): string => LOST_REASONS.find(([k]) => k === r)?.[1] ?? '';

export const SOURCES = [
  ['wrote', 'They wrote to NaiView'],
  ['event', 'Met at an event'],
  ['introduced', 'Someone introduced us'],
  ['website', 'Their company’s public website'],
] as const;
export type Source = (typeof SOURCES)[number][0];

/** Why we may hold the contact at all. */
export const HOLD_REASONS = [
  ['asked', 'They asked about a NaiView plan'],
  ['buyer', 'They decide on software for this business'],
  ['handover', 'They handle payment or set-up for this business'],
] as const;
export type HoldReason = (typeof HOLD_REASONS)[number][0];

export const CONSENTS = [
  ['wrote', 'Yes, in writing'],
  ['said', 'Yes, on a call or in person'],
] as const;
export type Consent = (typeof CONSENTS)[number][0];

export const labelIn = (list: readonly (readonly [string, string])[], key: string | null): string => list.find(([k]) => k === key)?.[1] ?? '';
const keyIn = <K extends string>(list: readonly (readonly [K, string])[], v: string): K | null => list.find(([k]) => k === v)?.[0] ?? null;

/** Who approves this discount, besides the seller who asks. */
export const approversFor = (discount: number): 'none' | 'manager' | 'manager_admin' => (discount <= 10 ? 'none' : discount <= 20 ? 'manager' : 'manager_admin');

export interface Offer {
  plan: SalesPlan;
  cycle: Cycle;
  products: number;
  discount: number;
}

export function priceOf(o: Pick<Offer, 'plan' | 'cycle' | 'discount'>): { listCents: number; priceCents: number; monthCents: number } {
  const listCents = SALES_PLANS[o.plan].monthCents * (o.cycle === 'yearly' ? YEAR_MONTHS : 1);
  const priceCents = Math.round((listCents * (100 - o.discount)) / 100);
  return { listCents, priceCents, monthCents: o.cycle === 'yearly' ? Math.round(priceCents / 12) : priceCents };
}

export const planLine = (o: Pick<Offer, 'plan' | 'cycle'>): string => `${SALES_PLANS[o.plan].name}, paid ${o.cycle}`;

type Checked<T> = { ok: true; value: T } | { ok: false; errors: FieldError[] };
const result = <T>(errors: FieldError[], value: () => T): Checked<T> => (errors.length ? { ok: false, errors } : { ok: true, value: value() });

const line = (s: string) => tidyText(s).replace(/\s+/g, ' ');
const WHOLE = /^\d{1,9}$/;
const dollars = (s: string): number | null => {
  const v = s.trim().replace(/^\$/, '').replace(/,/g, '');
  return v === '' ? 0 : WHOLE.test(v) ? Number(v) : null;
};

/** A real calendar day, as YYYY-MM-DD. */
const isDay = (s: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

export interface NewLeadForm {
  company: string;
  website: string;
  value: string;
}
export interface NewLead {
  company: string;
  domain: string;
  valueCents: number;
}

function checkValue(value: string, errors: FieldError[]): number {
  const v = dollars(value);
  if (v === null || v > SALES.valueMaxUsd) errors.push({ field: 'value', message: 'Enter whole US dollars, like 600.' });
  return (v ?? 0) * 100;
}

export function checkLead(f: NewLeadForm): Checked<NewLead> {
  const errors: FieldError[] = [];
  const company = line(f.company);
  if (charCount(company) < 2 || charCount(company) > 80) errors.push({ field: 'company', message: 'Enter the company’s name, up to 80 characters.' });
  const domain = normalizeDomain(f.website);
  if (!domain) errors.push({ field: 'website', message: 'Enter the company’s website, like brightdesk.example.' });
  const valueCents = checkValue(f.value, errors);
  return result(errors, () => ({ company, domain: domain!, valueCents }));
}

export interface PlanForm {
  value: string;
  next: string;
  nextOn: string;
}

/** The value and the next step, which always has a day. */
export function checkPlan(f: PlanForm): Checked<{ valueCents: number; next: string | null; nextOn: string | null }> {
  const errors: FieldError[] = [];
  const valueCents = checkValue(f.value, errors);
  const next = line(f.next);
  const on = f.nextOn.trim();
  if (charCount(next) > 120) errors.push({ field: 'next', message: 'Keep the next step under 120 characters.' });
  else if (holdsContact(next)) errors.push({ field: 'next', message: NO_CONTACT });
  if (next && !on) errors.push({ field: 'nextOn', message: 'Choose a day for the next step.' });
  if (on && !isDay(on)) errors.push({ field: 'nextOn', message: 'Enter a real date.' });
  if (on && !next) errors.push({ field: 'next', message: 'Say what happens on that day.' });
  return result(errors, () => ({ valueCents, next: next || null, nextOn: next ? on : null }));
}

const NO_CONTACT = 'Leave out emails and phone numbers. They go under Contacts, where they are encrypted.';
const holdsContact = (s: string) => containsEmail(s) || containsPhone(s);

export function checkNote(raw: string): Checked<string> {
  const body = tidyText(raw);
  const errors: FieldError[] = [];
  if (charCount(body) < 2 || charCount(body) > SALES.noteMax) errors.push({ field: 'note', message: `Write a note of up to ${SALES.noteMax} characters.` });
  else if (holdsContact(body)) errors.push({ field: 'note', message: NO_CONTACT });
  return result(errors, () => body);
}

/** One spelling for each number, so the do-not-contact list knows it however it was typed. */
export function normalizePhone(raw: string): string | null {
  const s = raw.trim().replace(/[\s().-]/g, '');
  return /^\+[1-9]\d{7,14}$/.test(s) ? s : null;
}

export interface ContactForm {
  name: string;
  job: string;
  email: string;
  phone: string;
  source: string;
  reason: string;
  emailConsent: string;
  phoneConsent: string;
}
export interface NewContact {
  name: string;
  job: string | null;
  email: string | null;
  phone: string | null;
  source: Source;
  reason: HoldReason;
  emailConsent: Consent | null;
  phoneConsent: Consent | null;
}

export function checkContact(f: ContactForm): Checked<NewContact> {
  const errors: FieldError[] = [];
  const name = line(f.name);
  if (charCount(name) < 2 || charCount(name) > 80 || !FIRST_NAME.test(name)) errors.push({ field: 'name', message: 'Enter the person’s name.' });
  const job = line(f.job);
  if (charCount(job) > 80) errors.push({ field: 'job', message: 'Keep the job title under 80 characters.' });
  else if (holdsContact(job)) errors.push({ field: 'job', message: 'Enter only their job title here.' });
  const email = f.email.trim() ? normalizeEmail(f.email) : null;
  if (f.email.trim() && !email) errors.push({ field: 'email', message: 'Enter an email address like name@example.com.' });
  const phone = f.phone.trim() ? normalizePhone(f.phone) : null;
  if (f.phone.trim() && !phone) errors.push({ field: 'phone', message: 'Start with + and the country code, like +91 98765 43210.' });
  if (!f.email.trim() && !f.phone.trim()) errors.push({ field: 'email', message: 'Enter an email address or a phone number.' });
  const source = keyIn(SOURCES, f.source);
  if (!source) errors.push({ field: 'source', message: 'Choose where the contact came from.' });
  const reason = keyIn(HOLD_REASONS, f.reason);
  if (!reason) errors.push({ field: 'reason', message: 'Choose why we need to hold it.' });
  const consent = checkConsent(f, { email: !!f.email.trim(), phone: !!f.phone.trim() });
  if (!consent.ok) errors.push(...consent.errors);
  return result(errors, () => ({ name, job: job || null, email, phone, source: source!, reason: reason!, ...(consent as { value: Consents }).value }));
}

type Consents = Pick<NewContact, 'emailConsent' | 'phoneConsent'>;

export interface ImportForm {
  rows: string;
  source: string;
  reason: string;
}
export interface ImportRow {
  row: number;
  lead: NewLead;
  contact: NewContact;
}

/** Rows pasted from a spreadsheet: company, website, name, job title, email, phone. None of them has agreed to anything yet. */
export function checkImport(f: ImportForm): Checked<ImportRow[]> {
  const errors: FieldError[] = [];
  if (!keyIn(SOURCES, f.source)) errors.push({ field: 'source', message: 'Choose where the contacts came from.' });
  if (!keyIn(HOLD_REASONS, f.reason)) errors.push({ field: 'reason', message: 'Choose why we need to hold them.' });
  const all = parseCsv(f.rows)
    .map((cells, i) => ({ cells: cells.map((c) => c.trim()), row: i + 1 }))
    .filter((r) => r.cells.some(Boolean));
  const rows = /^company$/i.test(all[0]?.cells[0] ?? '') ? all.slice(1) : all;
  if (!rows.length) errors.push({ field: 'rows', message: 'Paste at least one row.' });
  if (rows.length > SALES.importMax) errors.push({ field: 'rows', message: `Paste up to ${SALES.importMax} rows at a time.` });
  if (errors.length) return { ok: false, errors };
  const out: ImportRow[] = [];
  for (const { cells, row } of rows) {
    const [company = '', website = '', name = '', job = '', email = '', phone = ''] = cells;
    const lead = checkLead({ company, website, value: '' });
    const contact = checkContact({ name, job, email, phone, source: f.source, reason: f.reason, emailConsent: '', phoneConsent: '' });
    if (lead.ok && contact.ok) out.push({ row, lead: lead.value, contact: contact.value });
    else {
      const first = [lead, contact].flatMap((c) => (c.ok ? [] : c.errors))[0]!;
      errors.push({ field: 'rows', message: `Row ${row}: ${first.message}` });
    }
  }
  return result(errors.slice(0, 10), () => out);
}

/** Blank means they haven't agreed. */
export function checkConsent(f: { emailConsent: string; phoneConsent: string }, has: { email: boolean; phone: boolean }): Checked<Consents> {
  const errors: FieldError[] = [];
  const one = (field: 'emailConsent' | 'phoneConsent', held: boolean, what: string): Consent | null => {
    const v = keyIn(CONSENTS, f[field]);
    if (f[field] && !v) errors.push({ field, message: 'Choose one of the answers.' });
    else if (v && !held) errors.push({ field, message: `There is no ${what} to agree to.` });
    return v;
  };
  const emailConsent = one('emailConsent', has.email, 'email address');
  const phoneConsent = one('phoneConsent', has.phone, 'phone number');
  return result(errors, () => ({ emailConsent, phoneConsent }));
}

/** When housekeeping deletes this contact, as things stand. */
export function contactGoesOn(c: { createdAt: Date; emailConsent: string | null; phoneConsent: string | null }, l: { lastActivityAt: Date; closedAt: Date | null }): Date {
  const days = [l.lastActivityAt.getTime() + KEEP.quietDays * DAY_MS];
  if (l.closedAt) days.push(l.closedAt.getTime() + KEEP.closedDays * DAY_MS);
  if (!c.emailConsent && !c.phoneConsent) days.push(c.createdAt.getTime() + KEEP.noConsentDays * DAY_MS);
  return new Date(Math.min(...days));
}

export interface OfferForm {
  contact: string;
  plan: string;
  cycle: string;
  products: string;
  discount: string;
}

export function checkOffer(f: OfferForm): Checked<Offer> {
  const errors: FieldError[] = [];
  const plan = Object.hasOwn(SALES_PLANS, f.plan) ? (f.plan as SalesPlan) : null;
  if (!plan) errors.push({ field: 'plan', message: 'Choose a plan.' });
  const cycle = keyIn(CYCLES, f.cycle);
  if (!cycle) errors.push({ field: 'cycle', message: 'Choose monthly or yearly.' });
  const products = /^\d{1,4}$/.test(f.products.trim()) ? Number(f.products) : 0;
  const limit = plan ? SALES_PLANS[plan].products : null;
  if (products < 1) errors.push({ field: 'products', message: 'Enter how many products, from 1.' });
  else if (limit !== null && products > limit) errors.push({ field: 'products', message: `${SALES_PLANS[plan!].name} covers up to ${limit} products.` });
  const typed = f.discount.trim().replace(/%$/, '');
  const discount = typed === '' ? 0 : /^\d{1,3}$/.test(typed) ? Number(typed) : -1;
  if (discount < 0) errors.push({ field: 'discount', message: 'Enter a whole number from 0 to 30.' });
  else if (discount > 30) errors.push({ field: 'discount', message: 'Discounts above 30% are not allowed.' });
  return result(errors, () => ({ plan: plan!, cycle: cycle!, products, discount }));
}

export type ProposalStatus = 'waiting' | 'ready' | 'sent' | 'accepted' | 'declined' | 'refused' | 'withdrawn' | 'expired';

export const DECLINE_REASONS = [
  ['price', 'The price'],
  ['timing', 'Not the right time'],
  ['free_enough', 'The Free plan is enough'],
  ['missing', 'Something we need is missing'],
  ['other', 'Another reason'],
] as const;
export type DeclineReason = (typeof DECLINE_REASONS)[number][0];
export const declineReason = (v: string): DeclineReason | null => keyIn(DECLINE_REASONS, v);

/** The target of a month, like 2026-12. */
export function checkTarget(raw: string): Checked<number> {
  const v = raw.trim() ? dollars(raw) : null;
  return result(v === null || v < 1 || v > SALES.targetMaxUsd ? [{ field: 'target', message: 'Enter whole US dollars, like 5000.' }] : [], () => v! * 100);
}

/** What only public pages say about a business's products: a reason to get in touch now. */
export interface PublicFacts {
  name: string;
  slug: string;
  claimed: boolean;
  reviews: number;
  /** Null under 3 reviews, as on the product's page. */
  average: number | null;
  missing: string[];
}

/** Someone acting on the sales desk. */
export interface Seller {
  id: string;
  role: StaffRole;
}
export const isManager = (s: Seller): boolean => s.role === 'sales_manager';
/** A lead's contacts and changes are for the person who owns it and for managers. */
export const mayWork = (s: Seller, l: { ownerId: string }): boolean => isManager(s) || (s.role === 'sales' && l.ownerId === s.id);
