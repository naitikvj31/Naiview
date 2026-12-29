/** Content pages: how reviews are checked, guidelines, privacy, terms, privacy choices, security, how each role joins. */
import { Hono } from 'hono';
import type { Child } from 'hono/jsx';
import { type AppEnv, type Ctx, cachePublic, dropCookie, EDGE_TAG, putCookie, readCookie } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { absUrl, render } from '../../views/render';
import { Alert, Button, Card, Crumbs, CsrfField, LinkButton } from '../../views/ui';
import { ComingChanges, upcomingChanges } from '../notices';

const NO_TRACK = 'nv_notrack';

function Article(props: { crumbs: string; title: string; lead: string; draft?: boolean; children: Child }) {
  return (
    <div class="wrap wrap-narrow">
      <Crumbs items={[{ name: 'Home', href: '/' }, { name: props.crumbs }]} />
      <article class="prose stack">
        <h1 class="h1">{props.title}</h1>
        <p class="sub">{props.lead}</p>
        {props.draft ? (
          <Alert tone="warn" title="Draft">
            This page is a working draft. A lawyer will review it before NaiView opens to the public.
          </Alert>
        ) : null}
        {props.children}
      </article>
    </div>
  );
}

function page(c: Ctx, path: string, title: string, description: string, body: Child, index = true, tags: string[] = []) {
  cachePublic(c, 3600, tags);
  return render(c, { title, description, canonical: absUrl(c, path), robots: index ? 'index, follow' : 'noindex, follow' }, body);
}

