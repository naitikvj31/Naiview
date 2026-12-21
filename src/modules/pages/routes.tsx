/** Content pages: how reviews are checked, guidelines, privacy, terms, privacy choices, security. */
import { Hono } from 'hono';
import type { Child } from 'hono/jsx';
import { type AppEnv, type Ctx, cachePublic, dropCookie, putCookie, readCookie } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { absUrl, render } from '../../views/render';
import { Alert, Button, Card, Crumbs, CsrfField } from '../../views/ui';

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

function page(c: Ctx, path: string, title: string, description: string, body: Child, index = true) {
  cachePublic(c, 3600);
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
      <Article crumbs="How we check reviews" title="How we check every review" lead="Every review is checked before anyone can see it. Here is what happens, in plain words.">
        <h2 class="h2">1. Who is writing</h2>
        <p class="p">Every reviewer signs in with a one-time code sent to their email. A work email at their company’s own domain, a LinkedIn profile or a document such as an invoice gives more proof that they really use the product.</p>
        <h2 class="h2">2. What they wrote</h2>
        <p class="p">We check that the review is about real use, has enough detail, and contains no contact details, links or copied text. Reviews that read like a sales pitch, or that were written for a reward without saying so, are held back.</p>
        <h2 class="h2">3. Signals of fake reviews</h2>
        <p class="p">We look at patterns, never at one thing alone: many reviews from one network or device in a short time, reviews from the business’s own staff, text that closely matches other reviews, and accounts that only ever praise one company. A person on our team reads anything unusual before it goes live.</p>
        <h2 class="h2">4. How ratings are worked out</h2>
        <p class="p">A product needs at least 3 published reviews before we show an average. Rankings use a weighted score: newer reviews and reviews with stronger proof of use count for a bit more, and products with only a few reviews are pulled toward the category average so one 5-star review can’t put a product at the top.</p>
        <Card>
          <h3 class="h3">What money can’t buy</h3>
          <p class="p">Businesses can pay for tools such as review invitations and analytics. They can never pay to remove an honest review, change a rating, or move up a ranking. Sponsored placements are always labelled “Sponsored”.</p>
        </Card>
        <h2 class="h2">5. Reporting a review</h2>
        <p class="p">Anyone can report a review they think is fake or breaks our guidelines. A person reviews every report. Businesses can reply to reviews publicly, but they can’t edit or hide them.</p>
      </Article>,
    ),
  );

  r.get('/trust/guidelines', (c) =>
    page(
      c,
      '/trust/guidelines',
      'Review guidelines for writers | NaiView',
      'What a good NaiView review includes, what isn’t allowed, and how to say you got a reward. Short, honest reviews from real users help everyone choose.',
      <Article crumbs="Review guidelines" title="Review guidelines" lead="Help other businesses choose well. Write about your own real use, in your own words.">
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
          <li>Copied text, or reviews written by AI on your behalf without your own experience.</li>
        </ul>
        <h2 class="h2">Rewards</h2>
        <p class="p">If anyone gave you something for writing (a gift card, a discount, a free month), say so on the form. The review can still be published and will be labelled. Hiding a reward is not allowed.</p>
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
          <li>Sign-in uses one-time codes; NaiView staff use passkeys only.</li>
          <li>Emails are stored encrypted; session tokens are stored only as secure hashes.</li>
          <li>All traffic uses HTTPS. Pages block inline scripts with a strict content policy.</li>
          <li>Certifications such as ISO 27001 and SOC 2 are planned, not yet held.</li>
        </ul>
        <h2 class="h2">Report a problem</h2>
        <p class="p">Email security@naiview.com with steps to reproduce. Please don’t access other people’s data or disrupt the service. We reply within 3 working days and won’t take legal action against good-faith research.</p>
      </Article>,
    ),
  );

  r.get('/privacy', (c) =>
    page(
      c,
      '/privacy',
      'Privacy notice: how NaiView uses your data | NaiView',
      'What NaiView collects, why, how long we keep it and your rights under India’s Digital Personal Data Protection Act. We never sell your data.',
      <Article crumbs="Privacy" title="Privacy notice" lead="What we collect, why, and your choices." draft>
        <h2 class="h2">What we collect</h2>
        <ul class="list">
          <li>Your email, to sign you in. Stored encrypted.</li>
          <li>What you write in reviews, and the details you choose to show (name, role, company size).</li>
          <li>Security signals such as a shortened IP address and a device cookie, used only to stop fake reviews and abuse.</li>
        </ul>
        <h2 class="h2">What businesses see</h2>
        <p class="p">Businesses see your review and the name style you chose. They never see your email, your device or our fraud signals.</p>
        <h2 class="h2">Visit tags</h2>
        <p class="p">When you click Visit website, NaiView may add tags (utm_source=naiview and a random visit id) to the link so the business can count visits from NaiView. The tags never include your name, email or account. You can turn them off on the privacy choices page.</p>
        <h2 class="h2">Your rights</h2>
        <p class="p">You can see, correct or delete your data, and withdraw consent, under India’s Digital Personal Data Protection Act, 2023. Email privacy@naiview.com.</p>
        <p class="p">
          <a href="/privacy/choices">Privacy choices</a>
        </p>
      </Article>,
    ),
  );

  r.get('/terms', (c) =>
    page(
      c,
      '/terms',
      'Terms of use for reviewers and businesses | NaiView',
      'The rules for using NaiView: writing reviews, managing a business listing, paid plans in USD with 18% GST for Indian GSTINs, and how disputes are handled.',
      <Article crumbs="Terms" title="Terms of use" lead="The rules for using NaiView." draft>
        <h2 class="h2">Reviews</h2>
        <p class="p">You own what you write. You give NaiView a licence to show it. Reviews must follow the review guidelines.</p>
        <h2 class="h2">Businesses</h2>
        <p class="p">Claiming a listing is free. Paid plans are billed in USD; Indian businesses with a GSTIN are charged 18% GST. No plan lets a business remove honest reviews or change rankings.</p>
        <h2 class="h2">Disputes</h2>
        <p class="p">These terms are governed by the laws of India.</p>
      </Article>,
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

  r.post('/privacy/choices', async (c) => {
    const body = await c.req.parseBody();
    if (body.tags === 'off') putCookie(c, NO_TRACK, '1', { maxAgeSec: 365 * 86_400, httpOnly: true, sameSite: 'Lax' });
    else dropCookie(c, NO_TRACK);
    return c.redirect('/privacy/choices?saved=1', 303);
  });

  return r;
}
