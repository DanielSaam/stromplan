// Druckblätter: Titelblatt, Plan, Stromkreisliste, Stückliste und Beschriftungsstreifen als SVG-Blätter (A4 quer) mit gemeinsamem
// Rahmen, Schriftfeld und fortlaufender Blattnummer. Lange Listen laufen auf Folgeblätter weiter.

import { MAX_UNBALANCE, phaseLoads } from './checks';
import { billOfMaterials, circuitList, railLayout, spaceRequirement, TE_MM } from './lists';
import type { Rail } from './lists';
import { allCircuits, formatNumber, locationOf } from './model';
import type { Circuit, Plan } from './model';
import { netOf, netSummary } from './net';
import { renderOverview } from './overview';
import { qrPfad } from './qr';
import { paginatePlan, renderPlan } from './render';
import { sheet, Svg, SHEET_H, SHEET_MARGIN, SHEET_W, textWidth, TITLE_GAP, titleTop, UNITS_PER_MM, wrap } from './svg';

export interface SheetOptions {
  /** Datum im Schriftfeld, falls im Plan keins angegeben ist */
  date?: string;
  /**
   * Adresse, unter der dieser Verteiler in der App geöffnet wird (Index im Projekt).
   * Ist sie gesetzt, kommt auf das Blatt Beschriftungsstreifen ein QR-Code zum Ausschneiden.
   */
  link?: (planIndex: number) => string | undefined;
}

const FONT = 11;
const HEAD_H = 26;
const LINE_H = 14;
const PAD = 8;
const LEFT = SHEET_MARGIN + 12;
const RIGHT = SHEET_W - SHEET_MARGIN - 12;
const TABLE_TOP = SHEET_MARGIN + 56;
const TABLE_BOTTOM = titleTop(SHEET_H) - TITLE_GAP;

interface Col {
  head: string;
  /** Breite in Einheiten; eine Spalte mit `flex` bekommt den Rest */
  width: number;
  flex?: boolean;
  align?: 'start' | 'end';
}

interface Row {
  cells: string[];
  bold?: boolean;
  /** Linie über der Zeile kräftiger (Summenzeile) */
  sum?: boolean;
}

/** Ein Block, der als Ganzes auf ein Blatt gehört, mit seiner Höhe und Zeichenfunktion. */
interface Block {
  height: number;
  draw(s: Svg, y: number): void;
}

/** Grobe Zeichenzahl, die bei Arial in eine Spalte passt. */
const fits = (width: number, size = FONT) => Math.max(4, Math.floor((width - 2 * PAD) / (size * 0.55)));

function layout(cols: Col[]): { x: number; w: number }[] {
  const fixed = cols.reduce((s, c) => s + (c.flex ? 0 : c.width), 0);
  const rest = Math.max(0, RIGHT - LEFT - fixed);
  let x = LEFT;
  return cols.map((c) => {
    const w = c.flex ? Math.max(c.width, rest) : c.width;
    const r = { x, w };
    x += w;
    return r;
  });
}

/** Tabelle als Folge von Blöcken (Kopf + je Zeile), damit sie über Blätter umbrechen kann. */
function tableBlocks(cols: Col[], rows: Row[]): { head: Block; rows: Block[] } {
  const pos = layout(cols);
  const right = pos[pos.length - 1].x + pos[pos.length - 1].w;
  const head: Block = {
    height: HEAD_H,
    draw(s, y) {
      s.raw(`<rect x="${LEFT}" y="${y}" width="${right - LEFT}" height="${HEAD_H}" fill="#e8e8e8" stroke="none"/>`);
      s.raw('<g stroke-width="0.8">');
      s.line(LEFT, y, right, y);
      s.line(LEFT, y + HEAD_H, right, y + HEAD_H);
      s.raw('</g>');
      cols.forEach((c, i) => {
        const p = pos[i];
        const x = c.align === 'end' ? p.x + p.w - PAD : p.x + PAD;
        s.text(x, y + 17, c.head, { size: FONT, bold: true, anchor: c.align === 'end' ? 'end' : undefined });
      });
    },
  };
  const blocks = rows.map((r): Block => {
    const lines = r.cells.map((v, i) => wrap(v, fits(pos[i].w), 3));
    const n = Math.max(1, ...lines.map((l) => l.length));
    const h = n * LINE_H + 8;
    return {
      height: h,
      draw(s, y) {
        s.raw(`<g stroke-width="${r.sum ? 0.8 : 0.4}">`);
        if (r.sum) s.line(LEFT, y, right, y);
        s.line(LEFT, y + h, right, y + h);
        s.raw('</g>');
        lines.forEach((ls, i) => {
          const c = cols[i];
          const p = pos[i];
          const x = c.align === 'end' ? p.x + p.w - PAD : p.x + PAD;
          ls.forEach((l, j) => s.text(x, y + 15 + j * LINE_H, l, { size: FONT, bold: r.bold, anchor: c.align === 'end' ? 'end' : undefined }));
        });
      },
    };
  });
  return { head, rows: blocks };
}

