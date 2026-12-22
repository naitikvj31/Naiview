# 0007. A Grievance Officer page anyone can use, decided by a trust lead

- Status: accepted
- Date: 2026-12-23
- Changes: blueprint section 63 (legal requests), Y07

## Context

India's IT Rules ask a site that hosts what people write to name a Grievance Officer, publish how to reach them, acknowledge a complaint within 24 hours and decide within 15 days. The DPDP Act asks the same for complaints about personal data, before a person goes to the Data Protection Board. Without this, NaiView can lose the protection the law gives a host for what its users write.

## Decision

- `/trust/grievance` is open to anyone, signed in or not. It asks what it is about, a link, what happened, a name and an email.
- The person gets a case number on the page and by email (B11) at once, which is the acknowledgement. The deadline is 15 days.
- On the desk, Legal and policy › Grievances is for trust leads. At launch that is the founder. Open cases are sorted by deadline and marked late after 15 days. The decision is emailed word for word (B12) with how to appeal to the Grievance Appellate Committee.
- The officer's name comes from `GRIEVANCE_OFFICER`. Production won't start without it.
- Name and email are encrypted. A case is deleted a year after its decision; open cases are never deleted. The audit log keeps the case number, never the person.
- One network may send 3 an hour and one email address gets at most 3 a day, so the form can't flood someone's inbox. Turnstile is asked for only when the site gets far more than usual, as on sign-in.

## Consequences

- The footer, privacy notice and terms link to it.
- The rest of Y07 (court orders, government notices, police requests, a second approver from Legal, hiding in India only, the transparency count) is not built.
- The founder must give the officer's name before launch.
