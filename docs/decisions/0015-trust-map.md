# 0015. Trust Map: one map per category per quarter, scaled within the category, fixed only for data errors

- Status: accepted
- Date: 2026-12-23
- Changes: blueprint section 9 (Trust Map, reports and awards), screen G02

## Context

Section 9 asks for a quarterly picture of each category: satisfaction on one axis, market presence on the other, four zones, and rules published before the quarter starts. A product needs 10 published reviews in 12 months, half of them proof-verified. Buyers must be able to trust that no one paid for a place, and a business must be able to ask when its place looks wrong.

## Decision

- One map per category per quarter (UTC), built by the hourly housekeeping the first time it runs in a new quarter, and kept as built. The page only reads it, so it is fast and the same for everyone. A business that collects reviews mid-quarter moves at the next quarter.
- Three views in each map: all company sizes, small businesses (1 to 50 people) and mid-market (51 to 1,000), by the reviewer's company size. A view counts only its own reviews for the 10-review rule.
- Satisfaction: the adjusted score from 12 months of reviews, weighted by proof (60%), and the average of the everyday use, support and value for money ratings (40%). Market presence: reviews in 12 months (40%), the last 6 months against the 6 before (20%), visits to the product's website from NaiView plus demo and pricing requests (25%), and the team size its listing states (15%).
- Each measure is placed between the lowest and highest product of the category that has a counted review, from 0 to 100. With one qualifier and many reviewed products, the one still gets a real place. Zones split at 50.
- Every product of the category shows: on the map, or under “Not on the map this quarter” with the rule it misses. A product suspended after the build drops off; one listed after it says so.
- Plan, ads, sponsorship and badge licences are never read. Only published reviews count, so reviews waiting for a check or taken down are out. Open reports don't take a review out: either side could report reviews to move a rival.
- “Think a position is wrong?” is its own page, so the map stays cached for everyone. Anyone with a work email can ask; 5 an hour per connection; the email is encrypted; questions are deleted after a year. Trust leads and admins see them on the desk (Catalog › Trust Map questions) and reply by email. When the data was wrong, they rebuild the map from today's data with a public note, shown on the map as “Fixed this quarter”. Each answer is in the audit log.
- Search engines list a map once 3 products are on it, as a plain map with all sizes. Size and table views, and thinner maps, are noindex.
- The chart is SVG drawn in percentages with links to each product's card, so it needs no script or stylesheet, and its text stays readable on a phone. The table view has the same numbers.

## Consequences

- At launch most maps are thin or empty: the sample CRM map has one product. That is honest; the page shows how far each product is.
- The reply to a question is a person's email, not a designed NaiView email. The research mailbox has to exist before launch.
- Not built: sanctions keeping a business off for 12 months (sanctions aren't built yet), seasonal awards and badges (W02), and Hindi pages.
