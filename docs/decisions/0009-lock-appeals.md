# 0009. Appeals against a locked account: one per lock, never upheld by the person who locked it

- Status: accepted
- Date: 2026-12-23
- Changes: blueprint section 27 (appeals), screens O03 and J10

## Context

A trust lead can lock a member's account (Z03). Until now the locked page only said to write to support@naiview.com, an inbox nobody has set up yet. Nothing was emailed when an account was locked. Reviews already have one appeal each, decided by someone who didn't make the first decision. Accounts had no appeal at all.

NaiView starts with one trust lead, the founder. A rule that nobody decides an appeal against their own decision would then leave every lock appeal waiting, with no answer, past its deadline.

## Decision

- Locking emails the person the reason as written and a link to appeal (B13).
- One appeal per lock, within 30 days of it. A new lock allows a new appeal. The appeal page shows the reason and asks what we got wrong (20 to 1,000 characters).
- A trust lead decides within 5 working days, and the answer is emailed word for word: B15 when it is unlocked, B20 when it stays locked. That answer is final.
- The trust lead who locked the account may unlock it, but can't keep it locked. Reversing your own decision is always fair; upholding it is not. Unlocking from the person's page answers an open appeal too.
- The desk's Appeals page (O03) lists review appeals for senior moderators and trust leads, and appeals against a lock for trust leads, soonest deadline first.
- Appeals are kept a year after the decision, or until the account is deleted, and are in the person's data download.

## Consequences

- While the founder is the only trust lead, an appeal they disagree with can't be decided. Add a second trust lead before the first lock you might want to keep.
- A locked person's published reviews stay up. J10 says they are hidden while the lock is checked; the desk removes them one by one, each with a public note, until the founder decides otherwise.
- Two new emails, B19 (appeal received) and B20 (still locked). B13 and B15 now describe a lock with no end date instead of a suspension until a date.