export function pageRoutes() {
  const r = new Hono<AppEnv>();

  r.get('/trust/how-we-check', (c) =>
    page(
      c,
      '/trust/how-we-check',
      'How NaiView checks every review | NaiView',
      'Every review on NaiView is checked before it is published. See the checks we run, what proof of use means, and why payments never change rankings.',
      <Article crumbs="How we check reviews" title="How we check every review" lead="Nobody sees a review until we have checked it. Here is what we look at.">
        <h2 class="h2">1. Who is writing</h2>
        <p class="p">Every reviewer confirms their email with a one-time code, and the review says “Email confirmed”. They can also add an invoice or a screenshot. Only the moderator opens the file, and we delete it as soon as they decide. If it shows real use, the review says “Proof of use”.</p>
        <h2 class="h2">2. What they wrote</h2>
        <p class="p">It should describe real use in enough detail to help someone choose. We don’t accept contact details, links or copied text. If it reads like a sales pitch, or mentions a reward, we look closer.</p>
        <h2 class="h2">3. Signals of fake reviews</h2>
        <p class="p">People can’t review their own company’s products. Beyond that, no single sign decides. We notice several reviews of one product from the same network or device within days, text that closely matches another review, and forms filled in faster than anyone types. For now a person on our team reads every review before it goes live, whatever the checks say.</p>
        <h2 class="h2" id="counting">
          4. How ratings are worked out
        </h2>
        <ul class="list">
          <li>A product’s stars are the plain average of its published reviews. Each review counts once, with proof of use or without.</li>
          <li>An average shows from 3 reviews. A part’s average, the share who would recommend it and a feature’s thumbs show from 5 answers.</li>
          <li>“Would recommend” is the share who answered 9 or 10 out of 10.</li>
          <li>Helpful votes change only the order of reviews, never the stars.</li>
          <li>A business can’t hide or reorder reviews, see one before it’s published, or pay to change any number. It can ask us to remove one that breaks the rules, and a person decides.</li>
        </ul>
        <p class="p">For rankings, a review counts in full for its first year, half in its second, and a quarter after that. Stronger proof of use adds a little weight. Products with only a few reviews are pulled toward the category average, so one 5-star review can’t put a product at the top.</p>
        <Card>
          <h3 class="h3">What money can’t buy</h3>
          <p class="p">Businesses will be able to pay for tools such as review invites. They can never pay to remove an honest review, change a rating or move up a ranking. If we ever show a sponsored place, it will say “Sponsored”.</p>
        </Card>
        <h2 class="h2">5. Does it do the job?</h2>
        <p class="p">In each category we ask every reviewer the same few questions about what buyers need, such as “Works with Tally”. They answer works, doesn’t work, or didn’t need it. A count shows once 3 people have answered, and it always includes the people who said no.</p>
        <p class="p">A business can promise up to 3 of these. With 5 answers or more, the promise is kept if at least 80% say it works, partly kept from 50%, and not kept below that. A business can’t pay for a kept promise, and withdrawing one removes no answers.</p>
        <h2 class="h2">6. Reporting a review</h2>
        <p class="p">If a review looks fake or breaks our guidelines, report it. A person reads every report. Businesses can reply in public, but they can’t edit or hide a review.</p>
        <h2 class="h2">7. When we say no</h2>
        <p class="p">If we can’t publish a review, we tell its writer why, or ask for one change. They can appeal once within 30 days, and someone who wasn’t part of the first decision reads it.</p>
        <p class="p">
          Every six months we count the reviews we checked and removed, and why, in our <a href="/trust/transparency">transparency reports</a>.
        </p>
      </Article>,
    ),
  );

  r.get('/trust/guidelines', (c) =>
    page(
      c,
      '/trust/guidelines',
      'Review guidelines for writers | NaiView',
      'What to put in a good NaiView review, what isn’t allowed, and why we don’t publish reviews written for a reward.',
      <Article crumbs="Review guidelines" title="Review guidelines" lead="Write about something you’ve used yourself, in your own words. The next buyer is relying on it.">
        <h2 class="h2">A good review</h2>
        <ul class="list">
          <li>Is about a product or service you used yourself in the last 2 years.</li>
          <li>Says what you liked, what you didn’t, and the problem it solved, with examples.</li>
          <li>Matches your star rating. If you gave 2 stars, say why.</li>
        </ul>
        <h2 class="h2">Not allowed</h2>
        <ul class="list">
          <li>Reviews of your own company, your employer, or a competitor.</li>
          <li>Emails, phone numbers, links or anyone’s personal details.</li>
          <li>Hate, threats, or private information about named people.</li>
          <li>Copied text, or text an AI tool wrote about a product you haven’t used.</li>
        </ul>
        <h2 class="h2">Rewards</h2>
        <p class="p">We don’t publish reviews that someone paid for with a gift card, a discount or a free month. The form asks about this, so please answer honestly. If a business offers you something for a good review, tell us at trust@naiview.com.</p>
        <h2 class="h2" id="questions">
          Questions and answers
        </h2>
        <ul class="list">
          <li>Ask about a product or a category, and answer from what you use yourself.</li>
          <li>No advertising, and no links, emails or phone numbers.</li>
          <li>No hate, threats, or anyone’s personal details.</li>
          <li>If you work for the business, answer from its team on NaiView, so your answer shows as from the business. Don’t answer for a rival.</li>
          <li>You can post without your name if you have no product here and your account is 7 days old. Our moderators can still see who wrote it.</li>
          <li>Nothing posted here changes a product’s rating or rank.</li>
          <li>Anyone signed in can report a post. A moderator decides, and if a post comes down, its writer gets an email with the reason.</li>
        </ul>
      </Article>,
    ),
  );

  r.get('/trust/security', (c) =>
    page(
      c,
      '/trust/security',
      'Security at NaiView and reporting a problem | NaiView',
      'How NaiView protects accounts and data, and how to report a security problem. We answer every report and take no legal action over good-faith research.',
      <Article crumbs="Security" title="Security" lead="How we protect your account and data, and how to tell us about a problem.">
        <ul class="list">
          <li>Sign-in uses one-time codes, a password of at least 15 characters that we store only as an Argon2id hash and check against known leaks, or a passkey. NaiView staff use passkeys only.</li>
          <li>Downloading your data, deleting your account, adding a first password or adding a passkey needs a fresh code from your inbox, even when you’re signed in.</li>
          <li>When someone signs in to your account from a new browser, we email you, with a link that signs out every device.</li>
          <li>You can turn on two-step sign-in, with a passkey or an authenticator app, plus 10 backup codes. A new browser then needs it after the email code or password, and turning it off or removing a passkey asks for it again.</li>
          <li>A business’s owner can ask everyone on its team for two-step sign-in and limit how long they stay signed in. Business domains are proved with a DNS record. Each change needs the owner’s second step and is emailed to the owners.</li>
          <li>Emails and proof files are stored encrypted; session tokens are stored only as secure hashes.</li>
          <li>All traffic uses HTTPS. Pages block inline scripts with a strict content policy.</li>
          <li>Certifications such as ISO 27001 and SOC 2 are planned, not yet held.</li>
          <li>
            The companies that handle data for us are on our <a href="/trust/subprocessors">subprocessors</a> page.
          </li>
        </ul>
        <h2 class="h2">Found a security bug?</h2>
        <p class="p">
          Use our <a href="/trust/security/report">security report form</a>, or email security@naiview.com, with the steps to see it. Both are in our <a href="/.well-known/security.txt">security.txt</a>. We reply within 3 working days.
        </p>
        <ul class="list">
          <li>Use test accounts, never other people’s data.</li>
          <li>Don’t disrupt the service.</li>
          <li>We won’t take legal action against good-faith research within these rules.</li>
        </ul>
      </Article>,
    ),
  );

  r.get('/privacy', async (c) =>
    page(
      c,
      '/privacy',
      'Privacy notice: how NaiView uses your data | NaiView',
      'What NaiView collects, why, how long we keep it and your rights under India’s Digital Personal Data Protection Act. We never sell your data.',
      <Article crumbs="Privacy" title="Privacy notice" lead="What we collect, why, and your choices." draft>
        <ComingChanges what="This notice changes" items={await upcomingChanges(c.var.deps.db, 'privacy', c.var.deps.now())} />
        <h2 class="h2">What we collect</h2>
        <ul class="list">
          <li>Your email, to sign you in. Stored encrypted.</li>
          <li>If you add a password: only a scrambled version of it (Argon2id), which nobody at NaiView can read. To check a password isn’t in a known data leak, when you choose it and each time you sign in with it, we send Have I Been Pwned the first 5 characters of another scrambled version; the password itself never leaves NaiView.</li>
          <li>If you add a passkey: its public key, the browser and device it was made on, and when it was added and last used. Your fingerprint, face and screen lock stay on your device; we never see them.</li>
          <li>If you turn on two-step sign-in: the authenticator app’s secret, stored encrypted, and your backup codes, stored only as secure hashes. Both go when you turn it off.</li>
          <li>What you write in reviews, and the details you choose to show (name, role, company size).</li>
          <li>Any extra questions you answer on the review form. Only you and our moderators see your answers; the business sees totals, once 5 people have answered.</li>
          <li>Earlier versions of a review you edit. Only you and our moderators see them.</li>
          <li>If the review form stops you because you’ve used a product for under a month: which product, and when, so we can email you once 30 days later. It goes when that email does, or when you write the review.</li>
          <li>If you name a nominee: their name and email, until you remove them or they say no. If they ask us to act, what they send as proof, until we answer. Nominees ask from <a href="/account/privacy/act-as-nominee">this page</a>.</li>
          <li>A review you save as a draft, to finish later. Only you see it. It goes 30 days after you last save it, or when you send the review; we remind you once after 3 days unless you turn that off.</li>
          <li>Questions you ask and answers you write on product pages, under the name you chose, and the reports you send about them. Everyone sees the posts; only our moderators see who reported one.</li>
          <li>If a business claims your review is false, or a copyright notice takes part of it down: what you answer, and any file you add. Stored files are encrypted, and only our legal desk opens them.</li>
          <li>An invoice or screenshot, if you add one as proof of use. Stored encrypted; only the moderator reading your review can open it.</li>
          <li>A shortened IP address and a device cookie. We use them to stop fake reviews and abuse, and to count a website visit only once.</li>
          <li>The kind of network a review comes from, as Cloudflare reports it (for example a data centre or Tor). We don’t keep it; only the check’s result stays with the review.</li>
          <li>If you’re on a business’s team: a coded form of the network you open its business pages from, so a review of your own product from that network gets a person’s look.</li>
          <li>Only when sign-in is flooded with requests: Cloudflare Turnstile checks you’re a person, and Cloudflare sees your IP address and browser details for that check.</li>
          <li>If a business invites you to review its product: the first name and email it gave us, to send the invite. Stored encrypted.</li>
          <li>If a business’s own system tells us your order was delivered: your first name, email, order number, and the order’s value, item and country, so the business can ask you for a review once. Your name, email and order number are stored encrypted.</li>
          <li>Which reviews you voted helpful or not, and a coded form of the network and device you voted from, so many votes from one place count once.</li>
          <li>For each device you’re signed in on: its browser and system, the country it signed in from, when and how you signed in (email code, password or passkey) and a coded form of its network. You see them under Signed-in devices and Sign-in history, and can sign any out.</li>
          <li>A cookie with a short code for each account that signed in on your browser, so we can tell you when a browser we don’t know signs in. It holds no name or email.</li>
          <li>Your time zone (such as Asia/Kolkata), from your browser, or else from your country. A cookie holds it so pages show your own time, and we keep it on your account so our emails do too.</li>
          <li>The products you save to your shortlist, and your notes on them. No business sees them.</li>
          <li>Fixes you suggest to a listing, with the link you give. The business sees the suggestion and the link, never your name.</li>
          <li>If you ask a business for a demo or a pricing call: your name, your email, and the company, phone and message you add. Stored encrypted, and shared only with that business’s owners and admins, and a system of theirs they connect, after you tick the box.</li>
          <li>If you book a demo at a set time: the time, who hosts it, and whether it happened as you and the host each say. The host’s meeting link opens only for you and the host, from an hour before.</li>
          <li>If you host demos for a business: your meeting link, stored encrypted, and how many demos and requests you take a day.</li>
          <li>Only if you say yes to sharing your company’s interest: which products you look at while signed in (their page, pricing, comparisons, alternatives and shortlist saves), by day, with the domain of your work email. We never use your IP address for this, and note nothing if your browser sends Global Privacy Control.</li>
          <li>Only if you turn on a public profile: a page with your name as you show it, when you joined, and the reviews you wrote under that name. Search engines are asked not to list it, and turning it off takes it down at once.</li>
          <li>If you report a scam: what you wrote, and your email if you give it. Stored encrypted; only NaiView staff read it.</li>
          <li>If you report a security problem: what you wrote, the page you name, and your email if you give it. The email is stored encrypted; only our security team reads the report.</li>
          <li>If you ask about a Trust Map: the product, what you wrote and your work email. The email is stored encrypted; only NaiView staff read it, to reply to you.</li>
          <li>If you contact support: what you write on the case, any files you attach, the business and product it’s about, and your rating of our reply. Only NaiView staff read it.</li>
          <li>If you ask for an email before we add a subprocessor: your email, stored encrypted.</li>
          <li>If you speak for a business and NaiView’s sales team is in touch: your name, job title, work email or phone, where we got them, why we hold them and whether you agreed to emails or calls. Stored encrypted. Sales never sees who wrote a review or reviews that aren’t public, and has no say in any review.</li>
          <li>If you turn on NaiView news: that choice, and which issues we sent you, so nobody gets one twice.</li>
          <li>If you handle a business’s billing: the name, address, GSTIN and invoice email it bills under, and what you write when you change plans or ask for a refund. You type card and UPI details on the payment company’s own page; we never see them.</li>
        </ul>
        <h2 class="h2">What businesses see</h2>
        <p class="p">Businesses see your review and the name style you chose. They never see your email, your device or what our checks found, unless you send them a request for a demo or a pricing call. If you share your company’s interest, a business sees your work email’s domain and High, Medium or Low, only once 3 or more people from it said yes and looked, and never who, how many or when; a company of one is never shown. A business that invited you also sees whether you opened the invite and whether a review came from it.</p>
        <h2 class="h2">What NaiView staff see</h2>
        <p class="p">Support and our Trust team can find your account by your name or your exact email address. They see the address partly hidden, and each search and action is logged. If an account breaks our rules, a trust lead can lock it: you then see why, and can still download or delete your data. You can appeal a lock once within 30 days, and a trust lead who didn’t lock it decides. Two trust leads together can ban an account for fake reviews, threats or abuse, pretending to be someone else, or breaking the rules again and again. You then can’t sign in; to get a copy of your data or delete it, email privacy@naiview.com. We send a link to your account’s own address first, to check it’s you. Your copy comes the same way, as a link that works once and that staff can’t open, and a second person on our team approves a deletion. You can appeal a ban once within 30 days, and a trust lead who had no part in it decides. On a support case, support sees your address partly hidden too; showing it in full needs a written reason, and is logged. Support can see a business account only when one of its owners allows it, for up to 72 hours and view only; they see names and roles, never addresses, and every page they open is listed for the owners.</p>
        <h2 class="h2">Companies that help us</h2>
        <p class="p">
          A few companies handle data for us, like the one that sends our emails. Our <a href="/trust/subprocessors">subprocessors</a> page names them, and you can get an email before we add one.
        </p>
        <h2 class="h2">Courts, police and government</h2>
        <p class="p">We share your data only with police or a court that sends a valid order, and only what it asks for. Two people on our legal desk check each order first. A notice from India’s government hides a review only in India; people elsewhere still see it. If a court or the government orders a review down or hidden, we tell its writer how to contest it, unless the order forbids telling them.</p>
        <h2 class="h2">How long we keep it</h2>
        <ul class="list">
          <li>Sign-in codes: about an hour after they are used or expire. Password reset links and counts of wrong passwords: a day. Passkey requests: about an hour after they expire. A sign-in waiting for its second step: 10 minutes. A two-step setup you didn’t finish: a day.</li>
          <li>Proof files: until the moderator decides, and never more than 30 days.</li>
          <li>Notifications in your account: 6 months.</li>
          <li>Legal requests, with the review numbers they name: 3 years after the case ends.</li>
          <li>What you send our legal desk about a claim or a copyright notice, and what the part we took down said: 3 years after the case ends, even if you delete the review or your account, because the case may still be challenged. We delete any file you add once we decide, or sooner if you delete the review or your account, and never keep it over a year.</li>
          <li>The email of someone who sends a copyright notice: a year after the case ends. Their name and what they wrote: 3 years after it ends.</li>
          <li>A note that part of your review is down after a copyright notice: until it goes back up or you delete your account, 3 years at most.</li>
          <li>Support cases: 2 years after they close.</li>
          <li>Files you attach to a support case: until the case closes, 90 days at most. We keep only the file, never its name.</li>
          <li>Support access to a business, and the pages support opened: 1 year.</li>
          <li>Records of signed-in devices: 30 days after the session ends.</li>
          <li>A business team’s networks: 30 days after the team last used them.</li>
          <li>A note that our team checked a shared network or device and found it ordinary, like an office or a college: 60 days.</li>
          <li>Helpful votes: until you take them back or delete your account. The network and device of a vote: 30 days after you last changed it.</li>
          <li>Reviewer badges: while their rule holds, until you delete your account.</li>
          <li>The known-browser and time zone cookies: one year in your browser.</li>
          <li>The time zone on your account: until it changes or you delete your account.</li>
          <li>Your shortlist and notes: until you remove them or delete your account.</li>
          <li>Fixes you suggest: kept for the listing’s history, but no longer linked to you once you delete your account.</li>
          <li>A request to a business: your details, and any note the business wrote about you, until you withdraw it, delete your account, or a year passes. The business keeps that a request came, and what it did with it. What it copied into its own tools is up to the business.</li>
          <li>A booked demo: its time and what each side said, as long as the request it belongs to. Your details go with the request.</li>
          <li>A host’s meeting link: until they remove it or leave the team.</li>
          <li>Company interest: each visit for 30 days, and all of them at once when you say no or delete your account.</li>
          <li>Scam reports: one year.</li>
          <li>Security reports: one year after we close them. Your email: 30 days after we close it.</li>
          <li>Trust Map questions: one year.</li>
          <li>Your email for subprocessor news: until you unsubscribe. If you don’t confirm it within 3 days, we delete it.</li>
          <li>Which NaiView news emails we sent you: 30 days.</li>
          <li>Sales contacts: 30 days if you haven’t agreed to hear from us. Otherwise until 180 days pass with nothing new, or 90 days after the business decides. Our notes on the business: until 2 years pass with nothing new. If you ask us to stop, we delete your details and keep only a coded form of your email and phone, so nobody adds you again.</li>
          <li>Grievances: your name, email and complaint, until one year after our decision.</li>
          <li>An appeal against a locked account: until one year after our decision, or until you delete your account.</li>
          <li>A ban, with your appeal against it: while the ban stands, then one year after it is lifted. A ban our team asked for but didn’t approve: one year. Both go when you delete your account; if your appeal against a ban is still open on that day, we decide it first.</li>
          <li>Your reviews: until you delete one from My reviews, or delete your account. A deleted review goes with its reply, votes and proof; our log keeps only that it was deleted, its product and its stars.</li>
          <li>Earlier versions of your reviews: as long as the review, and erased with your account even if you keep the review up.</li>
          <li>Questions and answers: until a moderator removes them or you delete your account. If you keep your reviews up, your questions and answers stay too, under the name “Former member”. A removed post stays with our moderators until you delete your account.</li>
          <li>Questions and categories you follow: until you stop following, the question comes down, or you delete your account.</li>
          <li>Your votes on community polls: until the question comes down or you delete your account. Readers see only totals, from 5 votes.</li>
          <li>A copy of your data you download: 7 days. If you can’t sign in and we email you a link: 2 days, or until you download it.</li>
          <li>Privacy requests you send us, and our answers: one year after we answer, or until you delete your account.</li>
          <li>Review invites: the name and email a business gave us, until 30 days after the invite ends. If you stop invites, we keep only a hash of your email, so no business can invite you again.</li>
          <li>An order a business told us about: your name and email until you’re asked for a review or won’t be, 60 days at most. The order’s number and facts, and a hash of your email that stops a second ask about the same product: 90 days.</li>
          <li>Tax invoices and credit notes, with the business name, address and GSTIN on them: 8 years after the financial year they were issued in, because the law requires it, even after you delete your account. They hold no email.</li>
          <li>A business’s other billing details: until the last person who handles its billing deletes their account. What you write when you change plans or ask for a refund: one year. Who asked for a refund: one year, or until you delete your account.</li>
          <li>Your account: until you delete it. We erase it 30 days after you ask, and you choose whether your published reviews stay up under the name “Former member”.</li>
          <li>Backups: encrypted copies of our database are kept for 30 days, so an erased account leaves them within 30 days of its erasure.</li>
        </ul>
        <h2 class="h2">Visit tags</h2>
        <p class="p">When you click Visit website, NaiView may add tags (utm_source=naiview and a random visit id) to the link so the business can count visits from NaiView. The tags never include your name, email or account. You can turn them off on the privacy choices page.</p>
        <h2 class="h2">Your rights</h2>
        <p class="p">
          India’s Digital Personal Data Protection Act, 2023 lets you see, correct or delete your data and withdraw your consent. Download a copy or delete your account from{' '}
          <a href="/account/privacy">Your data and privacy</a>. For anything else, email privacy@naiview.com.
        </p>
        <h2 class="h2">Complaints</h2>
        <p class="p">
          Write to our <a href="/trust/grievance">Grievance Officer</a>. You get a case number at once and a decision within 15 days. If you’re not happy with how we handled your personal data, you can then complain to the Data Protection Board of India.
        </p>
        <h2 class="h2">Changes</h2>
        <p class="p">We email every active account at least 30 days before this notice changes, and show the change on this page until then.</p>
        <p class="p">
          <a href="/privacy/choices">Privacy choices</a>
        </p>
      </Article>,
      true,
      [EDGE_TAG.policies],
    ),
  );

  r.get('/terms', async (c) =>
    page(
      c,
      '/terms',
      'Terms of use for reviewers and businesses | NaiView',
      'The rules for using NaiView: writing reviews, managing a business listing, paid plans in USD with 18% GST for Indian GSTINs, and how disputes are handled.',
      <Article crumbs="Terms" title="Terms of use" lead="The rules for using NaiView." draft>
        <ComingChanges what="These terms change" items={await upcomingChanges(c.var.deps.db, 'terms', c.var.deps.now())} />
        <h2 class="h2">Reviews</h2>
        <p class="p">You own what you write. You give NaiView a licence to show it. Reviews must follow the review guidelines.</p>
        <h2 class="h2">Businesses</h2>
        <p class="p">Claiming a listing is free. Paid plans are billed in USD; Indian businesses with a GSTIN are charged 18% GST. No plan lets a business remove honest reviews or change rankings.</p>
        <h2 class="h2">Disputes</h2>
        <p class="p">These terms are governed by the laws of India. Complaints go to our <a href="/trust/grievance">Grievance Officer</a>, who decides within 15 days.</p>
        <h2 class="h2">Changes</h2>
        <p class="p">We email every active account at least 30 days before these terms change, and show the change on this page until then.</p>
      </Article>,
      true,
      [EDGE_TAG.policies],
    ),
  );

  r.get('/privacy/choices', (c) => {
    const off = readCookie(c, NO_TRACK) === '1';
    const gpc = c.req.header('sec-gpc') === '1';
    const saved = c.req.query('saved') === '1';
    c.header('Cache-Control', 'private, no-store');
    return render(
      c,
      { title: 'Privacy choices for visit tags | NaiView', robots: 'noindex, follow', description: 'Choose whether NaiView adds visit tags when you open a business’s website from a review page.' },
      <Article crumbs="Privacy choices" title="Privacy choices" lead="Choose whether NaiView adds visit tags when you open a business’s website.">
        {saved ? <Alert tone="ok" role="status">Saved. Visit tags are {off ? 'off' : 'on'} in this browser.</Alert> : null}
        {gpc ? <Alert tone="info">Your browser sends Global Privacy Control, so visit tags are already off.</Alert> : null}
        <Card>
          <h2 class="h2">Visit tags</h2>
          <p class="p">
            Visit tags are now <strong>{off || gpc ? 'off' : 'on'}</strong>. They tell a business that a visit came from NaiView. They never include your name, email or account.
          </p>
          <form method="post" action="/privacy/choices">
            <CsrfField token={csrfToken(c)} />
            <input type="hidden" name="tags" value={off ? 'on' : 'off'} />
            <Button kind="secondary">{off ? 'Turn visit tags on' : 'Turn visit tags off'}</Button>
          </form>
        </Card>
      </Article>,
    );
  });

  r.get('/join', (c) => {
    const host = new URL(absUrl(c, '/')).host;
    const roles: { name: string; does: string; rows: [string, Child][]; action: Child }[] = [
      {
        name: 'Buyer or reviewer',
        does: 'Compare products, save shortlists and write reviews.',
        rows: [
          ['Sign up with', 'A 6-digit email code, a password or a passkey'],
          ['We check', 'Your email for every review. Add an invoice or a screenshot to earn “Proof of use”.'],
          ['You land on', 'Your account'],
        ],
        action: <LinkButton href="/signin?as=member">Join as a reviewer</LinkButton>,
      },
      {
        name: 'Business owner or marketer',
        does: 'Claim your page, invite customers to review and reply in public.',
        rows: [
          ['Sign up with', 'An email at your company’s domain, with a code, a password or a passkey'],
          ['We check', 'The email domain matches your website. A person checks each new listing.'],
          ['You land on', 'Business dashboard'],
        ],
        action: <LinkButton href="/business/claim">Claim your business</LinkButton>,
      },
      {
        name: 'Agency',
        does: 'Look after client businesses: invites, replies and reports, as each client allows.',
        rows: [
          ['Sign up with', 'An email at your agency’s own domain, with two-step sign-in on'],
          ['We check', 'Your website is your email’s domain. Each client says yes, task by task.'],
          ['You land on', 'Agency workspace'],
        ],
        action: <LinkButton href="/business/agency">Set up your agency</LinkButton>,
      },
      {
        name: 'Developer',
        does: 'Show reviews on your site and build on the API.',
        rows: [
          ['Sign up with', 'Your business account. An owner or admin makes the keys.'],
          ['We check', 'Each key belongs to one business, and can be stopped at any time.'],
          ['You land on', 'NaiView API'],
        ],
        action: <LinkButton href="/developers">Read the API guide</LinkButton>,
      },
      {
        name: 'NaiView team',
        does: 'Check reviews and help businesses.',
        rows: [
          ['Sign up with', 'An invite from a NaiView admin, then 2 passkeys. No passwords.'],
          ['We check', 'The admin picks each person’s roles. Staff never sign in on this site.'],
          ['You land on', 'The NaiView desk'],
        ],
        action: <p class="small">Invite only. Nobody from NaiView will ever ask you for a sign-in code.</p>,
      },
    ];
    const glance = [
      ['Buyer or reviewer', host, 'Email code, password or passkey', 'After 30 days'],
      ['Business', `${host}/business`, 'Work email code, password or passkey', 'After 30 days'],
      ['Agency', `${host}/business/agency`, 'Work email, with two-step sign-in', 'After 30 days'],
      ['NaiView team', 'A separate desk site', '2 passkeys only', 'After 12 hours, or 30 idle minutes'],
    ];
    return page(
      c,
      '/join',
      'Join NaiView: pick your role | NaiView',
      'Join NaiView as a reviewer or claim your business. See how each role signs in, what we check and where you land.',
      <div class="wrap stack stack-lg">
        <Crumbs items={[{ name: 'Home', href: '/' }, { name: 'Join NaiView' }]} />
        <div class="stack-sm">
          <h1 class="h1">Join NaiView</h1>
          <p class="sub">Pick who you are. Each role has its own checks and its own home. One sign-in can hold more than one role.</p>
        </div>
        <div class="cards">
          {roles.map((r) => (
            <Card>
              <h2 class="h3">{r.name}</h2>
              <p class="p">{r.does}</p>
              <dl class="stack">
                {r.rows.map(([k, v]) => (
                  <div>
                    <dt class="small">{k}</dt>
                    <dd class="p strong">{v}</dd>
                  </div>
                ))}
              </dl>
              {r.action}
            </Card>
          ))}
        </div>
        <h2 class="h2">Sign-in at a glance</h2>
        <div class="tbl-wrap">
          <table class="tbl tbl-cards">
            <thead>
              <tr>
                <th scope="col">Role</th>
                <th scope="col">Where</th>
                <th scope="col">Sign in with</th>
                <th scope="col">Session ends</th>
              </tr>
            </thead>
            <tbody>
              {glance.map(([role, where, how, ends]) => (
                <tr>
                  <td>{role}</td>
                  <td data-label="Where">{where}</td>
                  <td data-label="Sign in with">{how}</td>
                  <td data-label="Session ends">{ends}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p class="p">A reviewer can also be on a business’s team with the same sign-in. The roles stay apart: nobody can review, vote on or report a product of a business whose team they’re on.</p>
      </div>,
    );
  });

  r.post('/privacy/choices', async (c) => {
    const body = await c.req.parseBody();
    if (body.tags === 'off') putCookie(c, NO_TRACK, '1', { maxAgeSec: 365 * 86_400, httpOnly: true, sameSite: 'Lax' });
    else dropCookie(c, NO_TRACK);
    return c.redirect('/privacy/choices?saved=1', 303);
  });

  return r;
}
