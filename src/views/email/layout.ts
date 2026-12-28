/**
 * The email design system (blueprint section 91). Every NaiView email is one spec rendered here, to HTML and to plain
 * text. The canvas designs are made from this same code (scripts/email-designs.ts), so design and code can't drift.
 *
 * Email clients are not browsers: layout is tables, every style is inline, nothing depends on <style> (Gmail may drop
 * it), images are optional, and no script runs. <style> only adds the phone padding and dark mode where it is kept.
 */

import type { Lang } from '../../platform/deps';

type Tone = 'info' | 'ok' | 'warn' | 'bad';

export type Block =
  | { kind: 'h'; text: string }
  /** A paragraph. `**bold**` and `[label](https://…)` are the only markup; everything else is escaped. */
  | { kind: 'p'; text: string }
  | { kind: 'small'; text: string }
  | { kind: 'button'; label: string; href: string }
  /** A quieter second choice, shown as a plain link under the main button. */
  | { kind: 'button2'; label: string; href: string }
  | { kind: 'code'; code: string }
  | { kind: 'facts'; rows: [string, string][] }
  | { kind: 'notice'; tone: Tone; text: string }
  | { kind: 'quote'; stars?: number; title?: string; body: string; by?: string }
  | { kind: 'steps'; items: string[] }
  | { kind: 'list'; items: string[] }
  | { kind: 'sign'; text: string }
  | { kind: 'divider' };

/** Who sends it and why the reader gets it. Section 91, "Rules for every email". */
type Stream = 'security' | 'account' | 'trust' | 'invite' | 'business' | 'billing' | 'support' | 'team' | 'news';

export interface EmailSpec {
  /** Inventory id, such as A01. */
  id: string;
  stream: Stream;
  lang?: Lang;
  subject: string;
  /** The grey line inboxes show after the subject. */
  preheader: string;
  /** Replaces the stream's label at the top right, for example a support case number. */
  label?: string;
  /** Invites only: the business NaiView writes for. */
  business?: string;
  /** Optional emails carry a one-click way to stop them. */
  unsubscribeHref?: string;
  /** Replaces the stream's "why you got this" line in the footer. */
  why?: string;
  blocks: Block[];
}

/** Comes from config, never from a person: the layout trusts it. */
export interface EmailContext {
  siteUrl: string;
  /** The staff console, for NaiView team emails. */
  adminUrl: string;
  logoUrl: string;
  /** Postal address in the footer (anti-spam laws ask for one). */
  address: string;
}

export interface RenderedEmail {
  from: string;
  subject: string;
  html: string;
  text: string;
}

/** Design-only switches for the canvas: how a phone or dark mode shows the email. Real emails never set them. */
export interface PreviewOptions {
  phone?: boolean;
  dark?: boolean;
}

/** Letter-spacing pulls Hindi letters apart at the line that joins them, so only Latin text gets it. */
const tight = (lang: Lang, by: string): string => (lang === 'hi' ? '' : `;letter-spacing:${by}`);

const FONT = "Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const FONT_HI = "'Noto Sans Devanagari',Mangal,Inter,-apple-system,'Segoe UI',Roboto,Arial,sans-serif";
const FONTS: Record<Lang, string> = { en: FONT, hi: FONT_HI };
const MONO = "'SFMono-Regular',Menlo,Consolas,'Liberation Mono',monospace";

/**
 * Colours from public/assets/app.css. The email is one white column: no grey frame, no card. Dark values are what the
 * dark-mode rules switch to. Tone colours are only ever thin rules beside text, never text or fills.
 */
