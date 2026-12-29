/** Visits from NaiView (C02): what the website links bring, checked for bots, with a CSV. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Browser, makeEnv, type TestEnv } from '../helpers';

const PAGE = '/business/listings/patang-crm/visits';
const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 Safari/604.1';
let env: TestEnv;
let owner: Browser;

beforeAll(async () => {
  env = await makeEnv();
  owner = new Browser(env);
  await owner.signIn('riya@patangcrm.example', 'business');
});
afterAll(() => env.close());

const go = (headers: Record<string, string> = {}, path = '/go/lnk_PATNG1', b = new Browser(env, headers)) => b.get(path);
const html = async (path = PAGE) => (await owner.get(path)).text();

describe('the visits report', () => {
  it('starts empty, and is linked from the dashboard and the links page', async () => {
    expect(await html()).toContain('No visits yet');
    expect(await html('/business/listings/patang-crm')).toContain(`href="${PAGE}"`);
    expect(await html('/business/listings/patang-crm/links')).toContain(`href="${PAGE}"`);
  });

  it('counts the last 30 days, sets bots, previews and repeats aside, and groups by page, country and device', async () => {
    await go({ 'cf-ipcountry': 'IN' }); // over 30 days old by the end
    env.clock.advance(31 * 86_400_000);
    owner = new Browser(env); // the month ended the old session
    await owner.signIn('riya@patangcrm.example', 'business');
    for (let i = 0; i < 3; i++) await go({ 'cf-ipcountry': 'IN' });
    await go({ 'cf-ipcountry': 'US', 'user-agent': PHONE }, '/go/lnk_PATNG1?from=compare');
    await go({ 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)' });
    await go({ 'sec-purpose': 'prefetch' });
    const twice = new Browser(env);
    await go({}, '/go/lnk_PATNG2?from=pricing', twice);
    await go({}, '/go/lnk_PATNG2?from=pricing', twice);
    await go({}, '/go/lnk_SARAL1'); // another company's listing

    const page = await html();
    const tile = (label: string) => new RegExp(`${label}</span><span class="n">([^<]+)<`).exec(page)?.[1];
    expect(tile('Visits sent to your website')).toBe('8');
    expect(tile('Counted after checks')).toBe('5');
    expect(tile('Top page')).toBe('Your listing');
    expect(page).toContain('3 not counted: bots, previews, repeats');
    expect(page).toMatch(/Bots and crawlers<\/span><span class="num">1</);
    expect(page).toMatch(/Previews and prefetches<\/span><span class="num">1</);
    expect(page).toMatch(/Repeat clicks<\/span><span class="num">1</);
    expect(page).toMatch(/Your listing<\/span>[\s\S]*?3 · 60\.0%/);
    expect(page).toMatch(/Pricing pages<\/span>[\s\S]*?1 · 20\.0%/);
    expect(page).toMatch(/<td class="num">5<\/td><td class="num">3<\/td>/);

    const byCountry = await html(`${PAGE}?by=country`);
    expect(byCountry).toMatch(/India<\/span>[\s\S]*?3 · 60\.0%/);
    expect(byCountry).toContain('United States');
    expect(byCountry).toContain('Unknown');
    expect(await html(`${PAGE}?by=device`)).toMatch(/Phone<\/span>[\s\S]*?1 · 20\.0%/);
  });

  it('downloads the same counts as a CSV, privately', async () => {
    const res = await owner.get(`${PAGE}.csv`);
    expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="naiview-visits-patang-crm-\d{4}-\d{2}-\d{2}\.csv"$/);
    const csv = await res.text();
    expect(csv).toContain('Bots and crawlers,1');
    expect(csv).toContain('Page,Your listing,3');
    expect(csv).toContain('Country,India,3');
    expect(csv).not.toMatch(/198\.18\.|@/);
    expect(csv.trim().split('\r\n').filter((l) => /^\d{4}-\d{2}-\d{2},/.test(l))).toHaveLength(30);
  });

  it('shows days in the browser’s time zone, or the visitor’s country’s, and lets them pick another', async () => {
    const guessed = await (await owner.get(PAGE, { 'cf-ipcountry': 'IN' })).text();
    expect(guessed).toContain('Days are India time.');
    expect(guessed).toContain('data-tz-auto');
    expect(await html()).toContain('Days are UTC time.');

    owner.cookies.set('nv_tz', 'Asia/Tokyo');
    const browser = await html();
    expect(browser).toContain('Days are Japan time.');
    expect(browser).not.toContain('data-tz-auto');

    const picked = await html(`${PAGE}?tz=America/New_York&by=country`);
    expect(picked).toContain('Days are US Eastern time.');
    expect(picked).toContain('Use my browser’s time zone');
    expect(picked).toContain(`href="${PAGE}.csv?tz=America%2FNew_York"`);
    expect(picked).toContain(`href="${PAGE}?tz=America%2FNew_York#from"`);
    expect(await html(`${PAGE}?tz=Mars/Phobos`)).toContain('Days are Japan time.');
    // A browser that still says Asia/Calcutta picks the India on the list, not a second one.
    const calcutta = await html(`${PAGE}?tz=Asia/Calcutta`);
    expect(calcutta).toContain('<option value="Asia/Kolkata" selected="">India</option>');
    expect(calcutta.match(/>India<\/option>/g)).toHaveLength(1);

    owner.cookies.set('nv_tz', 'Not/A_Zone');
    expect(await html()).toContain('Days are UTC time.');
    owner.cookies.delete('nv_tz');
    expect(await (await owner.get(`${PAGE}.csv?tz=Asia/Kathmandu`)).text()).toMatch(/^"Visits NaiView sent to Patang CRM's website, .*days in Nepal time \(Asia\/Kathmandu\)/);
  });

  it('is only for the company’s own team', async () => {
    const other = new Browser(env);
    await other.signIn('farhan@chakracrm.example', 'business');
    expect((await other.get(PAGE)).status).toBe(404);
    expect((await other.get(`${PAGE}.csv`)).status).toBe(404);
    expect((await new Browser(env).get(PAGE)).headers.get('location')).toMatch(/^\/signin/);
  });
});
