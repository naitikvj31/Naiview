/**
 * Pictures strangers send that we show to everyone. Nothing here trusts a file: the kind comes from its bytes, the size
 * from its header before anything else is read, and the file we keep is written again from the parts a browser needs to
 * draw it. Notes, places, colour profiles, animation, thumbnails and anything after the picture's end are left behind.
 *
 * A PNG's pixels are unpacked and packed again. JPEG and WebP pixels stay packed, inside a new file whose every other
 * part is checked to its exact length. It runs on Workers and Node alike, so there is no native image library.
 */
export type PictureType = 'image/png' | 'image/jpeg' | 'image/webp';
export const PICTURE_EXT: Record<PictureType, 'png' | 'jpg' | 'webp'> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

type Bytes = Uint8Array<ArrayBuffer>;
interface Picture {
  type: PictureType;
  width: number;
  height: number;
  bytes: Bytes;
}
export interface PictureRules {
  minSide: number;
  maxSide: number;
}
export type PictureResult = { ok: true; picture: Picture } | { ok: false; why: 'type' | 'size' | 'shape' | 'broken' | 'animated' };

/** Thrown inside this file only, and answered as a refusal. */
class Refused extends Error {
  constructor(readonly why: Exclude<PictureResult, { ok: true }>['why']) {
    super(why);
  }
}
const refuse = (why: Refused['why']): never => {
  throw new Refused(why);
};
const need = (ok: boolean): void => {
  if (!ok) refuse('broken');
};

const starts = (b: Bytes, sig: readonly number[], at = 0) => sig.every((v, i) => b[at + i] === v);
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const ascii = (s: string): Bytes => new TextEncoder().encode(s) as Bytes;
const tagAt = (b: Bytes, at: number) => String.fromCharCode(...b.subarray(at, at + 4));

function join(parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function checkSides(width: number, height: number, r: PictureRules) {
  if (width < r.minSide || height < r.minSide || width > r.maxSide || height > r.maxSide) refuse('size');
  if (width !== height) refuse('shape');
}

// ---- PNG ---------------------------------------------------------------------------------------------------

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = (b: Uint8Array): number => {
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const u32 = (n: number): Bytes => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n);
  return b;
};
const pngChunk = (name: string, data: Uint8Array): Bytes => {
  const body = join([ascii(name), data]);
  return join([u32(data.length), body, u32(crc32(body))]);
};

/** Reads a stream to exactly `size` bytes. One that unpacks to more is dropped as soon as it passes that. */
async function inflate(data: Bytes, size: number): Promise<Bytes> {
  const out = new Uint8Array(size);
  let at = 0;
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (at + value.length > size) {
        await reader.cancel().catch(() => undefined);
        return refuse('broken');
      }
      out.set(value, at);
      at += value.length;
    }
  } catch (err) {
    if (err instanceof Refused) throw err;
    refuse('broken');
  }
  need(at === size);
  return out;
}
const deflate = async (data: Bytes): Promise<Bytes> => new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());

/** Samples per pixel, and the depths each colour type may have. */
const PNG_COLOURS: Record<number, [number, readonly number[]]> = { 0: [1, [1, 2, 4, 8, 16]], 2: [3, [8, 16]], 3: [1, [1, 2, 4, 8]], 4: [2, [8, 16]], 6: [4, [8, 16]] };
/** Adam7: each pass's first column and row, then its steps. */
const PASSES = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] as const;

