/**
 * The Node server's webhook sender. The address check runs inside the connection's own lookup, so the address that was
 * checked is the address that is called: a name can't answer with a public address first and a private one after.
 */
import { lookup } from 'node:dns';
import { request } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { checkHookUrl, HOOK_TIMEOUT_MS, type HookResult, type HookSender, isPublicAddress } from './webhooks';

type Resolve = (host: string, done: (err: NodeJS.ErrnoException | null, found: { address: string; family: number }[]) => void) => void;
const systemDns: Resolve = (host, done) => lookup(host, { all: true, verbatim: true }, done);

const NOT_PUBLIC = 'ENOTPUBLIC';

export const publicOnly = (resolve: Resolve = systemDns): LookupFunction => (host, options, done) => {
  resolve(host, (err, found) => {
    if (err) return done(err, '', 0);
    if (!found.length || !found.every((f) => isPublicAddress(f.address))) return done(Object.assign(new Error('not a public address'), { code: NOT_PUBLIC }), '', 0);
    if (options.all) return done(null, found);
    done(null, found[0]!.address, found[0]!.family);
  });
};

export function nodeHooks(own: string[], resolve?: Resolve): HookSender {
  return {
    post(url, headers, body) {
      const checked = checkHookUrl(url, own);
      if (!checked.ok || isIP(checked.host)) return Promise.resolve({ kind: 'failed', why: 'not_public' });
      return new Promise<HookResult>((done) => {
        const signal = AbortSignal.timeout(HOOK_TIMEOUT_MS);
        const req = request(
          checked.url,
          { method: 'POST', headers: { ...headers, 'Content-Length': Buffer.byteLength(body) }, lookup: publicOnly(resolve), agent: false, maxHeaderSize: 8192, signal },
          (res) => {
            // Node never follows redirects. The status is all we want, so the body is dropped unread.
            done({ kind: 'answered', status: res.statusCode ?? 0 });
            res.destroy();
          },
        );
        req.on('error', (err: NodeJS.ErrnoException) => {
          const why = signal.aborted ? 'timeout' : err.code === NOT_PUBLIC ? 'not_public' : err.code === 'ENOTFOUND' || err.code === 'ENODATA' ? 'no_host' : 'connection';
          done({ kind: 'failed', why });
        });
        req.end(body);
      });
    },
  };
}
