/** Award season (W07): the coming season's draft, holds, the second person's approval and taking an award away. */
import { formatDate, formatMoment, num } from '../../platform/text';
import { Alert, Button, Card, Chip, CsrfField, KeyValue, LinkButton, SelectField, Stat, TextArea, TextField, type Tone } from '../../views/ui';
import { AWARD_KINDS, AWARDS, type AwardKind, type DeskSeason, lastCountedDay, type Line, whyItWon } from '../discovery';
import { REASON } from './people-views';

export const RESULT: Record<Line['result'], [string, Tone]> = { wins: ['Wins', 'ok'], held: ['Held', 'warn'], barred: ['Can’t win', 'bad'], short: ['Not eligible', 'neutral'] };

/** Ratings and gains with one decimal; the other awards score a share. */
export const scoreText = (kind: AwardKind, value: number): string =>
  kind === 'top_rated' || kind === 'best_support' || kind === 'easiest' || kind === 'rising_star' ? value.toFixed(1) : `${value}%`;

export function resultNote(l: Line): string {
  if (l.result === 'barred') return `An award was taken away on ${formatDate(new Date(l.note!))}`;
  return l.note ?? '';
}

const RULES = [
  'Only verified reviews published before the cut-off count',
  'Reviews still being checked, or taken down, are left out',
  'A product that lost an award can’t win again for 12 months',
  'No plan, payment or sales contact is an input to the rules',
  'A second person approves the list: whoever built it last can’t',
  'Every build, hold, approval and removal is in the audit log',
];

export interface AwardForms {
  form: '' | 'hold' | 'remove';
  product?: string;
  code?: string;
  reason?: string;
  field?: 'product' | 'code' | 'reason';
  error?: string;
}

