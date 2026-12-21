/**
 * The email design system (blueprint section 91). Every NaiView email is one spec rendered here, to HTML and to plain
 * text. The canvas designs are made from this same code (scripts/email-designs.ts), so design and code can't drift.
 *
 * Email clients are not browsers: layout is tables, every style is inline, nothing depends on <style> (Gmail may drop
 * it), images are optional, and no script runs. <style> only adds the phone padding and dark mode where it is kept.
 */

type Tone = 'info' | 'ok' | 'warn' | 'bad';

export type Block =
  | { kind: 'h'; text: string }
  /** A paragraph. `**bold**` and `[label](https://…)` are the only markup; everything else is escaped. */
  | { kind: 'p'; text: string }
  | { kind: 'small'; text: string }
  | { kind: 'button'; label: string; href: string }
  /** A secondary action, shown as an outlined button under the primary one. */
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
  lang?: 'en' | 'hi';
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

const FONT = "Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const FONT_HI = "'Noto Sans Devanagari',Mangal,Inter,-apple-system,'Segoe UI',Roboto,Arial,sans-serif";
const MONO = "'SFMono-Regular',Menlo,Consolas,'Liberation Mono',monospace";

/** Colours from public/assets/app.css. Dark values are what the dark-mode rules switch to. */
const LIGHT = {
  page: '#F2F4F7', card: '#FFFFFF', line: '#E4E7EC', ink: '#101828', slate: '#475467', muted: '#667085',
  teal: '#0F5F5C', tealSoft: '#E6F2F1', star: '#B54708', soft: '#F7F8FA', field: '#D0D5DD', onTeal: '#FFFFFF',
  info: '#EFF8FF', ok: '#ECFDF3', warn: '#FFFAEB', bad: '#FEF3F2',
};
const DARK: typeof LIGHT = {
  page: '#0C111D', card: '#161B26', line: '#333741', ink: '#F5F5F6', slate: '#CECFD2', muted: '#94969C',
  teal: '#5FC7C1', tealSoft: '#0E3B39', star: '#FDB022', soft: '#1F242F', field: '#475467', onTeal: '#0C111D',
  info: '#102A56', ok: '#053321', warn: '#4E1D09', bad: '#55160C',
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
      billing: 'Billing', support: 'Support', team: 'NaiView team · internal', news: 'News',
    } satisfies Record<Stream, string>,
    why: {
      security: 'This email is about the security of your NaiView account, so it can’t be turned off. NaiView never asks for a code or password by phone, chat or email.',
      account: 'This email is about your NaiView account.',
      trust: 'This email is about content you wrote or reported on NaiView, so it can’t be turned off.',
      invite: '{b} asked NaiView to invite you because you used its product. Your review is published whether it is good or bad.',
      business: 'You get this email because you manage a business page on NaiView.',
      billing: 'This is a record of money on your NaiView account, so it can’t be turned off.',
      support: 'Reply to this email to add to your case.',
      team: 'For NaiView staff only. Don’t forward it outside the team.',
      news: 'You get this because you asked for NaiView news.',
    } satisfies Record<Stream, string>,
    howWeCheck: 'How NaiView checks reviews',
    privacy: 'Privacy',
    unsubscribe: 'Unsubscribe',
    stopInvites: 'Stop review invites',
    aBusiness: 'a business',
    tone: { info: 'Note', ok: 'Done', warn: 'Check this', bad: 'Important' } satisfies Record<Tone, string>,
  },
  hi: {
    label: {
      security: 'सुरक्षा', account: 'आपका खाता', trust: 'ट्रस्ट टीम', invite: '{b} के लिए', business: 'बिज़नेस के लिए',
      billing: 'बिलिंग', support: 'सपोर्ट', team: 'NaiView टीम · आंतरिक', news: 'खबरें',
    },
    why: {
      security: 'यह ईमेल आपके NaiView खाते की सुरक्षा के बारे में है, इसलिए इसे बंद नहीं किया जा सकता। NaiView कभी भी फ़ोन, चैट या ईमेल पर कोड या पासवर्ड नहीं माँगता।',
      account: 'यह ईमेल आपके NaiView खाते के बारे में है।',
      trust: 'यह ईमेल NaiView पर आपके लिखे या रिपोर्ट किए गए कंटेंट के बारे में है, इसलिए इसे बंद नहीं किया जा सकता।',
      invite: '{b} ने NaiView से आपको आमंत्रित करने को कहा, क्योंकि आपने उसका प्रोडक्ट इस्तेमाल किया है। आपका रिव्यू प्रकाशित होगा, चाहे वह अच्छा हो या बुरा।',
      business: 'आपको यह ईमेल इसलिए मिला, क्योंकि आप NaiView पर एक बिज़नेस पेज संभालते हैं।',
      billing: 'यह आपके NaiView खाते के भुगतान का रिकॉर्ड है, इसलिए इसे बंद नहीं किया जा सकता।',
      support: 'अपने केस में कुछ जोड़ने के लिए इस ईमेल का जवाब दें।',
      team: 'सिर्फ़ NaiView स्टाफ़ के लिए। इसे टीम के बाहर फ़ॉरवर्ड न करें।',
      news: 'आपको यह इसलिए मिला, क्योंकि आपने NaiView की खबरें माँगी थीं।',
    },
    howWeCheck: 'NaiView रिव्यू कैसे जाँचता है',
    privacy: 'प्राइवेसी',
    unsubscribe: 'सदस्यता छोड़ें',
    stopInvites: 'रिव्यू आमंत्रण बंद करें',
    aBusiness: 'एक बिज़नेस',
    tone: { info: 'ध्यान दें', ok: 'हो गया', warn: 'जाँच लें', bad: 'ज़रूरी' },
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
const protect = (t: string) => t.replace(MD_ESCAPED, (_, c: string) => String.fromCharCode(PROTECT_BASE + c.charCodeAt(0)));
const restore = (t: string) => t.replace(/[\ue000-\ue0ff]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - PROTECT_BASE));
const LINK = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;

