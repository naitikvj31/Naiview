/** Approvals (Z05): what waits for a second person across the desk. Deciding stays on each item's own page. */
import { Hono } from 'hono';
import type { AppEnv } from '../../platform/http/context';
import { renderDesk } from '../../views/desk';
import { requireStaff } from '../staff';
import { approvalsFor } from './approvals';
import { ApprovalsPage } from './approvals-views';
import { APPROVERS, shell } from './shell';

export function approvalRoutes() {
  const r = new Hono<AppEnv>();
  r.get('/approvals', requireStaff(APPROVERS), async (c) => {
    const deps = c.var.deps;
    const items = await approvalsFor(deps, c.var.staff!.memberId, c.var.staff!.role!);
    return renderDesk(c, 'Approvals', <ApprovalsPage items={items} now={deps.now()} />, { shell: await shell(c, '/approvals') });
  });
  return r;
}
