/** Safety HTTP interface: “Is this really NaiView?” and the Grievance Officer, for anyone, signed in or not; a reviewer's legal pages. */
import { Hono } from 'hono';
import { str } from '../../platform/forms';
import { HUMAN, humanNeeded } from '../../platform/human';
import { type AppEnv, type Ctx, clientIp } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { formatDate, maskEmail } from '../../platform/text';
import type { HumanAsk } from '../../views/ui';
import { absUrl, render } from '../../views/render';
import { checkGrievance, checkReport, GRIEVANCE, type GrievanceForm, SCAM } from './domain';
import { legalNoticeRoutes, type SafetyFeeds } from './legal-notice-routes';
import * as svc from './service';
import { checkSecurityReport, SECURITY_REPORT_PATH, type SecurityReportForm, securityRef } from './security-domain';
import { reportSecurity, securityReportDue } from './security-reports';
import { GRIEVANCE_EMAIL, GRIEVANCE_PATH, GrievancePage, type GrievanceSent, PATH, type ReportValues, ScamCheckPage, SecurityReportPage, type SecuritySent } from './views';

const META = {
  title: 'Is this really NaiView? Check an email, link or phone number | NaiView',
  description: 'Check whether an email, link or phone number is really NaiView, see what NaiView never asks for, and report a scam.',
};
const BLANK: ReportValues = { text: '', email: '', asked: [] };

type Status = 200 | 422 | 429;

async function page(c: Ctx, o: { report?: ReportValues; errors?: { field: string; message: string }[]; refused?: string } = {}, status: Status = 200) {
  const deps = c.var.deps;
  const q = (c.req.query('q') ?? '').slice(0, 500);
  const verdict = q.trim() ? await svc.check(deps, clientIp(c), q) : undefined;
  const sentQ = Number(c.req.query('sent'));
  const sent = Number.isSafeInteger(sentQ) && (await deps.keys.verify('scam-sent', String(sentQ), c.req.query('sig') ?? '')) ? sentQ : undefined;
  return render(
    c,
    { ...META, canonical: absUrl(c, PATH), robots: q || sent ? 'noindex, nofollow' : 'index, follow' },
    <ScamCheckPage q={q} verdict={verdict} csrf={csrfToken(c)} report={o.report ?? BLANK} errors={o.errors ?? []} sent={sent} refused={o.refused} />,
    status,
  );
}

const GRIEVANCE_META = {
  title: 'Grievance Officer: complain about NaiView | NaiView',
  description: 'Complain to NaiView’s Grievance Officer about a review, your personal data or your account. A case number at once, a decision within 15 days.',
};
const NO_GRIEVANCE: GrievanceForm = { topic: '', link: '', body: '', name: '', email: '' };

async function grievancePage(c: Ctx, o: { form?: GrievanceForm; errors?: { field: string; message: string }[]; refused?: string; human?: HumanAsk } = {}, status: Status = 200) {
  const deps = c.var.deps;
  const caseId = c.req.query('case') ?? '';
  let sent: GrievanceSent | undefined;
  if (caseId && (await deps.keys.verify('grievance-sent', caseId, c.req.query('sig') ?? ''))) {
    const g = await svc.grievanceByCase(deps, caseId);
    if (g) sent = { caseId: g.caseId, maskedEmail: maskEmail(g.email), due: formatDate(g.dueAt) };
  }
  if (o.human) c.set('humanCheck', true);
  return render(
    c,
    { ...GRIEVANCE_META, canonical: absUrl(c, GRIEVANCE_PATH), robots: caseId ? 'noindex, nofollow' : 'index, follow' },
    <GrievancePage officer={deps.config.grievanceOfficer} csrf={csrfToken(c)} form={o.form ?? NO_GRIEVANCE} errors={o.errors ?? []} sent={sent} refused={o.refused} human={o.human} />,
    status,
  );
}

const SECURITY_META = {
  title: 'Report a security problem | NaiView',
  description: 'Tell NaiView’s security team about a weakness in the site. A person reads every report and replies within 3 working days if you leave an email.',
};
const NO_SECURITY: SecurityReportForm = { title: '', body: '', place: '', email: '' };

