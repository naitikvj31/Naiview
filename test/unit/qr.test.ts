/** QR codes for print: every size we make reads back exactly, checked with an independent decoder. */
import jsQR from 'jsqr';
import { describe, expect, it } from 'vitest';
import { qrMatrix, qrSvg } from '../../src/platform/qr';

/** Draws the grid as a browser would see a printed code: 4 pixels a module, white quiet zone. */
function read(m: boolean[][]): string | null {
  const scale = 4;
  const size = (m.length + 8) * scale;
  const px = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let r = 0; r < m.length; r++) {
    for (let c = 0; c < m.length; c++) {
      if (!m[r]![c]) continue;
      for (let y = 0; y < scale; y++) {
        for (let x = 0; x < scale; x++) {
          const i = (((r + 4) * scale + y) * size + (c + 4) * scale + x) * 4;
          px[i] = px[i + 1] = px[i + 2] = 0;
        }
      }
    }
  }
  return jsQR(px, size, size, { inversionAttempts: 'dontInvert' })?.data ?? null;
}

describe('qrMatrix', () => {
  it('reads back at every version from 1 to 10', () => {
    // Byte capacities at level M: 14, 26, 42, 62, 84, 106, 122, 152, 180, 213.
    for (const [len, version] of [[1, 1], [14, 1], [15, 2], [26, 2], [42, 3], [62, 4], [84, 5], [106, 6], [122, 7], [152, 8], [180, 9], [213, 10]] as const) {
      const text = 'https://naiview.com/w/'.concat('a'.repeat(len)).slice(0, len);
      const m = qrMatrix(text)!;
      expect(m.length, `length ${len}`).toBe(17 + 4 * version);
      expect(read(m), `length ${len}`).toBe(text);
    }
  });

  it('reads back real links, Unicode and every mask', () => {
    for (const text of ['https://naiview.com/w/patang-crm', 'HTTPS://NAIVIEW.COM/W/X', 'हमारा प्रोडक्ट', 'naiview.com/w/saral-books?src=print', '0123456789', ' ']) expect(read(qrMatrix(text)!)).toBe(text);
  });

  it('reads back with each of the eight masks, small and large', () => {
    for (const text of ['https://naiview.com/w/patang-crm', 'x'.repeat(150)]) for (let mask = 0; mask < 8; mask++) expect(read(qrMatrix(text, mask)!), `mask ${mask}`).toBe(text);
  });

  it('says no when it doesn’t fit', () => {
    expect(qrMatrix('x'.repeat(214))).toBeNull();
  });
});

describe('qrSvg', () => {
  it('is one sharp path with a label, and escapes the label', () => {
    const svg = qrSvg('https://naiview.com/w/patang-crm', 'Scan to review "Patang" <CRM>')!;
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 37 37" role="img" aria-label="Scan to review &quot;Patang&quot; &lt;CRM&gt;" shape-rendering="crispEdges">/);
    expect(svg.match(/<path /g)).toHaveLength(1);
  });
});
