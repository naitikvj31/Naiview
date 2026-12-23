# 0010. Reviewer badges: earned by rule, taken away by decisions and the monthly check

- Status: accepted
- Date: 2026-12-23
- Changes: blueprint section 49 (badges), screens R01 and B07, email C22

## Context

Section 49 lists the reviewer badges and their rules: First review, Trusted reviewer (levels 2 and 3), Category expert and Helpful voice. It says badges are checked monthly. The R01 design also shows a points tile, invites waiting and drafts saved on the phone. C22 promised the badge would show next to the person's name on every review.

The product page is at 209.6 KB against its 210 KB budget. A badge on every review card would push it over.

## Decision

- Badges follow the section 49 rules only. Proof of use means a moderator saw proof (level 3). The 90-day account age in the R01 design is not a rule, because the blueprint doesn't list it.
- They are checked when a review goes live, when a moderator decides on one or its status changes, when its helpful count changes, and every month.
- A moderator's decision can take a badge away at once. A removed review ends Trusted reviewer the same day.
- A vote only adds. Helpful counts go up and down all day, and a badge that comes and goes would mean nothing. Votes taken back end a badge at the next monthly check.
- C22 is sent once for each badge or higher level. It says the badge shows on the public profile, and that a badge goes when its rule stops holding.
- Badges show on the reviewer's own page (R01) with progress, and on the public profile when it is on. A public page, `/trust/reviewer-badges`, gives the rules. Review cards don't show badges.
- Badges never change how a review counts in a rating. They are in the data download and erased with the account.
- R01 shows reviews live, helpful votes (with the last 30 days) and badges. No points tile: there are no points.

## Consequences

- C22 no longer promises a badge on every review. If badges go on review cards later, measure the product page first.
- Not built from R01: invites waiting for the reviewer (an invite only knows the email it went to) and drafts saved on the phone.
- Category expert compares with the median helpful count of the category's live reviews. Each check runs one median query per category where the reviewer has 5 reviews with proof, so it stays cheap.
