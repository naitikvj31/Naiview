/** Trust rules (O02): the automatic checks every review goes through, and what they did in the last 7 days. */
import type { TrustStage } from '../../platform/config';
import { num, plural } from '../../platform/text';
import { Card, Chip, Stat } from '../../views/ui';
import { REASON_TEXT, RULES, THRESHOLDS } from '../trust';

export interface RuleLine {
  code: string;
  hits: number;
  live: number;
  notPublished: number;
  waiting: number;
}

const then = (points: readonly number[], hard?: boolean, more?: string) => (hard ? 'Rejects at once' : points.length > 1 ? `+${points[0]}, or +${points[1]} when ${more}` : `+${points[0]}`);
const STAGE: Record<TrustStage, string> = {
  launch: 'Launch stage: a person reads every review, whatever its score. Hard rules still reject at once.',
  learning: 'Learning stage: scores decide as below.',
  steady: 'Steady stage: scores decide as below.',
};

export function TrustRulesPage(props: { lines: RuleLine[]; scored: number; decisions: Record<string, number>; stage: TrustStage; version: string; days: number }) {
  const byCode = new Map(props.lines.map((l) => [l.code, l]));
  const d = props.decisions;
  return (
    <>
      <div class="desk-head">
        <div>
          <h1 class="h1">Trust rules</h1>
          <p class="sub">Automatic checks that run on every review before a person sees it. Version {props.version}.</p>
        </div>
      </div>
      <div class="cards cards-stats">
        <Stat label={`Reviews scored, ${props.days} days`} value={props.scored} note="Each review once, at its latest score" />
        <Stat label="Went live by score" value={d.published ?? 0} note={`Score ${THRESHOLDS.publish} or less, email confirmed`} />
        <Stat label="Sent to a person" value={d.in_review ?? 0} note="The review queue" />
        <Stat label="Rejected by the rules" value={d.rejected ?? 0} note="The reviewer can appeal" />
      </div>
      <Card label="How the score decides">
        <h2 class="h2">How the score decides</h2>
        <p class="p">{STAGE[props.stage]}</p>
        <ul class="checks">
          <li>
            {THRESHOLDS.publish} points or fewer, with a confirmed email: it goes live.
          </li>
          <li>
            {THRESHOLDS.publish + 1} to {THRESHOLDS.reject}: a person reads it.
          </li>
          <li>Over {THRESHOLDS.reject}: rejected, and the reviewer can appeal.</li>
        </ul>
        <p class="small">Rules live in the code. A change goes through a code review and a deploy, and gets a new version name. Only a person removes a live review or locks an account.</p>
      </Card>
      <Card label="Rules, in the order they run">
        <h2 class="h2">Rules, in the order they run</h2>
        <div class="tbl-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>Rule</th>
                <th>If</th>
                <th>Then</th>
                <th class="num">Last {props.days} days</th>
                <th>What became of them</th>
              </tr>
            </thead>
            <tbody>
              {RULES.map((r) => {
                const l = byCode.get(r.code);
                const decided = l ? l.live + l.notPublished : 0;
                return (
                  <tr>
                    <td>
                      <code>{r.code.split('_')[0]}</code> {r.hard ? <Chip tone="bad">Hard rule</Chip> : null}
                      <span class="small"> {REASON_TEXT[r.code]}</span>
                    </td>
                    <td>{r.when}</td>
                    <td>{then(r.points, r.hard, r.more)}</td>
                    <td class="num">{num(l?.hits ?? 0)}</td>
                    <td>{!l?.hits ? '–' : decided ? `${num(l.notPublished)} of ${plural(decided, 'decided review')} not published${l.waiting ? `; ${num(l.waiting)} waiting` : ''}` : `${plural(l.waiting, 'review')} waiting`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
