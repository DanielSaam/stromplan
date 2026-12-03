// Erzeugt den einpoligen Verteilerplan als SVG (reiner String, läuft im Browser und in Node).
//
// Aufbau von oben nach unten:
//   Zuleitung → Hauptschalter → Sammelschiene → RCD / ÜSS → Unterschiene → LS → Beschriftungstabelle → Schriftfeld

import { formatNumber, formatRcdType } from './model';
import type { Circuit, Plan, Rcd } from './model';
import { phaseLabel, protectionLabel } from './lists';

const COL = 76;
const LM = 110;
const FEED_X = LM + 16;
const FIRST_X = LM + 70;
const Y_FEED_TOP = 40;
const Y_MS = 110;
const Y_BUS = 180;
const Y_L1 = 240;
const Y_SUB = 310;
const Y_L2 = 370;
const Y_TAB = 455;
const ROW_H = 20;
const NAME_H = 150;
/** Seitenverhältnis des bedruckbaren Bereichs von A4 quer mit 10 mm Rand (277 × 190 mm) */
const SHEET_RATIO = 277 / 190;
const SHEET_MARGIN = 28;
const TITLE_H = 80;
const TITLE_GAP = 24;
const ROWS = ['BMK', 'Schutzorgan', 'RCD / Typ', 'Phase', 'Leitung', 'Querschnitt', 'Länge', 'Leistung'] as const;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

