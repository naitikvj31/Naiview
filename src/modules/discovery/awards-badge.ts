/** Award badge pictures (W03, W04) for business websites: an arch or a pill, in colour, light or mono, from the design canvas. */
import { AWARDS, type AwardKind } from './awards-domain';

export type BadgeStyle = 'colour' | 'light' | 'mono';
export type BadgeShape = 'arch' | 'pill';
export const BADGE_STYLES: [BadgeStyle, string][] = [
  ['colour', 'Colour'],
  ['light', 'Light'],
  ['mono', 'Mono'],
];
export const BADGE_SHAPES: [BadgeShape, string][] = [
  ['arch', 'Arch'],
  ['pill', 'Pill'],
];
export const BADGE_SIZE: Record<BadgeShape, { width: number; height: number }> = { arch: { width: 160, height: 200 }, pill: { width: 264, height: 64 } };

/** Each award's main and accent colour (W03). */
export const AWARD_COLOURS: Record<AwardKind, { main: string; accent: string }> = {
  top_rated: { main: '#0F6B66', accent: '#F6C453' },
  customers_choice: { main: '#4246D2', accent: '#FFB1C8' },
  rising_star: { main: '#6435E8', accent: '#D6BBFB' },
  best_support: { main: '#2A69D6', accent: '#A4D6FF' },
  easiest: { main: '#0B8453', accent: '#A6F4C5' },
  fast_responder: { main: '#C2410C', accent: '#FEC84B' },
  high_trust: { main: '#26344A', accent: '#5FE3D4' },
};

const ICONS: Record<AwardKind, string> = {
  top_rated: '<path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z"/>',
  customers_choice: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
  rising_star: '<path d="M13 3L5 14h6l-1 7 8-11h-6z"/>',
  best_support: '<path d="M4 5h16v11H9l-5 4z"/>',
  easiest: '<path d="M7 10v10H4V10zM7 10l4-7a2 2 0 0 1 3 2l-1 4h6a2 2 0 0 1 2 2.3l-1.3 7A2 2 0 0 1 17.7 20H7"/>',
  fast_responder: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  high_trust: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
};

/** The award's name on two lines, as the arch prints it. */
const LINES: Record<AwardKind, [string, string]> = {
  top_rated: ['TOP', 'RATED'],
  customers_choice: ['CUSTOMERS’', 'CHOICE'],
  rising_star: ['RISING', 'STAR'],
  best_support: ['BEST', 'SUPPORT'],
  easiest: ['EASIEST', 'TO USE'],
  fast_responder: ['FAST', 'RESPONDER'],
  high_trust: ['HIGH', 'TRUST'],
};

