/** Approvals (Z05): every change on the desk that waits for a second person, in one list. Each is decided on its own page. */
import { formatMoment } from '../../platform/text';
import { Card, Chip, Icon, LinkButton } from '../../views/ui';
import { howLong } from './views';

export interface Approval {
  ref: string;
  kind: string;
  what: string;
  by: string;
  mine: boolean;
  at: Date;
  href: string;
}

const NEEDS_TWO = [
  'Approving an award season’s winners list',
  'Removing reviews or the part a copyright notice names, hiding reviews in India or sharing data for a legal request',
  'Showing reviews in India again when an order ends',
  'Locking a review ring’s accounts or taking down its reviews: trust leads only',
  'Closing a business’s review collection or showing a consumer alert: trust leads only',
  'Banning a member account: trust leads only',
  'Deleting an account when a member who can’t sign in asked by email: support and trust leads',
  'Announcing a change to the terms, the privacy notice or the subprocessors',
  'Sending the newsletter, and publishing a transparency report',
  'Adding, changing or turning off an extra question on the review form',
  'A discount above 20% on a plan: a sales manager and an admin, neither of them the seller',
  'A refund over $500 for one payment: admins only',
];

export function ApprovalsPage(props: { items: Approval[]; now: Date }) {
  const theirs = props.items.filter((a) => !a.mine).length;
  return (
    <>
      <section class="stack stack-sm">
        <h1 class="h1">Approvals</h1>
        <p class="lead">Changes that wait for a second person. Whoever asked can’t approve their own.</p>
      </section>
      <Card class="stack">
        <h2 class="h2">Waiting for a second person</h2>
        {props.items.length ? (
          <>
            <p class="small muted">{theirs ? `${theirs} for you to decide.` : 'Each one waits for someone other than you.'}</p>
            <ul class="stack">
              {props.items.map((a) => (
                <li class="row row-between">
                  <span class="stack stack-xs grow">
                    <span class="row row-sm">
                      <Chip tone="blue">{a.kind}</Chip>
                      <span class="strong">{a.ref}</span>
                      {a.mine ? <Chip tone="neutral">You asked</Chip> : null}
                    </span>
                    <span>{a.what}</span>
                    <span class="small">
                      Asked by {a.by}, {howLong(props.now.getTime() - a.at.getTime())} ago ({formatMoment(a.at)})
                    </span>
                  </span>
                  <LinkButton href={a.href} kind={a.mine ? 'secondary' : 'primary'} size="sm" label={`Open ${a.ref}`}>
                    Open
                  </LinkButton>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p class="p">Nothing waits for a second person.</p>
        )}
      </Card>
      <Card class="stack stack-sm">
        <h2 class="h2">What needs two people</h2>
        <ul class="checklist">
          {NEEDS_TWO.map((t) => (
            <li>
              <Icon name="check" /> {t}
            </li>
          ))}
        </ul>
        <p class="small">The database refuses an approval by the person who asked, so a screen can’t get it wrong.</p>
      </Card>
    </>
  );
}
