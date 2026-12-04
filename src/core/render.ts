// Erzeugt den einpoligen Verteilerplan als SVG (reiner String, läuft im Browser und in Node).
//
// Aufbau von oben nach unten:
//   Zuleitung → Hauptschalter → Sammelschiene → RCD / ÜSS → Unterschiene → LS → Beschriftungstabelle → Schriftfeld
//
// Damit die Schrift im Ausdruck lesbar bleibt, stehen höchstens `kreise je blatt` Abgänge (Standard 14)
// auf einem Blatt; weitere Gruppen laufen auf Folgeblätter mit Verweisen an Sammel- und Unterschiene.

import { DEFAULT_COLUMNS_PER_SHEET, formatNumber, formatRcdType, fuseText, mainFuseText, mainSwitchText } from './model';
import type { Circuit, Group, Plan, Rcd } from './model';
import { phaseLabel, protectionLabel } from './lists';
import { netLabel, netOf } from './net';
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

/** Schmelzsicherung (IEC 60617-07-21-01): Rechteck, durch das der Leiter läuft. */
function fuseSymbol(s: Svg, x: number, y: number) {
  s.line(x, y - 25, x, y + 25);
  s.raw(`<rect x="${x - 5}" y="${y - 14}" width="10" height="28" fill="white"/>`);
  s.line(x, y - 14, x, y + 14);
}

/**
 * Sicherung auf dem Schaltglied eines Lasttrennschalters (Sicherungs-Lasttrennschalter, IEC 60617-07-21-08):
 * Rechteck entlang des beweglichen Kontakts von (x, y+14) nach (x-12, y-12).
 */
function switchFuse(s: Svg, x: number, y: number) {
  const cx = x - 6;
  const cy = y + 1;
  const angle = (Math.atan2(-26, -12) * 180) / Math.PI + 90;
  s.raw(`<rect x="${cx - 3.5}" y="${cy - 9}" width="7" height="18" fill="white" transform="rotate(${Math.round(angle * 10) / 10} ${cx} ${cy})"/>`);
  s.line(x, y + 14, x - 12, y - 12);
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
  /** Verweis auf den versorgten Verteiler, unter dem Namen (fett) */
  ref?: string[];
}