async function png(b: Bytes, rules: PictureRules): Promise<Picture> {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  need(b.length >= 33 && view.getUint32(8) === 13 && tagAt(b, 12) === 'IHDR');
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  checkSides(width, height, rules);
  const [depth, colour, compression, filter, interlace] = [b[24]!, b[25]!, b[26], b[27], b[28]!];
  const kind = PNG_COLOURS[colour];
  need(!!kind && kind[1].includes(depth) && compression === 0 && filter === 0 && interlace <= 1);
  const samples = kind![0];

  let palette: Bytes | null = null;
  let clear: Bytes | null = null;
  const packed: Bytes[] = [];
  let ended = false;
  for (let at = 8; at < b.length && !ended; ) {
    need(at + 12 <= b.length);
    const size = view.getUint32(at);
    need(size <= b.length - at - 12);
    const name = tagAt(b, at + 4);
    const data = b.slice(at + 8, at + 8 + size);
    need(view.getUint32(at + 8 + size) === crc32(b.subarray(at + 4, at + 8 + size)));
    if (name === 'IDAT') packed.push(data);
    else if (name === 'PLTE') {
      need(!palette && !packed.length && size > 0 && size <= 768 && size % 3 === 0 && colour !== 0 && colour !== 4);
      palette = data;
    } else if (name === 'tRNS') {
      need(!clear && !packed.length && (colour === 0 ? size === 2 : colour === 2 ? size === 6 : colour === 3 && !!palette && size > 0 && size <= palette.length / 3));
      clear = data;
    } else if (name === 'IEND') ended = true;
    at += size + 12;
  }
  need(ended && packed.length > 0 && (colour !== 3 || !!palette));

  // Each row is one filter byte and its pixels.
  const rows: [number, number][] = interlace
    ? PASSES.map(([x, y, dx, dy]) => [Math.ceil((width - x) / dx), Math.ceil((height - y) / dy)] as [number, number]).filter(([w, h]) => w > 0 && h > 0)
    : [[width, height]];
  const rowBytes = (w: number) => 1 + Math.ceil((w * samples * depth) / 8);
  const pixels = await inflate(join(packed), rows.reduce((n, [w, h]) => n + rowBytes(w) * h, 0));
  let at = 0;
  for (const [w, h] of rows) {
    for (let y = 0; y < h; y++, at += rowBytes(w)) need(pixels[at]! <= 4);
  }
  const bytes = join([
    Uint8Array.from(PNG_SIG),
    pngChunk('IHDR', b.subarray(16, 29)),
    ...(palette ? [pngChunk('PLTE', palette)] : []),
    ...(clear ? [pngChunk('tRNS', clear)] : []),
    pngChunk('IDAT', await deflate(pixels)),
    pngChunk('IEND', new Uint8Array()),
  ]);
  return { type: 'image/png', width, height, bytes };
}

// ---- JPEG --------------------------------------------------------------------------------------------------

const MAX_SCANS = 32;

/** Whether a table segment's body holds whole tables and nothing after them. */
function wholeTables(marker: number, body: Bytes): boolean {
  let at = 0;
  while (at < body.length) {
    if (marker === 0xdb) at += 1 + (body[at]! >> 4 ? 128 : 64);
    else {
      if (at + 17 > body.length) return false;
      at += 17 + body.subarray(at + 1, at + 17).reduce((n, x) => n + x, 0);
    }
  }
  return body.length > 0 && at === body.length;
}

function jpeg(b: Bytes, rules: PictureRules): Picture {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const keep: Uint8Array[] = [Uint8Array.of(0xff, 0xd8)];
  let width = 0;
  let height = 0;
  let scans = 0;
  let at = 2;
  for (;;) {
    need(at + 2 <= b.length && b[at] === 0xff);
    const marker = b[at + 1]!;
    // Any number of FF bytes may stand before a marker.
    if (marker === 0xff) {
      at++;
      continue;
    }
    if (marker === 0xd9) break;
    need(at + 4 <= b.length);
    const size = view.getUint16(at + 2);
    const end = at + 2 + size;
    need(size >= 2 && end <= b.length);
    const segment = b.slice(at, end);
    const body = segment.subarray(4) as Bytes;
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      need(!width && body.length >= 6);
      height = view.getUint16(at + 5);
      width = view.getUint16(at + 7);
      checkSides(width, height, rules);
      // Grey or colour. Four parts is print ink, which browsers draw in different colours.
      need(body[0] === 8 && (body[5] === 1 || body[5] === 3) && body.length === 6 + 3 * body[5]!);
      keep.push(segment);
    } else if (marker === 0xdb || marker === 0xc4) {
      need(wholeTables(marker, body));
      keep.push(segment);
    } else if (marker === 0xdd) {
      need(body.length === 2);
      keep.push(segment);
    } else if (marker === 0xee && body.length >= 12 && starts(body, [0x41, 0x64, 0x6f, 0x62, 0x65])) {
      // Says whether the colours are RGB; without it they come out wrong. Written again with only that byte from the file.
      keep.push(Uint8Array.of(0xff, 0xee, 0, 14, 0x41, 0x64, 0x6f, 0x62, 0x65, 0, 100, 0, 0, 0, 0, Math.min(body[11]!, 2)));
    } else if (marker === 0xda) {
      need(width > 0 && ++scans <= MAX_SCANS && body.length === 4 + 2 * body[0]!);
      let stop = end;
      // Pixels run to the next real marker: FF00 is a plain FF, and FFD0 to FFD7 only mark places in them.
      while (stop + 1 < b.length && !(b[stop] === 0xff && b[stop + 1] !== 0 && !(b[stop + 1]! >= 0xd0 && b[stop + 1]! <= 0xd7))) stop++;
      need(stop + 1 < b.length && stop > end);
      keep.push(segment, b.slice(end, stop));
      at = stop;
      continue;
    } else {
      // Notes and app data (places, names, thumbnails) are dropped. Any other marker isn't in a picture browsers draw.
      need((marker >= 0xe0 && marker <= 0xef) || marker === 0xfe);
    }
    at = end;
  }
  need(scans > 0);
  keep.push(Uint8Array.of(0xff, 0xd9));
  return { type: 'image/jpeg', width, height, bytes: join(keep) };
}

