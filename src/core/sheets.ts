// Druckblätter: Plan, Stromkreisliste und Stückliste als SVG-Blätter (A4 quer) mit gemeinsamem
// Rahmen, Schriftfeld und fortlaufender Blattnummer. Lange Listen laufen auf Folgeblätter weiter.

import { MAX_UNBALANCE, phaseLoads } from './checks';
import { billOfMaterials, circuitList, spaceRequirement } from './lists';
import { formatNumber } from './model';
import type { Plan } from './model';
import { paginatePlan, renderPlan } from './render';
import { sheet, Svg, SHEET_H, SHEET_MARGIN, SHEET_W, TITLE_GAP, titleTop, wrap } from './svg';

export interface SheetOptions {
  /** Datum im Schriftfeld, falls im Plan keins angegeben ist */
  date?: string;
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
function paginate(table: { head: Block; rows: Block[] }, after: Block[]): Svg[] {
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
      ...bom.map((b, i) => ({ cells: [String(i + 1), String(b.count), b.description, String(b.te), String(b.count * b.te)] })),
      ...(bom.length ? [{ cells: ['', String(bom.reduce((s, b) => s + b.count, 0)), 'Summe', '', String(space.te)], bold: true, sum: true }] : []),
    ],
  );
  const after: Block[] = space.te
    ? [
        gap(12),
        note(
          `Platzbedarf: ${space.te} TE, also ${space.rows} Reihe${space.rows > 1 ? 'n' : ''} à 12 TE. ` +
            'Richtwerte je Gerät, ohne Reserve, Klemmen und Zubehör (Sammelschienen, Abdeckstreifen).',
        ),
      ]
    : [];
  return paginate(table, after);
}

/**
 * Alle Druckblätter: zuerst die Planblätter, danach Stromkreisliste und Stückliste (bei Bedarf mit Folgeblättern).
 * Jedes Element ist ein vollständiges SVG.
 */
export function renderAllSheets(plan: Plan, opts: SheetOptions = {}): { plan: string[]; all: string[] } {
  const date = opts.date ?? '';
  const lists = [
    { kind: 'Stromkreisliste', pages: circuitPages(plan) },
    { kind: 'Stückliste', pages: bomPages(plan) },
  ];
  const planCount = paginatePlan(plan).length;
  const total = planCount + lists.reduce((n, l) => n + l.pages.length, 0);
  const planSheets = renderPlan(plan, { date, total });
  const out = [...planSheets];
  for (const l of lists) {
    l.pages.forEach((p, i) => {
      const s = new Svg();
      titleLine(s, l.kind, plan, i + 1, l.pages.length);
      out.push(sheet(plan, date, { kind: l.kind, number: out.length + 1, total }, SHEET_W, SHEET_H, [...s.parts, ...p.parts]));
    });
  }
  return { plan: planSheets, all: out };
}

/**
 * Alle Druckblätter: Planblätter, danach Stromkreisliste und Stückliste (bei Bedarf mit Folgeblättern).
 * Jedes Element ist ein vollständiges SVG.
 */
export function renderSheets(plan: Plan, opts: SheetOptions = {}): string[] {
  return renderAllSheets(plan, opts).all;
}
