/** The desk's agencies: the list, and one agency with its people, its clients and Remove. */
import { formatDate, num, plural } from '../../platform/text';
import { Alert, Button, Card, Chip, Crumbs, CsrfField, KeyValue, TextArea } from '../../views/ui';
import { AGENCY, type AgencyLine, type AgencyRow, type clientsOf, type peopleAt, taskList } from '../vendors';

type Client = Awaited<ReturnType<typeof clientsOf>>[number];
type Person = NonNullable<ReturnType<Awaited<ReturnType<typeof peopleAt>>['get']>>[number];

const STATUS = { active: ['Working', 'ok'], closed: ['Closed', 'neutral'], removed: ['Removed', 'bad'] } as const;
const chip = (s: string) => {
  const [label, tone] = STATUS[s as keyof typeof STATUS];
  return <Chip tone={tone}>{label}</Chip>;
};

export function AgenciesDeskPage(props: { items: AgencyLine[] }) {
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Agencies</h1>
          <p class="sub">Agencies that work on other businesses’ pages, with an owner’s permission.</p>
        </div>
      </div>
      {props.items.length ? (
        <div class="tbl-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>Agency</th>
                <th>Status</th>
                <th class="num">Clients</th>
                <th class="num">Requests waiting</th>
                <th class="num">People</th>
                <th>Since</th>
              </tr>
            </thead>
            <tbody>
              {props.items.map((a) => (
                <tr>
                  <td>
                    <a class="strong" href={`/agencies/${a.id}`}>
                      {a.name}
                    </a>
                    <div class="small">{a.domain}</div>
                  </td>
                  <td>{chip(a.status)}</td>
                  <td class="num">{num(a.clients)}</td>
                  <td class="num">{num(a.waiting)}</td>
                  <td class="num">{num(a.people)}</td>
                  <td class="nowrap">{formatDate(a.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Card>
          <p class="p">No agency has signed up yet.</p>
        </Card>
      )}
      <p class="small">The 200 newest are shown.</p>
    </>
  );
}

export function AgencyDeskPage(props: { a: AgencyRow; clients: Client[]; people: Person[]; removedBy: string | null; form: { reason: string; error?: string }; done?: string; csrf: string }) {
  const { a, form } = props;
  const on = props.clients.filter((c) => c.state === 'on');
  return (
    <>
      <Crumbs items={[{ name: 'Agencies', href: '/agencies' }, { name: a.name }]} />
      <div class="desk-head">
        <div>
          <h1 class="h1">{a.name}</h1>
          <p class="sub">
            {a.domain} · {chip(a.status)}
          </p>
        </div>
      </div>
      {props.done ? (
        <Alert tone="info" role="status">
          {props.done}
        </Alert>
      ) : null}
      <Card label="Clients">
        <h2 class="h2">Clients</h2>
        {props.clients.length ? (
          <div class="tbl-wrap">
            <table class="tbl">
              <thead>
                <tr>
                  <th>Business</th>
                  <th>Tasks</th>
                  <th>State</th>
                  <th>Why they asked</th>
                </tr>
              </thead>
              <tbody>
                {props.clients.map((c) => (
                  <tr>
                    <td class="strong">{c.business}</td>
                    <td>{taskList(c.tasks.length ? c.tasks : c.asked)}</td>
                    <td>
                      {c.state === 'on'
                        ? `Working until ${formatDate(c.endsAt!)}`
                        : c.state === 'waiting'
                          ? `Waiting until ${formatDate(c.answerBy)}`
                          : `${c.how === 'declined' ? 'Turned down' : 'Over'}${c.endedAt ? ` since ${formatDate(c.endedAt)}` : ''}`}
                    </td>
                    <td>{c.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p class="p">No clients or requests.</p>
        )}
      </Card>
      <Card label="People">
        <h2 class="h2">People</h2>
        <p class="p">{props.people.filter((p) => p.status === 'active').map((p) => (p.role === 'owner' ? `${p.name} (owner)` : p.name)).join(', ') || 'Nobody.'}</p>
      </Card>
      {a.status === 'removed' ? (
        <Card label="Removed">
          <h2 class="h2">Removed</h2>
          <KeyValue rows={[['By', props.removedBy ?? ''], ['When', a.endedAt ? formatDate(a.endedAt) : ''], ['Why', a.removeReason ?? '']]} />
          <form method="post" action={`/agencies/${a.id}/restore`} class="stack">
            <CsrfField token={props.csrf} />
            <p class="small">Put it back only if removing it was a mistake. Its clients don’t come back: each business decides again.</p>
            <div>
              <Button kind="secondary">Put {a.name} back</Button>
            </div>
          </form>
        </Card>
      ) : a.status === 'active' ? (
        <Card label="Remove this agency">
          <h2 class="h2">Remove this agency</h2>
          <p class="p">
            For an agency that broke a rule. Its access ends at once{on.length ? `, and the owners of ${plural(on.length, 'client')} get an email with your reason` : ''}. It can’t sign up again with this website.
          </p>
          <form method="post" action={`/agencies/${a.id}/remove`} class="stack" novalidate>
            <CsrfField token={props.csrf} />
            <TextArea id="reason" label="Reason" hint={`Its clients and its owners read this. ${AGENCY.removeReason[0]} to ${AGENCY.removeReason[1]} characters. Say what it did, not who reported it.`} value={form.reason} error={form.error} rows={3} maxlength={AGENCY.removeReason[1] + 100} />
            <div>
              <Button kind="danger">Remove {a.name}</Button>
            </div>
          </form>
        </Card>
      ) : null}
    </>
  );
}