// ---- WebP --------------------------------------------------------------------------------------------------

const riffChunk = (name: string, data: Uint8Array): Bytes => {
  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, data.length, true);
  return join([ascii(name), size, data, new Uint8Array(data.length % 2)]);
};

function webp(b: Bytes, rules: PictureRules): Picture {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  need(b.length >= 20);
  const end = 8 + view.getUint32(4, true);
  need(end <= b.length);
  const found = new Map<string, Bytes>();
  for (let at = 12; at < end; ) {
    need(at + 8 <= end);
    const size = view.getUint32(at + 4, true);
    need(size <= end - at - 8);
    const name = tagAt(b, at);
    if (name === 'ANIM' || name === 'ANMF') refuse('animated');
    if (name === 'VP8 ' || name === 'VP8L' || name === 'ALPH') {
      need(!found.has(name));
      found.set(name, b.slice(at + 8, at + 8 + size));
    }
    at += 8 + size + (size % 2);
  }
  const lossy = found.get('VP8 ');
  const exact = found.get('VP8L');
  need(!lossy !== !exact);
  const body = (lossy ?? exact)!;
  const v = new DataView(body.buffer, body.byteOffset, body.byteLength);
  let width: number;
  let height: number;
  if (lossy) {
    // A key frame, and its start code.
    need(body.length > 10 && (body[0]! & 1) === 0 && starts(body, [0x9d, 0x01, 0x2a], 3));
    width = v.getUint16(6, true) & 0x3fff;
    height = v.getUint16(8, true) & 0x3fff;
  } else {
    need(body.length > 5 && body[0] === 0x2f);
    const bits = v.getUint32(1, true);
    width = (bits & 0x3fff) + 1;
    height = ((bits >>> 14) & 0x3fff) + 1;
    need(bits >>> 29 === 0);
  }
  checkSides(width, height, rules);
  const alpha = lossy ? found.get('ALPH') : undefined;
  const parts: Bytes[] = [];
  if (alpha) {
    const head = new Uint8Array(10);
    const h = new DataView(head.buffer);
    // Transparency is the only extra this file may say it has.
    head[0] = 0x10;
    h.setUint16(4, (width - 1) & 0xffff, true);
    h.setUint16(7, (height - 1) & 0xffff, true);
    parts.push(riffChunk('VP8X', head), riffChunk('ALPH', alpha));
  }
  parts.push(riffChunk(lossy ? 'VP8 ' : 'VP8L', body));
  return { type: 'image/webp', width, height, bytes: riffChunk('RIFF', join([ascii('WEBP'), ...parts])) };
}

/** Checks a square picture and writes it again with nothing in it but the picture. */
export async function cleanPicture(b: Bytes, rules: PictureRules): Promise<PictureResult> {
  try {
    if (starts(b, PNG_SIG)) return { ok: true, picture: await png(b, rules) };
    if (starts(b, [0xff, 0xd8, 0xff])) return { ok: true, picture: jpeg(b, rules) };
    if (starts(b, [0x52, 0x49, 0x46, 0x46]) && starts(b, [0x57, 0x45, 0x42, 0x50], 8)) return { ok: true, picture: webp(b, rules) };
    return { ok: false, why: 'type' };
  } catch (err) {
    if (err instanceof Refused) return { ok: false, why: err.why };
    throw err;
  }
}