class Svg {
  parts: string[] = [];
  line(x1: number, y1: number, x2: number, y2: number, extra = '') {
    this.parts.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"${extra}/>`);
  }
  text(x: number, y: number, s: string, opts: { anchor?: 'start' | 'middle' | 'end'; size?: number; bold?: boolean; rotate?: boolean } = {}) {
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

// --- Symbole (IEC 60617, einpolig) ----------------------------------------------
// Alle Kontaktsymbole sind um (x, y) zentriert und reichen von y-25 bis y+25.

function contact(s: Svg, x: number, y: number, kind: 'ls' | 'switch' | 'rcd') {
  s.line(x, y - 25, x, y - 14);
  s.line(x, y + 14, x - 12, y - 12);
  s.line(x, y + 14, x, y + 25);
  if (kind === 'ls') {
    s.line(x - 4, y - 18, x + 4, y - 10);
    s.line(x - 4, y - 10, x + 4, y - 18);
  } else if (kind === 'switch') {
    s.raw(`<circle cx="${x}" cy="${y - 11}" r="3" fill="white"/>`);
  }
}

/** Summenstromwandler mit Wirkverbindung zum Schaltglied (Fehlerstrom-Auslöser). */
function residualTrip(s: Svg, x: number, y: number) {
  s.raw(`<ellipse cx="${x}" cy="${y + 34}" rx="10" ry="4" fill="none"/>`);
  s.raw(`<polyline points="${x - 10},${y + 34} ${x - 20},${y + 34} ${x - 20},${y} ${x - 6},${y}" fill="none" stroke-dasharray="3 2"/>`);
  s.line(x, y + 25, x, y + 45);
}

function spdSymbol(s: Svg, x: number, y: number) {
  s.line(x, y - 25, x, y - 15);
  s.raw(`<rect x="${x - 8}" y="${y - 15}" width="16" height="30" fill="white"/>`);
  s.raw(`<polyline points="${x - 12},${y + 12} ${x - 6},${y + 12} ${x + 6},${y - 12} ${x + 12},${y - 12}" fill="none"/>`);
  s.line(x, y + 15, x, y + 35);
  earth(s, x, y + 35);
}

function earth(s: Svg, x: number, y: number) {
  s.line(x, y, x, y + 6);
  s.line(x - 10, y + 6, x + 10, y + 6);
  s.line(x - 6, y + 10, x + 6, y + 10);
  s.line(x - 2, y + 14, x + 2, y + 14);
}

/** Schrägstriche für die Aderzahl auf einer einpolig gezeichneten Leitung. */
function strokes(s: Svg, x: number, y: number, n: number) {
  for (let i = 0; i < n; i++) {
    const yy = y + i * 5 - ((n - 1) * 5) / 2;
    s.line(x - 6, yy + 4, x + 6, yy - 4);
  }
}

// --- Layout ------------------------------------------------------------------------

interface Column {
  x: number;
  cells: Partial<Record<(typeof ROWS)[number], string>>;
  name: string;
}

function wrap(text: string, max: number, maxLines: number): string[] {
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

function circuitColumn(c: Circuit, x: number): Column {
  return {
    x,
    name: c.name ?? '',
    cells: {
      BMK: c.bmk,
      Schutzorgan: (c.kind === 'rcbo' ? 'FI/LS ' : '') + protectionLabel(c).split(' ')[0],
      'RCD / Typ': c.kind === 'rcbo' ? `${formatNumber(c.residualCurrent!)}mA ${c.rcdType}` : '',
      Phase: phaseLabel(c),
      Leitung: c.cable?.type ?? '',
      Querschnitt: c.cable ? `${c.cable.cores}x${formatNumber(c.cable.crossSection)}` : '',
      Länge: c.length !== undefined ? `${formatNumber(c.length)} m` : '',
      Leistung: c.power !== undefined ? `${formatNumber(c.power / 1000)} kW` : '',
    },
  };
}

function drawCircuit(s: Svg, c: Circuit, x: number, fromY: number) {
  s.line(x, fromY, x, Y_L2 - 25);
  contact(s, x, Y_L2, 'ls');
  let bottom = Y_L2 + 25;
  if (c.kind === 'rcbo') {
    residualTrip(s, x, Y_L2);
    bottom = Y_L2 + 45;
  }
  s.line(x, bottom, x, Y_TAB);
  if (c.cable) strokes(s, x, (bottom + Y_TAB) / 2, Math.min(c.cable.cores, 5));
  s.text(x + 6, Y_L2 + 4, c.bmk, { size: 9 });
}

function drawRcdLabel(s: Svg, r: Rcd, x: number) {
  s.text(x + 14, Y_L1 - 8, r.bmk, { size: 10, bold: true });
  s.text(x + 14, Y_L1 + 4, `${formatNumber(r.ratedCurrent)}A ${formatNumber(r.residualCurrent)}mA`, { size: 9 });
  s.text(x + 14, Y_L1 + 15, `${formatRcdType(r.rcdType)} ${r.poles}p${r.phase ? ' ' + r.phase : ''}`, { size: 9 });
}

export interface RenderOptions {
  /** Datum im Schriftfeld, falls im Plan keins angegeben ist */
  date?: string;
}

export function render(plan: Plan, opts: RenderOptions = {}): string {
  const s = new Svg();
  const columns: Column[] = [];
  const drops: number[] = [];
  let col = 0;
  const colX = () => FIRST_X + COL * col;

  for (const g of plan.groups) {
    if (g.kind === 'spd') {
      const x = colX();
      col++;
      drops.push(x);
      s.line(x, Y_BUS, x, Y_L1 - 25);
      spdSymbol(s, x, Y_L1);
      s.text(x + 14, Y_L1 - 8, g.bmk, { size: 10, bold: true });
      s.text(x + 14, Y_L1 + 4, `ÜSS Typ ${g.spdType}`, { size: 9 });
      columns.push({ x, name: 'Überspannungsschutz', cells: { BMK: g.bmk, Schutzorgan: 'ÜSS', 'RCD / Typ': `Typ ${g.spdType}` } });
    } else if (g.kind === 'rcd') {
      const n = Math.max(1, g.children.length);
      const first = colX();
      const last = first + COL * (n - 1);
      const x = (first + last) / 2;
      drops.push(x);
      s.line(x, Y_BUS, x, Y_L1 - 25);
      contact(s, x, Y_L1, 'rcd');
      residualTrip(s, x, Y_L1);
      drawRcdLabel(s, g, x);
      s.line(x, Y_L1 + 45, x, Y_SUB);
      if (g.children.length) {
        s.line(first, Y_SUB, last, Y_SUB, ' stroke-width="2.5"');
        g.children.forEach((c, i) => {
          const cx = first + COL * i;
          drawCircuit(s, c, cx, Y_SUB);
          columns.push(circuitColumn(c, cx));
        });
      } else {
        columns.push({ x, name: '', cells: {} });
      }
      col += n;
    } else {
      const x = colX();
      col++;
      drops.push(x);
      drawCircuit(s, g, x, Y_BUS);
      columns.push(circuitColumn(g, x));
    }
  }

  // Rechte Kante des Spaltenrasters und des gesamten Inhalts (inkl. Beschriftung neben RCD/ÜSS)
  const tableRight = FIRST_X + COL * Math.max(col, 1) - COL / 2;
  const contentRight = Math.max(tableRight, ...drops.map((x) => x + 90), FEED_X + 150);
  const tableBottom = Y_TAB + ROWS.length * ROW_H + NAME_H;

  // Einspeisung
  const feed = plan.feed;
  s.line(FEED_X, Y_FEED_TOP, FEED_X, plan.mainSwitch ? Y_MS - 25 : Y_BUS);
  if (feed?.cable) strokes(s, FEED_X, Y_FEED_TOP + 25, Math.min(feed.cable.cores, 5));
  const feedText: string[] = [];
  if (feed?.cable) feedText.push(`${feed.cable.type ? feed.cable.type + ' ' : ''}${feed.cable.cores}x${formatNumber(feed.cable.crossSection)}`);
  if (feed?.source) feedText.push(`von ${feed.source}`);
  if (feed?.fuse) feedText.push(`Vorsicherung ${formatNumber(feed.fuse)} A`);
  s.text(FEED_X + 12, Y_FEED_TOP - 6, 'Zuleitung', { size: 10, bold: true });
  feedText.forEach((t, i) => s.text(FEED_X + 12, Y_FEED_TOP + 8 + i * 12, t, { size: 9 }));
  if (plan.mainSwitch) {
    contact(s, FEED_X, Y_MS, 'switch');
    s.line(FEED_X, Y_MS + 25, FEED_X, Y_BUS);
    s.text(FEED_X + 14, Y_MS + 2, plan.mainSwitch.bmk, { size: 10, bold: true });
    s.text(FEED_X + 14, Y_MS + 14, `Hauptschalter ${formatNumber(plan.mainSwitch.ratedCurrent)}A ${plan.mainSwitch.poles}p`, { size: 9 });
  }

  // Sammelschiene; die Netzangabe steht links über der Schiene, dort kreuzt keine Abgangsleitung
  const busRight = Math.max(FEED_X + 40, ...drops);
  s.line(FEED_X, Y_BUS, busRight, Y_BUS, ' stroke-width="3"');
  s.raw(`<circle cx="${FEED_X}" cy="${Y_BUS}" r="2.5" fill="black"/>`);
  s.text(FEED_X + 12, Y_BUS - 8, '3/N/PE ~ 400/230 V 50 Hz', { size: 9 });

  // Beschriftungstabelle
  const tableLeft = 10;
  const firstColLeft = FIRST_X - COL / 2;
  s.raw('<g stroke-width="0.6">');
  for (let i = 0; i <= ROWS.length; i++) s.line(tableLeft, Y_TAB + i * ROW_H, tableRight, Y_TAB + i * ROW_H);
  s.line(tableLeft, tableBottom, tableRight, tableBottom);
  s.line(tableLeft, Y_TAB, tableLeft, tableBottom);
  s.line(firstColLeft, Y_TAB, firstColLeft, tableBottom);
  for (const c of columns) s.line(c.x + COL / 2, Y_TAB, c.x + COL / 2, tableBottom);
  s.raw('</g>');
  ROWS.forEach((r, i) => s.text(tableLeft + 6, Y_TAB + i * ROW_H + 14, r, { size: 10, bold: true }));
  s.text(tableLeft + 6, Y_TAB + ROWS.length * ROW_H + 16, 'Stromkreis', { size: 10, bold: true });
  for (const c of columns) {
    ROWS.forEach((r, i) => {
      const v = c.cells[r];
      if (v) s.text(c.x, Y_TAB + i * ROW_H + 14, v, { size: r === 'BMK' ? 10 : 9, anchor: 'middle', bold: r === 'BMK' });
    });
    const lines = wrap(c.name, 24, 4);
    const x0 = c.x - ((lines.length - 1) * 13) / 2 + 4;
    lines.forEach((l, i) => s.text(x0 + i * 13, tableBottom - 8, l, { size: 10, rotate: true }));
  }

  // --- Blatt ------------------------------------------------------------------------
  // Immer im Seitenverhältnis A4 quer (bedruckbarer Bereich), damit der Ausdruck die Seite füllt.
  // Die Schaltung steht mittig auf dem Blatt, Rahmen und Schriftfeld am Rand. Bei wenigen
  // Stromkreisen bleibt der Maßstab gleich, es wird nur mehr Rand gelassen.
  const content = { left: tableLeft, top: Y_FEED_TOP - 20, right: contentRight, bottom: tableBottom };
  const contentW = content.right - content.left;
  const contentH = content.bottom - content.top;
  const neededW = contentW + 2 * SHEET_MARGIN;
  const neededH = contentH + SHEET_MARGIN + TITLE_GAP + TITLE_H + SHEET_MARGIN;
  const width = Math.round(Math.max(neededW, neededH * SHEET_RATIO));
  const height = Math.round(Math.max(neededH, width / SHEET_RATIO));
  const titleTop = height - SHEET_MARGIN - TITLE_H;
  // waagerecht mittig, senkrecht mittig im Bereich über dem Schriftfeld
  const dx = Math.round((width - contentW) / 2 - content.left);
  const areaH = titleTop - TITLE_GAP - SHEET_MARGIN;
  const dy = Math.round(SHEET_MARGIN + (areaH - contentH) / 2 - content.top);

  const sheet = new Svg();
  const tbW = 360;
  const tbX = width - SHEET_MARGIN - tbW;
  const date = plan.date ?? opts.date ?? '';
  const fields: [string, string][] = [
    ['Projekt', plan.project ?? ''],
    ['Verteiler', plan.title ?? ''],
    ['Bearbeiter', plan.author ?? ''],
    ['Datum', date],
  ];
  sheet.raw('<g stroke-width="0.6">');
  sheet.raw(`<rect x="${tbX}" y="${titleTop}" width="${tbW}" height="${TITLE_H}" fill="none"/>`);
  for (let i = 1; i < fields.length; i++) sheet.line(tbX, titleTop + i * 20, tbX + tbW, titleTop + i * 20);
  sheet.line(tbX + 80, titleTop, tbX + 80, titleTop + TITLE_H);
  sheet.raw('</g>');
  fields.forEach(([k, v], i) => {
    sheet.text(tbX + 6, titleTop + i * 20 + 14, k, { size: 10, bold: true });
    sheet.text(tbX + 86, titleTop + i * 20 + 14, v, { size: k === 'Verteiler' ? 12 : 10, bold: k === 'Verteiler' });
  });
  sheet.text(SHEET_MARGIN, height - SHEET_MARGIN, 'Einpoliger Übersichtsschaltplan · erstellt mit stromplan', { size: 8 });

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Arial, Helvetica, sans-serif">`,
    `<rect x="0" y="0" width="${width}" height="${height}" fill="white"/>`,
    `<rect x="8" y="8" width="${width - 16}" height="${height - 16}" fill="none" stroke="black" stroke-width="1"/>`,
    `<g stroke="black" stroke-width="1.5" stroke-linecap="round" fill="black">`,
    `<g transform="translate(${dx} ${dy})">`,
    ...s.parts,
    '</g>',
    ...sheet.parts,
    '</g>',
    '</svg>',
  ].join('\n');
}
