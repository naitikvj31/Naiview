/** The subprocessors page and its emails. Anyone can ask for them; no answer shows whether an address already gets them. */
import { Hono } from 'hono';
import { str } from '../../platform/forms';
import { type AppEnv, type Ctx, clientIp } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { normalizeEmail } from '../../platform/text';
import { notFound } from '../../views/errors';
import { absUrl, render } from '../../views/render';
import { SUBPROCESSORS_PATH } from './domain';
import { announcedSubprocessors, confirmFollow, confirmLinkWorks, follow, readStop, stopFollowing } from './service';
import { ConfirmFollowPage, type FollowState, StopFollowPage, SubprocessorsPage } from './views';

const META = {
  title: 'Subprocessors: who handles data for NaiView | NaiView',
  description: 'The companies that handle personal data for NaiView, what each sees and where, the ones coming next, and how to object or get an email first.',
};
const PRIVATE = { robots: 'noindex, nofollow' } as const;

async function page(c: Ctx, follow: FollowState, status: 200 | 422 | 429 = 200) {
  const { coming, added } = await announcedSubprocessors(c.var.deps.db, c.var.deps.now());
  const plain = status === 200 && !follow.asked;
  return render(
    c,
    { ...META, canonical: absUrl(c, SUBPROCESSORS_PATH), robots: plain ? 'index, follow' : 'noindex, follow' },
    <SubprocessorsPage coming={coming} added={added} csrf={csrfToken(c)} follow={follow} />,
    status,
  );
}

export function noticeRoutes() {
  const r = new Hono<AppEnv>();

  r.get(SUBPROCESSORS_PATH, (c) => page(c, { email: '', errors: [], asked: c.req.query('asked') === '1' }));

  r.post(`${SUBPROCESSORS_PATH}/follow`, async (c) => {
    const raw = str(await c.req.parseBody(), 'email', 320);
    const email = normalizeEmail(raw);
    if (!email) return page(c, { email: raw, errors: [{ field: 'email', message: 'Enter an email address, like name@example.com.' }], asked: false }, 422);
    if ((await follow(c.var.deps, clientIp(c), email)) === 'limited') {
      return page(c, { email: raw, errors: [], asked: false, refused: 'Too many sign-ups from this connection. Try again in an hour.' }, 429);
    }
    return c.redirect(`${SUBPROCESSORS_PATH}?asked=1#follow`, 303);
  });

  // Opening the link only asks, so a mail scanner that follows links can't sign anyone up. The button confirms.
  const confirm = `${SUBPROCESSORS_PATH}/confirm/:token{[A-Za-z0-9_-]{43}}`;
  const CONFIRM_META = { title: 'Confirm subprocessor emails | NaiView', ...PRIVATE };
  r.get(confirm, async (c) => {
    const token = c.req.param('token');
    const works = await confirmLinkWorks(c.var.deps, token);
    return render(c, CONFIRM_META, <ConfirmFollowPage token={token} csrf={csrfToken(c)} state={works ? 'ask' : 'expired'} />, works ? 200 : 410);
  });

  r.post(confirm, async (c) => {
    const done = await confirmFollow(c.var.deps, c.req.param('token'));
    return render(c, CONFIRM_META, <ConfirmFollowPage token="" csrf="" state={done ? 'done' : 'expired'} />, done ? 200 : 410);
  });

  // One-click stop, like /emails/stop: mail providers POST it (RFC 8058), so CSRF lets this path through and the
  // signed token is the only key.
  const stop = `${SUBPROCESSORS_PATH}/stop/:token`;
  const STOP_META = { title: 'Stop subprocessor emails | NaiView', ...PRIVATE };
  r.get(stop, async (c) => {
    const token = c.req.param('token');
    if (!(await readStop(c.var.deps, token))) return notFound(c);
    return render(c, STOP_META, <StopFollowPage token={token} done={false} />);
  });

  r.post(stop, async (c) => {
    const id = await readStop(c.var.deps, c.req.param('token'));
    if (!id) return notFound(c);
    await stopFollowing(c.var.deps, id);
    return render(c, STOP_META, <StopFollowPage token="" done />);
  });

  return r;
}
