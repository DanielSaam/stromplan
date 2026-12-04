// Gemeinsame SVG-Bausteine: Zeichenhilfe, Textumbruch und das Blatt (Rahmen + Schriftfeld),
// das Plan, Stromkreisliste und Stückliste gleich aussehen lässt.

import { locationOf } from './model';
import type { Plan } from './model';

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface TextOptions {
  anchor?: 'start' | 'middle' | 'end';
  size?: number;
  bold?: boolean;
  rotate?: boolean;
}

export class Svg {
  parts: string[] = [];
  line(x1: number, y1: number, x2: number, y2: number, extra = '') {
    this.parts.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"${extra}/>`);
  }
  text(x: number, y: number, s: string, opts: TextOptions = {}) {
    const attrs = [
      `x="${x}"`,
      `y="${y}"`,
      opts.anchor && opts.anchor !== 'start' ? `text-anchor="${opts.anchor}"` : '',
      opts.size ? `font-size="${opts.size}"` : '',
      opts.bold ? 'font-weight="bold"' : '',
      opts.rotate ? `transform="rotate(-90 ${x} ${y})"` : '',
    ].filter(Boolean);
    this.parts.push(`<text stroke="none" ${attrs.join(' ')}>${esc(s)}</text>`);
  }
  raw(s: string) {
    this.parts.push(s);
  }
}

/**
 * Geschätzte Breite eines Textes in Arial/Helvetica (in px), ohne Messung im Browser.
 * Eher großzügig, damit Abstände im Zweifel reichen.
 */
