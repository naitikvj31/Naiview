import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * The language of a page. It comes from the address alone (/hi/…), never from a cookie or a header: the edge keeps one
 * copy of a public page for everyone. Everything outside /hi is English.
 */
export type Lang = 'en' | 'hi';

const reading = new AsyncLocalStorage<Lang>();

/** Runs `fn` with the page's words, links, dates and numbers in `lang`. */
export const inLang = <T>(lang: Lang, fn: () => T): T => reading.run(lang, fn);

export const currentLang = (): Lang => reading.getStore() ?? 'en';

/** The buyer pages that exist in both languages. Every other page is in English only. */
const IN_BOTH = /^\/(?:(?:categories(?:\/[^/]+(?:\/best-for\/[^/]+)?)?|products\/[^/]+\/(?:reviews|alternatives|pricing)|compare(?:\/[^/]+)?|search)?)$/;

/** Whether the page at this English address also exists in Hindi. */
export const hasHindi = (path: string): boolean => IN_BOTH.test(path.split(/[?#]/, 1)[0]!);

export const hindiPath = (path: string): string => (/^\/(?:[?#]|$)/.test(path) ? `/hi${path.slice(1)}` : `/hi${path}`);

/** The English address of a page under /hi; any other address as it is. */
export const englishPath = (path: string): string => (path === '/hi' ? '/' : path.startsWith('/hi/') ? path.slice(3) : path);

/** Where a link on this page goes: the Hindi page from a Hindi page, when there is one. */
export const to = (path: string): string => (currentLang() === 'hi' && hasHindi(path) ? hindiPath(path) : path);

const SCRIPTS: [string, RegExp][] = [
  ['hi', /\p{Script=Devanagari}/gu], ['bn', /\p{Script=Bengali}/gu], ['pa', /\p{Script=Gurmukhi}/gu], ['gu', /\p{Script=Gujarati}/gu],
  ['ta', /\p{Script=Tamil}/gu], ['te', /\p{Script=Telugu}/gu], ['kn', /\p{Script=Kannada}/gu], ['ml', /\p{Script=Malayalam}/gu],
];
/** Common Hindi words typed in English letters. None of them is an English word. */
const HINGLISH = /\b(?:hai|hain|nahi|nahin|bahut|bohot|accha|acha|achha|aur|lekin|magar|kya|kaam|mein|hum|humne|humara|hamara|hamari|karna|karte|karta|karti|liye|wala|wale|wali|raha|rahe|rahi|thoda|sabse|bhi|toh|iska|iski|isse|gaya|gayi)\b/gi;

/** The language something was written in, for its lang attribute; undefined when it has no letters. */
function writtenIn(text: string): string | undefined {
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  if (!letters) return undefined;
  if (/[\u0900-\u0D7F]/.test(text)) {
    for (const [lang, script] of SCRIPTS) if ((text.match(script)?.length ?? 0) / letters >= 0.2) return lang;
  }
  const hits = text.match(HINGLISH)?.length ?? 0;
  return hits >= 3 && hits / text.split(/\s+/).length >= 0.12 ? 'hi-Latn' : 'en';
}

/** The lang attribute for words a person or a business wrote, or undefined when they are in the page's own language. */
export function langAttr(text: string): string | undefined {
  const lang = writtenIn(text);
  return lang === currentLang() ? undefined : lang;
}
