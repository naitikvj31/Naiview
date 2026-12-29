# NaiView

NaiView is a review and reputation platform for software and services, India first. Buyers read and compare reviews that were checked before they went live; businesses claim their page, reply to reviews and add website buttons. Money never changes a rating.

One TypeScript codebase: [Hono](https://hono.dev) renders every page on the server (`hono/jsx`, no client framework) and runs on Cloudflare Workers with PostgreSQL through Hyperdrive. Locally it runs on Node with an in-process PostgreSQL ([PGlite](https://pglite.dev)), so there is nothing to install besides Node.

## Quick start

Needs Node 22 or later (`.nvmrc` pins the version CI uses) and Google Chrome for the browser tests.

```sh
npm ci
npm run db:reset   # creates .data/pg and loads the sample data
npm run dev        # http://localhost:8787
```

Sign in with any email: the one-time code prints in the terminal. Every company, person and review in the sample data is fictional, on `.example` domains.

`.env.example` lists the settings. Development needs none of them.

The team's desk is at http://desk.localhost:8787. `npm run staff:invite -- --email you@naiview.com --name "Your Name" --roles admin` prints the first person's one-time link; they add two passkeys and are in.

To try plans and checkout, start with the test payment company, which takes no money and is refused in production:

```sh
PAYMENTS=test SELLER_LEGAL_NAME="NaiView Test" SELLER_ADDRESS="India" SELLER_GSTIN=27ABCDE1234F1Z0 SELLER_SAC=998314 npm run dev
```

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Local server with reload |
| `npm run check` | Typecheck, lint, module boundaries, unused code, unit and route tests. Run before every change is called done. |
| `npm run e2e` | Playwright in Chrome, desktop and phone. Starts its own seeded server on port 8788. |
| `npm run db:generate` | Writes a migration after a change to any `tables.ts` |
| `npm run db:migrate` | Applies the migrations to `DATABASE_URL` (deploys and restores) |
| `npm run db:reset` | Deletes the local database and seeds it again |
| `npm run build:worker` | Bundles the Worker into `dist/` without deploying |
| `npm run images` | Redraws the logo PNGs and share picture from `public/favicon.svg` |
| `npm run lighthouse` | Speed budget: every page 100 in all four Lighthouse scores, phone and desktop, within its byte budget |
| `npm run drill:restore` | Restores a backup into a new database and checks it is whole (`docs/BACKUPS.md`) |

## Layout

```
src/
  app.tsx            composition: middleware, routes, event handlers, cron jobs
  crons.ts           runs the Worker's cron jobs on the Node server
  server.ts          Node entry (development, tests)
  worker.ts          Cloudflare Workers entry
  platform/          config, crypto, database, HTTP security, rate limits, outbox, audit log
  modules/<name>/    tables, domain, repo, service, routes, views, index
  views/             layout, shared UI components, error pages
migrations/          SQL written by drizzle-kit; never edit one that has been applied
scripts/             seed, sample data, boundary check, image generator
test/                vitest: unit tests and route tests against the real app and database
e2e/                 Playwright: every user flow in a real browser
public/              CSS, the one small script, fonts, images
docs/                PROGRESS.md (state of the build) and decisions/ (why things are the way they are)
CONTRIBUTING.md      the rules every change follows
```

### Modules

Each module owns its PostgreSQL schema. Other code imports a module only through its `index.ts`, and only along these lines (`npm run check:boundaries` enforces them):

| Module | Owns | May import |
| --- | --- | --- |
| catalog | listings, categories | nothing |
| identity | accounts, sign-in codes, sessions | nothing |
| trust | review risk scores, device links, blocklist | nothing |
| pages | static pages (policies, how we check) | nothing |
| reviews | reviews, replies, reports, proof files, the queue, decisions, appeals | catalog, identity, trust |
| vendors | businesses, members, claims, dashboard | catalog, identity, reviews |
| commerce | website buttons, `/go/` links, clicks | catalog, vendors, identity |
| discovery | rankings, needs, buyer pages, search, SEO, sitemaps | catalog, reviews, commerce |
| promises | what a business promises, its badge | catalog, identity, vendors, discovery |
| staff | team accounts, passkeys, roles | nothing |
| automations | what runs by itself, its run log, webhooks and order keys | catalog, identity, vendors, reviews, commerce, discovery, invites |
| api | the public API, its keys, the OpenAPI file and the developer page | catalog, identity, vendors, reviews, commerce, discovery, invites, automations |
| desk | the team's screens: review queue, reports, listings and needs (no tables) | staff, reviews, catalog, identity, trust |

Modules talk across boundaries with events: a service writes its change and an outbox row in one transaction (`emit`), and `src/app.tsx` wires handlers such as `review.published → refreshListingStats`.

### Security, by default

- Strict Content Security Policy: no inline scripts or styles.
- Every POST checks the Origin header and a double-submit CSRF token.
- Responses are `private, no-store` unless a page calls `cachePublic`. Public pages never read the session.
- Emails are stored encrypted (AES-GCM) with a keyed hash for lookups; IPs only as keyed hashes.
- Proof files have a key each, open only for the moderator holding the review, and are deleted with the decision.
- Another company's business pages answer 404, not 403.
- State changes write to a hash-chained audit log.
- An hourly job deletes sign-in codes, ended sessions, old rate-limit counters, delivered events and leftover proof files once their retention runs out (`runHousekeeping` in `src/app.tsx`).

## Deploying

Not deployed yet. `wrangler.jsonc` describes the Worker; before the first deploy it needs a real Hyperdrive id, a private R2 bucket `naiview-proofs` that deletes files after 31 days, the `HMAC_KEY`, `ENC_KEY`, `TURNSTILE_SECRET_KEY`, `SES_ACCESS_KEY_ID` and `SES_SECRET_ACCESS_KEY` secrets (`wrangler secret put`) with the Turnstile site key and `SES_REGION` beside them, Amazon SES set up as `docs/EMAIL.md` says, migrations applied with `npm run db:migrate`, and the backups set up as `docs/BACKUPS.md` says. Production refuses to start with development keys.

Deploy with `npm run deploy`, not a bare `wrangler deploy`: it stamps the asset links with a hash of the files, so browsers fetch a changed stylesheet or script at once instead of keeping last year's copy.

## Continuous integration

`.github/workflows/ci.yml` runs the audit, `npm run check`, the Worker build, the browser tests and the Lighthouse budget on every push and pull request, once the code is on GitHub. `.github/workflows/backup.yml` takes the nightly backup.
