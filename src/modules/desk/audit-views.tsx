/** The desk's audit log (A08): every action in order, and whether the hash chain still holds. */
import { formatMoment, num } from '../../platform/text';
import { currentZone, zoneLabel } from '../../platform/zone';
import { Alert, Button, Card, CsrfField, LinkButton, SelectField } from '../../views/ui';

export const AUDIT_GROUPS: [key: string, label: string, prefixes: string[]][] = [
  ['reviews', 'Reviews, questions, reports and proof', ['review.', 'report.', 'request.', 'proof.', 'community.']],
  ['listings', 'Listings, links, needs, business teams and agencies', ['listing.', 'link.', 'need.', 'vendor.', 'agency.']],
  ['invites', 'Invites, review links and automations', ['invite.', 'invites.', 'automation.']],
  ['accounts', 'Accounts, sign-ins and data', ['account.', 'session.', 'data.', 'confirm.', 'people.']],
  ['staff', 'Staff and the desk', ['staff.', 'audit.', 'seo.', 'reliability.']],
  ['safety', 'Scam reports', ['safety.']],
  ['sales', 'Sales desk', ['sales.']],
];

export const AUDIT_PERIODS: [key: string, label: string, days: number | null][] = [
  ['7', 'Last 7 days', 7],
  ['1', 'Today and yesterday', 1],
  ['30', 'Last 30 days', 30],
  ['all', 'Everything', null],
];

export interface AuditFilter {
  who: string;
  group: string;
  period: string;
}

export interface AuditLine {
  seq: number;
  at: Date;
  who: string;
  action: string;
  target: string;
  detail: string;
  hash: string;
}

export interface CheckView {
  at: Date;
  entries: number;
  brokenSeq: number | null;
  byName: string | null;
}

const query = (f: AuditFilter, extra: Record<string, string> = {}) => new URLSearchParams({ ...f, ...extra }).toString();

export function AuditPage(props: { lines: AuditLine[]; filter: AuditFilter; people: [string, string][]; check: CheckView | null; older: number | null; csrf: string; done?: string }) {
  const c = props.check;
  const zone = currentZone();
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Audit log</h1>
          <p class="sub">Every staff, member and system action, in order. Each entry carries the hash of the one before it, so changing or removing one breaks the chain.</p>
        </div>
      </div>
      {props.done ? (
        <Alert tone="info" role="status">
          {props.done}
        </Alert>
      ) : null}
      {!c ? (
        <Alert tone="info" title="Not checked yet">
          <p>The chain is checked once a day. Check it now to see where it stands.</p>
        </Alert>
      ) : c.brokenSeq === null ? (
        <Alert tone="ok" title="Chain intact">
          <p>
            Checked {formatMoment(c.at)}
            {c.byName ? ` by ${c.byName}` : ''}: {num(c.entries)} entries, none changed or missing.
          </p>
        </Alert>
      ) : (
        <Alert tone="bad" role="alert" title={`Chain broken at entry ${num(c.brokenSeq)}`}>
          <p>Checked {formatMoment(c.at)}. An entry was changed or removed. Tell the security lead before anything else.</p>
        </Alert>
      )}
      <form method="post" action="/audit/check">
        <CsrfField token={props.csrf} />
        <Button kind="secondary" size="sm" icon="shield">
          Check now
        </Button>
      </form>
      <Card label="Filter the log">
        <form method="get" action="/audit" class="filterbar">
          <SelectField id="who" label="Person" placeholder="Everyone" options={props.people} value={props.filter.who} />
          <SelectField id="group" label="Action" placeholder="All actions" options={AUDIT_GROUPS.map(([k, l]) => [k, l])} value={props.filter.group} />
          <SelectField id="period" label="Period" placeholder="Last 7 days" options={AUDIT_PERIODS.filter(([k]) => k !== '7').map(([k, l]) => [k, l])} value={props.filter.period === '7' ? '' : props.filter.period} />
          <div>
            <Button>Show</Button>
          </div>
        </form>
      </Card>
      {props.lines.length === 0 ? (
        <Card>
          <p class="p">Nothing matches these filters.</p>
        </Card>
      ) : (
        <div class="tbl-wrap">
          <table class="tbl tbl-cards">
            <thead>
              <tr>
                <th scope="col">Time ({zoneLabel(zone)})</th>
                <th scope="col">Person</th>
                <th scope="col">Action</th>
                <th scope="col">Target</th>
                <th scope="col">Detail</th>
                <th scope="col">Hash</th>
              </tr>
            </thead>
            <tbody>
              {props.lines.map((l) => (
                <tr>
                  <td data-label="Time">{formatMoment(l.at)}</td>
                  <td data-label="Person">{l.who}</td>
                  <td data-label="Action">
                    <code>{l.action}</code>
                  </td>
                  <td data-label="Target">{l.target}</td>
                  <td data-label="Detail" class="small">
                    {l.detail}
                  </td>
                  <td data-label="Hash">
                    <code title={l.hash}>
                      {l.hash.slice(0, 4)}…{l.hash.slice(-4)}
                    </code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div class="row">
        {props.older ? (
          <LinkButton href={`/audit?${query(props.filter, { before: String(props.older) })}`} kind="secondary">
            Older entries
          </LinkButton>
        ) : null}
        <LinkButton href={`/audit.csv?${query(props.filter)}`} kind="ghost" icon="download">
          Download as CSV
        </LinkButton>
      </div>
      <p class="small">No screen or role can change or delete an entry, and entries are kept with no end date. The CSV holds up to 10,000 entries and is itself logged.</p>
    </>
  );
}