function inline(text: string, c: typeof LIGHT): string {
  const src = protect(text);
  const parts: string[] = [];
  let last = 0;
  for (const m of src.matchAll(LINK)) {
    parts.push(bold(esc(src.slice(last, m.index))));
    parts.push(`<a href="${safeHref(restore(m[2]!))}" style="color:${c.teal};text-decoration:underline">${bold(esc(m[1]!))}</a>`);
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

function stars(n: number, c: typeof LIGHT): string {
  const full = Math.max(0, Math.min(5, Math.round(n)));
  return `<span role="img" aria-label="${full} of 5 stars" style="color:${c.star};font-size:15px;letter-spacing:1px">${'★'.repeat(full)}<span style="color:${c.field}">${'★'.repeat(5 - full)}</span></span>`;
}

function blockHtml(b: Block, c: typeof LIGHT, font: string, tone: Record<Tone, string>): string {
  const text = (size: number, line: number, color: string, weight = 400) =>
    `font-family:${font};font-size:${size}px;line-height:${line}px;font-weight:${weight};color:${color}`;
  switch (b.kind) {
    case 'h':
      return `<h1 class="nv-ink" style="margin:0 0 16px;${text(22, 30, c.ink, 700)}">${esc(b.text)}</h1>`;
    case 'p':
      return `<p class="nv-ink" style="margin:0 0 16px;${text(15, 24, c.ink)}">${inline(b.text, c)}</p>`;
    case 'small':
      return `<p class="nv-slate" style="margin:0 0 16px;${text(13, 20, c.slate)}">${inline(b.text, c)}</p>`;
    case 'button':
      return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 16px"><tr><td class="nv-btn" style="border-radius:8px;background:${c.teal}"><a href="${safeHref(b.href)}" class="nv-btn-a" style="display:inline-block;padding:12px 22px;${text(15, 20, c.onTeal, 600)};text-decoration:none;border-radius:8px">${esc(b.label)}</a></td></tr></table>`;
    case 'button2':
      return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:-4px 0 16px"><tr><td class="nv-card nv-line" style="border-radius:8px;border:1px solid ${c.field};background:${c.card}"><a href="${safeHref(b.href)}" class="nv-ink nv-btn2" style="display:inline-block;padding:11px 21px;${text(15, 20, c.ink, 600)};text-decoration:none;border-radius:8px">${esc(b.label)}</a></td></tr></table>`;
    case 'code':
      return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 20px"><tr><td class="nv-soft" style="padding:14px 22px;background:${c.soft};border:1px solid ${c.line};border-radius:10px;font-family:${MONO};font-size:32px;line-height:40px;font-weight:700;letter-spacing:8px;color:${c.ink}">${esc(b.code)}</td></tr></table>`;
    case 'facts':
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="nv-line" style="margin:0 0 20px;border:1px solid ${c.line};border-radius:10px;border-collapse:separate">${b.rows
        .map(
          ([k, v], i) =>
            `<tr><td class="nv-slate nv-line" style="padding:10px 14px;width:38%;vertical-align:top;${i ? `border-top:1px solid ${c.line};` : ''}${text(13, 20, c.slate)}">${esc(k)}</td><td class="nv-ink nv-line" style="padding:10px 14px;vertical-align:top;${i ? `border-top:1px solid ${c.line};` : ''}${text(14, 20, c.ink, 500)}">${esc(v)}</td></tr>`,
        )
        .join('')}</table>`;
    case 'notice':
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px"><tr><td class="nv-${b.tone}" style="padding:12px 16px;background:${c[b.tone]};border-radius:10px;${text(14, 22, c.ink)}"><strong style="font-weight:600">${tone[b.tone]}:</strong> ${inline(b.text, c)}</td></tr></table>`;
    case 'quote':
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px"><tr><td class="nv-soft nv-line" style="padding:16px 18px;background:${c.soft};border:1px solid ${c.line};border-radius:10px">${
        b.stars === undefined ? '' : `<div style="margin:0 0 6px">${stars(b.stars, c)}</div>`
      }${b.title ? `<div class="nv-ink" style="margin:0 0 6px;${text(15, 22, c.ink, 600)}">${esc(b.title)}</div>` : ''}<div class="nv-slate" style="${text(14, 22, c.slate)}">${esc(b.body)}</div>${
        b.by ? `<div class="nv-muted" style="margin:8px 0 0;${text(13, 20, c.muted)}">${esc(b.by)}</div>` : ''
      }</td></tr></table>`;
    case 'steps':
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px">${b.items
        .map(
          (item, i) =>
            `<tr><td style="width:36px;padding:0 0 12px;vertical-align:top"><div class="nv-tealsoft" style="width:26px;height:26px;border-radius:13px;background:${c.tealSoft};text-align:center;${text(13, 26, c.teal, 700)}">${i + 1}</div></td><td class="nv-ink" style="padding:2px 0 12px;vertical-align:top;${text(15, 22, c.ink)}">${inline(item, c)}</td></tr>`,
        )
        .join('')}</table>`;
    case 'list':
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px">${b.items
        .map(
          (item) =>
            `<tr><td class="nv-ink" style="width:20px;padding:0 0 8px;vertical-align:top;${text(15, 22, c.teal, 700)}">•</td><td class="nv-ink" style="padding:0 0 8px;vertical-align:top;${text(15, 22, c.ink)}">${inline(item, c)}</td></tr>`,
        )
        .join('')}</table>`;
    case 'sign':
      // Reference numbers such as "Decision D-5K1W" never break across lines.
      return `<p class="nv-muted" style="margin:8px 0 0;${text(13, 20, c.muted)}">${b.text
        .split(' · ')
        .map((part) => `<span style="white-space:nowrap">${esc(part)}</span>`)
        .join(' · ')}</p>`;
    case 'divider':
      return `<div class="nv-line" style="height:1px;line-height:1px;font-size:1px;background:${c.line};margin:4px 0 20px">&#8202;</div>`;
  }
}

