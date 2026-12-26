/** Award badge pictures (W04) for business websites: a tall badge or a pill, dark or light, from the design canvas. */
import { AWARDS, type AwardKind } from './awards-domain';

export type BadgeStyle = 'dark' | 'light';
export type BadgeShape = 'tall' | 'pill';
export const BADGE_STYLES: [BadgeStyle, string][] = [
  ['dark', 'Dark'],
  ['light', 'Light'],
];
export const BADGE_SHAPES: [BadgeShape, string][] = [
  ['tall', 'Badge'],
  ['pill', 'Pill'],
];
export const BADGE_SIZE: Record<BadgeShape, { width: number; height: number }> = { tall: { width: 160, height: 200 }, pill: { width: 264, height: 64 } };

const ICONS: Record<AwardKind, string> = {
  top_rated: '<path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z"/>',
  customers_choice: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
  rising_star: '<path d="M13 3L5 14h6l-1 7 8-11h-6z"/>',
  best_support: '<path d="M4 5h16v11H9l-5 4z"/>',
  easiest: '<path d="M7 10v10H4V10zM7 10l4-7a2 2 0 0 1 3 2l-1 4h6a2 2 0 0 1 2 2.3l-1.3 7A2 2 0 0 1 17.7 20H7"/>',
  fast_responder: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  high_trust: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
};

/** The award's name on two lines, as the tall badge prints it. */
const LINES: Record<AwardKind, [string, string]> = {
  top_rated: ['TOP', 'RATED'],
  customers_choice: ['CUSTOMERS’', 'CHOICE'],
  rising_star: ['RISING', 'STAR'],
  best_support: ['BEST', 'SUPPORT'],
  easiest: ['EASIEST', 'TO USE'],
  fast_responder: ['FAST', 'RESPONDER'],
  high_trust: ['HIGH', 'TRUST'],
};

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const SPARKLES =
  '<path d="M38 40Q38 46 44 46Q38 46 38 52Q38 46 32 46Q38 46 38 40Z" fill="#F6C453"/><path d="M124 33.5Q124 38 128.5 38Q124 38 124 42.5Q124 38 119.5 38Q124 38 124 33.5Z" fill="#F6C453" opacity="0.85"/><path d="M126 63Q126 66 129 66Q126 66 126 69Q126 66 123 66Q126 66 126 63Z" fill="#F6C453" opacity="0.7"/>';
const FONT = 'Inter,system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif';

/** The badge as SVG text. Every word in it comes from the award itself, escaped. */
export function awardBadgeSvg(a: { kind: AwardKind; category: string; product: string; season: string; style: BadgeStyle; shape: BadgeShape }): string {
  const dark = a.style === 'dark';
  const name = AWARDS[a.kind].name;
  const label = esc(`${name}, ${a.category}, ${a.product}, ${a.season}. A NaiView award.`);
  const { width, height } = BADGE_SIZE[a.shape];
  const open = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${label}"><title>${label}</title>`;
  if (a.shape === 'pill') {
    const body = dark
      ? '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#083E3B"/><stop offset="1" stop-color="#0F6B66"/></linearGradient></defs><rect width="264" height="64" rx="32" fill="url(#g)"/><circle cx="32" cy="32" r="22" fill="#F6C453"/>'
      : '<rect x="1.5" y="1.5" width="261" height="61" rx="30.5" fill="#FFFFFF" stroke="#0F6B66" stroke-width="3"/><circle cx="32" cy="32" r="22" fill="#0F6B66"/>';
    return (
      open +
      body +
      `<g transform="translate(20 20)" fill="none" stroke="${dark ? '#083E3B' : '#FFFFFF'}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${ICONS[a.kind]}</g>` +
      '<path d="M56 10.5Q56 14 59.5 14Q56 14 56 17.5Q56 14 52.5 14Q56 14 56 10.5Z" fill="#F6C453" opacity="0.9"/>' +
      `<g font-family="${FONT}"><text x="64" y="30" font-size="15" font-weight="800" letter-spacing="0.5" fill="${dark ? '#FFFFFF' : '#083E3B'}">${esc(name.toUpperCase())}</text>` +
      `<text x="64" y="47" font-size="11" font-weight="600" fill="${dark ? '#F6C453' : '#0F6B66'}">${esc(`${cut(a.category, 18)} · ${a.season} · NaiView`)}</text></g></svg>`
    );
  }
  const [one, two] = LINES[a.kind];
  const body = dark
    ? '<defs><linearGradient id="g" x1="0" y1="0" x2="0.35" y2="1"><stop offset="0" stop-color="#0F6B66"/><stop offset="1" stop-color="#083E3B"/></linearGradient></defs><path d="M8 84A72 72 0 0 1 152 84V182Q152 192 142 192H18Q8 192 8 182Z" fill="url(#g)"/><path d="M8 84A72 72 0 0 1 116 21L28 150H8Z" fill="#FFFFFF" opacity="0.06"/><path d="M16 156V84A64 64 0 0 1 144 84V156" fill="none" stroke="#F6C453" stroke-opacity="0.45" stroke-width="1.2"/><circle cx="80" cy="54" r="29" fill="none" stroke="#F6C453" stroke-opacity="0.35" stroke-width="1.2"/><circle cx="80" cy="54" r="23" fill="#F6C453"/>'
    : '<path d="M9.5 84A70.5 70.5 0 0 1 150.5 84V182Q150.5 190.5 142 190.5H18Q9.5 190.5 9.5 182Z" fill="#FFFFFF" stroke="#0F6B66" stroke-width="3"/><path d="M16 156V84A64 64 0 0 1 144 84V156" fill="none" stroke="#0F6B66" stroke-opacity="0.22" stroke-width="1.2"/><circle cx="80" cy="54" r="29" fill="none" stroke="#0F6B66" stroke-opacity="0.35" stroke-width="1.2"/><circle cx="80" cy="54" r="23" fill="#0F6B66"/>';
  const ink = dark ? '#FFFFFF' : '#083E3B';
  return (
    open +
    body +
    `<g transform="translate(66 40) scale(1.17)" fill="none" stroke="${dark ? '#083E3B' : '#FFFFFF'}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">${ICONS[a.kind]}</g>` +
    SPARKLES +
    `<g font-family="${FONT}" text-anchor="middle">` +
    `<text x="80" y="104" font-size="18" font-weight="800" letter-spacing="0.6" fill="${ink}">${esc(one)}</text>` +
    `<text x="80" y="124" font-size="18" font-weight="800" letter-spacing="0.6" fill="${ink}">${esc(two)}</text>` +
    `<text x="80" y="141" font-size="11" font-weight="600" fill="${dark ? '#F6C453' : '#0F6B66'}">${esc(cut(a.category, 22))}</text>` +
    `<text x="80" y="153" font-size="9.5" font-weight="500" fill="${dark ? '#FFFFFF' : '#475467'}" opacity="${dark ? '0.78' : '1'}">${esc(cut(a.product, 26))}</text>` +
    `<path d="M8 162H152V182Q152 192 142 192H18Q8 192 8 182Z" fill="${dark ? '#083E3B' : '#0F6B66'}"/>` +
    `<text x="80" y="181" font-size="10.5" font-weight="700" letter-spacing="1.6" fill="${dark ? '#F6C453' : '#FFFFFF'}">${esc(`NAIVIEW · ${a.season.toUpperCase()}`)}</text></g></svg>`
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
