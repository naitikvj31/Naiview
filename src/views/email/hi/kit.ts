/**
 * What a Hindi email is made of: only its words. The links, codes, quotes, values and the unsubscribe line come from the
 * English email of the same id, so a Hindi email can't point anywhere else or leave one out.
 */
import type { Block, EmailSpec } from '../layout';
import { linksIn } from '../layout';
import { link } from '../kit';

type Kind = Block['kind'];
/** The words of one block, for the English block in the same place. `same` keeps that block as it is. */
type Part =
  | { kind: 'same' }
  | { kind: 'h' | 'p' | 'small' | 'notice'; text: string }
  | { kind: 'button' | 'button2'; label: string }
  /** A label alone keeps the English value, such as a date or a case number. */
  | { kind: 'facts'; rows: (string | [string, string])[] }
  | { kind: 'quote'; by?: string }
  | { kind: 'steps' | 'list'; items: string[] };

export interface HindiWords {
  subject: string;
  preheader: string;
  why?: string;
  label?: string;
  blocks: Part[];
}

/** A link with Hindi words, to the address of the nth link in the English email's text. */
export type To = (label: string, n?: number) => ReturnType<typeof link>;
export type HindiTemplate<V> = (v: V, to: To, en: EmailSpec) => HindiWords;
/** Hindi for some or all of a group's emails, each written for the same values as the English one. */
export type HindiFor<G extends Record<string, { sample: unknown }>> = { [K in keyof G]?: HindiTemplate<G[K]['sample']> };

const words = <K extends 'h' | 'p' | 'small' | 'notice'>(kind: K) => (text: string): Part => ({ kind, text });
export const h = words('h');
/** Text with a value in it goes through md`…`, as in English: a value a person typed never becomes markup. */
export const p = words('p');
export const small = words('small');
export const notice = words('notice');
export const button = (label: string): Part => ({ kind: 'button', label });
export const button2 = (label: string): Part => ({ kind: 'button2', label });
export const facts = (...rows: (string | [string, string])[]): Part => ({ kind: 'facts', rows });
export const quote = (by?: string): Part => ({ kind: 'quote', by });
export const steps = (...items: string[]): Part => ({ kind: 'steps', items });
export const list = (...items: string[]): Part => ({ kind: 'list', items });
export const same: Part = { kind: 'same' };
export const when = (cond: boolean, ...parts: Part[]): Part[] => (cond ? parts : []);

const SIGNED: [string, string][] = [
  ['NaiView Trust team', 'NaiView ट्रस्ट टीम'],
  ['The NaiView team', 'NaiView टीम'],
  ['NaiView Grievance Officer', 'NaiView शिकायत अधिकारी'],
  ['Review ', 'रिव्यू '],
  ['Decision ', 'फ़ैसला '],
  ['Request ', 'अनुरोध '],
  ['Appeal ', 'अपील '],
  ['Report ', 'रिपोर्ट '],
  ['Claim ', 'दावा '],
  ['Case ', 'केस '],
];
const signed = (text: string): string =>
  text
    .split(' · ')
    .map((part) => SIGNED.reduce((out, [en, hi]) => (out === part && part.startsWith(en) ? hi + part.slice(en.length) : out), part))
    .join(' · ');

const textsOf = (b: Block): string[] => (b.kind === 'p' || b.kind === 'small' || b.kind === 'notice' ? [b.text] : b.kind === 'steps' || b.kind === 'list' ? b.items : []);

/** One block with Hindi words. Null when the two don't match: a wrong shape must never lose something the reader needs. */
function inWords(en: Block, part: Part): Block | null {
  if (en.kind === 'sign') return part.kind === 'same' ? { ...en, text: signed(en.text) } : null;
  if (part.kind === 'same') return en;
  if (part.kind !== (en.kind satisfies Kind)) return null;
  if (part.kind === 'facts' && en.kind === 'facts') {
    if (part.rows.length !== en.rows.length) return null;
    return { kind: 'facts', rows: part.rows.map((r, i) => (typeof r === 'string' ? [r, en.rows[i]![1]] : r)) };
  }
  if ((part.kind === 'steps' || part.kind === 'list') && (en.kind === 'steps' || en.kind === 'list')) return part.items.length === en.items.length ? { ...en, items: part.items } : null;
  if (part.kind === 'quote' && en.kind === 'quote') return part.by === undefined ? en : { ...en, by: part.by };
  if ((part.kind === 'button' || part.kind === 'button2') && (en.kind === 'button' || en.kind === 'button2')) return { ...en, label: part.label };
  return 'text' in part && 'text' in en ? { ...en, text: part.text } : null;
}

/** The English email said in Hindi, or null when the Hindi words don't fit it: then the English one goes. */
export function inHindi<V>(en: EmailSpec, template: HindiTemplate<V>, v: V): EmailSpec | null {
  const urls = en.blocks.flatMap(textsOf).flatMap(linksIn);
  const hi = template(v, (label, n = 0) => link(label, urls[n] ?? ''), en);
  if (hi.blocks.length !== en.blocks.length || !hi.why !== !en.why || !hi.label !== !en.label) return null;
  const blocks = en.blocks.map((b, i) => inWords(b, hi.blocks[i]!));
  if (!blocks.every((b) => b !== null)) return null;
  const sameLinks = blocks.flatMap(textsOf).flatMap(linksIn).sort().join(' ') === [...urls].sort().join(' ');
  return sameLinks ? { ...en, ...hi, lang: 'hi', blocks } : null;
}

/** "नमस्ते मीरा,", or a plain greeting when we don't know the name ('there' stands for it in English). */
export const hey = (name: string): string => (name === 'there' ? 'नमस्ते,' : `नमस्ते ${name},`);
