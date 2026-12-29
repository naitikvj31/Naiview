import { z } from 'zod';
import { readGstin } from './gstin';

/** Who sells the plans, as every invoice must say. `sac` is the service code and `lut` the export undertaking's number. */
export interface Seller {
  legalName: string;
  address: string;
  gstin: string;
  sac: string | null;
  lut: string | null;
}

type AppEnvName = 'development' | 'test' | 'production';
export type TrustStage = 'launch' | 'learning' | 'steady';

export interface AppConfig {
  env: AppEnvName;
  /** Public origin with no trailing slash, e.g. https://naiview.com */
  siteUrl: string;
  /** Secure + __Host- cookies. Always true outside local development and tests. */
  secureCookies: boolean;
  hmacKey: Uint8Array<ArrayBuffer>;
  encKey: Uint8Array<ArrayBuffer>;
  trustStage: TrustStage;
  /** Changes whenever CSS or JS changes, so browsers can cache assets for a year. */
  assetVersion: string;
  /** Staff desk origin, a separate site from siteUrl so staff cookies never reach public pages. */
  adminUrl: string;
  /** Only Google Workspace accounts at this domain can be staff. */
  staffDomain: string;
  /** Cloudflare Access in front of the staff desk. Required in production; absent locally, where a stand-in asks for the email. */
  access: { teamDomain: string; aud: string } | null;
  /** Postal address in every email's footer; anti-spam laws ask for one. Required in production. */
  mailPostalAddress: string;
  /** Cloudflare Turnstile, asked for only when sign-ins look like an attack (src/platform/human.ts). Required in production. */
  turnstile: { siteKey: string; secret: string } | null;
  /** The Grievance Officer's name, published on /grievance as India's IT Rules ask. Required in production. */
  grievanceOfficer: string | null;
  /** Amazon SES for real email (src/platform/mail.ts). Required in production. */
  ses: { region: string; accessKeyId: string; secretAccessKey: string; configurationSet: string | null } | null;
  /** The payment company. Only the test one exists, and production refuses it, so paid plans can't be bought there yet. */
  payments: 'test' | null;
  /** NaiView's own details for invoices. Without them no plan is sold, whatever payment company is set. */
  seller: Seller | null;
  /**
   * The day the plans' own limits begin. Until it is set, and until that day, no business has less than it had before
   * plans existed, so lowering what Free gives is always a choice with a date.
   */
  planLimitsFrom: Date | null;
}

const key32 = z
  .string()
  .trim()
  .transform((s, ctx) => {
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      bytes = Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));
    } catch {
      ctx.addIssue({ code: 'custom', message: 'must be base64' });
      return z.NEVER;
    }
    if (bytes.length !== 32) {
      ctx.addIssue({ code: 'custom', message: 'must decode to exactly 32 bytes' });
      return z.NEVER;
    }
    return bytes;
  });

