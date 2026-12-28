/** Logos from strangers: only a still, square PNG, JPEG or WebP gets through, and only its picture. */
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { cleanPicture } from '../../src/platform/picture';
import { JPEG, PNG, WEBP } from '../pictures';

const RULES = { minSide: 64, maxSide: 512 };
const latin = (b: Uint8Array) => Buffer.from(b).toString('latin1');
const bytes = (...parts: (Uint8Array | string)[]) => new Uint8Array(Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p, 'latin1') : Buffer.from(p)))));
const why = async (b: Uint8Array<ArrayBuffer>) => {
  const r = await cleanPicture(b, RULES);
  return r.ok ? 'ok' : r.why;
};
const kept = async (b: Uint8Array<ArrayBuffer>) => {
  const r = await cleanPicture(b, RULES);
  if (!r.ok) throw new Error(r.why);
  return r.picture;
};

function crc(b: Uint8Array): number {
  let c = 0xffffffff;
  for (const x of b) {
    c ^= x;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}
const u32 = (n: number) => Buffer.from([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const chunk = (name: string, data: Uint8Array | string = '') => {
  const body = bytes(name, data);
  return bytes(u32(body.length - 4), body, u32(crc(body)));
};
const SIG = PNG.slice(0, 8);
const ihdr = (w: number, h: number, depth = 8, colour = 0, interlace = 0) => chunk('IHDR', bytes(u32(w), u32(h), Uint8Array.of(depth, colour, 0, 0, interlace)));
const grey = (side: number, raw = new Uint8Array(side * (side + 1))) => bytes(SIG, ihdr(side, side), chunk('IDAT', deflateSync(raw)), chunk('IEND'));

describe('a picture we show to everyone', () => {
  it('keeps the picture of a real PNG, JPEG and WebP, and its size', async () => {
    for (const [file, type] of [[PNG, 'image/png'], [JPEG, 'image/jpeg'], [WEBP, 'image/webp']] as const) {
      const p = await kept(file);
      expect({ type: p.type, width: p.width, height: p.height }).toEqual({ type, width: 64, height: 64 });
      // Cleaning a clean file changes nothing more.
      expect((await kept(p.bytes)).bytes).toEqual(p.bytes);
    }
  });

  it('leaves notes, places and anything after the end behind', async () => {
    const note = '<script>alert(1)</script>GPS 12.97';
    const png = await kept(bytes(PNG.slice(0, 33), chunk('tEXt', `Comment\0${note}`), chunk('eXIf', note), chunk('iCCP', note), chunk('acTL', note), PNG.slice(33), note));
    expect(png.bytes).toEqual((await kept(PNG)).bytes);

    const app1 = bytes(Uint8Array.of(0xff, 0xe1, 0, note.length + 2), note);
    const com = bytes(Uint8Array.of(0xff, 0xfe, 0, note.length + 2), note);
    const jpeg = await kept(bytes(JPEG.slice(0, 2), app1, com, JPEG.slice(2), note));
    expect(jpeg.bytes).toEqual((await kept(JPEG)).bytes);
    expect(latin(jpeg.bytes)).not.toContain('JFIF');

    const riff = (body: Uint8Array) => {
      const n = Buffer.alloc(4);
      n.writeUInt32LE(body.length + 4);
      return bytes('RIFF', n, 'WEBP', body);
    };
    const n = Buffer.alloc(4);
    n.writeUInt32LE(note.length);
    const webp = await kept(bytes(riff(bytes(WEBP.slice(12), 'EXIF', n, note, note.length % 2 ? '\0' : '')), note));
    expect(webp.bytes).toEqual((await kept(WEBP)).bytes);
  });

  it('goes by the bytes, never the name, and refuses SVG, GIF, PDF and pages', async () => {
    for (const s of ['<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>', 'GIF89a\x40\x00\x40\x00', '%PDF-1.7', '<!doctype html><script>1</script>', 'RIFF\x04\0\0\0WAVE', '']) expect(await why(bytes(s)), s).toBe('type');
  });

  it('reads the size from the header first: too big, too small and not square', async () => {
    expect(await why(bytes(SIG, ihdr(60_000, 60_000)))).toBe('size');
    expect(await why(bytes(SIG, ihdr(63, 63)))).toBe('size');
    expect(await why(bytes(SIG, ihdr(100, 101)))).toBe('shape');
    const sof = latin(JPEG).indexOf('\xff\xc0');
    const wide = JPEG.slice();
    wide.set([0xff, 0xff], sof + 7);
    expect(await why(wide)).toBe('size');
    const w = WEBP.slice();
    w.set([0xff, 0x3f], latin(WEBP).indexOf('VP8 ') + 14);
    expect(await why(w)).toBe('size');
  });

  it('refuses files that lie or stop short, a PNG that unpacks to more than its size, and animation', async () => {
    expect(await why(grey(64))).toBe('ok');
    expect(await why(grey(64, new Uint8Array(50_000_000)))).toBe('broken');
    expect(await why(grey(64, new Uint8Array(100)))).toBe('broken');
    expect(await why(grey(64, new Uint8Array(64 * 65).fill(9)))).toBe('broken');
    for (const file of [PNG, JPEG, WEBP]) {
      for (const part of [0.2, 0.5, 0.9]) expect(await why(file.slice(0, Math.floor(file.length * part))), `${latin(file.slice(0, 4))} ${part}`).toBe('broken');
    }
    const flipped = PNG.slice();
    flipped[60]! ^= 1;
    expect(await why(flipped)).toBe('broken');
    // Hidden bytes in a table segment, past its last table.
    const at = latin(JPEG).indexOf('\xff\xdb');
    const size = (JPEG[at + 2]! << 8) | JPEG[at + 3]!;
    expect(await why(bytes(JPEG.slice(0, at + 2), Uint8Array.of((size + 3) >> 8, (size + 3) & 255), JPEG.slice(at + 4, at + 2 + size), 'abc', JPEG.slice(at + 2 + size)))).toBe('broken');
    expect(await why(bytes('RIFF', Uint8Array.of(12, 0, 0, 0), 'WEBP', 'ANIM', new Uint8Array(4)))).toBe('animated');
  });

  it('reads interlaced and palette PNGs', async () => {
    const raw = new Uint8Array([[8, 8], [8, 8], [16, 8], [16, 16], [32, 16], [32, 32], [64, 32]].reduce((n, [w, h]) => n + (w! + 1) * h!, 0));
    expect(await why(bytes(SIG, ihdr(64, 64, 8, 0, 1), chunk('IDAT', deflateSync(raw)), chunk('IEND')))).toBe('ok');
    const two = new Uint8Array(64 * 9);
    expect(await why(bytes(SIG, ihdr(64, 64, 1, 3), chunk('PLTE', new Uint8Array(6)), chunk('IDAT', deflateSync(two)), chunk('IEND')))).toBe('ok');
    expect(await why(bytes(SIG, ihdr(64, 64, 1, 3), chunk('IDAT', deflateSync(two)), chunk('IEND')))).toBe('broken');
  });

  it('never throws on noise', async () => {
    let seed = 7;
    const next = () => (seed = (seed * 1_103_515_245 + 12_345) & 0x7fffffff);
    for (const file of [PNG, JPEG, WEBP]) {
      for (let i = 0; i < 400; i++) {
        const f = file.slice();
        for (let k = 0; k < 4; k++) f[8 + (next() % (f.length - 8))] = next() & 255;
        expect(['ok', 'broken', 'size', 'shape', 'animated', 'type']).toContain(await why(f));
      }
    }
  });
});