const LIGHT = {
  page: '#FFFFFF', ink: '#101828', body: '#344054', slate: '#475467', muted: '#667085', line: '#EAECF0', field: '#D0D5DD',
  teal: '#0F5F5C', onTeal: '#FFFFFF', soft: '#F2F4F7', star: '#B54708',
  info: '#175CD3', ok: '#079455', warn: '#DC6803', bad: '#D92D20',
};
const DARK: typeof LIGHT = {
  page: '#0C111D', ink: '#F5F5F6', body: '#CECFD2', slate: '#B9BBC0', muted: '#94969C', line: '#1F242F', field: '#475467',
  teal: '#5FC7C1', onTeal: '#0C111D', soft: '#161B26', star: '#FDB022',
  info: '#53B1FD', ok: '#47CD89', warn: '#FDB022', bad: '#F97066',
};

/** For the contrast test. */
export const COLORS = { light: LIGHT, dark: DARK };

interface StreamInfo {
  sender: string;
  address: string;
  label: string;
  why: string;
}

const ADDRESSES: Record<Stream, [string, string]> = {
  security: ['NaiView', 'account@naiview.com'],
  account: ['NaiView', 'account@naiview.com'],
  trust: ['NaiView Trust team', 'trust@naiview.com'],
  invite: ['', 'invites@invite.naiview.com'],
  business: ['NaiView', 'hello@naiview.com'],
  billing: ['NaiView Billing', 'billing@naiview.com'],
  support: ['NaiView Support', 'support@naiview.com'],
  team: ['NaiView Team', 'team@naiview.com'],
  news: ['NaiView', 'hello@naiview.com'],
};

/** The words the layout itself adds, in each language. Template text comes from the template. */
const WORDS = {
  en: {
    label: {
      security: 'Security', account: 'Your account', trust: 'Trust team', invite: 'for {b}', business: 'For businesses',
      billing: 'Billing', support: 'Support', team: 'Staff only', news: 'News',
    } satisfies Record<Stream, string>,
    why: {
      security: 'Security emails like this one can’t be turned off.',
      account: 'You get this because you have a NaiView account.',
      trust: 'Emails from our Trust team can’t be turned off.',
      invite: '{b} asked us to invite you because you’ve used their product. We publish your review whether it’s good or bad.',
      business: 'You get this because you manage a business page on NaiView.',
      billing: 'A record of a payment on your NaiView account.',
      support: 'Reply to this email to add anything to your case.',
      team: 'For NaiView staff only. Please don’t forward it.',
      news: 'You get this because you asked for NaiView news.',
    } satisfies Record<Stream, string>,
    howWeCheck: 'How NaiView checks reviews',
    privacy: 'Privacy',
    unsubscribe: 'Unsubscribe',
    stopInvites: 'Stop review invites',
    aBusiness: 'a business',
  },
  hi: {
    label: {
      security: 'सुरक्षा', account: 'आपका अकाउंट', trust: 'ट्रस्ट टीम', invite: '{b} के लिए', business: 'बिज़नेस के लिए',
      billing: 'बिलिंग', support: 'सपोर्ट', team: 'सिर्फ़ स्टाफ़', news: 'न्यूज़',
    },
    why: {
      security: 'सुरक्षा वाले ऐसे ईमेल बंद नहीं किए जा सकते।',
      account: 'NaiView पर आपका अकाउंट है, इसलिए यह ईमेल मिला।',
      trust: 'हमारी ट्रस्ट टीम के ईमेल बंद नहीं किए जा सकते।',
      invite: 'आपने {b} का प्रोडक्ट इस्तेमाल किया है, इसलिए उन्होंने हमसे आपको यह इनवाइट भेजने को कहा। रिव्यू अच्छा हो या बुरा, हम उसे पब्लिश करते हैं।',
      business: 'आप NaiView पर एक बिज़नेस पेज संभालते हैं, इसलिए यह ईमेल मिला।',
      billing: 'यह आपके NaiView अकाउंट के पेमेंट का रिकॉर्ड है।',
      support: 'अपने केस में कुछ जोड़ना हो, तो इसी ईमेल का जवाब दें।',
      team: 'सिर्फ़ NaiView स्टाफ़ के लिए। कृपया फ़ॉरवर्ड न करें।',
      news: 'आपने NaiView की न्यूज़ माँगी थी, इसलिए यह ईमेल मिला।',
    },
    howWeCheck: 'NaiView रिव्यू कैसे जाँचता है',
    privacy: 'प्राइवेसी',
    unsubscribe: 'ये ईमेल बंद करें',
    stopInvites: 'रिव्यू इनवाइट बंद करें',
    aBusiness: 'एक बिज़नेस',
  },
} satisfies Record<'en' | 'hi', unknown>;

