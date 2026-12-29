/** Demos at a set time: the page of each side (B04, V04), and what a business (S08) and its hosts set up. */
import type { Hono } from 'hono';
import { bool, str } from '../../platform/forms';
import { type AppEnv, type Ctx, readerZone } from '../../platform/http/context';
import { csrfToken } from '../../platform/http/middleware';
import { hitLimit } from '../../platform/store';
import type { FieldError } from '../../platform/forms';
import { inZone, isZone } from '../../platform/zone';
import { notFound, StatusPage, tooMany } from '../../views/errors';
import { render } from '../../views/render';
import { LinkButton } from '../../views/ui';
import { type ListingRow, listingBySlug, listingsOfVendor } from '../catalog';
import { recipientOf, requireViewer } from '../identity';
import { requestPeople } from '../vendors';
import { calendarFile, type HoursForm, NINE_TO_FIVE, readHours, readSlot, weekForm, type WeekForm } from './demo-rules';
import { hoursOf } from './demo-store';
import * as svc from './demos';
import { BookDemoPage, DemoHoursPage, DemoPage, LeadTeamPage, MeetingsPage, MoveDemoPage, MyLinkPage, PickTimePage, type ZoneShown } from './demo-views';
import { DEMO, type LeadForm } from './domain';
import { type CapForm, type LeadHoursForm, leadHoursOf, saveCaps, saveLeadHours } from './lead-rules';
import { leadAccess } from './leads';

const NOINDEX = { robots: 'noindex, nofollow' as const };
const SAVES_PER_DAY = 100;

/** The zone picked on the page, else the browser's, else the country's. */
function shownZone(c: Ctx, sent?: string): ZoneShown {
  const picked = sent ?? c.req.query('tz');
  if (isZone(picked)) return { zone: picked, guessed: false, picked: true };
  return { ...readerZone(c), picked: false };
}
const pageNo = (c: Ctx): number => Math.min(99, Number.parseInt(c.req.query('page') ?? '1', 10) || 1);

export async function bookPage(c: Ctx, l: ListingRow, o: { at: Date | null; minutes: number; times: Date[]; form: LeadForm; errors: FieldError[]; tz?: string }) {
  const v = c.var.viewer!;
  const me = await recipientOf(c.var.deps, v.id);
  const zone = shownZone(c, o.tz);
  return inZone(zone.zone, () =>
    render(
      c,
      { ...NOINDEX, title: `Book a demo of ${l.name} | NaiView` },
      <BookDemoPage listing={l} minutes={o.minutes} at={o.at} others={o.at ? [] : o.times.slice(0, 40)} zone={zone} you={{ name: v.displayName ?? me?.firstName ?? '', email: me?.email ?? v.emailMasked }} form={o.form} errors={o.errors} csrf={csrfToken(c)} />,
      o.errors.length ? 422 : 200,
    ),
  );
}

export function pickPage(c: Ctx, l: ListingRow, free: { hours: { minutes: number }; times: Date[] }, gone: boolean) {
  const zone = shownZone(c);
  return inZone(zone.zone, () =>
    render(c, { ...NOINDEX, title: `Book a demo of ${l.name} | NaiView` }, <PickTimePage listing={l} minutes={free.hours.minutes} times={free.times} page={pageNo(c)} zone={zone} gone={gone} />),
  );
}

const FLASH: Record<string, string> = {
  booked: 'Booked. We emailed you both, with a calendar file.',
  moved: 'Moved. We emailed you both the new time.',
  cancelled: 'Cancelled. We emailed you both.',
  said: 'Saved. Thanks for telling us.',
};

