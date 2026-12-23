# 0017. The status page says only what the team posts, and maintenance can't hide an outage

- Status: accepted
- Date: 2026-12-23
- Changes: screen Q03 (NaiView status), and the status line on H01 (help center)

## Context

The design puts the status page on a separate host and checks NaiView from three cities every minute. Neither exists before launch: there is one Cloudflare account to come, and no outside monitor. A page that claims checks it doesn't run would mislead the people it is for.

## Decision

- The page runs on NaiView. It says the team posts each problem as soon as they find it, and that if the page won't open, NaiView is down.
- Admins and trust leads post problems and maintenance from the desk. Every post, update, fix and review is in the audit log.
- Only parts that exist are listed. Payments and the API are added when they are built.
- Down and partly down count against uptime. Slower than usual and planned maintenance don't. Uptime rounds down, so any outage shows below 100%.
- Maintenance must be posted at least 24 hours ahead and may last 12 hours at most. Work that can't wait is posted as a problem and counts.
- Each fixed problem gets a written review within 5 working days. The desk marks it due, then late.
- Times follow the visitor's zone, like the rest of NaiView. The feed is in UTC so the edge can keep one copy.

## Consequences

- An outage of the whole site also takes the page down. A separate host and outside checks should come with the live accounts; the page's "How we know" line changes then.
- No email or webhook updates yet. The Atom feed needs no sign-up and holds no personal data.
- For the first 90 days after launch, the days before it show as working. A launch date in the settings would grey them out; it isn't worth adding before there is one.
