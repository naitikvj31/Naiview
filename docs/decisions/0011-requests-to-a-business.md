# 0011. Requests to a business: free, signed in, and only for owners and admins

- Status: accepted
- Date: 2026-12-23
- Changes: blueprint sections 20 and 84 (leads), screen B04, emails H01 and H03

## Context

The blueprint earns from held demos ($20 each from month 5) and paid leads, with refunds for bad ones. The B04 design books a time slot from the business's connected calendar. NaiView has no calendar connection and no way to take payment yet. A business can already point Book a demo at its own booking page through a website link (C01).

A buyer's name and email are personal data. Sharing them with a business needs the buyer's clear consent, and the buyer must be able to take it back.

## Decision

- A signed-in buyer can ask a claimed business for a product demo or a pricing call from its product page. Their email is the one they confirmed by code, so a request can't carry someone else's address.
- Name and email come from the account; company, phone and a message are optional. Nothing is sent without the box ticked.
- The details are encrypted. Only the business's owners and admins see them, and they get H01 by email without the buyer's address in it. Editors, analysts and billing see counts only.
- One open request per business in 30 days, and 5 requests a day per buyer.
- The buyer sees Sent, Replied or Closed, never the business's own labels (qualified, won, lost).
- The buyer can withdraw any time; the details go at once. They also go with the account, and a year after the request. The business keeps that a request came, and its status.
- A business can stop taking requests; the product page then hides Ask for a demo.
- Requests are free and never touch ratings or rank. No time slots: the business replies by email to set a time.

## Consequences

- Charging per held demo needs the calendar connection and billing (section 74). Until then, requests are a free part of a claimed page.
- No refunds or disputes yet, because nothing is charged.
- The business pages show requests per product (`/business/listings/{slug}/leads`). There is no inbox across products yet.