export function demoRoutes(r: Hono<AppEnv>) {
  for (const [side, base] of [['buyer', '/account/demos'], ['business', '/business/demos']] as const) {
    const gate = requireViewer(side === 'buyer' ? 'member' : 'business');
    const meta = { ...NOINDEX, ...(side === 'buyer' ? { tab: 'account' as const } : { area: 'business' as const }) };
    const at = (c: Ctx) => c.req.param('id') ?? '';

    const show = async (c: Ctx, o: { errors?: FieldError[]; note?: string; flash?: { tone: 'ok' | 'warn'; text: string } } = {}) => {
      const v = await svc.demoView(c.var.deps, c.var.viewer!, side, at(c));
      if (!v) return notFound(c);
      return render(c, { ...meta, title: `Your ${v.listing.name} demo | NaiView` }, <DemoPage v={v} errors={o.errors ?? []} note={o.note ?? ''} csrf={csrfToken(c)} flash={o.flash} />, o.errors?.length ? 422 : 200);
    };
    /** The demo started, was cancelled or went meanwhile: its page shows how it stands. */
    const changed = (c: Ctx) => show(c, { flash: { tone: 'warn', text: 'That can’t be done any more. This is how the demo stands now.' } });

    r.get(`${base}/:id`, gate, (c) => {
      const text = FLASH[c.req.query('done') ?? ''];
      return show(c, { flash: text ? { tone: 'ok', text } : undefined });
    });

    const movePage = async (c: Ctx, wanted: string | undefined, gone = false) => {
      const [v, free] = await Promise.all([svc.demoView(c.var.deps, c.var.viewer!, side, at(c)), svc.timesFor(c.var.deps, c.var.viewer!, side, at(c))]);
      if (!v) return notFound(c);
      if (!v.can.change && !v.can.rebook) return changed(c);
      const slot = readSlot(wanted);
      const found = free?.times.find((t) => t.getTime() === slot?.getTime()) ?? null;
      const zone = shownZone(c);
      return inZone(zone.zone, () =>
        render(
          c,
          { ...meta, title: `${v.status === 'cancelled' ? 'Book another time' : 'Move the demo'} with ${v.listing.companyName} | NaiView` },
          <MoveDemoPage v={v} free={free && { minutes: free.hours.minutes, times: free.times }} at={found} gone={gone || (!!wanted && !found)} page={pageNo(c)} zone={zone} csrf={csrfToken(c)} />,
          gone ? 409 : 200,
        ),
      );
    };
    r.get(`${base}/:id/move`, gate, (c) => movePage(c, c.req.query('at')));

    r.post(`${base}/:id/move`, gate, async (c) => {
      const slot = readSlot(str(await c.req.parseBody(), 'at', 20));
      if (!slot) return movePage(c, undefined, true);
      const before = await svc.demoView(c.var.deps, c.var.viewer!, side, at(c));
      const res = await svc.moveDemo(c.var.deps, c.var.viewer!, side, at(c), slot);
      if (res.kind === 'ok') return c.redirect(`${base}/${at(c)}?done=${before?.status === 'cancelled' ? 'booked' : 'moved'}`, 303);
      if (res.kind === 'taken') return movePage(c, undefined, true);
      return res.kind === 'too_many' ? tooMany(c, res.retryAfterSec, 'changes') : changed(c);
    });

    r.post(`${base}/:id/cancel`, gate, async (c) => {
      const note = str(await c.req.parseBody(), 'note', 2000);
      const res = await svc.cancelDemo(c.var.deps, c.var.viewer!, side, at(c), note);
      if (res.kind === 'invalid') return show(c, { errors: res.errors, note });
      return res.kind === 'ok' ? c.redirect(`${base}/${at(c)}?done=cancelled`, 303) : changed(c);
    });

    // The link itself is on no page: only this redirect gives it, to the two people in the demo.
    r.get(`${base}/:id/join`, gate, async (c) => {
      const url = await svc.joinLink(c.var.deps, c.var.viewer!, side, at(c));
      if (url) return c.redirect(url, 302);
      const v = await svc.demoView(c.var.deps, c.var.viewer!, side, at(c));
      if (!v) return notFound(c);
      return render(
        c,
        { ...meta, title: 'You can’t join the call now | NaiView' },
        <StatusPage icon="clock" tone="warn" title="You can’t join from here now" actions={<LinkButton href={`${base}/${at(c)}`}>Open the booking</LinkButton>}>
          <p class="sub">
            {side === 'business' && !v.isHost
              ? `Only ${v.hostName} and the buyer can join.`
              : `The call opens an hour before the demo and closes an hour after it. If it should be open, ${side === 'buyer' ? `ask ${v.listing.companyName} to check the meeting link` : 'check your meeting link in My day'}.`}
          </p>
        </StatusPage>,
        409,
      );
    });

    r.get(`${base}/:id/calendar.ics`, gate, async (c) => {
      const e = await svc.calendarFor(c.var.deps, c.var.viewer!, side, at(c));
      if (!e) return notFound(c);
      c.header('Content-Type', 'text/calendar; charset=utf-8; method=PUBLISH');
      c.header('Content-Disposition', 'attachment; filename="naiview-demo.ics"');
      return c.body(calendarFile(e));
    });
  }

  r.post('/account/demos/:id/happened', requireViewer(), async (c) => {
    const says = str(await c.req.parseBody(), 'happened', 5);
    const id = c.req.param('id');
    if ((says !== 'yes' && says !== 'no') || !(await svc.sayWhatHappened(c.var.deps, c.var.viewer!, 'buyer', id, { buyerSays: says }))) return notFound(c);
    return c.redirect(`/account/demos/${id}?done=said`, 303);
  });

  r.post('/business/demos/:id/outcome', requireViewer('business'), async (c) => {
    const outcome = str(await c.req.parseBody(), 'outcome', 20);
    const id = c.req.param('id');
    if (!svc.isOutcome(outcome) || !(await svc.sayWhatHappened(c.var.deps, c.var.viewer!, 'business', id, { outcome }))) return notFound(c);
    return c.redirect(`/business/demos/${id}?done=said`, 303);
  });

  // ---- The business's settings ------------------------------------------------------------------------------------

  const business = { ...NOINDEX, area: 'business' as const };

  r.get('/business/listings/:slug/demos', requireViewer('business'), async (c) => {
    const l = await listingBySlug(c.var.deps.db, c.req.param('slug'));
    const access = l?.vendorId ? await leadAccess(c.var.deps, c.var.viewer!.id, l) : null;
    if (!l || (access !== 'all' && access !== 'mine')) return notFound(c);
    const tab = svc.MEETING_TABS.find((t) => t === c.req.query('tab')) ?? 'upcoming';
    const all = access === 'all';
    const [list, saved] = await Promise.all([svc.meetingsOf(c.var.deps, l, all ? null : c.var.viewer!.id, tab), all ? hoursOf(c.var.deps.db, l.id) : null]);
    const hours = saved && { zone: saved.zone, week: weekForm(saved.week), minutes: saved.minutes, notice: saved.noticeHours, daysOff: saved.daysOff.length };
    return render(c, { ...business, title: `Demo meetings for ${l.name} | NaiView` }, <MeetingsPage listing={l} tab={tab} items={list.items} counts={list.counts} hours={hours} all={all} now={c.var.deps.now()} />);
  });

  /** Hours and limits are for owners and admins. */
  async function managed(c: Ctx): Promise<ListingRow | null> {
    const l = await listingBySlug(c.var.deps.db, c.req.param('slug') ?? '');
    return l?.vendorId && (await leadAccess(c.var.deps, c.var.viewer!.id, l)) === 'all' ? l : null;
  }
  const spend = (c: Ctx) => hitLimit(c.var.deps.db, `demo-settings:${c.var.viewer!.id}`, SAVES_PER_DAY, 86_400, c.var.deps.now());
  type Body = Record<string, unknown>;
  const text = (b: Body, k: string, max: number): string => (typeof b[k] === 'string' ? b[k].slice(0, max) : '');
  const all = (b: Body, k: string): string[] => [b[k] ?? []].flat().filter((v): v is string => typeof v === 'string');
  const weekOf = (b: Body): WeekForm => Array.from({ length: 7 }, (_, i) => ({ from: text(b, `from-${i}`, 8), to: text(b, `to-${i}`, 8) }));

  async function hoursPage(c: Ctx, l: ListingRow, sent?: { form: HoursForm; errors: FieldError[] }) {
    const { db } = c.var.deps;
    const [saved, people, rows] = await Promise.all([hoursOf(db, l.id), requestPeople(c.var.deps, l.vendorId!), svc.hostRows(db, l.vendorId!)]);
    const form = sent?.form ?? {
      zone: saved?.zone ?? readerZone(c).zone, week: weekForm(saved?.week ?? NINE_TO_FIVE), minutes: String(saved?.minutes ?? 30), notice: String(saved?.noticeHours ?? 24), daysOff: saved?.daysOff ?? [], offFrom: '', offTo: '',
    };
    const hosts = people.map((p) => ({ name: p.name, hasLink: rows.get(p.id)?.hasLink ?? false, demosADay: rows.get(p.id)?.demosADay ?? DEMO.demosADay }));
    const flash = { saved: 'Demo times saved.', stopped: 'Stopped. Buyers see the request form again.' }[c.req.query('done') ?? ''];
    return render(c, { ...business, title: `Demo times for ${l.name} | NaiView` }, <DemoHoursPage listing={l} on={!!saved} form={form} errors={sent?.errors ?? []} hosts={hosts} csrf={csrfToken(c)} flash={flash} />, sent ? 422 : 200);
  }

  r.get('/business/listings/:slug/leads/hours', requireViewer('business'), async (c) => {
    const l = await managed(c);
    return l ? hoursPage(c, l) : notFound(c);
  });

  r.post('/business/listings/:slug/leads/hours', requireViewer('business'), async (c) => {
    const l = await managed(c);
    if (!l) return notFound(c);
    const b = await c.req.parseBody({ all: true });
    const form: HoursForm = { zone: text(b, 'zone', 64), week: weekOf(b), minutes: text(b, 'minutes', 3), notice: text(b, 'notice', 3), offFrom: text(b, 'offFrom', 10), offTo: text(b, 'offTo', 10), daysOff: all(b, 'off').slice(0, DEMO.daysOffMax) };
    const read = readHours(form, c.var.deps.now());
    if (!read.ok) return hoursPage(c, l, { form, errors: read.errors });
    const limit = await spend(c);
    if (!limit.ok) return tooMany(c, limit.retryAfterSec, 'saves');
    await svc.saveHours(c.var.deps, c.var.viewer!.id, l, read.hours);
    return c.redirect(`/business/listings/${l.slug}/leads/hours?done=saved`, 303);
  });

  r.post('/business/listings/:slug/leads/hours/stop', requireViewer('business'), async (c) => {
    const l = await managed(c);
    if (!l) return notFound(c);
    await svc.saveHours(c.var.deps, c.var.viewer!.id, l, null);
    return c.redirect(`/business/listings/${l.slug}/leads/hours?done=stopped`, 303);
  });

  async function teamPage(c: Ctx, l: ListingRow, sent?: { hours?: LeadHoursForm; caps?: CapForm[]; errors: FieldError[] }) {
    const { db } = c.var.deps;
    const [saved, people, rows] = await Promise.all([leadHoursOf(db, l.vendorId!), requestPeople(c.var.deps, l.vendorId!), svc.hostRows(db, l.vendorId!)]);
    const hours = sent?.hours ?? { zone: saved?.zone ?? readerZone(c).zone, week: weekForm(saved?.week ?? NINE_TO_FIVE), passOn: saved?.passOn ?? false };
    const caps = people.map((p) => {
      const row = rows.get(p.id);
      const typed = sent?.caps?.find((x) => x.userId === p.id);
      return { userId: p.id, name: p.name, hasLink: row?.hasLink ?? false, demos: typed?.demos ?? String(row?.demosADay ?? DEMO.demosADay), requests: typed?.requests ?? String(row?.requestsADay ?? '') };
    });
    const flash = { hours: 'Working hours saved.', limits: 'Limits saved.' }[c.req.query('done') ?? ''];
    return render(c, { ...business, title: `Working hours for ${l.companyName} | NaiView` }, <LeadTeamPage listing={l} on={!!saved} hours={hours} caps={caps} errors={sent?.errors ?? []} csrf={csrfToken(c)} flash={flash} />, sent ? 422 : 200);
  }

  r.get('/business/listings/:slug/leads/team', requireViewer('business'), async (c) => {
    const l = await managed(c);
    return l ? teamPage(c, l) : notFound(c);
  });

  r.post('/business/listings/:slug/leads/team', requireViewer('business'), async (c) => {
    const l = await managed(c);
    if (!l) return notFound(c);
    const b = await c.req.parseBody();
    const hours: LeadHoursForm = { zone: text(b, 'zone', 64), week: weekOf(b), passOn: bool(b, 'passOn') };
    const limit = await spend(c);
    if (!limit.ok) return tooMany(c, limit.retryAfterSec, 'saves');
    const errors = await saveLeadHours(c.var.deps, c.var.viewer!.id, l.vendorId!, hours);
    return errors.length ? teamPage(c, l, { hours, errors }) : c.redirect(`/business/listings/${l.slug}/leads/team?done=hours`, 303);
  });

  r.post('/business/listings/:slug/leads/team/limits', requireViewer('business'), async (c) => {
    const l = await managed(c);
    if (!l) return notFound(c);
    const b = await c.req.parseBody({ all: true });
    const team = new Set((await requestPeople(c.var.deps, l.vendorId!)).map((p) => p.id));
    const caps = [...new Set(all(b, 'who'))].filter((id) => team.has(id)).map((userId) => ({ userId, demos: text(b, `demos-${userId}`, 5), requests: text(b, `requests-${userId}`, 5) }));
    const limit = await spend(c);
    if (!limit.ok) return tooMany(c, limit.retryAfterSec, 'saves');
    const errors = await saveCaps(c.var.deps, c.var.viewer!.id, l.vendorId!, caps);
    return errors.length ? teamPage(c, l, { caps, errors }) : c.redirect(`/business/listings/${l.slug}/leads/team?done=limits`, 303);
  });

  async function linkPage(c: Ctx, sent?: { vendorId: string; link: string; error: string }) {
    const links = await svc.myLinks(c.var.deps, c.var.viewer!.id);
    if (!links.length) return notFound(c);
    const teams = await Promise.all(
      links.map(async (t) => ({
        ...t,
        name: (await listingsOfVendor(c.var.deps.db, t.vendorId))[0]?.companyName ?? 'Your business',
        ...(sent?.vendorId === t.vendorId ? { link: sent.link, error: sent.error } : {}),
      })),
    );
    const flash = { saved: 'Link saved. Buyers can book you when the hours allow.', removed: 'Link removed. You take no demos now.' }[c.req.query('done') ?? ''];
    return render(c, { ...business, title: 'My meeting link for demos | NaiView' }, <MyLinkPage teams={teams} csrf={csrfToken(c)} flash={flash} />, sent ? 422 : 200);
  }

  r.get('/business/my-day/link', requireViewer('business'), (c) => linkPage(c));

  r.post('/business/my-day/link', requireViewer('business'), async (c) => {
    const b = await c.req.parseBody();
    const [vendorId, link] = [text(b, 'vendor', 60), text(b, 'link', 2000)];
    if (!(await svc.myLinks(c.var.deps, c.var.viewer!.id)).some((t) => t.vendorId === vendorId)) return notFound(c);
    const limit = await spend(c);
    if (!limit.ok) return tooMany(c, limit.retryAfterSec, 'saves');
    const error = await svc.saveLink(c.var.deps, c.var.viewer!.id, vendorId, link);
    return error ? linkPage(c, { vendorId, link, error }) : c.redirect(`/business/my-day/link?done=${link.trim() ? 'saved' : 'removed'}`, 303);
  });
}
