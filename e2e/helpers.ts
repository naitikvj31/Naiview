/** Shared steps for the end-to-end suite: sign in with the emailed code, and watch every page for problems. */
import { type CDPSession, expect, type Page, type TestInfo } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';

const PORT = Number(process.env.E2E_PORT ?? 8788);
export const ORIGIN = `http://localhost:${PORT}`;
export const DESK = `http://desk.localhost:${PORT}`;
const DATA = `.data/e2e-${PORT}`;
const MAIL_LOG = `${DATA}/mail.log`;

function mailLines(): { to: string; kind: string; subject: string; text: string }[] {
  if (!existsSync(MAIL_LOG)) return [];
  return readFileSync(MAIL_LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

/** How many emails have been sent so far; pass it to codeFor to wait for the next one. */
export const mailCount = () => mailLines().length;

/** Waits for a new email of this kind to this address. */
export async function mailOf(email: string, kind: string, before: number) {
  for (let i = 0; i < 50; i++) {
    const m = mailLines().slice(before).find((x) => x.to === email && x.kind === kind);
    if (m) return m;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`no ${kind} email was sent to ${email}`);
}

/** Waits for a new code email (sign-in by default) to this address and returns its 6-digit code. */
export async function codeFor(email: string, before: number, kinds: string[] = ['A01', 'F01']): Promise<string> {
  for (let i = 0; i < 50; i++) {
    const mine = mailLines().slice(before).filter((m) => m.to === email && kinds.includes(m.kind));
    const code = mine.length ? /\b(\d{6})\b/.exec(mine[mine.length - 1]!.text)?.[1] : undefined;
    if (code) return code;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`no code was emailed to ${email}`);
}

/** A different client address per test, so sign-in rate limits behave as for separate people. `headers` add to it, such as x-test-country. */
export async function asNewVisitor(page: Page, info: TestInfo, headers: Record<string, string> = {}) {
  // Its own /24, as people are: visitors sharing one network would look like a review farm to the checks.
  const n = (info.workerIndex * 1000 + info.testId.length * 7 + Date.now() + Math.floor(Math.random() * 60_000)) % 62_500;
  await page.context().setExtraHTTPHeaders({ 'cf-connecting-ip': `10.${Math.floor(n / 250)}.${n % 250}.7`, ...headers });
}

/** Signs in from the sign-in page the browser is on (or opens it). New accounts fill in their details. */
export async function signIn(page: Page, email: string, opts: { as?: 'member' | 'business'; name?: string; company?: string } = {}) {
  if (!new URL(page.url()).pathname.startsWith('/signin')) await page.goto(`/signin?as=${opts.as ?? 'member'}`);
  const before = mailLines().length;
  await page.locator('input[name=email]').fill(email);
  await page.locator('form[action="/signin"] button[type=submit]').click();
  await expect(page).toHaveURL(/\/signin\/code/);
  await page.locator('input[name=code]').fill(await codeFor(email, before));
  await page.locator('form[action="/signin/code"] button[type=submit]').click();
  await page.waitForLoadState('domcontentloaded');
  if (new URL(page.url()).pathname === '/account/details') {
    await page.locator('#f-name').fill(opts.name ?? 'Test Person');
    await page.locator('label:has(input[name=display][value=first_initial])').click();
    if (await page.locator('#f-company').count()) {
      await page.locator('#f-company').fill(opts.company ?? 'Test Company');
      await page.locator('#f-website').fill(email.split('@')[1]!);
    }
    await page.locator('#f-terms').check();
    await page.locator('#f-adult').check();
    await page.locator('form[action="/account/details"] button[type=submit]').click();
    await page.waitForLoadState('domcontentloaded');
  }
}

const cont = (page: Page, n: number) => page.locator(`#step-${n}`).getByRole('button', { name: 'Continue' });
export const pick = (page: Page, field: string, value: string) => page.locator(`#f-${field} label:has(input[value="${value}"])`).click();

/** Fills in a whole review, one step at a time, and stops on the last step. The person must be signed in. */
export async function writeReview(page: Page, slug: string, title: string, query = '', duration = '1_2y') {
  await page.goto(`/products/${slug}/write${query}`);
  await pick(page, 'relationship', 'use_now');
  await page.locator('#f-role').selectOption('manager');
  await page.locator('#f-frequency').selectOption('daily');
  await pick(page, 'duration', duration);
  await cont(page, 1).click();
  await pick(page, 'rating', '4');
  await pick(page, 'recommend', '8');
  await cont(page, 2).click();
  for (const id of await page.locator('[id^="f-part_"]').evaluateAll((els) => els.map((e) => e.id))) await page.locator(`#${id} label:has(input[value="4"])`).click();
  await cont(page, 3).click();
  await page.locator('#f-title').fill(title);
  await page.locator('#f-likes').fill(`${title}. The board is clear, and our five sales people learned it in one afternoon without training.`);
  await page.locator('#f-dislikes').fill('Reports take a few seconds to load when the pipeline has many deals.');
  await cont(page, 4).click();
  await pick(page, 'outsideReward', 'no');
  await pick(page, 'display', 'first_initial');
  await page.locator('#f-honest').check();
}

/** Chrome's own virtual authenticator: a separate "device" each time. */
export async function addDevice(cdp: CDPSession): Promise<string> {
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  return authenticatorId;
}

export function onboardingLink(name: string): string {
  const link = new RegExp(`Invitation for ${name}[^\\n]*\\n(http\\S+)`).exec(readFileSync(`${DATA}/staff.log`, 'utf8'))?.[1];
  if (!link) throw new Error(`no invitation for ${name}`);
  return link;
}

/** A staff member with one role, from the invitation to the desk. The staff spec checks these screens one by one. */
export async function joinDesk(page: Page, name: string, email: string, home = '/reviews') {
  await onboardAt(page, onboardingLink(name), email, home);
}

/** Opens an onboarding link, adds two passkeys and signs in, as a new staff member would. */
export async function onboardAt(page: Page, link: string, email: string, home: string) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const first = await addDevice(cdp);
  await page.goto(link);
  await page.getByLabel('Company email').fill(email);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Add a passkey' }).click();
  await expect(page.getByText('Passkey 1, added')).toBeVisible();
  await cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId: first });
  await addDevice(cdp);
  await page.getByRole('button', { name: 'Add your second passkey' }).click();
  await expect(page.getByText('Your two passkeys are saved.')).toBeVisible();
  await page.getByRole('button', { name: 'Use passkey' }).click();
  // Every role starts on the desk's home (O01).
  await expect(page).toHaveURL(`${DESK}/`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Trust desk');
  if (home !== '/') await page.goto(`${DESK}${home}`);
}

