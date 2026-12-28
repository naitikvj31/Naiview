/**
 * Writes docs/HINDI-EMAILS.md: every Hindi email beside its English one, for a person who reads both to check.
 *
 *   npm run emails:hindi
 *
 * It is made from the code that sends the emails, and a test fails when it is out of date.
 */
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { ENGLISH_APPLIES, hasHindi, specOf } from '../src/views/email/hi';
import { PHRASES } from '../src/views/email/hi/terms';
import { type EmailContext, renderEmail } from '../src/views/email/layout';
import { EMAILS, type EmailKey, GROUPS } from '../src/views/email/templates';
import { variantsOf } from './email-variants';

export const DOC = 'docs/HINDI-EMAILS.md';
const ctx: EmailContext = { siteUrl: 'https://naiview.com', adminUrl: 'https://admin.naiview.com', logoUrl: 'https://naiview.com/brand/email-logo.png', address: '' };

type Pair = [part: string, en: string, hi: string];
const NAMES = { h: 'Heading', p: 'Text', small: 'Small text', button: 'Button', button2: 'Second link', code: 'Code', facts: 'Facts', notice: 'Notice', quote: 'Quote', steps: 'Steps', list: 'List', sign: 'Signed', divider: 'Line' } as const;

/** The two emails, part by part. The plain-text twin has the same words, with each link's address beside it. */
function pairs(key: EmailKey, values: unknown): Pair[] {
  const [en, hi] = (['en', 'hi'] as const).map((lang) => {
    const spec = specOf(key, () => values, ctx, lang);
    return { spec, parts: renderEmail(spec, ctx).text.split('\n\n').filter(Boolean) };
  });
  const body = en!.spec.blocks.map((b, i): Pair => {
    const other = hi!.spec.blocks[i]!;
    return [NAMES[b.kind], b.kind === 'h' ? b.text : en!.parts[i]!, other.kind === 'h' ? other.text : hi!.parts[i]!];
  });
  const label: Pair[] = en!.spec.label ? [['Label', en!.spec.label, hi!.spec.label!]] : [];
  const why: Pair[] = en!.spec.why ? [['Why you got this', en!.spec.why, hi!.spec.why!]] : [];
  return [['Subject', en!.spec.subject, hi!.spec.subject], ['Inbox line', en!.spec.preheader, hi!.spec.preheader], ...label, ...body, ...why];
}

const cell = (s: string) => s.replace(/https:\/\/naiview\.com/g, '').replace(/[\\|*_`[\]<>]/g, (c) => `\\${c}`).replace(/\n/g, '<br>');
const table = (rows: Pair[]) => ['| | English | हिंदी |', '| --- | --- | --- |', ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`)].join('\n');

/** The words around every email come from the layout: one email of each kind shows them. */
function footers(keys: EmailKey[]): Pair[] {
  const seen = new Map<string, Pair>();
  for (const key of keys) {
    const [en, hi] = (['en', 'hi'] as const).map((lang) => {
      const spec = specOf(key, () => EMAILS[key].sample, ctx, lang);
      const parts = renderEmail(spec, ctx).text.split('\n\n').filter(Boolean);
      return { stream: spec.stream, parts: parts.slice(parts.indexOf('—') + 1, -1).map((line) => line.replace(/: https:.*$/, '')) };
    });
    if (!EMAILS[key].build(EMAILS[key].sample as never, ctx).why) en!.parts.slice(0, 1).forEach((line) => seen.set(line, [`Why (${en!.stream})`, line, hi!.parts[0]!]));
    en!.parts.slice(1).forEach((line, i) => seen.set(line, ['Footer link', line, hi!.parts[i + 1]!]));
  }
  return [...seen.values()];
}

export function hindiEmailsDoc(): string {
  const keys = (Object.keys(EMAILS) as EmailKey[]).filter(hasHindi);
  const out = [
    '# Hindi emails, beside the English',
    'Made by `npm run emails:hindi` from the code that sends the emails. Don’t edit it here: change `src/views/email/hi`, then run it again.',
    `${keys.length} emails have Hindi. Any other email goes out in English. Please check that the Hindi says what the English says, sounds natural, and keeps every warning exact. Links show their address in brackets. Names, numbers and dates are samples; a real email writes its dates in Hindi.`,
    '“Also” rows are the words that change in other cases, such as an appeal against a ban instead of a lock.',
    `Emails about accounts, privacy and legal notices (B and L) end with this line in Hindi: “${ENGLISH_APPLIES}” (“If the Hindi and the English differ, only the English version of this email applies.”)`,
    '## Around every email',
    table(footers(keys)),
  ];
  for (const g of Object.keys(GROUPS) as (keyof typeof GROUPS)[]) {
    const mine = keys.filter((k) => EMAILS[k].group === g);
    if (mine.length) out.push(`## ${g}. ${GROUPS[g]}`);
    for (const key of mine) {
      const [first, ...rest] = variantsOf(key).map((v) => pairs(key, v));
      const known = new Set(first!.map((r) => r.join('\u0000')));
      const also = rest.flat().filter((r) => !known.has(r.join('\u0000')) && known.add(r.join('\u0000')));
      out.push(`### ${key} ${EMAILS[key].name}`, table([...first!, ...also.map(([part, en, hi]): Pair => [`Also: ${part.toLowerCase()}`, en, hi])]));
    }
  }
  out.push('## Fixed phrases', 'Reasons, roles and labels our code puts into the emails above. Some are written to fit the middle of a sentence.', table(Object.entries(PHRASES).map(([en, hi]): Pair => ['', en, hi])));
  return `${out.join('\n\n')}\n`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  writeFileSync(DOC, hindiEmailsDoc());
  console.log(`wrote ${DOC}`);
}
