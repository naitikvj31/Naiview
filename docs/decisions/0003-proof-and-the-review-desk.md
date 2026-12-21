# 0003. Proof of use and the review desk

- Status: accepted
- Date: 2026-12-21
- Changes: blueprint proof of use (section 9), moderation (section 26), appeals (section 27)

## Context

A review means more when its writer shows they use the product. But an invoice holds names, prices and bank details, and nobody wants a website to keep it. Someone also has to read every review at launch.

## Decision

A reviewer can attach one file. One moderator opens it, says what it shows, and decides. The decision deletes the file. The review keeps a label, never the file.

| Rule | Value |
| --- | --- |
| Files | PDF, JPG, PNG or WebP, known by their first bytes, up to 5 MB, no password |
| Who can open one | the moderator holding that review; each opening goes in the audit log |
| When it is deleted | with the decision; a day after an unsent form; 30 days at the most |
| A review taken from the queue | is that person's for 30 minutes |
| Each review is decided | within 24 hours |
| Seniors decide | risk above 60, a moderator's question, and every appeal |
| To change a review, to add proof | 30 days, 14 days |
| An appeal | once, within 30 days, answered in 5 working days by someone else |

- The reviewer isn't asked what kind of file it is. The moderator says so, because they see it.
- Every file has its own key. The key sits encrypted in the database and the file in a separate store (R2 in production), so neither is any use alone. The database row goes in the same transaction as the decision, and the file with an outbox event that retries.
- The file name is never kept: names often hold personal details.
- A review with proof always waits for a person.
- Before a "no" is sent, the moderator reads the exact email.
- Turning an appeal down keeps the first decision, so a change that was asked for can still be made.

## Consequences

- Production needs a private R2 bucket, `naiview-proofs`, with a rule that deletes anything older than 31 days as a second safety net.
- Forms that take a file accept 5.5 MB, and only from someone signed in. Every other form still stops at 64 KB.
- Reports on published reviews don't have a queue yet.
