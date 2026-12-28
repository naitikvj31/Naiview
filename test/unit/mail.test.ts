/** Amazon SES: the request signature, the MIME message, and what a refusal says. */
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/platform/config';
import type { MailMessage } from '../../src/platform/deps';
import { MailUnsure } from '../../src/platform/deps';
import { buildMime, encodedWords, mailerFor, SesMailer, signV4 } from '../../src/platform/mail';

const NOW = new Date('2026-12-22T06:00:00.000Z');
const MSG: MailMessage = {
  to: 'riya@patangcrm.example',
  from: 'NaiView for Patang Labs’ team <invites@invite.naiview.com>',
  subject: 'How’s Patang CRM working for you? नमस्ते',
  text: 'Hi Riya,\nWrite your review: https://naiview.com/r/abc\n',
  html: '<p>Hi Riya, <a href="https://naiview.com/r/abc">write your review</a> ✓</p>',
  unsubscribeUrl: 'https://naiview.com/invites/stop/abc.def',
  kind: 'E01',
};

const decodeWords = (s: string) =>
  s.replace(/\?=\s+(?==\?UTF-8)/g, '?=').replace(/\?=\s+</g, '?= <').replace(/=\?UTF-8\?B\?([^?]+)\?=/g, (_, b: string) => new TextDecoder().decode(Uint8Array.from(atob(b), (c) => c.charCodeAt(0))));

function parse(mime: string) {
  const [head, ...rest] = mime.split('\r\n\r\n');
  const headers = new Map<string, string>();
  for (const line of head!.replace(/\r\n /g, ' ').split('\r\n')) {
    const at = line.indexOf(': ');
    headers.set(line.slice(0, at), line.slice(at + 2));
  }
  const body = rest.join('\r\n\r\n');
  const parts = body.split(/--nv-test(?:--)?\r\n/).filter((p) => p.includes('Content-Type'));
  const decoded = parts.map((p) => {
    const [ph, data] = p.split('\r\n\r\n');
    return { type: /Content-Type: ([^;]+)/.exec(ph!)![1], text: new TextDecoder().decode(Uint8Array.from(atob(data!.replace(/\r\n/g, '')), (c) => c.charCodeAt(0))), lines: data!.split('\r\n') };
  });
  return { headers, decoded, head: head! };
}

describe('Signature Version 4', () => {
  it('matches the get-vanilla case from AWS’s published test suite', async () => {
    const h = await signV4({
      method: 'GET',
      url: 'https://example.amazonaws.com/',
      headers: {},
      body: '',
      region: 'us-east-1',
      service: 'service',
      accessKeyId: 'AKIDEXAMPLE',
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
      now: new Date('2015-08-30T12:36:00Z'),
    });
    expect(h['x-amz-date']).toBe('20150830T123600Z');
    expect(h.authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31',
    );
  });
});

describe('the MIME message', () => {
  it('encodes names and subjects of any language, and carries both bodies and the one-click stop', () => {
    const { headers, decoded, head } = parse(buildMime(MSG, NOW, 'nv-test'));
    expect(decodeWords(headers.get('Subject')!)).toBe(MSG.subject);
    expect(decodeWords(headers.get('From')!)).toBe(MSG.from);
    expect(headers.get('To')).toBe(MSG.to);
    expect(headers.get('Date')).toBe('Tue, 22 Dec 2026 06:00:00 +0000');
    expect(headers.get('List-Unsubscribe')).toBe(`<${MSG.unsubscribeUrl}>`);
    expect(headers.get('List-Unsubscribe-Post')).toBe('List-Unsubscribe=One-Click');
    expect(decoded.map((p) => [p.type, p.text])).toEqual([
      ['text/plain', MSG.text],
      ['text/html', MSG.html],
    ]);
    // Lines within the limits mail servers keep to; only the stop link may be long, and never near 998.
    for (const line of head.split('\r\n')) expect(line.length).toBeLessThanOrEqual(line.startsWith('List-Unsubscribe:') ? 998 : 78);
    for (const p of decoded) for (const line of p.lines) expect(line.length).toBeLessThanOrEqual(76);
  });

  it('leaves the stop headers off emails that must always come', () => {
    const mime = buildMime({ ...MSG, unsubscribeUrl: undefined, from: 'NaiView <account@naiview.com>' }, NOW, 'nv-test');
    expect(mime).not.toContain('List-Unsubscribe');
    expect(decodeWords(parse(mime).headers.get('From')!)).toBe('NaiView <account@naiview.com>');
  });

  it('refuses anything that could add a header', () => {
    expect(() => buildMime({ ...MSG, subject: 'Hi\r\nBcc: x@evil.example' }, NOW, 'b')).toThrow('Bad header');
    expect(() => buildMime({ ...MSG, to: 'riya@patangcrm.example\r\nBcc: x@evil.example' }, NOW, 'b')).toThrow('Bad recipient');
    expect(() => buildMime({ ...MSG, from: 'NaiView <a@b.example>\nBcc: x@evil.example' }, NOW, 'b')).toThrow('Bad header');
    expect(() => buildMime({ ...MSG, unsubscribeUrl: 'https://naiview.com/x>\r\nBcc: y' }, NOW, 'b')).toThrow('Bad header');
    expect(() => buildMime({ ...MSG, unsubscribeUrl: 'http://naiview.com/x' }, NOW, 'b')).toThrow('Bad header');
  });

  it('never splits a character between encoded words', () => {
    const long = 'आपका समीक्षा निमंत्रण अभी खुला है, कृपया अपना अनुभव लिखें'.repeat(2);
    const words = encodedWords(long).split('\r\n ');
    expect(words.length).toBeGreaterThan(3);
    for (const w of words) expect(w.length).toBeLessThanOrEqual(75);
    expect(decodeWords(encodedWords(long))).toBe(long);
  });
});

