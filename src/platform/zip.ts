/**
 * A ZIP file without compression. A person's data copy is a few small JSON files and the odd image or PDF, which
 * compress little anyway, so storing is enough and needs no library. Every ZIP reader opens it.
 */
const te = new TextEncoder();

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export interface ZipEntry {
  name: string;
  data: Uint8Array | string;
}

/** MS-DOS time and date, which is all a ZIP header can hold. */
function dosTime(d: Date): [number, number] {
  const time = (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | Math.floor(d.getUTCSeconds() / 2);
  const date = ((d.getUTCFullYear() - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate();
  return [time, date];
}

export function zip(entries: ZipEntry[], at: Date): Uint8Array<ArrayBuffer> {
  const [time, date] = dosTime(at);
  const files = entries.map((e) => {
    const name = te.encode(e.name);
    const data = typeof e.data === 'string' ? te.encode(e.data) : e.data;
    return { name, data, crc: crc32(data) };
  });
  const localSize = files.reduce((n, f) => n + 30 + f.name.length + f.data.length, 0);
  const centralSize = files.reduce((n, f) => n + 46 + f.name.length, 0);
  const out = new Uint8Array(localSize + centralSize + 22);
  const v = new DataView(out.buffer);
  let pos = 0;
  const offsets: number[] = [];
  // Bit 11 marks the names as UTF-8, so names in Hindi survive.
  const FLAGS = 0x0800;
  for (const f of files) {
    offsets.push(pos);
    v.setUint32(pos, 0x04034b50, true);
    v.setUint16(pos + 4, 20, true);
    v.setUint16(pos + 6, FLAGS, true);
    v.setUint16(pos + 8, 0, true);
    v.setUint16(pos + 10, time, true);
    v.setUint16(pos + 12, date, true);
    v.setUint32(pos + 14, f.crc, true);
    v.setUint32(pos + 18, f.data.length, true);
    v.setUint32(pos + 22, f.data.length, true);
    v.setUint16(pos + 26, f.name.length, true);
    v.setUint16(pos + 28, 0, true);
    out.set(f.name, pos + 30);
    out.set(f.data, pos + 30 + f.name.length);
    pos += 30 + f.name.length + f.data.length;
  }
  const centralAt = pos;
  files.forEach((f, i) => {
    v.setUint32(pos, 0x02014b50, true);
    v.setUint16(pos + 4, 20, true);
    v.setUint16(pos + 6, 20, true);
    v.setUint16(pos + 8, FLAGS, true);
    v.setUint16(pos + 10, 0, true);
    v.setUint16(pos + 12, time, true);
    v.setUint16(pos + 14, date, true);
    v.setUint32(pos + 16, f.crc, true);
    v.setUint32(pos + 20, f.data.length, true);
    v.setUint32(pos + 24, f.data.length, true);
    v.setUint16(pos + 28, f.name.length, true);
    v.setUint32(pos + 42, offsets[i]!, true);
    out.set(f.name, pos + 46);
    pos += 46 + f.name.length;
  });
  v.setUint32(pos, 0x06054b50, true);
  v.setUint16(pos + 8, files.length, true);
  v.setUint16(pos + 10, files.length, true);
  v.setUint32(pos + 12, pos - centralAt, true);
  v.setUint32(pos + 16, centralAt, true);
  return out;
}
