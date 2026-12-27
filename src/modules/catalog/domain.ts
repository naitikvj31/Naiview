/** Rules for what the Trust desk and businesses write into the catalog. */
import type { FieldError } from '../../platform/forms';
import { charCount, containsEmail, containsPhone, tidyText } from '../../platform/text';
import type { ListingAttributes, PricingPlan } from './tables';

/** A category's needs fit on one filter row and in a reviewer's form. */
export const MAX_NEEDS = 8;

const PHRASE_MAX = 48;

export interface NeedInput {
  name: string;
  phrase: string;
}

export function checkNeed(f: NeedInput): { ok: true; value: NeedInput } | { ok: false; errors: FieldError[] } {
  const name = tidyText(f.name).replace(/\n/g, ' ');
  const phrase = tidyText(f.phrase).replace(/\n/g, ' ');
  const errors: FieldError[] = [];
  const n = charCount(name);
  if (n < 3 || n > 32) errors.push({ field: 'name', message: 'Use 3 to 32 characters. Badges show it.' });
  else if (!needSlug(name)) errors.push({ field: 'name', message: 'Use letters or numbers.' });
  const p = charCount(phrase);
  if (p < 3 || p > PHRASE_MAX) errors.push({ field: 'phrase', message: `Use 3 to ${PHRASE_MAX} characters. It ends a page title.` });
  return errors.length ? { ok: false, errors } : { ok: true, value: { name, phrase } };
}

/** The address part made from a need's first name: "Works with Tally" is works-with-tally. It never changes after. */
export function needSlug(name: string): string {
  return name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/, '');
}

// ---- A product a business asks NaiView to add ----

/** The kinds a business can choose when it lists a product. Local shops and D2C brands come later. */
export const NEW_LISTING_TYPES = [
  ['software', 'Software or app'],
  ['ai_tool', 'AI tool'],
  ['developer_tool', 'Developer tool'],
  ['service', 'Service or agency'],
] as const;

export interface NewListingInput {
  name: string;
  company: string;
  website: string;
  category: string;
  type: string;
  tagline: string;
}

export interface NewListing {
  name: string;
  company: string;
  /** The website's host, without www. */
  domain: string;
  categoryId: string;
  type: (typeof NEW_LISTING_TYPES)[number][0];
  tagline: string;
}

/** The host of what a person typed as their website: "https://www.patang.in/crm" is patang.in. Null when it isn't one. */
function websiteHost(s: string): string | null {
  const t = s.trim().toLowerCase();
  if (!t || t.length > 200 || /\s/.test(t)) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(t) ? t : `https://${t}`);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (u.username || u.password || u.port) return null;
    const host = u.hostname.replace(/^www\./, '');
    return /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host) ? host : null;
  } catch {
    return null;
  }
}

/** Checks the new-listing form. The website's domain is checked against the person's work email by the caller. */
export function checkNewListing(f: NewListingInput, categoryIds: Set<string>): { ok: true; value: NewListing } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const name = oneLine(f.name);
  const company = oneLine(f.company);
  const tagline = oneLine(f.tagline);
  const n = charCount(name);
  if (n < 2 || n > 60) errors.push({ field: 'name', message: 'Use 2 to 60 characters.' });
  else if (hasContact(name) || !needSlug(name)) errors.push({ field: 'name', message: 'Use the product’s name, in letters or numbers.' });
  const c = charCount(company);
  if (c < 2 || c > 80) errors.push({ field: 'company', message: 'Use 2 to 80 characters.' });
  else if (hasContact(company)) errors.push({ field: 'company', message: CONTACT });
  const domain = websiteHost(f.website);
  if (!domain) errors.push({ field: 'website', message: 'Enter the website’s address, like patangcrm.in.' });
  if (!categoryIds.has(f.category)) errors.push({ field: 'category', message: 'Choose a category.' });
  const type = NEW_LISTING_TYPES.find(([k]) => k === f.type)?.[0];
  if (!type) errors.push({ field: 'type', message: 'Choose what it is.' });
  const t = charCount(tagline);
  if (t < 10 || t > 120) errors.push({ field: 'tagline', message: 'Use 10 to 120 characters.' });
  else if (hasContact(tagline)) errors.push({ field: 'tagline', message: CONTACT });
  if (errors.length || !domain || !type) return { ok: false, errors };
  return { ok: true, value: { name, company, domain, categoryId: f.category, type, tagline } };
}