function blockText(b: Block, tone: Record<Tone, string>): string {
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
      return `${tone[b.tone]}: ${plain(b.text)}`;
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

/** Dark mode and phone padding, for clients that keep <style>. The inline styles alone already read well. */
function headStyle(): string {
  const d = DARK;
  return `<style>
@media (max-width:620px){.nv-outer{padding:16px 8px!important}.nv-cardpad{padding:24px 20px!important}}
@media (prefers-color-scheme:dark){
body,.nv-page{background:${d.page}!important}
.nv-card{background:${d.card}!important}
.nv-line{border-color:${d.line}!important}
.nv-ink{color:${d.ink}!important}
.nv-slate{color:${d.slate}!important}
.nv-muted{color:${d.muted}!important}
.nv-soft{background:${d.soft}!important}
.nv-tealsoft{background:${d.tealSoft}!important}
.nv-btn{background:${d.teal}!important}
.nv-btn-a{color:${d.onTeal}!important}
.nv-info{background:${d.info}!important;color:${d.ink}!important}
.nv-ok{background:${d.ok}!important;color:${d.ink}!important}
.nv-warn{background:${d.warn}!important;color:${d.ink}!important}
.nv-bad{background:${d.bad}!important;color:${d.ink}!important}
}
</style>`;
}

/**
 * The email's body: header, card and footer, with every style inline. `renderEmail` wraps it in a document;
 * the canvas shows it as it is.
 */
export function renderBody(spec: EmailSpec, ctx: EmailContext, preview: PreviewOptions = {}): string {
  const c = preview.dark ? DARK : LIGHT;
  const font = spec.lang === 'hi' ? FONT_HI : FONT;
  const info = streamInfo(spec);
  const label = spec.label ?? info.label;
  const pad = preview.phone ? '24px 20px' : '32px';
  const outer = preview.phone ? '16px 8px' : '24px 12px';
  const t = (size: number, line: number, color: string, weight = 400) =>
    `font-family:${font};font-size:${size}px;line-height:${line}px;font-weight:${weight};color:${color}`;
  const links = footerLinks(spec, ctx)
    .map(([k, href]) => `<a href="${safeHref(href)}" class="nv-slate" style="color:${c.slate};text-decoration:underline">${esc(k)}</a>`)
    .join(' &nbsp;·&nbsp; ');
  return `<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all">${esc(spec.preheader)}${'&#8199;&#847;'.repeat(40)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="nv-page" style="background:${c.page}">
<tr><td align="center" class="nv-outer" style="padding:${outer}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px">
<tr><td style="padding:0 4px 14px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="vertical-align:middle"><a href="${safeHref(ctx.siteUrl)}" style="text-decoration:none"><img src="${esc(ctx.logoUrl)}" width="28" height="28" alt="" style="display:inline-block;vertical-align:middle;border:0;border-radius:7px"><span class="nv-ink" style="display:inline-block;vertical-align:middle;margin-left:8px;${t(18, 28, c.ink, 700)}">Nai<span style="color:${c.teal}">View</span></span></a></td>
<td align="right" class="nv-slate" style="vertical-align:middle;${t(13, 20, c.slate, 500)}">${esc(label)}</td>
</tr></table>
</td></tr>
<tr><td class="nv-card nv-line nv-cardpad" style="background:${c.card};border:1px solid ${c.line};border-radius:12px;padding:${pad}">
${spec.blocks.map((b) => blockHtml(b, c, font, words(spec).tone)).join('\n')}
</td></tr>
<tr><td style="padding:20px 8px 8px">
<p class="nv-slate" style="margin:0 0 10px;${t(12, 18, c.slate)}">${esc(info.why)}</p>
<p style="margin:0 0 10px;${t(12, 18, c.slate)}">${links}</p>
<p class="nv-muted" style="margin:0;${t(12, 18, c.muted)}">NaiView · ${esc(ctx.address)}</p>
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
    ...spec.blocks.map((b) => blockText(b, words(spec).tone)),
    '',
    '—',
    info.why,
    ...footerLinks(spec, ctx).map(([k, href]) => `${k}: ${href}`),
    `NaiView · ${ctx.address}`,
  ].join('\n\n');
  return { from: senderOf(spec), subject, html, text };
}