function circuitColumn(c: Circuit, x: number, refs?: PlanRefs): Column {
  const target = refs?.targets?.get(c);
  const name = c.name ?? target?.name ?? '';
  let ref: string[] | undefined;
  if (target) {
    const sheet = target.sheet ? `Blatt ${target.sheet}` : '';
    const same = name.trim().toLowerCase() === target.name.trim().toLowerCase();
    ref = same ? [`→ ${sheet || target.name}`] : [`→ ${target.name}`, ...(sheet ? [sheet] : [])];
  }
  return {
    x,
    name,
    ref,
    cells: {
      BMK: c.bmk,
      Schutzorgan: c.kind === 'sicherung' ? protectionLabel(c) : (c.kind === 'rcbo' ? 'FI/LS ' : '') + protectionLabel(c).split(' ')[0],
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
  if (c.kind === 'sicherung') fuseSymbol(s, x, Y_L2);
  else contact(s, x, Y_L2, 'ls');
  let bottom = Y_L2 + 25;
  if (c.kind === 'rcbo') {
    residualTrip(s, x, Y_L2);
    bottom = Y_L2 + 45;
  }
  s.line(x, bottom, x, Y_TAB);
  if (c.cable) strokes(s, x, (bottom + Y_TAB) / 2, Math.min(c.cable.cores, 5));
  s.text(x + (c.kind === 'sicherung' ? 9 : 6), Y_L2 + 4, c.bmk, { size: 9 });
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


/** Pfeilspitze nach rechts mit der Spitze bei (x, y), für Verweise auf das nächste Blatt. */
function arrowRight(s: Svg, x: number, y: number) {
  s.raw(`<polygon points="${x},${y} ${x - 8},${y - 4} ${x - 8},${y + 4}" stroke="none"/>`);
}

// --- Aufteilung auf Blätter ------------------------------------------------------------

/** Ein Stück einer Gruppe auf einem Planblatt. Ein großer RCD kann auf mehrere Blätter verteilt sein. */
export interface PlanPart {
  group: Group;
  /** Nur RCD: die Stromkreise auf diesem Blatt */
  children?: Circuit[];
  /** RCD wird von einem früheren Blatt fortgesetzt (RCD-Symbol steht dort) */
  continued?: boolean;
  /** RCD läuft auf dem nächsten Blatt weiter */
  more?: boolean;
}

const columnsOf = (g: Group) => (g.kind === 'rcd' ? Math.max(1, g.children.length) : 1);

/**
 * Verteilt die Gruppen auf Planblätter mit höchstens `max` Abgängen. Getrennt wird zwischen Gruppen;
 * nur ein RCD mit mehr Stromkreisen als `max` wird selbst geteilt. Es gibt immer mindestens ein Blatt.
 */
export function paginatePlan(plan: Plan, max = plan.columnsPerSheet ?? DEFAULT_COLUMNS_PER_SHEET): PlanPart[][] {
  max = Math.max(1, Math.floor(max));
  const pages: PlanPart[][] = [[]];
  let used = 0;
  const newPage = () => {
    pages.push([]);
    used = 0;
  };
  for (const g of plan.groups) {
    const w = columnsOf(g);
    if (w <= max || g.kind !== 'rcd') {
      if (used > 0 && used + w > max) newPage();
      pages[pages.length - 1].push(g.kind === 'rcd' ? { group: g, children: g.children } : { group: g });
      used += w;
      continue;
    }
    // RCD mit mehr Stromkreisen, als auf ein Blatt passen: Rest des Blattes nutzen, wenn noch
    // mindestens zwei Spalten frei sind, sonst auf neuem Blatt beginnen.
    if (used > 0 && max - used < 2) newPage();
    let rest = g.children;
    let first = true;
    while (rest.length) {
      const take = Math.min(max - used, rest.length);
      const children = rest.slice(0, take);
      rest = rest.slice(take);
      pages[pages.length - 1].push({ group: g, children, continued: !first, more: rest.length > 0 });
      used += take;
      first = false;
      if (rest.length) newPage();
    }
  }
  return pages;
}

// --- Zeichnen ----------------------------------------------------------------------------

export interface RenderOptions {
  /** Datum im Schriftfeld, falls im Plan keins angegeben ist */
  date?: string;
  /** Gesamtzahl der Blätter im Schriftfeld (Plan + Listen); ohne Angabe nur die Planblätter */
  total?: number;
  /** Blattnummer des ersten Planblatts (bei mehreren Verteilern laufen die Nummern durchs Projekt) */
  first?: number;
  /** Verweise zu anderen Verteilern */
  refs?: PlanRefs;
}

/** Verweise zwischen Verteilern: Abgang → versorgter Verteiler, Zuleitung ← versorgender Abgang. */
export interface PlanRefs {
  targets?: Map<Circuit, { name: string; sheet?: number }>;
  /** Text an der Zuleitung, z.B. „von HV Keller -F5, Blatt 2“ */
  feedFrom?: string;
}

/** Verweise eines Planblatts auf andere Blätter (Blattnummern ab 1). */
interface Links {
  /** Sammelschiene kommt von diesem Blatt */
  busFrom?: number;
  /** Sammelschiene läuft auf diesem Blatt weiter */
  busTo?: number;
  /** fortgesetzter RCD kommt von diesem Blatt / läuft auf diesem weiter */
  subFrom?: number;
  subTo?: number;
}

/** Alle Planblätter als vollständige SVGs (Blatt 1 bis n). */
export function renderPlan(plan: Plan, opts: RenderOptions = {}): string[] {
  const pages = paginatePlan(plan);
  const o = (opts.first ?? 1) - 1;
  // Blätter mit Abgängen an der Sammelschiene; nur zwischen diesen läuft die Schiene weiter
  const busPages = pages.map((p, i) => (p.some((x) => !x.continued) ? i : -1)).filter((i) => i >= 0);
  return pages.map((parts, i) => {
    const k = busPages.indexOf(i);
    const links: Links = {
      busFrom: k > 0 ? busPages[k - 1] + 1 + o : undefined,
      busTo: k >= 0 && k < busPages.length - 1 ? busPages[k + 1] + 1 + o : undefined,
      subFrom: parts[0]?.continued ? i + o : undefined,
      subTo: parts.at(-1)?.more ? i + 2 + o : undefined,
    };
    return renderPage(plan, parts, i, links, { date: opts.date, number: i + 1 + o, total: opts.total ?? pages.length + o, refs: opts.refs });
  });
}

/** Erstes Planblatt (bei wenigen Stromkreisen der ganze Plan). */
export function render(plan: Plan, opts: RenderOptions = {}): string {
  return renderPlan(plan, opts)[0];
}

function renderPage(plan: Plan, parts: PlanPart[], pageIndex: number, links: Links, info: { date?: string; number: number; total: number; refs?: PlanRefs }): string {
  const refs = info.refs;
  const s = new Svg();
  const columns: Column[] = [];
  const drops: number[] = [];
  const marks: number[] = [];
  let col = 0;
  // Zusätzlicher Abstand, wo eine Beschriftung neben RCD/ÜSS sonst in die nächste Gruppe ragen würde.
  // Bei vielen Kreisen sitzt der RCD mittig über seinen Kreisen und hat genug Platz, dann bleibt es 0.
  let extra = 0;
  let labelRight = -Infinity;
  const colX = () => FIRST_X + COL * col + extra;

  for (const part of parts) {
    const g = part.group;
    // Abgangsleitung der Gruppe relativ zu colX() und wie weit sie nach links ragt
    const n = g.kind === 'rcd' ? Math.max(1, part.children!.length) : 1;
    const dropOffset = (COL * (n - 1)) / 2;
    const reach = part.continued ? 0 : LEFT_REACH[g.kind === 'rcd' || g.kind === 'spd' ? g.kind : 'circuit'];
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
      const children = part.children!;
      const first = colX();
      const last = first + COL * (n - 1);
      let subLeft = first;
      if (part.continued) {
        // Fortsetzung: Unterschiene kommt von links, das RCD-Symbol steht auf dem früheren Blatt
        subLeft = FEED_X;
        s.text(FEED_X - 6, Y_SUB + 4, `von Blatt ${links.subFrom}`, { size: 9, anchor: 'end' });
        s.text(FEED_X + 4, Y_SUB - 8, `${g.bmk} Fortsetzung`, { size: 9, bold: true });
      } else {
        const x = (first + last) / 2;
        drops.push(x);
        s.line(x, Y_BUS, x, Y_L1 - 25);
        contact(s, x, Y_L1, 'rcd');
        residualTrip(s, x, Y_L1);
        labelRight = drawSideLabel(s, x, g.bmk, rcdLabelLines(g));
        s.line(x, Y_L1 + 45, x, Y_SUB);
      }
      let subRight = last;
      if (part.more) {
        subRight = last + 30;
        arrowRight(s, subRight, Y_SUB);
        s.text(subRight + 4, Y_SUB + 4, `Blatt ${links.subTo}`, { size: 9 });
        marks.push(subRight + 4 + textWidth(`Blatt ${links.subTo}`, 9));
      }
      if (children.length) {
        s.line(subLeft, Y_SUB, subRight, Y_SUB, ' stroke-width="2.5"');
        children.forEach((c, i) => {
          const cx = first + COL * i;
          drawCircuit(s, c, cx, Y_SUB);
          columns.push(circuitColumn(c, cx, refs));
        });
      } else {
        columns.push({ x: first, name: '', cells: {} });
      }
      col += n;
    } else {
      const x = colX();
      col++;
      drops.push(x);
      drawCircuit(s, g, x, Y_BUS);
      columns.push(circuitColumn(g, x, refs));
    }
  }

  // Einspeisung (nur auf Blatt 1)
  const feed = plan.feed;
  if (pageIndex === 0) {
    // Geräte in der Einspeisung in Textreihenfolge (oben = näher an der Zuleitung)
    const incoming: { line: number; draw: (y: number) => void }[] = [];
    if (plan.mainSwitch) {
      const ms = plan.mainSwitch;
      incoming.push({
        line: ms.line,
        draw: (y) => {
          contact(s, FEED_X, y, 'switch');
          if (ms.neozed) switchFuse(s, FEED_X, y);
          s.text(FEED_X + 14, y + 2, ms.bmk, { size: 10, bold: true });
          const label = mainSwitchText(ms);
          s.text(FEED_X + 14, y + 14, label, { size: 9 });
          marks.push(FEED_X + 14 + textWidth(label, 9));
        },
      });
    }
    if (plan.mainFuse) {
      const mf = plan.mainFuse;
      incoming.push({
        line: mf.line,
        draw: (y) => {
          if (mf.kind === 'sicherung') fuseSymbol(s, FEED_X, y);
          else contact(s, FEED_X, y, 'ls');
          s.text(FEED_X + 14, y + 2, mf.bmk, { size: 10, bold: true });
          s.text(FEED_X + 14, y + 14, `${mainFuseText(mf)} ${mf.poles}p`, { size: 9 });
          marks.push(FEED_X + 14 + textWidth(`${mainFuseText(mf)} ${mf.poles}p`, 9));
        },
      });
    }
    incoming.sort((a, b) => a.line - b.line);
    const ys = incoming.length === 2 ? [Y_MS - 15, Y_MS + 35] : [Y_MS];
    s.line(FEED_X, Y_FEED_TOP, FEED_X, incoming.length ? ys[0] - 25 : Y_BUS);
    incoming.forEach((d, i) => {
      d.draw(ys[i]);
      s.line(FEED_X, ys[i] + 25, FEED_X, i + 1 < incoming.length ? ys[i + 1] - 25 : Y_BUS);
    });
    if (feed?.cable) strokes(s, FEED_X, Y_FEED_TOP + 25, Math.min(feed.cable.cores, 5));
    const feedText: string[] = [];
    if (feed?.cable) feedText.push(`${feed.cable.type ? feed.cable.type + ' ' : ''}${feed.cable.cores}x${formatNumber(feed.cable.crossSection)}`);
    if (refs?.feedFrom) feedText.push(refs.feedFrom);
    else if (feed?.source) feedText.push(`von ${feed.source}`);
    if (feed?.fuse) feedText.push(`Vorsicherung ${fuseText(feed)}`);
    s.text(FEED_X + 12, Y_FEED_TOP - 6, 'Zuleitung', { size: 10, bold: true });
    feedText.forEach((t, i) => s.text(FEED_X + 12, Y_FEED_TOP + 8 + i * 12, t, { size: 9 }));
  }

  // Sammelschiene; die Netzangabe steht links über der Schiene, dort kreuzt keine Abgangsleitung.
  // Auf Folgeblättern kommt sie von links („von Blatt n“), auf weiterführenden endet sie mit Pfeil.
  if (pageIndex === 0 || drops.length) {
    let busRight = Math.max(FEED_X + 40, ...drops);
    if (links.busTo) {
      busRight = Math.max(...drops) + 30;
      arrowRight(s, busRight, Y_BUS);
      s.text(busRight + 4, Y_BUS + 4, `Blatt ${links.busTo}`, { size: 9 });
      marks.push(busRight + 4 + textWidth(`Blatt ${links.busTo}`, 9));
    }
    s.line(FEED_X, Y_BUS, busRight, Y_BUS, ' stroke-width="3"');
    if (pageIndex === 0) s.raw(`<circle cx="${FEED_X}" cy="${Y_BUS}" r="2.5" fill="black"/>`);
    else s.text(FEED_X - 6, Y_BUS + 4, `von Blatt ${links.busFrom}`, { size: 9, anchor: 'end' });
    const net = netOf(plan);
    let busLabel = `${net.form}  ${netLabel(net)}`;
    const earth = pageIndex === 0 && net.form === 'TT' ? `PE über Anlagenerder${net.earthResistance !== undefined ? ` (RA = ${formatNumber(net.earthResistance)} Ω)` : ''}` : '';
    // Bei zwei Geräten in der Einspeisung ist über der Schiene nur Platz für eine Zeile
    const twoIncoming = !!plan.mainSwitch && !!plan.mainFuse;
    if (earth && twoIncoming) busLabel += ` · ${earth}`;
    s.text(FEED_X + 12, Y_BUS - 8, busLabel, { size: 9 });
    marks.push(FEED_X + 12 + textWidth(busLabel, 9));
    if (earth && !twoIncoming) {
      s.text(FEED_X + 12, Y_BUS - 20, earth, { size: 9 });
      marks.push(FEED_X + 12 + textWidth(earth, 9));
    }
  }

  // Rechte Kante des Spaltenrasters und des gesamten Inhalts (inkl. Beschriftung neben RCD/ÜSS und Verweisen)
  const tableRight = FIRST_X + COL * Math.max(col, 1) - COL / 2 + extra;
  const contentRight = Math.max(tableRight, labelRight, ...drops.map((x) => x + 90), ...marks, FEED_X + 150);
  const tableBottom = Y_TAB + ROWS.length * ROW_H + NAME_H;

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
    const ref = c.ref?.map((l) => wrap(l, 22, 1)[0]) ?? [];
    const lines = wrap(c.name, 24, 4 - ref.length);
    const all = [...lines, ...ref];
    const x0 = c.x - ((all.length - 1) * 13) / 2 + 4;
    all.forEach((l, i) => s.text(x0 + i * 13, tableBottom - 8, l, { size: 10, rotate: true, bold: i >= lines.length }));
  }

  // --- Blatt ------------------------------------------------------------------------
  // Immer im Seitenverhältnis A4 quer (bedruckbarer Bereich), damit der Ausdruck die Seite füllt.
  // Die Schaltung steht mittig auf dem Blatt, Rahmen und Schriftfeld am Rand. Bei wenigen
  // Stromkreisen bleibt der Maßstab gleich, es wird nur mehr Rand gelassen. Die Höhe des Inhalts
  // ist auf allen Planblättern gleich (auch ohne Zuleitung), damit der Maßstab übereinstimmt.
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

  const sheetInfo: SheetInfo = { kind: 'Einpoliger Übersichtsschaltplan', label: 'Schaltplan', number: info.number, total: info.total };
  return sheet(plan, info.date ?? '', sheetInfo, width, height, [`<g transform="translate(${dx} ${dy})">`, ...s.parts, '</g>']);
}
