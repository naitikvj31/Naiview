/**
 * Port for the payment company (section 74). A card number or UPI ID is only ever typed on the company's own page, so
 * nothing here has a field for one. What was paid is learned from a signed event, never from the payer's browser.
 */
import type { AppConfig } from './config';
import { randomToken, timingSafeEqual } from './crypto';
import { signHook } from './webhooks';

/** What pays: the company's own token for it, and a label a person recognises, such as "Card ending 4242". */
export interface SavedMethod {
  token: string;
  label: string;
  /** Last month it works, as YYYY-MM. Null when it doesn't run out. */
  expires: string | null;
}

export const FAIL_REASONS = ['declined', 'expired', 'limit', 'cancelled', 'other'] as const;
export type FailReason = (typeof FAIL_REASONS)[number];

/** One thing that happened, in our words. An adapter translates the company's events into these. */
export type PaymentEvent = {
  /** The company's id for the event: the same event may arrive more than once. */
  id: string;
  /** The key we gave with the request this is about. */
  key: string;
  at: Date;
} & (
  | { kind: 'paid'; paymentRef: string; amountCents: number; currency: string; method: SavedMethod | null }
  | { kind: 'failed'; reason: FailReason }
  | { kind: 'refunded'; refundRef: string; amountCents: number; currency: string }
  | { kind: 'refund_failed' }
);

export interface CheckoutAsk {
  key: string;
  /** 0 saves a way to pay without charging it. */
  amountCents: number;
  description: string;
  returnUrl: string;
}

/**
 * `key` makes a request safe to repeat: the company must act once per key, whatever happens to the answer. `charge` and
 * `refund` may answer at once, or return null when the answer comes later as an event.
 */
export interface PaymentProvider {
  readonly id: string;
  /** Opens a page on the company's site where the payer enters their details. */
  checkout(ask: CheckoutAsk): Promise<{ url: string }>;
  charge(o: { key: string; token: string; amountCents: number; description: string }): Promise<PaymentEvent | null>;
  refund(o: { key: string; paymentRef: string; amountCents: number }): Promise<PaymentEvent | null>;
  /** What became of a request, for when its event never came. Null while there is no answer. */
  find(key: string): Promise<PaymentEvent | null>;
  /** Checks an event's signature and age. Null when either is wrong. */
  readEvent(header: (name: string) => string | undefined, body: string, now: Date): Promise<PaymentEvent | null>;
}

/** An event older than this is refused, so a copied one can't be sent again later. */
const TOLERANCE_SEC = 300;

export type TestOutcome = 'pay' | 'pay_once' | 'decline';

/**
 * Stands in for a payment company in development and tests. No money moves and its page asks for no details. Production
 * refuses it (config.ts).
 */
export class TestPayments implements PaymentProvider {
  readonly id = 'test';
  readonly asks = new Map<string, CheckoutAsk>();
  private readonly known = new Map<string, PaymentEvent>();
  private readonly secret = randomToken(24);
  readonly charges: string[] = [];
  readonly refunds: string[] = [];
  /** What the next charges do. `later` keeps the answer for `find`; `down` fails the call itself. */
  mode: 'now' | 'later' | 'down' = 'now';
  refundsFail = false;

  constructor(
    private readonly siteUrl: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async checkout(ask: CheckoutAsk): Promise<{ url: string }> {
    if (this.mode === 'down') throw new Error('payment company is down');
    const id = randomToken(15);
    this.asks.set(id, ask);
    return { url: `${this.siteUrl}/test-payments/${id}` };
  }

  /** The payer pressed a button on the test page. */
  finish(id: string, outcome: TestOutcome): PaymentEvent | null {
    const ask = this.asks.get(id);
    if (!ask) return null;
    if (outcome === 'decline') return { ...this.base(ask.key), kind: 'failed', reason: 'declined' };
    const method = outcome === 'pay' ? { token: 'tok_good', label: 'Card ending 4242', expires: '2030-12' } : { token: 'tok_declines', label: 'Card ending 0002', expires: '2030-12' };
    return this.keep({ ...this.base(ask.key), kind: 'paid', paymentRef: `test_${ask.key}`, amountCents: ask.amountCents, currency: 'USD', method });
  }

  async charge(o: { key: string; token: string; amountCents: number }): Promise<PaymentEvent | null> {
    if (this.mode === 'down') throw new Error('payment company is down');
    this.charges.push(o.key);
    const e =
      this.known.get(o.key) ??
      this.keep(o.token === 'tok_good' ? { ...this.base(o.key), kind: 'paid', paymentRef: `test_${o.key}`, amountCents: o.amountCents, currency: 'USD', method: null } : { ...this.base(o.key), kind: 'failed', reason: 'declined' });
    return this.mode === 'later' ? null : e;
  }

  async refund(o: { key: string; amountCents: number }): Promise<PaymentEvent | null> {
    if (this.mode === 'down') throw new Error('payment company is down');
    this.refunds.push(o.key);
    const e = this.known.get(o.key) ?? this.keep(this.refundsFail ? { ...this.base(o.key), kind: 'refund_failed' } : { ...this.base(o.key), kind: 'refunded', refundRef: `test_${o.key}`, amountCents: o.amountCents, currency: 'USD' });
    return this.mode === 'later' ? null : e;
  }

  async find(key: string): Promise<PaymentEvent | null> {
    return this.known.get(key) ?? null;
  }

  /** An event as the company would post it to us. */
  async signed(e: PaymentEvent): Promise<{ headers: Record<string, string>; body: string }> {
    const body = JSON.stringify(e);
    return { headers: { 'content-type': 'application/json', 'x-test-signature': await signHook([this.secret], this.now(), body) }, body };
  }

  async readEvent(header: (name: string) => string | undefined, body: string, now: Date): Promise<PaymentEvent | null> {
    const sent = header('x-test-signature') ?? '';
    const t = Number(/^t=(\d{1,12}),/.exec(sent)?.[1]);
    if (!t || Math.abs(now.getTime() / 1000 - t) > TOLERANCE_SEC) return null;
    if (!timingSafeEqual(await signHook([this.secret], new Date(t * 1000), body), sent)) return null;
    const e = JSON.parse(body) as PaymentEvent;
    return { ...e, at: new Date(e.at) };
  }

  private base(key: string) {
    return { id: `evt_${randomToken(12)}`, key, at: this.now() };
  }

  private keep(e: PaymentEvent): PaymentEvent {
    this.known.set(e.key, e);
    return e;
  }
}

/** No payment company is set up yet, so only the test one exists. Undefined: paid plans can't be bought. */
export function paymentsFor(config: AppConfig): PaymentProvider | undefined {
  return config.payments === 'test' ? new TestPayments(config.siteUrl) : undefined;
}
