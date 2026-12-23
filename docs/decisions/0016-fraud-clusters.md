# 0016. Fraud-signal clusters are worked out when the desk asks, and only inform a person

- Status: accepted
- Date: 2026-12-23
- Changes: screen F02 (fraud signals: clusters); builds on decision 0006

## Context

Each review keeps a keyed code of the network it came from and, when the browser sends one, of its device. Decision 0006 uses them one review at a time. A moderator also needs the wider picture: which accounts keep turning up together. But in India most phones share addresses through the carrier, and offices and colleges put many honest people behind one address, so a shared network proves nothing alone.

## Decision

- A cluster is 3 or more accounts on one network, or 2 or more on one device, among reviews written in the last 30 days. Drafts and withdrawn reviews don't count.
- Clusters whose accounts reviewed one product within 7 days of each other are listed first. The others are listed as different products.
- Clusters are worked out from the reviews each time the desk opens the page. Nothing is stored but a note when a senior moderator or trust lead marks one normal, with what it is (an office, a college, a mobile network, a household, something else) and what they checked. The note is audited and deleted after 60 days.
- A review from the same network or device after the note opens the cluster again.
- A cluster never hides, holds or rejects a review. Moderators decide reviews in the review queue, as before.

## Consequences

- Moderators see ring-like patterns without new personal data: the codes were already kept with each review.
- Payouts, gift-card emails and phone numbers (also in the design) aren't checked yet: rewards and phone sign-in don't exist.
- Ring cases with a second approver, suspending accounts and hiding reviews together (screen O04) are not built.
- Working clusters out on each visit is cheap at launch volumes. If the 30-day window grows past tens of thousands of reviews, a nightly job should store them instead.
