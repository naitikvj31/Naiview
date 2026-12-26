/** TXT record lookups, for businesses proving a domain (Y04): DNS over HTTPS in production, a map elsewhere. */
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

export function dohLookup(fetcher: typeof fetch = fetch, endpoint = 'https://cloudflare-dns.com/dns-query'): TxtLookup {
  return {
    async txt(name) {
      try {
        const res = await fetcher(`${endpoint}?name=${encodeURIComponent(name)}&type=TXT`, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(5000) });
        if (!res.ok) return null;
        const body = (await res.json()) as { Status?: number; Answer?: { type: number; data: string }[] };
        // 3 is "no such name": an answer, not a failure.
        if (body.Status === 3) return [];
        if (body.Status !== 0) return null;
        return (body.Answer ?? []).filter((a) => a.type === 16).map((a) => joinTxt(a.data));
      } catch {
        return null;
      }
    },
  };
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
