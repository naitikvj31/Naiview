/** The business side of an ownership dispute (F03-F05): opening one, and the page where both sides send documents. */
import type { FieldError } from '../../platform/forms';
import { formatDate, num } from '../../platform/text';
import { Alert, Button, Card, CsrfField, ErrorSummary, errFor, FileField, LinkButton, LogoTile, TextArea } from '../../views/ui';
import type { ListingRow } from '../catalog';
import { describeFile } from '../reviews';
import { DISPUTE, type DisputeView } from './disputes';

const ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp';
const HELPS = ['The company’s certificate of incorporation or tax registration', 'A letter on company letterhead naming you as its representative', 'A bill for the product’s domain or trademark in the company’s name'];

function Head(props: { listing: ListingRow; title: string }) {
  const l = props.listing;
  return (
    <div class="row">
      <LogoTile name={l.name} color={l.logoColor} logo={l.logo} />
      <div class="stack-xs stack grow">
        <h1 class="h2-lg">{props.title}</h1>
        <span class="small">
          {l.companyName} · {l.websiteDomain}
        </span>
      </div>
    </div>
  );
}

export function DisputeFormPage(props: { listing: ListingRow; reason: string; errors: FieldError[]; csrf: string }) {
  const l = props.listing;
  return (
    <div class="wrap wrap-narrow">
      <Card>
        <Head listing={l} title={`Dispute who owns ${l.name}`} />
        <ErrorSummary errors={props.errors} />
        <p class="p">
          If the people managing this page don’t speak for {l.companyName}, tell us. We ask both sides for documents, due in {DISPUTE.docDays} days, and a senior moderator decides. Nothing
          changes until then.
        </p>
        <form method="post" action={`/business/claim/${l.slug}/dispute`} class="stack">
          <CsrfField token={props.csrf} />
          <TextArea
            id="reason"
            label="Why should the page be yours?"
            hint={`Say what you do at ${l.companyName} and what’s wrong. Only NaiView’s moderators read it. ${DISPUTE.reasonMin} to ${num(DISPUTE.reasonMax)} characters.`}
            value={props.reason}
            error={errFor(props.errors, 'reason')}
            rows={5}
            maxlength={DISPUTE.reasonMax}
            minChars={DISPUTE.reasonMin}
          />
          <div>
            <Button>Open the dispute</Button>
          </div>
        </form>
        <p class="small">
          A colleague manages it? <a href={`/business/claim/${l.slug}`}>Ask to join the team</a> instead.
        </p>
      </Card>
    </div>
  );
}

/** Why a dispute can't be opened right now. */
export function DisputeBlockedPage(props: { listing: ListingRow; until?: Date }) {
  const l = props.listing;
  return (
    <div class="wrap wrap-narrow">
      <Card>
        <Head listing={l} title={`Dispute who owns ${l.name}`} />
        {props.until ? (
          <Alert tone="info" title={`You can dispute it again from ${formatDate(props.until)}`}>
            We decided who owns {l.name} less than {DISPUTE.againDays} days ago.
          </Alert>
        ) : (
          <Alert tone="info" title="Someone already disputes who owns it">
            A senior moderator decides that one first. Nothing changes until then.
          </Alert>
        )}
      </Card>
    </div>
  );
}

function Ended(props: { v: DisputeView }) {
  const { d, side, listing } = props.v;
  const on = formatDate(d.endedAt ?? d.createdAt);
  if (d.status === 'withdrawn') {
    return (
      <Alert tone="info" title="Withdrawn">
        {side === 'claimant' ? `You withdrew this dispute on ${on}.` : `The claimant withdrew it on ${on}. Nothing changed.`} The documents are deleted.
      </Alert>
    );
  }
  const ours = (d.status === 'moved') === (side === 'claimant');
  return (
    <Card>
      <h2 class="h2">{ours ? `${listing.name} is yours to manage` : side === 'claimant' ? 'The page stays with its current team' : 'The page belongs to the claimant'}</h2>
      <p class="p">We checked the documents from both sides and decided on {on}. We’ve deleted the documents.</p>
      {d.status === 'moved' && side === 'claimant' ? (
        <div>
          <LinkButton href={`/business/listings/${listing.slug}`}>Open dashboard</LinkButton>
        </div>
      ) : null}
    </Card>
  );
}

export function DisputePage(props: { v: DisputeView; csrf: string; done?: string; error?: string }) {
  const { d, side, files, listing: l } = props.v;
  const left = DISPUTE.filesPerSide - files.length;
  return (
    <div class="wrap wrap-narrow stack stack-lg">
      {props.done ? (
        <Alert tone="ok" role="status">
          {props.done}
        </Alert>
      ) : null}
      {props.error && (d.status !== 'open' || left <= 0) ? (
        <Alert tone="warn" role="alert">
          {props.error}
        </Alert>
      ) : null}
      <Card>
        <Head listing={l} title={`Who owns ${l.name}`} />
        <p class="small">
          Claim {d.ref} · opened {formatDate(d.createdAt)}
        </p>
      </Card>
      {d.status !== 'open' ? (
        <Ended v={props.v} />
      ) : (
        <>
          <Alert tone={side === 'business' ? 'warn' : 'info'} title={`Send documents by ${formatDate(d.docsDueAt)}`}>
            {side === 'business'
              ? `Someone with an email at ${props.v.claimantDomain} says ${l.name} should be theirs. Nothing changes unless a senior moderator decides so.`
              : 'A senior moderator decides once both sides have sent documents, or after that date. Nothing changes until then.'}
          </Alert>
          <Card>
            <h2 class="h2">Documents that help</h2>
            <ul class="stack stack-sm">
              {HELPS.map((h) => (
                <li>{h}</li>
              ))}
            </ul>
            <p class="small">We don’t tell either side who the other is. Documents are encrypted, only the people deciding can open them, and they’re deleted once it’s decided.</p>
          </Card>
          <Card>
            <h2 class="h2">Your documents</h2>
            {files.length ? (
              <ul class="stack stack-sm">
                {files.map((f) => (
                  <li>
                    {describeFile(f)} · added {formatDate(f.createdAt)}
                  </li>
                ))}
              </ul>
            ) : (
              <p class="p">None yet.</p>
            )}
            {left > 0 ? (
              <form method="post" action={`/business/claims/${d.ref}/files`} enctype="multipart/form-data" class="stack">
                <CsrfField token={props.csrf} />
                <FileField id="doc" label="Add a document" accept={ACCEPT} hint={`PDF, JPG, PNG or WebP, up to 5 MB. One at a time; ${left} more at most.`} error={props.error} />
                <div>
                  <Button>Add the document</Button>
                </div>
              </form>
            ) : (
              <p class="small">That’s {DISPUTE.filesPerSide}, the most we take.</p>
            )}
          </Card>
          {side === 'claimant' ? (
            <Card>
              <h2 class="h2">Changed your mind?</h2>
              <form method="post" action={`/business/claims/${d.ref}/withdraw`}>
                <CsrfField token={props.csrf} />
                <Button kind="secondary">Withdraw the dispute</Button>
              </form>
              <p class="small">Both sides’ documents are deleted at once.</p>
            </Card>
          ) : (
            <p class="small">
              If it’s a colleague, you can <a href={`/business/team/${d.vendorId}`}>add them to your team</a> instead.
            </p>
          )}
        </>
      )}
    </div>
  );
}