function words(spec: EmailSpec) {
  return WORDS[spec.lang ?? 'en'];
}

function streamInfo(spec: EmailSpec): StreamInfo {
  const w = words(spec);
  const b = spec.business ?? w.aBusiness;
  const [name, address] = ADDRESSES[spec.stream];
  return {
    sender: spec.stream === 'invite' ? `NaiView for ${b}` : name,
    address,
    label: w.label[spec.stream].replace('{b}', b),
    why: spec.why ?? w.why[spec.stream].replace('{b}', b),
  };
}

export function senderOf(spec: EmailSpec): string {
  const i = streamInfo(spec);
  return `${i.sender} <${i.address}>`;
}

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ESC[c]!);
}

/** Only http(s) links reach an href; anything else becomes "#" so a value can never run script. */
function safeHref(url: string): string {
  return /^https?:\/\//i.test(url) ? esc(url) : '#';
}

/**
 * Markup in paragraph text: **bold** and [label](https://…). A backslash makes the next markup character plain, which is
 * how templates put a person's words into a paragraph (md`…` in templates.ts): they can never become a link.
 */
const MD_ESCAPED = /\\([\\*[\]()])/g;
const PROTECT_BASE = 0xe000;
// Those characters in the text itself go first: restore would turn one typed into a name into a real "<", after escaping.
const protect = (t: string) => t.replace(/[\ue000-\ue0ff]/g, '').replace(MD_ESCAPED, (_, c: string) => String.fromCharCode(PROTECT_BASE + c.charCodeAt(0)));
const restore = (t: string) => t.replace(/[\ue000-\ue0ff]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - PROTECT_BASE));
const LINK = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;

/** Where the links a template wrote in this text go. A link someone typed into a value is not one. */
export const linksIn = (text: string): string[] => [...protect(text).matchAll(LINK)].map((m) => restore(m[2]!));

function inline(text: string, c: typeof LIGHT): string {
  const src = protect(text);
  const parts: string[] = [];
  let last = 0;
  for (const m of src.matchAll(LINK)) {
    parts.push(bold(esc(src.slice(last, m.index))));
    parts.push(`<a href="${safeHref(restore(m[2]!))}" class="nv-teal" style="color:${c.teal};text-decoration:underline;text-underline-offset:2px">${bold(esc(m[1]!))}</a>`);
    last = m.index + m[0].length;
  }
  parts.push(bold(esc(src.slice(last))));
  return restore(parts.join(''));
}

function bold(escaped: string): string {
  return escaped.replace(/\*\*(.+?)\*\*/g, '<strong style="font-weight:600">$1</strong>');
}

function plain(text: string): string {
  return restore(protect(text).replace(/\*\*(.+?)\*\*/g, '$1').replace(LINK, '$1 ($2)'));
}

function stars(n: number, c: typeof LIGHT, lang: Lang): string {
  const full = Math.max(0, Math.min(5, Math.round(n)));
  return `<span role="img" aria-label="${lang === 'hi' ? `5 में से ${full} स्टार` : `${full} of 5 stars`}" class="nv-star" style="color:${c.star};font-size:15px;letter-spacing:1px">${'★'.repeat(full)}<span class="nv-field" style="color:${c.field}">${'★'.repeat(5 - full)}</span></span>`;
}