const INK = '#101828';
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
/** The main colour at 55%: the band and the gradient's dark end. */
function deep(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  return `#${[n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(v * 0.55).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}
const FONT = 'Inter,system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif';

interface Paint {
  edge: string;
  disc: string;
  icon: string;
  spark: string;
  name: string;
  category: string;
  product: string;
  band: string;
  bandText: string;
}

function paint(kind: AwardKind, style: BadgeStyle): Paint {
  const { main, accent } = AWARD_COLOURS[kind];
  const dark = deep(main);
  if (style === 'mono') return { edge: INK, disc: INK, icon: '#FFFFFF', spark: INK, name: INK, category: INK, product: INK, band: INK, bandText: '#FFFFFF' };
  if (style === 'light') return { edge: main, disc: main, icon: '#FFFFFF', spark: accent, name: dark, category: main, product: '#475467', band: main, bandText: '#FFFFFF' };
  return { edge: accent, disc: accent, icon: dark, spark: accent, name: '#FFFFFF', category: accent, product: '#FFFFFF', band: dark, bandText: accent };
}

/** The badge as SVG text. Every word in it comes from the award itself, escaped. */
export function awardBadgeSvg(a: { kind: AwardKind; category: string; product: string; season: string; style: BadgeStyle; shape: BadgeShape }): string {
  const p = paint(a.kind, a.style);
  const { main } = AWARD_COLOURS[a.kind];
  const coloured = a.style === 'colour';
  const name = AWARDS[a.kind].name;
  const label = esc(`${name}, ${a.category}, ${a.product}, ${a.season}. A NaiView award.`);
  const { width, height } = BADGE_SIZE[a.shape];
  const open = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${label}"><title>${label}</title>`;
  if (a.shape === 'pill') {
    const ground = coloured
      ? `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${deep(main)}"/><stop offset="1" stop-color="${main}"/></linearGradient></defs><rect width="264" height="64" rx="32" fill="url(#g)"/>`
      : `<rect x="1.5" y="1.5" width="261" height="61" rx="30.5" fill="#FFFFFF" stroke="${p.edge}" stroke-width="3"/>`;
    return (
      open +
      ground +
      `<circle cx="32" cy="32" r="22" fill="${p.disc}"/>` +
      `<g transform="translate(20 20)" fill="none" stroke="${p.icon}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${ICONS[a.kind]}</g>` +
      `<path d="M56 10.5Q56 14 59.5 14Q56 14 56 17.5Q56 14 52.5 14Q56 14 56 10.5Z" fill="${p.spark}" opacity="0.9"/>` +
      `<g font-family="${FONT}"><text x="64" y="30" font-size="15" font-weight="800" letter-spacing="0.5" fill="${p.name}">${esc(name.toUpperCase())}</text>` +
      `<text x="64" y="47" font-size="11" font-weight="600" fill="${p.category}">${esc(`${cut(a.category, 18)} · ${a.season} · NaiView`)}</text></g></svg>`
    );
  }
  const [one, two] = LINES[a.kind];
  const ground = coloured
    ? `<defs><linearGradient id="g" x1="0" y1="0" x2="0.35" y2="1"><stop offset="0" stop-color="${main}"/><stop offset="1" stop-color="${deep(main)}"/></linearGradient></defs><path d="M8 84A72 72 0 0 1 152 84V182Q152 192 142 192H18Q8 192 8 182Z" fill="url(#g)"/><path d="M8 84A72 72 0 0 1 116 21L28 150H8Z" fill="#FFFFFF" opacity="0.06"/>`
    : `<path d="M9.5 84A70.5 70.5 0 0 1 150.5 84V182Q150.5 190.5 142 190.5H18Q9.5 190.5 9.5 182Z" fill="#FFFFFF" stroke="${p.edge}" stroke-width="3"/>`;
  return (
    open +
    ground +
    `<path d="M16 156V84A64 64 0 0 1 144 84V156" fill="none" stroke="${p.edge}" stroke-opacity="${coloured ? 0.45 : 0.22}" stroke-width="1.2"/>` +
    `<circle cx="80" cy="54" r="29" fill="none" stroke="${p.edge}" stroke-opacity="0.35" stroke-width="1.2"/><circle cx="80" cy="54" r="23" fill="${p.disc}"/>` +
    `<g transform="translate(66 40) scale(1.17)" fill="none" stroke="${p.icon}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">${ICONS[a.kind]}</g>` +
    `<path d="M38 40Q38 46 44 46Q38 46 38 52Q38 46 32 46Q38 46 38 40Z" fill="${p.spark}"/><path d="M124 33.5Q124 38 128.5 38Q124 38 124 42.5Q124 38 119.5 38Q124 38 124 33.5Z" fill="${p.spark}" opacity="0.85"/><path d="M126 63Q126 66 129 66Q126 66 126 69Q126 66 123 66Q126 66 126 63Z" fill="${p.spark}" opacity="0.7"/>` +
    `<g font-family="${FONT}" text-anchor="middle">` +
    `<text x="80" y="104" font-size="18" font-weight="800" letter-spacing="0.6" fill="${p.name}">${esc(one)}</text>` +
    `<text x="80" y="124" font-size="18" font-weight="800" letter-spacing="0.6" fill="${p.name}">${esc(two)}</text>` +
    `<text x="80" y="141" font-size="11" font-weight="600" fill="${p.category}">${esc(cut(a.category, 22))}</text>` +
    `<text x="80" y="153" font-size="9.5" font-weight="500" fill="${p.product}" opacity="${coloured ? '0.78' : '1'}">${esc(cut(a.product, 26))}</text>` +
    `<path d="M8 162H152V182Q152 192 142 192H18Q8 192 8 182Z" fill="${p.band}"/>` +
    `<text x="80" y="181" font-size="10.5" font-weight="700" letter-spacing="1.6" fill="${p.bandText}">${esc(`NAIVIEW · ${a.season.toUpperCase()}`)}</text></g></svg>`
  );
}