/**
 * Collects console errors (including blocked-by-CSP messages), uncaught script errors and failed
 * same-origin requests. Call `expectClean()` at the end of a test.
 */
export function watch(page: Page) {
  const problems: string[] = [];
  page.on('console', (m) => {
    // Chrome logs every 4xx page as "Failed to load resource". Forms answer 422 and missing pages 404
    // on purpose; 5xx answers and broken assets are caught from the responses below instead.
    if (m.type() === 'error' && !/Failed to load resource: the server responded with a status of 4\d\d/.test(m.text())) problems.push(`console: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`script: ${e.message}`));
  page.on('response', (r) => {
    const u = new URL(r.url());
    if (u.hostname === 'localhost' && r.status() >= 500) problems.push(`HTTP ${r.status()} ${u.pathname}`);
    if (u.hostname === 'localhost' && u.pathname.startsWith('/assets/') && r.status() >= 400) problems.push(`asset ${r.status()} ${u.pathname}`);
  });
  return {
    problems,
    expectClean: () => expect(problems, problems.join('\n')).toEqual([]),
  };
}

const SHOTS = process.env.E2E_SHOTS;
let shots = 0;

/** Basic page checks every screen must pass: one h1, a language, labelled fields, nothing wider than the screen. */
export async function checkPage(page: Page) {
  const r = await page.evaluate(() => {
    const unlabelled = Array.from(document.querySelectorAll('input:not([type=hidden]), select, textarea'))
      .filter((el) => {
        const f = el as HTMLInputElement;
        return !(f.labels && f.labels.length) && !f.getAttribute('aria-label') && !f.getAttribute('aria-labelledby');
      })
      .map((el) => (el as HTMLInputElement).name || el.id);
    return {
      h1: document.querySelectorAll('h1').length,
      lang: document.documentElement.lang,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      unlabelled,
      imgsWithoutAlt: Array.from(document.images).filter((i) => !i.hasAttribute('alt')).length,
      // A spoken name must include the words on screen (WCAG 2.5.3), or "click NaiView for businesses" finds nothing.
      nameMismatch: Array.from(document.querySelectorAll('a[aria-label], button[aria-label]'))
        .filter((el) => {
          // Spaces are left out: "NaiView" and "Trust desk" sit side by side with none between them.
          const bare = (t: string) => t.replace(/\s+/g, '').toLowerCase();
          // SVG links have no innerText.
          const seen = bare((el as HTMLElement).innerText ?? el.textContent ?? '');
          return seen && !bare(el.getAttribute('aria-label')!).includes(seen);
        })
        .map((el) => el.outerHTML.slice(0, 80)),
    };
  });
  expect(r.h1, 'exactly one h1').toBe(1);
  expect(r.lang).toBe(/^\/hi(\/|$)/.test(new URL(page.url()).pathname) ? 'hi-IN' : 'en-IN');
  expect(r.overflow, 'page wider than the screen').toBeLessThanOrEqual(0);
  expect(r.unlabelled, 'fields without a label').toEqual([]);
  expect(r.imgsWithoutAlt).toBe(0);
  expect(r.nameMismatch, 'spoken name leaves out the words on screen').toEqual([]);
  if (SHOTS) {
    // E2E_SHOTS=<folder> keeps a picture of every checked screen, to hold next to its design.
    const name = new URL(page.url()).pathname.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'home';
    await page.screenshot({ path: `${SHOTS}/${page.viewportSize()?.width ?? 0}-${String(++shots).padStart(3, '0')}-${name}.png`, fullPage: true });
  }
}

const OUTSIDE = /^https:\/\/[^/]*\.example\//;

/**
 * Runs an action that should send the browser to a business's own website, and returns the address
 * the browser asked for. The sample sites end in .example, which never resolves, so the page itself
 * fails to load; what matters is where NaiView sent the visitor. (Playwright routes cannot answer a
 * request that follows a redirect, so the request is watched instead of faked.)
 */
export async function outsideVisit(page: Page, action: () => Promise<unknown>): Promise<URL> {
  const failed = page.waitForEvent('requestfailed', { predicate: (r) => OUTSIDE.test(r.url()), timeout: 10_000 });
  const [req] = await Promise.all([page.waitForRequest(OUTSIDE), action().catch(() => undefined)]);
  // Let Chrome finish showing its "site can't be reached" page, so the next step starts clean.
  await failed.catch(() => undefined);
  await page.waitForLoadState('load').catch(() => undefined);
  return new URL(req.url());
}
