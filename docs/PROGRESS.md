# NaiView build progress

Read this first when resuming. Update it after every finished step.

## Goal (from the founder, 2026-12-20)

- Build the real NaiView product code, matching the design canvas screens and the blueprint exactly.
- Then loop: test as every kind of user (buyer, reviewer, seller, agency, admin), find bugs, fix, optimise, and repeat until everything works and looks like the designs.
- Never compromise security.
- Order the founder asked for (2026-12-20 23:00):
  1. Write the code first.
  2. Then loop: test, fix and clean up the codebase. "Humans and robots make mistakes before perfection."
  3. Then Playwright: drive a real browser A to Z through every flow discussed, for every user type.
- `sitemap.xml` and `robots.txt` are explicitly wanted.
- Keep the codebase clean: small modules, no dead code, no commented-out code, clear names.

Sources of truth:
- Blueprint doc (sections 1 to 91). Ask the founder for access.
- Design canvas, every screen and email. Ask the founder for access.

## Decisions

- One TypeScript codebase. Hono serves both the API and the public pages, as server-rendered JSX with no client framework. The blueprint said Astro; Hono JSX keeps one Worker, can be tested without a browser and ships almost no JavaScript. Record this in `docs/decisions/0001-hono-jsx.md` and update doc section 12.
- Business pages are server-rendered for now. The React dashboard comes when it needs rich interactivity.
- PostgreSQL through Drizzle: PGlite in-process for development and tests, postgres.js with Hyperdrive in production. One PostgreSQL schema per module.
- Strict CSP: no inline scripts or styles. Bar widths use `.w0`–`.w100` classes.
- URLs follow section 87:
  - `/products/{slug}/reviews`, with `/products/{slug}` answering 301 to it
  - `/products/{slug}/alternatives` and `/products/{slug}/pricing`
  - `/categories/{slug}`
  - `/compare/{a}-vs-{b}`, A to Z; the reverse order answers 301
  - `/go/lnk_XXXXX`
- Launch trust stage: a person checks every review, so screening never auto-publishes at launch (section 10).
- Nobody gets more than 2 invite emails in 30 days, so E04 (last reminder) is never sent (docs/decisions/0005, founder, 2026-12-22).
- Network checks send a review to a person, never reject it alone: shared addresses are common in India (docs/decisions/0006, 2026-12-22).

## Done

- [x] Project, dependencies, tsconfig, vitest, drizzle config, `.env.example`
- [x] Platform layer
  - [x] config: production refuses development keys
  - [x] crypto: HMAC Keyring, AES-GCM, UUIDv7, random codes
  - [x] text checks: contact details, capitals, free and throwaway email domains, domain matching, safe next path
  - [x] store: rate limits, outbox, hash-chained audit log
  - [x] HTTP: context, cookies, security headers, canonical paths, CSRF
