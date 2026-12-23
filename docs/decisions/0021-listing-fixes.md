# 0021. A buyer's suggested fix goes to the business first, and NaiView adds a note instead of editing the page

- Status: accepted
- Date: 2026-12-24
- Changes: Suggestions for you › Suggest a fix (K06), the business's Suggested fixes page, Desk › Catalog › Listing fixes, and emails G11 and G12

## Context

Prices, features and company facts on a product page come from the business. Buyers see them go stale first: a new price on the business's site, a feature that was dropped. The blueprint gives the business 7 days to fix it, then NaiView checks the buyer's source.

Two questions were open. Who changes the page when the buyer is right? And what happens when nobody has claimed the listing?

## Decision

- A signed-in buyer picks the product, what is wrong (price, features, company details or something else), what it should say, and an https link where they saw it. Prices are in US dollars. Five suggestions a day per person, and one open suggestion per person per part of a page.
- The business's owners, admins and editors get G11 and a line in Needs you. They see the suggestion and the link, never the buyer's name.
- The business answers "I’ve fixed it", which closes it, or "It’s right as it is" with a reason of 20 to 300 characters, which sends it to the desk.
- After 7 days with no answer, or straight away when nobody has claimed the listing, it goes to Listing fixes on the desk, for trust leads and admins. The page says whether the source is on the business's own website.
- NaiView never edits what the business wrote. When the desk agrees with the buyer, it writes a short note that shows on the product page as "Checked by NaiView", like the public notes on a Trust Map. The business gets G12.
- The note comes down when the business next saves its details. Saving is the business correcting the page, and a stale note would be wrong in its own way.
- Every step writes the audit log. The buyer's suggestions are in their data download and stay after they delete their account, no longer linked to them.

## Consequences

- The buyer isn't told the outcome. There is no designed email for it yet.
- A business can make the note go by saving without changing anything. The desk sees that in the audit log, and the buyer can suggest the fix again.
- The product page carries one more link, Suggest a fix, under the pricing table. A product with no prices has no link there; buyers can still pick it on Suggestions for you if it's on their shortlist.
