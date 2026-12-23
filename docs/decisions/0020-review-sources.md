# 0020. Review sources are watched on one desk page, and only a trust lead corrects one

- Status: accepted
- Date: 2026-12-23
- Changes: Desk › Growth › Review sources (Z07), for admins and trust leads

## Context

Every review is saved as organic, invited or incentivized when it is written (section 42). All three count in the rating, so a wrong source quietly changes what buyers read: the split on the product page, the source filter, and the average without incentivized reviews.

The blueprint sets three lines. More than 50% incentivized in 90 days means a notice and no awards. Incentivized reviews averaging 0.5 stars or more above the rest, over 30 or more of them, start a gating check. Invited reviews averaging more than 1 star above the rest, over 30 or more, send a trust lead to the invite lists (section 10). A business already sees the first two in its own insights. Nobody at NaiView saw any of them across all businesses.

## Decision

- One desk page shows the split across NaiView (share, count and average), each category's split over 90 days, and a watch list.
- The watch list uses the same limits as a business's insights, from the same code, so both pages always agree. A gap counts only over 30 reviews of the higher group and 5 of the rest.
- "No organic reviews in 60 days, after 5 others" is on the list too, marked as not a rule break.
- Only a trust lead corrects a source, to organic or invited, with a reason of 20 to 300 characters. Each correction writes the audit log, refreshes the product's numbers and clears every cached copy of its pages. The business can't change a source.
- Nobody sets incentivized by hand: it comes only from NaiView reward campaigns.
- The menu item has no count, because the watch list adds up 90 days of reviews, which is too much work for every desk page.

## Consequences

- The product-page notice and the pause on awards for businesses over 50% aren't built. Reward campaigns and awards don't exist yet, and the page says so.
- The watch list doesn't open a case. A trust lead opens the listing or its filtered reviews from the line and decides there.
