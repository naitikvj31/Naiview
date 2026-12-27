/** Moving a review to the right product of the same company (C17): the form, and the last moves from the audit log. */
import type { FieldError } from '../../platform/forms';
import { formatMoment } from '../../platform/text';
import { Alert, Button, Card, CsrfField, ErrorSummary, errFor, TextArea, TextField } from '../../views/ui';
import { MOVE, type MoveForm, reviewRef } from '../reviews';

export interface Move {
  at: Date;
  by: string;
  review: string;
  from: string;
  to: string;
  reason: string;
}

export function ReviewMovesPage(props: { csrf: string; form: MoveForm; errors: FieldError[]; moves: Move[]; done?: string }) {
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Move a review</h1>
          <p class="sub">For a review on the wrong product of the right company. Its words, rating, proof and reply go with it, and the reviewer gets an email.</p>
        </div>
      </div>
      {props.done ? (
        <Alert tone="ok" role="status">
          {props.done}
        </Alert>
      ) : null}
      <div class="desk-grid">
        <Card tag="section" label="Move it" id="move">
          <h2 class="h2">Move it</h2>
          <ErrorSummary errors={props.errors} />
          <form method="post" action="/review-moves#move" class="stack" novalidate>
            <CsrfField token={props.csrf} />
            <TextField id="review" label="Review ID" hint="Like R-AB12CD34, from the review queue or a report." value={props.form.review} maxlength={20} autocomplete="off" error={errFor(props.errors, 'review')} />
            <TextField id="to" label="Right product" hint="Its page address, like /products/saral-books. Only the same company’s products." value={props.form.to} maxlength={200} autocomplete="off" error={errFor(props.errors, 'to')} />
            <TextArea
              id="reason"
              label="Why"
              hint={`${MOVE.reasonMin} to ${MOVE.reasonMax} characters. It goes in the audit log.`}
              value={props.form.reason}
              rows={3}
              maxlength={MOVE.reasonMax}
              minChars={MOVE.reasonMin}
              error={errFor(props.errors, 'reason')}
            />
            <Button type="submit">Move the review</Button>
          </form>
        </Card>
        <Card tag="section" label="Recent moves">
          <h2 class="h2">Recent moves</h2>
          {props.moves.length ? (
            <ul class="risk-list">
              {props.moves.map((m) => (
                <li>
                  <span class="stack stack-sm">
                    <span class="strong">
                      {reviewRef(m.review)}: {m.from} to {m.to}
                    </span>
                    <span class="small">{m.reason}</span>
                    <span class="small muted">
                      {m.by}, {formatMoment(m.at)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p class="p muted">None yet.</p>
          )}
        </Card>
      </div>
    </>
  );
}
