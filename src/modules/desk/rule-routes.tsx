/** Trust rules (O02): read-only. Rules change in the code, with a review and a deploy. */
import { Hono } from 'hono';
import type { AppEnv } from '../../platform/http/context';
import { renderDesk } from '../../views/desk';
import { statusesByIds } from '../reviews';
import { requireStaff } from '../staff';
import { MODEL_VERSION, rulePulse } from '../trust';
import { type RuleLine, TrustRulesPage } from './rule-views';
import { DECIDERS, shell } from './shell';

const DAYS = 7;
const HELD = new Set(['submitted', 'screening', 'needs_info', 'in_review', 'flagged']);

export function trustRuleRoutes() {
  const r = new Hono<AppEnv>();

  r.get('/trust-rules', requireStaff(DECIDERS), async (c) => {
    const deps = c.var.deps;
    const pulse = await rulePulse(deps.db, new Date(deps.now().getTime() - DAYS * 86_400_000));
    const status = await statusesByIds(deps.db, [...new Set([...pulse.hits.values()].flatMap((s) => [...s]))]);
    const lines: RuleLine[] = [...pulse.hits].map(([code, ids]) => {
      const sts = [...ids].map((id) => status.get(id));
      return {
        code,
        hits: ids.size,
        live: sts.filter((s) => s === 'published').length,
        notPublished: sts.filter((s) => s === 'rejected' || s === 'removed').length,
        waiting: sts.filter((s) => s !== undefined && HELD.has(s)).length,
      };
    });
    return renderDesk(c, 'Trust rules', <TrustRulesPage lines={lines} scored={pulse.scored} decisions={pulse.decisions} stage={deps.config.trustStage} version={MODEL_VERSION} days={DAYS} />, { shell: await shell(c, '/trust-rules') });
  });

  return r;
}
