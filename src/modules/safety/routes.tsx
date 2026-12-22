/** Safety HTTP interface: “Is this really NaiView?” for anyone, signed in or not. */
import { Hono } from 'hono';
import { str } from '../../platform/forms';
import { type AppEnv, type Ctx, clientIp } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { absUrl, render } from '../../views/render';
import { checkReport, SCAM } from './domain';
import * as svc from './service';
import { PATH, type ReportValues, ScamCheckPage } from './views';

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

export function safetyRoutes() {
  const r = new Hono<AppEnv>();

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

  return r;
}
