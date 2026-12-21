# 0002. Needs and promises

- Status: accepted
- Date: 2026-12-21
- Changes: blueprint review form (section 48), badge emails G08 and G09, Starter plan line (section 22)

## Context

Buyers waste time working out which product does the one thing they need. Star ratings don't answer that, and a feature list only repeats what the company says. Companies want proof they can use to sell.

## Decision

Each category has a short list of needs, such as "Works with Tally". Every reviewer is asked the same question about each: works, doesn't work, or didn't need it.

- Buyers pick up to 4 needs and the category reorders by the answers. Each need also has its own page, `/categories/{category}/best-for/{need}`.
- A business can promise up to 3 needs on its listing. Reviewers' answers decide whether the promise is kept. A kept promise shows on the product page, on the need page, and as a badge the business can place on its website.

| Rule | Value |
| --- | --- |
| A need shows and ranks | from 3 answers |
| A promise is kept | from 5 answers, 80% or more say it works |
| Partly kept, not kept | 50% to 79%, below 50% |
| A need page is listed in search | 4 or more products ranked |

- "Doesn't work" answers always show. Withdrawing a promise removes no answers. Payment changes nothing here.
- The badge is free on every plan. It is a plain link unless the promise is kept, and its link is `nofollow`.
- Counts say "reviewers", not "customers": we confirm an email, not a purchase.

## Consequences

- The review form has a new second step, and the last text question is optional, so a review takes fewer words.
- Answers are counted into `listing_stats.needs` when a review goes live or comes down, never when a page opens.
- Needs are added by us in the database for now. The staff desk needs a screen for them.
- Our questions, badge names and screens are written from scratch. CONTRIBUTING.md has the rule.
