/** Demo emails (H04 to H09, H19). Each event is one email to one side, and is dropped once the demo has changed again. */
import { eq } from 'drizzle-orm';
import type { Deps } from '../../platform/deps';
import { plural } from '../../platform/text';
import { emailMoment, sendEmail } from '../../views/email/send';
import { listingById } from '../catalog';
import { recipientOf } from '../identity';
import type { DemoRow } from './demo-store';
import { hostNameOf } from './demos';
import { detailsIn } from './leads';
import { demos, leads } from './tables';

type Payload = Record<string, unknown>;

/** Who reads it, and what every demo email says. Null when there is nobody to tell, or the news is old. */
async function about(deps: Deps, p: Payload) {
  const [row] = await deps.db.select().from(demos).innerJoin(leads, eq(leads.id, demos.leadId)).where(eq(demos.id, String(p.demoId)));
  if (!row || row.demos.version !== p.version) return null;
  const d: DemoRow = row.demos;
  const forHost = p.to === 'host';
  if (forHost && d.hostId !== p.hostId) return null;
  const readerId = forHost ? d.hostId : d.buyerId;
  const [to, l, host, details] = await Promise.all([readerId ? recipientOf(deps, readerId) : null, listingById(deps.db, d.listingId), hostNameOf(deps, d.hostId), detailsIn(deps, row.leads)]);
  if (!to || !l) return null;
  const buyer = details?.name ?? 'the buyer';
  return {
    d, to, l, details, forHost,
    names: { buyer, host },
    values: {
      firstName: to.firstName,
      other: forHost ? [buyer, details?.company].filter(Boolean).join(' of ') : `${host} of ${l.companyName}`,
      product: l.name,
      when: emailMoment(d.startsAt),
      length: plural((d.endsAt.getTime() - d.startsAt.getTime()) / 60_000, 'minute'),
      forHost,
      path: `/${forHost ? 'business' : 'account'}/demos/${d.publicId}`,
    },
  };
}
type About = NonNullable<Awaited<ReturnType<typeof about>>>;

/** "You", or whoever changed it. An owner or an admin acts for the business, so the buyer sees the business. */
const whoDid = (a: About, p: Payload): string => {
  if (p.by === (a.forHost ? 'business' : 'buyer') && p.byId === (a.forHost ? a.d.hostId : a.d.buyerId)) return 'You';
  if (p.by === 'buyer') return a.names.buyer === 'the buyer' ? 'The buyer' : a.names.buyer;
  return p.byId === a.d.hostId ? a.names.host : a.l.companyName;
};

export const demoMailHandlers: Record<string, (deps: Deps, p: Payload) => Promise<void>> = {
  'demo.booked': async (deps, p) => {
    const a = await about(deps, p);
    if (!a || a.d.status !== 'booked') return;
    if (a.forHost) await sendEmail(deps, a.to.email, 'H05', { ...a.values, wants: a.details?.message || 'Nothing written' });
    else await sendEmail(deps, a.to.email, 'H04', a.values);
  },
  'demo.moved': async (deps, p) => {
    const a = await about(deps, p);
    if (a?.d.status === 'booked') await sendEmail(deps, a.to.email, 'H08', { ...a.values, by: whoDid(a, p), was: emailMoment(new Date(String(p.was))) });
  },
  'demo.cancelled': async (deps, p) => {
    const a = await about(deps, p);
    if (a) await sendEmail(deps, a.to.email, 'H09', { ...a.values, by: whoDid(a, p), note: p.note ? await deps.keys.decrypt(String(p.note)) : '' });
  },
  'demo.soon': async (deps, p) => {
    const a = await about(deps, p);
    if (!a || a.d.status !== 'booked' || a.d.startsAt <= deps.now()) return;
    await sendEmail(deps, a.to.email, p.hours === 24 ? 'H06' : 'H07', a.values);
  },
  'demo.ask': async (deps, p) => {
    const a = await about(deps, p);
    if (a?.d.status === 'booked' && !a.d.buyerSays) await sendEmail(deps, a.to.email, 'H19', { ...a.values, business: a.l.companyName });
  },
};