/** Post pictures (W06): for a link post, and square for feeds that crop. */
export const POST_SIZE = { wide: { width: 1200, height: 627 }, square: { width: 1080, height: 1080 } } as const;
export type PostSize = keyof typeof POST_SIZE;
export const awardPostPath = (code: string, size: PostSize) => `/badge/${code.toLowerCase()}-${size}.svg`;

const MARK =
  '<rect width="32" height="32" rx="9" fill="#FFFFFF"/><path d="M4.5 16C8 10.2 11.8 7.6 16 7.6S24 10.2 27.5 16C24 21.8 20.2 24.4 16 24.4S8 21.8 4.5 16Z" fill="none" stroke="#0F5F5C" stroke-width="2.3" stroke-linejoin="round"/><path d="M16 10.2Q16.7 15.3 21.8 16Q16.7 16.7 16 21.8Q15.3 16.7 10.2 16Q15.3 15.3 16 10.2Z" fill="#F6C453"/>';

/** A size that fits the text in the width, at most the size given; below the smallest, the text is cut instead. */
function fit(text: string, width: number, size: number, least: number, bold = true): { text: string; size: number } {
  const em = bold ? 0.6 : 0.55;
  const fits = Math.min(size, width / (Math.max(1, [...text].length) * em));
  return fits >= least ? { text, size: Math.floor(fits) } : { text: cut(text, Math.floor(width / (least * em))), size: least };
}

/** One line if it fits, else two split between words, both at one size; past two lines the text is cut. */
function wrap(text: string, width: number, size: number, least: number): { lines: string[]; size: number } {
  const one = fit(text, width, size, least);
  const words = text.split(' ');
  if (one.text === text || words.length < 2) return { lines: [one.text], size: one.size };
  let at = 1;
  for (let i = 2; i < words.length; i++) {
    const longest = (k: number) => Math.max(words.slice(0, k).join(' ').length, words.slice(k).join(' ').length);
    if (longest(i) < longest(at)) at = i;
  }
  const parts = [words.slice(0, at).join(' '), words.slice(at).join(' ')];
  const f = fit(parts[0]!.length >= parts[1]!.length ? parts[0]! : parts[1]!, width, size, least);
  return { lines: parts.map((t) => fit(t, width, f.size, f.size).text), size: f.size };
}

