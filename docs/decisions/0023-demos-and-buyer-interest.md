# 0023. Demos book a real time without a calendar account, and buyer interest shows companies, never people

- Status: accepted
- Date: 2026-12-30
- Changes: Book a demo (B04), demo pages for both sides, Meetings (S08), My day (V01), Who gets requests (V02), Buyer interest (V03), outcomes (V04), emails H04 to H09 and H19, the privacy notice

## Context

Section 33 of the blueprint describes booked demos with Google and Outlook calendars, WhatsApp reminders, a price per held demo, and company interest matched from network addresses. None of those accounts exist yet, and matching addresses tells a business about people who never agreed to it. What needs no outside account is useful on its own: weekly hours, each host's own meeting link, emails with a calendar file, and interest from signed-in buyers who said yes. This builds on 0011: a demo is a request with a time.

## Decision

**Booking**

- A listing's demo hours are a week in one time zone, a length of 15, 30, 45 or 60 minutes, a notice of 2, 4, 24 or 48 hours, and up to 60 days off. Buyers book up to 30 days ahead. Without hours, or with no host ready, buyers get the request form as before.
- A host is ready with their own https meeting link, from a known video service or the business's proved domain, and a daily cap: 4 by default, 20 at most. The lead rules pick the host from those free at that time.
- Times are made in the business's zone and shown in the buyer's. A time that a clock change skips isn't offered. When a clock change repeats an hour, the first one counts.
- A demo holds every 15-minute quarter it covers in `demo_slots`, whose key is host and start. Booking locks the hosts' rows first. When two buyers pick one time, one books and the other is told, keeping what they typed.

**Emails and the link**

- One outbox event per email, so a failed send is tried again and the others aren't repeated. A version number drops an email about a time that has since moved.
- The meeting link is in no email and no calendar file. The Join button on the booking opens it, for the buyer and the host only, from 1 hour before until 1 hour after.
- A note left when cancelling is kept only encrypted, in the email waiting to go.

**After the demo**

- The host marks what happened within 24 hours. The buyer is asked 2 hours after the end. A demo counts as held when one side says so and the other doesn't say no within 7 days of the end. Nothing is charged.

**Requests**

- Working hours per business. A rule can pass a new request on after 15 working minutes without an answer, to the next person in its turn. When nobody is left, it waits unassigned. Accepting it stops this. A booked demo stays with its host.
- Each person can have a cap on new requests a day and on demos a day.

**Buyer interest**

- Asked once, on My requests. The answer starts as No and can change in the account at any time. Global Privacy Control counts as No.
- A visit is a person, a listing, a kind and a day. The kinds are the product page, pricing, alternatives, a comparison and a shortlist. The company is the domain of the buyer's work email. Free and disposable email domains never count, nor do the business's own people. Network addresses are never used.
- A company shows only after 3 or more visits from at least 3 people in 30 days, leaving out today. With 2, each colleague could tell who the other is. A company of one is never shown, because it would show exactly what its one person looked at.
- Strength counts each person's pricing, alternatives, comparison and shortlist once: High from 6, Medium from 3, else Low. A business sees the company and its strength, never who, how many or when.
- Visits go after 30 days, and all at once on No or when the account goes. They are in the buyer's download.

## Where this differs from the blueprint

- No Google or Outlook calendar, WhatsApp reminders, meeting types, or reply-time figures. They need outside accounts or data we don't keep.
- One calendar file to add instead of separate Google and Outlook buttons.
- The board says the meeting link is sent by email. It opens from the booking instead, so a forwarded email can't let anyone join.
- No price per demo and no billing line.
- Buyer interest shows the company domain and strength only: no size, place, names, counts, dates, CRM or assigning.
- Working hours can't depend on a state: NaiView uses countries only.

## Consequences

- Reminders, the question to the buyer and passing on run in the 5-minute job, so each can come up to 5 minutes late.
- A business with few signed-in buyers sees no companies until 3 people from one company look.
- A host on a video service that isn't on the list can add a link only on the business's own proved domain.
