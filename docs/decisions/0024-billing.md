# 0024. Plans are sold through a payment company's own page, priced in US cents, and never touch trust

- Status: accepted
- Date: 2026-12-30
- Changes: Business › Billing and invoices (M01), checkout (S02), the pricing page (S01), the team page's plan card (S11), the desk's Billing in USD (Z06), `POST /payments/events/:provider`, emails I01 to I12, I15 and I16, and the privacy notice

## Context

Sections 21, 41 and 74 of the blueprint describe four plans (Free, Starter $200, Growth $600 and Scale $1,000 a month; a year costs 10 months), GST for Indian businesses, refunds, and a desk for the money. No payment company account exists yet, and NaiView's own legal name and GSTIN aren't settled.

Three risks shape the design: card or UPI details reaching our server, an invoice changing after it was issued, and a plan buying a better rating.

## Decision

**Money**

- Every amount is a whole number of US cents. Rounding is half up, done once per tax head.
- GST is 18% for a business in India with a GSTIN: CGST and SGST when its GSTIN's state is the seller's, IGST otherwise. No GST outside India; the invoice names the LUT when one is set.
- A GSTIN is checked for its format, its check character and the state chosen.
- An upgrade starts now and costs the price difference for the days left, today included. A move down or a cancel waits for the period's end and can be undone until then.

**Invoices**

- Numbers have no gaps: NV/26-27/0001 for invoices and CN/26-27/0001 for credit notes, a series for each Indian financial year, taken inside the transaction that issues them.
- An invoice holds a copy of the seller and the buyer as they were. Fixing one means a credit note and a new invoice.
- The database refuses to change an invoice or a ledger line, or to delete one before it is 8 years old.
- The rupee value is shown only when the desk has entered that day's RBI reference rate.

**The payment company**

- A small `PaymentProvider` port: a hosted page, charging the saved method again, refunds and signed events. The only one written is the test company, which moves no money; production refuses it.
- With no company set up, nothing can be bought, every business is on Free, and the pages say so.
- Events are checked by signature and age, kept by id so each one counts once, and applied in any order with the subscription row locked.

**Failed renewals and refunds**

- A failed renewal is tried again after 1, 3 and 6 days while paid tools keep working. After 7 days the business moves to Free with its page, reviews, replies and badges kept.
- A refund can be asked for within 60 days of a payment. Over $500 needs a second admin who didn't approve it, in code and by a database check.

**Limits and trust**

- `limitsOf` gives a business's plan and limits. Until `PLAN_LIMITS_FROM`, and while nothing is sold, nobody gets fewer team places, invites, automations or runs than before.
- Reviews, trust, discovery, catalog, promises, safety and staff can't import billing, and a test holds it.

## Where this differs from the blueprint

- The Billing role can open billing too, because the team page already promises it "Plan, invoices and payment". Risky changes need two-step sign-in from the last 12 hours.
- Paying a failed renewal opens the payment company's page instead of charging the saved method again from our page.
- Invoice numbers follow the financial year (NV/26-27/0001), not NV-2026-1183.
- 7 days of grace with 3 retries, the founder's call of 22 Dec 2026, where the boards show 21 days and 4 retries.
- Not built: the discount offered before a cancel, extra held demos, the Custom plan, UPI AutoPay in rupees, the export for accounts, and plan limits on products and webhooks.

## Consequences

- Until a payment company is set up, the billing pages explain plans and sell nothing.
- An Indian business without a GSTIN pays no GST, as the blueprint says. An accountant should confirm this before the first sale.
- Erasing the last person who handles a business's billing ends its paid plan and deletes its billing details. Issued invoices stay for 8 years, with no email in them.

## For the accountant and the lawyer

1. An Indian business without a GSTIN pays no GST here. A registered supplier usually charges GST to unregistered Indian buyers too, by the buyer's state. This is the biggest risk; if confirmed, it is a small change in `taxOn`.
2. Place of supply comes from the GSTIN's state, which must match the state chosen. CGST and SGST for a same-state supply, IGST otherwise, each rounded half up to the cent.
3. Exports carry no GST and name the LUT. Is the LUT filed each year, and are the export-of-services conditions met?
4. Indian residents are charged in US dollars. What do FEMA and RBI rules say?
5. The rupee value uses the RBI reference rate for the invoice date, and is left out when no rate was entered. Is that allowed?
6. Rule 46: are 16-character numbers in one series per financial year enough? Does a computer-made invoice need a signature? Which SAC code?
7. Credit notes reverse GST in proportion. By when must one be issued?
8. Invoices and the ledger are kept 8 years. Does that meet both the Companies Act and CGST section 36?
9. E-invoicing above ₹5 crore of turnover, and TDS that buyers deduct.