describe('sending through SES', () => {
  const settings = { region: 'ap-south-1', accessKeyId: 'AKIAEXAMPLE000000000', secretAccessKey: 'example0secret0key0for0tests0only0000000', configurationSet: 'naiview' };

  it('posts a signed raw message to SES in the chosen region', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response('{"MessageId":"1"}', { status: 200 });
    }) as unknown as typeof fetch;
    await new SesMailer(settings, fake, () => NOW).send(MSG);
    expect(calls).toHaveLength(1);
    const { url, init } = calls[0]!;
    expect(url).toBe('https://email.ap-south-1.amazonaws.com/v2/email/outbound-emails');
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE000000000\/20261222\/ap-south-1\/ses\/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=[0-9a-f]{64}$/);
    expect(headers['x-amz-date']).toBe('20261222T060000Z');
    expect(headers.host).toBeUndefined();
    const body = JSON.parse(String(init.body));
    expect(body.Destination).toEqual({ ToAddresses: [MSG.to] });
    expect(body.ConfigurationSetName).toBe('naiview');
    const mime = new TextDecoder().decode(Uint8Array.from(atob(body.Content.Raw.Data), (c) => c.charCodeAt(0)));
    expect(mime).toContain(`To: ${MSG.to}\r\n`);
    expect(mime).toContain('List-Unsubscribe-Post: List-Unsubscribe=One-Click');
  });

  it('throws on a refusal, so the outbox tries again, without the address in the error', async () => {
    const fake = (async () =>
      new Response('{"message":"Email address is not verified: riya@patangcrm.example"}', { status: 400, headers: { 'x-amzn-ErrorType': 'MessageRejected:http://internal.amazon.com/' } })) as unknown as typeof fetch;
    const err = await new SesMailer(settings, fake, () => NOW).send(MSG).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe('SES refused E01: 400 MessageRejected');
  });

  it('says when an email may have gone: no answer came, unlike a refusal', async () => {
    const lost = (async () => {
      throw new DOMException('The operation timed out for riya@patangcrm.example', 'TimeoutError');
    }) as unknown as typeof fetch;
    const err = await new SesMailer(settings, lost, () => NOW).send(MSG).catch((e: Error) => e);
    expect(err).toBeInstanceOf(MailUnsure);
    expect((err as Error).message).toBe('No answer from SES for E01: TimeoutError');
    const refused = (async () => new Response('{}', { status: 503 })) as unknown as typeof fetch;
    expect(await new SesMailer(settings, refused, () => NOW).send(MSG).catch((e: Error) => e)).not.toBeInstanceOf(MailUnsure);
  });

  it('uses SES only when it is set up, and otherwise refuses to pretend', async () => {
    const dev = loadConfig({ APP_ENV: 'development' });
    await expect(mailerFor(dev).send(MSG)).rejects.toThrow('No email provider is configured');
    const withSes = loadConfig({ APP_ENV: 'development', SES_REGION: 'ap-south-1', SES_ACCESS_KEY_ID: settings.accessKeyId, SES_SECRET_ACCESS_KEY: settings.secretAccessKey });
    expect(withSes.ses).toEqual({ ...settings, configurationSet: null });
    expect(mailerFor(withSes)).toBeInstanceOf(SesMailer);
    expect(() => loadConfig({ APP_ENV: 'development', SES_REGION: 'ap-south-1' })).toThrow(/go together/);
  });
});