// ---- A business asking to rename its product or move it to another category (G13) ----

export const CHANGE = { reasonMin: 20, reasonMax: 300, answerMin: 10, answerMax: 300, perDay: 3 } as const;

export interface ChangeForm {
  what: string;
  name: string;
  category: string;
  reason: string;
}

export type ChangeInput = { what: 'name'; name: string; reason: string } | { what: 'category'; categoryId: string; reason: string };

/** Each form on the page has its own reason box, so its errors land next to the right one. */
export function checkChange(f: ChangeForm, now: { name: string; categoryId: string }, categoryIds: Set<string>): { ok: true; value: ChangeInput } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const what = f.what === 'category' ? 'category' : 'name';
  const reason = tidyText(f.reason);
  const r = charCount(reason);
  if (r < CHANGE.reasonMin || r > CHANGE.reasonMax) errors.push({ field: `${what}-reason`, message: `Say why in ${CHANGE.reasonMin} to ${CHANGE.reasonMax} characters.` });
  if (what === 'name') {
    const name = oneLine(f.name);
    const n = charCount(name);
    if (n < 2 || n > 60) errors.push({ field: 'name', message: 'Use 2 to 60 characters.' });
    else if (hasContact(name) || !needSlug(name)) errors.push({ field: 'name', message: 'Use the product’s name, in letters or numbers.' });
    else if (name === now.name) errors.push({ field: 'name', message: 'That’s its name now.' });
    return errors.length ? { ok: false, errors } : { ok: true, value: { what, name, reason } };
  }
  if (!categoryIds.has(f.category)) errors.push({ field: 'category', message: 'Choose a category.' });
  else if (f.category === now.categoryId) errors.push({ field: 'category', message: 'It’s in that category now.' });
  return errors.length ? { ok: false, errors } : { ok: true, value: { what, categoryId: f.category, reason } };
}

/** The desk's reason for saying no, as it reads after "because" in the email; null when it's too short or long. */
export function changeAnswer(s: string): string | null {
  const a = oneLine(s).replace(/^because\s+/i, '').replace(/[.\s]+$/, '');
  const n = charCount(a);
  return n < CHANGE.answerMin || n > CHANGE.answerMax ? null : a;
}

// ---- What a business writes on its own listing ----

export const LOGO_COLORS = ['indigo', 'orange', 'green', 'pink', 'blue', 'violet', 'teal'] as const;
export const TEAM_SIZES = ['1-10', '11-50', '51-200', '201-1000', '1000+'] as const;
export const MAX_PLANS = 6;

interface PlanInput {
  name: string;
  price: string;
  unit: string;
  bestFor: string;
  trial: string;
}

/** The form as typed. Lists are one item per line, languages separated by commas. */
export interface DetailsInput {
  tagline: string;
  plans: PlanInput[];
  features: string;
  integrations: string;
  founded: string;
  team: string;
  languages: string;
  support: string;
  colour: string;
}

export interface ListingDetails {
  tagline: string;
  plans: PricingPlan[];
  features: string[];
  integrations: string[];
  founded: number | null;
  teamSize: string | null;
  languages: string[];
  supportHours: string | null;
  logoColor: string;
}

const oneLine = (s: string) => tidyText(s).replace(/\s*\n\s*/g, ' ');

// Bare domains pass: "Monday.com" is a product name, and none of this text is ever drawn as a link.
const hasContact = (s: string) => containsEmail(s) || containsPhone(s) || /\b(?:https?:\/\/|www\.)/i.test(s);
const CONTACT = 'Remove phone numbers, emails and links. Buyers reach you through the website buttons on your page.';

/** Non-empty lines, each once whatever its case, in the order typed. */
function items(s: string, sep: RegExp): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of s.split(sep).map(oneLine)) {
    if (!x || seen.has(x.toLowerCase())) continue;
    seen.add(x.toLowerCase());
    out.push(x);
  }
  return out;
}

/** "12", "12.50", "$1,200": US cents. Empty is a custom quote (null); anything else unreadable is undefined. */
export function priceCents(s: string): number | null | undefined {
  const t = s.replace(/[\s,]/g, '').replace(/^\$/, '');
  if (!t) return null;
  const m = /^(\d{1,6})(?:\.(\d{1,2}))?$/.exec(t);
  return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : undefined;
}