function heading(text: string, size = 13): Block {
  return { height: size + 16, draw: (s, y) => s.text(LEFT, y + size + 4, text, { size, bold: true }) };
}

function note(text: string): Block {
  const lines = wrap(text, Math.floor((RIGHT - LEFT) / (10 * 0.55)), 4);
  return {
    height: lines.length * 13 + 8,
    draw: (s, y) => lines.forEach((l, i) => s.text(LEFT, y + 14 + i * 13, l, { size: 10 })),
  };
}

const gap = (height: number): Block => ({ height, draw: () => undefined });

/**
 * Verteilt Tabellenzeilen auf Blätter. Der Tabellenkopf wird auf jedem Folgeblatt wiederholt.
 * `after` sind Blöcke, die zusammen nach der Tabelle folgen (z.B. Summen) und nicht getrennt werden.
 */
function paginate(table: { head: Block; rows: Block[] }, after: Block[], afterMinY?: number): Svg[] {
  const pages: Svg[] = [];
  let s = new Svg();
  let y = TABLE_TOP;
  const newPage = () => {
    pages.push(s);
    s = new Svg();
    y = TABLE_TOP;
  };
  const place = (b: Block) => {
    b.draw(s, y);
    y += b.height;
  };
  place(table.head);
  if (!table.rows.length) place(note('Keine Einträge.'));
  for (const r of table.rows) {
    if (y + r.height > TABLE_BOTTOM) {
      newPage();
      place(table.head);
    }
    place(r);
  }
  const afterH = after.reduce((h, b) => h + b.height, 0);
  // afterMinY: auf dem ersten Blatt ist bis dahin rechts etwas anderes gezeichnet
  if (afterMinY !== undefined && !pages.length) y = Math.max(y, afterMinY);
  if (y + afterH > TABLE_BOTTOM) newPage();
  after.forEach(place);
  pages.push(s);
  return pages;
}

function titleLine(s: Svg, title: string, plan: Plan, part: number, parts: number) {
  const sub = [plan.title, parts > 1 ? `Teil ${part} von ${parts}` : ''].filter(Boolean).join(' · ');
  s.text(LEFT, SHEET_MARGIN + 30, title, { size: 18, bold: true });
  if (sub) s.text(RIGHT, SHEET_MARGIN + 30, sub, { size: 11, anchor: 'end' });
}

function circuitPages(plan: Plan): Svg[] {
  const rows = circuitList(plan);
  const table = tableBlocks(
    [
      { head: 'BMK', width: 70 },
      { head: 'Stromkreis', width: 220, flex: true },
      { head: 'Schutzorgan', width: 150 },
      { head: 'RCD', width: 130 },
      { head: 'Phase', width: 70 },
      { head: 'Leitung', width: 140 },
      { head: 'Länge', width: 80, align: 'end' },
      { head: 'Leistung', width: 90, align: 'end' },
      { head: 'ΔU', width: 80, align: 'end' },
    ],
    rows.map((r) => ({ cells: [r.bmk, r.name, r.protection, r.rcd, r.phase, r.cable, r.length, r.power, r.voltageDrop] })),
  );

  // Phasenbelastung als kleine Summentabelle unter der Liste
  const loads = phaseLoads(plan);
  const hasPower = loads.some((l) => l.power > 0);
  const total = loads.reduce((s, l) => s + l.power, 0);
  const kw = (w: number) => (hasPower ? `${formatNumber(w / 1000)} kW` : '–');
  const phaseCols: Col[] = [
    { head: 'Phase', width: 90 },
    { head: 'Stromkreise', width: 110, align: 'end' },
    { head: 'Leistung', width: 110, align: 'end' },
  ];
  const phaseTable = tableBlocks(phaseCols, [
    ...loads.map((l) => ({ cells: [l.phase, String(l.circuits), kw(l.power)] })),
    { cells: ['Summe', String(rows.length), kw(total)], bold: true, sum: true },
  ]);
  const after: Block[] = [
    gap(18),
    heading('Phasenbelastung'),
    phaseTable.head,
    ...phaseTable.rows,
  ];
  if (hasPower) {
    const unbalance = Math.max(...loads.map((l) => l.power)) - Math.min(...loads.map((l) => l.power));
    after.push(
      note(
        `Größte Differenz zwischen den Phasen: ${formatNumber(unbalance / 1000)} kW (Grenze für Schieflast nach VDE-AR-N 4100: ${formatNumber(MAX_UNBALANCE / 1000)} kVA). ` +
          'Leistung nur aus den angegebenen Werten; ΔU = Spannungsfall im Endstromkreis.',
      ),
    );
  }
  return paginate(table, after);
}

