/** The words a business may use about a need its reviewers answered. Pure functions only. */
import { formatDate, num } from '../../platform/text';

const ATTR: Record<string, string> = { '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' };
const attr = (s: string) => s.replace(/[&"<>]/g, (ch) => ATTR[ch]!);

export const BADGE = { width: 300, height: 84 } as const;

/** A need's badge, or with no need the rating badge (S07). */
export const badgePath = (listing: string, need?: string): string => (need ? `/badge/${listing}/${need}.svg` : `/badge/${listing}.svg`);

/**
 * The code a business pastes on its website. The badge itself decides what to show, so the alt text makes no claim. The
 * link is nofollow: search engines ask that of links handed out inside a widget.
 */
export function badgeCode(site: string, l: { slug: string; name: string }, need?: string): string {
  return `<a href="${site}/products/${l.slug}/reviews" rel="nofollow"><img src="${site}${badgePath(l.slug, need)}" width="${BADGE.width}" height="${BADGE.height}" alt="${attr(l.name)} on NaiView" loading="lazy"></a>`;
}

/** A line for adverts and proposals. It carries its source and date, which advertising rules expect of a claim. */
export function claimLine(product: string, need: string, answers: { yes: number; total: number }, now: Date): string {
  return `“${need}” works for ${num(answers.yes)} of ${num(answers.total)} reviewers. Source: NaiView reviews of ${product}, ${formatDate(now)}.`;
}

export const WIDGET_LAYOUTS = [
  ['grid', 'Grid'],
  ['carousel', 'Carousel'],
] as const;
export const WIDGET_MINS = [
  ['0', 'All'],
  ['3', '3 stars and up'],
  ['4', '4 stars and up'],
] as const;
export type WidgetLayout = (typeof WIDGET_LAYOUTS)[number][0];
export type WidgetMin = (typeof WIDGET_MINS)[number][0];

/** The reviews widget's code (S07). The slug is checked before it gets here, so nothing in it needs escaping. */
export function widgetCode(site: string, slug: string, layout: WidgetLayout, min: WidgetMin): string {
  return `<div data-naiview-product="${slug}" data-layout="${layout}" data-min="${min}"></div>\n<script async src="${site}/widget/v1.js"></script>`;
}
