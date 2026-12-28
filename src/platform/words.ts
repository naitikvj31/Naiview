/**
 * The words on pages that come in two languages. English stays in the page, where it is read; its Hindi is in
 * words-hi.ts under the same English text. An English text with no Hindi there fails the type check.
 */
import type { Child } from 'hono/jsx';
import { currentLang } from './lang';
import { num } from './text';
import { HINDI } from './words-hi';

type Groups = typeof HINDI;
/** An English text that has its Hindi. */
type Word = { [G in keyof Groups]: keyof Groups[G] & string }[keyof Groups];

/** The names inside braces: "From {n} reviews" has "n". */
type Slots<S extends string> = S extends `${string}{${infer K}}${infer Rest}` ? K | Slots<Rest> : never;
/** An English text with no names in braces, for lists of labels. */
export type Label = { [W in Word]: [Slots<W>] extends [never] ? W : never }[Word];
type Values<S extends string, V> = [Slots<S>] extends [never] ? [] : [Record<Slots<S>, V>];

const TO_HINDI = new Map<string, string>(Object.values(HINDI).flatMap((g) => Object.entries(g)));

const fill = (s: string, v: Record<string, string | number>): string => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k]));

/** A text whose words come from data, such as a category's name: its Hindi when we have one, else the text as it is. */
export const known = (text: string): string => (currentLang() === 'hi' ? (TO_HINDI.get(text) ?? text) : text);

/** A text in the page's language. */
export function t<S extends Word>(en: S, ...v: Values<S, string | number>): string {
  const s = known(en);
  return v[0] ? fill(s, v[0]) : s;
}

/** The same, with parts that are more than text: a link, or a bold number. Hindi often puts them in another order. */
export function tx<S extends Word>(en: S, ...v: Values<S, Child>): Child[] {
  const parts: Record<string, Child> = v[0] ?? {};
  return known(en).split(/\{(\w+)\}/).map((s, i) => (i % 2 ? parts[s]! : s));
}

/** A text that counts: {n} is the number, written the way the page's language writes it. */
export function tn<S extends Word>(n: number, one: S, many: S, more: Record<string, string | number> = {}): string {
  return fill(known(n === 1 ? one : many), { ...more, n: num(n) });
}

/** The texts app.js and votes.js write into the page, for hi.js to put into Hindi. */
export const pageScriptWords = (): Record<string, string> => HINDI.script;
