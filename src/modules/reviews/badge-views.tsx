/** How reviewer badges are earned (section 49): the public rules page. */
import { Card, Crumbs } from '../../views/ui';
import { BADGE_RULES } from './domain';
import { REVIEWER_BADGES } from './tables';

export function BadgesPage() {
  return (
    <div class="wrap wrap-narrow">
      <Crumbs items={[{ name: 'Home', href: '/' }, { name: 'Reviewer badges' }]} />
      <article class="prose stack">
        <h1 class="h1">Reviewer badges</h1>
        <p class="sub">Badges show buyers how someone has reviewed over time. They follow fixed rules, and nobody can buy one.</p>
        <h2 class="h2">The badges</h2>
        <ul class="list">
          {REVIEWER_BADGES.map((b) => (
            <li>
              <strong>{BADGE_RULES[b].name}.</strong> {BADGE_RULES[b].rule}
            </li>
          ))}
        </ul>
        <h2 class="h2">Proof of use</h2>
        <p class="p">A review has proof of use when a moderator saw an invoice, an order or a screenshot showing the reviewer used the product. We delete the file once they decide.</p>
        <h2 class="h2">When a badge goes</h2>
        <p class="p">We check badges when a review goes live, when we decide on one, and every month. If a rule stops holding, the badge goes. A removed review ends Trusted reviewer at once.</p>
        <h2 class="h2">Where badges show</h2>
        <p class="p">On the reviewer’s public profile, if they turned it on. Reviewers see their own badges, and how close they are to the next one, on My reviews.</p>
        <Card>
          <h3 class="h3">What a badge doesn’t do</h3>
          <p class="p">A badge never changes how a review counts in a rating. Businesses can’t give one, ask for one, or take one away.</p>
        </Card>
      </article>
    </div>
  );
}
