/**
 * QR codes for print (ISO/IEC 18004): byte mode, error correction level M (about 15% of the code can be damaged),
 * versions 1 to 10, which hold up to 213 bytes: plenty for a NaiView link. Pure, no dependencies.
 */

/** For level M, per version: [error correction codewords per block, blocks in group 1, data codewords each, blocks in group 2, data codewords each]. */
const BLOCKS: readonly (readonly [number, number, number, number, number])[] = [
  [10, 1, 16, 0, 0],
  [16, 1, 28, 0, 0],
  [26, 1, 44, 0, 0],
  [18, 2, 32, 0, 0],
  [24, 2, 43, 0, 0],
  [16, 4, 27, 0, 0],
  [18, 4, 31, 0, 0],
  [22, 2, 38, 2, 39],
  [22, 3, 36, 2, 37],
  [26, 4, 43, 1, 44],
];
const ALIGN: readonly (readonly number[])[] = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

// ---- Reed-Solomon over GF(256), polynomial 0x11D -----------------------------------------------------

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]!;
}
const mul = (a: number, b: number) => (a && b ? EXP[LOG[a]! + LOG[b]!]! : 0);

function generator(degree: number): number[] {
  let g = [1];
  for (let i = 0; i < degree; i++) {
    const next = Array.from({ length: g.length + 1 }, () => 0);
    for (let j = 0; j < g.length; j++) {
      next[j] = next[j]! ^ g[j]!;
      next[j + 1] = next[j + 1]! ^ mul(g[j]!, EXP[i]!);
    }
    g = next;
  }
  return g;
}

function remainder(data: number[], degree: number): number[] {
  const g = generator(degree);
  const r = [...data, ...Array.from({ length: degree }, () => 0)];
  for (let i = 0; i < data.length; i++) {
    const f = r[i]!;
    if (f) for (let j = 1; j < g.length; j++) r[i + j] = r[i + j]! ^ mul(g[j]!, f);
  }
  return r.slice(data.length);
}

// ---- Data and codewords ------------------------------------------------------------------------------

const dataCapacity = (v: number) => {
  const [, n1, d1, n2, d2] = BLOCKS[v - 1]!;
  return n1 * d1 + n2 * d2;
};

function codewords(bytes: Uint8Array, v: number): number[] {
  const bits: number[] = [];
  const put = (value: number, n: number) => {
    for (let i = n - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  put(0b0100, 4);
  put(bytes.length, v < 10 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  const cap = dataCapacity(v) * 8;
  put(0, Math.min(4, cap - bits.length));
  while (bits.length % 8) bits.push(0);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
  for (let pad = 0xec; data.length < cap / 8; pad ^= 0xec ^ 0x11) data.push(pad);

  const [ec, n1, d1, n2, d2] = BLOCKS[v - 1]!;
  const blocks: number[][] = [];
  let at = 0;
  for (let i = 0; i < n1 + n2; i++) {
    const size = i < n1 ? d1 : d2;
    blocks.push(data.slice(at, at + size));
    at += size;
  }
  const ecs = blocks.map((b) => remainder(b, ec));
  const out: number[] = [];
  for (let i = 0; i < Math.max(d1, d2); i++) for (const b of blocks) if (i < b.length) out.push(b[i]!);
  for (let i = 0; i < ec; i++) for (const e of ecs) out.push(e[i]!);
  return out;
}

// ---- The grid ----------------------------------------------------------------------------------------

function bch(value: number, poly: number, bits: number): number {
  const top = Math.floor(Math.log2(poly));
  let r = value << top;
  for (let i = bits + top - 1; i >= top; i--) if ((r >>> i) & 1) r ^= poly << (i - top);
  return (value << top) | r;
}

const MASKS: readonly ((r: number, c: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

function build(v: number, words: number[], mask: number): boolean[][] {
  const n = 17 + 4 * v;
  const dark = Array.from({ length: n }, () => Array.from({ length: n }, () => false));
  const fixed = Array.from({ length: n }, () => Array.from({ length: n }, () => false));
  const set = (r: number, c: number, on: boolean) => {
    dark[r]![c] = on;
    fixed[r]![c] = true;
  };

  for (const [r0, c0] of [[0, 0], [0, n - 7], [n - 7, 0]] as const) {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = r0 + r;
        const cc = c0 + c;
        if (rr < 0 || cc < 0 || rr >= n || cc >= n) continue;
        const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
        set(rr, cc, ring !== 2 && ring !== 4);
      }
    }
  }
  const centers = ALIGN[v - 1]!;
  for (const r of centers) {
    for (const c of centers) {
      if (fixed[r]![c]) continue;
      for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) set(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
    }
  }
  for (let i = 8; i < n - 8; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }

  // Format: level M is 00, then the mask, protected and XORed as the standard says.
  const format = bch(mask, 0x537, 5) ^ 0x5412;
  const bit = (x: number, i: number) => ((x >>> i) & 1) === 1;
  for (let i = 0; i <= 5; i++) set(i, 8, bit(format, i));
  set(7, 8, bit(format, 6));
  set(8, 8, bit(format, 7));
  set(8, 7, bit(format, 8));
  for (let i = 9; i < 15; i++) set(8, 14 - i, bit(format, i));
  for (let i = 0; i < 8; i++) set(8, n - 1 - i, bit(format, i));
  for (let i = 8; i < 15; i++) set(n - 15 + i, 8, bit(format, i));
  set(n - 8, 8, true);

  if (v >= 7) {
    const info = bch(v, 0x1f25, 6);
    for (let i = 0; i < 18; i++) {
      const a = n - 11 + (i % 3);
      const b = Math.floor(i / 3);
      set(a, b, bit(info, i));
      set(b, a, bit(info, i));
    }
  }

  // Data, two columns at a time from the bottom right, zigzagging up and down; the timing column is skipped.
  let k = 0;
  const total = words.length * 8;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < n; vert++) {
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        const upward = ((right + 1) & 2) === 0;
        const r = upward ? n - 1 - vert : vert;
        if (fixed[r]![c]) continue;
        const on = k < total ? bit(words[k >>> 3]!, 7 - (k & 7)) : false;
        k++;
        dark[r]![c] = on !== MASKS[mask]!(r, c);
      }
    }
  }
  return dark;
}