function blockHtml(b: Block, c: typeof LIGHT, lang: Lang): string {
  const font = FONTS[lang];
  const text = (size: number, line: number, color: string, weight = 400) =>
    `font-family:${font};font-size:${size}px;line-height:${line}px;font-weight:${weight};color:${color}`;
  const table = (style: string, rows: string, cls = '') =>
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"${cls ? ` class="${cls}"` : ''} style="${style}">${rows}</table>`;
  switch (b.kind) {
    case 'h':
      return `<h1 class="nv-ink" style="margin:0 0 16px;${text(24, 32, c.ink, 700)}${tight(lang, '-0.3px')}">${esc(b.text)}</h1>`;
    case 'p':
      return `<p class="nv-body" style="margin:0 0 16px;${text(16, 26, c.body)}">${inline(b.text, c)}</p>`;
    case 'small':
      return `<p class="nv-slate" style="margin:0 0 16px;${text(14, 22, c.slate)}">${inline(b.text, c)}</p>`;
    case 'button':
      return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" class="nv-btn-t" style="margin:8px 0 20px"><tr><td class="nv-btn" style="border-radius:6px;background:${c.teal}"><a href="${safeHref(b.href)}" class="nv-btn-a" style="display:inline-block;padding:13px 24px;${text(15, 20, c.onTeal, 600)};text-decoration:none;border-radius:6px">${esc(b.label)}</a></td></tr></table>`;
    case 'button2':
      // A quieter second choice: a plain link, still a full 40 px to tap.
      return `<p style="margin:-8px 0 20px"><a href="${safeHref(b.href)}" class="nv-teal nv-btn2" style="display:inline-block;padding:10px 0;${text(15, 20, c.teal, 600)};text-decoration:none">${esc(b.label)} &rarr;</a></p>`;
    case 'code':
      return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px"><tr><td class="nv-soft nv-ink" style="padding:16px 24px;background:${c.soft};border-radius:8px;font-family:${MONO};font-size:34px;line-height:40px;font-weight:600;letter-spacing:10px;color:${c.ink}">${esc(b.code)}</td></tr></table>`;
    case 'facts':
      return table(
        `margin:4px 0 24px;border-bottom:1px solid ${c.line}`,
        b.rows
          .map(
            ([k, v]) =>
              `<tr><td class="nv-muted nv-line" style="padding:12px 16px 12px 0;width:36%;vertical-align:top;border-top:1px solid ${c.line};${text(14, 22, c.muted)}">${esc(k)}</td><td class="nv-ink nv-line" style="padding:12px 0;vertical-align:top;border-top:1px solid ${c.line};${text(15, 22, c.ink, 500)}">${esc(v)}</td></tr>`,
          )
          .join(''),
        'nv-line',
      );
    case 'notice':
      return table('margin:4px 0 24px', `<tr><td class="nv-ink nv-${b.tone}" style="padding:2px 0 2px 16px;border-left:3px solid ${c[b.tone]};${text(15, 24, c.ink)}">${inline(b.text, c)}</td></tr>`);
    case 'quote':
      return table(
        'margin:4px 0 24px',
        `<tr><td class="nv-quote" style="padding:2px 0 2px 18px;border-left:3px solid ${c.teal}">${b.stars === undefined ? '' : `<div style="margin:0 0 6px">${stars(b.stars, c, lang)}</div>`}${
          b.title ? `<div class="nv-ink" style="margin:0 0 6px;${text(16, 24, c.ink, 600)}">${esc(b.title)}</div>` : ''
        }<div class="nv-body" style="${text(15, 24, c.body)}">${esc(b.body)}</div>${b.by ? `<div class="nv-muted" style="margin:8px 0 0;${text(13, 20, c.muted)}">${esc(b.by)}</div>` : ''}</td></tr>`,
      );
    case 'steps':
      return table(
        'margin:0 0 12px',
        b.items
          .map(
            (item, i) =>
              `<tr><td class="nv-teal" style="width:28px;padding:0 0 12px;vertical-align:top;${text(16, 26, c.teal, 700)}">${i + 1}.</td><td class="nv-body" style="padding:0 0 12px;vertical-align:top;${text(16, 26, c.body)}">${inline(item, c)}</td></tr>`,
          )
          .join(''),
      );
    case 'list':
      return table(
        'margin:0 0 12px',
        b.items
          .map(
            (item) =>
              `<tr><td class="nv-teal" style="width:22px;padding:0 0 10px;vertical-align:top;${text(16, 26, c.teal, 700)}">&bull;</td><td class="nv-body" style="padding:0 0 10px;vertical-align:top;${text(16, 26, c.body)}">${inline(item, c)}</td></tr>`,
          )
          .join(''),
      );
    case 'sign':
      // Reference numbers such as "Decision D-5K1W" never break across lines.
      return `<p class="nv-muted" style="margin:24px 0 16px;${text(14, 22, c.muted)}">${b.text
        .split(' · ')
        .map((part) => `<span style="white-space:nowrap">${esc(part)}</span>`)
        .join(' · ')}</p>`;
    case 'divider':
      return `<div class="nv-rule" style="height:1px;line-height:1px;font-size:1px;background:${c.line};margin:8px 0 24px">&#8202;</div>`;
  }
}