async function securityPage(c: Ctx, o: { form?: SecurityReportForm; errors?: { field: string; message: string }[]; refused?: string } = {}, status: Status = 200) {
  const deps = c.var.deps;
  const sentQ = Number(c.req.query('sent'));
  let sent: SecuritySent | undefined;
  if (Number.isSafeInteger(sentQ) && (await deps.keys.verify('security-sent', String(sentQ), c.req.query('sig') ?? ''))) {
    const due = await securityReportDue(deps, sentQ);
    if (due) sent = { caseId: securityRef(sentQ), due: formatDate(due) };
  }
  return render(
    c,
    { ...SECURITY_META, canonical: absUrl(c, SECURITY_REPORT_PATH), robots: c.req.query('sent') ? 'noindex, nofollow' : 'index, follow' },
    <SecurityReportPage csrf={csrfToken(c)} form={o.form ?? NO_SECURITY} errors={o.errors ?? []} sent={sent} refused={o.refused} />,
    status,
  );
}

export function safetyRoutes(feeds: SafetyFeeds) {
  const r = new Hono<AppEnv>();
  r.route('/', legalNoticeRoutes(feeds));

  r.get(PATH, (c) => page(c));

  r.post(`${PATH}/report`, async (c) => {
    const body = await c.req.parseBody({ all: true });
    const asked = ([] as unknown[]).concat(body.asked ?? []).filter((x): x is string => typeof x === 'string').slice(0, 10);
    const values: ReportValues = { text: str(body, 'text', SCAM.reportMax * 4), email: str(body, 'email', 300), asked };
    const checked = checkReport(values);
    if (!checked.ok) return page(c, { report: values, errors: checked.errors }, 422);
    const number = await svc.report(c.var.deps, clientIp(c), checked);
    if (number === null) return page(c, { report: values, refused: 'Too many reports from this connection. Try again in an hour, or write to trust@naiview.com.' }, 429);
    const sig = await c.var.deps.keys.sign('scam-sent', String(number));
    return c.redirect(`${PATH}?sent=${number}&sig=${sig}#report`, 303);
  });

  r.get(SECURITY_REPORT_PATH, (c) => securityPage(c));

  r.post(SECURITY_REPORT_PATH, async (c) => {
    const body = await c.req.parseBody();
    const form: SecurityReportForm = { title: str(body, 'title', 600), body: str(body, 'body', 24_000), place: str(body, 'place', 1200), email: str(body, 'email', 320) };
    const checked = checkSecurityReport(form);
    if (!checked.ok) return securityPage(c, { form, errors: checked.errors }, 422);
    const number = await reportSecurity(c.var.deps, clientIp(c), checked.value);
    if (number === null) return securityPage(c, { form, refused: 'Too many reports from this connection. Try again in an hour, or write to security@naiview.com.' }, 429);
    const sig = await c.var.deps.keys.sign('security-sent', String(number));
    return c.redirect(`${SECURITY_REPORT_PATH}?sent=${number}&sig=${sig}#report`, 303);
  });

  r.get(GRIEVANCE_PATH, (c) => grievancePage(c));

  r.post(GRIEVANCE_PATH, async (c) => {
    const deps = c.var.deps;
    const body = await c.req.parseBody();
    const form: GrievanceForm = { topic: str(body, 'topic', 20), link: str(body, 'link', 1200), body: str(body, 'body', GRIEVANCE.bodyMax * 4), name: str(body, 'name', 320), email: str(body, 'email', 320) };
    const checked = checkGrievance(form);
    if (!checked.ok) return grievancePage(c, { form, errors: checked.errors }, 422);
    const ip = clientIp(c);
    if (deps.human && (await humanNeeded(deps, 'grievance', ip))) {
      const token = str(body, HUMAN.field, 2048);
      const ask = { siteKey: deps.human.siteKey };
      if (!token) return grievancePage(c, { form, human: ask }, 422);
      if (!(await deps.human.verify(token, ip))) return grievancePage(c, { form, human: { ...ask, error: 'The check didn’t pass. Try it again, then send.' } }, 422);
    }
    const filed = await svc.fileGrievance(deps, ip, checked.value);
    if (filed.kind === 'limited') return grievancePage(c, { form, refused: `Too many grievances from this connection or to this email today. Try again tomorrow, or write to ${GRIEVANCE_EMAIL}.` }, 429);
    const sig = await deps.keys.sign('grievance-sent', filed.caseId);
    return c.redirect(`${GRIEVANCE_PATH}?case=${filed.caseId}&sig=${sig}#grievance`, 303);
  });

  return r;
}
