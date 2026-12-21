/**
 * Draws the email designs for the design canvas from the real templates, so the canvas shows exactly what the code
 * sends. One board for the design system, then one per inventory group; each email shows desktop, phone, and phone
 * in dark mode.
 *
 *   npm run emails:designs -- <out-dir> [logo-src]
 *
 * Writes <out-dir>/Email*.dc.html and <out-dir>/emails.manifest.json (file, title, size, group) for the canvas index.
 * Heights are measured in the system Chrome.
 */
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Block, COLORS, type EmailContext, type EmailSpec, renderBody, renderEmail, senderOf } from '../src/views/email/layout';
import { EMAILS, type EmailKey, GROUPS } from '../src/views/email/templates';

const out = process.argv[2];
if (!out) throw new Error('Usage: npm run emails:designs -- <out-dir> [logo-src]');
mkdirSync(out, { recursive: true });

// The canvas can't load the site, so the logo travels inside the page unless a URL is given.
const logo = process.argv[3] ?? `data:image/png;base64,${readFileSync('public/brand/email-logo.png').toString('base64')}`;
const ctx: EmailContext = { siteUrl: 'https://naiview.com', adminUrl: 'https://admin.naiview.com', logoUrl: logo, address: '[Postal address, added before launch]' };

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
// The canvas format may read {name} as a binding, so inventory names show [name].
const label = (s: string) => esc(s.replace(/\{(\w+)\}/g, '[$1]'));

const STATUS_COLOR: Record<string, [string, string]> = {
  Live: ['#ECFDF3', '#067647'],
  Now: ['#E6F2F1', '#0F5F5C'],
  Desk: ['#EFF8FF', '#175CD3'],
  Later: ['#F2F4F7', '#475467'],
};

const chip = (text: string, [bg, fg]: [string, string]) =>
  `<span style="display:inline-block;padding:3px 10px;border-radius:999px;background:${bg};color:${fg};font-size:12px;line-height:18px;font-weight:600">${esc(text)}</span>`;

function artboard(title: string, width: number, height: number, inner: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(title)}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&amp;family=Noto+Sans+Devanagari:wght@400;600;700&amp;display=swap" rel="stylesheet">
<style>
body{margin:0}
.em-col p,.em-col h1{margin-top:0}
</style>
</helmet>
<div style="width:100%;min-height:100%;box-sizing:border-box;background:#F7F8FA;font-family:Inter,'Noto Sans Devanagari',system-ui,sans-serif;color:#101828;padding:48px">
${inner}
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":${width},"height":${height}}}'>
class Component extends DCLogic { renderVals() { return {}; } }
</script>
</body>
</html>
`;
}

function column(caption: string, width: number, body: string, dark = false): string {
  return `<div class="em-col" style="flex:none;width:${width}px">
<div style="font-size:13px;line-height:20px;font-weight:600;color:#475467;margin:0 0 10px">${esc(caption)}</div>
<div style="border:1px solid ${dark ? '#333741' : '#E4E7EC'};border-radius:12px;overflow:hidden;background:${dark ? COLORS.dark.page : COLORS.light.page}">${body}</div>
</div>`;
}

function inboxRow(spec: EmailSpec): string {
  const from = senderOf(spec).replace(/ <.*$/, '');
  return `<div style="display:flex;gap:12px;align-items:baseline;padding:12px 16px;border:1px solid #E4E7EC;border-radius:10px;background:#fff;font-size:14px;line-height:20px;overflow:hidden;white-space:nowrap">
<span style="flex:none;width:170px;font-weight:700;overflow:hidden;text-overflow:ellipsis">${esc(from)}</span>
<span style="min-width:0;overflow:hidden;text-overflow:ellipsis"><b>${esc(spec.subject)}</b> <span style="color:#667085">— ${esc(spec.preheader)}</span></span>
<span style="flex:none;margin-left:auto;color:#667085;font-size:12px">9:42 am</span>
</div>`;
}

function emailBoard(key: EmailKey): { html: string; title: string } {
  const t = EMAILS[key];
  // Each template's values type is its own; the sample always fits its own build.
  const spec = (t.build as (v: unknown, c: EmailContext) => EmailSpec)(t.sample, ctx);
  const sent = renderEmail(spec, ctx);
  const kb = (new TextEncoder().encode(sent.html).length / 1024).toFixed(1);
  const facts: [string, string][] = [
    ['From', senderOf(spec)],
    ['To', t.to],
    ['Sent when', t.when],
    ['Subject', spec.subject],
    ['Preheader', spec.preheader],
    ['Size', `${kb} KB HTML (Gmail clips at 102 KB) · plain-text twin included`],
  ];
  const title = `${t.id}${spec.lang === 'hi' ? ' हिंदी' : ''} · ${t.name}`;
  const header = `<div style="display:flex;gap:40px;align-items:flex-start;margin:0 0 32px">