/** The picture a winner posts (W06). Only the award's own facts and its check link, all escaped. */
export function awardPostSvg(a: { kind: AwardKind; category: string; product: string; season: string; count: number; check: string; size: PostSize }): string {
  const { main, accent } = AWARD_COLOURS[a.kind];
  const { width, height } = POST_SIZE[a.size];
  const wide = a.size === 'wide';
  const name = AWARDS[a.kind].name;
  const label = esc(`${a.product} is ${name} in ${a.category} on NaiView, ${a.season}, from ${a.count} verified reviews.`);
  const badge = awardBadgeSvg({ kind: a.kind, category: a.category, product: a.product, season: a.season, style: 'light', shape: 'arch' }).replace(/^<svg[^>]*>/, '');
  const [bx, by, scale] = wide ? [812, 110, 2.02] : [380, 150, 2];
  const x = wide ? 80 : width / 2;
  const room = wide ? 660 : 920;
  const anchor = wide ? '' : ' text-anchor="middle"';
  const product = wrap(a.product, room, 64, 40);
  const award = wrap(`is ${name} in ${a.category}`, room, 40, 28);
  const line = `${a.season} · ${a.count.toLocaleString('en-US')} verified ${a.count === 1 ? 'review' : 'reviews'}`;
  // Baselines from the top of the text block down: the product, the award, then the season line.
  let y = (wide ? 200 : 610) + product.size * 0.95;
  const productAt = product.lines.map((_, i) => (i ? (y += product.size * 1.1) : y));
  y += award.size * 1.5;
  const awardAt = award.lines.map((_, i) => (i ? (y += award.size * 1.2) : y));
  const lineAt = y + 80;
  const text = (t: string, at: number, size: number, weight: number, fill: string) =>
    `<text x="${x}" y="${Math.round(at)}" font-size="${size}" font-weight="${weight}" fill="${fill}">${esc(t)}</text>`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${label}"><title>${label}</title>` +
    `<defs><linearGradient id="pg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${main}"/><stop offset="1" stop-color="${deep(main)}"/></linearGradient></defs>` +
    `<rect width="${width}" height="${height}" fill="url(#pg)"/>` +
    `<circle cx="${wide ? 970 : 540}" cy="${wide ? 300 : 350}" r="${wide ? 330 : 300}" fill="#FFFFFF" opacity="0.05"/>` +
    `<svg x="${bx}" y="${by}" width="${Math.round(160 * scale)}" height="${Math.round(200 * scale)}" viewBox="0 0 160 200">${badge}` +
    `<g transform="translate(${wide ? 80 : (width - 236) / 2} 70)"><svg width="48" height="48" viewBox="0 0 32 32">${MARK}</svg>` +
    `<text x="62" y="36" font-family="${FONT}" font-size="34" font-weight="800" fill="#FFFFFF">NaiView</text></g>` +
    `<g font-family="${FONT}"${anchor}>` +
    product.lines.map((t, i) => text(t, productAt[i]!, product.size, 800, '#FFFFFF')).join('') +
    award.lines.map((t, i) => text(t, awardAt[i]!, award.size, 700, accent)).join('') +
    text(line, lineAt, 30, 600, '#FFFFFF') +
    `<text x="${x}" y="${wide ? 552 : 990}" font-size="24" font-weight="500" fill="#FFFFFF" opacity="0.82">${esc(`Check it: ${a.check}`)}</text></g></svg>`
  );
}

/** What a page shows where an award has ended or was taken away: nothing. */
export const NO_BADGE = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1" viewBox="0 0 1 1"/>';

export const awardBadgePath = (code: string, style: BadgeStyle, shape: BadgeShape): string => `/badge/${code}.svg?style=${style}&shape=${shape}`;

export function awardBadgeCode(site: string, a: { code: string; kind: AwardKind; category: string; product: string; season: string; style: BadgeStyle; shape: BadgeShape }): string {
  const { width, height } = BADGE_SIZE[a.shape];
  const alt = esc(`${AWARDS[a.kind].name}, ${a.category}, ${a.season}: a NaiView award for ${a.product}`);
  return `<a href="${site}/badge/${a.code}" rel="nofollow"><img src="${site}${awardBadgePath(a.code, a.style, a.shape)}" width="${width}" height="${height}" alt="${alt}" loading="lazy"></a>`;
}

/** The words for a post or press note: the award, the category, the season and the review count, as the guidelines ask. */
export function awardWording(a: { kind: AwardKind; category: string; product: string; season: string; count: number }): string {
  return `${a.product} is ${AWARDS[a.kind].name} in ${a.category} on NaiView for ${a.season}, based on ${a.count.toLocaleString('en-US')} verified reviews.`;
}
