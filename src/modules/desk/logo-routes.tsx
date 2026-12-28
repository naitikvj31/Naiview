/** A logo a business sent: the desk looks at it before buyers do, and can take a live one down. */
import { Hono } from 'hono';
import { type FieldError, str } from '../../platform/forms';
import type { AppEnv, Ctx } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { formatDate } from '../../platform/text';
import { renderDesk } from '../../views/desk';
import { notFound } from '../../views/errors';
import { Alert, Button, Card, CsrfField, ErrorSummary, errFor, Icon, KeyValue, LogoTile, TextArea } from '../../views/ui';
import { CHANGE, changeAnswer, decideLogo, type ListingRow, listingById, logoById, type LogoRow, logosOf, readLogo, takeLogoDown } from '../catalog';
import { requireStaff } from '../staff';
import { CATALOG, shell } from './shell';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LOOK_FOR = [
  'It’s this product’s own mark: compare it with its website.',
  'It couldn’t be taken for another brand’s logo.',
  'It has no rating, award, price, web address or phone number.',
  'It has nothing offensive in it.',
];

const picture = (x: LogoRow) => `/listing-logos/${x.id}/picture`;

function LogoPage(props: { x: LogoRow; l: ListingRow; live: LogoRow | null; blocked: string | null; site: string; answer: string; errors: FieldError[]; csrf: string }) {
  const { x, l } = props;
  const down = x.status === 'live';
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Logo for {l.name}</h1>
          <p class="sub">
            {down ? `Live since ${formatDate(x.decidedAt!)}` : `Sent ${formatDate(x.createdAt)}`} by {l.companyName}
          </p>
        </div>
      </div>
      <div class="desk-grid">
        <Card tag="section" label="The logo" class="stack">
          <h2 class="h2">The logo</h2>
          <div class="row">
            <img src={picture(x)} width={160} height={160} alt={`${down ? 'Live' : 'New'} ${l.name} logo`} />
            <img class="tile tile-sm" src={picture(x)} width={40} height={40} alt="The same logo at the size lists show" />
          </div>
          {down ? null : (
            <div class="row">
              {props.live ? <img class="tile tile-md" src={picture(props.live)} width={54} height={54} alt={`Current ${l.name} logo`} /> : <LogoTile name={l.name} color={l.logoColor} />}
              <span class="small">What buyers see now</span>
            </div>
          )}
          <KeyValue
            rows={[
              [
                'Website',
                <a href={`https://${l.websiteDomain}`} rel="noopener noreferrer nofollow" target="_blank">
                  {l.websiteDomain}
                </a>,
              ],
              [
                'Product page',
                <a href={`${props.site}/products/${l.slug}/reviews`} rel="noopener noreferrer" target="_blank">
                  {l.name} on NaiView
                </a>,
              ],
            ]}
          />
          <h3 class="h3">Check that</h3>
          <ul class="checklist">
            {LOOK_FOR.map((t) => (
              <li>
                <Icon name="check" size={16} />
                <span>{t}</span>
              </li>
            ))}
          </ul>
        </Card>
        <Card tag="section" label="Decide" class="stack">
          <h2 class="h2">Decide</h2>
          <ErrorSummary errors={props.errors} />
          {down ? null : props.blocked ? (
            <Alert tone="warn">{props.blocked}</Alert>
          ) : (
            <form method="post" action={`/listing-logos/${x.id}/approve`}>
              <CsrfField token={props.csrf} />
              <Button>Approve the logo</Button>
            </form>
          )}
          <form method="post" action={`/listing-logos/${x.id}/${down ? 'take-down' : 'refuse'}`} class="stack" novalidate>
            <CsrfField token={props.csrf} />
            <TextArea
              id="answer"
              label={down ? 'Why it comes down' : 'Why not'}
              hint={`Finish the sentence “${down ? 'We took your logo down, because' : 'We can’t use this logo, because'} …”. ${CHANGE.answerMin} to ${CHANGE.answerMax} characters, emailed to the person who sent it.`}
              value={props.answer}
              rows={3}
              maxlength={CHANGE.answerMax}
              error={errFor(props.errors, 'answer')}
            />
            <div>
              <Button kind={down ? 'danger' : 'secondary'}>{down ? 'Take the logo down' : 'Refuse the logo'}</Button>
            </div>
          </form>
        </Card>
      </div>
    </>
  );
}

export function logoDeskRoutes() {
  const r = new Hono<AppEnv>();
  const only = requireStaff(CATALOG);

  /** A logo waiting for the desk or live now. Anything else has no picture left to look at. */
  async function load(c: Ctx): Promise<{ x: LogoRow; l: ListingRow } | null> {
    const id = c.req.param('id') ?? '';
    const x = UUID.test(id) ? await logoById(c.var.deps.db, id) : undefined;
    const l = x?.storeKey ? await listingById(c.var.deps.db, x.listingId) : undefined;
    return x && l ? { x, l } : null;
  }

  async function page(c: Ctx, { x, l }: { x: LogoRow; l: ListingRow }, answer = '', errors: FieldError[] = []) {
    const blocked =
      l.vendorId !== x.vendorId ? 'Another business runs this listing now, so the logo can only be refused.' : l.state !== 'claimed' ? 'This listing isn’t live as a claimed page, so the logo can only be refused.' : null;
    const { live } = await logosOf(c.var.deps.db, l.id);
    return renderDesk(c, `Logo for ${l.name}`, <LogoPage x={x} l={l} live={live} blocked={blocked} site={c.var.deps.config.siteUrl} answer={answer} errors={errors} csrf={csrfToken(c)} />, {
      shell: await shell(c, '/listing-changes'),
      status: errors.length ? 422 : 200,
    });
  }

  r.get('/listing-logos/:id', only, async (c) => {
    const found = await load(c);
    return found ? page(c, found) : notFound(c);
  });

  r.get('/listing-logos/:id/picture', only, async (c) => {
    const found = await load(c);
    const file = found ? await readLogo(c.var.deps, found.x) : null;
    return file ? c.body(file.bytes, 200, { 'Content-Type': file.type, 'Cache-Control': 'private, no-store' }) : notFound(c);
  });

  r.post('/listing-logos/:id/:verdict{approve|refuse|take-down}', only, async (c) => {
    const found = await load(c);
    const verdict = c.req.param('verdict');
    if (!found || (found.x.status === 'live') !== (verdict === 'take-down')) return notFound(c);
    let answer: string | null = null;
    if (verdict !== 'approve') {
      const raw = str(await c.req.parseBody(), 'answer', CHANGE.answerMax * 4);
      answer = changeAnswer(raw);
      if (!answer) return page(c, found, raw, [{ field: 'answer', message: `Say why in ${CHANGE.answerMin} to ${CHANGE.answerMax} characters.` }]);
    }
    const by = c.var.staff!.memberId;
    const done = verdict === 'take-down' ? await takeLogoDown(c.var.deps, found.x, by, answer!) : await decideLogo(c.var.deps, found.x, by, answer);
    if (!done) return notFound(c);
    return c.redirect(verdict === 'take-down' ? `/listings/${found.l.slug}` : `/listing-changes?done=${verdict === 'approve' ? 'approved' : 'refused'}`, 303);
  });

  return r;
}