<div style="flex:1 1 0;min-width:0">
<div style="display:flex;gap:8px;align-items:center;margin:0 0 10px">${chip(`${t.group} · ${GROUPS[t.group]}`, ['#F2F4F7', '#344054'])}${chip(t.status, STATUS_COLOR[t.status]!)}${spec.lang === 'hi' ? chip('Hindi', ['#FFFAEB', '#B54708']) : ''}</div>
<div style="font-size:28px;line-height:36px;font-weight:700;letter-spacing:-0.3px;margin:0 0 16px">${label(title)}</div>
<table style="border-collapse:collapse;font-size:14px;line-height:20px">${facts
    .map(([k, v]) => `<tr><td style="padding:3px 16px 3px 0;color:#667085;vertical-align:top;white-space:nowrap">${k}</td><td style="padding:3px 0;color:#101828">${label(v)}</td></tr>`)
    .join('')}</table>
</div>
<div style="flex:none;width:620px">
<div style="font-size:13px;line-height:20px;font-weight:600;color:#475467;margin:0 0 10px">In the inbox</div>
${inboxRow(spec)}
</div>
</div>`;
  const cols = `<div style="display:flex;gap:40px;align-items:flex-start">
${column('Desktop · 560 px column', 640, renderBody(spec, ctx))}
${column('Phone · 390 px', 390, renderBody(spec, ctx, { phone: true }))}
${column('Phone · dark mode', 390, renderBody(spec, ctx, { phone: true, dark: true }), true)}
</div>`;
  return { html: header + cols, title };
}

/** Every block kind once, so the design system shows the whole kit. */
const kit: EmailSpec = {
  id: 'EM00',
  stream: 'trust',
  subject: 'Every block in the email kit',
  preheader: 'One layout, nine senders, every block.',
  blocks: [
    { kind: 'h', text: 'Heading, 24/32 bold' },
    { kind: 'p', text: 'Body text is 16/26. It allows [links](https://naiview.com) and, rarely, **bold**. Everything else is escaped.' },
    { kind: 'button', label: 'The one main action', href: 'https://naiview.com' },
    { kind: 'button2', label: 'A quieter second choice', href: 'https://naiview.com' },
    { kind: 'code', code: '482913' },
    { kind: 'facts', rows: [['Label', 'Value'], ['Review', 'R-8F2K']] },
    { kind: 'notice', tone: 'info', text: 'A blue rule for something worth knowing.' },
    { kind: 'notice', tone: 'ok', text: 'A green rule when something went the reader’s way.' },
    { kind: 'notice', tone: 'warn', text: 'An amber rule for something to check.' },
    { kind: 'notice', tone: 'bad', text: 'A red rule for a consequence.' },
    { kind: 'quote', stars: 4, title: 'A review, a reply or a public note', body: 'Other people’s words sit behind a teal rule, never in a box.', by: 'Who wrote it' },
    { kind: 'steps', items: ['Numbered steps, when order matters.', 'Three at most.'] },
    { kind: 'list', items: ['Bullets for options with no order.'] },
    { kind: 'small', text: 'Small text, 14/22, for what matters less.' },
    { kind: 'divider' },
    { kind: 'sign', text: 'Sign-off with reference numbers · Review R-8F2K' },
  ] satisfies Block[],
};

function systemBoard(): string {
  const swatches = (rows: [string, string][]) =>
    rows
      .map(
        ([name, hex]) =>
          `<div style="display:flex;gap:10px;align-items:center;margin:0 0 8px"><span style="width:28px;height:28px;border-radius:8px;border:1px solid #D0D5DD;background:${hex}"></span><span style="font-size:13px;line-height:18px"><b>${name}</b><br><span style="color:#667085">${hex}</span></span></div>`,
      )
      .join('');
  const senders: [string, string, string, string][] = [
    ['Security', 'NaiView <account@naiview.com>', 'Sign-in codes, new devices', 'Can’t be turned off'],
    ['Your account', 'NaiView <account@naiview.com>', 'Welcome, profile, optional reply alerts', 'Reply alerts: one click'],
    ['Trust team', 'NaiView Trust team <trust@naiview.com>', 'Review and report decisions, appeals, sanctions', 'Can’t be turned off'],
    ['Invites', 'NaiView for {business} <invites@invite.naiview.com>', 'Review invites in the business’s name', 'One click'],
    ['For businesses', 'NaiView <hello@naiview.com>', 'Claims, new reviews, team', 'Optional ones can'],
    ['Billing', 'NaiView Billing <billing@naiview.com>', 'Receipts and invoices in USD', 'Can’t be turned off'],
    ['Support', 'NaiView Support <support@naiview.com>', 'Support cases; a reply adds to the case', 'Can’t be turned off'],
    ['NaiView team', 'NaiView Team <team@naiview.com>', 'Staff only: invites, devices, approvals', 'Can’t be turned off'],
    ['News', 'NaiView <hello@naiview.com>', 'Optional news', 'One click'],
  ];
  const rules = [
    'One white column, 560 px at most, left-aligned like a letter. No grey frame, no card, no banner image.',
    'Logo and wordmark on the left, the sender’s label on the right, a hairline under both. A hairline above the footer.',
    'Words first: what happened, what the reader can do, by when. Every line earns its place: nothing repeats the subject, nothing is bold for emphasis, no filler. One main button at most; a second choice is a plain link.',
    'Colour is for meaning only. Notices are a thin coloured rule beside the text, never a filled box or a “Note:” label.',
    'Tables and inline styles, so Gmail, Outlook and Apple Mail agree. A style block only adds the phone layout and dark mode.',
    'Every email has a plain-text twin with the same words and links, and reads fully with images off.',
    'Links go only to NaiView. Values are escaped, so nothing a person types can add a link or markup.',
    'Every email says why the reader got it. Optional ones turn off in one click.',
    'Text contrast is at least 4.5:1, coloured rules at least 3:1, in light and dark mode.',
  ];
  const swatchRows = (c: typeof COLORS.light): [string, string][] => [
    ['Page', c.page], ['Ink', c.ink], ['Body', c.body], ['Slate', c.slate], ['Muted', c.muted], ['Line', c.line], ['Teal', c.teal], ['Star', c.star],
    ['Info rule', c.info], ['OK rule', c.ok], ['Warn rule', c.warn], ['Bad rule', c.bad],
  ];
  return `<div style="display:flex;gap:48px;align-items:flex-start">
