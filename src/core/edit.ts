// Änderungen am Text, wie sie die Formular-Ansicht auslöst.
// Jede Funktion bekommt den aktuellen Text und liefert den neuen Text zurück; der Text bleibt
// die einzige Wahrheit. Kommentare und Leerzeilen bleiben erhalten, soweit sie nicht im
// gelöschten Bereich liegen.

import { phaseLoads } from './checks';
import type { Circuit, Group, HeaderKey, Phase, Plan, Rcd } from './model';
import { splitComment } from './parser';
import { circuitLine, headerLine } from './serialize';

export interface EditResult {
  source: string;
  /** Zeile des neuen bzw. geänderten Elements (1-basiert), falls es eins gibt */
  line?: number;
}

const split = (src: string) => src.split('\n');
const indentOf = (l: string) => l.match(/^\s*/)![0];

/** Ersetzt den Inhalt einer Zeile; Einrückung und Kommentar am Zeilenende bleiben. */
export function replaceLine(src: string, line: number, content: string): EditResult {
  const lines = split(src);
  const old = lines[line - 1] ?? '';
  const { comment } = splitComment(old);
  lines[line - 1] = indentOf(old) + content + (comment ? ' ' + comment.trimStart() : '');
  return { source: lines.join('\n'), line };
}

/** Fügt Zeilen nach `after` ein (0 = ganz oben). */
export function insertLines(src: string, after: number, newLines: string[]): EditResult {
  const lines = split(src);
  lines.splice(after, 0, ...newLines);
  return { source: lines.join('\n'), line: after + 1 };
}

/** Löscht die Zeilen from..to (inklusive) und räumt doppelte Leerzeilen auf. */
export function deleteLines(src: string, from: number, to: number): EditResult {
  const lines = split(src);
  lines.splice(from - 1, to - from + 1);
  const i = from - 1;
  if (i > 0 && i < lines.length && !lines[i - 1].trim() && !lines[i].trim()) lines.splice(i, 1);
  return { source: lines.join('\n') };
}

/** Erste und letzte Zeile einer Gruppe (beim RCD inklusive der Stromkreise). */
export function blockRange(g: Group): [number, number] {
  if (g.kind === 'rcd' && g.children.length) return [g.line, Math.max(...g.children.map((c) => c.line))];
  return [g.line, g.line];
}

function lastContentLine(lines: string[]): number {
  for (let i = lines.length; i > 0; i--) if (lines[i - 1].trim()) return i;
  return 0;
}

/** Hängt eine neue Gruppe (ÜSS, RCD mit Stromkreisen, RCBO, LS) am Ende an. */
export function appendGroup(src: string, groupLines: string[]): EditResult {
  const lines = split(src);
  const last = lastContentLine(lines);
  lines.length = last;
  const block = last ? ['', ...groupLines] : groupLines;
  lines.push(...block, '');
  return { source: lines.join('\n'), line: last + block.length - groupLines.length + 1 };
}

function childIndent(src: string, rcd: Rcd): string {
  const lines = split(src);
  if (rcd.children.length) return indentOf(lines[rcd.children[0].line - 1]);
  return indentOf(lines[rcd.line - 1]) + '  ';
}

/** Neuer Stromkreis am Ende eines RCD-Blocks. */
export function addToRcd(src: string, rcd: Rcd, content: string): EditResult {
  const [, end] = blockRange(rcd);
  return insertLines(src, end, [childIndent(src, rcd) + content]);
}

/** Phase mit der geringsten Belastung (erst Leistung, dann Anzahl Stromkreise). */
export function suggestPhase(plan: Plan): Phase {
  const loads = phaseLoads(plan);
  loads.sort((a, b) => a.power - b.power || a.circuits - b.circuits);
  return loads[0].phase;
}

