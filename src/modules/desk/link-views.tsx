/** Review links a burst paused (section 37): the Trust desk checks the reviews written from each. */
import { formatMoment, num } from '../../platform/text';
import { Alert, Button, Card, Chip, CsrfField } from '../../views/ui';
import { type BurstView, kindName } from '../invites';
import { reviewRef, STATUS_LABEL } from '../reviews';

export function LinkBurstsPage(props: { items: BurstView[]; done?: string; csrf: string }) {
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Review link bursts</h1>
          <p class="sub">A review link pauses itself when one network opens it too often. Read the reviews written from it, then mark it checked.</p>
        </div>
      </div>
      {props.done ? (
        <Alert tone="info" role="status">
          {props.done}
        </Alert>
      ) : null}
      {props.items.length === 0 ? (
        <Card>
          <p class="p">No bursts to check.</p>
        </Card>
      ) : (
        <ul class="stack scam-list">
          {props.items.map(({ link: k, listing: l, reviews }) => (
            <li>
              <Card>
                <div class="row row-between">
                  <h2 class="h3">
                    “{k.name}” · {kindName(k.kind)}
                  </h2>
                  <Chip tone={k.status === 'paused' ? 'warn' : k.status === 'live' ? 'blue' : 'neutral'}>{k.status === 'paused' ? 'Paused' : k.status === 'live' ? 'Resumed by the business' : 'Ended'}</Chip>
                </div>
                <p class="p">
                  {l ? `${l.name} by ${l.companyName}` : 'A product no longer listed'}. Paused {formatMoment(k.burstAt!)}: {num(k.burstOpens ?? 0)} opens from one network in 10 minutes.
                </p>
                {reviews.length ? (
                  <div class="stack stack-xs">
                    <span class="small">Reviews written from it in the day before:</span>
                    <ul class="row">
                      {reviews.map((r) => (
                        <li>
                          <a href={`/reviews/${r.publicId}`}>{reviewRef(r.publicId)}</a> <span class="small">{STATUS_LABEL[r.status as keyof typeof STATUS_LABEL] ?? r.status}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <p class="small">No reviews were written from it in the day before.</p>
                )}
                <form method="post" action={`/review-links/${k.id}/checked`}>
                  <CsrfField token={props.csrf} />
                  <Button kind="secondary" size="sm">
                    Mark checked<span class="visually-hidden"> “{k.name}”</span>
                  </Button>
                </form>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
