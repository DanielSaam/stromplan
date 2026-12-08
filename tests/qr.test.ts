import jsQR from 'jsqr';
import { describe, expect, it } from 'vitest';
import { compile } from '../src/core/index';
import { qrPfad } from '../src/core/qr';

/** Pfad wieder in ein Bild umsetzen (4 px je Modul, 4 Module Ruhezone) und mit jsQR lesen */
function lies(d: string, size: number): string | undefined {
  const px = 4;
  const rand = 4;
  const w = (size + 2 * rand) * px;
  const bild = new Uint8ClampedArray(w * w * 4).fill(255);
  for (const m of d.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
    const [x, y, n] = [Number(m[1]), Number(m[2]), Number(m[3])];
    for (let yy = (y + rand) * px; yy < (y + rand + 1) * px; yy++)
      for (let xx = (x + rand) * px; xx < (x + rand + n) * px; xx++) bild.fill(0, (yy * w + xx) * 4, (yy * w + xx) * 4 + 3);
  }
  return jsQR(bild, w, w)?.data;
}

describe('QR-Code', () => {
  it('kodiert die Adresse lesbar', () => {
    const link = 'https://danielsaam.github.io/stromplan/?plan=mxexbt57n6cv&v=2';
    const q = qrPfad(link);
    expect(q.size).toBeGreaterThanOrEqual(21);
    expect(lies(q.d, q.size)).toBe(link);
  });

  it('steht nur mit Adresse auf dem Blatt Beschriftungsstreifen, je Verteiler mit eigener Adresse', () => {
    const text = 'projekt "Haus"\nverteiler "UV EG"\nls B16 L1 "Küche"\nverteiler "UV OG"\nls B16 L2 "Bad"\n';
    const ohne = compile(text);
    expect(ohne.sheets.join('')).not.toContain('Aktueller Plan');
    const links: number[] = [];
    const mit = compile(text, {
      link: (i) => {
        links.push(i);
        return `https://example.org/stromplan/?plan=abc${i ? `&v=${i + 1}` : ''}`;
      },
    });
    expect(links).toEqual([0, 1]);
    const qr = mit.sheets.filter((s) => s.includes('Aktueller Plan'));
    expect(qr).toHaveLength(2);
    expect(qr[1]).toContain('Haus – UV OG');
    expect(qr[1]).toContain('example.org/stromplan/?plan=abc&amp;v=2');
    // Planblätter selbst bleiben ohne QR-Code
    expect(mit.planSheets.join('')).not.toContain('Aktueller Plan');
  });
});
