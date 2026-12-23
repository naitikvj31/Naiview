# 0019. A security incident lives on one desk page, and can't close while someone is owed a notice

- Status: accepted
- Date: 2026-12-23
- Changes: Desk › Control › Security incidents (X06), for admins and trust leads

## Context

India's CERT-In directions of April 2022 ask for a report within 6 hours of noticing a cyber incident. The DPDP Rules ask for a notice to the Data Protection Board and to the people affected by a personal data breach, with a full report to the Board within 72 hours. The GDPR asks for 72 hours too when EU residents are hit, and the UK's rule is the same. A solo team in the middle of an incident can miss a clock it doesn't see.

The public status page (Q03) already says what members notice. It must not carry the cause, the network involved or who is working on it.

## Decision

- Each incident gets a number (INC-0042), a severity from SEV1 to SEV4 with the blueprint's meanings, a state (open, contained, closed) and a timeline. Staff add steps with the time they happened, up to 7 days back.
- The CERT-In clock runs from when someone noticed, which the opener enters, not from when the page was saved.
- "Was personal data breached?" starts as "Not known yet". Yes starts the Board and EU or UK clocks from that moment, or from when it was noticed if it was known at the start. No closes those rows.
- Every row is settled once: "We told them", with when and how, or "Not needed", with why. A second person can't settle it again. Telling businesses through the status page is optional.
- It can't close until it is contained, the breach question is answered and every legal row is settled. SEV1 and SEV2 also need a blameless review of at least 40 characters, due 5 days after containment.
- The page drafts the CERT-In report text in India time from the record. It doesn't send it: CERT-In publishes its reporting method and form on cert-in.org.in and may change them, so a person sends it and records it.
- Every change writes the audit log. Records hold what the team wrote and staff names, no member data; the forms ask for counts, not names. Closed incidents are deleted 3 years after closing.

## Consequences

- The clock deadlines and the "approx." 72-hour rule need a lawyer's check before launch, as the page says.
- Nobody is paged when a clock runs low: the desk menu shows the number of open incidents, and the page shows hours left. Paging waits for outside monitoring.
- Incidents found more than 7 days late can't be backdated further; the summary should say when it really started.
