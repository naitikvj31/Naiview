# 0018. A new email is proved by code, then waits, and the old address can cancel it

- Status: accepted
- Date: 2026-12-23
- Changes: Your account › Email (part of P05 and U02), emails A09 to A12, the desk's person page

## Context

Members could not move their account to a new email. A reviewer who changes jobs loses access to the work address the account was made with, and their reviews and badges with it. The emails for a change (A09 to A12) were designed but not sent.

A change of email is also the quickest way to steal an account: whoever controls the address controls the account, because codes go there. Someone who gets into a signed-in browser for a few minutes must not be able to take the account for good.

## Decision

- The new address gets a 6-digit code (A10). Nothing changes until it comes back. Whether another account already uses the address is said only after the code, so the form can't be used to find out who has an account.
- After the code, the change waits 72 hours, or 96 when the browser asking signed in to the account for the first time (the same "new browser" test as the sign-in alert, A02). The old address gets A09 with a signed link to cancel. The link needs no sign-in and works only while that change waits.
- Cancelling from that link also signs out every device: the old address says it didn't ask, so someone else did. Cancelling from Your account doesn't.
- "Secure my account" and a lock from the Trust desk cancel a waiting change. A change waits one at a time, and can't start while a delete is waiting.
- When the wait ends (hourly), codes and emails go to the new address, every device is signed out, and unused password reset links stop working. Both addresses get A11. If someone signed up with the new address meanwhile, the change is cancelled instead (A12).
- Staff can't skip the wait. The desk shows a waiting change with its new domain only, like the current address.
- No step-up code from the old address. That would lock out the main case: someone who has already lost the old work inbox but is still signed in. The wait and the cancel link protect them instead.

## Consequences

- Someone who loses the old address and every signed-in browser still can't get back in. Account recovery (J09) needs a second way to reach the person, such as a phone number, and isn't built. A11 tells the old address to write to security@naiview.com, and the Trust team can lock the account while they check.
- A change finishes up to an hour after its wait ends, at the next hourly run.
- Ended changes, which hold both addresses encrypted, are deleted 30 days after they end.
