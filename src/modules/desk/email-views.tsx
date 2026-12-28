/** Email templates (A06): the list by group, and one email's words. */
import type { Lang } from '../../platform/deps';
import { Card, Chip, type Tone } from '../../views/ui';
import { EMAILS, type EmailKey, GROUPS } from '../../views/email/templates';

type Row = (typeof EMAILS)[EmailKey] & { key: EmailKey; hindi: boolean };
const HINDI_OFF = 'Hindi is off for now, so every email goes in English.';
const STAGE: Record<string, Tone> = { Live: 'ok', Now: 'blue', Desk: 'blue', Later: 'neutral', Off: 'warn' };

export function EmailListPage(props: { rows: Row[]; group: keyof typeof GROUPS | null; hindiOn: boolean }) {
  const live = props.rows.filter((r) => r.status === 'Live').length;
  const hindi = props.rows.filter((r) => r.hindi).length;
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Email templates</h1>
          <p class="sub">
            {props.rows.length} emails{props.group ? ` in ${GROUPS[props.group]}` : ''}, {live} sent by the product today. Live means a real action sends it; Now, Desk and Later are
            the plan stage. The words live in the code, so a change goes through review like any other.
          </p>
          <p class="sub">
            {hindi} have Hindi, for people who choose it. The rest go in English. {props.hindiOn ? '' : HINDI_OFF}
          </p>
        </div>
      </div>
      <nav class="picks" aria-label="Email groups">
        <a class="pill" href="/emails" aria-current={props.group ? undefined : 'page'}>
          All
        </a>
        {(Object.keys(GROUPS) as (keyof typeof GROUPS)[]).map((g) => (
          <a class="pill" href={`/emails?group=${g}`} aria-current={props.group === g ? 'page' : undefined}>
            {g}. {GROUPS[g]}
          </a>
        ))}
      </nav>
      <div class="tbl-wrap">
        <table class="tbl">
          <thead>
            <tr>
              <th>Email</th>
              <th>Who gets it</th>
              <th>When it goes</th>
              <th>Stage</th>
              <th>Hindi</th>
            </tr>
          </thead>
          <tbody>
            {props.rows.map((r) => (
              <tr>
                <td>
                  <a href={`/emails/${r.key}`}>
                    {r.id} {r.name}
                  </a>
                </td>
                <td>{r.to}</td>
                <td>{r.when}</td>
                <td>
                  <Chip tone={STAGE[r.status] ?? 'neutral'}>{r.status}</Chip>
                </td>
                <td>{r.hindi ? <a href={`/emails/${r.key}?lang=hi`}>Read {r.key} in Hindi</a> : 'No'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function EmailPreviewPage(props: { k: EmailKey; e: (typeof EMAILS)[EmailKey]; words: { subject: string; text: string }; /** Null when there is no Hindi to switch to. */ lang: Lang | null; hindiOn: boolean }) {
  const e = props.e;
  return (
    <>
      <p class="small">
        <a href="/emails">All emails</a>
      </p>
      <div class="desk-head">
        <div>
          <h1 class="h1">
            {e.id} {e.name}
          </h1>
          <p class="sub">
            {GROUPS[e.group as keyof typeof GROUPS]} · <Chip tone={STAGE[e.status] ?? 'neutral'}>{e.status}</Chip>
          </p>
        </div>
      </div>
      <Card class="stack stack-sm" label="When it goes">
        <dl class="desk-words">
          <div>
            <dt>Who gets it</dt>
            <dd>{e.to}</dd>
          </div>
          <div>
            <dt>When it goes</dt>
            <dd>{e.when}</dd>
          </div>
        </dl>
      </Card>
      {props.lang ? (
        <nav class="picks" aria-label="Language">
          <a class="pill" href={`/emails/${props.k}`} aria-current={props.lang === 'en' ? 'page' : undefined}>
            English
          </a>
          <a class="pill" href={`/emails/${props.k}?lang=hi`} aria-current={props.lang === 'hi' ? 'page' : undefined}>
            Hindi
          </a>
        </nav>
      ) : (
        <p class="small">There is no Hindi for this email, so it always goes in English.</p>
      )}
      {props.lang === 'hi' && !props.hindiOn ? <p class="small">{HINDI_OFF}</p> : null}
      <Card class="stack stack-sm" label="The words">
        <h2 class="h2">
          Subject: {props.lang === 'hi' ? <span lang="hi">{props.words.subject}</span> : props.words.subject}
        </h2>
        <p class="small">With the sample values. A real email fills in the reader’s own.</p>
        <pre class="mail-text" lang={props.lang === 'hi' ? 'hi' : undefined}>{props.words.text}</pre>
      </Card>
    </>
  );
}
