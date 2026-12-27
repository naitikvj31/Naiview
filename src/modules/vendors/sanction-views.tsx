/** What a business sees of its sanctions on its dashboard, while each is in force. */
import { formatDate, plural } from '../../platform/text';
import { Alert } from '../../views/ui';
import type { SanctionRow } from './sanctions';

function title(s: SanctionRow, product: string): string {
  const until = formatDate(s.until!);
  if (s.step === 'warning') return `A warning, on record until ${until}`;
  if (s.step === 'strike') return `A strike, on record until ${until}`;
  if (s.step === 'closed') return `Review collection is closed until ${until}`;
  return `A consumer alert is on the ${product} page until ${until}`;
}

const EFFECT: Record<string, (s: SanctionRow) => string> = {
  warning: () => 'Nothing on your page has changed.',
  strike: (s) => (s.removed ? `We removed ${plural(s.removed, 'review')}, each with a public note.` : 'It’s on your record.'),
  closed: () => 'Invites and review links don’t work, and QR codes open your page instead of the review form. Published reviews stay up, and you can still reply.',
  alert: () => 'Buyers see a consumer alert above its reviews. Your reviews stay up, and you can still reply.',
};

/** The emails say a reply within 30 days appeals; after that the case number is all that's left to show. */
const APPEAL_DAYS = 30 * 86_400_000;

export function SanctionNotices(props: { items: SanctionRow[]; products: Map<string, string>; now: Date }) {
  return (
    <>
      {props.items.map((s) => {
        const by = new Date((s.approvedAt ?? s.openedAt).getTime() + APPEAL_DAYS);
        return (
          <Alert tone={s.step === 'closed' || s.step === 'alert' ? 'bad' : 'warn'} title={title(s, props.products.get(s.listingId) ?? 'product')}>
            <p>
              We found that {s.finding}. {EFFECT[s.step]!(s)}
            </p>
            <p class="small">{by > props.now ? `Case ${s.caseId}. Think we got this wrong? Reply to our email about it by ${formatDate(by)}.` : `Case ${s.caseId}.`}</p>
          </Alert>
        );
      })}
    </>
  );
}
