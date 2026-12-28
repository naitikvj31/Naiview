/** Every page the sitemaps list is a page search may show: it opens, is indexable, and has a title and description of the right length. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Browser, makeEnv, metaOf, ORIGIN, type TestEnv } from '../helpers';

let env: TestEnv;
let b: Browser;
beforeAll(async () => {
  env = await makeEnv();
  b = new Browser(env);
});
afterAll(() => env.close());

const locs = (xml: string) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!.replace(/&amp;/g, '&'));

describe('pages in the sitemaps', () => {
  it('each opens, is indexed under its own address, and has a title of 30 to 60 characters and a description of 70 to 155', async () => {
    const maps = locs(await (await b.get('/sitemap.xml')).text());
    expect(maps.length).toBeGreaterThan(0);
    const pages = (await Promise.all(maps.map(async (m) => locs(await (await b.get(m.slice(ORIGIN.length))).text())))).flat();
    expect(pages.length).toBeGreaterThan(20);
    const wrong: string[] = [];
    for (const url of pages) {
      const res = await b.get(url.slice(ORIGIN.length));
      if (res.status !== 200) {
        wrong.push(`${url}: status ${res.status}`);
        continue;
      }
      const m = metaOf(await res.text());
      const t = m.title?.length ?? 0;
      const d = m.description?.length ?? 0;
      if (t < 30 || t > 60) wrong.push(`${url}: title ${t} “${m.title}”`);
      if (d < 70 || d > 155) wrong.push(`${url}: description ${d} “${m.description}”`);
      if (m.robots !== 'index, follow') wrong.push(`${url}: robots ${m.robots}`);
      if (m.canonical !== url) wrong.push(`${url}: canonical ${m.canonical}`);
    }
    expect(wrong).toEqual([]);
  }, 120_000);
});
