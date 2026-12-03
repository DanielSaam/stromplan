// Erzeugt den einpoligen Verteilerplan als SVG (reiner String, läuft im Browser und in Node).
//
// Aufbau von oben nach unten:
//   Zuleitung → Hauptschalter → Sammelschiene → RCD / ÜSS → Unterschiene → LS → Beschriftungstabelle → Schriftfeld

import { formatNumber, formatRcdType } from './model';
import type { Circuit, Plan, Rcd } from './model';
import { phaseLabel, protectionLabel } from './lists';
import { sheet, Svg, SHEET_MARGIN, SHEET_RATIO, TITLE_GAP, TITLE_H, textWidth, titleTop as sheetTitleTop, wrap } from './svg';
import type { SheetInfo } from './svg';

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
/** Abstand der Beschriftung rechts neben RCD/ÜSS zu ihrer Abgangsleitung */
const LABEL_DX = 16;
/** Mindestabstand zwischen dieser Beschriftung und dem nächsten Symbol bzw. der nächsten Leitung */
const LABEL_GAP = 8;
/** Wie weit die Symbole auf Höhe von RCD/ÜSS links über ihre Abgangsleitung hinausragen */
const LEFT_REACH = { rcd: 22, spd: 12, circuit: 0 } as const;
const ROWS = ['BMK', 'Schutzorgan', 'RCD / Typ', 'Phase', 'Leitung', 'Querschnitt', 'Länge', 'Leistung'] as const;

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

/** Beschriftung rechts neben RCD/ÜSS (BMK fett, darunter zwei Zeilen); gibt die rechte Kante zurück. */
function drawSideLabel(s: Svg, x: number, bmk: string, lines: string[]): number {
  const left = x + LABEL_DX;
  s.text(left, Y_L1 - 8, bmk, { size: 10, bold: true });
  lines.forEach((l, i) => s.text(left, Y_L1 + 4 + i * 11, l, { size: 9 }));
  return left + Math.max(textWidth(bmk, 10, true), ...lines.map((l) => textWidth(l, 9)));
}

function rcdLabelLines(r: Rcd): string[] {
  return [
    `${formatNumber(r.ratedCurrent)}A ${formatNumber(r.residualCurrent)}mA`,
    `${formatRcdType(r.rcdType)} ${r.poles}p${r.phase ? ' ' + r.phase : ''}`,
  ];
}

export interface RenderOptions {
  /** Datum im Schriftfeld, falls im Plan keins angegeben ist */
  date?: string;
  /** Blattnummer im Schriftfeld (z.B. 1 von 3) */
  sheet?: { number: number; total: number };
}

export function render(plan: Plan, opts: RenderOptions = {}): string {
  const s = new Svg();
  const columns: Column[] = [];
  const drops: number[] = [];
  let col = 0;
  // Zusätzlicher Abstand, wo eine Beschriftung neben RCD/ÜSS sonst in die nächste Gruppe ragen würde.
  // Bei vielen Kreisen sitzt der RCD mittig über seinen Kreisen und hat genug Platz, dann bleibt es 0.
  let extra = 0;
  let labelRight = -Infinity;
  const colX = () => FIRST_X + COL * col + extra;

  for (const g of plan.groups) {
    // Abgangsleitung der Gruppe relativ zu colX() und wie weit sie nach links ragt
    const n = g.kind === 'rcd' ? Math.max(1, g.children.length) : 1;
    const dropOffset = (COL * (n - 1)) / 2;
    const reach = LEFT_REACH[g.kind === 'rcd' || g.kind === 'spd' ? g.kind : 'circuit'];
    const overlap = labelRight + LABEL_GAP - (colX() + dropOffset - reach);
    if (overlap > 0) extra += Math.ceil(overlap);
    labelRight = -Infinity;

    if (g.kind === 'spd') {
      const x = colX();
      col++;
      drops.push(x);
      s.line(x, Y_BUS, x, Y_L1 - 25);
      spdSymbol(s, x, Y_L1);
      labelRight = drawSideLabel(s, x, g.bmk, [`ÜSS Typ ${g.spdType}`]);
      columns.push({ x, name: 'Überspannungsschutz', cells: { BMK: g.bmk, Schutzorgan: 'ÜSS', 'RCD / Typ': `Typ ${g.spdType}` } });
    } else if (g.kind === 'rcd') {
      const first = colX();
      const last = first + COL * (n - 1);
      const x = (first + last) / 2;
      drops.push(x);
      s.line(x, Y_BUS, x, Y_L1 - 25);
      contact(s, x, Y_L1, 'rcd');
      residualTrip(s, x, Y_L1);
      labelRight = drawSideLabel(s, x, g.bmk, rcdLabelLines(g));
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
  const tableRight = FIRST_X + COL * Math.max(col, 1) - COL / 2 + extra;
  const contentRight = Math.max(tableRight, labelRight, ...drops.map((x) => x + 90), FEED_X + 150);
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
  // Spaltengrenzen mittig zwischen den Abgängen; wo zusätzlicher Abstand eingefügt wurde, werden beide Zellen breiter
  columns.forEach((c, i) => {
    const next = columns[i + 1];
    const xr = next ? (c.x + next.x) / 2 : c.x + COL / 2;
    s.line(xr, Y_TAB, xr, tableBottom);
  });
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
  const titleTop = sheetTitleTop(height);
  // waagerecht mittig, senkrecht mittig im Bereich über dem Schriftfeld
  const dx = Math.round((width - contentW) / 2 - content.left);
  const areaH = titleTop - TITLE_GAP - SHEET_MARGIN;
  const dy = Math.round(SHEET_MARGIN + (areaH - contentH) / 2 - content.top);

  const info: SheetInfo = { kind: 'Einpoliger Übersichtsschaltplan', label: 'Schaltplan', ...opts.sheet };
  return sheet(plan, opts.date ?? '', info, width, height, [`<g transform="translate(${dx} ${dy})">`, ...s.parts, '</g>']);
}