export function checkListingDetails(f: DetailsInput, now: Date): { ok: true; value: ListingDetails } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const tooLong = (field: string, s: string, max: number) => {
    if (charCount(s) > max) errors.push({ field, message: `Use up to ${max} characters.` });
  };

  const tagline = oneLine(f.tagline);
  const t = charCount(tagline);
  if (t < 10 || t > 120) errors.push({ field: 'tagline', message: 'Use 10 to 120 characters.' });
  else if (hasContact(tagline)) errors.push({ field: 'tagline', message: CONTACT });

  const plans: PricingPlan[] = [];
  f.plans.forEach((p, i) => {
    const row = { name: oneLine(p.name), unit: oneLine(p.unit), bestFor: oneLine(p.bestFor), price: p.price.trim(), trial: p.trial.trim() };
    // A row left blank is a plan not added.
    if (!row.name && !row.unit && !row.bestFor && !row.price && !row.trial) return;
    if (!row.name) errors.push({ field: `plan-${i}-name`, message: 'Name this plan.' });
    tooLong(`plan-${i}-name`, row.name, 40);
    const cents = priceCents(row.price);
    if (cents === undefined) errors.push({ field: `plan-${i}-price`, message: 'Use a number, like 12 or 12.50.' });
    tooLong(`plan-${i}-unit`, row.unit, 30);
    tooLong(`plan-${i}-best`, row.bestFor, 60);
    const leak = (['name', 'unit', 'bestFor'] as const).find((k) => hasContact(row[k]));
    const leakField = `plan-${i}-${leak === 'bestFor' ? 'best' : leak}`;
    if (leak && !errors.some((x) => x.field === leakField)) errors.push({ field: leakField, message: CONTACT });
    const trial = row.trial ? Number(row.trial) : null;
    if (trial !== null && !(Number.isInteger(trial) && trial >= 1 && trial <= 365)) errors.push({ field: `plan-${i}-trial`, message: 'Use 1 to 365 days.' });
    plans.push({ name: row.name, priceCents: cents ?? null, unit: row.unit, bestFor: row.bestFor, trialDays: trial });
  });
  if (plans.length > MAX_PLANS) errors.push({ field: 'plans', message: `Up to ${MAX_PLANS} plans.` });

  const features = items(f.features, /\n/);
  if (features.length > 12) errors.push({ field: 'features', message: 'Up to 12 features.' });
  else if (features.some((x) => charCount(x) > 60)) errors.push({ field: 'features', message: 'Keep each feature to 60 characters.' });
  else if (features.some(hasContact)) errors.push({ field: 'features', message: CONTACT });
  const integrations = items(f.integrations, /\n/);
  if (integrations.length > 20) errors.push({ field: 'integrations', message: 'Up to 20 tools.' });
  else if (integrations.some((x) => charCount(x) > 40)) errors.push({ field: 'integrations', message: 'Keep each tool to 40 characters.' });
  else if (integrations.some(hasContact)) errors.push({ field: 'integrations', message: CONTACT });
  const languages = items(f.languages, /[,\n]/);
  if (languages.length > 10) errors.push({ field: 'languages', message: 'Up to 10 languages.' });
  else if (languages.some((x) => charCount(x) > 30)) errors.push({ field: 'languages', message: 'Keep each language to 30 characters.' });
  else if (languages.some(hasContact)) errors.push({ field: 'languages', message: CONTACT });

  const year = now.getUTCFullYear();
  const founded = f.founded.trim() ? Number(f.founded.trim()) : null;
  if (founded !== null && !(Number.isInteger(founded) && founded >= 1900 && founded <= year)) errors.push({ field: 'founded', message: `Use a year from 1900 to ${year}.` });
  const team = f.team.trim();
  if (team && !(TEAM_SIZES as readonly string[]).includes(team)) errors.push({ field: 'team', message: 'Choose a team size.' });
  const support = oneLine(f.support);
  if (charCount(support) > 60) errors.push({ field: 'support', message: 'Use up to 60 characters.' });
  else if (hasContact(support)) errors.push({ field: 'support', message: CONTACT });
  if (!(LOGO_COLORS as readonly string[]).includes(f.colour)) errors.push({ field: 'colour', message: 'Choose a colour.' });

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: { tagline, plans, features, integrations, founded, teamSize: team || null, languages, supportHours: support || null, logoColor: f.colour },
  };
}