function bomPages(plan: Plan): Svg[] {
  const bom = billOfMaterials(plan);
  const space = spaceRequirement(plan);
  const table = tableBlocks(
    [
      { head: 'Pos.', width: 60, align: 'end' },
      { head: 'Anzahl', width: 80, align: 'end' },
      { head: 'Gerät', width: 400, flex: true },
      { head: 'TE je Gerät', width: 120, align: 'end' },
      { head: 'TE gesamt', width: 120, align: 'end' },
    ],
    [
      ...bom.map((b, i) => ({ cells: [String(i + 1), String(b.count), b.description, formatNumber(b.te), formatNumber(b.count * b.te)] })),
      ...(bom.length ? [{ cells: ['', String(bom.reduce((s, b) => s + b.count, 0)), 'Summe', '', formatNumber(space.te)], bold: true, sum: true }] : []),
    ],
  );
  const after: Block[] = space.te
    ? [
        gap(12),
        note(
          `Platzbedarf: ${formatNumber(space.te)} TE, also ${space.rows} Reihe${space.rows > 1 ? 'n' : ''} à 12 TE. ` +
            'Richtwerte je Gerät, ohne Reserve, Klemmen und Zubehör (Sammelschienen, Abdeckstreifen).',
        ),
      ]
    : [];
  return paginate(table, after);
}

// --- Beschriftungsstreifen ------------------------------------------------------------
// Maßhaltig: Das Blatt hat seine Größe in mm, 1 mm = UNITS_PER_MM Einheiten. Jedes Feld ist so breit
// wie das Gerät (TE × 17,5 mm), jede Reihe so lang wie eine Hutschiene (12 TE = 210 mm).

/** Annahmen für die Streifen; im Blatt als Hinweis abgedruckt. */
export const STRIP = {
  /** TE je Hutschiene */
  tePerRail: 12,
  /** Höhe des Streifens in mm (Annahme, typisches Beschriftungsfeld 9–15 mm) */
  heightMm: 12,
  /** Schriftgröße BMK und Kurzangabe in mm (2,8 mm ≈ 8 pt) */
  bmkMm: 2.8,
  ratingMm: 2.2,
  /** Schriftgröße Stromkreisname in mm (2,1 mm ≈ 6 pt), höchstens 3 Zeilen */
  nameMm: 2.1,
  nameLines: 3,
} as const;

const mm = (v: number) => Math.round(v * UNITS_PER_MM * 100) / 100;

/**
 * Bricht Text so um, dass jede Zeile höchstens `max` breit ist (geschätzte Textbreite).
 * Zu lange Wörter werden mit Trennstrich geteilt, überzählige Zeilen mit „…“ gekürzt.
 */
export function fitLines(text: string, max: number, size: number, maxLines: number): string[] {
  const w = (t: string) => textWidth(t, size);
  const pieces: string[] = [];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    let rest = word;
    while (w(rest) > max) {
      let n = rest.length - 1;
      while (n > 1 && w(rest.slice(0, n) + '-') > max) n--;
      pieces.push(rest.slice(0, n) + '-');
      rest = rest.slice(n);
    }
    pieces.push(rest);
  }
  const lines: string[] = [];
  for (const p of pieces) {
    const last = lines.length ? lines[lines.length - 1] : undefined;
    if (last !== undefined && !last.endsWith('-') && w(last + ' ' + p) <= max) lines[lines.length - 1] = last + ' ' + p;
    else lines.push(p);
  }
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  let l = kept[maxLines - 1].replace(/-$/, '');
  while (l.length > 1 && w(l + '…') > max) l = l.slice(0, -1);
  kept[maxLines - 1] = l.trimEnd() + '…';
  return kept;
}