export function textWidth(text: string, size: number, bold = false): number {
  let em = 0;
  for (const ch of text) {
    if (/[ .,:;'!|il]/.test(ch)) em += 0.28;
    else if (/[-ftjrI()\/]/.test(ch)) em += 0.34;
    else if (/[mwMW]/.test(ch)) em += 0.89;
    else if (/[A-ZÄÖÜ]/.test(ch)) em += 0.72;
    else em += 0.56;
  }
  return em * size * (bold ? 1.08 : 1);
}

/** Bricht Text an Wortgrenzen auf höchstens `max` Zeichen je Zeile um; zu lange Wörter werden gekürzt. */
export function wrap(text: string, max: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if (!cur) cur = w;
    else if ((cur + ' ' + w).length <= max) cur += ' ' + w;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = kept[maxLines - 1].slice(0, max - 1) + '…';
    return kept;
  }
  return lines.map((l) => (l.length > max ? l.slice(0, max - 1) + '…' : l));
}

// --- Blatt --------------------------------------------------------------------------

/** Seitenverhältnis des bedruckbaren Bereichs von A4 quer mit 10 mm Rand (277 × 190 mm) */
export const SHEET_RATIO = 277 / 190;
export const SHEET_MARGIN = 28;
export const TITLE_H = 80;
export const TITLE_GAP = 24;
/** Kleinste Blattgröße; Listenblätter haben immer diese Größe, damit die Schrift im Ausdruck gleich groß ist wie im Plan. */
export const SHEET_W = 1319;
export const SHEET_H = 905;
/**
 * Höhe eines Blatts im Ausdruck in mm (CSS `.print-page svg { height: 188mm }`, knapp unter 190 mm gegen
 * eine Leerseite). Daraus folgt der Maßstab der Listenblätter: SHEET_H Einheiten = 188 mm.
 */
export const PRINT_HEIGHT_MM = 188;
/** Zeicheneinheiten je mm auf Blättern in Mindestgröße (SHEET_W × SHEET_H) */
export const UNITS_PER_MM = SHEET_H / PRINT_HEIGHT_MM;

/** Blattart und Nummer, erscheint im Schriftfeld und in der Fußzeile. */
export interface SheetInfo {
  /** z.B. „Stromkreisliste“ */
  kind: string;
  /** Kurzform für das Schriftfeld, sonst `kind` */
  label?: string;
  number?: number;
  total?: number;
  /** Größe des SVG in mm angeben (maßhaltiger Ausdruck bei 100 %), nur für Blätter in Mindestgröße */
  physical?: boolean;
}

/** Oberkante des Schriftfelds bei gegebener Blatthöhe. */
export function titleTop(height: number) {
  return height - SHEET_MARGIN - TITLE_H;
}

/** Schriftgröße, bei der `text` in `maxW` passt (höchstens `size`, mindestens 6); sonst gekürzt. */
function fitText(text: string, maxW: number, size: number, bold = false): { text: string; size: number } {
  let sz = size;
  while (sz > 6 && textWidth(text, sz, bold) > maxW) sz -= 0.5;
  let t = text;
  while (t.length > 1 && textWidth(t, sz, bold) > maxW) t = t.slice(0, -2) + '…';
  return { text: t, size: sz };
}

/**
 * Setzt ein Blatt zusammen: weißer Grund, Rahmen, Schriftfeld und Fußzeile. `content` wird
 * unverändert in die Zeichengruppe gelegt.
 *
 * Schriftfeld (unten rechts, 4 Zeilen à 20):
 *   | Blattart | Projekt / Anlage / Auftraggeber / Verteiler | Firma (2 Zeilen) / Bearbeiter / Datum |
 *   | Blatt    |                                              |                                         |
 * Die Gruppe trägt `class="schriftfeld"`, damit die Weboberfläche einen Klick darauf erkennt.
 */
export function sheet(plan: Plan, date: string, info: SheetInfo, width: number, height: number, content: string[]): string {
  const s = new Svg();
  const top = titleTop(height);
  const leftW = 360;
  const rightW = 210;
  const blattW = 110;
  const leftLabelW = 80;
  const rightLabelW = 70;
  const rightX = width - SHEET_MARGIN - rightW;
  const leftX = rightX - leftW;
  const blattX = leftX - blattW;
  const left: [string, string][] = [
    ['Projekt', plan.project ?? ''],
    ['Anlage', plan.site ?? ''],
    ['Örtlichkeit', locationOf(plan) ?? ''],
    ['Auftraggeber', plan.client ?? ''],
    ['Verteiler', plan.title ?? ''],
  ];
  // Zeilen links teilen sich die Höhe des Schriftfelds
  const rowH = TITLE_H / left.length;
  const right: [string, string, number][] = [
    // Bezeichnung, Wert, Zeile
    ['Bearbeiter', plan.author ?? '', 2],
    ['Datum', plan.date ?? date, 3],
  ];
  s.raw('<g class="schriftfeld" stroke-width="0.6">');
  // weiß gefüllt statt „none“: sieht gleich aus, ist aber in der Weboberfläche anklickbar
  s.raw(`<rect x="${blattX}" y="${top}" width="${blattW + leftW + rightW}" height="${TITLE_H}" fill="white"/>`);
  s.raw(`<rect x="${leftX}" y="${top}" width="${leftW}" height="${TITLE_H}" fill="none"/>`);
  s.raw(`<rect x="${rightX}" y="${top}" width="${rightW}" height="${TITLE_H}" fill="none"/>`);
  for (let i = 1; i < left.length; i++) s.line(leftX, top + i * rowH, leftX + leftW, top + i * rowH);
  s.line(leftX + leftLabelW, top, leftX + leftLabelW, top + TITLE_H);
  s.line(rightX, top + 40, rightX + rightW, top + 40);
  s.line(rightX, top + 60, rightX + rightW, top + 60);
  s.line(rightX + rightLabelW, top, rightX + rightLabelW, top + TITLE_H);
  // Feld für Blattart und Blattnummer links neben dem Schriftfeld
  s.raw(`<rect x="${blattX}" y="${top}" width="${blattW}" height="${TITLE_H}" fill="none"/>`);
  s.line(blattX, top + 40, leftX, top + 40);
  left.forEach(([k, v], i) => {
    s.text(leftX + 6, top + i * rowH + rowH - 4.5, k, { size: 9, bold: true });
    const bold = k === 'Verteiler';
    const f = fitText(v, leftW - leftLabelW - 12, bold ? 11 : 10, bold);
    s.text(leftX + leftLabelW + 6, top + i * rowH + rowH - 4.5, f.text, { size: f.size, bold });
  });
  // Firma: zwei Zeilen hoch, Name darf umbrechen
  s.text(rightX + 6, top + 14, 'Firma', { size: 10, bold: true });
  const firmaW = rightW - rightLabelW - 12;
  const firma = wrap(plan.company ?? '', 22, 2);
  firma.forEach((l, i) => {
    const f = fitText(l, firmaW, 10);
    s.text(rightX + rightLabelW + 6, top + (firma.length === 1 ? 24 : 16 + i * 16), f.text, { size: f.size });
  });
  for (const [k, v, row] of right) {
    s.text(rightX + 6, top + row * 20 + 14, k, { size: 10, bold: true });
    const f = fitText(v, rightW - rightLabelW - 12, 10);
    s.text(rightX + rightLabelW + 6, top + row * 20 + 14, f.text, { size: f.size });
  }
  s.text(blattX + 6, top + 14, 'Blattart', { size: 8 });
  s.text(blattX + 6, top + 31, info.label ?? info.kind, { size: 10, bold: true });
  s.text(blattX + 6, top + 54, 'Blatt', { size: 8 });
  if (info.number !== undefined) {
    const no = info.total !== undefined ? `${info.number} von ${info.total}` : String(info.number);
    s.text(blattX + 6, top + 72, no, { size: 12, bold: true });
  }
  s.raw('</g>');
  s.text(SHEET_MARGIN, height - SHEET_MARGIN, `${info.kind} · erstellt mit Stromplan`, { size: 8 });

  const mm = (u: number) => `${Math.round((u / UNITS_PER_MM) * 100) / 100}mm`;
  const size = info.physical ? `width="${mm(width)}" height="${mm(height)}"` : `width="${width}" height="${height}"`;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" ${size} viewBox="0 0 ${width} ${height}" font-family="Arial, Helvetica, sans-serif">`,
    `<rect x="0" y="0" width="${width}" height="${height}" fill="white"/>`,
    `<rect x="8" y="8" width="${width - 16}" height="${height - 16}" fill="none" stroke="black" stroke-width="1"/>`,
    `<g stroke="black" stroke-width="1.5" stroke-linecap="round" fill="black">`,
    ...content,
    ...s.parts,
    '</g>',
    '</svg>',
  ].join('\n');
}
