/** W02 to W07, Z01 and Z05 in a real browser: buyers read the rules, a business sees where it stands, an admin builds the draft from the admin home, a trust lead finds it in Approvals. */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { checkPage, DESK, joinDesk, signIn, watch } from './helpers';

test('awards: the public rules, a badge check, and a draft approved by a second person', async ({ page, browser }, info) => {
  const w = watch(page);
  await page.goto('/awards');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Earned from verified reviews. Never sold.');
  await expect(page.getByRole('heading', { name: 'Top rated' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'How awards stay honest' })).toBeVisible();
  await checkPage(page);
  await page.getByRole('link', { name: 'badge guidelines' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Award badge guidelines');
  await expect(page.getByRole('img', { name: 'An example badge in the mono style' })).toBeVisible();
  expect(await page.getByRole('img', { name: 'An example Top rated badge, for no real product' }).evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(160);
  await checkPage(page);
  await page.goto('/badge/b_77ZZ22');
  await expect(page.getByRole('heading', { name: 'No NaiView award has this code' })).toBeVisible();
  await checkPage(page);

  await signIn(page, 'riya@patangcrm.example', { as: 'business' });
  await page.goto('/business/listings/patang-crm');
  // Every badge is on one page (S10); picking another one shows its picture and code.
  await page.getByRole('link', { name: 'Badges', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Badges');
  await expect(page.getByRole('heading', { name: /^Earned \(\d+\)$/ })).toBeVisible();
  await page.getByLabel('Badge', { exact: true }).selectOption('rating');
  await expect(page).toHaveURL(/show=rating/);
  await expect(page.locator('#code-badge')).toHaveValue(/\/badge\/patang-crm\.svg"/);
  await expect(page.getByRole('img', { name: 'Rating badge' })).toHaveJSProperty('naturalWidth', 300);
  await checkPage(page);
  await page.getByRole('link', { name: 'Award kit' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Award badges');
  await expect(page.getByRole('heading', { name: 'Where you stand today' })).toBeVisible();
  await expect(page.getByText(/^Top rated:/)).toBeVisible();
  await checkPage(page);
  // Post pictures turn into PNG here in the browser. No award is live before the announcement, so an example badge stands in.
  await page.evaluate(() => {
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Save the example as PNG' });
    Object.assign(b.dataset, { png: '/awards/example/top_rated.svg', w: '320', h: '400', name: 'example.png' });
    document.querySelector('main')!.append(b);
  });
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save the example as PNG' }).click()]);
  expect(download.suggestedFilename()).toBe('example.png');
  const png = readFileSync((await download.path())!);
  expect(png.subarray(1, 4).toString()).toBe('PNG');
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([320, 400]);

  await joinDesk(page, 'Kunal Batra', 'kunal@naiview.com', '/');
  if (info.project.name === 'phone') await page.getByLabel('Desk menu').click();
  await page.getByRole('link', { name: 'Platform admin' }).filter({ visible: true }).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Platform admin');
  await expect(page.getByRole('heading', { name: 'What no admin can do' })).toBeVisible();
  await checkPage(page);
  await page.getByRole('link', { name: /^Award season\s*Seasons, winners/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Award season');
  await checkPage(page);
  const build = page.getByRole('button', { name: 'Build the draft list' });
  // Between a season's announcement and its next cut-off there's nothing to build yet.
  if (!(await build.isVisible())) {
    await expect(page.getByText(/Reviews count until/)).toBeVisible();
    w.expectClean();
    return;
  }
  await build.click();
  await expect(page.getByRole('status')).toContainText('Draft built.');
  await expect(page.getByRole('button', { name: 'Approve winners list' })).toBeDisabled();
  await expect(page.getByText('You built this list, so a second person approves it.')).toBeVisible();
  await checkPage(page);

  const lead = await (await browser.newContext({ ...info.project.use, baseURL: info.project.use.baseURL })).newPage();
  const w2 = watch(lead);
  await joinDesk(lead, 'Gaurav Sethi', 'gaurav@naiview.com', '/approvals');
  await expect(lead.getByRole('heading', { level: 1 })).toHaveText('Approvals');
  await expect(lead.getByText('Asked by Kunal Batra')).toBeVisible();
  await checkPage(lead);
  await lead.getByRole('link', { name: /^Open Awards / }).click();
  await expect(lead).toHaveURL(`${DESK}/awards`);
  await lead.getByRole('button', { name: 'Approve winners list' }).click();
  await expect(lead.getByRole('status')).toContainText('Winners list approved.');
  await expect(lead.getByText(/Approved by Gaurav Sethi/)).toBeVisible();
  await checkPage(lead);
  w.expectClean();
  w2.expectClean();
});