function blockText(b: Block): string {
  switch (b.kind) {
    case 'h':
      return b.text.toUpperCase();
    case 'p':
    case 'small':
    case 'sign':
      return plain(b.text);
    case 'button':
    case 'button2':
      return `${b.label}: ${b.href}`;
    case 'code':
      return b.code;
    case 'facts':
      return b.rows.map(([k, v]) => `${k}: ${v}`).join('\n');
    case 'notice':
      return plain(b.text);
    case 'quote':
      return [b.stars === undefined ? '' : `${'★'.repeat(b.stars)}${'☆'.repeat(5 - b.stars)}`, b.title ? `"${b.title}"` : '', b.body, b.by ? `— ${b.by}` : '']
        .filter(Boolean)
        .join('\n');
    case 'steps':
      return b.items.map((t, i) => `${i + 1}. ${plain(t)}`).join('\n');
    case 'list':
      return b.items.map((t) => `- ${plain(t)}`).join('\n');
    case 'divider':
      return '---';
  }
}

function footerLinks(spec: EmailSpec, ctx: EmailContext): [string, string][] {
  const w = words(spec);
  const links: [string, string][] = [
    [w.howWeCheck, `${ctx.siteUrl}/trust/how-we-check`],
    [w.privacy, `${ctx.siteUrl}/privacy`],
  ];
  if (spec.unsubscribeHref) links.push([spec.stream === 'invite' ? w.stopInvites : w.unsubscribe, spec.unsubscribeHref]);
  return links;
}

/** Dark mode and the phone layout, for clients that keep <style>. The inline styles alone already read well. */
function headStyle(): string {
  const d = DARK;
  return `<style>
@media (max-width:620px){
.nv-outer{padding:24px 20px!important}
.nv-btn-t{width:100%!important}
.nv-btn-a{display:block!important;text-align:center!important}
}
@media (prefers-color-scheme:dark){
body,.nv-page{background:${d.page}!important}
.nv-ink{color:${d.ink}!important}
.nv-body{color:${d.body}!important}
.nv-slate{color:${d.slate}!important}
.nv-muted{color:${d.muted}!important}
.nv-teal{color:${d.teal}!important}
.nv-line{border-color:${d.line}!important}
.nv-rule{background:${d.line}!important}
.nv-soft{background:${d.soft}!important}
.nv-btn{background:${d.teal}!important}
.nv-btn-a{color:${d.onTeal}!important}
.nv-quote{border-left-color:${d.teal}!important}
.nv-star{color:${d.star}!important}
.nv-field{color:${d.field}!important}
.nv-info{border-left-color:${d.info}!important}
.nv-ok{border-left-color:${d.ok}!important}
.nv-warn{border-left-color:${d.warn}!important}
.nv-bad{border-left-color:${d.bad}!important}
}
</style>`;
}

