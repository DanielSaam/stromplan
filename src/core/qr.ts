// QR-Code als SVG-Pfad (Kodierung über das kleine Paket „uqr“, ohne weitere Abhängigkeiten).
import { encode } from 'uqr';

export interface QrPfad {
  /** Module je Seite, ohne Ruhezone */
  size: number;
  /** SVG-Pfad der dunklen Module, 1 Einheit = 1 Modul, Ursprung oben links */
  d: string;
}

/** QR-Code mit Fehlerkorrektur M (15 %): verträgt Kratzer und Schmutz am Verteiler */
export function qrPfad(text: string): QrPfad {
  const { data, size } = encode(text, { ecc: 'M', border: 0 });
  const teile: string[] = [];
  data.forEach((zeile, y) => {
    // Nebeneinanderliegende dunkle Module zu einem Rechteck zusammenfassen: kleinerer Pfad
    for (let x = 0; x < size; x++) {
      if (!zeile[x]) continue;
      let n = 1;
      while (x + n < size && zeile[x + n]) n++;
      teile.push(`M${x} ${y}h${n}v1h-${n}z`);
      x += n - 1;
    }
  });
  return { size, d: teile.join('') };
}
