/**
 * What every email template is made of. A template turns typed values into an EmailSpec; layout.ts turns the spec into
 * HTML and plain text.
 *
 * Links: values ending in "Path" are site paths ("/account"); the template adds the site address, so an email can only
 * ever link to NaiView itself.
 */
import type { Block, EmailContext, EmailSpec } from './layout';

/** Off: designed, but a rule stops it from being sent (E04, docs/decisions/0005). */
type EmailStatus = 'Live' | 'Now' | 'Desk' | 'Later' | 'Off';

export const GROUPS = {
  A: 'Sign-in and security',
  B: 'Account and privacy',
  C: 'Your reviews',
  D: 'Reports',
  E: 'Review invites',
  F: 'Business account, claim and team',
  G: 'Business reviews and reputation',
  H: 'Leads, demos and marketplace',
  I: 'Billing',
  J: 'Support cases',
  K: 'NaiView team',
  L: 'Legal notices',
  M: 'News',
} as const;

type Group = keyof typeof GROUPS;

export interface EmailTemplate<V> {
  id: string;
  name: string;
  group: Group;
  status: EmailStatus;
  /** Who gets it. */
  to: string;
  /** What sends it. */
  when: string;
  sample: V;
  build(values: V, ctx: EmailContext): EmailSpec;
}

/** The inventory row of one email in a group: `row('A04', 'Password added', 'Later', 'Account holder', 'A password is set')`. */
export const inventory =
  <G extends Group>(group: G) =>
  (id: string, name: string, status: EmailStatus, to: string, when: string) => ({ id, name, group, status, to, when });

/** The template's id goes on every spec it builds, so the two can't disagree. */
export const define = <V>(t: Omit<EmailTemplate<V>, 'build'> & { build(values: V, ctx: EmailContext): Omit<EmailSpec, 'id'> }): EmailTemplate<V> => ({
  ...t,
  build: (v, ctx) => ({ id: t.id, ...t.build(v, ctx) }),
});

/** A plain path on the NaiView site, the only kind of link an email may carry. Forms that take a link check it first. */
export const isSitePath = (path: string): boolean => /^\/(?!\/)[A-Za-z0-9\-._~/?#=&%]*$/.test(path);

/** A NaiView link from a site path. Anything that isn't a plain path is refused, so values can't point elsewhere. */
export function at(base: string, path: string): string {
  if (!isSitePath(path)) throw new Error(`Email link must be a site path, got "${path}"`);
  return `${base}${path}`;
}

/** Markup the template itself writes, such as a link. Values a person typed never become one. */
class Markup {
  constructor(readonly text: string) {}
}
export const link = (label: string, url: string) => new Markup(`[${label}](${url})`);
export const lit = (v: string) => v.replace(/[\\*[\]()]/g, (c) => `\\${c}`);

/** Paragraph text: every interpolated value is shown as typed, so a name like "[Win](https://…)" stays plain text. */
export function md(strings: TemplateStringsArray, ...values: unknown[]): string {
  return strings.reduce((out, s, i) => {
    if (i >= values.length) return out + s;
    const v = values[i];
    return out + s + (v instanceof Markup ? v.text : lit(String(v)));
  }, '');
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const sign = (...parts: string[]): Block => ({ kind: 'sign', text: ['NaiView Trust team', ...parts].join(' · ') });
export const hi = (name: string): Block => ({ kind: 'p', text: md`Hi ${name},` });
export const appeal = (ctx: EmailContext, path: string): Block => ({
  kind: 'p',
  text: md`Think we got this wrong? You can ${link('appeal once within 30 days', at(ctx.siteUrl, path))}. Someone who wasn’t involved will decide within 5 working days.`,
});
export const guidelines = (ctx: EmailContext) => link('review guidelines', at(ctx.siteUrl, '/trust/guidelines'));

/** The start of someone's words, on one line, for an inbox preview. */
export const excerpt = (text: string, max = 90) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};

export const codeBlocks = (code: string, h: string, lead: string): Block[] => [
  { kind: 'h', text: h },
  { kind: 'p', text: lead },
  { kind: 'code', code },
  { kind: 'notice', tone: 'info', text: 'NaiView will never ask you for this code. Anyone who does isn’t us.' },
  { kind: 'small', text: 'Didn’t try to sign in? Ignore this email. No one gets in without the code.' },
];

/** The ending of a security email about a change: what to do if the reader didn't make it. */
/** The signed “Secure my account” link when the email has one; otherwise the devices list, which needs a sign-in. */
export const notYou = (ctx: EmailContext, what = 'make this change', securePath = '/account#devices'): Block[] => [
  { kind: 'p', text: md`Didn’t ${what}? ${link('Secure your account', at(ctx.siteUrl, securePath))}. We’ll sign out every device, and you can sign back in with a code.` },
];

/** Blocks that show only in some cases. */
export const only = (cond: boolean, ...blocks: Block[]): Block[] => (cond ? blocks : []);

/** An address shown to someone who may not own it: "me•••@brightdesk.example". */
export const mask = (email: string) => email.replace(/^(.{1,2})[^@]*/, '$1•••');

/** Money is always shown in US dollars, two decimals: $1,180.00. */
export const usd = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
