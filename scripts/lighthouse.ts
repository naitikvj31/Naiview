/**
 * Speed budget: every page scores 100 in all four Lighthouse categories, on a phone and on a desktop, and stays
 * under its byte budget. The site runs in production mode, so indexing rules count, on a seeded local database
 * with throwaway keys. Usage: npm run lighthouse
 */
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chromium } from '@playwright/test';
import lighthouse, { desktopConfig } from 'lighthouse';

const PORT = 8803;
const ORIGIN = `http://localhost:${PORT}`;
const DATA = '.data/lighthouse';
const PAGES = [
  '/',
  '/categories/crm',
  '/categories/crm/best-for/whatsapp-follow-ups',
  '/categories/crm/trust-map',
  '/products/patang-crm/reviews',
  '/compare/patang-crm-vs-saral-sales',
  '/search?q=crm',
  '/community',
  '/trust/how-we-check',
  '/status',
  '/join',
  '/signin',
];
/** Kept out of search on purpose: for these, being blocked from indexing is the rule, and every other SEO check must pass. */
// The sample Trust Map has one product on it, too thin for search engines until it has three. The community waits for three answered questions.
const UNINDEXED = new Set(['/search?q=crm', '/signin', '/categories/crm/trust-map', '/community']);
/** Bytes over the wire for one page, all files together, and for its scripts alone (198 KB and 15.5 KB at most on 22 Dec 2026). */
const BUDGET_KB = { total: 210, script: 18 };
const FORMS = ['phone', 'desktop'] as const;

type Result = { form: (typeof FORMS)[number]; path: string; scores: Record<string, number>; indexable: boolean; kb: { total: number; script: number }; lost: string[] };

function startSite(): ChildProcess {
  if (!existsSync(`${DATA}/pg`)) execFileSync('npx', ['tsx', 'scripts/seed.ts'], { env: { ...process.env, PGLITE_DIR: `${DATA}/pg` }, stdio: 'ignore' });
  return spawn('node', ['--import', 'tsx', 'src/server.ts'], {
    env: {
      ...process.env,
      APP_ENV: 'production',
      SITE_URL: 'https://naiview.com',
      ADMIN_URL: 'https://admin.naiview.com',
      HMAC_KEY: randomBytes(32).toString('base64'),
      ENC_KEY: randomBytes(32).toString('base64'),
      MAIL_POSTAL_ADDRESS: 'NaiView, Example Road, India',
      GRIEVANCE_OFFICER: 'Sample Officer',
      ACCESS_TEAM_DOMAIN: 'naiview.cloudflareaccess.com',
      ACCESS_AUD: randomBytes(32).toString('hex'),
      // Production won't start without person-check keys. These pages never show the check, so made-up ones do.
      TURNSTILE_SITE_KEY: 'lighthouse-site-key',
      TURNSTILE_SECRET_KEY: 'lighthouse-secret-key',
      // Nor without email. These pages send none.
      SES_REGION: 'ap-south-1',
      SES_ACCESS_KEY_ID: 'AKIALIGHTHOUSE00000',
      SES_SECRET_ACCESS_KEY: 'lighthouse0secret0key0that0is0never0used',
      PGLITE_DIR: `${DATA}/pg`,
      PORT: String(PORT),
      LOG_LEVEL: 'warn',
    },
    stdio: 'ignore',
  });
}

async function ready() {
  for (let i = 0; i < 200; i++) {
    if (await fetch(ORIGIN).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`the site did not start on ${ORIGIN}`);
}

async function audit(port: number, form: Result['form'], path: string): Promise<Result> {
  const run = await lighthouse(ORIGIN + path, { port, output: 'json', logLevel: 'error' }, form === 'desktop' ? desktopConfig : undefined);
  const lhr = run!.lhr;
  const scores = Object.fromEntries(Object.values(lhr.categories).map((c) => [c.id, Math.round((c.score ?? 0) * 100)]));
  const indexable = lhr.audits['is-crawlable']?.score === 1;
  const requests = (lhr.audits['network-requests']?.details as { items?: { transferSize?: number; resourceType?: string }[] } | undefined)?.items ?? [];
  const sum = (only?: string) => requests.filter((r) => !only || r.resourceType === only).reduce((n, r) => n + (r.transferSize ?? 0), 0) / 1024;
  const lost: string[] = [];
  for (const c of Object.values(lhr.categories)) {
    for (const ref of c.auditRefs) {
      const a = lhr.audits[ref.id]!;
      if (a.score !== null && a.score < 1 && ref.weight > 0 && !(ref.id === 'is-crawlable' && UNINDEXED.has(path))) lost.push(`${c.id}: ${a.title}`);
    }
  }
  return { form, path, scores, indexable, kb: { total: sum(), script: sum('Script') }, lost };
}

const failures = (r: Result) => [
  ...Object.entries(r.scores)
    .filter(([c, s]) => s < 100 && !(c === 'seo' && UNINDEXED.has(r.path)))
    .map(([c, s]) => `${c} ${s}`),
  ...(UNINDEXED.has(r.path) ? (r.indexable ? ['search engines may index this page; it must stay out'] : r.lost.filter((l) => l.startsWith('seo:'))) : []),
  ...(!UNINDEXED.has(r.path) && !r.indexable ? ['blocked from indexing'] : []),
  ...(BUDGET_KB.total && r.kb.total > BUDGET_KB.total ? [`${r.kb.total.toFixed(1)} KB in all, budget ${BUDGET_KB.total}`] : []),
  ...(BUDGET_KB.script && r.kb.script > BUDGET_KB.script ? [`${r.kb.script.toFixed(1)} KB of script, budget ${BUDGET_KB.script}`] : []),
];

const site = startSite();
const chrome = await chromium.launch({ channel: 'chrome', args: ['--remote-debugging-port=9233'] });
let bad = 0;
try {
  await ready();
  for (const form of FORMS) {
    for (const path of PAGES) {
      let r = await audit(9233, form, path);
      // A busy machine can cost a point of speed once; a real problem shows twice.
      if (failures(r).length) r = await audit(9233, form, path);
      const why = failures(r);
      if (why.length) bad++;
      const s = r.scores;
      console.log(
        `${why.length ? '✘' : '✓'} ${form.padEnd(8)}${path.padEnd(46)}speed ${s.performance} · access ${s.accessibility} · practice ${s['best-practices']} · seo ${UNINDEXED.has(path) ? 'kept out' : s.seo} · ${r.kb.total.toFixed(1)} KB, script ${r.kb.script.toFixed(1)} KB`,
      );
      for (const w of why) console.log(`    ${w}`);
      if (why.length) for (const l of r.lost) console.log(`    lost points: ${l}`);
    }
  }
} finally {
  await chrome.close();
  site.kill();
}
console.log(bad ? `${bad} of ${FORMS.length * PAGES.length} page runs missed the budget` : `All ${FORMS.length * PAGES.length} page runs met the budget`);
process.exit(bad ? 1 : 0);
