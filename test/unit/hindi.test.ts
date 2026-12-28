/** The Hindi words: complete, the same as the sheet people check, and dates, numbers, lang marks and search in Hindi. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { namesInHindi, searchMeans } from '../../src/modules/catalog/hindi';
import { COMPANY_SIZE, DURATION, INDUSTRY, PARTS, ROLES } from '../../src/modules/reviews/domain';
import { englishPath, hasHindi, hindiPath, inLang, langAttr, to } from '../../src/platform/lang';
import { formatDate, formatUsd, num } from '../../src/platform/text';
import { known, t, tn, tx } from '../../src/platform/words';
import { HINDI } from '../../src/platform/words-hi';

const TITLES: Record<keyof typeof HINDI, string> = {
  shared: 'On every page',
  footer: 'Footer',
  home: 'Home',
  category: 'Category lists and category pages',
  bestFor: 'Best for a need',
  product: 'Product reviews',
  reviewCard: 'One review',
  alternatives: 'Alternatives',
  pricing: 'Pricing',
  compare: 'Compare',
  search: 'Search',
  errors: 'Error pages',
  script: 'Words that change while you use a page',
  catalog: 'Category and need names',
};
const groups = Object.entries(HINDI) as [keyof typeof HINDI, Record<string, string>][];
const all = groups.flatMap(([, words]) => Object.entries(words));
const slots = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();

/** The review sheet, made from the words themselves. */
function sheet(): string {
  const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
  return `${[
    '# Hindi pages: every word, side by side',
    'For a Hindi reader to check before Hindi goes live. Made from `src/platform/words-hi.ts`: change the words there, then run `npx vitest run test/unit/hindi.test.ts -u` to make this file again. A test fails when the two differ.',
    'What to look for: would a shop owner say it this way? Polite “आप”, everyday words, and English words where people use them. Words in {braces} are filled in by the page, such as a name or a number, and must stay as they are.',
    ...groups.map(([key, words]) => `## ${TITLES[key]}\n\n| English | Hindi |\n| --- | --- |\n${Object.entries(words).map(([en, hi]) => `| ${cell(en)} | ${cell(hi)} |`).join('\n')}`),
  ].join('\n\n')}\n`;
}

function sourceText(dir: string): string {
  return readdirSync(dir, { withFileTypes: true })
    .map((f) => (f.isDirectory() ? sourceText(join(dir, f.name)) : /\.tsx?$|\.js$/.test(f.name) && f.name !== 'words-hi.ts' ? readFileSync(join(dir, f.name), 'utf8') : ''))
    .join('\n');
}

describe('the Hindi words', () => {
  it('are the ones in docs/HINDI-PAGES.md', async () => {
    await expect(sheet()).toMatchFileSnapshot('../../docs/HINDI-PAGES.md');
  });

  it('keep every name in braces, and are written in Hindi', () => {
    const names = new Set(['LinkedIn']);
    const wrong = all.filter(([en]) => !names.has(en)).filter(([en, hi]) => slots(en).join() !== slots(hi).join() || (/[a-z]{3}/i.test(en.replace(/\{\w+\}/g, '')) && !/\p{Script=Devanagari}/u.test(hi)));
    expect(wrong).toEqual([]);
  });

  it('say one thing for one English text', () => {
    const seen = new Map<string, string>();
    const twice = all.filter(([en, hi]) => (seen.has(en) && seen.get(en) !== hi) || !seen.set(en, hi));
    expect(twice).toEqual([]);
  });

  it('are all used by a page', () => {
    const source = [sourceText('src'), sourceText('public/assets')].join('\n').replace(/\\'/g, "'");
    const unused = groups.filter(([key]) => key !== 'catalog' && key !== 'script').flatMap(([, w]) => Object.keys(w)).filter((en) => !source.includes(en));
    expect(unused).toEqual([]);
  });

  it('cover every choice a review shows', () => {
    const labels = [...[ROLES, COMPANY_SIZE, INDUSTRY, DURATION].flat().map((o) => (Array.isArray(o) ? o[1] : (o as { label: string }).label)), ...PARTS.map(([, label]) => label)];
    const words = new Set(all.map(([en]) => en));
    expect(labels.filter((l) => /[a-z]/i.test(l) && !words.has(l))).toEqual([]);
  });
});

describe('a page in Hindi', () => {
  it('writes words, counts, dates and money the way Hindi does, and English stays as it was', () => {
    const day = new Date('2026-12-21T06:00:00Z');
    expect([t('Search'), tn(1200, '{n} review', '{n} reviews'), formatDate(day), num(100000), formatUsd(1250)]).toEqual(['Search', '1,200 reviews', '21 Dec 2026', '100,000', '$12.50']);
    inLang('hi', () => {
      expect([t('Search'), tn(1200, '{n} review', '{n} reviews'), formatDate(day), num(100000), formatUsd(1250)]).toEqual(['खोजें', '1,200 रिव्यू', '21 दिसंबर 2026', '1,00,000', '$12.50']);
      expect(tx('Page {page} of {pages}', { page: 2, pages: 5 }).join('')).toBe('पेज 2, कुल 5');
      expect(known('A category nobody named in Hindi')).toBe('A category nobody named in Hindi');
    });
  });

  it('keeps links in Hindi only where the page exists in Hindi', () => {
    expect(to('/categories/crm')).toBe('/categories/crm');
    inLang('hi', () => {
      expect(['/', '/?a=1', '/categories/crm?page=2', '/products/x/reviews#r1', '/compare/a-vs-b', '/search'].map(to)).toEqual(['/hi', '/hi?a=1', '/hi/categories/crm?page=2', '/hi/products/x/reviews#r1', '/hi/compare/a-vs-b', '/hi/search']);
      const english = ['/signin', '/write-a-review', '/privacy', '/for-businesses', '/categories/crm/trust-map', '/products/x/questions', '/go/abc', 'https://patangcrm.example/pricing', '#main'];
      expect(english.map(to)).toEqual(english);
    });
    expect([englishPath('/hi'), englishPath('/hi/search'), englishPath('/hisaab'), hindiPath('/')]).toEqual(['/', '/search', '/hisaab', '/hi']);
    expect(hasHindi('/hi/search')).toBe(false);
  });

  it('marks what people wrote with the language they wrote it in', () => {
    const said = ['Works well for our shop.', 'हमारी दुकान के लिए बहुत अच्छा है।', 'App accha hai lekin support bahut slow hai aur bill nahi milta', 'আমাদের দোকানের জন্য ভালো', '4.5'];
    expect(said.map(langAttr)).toEqual([undefined, 'hi', 'hi-Latn', 'bn', undefined]);
    expect(inLang('hi', () => said.map(langAttr))).toEqual(['en', undefined, 'hi-Latn', 'bn', undefined]);
  });
});

describe('a search in Hindi or Hinglish', () => {
  it('knows the category people mean', () => {
    const asked = { 'हिसाब किताब': 'accounting', 'hisaab kitaab app': 'accounting', 'sabse accha billing software': 'accounting', 'बिलिंग': 'accounting', 'दुकान के लिए बिलिंग': 'accounting', सैलरी: 'payroll', 'haazri': 'payroll', 'ग्राहक सेवा': 'helpdesk', कूरियर: 'logistics', विज्ञापन: 'marketing', सीआरएम: 'crm' };
    for (const [q, category] of Object.entries(asked)) expect(searchMeans(q), q).toContain(category);
  });

  it('leaves every other search alone', () => {
    for (const q of ['patang', 'सबसे अच्छा', 'billings method', '', '%', 'tally']) expect(searchMeans(q), q).toEqual([]);
    expect(namesInHindi('patang')).toEqual([]);
    expect(namesInHindi('पेरोल')).toEqual(['HR and payroll software']);
  });
});