/** What a listing holds now, in the shape a save writes. */
export function detailsOf(l: { tagline: string; logoColor: string; pricing: { plans: PricingPlan[] } | null; attributes: ListingAttributes }): ListingDetails {
  const a = l.attributes;
  return {
    tagline: l.tagline,
    plans: l.pricing?.plans ?? [],
    features: a.features ?? [],
    integrations: a.integrations ?? [],
    founded: a.founded ?? null,
    teamSize: a.teamSize ?? null,
    languages: a.languages ?? [],
    supportHours: a.supportHours ?? null,
    logoColor: l.logoColor,
  };
}

/** The parts of the page a save changed, in the words the desk's history uses. */
export function changedParts(before: ListingDetails, after: ListingDetails): string[] {
  // Plans compared as arrays: jsonb hands keys back in its own order.
  const plans = (d: ListingDetails) => JSON.stringify(d.plans.map((p) => [p.name, p.priceCents, p.unit, p.bestFor, p.trialDays]));
  const company = (d: ListingDetails) => JSON.stringify([d.founded, d.teamSize, d.languages, d.supportHours]);
  const parts: [string, boolean][] = [
    ['description', before.tagline !== after.tagline],
    ['prices', plans(before) !== plans(after)],
    ['features', JSON.stringify(before.features) !== JSON.stringify(after.features)],
    ['integrations', JSON.stringify(before.integrations) !== JSON.stringify(after.integrations)],
    ['company facts', company(before) !== company(after)],
    ['logo colour', before.logoColor !== after.logoColor],
  ];
  return parts.filter(([, changed]) => changed).map(([name]) => name);
}

// ---- Categories (Z08) ----

export const CATEGORY = { nameMin: 3, nameMax: 40, slugMax: 40, titleMax: 60, descMin: 20, descMax: 200 };

export interface CategoryForm {
  name: string;
  slug: string;
  listName: string;
  description: string;
}

export interface CategoryInput {
  name: string;
  slug: string;
  listName: string;
  description: string;
}

/** How titles say it, as in "Best fleet software in India": acronyms like CRM keep their capitals. */
export function titleWords(name: string): string {
  const first = name.split(' ')[0] ?? '';
  return /^[A-Z0-9]{2,}$/.test(first) ? name : name.charAt(0).toLowerCase() + name.slice(1);
}

/**
 * A new category, or changes to one. The address is set once: links, sitemaps and search results keep working. Title
 * words left blank come from the name.
 */
export function checkCategory(f: CategoryForm, adding: boolean): { ok: true; value: CategoryInput } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const name = tidyText(f.name).replace(/\n/g, ' ');
  const n = charCount(name);
  if (n < CATEGORY.nameMin || n > CATEGORY.nameMax) errors.push({ field: 'name', message: `Name it in ${CATEGORY.nameMin} to ${CATEGORY.nameMax} characters, as buyers would search for it.` });
  const slug = f.slug.trim().toLowerCase();
  if (adding && !(slug.length >= 2 && slug.length <= CATEGORY.slugMax && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug))) {
    errors.push({ field: 'slug', message: 'Use lowercase letters, numbers and dashes, like fleet-software.' });
  }
  const listName = tidyText(f.listName).replace(/\n/g, ' ') || (n ? titleWords(name) : '');
  if (charCount(listName) > CATEGORY.titleMax) errors.push({ field: 'list_name', message: `Keep it to ${CATEGORY.titleMax} characters.` });
  const description = tidyText(f.description).replace(/\n/g, ' ');
  const d = charCount(description);
  if (d < CATEGORY.descMin || d > CATEGORY.descMax) errors.push({ field: 'description', message: `Describe it in ${CATEGORY.descMin} to ${CATEGORY.descMax} characters.` });
  else if (hasContact(description)) errors.push({ field: 'description', message: 'Remove phone numbers, emails and links.' });
  return errors.length ? { ok: false, errors } : { ok: true, value: { name, slug, listName, description } };
}
