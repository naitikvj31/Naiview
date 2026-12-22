# 0006. Network checks send a review to a person, never reject it alone

- Status: accepted
- Date: 2026-12-22
- Changes: blueprint section 10 (screening signals)

## Context

Fake reviews often come from one place: the business's own office, a rival's office, a room of paid writers, a rented server or Tor. The network a review comes from shows this. But in India most phones share addresses through the carrier, and offices and co-working spaces put many honest people behind one address. A network alone proves nothing.

## Decision

Each network signal adds enough risk to stop auto-publishing, so a person looks. None of them rejects a review alone.

- R342: the review comes from a network the listing's own team used for its business pages in the last 30 days.
- R344: the review gives 3 stars or fewer and comes from a network a rival team used (a business with a listing in the same category).
- R322: 5 or more other accounts reviewed from the same network in 24 hours, so the sixth is checked; 10 or more weighs more.
- R330: the network belongs to a hosting company (a fixed list of providers' AS numbers).
- R332: the review comes through Tor.

Addresses are never kept. A review keeps a keyed hash of its network (/24 or /48), as before. A team's networks are kept the same way and deleted 30 days after the team last used them. The network kind comes from Cloudflare on each request and only the check's result is kept.

## Consequences

- More reviews reach the desk. At launch a person checks every review anyway, so nothing changes for reviewers yet.
- Network points add to the other signals' points, and a total above 85 is still rejected, as before.
- Cloudflare's network data only arrives on Workers. In development and tests the checks read test headers instead, and production without it treats every network as ordinary.