- [x] Tables for every module, plus migration `migrations/0000_init.sql`
- [x] UI components (`src/views/ui.tsx`) and layout (`src/views/layout.tsx`)
- [x] `public/assets/app.css` (design tokens, phone layout at 760px and below), `app.js` (counters, suggestions, resend timer, compare bar), `favicon.svg`, Inter fonts
- [x] `src/views/render.tsx`, `src/views/errors.tsx` (404, 403 and csrf, 429, 500, each with a reference)
- [x] `src/platform/forms.ts` (FieldError, `str`, `bool`)
- [x] identity module: domain, repo, service, views, routes, index. Code sign-in, details, account, sessions, sign out. Exports `withViewer`, `requireViewer(as)` and `takeFlash`.
- [x] catalog: repo and index (`list_name` column added to categories, so the migration must be regenerated: delete `migrations/` and run `npx drizzle-kit generate --name init`)
- [x] reviews/domain.ts: options, section 48 validation, `writingSuggestions`, `starsDisagree`
- [x] trust module (rules-v0 scoring, device links, blocklist, risk_scores)
- [x] reviews module: repo, service (submit, then screen), views (B06 with Preview, sent page, My reviews, ReviewCard), routes, index
- [x] discovery: domain (score, index rules, title and description pickers), service (listing_stats refresh and rerank), views (home, categories, category, product, alternatives, compare, picker, search), routes and index.
- [x] vendors module: claim (work email at the listing's domain), business home and dashboard, `roleFor` and `provedDomain`
- [x] commerce module: `/go/` with all 5 cases (proved 302 with tags, unproved warning, paused 503, stopped 410, sponsored cpc), bot/prefetch/repeat filtering, Sec-GPC and cookie opt-out; seller links page C01 with every rule
- [x] discovery routes: every buyer page with titles (30-60), descriptions (70-155), canonical, index rules, JSON-LD (Organization, WebSite, BreadcrumbList, ItemList, SoftwareApplication/Service with rating only when indexable); sitemap index + 4 sitemaps (indexable pages only); robots.txt (Disallow all outside production); llms.txt; security.txt
- [x] pages module: how we check, guidelines, security, privacy and terms (draft for a lawyer), privacy choices (visit tags on or off)
- [x] `src/platform/events.ts` (outbox drain with claim, retry and dead letter), `src/app.tsx`, `src/server.ts`, `src/worker.ts`, `wrangler.jsonc`, `public/_headers`
- [x] `scripts/sample-data.ts` (shared by seed and tests), `scripts/seed.ts`, `scripts/check-boundaries.ts`
- [x] Tests: 73 passing (unit: ranking worked example, templates, link rules, claim rules, trust rules, crypto, audit chain, rate limits; routes: SEO and index rules, redirects, crawler files, headers, XSS escaping, /go/ cases, sign-in, pause, open redirect, CSRF, sign-out, review write flow, own-company block, claim, join request, IDOR 404, link rules)
- Bugs found and fixed by tests on 2026-12-21: review filters marked every product page noindex (pick() bug); device cookie over 400 days crashed the write-a-review form; compare pairs with a missing product redirected before answering 404; static files returned 500
- [x] Visual pass against the canvas (2026-12-21): home, category, product and write-a-review match `shots/ref` at 1440 and 390. Fixed: feature list spacing, sources card overflow, Apply button showing next to auto-submitting selects, hero widths, tile and row listing cards, stale CSS after edits (asset URLs now carry a content hash in development).
- [x] Write-a-review shows one step at a time with Continue and Back (`app.js` section 10). Without JavaScript all five steps show on one page and the form still works. A server error opens the step that holds the field.
- [x] Playwright end-to-end suite (`e2e/`, `npm run e2e`): 80 tests in real Chrome at 1440x900 and on a Pixel 7 screen, against a fresh seeded database on port 8788 (`.data/e2e`). Sign-in codes are read from `.data/e2e-mail.log`.
  - `buyer.spec.ts`: search, category sort and filters, compare bar, product page, alternatives, Visit website (tagged redirect, warning page), privacy choices on and off, 404
  - `reviewer.spec.ts`: sign in by emailed code, new-account details, five steps with Back, a server error that reopens step 3, preview, send, My reviews, sign out; a wrong code refused, then the right one accepted
  - `business.spec.ts`: claim with a work email, link refused with reasons, link added, refresh never adds it twice, new link works on `/go/`, stop answers 410, another company's pages answer 404; a personal email cannot claim
  - `security.spec.ts`: headers, no cookies on cached pages, session cookie flags, open redirects, script injection, CSRF, 64 KB body limit, `/go/` takes IDs only, robots outside production
  - `pages.spec.ts`: 23 pages on both screens; one h1, labelled fields, no sideways scrolling, alt text, title and description rules, JSON-LD parses, skip link first; every internal link answers below 400
  - Last run: 73 passed, 7 skipped (screen-independent checks run on desktop only).
- Bugs found by the browser run on 2026-12-21, all fixed:
  - Compare bar never appeared: the checkboxes join the form through `form="compare-form"`, which the script did not look for.
  - Searching "accounting" found no products: search now also matches the category name.
  - Adding a website link and refreshing could add it twice: adding and stopping now redirect (Post/Redirect/Get) with a message.
  - The links page always showed "naiview.com/go/…" instead of the real site address, and did not show the link ID.
  - `/trust/security` description was 157 characters (limit 155). `/signin`, `/search`, privacy choices and the `/go/` warning page had no description; several titles were under 30 characters.
  - The privacy choices message now says whether tags are on or off.

- [x] Loop round 1 (2026-12-21, after the browser suite):
  - ADR `docs/decisions/0001-hono-jsx.md`; blueprint doc now says Hono JSX in all five places it said Astro (rev 189).
  - `scripts/make-images.ts` draws `public/assets/logo-512.png` (Organization logo), `public/apple-touch-icon.png` and the share picture `public/assets/og-v1.png` from `public/favicon.svg` with Chrome. Every page has og:image (1200x630), og:locale `en_IN` and a large Twitter card. A new share picture gets a new file name, because `/assets/` is cached for a year.
  - `clientIp` trusts only `cf-connecting-ip` in production and checks its shape; `x-real-ip` counts only in development (3 unit tests).
  - `/products/{slug}/pricing` (section 87): plan cards, quick answers, prices next to up to 6 products in the same category, value-for-money rating, the business's own Pricing link (else Visit website), phone bar. Indexed only while prices were checked in the last 90 days, with an older-prices warning otherwise; 404 when no prices are published. JSON-LD has one Offer per priced plan and no rating (no stars for pricing pages). Listed in the products sitemap. The product page links to it.
  - Checks: 79 unit and route tests, 78 browser tests (8 skipped), Worker build 315 KiB gzip.
- [x] Compare 2 to 4 products (2026-12-21): `/compare/a-vs-b-vs-c[-vs-d]`, slugs A to Z, other orders answer 301. Only pairs are indexed (section 87: one page per pair); 3 or 4 wait with noindex, follow. Each column has "Remove {name}", which leads to the set without it. On phones the label column and group headings stay in view while the products scroll sideways.
  - Bug fixed: the compare bar allows 4 products, but `/compare` kept only the first 2 and dropped the rest silently. More than 4 now gets "Choose up to 4 products to compare." (422).
  - Checks: 81 unit and route tests, 78 browser tests (8 skipped).
- [x] Titles carry the year only from 1 February, India time (section 87: after January's data refresh). `titleYear()` in discovery/domain.ts, with separate title choices for January, because `pickTitle` takes the longest title that fits.
- [x] `/for-businesses` (screens S01 and J03): why list, how claiming works, what works today and what comes next, plans Free $0 / Starter $200 / Growth $600 / Scale $1,000 a month with "Opening soon" on paid plans, what money never buys. Public, cached and indexed; it is a separate address from `/business`, which stays private to each signed-in person, so a cache can never mix the two. Header and footer link to it.
  - Copy fixed so it promises only what is built: claim pages and sign-in no longer promise replies to reviews or saved lists (replies are next).
  - SEO bug fixed: the core sitemap listed `/business/claim`, which is noindex. It now lists only indexable pages, adding `/for-businesses`, `/trust/security`, `/privacy` and `/terms`.
  - Checks: 85 unit and route tests, 80 browser tests (8 skipped).

- [x] Business replies to reviews (section 11, screen S09, 2026-12-21):
  - `/business/listings/{slug}/reviews`: tabs "Needs reply (N)" and "All", 20 a page, newest first. Owners, admins and editors get a reply box under each live review; viewers see replies only. Another company's listing, or a buyer account, gets 404.
  - One public reply per review. Editing keeps every version (`reviews.vendor_reply_versions`) and the public page says "Edited". Each post or edit is in the audit log and the outbox (`reply.published`, `reply.updated`). 30 replies an hour per business.
  - Same policy check as reviews (`checkReply`): 20 to 2,000 characters, no phone numbers, emails or links, no threats (legal action, lawyer, police, FIR in capitals only, because "fir" is ordinary Hinglish), nothing offered for changing a review, no shouting. A refused reply comes back with the text kept, the reason under the box, and the page scrolled to that review.
  - Public: "Reply from {company} · N days later" under the review on the product page.
  - Reply rate in the product page's Company card: share of reviews answered within 2 days over the last 12 months. Only reviews that arrived after the claim count (new column `catalog.listings.claimed_at`, migration 0002, backfilled from the business's verification date), a review younger than 2 days waits its turn, and fewer than 3 counted reviews show nothing. Never used in ranking.
  - Dashboard card "Reviews and replies" with the count waiting. `/for-businesses` and sign-in now list replies under what works today.
  - Checks: 98 unit and route tests, 80 browser tests (8 skipped).

- [x] Reports on published reviews (section 49 K04, section 26, 2026-12-21):
  - Every review card has "Report this review" (rel nofollow). Members use `/reviews/{id}/report`; the business uses `/business/listings/{slug}/reviews/{id}/report` from its inbox, with its own reasons (not a customer, duplicate, extortion and so on). The writer can't report their own review; someone with an email at the business's domain is sent to the business account instead.
  - A reason and 20 to 500 characters. One report per person per review (unique index), 10 a day per person. Stored in `reviews.review_reports` (migration 0003) with a deadline: 24 hours for personal details, threats and extortion, else 5 working days (Monday to Friday, India time). Audit log and outbox event `review.reported`.
  - Security decision: a report never hides a review by itself, or anyone could hide an honest review by picking "personal details". Urgent reports get the 24-hour deadline and a person decides.
  - `robots.txt` now blocks all of `/reviews/` (report and sent pages).
  - Checks: 112 unit and route tests, 82 browser tests (8 skipped).
- [x] Engineering pass (2026-12-21), measured before changing anything:
  - Database round trips per page (counted on PGlite): business reviews inbox 10 → 6, business dashboard 6 → 5, product page 10 → 8. `listPublished` returns rows and total in one query (`count(*) over()`); `replyCounts` gives both inbox counts in one query; the product page takes its own stats from the category ranking it already loads. Other pages: 0 to 5 queries. Not done on purpose: joining catalog listings with discovery stats would save one more round trip but cross a module's tables.
  - Bug fixed: a `flagged` review is live on public pages, but reports and the reply rate only counted `published`, so its Report link would have answered 404 once the moderation desk flags anything. One rule now (`isLive`), with a regression test.
  - Review public ids are checked in one place (`isPublicId`); `findByPublicId` refuses anything else without a query. Duplicate report-page code removed.
  - Worker build: 326 KiB gzip.
  - Found: the project sat on the Mac's Desktop, which iCloud Drive syncs. iCloud had made 50 conflict copies ("file 2.ext"), including a second copy of the dev database folder. Removed (all generated); the project moved out of iCloud in the next pass.
  - Requirement for the moderation desk: public pages are cached at the edge for 5 minutes (`s-maxage=300`) and nothing purges them yet. Removing a review for personal data must purge its product, category and compare pages (section 26 says within a minute).

- [x] Codebase pass (2026-12-21, founder: "ekdum proper codebase"):
  - Moved to `~/Developer/naiview`, out of iCloud (it had started making conflict copies of `.data/e2e` again). Copied with rsync, diffed identical (108 files), reinstalled from the lockfile, every check rerun there. Now a git repository; README.md for developers, `.nvmrc`, CI workflow (`.github/workflows/ci.yml`, untested until the code is on GitHub).
  - Gap found: the cron only delivered events, so nothing was ever deleted. Sign-in codes (each with an encrypted email) stayed after use or expiry, against the blueprint's "deleted after use or expiry"; `deleteExpiredCodes` existed but nothing called it. Rate-limit counters, ended sessions, sign-in pauses and delivered events also grew for ever. Added hourly housekeeping (`runHousekeeping`, cron `7 * * * *`, also hourly on the Node server): codes 1 hour after use or expiry, ended pauses, sessions 30 days after they end, rate-limit windows that have closed, delivered events after 7 days (failed ones stay for a person). `hitLimit` now refuses windows over 1 day, so the cleanup can't cut a live window. A test keeps `wrangler.jsonc` and `CRONS` in step. 5 tests.
  - `npm run check` now also runs oxlint (0 warnings) and knip (unused files, exports and dependencies), and typechecks `e2e/` and `playwright.config.ts`, which were outside the typecheck before (they were clean).
  - Removed dead code: 6 unused functions (`findUserById`, `latestPublishedAcross`, `peekLimit`, `cachePrivate`, `looksLikeIndianMobile`, the old `deleteExpiredCodes`), 1 unused package (`@fontsource-variable/inter`; the fonts are already in `public/assets/fonts`). 33 symbols used only inside their own file are no longer exported, and module `index.ts` files export only what other modules use.
  - "Which listing states are public" was written in 3 places that disagreed (an unused constant even listed suspended and discontinued). One rule now: `isPublicListing` in catalog.
  - Icon names are typed (`IconName`), so a misspelt icon fails the typecheck instead of quietly showing a box; names from data go through `iconName()`.
  - `npm audit`: production 0; development had 4 moderate (an old esbuild inside drizzle-kit, only reachable through esbuild's dev server, which drizzle-kit never starts). Overridden to esbuild 0.25; drizzle-kit still reports "No schema changes". Now 0 everywhere, and CI fails on any moderate or worse.
  - Checks: 117 unit and route tests, 82 browser tests (8 skipped), Worker 326.6 KiB gzip.
- [x] Emails, first 46 of 191 (2026-12-21, blueprint section 91). Canvas page "Emails, A to Z": a design-system board and one board per group (A, B, C, D, F, G, K), each email at desktop width, phone width, and phone in dark mode, drawn from the same code that sends it (`npm run emails:designs`).
  - `src/views/email`: `layout.ts` renders a spec to table HTML with inline styles plus a plain-text twin; `templates.ts` holds every email with fictional sample values; `send.ts` sends one through the mailer. Nine senders by stream (security, account, trust, invites, business, billing, support, team, news).
  - Sent from real actions now: A01 and F01 (sign-in codes), A20 (signed out elsewhere), B01 (welcome, once), C01 (review received), C02 (review live), C12 (business replied, optional), D01 (report received), F02 (page claimed). The rest wait for the moderation desk.
  - Security: values a person typed are escaped, so a business name can't become a link; links can only be NaiView site paths; subjects lose control characters. C12's off switch is a signed one-click link (`/emails/stop/…`, RFC 8058 POST, GET only asks), with a real choice on `/account#emails`. The email logo is served from `/brand/` with a cross-origin resource policy; everything else stays same-origin.
  - Redesign the same day (founder: "proper content writing … no ai generated"): every email rewritten in plain words (what happened, what you can do, by when; no bold lead-ins, no "Note:" labels, no filler), C06 and C07 kept exactly as section 26. Layout changed from a grey frame and white card to one white 560 px column like a letter: hairlines, notices as a thin coloured rule, quotes behind a teal rule, a quiet text link for second choices. Found and fixed: star ratings stayed light-mode orange in a dark inbox.
  - Checks: 184 unit and route tests, 176 browser tests (8 skipped); each email is checked in Chrome on desktop and phone, light and dark, images off (no sideways scroll, column width, 40 px tap targets, dark colours really switch).
  - Copy pass (founder: "less and more meaningful in less words"): every email, footer reason and label cut to what the reader needs; nothing repeats the subject; the C12 inbox preview now shows the start of the reply itself. C06, C07 and the section 26 reason texts were reworded too, and the same wording is waiting in the blueprint as suggestions for the founder to accept. Boards are about 6% shorter.
- [x] Emails, all 191 designed and coded (2026-12-21, founder: "Jo rh rha please do start fast"). The other 145 of section 91, in the same letter layout and copy rules. Canvas page "Emails, A to Z" now has 14 boards: the design system and one per group, A to M (511 of the canvas’s 512 files).
  - `templates.ts` was one 1,240-line file and would have tripled, so each group has its own file in `src/views/email/groups/`; shared pieces live in `kit.ts`. The template id is written once: `define()` puts it on every spec it builds, so the two can’t disagree (the test that checked it now can’t fail).
  - New groups: E review invites (sent as “NaiView for {business}”, with a stop-invites link), H leads, demos and marketplace, I billing in US dollars (18% GST shown for an Indian GSTIN; the GST invoice also shows the rupee value), J support cases (case number at the top), L legal notices, M news.
  - All 145 are marked Later: each is sent once the feature behind it is built. Values a person might not own are masked (“me•••@brightdesk.example”).
  - Locations are shown as “India” only, never a city or state (founder, 2026-12-21). J02 and J12 had no heading; the browser test caught it.
  - Read through as plain text, all 145: fixed 14 wordings (a repeated “from”, a lowercased “NaiView”, an owner greeted by their own name, “₹84.2” for “₹84.20”).
  - Tests: every inventory id A01 to M03 must exist, and no security, trust, billing, support or staff email may carry an unsubscribe link (16 optional ones do). Checks: 329 unit and route tests (was 184), 384 email browser tests (192 emails × desktop and phone, light and dark, images off).
  - Grace after a failed payment: 7 days (founder, 2026-12-22). One pricing line in the blueprint still says 21 days and needs the same change.
- [x] Comment pass (2026-12-21): removed 5 doc comments left over from code that had moved or gone (two stacked on one function in each case), a reference to a file that doesn't exist (`canvas lib.py`), and module index headers that only repeated the file name; fixed a stale one (the second email button is a link now, not an outlined button). Every comment left says why, or a rule the code keeps.

- [x] Needs and promises (`docs/decisions/0002-needs-and-promises.md`, migration 0007), 2026-12-21
  - Buyers tick what a product must do and the category reorders on the same page; works without JavaScript too. New pages: `/categories/{category}/best-for/{need}`, in `sitemaps/best-for.xml` and `llms.txt` once 4 products can be ranked.
  - Reviewers answer one tap per need. The form steps are now: about you, what works, rate each part, in your words, check and send. Leaving a half-written review asks first.
  - Businesses promise up to 3 needs (`/business/listings/{slug}/promises`) and get a badge (`/badge/{listing}/{need}.svg`) with a line for adverts.
  - Our own review questions, part names and badge name replaced wording close to other review sites.
  - Speed, old and new code side by side on 4,017 products and 176,106 reviews: category 3.8 and 3.9 ms, 1,000-product category 7.8 and 7.8, 20,000-review product 16.2 and 16.0. Need pages 4 to 11 ms, matching 4 needs over 1,000 products 15 ms. 200 requests a second: 0 of 5,900 failed, 95% within 11 ms. Building number formatters once gave back the time the new parts cost.
  - Checks: 395 tests, 484 browser tests on desktop and phone.

- [x] Proof of use and the review desk (`docs/decisions/0003-proof-and-the-review-desk.md`, migration 0008), 2026-12-21
  - Reviewers can attach an invoice or a screenshot on the last step. The picker refuses wrong files at once and shrinks big photos, which also drops the place a phone hides in them.
  - Desk (screens A03 and A04): the queue, one review at a time, publish, ask for a change, or don't publish. The email is shown before it goes. Two people never get the same review.
  - Reviewers can change a review and send it again (`/account/reviews/{id}/fix`), and appeal once (`/appeals/new?d=D-…`). Emails C03, C05, C06, C07, C20 and C21 are sent for real now.
  - Bugs found by the new tests: the email preview answered 500; the review preview said "Not verified" to people whose email is confirmed. Also closed before it happened: PostgreSQL may run the subquery that picks the next review twice, which would have claimed two.
  - Speed on 4,017 products and 176,106 reviews: every public page within 0.4 ms of the code before. With 20,000 reviews waiting, a senior's queue took 292 ms; one index brought it to 0.5 ms.
  - The browser suite takes 1.1 minutes instead of 2: the emails share one window.
  - Checks: 418 tests, 486 browser tests on desktop and phone.
- [x] Audit round on the new code, 2026-12-22 (Playwright, Selenium, OWASP ZAP, k6, Lighthouse, Puppeteer):
  - Lighthouse with the site in production mode: 100 for speed, accessibility, best practice and SEO on 7 pages, phone and desktop. SEO was 63 to 66 before only because development blocks indexing.
  - Fixed: the logo on business and desk pages showed "NaiView for businesses" but was announced as "NaiView home", and the promise buttons showed "Promise this" but were announced as "Promise: {need}". Voice control finds a control by the words on screen, so the spoken name now starts with them. Every page in the browser suite now checks this.
  - ZAP, signed in as a reviewer and as a moderator, on the new pages: no real finding. It did submit the forms (it published two reviews and filed an appeal).
  - k6 up to 200 requests a second on 4,017 products: 0 of 5,899 failed, 95% within 11 ms. Firefox through Selenium: 167 of 167, attaching a file included. Puppeteer: works without JavaScript, no outside requests, slow 4G phone pages in about a second.
  - Proof files open in Chrome under the desk's security headers, PDFs in Chrome's own viewer.

- [x] Desk, second part (`docs/decisions/0004-reports-and-listing-standing.md`, migrations 0009 to 0011), 2026-12-22
  - Reports queue (`/reports`) with deadlines and filters: urgent, late, from businesses. A moderator keeps the review, hides it while checking, asks for one change, or removes it with a public note. Only a person hides a review, and urgent reports (personal details, threats) come first.
  - Removal requests from businesses: the reviewer has 7 days to add proof or a note (`/account/reviews/{id}/respond`); a senior moderator decides. Too many turned down pauses a business's requests.
  - Emails sent for real now: C04, C13 to C16, C19, D02, D03, G04, G06, G07, G19 (27 of 191 in all). G05 is said inside G04; C17 and C18 wait for the features that move reviews or add labels.
  - Edge cache: pages carry `Cache-Tag`; a review or listing that changes is purged by tag, so it is gone from the site within seconds instead of 15 minutes.
  - Listings (`/listings`): suspend with a reason the owners get by email (G19, case number, appeal by reply), mark no longer sold, or put live again. Both keep their page with a banner, take no new reviews, and leave lists, search, sitemaps, compare and badges. Every change is in the audit log and shown as history.
  - Needs (`/needs`): add, rename, reorder and delete, up to 8 a category. Renaming keeps the address; a need with answers or promises can't be deleted.
  - Copy now says what really happens: a reported review stays up while a person checks it, unless it shares personal details or threatens someone.
  - Bugs found by the new tests: case numbers were lowercase; a need with the same name but a different address could be added twice.
  - Speed on 4,017 products and 176,106 reviews: the new public rule (only published reviews count) no longer matched its partial index, so a product's review count took 15.6 ms instead of 3.3; migration 0011 fixes it. Old and new code side by side: two copies of the same code differ by up to 1.9 ms depending only on the port, so the test was run both ways and averaged. 9 of 10 pages are within 0.1 ms; the sitemap is 0.25 to 0.6 ms slower, inside that noise. Desk with 3,000 open reports: queue 6.6 ms, counts on every desk page 4.0, listing history 0.2.
  - Known: the Needs page counts answers by reading the category's reviews, 24 ms for a 26,000-review category (longer when those rows aren't in memory). Staff only. If a category reaches millions of reviews, add a GIN index on `need_answers`.
  - Checks: 450 tests, 490 browser tests (249 desktop, 241 phone), including a new A to Z run: a business asks for a removal, the reviewer answers with a PDF, a senior keeps the review and the file is gone; a reader reports personal details, a moderator hides then removes it; the trust lead suspends a listing, puts it back and edits needs.

- [x] Listing details a business edits (screen 20, needs canvas boards 20 to 22), 2026-12-22
  - `/business/listings/{slug}/details`: short description, up to 6 price plans, features, integrations, year founded, team size, languages, support hours and logo colour. Name, category and website stay with the Trust desk. Owners, admins and editors only; analysts and billing see the dashboard without the card; other companies get 404.
  - Works without JavaScript: Add a plan and Remove redraw the form, and Enter saves.
  - Saving dates the prices, so a pricing page that fell out of search comes back. Cached pages are purged at once; a browser that already had the page shows the change within 60 seconds, as the page says.
  - Two teammates editing at once: the later save is refused with their typing kept, never written over the first. Each save moves the version on by at least a millisecond, so two saves in the same millisecond are caught too (found by the tests).
  - Phone numbers, emails and links are refused, as in replies, so the website buttons stay the way buyers reach a business. Tool names like Monday.com still pass. All 17 sample listings save unchanged.
  - Our own facts (head office) stay as they are. The desk's listing history says what changed ("Details changed by Patang Labs: prices, features"), fetched apart from suspensions so many saves never push one out of view.
  - Speed: public pages run the same queries as before. The desk listing page adds one audit query on an existing index, run alongside the others (0.2 ms with 3,000 open reports for the same kind of query).
  - Checks: 463 tests, 490 browser tests (249 desktop, 241 phone). The business A to Z run now also edits details: a wrong price is refused with the field named, then a new plan, a feature and a colour are saved and seen by a fresh visitor.

- [x] Your data and privacy, and Confirm it’s you (blueprint 58 and 59, needs canvas boards 23 to 25, migration 0012), 2026-12-22
  - `/account/privacy`: what we keep, why and for how long; download your data; delete your account; your rights. Linked from the account page and the footer of every page.
  - Download: pick the parts, confirm with a code, and the ZIP is built in the background, sealed with its own key and emailed (B02). The link works for 7 days, only for its owner while signed in; then the file is deleted. Twice in 30 days; a third ask is told the date.
  - Left out of the download: risk scores, check reasons, trust weight, IP and device hashes, and team notes, because they would show how the checks work. A lawyer should confirm this.
  - Delete: type DELETE, choose to keep the reviews (the default) or delete them, then confirm with a code. Erased 30 days later; Keep my account, on the account page and the privacy page, cancels. One reminder 3 days before (B04). The only owner of a business is asked to hand it over first.
  - Erasure: kept reviews show “Former member” and lose their IP and device hashes; every other review, its replies, reports, appeals and proof files, the sign-in records and copies are deleted. Counts and cached pages update. The audit log keeps the bare account id so its chain stays whole; the email address is gone everywhere, and B06 is sent from an encrypted copy.
  - Confirm it’s you: a 6-digit email code tied to one action and one signed-in browser. It lasts 10 minutes, 5 wrong tries end it, a new one can be sent after 30 seconds, 5 an hour at most. Passkeys, an app, backup codes, and payout or email changes wait until those features exist. The bigger code digits also show on the sign-in code page.
  - Emails sent for real now: A23 (new, the confirm code) and B02 to B06, so 33 of 192.
  - Events: after a write, the outbox now runs up to 3 rounds, so an event a handler emits (a built copy, then its email) goes out at once instead of at the next 5-minute cron. Found by the browser test. It runs after the response.
  - Not built: the nominee (B07, B08) and consent records from section 59.
  - Speed, read from the code, not measured: public pages run the same queries; a signed-in request reads one more column of the same row. Housekeeping finds due deletions through a partial index.
  - Checks: 479 tests, 496 browser tests (252 desktop, 244 phone). New browser runs: download with a wrong code, then the right one, and open the ZIP; delete, see the warning on the account page, then keep the account.

- [x] Launch safety: speed budget, backups and the restore drill (`docs/BACKUPS.md`), 2026-12-22
  - `npm run lighthouse` runs the site in production mode and checks 8 pages on a phone and a desktop. Every page scores 100 for speed, accessibility, best practice and SEO. Search and sign-in must stay out of search engines, with every other SEO check passing. No page may go over 210 KB, or 18 KB of script (198 KB and 15.5 KB today). A page that misses is tried once more before it fails. It is its own job in CI and takes under 2 minutes. Tried the other way too: a 10 KB script budget fails both pages.
  - Nightly backup (`.github/workflows/backup.yml`): a whole-database dump, encrypted to a public key before it leaves the runner, kept 30 days in R2 under a bucket lock. The job can write backups but not read them. It needs the secrets and buckets that `docs/BACKUPS.md` lists.
  - `npm run drill:restore` restores today's dump, or a real backup with `--from`, into a new database. It checks the rows in every table, the audit chain, that the keys open the copy, and that the site serves a page from it. On the test database with 176,106 reviews: an 11.1 MB dump in 1.3 s, a 4.9 s restore, 208,788 rows matching. It caught a changed audit row and a wrong key, both tried on purpose.
  - Restores and privacy: a delete request and Keep my account each write a "privacy ledger" line, account id only, to the log, which lives outside the database. `scripts/privacy-replay.ts` puts them back after a restore: a dry run first, then `--apply`. Erasures redo themselves within the hour, because their date has passed.
  - `npm run db:migrate` for deploys and restores. The seed script also takes a local PostgreSQL and refuses any other machine.
  - `npm run deploy` stamps asset links with a hash of the files. The Worker had a fixed "v1", so after a second deploy browsers would have kept the old stylesheet for a year.
  - The privacy notice now says backups are kept 30 days.
  - Checks: 480 tests, 496 browser tests (252 desktop, 244 phone).
- [x] Sign-in asks "are you a person" only under pressure (Cloudflare Turnstile, section 15), 2026-12-22
  - Asked when one network makes more than 5 tries in an hour, or the whole site gets more than 300 in 10 minutes. Everyone else never sees it, and sign-in keeps working without JavaScript.
  - The email is checked first, so a typo isn't met with a puzzle. No code is sent until the check passes. Our server asks Cloudflare about every token and refuses one made on another site, or any answer it can't get within 5 seconds.
  - Cloudflare's script and frame are allowed only on the page that shows the check; every other page keeps the same strict rules.
  - Production refuses to start without the keys, or with Cloudflare’s test keys, which always pass. Without keys elsewhere the check is off. Two counters a try, only while the keys are set.
  - Tried in real Chrome with Cloudflare's test keys, on a desktop and a phone: asked on the 6th try, the widget passed, the code page opened, no blocked scripts.
  - The privacy notice says Cloudflare sees the IP address and browser details when the check is shown. Boards 26 and 27 on the canvas.
  - Checks: 490 tests (10 new), 496 browser tests (252 desktop, 244 phone).
- [x] Review invites: one-time links a business sends through NaiView (section 17), 2026-12-22
  - A business invites one customer, or checks a CSV file first and then sends. The check shows rows to fix, who is skipped and why, and the email they'll get. Sending needs four confirmations: they bought it, everyone in the file is invited, they agreed to emails, no reward.
  - Free plan: 50 invites a calendar month, India time. Over the limit, a random sample of the right size goes, so nobody picks happy customers.
  - Nobody gets more than 2 invite emails in 30 days, from every business together: the invite, then a resend or one reminder after 4 days (sent 10 am to 7 pm India time). One open invite per person and product.
  - The link carries a 20-character random code; only its hash is kept. Opening it changes nothing, so mail scanners don't count as opens. It never signs anyone in: Start sends a sign-in code to the invited address.
  - A review counts as invited only if the person who writes it is the one invited. It shows “Invited by the business” and gains no extra proof level. Anyone else who uses the link, or pastes its id, writes an ordinary review.
  - Wrong codes are counted per network: after 10 in 15 minutes every link check from it pauses, right codes too. Invite and stop pages tell no other site their address.
  - Every email has “Stop review invites”, one click from mail apps too. It stops invites from every business and keeps only a hash of the email.
  - The business sees Sent, Opened, Used, Ended or Cancelled, never the stars, and masked emails. Names and emails are encrypted and deleted 30 days after the invite ends; file checks are deleted after an hour.
  - Emails E01, E03, E05 and E06 now send. The privacy notice and the data page say what an invite keeps and for how long. Boards 28 to 33 on the canvas.
  - Stopping from an email link sends E06. Its button opens /account/invites, where only someone signed in with that address can turn invites off or back on.
  - A data copy's account part now holds review-invites.json. Deleting an account closes its open invites and deletes their names and emails at once; a stop stays, as a hash.
  - Checks: 529 tests (39 new), 500 browser tests (254 desktop, 246 phone). Lighthouse still 100 on all 16 runs; the style sheet grew 147 bytes gzipped; Worker 611 KiB gzip (593 before).
- [x] Real email through Amazon SES (section 12), 2026-12-22
  - `src/platform/mail.ts` signs each request itself (Signature Version 4, checked against AWS's own test case) and sends raw MIME, so the one-click stop headers are ours. No AWS SDK: the Worker grew 2 KiB.
  - Names and subjects in any language are encoded; anything that could add a header is refused. A refusal throws with only the status and SES's error name, never the address, and the outbox tries again.
  - Production won't start without SES_REGION, SES_ACCESS_KEY_ID and SES_SECRET_ACCESS_KEY. Bounces and complaints use SES's account-level suppression list. Setup steps for the founder: `docs/EMAIL.md`.
  - Checks: 537 tests (8 new), 500 browser tests. Lighthouse 100 on all 16 runs, sizes unchanged; Worker 613 KiB gzip.
- [x] Network checks on reviews (section 10), 2026-12-22
  - Five new signals, each enough for a person to look, none enough to reject alone: the listing's own team used the network in the last 30 days (R342), a rival team in the same category did and the rating is 3 or less (R344), 5 or more other accounts reviewed from it today (R322), a hosting network (R330), Tor (R332).
  - Team networks are noted when a team member opens business pages, at most once an hour, as keyed hashes of the /24 or /48. Housekeeping deletes them 30 days after last use. The privacy notice says so.
  - The network kind comes from Cloudflare's request data (AS number, and T1 for Tor). Outside production, tests set it with x-test-asn and x-test-country.
  - Checks: 544 tests (7 new), 500 browser tests (254 desktop, 246 phone). Lighthouse 100 on all 16 runs, sizes unchanged; Worker 615 KiB gzip.
- [x] Helpful votes (section 49, boards 34 and 35), 2026-12-22
  - Every review has “Was this review helpful?” with Yes and No and their counts. They are links to a vote page, so the product page stays cached and voting works without JavaScript. Signed in, `votes.js` saves the vote in place; app.js loads it only for someone signed in, so buyers who aren’t pay nothing.
  - One vote per person per review, changed or taken back any time. The writer can’t vote on their own review; someone with the business’s email domain is told their votes don’t count.
  - A vote is kept but not counted when 3 counted votes on that review already came from its network that day, when another account on its device already voted, or when it comes from the business team’s network. Counts move by difference inside a row lock, so two votes at once can’t both slip through. 60 votes an hour per person.
  - Votes order “Most helpful” only, never the stars. Counts on the product page catch up within 5 minutes. My reviews and the business’s review list show “24 people found it helpful, 3 didn’t”.
  - A vote’s network and device hashes go 30 days after it last changed. The data copy’s reports part now holds helpful-votes.json (without whether each counted); erasing an account deletes its votes and moves the counts back. Privacy notice and the data page say so.
  - Checks: 556 tests (12 new), 504 browser tests (256 desktop, 248 phone). Lighthouse 100 on all 16 runs; script 15.8 KB (15.5 before), largest page 205.5 KB (198.8); Worker 618 KiB gzip.
- [x] Design match, A to Z, and every persona in a second engine, 2026-12-22
  - Every screen the browser tests check was photographed (`E2E_SHOTS=<folder> npm run e2e`) and held next to its board on the needs canvas. Five gaps were closed: the home page’s “Sell software? Make a promise.” band, the need page’s “All 5, in order” list with “Read reviews” on each row and “See Patang CRM” on the winner, a “Next to Saral Sales” table on the product page, and the writer’s live review shown as buyers see it. Category cards say “Read reviews”, as drawn.
  - The need page no longer looks up a website link, one database read fewer.
  - `npm run test:selenium` runs every persona in Firefox and Chrome through Selenium on its own server: buyer, reviewer with proof, voter, reporter, privacy download, invites off and on, business owner (invite, details, reply), claim and promise, the invited customer, and in Chrome the staff desk with passkeys publishing the review.
  - Checks: 556 tests, 504 browser tests (256 desktop, 248 phone), Selenium 212 checks in Firefox and 226 in Chrome. Lighthouse 100 on all 16 runs; largest page 206.5 KB; Worker 618 KiB gzip.
- [x] New-browser sign-in alert (A02) and “Secure my account” (A03), 2026-12-22
  - A sign-in from a browser that hasn’t signed in to that account before sends A02: when, device, country (from Cloudflare) and two buttons. The sign-in that makes the account sends nothing. The browser keeps a 12-character keyed code per account in the `nv_known` cookie, at most 5 accounts, for a year; it holds no name or email.
  - “Secure my account” opens `/account/secure/{token}`: a link signed for 7 days that only asks. Its button (with the CSRF check) signs out every session of the account and sends A03. Mail scanners that open links change nothing. “Yes, this was me” opens a thank-you page.
  - A03 no longer lists password, passkey, Google or LinkedIn sign-in: members sign in with email codes only, so it asks them to check their email password and their recent reviews.
  - The privacy notice and the security page say all of this.
  - Selenium found that its robot signs in more than 10 times a minute from one connection, which the code-try limit rightly stops. The robot now waits for the next minute; the limit is unchanged.
  - Checks: 561 tests, 506 browser tests (257 desktop, 249 phone), Selenium 225 checks in Firefox and 239 in Chrome. Lighthouse 100 on all 16 runs, pages unchanged; Worker 619.5 KiB gzip.
- [x] Editing a published review (section 53, K09), 2026-12-22
  - “Edit” in My reviews and on the sent page opens `/account/reviews/{id}/edit`: the live review, a form for the stars and both texts, why, the versions and the rules. The form uses the same star control and text rules as writing a review.
  - An edit is a new row in `reviews.review_edits`; the live review changes only when the edit passes. It goes through the same trust checks as a new review (the signal code now lives in `reviews/signals.ts` for both). At launch every edit reaches a person, as every review does.
  - Up to 3 edits in 30 days, counting replaced ones; the fourth is refused with the date editing opens again. A new edit replaces one still being checked.
  - “The business asked me”: the writer must say whether anything was offered. Yes stops the edit, points to trust@naiview.com and is written to the audit log; it is never published. A published edit the business asked for shows “Updated after {company} asked”.
  - Stars raised within 30 days of a business reply always go to a moderator, in every trust stage.
  - The desk shows an edit as “An edit to a live review”: live words next to the new ones, the check results, Publish the edit or Keep the live version. The review’s own decision form refuses an edit.
  - Buyers see “Edited” and the date; counts, ratings and cached pages update (`review.edited`). C08 “Your edit is live” is sent by a real action now.
  - Earlier versions are in the writer’s data download and are erased with the account, even when the review stays up. The privacy notice says so.
  - A waiting edit closes when the review stops being live (hidden or removed after a report, or appealed), so it can never go live on a review that came down.
  - Not built yet: the 12-month “write an update” request, the live “What changes” preview, and an email when an edit is turned down (none is designed; the versions box says “Not published”).
  - Also fixed: a ciphertext test that failed about once in 256 runs because it changed only bits base64 ignores.
  - Checks: 572 tests, 508 browser tests (258 desktop, 250 phone), Selenium 225 checks in Firefox and 247 in Chrome. Lighthouse 100 on all 16 runs; script 16.2 KB (was 15.8), pages 0.4 to 0.7 KB larger; Worker 625.6 KiB gzip.
- [x] Review insights for businesses (section 54, K10), 2026-12-22
  - `/business/listings/{slug}/insights`, linked from the dashboard’s reviews card and the reviews page. 30 days, 90 days or 12 months, each compared with the period before.
  - Tiles: average stars, published reviews, the share who chose 9 or 10, and links that became published reviews.
  - The link funnel reads the one-time link records with the same rules as Invite customers (K01): Sent, Opened, Sent a review, Published. It names the step where most people stop, with one thing to try.
  - Stars for each part (“Didn’t use it” isn’t counted), reviews by source with the 90-day incentive checks (more than half incentivized, or incentivized reviews 0.5 stars above the rest), and averages by company size.
  - “Does it do the job”: for each need of the category, the share of reviewers who say it works, with promised needs marked. It takes the place of the design’s feature thumbs, using the answers reviewers already give.
  - Published reviews only. Any group under 5 reviews or answers shows no number, on screen or in the CSV.
  - The CSV has totals only: stars, parts, sources, sizes, months and link counts. Its link is signed for the listing, the person and the period, works for 24 hours, and isn’t cached. A cell can’t run as a formula in a spreadsheet.
  - It is its own module, `insights`, which reads reviews and invites through their public functions.
  - Different from the design, on purpose:
    - The funnel has 4 steps, not 5. A link records only when the customer presses Start my review (“Opened” on K01), because mail scanners open every link on their own.
    - No “Growth plan” chip, because paid plans aren’t built yet.
    - The needs card instead of feature thumbs: the review form asks about needs, not features.
    - No “Edit the message and reminders” button (K07 isn’t built).
  - Checks: 585 tests, 510 browser tests (259 desktop, 251 phone), Selenium 235 checks in Firefox and 257 in Chrome. Lighthouse 100 on all 16 runs; script 16.2 KB, pages 1.3 KB larger (the stylesheet); Worker 631.4 KiB gzip.
- [x] Shortlist (B15), 2026-12-22
  - “Save to shortlist” on every product page and on each product of a compare page opens `/account/shortlist?add={slug}`. The public pages stay cached and the same for everyone: saving happens only from the member’s own page, with its CSRF check, so opening a link changes nothing.
  - Up to 10 products, in the order saved, each with stars, review count, starting price and a private note of up to 200 characters. Remove has Undo; Delete the list removes everything.
  - Compare these opens the compare page with the products ticked (the first 4 are ticked; compare takes 4 at a time).
  - Private: no business sees it. It’s in the data download (`shortlist.json`) and erased with the account. The privacy notice says so.
  - Its own module, `shortlists` (`shortlists.items`, migration 0017). 120 changes an hour per member at most.
  - Not built yet: a name for the list, sharing with a team, price and rating alerts, and Download as PDF. Each needs emails or permissions that aren’t designed in code yet.
  - Checks: 592 tests, 512 browser tests (260 desktop, 252 phone), Selenium 245 checks in Firefox and 267 in Chrome. Lighthouse 100 on all 16 runs; product page 209.2 KB, compare 146.5 KB (0.4 to 0.7 KB more, the stylesheet and the Save links), script 16.2 KB; Worker 634.7 KiB gzip.
- [x] Is this really NaiView? (Y06), 2026-12-22
  - `/trust/is-this-naiview`, linked from the footer and in the sitemap. Anyone can paste an email, link or phone number. Our sending addresses say what each sends; other `@naiview.com` addresses are checked against the active staff list; lookalike domains (our name inside, close spelling, `xn--` letters) and other sites are called out; a phone number is never us (NaiView has no phone line); a plain `http://` link to us gets a “type it yourself” warning.
  - A real team address is confirmed without the person's name or role, so nobody can map the team from guessed addresses.
  - “What did they ask for?” ticks show a scam warning as soon as one is ticked (CSS only) and go with the report.
  - Reports: 20 to 1,000 characters, optional email stored encrypted, numbered SC-1001 upward. The thank-you number is signed, so a made-up link shows nothing. 30 checks and 5 reports an hour per connection. The page is `private, no-store` (it has a CSRF token); the plain page is indexed, checked results aren't.
  - Desk: Scam reports for support, trust leads and admins, with an open count in the menu; Mark done is logged. Support now starts there instead of an empty page. Reports are deleted after a year, and the privacy notice says so.
  - Its own module, `safety` (`safety.scam_reports`, migration 0018).
  - Different from the design on purpose: no phone number (we have none) and nothing about invoices (billing isn't built).
  - No J09 “report received” email: the address isn't confirmed, so sending to it would let anyone make NaiView email strangers. The page shows the report number instead, and support writes back by hand.
  - Checks: 613 tests, 514 browser tests (261 desktop, 253 phone), Selenium 254 checks in Firefox and 276 in Chrome. Lighthouse 100 on all 16 runs; pages 135.1 to 209.5 KB (0.3 KB more, the footer link and stylesheet), script 16.2 KB; Worker 640.9 KiB gzip.
- [x] Visits from NaiView (C02, with C04's report), 2026-12-23
  - `/business/listings/{slug}/visits`, from the dashboard and the Website links page; every team role can see it. Last 30 days: visits sent, counted after checks, top page, share on phones; counted visits for the last 14 days as bars (CSS only; “Show as a table” for the numbers); where they came from by page, country or device; what wasn't counted (bots, previews and prefetches, repeat clicks).
  - Days follow the reader's own time zone, because NaiView is used worldwide. Signed-in browsers keep their zone in an `nv_tz` cookie (set by app.js). Without it, the visitor's country picks the zone when it has only one; otherwise UTC. A picker changes it, and the CSV follows. Counts are grouped by quarter hour, so half-hour and 45-minute zones and summer time come out right.
  - CSV of the same counts, with no IP addresses, emails or names. Cells can't run as formulas (`toCsv` in platform/text, now shared with review insights).
  - Not built yet: trials and demos reported back by the business (needs the conversions API), leads, and “your own office” filtering.
  - Its chart styles and the time zone script are in `business.css` and `business.js`, which only business pages load, so public pages stay the same size.
  - Checks: 624 tests, 516 browser tests (262 desktop, 254 phone), Selenium 262 checks in Firefox and 284 in Chrome. Lighthouse 100 on all 16 runs, pages unchanged (135.1 to 209.5 KB, script 16.2 KB); Worker 646.2 KiB gzip.
- [x] Print kit (L03), 2026-12-23
  - `/business/listings/{slug}/print`, from the dashboard and the invites page. A packaging insert (9 × 5 cm, 10 to an A4 sheet), a counter standee (A5) and an invoice footer line, in English or Hindi, each with a QR code. Print pages show only the sheet on paper; the QR code also downloads as SVG.
  - The QR code opens `naiview.com/w/{slug}`, a short link for anyone, any number of times. It sends people to the review form; once a listing stops taking reviews, to its page.
  - Wording check: no asking for a rating, a positive review or only happy customers, and no rewards. Works without scripts.
  - QR codes come from our own encoder (`platform/qr.ts`, versions 1 to 10, level M). Tests read every version and mask back with jsQR, which is a test-only dependency. They also scan the code on the page itself.
  - Styles are in `business.css`, so public pages don't change.
  - Not built yet: named links with their own counts (L01, L02) and incentive campaigns (I01 to I05).
  - Checks: 637 tests, 518 browser tests (263 desktop, 255 phone), Selenium 272 checks in Firefox and 294 in Chrome. Lighthouse 100 on all 16 runs, pages unchanged (135.1 to 209.5 KB, script 16.2 KB); Worker 652.1 KiB gzip.
- [x] Worldwide time: nothing is fixed to India time any more.
  - Signed-in pages and the desk show dates and times in the reader's zone: the browser's (`nv_tz`, set on business pages), else their country's, else UTC. Shared pages that the edge caches, and emails sent in the background, use UTC.
  - Invite links keep the sender's zone. Reminders go from 10 am to 7 pm there, and invite emails write dates in it. The monthly invite count runs on UTC months, so a whole team sees the same number.
  - New-device emails write the date in the sign-in country's zone. Desk deadlines count working days where the team works (`TEAM_ZONE`). "Decided today" on the desk starts at the staff member's own midnight.
  - Fixed: in production the server read `__Host-nv_tz`, but the script sets `nv_tz`, so the browser's zone was never read.
  - Code: `platform/zone.ts` (`currentZone`, `inZone`), with `readerZone` and `withReaderZone` in `platform/http/context.ts`.
  - Checks: 644 tests, 518 browser tests (263 desktop, 255 phone), Selenium 272 checks in Firefox and 294 in Chrome. Lighthouse 100 on all 16 runs, pages unchanged (135.1 to 209.5 KB, script 16.2 KB); Worker 652.9 KiB gzip.
- [x] Help center (H01), partly: `/help`, linked from the footer and the sitemap.
  - 16 articles, 8 for reviewers and 8 for businesses, each about something that is built: numbered steps, the updated date, reading time and a button to the screen. `test/unit/help.test.ts` checks every number in them against the rule in the code, and that every button opens a real page.
  - Search needs 2 letters and ranks title matches first. No match points to support@naiview.com.
  - “Was this helpful?”: Yes counts in one click. No asks what went wrong (required) and an optional comment of up to 300 characters, refused if it holds a password, a code, a card number or contact details. 20 answers an hour per network. No account or address is kept; comments go after 90 days, the counts stay.
  - Desk: Help › Help feedback for support, trust leads and admins. Every “No”, unread first, with yes and no per article.
  - Pages carry the feedback form with its CSRF token, so like the scam check they aren't cached. No new CSS.
  - Not yet: the status line (no status page), Hindi, developer articles (no API) and contact by plan (no tickets or billing).
  - Checks: 663 tests, 520 browser tests (264 desktop, 256 phone), Selenium 286 checks in Firefox and 308 in Chrome. Lighthouse 100 on all 16 runs; pages 135.1 to 209.6 KB (0.1 KB more, the footer link), script 16.2 KB; Worker 659.7 KiB gzip.
- [x] Audit log (A08): `/audit` on the desk, for trust leads and admins (Control › Audit log).
  - Every staff, member and system action, newest first, 100 a page. Staff show by name; members only by the start of their id, never a name or email. Times are in the reader's zone.
  - Filters: person (one staff member, all staff, members or system), kind of action, and period. The CSV holds up to 10,000 entries of the same filter, and downloading it is itself logged.
  - The chain is checked once a day in housekeeping, and on Check now (6 an hour). The check reads 5,000 entries at a time, and also confirms that the newest entry of the last good check is still there, so cutting entries off the end shows as a break. Results are kept in `platform.audit_checks`.
  - Not built: a copy of the latest hash kept outside NaiView. Someone who can change both the log and its checks could still hide a cut; that copy needs the Cloudflare account.
  - Checks: 673 tests, 522 browser tests (265 desktop, 257 phone), Selenium 286 checks in Firefox and 311 in Chrome. Lighthouse 100 on all 16 runs, pages unchanged (135.1 to 209.6 KB, script 16.2 KB); Worker 663.2 KiB gzip.
- [x] Team (A05, O05): `/team` on the desk, for platform admins (Control › Team).
  - Everyone on the team with roles, passkeys, last sign-in and state; people who left are listed by name.
  - Add person: name, an address at the company domain and roles. It makes a one-time sign-in link, shown once and stored only as a keyed hash, that works for 5 days and only for that company account. Adding someone who left brings them back with a new link.
  - Per person: change roles, Reset passkeys (or Make a new link while invited), Remove access. Removing ends every session at once, deletes passkeys and closes open links. Reviews they held go back to the queue within 30 minutes; the audit log keeps what they did.
  - Nobody changes their own roles or removes themselves, so an admin can't give themselves a review role and there is always an admin left. 30 changes an hour per admin. Every change is in the audit log.
  - “Who can do what” is built from the role lists the desk enforces (`desk/shell.ts`), so it can't drift.
  - Not built: the design's other roles (appeals officer, account manager, grievance officer, auditor), 90-day access reviews and break-glass access.
  - Checks: 694 tests, 526 browser tests (267 desktop, 259 phone), Selenium 286 checks in Firefox and 325 in Chrome. Lighthouse 100 on all 16 runs, pages unchanged (135.1 to 209.6 KB, script 16.2 KB); Worker 672.4 KiB gzip. One round of checks covers Team and People.
- [x] People and accounts (Z02, Z03), partly: `/people` on the desk, for support and trust leads (Safety › People).
  - Search by part of a name or by the whole address; addresses are stored encrypted, so part of one can't be searched. The search is posted, so a typed address never lands in the page address, history or request logs. Addresses always show partly hidden. 120 searches an hour per person; each search is logged with how it searched and how many it found, never what was typed.
  - A person's page: joined, email domain, company, live reviews, signed-in devices, last seen, a waiting deletion. Opening it is logged.
  - Sign out everywhere (support and trust leads) and Lock or Unlock (trust leads only). Each needs a reason of 10 to 240 characters and is logged.
  - A locked member can still sign in, but sees only “Your account is locked” with the reason, and the data page, where they download or delete their data. Locking ends every session. Live reviews stay up; the desk removes one through the queue if it breaks the rules.
  - The privacy notice says what staff see.
  - Not built: the second approver the design asks for before locking a business owner, reset links (there are no passwords), and viewing an account as the person sees it.
  - Checks: 694 tests, 526 browser tests (267 desktop, 259 phone), Selenium 286 checks in Firefox and 325 in Chrome. Lighthouse 100 on all 16 runs, pages unchanged (135.1 to 209.6 KB, script 16.2 KB); Worker 672.4 KiB gzip. One round of checks covers Team and People.
- [x] Public reviewer profile (B07, K05 in part): `/reviewers/{code}`, off until the member turns it on (Account › Public profile).
  - Shows the name in the account's display style, when they joined, “Email confirmed”, proof of use, and the live reviews written under that name, with helpful votes and a link to each product. Email, company and proof files are never on it.
  - A review posted anonymously or under another name is never listed and never linked. On product pages, the name on a review links to the profile only when it is the very name the profile shows.
  - Each time it goes on it gets a new 10-character code, so a link shared before it was turned off never works again. Off, locked or banned: the page answers 404.
  - Search engines are asked not to list it, and it is never cached, so turning it off takes it down at once. Turning it on or off clears the cached product pages with that person's reviews.
  - The owner sees “Manage my profile” on it. Turning it on or off is logged, is in the data download, and the privacy notice says what it shows.
  - Not built: badges and levels, work email or LinkedIn checks, and the role line from the design. The design's city is left out: NaiView shows the country only.
  - Checks: 703 tests, 528 browser tests (268 desktop, 260 phone), Selenium 286 checks in Firefox and 335 in Chrome. Lighthouse 100 on all 16 runs, pages unchanged (135.1 to 209.6 KB, script 16.2 KB); Worker 674.9 KiB gzip.
- [x] List a new product (VendorOnboarding in part, Z08 New listings waiting): `/business/new`, and claim search offers it when nothing matches.
  - Name, company, website, category, kind and one line. The website must be on the domain of the person's work email, as for a claim; free and throwaway email domains can't list.
  - The product waits as a draft: no public page, no search, no reviews, no invites or website buttons, and the business dashboard says “Being checked”. A business already on NaiView adds products through its team, so a stranger at the same domain can't. A name already listed points to its claim. 3 waiting per person, 10 tries an hour.
  - The desk (trust leads and admins) sees “New listings waiting” on Listings, checks the website, who asked (name, address partly hidden) and other products at the same site, then publishes or turns it down with a reason.
  - Publishing makes it the business's claimed page and sends F02. Turning down sends F22 with the reason, shows it on the business home, and deletes the draft 30 days later in housekeeping.
  - F22 (“We didn’t add {product}”) is a new email, not yet drawn on the emails canvas. Emails are now 192 plus A23 and Hindi A01.
  - Not built: reading the website to draft the listing (the design's AI step), DNS or file checks for people without a work email, logo upload, and adding categories from the desk.
  - Checks: 717 tests, 532 browser tests (270 desktop, 262 phone), Selenium 297 checks in Firefox and 351 in Chrome. Lighthouse 100 on all 16 runs, pages unchanged (135.1 to 209.6 KB, script 16.2 KB); Worker 680.3 KiB gzip.
- [x] Grievance Officer (Y07 in part): `/trust/grievance` for anyone, and Legal and policy › Grievances on the desk (decision 0007).
  - What it is about, a link, what happened, name and email. The case number shows on the page and comes by email at once (B11); the decision is due in 15 days.
  - Trust leads decide on the desk: open cases by deadline, “Late by” after 15 days, the person's address partly hidden, and a link that opens only when it is a NaiView page. The decision goes word for word by email (B12) with how to appeal to the Grievance Appellate Committee. Filing and deciding are logged.
  - The officer's name comes from `GRIEVANCE_OFFICER`, required in production. The footer, privacy notice, terms and sitemap link to the page.
  - Name and email are encrypted; a case is deleted a year after its decision. 3 an hour per network, 3 a day to one address; Turnstile only when far more than usual are sent (the check now lives in `views/ui.tsx` for both forms).
  - B11 and B12 are now Now.
  - Not built: the rest of Y07 (court orders, government notices, police requests, the second approver from Legal, hiding in India only, the transparency count).
  - Checks: 730 tests, 534 browser tests (271 desktop, 263 phone), Selenium 305 checks in Firefox and 364 in Chrome. Lighthouse 100 on all 16 runs, pages unchanged (135.1 to 209.6 KB, script 16.2 KB); Worker 685.2 KiB gzip.
- [x] Rating badge (S07, the rating badge layout): `/badge/{listing}.svg`, and Promises and badges › Rating badge on the business dashboard.
  - The product's name, stars, the average and the count from all live reviews, the same numbers as its page; before the third review only the count. Never filtered.
  - The code is a plain link and image: no script, no cookies, nofollow as search engines ask of widget links. It loads on any website, is cached at the edge with the listing for an hour, and is free for every claimed listing.
  - Not built then: the carousel and grid widgets (now below), the testimonials API with keys, and webhooks.
  - Tests: `staff-invite` now takes several people in one run, so the browser test servers start in seconds instead of about two minutes.
  - Checks: 734 tests, 534 browser tests (271 desktop, 263 phone), Selenium 312 checks in Firefox and 371 in Chrome. Lighthouse 100 on all 16 runs, pages unchanged (135.1 to 209.6 KB, script 16.2 KB); Worker 686.0 KiB gzip.
- [x] Reviews widget (S07, grid and carousel): Promises, badge and widget › Reviews widget on the business dashboard, `/widget/{listing}.json` and `/widget/v1.js`.
  - The business picks grid or carousel, and all reviews or 3 and 4 stars and up, sees the widget on the page and copies two lines of code.
  - The widget shows the six newest live reviews with their labels, and always the overall rating from every review. When it filters, it says so.
  - The script is 2.3 KB gzip, loads after the page, draws inside its own shadow root so the website's styles don't touch it, writes every word as text, links only to NaiView, and sends no cookies. Any website may read the data; it is cached at the edge with the listing.
  - Not built: the testimonials API with keys, and webhooks.
  - Checks: 740 tests, 536 browser tests (272 desktop, 264 phone; one puts the code on another website on another address), Selenium 320 checks in Firefox and 379 in Chrome. Lighthouse 100 on all 16 runs, pages unchanged; Worker 687.5 KiB gzip.
- [x] Review links (L01, L02, L04): Invite customers › Review links on the business dashboard, `/business/listings/{listing}/review-links`, and `/r/{code}` for the customer. Desk: Review link bursts.
  - Four types: open link, QR code for print, event link (30 days at most, 50 reviews a day) and sales-rep link. A name only the team sees, 1 to 365 days, and an optional limit of 1 to 10,000 reviews.
  - The code looks like `PTN-7K2Q9D4M`: three letters of the product, four random characters and four of signature, so a wrong or edited code is turned away without a database lookup. Wrong codes count towards the same per-network limit as one-time links.
  - The business sees opens, reviews started and reviews published for each link, never who opened it or a rating before it is published. A review written through a working link shows “Invited by the business”.
  - Past 20 opens a minute from one network, the link slows down for that network. 40 opens from one network in ten minutes pause it for everyone; the business keeps it paused or resumes it, and the Trust desk reads the reviews written from it and marks it checked.
  - The person who opens it sees the open, paused, ended, full or conflict-of-interest page (L04). Nothing about who opened a link is stored; the network is a keyed hash in a rate-limit counter, kept a day at most.
  - Not built: asking for an order number, and incentive campaigns (section 38). The print kit's QR code still points to `/w/{listing}` and its reviews stay organic.
  - Checks: 755 tests, 538 browser tests (273 desktop, 265 phone), Selenium 340 checks in Firefox and 399 in Chrome. Lighthouse 100 on all 16 runs, pages unchanged; Worker 697.1 KiB gzip.
- [x] Suggestions for you (K06, in part): Your account › Suggestions for you, `/account/suggestions`.
  - Products to review next, from the member's own NaiView activity only: proof they added to a review they didn't send comes first, then products on their shortlist. Never a product they reviewed, one from their own company's website domain, or one not taking reviews.
  - “I don’t use it” hides a product for good, with Undo. Hidden products are in the data download (`suggestions-hidden.json`) and go when the account is erased.
  - Not built: suggesting a fix to a listing (the business gets 7 days, then a check of the source), and suggestion emails.
  - Checks: 759 tests, 538 browser tests (273 desktop, 265 phone), Selenium 348 checks in Firefox and 407 in Chrome. Lighthouse 100 on all 16 runs, pages unchanged; Worker 698.7 KiB gzip.
- [x] Message and reminder for one-time links (K07, email only): Invite customers › message and reminder, `/business/listings/{slug}/invites/message`.
  - The business writes the subject, the message and a sign-off. NaiView fills in {first_name}, {product}, {business} and {link}; {link} must appear once, and the customer sees it where the business put it. NaiView's footer and the line about the link stay.
  - Refused, with the words to remove: other web addresses, asking for a rating or a positive review, asking only happy customers, reward words, and capitals. Look-alike and invisible characters are folded first, so a wide “５” or a hidden space inside “5 stars” is caught too. Text shows as typed, never as markup or a link.
  - One reminder at most, 1 to 28 days after sending, or none: with the first email that's the 2 one person may get in 30 days (E04 stays off). It goes only if the link isn't opened yet, in daytime in the sender's zone.
  - Saving adds a version. Each link keeps the words it was sent with, resends and its reminder included. “Send me a test” sends the words on screen, saved or not, within the 5 tests a day.
  - A read-only teammate sees the message and preview but can't change them.
  - Not built: WhatsApp and SMS, and the reward line (no incentive campaigns yet).
  - Checks: 771 tests, 540 browser tests (274 desktop, 266 phone), Selenium 356 checks in Firefox and 415 in Chrome. Lighthouse 100 on all 16 runs, pages unchanged; Worker 703.4 KiB gzip.
- [x] Business team (S11, team part): Business home › Team, `/business/team/{business}`.
  - Owners and admins let in people who asked to join, each with a role; invite a teammate by work email at the business's own domain; change a role; and remove someone at once. Each change goes in the audit log and sends an email: F06 the invite, F08 to owners and admins when someone joins, F10 a new role, F09 removed.
  - Roles Admin, Editor, Analyst and Billing, with a table of what each can do. Nobody changes their own place, and the owner's place can't be changed here. Everyone else sees the team but can't change it.
  - An invite link works once, for 7 days, only for the invited address, and only after a press of Join: opening it changes nothing. It is stored as a keyed hash. A wrong link gets a 404, and 10 wrong links in 15 minutes from one network get a 429.
  - 10 places, open invites included: the Growth plan's number, until billing exists. 20 invites a day.
  - The business home says when people are asking to join. Someone removed may ask again, and the owner decides again.
  - Ended invites are deleted after 30 days, and an erased account's invites at once.
  - Not built: handing over ownership (F11, F12), emails when someone asks to join and to the person let in, access to some products only, and the billing half of S11.
  - Checks: 789 tests, 542 browser tests (275 desktop, 267 phone), Selenium 378 checks in Firefox and 437 in Chrome. Lighthouse 100 on all 16 runs, pages unchanged; Worker 712.1 KiB gzip.
- [x] Passwords (P01, P04 and the password part of P05), 2026-12-23: Sign in › Sign in with a password instead (`/signin/password`), `/signin/forgot`, `/signin/reset/{code}`, and Your account › Password (`/account/password`).
  - Any account may add a password next to email codes. 15 to 128 characters, spaces and any characters, no mixing rules. Refused: the person's name, email, company or “NaiView” inside it, and passwords in a known leak (Have I Been Pwned range query; if it can't answer, the password waits).
  - Stored only as Argon2id (19 MiB, 2 passes). A first password works only after an email code (A23), so a stolen session can't add a way in. Changing or removing it needs the current one, and a change signs out the other devices.
  - Sign-in answers “That email and password don’t match.” whether or not the email has an account or a password, with the same work either way. After 3 wrong tries the person check (when Turnstile is on); after 5, password sign-in pauses 15 minutes and the owner is emailed (A07). Codes keep working. One network may try 30 passwords in 15 minutes, counted before any hashing.
  - Reset links work once, for 30 minutes, and only the newest one. 3 an hour per address and 20 per network, with the same answer for every email. Saving the new password signs out every device.
  - Emails now sent: A04, A05, A06, A07, A22. Their “Secure your account” link is now the signed one from A02; it used to point at a page that doesn't exist.
  - Fixed on the way: two invite-message saves in the same millisecond could leave the older one in use (a flaky test found it). Each version is now at least a millisecond after the last.
  - Needs Cloudflare Workers Paid: one check takes about 70 ms of CPU and the free plan allows 10 ms (decision 0008).
  - Not built: the second step for business owners, re-checking saved passwords against new leaks (A08), passkeys, Google, LinkedIn and Microsoft sign-in, changing the sign-in email, the Z04 rules screen, and a “Show password” button.
  - Checks: 808 tests, 544 browser tests (276 desktop, 268 phone), Selenium 392 checks in Firefox and 451 in Chrome. Lighthouse 100 on all 16 runs; /signin 0.1 KB larger; Worker 730.0 KiB gzip.

## Module wiring plan (no import cycles)

- catalog imports nothing.
- identity imports nothing.
- trust imports nothing. Reviews passes trust a plain signals object; trust returns the score, codes and decision, and stores `risk_scores`, `device_links` and `blocklist`.
- reviews imports catalog, identity and trust. It runs the write flow, the sent page and `/account/reviews`. Its public queries are `publishedFacts(listingId)` and `listPublished(listingId, opts)`.
- promises imports catalog, identity, vendors and discovery: the promises page, the badge and the widget's business page. The widget's data lives in discovery.
- discovery imports catalog, reviews and commerce. It owns `listing_stats` and the adjusted score, plus every buyer page:
  - home, `/categories`, category, product reviews, alternatives, compare and search
  - SEO title and description templates, JSON-LD, `sitemap.xml`, `robots.txt`, `llms.txt`
- vendors imports catalog and identity: claim, the business dashboard and the business team (identity's `teammates` gives names and last active).
- privacy imports identity, reviews, vendors and trust: the download, the delete and the erasure that runs 30 days later.
- commerce imports catalog, vendors and identity: `/go/`, website links (C01) and clicks.
- invites imports catalog, identity, vendors and reviews: the invite pages, the customer's link, and marking a review invited when `review.submitted` comes from the right person.
- insights imports catalog, identity, vendors, reviews and invites: the business's review insights page (K10) and its CSV.
- shortlists imports catalog, identity, discovery and reviews: the member's shortlist (B15) and Suggestions for you (K06), which skips products already reviewed.
- catalog keeps new listings as drafts with `listing_requests`; vendors asks for one, and desk publishes or turns it down.
- reviews owns the public reviewer profile (B07) and asks identity whose profile a code is. app.tsx clears product pages on `profile.changed`.
- safety imports staff: “Is this really NaiView?” (Y06) and the Grievance Officer (Y07). desk imports safety for its Scam reports and Grievances pages.
- help imports nothing. desk imports help for Help feedback; discovery imports it for the sitemap.
- desk imports invites for Review link bursts. invites never imports desk.
- privacy also imports shortlists, to put it in the download and erase it.
- Events: services `emit()` outbox rows in their transaction. `src/platform/events.ts` drains the outbox after each write request, and on a cron in production. `app.ts` registers the handlers, e.g. `review.published` triggers `discovery.refreshListingStats`.
- Trailing slash: `canonicalPaths` sends 301s to the version without the slash.
- Housekeeping: `runHousekeeping` in `src/app.tsx` calls each owner's sweep (`sweepIdentity`, `sweepPrivacy`, `sweepInvites`, `sweepTeam`, `sweepRateLimits`, `sweepSentEvents`). New personal data needs its own sweep there.

## Next

0. Emails: all 191 designed and coded (see Done). Still to do: Hindi for each, and sending each Later email when its feature is built (E02 waits for reward campaigns; E04 is Off). Group J (support cases) is a separate team’s work.
1. The loop backlog below, re-running `npm run check` and `npm run e2e` after each change.

## Loop backlog (after the first slice)

- feature thumbs
- Hindi pages
- React dashboard
- Ask NaiView
- OWASP ZAP baseline
- end-user test scripts for each persona

## Commands

```
cd ~/Developer/naiview
npm run check        # typecheck, lint, module boundaries, unused code, tests
npm run dev          # http://localhost:8787, sign-in codes print in this terminal
npm run db:generate  # after changing any tables.ts
npm run e2e          # Playwright in Chrome, desktop and phone (starts its own server on :8788)
npm run test:selenium  # every persona in Firefox and Chrome through Selenium (own server on :8801)
```
