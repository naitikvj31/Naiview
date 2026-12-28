/** Screen L03: the print kit. Ready designs with a QR code that opens the listing's review form. */
import { raw } from 'hono/html';
import { Alert, Button, Card, Crumbs, Icon, LinkButton, TextField } from '../../views/ui';
import type { ListingRow } from '../catalog';
import { PRINT } from './domain';

export type Design = 'insert' | 'standee';

/** The words on each design. Every one asks for an honest review and nothing else. */
function words(l: ListingRow, short: string) {
  return {
    insertTitle: `Used ${l.name}?`,
    insertText: 'Tell other buyers what you think. Honest reviews only.',
    standeeTitle: 'Used our product?',
    standeeText: 'Tell others what you honestly think, on NaiView.',
    scan: `Scan to review on NaiView · ${l.companyName} sees your review only after it’s published`,
    footer: `How was your experience? Review us on NaiView: ${short}`,
  };
}

function Insert(props: { l: ListingRow; short: string; qr: string }) {
  const w = words(props.l, props.short);
  return (
    <div class="print-insert">
      <div class="stack stack-xs">
        <strong class="print-title">{w.insertTitle}</strong>
        <span class="small">{w.insertText}</span>
        <span class="print-link">{props.short}</span>
      </div>
      <span class="print-qr">{raw(props.qr)}</span>
    </div>
  );
}

function Standee(props: { l: ListingRow; short: string; qr: string }) {
  const w = words(props.l, props.short);
  return (
    <div class="print-standee">
      <strong class="print-title">{w.standeeTitle}</strong>
      <span>{w.standeeText}</span>
      <span class="print-qr">{raw(props.qr)}</span>
      <span class="print-link">{props.short}</span>
      <span class="small">{w.scan}</span>
    </div>
  );
}

const RULES = [
  'Ask every customer the same way',
  'Ask for an honest review, never a rating',
  'No money, discounts or gifts for a review',
  'Print the link as it is: it opens the review form for this product',
];

export function PrintKitPage(props: { listing: ListingRow; short: string; qr: string; wording: string | null; problems: string[] }) {
  const { listing: l, short, qr } = props;
  const base = `/business/listings/${l.slug}`;
  const w = words(l, short);
  return (
    <div class="wrap">
      <Crumbs items={[{ name: 'Your listings', href: '/business' }, { name: l.name, href: base }, { name: 'Invite customers', href: `${base}/invites` }, { name: 'Print kit' }]} />
      <div class="stack stack-sm">
        <h1 class="h1">Print kit</h1>
        <p class="sub">Ready designs for packaging, counters and invoices. Each one opens {l.name}’s review form on NaiView.</p>
      </div>
      <Card label="Your review link">
        <h2 class="h2">Your review link</h2>
        <p class="print-link print-link-big">{short}</p>
        <p class="p">Anyone can use it, as often as they like. Reviews from it are checked like every other review, and you see them only once they’re published.</p>
        <div class="row">
          <LinkButton href={`${base}/qr.svg`} kind="secondary" icon="download">
            Download QR code (SVG)
          </LinkButton>
        </div>
      </Card>
      <div class="cards print-designs">
        <Card label="Packaging insert">
          <div class="stack stack-xs">
            <h2 class="h3">Packaging insert</h2>
            <span class="small">9 × 5 cm, 10 to an A4 sheet</span>
          </div>
          <Insert l={l} short={short} qr={qr} />
          <div class="row">
            <LinkButton href={`${base}/print/insert`} icon="file">
              Print inserts
            </LinkButton>
          </div>
        </Card>
        <Card label="Counter standee">
          <div class="stack stack-xs">
            <h2 class="h3">Counter standee</h2>
            <span class="small">A5</span>
          </div>
          <Standee l={l} short={short} qr={qr} />
          <div class="row">
            <LinkButton href={`${base}/print/standee`} icon="file">
              Print standee
            </LinkButton>
          </div>
        </Card>
        <Card label="Invoice footer">
          <div class="stack stack-xs">
            <h2 class="h3">Invoice footer</h2>
            <span class="small">One line</span>
          </div>
          <div class="field">
            <label for="f-footer">
              Copy it into your invoice template
            </label>
            <textarea id="f-footer" class="input" readonly rows={3}>
              {w.footer}
            </textarea>
          </div>
        </Card>
      </div>
      <div class="two-col">
        <div class="main">
          <Card label="Check your own wording" id="wording">
            <h2 class="h2">Check your own wording</h2>
            <form method="get" action={`${base}/print#wording`} class="stack" novalidate>
              <TextField id="copy" label="The line you want to print" hint={`Up to ${PRINT.wordingMax} characters.`} value={props.wording ?? ''} maxlength={300} />
              <div>
                <Button kind="secondary">Check wording</Button>
              </div>
            </form>
            {props.wording === null ? null : props.problems.length === 0 ? (
              <Alert tone="ok" role="status">
                Looks good. This wording asks for an honest review.
              </Alert>
            ) : (
              <Alert tone="bad" role="status" title={`Change ${props.problems.length === 1 ? '1 thing' : `${props.problems.length} things`} before printing`}>
                <ul class="print-problems">
                  {props.problems.map((p) => (
                    <li>{p}</li>
                  ))}
                </ul>
              </Alert>
            )}
          </Card>
        </div>
        <div class="side">
          <Card label="Print rules">
            <h2 class="h2">Print rules</h2>
            <ul class="checks">
              {RULES.map((t) => (
                <li>
                  <Icon name="check" size={16} />
                  <span>{t}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}

/** The page that prints: only the sheet shows on paper. */
export function PrintSheetPage(props: { listing: ListingRow; design: Design; short: string; qr: string }) {
  const { listing: l, design, short, qr } = props;
  const back = `/business/listings/${l.slug}/print`;
  return (
    <div class="wrap">
      <div class="no-print stack stack-sm">
        <a href={back} class="small">
          ← Print kit
        </a>
        <h1 class="h1">{design === 'insert' ? 'Packaging inserts' : 'Counter standee'}</h1>
        <p class="sub">{design === 'insert' ? 'Print on A4 at 100% scale, then cut along the lines.' : 'Print on A5, or on A4 at 100% scale and trim.'} Use your browser’s Print.</p>
        <div class="row">
          <button type="button" class="btn" data-print hidden>
            Print
          </button>
        </div>
      </div>
      {design === 'insert' ? (
        <div class="print-sheet print-sheet-inserts">
          {Array.from({ length: 10 }, () => (
            <Insert l={l} short={short} qr={qr} />
          ))}
        </div>
      ) : (
        <div class="print-sheet">
          <Standee l={l} short={short} qr={qr} />
        </div>
      )}
    </div>
  );
}