/** The standard's four penalty rules; the mask with the lowest score is used. */
function penalty(m: boolean[][]): number {
  const n = m.length;
  let score = 0;
  const runs = (line: boolean[]) => {
    let s = 0;
    let run = 1;
    for (let i = 1; i <= n; i++) {
      if (i < n && line[i] === line[i - 1]) run++;
      else {
        if (run >= 5) s += run - 2;
        run = 1;
      }
    }
    const str = line.map((x) => (x ? '1' : '0')).join('');
    for (const pat of ['10111010000', '00001011101']) for (let i = str.indexOf(pat); i !== -1; i = str.indexOf(pat, i + 1)) s += 40;
    return s;
  };
  for (let r = 0; r < n; r++) score += runs(m[r]!);
  for (let c = 0; c < n; c++) score += runs(m.map((row) => row[c]!));
  for (let r = 0; r < n - 1; r++) for (let c = 0; c < n - 1; c++) if (m[r]![c] === m[r]![c + 1] && m[r]![c] === m[r + 1]![c] && m[r]![c] === m[r + 1]![c + 1]) score += 3;
  const darkCount = m.reduce((t, row) => t + row.filter(Boolean).length, 0);
  score += Math.floor(Math.abs((darkCount * 20) / (n * n) - 10)) * 10;
  return score;
}

/** The module grid for `text` (true is dark), or null when it doesn't fit in version 10. `mask` is for tests. */
export function qrMatrix(text: string, mask?: number): boolean[][] | null {
  const bytes = new TextEncoder().encode(text);
  let v = 1;
  while (v <= 10 && 4 + (v < 10 ? 8 : 16) + bytes.length * 8 > dataCapacity(v) * 8) v++;
  if (v > 10) return null;
  const words = codewords(bytes, v);
  if (mask !== undefined) return build(v, words, mask);
  let best: boolean[][] | null = null;
  let bestScore = Infinity;
  for (let k = 0; k < 8; k++) {
    const m = build(v, words, k);
    const s = penalty(m);
    if (s < bestScore) {
      best = m;
      bestScore = s;
    }
  }
  return best;
}

/** An SVG of the code with the 4-module quiet zone, drawn as one path so it stays sharp at any print size. */
export function qrSvg(text: string, label: string): string | null {
  const m = qrMatrix(text);
  if (!m) return null;
  const n = m.length;
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (m[r]![c]) d += `M${c + 4} ${r + 4}h1v1h-1z`;
  const esc = label.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n + 8} ${n + 8}" role="img" aria-label="${esc}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
