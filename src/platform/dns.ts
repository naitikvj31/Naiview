/** Record lookups: TXT for businesses proving a domain (Y04), addresses for webhooks. DNS over HTTPS in production, a map elsewhere. */
import type { AppConfig } from './config';

export interface TxtLookup {
  /** The TXT records at a name; empty when there are none, null when the lookup itself failed. */
  txt(name: string): Promise<string[] | null>;
}

/** A record over 255 bytes comes as several quoted strings: they join into one. */
export function joinTxt(data: string): string {
  const parts = data.match(/"((?:[^"\\]|\\.)*)"/g);
  return parts ? parts.map((p) => p.slice(1, -1).replace(/\\(.)/g, '$1')).join('') : data;
}

const RECORD = { A: 1, TXT: 16, AAAA: 28 } as const;
const RESOLVER = 'https://cloudflare-dns.com/dns-query';

/** The records of one type at a name; empty when there are none, null when the lookup itself failed. */
export async function doh(fetcher: typeof fetch, name: string, type: keyof typeof RECORD, endpoint = RESOLVER): Promise<string[] | null> {
  try {
    const res = await fetcher(`${endpoint}?name=${encodeURIComponent(name)}&type=${type}`, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const body = (await res.json()) as { Status?: number; Answer?: { type: number; data: string }[] };
    // 3 is "no such name": an answer, not a failure.
    if (body.Status === 3) return [];
    if (body.Status !== 0) return null;
    return (body.Answer ?? []).filter((a) => a.type === RECORD[type]).map((a) => a.data);
  } catch {
    return null;
  }
}

export function dohLookup(fetcher: typeof fetch = fetch, endpoint = RESOLVER): TxtLookup {
  return { txt: async (name) => (await doh(fetcher, name, 'TXT', endpoint))?.map(joinTxt) ?? null };
}

/** Locally and in tests nothing goes out: tests put records in the map. */
export class LocalDns implements TxtLookup {
  readonly records = new Map<string, string[]>();
  async txt(name: string): Promise<string[] | null> {
    return this.records.get(name) ?? [];
  }
}

export function dnsFor(config: AppConfig): TxtLookup {
  return config.env === 'production' ? dohLookup() : new LocalDns();
}