function railBlock(rail: Rail, index: number): Block {
  const cap = mm(5);
  const h = mm(STRIP.heightMm);
  const railW = mm(STRIP.tePerRail * TE_MM);
  const pad = mm(0.8);
  return {
    height: cap + h + mm(6),
    draw(s, y) {
      s.text(LEFT, y + cap - mm(1.2), `Hutschiene ${index + 1} · ${formatNumber(rail.te)} von ${STRIP.tePerRail} TE belegt`, { size: 10 });
      const top = y + cap;
      s.raw('<g stroke-width="0.6">');
      s.raw(`<rect x="${LEFT}" y="${top}" width="${railW}" height="${h}" fill="none"/>`);
      let te = 0;
      for (const d of rail.devices) {
        te += d.te;
        if (te < STRIP.tePerRail) s.line(mm(te * TE_MM) + LEFT, top, mm(te * TE_MM) + LEFT, top + h);
      }
      s.raw('</g>');
      // freie Plätze dezent kennzeichnen, damit klar ist, dass der Streifen dort leer bleibt
      if (rail.te < STRIP.tePerRail) {
        const x0 = LEFT + mm(rail.te * TE_MM);
        s.raw(`<rect x="${x0}" y="${top}" width="${railW - (x0 - LEFT)}" height="${h}" fill="#f2f2f2" stroke="none"/>`);
        s.raw(`<rect x="${x0}" y="${top}" width="${railW - (x0 - LEFT)}" height="${h}" fill="none" stroke-width="0.6"/>`);
      }
      let x = LEFT;
      for (const d of rail.devices) {
        const w = mm(d.te * TE_MM);
        const inner = w - 2 * pad;
        const bmkSize = mm(STRIP.bmkMm);
        s.text(x + pad, top + mm(3.4), d.bmk, { size: bmkSize, bold: true });
        const ratingSize = mm(STRIP.ratingMm);
        if (d.rating && textWidth(d.bmk, bmkSize, true) + mm(1) + textWidth(d.rating, ratingSize) <= inner) {
          s.text(x + w - pad, top + mm(3.4), d.rating, { size: ratingSize, anchor: 'end' });
        }
        const nameSize = mm(STRIP.nameMm);
        fitLines(d.label, inner, nameSize, STRIP.nameLines).forEach((l, i) =>
          s.text(x + pad, top + mm(6.2 + i * 2.45), l, { size: nameSize }),
        );
        x += w;
      }
    },
  };
}

/** Kontrollmaß 100 mm mit cm-Teilung, zum Nachmessen nach dem Druck. */
function scaleBlock(): Block {
  const len = mm(100);
  return {
    height: mm(12),
    draw(s, y) {
      const base = y + mm(6);
      s.raw('<g stroke-width="0.6">');
      s.line(LEFT, base, LEFT + len, base);
      for (let i = 0; i <= 10; i++) {
        const x = LEFT + mm(i * 10);
        s.line(x, base, x, base - mm(i % 5 === 0 ? 3 : 1.8));
      }
      s.raw('</g>');
      s.text(LEFT, base + mm(4), '0', { size: 9, anchor: 'middle' });
      s.text(LEFT + len, base + mm(4), '100 mm', { size: 9, anchor: 'middle' });
      s.text(LEFT + len + mm(8), base, 'Kontrollmaß: muss im Ausdruck genau 100 mm lang sein, ein Feld je TE 17,5 mm.', { size: 10 });
    },
  };
}

/** Kantenlänge des QR-Codes in mm: aus 20–30 cm mit dem Handy sicher lesbar */
export const QR_MM = 25;

/**
 * QR-Code zum Ausschneiden (z. B. für die Innenseite der Verteilertür): führt zum Plan in der App,
 * damit man vor Ort den aktuellen Stand hat statt eines veralteten Ausdrucks.
 * Steht auf dem ersten Streifenblatt rechts neben den Hutschienen (dort ist Platz frei).
 */