/** Setzt, ändert oder entfernt (leerer Wert) eine Kopfangabe. */
export function setHeader(src: string, plan: Plan, key: HeaderKey, value: string): EditResult {
  const existing = plan.headerLines[key];
  if (existing) {
    if (!value.trim()) return deleteLines(src, existing, existing);
    return replaceLine(src, existing, headerLine(key, value.trim()));
  }
  if (!value.trim()) return { source: src };
  const known = Object.values(plan.headerLines);
  let after = known.length ? Math.max(...known) : 0;
  if (!known.length) {
    // nach einleitenden Kommentaren einfügen
    const lines = split(src);
    while (after < lines.length && lines[after].trim().startsWith('#')) after++;
  }
  return insertLines(src, after, [headerLine(key, value.trim())]);
}

/** Zeile, nach der Einspeisungs-Elemente (Zuleitung, Hauptschalter, ÜSS) eingefügt werden. */
export function feedInsertPoint(plan: Plan): number {
  const candidates = [plan.mainSwitch?.line, plan.feed?.line, ...Object.values(plan.headerLines)].filter((x): x is number => !!x);
  const firstGroup = plan.groups[0]?.line;
  let after = candidates.length ? Math.max(...candidates) : 0;
  if (firstGroup !== undefined && after >= firstGroup) after = firstGroup - 1;
  return after;
}

/** Löscht ein Element; beim RCD samt seinen Stromkreisen. */
export function deleteElement(src: string, g: Group | { line: number }): EditResult {
  const [from, to] = 'kind' in g ? blockRange(g) : [g.line, g.line];
  return deleteLines(src, from, to);
}

/** Vertauscht zwei Zeilenbereiche a (vorne) und b (hinten); was dazwischen steht, bleibt stehen. */
function swapRanges(src: string, a: [number, number], b: [number, number]): string {
  const lines = split(src);
  const before = lines.slice(0, a[0] - 1);
  const blockA = lines.slice(a[0] - 1, a[1]);
  const gap = lines.slice(a[1], b[0] - 1);
  const blockB = lines.slice(b[0] - 1, b[1]);
  const after = lines.slice(b[1]);
  return [...before, ...blockB, ...gap, ...blockA, ...after].join('\n');
}

/** Verschiebt eine Gruppe oder einen Stromkreis im RCD um eine Position nach oben (-1) oder unten (+1). */
export function moveElement(src: string, plan: Plan, el: Group, dir: -1 | 1): EditResult {
  const parent = plan.groups.find((g): g is Rcd => g.kind === 'rcd' && g.children.includes(el as Circuit));
  const siblings: Group[] = parent ? parent.children : plan.groups;
  const i = siblings.indexOf(el);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= siblings.length) return { source: src, line: el.line };
  const first = dir < 0 ? siblings[j] : el;
  const second = dir < 0 ? el : siblings[j];
  const ra = blockRange(first);
  const rb = blockRange(second);
  const source = swapRanges(src, ra, rb);
  // neue Startzeile des verschobenen Elements: nach oben → Platz des Vorgängers,
  // nach unten → hinter dem Nachfolger und dem Zwischenraum
  const sizeB = rb[1] - rb[0] + 1;
  const line = dir < 0 ? ra[0] : ra[0] + sizeB + (rb[0] - ra[1] - 1);
  return { source, line };
}

/**
 * Hängt einen Stromkreis an einen anderen RCD bzw. direkt an die Sammelschiene (`target` = undefined).
 * Liefert die neue Zeile des Stromkreises.
 */
export function moveCircuit(src: string, plan: Plan, c: Circuit, target: Rcd | undefined): EditResult {
  const from = plan.groups.find((g): g is Rcd => g.kind === 'rcd' && g.children.includes(c));
  if (from === target) return { source: src, line: c.line };
  const content = circuitLine(c, target);
  // Zielposition im alten Text bestimmen, dann die alte Zeile entfernen
  let after: number;
  let indent = '';
  if (target) {
    after = blockRange(target)[1];
    indent = childIndent(src, target);
  } else {
    // direkt hinter den bisherigen RCD-Block
    after = blockRange(from!)[1];
  }
  const lines = split(src);
  lines.splice(after, 0, indent + content);
  const removeAt = c.line - 1 + (c.line > after ? 1 : 0);
  lines.splice(removeAt, 1);
  const line = after + 1 - (c.line <= after ? 1 : 0);
  return { source: lines.join('\n'), line };
}