const EnvSchema = z.object({
  APP_ENV: z.enum(['development', 'test', 'production']).default('development'),
  SITE_URL: z.url({ protocol: /^https?$/ }).default('http://localhost:8787'),
  HMAC_KEY: z.string().optional(),
  ENC_KEY: z.string().optional(),
  TRUST_STAGE: z.enum(['launch', 'learning', 'steady']).default('launch'),
  ASSET_VERSION: z.string().regex(/^[a-z0-9]{1,16}$/).optional(),
  ADMIN_URL: z.url({ protocol: /^https?$/ }).optional(),
  STAFF_DOMAIN: z.string().trim().toLowerCase().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/).default('naiview.com'),
  ACCESS_TEAM_DOMAIN: z.string().trim().toLowerCase().regex(/^[a-z0-9-]+\.cloudflareaccess\.com$/).optional(),
  ACCESS_AUD: z.string().trim().regex(/^[a-f0-9]{64}$/).optional(),
  MAIL_POSTAL_ADDRESS: z.string().trim().min(10).max(200).optional(),
  TURNSTILE_SITE_KEY: z.string().trim().regex(/^[\w-]{10,100}$/).optional(),
  TURNSTILE_SECRET_KEY: z.string().trim().regex(/^[\w-]{10,100}$/).optional(),
  GRIEVANCE_OFFICER: z.string().trim().min(3).max(80).regex(/^[\p{L} .'-]+$/u).optional(),
  SES_REGION: z.string().trim().regex(/^[a-z]{2}(-[a-z]+)+-\d$/).optional(),
  SES_ACCESS_KEY_ID: z.string().trim().regex(/^[A-Z0-9]{16,128}$/).optional(),
  SES_SECRET_ACCESS_KEY: z.string().trim().regex(/^[A-Za-z0-9/+=]{30,100}$/).optional(),
  SES_CONFIGURATION_SET: z.string().trim().regex(/^[\w-]{1,64}$/).optional(),
  PAYMENTS: z.enum(['test']).optional(),
  SELLER_LEGAL_NAME: z.string().trim().min(2).max(100).optional(),
  SELLER_ADDRESS: z.string().trim().min(10).max(200).optional(),
  SELLER_GSTIN: z.string().trim().refine((v) => readGstin(v).ok, 'must be a valid GSTIN').optional(),
  SELLER_SAC: z.string().trim().regex(/^\d{4,8}$/).optional(),
  SELLER_LUT: z.string().trim().regex(/^[A-Z0-9]{10,20}$/).optional(),
  PLAN_LIMITS_FROM: z.iso.date().optional(),
});

/** Development keys are derived from fixed labels. They are refused in production. */
function devKey(label: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(32);
  const src = new TextEncoder().encode(`naiview-dev-only:${label}`);
  for (let i = 0; i < 32; i++) out[i] = (src[i % src.length]! * 31 + i * 7) & 0xff;
  return out;
}

const DEV_HMAC_KEY = devKey('hmac');
const DEV_ENC_KEY = devKey('enc');

function sameBytes(a: Uint8Array<ArrayBuffer>, b: Uint8Array<ArrayBuffer>): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

export function loadConfig(raw: Record<string, string | undefined>): AppConfig {
  const parsed = EnvSchema.safeParse(
    Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== undefined && v !== '')),
  );
  if (!parsed.success) {
    throw new Error(`Invalid configuration: ${z.prettifyError(parsed.error)}`);
  }
  const e = parsed.data;
  const prod = e.APP_ENV === 'production';
  const siteUrl = e.SITE_URL.replace(/\/+$/, '');
  // Locally the desk lives on desk.localhost, which browsers treat as its own secure origin.
  const site = new URL(siteUrl);
  const adminUrl = (e.ADMIN_URL ?? `${site.protocol}//desk.${site.host}`).replace(/\/+$/, '');

  let hmacKey = DEV_HMAC_KEY;
  let encKey = DEV_ENC_KEY;
  if (e.HMAC_KEY) hmacKey = key32.parse(e.HMAC_KEY);
  if (e.ENC_KEY) encKey = key32.parse(e.ENC_KEY);

  if (!e.TURNSTILE_SITE_KEY !== !e.TURNSTILE_SECRET_KEY) throw new Error('TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY go together');
  const sesParts = [e.SES_REGION, e.SES_ACCESS_KEY_ID, e.SES_SECRET_ACCESS_KEY].filter(Boolean).length;
  if (sesParts !== 0 && sesParts !== 3) throw new Error('SES_REGION, SES_ACCESS_KEY_ID and SES_SECRET_ACCESS_KEY go together');
  const sellerParts = [e.SELLER_LEGAL_NAME, e.SELLER_ADDRESS, e.SELLER_GSTIN].filter(Boolean).length;
  if (sellerParts !== 0 && sellerParts !== 3) throw new Error('SELLER_LEGAL_NAME, SELLER_ADDRESS and SELLER_GSTIN go together');
  if (prod) {
    if (e.PAYMENTS === 'test') throw new Error('PAYMENTS=test takes no money: production must never use it');
    if (!e.HMAC_KEY || !e.ENC_KEY) throw new Error('HMAC_KEY and ENC_KEY are required in production');
    if (sameBytes(hmacKey, DEV_HMAC_KEY) || sameBytes(encKey, DEV_ENC_KEY)) {
      throw new Error('Development keys must never be used in production');
    }
    if (sameBytes(hmacKey, encKey)) throw new Error('HMAC_KEY and ENC_KEY must be different');
    if (!siteUrl.startsWith('https://')) throw new Error('SITE_URL must use https in production');
    if (!e.MAIL_POSTAL_ADDRESS) throw new Error('MAIL_POSTAL_ADDRESS is required in production: every email shows it');
    if (!e.ADMIN_URL?.startsWith('https://')) throw new Error('ADMIN_URL must be set and use https in production');
    if (new URL(adminUrl).host === site.host) throw new Error('ADMIN_URL must be a different host from SITE_URL');
    if (!e.ACCESS_TEAM_DOMAIN || !e.ACCESS_AUD) throw new Error('ACCESS_TEAM_DOMAIN and ACCESS_AUD are required in production: the staff desk sits behind Cloudflare Access');
    if (!e.TURNSTILE_SITE_KEY) throw new Error('TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY are required in production: sign-in asks for them under attack');
    if (/^[123]x0{20}/.test(e.TURNSTILE_SECRET_KEY ?? '')) throw new Error('Cloudflare’s Turnstile test keys always pass: production needs real ones');
    if (!e.GRIEVANCE_OFFICER) throw new Error('GRIEVANCE_OFFICER is required in production: India’s IT Rules ask us to publish the Grievance Officer’s name');
    if (!sesParts) throw new Error('SES_REGION, SES_ACCESS_KEY_ID and SES_SECRET_ACCESS_KEY are required in production: without them no email goes out');
  }

  return {
    env: e.APP_ENV,
    siteUrl,
    secureCookies: prod || siteUrl.startsWith('https://'),
    hmacKey,
    encKey,
    trustStage: e.TRUST_STAGE,
    assetVersion: e.ASSET_VERSION ?? 'v1',
    adminUrl,
    staffDomain: e.STAFF_DOMAIN,
    access: e.ACCESS_TEAM_DOMAIN && e.ACCESS_AUD ? { teamDomain: e.ACCESS_TEAM_DOMAIN, aud: e.ACCESS_AUD } : null,
    mailPostalAddress: e.MAIL_POSTAL_ADDRESS ?? 'Postal address to be added before launch',
    turnstile: e.TURNSTILE_SITE_KEY && e.TURNSTILE_SECRET_KEY ? { siteKey: e.TURNSTILE_SITE_KEY, secret: e.TURNSTILE_SECRET_KEY } : null,
    grievanceOfficer: e.GRIEVANCE_OFFICER ?? null,
    ses:
      e.SES_REGION && e.SES_ACCESS_KEY_ID && e.SES_SECRET_ACCESS_KEY
        ? { region: e.SES_REGION, accessKeyId: e.SES_ACCESS_KEY_ID, secretAccessKey: e.SES_SECRET_ACCESS_KEY, configurationSet: e.SES_CONFIGURATION_SET ?? null }
        : null,
    payments: e.PAYMENTS ?? null,
    seller: e.SELLER_LEGAL_NAME && e.SELLER_ADDRESS && e.SELLER_GSTIN ? { legalName: e.SELLER_LEGAL_NAME, address: e.SELLER_ADDRESS, gstin: e.SELLER_GSTIN.toUpperCase(), sac: e.SELLER_SAC ?? null, lut: e.SELLER_LUT ?? null } : null,
    planLimitsFrom: e.PLAN_LIMITS_FROM ? new Date(`${e.PLAN_LIMITS_FROM}T00:00:00Z`) : null,
  };
}
