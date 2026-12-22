# 0004. Reports, removal requests and a listing's standing

- Status: accepted
- Date: 2026-12-22
- Changes: blueprint moderation (section 26), emails C04, C13 to C19, D02, D03, G04 to G07, G19

## Context

Reports on live reviews piled up with nobody to decide them. A business that dislikes a review will ask for it to come down, and the review's writer deserves a say before that happens. Removing a review for personal details must clear every cached page that showed it. And only the desk can suspend a listing or retire it, so those pages stayed hidden until the desk could do it.

## Decision

A person decides every report. All open reports on one review are one case, decided at once.

| Rule | Value |
| --- | --- |
| Deadline | 24 hours for personal details, threats or money asked; 5 working days for the rest |
| What a person can decide | keep it up, hide it for now, ask for a change, remove it |
| Hide for now | only a live review reported for personal details, threats or money asked; then decided within 3 working days |
| Ask for a change | hidden until the writer edits it; 30 days, then it is withdrawn |
| Remove | a public note on the product page says why; one appeal |
| Who sees a business's removal request | seniors only |
| The reviewer's answer | 7 days, a note or a file or both; the senior then has 3 working days |
| A business that keeps asking | more than 5 turned down in 30 days pauses its requests for 30 days |
| Proof reminder | once, 3 days before missing proof closes the review |

- Filing a report still never hides a review. Only a person can, and only while privacy or safety is at risk, or anyone could hide an honest review by picking "personal details".
- A changed review that was once live goes to a person, not straight back up.
- A moderator who hides a review names only what it shows ("a phone number"); both sides read the reason for every other decision, so it never names one side to the other.
- The public note names the rule, never the writer.
- Every public page carries cache tags: its listing, its category, or `lists` for pages that list many products. A review changing status, a listing's standing and a change to needs purge those tags. Only the public site's entry point caches, so the desk and the crons purge through it.

A listing's standing is live, suspended or no longer sold. Both of the last two keep the page open with a notice and its reviews, out of lists, search, sitemaps and badges, with no new reviews and no website button. Owners of a suspended listing get G19 with the reason. They appeal by replying to it: there is no appeal form for listings yet.

Needs are kept on the desk: up to 8 a category. Renaming keeps the address. A need that a reviewer has answered or a business has promised can't be deleted.

## Consequences

- G05 (the reviewer has answered) is folded into G04's 7-day promise and is not sent on its own. G07 goes to whoever filed the request, because the reviews module can't see a business's owners.
- C17 (moved to another product) and C18 (labelled) are not built.
- The review queue stays oldest first, without filters, so nobody picks which reviews to decide. The reports queue has filters: all, urgent, late, and business requests for seniors.
- Appeals for suspended listings need a person reading the Trust team's inbox.
