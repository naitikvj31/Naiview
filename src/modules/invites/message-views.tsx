/** Screen K07: the business's own message for one-time links, and when the one reminder goes. */
import type { FieldError } from '../../platform/forms';
import { formatDate } from '../../platform/text';
import { Alert, Button, Card, Checkbox, Crumbs, CsrfField, ErrorSummary, errFor, TextArea, TextField } from '../../views/ui';
import type { ListingRow } from '../catalog';
import { MESSAGE, type MessageForm } from './domain';

export interface MessagePreview {
  subject: string;
  before: string;
  after: string;
  link: string;
  signOff: string;
  expires: Date;
}

const RULES = [
  'Ask every customer the same way. Asking only happy customers is review gating, and it’s banned',
  'Ask for an honest review. Never ask for a rating like “5 stars”',
  'Customers can’t get money, discounts or gifts for a review',
  'Only the review link. Other web addresses are blocked, so nobody can slip in a fake page',
  'NaiView adds who sent it and a one-tap way to stop',
  'The reminder stops once the link is opened, used, cancelled or ended, or the customer says stop',
  'Reminders go out between 10 am and 7 pm in your time zone',
];

/** The email as the customer reads it, with the sample link where the business put {link}. */
function Preview(props: { p: MessagePreview; business: string }) {
  const { p } = props;
  const pre = p.before.split('\n');
  const post = p.after.split('\n');
  const mid = (
    <>
      {pre.at(-1)}
      <strong class="print-link">{p.link}</strong>
      {post[0]}
    </>
  );
  return (
    <div class="preview stack stack-sm" aria-label="Email preview">
      <p class="p">
        <strong>{p.subject}</strong>
      </p>
      {pre.slice(0, -1).map((t) => (t.trim() ? <p class="p">{t}</p> : null))}
      <p class="p">{mid}</p>
      {post.slice(1).map((t) => (t.trim() ? <p class="p">{t}</p> : null))}
      <p class="p">{p.signOff}</p>
      <p class="small">
        The link is yours alone and works until {formatDate(p.expires)}. {props.business} can’t see or change your review before it’s published.
      </p>
      <p class="small">
        {props.business} asked us to invite you because you’ve used their product. We publish your review whether it’s good or bad. Stop review invites
      </p>
    </div>
  );
}

export function MessagePage(props: {
  listing: ListingRow;
  canEdit: boolean;
  savedAt: Date | null;
  form: MessageForm;
  errors: FieldError[];
  preview: MessagePreview;
  flash?: string;
  refused?: string;
  csrf: string;
}) {
  const { listing: l, form: f, errors: e } = props;
  const base = `/business/listings/${l.slug}`;
  const days = Number(f.remindDays);
  const schedule =
    f.remind && days >= 1 && days <= MESSAGE.remindMax
      ? `Day 0: link sent · day ${days}: reminder, if the link isn’t opened by then. A reminder that falls after the link ends is skipped.`
      : 'Day 0: link sent. No reminder.';
  return (
    <div class="wrap">
      <Crumbs items={[{ name: 'Your listings', href: '/business' }, { name: l.name, href: base }, { name: 'Invite customers', href: `${base}/invites` }, { name: 'Message and reminder' }]} />
      <div class="stack stack-sm">
        <h1 class="h1">Message and reminder</h1>
        <p class="sub">Write what customers get with their one-time link, and when the reminder goes.</p>
        <p class="small">{props.savedAt ? `New links use your message, saved ${formatDate(props.savedAt)}.` : 'New links use NaiView’s invite until you save your own.'}</p>
      </div>
      {props.flash ? (
        <Alert tone="ok" role="status">
          {props.flash}
        </Alert>
      ) : null}
      {props.refused ? (
        <Alert tone="bad" role="alert">
          {props.refused}
        </Alert>
      ) : null}
      <div class="two-col">
        <div class="main">
          {props.canEdit ? (
            <form method="post" action={`${base}/invites/message`} class="stack" novalidate>
              <CsrfField token={props.csrf} />
              <ErrorSummary errors={e} />
              <Card label="Message for one-time links">
                <div class="stack stack-xs">
                  <h2 class="h2">Message for one-time links</h2>
                  <p class="p">Used for every new link for {l.name}. NaiView adds its own footer, which you can’t remove.</p>
                </div>
                <TextField id="subject" label="Email subject" hint={`${MESSAGE.subject[0]} to ${MESSAGE.subject[1]} characters.`} value={f.subject} error={errFor(e, 'subject')} maxlength={120} autocomplete="off" />
                <TextArea
                  id="body"
                  label="Message"
                  hint="40 to 1,000 characters. NaiView fills in {first_name}, {product}, {business} and {link}. {link} must appear once."
                  value={f.body}
                  error={errFor(e, 'body')}
                  rows={7}
                  maxlength={1200}
                />
                <TextField id="sign_off" label="Sign-off" hint="2 to 40 characters, like your name and team." value={f.signOff} error={errFor(e, 'sign_off')} maxlength={60} autocomplete="off" />
              </Card>
              <Card label="Reminder">
                <div class="stack stack-xs">
                  <h2 class="h2">Reminder</h2>
                  <p class="p">One at most, because nobody gets more than 2 invite emails in 30 days. It’s the same message with “Reminder:” in front.</p>
                </div>
                <Checkbox id="remind" label="Send a reminder" checked={f.remind} />
                <TextField id="remind_days" label="Days after the link is sent" hint={`1 to ${MESSAGE.remindMax} days.`} value={f.remindDays} error={errFor(e, 'remind_days')} inputmode="numeric" maxlength={2} autocomplete="off" />
                <p class="small">{schedule}</p>
              </Card>
              <div class="row">
                <Button name="act" value="save">
                  Save message
                </Button>
                <Button kind="secondary" name="act" value="test" icon="mail">
                  Send me a test
                </Button>
                <Button kind="secondary" name="act" value="preview">
                  Update preview
                </Button>
              </div>
            </form>
          ) : (
            <Alert tone="info">Your role can see the message but not change it. An owner, admin or editor can.</Alert>
          )}
        </div>
        <div class="side">
          <Card label="Preview">
            <div class="stack stack-xs">
              <h2 class="h2">Preview</h2>
              <p class="small">Sample customer: Kabir. Links already sent keep the message they had.</p>
            </div>
            <Preview p={props.preview} business={l.companyName} />
          </Card>
          <Card label="Rules for every message">
            <h2 class="h3">Rules for every message</h2>
            <div class="prose small-list">
              <ul>
                {RULES.map((t) => (
                  <li>{t}</li>
                ))}
              </ul>
            </div>
          </Card>
        </div>
      </div>
      <a href={`${base}/invites`} class="small">
        ← Back to invite customers
      </a>
    </div>
  );
}
