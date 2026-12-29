# 0023. The public API uses secret keys on the main host, and gives a business only its own pages

- Status: accepted
- Date: 2026-12-29
- Changes: Business › API keys (D01), `/v1`, `/developers` and `/developers/openapi.json` (Q04), conversions on the Visits report (C02)

## Context

Section 17 of the blueprint describes an API at `api.naiview.com` with OAuth client credentials, publishable browser keys, a sandbox, plan-based limits and endpoints that write listings, referrals and webhooks. None of the outside pieces exist yet, and a second host means a second deployment. What a business needs first is to read its reviews and leads, send invites and report what our visits led to.

## Decision

**Keys**

- Secret keys only, `nvsk_` and 43 random characters. Shown once, kept as a keyed hash with the last 4 characters. Five a business, each with scopes and its own name.
- Owners and admins make, replace and stop them. Making and replacing need the same recent second step as automations; stopping never waits. All of it is in the audit log.
- Replacing keeps the old secret working for 24 hours. Stopping ends both at once.
- A key works only while its business has a claimed listing, an owner whose account is active, and the team that made it is still the team. An ownership decision that moves the pages ends keys made before it; housekeeping then deletes them. A suspended listing answers 404. A closed review collection stops invites and nothing else.

**Calls**

- `/v1` on the main host, mounted before sessions: cookies are never read or set, so no form token is needed and a signed-in browser gets nothing. Every answer is `private, no-store`.
- Another business's ids answer 404, the same as ids that don't exist.
- 60 requests a minute a key (`API.perMinute`). 20 wrong keys in a minute from one /24 network pause wrong keys from it for 15 minutes; working keys aren't slowed.
- Every POST needs an `Idempotency-Key`. The first good answer is kept 24 hours and given again, marked `Idempotent-Replayed: true`. A different body gets 422. A refused request isn't kept. A request cut off half-way is finished under its first id.
- Errors are RFC 9457 with a `code` that never changes and the `request_id` from `X-Request-Id`.
- A filtered list of reviews always carries the overall rating and a label saying both.
- Invites go through the invites service, so consent, limits, wording, the stop list and once in 90 days are the same as on the invites page. An invite's status is sent, opened or closed, never whether it became a review.

**Conversions (section 85)**

- A click ID is valid 30 days; a click and an event count once. Names, emails and phone numbers are refused with 422 `personal_data_not_allowed`, and the value is never echoed.
- The Visits report shows trials, demos and paid counts, and takes the same rows as a CSV file from people who can edit the listing.

**One definition**

- Each endpoint's address, scope, request and answer are defined once with zod. The routes check against them, the developer page prints them, and `npm run api:spec` writes `docs/openapi.json`. A test fails if the file and the definitions differ.

## Not built

OAuth, publishable keys, a sandbox, an SDK, writing listings, webhooks managed by API, more than one invite a call, filters by language, plan-based limits, usage numbers on the keys page.
