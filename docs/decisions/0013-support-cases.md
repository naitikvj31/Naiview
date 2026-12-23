# 0013. Support cases: signed in only, a reply time we keep, contact hidden from the desk

- Status: accepted
- Date: 2026-12-23
- Changes: blueprint sections 72 (support tickets) and 73 (the support desk), screens H02, H03 and H04, emails J01 to J08, J12 and J13

## Context

Until now the help center ended at support@naiview.com, an inbox nobody reads yet. Sections 72 and 73 ask for real support: a form, a case number, a reply time, a desk for the team and a way to escalate. A support form is also an easy target. Anyone could use it to make NaiView email a stranger, or paste a card number or a one-time code into it. And a support agent sees the person's contact details, which is the step most scams start from.

## Decision

- Only signed-in people can open a case. Every case belongs to an email address someone has already proved they own, so the form can't be used to send mail to anyone else.
- The form asks who you are writing as: a reviewer, or one of your businesses. Each gets its own topics. A business picks the product. Billing is left out because it isn't built yet.
- Next to the form, help articles that answer the common questions for reviewers or businesses. Without a script, the list can't change with the topic. Reviewers are pointed to “Is this really NaiView?” for scams, since it is the quickest way to report one.
- Card numbers (checked with the Luhn test), passwords and codes are refused before the case is saved. Every page says support never asks for them.
- Reply time: 2 working days (Monday to Friday, team time). Three urgent reasons get 2 hours: someone else got into my account, NaiView is down for my whole team, my widget shows wrong reviews on my live site. The widget reason is only for businesses. The person sees the time in their own zone, and the first email (J01) says it.
- Statuses are open, waiting on you, solved and closed.
  - When the person answers, a waiting case opens again.
  - A solved case can be reopened for 7 days.
  - A waiting case gets a reminder after 3 days (J04) and closes 7 days after that, 10 in all. Section 72 says 7 days in all; the J04 email was designed with 3 plus 7, and the code follows the email.
  - A solved case asks for a rating after a day (J07) and closes after 7.
- If we miss the reply time, the person can ask a manager once. Their case then says “With a manager”, and it shows under “Manager asked” on the desk.
- The desk is for support and trust leads.
  - The queue puts urgent cases first, then the soonest reply time. Filters: open, urgent, late, manager asked, mine, waiting, solved and closed. It shows the median first-reply time and the average rating.
  - Agents can start from four saved replies.
  - Each reply says what happens next: keep it open, wait on the customer, or solved. A reply that asks for a password or code is refused.
  - Internal notes only staff see. They send no email and don't change the reply time. They are in the person's data download, so staff write them as if the person could read them.
  - A case can be passed to Security, Billing, Trust, Engineering or Legal, and the person is told who has it (J08). An account takeover can only go to Security, and only after that can it be marked solved.
- The desk shows a partly hidden email address. Showing it in full needs a written reason, which is logged.
- An agent is emailed when their customer replies (J12) and an hour before a reply is due (J13).
- Limits: 5 new cases a day per account and 20 replies an hour.
- Closed cases are deleted after 2 years. Cases are included in the data download and deleted when the account is deleted.

## Consequences

- Someone who can't sign in can't write to support. For now that person uses the Grievance Officer page or the “Is this really NaiView?” report, and neither needs an account.
- A team in “Pass to a team” is only a label for now. The case stays in the support queue, because no team has its own queue yet.
- Not built: attachments, WhatsApp, call back, “That solved it” on the form, linking a new ticket to an old number, the manager's 4-hour reply time, support access to a dashboard (Y05), assigning a case (J11), handing cases over (J14), a support lead copy of J13, rewards and billing topics, and refunds.
