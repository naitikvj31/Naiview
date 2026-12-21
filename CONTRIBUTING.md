# Working on NaiView

Read `docs/PROGRESS.md` first: what is built, what comes next, and why. `README.md` covers setup, layout and the module rules.

The blueprint doc and the design canvas are the sources of truth. When the code and the blueprint disagree, raise it before changing either; a deliberate change gets a record in `docs/decisions/`.

## Rules that don't bend

- Security is never traded for speed or convenience. Keep the strict CSP (no inline scripts or styles), CSRF on every POST, `private, no-store` unless a page is truly public, 404 for another company's pages, rate limits (`hitLimit`) on anything a stranger can repeat, the audit log (`audit`) on every state change, and keyed hashes or encryption for emails and IPs. A security fix outranks every feature.
- Copy promises only what is built. Unbuilt features say "Coming next" or "Opening soon". Certifications are "Planned", never claimed.
- Money is in US dollars, internal costs included. Plans: Free $0, Starter $200, Growth $600, Scale $1,000 a month; a year costs 10 months. An Indian GSTIN adds 18% GST.
- Sample data is fictional, on `.example` domains. No real competitor names anywhere in the product. Places are "India", never a city or state.
- Everything is our own work. Never copy words, questions, badge names, screens, data or reviews from another review site, and never import their reviews. Before naming a badge or writing a question, check that no one else already uses it.
- Members may use passwords. Staff sign in without one, with passkeys.

## How changes are made

- Measure before changing: count queries, time it, read the numbers. Fix by impact: bugs and security first, then performance, then cleanup.
- A change is done when `npm run check` and `npm run e2e` both pass and `docs/PROGRESS.md` says what changed, with the numbers.
- New behaviour gets a test that would fail without it: route tests in `test/routes/`, flows in `e2e/`.
- Schema change: edit the module's `tables.ts`, run `npm run db:generate`, commit the new migration. Never edit a migration that has been applied.
- Imports between modules go through `index.ts` and follow the table in the README; `npm run check` fails otherwise. Reactions across modules go through the outbox (`emit`), wired in `src/app.tsx`.
- Anything that stores personal data needs a deletion rule in `runHousekeeping` (`src/app.tsx`), following blueprint section 13.
- Pages: titles 30 to 60 characters ending "| NaiView", descriptions 70 to 155. Plain English, sentence case.
- Public pages are cached at the edge for 5 minutes. Anything that takes content down must purge its pages.