export function AwardSeasonPage(props: {
  d: DeskSeason;
  me: string;
  names: Map<string, string>;
  category: string;
  kind: AwardKind;
  now: Date;
  csrf: string;
  forms: AwardForms;
  done?: string;
  refused?: string;
}) {
  const { season, row, holds, awards } = props.d;
  const lines = row?.lines ?? [];
  const nameOf = (id: string | null | undefined) => (id ? (props.names.get(id) ?? 'A former staff member') : '');
  const early = props.now < season.cutoff;
  const categories = props.d.categories.filter((c) => lines.some((l) => l.categoryId === c.id));
  const picked = categories.find((c) => c.slug === props.category) ?? categories[0];
  const shown = picked ? lines.filter((l) => l.categoryId === picked.id && l.kind === props.kind) : [];
  const winning = lines.filter((l) => l.result === 'wins').length;
  const f = props.forms;
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">{`Award season ${season.label}`}</h1>
          <p class="sub">Each season’s awards come from the published rules. A second person approves the list before anything shows.</p>
        </div>
      </div>
      {props.done ? (
        <Alert tone="ok" role="status">
          {props.done}
        </Alert>
      ) : null}
      {props.refused ? (
        <Alert tone="bad" role="alert">
          {props.refused}
        </Alert>
      ) : null}

      <Card class="stack stack-sm" label="This season">
        {early ? (
          <p class="p">{`Reviews count until ${formatDate(lastCountedDay(season))}. The draft can be built from ${formatDate(season.cutoff)}.`}</p>
        ) : row?.state === 'approved' ? (
          <>
            <Chip tone="ok" icon="check">
              Approved
            </Chip>
            <p class="p">{`Approved by ${nameOf(row.approvedBy)} on ${formatMoment(row.approvedAt!)}. Built by ${nameOf(row.builtBy)}. Winners show on ${formatDate(season.announceAt)}; until then each badge code is under embargo.`}</p>
          </>
        ) : row ? (
          <>
            <p class="p">{`Draft built by ${row.builtBy === props.me ? 'you' : nameOf(row.builtBy)} on ${formatMoment(row.builtAt)}.`}</p>
            {row.builtBy === props.me ? <p class="small">You built this list, so a second person approves it. Holding a product builds it again, and whoever did that can’t approve either.</p> : null}
            <div class="row">
              <form method="post" action="/awards/approve">
                <CsrfField token={props.csrf} />
                <Button disabled={row.builtBy === props.me}>Approve winners list</Button>
              </form>
              <form method="post" action="/awards/build">
                <CsrfField token={props.csrf} />
                <Button kind="secondary">Build again</Button>
              </form>
            </div>
          </>
        ) : (
          <form method="post" action="/awards/build" class="stack stack-sm">
            <CsrfField token={props.csrf} />
            <p class="p">No draft yet. Building it checks every product against the rules; it changes nothing public.</p>
            <div>
              <Button>Build the draft list</Button>
            </div>
          </form>
        )}
      </Card>

      {row ? (
        <div class="cards cards-stats">
          <Stat label="Categories" value={num(categories.length)} note="With verified reviews counted" />
          <Stat label="Products checked" value={num(row.checked)} note="With a verified review this season" />
          <Stat label="Winning places" value={num(winning)} note={row.state === 'approved' ? 'Approved' : 'In the draft'} />
          <Stat label="Held" value={num(holds.length)} note="Kept out by a person" />
        </div>
      ) : null}

      {row && picked ? (
        <Card class="stack stack-sm" label="Draft list">
          <h2 class="h2">{`${picked.name}: ${AWARDS[props.kind].name}`}</h2>
          <p class="small">{AWARDS[props.kind].rule}</p>
          <form method="get" action="/awards" class="row">
            <SelectField id="category" label="Category" options={categories.map((c) => [c.slug, c.name])} value={picked.slug} />
            <SelectField id="award" label="Award" options={AWARD_KINDS.map((k) => [k, AWARDS[k].name])} value={props.kind} />
            <div>
              <Button kind="secondary">Show</Button>
            </div>
          </form>
          {shown.length ? (
            <div class="tbl-wrap">
              <table class="tbl">
                <thead>
                  <tr>
                    <th>Product</th>
                    <th class="num">{AWARDS[props.kind].score}</th>
                    <th class="num">Verified reviews</th>
                    <th class="num">Rank</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((l) => (
                    <tr>
                      <td class="strong">{l.name}</td>
                      <td class="num">{scoreText(props.kind, l.value)}</td>
                      <td class="num">{num(l.count)}</td>
                      <td class="num">{l.rank ?? '—'}</td>
                      <td>
                        <Chip tone={RESULT[l.result][1]}>{RESULT[l.result][0]}</Chip> <span class="small">{resultNote(l)}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p class="small">No product in this category has verified reviews that count for this award.</p>
          )}
          <div class="row">
            <LinkButton href="/awards.csv" kind="ghost" icon="download">
              Download as CSV
            </LinkButton>
          </div>
          <p class="small">Every category and award in the draft, with each result. Downloads are logged.</p>
        </Card>
      ) : null}

      {awards.length ? (
        <Card class="stack stack-sm" label="Awards">
          <h2 class="h2">Awards and badge codes</h2>
          <p class="small">Every award still within its year, from any season.</p>
          <div class="tbl-wrap">
            <table class="tbl">
              <thead>
                <tr>
                  <th>Badge code</th>
                  <th>Product</th>
                  <th>Award</th>
                  <th>Why it won</th>
                  <th>State</th>
                </tr>
              </thead>
              <tbody>
                {awards.map((w) => (
                  <tr>
                    <td>
                      <code>{w.code}</code>
                    </td>
                    <td class="strong">{w.name}</td>
                    <td>{`${AWARDS[w.kind].name}, ${w.seasonId.replace(/^(\d{4})-q(\d)$/, 'Q$2 $1')}`}</td>
                    <td>{whyItWon(w.kind, w.value, w.count)}</td>
                    <td>
                      {w.removedAt ? (
                        <Chip tone="bad">{`Taken away ${formatDate(w.removedAt)}`}</Chip>
                      ) : w.announceAt > props.now ? (
                        <Chip tone="neutral">{`Shows from ${formatDate(w.announceAt)}`}</Chip>
                      ) : (
                        <Chip tone="ok">Live</Chip>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {awards.some((w) => !w.removedAt) ? (
            <form method="post" action="/awards/remove" class="stack stack-sm" novalidate>
              <CsrfField token={props.csrf} />
              <h3 class="h3">Take an award away</h3>
              <p class="small">For review gating or fake reviews. It goes at once, and the product can’t win again for 12 months.</p>
              <TextField id="code" label="Badge code" value={f.form === 'remove' ? f.code : ''} maxlength={8} error={f.form === 'remove' && f.field === 'code' ? f.error : undefined} />
              <TextArea
                id="remove-reason"
                name="reason"
                label="Reason"
                rows={3}
                maxlength={REASON.max}
                value={f.form === 'remove' ? f.reason : ''}
                error={f.form === 'remove' && f.field === 'reason' ? f.error : undefined}
                hint="Shown on the badge’s check page, so write it for anyone to read."
              />
              <div>
                <Button kind="danger">Take the award away</Button>
              </div>
            </form>
          ) : null}
        </Card>
      ) : row?.state === 'approved' ? (
        <Card class="stack stack-sm" label="Awards">
          <h2 class="h2">Awards and badge codes</h2>
          <p class="small">No product met an award’s rule this season.</p>
        </Card>
      ) : null}

      <div class="desk-grid">
        <Card class="stack stack-sm" label="Holds">
          <h2 class="h2">Held products</h2>
          {holds.length ? (
            <ul class="small-list">
              {holds.map((h) => {
                const name = lines.find((l) => l.listingId === h.listingId)?.name ?? 'A product';
                return (
                  <li>
                    <strong>{name}</strong>: {h.reason} <span class="muted">{`${nameOf(h.by)}, ${formatDate(h.at)}`}</span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p class="small">Nothing held this season.</p>
          )}
          {row?.state !== 'approved' ? (
            <form method="post" action="/awards/hold" class="stack stack-sm" novalidate>
              <CsrfField token={props.csrf} />
              <TextField
                id="product"
                label="Product address"
                hint="As in naiview.com/products/patang-crm: write patang-crm."
                value={f.form === 'hold' ? f.product : ''}
                maxlength={120}
                error={f.form === 'hold' && f.field === 'product' ? f.error : undefined}
              />
              <TextArea
                id="hold-reason"
                name="reason"
                label="Reason"
                rows={2}
                maxlength={REASON.max}
                value={f.form === 'hold' ? f.reason : ''}
                error={f.form === 'hold' && f.field === 'reason' ? f.error : undefined}
                hint="Such as an open case number. Leave it empty to let a held product back in."
              />
              <div>
                <Button kind="secondary">Save</Button>
              </div>
            </form>
          ) : null}
        </Card>
        <Card class="stack stack-sm" label="Timeline">
          <h2 class="h2">{`Season ${season.label}`}</h2>
          <KeyValue
            rows={[
              ['Rules', 'On naiview.com/awards'],
              ['Reviews counted until', formatDate(lastCountedDay(season))],
              ['Draft built', row ? `${formatDate(row.builtAt)}, ${nameOf(row.builtBy)}` : 'Not yet'],
              ['Second person approves', row?.approvedAt ? `${formatDate(row.approvedAt)}, ${nameOf(row.approvedBy)}` : 'Waiting'],
              ['Announced', formatDate(season.announceAt)],
            ]}
          />
          <h3 class="h3">Rules for every season</h3>
          <ul class="small-list">
            {RULES.map((t) => (
              <li>{t}</li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}
