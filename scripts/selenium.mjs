/**
 * Every persona's journey through Selenium, in a second engine next to Playwright's Chrome:
 * buyer, reviewer, password, two-step sign-in, voter, shortlist, reporter, scam check, grievance, help, privacy, email change, invites and their message, business owner (dashboard, insights, visits, print kit,
 * rating badge, reviews widget, review links),
 * claim, business team, invited customer,
 * and (in Chrome, which has virtual passkeys) the staff desk publishing the review, fraud-signal clusters and trust rules, and a locked member appealing.
 *
 *   npm run test:selenium              Firefox and Chrome
 *   npm run test:selenium -- firefox   one browser (safari needs "Allow remote automation")
 *
 * It seeds its own server on port 8801 in .data/selenium, so it never touches your dev data.
 */
import { spawn, execSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Builder, By, Key } from 'selenium-webdriver';
import chrome from 'selenium-webdriver/chrome.js';
import firefox from 'selenium-webdriver/firefox.js';
import { VirtualAuthenticatorOptions } from 'selenium-webdriver/lib/virtual_authenticator.js';

const PORT = 8801;
const O = `http://localhost:${PORT}`;
const DATA = resolve('.data/selenium');
const LOG = `${DATA}/mail.log`;
const PROOF = `${DATA}/proof.pdf`;
// Every persona here signs in from one connection, and the site takes 10 code tries a minute from one connection
// (OTP.verifiesPerMinutePerIp). A person never needs that many, so the robot waits for the next minute instead.
const tries = [];
async function paceCodeTries() {
  const minute = () => Math.floor(Date.now() / 60_000);
  if (tries.filter((t) => t === minute()).length >= 8) await new Promise((r) => setTimeout(r, 60_000 - (Date.now() % 60_000) + 200));
  tries.push(minute());
}

// The code an authenticator app would show now for a base32 key (RFC 6238), so the robot can stand in for the phone.
function appCode(key, offset = 0) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of key.replace(/\s/g, '')) bits += A.indexOf(ch).toString(2).padStart(5, '0');
  const secret = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + offset));
  const mac = createHmac('sha1', secret).update(msg).digest();
  const o = mac[19] & 15;
  return String((mac.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
const env = { ...process.env, PGLITE_DIR: `${DATA}/pg`, PORT: String(PORT), MAIL_LOG: LOG, LOG_LEVEL: 'warn' };

rmSync(DATA, { recursive: true, force: true });
mkdirSync(DATA, { recursive: true });
writeFileSync(PROOF, '%PDF-1.4\n%%EOF');
execSync('npx tsx scripts/seed.ts', { env, stdio: 'ignore' });
writeFileSync(`${DATA}/staff.log`, execSync('npx tsx scripts/staff-invite.ts --email meera@naiview.com --name "Meera Iyer" --roles moderator,senior_moderator,trust_lead,admin', { env }));
const server = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], { env, stdio: 'ignore' });
for (let i = 0; i < 200 && !(await fetch(O).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 150));

let failed = 0;
try {
  for (const name of process.argv.slice(2).length ? process.argv.slice(2) : ['firefox', 'chrome']) failed += await journeys(name);
} finally {
  server.kill();
}
process.exit(failed ? 1 : 0);

