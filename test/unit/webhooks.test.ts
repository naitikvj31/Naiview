/** Calls to an address a business typed in: what may be saved, what may be connected to, and how a call is signed. */
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { checkHookUrl, fetchHooks, isPublicAddress, signHook } from '../../src/platform/webhooks';
import { nodeHooks, publicOnly } from '../../src/platform/webhooks-node';

const OWN = ['naiview.example'];

describe('the address', () => {
  it('takes a public https address and drops the fragment', () => {
    expect(checkHookUrl(' https://Hooks.Patangcrm.example/naiview?k=1#x ', OWN)).toEqual({ ok: true, url: 'https://hooks.patangcrm.example/naiview?k=1', host: 'hooks.patangcrm.example' });
  });

  it.each([
    'http://hooks.patangcrm.example/', 'ftp://hooks.patangcrm.example/', 'javascript:alert(1)', 'hooks.patangcrm.example', '',
    'https://hooks.patangcrm.example:8443/', 'https://a:b@hooks.patangcrm.example/',
    'https://127.0.0.1/', 'https://2130706433/', 'https://0x7f.1/', 'https://0177.0.0.1/', 'https://127.1/', 'https://169.254.169.254/latest/meta-data', 'https://8.8.8.8/', 'https://[::1]/', 'https://[::ffff:10.0.0.1]/', 'https://[2606:4700::1111]/',
    'https://localhost/', 'https://db/', 'https://a.localhost/', 'https://printer.local/', 'https://metadata.google.internal/', 'https://vault.corp/', 'https://router.lan/', 'https://localhost./', 'https://metadata.google.internal./',
    'https://naiview.example/hooks/orders', 'https://desk.naiview.example/', 'https://１２７.0.0.1/', `https://hooks.patangcrm.example/${'a'.repeat(500)}`,
  ])('refuses %s', (url) => {
    expect(checkHookUrl(url, OWN).ok).toBe(false);
  });
});

describe('the network address behind the name', () => {
  it.each(['0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.168.1.1', '192.0.0.1', '192.0.2.1', '198.18.0.1', '198.51.100.1', '203.0.113.9', '224.0.0.1', '255.255.255.255', '::', '::1', '::ffff:10.0.0.1', '::ffff:a00:1', 'fc00::1', 'fd12::1', 'fe80::1', 'ff02::1', '64:ff9b::a00:1', '2002:a00:1::', '2001:db8::1', '2001::1', 'nonsense'])('%s is not public', (ip) => {
    expect(isPublicAddress(ip)).toBe(false);
  });
  it.each(['1.1.1.1', '8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700:4700::1111', '2a00:1450:4001:80b::200e'])('%s is public', (ip) => {
    expect(isPublicAddress(ip)).toBe(true);
  });
});

describe('on Node', () => {
  const look = (addresses: string[]) =>
    new Promise<string>((done) => {
      const found = addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
      publicOnly((_h, cb) => cb(null, found))('hooks.patangcrm.example', { all: false }, (err, address) => done(err ? (err as NodeJS.ErrnoException).code! : String(address)));
    });

  it('connects only to the address it checked, and refuses a name with any private address', async () => {
    expect(await look(['1.1.1.1'])).toBe('1.1.1.1');
    expect(await look(['127.0.0.1'])).toBe('ENOTPUBLIC');
    expect(await look(['1.1.1.1', '10.0.0.5'])).toBe('ENOTPUBLIC');
    expect(await look([])).toBe('ENOTPUBLIC');
  });

  it('never opens a connection to a private address, whatever the name says', async () => {
    const hooks = nodeHooks([], (_h, cb) => cb(null, [{ address: '127.0.0.1', family: 4 }]));
    expect(await hooks.post('https://hooks.patangcrm.example/', {}, '{}')).toEqual({ kind: 'failed', why: 'not_public' });
    expect(await hooks.post('https://127.0.0.1/', {}, '{}')).toEqual({ kind: 'failed', why: 'not_public' });
  });
});

describe('on a Worker', () => {
  /** A network where the name has these addresses and the server answers `status`. */
  function network(addresses: string[], answer: () => Response = () => new Response('secret words', { status: 200 })) {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetcher = (async (url: string, init?: RequestInit) => {
      if (String(url).startsWith('https://cloudflare-dns.com/')) {
        const type = String(url).endsWith('type=A') ? 1 : 28;
        return Response.json({ Status: 0, Answer: addresses.filter((a) => a.includes(':') === (type === 28)).map((data) => ({ type, data })) });
      }
      calls.push({ url: String(url), init });
      return answer();
    }) as typeof fetch;
    return { calls, hooks: fetchHooks(OWN, fetcher) };
  }

  it('calls a public host, follows no redirect and gives back only the status', async () => {
    const n = network(['1.1.1.1'], () => new Response(null, { status: 302, headers: { location: 'https://169.254.169.254/' } }));
    expect(await n.hooks.post('https://hooks.patangcrm.example/', {}, '{}')).toEqual({ kind: 'answered', status: 302 });
    expect(n.calls).toHaveLength(1);
    expect(n.calls[0]!.init?.redirect).toBe('manual');
  });

  it('refuses private addresses and unknown names before it calls', async () => {
    for (const [ips, why] of [[['10.0.0.1'], 'not_public'], [['1.1.1.1', 'fd00::1'], 'not_public'], [[], 'no_host']] as const) {
      const n = network([...ips]);
      expect(await n.hooks.post('https://hooks.patangcrm.example/', {}, '{}')).toEqual({ kind: 'failed', why });
      expect(n.calls).toEqual([]);
    }
  });
});

describe('the signature', () => {
  it('is HMAC-SHA-256 over the time, a dot and the body, once per secret', async () => {
    const at = new Date('2026-12-21T06:00:00Z');
    const t = at.getTime() / 1000;
    const mac = (s: string) => createHmac('sha256', s).update(`${t}.{"a":1}`).digest('hex');
    expect(await signHook(['new', 'old'], at, '{"a":1}')).toBe(`t=${t},v1=${mac('new')},v1=${mac('old')}`);
  });
});
