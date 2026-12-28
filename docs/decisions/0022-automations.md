# 0022. Automations run from a queue, connect only to a business's own system, and can't choose customers by how they feel

- Status: accepted
- Date: 2026-12-28
- Changes: Business › Automations (T01 to T04), `POST /hooks/orders`, emails G23, G24 and G27, and the Help article on webhooks

## Context

Section 32 of the blueprint describes automations with many connectors: Shopify, Razorpay, Slack, WhatsApp, Google Sheets, CRMs, AI replies. None of those accounts exist yet. The parts that need no outside account are useful on their own: tell the team, ask a customer after a delivery, call the business's own system.

Two risks shape the design. An automation is an easy way to ask only happy customers. And a webhook lets a stranger choose an address that our servers call.

## Decision

**What it does**

- One trigger, order-fact checks, one wait, one or two actions. The triggers are what NaiView knows: a review, a review without a reply, a decision, an award or kept promise, a buyer's request, a weekly time, and a delivered order from the business's own system.
- Nothing is shown for the connectors that don't exist.
- Every action runs from the 5-minute job, never inside a request. A run key per cause and a fixed id per step mean a retry repeats nothing we can see: the invite's link has the step's id, and a webhook event keeps its id.
- A run reads its facts again when it acts. A review that came down, or got a reply, ends the run instead of being quoted.

**No review gating**

- Stars can choose only an email to the team. Order facts (value, item, country) are the only checks, and words about feelings are refused as an item. Orders with fields we don't know are refused by name, so a rating sent along is never used.
- The rules are in the form, in the engine before each run, and in database checks.
- Invites go through the invites module: consent, 2 in 30 days, stop list, pauses, plan limit. Automations add daytime (10:00 to 19:00) and one ask per person per product in 90 days.

**Webhooks out**

- https on port 443 to a public host name. The rules run when the address is saved and before every call. On Node the check sits inside the connection's own DNS lookup, so the address checked is the address called. On the Worker we look the name up first; its requests leave from Cloudflare's network, which has no way into a private one.
- No redirects, 5 seconds, and the answer's body is dropped unread. The business sees only the status code.
- Signed with HMAC-SHA-256 in `NaiView-Signature`. 6 tries over 24 hours, then the address pauses.
- Adding or changing an address, a secret or a key needs two-step sign-in from the last 12 hours. The 7 days other changes allow don't apply.

**Orders in**

- The key is a bearer token kept only as a hash. Any wrong key gets the same answer. Wrong keys are limited by network, right ones by listing, so guesses never block a business.
- With no automation on for orders, nothing is kept. A customer's name and email go when nobody waits for them, 60 days at most. Order numbers, facts and runs go after 90.

## Where this differs from the blueprint

- "City" isn't a check: NaiView uses countries only. "Customer tag" isn't either, because a tag can hide a survey answer.
- One webhook address and one order key per listing, not many endpoints with event choices: the automation is the choice.
- Failed events aren't replayed for 30 days. A failed run can be tried again for 90, from its log.
- Runs are limited to 100 a month, the Free plan's number, and automations to 10, as team places are until billing exists.

## Consequences

- An automation acts up to 5 minutes after it is due.
- A webhook can arrive twice if our server stops between the call and noting the answer. The Help article tells businesses to skip an id they have seen.
- On the Worker, a host that changes its DNS between our lookup and the call isn't caught. It could only point the call at another public address, because of where Workers' requests leave from.
