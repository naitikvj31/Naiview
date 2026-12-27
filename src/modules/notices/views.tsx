/** The subprocessors page, its email sign-up, and the notice of a coming change on the terms and privacy pages. */
import type { FieldError } from '../../platform/forms';
import { StatusPage } from '../../views/errors';
import { Alert, Button, Crumbs, CsrfField, ErrorSummary, errFor, KeyValue, LinkButton, TextField } from '../../views/ui';
import { CURRENT_SUBPROCESSORS, dayLabel, NOTICE, SUBPROCESSORS_PATH } from './domain';
import type { Subprocessor } from './service';

/** On the terms or privacy page, from approval until the change takes effect. `what` is "These terms change" or the like. */
export function ComingChanges(props: { what: string; items: { effectiveOn: string; changes: string[] }[] }) {
  if (!props.items.length) return null;
  return (
    <div id="changes" class="stack">
      {props.items.map((c) => (
        <Alert tone="info" title={`${props.what} on ${dayLabel(c.effectiveOn)}`}>
          <ul class="list">
            {c.changes.map((l) => (
              <li>{l}</li>
            ))}
          </ul>
        </Alert>
      ))}
    </div>
  );
}

function Company(props: { s: { company: string; purpose: string; data: string; region: string }; from?: string; label?: string }) {
  return (
    <section class="stack stack-sm">
      <h3 class="h3">{props.s.company}</h3>
      <KeyValue rows={[['What it does', props.s.purpose], ['Data it sees', props.s.data], ['Where', props.s.region], ...(props.from ? [[props.label ?? 'Since', props.from] as [string, string]] : [])]} />
    </section>
  );
}

export interface FollowState {
  email: string;
  errors: FieldError[];
  asked: boolean;
  refused?: string;
}

export function SubprocessorsPage(props: { coming: Subprocessor[]; added: Subprocessor[]; csrf: string; follow: FollowState }) {
  const f = props.follow;
  return (
    <div class="wrap wrap-narrow">
      <Crumbs items={[{ name: 'Home', href: '/' }, { name: 'Subprocessors' }]} />
      <article class="prose stack">
        <h1 class="h1">Subprocessors</h1>
        <p class="sub">The companies that handle personal data for NaiView, and how to hear before we add one.</p>
        <Alert tone="warn" title="Draft">
          This page is a working draft. A lawyer will review it before NaiView opens to the public.
        </Alert>
        <h2 class="h2">Who handles data for us</h2>
        {CURRENT_SUBPROCESSORS.map((s) => (
          <Company s={s} />
        ))}
        {props.added.map((s) => (
          <Company s={s} from={dayLabel(s.effectiveOn)} />
        ))}
        <p class="p">Our database host isn’t chosen yet. We’ll add it here before NaiView opens.</p>
        {props.coming.length ? (
          <>
            <h2 class="h2">Coming</h2>
            {props.coming.map((s) => (
              <Company s={s} from={dayLabel(s.effectiveOn)} label="Starts" />
            ))}
          </>
        ) : null}
        <h2 class="h2" id="object">
          Object to a new one
        </h2>
        <p class="p">
          Tell us why before it starts. Write to our <a href="/trust/grievance">Grievance Officer</a>, who decides within 15 days, or, if you have an account, send a{' '}
          <a href="/account/privacy#ask">privacy request</a>. If we still go ahead, you can delete your account before the date.
        </p>
        <h2 class="h2" id="follow">
          Get an email first
        </h2>
        <p class="p">We email you at least 30 days before a new company starts handling personal data for us.</p>
        {f.asked ? (
          <Alert tone="ok" title="Check your inbox" role="status">
            If that address doesn’t get these emails yet, a link to confirm it is on its way. It works for {NOTICE.confirmDays} days.
          </Alert>
        ) : null}
        {f.refused ? (
          <Alert tone="bad" role="alert">
            {f.refused}
          </Alert>
        ) : null}
        <ErrorSummary errors={f.errors} />
        <form method="post" action={`${SUBPROCESSORS_PATH}/follow`} class="stack" novalidate>
          <CsrfField token={props.csrf} />
          <TextField id="email" type="email" label="Your email" value={f.email} autocomplete="email" inputmode="email" maxlength={254} hint="We send a link to confirm it. Every email has a one-click unsubscribe." error={errFor(f.errors, 'email')} />
          <div>
            <Button>Email me first</Button>
          </div>
        </form>
      </article>
    </div>
  );
}

export function ConfirmFollowPage(props: { token: string; csrf: string; state: 'ask' | 'done' | 'expired' }) {
  if (props.state === 'done') {
    return (
      <StatusPage icon="check" tone="teal" title="You’re on the list" actions={<LinkButton href={SUBPROCESSORS_PATH} kind="secondary">Subprocessors</LinkButton>}>
        <p class="sub">We’ll email you at least 30 days before a new subprocessor starts. Each email has a one-click unsubscribe.</p>
      </StatusPage>
    );
  }
  if (props.state === 'expired') {
    return (
      <StatusPage icon="alert" tone="warn" title="This link has ended" actions={<LinkButton href={`${SUBPROCESSORS_PATH}#follow`} kind="secondary">Ask again</LinkButton>}>
        <p class="sub">It was already used, or it’s more than {NOTICE.confirmDays} days old.</p>
      </StatusPage>
    );
  }
  return (
    <StatusPage icon="mail" tone="teal" title="Get subprocessor emails?">
      <p class="sub">We’ll email this address at least 30 days before a new company starts handling personal data for NaiView.</p>
      <form method="post" action={`${SUBPROCESSORS_PATH}/confirm/${props.token}`}>
        <CsrfField token={props.csrf} />
        <Button>Confirm</Button>
      </form>
    </StatusPage>
  );
}

export function StopFollowPage(props: { token: string; done: boolean }) {
  return props.done ? (
    <StatusPage icon="check" tone="teal" title="You won’t get these emails" actions={<LinkButton href={SUBPROCESSORS_PATH} kind="secondary">Subprocessors</LinkButton>}>
      <p class="sub">We deleted your address. The subprocessors page still lists every change.</p>
    </StatusPage>
  ) : (
    <StatusPage icon="mail" tone="teal" title="Stop subprocessor emails?">
      <p class="sub">We’ll delete your address and stop emailing you about new subprocessors.</p>
      <form method="post" action={`${SUBPROCESSORS_PATH}/stop/${props.token}`}>
        <Button>Stop these emails</Button>
      </form>
    </StatusPage>
  );
}
