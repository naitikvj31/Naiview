# 0012. Member passkeys after an email code; “Secure my account” removes every way back in

- Status: accepted
- Date: 2026-12-23
- Changes: blueprint section 43 (sign-in, passwords and identity), screen P05

## Context

Section 43 offers members and businesses passkeys next to email codes and passwords. A passkey is the safest of the three: nothing to phish, nothing to leak. It also sends fewer emails than codes. But, like a password, a new passkey is a way in that a stolen session could add and keep. Until now “Secure my account” signed out every device but left a password in place, so someone who had added one could sign straight back in.

## Decision

- A new passkey works only after an email code (section 58), as a first password does. The browser makes it, the server checks it, and it waits in the confirmation until the code comes back.
- Passkeys must check the person (fingerprint, face, PIN or screen lock) and be discoverable, so sign-in needs no email: the device offers the passkeys it holds for NaiView and the one picked says whose account it is.
- No attestation is asked for: any authenticator the browser trusts is accepted, and no device details leave it.
- Up to 10 passkeys per account. Each is named after the browser and device it was made on; the account shows when it was added and last used.
- Challenges are single-use and live 5 minutes. The challenge's id rides in a Strict cookie, so a request from another site can't answer it. A network may try 30 passkey sign-ins in 15 minutes, counted before any checking.
- Adding and removing a passkey emails the owner (A15, A16) with a “Secure my account” link.
- “Secure my account” now also removes the password and every passkey, and A03 says what it removed.
- The passkey script loads only on the two pages with a passkey button; the sign-in page itself only gains a link.

## Consequences

- Someone who secures their account signs back in with an email code and adds their password or passkeys again.
- We keep the public key, the device name and the dates. The fingerprint, face and screen lock never leave the device.
- Staff passkeys stay separate: they live on the desk's own site and tables, and the desk accepts nothing else.