<div style="flex:1 1 0;min-width:0">
<div style="display:flex;gap:8px;margin:0 0 10px">${chip('Design system', ['#E6F2F1', '#0F5F5C'])}</div>
<div style="font-size:32px;line-height:40px;font-weight:700;letter-spacing:-0.4px;margin:0 0 8px">NaiView emails</div>
<div style="font-size:16px;line-height:24px;color:#475467;margin:0 0 28px;max-width:640px">One layout for all 191 emails in blueprint section 91, written to read like a note from a person rather than a newsletter. These designs are drawn from the same code that sends the emails (src/views/email), so the canvas and the inbox can’t drift apart.</div>
<div style="font-size:18px;line-height:26px;font-weight:700;margin:0 0 12px">Rules</div>
<ol style="margin:0 0 28px;padding-left:20px;font-size:14px;line-height:22px;color:#344054">${rules.map((r) => `<li style="margin:0 0 6px">${esc(r)}</li>`).join('')}</ol>
<div style="font-size:18px;line-height:26px;font-weight:700;margin:0 0 12px">Senders</div>
<table style="border-collapse:collapse;width:100%;font-size:13px;line-height:19px;background:#fff;border:1px solid #E4E7EC;border-radius:10px;overflow:hidden;margin:0 0 28px">
<tr style="background:#F9FAFB;text-align:left"><th style="padding:9px 12px">Label</th><th style="padding:9px 12px">From</th><th style="padding:9px 12px">Sends</th><th style="padding:9px 12px">Turn off</th></tr>
${senders.map((r) => `<tr>${r.map((c) => `<td style="padding:9px 12px;border-top:1px solid #E4E7EC;vertical-align:top">${label(c)}</td>`).join('')}</tr>`).join('')}
</table>
<div style="display:flex;gap:40px">
<div><div style="font-size:18px;line-height:26px;font-weight:700;margin:0 0 12px">Light</div>${swatches(swatchRows(COLORS.light))}</div>
<div><div style="font-size:18px;line-height:26px;font-weight:700;margin:0 0 12px">Dark</div>${swatches(swatchRows(COLORS.dark))}</div>
<div><div style="font-size:18px;line-height:26px;font-weight:700;margin:0 0 12px">Type</div>
<div style="font-size:14px;line-height:24px;color:#344054">Heading 24/32 bold, −0.3 px<br>Body 16/26<br>Facts 14/22 and 15/22<br>Small 14/22<br>Footer 13/20<br>Sender label 12/16 caps<br>Code 34/40 mono, 10 px tracking<br>Hindi: Noto Sans Devanagari</div></div>
</div>
</div>
${column('The kit · light', 640, renderBody(kit, ctx))}
${column('The kit · dark', 640, renderBody(kit, ctx, { dark: true }), true)}
</div>`;
}

interface Entry {
  file: string;
  title: string;
  group: string;
  w: number;
  h: number;
}

/** One board per group, because the canvas holds at most 512 files. Each email is a section, two to a row. */
const SECTION_W = 1580;
const GROUP_W = 48 * 2 + SECTION_W * 2 + 80;

function groupBoard(group: keyof typeof GROUPS, keys: EmailKey[]): string {
  const counts = (['Live', 'Now', 'Desk'] as const)
    .map((st) => [st, keys.filter((k) => EMAILS[k].status === st).length] as const)
    .filter(([, n]) => n > 0)
    .map(([st, n]) => chip(`${n} ${st}`, STATUS_COLOR[st]!))
    .join(' ');
  const sections = keys
    .map((k) => `<section style="flex:none;width:${SECTION_W}px;box-sizing:border-box;padding:36px;background:#fff;border:1px solid #E4E7EC;border-radius:16px">${emailBoard(k).html}</section>`)
    .join('\n');
  return `<div style="margin:0 0 40px">
