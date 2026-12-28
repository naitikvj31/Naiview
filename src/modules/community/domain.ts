/** Questions and answers on product pages and in the community (C26 to C28): limits, rules, reasons and page words. Pure functions only. */
import type { FieldError } from '../../platform/forms';
import { charCount, containsContactDetails, jaccard, mostlyCapitals, num, plural, shingles, tidyText } from '../../platform/text';
import type { PostKind, RemoveReason, ReportReason } from './tables';

/** Checked on the server; the forms show the same numbers. Daily limits count any 24 hours, removed posts included. */
export const QA = {
  questionMin: 15,
  questionMax: 200,
  detailsMax: 1000,
  answerMin: 20,
  answerMax: 2000,
  questionsPerDay: 5,
  answersPerDay: 20,
  reportsPerDay: 10,
  noteMax: 1000,
  perPage: 20,
  /** A new account posts less at first, so throwaway accounts can't flood the pages. */
  newDays: 7,
  newQuestionsPerDay: 2,
  newAnswersPerDay: 5,
  /** The same words again within this many days are a copy. */
  copyDays: 30,
  choicesMin: 2,
  choicesMax: 5,
  choiceChars: 60,
  votesPerDay: 20,
  /** Under this many votes a poll shows no counts: they could tell who voted for what. */
  votesShown: 5,
} as const;

const DAY = 86_400_000;
export const isNewAccount = (createdAt: Date, now: Date): boolean => now.getTime() - createdAt.getTime() < QA.newDays * DAY;

/** How many posts of this kind the account may make in 24 hours, and what we say past that. */
export function dailyLimit(kind: PostKind, isNew: boolean): { most: number; message: string } {
  const most = kind === 'question' ? (isNew ? QA.newQuestionsPerDay : QA.questionsPerDay) : isNew ? QA.newAnswersPerDay : QA.answersPerDay;
  const what = kind === 'question' ? `ask ${most} questions` : `post ${most} answers`;
  return { most, message: isNew ? `In its first ${QA.newDays} days an account can ${what} in 24 hours. Try again later.` : `You can ${what} in 24 hours. Try again later.` };
}