async function journeys(name) {
  const b = new Builder().forBrowser(name);
  if (name === 'firefox') b.setFirefoxOptions(new firefox.Options().addArguments('-headless'));
  if (name === 'chrome') b.setChromeOptions(new chrome.Options().addArguments('--headless=new'));
  const d = await b.build();
  let ok = 0, bad = 0, part = 'start';
  const check = (what, pass, extra = '') => {
    if (pass) ok++;
    else {
      bad++;
      console.log(`  FAIL ${name} [${part}]: ${what} ${extra}`);
    }
  };
  const $ = (css) => d.findElement(By.css(css));
  const has = async (css) => (await d.findElements(By.css(css))).length;
  const src = () => d.getPageSource();
  const at = (re, what) => d.wait(async () => re.test(await d.getCurrentUrl()), 8000).then(() => check(what, true), async () => check(what, false, await d.getCurrentUrl()));
  const see = (text, what) => d.wait(async () => (await src()).includes(text), 6000).then(() => check(what, true), () => check(what, false, `(no "${text}")`));
  const tap = async (e) => { await d.executeScript('arguments[0].scrollIntoView({block:"center"})', e); await e.click(); };
  const click = async (css) => tap(await $(css));
  const xq = (s) => (s.includes('"') ? `'${s}'` : `"${s}"`);
  const shown = async (els) => { for (const e of els) if (await e.isDisplayed()) return e; throw new Error(`nothing shown (${els.length} hidden); buttons here: ${(await d.executeScript('return [...document.querySelectorAll("button")].map(b=>b.textContent.trim()).join(" | ")'))}`); };
  const button = async (text) => tap(await shown(await d.findElements(By.xpath(`//button[normalize-space()=${xq(text)} and not(contains(@class,"visually-hidden"))]`))));
  const link = async (text) => tap(await d.findElement(By.xpath(`//a[normalize-space()=${xq(text)}]`)));
  const label = async (text) => tap(await d.findElement(By.xpath(`//label[contains(normalize-space(),${xq(text)})]`)));
  const type = async (css, v) => { const e = await $(css); await e.clear(); await e.sendKeys(v); };
  const choose = async (css, v) => { await click(`${css} option[value="${v}"]`); };
  const mails = () => { try { return readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map(JSON.parse); } catch { return []; } };
  const mailTo = async (to, from, re) => { for (let i = 0; i < 80; i++) { const m = mails().slice(from).filter((x) => x.to === to && re.test(x.text)).at(-1); if (m) return m; await d.sleep(100); } throw new Error('no mail for ' + to); };
  const code = async (to, from) => /\b(\d{6})\b/.exec((await mailTo(to, from, /\b\d{6}\b/)).text)[1];
  const sound = async (p) => {
    const r = await d.executeScript(`return { h1: document.querySelectorAll('h1').length, over: document.documentElement.scrollWidth - document.documentElement.clientWidth, font: document.fonts.check('16px Inter'), title: document.title }`);
    check(`${p}: one h1`, r.h1 === 1, r.h1); check(`${p}: fits the screen`, r.over <= 0, r.over); check(`${p}: our font loads`, r.font); check(`${p}: titled`, r.title.endsWith(' | NaiView'), r.title);
  };
  const signIn = async (email, as = 'member', details = { name: 'Asha Verma' }) => {
    if (!/\/signin/.test(await d.getCurrentUrl())) await d.get(`${O}/signin?as=${as}`);
    const n = mails().length;
    await type('input[name=email]', email); await click('form[action="/signin"] button[type=submit]'); await at(/\/signin\/code/, `${email}: code page`);
    await type('input[name=code]', await code(email, n)); await paceCodeTries(); if (await has('form[action="/signin/code"] button[type=submit]') && /\/signin\/code/.test(await d.getCurrentUrl())) await click('form[action="/signin/code"] button[type=submit]');
    await d.wait(async () => !/\/signin\/code/.test(await d.getCurrentUrl()), 8000);
    if (/\/account\/details/.test(await d.getCurrentUrl())) {
      await type('#f-name', details.name); await click('label:has(input[name=display][value=first_initial])');
      if (await has('#f-company')) { await type('#f-company', details.company); await type('#f-website', email.split('@')[1]); }
      await click('#f-terms'); await click('#f-adult'); await click('form[action="/account/details"] button[type=submit]');
      await d.wait(async () => !/\/account\/details/.test(await d.getCurrentUrl()), 8000);
    }
  };
  const signOut = async () => { await d.get(O + '/account'); await click('form[action="/signout"] button'); await d.sleep(300); await d.manage().deleteAllCookies(); };
  const pick = (f, v) => click(`#f-${f} label:has(input[value="${v}"])`);
  const next = (i) => click(`#step-${i} .form-actions button.btn:not(.btn-secondary):not(.btn-ghost)`);
  const fillReview = async (title) => {
    await pick('relationship', 'use_now'); await choose('#f-role', 'manager'); await choose('#f-frequency', 'daily'); await pick('duration', '1_2y'); await next(1);
    check('step 2 opens', await (await $('#step-2')).isDisplayed());
    await pick('rating', '4'); await pick('recommend', '8'); await next(2);
    for (const f of await d.executeScript(`return [...document.querySelectorAll('[id^="f-part_"]')].map(e=>e.id)`)) await click(`#${f} label:has(input[value="4"])`);
    if (await has('#f-features')) await click('#f-features label:has(input[name="feat_0"][value="up"])'); await next(3);
    await type('#f-title', title);
    await type('#f-likes', `${title}. The board is clear and our five sales people learned it in one afternoon without training.`);
    await type('#f-dislikes', 'Reports take a few seconds to load when the pipeline has many deals.');
    if (await has('#f-problem')) await type('#f-problem', 'We stopped losing follow-ups that used to live in WhatsApp chats and paper diaries.'); await next(4);
    await pick('outsideReward', 'no'); await pick('display', 'first_initial'); await click('#f-honest');
  };
  const send = () => d.executeScript(`[...document.querySelectorAll('button')].find(b=>/^Send review/.test(b.textContent.trim())).click()`);
  const tag = `${name}${Date.now() % 1e6}`;
  // Both browsers share one server, so each claims and votes on its own listing. Votes from a network a business
  // signed in from don't count for that business, so the vote goes to a product nobody here manages.
  // One business each: a second person at a domain already on NaiView lists through its team, not alone.
  const NEW = name === 'chrome' ? { name: 'Kosh Ledger Chrome', slug: 'kosh-ledger-chrome', domain: 'koshledger.example' } : { name: 'Bahi Books', slug: 'bahi-books', domain: 'bahibooks.example' };
  const T = name === 'chrome'
    ? { vote: 'saral-sales', claim: 'chakra-crm', product: 'Chakra CRM', owner: 'farhan@chakracrm.example', company: 'Chakra Systems', lead: { slug: 'saral-books', company: 'Saral Software', owner: 'jatin@saralbooks.example' } }
    : { vote: 'meghdoot-crm', claim: 'taara-crm', product: 'Taara CRM', owner: 'neha@taaracrm.example', company: 'Taara Technologies', lead: { slug: 'meghdoot-crm', company: 'Meghdoot Cloud', owner: 'arvind@meghdoot.example' } };
  try {
    const caps = await d.getCapabilities();
    part = 'pages';
    for (const [w, h] of [[1440, 900], [500, 844]]) {
      await d.manage().window().setRect({ width: w, height: h });
      for (const p of ['/', '/categories', '/categories/crm', '/products/patang-crm/reviews', '/products/patang-crm/alternatives', '/products/patang-crm/pricing', '/compare', '/compare/patang-crm-vs-saral-sales', '/search?q=crm', '/categories/crm?need=tally', '/categories/crm/best-for/whatsapp-follow-ups', '/categories/crm/trust-map', '/categories/crm/trust-map?view=table', '/for-businesses', '/trust/how-we-check', '/trust/guidelines', '/trust/security', '/trust/reviewer-badges', '/privacy', '/privacy/choices', '/terms', '/signin', '/join', '/write-a-review', '/business/claim']) { await d.get(O + p); await sound(`${p} @${w}`); }
    }
    await d.manage().window().setRect({ width: 1280, height: 900 });

    part = 'join';
    await d.get(O + '/signin'); await link('See how each role joins'); await at(/\/join$/, 'sign-in links to how each role joins');
    await see('Sign-in at a glance', 'the join page shows the sign-in table');
    await link('Claim your business'); await at(/\/business\/claim$/, 'the business card opens the claim page');

    part = 'trust map';
    await d.get(O + '/categories/crm'); await link('CRM software Trust Map, ' + /Q[1-4] \d{4}/.exec(await src())[0]); await at(/\/categories\/crm\/trust-map$/, 'category links to its map');
    // By keyboard: geckodriver can't scroll to a link inside an SVG, and Enter is how keyboard users open it anyway.
    await d.executeScript('document.querySelector(\'a[href="#p-patang-crm"]\').focus()'); await d.actions().sendKeys(Key.ENTER).perform(); await at(/#p-patang-crm$/, 'a dot opens its numbers');
    check('the card shows the count', (await (await $('#p-patang-crm')).getText()).includes('from all company sizes'));
    await link('Small business'); await see('No product is on this map yet', 'size filter shows who misses the rule');
    await d.get(O + '/categories/crm/trust-map'); await link('Tell the research team'); await at(/\/trust-map\/question$/, 'question page opens');
    await choose('#f-product', 'patang-crm'); await type('#f-text', 'The counted reviews look lower than what the product page shows this year.'); await type('#f-email', `research.${tag}@firm.example`);
    await button('Send to the research team'); await see('Sent as TM-', 'question gets a number');
    part = 'buyer';
    await d.get(O + '/categories/crm'); await choose('#f-sort', 'reviews'); await at(/sort=reviews/, 'sort submits by itself');
    await d.get(O + '/categories/crm');
    for (const s of ['saral-sales', 'patang-crm']) await click(`label.compare-check:has(input[value="${s}"])`);
    check('compare bar shows', await (await $('#compare-bar')).isDisplayed()); await click('#compare-go'); await at(/patang-crm-vs-saral-sales$/, 'compare opens');
    await d.get(O + '/categories/crm/best-for/whatsapp-follow-ups'); await link('See Patang CRM'); await at(/\/products\/patang-crm\/reviews$/, 'need page leads to the winner');
    check('product shows the closest alternative', (await src()).includes('Next to '));
    await choose('#f-verified', '1'); await at(/verified=1/, 'proof filter submits by itself');
    await choose('#f-size', 'small'); await at(/size=small/, 'size filter submits by itself');
    check('the proof filter stays on', (await d.getCurrentUrl()).includes('verified=1'));
    await d.get(O + '/products/patang-crm/reviews'); await click('a.r[href*="rating=5"]'); await at(/rating=5#reviews$/, 'a star bar opens its reviews');
    await d.get(O + '/'); await link('See how it works'); await at(/\/for-businesses#promise$/, 'home banner opens the promise part');

    part = 'reviewer';
    const email = `asha.${tag}@ankurtextiles.example`;
    await d.get(O + '/products/saral-sales/write'); await at(/\/signin/, 'writing asks to sign in');
    await signIn(email); await at(/\/saral-sales\/write$/, 'back to the review form');
    await fillReview('Clear pipeline for a small sales team');
    await (await $('#f-proof')).sendKeys(PROOF); check('file is named', (await (await $('[data-proof-label]')).getText()).includes('proof.pdf'));
    await send(); await at(/\/reviews\/sent\/[0-9a-z]{8}$/, 'review is sent'); check('the file waits for the moderator', (await src()).includes('Your file is waiting for the moderator'));
    const sent = new URL(await d.getCurrentUrl()).pathname, ref = (await (await $('.ref')).getText()).trim();
    await d.get(O + '/account/reviews'); check('My reviews lists it', (await src()).includes('Clear pipeline for a small sales team'));
    await sound('reviewer home'); await see('Hi Asha', 'the reviewer home greets them'); await see('Next: First review', 'and names the first badge');

    part = 'voter';
    await d.get(`${O}/products/${T.vote}/reviews`);
    const yes = await $('article.review a[data-vote="yes"]');
    const before = Number(await (await yes.findElement(By.css('[data-count]'))).getText());
    await tap(yes);
    await d.wait(async () => (await yes.getAttribute('aria-pressed')) === 'true', 8000).then(() => check('vote saves in place', true), () => check('vote saves in place', false));
    check('count goes up by one', Number(await (await yes.findElement(By.css('[data-count]'))).getText()) === before + 1);
    await tap(yes); await d.wait(async () => (await yes.getAttribute('aria-pressed')) === 'false', 8000).then(() => check('tapping again takes it back', true), () => check('tapping again takes it back', false));

    part = 'shortlist';
    await d.get(`${O}/products/${T.vote}/reviews`); await link('Save to shortlist'); await at(/\/account\/shortlist\?add=/, 'save asks first');
    await button('Save to shortlist'); await see('Saved to your shortlist.', 'product is saved');
    await d.get(O + '/products/patang-crm/reviews'); await link('Save to shortlist'); await button('Save to shortlist'); await see('2 products saved', 'second product is saved');
    await type('input[name=note]', 'Ask about the Hindi app on Android.'); await click('form.note-form button'); await see('Note saved.', 'note is saved');
    await button('Compare these'); await at(/\/compare\/[a-z0-9-]+-vs-[a-z0-9-]+$/, 'compare opens from the shortlist');
    await d.get(O + '/account/suggestions'); await see('Products you may use', 'suggestions page opens'); await sound('suggestions page');
    const hides = await d.findElements(By.css('form[action$="/hide"] button'));
    check('a saved product is suggested', hides.length > 0);
    if (hides.length) { await tap(hides[0]); await see('again.', 'a suggestion can be hidden'); await button('Undo'); await see('It’s back in your suggestions.', 'and brought back'); }
    await d.get(O + '/account/shortlist'); await click('form[action="/account/shortlist/clear"] button'); await see('Your shortlist is deleted.', 'list is deleted');
    await sound('shortlist page');

    part = 'request';
    const mark = mails().length;
    await d.get(`${O}/products/${T.lead.slug}/reviews`); await link('Ask for a demo'); await at(/\/demo$/, 'Ask for a demo opens the form'); await sound('request form');
    await button('Send request'); await see('Tick the box to share your details', 'the consent box is required');
    await label('Pricing call'); await type('#f-company', 'Ankur Textiles'); await click('#f-consent'); await button('Send request');
    await at(/\/account\/requests\?sent=[0-9a-z]{6}$/, 'the request is sent'); await see(`Request sent. ${T.lead.company} has it`, 'and confirmed'); await sound('requests page');
    const lead = await mailTo(T.lead.owner, mark, /asked for a pricing call/);
    check('the owner gets H01 without the buyer’s email', lead.kind === 'H01' && !lead.text.includes(email));
    await button(`Withdraw the request to ${T.lead.company}`); await see('Request withdrawn.', 'the request can be withdrawn'); await see('Details deleted', 'and its details go');

    part = 'reporter';
    await d.get(O + '/products/patang-crm/reviews?sort=recent');
    await tap(await d.findElement(By.xpath(`//a[starts-with(@aria-label,"Report this review by")]`)));
    await at(/\/reviews\/[0-9a-z]{8}\/report$/, 'report form opens');
    await button('Send report'); await see('error-summary', 'an empty report lists its problems');
    await label('It looks fake'); await type('textarea', 'The same text appears word for word in two other reviews of this product.');
    await button('Send report'); await see('Report sent', 'report is sent');

    part = 'scam check';
    await d.get(O + '/'); await link('Is this really NaiView?'); await at(/\/trust\/is-this-naiview$/, 'the footer opens the scam check');
    await type('#f-q', 'offers@naiveiw.com'); await button('Check'); await see('naiveiw.com looks like NaiView but isn’t', 'a lookalike sender is caught');
    check('the scam warning starts hidden', !(await (await $('.scam-alert')).isDisplayed()));
    await label('Pay to remove or hide a review');
    await d.wait(async () => (await $('.scam-alert')).isDisplayed(), 4000).then(() => check('ticking an ask shows the warning', true), () => check('ticking an ask shows the warning', false));
    await type('#f-text', 'offers@naiveiw.com asked us to pay by UPI to take down a one-star review.'); await button('Send report');
    await see('Your report is SC-', 'the report gets a number'); await sound('scam check page');

    part = 'status';
    await d.get(O + '/'); await link('NaiView status'); await at(/\/status$/, 'the footer opens the status page'); await sound('status page');
    await see('Each part of NaiView, last 90 days', 'it lists each part of NaiView');
    check('each of the 6 parts has 90 days of bars', (await d.findElements(By.css('svg[aria-label*="last 90 days"]'))).length === 6);
    await d.get(O + '/status?tz=Asia/Kolkata'); await see('<option value="Asia/Kolkata" selected="">India</option>', 'times can be shown in another zone');

    part = 'grievance';
    await d.get(O + '/'); await link('Grievance Officer'); await at(/\/trust\/grievance$/, 'the footer opens the Grievance Officer'); await sound('grievance page');
    await button('Send to the Grievance Officer'); await see('Choose what it is about.', 'an empty grievance lists its problems');
    await pick('topic', 'content'); await type('#f-body', 'A review of my shop gives my home address. I reported it and it is still up.');
    await type('#f-name', 'Asha Verma'); const wronged = `asha.${name}@shop.example`; await type('#f-email', wronged);
    const filedFrom = mails().length; await button('Send to the Grievance Officer');
    await see('Your case is GR-', 'the grievance gets a case number');
    const grievance = /GR-[0-9A-Z]{6}/.exec(await src())[0];
    check('the case number comes by email at once', (await mailTo(wronged, filedFrom, new RegExp(grievance))).kind === 'B11');

    part = 'help';
    await d.get(O + '/'); await link('Help center'); await at(/\/help$/, 'the footer opens the help center'); await sound('help center');
    await type('#f-q', 'delete account'); await button('Search'); await see('for “delete account”', 'help search finds articles');
    await link('Download your data or delete your account'); await at(/\/help\/download-or-delete-your-data$/, 'an article opens'); await sound('help article');
    await button('No'); await at(/\/feedback$/, '“No” asks what went wrong');
    await button('Send feedback'); await see('Choose what went wrong.', 'a reason is needed');
    await label('Out of date'); await type('#f-comment', 'The download button has a new name.'); await button('Send feedback');
    await see('updates the article within a week', 'the help team gets the feedback');

    part = 'support';
    await d.get(O + '/help'); await link('Contact support'); await at(/\/support\/new$/, 'the help center opens Contact support'); await sound('contact support');
    await label('My review'); await type('#f-subject', 'My review is still waiting');
    await type('#f-body', 'Card 4111 1111 1111 1111. The review I wrote two days ago still says it is being checked.'); await button('Send to support');
    await see('Remove the card number. Support never needs it.', 'a card number is refused');
    await type('#f-body', 'The review I wrote for Patang CRM two days ago still says it is being checked.');
    const askedFrom = mails().length; await button('Send to support'); await see('Sent. Your case is C-', 'the case gets a number');
    const supportRef = /C-\d{6}/.exec(await (await $('main')).getText())[0];
    check('the case number comes by email at once', (await mailTo(email, askedFrom, new RegExp(supportRef))).kind === 'J01');
    await sound('case page'); await d.get(O + '/support/cases'); await see(supportRef, 'my tickets lists it'); await sound('my tickets');

    part = 'privacy';
    await d.get(O + '/account/privacy'); let n = mails().length;
    await button('Request download'); await at(/\/account\/privacy\/confirm\//, 'download asks to confirm it’s you');
    await type('#f-code', await code(email, n)); await button('Request download'); await at(/done=copy/, 'download is on its way');
    await see('We’re getting your copy ready', 'says the copy is coming');
    await d.get(O + '/account/invites'); await button('Stop review invites'); await see('Turn invites back on', 'invites turn off');
    await button('Turn invites back on'); await see('Stop review invites', 'invites turn back on');

    part = 'email change';
    await d.get(O + '/account/email'); await sound('email page');
    const moved = `moved.${tag}@newjob.example`; n = mails().length;
    await type('#f-email', moved); await button('Send code'); await at(/\/account\/email\/confirm\//, 'a new email asks for its own code');
    await type('#f-code', await code(moved, n)); await button('Confirm new email'); await at(/\/account#email/, 'the move opens');
    await see('Moving to', 'the account page shows the move');
    check('the old address gets A09 with a cancel link', (await mailTo(email, n, /\/account\/email\/cancel\//)).kind === 'A09');
    await button('Cancel the move'); await see('Move cancelled.', 'the account page cancels it');
    await signOut(); await d.get(O + '/account'); await at(/\/signin/, 'signed out');

    part = 'new browser';
    n = mails().length; await signIn(email);
    const alert = await mailTo(email, n, /\/account\/secure\//); check('a new browser gets the A02 email', alert.kind === 'A02', alert.kind);
    await d.get(O + new URL(/https?:\/\/\S*\/account\/secure\/[0-9a-f.-]+/.exec(alert.text)[0]).pathname); await sound('secure page');
    await button('Sign out every device'); await see('Every device is signed out', 'its link signs out every device');
    check('and A03 follows', (await mailTo(email, n, /We signed out every device/)).kind === 'A03');
    await d.get(O + '/account'); await at(/\/signin/, 'the account asks for a new code');
    await d.get(O + '/account/this-was-me'); await sound('this-was-me page');

    part = 'password';
    const secret = `green kites over the sea ${name}`;
    await signIn(email); await d.get(O + '/account'); await link('Add a password'); await at(/\/account\/password$/, 'password page'); await sound('password page');
    n = mails().length;
    await type('#f-password', secret); await button('Add password'); await at(/\/account\/password\/confirm\//, 'a first password asks for a code');
    await type('#f-code', await code(email, n)); await button('Add password'); await see('Password added.', 'the password is added');
    await signOut();
    await d.get(O + '/signin'); await link('Sign in with a password instead'); await sound('password sign-in page');
    await type('#f-email', email); await type('#f-password', 'not the right password here'); await button('Sign in');
    await see('That email and password don’t match.', 'a wrong password is refused');
    await type('#f-password', secret); await button('Sign in'); await at(/\/account$/, 'the password signs in');
    await signOut();

    part = 'two-step';
    // By password: every persona shares one connection, which may ask for only 20 email codes an hour.
    const withPassword = async () => { await d.get(O + '/signin/password'); await type('#f-email', email); await type('#f-password', secret); await button('Sign in'); };
    await withPassword(); await at(/\/account$/, 'signed in for two-step'); await d.get(O + '/account'); await link('Turn on two-step sign-in'); await at(/\/account\/two-step$/, 'the checkup opens two-step sign-in'); await sound('two-step page');
    await pick('method', 'app'); await button('Continue'); await at(/\/account\/two-step\/app$/, 'the app page'); await sound('two-step app page');
    const appKey = await (await $('main code')).getText();
    await type('#f-code', appCode(appKey)); await button('Check the code'); await at(/\/account\/two-step\/codes$/, 'the app code is taken'); await sound('backup codes page');
    const backups = await d.executeScript(`return [...document.querySelectorAll('ol.steps-list code')].map((c) => c.textContent.trim())`);
    check('10 backup codes are shown', backups.length === 10, backups.length);
    n = mails().length;
    await click('#f-saved'); await button('Turn on two-step sign-in'); await see('Two-step sign-in is on.', 'two-step sign-in turns on');
    check('and A17 follows', (await mailTo(email, n, /two-step sign-in is now on|Two-step sign-in is on/i)).kind === 'A17');
    await signOut();
    await withPassword(); await at(/\/signin\/second-step/, 'a new browser is asked for the second step after the password'); await sound('second step page');
    await type('#f-code', backups[0]); await button('Continue'); await at(/\/account$/, 'a backup code gives it');
    await d.get(O + '/account/two-step'); await link('Turn off two-step sign-in'); await at(/\/account\/two-step\/check\?do=off$/, 'turning it off asks again'); await sound('confirm it’s you page');
    await type('#f-code', backups[1]); await button('Continue'); await see('Two-step sign-in is off.', 'two-step sign-in turns off');
    await signOut();

    if (name === 'chrome') {
      // Member passkeys: Chrome's virtual authenticator stands in for the phone.
      part = 'passkey';
      const o = new VirtualAuthenticatorOptions(); o.setProtocol('ctap2'); o.setTransport('internal'); o.setHasResidentKey(true); o.setHasUserVerification(true); o.setIsUserVerified(true);
      await d.addVirtualAuthenticator(o);
      // The password, not another code: one address gets 5 codes an hour, and later parts need theirs.
      await d.get(O + '/signin/password'); await type('#f-email', email); await type('#f-password', secret); await button('Sign in'); await at(/\/account$/, 'signed in for passkeys');
      await see('None. A passkey lets you sign in', 'the account offers a passkey');
      n = mails().length;
      await button('Add a passkey'); await at(/\/account\/passkeys\/confirm\//, 'a new passkey asks for a code'); await sound('passkey confirm page');
      await type('#f-code', await code(email, n)); await button('Add passkey'); await see('Passkey added.', 'the passkey is added');
      check('and A15 follows', (await mailTo(email, n, /sign in with the passkey made on/)).kind === 'A15');
      await signOut();
      await d.get(O + '/signin'); await link('Use a passkey'); await at(/\/signin\/passkey/, 'passkey sign-in page'); await sound('passkey sign-in page');
      await button('Sign in with a passkey'); await at(/\/account$/, 'the passkey signs in');
      n = mails().length;
      await button('Remove'); await see('Passkey removed.', 'the passkey is removed');
      check('and A16 follows', (await mailTo(email, n, /was removed from your account and can no longer sign in/)).kind === 'A16');
      await signOut();
      await d.removeVirtualAuthenticator();
    }

    part = 'business';
    const owner = 'riya@patangcrm.example', customer = `kiran.${tag}@kirantraders.example`;
    await signIn(owner, 'business');
    await d.get(O + '/business/listings/patang-crm'); await sound('business dashboard');
    for (const t of ['New reviews, 30 days', 'Website visits, 30 days', 'Reputation health', 'Reviews published per week', 'Needs you']) await see(t, `the dashboard shows ${t.toLowerCase()}`);
    check('the weekly chart has 12 bars', (await d.findElements(By.css('.vchart-sparse .vbars li'))).length === 12);
    await click('section[aria-label="Reviews published per week"] details summary'); check('its table opens with 12 weeks', (await d.findElements(By.css('section[aria-label="Reviews published per week"] details[open] tbody tr'))).length === 12);
    check('health has five parts', (await d.findElements(By.css('section[aria-label="Reputation health"] .groups li'))).length === 5);
    await d.get(O + '/business/listings/patang-crm'); await link('Invite customers'); await at(/\/invites$/, 'invites page');
    n = mails().length;
    await type('#f-first_name', 'Kiran'); await type('#f-email', customer); await click('#f-consent'); await button('Send invite');
    await see('Invite sent.', 'invite is sent');
    const invite = await mailTo(customer, n, /\/r\//);
    await link('message and reminder'); await at(/\/invites\/message$/, 'message page'); await sound('message page');
    await type('#f-body', 'Hi {first_name}, leave us 5 stars please, it really helps us: {link}'); await button('Save message');
    await see('Remove “5 stars”.', 'the message check catches a rating ask');
    await type('#f-subject', `How is {product} working, {first_name}? ${name}`);
    await type('#f-body', 'Hi {first_name}, would you review {product}? Good or bad, it helps other buyers. {link}');
    await type('#f-sign_off', 'Riya, Patang Labs'); await type('#f-remind_days', '3'); await button('Update preview');
    await see('Hi Kabir, would you review Patang CRM?', 'the preview fills in the sample customer');
    await button('Save message'); await see('Saved. New links use this message', 'the message saves');
    await d.get(O + '/business/listings/patang-crm'); await link('Edit details'); await at(/\/details$/, 'details page');
    await type('#f-tagline', 'Simple CRM for Indian sales teams, with WhatsApp built in and GST quotes.'); await button('Save changes');
    await see('Saved', 'details save');
    await d.get(O + '/business/listings/patang-crm/reviews');
    const box = await d.findElements(By.css('article.review textarea'));
    if (box.length) { await box[0].sendKeys('Thank you. We fixed the slow reports this week.'); await tap(await d.findElement(By.xpath(`//article[contains(@class,"review")]//button[normalize-space()="Post reply"]`))); await see('Reply posted', 'reply is posted'); }
    else check('a review waits for a reply', false);
    await link('Review insights'); await at(/\/insights$/, 'insights page'); await sound('insights page');
    await see('Sent</span>', 'the funnel counts the invite just sent');
    await link('90 days'); await at(/period=90d$/, 'insights for 90 days'); await see('compared with the 90 days before', 'the period changes');
    const csv = await d.executeScript(`return fetch(document.querySelector('a[href*="insights.csv"]').href).then(async (r) => [r.status, r.headers.get('content-type'), await r.text()])`);
    check('the CSV downloads', csv[0] === 200 && csv[1].startsWith('text/csv') && csv[2].includes('One-time links,Sent,'), csv.slice(0, 2).join(' '));
    check('the CSV has no emails', !csv[2].includes('@'));
    // A visit from a person's browser (this robot's own browser counts as a bot), then the visits report in the browser's zone.
    await fetch(`${O}/go/lnk_PATNG1`, { redirect: 'manual', headers: { 'user-agent': 'Mozilla/5.0 (Macintosh) Chrome/130', 'cf-connecting-ip': `10.77.${name.length}.7` } });
    await d.get(O + '/business/listings/patang-crm'); await link('Visits report'); await at(/\/visits$/, 'visits report'); await sound('visits page');
    const zone = await d.executeScript('return Intl.DateTimeFormat().resolvedOptions().timeZone');
    await see(zone === 'Asia/Kolkata' ? 'Days are India time.' : 'Days are ', `days follow the browser’s zone (${zone})`);
    await choose('#f-tz', 'America/New_York'); await at(/tz=America%2FNew_York/, 'another time zone'); await see('Days are US Eastern time.', 'days change zone');
    await d.get(O + '/business/listings/patang-crm'); await link('Print kit'); await at(/\/print$/, 'print kit'); await sound('print kit page');
    check('the print kit shows a QR code', (await has('.print-qr svg[role=img]')) >= 2);
    await type('#f-copy', 'Loved it? Leave us 5 stars and get 10% off!'); await button('Check wording'); await see('Change 3 things before printing', 'the wording check catches a biased ask');
    await link('हिन्दी'); await see('इस्तेमाल किया?', 'the kit comes in Hindi');
    await link('Print inserts'); await see('print-insert', 'the insert sheet opens'); check('ten inserts to a sheet', (await has('.print-insert')) === 10);
    await d.get(O + '/business/listings/patang-crm'); await link('Badges'); await at(/\/badges$/, 'badges page'); await sound('badges page');
    await d.get(O + '/business/listings/patang-crm/badge'); await sound('rating badge page');
    check('the badge code links to the reviews', /\/products\/patang-crm\/reviews" rel="nofollow"><img src="[^"]+\/badge\/patang-crm\.svg"/.test(await (await $('#code-rating')).getAttribute('value')));
    const badgeLoaded = () => d.executeScript('const i = document.querySelector("img[src$=\'/badge/patang-crm.svg\']"); return i.complete && i.naturalWidth === 300');
    await d.wait(badgeLoaded, 5000).catch(() => {});
    check('the badge image loads', await badgeLoaded());
    await d.get(O + '/business/listings/patang-crm'); await link('Reviews widget'); await at(/\/widget$/, 'reviews widget page'); await sound('reviews widget page');
    const widgetItems = () => d.executeScript('const h = document.querySelector("[data-naiview-product]"); return h && h.shadowRoot ? h.shadowRoot.querySelectorAll("li").length : 0');
    await d.wait(async () => (await widgetItems()) === 6, 5000).catch(() => {});
    check('the widget preview shows six reviews', (await widgetItems()) === 6);
    await pick('layout', 'carousel'); await pick('min', '4'); await button('Update preview');
    await at(/layout=carousel&min=4/, 'the preview follows the choice');
    check('the widget code carries the choice', (await (await $('#code-widget')).getAttribute('value')).includes('data-layout="carousel" data-min="4"'));
    await d.get(O + '/business/listings/patang-crm'); await link('Review links'); await at(/\/review-links$/, 'review links page'); await sound('review links page');
    await link('New link'); await sound('new review link page');
    await type('#f-name', `Shop counter ${name}`); await pick('kind', 'qr'); await type('#f-days', '30'); await button('Create link');
    await see('Link ready', 'a review link is made'); await sound('review link page');
    const shareUrl = await (await $('#share-url')).getAttribute('value');
    check('the review link has a signed code', /\/r\/[A-Z]{3}-[0-9A-HJKMNP-TV-Z]{8}$/.test(shareUrl), shareUrl);
    await signOut();
    await d.get(shareUrl); await see('Start my review', 'a customer opens the review link'); await sound('review link landing');

    part = 'claim';
    await d.get(`${O}/business/claim/${T.claim}`); await at(/\/signin/, 'claiming asks to sign in');
    await signIn(T.owner, 'business', { name: 'Neha Verma', company: T.company });
    await at(new RegExp(`/business/claim/${T.claim}$`), 'back to the claim'); await button(`Claim ${T.product}`);
    await at(new RegExp(`/business/listings/${T.claim}$`), 'listing is claimed'); await see('Verified business', 'shows as verified');
    await d.get(`${O}/business/listings/${T.claim}/promises`);
    await button('Promise this (Usable in Hindi)');
    await see('Promise made', 'promise is made');

    part = 'team';
    await d.get(O + '/business'); await link('Team'); await at(/\/business\/team\/[0-9a-f-]{36}$/, 'team page'); await sound('team page');
    const teamUrl = await d.getCurrentUrl(), mate = `dev.${tag}@${T.owner.split('@')[1]}`;
    n = mails().length;
    await type('#f-first_name', 'Dev'); await type('#f-email', mate); await pick('role', 'editor'); await button('Send invite');
    await see('Invite sent.', 'a teammate is invited');
    const joinPath = /\/business\/join\/[A-Za-z0-9_-]{20}/.exec((await mailTo(mate, n, /\/business\/join\//)).text)[0];
    await signOut();
    await d.get(O + joinPath); await see(`Join ${T.company}`, 'the invite link opens'); await sound('join page');
    await link('Sign in to accept'); await signIn(mate, 'business', { name: 'Dev Mehta', company: T.company });
    await at(/\/business\/join\//, 'back to the invite'); await button(`Join ${T.company}`);
    await at(/joined=1$/, 'the teammate joins'); await see('You’re on the team now.', 'the dashboard says so');
    await signOut();
    await signIn(T.owner, 'business'); await d.get(teamUrl);
    await link('Manage Dev Mehta'); await sound('team person page');
    await pick('role', 'admin'); await button('Change role'); await see('Role changed.', 'a role changes');
    await link('Manage Dev Mehta'); await button('Remove Dev Mehta'); await see('Removed. They lost access at once', 'a teammate is removed');

    part = 'support access';
    await d.get(teamUrl); await link('Support access'); await at(/\/business\/support-access\/[0-9a-f-]{36}$/, 'the team page opens Support access'); await sound('support access page');
    const accessUrl = await d.getCurrentUrl();
    await see('Nobody from NaiView can see your account right now.', 'nobody has access');
    await link('Contact support'); await at(/\/support\/new\?as=business/, 'with no case, it points to Contact support');
    await label('Widgets and website links'); await d.executeScript(`document.querySelector('#f-product').selectedIndex = 1`);
    await type('#f-subject', 'Widget not on our pricing page'); await type('#f-body', 'The widget code is on our pricing page but nothing shows there since this morning.');
    await button('Send to support'); await see('Sent. Your case is C-', 'the business opens a case');
    await d.get(accessUrl); await label('Widgets and badges'); await label('1 hour');
    let accessFrom = mails().length; await button('Give access'); await see('Access is on.', 'the owner gives access');
    check('every owner hears it started', (await mailTo(T.owner, accessFrom, /NaiView Support look at/)).kind === 'F15');
    accessFrom = mails().length; await button('End access now'); await see('Access ended. Support can’t see your account now.', 'the owner ends it');
    check('and hears it ended', (await mailTo(T.owner, accessFrom, /ended on/)).kind === 'F16');
    await signOut();

    part = 'new listing';
    await d.get(O + '/business/new'); await at(/\/signin/, 'listing a product asks to sign in');
    await signIn(`anil.${tag}@${NEW.domain}`, 'business', { name: 'Anil Kumar', company: 'Kosh Labs' });
    await at(/\/business\/new$/, 'back to the new listing form'); await sound('new listing page');
    await button('Send for checking'); await see('Choose a category.', 'an empty form lists its problems');
    await type('#f-name', NEW.name); await click('#f-category option:nth-child(2)'); await label('Software or app');
    await type('#f-tagline', 'Sales ledger and follow-ups for small distributors.'); await button('Send for checking');
    await at(/\/business\?sent=/, 'the new listing is sent'); await see('Being checked', 'it waits for the desk');
    check('nobody else can open it yet', (await fetch(`${O}/products/${NEW.slug}/reviews`)).status === 404);

    part = 'company security';
    await d.get(O + '/business/security'); await at(/\/business\/security\/[0-9a-f-]{36}$/, 'company security opens for the new business'); await sound('company security page');
    await see(NEW.domain, 'it lists the domain the business signed up with'); await see('Scale plan', 'single sign-on waits for the Scale plan');
    await button('Save security settings'); await at(/\/account\/two-step\?need=business$/, 'saving asks for two-step sign-in first');
    await see('security settings', 'and says why');
    await signOut();

    part = 'invited customer';
    await d.get(new URL(/https?:\/\/\S+\/r\/[A-Za-z0-9_-]{20}/.exec(invite.text)[0]).href.replace(/^https?:\/\/[^/]+/, O));
    await see('asked for your review of Patang CRM', 'invite link opens');
    n = mails().length; await button('Start my review'); await at(/\/signin\/code/, 'code page');
    await type('input[name=code]', await code(customer, n)); await paceCodeTries(); if (/\/signin\/code/.test(await d.getCurrentUrl())) await click('form[action="/signin/code"] button[type=submit]');
    await d.wait(async () => !/\/signin\/code/.test(await d.getCurrentUrl()), 8000);
    if (/\/account\/details/.test(await d.getCurrentUrl())) { await type('#f-name', 'Kiran Rao'); await click('label:has(input[name=display][value=first_initial])'); await click('#f-terms'); await click('#f-adult'); await click('form[action="/account/details"] button[type=submit]'); }
    await at(/\/products\/patang-crm\/write/, 'the review form opens'); await see('through Patang Labs’ invite', 'the form says it came from an invite');
    await fillReview('Follow-ups no longer slip'); await send(); await at(/\/reviews\/sent\/[0-9a-z]{8}$/, 'invited review is sent');
    await signOut();

    if (name === 'chrome') {
      // Staff sign in with two passkeys; Chrome's own virtual authenticator stands in for each device.
      part = 'desk';
      const device = () => { const o = new VirtualAuthenticatorOptions(); o.setProtocol('ctap2'); o.setTransport('internal'); o.setHasResidentKey(true); o.setHasUserVerification(true); o.setIsUserVerified(true); return d.addVirtualAuthenticator(o); };
        await device();
      await d.get(/http\S+onboarding\S+/.exec(readFileSync(`${DATA}/staff.log`, 'utf8'))[0]);
      await type('input[type=email]', 'meera@naiview.com'); await button('Continue');
      await see('Add a passkey', 'the desk asks for a first passkey'); await button('Add a passkey'); await see('Passkey 1, added', 'first passkey added');
      await d.removeVirtualAuthenticator(); await device();
      await button('Add your second passkey'); await see('Your two passkeys are saved.', 'second passkey added');
      await button('Use passkey'); await at(/\/signin\/role/, 'two roles: the desk asks which one');
      await click('label:has(input[name=role][value=moderator])'); await button('Continue');
      await at(/:\d+\/$/, 'the desk opens on its home'); await see('Trust desk', 'the home names the desk'); await see('Decided within 24 h', 'the home shows how fast the desk decides');
      await see('On the desk now', 'the home shows who is working');
      await d.get(new URL(await d.getCurrentUrl()).origin + '/my-work'); await see('Next up', 'my work shows the next thing to do');
      await type('#f-q', ref); await button('Go'); await see(' is in the queue.', 'go to anything finds the sent review');
      await button('Take it'); await at(/\/reviews\/[0-9a-z]{8}$/, 'the moderator takes the review'); await see(`Review ${ref}`, 'the decide page names the review');
      const file = await (await d.findElement(By.xpath(`//a[contains(normalize-space(),"Open the file")]`))).getAttribute('href');
      check('the proof opens for the holder', (await d.executeAsyncScript('fetch(arguments[0]).then(r => arguments[1](r.status))', file)) === 200);
      await label('Publish'); await label('Yes, an invoice or receipt'); await button('Continue');
      await at(/\/reviews\?done=publish/, 'the review is published');
      check('the file is gone after the decision', (await d.executeAsyncScript('fetch(arguments[0]).then(r => arguments[1](r.status))', file)) === 404);
      part = 'audit';
      await d.get(new URL(await d.getCurrentUrl()).origin + '/signin/role?next=/audit');
      await click('label:has(input[name=role][value=trust_lead])'); await button('Continue');
      await at(/:\d+\/audit$/, 'a trust lead opens the audit log'); await see('review.decided', 'the decision is in the log');
      await button('Check now'); await see('Chain intact', 'the hash chain is intact');
      part = 'clusters';
      await d.get(new URL(await d.getCurrentUrl()).origin + '/clusters'); await see('<h1 class="h1">Fraud signals: clusters</h1>', 'the clusters page opens'); await see('When accounts form a cluster', 'the clusters page says when accounts form one');
      // Every review here comes from this machine's one network, so a cluster forms once three accounts have written.
      const clusterLinks = await d.findElements(By.css('section[aria-label="Clusters"] tbody a'));
      if (clusterLinks.length) { await tap(clusterLinks[0]); await see('Reviews in this cluster', 'a cluster lists its reviews'); await see('Mark as normal', 'a trust lead may mark it normal'); }
      else { await see('No open clusters.', 'no cluster yet'); check('a trust lead may mark one normal (none to mark)', true); }
      await d.get(new URL(await d.getCurrentUrl()).origin + '/trust-rules'); await see('<h1 class="h1">Trust rules</h1>', 'the trust rules page opens');
      check('it lists all 18 rules', (await d.findElements(By.css('section[aria-label="Rules, in the order they run"] tbody tr'))).length === 18);
      part = 'team';
      await d.get(new URL(await d.getCurrentUrl()).origin + '/signin/role?next=/team');
      await click('label:has(input[name=role][value=admin])'); await button('Continue');
      await at(/:\d+\/team$/, 'an admin opens the team page'); await see('Who can do what', 'it shows who can do what');
      await type('#f-name', 'Rohan Gupta'); await type('#f-email', 'rohan@naiview.com'); await click('input[name=roles][value=moderator]');
      await button('Make a sign-in link'); await see('Sign-in link for Rohan Gupta', 'a one-time sign-in link is made');
      check('the link is for the desk', /\/onboarding\/[A-Za-z0-9_-]{43}$/.test(await (await d.findElement(By.css('#f-link'))).getAttribute('value')));
      await tap(await d.findElement(By.xpath('//tr[contains(.,"Rohan Gupta")]//a[starts-with(normalize-space(),"Manage")]'))); await at(/\/team\/[0-9a-f-]{36}$/, 'their page opens');
      await click('input[name=roles][value=moderator]'); await click('input[name=roles][value=support]'); await button('Save roles'); await see('Roles saved.', 'roles change');
      await click('input[name=confirm]'); await button('Remove access'); await at(/\/team\?done=removed$/, 'access is removed'); await see('1 person left the team: Rohan Gupta.', 'the list says who left');
      part = 'status posts';
      const deskOrigin = new URL(await d.getCurrentUrl()).origin;
      await d.get(deskOrigin + '/incidents'); await see('<h1 class="h1">Status page</h1>', 'an admin opens the status page posts');
      await d.get(deskOrigin + '/incidents/new'); await button('Post it'); await see('Choose at least one part of NaiView.', 'an empty problem lists its problems');
      const problem = `Emails are late (${name})`;
      await type('#f-title', problem); await click('input[name=parts][value=emails]'); await pick('impact', 'slow');
      await type('#f-body', 'Sign-in codes take up to 5 minutes to arrive. Everything else works.'); await button('Post it');
      await see('It’s on the public status page now.', 'the problem is posted');
      const incident = (await d.getCurrentUrl()).split('?')[0];
      await d.get(O + '/status'); await see(problem, 'the public page shows it at once');
      await d.get(incident); await pick('state', 'resolved'); await type('#f-body', 'Codes arrive in seconds again. The late ones went out.');
      await button('Post the update'); await see('Marked fixed.', 'it is marked fixed');
      await type('#f-review', 'Emails were late for a few minutes while our provider was slow. We now switch to the backup after 5 minutes.');
      await button('Publish the review'); await see('Review saved.', 'the written review is saved');
      part = 'people';
      await d.get(new URL(await d.getCurrentUrl()).origin + '/signin/role?next=/people');
      await click('label:has(input[name=role][value=trust_lead])'); await button('Continue'); await at(/:\d+\/people$/, 'a trust lead opens People');
      await type('#f-q', email); await button('Search'); await see('******@', 'the address is partly hidden');
      check('the results never show the full address', !(await d.findElements(By.xpath(`//td[contains(., ${xq(email)})]`))).length);
      await tap(await d.findElement(By.xpath('//a[starts-with(normalize-space(),"Open")]'))); await at(/\/people\/[0-9a-f-]{36}$/, 'their account opens');
      await type('#f-lock-reason', 'Testing the lock from the desk journey');
      const lockedFrom = mails().length; await button('Lock account'); await see('Account locked. Every session ended.', 'the account locks');
      check('the lock reaches them by email, with the way to appeal', (await mailTo(email, lockedFrom, /\/account\/appeal/)).kind === 'B13');
      // The desk and the site are different hosts, so the trust lead stays signed in while the member appeals.
      const personPage = await d.getCurrentUrl();
      part = 'appeal';
      await d.get(O + '/signin'); await signIn(email);
      await d.get(O + '/account'); await see('Your account is locked', 'the member sees why'); await sound('locked page');
      await link('Appeal'); await at(/\/account\/appeal$/, 'the appeal form opens'); await sound('appeal form');
      await type('#f-body', 'Testing the appeal: we pay for this product and I can send the invoice.');
      const appealedFrom = mails().length; await button('Send appeal'); await see('Appeal sent.', 'the appeal is sent');
      const apRef = /AP-[0-9A-Z]{8}/.exec(await (await d.findElement(By.css('main'))).getText())[0];
      check('a copy reaches them by email', (await mailTo(email, appealedFrom, new RegExp(apRef))).kind === 'B19');
      await d.get(new URL(personPage).origin + '/appeals'); await see(apRef, 'the desk lists the appeal');
      await see('Your lock: you can only unlock', 'the trust lead who locked it can’t keep the lock');
      await link(`Open ${apRef}`); await see('Only another trust lead can keep it locked', 'and their page says so');
      await d.get(personPage);
      const unlockedFrom = mails().length;
      await type('#f-unlock-reason', 'Done testing the lock, unlocking again'); await button('Unlock account'); await see('Account unlocked.', 'and unlocks');
      check('the unlock reaches them by email', (await mailTo(email, unlockedFrom, /unlocked your account/)).kind === 'B15');
      await d.get(new URL(personPage).origin + '/appeals'); check('the unlock answers the appeal', !(await src()).includes(apRef));
      // The member signs out of the site; the desk keeps its own session, and the next part reads its address.
      await signOut(); await d.get(personPage);
      part = 'new listings';
      await d.get(new URL(await d.getCurrentUrl()).origin + '/signin/role?next=/listings');
      await click('label:has(input[name=role][value=admin])'); await button('Continue'); await at(/:\d+\/listings$/, 'an admin opens Listings');
      await see('New listings waiting', 'new listings wait for a check'); await link(`Check ${NEW.name}`); await at(new RegExp(`/listings/${NEW.slug}$`), 'the new listing opens');
      await button(`Publish ${NEW.name}`); await see(`${NEW.name} is live.`, 'the desk publishes it');
      check('buyers can open it now', (await fetch(`${O}/products/${NEW.slug}/reviews`)).status === 200);
      part = 'grievances';
      await d.get(new URL(await d.getCurrentUrl()).origin + '/signin/role?next=/grievances');
      await click('label:has(input[name=role][value=trust_lead])'); await button('Continue'); await at(/:\d+\/grievances$/, 'a trust lead opens Grievances');
      await link(grievance); await at(new RegExp(`/grievances/${grievance}$`), 'the case opens'); await see('Asha Verma', 'it says who complained');
      await type('#f-decision', 'We removed the review. It gave your home address, which our guidelines don’t allow.');
      const decidedFrom = mails().length; await button('Send decision'); await see('Decision sent. They have it by email.', 'the decision is sent');
      check('the decision reaches them by email', (await mailTo(wronged, decidedFrom, /gac\.gov\.in/)).kind === 'B12');
      part = 'support desk';
      await d.get(new URL(await d.getCurrentUrl()).origin + '/support'); await see(supportRef, 'the support desk lists the case');
      await d.get(new URL(await d.getCurrentUrl()).origin + `/support/cases/${supportRef}`); await see('My review is still waiting', 'the case opens');
      check('the contact is partly hidden', !(await src()).includes(email));
      await type('#f-body', 'It’s live now. A moderator decided it this morning.'); await click('label:has(input[name=after][value=solved])');
      const answeredFrom = mails().length; await button('Send reply'); await see('Reply sent.', 'support replies');
      check('the answer reaches them by email', (await mailTo(email, answeredFrom, /It’s live now/)).kind === 'J05');
      await d.manage().deleteAllCookies();
      part = 'reviewer after';
      await d.get(O + '/signin'); await signIn(email);
      await d.get(O + sent); await see('Your review is live', 'the writer sees it live');
      await see('What buyers see', 'and sees it as buyers do');
      await d.get(O + '/products/saral-sales/reviews?sort=recent'); await see('Clear pipeline for a small sales team', 'buyers see it');
      part = 'support rated';
      await d.get(O + `/support/cases/${supportRef}`); await see('It’s live now.', 'the member reads the answer'); await see('Did this solve it?', 'and can reopen it');
      await click('#f-rating label:has(input[value="5"])'); await button('Send rating'); await see('Thank you. Your rating goes to the support lead.', 'the member rates it');
      part = 'badges';
      const badge = await mailTo(email, 0, /your first review is live/);
      check('C22 names the badge', badge.subject === 'You earned the First review badge', badge.subject);
      await d.get(O + '/account/reviews#badges'); await see('Next: Trusted reviewer', 'the home moves to the next badge');
      check('First review shows as earned', (await (await $('#badges')).getText()).includes('Earned'));
      part = 'profile';
      await d.get(O + '/account'); await button('Turn on my public profile'); await see('Your public profile is on.', 'the public profile turns on');
      // The browser keeps a public page for a minute; a reload asks again.
      await d.get(O + '/products/saral-sales/reviews?sort=recent'); await d.navigate().refresh();
      await tap(await d.findElement(By.xpath('//article[contains(@class,"review")][.//h3[normalize-space()="Clear pipeline for a small sales team"]]//a[contains(@class,"who-name")]')));
      await at(/\/reviewers\/[0-9a-z]{10}$/, 'the name on the review opens the profile'); await sound('profile page');
      await see('Clear pipeline for a small sales team', 'the profile lists the review');
      await see('How badges work', 'the profile shows the badge'); check('the badge is named on the profile', (await (await $('.chips')).getText()).includes('First review'));
      const profile = await d.getCurrentUrl();
      await link('Manage my profile'); await at(/\/account#profile$/, 'the owner can manage it');
      await button('Turn it off'); await see('Its link no longer works.', 'the profile turns off');
      check('the old link is gone', (await fetch(profile)).status === 404);
      part = 'edit';
      await d.get(O + '/account/reviews'); await link('Edit'); await at(/\/edit$/, 'My reviews opens the edit page'); await sound('edit page');
      await type('#f-likes', 'Clear pipeline for a small sales team. Since the last update the reports load at once, even with many deals.');
      await choose('#f-reason', 'changed'); await button('Send edit'); await at(/\/edit\?sent=in_review$/, 'the edit waits for a person');
      await see('Being checked', 'versions show it'); await d.get(O + '/products/saral-sales/reviews?sort=recent'); check('the live version stays up meanwhile', !(await src()).includes('reports load at once'));
      await signOut();
    }
    console.log(`${name} ${caps.getBrowserVersion()}: ${ok} passed, ${bad} failed`);
  } catch (e) {
    bad++;
    const said = await d.executeScript(`return (document.querySelector('main') || document.body).innerText.replace(/\\s+/g, ' ').slice(0, 300)`).catch(() => '');
    console.log(`${name}: stopped in ${part} after ${ok} passed, ${bad - 1} failed: ${String(e.message).split('\n')[0]} at ${await d.getCurrentUrl().catch(() => '?')}${said ? ` (page says: ${said})` : ''}`);
  } finally {
    await d.quit();
  }
  return bad;
}
