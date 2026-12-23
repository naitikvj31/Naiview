/** A business seen by support with its owners' permission (Y05): view only, with a banner, and every page logged for the owners. */
import { formatMoment, num } from '../../platform/text';
import { Alert, Card, KeyValue } from '../../views/ui';
import { ACCESS_AREA_LABEL, type AccessArea } from '../support';

export interface AccessProduct {
  name: string;
  slug: string;
  state: string;
  live: boolean;
  publicUrl: string;
  reviews: number;
  average: number | null;
  widget: string;
}

const STATE: Record<string, string> = { unclaimed: 'Live', claimed: 'Live', draft: 'Waiting for the desk', suspended: 'Suspended', discontinued: 'Discontinued' };

export function AccessViewPage(props: {
  id: string;
  business: string;
  area: AccessArea;
  ref: string;
  endsAt: Date;
  page: 'products' | 'team';
  products: AccessProduct[];
  team: { name: string; role: string }[];
}) {
  const base = `/support/access/${props.id}`;
  const dashboard = props.area === 'dashboard';
  return (
    <>
      <p class="small">
        <a href="/support">Support desk</a> › <a href={`/support/cases/${props.ref}`}>{props.ref}</a> › {props.business}
      </p>
      <div class="desk-head">
        <div>
          <h1 class="h1">{props.business}</h1>
          <p class="sub">{props.page === 'team' ? 'Team' : 'Products'}, view only</p>
        </div>
      </div>
      <Alert tone="warn" title={`Viewing ${props.business} with permission`}>
        {ACCESS_AREA_LABEL[props.area]}, for case {props.ref}, until {formatMoment(props.endsAt)}. View only. The owners see every page you open here.
      </Alert>
      {dashboard ? (
        <nav aria-label="Show" class="desk-filters">
          <a href={base} class="desk-filter" aria-current={props.page === 'products' ? 'true' : undefined}>
            Products
          </a>
          <a href={`${base}?page=team`} class="desk-filter" aria-current={props.page === 'team' ? 'true' : undefined}>
            Team
          </a>
        </nav>
      ) : null}
      {props.page === 'team' ? (
        <Card label="Team">
          <h2 class="h2">Team</h2>
          <p class="small">Names and roles only. Their addresses stay hidden.</p>
          <KeyValue rows={props.team.map((t): [string, string] => [t.name, t.role])} />
        </Card>
      ) : (
        <ul class="stack scam-list">
          {props.products.map((p) => (
            <li>
              <Card label={p.name}>
                <h2 class="h2">{p.name}</h2>
                <KeyValue
                  rows={[
                    ['On NaiView', STATE[p.state] ?? p.state],
                    ['Public page', p.live ? p.publicUrl : 'Not public'],
                    ...(dashboard ? [['Published reviews', p.reviews ? `${num(p.reviews)}, ${p.average!.toFixed(1)} on average` : 'None yet'] as [string, string]] : []),
                  ]}
                />
                <label class="label" for={`code-${p.slug}`}>
                  Widget code
                </label>
                <textarea class="input code" id={`code-${p.slug}`} rows={3} readonly>
                  {p.widget}
                </textarea>
                <p class="small">{p.live ? 'The widget shows reviews while the listing is live.' : 'The widget shows nothing until the listing is live.'}</p>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
