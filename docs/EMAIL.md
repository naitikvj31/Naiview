# Sending real email (Amazon SES)

The site sends through Amazon SES (`src/platform/mail.ts`). Production won't start without the three SES settings, because without email nobody can sign in.

## One-time setup

1. **Region.** Use Asia Pacific (Mumbai), `ap-south-1`.
2. **Two domains, verified with Easy DKIM.** `naiview.com` for most email, and `invite.naiview.com` for review invites, so a business's invites can never hurt the delivery of sign-in codes. SES gives 3 CNAME records for each; add them in Cloudflare DNS with the proxy off.
3. **MAIL FROM domain.** Set `mail.naiview.com` on `naiview.com` and `mail.invite.naiview.com` on `invite.naiview.com` (it must sit under its own identity), and add the MX and SPF records SES shows. SPF then matches the sender's domain, which DMARC needs.
4. **DMARC.** A TXT record at `_dmarc.naiview.com`: start with `v=DMARC1; p=none; rua=mailto:dmarc@naiview.com`, and after two clean weeks change `p=none` to `p=quarantine`.
5. **Bounces and complaints.** In SES's suppression list settings, turn on the account-level list for both bounces and complaints. SES then stops mail to those addresses by itself.
6. **Leave the sandbox.** Request production access. Describe the mail: sign-in codes, review status, business notices, and review invites, each invite with a one-click stop and no more than 2 per person in 30 days.
7. **A key for the site.** An IAM user `naiview-worker` whose only policy allows `ses:SendEmail` and `ses:SendRawEmail` on the two identities. Make an access key, then:

   ```
   wrangler secret put SES_ACCESS_KEY_ID
   wrangler secret put SES_SECRET_ACCESS_KEY
   ```

   and add `SES_REGION = ap-south-1` to the vars in `wrangler.jsonc`. Replace the key every 90 days.
8. **Optional:** a configuration set named `naiview` (set `SES_CONFIGURATION_SET`) to see delivery numbers in SES.

## Senders

| Address | What it sends |
| --- | --- |
| account@naiview.com | Sign-in codes, account and privacy |
| security@naiview.com | Security notices |
| trust@naiview.com | Reviews, reports and decisions |
| invites@invite.naiview.com | Review invites, as "NaiView for {business}" |
| hello@, team@, billing@, support@, grievance@naiview.com | Business, team, billing, support and legal notices |

Replies to these addresses need inboxes (Google Workspace or forwarding) before launch.

## Before the first real send

Send one email to each SES mailbox simulator address: `success@simulator.amazonses.com`, `bounce@simulator.amazonses.com` and `complaint@simulator.amazonses.com`. The bounce and complaint addresses should then show on the suppression list.
