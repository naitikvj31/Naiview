/** A listing's logo: the business sends and removes it, the desk approves it, and everyone gets it from /logos/. */
import type { Hono } from 'hono';
import { type AppEnv, type Ctx, cachePublic, EDGE_TAG } from '../../platform/http/context';
import { formatDate } from '../../platform/text';
import { notFound } from '../../views/errors';
import { Alert, Button, Card, CsrfField, FileField, LogoTile } from '../../views/ui';
import { type ListingRow, liveLogo, LOGO, type LogoRow, logosOf, readLogo, removeLogo, sendLogo } from '../catalog';
import { requireViewer } from '../identity';

export function logoRoutes(r: Hono<AppEnv>, on: { listing: (c: Ctx) => Promise<ListingRow | null>; refused: (c: Ctx, l: ListingRow, message: string) => Response | Promise<Response> }) {
  // Approved logos only, by content: a new picture has a new address, so browsers may keep this one for a year.
  r.get('/logos/:file{[0-9a-f]{32}\\.(?:png|jpg|webp)}', async (c) => {
    const x = await liveLogo(c.var.deps.db, c.req.param('file'));
    const found = x ? await readLogo(c.var.deps, x) : null;
    if (!x || !found) return notFound(c);
    cachePublic(c, 31_536_000, [EDGE_TAG.listing(x.listingId)]);
    c.header('Cache-Control', 'public, max-age=31536000, immutable');
    c.header('Content-Type', found.type);
    return c.body(found.bytes);
  });

  /** The one waiting for the desk, for the team that sent it. Private like every business page. */
  r.get('/business/listings/:slug/logo/waiting', requireViewer('business'), async (c) => {
    const l = await on.listing(c);
    const x = l ? (await logosOf(c.var.deps.db, l.id)).waiting : null;
    const found = x && x.vendorId === l!.vendorId ? await readLogo(c.var.deps, x) : null;
    return found ? c.body(found.bytes, 200, { 'Content-Type': found.type, 'Cache-Control': 'private, no-store' }) : notFound(c);
  });

  r.post('/business/listings/:slug/logo', requireViewer('business'), async (c) => {
    const l = await on.listing(c);
    if (!l) return notFound(c);
    const file = (await c.req.parseBody())['logo'];
    if (!(file instanceof File) || !file.size) return on.refused(c, l, 'Choose a picture first.');
    const sent = await sendLogo(c.var.deps, l, c.var.viewer!.id, file);
    if (sent.kind === 'gone') return notFound(c);
    if (sent.kind === 'refused') return on.refused(c, l, sent.message);
    return c.redirect(`/business/listings/${l.slug}/details?done=logo#logo`, 303);
  });

  r.post('/business/listings/:slug/logo/remove', requireViewer('business'), async (c) => {
    const l = await on.listing(c);
    if (!l) return notFound(c);
    await removeLogo(c.var.deps, l, c.var.viewer!.id);
    return c.redirect(`/business/listings/${l.slug}/details?done=logo-gone#logo`, 303);
  });
}

export interface Logos {
  live: LogoRow | null;
  waiting: LogoRow | null;
  refused: LogoRow | null;
}

export function LogoCard(props: { listing: ListingRow; logos: Logos; csrf: string; error?: string }) {
  const { listing: l } = props;
  const { live, waiting, refused } = props.logos;
  const base = `/business/listings/${l.slug}/logo`;
  if (l.state !== 'claimed') return null;
  return (
    <Card label="Logo" id="logo">
      <h2 class="h2">Logo</h2>
      <div class="row">
        <LogoTile name={l.name} color={l.logoColor} logo={l.logo} size="lg" />
        <p class="p grow">{live ? 'Buyers see this logo.' : 'Buyers see your initials until you add a logo.'}</p>
      </div>
      {waiting ? (
        <div class="row">
          <img class="tile tile-lg" src={`${base}/waiting?v=${waiting.file.slice(0, 8)}`} width={74} height={74} alt={`New ${l.name} logo`} />
          <p class="p grow">Sent {formatDate(waiting.createdAt)}. Our team checks it before buyers see it, and we email you.</p>
        </div>
      ) : refused ? (
        <Alert tone="warn">
          {refused.status === 'refused' ? 'We didn’t use the logo you sent, because ' : 'We took your logo down, because '}
          {refused.answer}.
        </Alert>
      ) : null}
      <form method="post" action={base} enctype="multipart/form-data" class="stack" data-logo={LOGO.shrinkTo} novalidate>
        <CsrfField token={props.csrf} />
        <FileField
          id="logo"
          label={live || waiting ? 'New logo' : 'Add a logo'}
          accept="image/png,image/jpeg,image/webp"
          hint={`PNG, JPG or WebP, under 512 KB. Square, ${LOGO.minSide} to ${LOGO.maxSide} pixels. Use your own mark, not another brand’s.`}
          error={props.error}
        />
        <div>
          <Button kind="secondary">Send logo</Button>
        </div>
      </form>
      {live || waiting ? (
        <form method="post" action={`${base}/remove`}>
          <CsrfField token={props.csrf} />
          <Button kind="ghost" size="sm">
            {live ? 'Remove the logo' : 'Take it back'}
          </Button>
        </form>
      ) : null}
    </Card>
  );
}