/**
 * The email's body: a header with the logo and who is writing, the message, and a footer. Every style is inline.
 * `renderEmail` wraps it in a document; the canvas shows it as it is.
 */
export function renderBody(spec: EmailSpec, ctx: EmailContext, preview: PreviewOptions = {}): string {
  const c = preview.dark ? DARK : LIGHT;
  const lang = spec.lang ?? 'en';
  const font = FONTS[lang];
  const info = streamInfo(spec);
  const label = spec.label ?? info.label;
  const outer = preview.phone ? '24px 20px' : '40px 24px';
  const t = (size: number, line: number, color: string, weight = 400) =>
    `font-family:${font};font-size:${size}px;line-height:${line}px;font-weight:${weight};color:${color}`;
  const links = footerLinks(spec, ctx)
    .map(([k, href]) => `<a href="${safeHref(href)}" class="nv-slate" style="color:${c.slate};text-decoration:underline;text-underline-offset:2px">${esc(k)}</a>`)
    .join(' &nbsp;&middot;&nbsp; ');
  const html = spec.blocks.map((b) => blockHtml(b, c, lang)).join('\n');
  return `<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all">${esc(spec.preheader)}${'&#8199;&#847;'.repeat(40)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="nv-page" style="background:${c.page}">
<tr><td align="center" class="nv-outer" style="padding:${outer}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="nv-main" style="max-width:560px">
<tr><td class="nv-line" style="padding:0 0 20px;border-bottom:1px solid ${c.line}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="vertical-align:middle"><a href="${safeHref(ctx.siteUrl)}" style="text-decoration:none"><img src="${esc(ctx.logoUrl)}" width="28" height="28" alt="" style="display:inline-block;vertical-align:middle;border:0;border-radius:7px"><span class="nv-ink" style="display:inline-block;vertical-align:middle;margin-left:9px;${t(18, 28, c.ink, 700)};letter-spacing:-0.2px">Nai<span class="nv-teal" style="color:${c.teal}">View</span></span></a></td>
<td align="right" class="nv-muted" style="vertical-align:middle;${t(12, 16, c.muted, 600)}${tight(lang, '0.6px')};text-transform:uppercase">${esc(label)}</td>
</tr></table>
</td></tr>
<tr><td style="padding:32px 0 8px">
${html}
</td></tr>
<tr><td class="nv-line" style="padding:24px 0 0;border-top:1px solid ${c.line}">
<p class="nv-muted" style="margin:0 0 12px;${t(13, 20, c.muted)}">${esc(info.why)}</p>
<p style="margin:0 0 12px;${t(13, 20, c.slate)}">${links}</p>
<p class="nv-muted" style="margin:0;${t(13, 20, c.muted)}">NaiView &middot; ${esc(ctx.address)}</p>
</td></tr>
</table>
</td></tr>
</table>`;
}

/** Subjects end up in a mail header: control characters and line breaks never get there. */
function oneLine(s: string): string {
  // oxlint-disable-next-line no-control-regex -- removing control characters is the point
  return s.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
}

export function renderEmail(spec: EmailSpec, ctx: EmailContext): RenderedEmail {
  const lang = spec.lang ?? 'en';
  const subject = oneLine(spec.subject);
  const html = `<!doctype html>
<html lang="${lang}" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${esc(subject)}</title>
${headStyle()}
</head>
<body style="margin:0;padding:0;background:${LIGHT.page}">
${renderBody(spec, ctx)}
</body>
</html>`;
  const info = streamInfo(spec);
  const text = [
    ...spec.blocks.map(blockText),
    '',
    '—',
    info.why,
    ...footerLinks(spec, ctx).map(([k, href]) => `${k}: ${href}`),
    `NaiView · ${ctx.address}`,
  ].join('\n\n');
  return { from: senderOf(spec), subject, html, text };
}
