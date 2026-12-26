/** Platform admin home (Z01): the numbers that matter, every page an admin runs, and what no admin can do. */
import { num } from '../../platform/text';
import { Card, Icon, type IconName, LinkButton, Stat } from '../../views/ui';

export interface AdminHome {
  people: { members: number; business: number; staff: number };
  month: { published: number; waiting: number; notPublished: number };
  approvals: number;
  twoStep: { business: number; businessOn: number; members: number; membersOn: number };
  links: { label: string; href: string; icon: IconName; about: string }[];
}

// Each is refused in code, and approvals and the audit log by database rules too. None has a setting to turn it off.
const NEVER = [
  'See or set anyone’s password',
  'Sign in as another person',
  'Change a review’s words or stars',
  'Change their own roles',
  'Approve their own change',
  'Edit or delete the audit log',
  'Turn off the leak check or the audit log',
];

const share = (on: number, of: number) => (of ? `${Math.round((on / of) * 100)}%` : 'No one yet');

export function AdminHomePage(props: { d: AdminHome }) {
  const { people, month, twoStep } = props.d;
  const reviewers = Math.max(0, people.members - people.business);
  return (
    <>
      <div class="row row-between row-top">
        <section class="stack stack-sm">
          <h1 class="h1">Platform admin</h1>
          <p class="lead">Everything NaiView runs, in one place. Every staff action is logged.</p>
        </section>
        <LinkButton href="/approvals" icon="check">
          Approvals ({num(props.d.approvals)})
        </LinkButton>
      </div>
      <div class="cards cards-stats">
        <Stat label="People" value={people.members + people.staff} note={`${num(reviewers)} reviewers · ${num(people.business)} business users · ${num(people.staff)} staff`} />
        <Stat label="Reviews this month" value={month.published + month.waiting + month.notPublished} note={`${num(month.published)} published · ${num(month.waiting)} waiting · ${num(month.notPublished)} not published`} />
        <Stat label="Waiting for you" value={props.d.approvals} note="Changes someone else asked for" />
      </div>
      <div class="two-col">
        <Card class="main">
          <h2 class="h2">Everything you run</h2>
          <div class="tile-grid">
            {props.d.links.map((l) => (
              <a class="cat-card run-tile" href={l.href}>
                <span class="cat-ic">
                  <Icon name={l.icon} size={20} />
                </span>
                <span class="stack stack-xs">
                  <span class="strong">{l.label}</span>
                  {l.about}
                </span>
              </a>
            ))}
          </div>
        </Card>
        <div class="side">
          <Card>
            <h2 class="h2">Second step at sign-in</h2>
            <dl class="kv">
              <div>
                <dt>
                  Business team members
                  <span class="kv-note">Team changes and removal requests need it, 7 days after joining</span>
                </dt>
                <dd>{share(twoStep.businessOn, twoStep.business)}</dd>
              </div>
              <div>
                <dt>Reviewers</dt>
                <dd>{share(twoStep.membersOn - twoStep.businessOn, twoStep.members - twoStep.business)}</dd>
              </div>
              <div>
                <dt>Staff</dt>
                <dd>A passkey, every time</dd>
              </div>
            </dl>
          </Card>
          <Card>
            <h2 class="h2">What no admin can do</h2>
            <ul class="checklist cons">
              {NEVER.map((t) => (
                <li>
                  <Icon name="x" /> {t}
                </li>
              ))}
            </ul>
            <p class="small">Approvals and the audit log are locked by database rules too, not only by these screens.</p>
          </Card>
        </div>
      </div>
    </>
  );
}
