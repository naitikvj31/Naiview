/** Print kit (L03): designs with a QR code that really opens the review form, the wording check, and the short link. */
import { eq } from 'drizzle-orm';
import jsQR from 'jsqr';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listings } from '../../src/modules/catalog/tables';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const KIT = '/business/listings/patang-crm/print';
let env: TestEnv;
let owner: Browser;

beforeAll(async () => {
  env = await makeEnv();
  owner = new Browser(env);
  await owner.signIn('riya@patangcrm.example', 'business');
});
afterAll(() => env.close());

const html = async (path = KIT) => (await owner.get(path)).text();

/** Reads the first QR code on a page the way a phone camera would. */
function scan(page: string): string | null {
  const svg = /<svg [^>]*viewBox="0 0 (\d+) \1"[^>]*shape-rendering="crispEdges">[\s\S]*?<path d="([^"]+)"/.exec(page);
  if (!svg) return null;
  const size = Number(svg[1]);
  const scale = 4;
  const w = size * scale;
  const px = new Uint8ClampedArray(w * w * 4).fill(255);
  for (const [, c, r] of svg[2]!.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) {
    for (let y = 0; y < scale; y++) for (let x = 0; x < scale; x++) {
      const i = ((Number(r) * scale + y) * w + Number(c) * scale + x) * 4;
      px[i] = px[i + 1] = px[i + 2] = 0;
    }
  }
  return jsQR(px, w, w)?.data ?? null;
}

describe('the print kit', () => {
  it('is linked from the dashboard and invites, and its QR code opens the review form', async () => {
    expect(await html('/business/listings/patang-crm')).toContain(`href="${KIT}"`);
    expect(await html('/business/listings/patang-crm/invites')).toContain(`href="${KIT}"`);
    const page = await html();
    expect(page).toContain('localhost/w/patang-crm');
    expect(page).toContain('Used Patang CRM?');
    expect(page).toContain('How was your experience? Review us on NaiView: localhost/w/patang-crm');
    expect(scan(page)).toBe('http://localhost/w/patang-crm');

    const go = await new Browser(env).get('/w/patang-crm');
    expect(go.status).toBe(302);
    expect(go.headers.get('location')).toBe('/products/patang-crm/write');
    expect(go.headers.get('cache-control')).toBe('public, max-age=60');
  });

  it('comes in Hindi', async () => {
    const hi = await html(`${KIT}?lang=hi`);
    expect(hi).toContain('<div class="print-insert" lang="hi">');
    expect(hi).toContain('Patang CRM इस्तेमाल किया?');
    expect(hi).toContain('आपका अनुभव कैसा रहा? NaiView पर रिव्यू दीजिए: localhost/w/patang-crm');
    expect(hi).toContain(`href="${KIT}/insert?lang=hi"`);
  });

  it('checks wording: no rating, no reward, not only happy customers', async () => {
    const bad = await html(`${KIT}?copy=${encodeURIComponent('Loved it? Leave us 5 stars and get 10% off!')}`);
    expect(bad).toContain('Change 3 things before printing');
    expect(bad).toContain('Remove “5 stars”.');
    expect(bad).toContain('Remove the reward.');
    expect(bad).toContain('Don’t ask only happy customers.');
    expect(await html(`${KIT}?copy=${encodeURIComponent('Tell other buyers honestly how we did.')}`)).toContain('Looks good. This wording asks for an honest review.');
    expect(await html()).not.toContain('Looks good.');
  });

  it('prints ten inserts to a sheet, or one standee, and downloads the code', async () => {
    const inserts = await html(`${KIT}/insert`);
    expect(inserts.match(/class="print-insert"/g)).toHaveLength(10);
    expect(scan(inserts)).toBe('http://localhost/w/patang-crm');
    expect((await html(`${KIT}/standee`)).match(/class="print-standee"/g)).toHaveLength(1);
    expect((await owner.get(`${KIT}/poster`)).status).toBe(404);
    const svg = await owner.get('/business/listings/patang-crm/qr.svg');
    expect(svg.headers.get('content-type')).toBe('image/svg+xml; charset=utf-8');
    expect(svg.headers.get('content-disposition')).toBe('attachment; filename="naiview-review-qr-patang-crm.svg"');
    expect(scan(await svg.text())).toBe('http://localhost/w/patang-crm');
  });

  it('is only for the company’s own team', async () => {
    const other = new Browser(env);
    await other.signIn('farhan@chakracrm.example', 'business');
    for (const path of [KIT, `${KIT}/insert`, '/business/listings/patang-crm/qr.svg']) expect((await other.get(path)).status).toBe(404);
    expect((await new Browser(env).get(KIT)).headers.get('location')).toMatch(/^\/signin/);
  });
});

describe('the short link', () => {
  it('sends people to the product page once it stops taking reviews, and is a 404 for anything else', async () => {
    await env.deps.db.update(listings).set({ state: 'suspended' }).where(eq(listings.slug, 'saral-sales'));
    expect((await new Browser(env).get('/w/saral-sales')).headers.get('location')).toBe('/products/saral-sales/reviews');
    expect((await new Browser(env).get('/w/no-such-product')).status).toBe(404);
  });
});
