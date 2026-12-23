/**
 * Small, dependency-free crypto helpers built on Web Crypto, so the same code
 * runs on Cloudflare Workers, Node.js and in tests.
 */

const te = new TextEncoder();
const td = new TextDecoder();

export function b64urlEncode(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64urlDecode(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  return Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
}

export function randomBytes(n: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(n);
  crypto.getRandomValues(out);
  return out;
}

/** URL-safe random token. 32 bytes = 256 bits. */
export function randomToken(bytes = 32): string {
  return b64urlEncode(randomBytes(bytes));
}

/** Uniform random digits (rejection sampling, no modulo bias). */
export function randomDigits(len: number): string {
  let out = '';
  while (out.length < len) {
    for (const b of randomBytes(len * 2)) {
      if (b < 250 && out.length < len) out += String(b % 10);
    }
  }
  return out;
}

const CROCKFORD = '0123456789abcdefghjkmnpqrstvwxyz';

/** Short random id from a 32-letter alphabet with no look-alike letters (i, l, o, u). */
export function randomId(len: number, alphabet = CROCKFORD): string {
  let out = '';
  const max = 256 - (256 % alphabet.length);
  while (out.length < len) {
    for (const b of randomBytes(len * 2)) {
      if (b < max && out.length < len) out += alphabet[b % alphabet.length];
    }
  }
  return out;
}

/** Time-ordered UUID version 7 (RFC 9562). */
export function uuidv7(now: number = Date.now()): string {
  const b = randomBytes(16);
  const ts = BigInt(now);
  for (let i = 0; i < 6; i++) b[i] = Number((ts >> BigInt(8 * (5 - i))) & 0xffn);
  b[6] = (b[6]! & 0x0f) | 0x70;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Constant-time string comparison (length is not secret here). */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function toHex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(s: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', te.encode(s)));
}

/**
 * Keyed hashing (HMAC-SHA-256) and field encryption (AES-256-GCM).
 * Every hash names its purpose, so a hash made for one use can never match another.
 */
export class Keyring {
  private constructor(
    private readonly hmacKey: CryptoKey,
    private readonly encKey: CryptoKey,
  ) {}

  static async create(hmacKey: Uint8Array<ArrayBuffer>, encKey: Uint8Array<ArrayBuffer>): Promise<Keyring> {
    const h = await crypto.subtle.importKey('raw', hmacKey, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const e = await crypto.subtle.importKey('raw', encKey, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    return new Keyring(h, e);
  }

  async hash(purpose: string, value: string): Promise<string> {
    const sig = await crypto.subtle.sign('HMAC', this.hmacKey, te.encode(`${purpose}\u0000${value}`));
    return toHex(sig);
  }

  /** Short signature for tokens placed in forms or cookies. */
  async sign(purpose: string, value: string): Promise<string> {
    return (await this.hash(`sig:${purpose}`, value)).slice(0, 32);
  }

  async verify(purpose: string, value: string, sig: string): Promise<boolean> {
    return timingSafeEqual(await this.sign(purpose, value), sig);
  }

  async encrypt(plain: string): Promise<string> {
    const iv = randomBytes(12);
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.encKey, te.encode(plain));
    return `v1.${b64urlEncode(iv)}.${b64urlEncode(new Uint8Array(ct))}`;
  }

  async decrypt(box: string): Promise<string> {
    const [v, iv, ct] = box.split('.');
    if (v !== 'v1' || !iv || !ct) throw new Error('Unknown ciphertext format');
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64urlDecode(iv) }, this.encKey, b64urlDecode(ct));
    return td.decode(pt);
  }

  /**
   * Encrypts a file with a key of its own. `keyBox` is that key, itself encrypted; it is kept apart from the file,
   * so deleting it makes every copy of the file unreadable, backups included.
   */
  async sealFile(bytes: Uint8Array<ArrayBuffer>): Promise<{ sealed: Uint8Array<ArrayBuffer>; keyBox: string }> {
    const raw = randomBytes(32);
    const key = await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt']);
    const iv = randomBytes(12);
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes));
    const sealed = new Uint8Array(iv.length + ct.length);
    sealed.set(iv);
    sealed.set(ct, iv.length);
    return { sealed, keyBox: await this.encrypt(b64urlEncode(raw)) };
  }

  async openFile(sealed: Uint8Array<ArrayBuffer>, keyBox: string): Promise<Uint8Array<ArrayBuffer>> {
    const key = await crypto.subtle.importKey('raw', b64urlDecode(await this.decrypt(keyBox)), { name: 'AES-GCM' }, false, ['decrypt']);
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.slice(0, 12) }, key, sealed.slice(12)));
  }
}
