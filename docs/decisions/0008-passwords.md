# 0008. Passwords: Argon2id in plain JavaScript, a code before the first one

- Status: accepted
- Date: 2026-12-23
- Changes: blueprint section 43 (sign-in, passwords and identity)

## Context

Section 43 offers members and businesses a password next to email codes, stored as Argon2id. NaiView runs on Cloudflare Workers, which can't compile WebAssembly while running, so the usual fast Argon2 libraries don't load there. A password also adds a way in that a stolen session could use: whoever holds someone's signed-in browser could add a password and keep coming back after every device is signed out.

## Decision

- Hashes use Argon2id from `@noble/hashes` (plain JavaScript, no other packages) at OWASP's first setting: 19 MiB, 2 passes, 1 lane. One check takes about 70 ms of CPU.
- Adding a first password waits for an email code, like a data download (section 58). Changing or removing it needs the current password.
- New passwords are checked against Have I Been Pwned with a range query: only the first 5 characters of the SHA-1 leave NaiView, with padding. If the service can't answer, the password is refused for now, never accepted unchecked. Locally and in tests a short stand-in list is used, so nothing goes out.
- Wrong passwords are counted per email, account or not, so the answers and the pause look the same either way. After 3 the person check is asked (when Turnstile is on); after 5 password sign-in pauses for 15 minutes and, when the account has a password, its owner is emailed (A07). Codes keep working.
- A network may try 30 passwords in 15 minutes. The limit is checked before any hashing, so a flood can't use up CPU.
- Reset links work once, for 30 minutes, and a newer link ends older ones. The link goes out from the outbox after the page is answered, so the answer takes as long whether or not the email has an account.

## Consequences

- Password sign-in needs Cloudflare's Workers Paid plan ($5 a month): the free plan allows 10 ms of CPU a request, and one check takes about 70 ms.
- The Worker grew about 18 KiB gzip.
- Not built yet: the second step for business owners (authenticator app or passkey), checking saved passwords against new leaks (A08), passkeys, Google and LinkedIn sign-in, changing the sign-in email, and the super admin's rules screen (Z04).