/** Whether the person already posted these words, give or take a few. */
export function isCopy(body: string, earlier: string[]): boolean {
  const flat = (s: string) => (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ');
  const [mine, words] = [flat(body), shingles(body)];
  return earlier.some((e) => flat(e) === mine || jaccard(words, shingles(e)) >= 0.8);
}

export type Checked<T> = { ok: true; value: T } | { ok: false; errors: FieldError[] };

/** The review form's text rules, with this form's words. */
function textRule(field: string, value: string, min: number, max: number, tooShort: string, what: 'Questions' | 'Answers'): FieldError | null {
  const n = charCount(value);
  if (n < min) return { field, message: tooShort };
  if (n > max) return { field, message: `Keep this under ${num(max)} characters. It has ${num(n)}.` };
  if (containsContactDetails(value)) return { field, message: `Remove phone numbers, email addresses and links. ${what} are public.` };
  if (mostlyCapitals(value)) return { field, message: 'Write in normal sentences, not mostly capital letters.' };
  return null;
}

export interface QuestionForm {
  question: string;
  details: string;
  anonymous: boolean;
}
export const NO_QUESTION: QuestionForm = { question: '', details: '', anonymous: false };

export function checkQuestion(f: QuestionForm): Checked<{ body: string; details: string }> {
  // One line: it is the page's heading and title.
  const body = tidyText(f.question).replace(/\s*\n\s*/g, ' ');
  const details = tidyText(f.details);
  const errors = [
    textRule('question', body, QA.questionMin, QA.questionMax, `Write your question in at least ${QA.questionMin} characters.`, 'Questions'),
    details ? textRule('details', details, 0, QA.detailsMax, '', 'Questions') : null,
  ].filter((e): e is FieldError => e !== null);
  return errors.length ? { ok: false, errors } : { ok: true, value: { body, details } };
}

/** One choice a line. Empty means no poll. */
export function checkChoices(typed: string): Checked<string[] | null> {
  const lines = tidyText(typed).split('\n').map((x) => x.trim()).filter(Boolean);
  if (!lines.length) return { ok: true, value: null };
  const no = (message: string): Checked<string[] | null> => ({ ok: false, errors: [{ field: 'choices', message }] });
  if (lines.length < QA.choicesMin || lines.length > QA.choicesMax) return no(`Write ${QA.choicesMin} to ${QA.choicesMax} choices, one on each line.`);
  if (new Set(lines.map((x) => x.toLowerCase())).size < lines.length) return no('Make each choice different.');
  for (const line of lines) {
    const e = textRule('choices', line, 1, QA.choiceChars, '', 'Questions');
    if (e) return { ok: false, errors: [e] };
  }
  return { ok: true, value: lines };
}

/** Votes for each choice, or null while there are too few to show. */
export function tallyVotes(choices: number, counts: { choice: number; n: number }[]): { total: number; each: number[] } | null {
  const each = Array.from({ length: choices }, (_, i) => counts.find((c) => c.choice === i)?.n ?? 0);
  const total = each.reduce((a, b) => a + b, 0);
  return total >= QA.votesShown ? { total, each } : null;
}

/** The note under a form: a name may end in its own full stop. */
export const shownAs = (name: string, line: string | null): string => `Shown under the name ${line ? `${name}, marked “${line}”` : name.replace(/\.$/, '')}. No phone numbers, emails or links.`;

export function checkAnswer(answer: string): Checked<string> {
  const body = tidyText(answer);
  const e = textRule('answer', body, QA.answerMin, QA.answerMax, `Write your answer in at least ${QA.answerMin} characters.`, 'Answers');
  return e ? { ok: false, errors: [e] } : { ok: true, value: body };
}

export const REPORT_REASONS: [ReportReason, string][] = [
  ['spam', 'Advertising or spam'],
  ['personal', 'It shares someone’s personal details'],
  ['abuse', 'Threats, hate or harassment'],
  ['off_topic', 'It isn’t about this product or topic'],
  ['other', 'It breaks another of our guidelines'],
];

export function checkReport(reason: string): Checked<ReportReason> {
  const found = REPORT_REASONS.find(([k]) => k === reason)?.[0];
  return found ? { ok: true, value: found } : { ok: false, errors: [{ field: 'reason', message: 'Choose what’s wrong with it.' }] };
}

/** Why a moderator took a post down: the desk's words, and the end of C28's "because…" sentence. */
export const REMOVE_REASONS: [RemoveReason, string, string][] = [
  ['spam', 'Advertising or spam', 'it advertised something, which our guidelines don’t allow.'],
  ['personal', 'Someone’s personal details', 'it shared someone’s personal details.'],
  ['abuse', 'Threats, hate or harassment', 'it attacked or threatened someone.'],
  ['off_topic', 'Not about the product or topic', 'it wasn’t about what it was posted under.'],
  ['conflict', 'For a business, without saying so', 'it was written for a business without saying so.'],
];
export const removeReasonText = (r: RemoveReason): string => REMOVE_REASONS.find(([k]) => k === r)?.[2] ?? 'it broke our guidelines.';
export const removeReasonLabel = (r: RemoveReason): string => REMOVE_REASONS.find(([k]) => k === r)?.[1] ?? 'Our guidelines';

export interface RemoveForm {
  reason: string;
  note: string;
}
export const NO_REMOVE: RemoveForm = { reason: '', note: '' };

export function checkRemove(f: RemoveForm): Checked<{ reason: RemoveReason; note: string }> {
  const reason = REMOVE_REASONS.find(([k]) => k === f.reason)?.[0];
  const note = tidyText(f.note);
  const errors: FieldError[] = [];
  if (!reason) errors.push({ field: 'reason', message: 'Choose why it’s coming down. The writer reads it.' });
  if (charCount(note) > QA.noteMax) errors.push({ field: 'note', message: `Keep the note under ${num(QA.noteMax)} characters.` });
  return errors.length || !reason ? { ok: false, errors } : { ok: true, value: { reason, note } };
}

/** Ids in addresses: 8 letters and digits from randomId's alphabet. */
export const isPostId = (v: string | undefined): v is string => typeof v === 'string' && /^[0-9abcdefghjkmnpqrstvwxyz]{8}$/.test(v);
export const postRef = (kind: PostKind, publicId: string): string => `${kind === 'question' ? 'Q' : 'A'}-${publicId.toUpperCase()}`;

// ---- Page words (section 87: titles 30 to 60 characters with the suffix, descriptions up to 155) ----------------

const SUFFIX = ' | NaiView';
const TITLE_MIN = 30;
const TITLE_MAX = 60;
const DESC_MAX = 155;

/** Cuts at a word boundary to fit `max`, with an ellipsis when it cuts. */
export function cut(text: string, max: number): string {
  const line = text.replace(/\s+/g, ' ').trim();
  if (line.length <= max) return line;
  const head = line.slice(0, max - 1);
  const space = head.lastIndexOf(' ');
  return `${(space > max * 0.6 ? head.slice(0, space) : head).trimEnd()}…`;
}

function pickTitle(options: string[]): string {
  const room = TITLE_MAX - SUFFIX.length;
  return (options.find((t) => t.length + SUFFIX.length >= TITLE_MIN && t.length <= room) ?? cut(options[0] ?? 'Questions', room)) + SUFFIX;
}

export function listTitle(product: string, page: number): string {
  const note = page > 1 ? ` (page ${page})` : '';
  return pickTitle([`${product} questions and answers${note}`, `${product} questions${note}`, `Questions about ${product}${note}`, `${cut(product, 30)} questions${note}`]);
}

export function listDescription(product: string, company: string, questions: number): string {
  return cut(
    questions
      ? `Read ${plural(questions, 'question')} about ${product} by ${company} and ${questions === 1 ? 'its' : 'their'} answers, or ask your own before you buy.`
      : `No questions about ${product} by ${company} yet. Ask yours on NaiView, and other members can answer it.`,
    DESC_MAX,
  );
}

export function questionTitle(question: string, product: string): string {
  const room = TITLE_MAX - SUFFIX.length;
  const left = room - product.length - 2;
  return pickTitle([`${product}: ${question}`, ...(left >= 20 ? [`${product}: ${cut(question, left)}`] : []), cut(question, room), `Question about ${product}: ${question}`]);
}

/** `top` is the answer that helped, else the first one. */
export function questionDescription(product: string, company: string, answers: number, top: string | null): string {
  if (!answers || !top) return cut(`A question about ${product} by ${company}. No answers yet: if you use it, share what you know.`, DESC_MAX);
  const lead = `${plural(answers, 'answer')} to this question about ${product} by ${company}.`;
  const room = DESC_MAX - lead.length - 3;
  return room >= 20 ? `${lead} “${cut(top, room)}”` : cut(lead, DESC_MAX);
}

/** Search engines list a page only when it has something to read. The hub and category pages need a few answered questions. */
export const INDEX = { list: (questions: number) => questions > 0, question: (answers: number) => answers > 0, topic: (answered: number) => answered >= 3 };

// ---- The community: questions about a category or a need ----

export const COMMUNITY_PATH = '/community';
export const topicPath = (categorySlug: string): string => `${COMMUNITY_PATH}/topics/${categorySlug}`;

/** The question's words for its address; empty when it has no Latin letters or digits. */
function addressWords(question: string): string {
  const words = question.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return words.length <= 60 ? words : words.slice(0, 61).replace(/-[^-]*$/, '');
}
export const communityPath = (q: { publicId: string; body: string }): string => {
  const words = addressWords(q.body);
  return `${COMMUNITY_PATH}/${q.publicId}${words ? `-${words}` : ''}`;
};

export const hubTitle = (page: number): string => pickTitle([`Business software questions and answers${page > 1 ? ` (page ${page})` : ''}`, 'Business software questions']);
export const hubDescription = (questions: number): string =>
  cut(`Ask people who use business software what you want to know before you buy.${questions ? ` Read ${plural(questions, 'question')} and what members answered.` : ''}`, DESC_MAX);

export function topicTitle(category: string, page: number): string {
  const note = page > 1 ? ` (page ${page})` : '';
  return pickTitle([`${category} questions and answers${note}`, `${category} questions${note}`, `Questions about ${category}${note}`, `${cut(category, 30)} questions${note}`]);
}
export const topicDescription = (listName: string, questions: number): string =>
  cut(
    questions
      ? `Read ${plural(questions, 'question')} about ${listName} and what members answered, or ask your own before you choose.`
      : `No questions about ${listName} yet. Ask yours on NaiView, and other members can answer it.`,
    DESC_MAX,
  );

export function communityTitle(question: string, category: string): string {
  const room = TITLE_MAX - SUFFIX.length;
  return pickTitle([question, `${question} (${category})`, cut(question, room), `Question about ${category}: ${question}`]);
}
export function communityDescription(listName: string, answers: number, top: string | null): string {
  if (!answers || !top) return cut(`A question about ${listName} on NaiView. No answers yet: if you know, share what works for you.`, DESC_MAX);
  const lead = `${plural(answers, 'answer')} from NaiView members to this question about ${listName}.`;
  const room = DESC_MAX - lead.length - 3;
  return room >= 20 ? `${lead} “${cut(top, room)}”` : cut(lead, DESC_MAX);
}

/** "Patang CRM, Saral Sales" as the names typed, without repeats. */
export function namesTyped(text: string): string[] {
  const out = new Map<string, string>();
  for (const part of tidyText(text).split(/[,\n]/)) {
    const name = part.trim();
    if (name && !out.has(name.toLowerCase())) out.set(name.toLowerCase(), name);
  }
  return [...out.values()];
}

// ---- Structured data -------------------------------------------------------------------------------------------

export interface LdAnswer {
  text: string;
  at: Date;
  author: string;
  url: string;
}

/** schema.org QAPage: the question, its answer count, the answer that helped and the others. */
export function qaPageLd(q: { name: string; text: string; at: Date; author: string; url: string }, answers: LdAnswer[], accepted: LdAnswer | null) {
  const answer = (a: LdAnswer) => ({ '@type': 'Answer', text: a.text, datePublished: a.at.toISOString(), url: a.url, author: { '@type': 'Person', name: a.author } });
  const others = answers.filter((a) => a !== accepted);
  return {
    '@context': 'https://schema.org',
    '@type': 'QAPage',
    mainEntity: {
      '@type': 'Question',
      name: q.name,
      text: q.text,
      answerCount: answers.length,
      datePublished: q.at.toISOString(),
      author: { '@type': 'Person', name: q.author },
      url: q.url,
      ...(accepted ? { acceptedAnswer: answer(accepted) } : {}),
      ...(others.length ? { suggestedAnswer: others.map(answer) } : {}),
    },
  };
}

export function breadcrumbLd(site: string, items: { name: string; path: string }[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it.name, item: site + it.path })),
  };
}

/** The line beside a writer's name: from the business, or from someone with a live review of the product. */
export function standingLine(a: { fromBusiness: boolean; reviewed: boolean }, names: { company: string; product: string }): string | null {
  if (a.fromBusiness) return `Answer from ${names.company}`;
  return a.reviewed ? `Reviewed ${names.product}` : null;
}

/** The same line on a category question: the writer's company always shows, with a product there or not. */
export function companyLine(a: { vendorId: string | null; company: string | null }): string | null {
  if (!a.company) return null;
  return a.vendorId ? `Answer from ${a.company}` : `Works at ${a.company}`;
}
