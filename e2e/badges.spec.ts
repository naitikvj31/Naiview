/** Reviewer badges and the reviewer home (R01, B07, C22): a first review goes live, the badge follows by email and shows on the profile. */
import { expect, test } from '@playwright/test';
import { asNewVisitor, checkPage, DESK, joinDesk, mailCount, mailOf, signIn, watch, writeReview } from './helpers';

test('a first review goes live, earns First review, and the profile shows it', async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  const w = watch(page);
  const email = `meher.${info.project.name}${Date.now() % 1e7}@lotusprints.example`;
  await asNewVisitor(page, info);
  await signIn(page, email, { name: 'Meher Kapoor' });

  // Before anything is live: the home says what the first step is.
  await page.goto('/account/reviews');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Hi Meher');
  const tiles = page.locator('.desk-stats');
  await expect(tiles).toContainText('Reviews live');
  await expect(tiles).toContainText('Next: First review');
  const badges = page.locator('#badges');
  await expect(badges.getByRole('heading', { name: 'First review', level: 3 })).toBeVisible();
  await expect(badges).toContainText('0 of 1 done');
  await expect(page.getByRole('link', { name: 'Turn on your profile' })).toBeVisible();
  await checkPage(page);

  const title = 'Leads from every portal in one list';
  await writeReview(page, 'taara-crm', title);
  await page.getByRole('button', { name: /^Send review/ }).click();
  await expect(page).toHaveURL(/\/reviews\/sent\/[0-9a-z]{8}$/);
  const ref = (await page.locator('.ref').textContent())!.trim();

  const before = mailCount();
  const mod = await (await browser.newContext({ viewport: page.viewportSize(), isMobile: info.project.name === 'phone' })).newPage();
  await joinDesk(mod, 'Zoya Ahmed', 'zoya@naiview.com');
  await mod.getByRole('row').filter({ hasText: ref }).getByRole('button', { name: /^Take/ }).click();
  await mod.getByLabel(/^Publish/).check();
  await mod.getByRole('button', { name: 'Continue' }).click();
  await expect(mod).toHaveURL(new RegExp(`${DESK}/reviews\\?done=publish`));

  const mail = await mailOf(email, 'C22', before);
  expect(mail.subject).toBe('You earned the First review badge');
  expect(mail.text).toContain('Hi Meher, your first review is live');
  expect(mail.text).not.toMatch(/verified/i);
  const link = /https?:\/\/\S+\/account\/reviews#badges/.exec(mail.text)![0];
  await page.goto(new URL(link).pathname + '#badges');
  await expect(tiles).toContainText('Next: Trusted reviewer');
  await expect(badges.locator('.card', { hasText: 'First review' })).toContainText('Earned');
  await expect(badges.locator('.card', { hasText: 'Trusted reviewer' })).toContainText('0 of 3 done');
  await checkPage(page);

  // Turned on, the public profile carries the badge and says how badges work.
  await page.goto('/account');
  await page.locator('.card', { has: page.locator('#profile') }).getByRole('button', { name: 'Turn on my public profile' }).click();
  await page.goto('/account/reviews');
  await page.getByRole('link', { name: 'See your profile' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Meher K.');
  await expect(page.locator('.chips').first()).toContainText('First review');
  await page.getByRole('link', { name: 'How badges work' }).click();
  await expect(page).toHaveURL(/\/trust\/reviewer-badges$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Reviewer badges');
  for (const name of ['First review.', 'Trusted reviewer.', 'Category expert.', 'Helpful voice.']) await expect(page.getByRole('main')).toContainText(name);
  await checkPage(page);
  w.expectClean();
});
