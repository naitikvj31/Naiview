# 0014. Support access: owners let support look, view only, for one case and a set time

- Status: accepted
- Date: 2026-12-23
- Changes: blueprint section 62 (support access), screen Y05, emails F15 and F16; section 73 (support never signs in as a customer)

## Context

Support sometimes needs to see what a business sees, for example when its widget shows nothing. Signing in as the customer would let support do anything the owner can and leave no record of what they looked at. Section 62 says staff see nothing unless an owner allows it, and the owners see everything support did.

## Decision

- Support asks from the business's case and picks what they need: widgets and badges, or the whole business account. The ask goes to the person as a case reply (J03) with a link to the Support access page, and the page shows it to everyone on the team.
- Only owners give access. Others on the team see the owners' names. Access is for one open or waiting case of that business, one area, and 1, 24 or 72 hours. One access at a time per business; the database enforces it.
- Access is view only. Allowing changes, which section 62 offers behind a second tick, isn't built: no page on the desk can change a business.
- On the desk, the business view has a banner “Viewing {business} with permission”, the case and the end time.
  - Widgets and badges: each product, whether it is live, its public page and its widget code.
  - The whole account adds the number of published reviews and the average, and the team by name and role.
  - Never shown: addresses, customers' contacts, reviewers' details and proof, card or bank details. None of these is read for the view.
- Every page support opens is logged at once and shown to the team, with when access started and ended. Records and logs are kept for a year.
- Any owner can end access at once. It also ends when its time is up, checked on every page, so it never outlives its end time even before the hourly sweep. Every owner gets F15 when access starts and F16 when it ends.

## Consequences

- Support can't look at a business whose owners don't answer. That is the point; urgent problems still get a reply on the case.
- Break-glass emergency access (two admins, O05) and email F17 are not built.
- The view shows what support needs for widget and listing questions. Leads, invites and visits numbers are not in it yet.