<div style="font-size:40px;line-height:48px;font-weight:700;letter-spacing:-0.5px;margin:0 0 12px">${group}. ${esc(GROUPS[group])}</div>
<div style="display:flex;gap:8px;align-items:center;font-size:16px;color:#475467">${keys.length} email${keys.length === 1 ? '' : 's'} &nbsp;${counts}</div>
</div>
<div style="display:flex;flex-wrap:wrap;gap:80px;align-items:flex-start">
${sections}
</div>`;
}

const keys = Object.keys(EMAILS) as EmailKey[];
const files: { file: string; title: string; group: string; inner: string; w: number }[] = [
  { file: 'EmailEM00DesignSystem.dc.html', title: 'EM00 · Email design system', group: 'system', inner: systemBoard(), w: 2200 },
  ...(Object.keys(GROUPS) as (keyof typeof GROUPS)[]).map((g) => {
    const ks = keys.filter((k) => EMAILS[k].group === g);
    return { file: `EmailGroup${g}.dc.html`, title: `Emails ${g} · ${GROUPS[g]} (${ks.length})`, group: g, inner: groupBoard(g, ks), w: GROUP_W };
  }),
];

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: GROUP_W, height: 900 } });
const manifest: Entry[] = [];
for (const f of files) {
  await page.setViewportSize({ width: f.w, height: 900 });
  // Measure the board as the canvas will draw it: the same root element and fonts.
  await page.setContent(artboard(f.title, f.w, 900, f.inner).replace('<script src="./support.js"></script>', ''), { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  const h = await page.evaluate(() => Math.ceil((document.querySelector('x-dc > div') as HTMLElement).getBoundingClientRect().height));
  writeFileSync(join(out, f.file), artboard(f.title, f.w, h, f.inner));
  manifest.push({ file: f.file, title: f.title, group: f.group, w: f.w, h });
}
await browser.close();
writeFileSync(join(out, 'emails.manifest.json'), JSON.stringify(manifest, null, 2));
console.log(`wrote ${manifest.length} email boards (${keys.length} emails) to ${out}`);
