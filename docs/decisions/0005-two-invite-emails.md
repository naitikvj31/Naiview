# 0005. Two invite emails in 30 days, so no last reminder

- Status: accepted
- Date: 2026-12-22
- Changes: blueprint sections 17 and 51, email E04

## Context

The blueprint disagreed with itself. Section 51 lets a business send up to 2 reminders, so one person could get 3 emails about one invite. Section 17 says nobody gets more than 2 invite messages in 30 days, from all businesses together, and lists it as a check.

## Decision

The 2-message limit wins. A person gets the invite and then one more email at most: a resend from the business, or one reminder 4 days later if the invite is still unopened. E04, the last reminder, is never sent; its template stays, marked Off.

- Fewer emails keep invites from feeling like spam, so more people trust them and fewer stop all invites.
- The limit counts every business together, so one person's inbox can't fill up because many businesses use NaiView.

## Consequences

- A business gets one nudge per customer, not two. If reply rates turn out too low, the founder can raise the limit to 3; nothing else changes.