function qrLabel(link: string, plan: Plan): Block {
  const q = qrPfad(link);
  const quiet = mm(2.5);
  // rechts bündig im freien Bereich neben den Hutschienen (mindestens 6 mm Abstand)
  const w = Math.min(mm(48), RIGHT - LEFT - mm(STRIP.tePerRail * TE_MM + 6));
  const x = RIGHT - w;
  const side = Math.min(mm(QR_MM), w - 2 * quiet);
  const inner = w - mm(4);
  const name = [plan.project, plan.title].filter(Boolean).join(' – ') || 'Stromplan';
  const nameLines = fitLines(name, inner, mm(2.4), 2);
  const hint = fitLines('Mit dem Handy scannen: öffnet diesen Verteiler in Stromplan.', inner, mm(2), 3);
  const url = fitLines(link.replace(/^https?:\/\//, '').replace(/([/?&])/g, '$1 '), inner, mm(1.6), 3).map((l) => l.replace(/ /g, ''));
  const h = side + 2 * quiet + mm(6) + nameLines.length * mm(3) + mm(1) + hint.length * mm(2.6) + mm(1) + url.length * mm(2.1) + mm(1.5);
  return {
    height: h,
    draw: (s, top) => {
      s.raw(`<rect x="${x}" y="${top}" width="${w}" height="${h}" fill="none" stroke-width="0.6" stroke-dasharray="4 3"/>`);
      const scale = Math.round((side / q.size) * 10000) / 10000;
      s.raw(`<path transform="translate(${x + (w - side) / 2} ${top + quiet}) scale(${scale})" d="${q.d}" fill="#000" stroke="none" shape-rendering="crispEdges"/>`);
      let y = top + side + 2 * quiet + mm(3);
      const cx = x + mm(2);
      s.text(cx, y, 'Aktueller Plan', { size: mm(3), bold: true });
      y += mm(3);
      for (const l of nameLines) s.text(cx, (y += mm(3)) - mm(0.6), l, { size: mm(2.4) });
      y += mm(1);
      for (const l of hint) s.text(cx, (y += mm(2.6)) - mm(0.5), l, { size: mm(2) });
      y += mm(1);
      for (const l of url) s.text(cx, (y += mm(2.1)) - mm(0.4), l, { size: mm(1.6) });
    },
  };
}

function labelPages(plan: Plan, link?: string): Svg[] {
  const rails = railLayout(plan, STRIP.tePerRail);
  const after: Block[] = [
    gap(mm(2)),
    scaleBlock(),
    note(
      `Drucken in tatsächlicher Größe (Skalierung 100 %, nicht „An Seite anpassen“), dann an den Rahmen ausschneiden. ` +
        `Annahmen: ${STRIP.tePerRail} TE je Hutschiene, Streifenhöhe ${String(STRIP.heightMm).replace('.', ',')} mm, ` +
        `Schrift ${String(STRIP.bmkMm).replace('.', ',')} mm (BMK) und ${String(STRIP.nameMm).replace('.', ',')} mm (Name); ` +
        'eine RCD-Gruppe bleibt auf einer Hutschiene, wenn sie hineinpasst. Breiten sind Richtwerte aus der Stückliste.',
    ),
  ];
  const qr = link ? qrLabel(link, plan) : undefined;
  // Kontrollmaß und Hinweis reichen nach rechts: auf dem ersten Blatt erst unter dem QR-Code
  const pages = paginate({ head: gap(0), rows: rails.map(railBlock) }, after, qr ? TABLE_TOP + qr.height + mm(2) : undefined);
  qr?.draw(pages[0], TABLE_TOP);
  return pages;
}

/** Stückliste über alle Verteiler, mit der Aufteilung je Verteiler (zum Bestellen). */
function totalBomPages(plans: Plan[]): Svg[] {
  const rows = new Map<string, { count: number; te: number; per: Map<string, number> }>();
  plans.forEach((p) => {
    const name = p.title ?? `Verteiler ${p.index + 1}`;
    for (const b of billOfMaterials(p)) {
      const r = rows.get(b.description) ?? { count: 0, te: b.te, per: new Map<string, number>() };
      r.count += b.count;
      r.per.set(name, (r.per.get(name) ?? 0) + b.count);
      rows.set(b.description, r);
    }
  });
  const list = [...rows.entries()];
  const te = list.reduce((sum, [, r]) => sum + r.count * r.te, 0);
  const table = tableBlocks(
    [
      { head: 'Pos.', width: 60, align: 'end' },
      { head: 'Anzahl', width: 80, align: 'end' },
      { head: 'Gerät', width: 330, flex: true },
      { head: 'davon je Verteiler', width: 330 },
      { head: 'TE gesamt', width: 110, align: 'end' },
    ],
    [
      ...list.map(([d, r], i) => ({
        cells: [String(i + 1), String(r.count), d, [...r.per].map(([v, k]) => `${v}: ${k}`).join(', '), String(r.count * r.te)],
      })),
      ...(list.length ? [{ cells: ['', String(list.reduce((sum, [, r]) => sum + r.count, 0)), 'Summe', '', String(te)], bold: true, sum: true }] : []),
    ],
  );
  const after: Block[] = [
    gap(12),
    note(`Alle ${plans.length} Verteiler zusammen. Richtwerte je Gerät, ohne Reserve, Klemmen, Gehäuse und Zubehör; den Platzbedarf je Verteiler zeigt dessen Stückliste.`),
  ];
  return paginate(table, after);
}

// --- Titelblatt ----------------------------------------------------------------------

/** Eintrag im Inhaltsverzeichnis: Überschrift (Verteiler) oder Blattart mit Blattbereich. */
export interface TocEntry {
  title: string;
  from?: number;
  to?: number;
  /** Überschriftzeile (Name des Verteilers) */
  group?: boolean;
}

/** Örtlichkeit für das Titelblatt: eine gemeinsame, sonst je Verteiler („HV Keller: Keller · UV OG: Flur“). */
function projectLocations(plans: Plan[], name: (p: Plan) => string): string {
  const all = plans.map((p) => locationOf(p));
  if (all.every((l) => l === all[0])) return all[0] ?? '';
  return plans
    .filter((p) => locationOf(p))
    .map((p) => `${name(p)}: ${locationOf(p)}`)
    .join(' · ');
}

const range = (e: TocEntry) => (e.from === undefined ? '' : e.to !== undefined && e.to > e.from ? `${e.from}–${e.to}` : String(e.from));

/**
 * Titelblatt (Projektseite): Projektname groß, Projektangaben, Inhaltsverzeichnis aller Blätter
 * (je Verteiler gruppiert), Feld für Änderungsstand und Freigabe. Gleicher Rahmen und gleiches
 * Schriftfeld wie die übrigen Blätter.
 */
function titlePage(plans: Plan[], toc: TocEntry[], date: string): Svg {
  const s = new Svg();
  const p = plans[0];
  const name = (x: Plan) => x.title ?? `Verteiler ${x.index + 1}`;
  const circuits = plans.reduce((n, x) => n + allCircuits(x).length, 0);
  const sheets = toc.reduce((n, e) => Math.max(n, e.to ?? e.from ?? 0), 0);

  // Kopf: Dokumentart, Projektname, Anlage
  const top = SHEET_MARGIN + 20;
  s.text(LEFT, top + 18, 'Elektroinstallation · Stromlaufpläne', { size: 14 });
  const project = p.project ?? (plans.length === 1 && p.title ? p.title : 'Stromlaufplan');
  const big = wrap(project, 46, 2);
  big.forEach((l, i) => s.text(LEFT, top + 62 + i * 40, l, { size: 34, bold: true }));
  let y = top + 62 + (big.length - 1) * 40;
  if (p.site) {
    y += 34;
    s.text(LEFT, y, p.site, { size: 18 });
  }
  y += 24;
  s.raw('<g stroke-width="1.2">');
  s.line(LEFT, y, RIGHT, y);
  s.raw('</g>');

  const bodyTop = y + 28;
  const colGap = 60;
  const leftW = 520;
  const tocX = LEFT + leftW + colGap;

  // Projektangaben (links)
  const facts: [string, string][] = [
    ['Projekt', p.project ?? ''],
    ['Anlage', p.site ?? ''],
    ['Örtlichkeit', projectLocations(plans, name)],
    ['Auftraggeber', p.client ?? ''],
    ['Erstellt von', [p.company, p.author].filter(Boolean).join(', ')],
    ['Datum', p.date ?? date],
    ['Netz', netSummary(netOf(plans.find((x) => !x.supply) ?? plans[0]))],
    ['Verteiler', plans.map(name).join(', ')],
    ['Umfang', `${sheets} Blätter, ${circuits} Stromkreis${circuits === 1 ? '' : 'e'}`],
  ];
  s.text(LEFT, bodyTop, 'Projektangaben', { size: 13, bold: true });
  let fy = bodyTop + 12;
  const labelW = 120;
  s.raw('<g stroke-width="0.4">');
  s.line(LEFT, fy, LEFT + leftW, fy);
  s.raw('</g>');
  for (const [k, v] of facts) {
    const lines = wrap(v || '–', fits(leftW - labelW, 12), 2);
    const h = lines.length * 16 + 10;
    s.text(LEFT + 2, fy + 18, k, { size: 11, bold: true });
    lines.forEach((l, i) => s.text(LEFT + labelW, fy + 18 + i * 16, l, { size: 12 }));
    fy += h;
    s.raw('<g stroke-width="0.4">');
    s.line(LEFT, fy, LEFT + leftW, fy);
    s.raw('</g>');
  }

  // Änderungsstand und Freigabe (links unten, zum Ausfüllen von Hand)
  const revRows = 3;
  const rowH = 22;
  const signH = 46;
  const revTop = TABLE_BOTTOM - (HEAD_H + revRows * rowH) - 18 - signH;
  if (revTop > fy + 24) {
    s.text(LEFT, revTop - 10, 'Änderungsstand', { size: 13, bold: true });
    const cols: [string, number][] = [['Index', 60], ['Änderung', 280], ['Datum', 90], ['Name', 90]];
    s.raw(`<rect x="${LEFT}" y="${revTop}" width="${leftW}" height="${HEAD_H}" fill="#e8e8e8" stroke="none"/>`);
    s.raw('<g stroke-width="0.6">');
    s.raw(`<rect x="${LEFT}" y="${revTop}" width="${leftW}" height="${HEAD_H + revRows * rowH}" fill="none"/>`);
    for (let i = 0; i <= revRows; i++) s.line(LEFT, revTop + HEAD_H + i * rowH, LEFT + leftW, revTop + HEAD_H + i * rowH);
    let cx = LEFT;
    cols.forEach(([, w], i) => {
      if (i) s.line(cx, revTop, cx, revTop + HEAD_H + revRows * rowH);
      cx += w;
    });
    s.raw('</g>');
    cx = LEFT;
    for (const [h, w] of cols) {
      s.text(cx + PAD, revTop + 17, h, { size: FONT, bold: true });
      cx += w;
    }
    s.text(LEFT + PAD, revTop + HEAD_H + 15, '0', { size: FONT });
    s.text(LEFT + 60 + PAD, revTop + HEAD_H + 15, 'Erstausgabe', { size: FONT });
    s.text(LEFT + 340 + PAD, revTop + HEAD_H + 15, p.date ?? date, { size: FONT });
    if (p.author) s.text(LEFT + 430 + PAD, revTop + HEAD_H + 15, p.author, { size: FONT });

    // Freigabe: Ort/Datum und Unterschrift
    const sy = TABLE_BOTTOM - signH;
    const half = leftW / 2 - 15;
    s.raw('<g stroke-width="0.6">');
    s.line(LEFT, sy + 28, LEFT + half, sy + 28);
    s.line(LEFT + leftW - half, sy + 28, LEFT + leftW, sy + 28);
    s.raw('</g>');
    s.text(LEFT, sy + 42, 'Ort, Datum', { size: 9 });
    s.text(LEFT + leftW - half, sy + 42, 'Unterschrift Errichter', { size: 9 });
  }

  // Inhaltsverzeichnis (rechts)
  s.text(tocX, bodyTop, 'Inhalt', { size: 13, bold: true });
  const tocTop = bodyTop + 12;
  const avail = TABLE_BOTTOM - tocTop;
  const step = Math.max(11, Math.min(22, Math.floor(avail / Math.max(1, toc.length))));
  const size = step >= 20 ? 12 : step >= 15 ? 10 : 8;
  const maxRows = Math.floor(avail / step);
  const shown = toc.length > maxRows ? [...toc.slice(0, maxRows - 1), { title: `… weitere ${toc.length - maxRows + 1} Einträge` }] : toc;
  s.raw('<g stroke-width="0.4">');
  s.line(tocX, tocTop, RIGHT, tocTop);
  s.raw('</g>');
  s.text(RIGHT, tocTop - 4, 'Blatt', { size: 9, anchor: 'end' });
  shown.forEach((e, i) => {
    const ty = tocTop + i * step + step * 0.72;
    const x = e.group ? tocX : tocX + 18;
    const r = range(e);
    const maxW = RIGHT - x - 80;
    let t = e.title;
    while (t.length > 1 && textWidth(t, size, e.group) > maxW) t = t.slice(0, -2) + '…';
    s.text(x, ty, t, { size, bold: e.group });
    if (r) {
      // Punktlinie zwischen Titel und Blattnummer
      const x1 = x + textWidth(t, size, e.group) + 8;
      const x2 = RIGHT - textWidth(r, size, e.group) - 8;
      if (x2 > x1) s.raw(`<line x1="${x1}" y1="${ty}" x2="${x2}" y2="${ty}" stroke-width="0.8" stroke-dasharray="1 4"/>`);
      s.text(RIGHT, ty, r, { size, bold: e.group, anchor: 'end' });
    }
  });
  return s;
}

export interface ProjectSheets {
  /** Alle Planblätter aller Verteiler */
  plan: string[];
  /** Alle Druckblätter in Druckreihenfolge */
  all: string[];
  /** Je Verteiler seine Planblätter und alle seine Blätter */
  byPlan: { plan: string[]; all: string[] }[];
  /** Verteilerübersicht (nur bei mehreren Verteilern) */
  overview?: string;
}

/**
 * Alle Druckblätter eines Projekts. Vorne das Titelblatt mit Inhaltsverzeichnis, dann je Verteiler: Planblätter, Stromkreisliste, Stückliste (bei Bedarf
 * mit Folgeblättern) und Beschriftungsstreifen. Bei mehreren Verteilern folgt eine Gesamt-Stückliste.
 * Die Blattnummern laufen durch das ganze Projekt. Jedes Element ist ein vollständiges SVG.
 */
export function renderAllSheets(plans: Plan | Plan[], opts: SheetOptions = {}): ProjectSheets {
  const all = Array.isArray(plans) ? plans : [plans];
  const date = opts.date ?? '';
  const parts = all.map((plan) => ({
    plan,
    pages: paginatePlan(plan),
    lists: [
      { kind: 'Stromkreisliste', pages: circuitPages(plan) },
      { kind: 'Stückliste', pages: bomPages(plan) },
      { kind: 'Beschriftungsstreifen', label: 'Beschriftung', physical: true, pages: labelPages(plan, opts.link?.(plan.index)) },
    ] as { kind: string; label?: string; physical?: boolean; pages: Svg[] }[],
  }));
  const totalBom = all.length > 1 ? totalBomPages(all) : [];
  // Blatt 1 ist das Titelblatt, bei mehreren Verteilern Blatt 2 die Verteilerübersicht
  const withOverview = all.length > 1;
  const first: number[] = [];
  let next = withOverview ? 3 : 2;
  for (const x of parts) {
    first.push(next);
    next += x.pages.length + x.lists.reduce((n, l) => n + l.pages.length, 0);
  }
  const total = next - 1 + totalBom.length;
  const name = (p: Plan) => p.title ?? `Verteiler ${p.index + 1}`;
  const sheetOf = (pi: number, c: Circuit) =>
    first[pi] + Math.max(0, parts[pi].pages.findIndex((pg) => pg.some((pt) => pt.group === c || pt.children?.includes(c))));

  const byPlan = parts.map((x, i) => {
    const p = x.plan;
    const targets = new Map<Circuit, { name: string; sheet?: number }>();
    for (const { circuit } of allCircuits(p)) {
      if (circuit.targetIndex !== undefined) targets.set(circuit, { name: name(all[circuit.targetIndex]), sheet: first[circuit.targetIndex] });
    }
    const sup = p.supply;
    const feedFrom = sup ? `von ${name(all[sup.plan])} ${sup.circuit.bmk}, Blatt ${sheetOf(sup.plan, sup.circuit)}` : undefined;
    const planSheets = renderPlan(p, { date, total, first: first[i], refs: { targets, feedFrom } });
    const out = [...planSheets];
    for (const l of x.lists) {
      l.pages.forEach((pg, k) => {
        const s = new Svg();
        titleLine(s, l.kind, p, k + 1, l.pages.length);
        out.push(
          sheet(p, date, { kind: l.kind, label: l.label, physical: l.physical, number: first[i] + out.length, total }, SHEET_W, SHEET_H, [...s.parts, ...pg.parts]),
        );
      });
    }
    return { plan: planSheets, all: out };
  });

  // Projektweite Blätter: Schriftfeld mit den Projektangaben, ohne Angaben des ersten Verteilers
  const project: Plan = all.length > 1 ? { ...all[0], title: 'Alle Verteiler', ownLocation: undefined } : all[0];

  // Inhaltsverzeichnis: je Verteiler seine Blattarten mit Blattbereich
  const toc: TocEntry[] = [{ title: 'Titelblatt', from: 1 }];
  if (withOverview) toc.push({ title: 'Verteilerübersicht', from: 2 });
  parts.forEach((x, i) => {
    if (all.length > 1 || x.plan.title) toc.push({ title: name(x.plan), group: true, from: first[i] });
    let n = first[i];
    const add = (title: string, count: number) => {
      toc.push({ title, from: n, to: n + count - 1 });
      n += count;
    };
    add('Einpoliger Übersichtsschaltplan', x.pages.length);
    for (const l of x.lists) add(l.kind, l.pages.length);
  });
  if (totalBom.length) toc.push({ title: 'Stückliste gesamt (alle Verteiler)', from: next, to: next + totalBom.length - 1 });

  const cover = titlePage(all, toc, date);
  const sheets = [sheet(project, date, { kind: 'Titelblatt', number: 1, total }, SHEET_W, SHEET_H, cover.parts)];
  let overview: string | undefined;
  if (withOverview) {
    const s = new Svg();
    s.text(LEFT, SHEET_MARGIN + 30, 'Verteilerübersicht', { size: 18, bold: true });
    s.text(RIGHT, SHEET_MARGIN + 30, 'Wie die Verteiler zusammenhängen: Abgang, Schutzorgan, Zuleitung', { size: 11, anchor: 'end' });
    const sheetsOf = (p: Plan) => {
      const i = all.indexOf(p);
      return { from: first[i], to: first[i] + byPlan[i].all.length - 1 };
    };
    s.raw(
      renderOverview(all, { left: LEFT, top: TABLE_TOP, width: RIGHT - LEFT, height: TABLE_BOTTOM - TABLE_TOP }, { sheets: sheetsOf, circuitSheet: (p, c) => sheetOf(all.indexOf(p), c) }).join('\n'),
    );
    overview = sheet(project, date, { kind: 'Verteilerübersicht', label: 'Übersicht', number: 2, total }, SHEET_W, SHEET_H, s.parts);
    sheets.push(overview);
  }
  sheets.push(...byPlan.flatMap((b) => b.all));
  totalBom.forEach((pg, k) => {
    const s = new Svg();
    titleLine(s, 'Stückliste gesamt', project, k + 1, totalBom.length);
    sheets.push(sheet(project, date, { kind: 'Stückliste gesamt', label: 'Stückliste', number: sheets.length + 1, total }, SHEET_W, SHEET_H, [...s.parts, ...pg.parts]));
  });
  return { plan: byPlan.flatMap((b) => b.plan), all: sheets, byPlan, overview };
}

/**
 * Alle Druckblätter (siehe renderAllSheets). Jedes Element ist ein vollständiges SVG.
 */
export function renderSheets(plans: Plan | Plan[], opts: SheetOptions = {}): string[] {
  return renderAllSheets(plans, opts).all;
}
