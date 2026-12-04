// Änderungen am Text, wie sie die Formular-Ansicht auslöst.
// Jede Funktion bekommt den aktuellen Text und liefert den neuen Text zurück; der Text bleibt
// die einzige Wahrheit. Kommentare und Leerzeilen bleiben erhalten, soweit sie nicht im
// gelöschten Bereich liegen.

import { phaseLoads } from './checks';
import type { Circuit, Group, HeaderKey, Net, Phase, Plan, Rcd } from './model';
import { splitComment } from './parser';
import { allCircuits } from './model';
import { netOf } from './net';
import { circuitLine, headerLine, netLine } from './serialize';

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

/**
 * Hängt eine neue Gruppe (ÜSS, RCD mit Stromkreisen, RCBO, LS) am Ende an. Mit `after` (letzte Zeile
 * eines Verteilers) landet sie am Ende dieses Verteilers statt am Ende des Textes.
 */
export function appendGroup(src: string, groupLines: string[], after?: number): EditResult {
  const lines = split(src);
  const last = lastContentLine(lines);
  if (after !== undefined && after > 0 && after < last) {
    lines.splice(after, 0, '', ...groupLines);
    return { source: lines.join('\n'), line: after + 2 };
  }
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
  if (netOf(plan).phases === 1) return 'L1';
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
  // Projektangaben gehören zu den Kopfzeilen am Anfang, nicht hinter den Namen eines späteren Verteilers
  const known = Object.entries(plan.headerLines)
    .filter(([k, l]) => (k !== 'verteiler' || plan.index === 0) && (plan.secondLine === undefined || l < plan.secondLine))
    .map(([, l]) => l);
  let after = known.length ? Math.max(...known) : 0;
  // Vorgabe der Örtlichkeit bei mehreren Verteilern vor den ersten „verteiler“, sonst gälte sie nur für ihn
  if (key === 'örtlichkeit' && plan.secondLine !== undefined && plan.firstLine !== undefined && after >= plan.firstLine) after = plan.firstLine - 1;
  if (!known.length) {
    // nach einleitenden Kommentaren einfügen
    const lines = split(src);
    while (after < lines.length && lines[after].trim().startsWith('#')) after++;
  }
  return insertLines(src, after, [headerLine(key, value.trim())]);
}

/**
 * Setzt, ändert oder entfernt (leerer Wert) die eigene Örtlichkeit eines Verteilers.
 * Die neue Zeile steht direkt unter seiner Zeile `verteiler`.
 */
export function setOwnLocation(src: string, plan: Plan, value: string): EditResult {
  const v = value.trim();
  const own = plan.ownLocation?.line;
  if (own) return v ? replaceLine(src, own, headerLine('örtlichkeit', v)) : deleteLines(src, own, own);
  if (!v || plan.line === undefined) return { source: src };
  return insertLines(src, plan.line, [headerLine('örtlichkeit', v)]);
}

/** Zeile, nach der Einspeisungs-Elemente (Zuleitung, Hauptschalter, ÜSS) eingefügt werden. */
export function feedInsertPoint(plan: Plan): number {
  const own = plan.index === 0 ? Object.values(plan.headerLines) : [plan.line];
  const candidates = [plan.mainSwitch?.line, plan.mainFuse?.line, plan.feed?.derived ? undefined : plan.feed?.line, ...own].filter((x): x is number => !!x);
  const firstGroup = plan.groups[0]?.line;
  let after = candidates.length ? Math.max(...candidates) : 0;
  if (firstGroup !== undefined && after >= firstGroup) after = firstGroup - 1;
  return after;
}

/**
 * Setzt die Netzangabe des Verteilers (Zeile `netz …`) oder entfernt sie (`undefined`), dann gilt
 * wieder die übernommene bzw. angenommene Netzform. Neue Zeile steht vor der Zuleitung.
 */
export function setNet(src: string, plan: Plan, net: Pick<Net, 'form' | 'phases' | 'earthResistance'> | undefined): EditResult {
  const existing = plan.net?.source === 'angegeben' ? plan.net.line : undefined;
  if (existing) {
    if (!net) return deleteLines(src, existing, existing);
    return replaceLine(src, existing, netLine(net));
  }
  if (!net) return { source: src };
  const own = plan.index === 0 ? Object.values(plan.headerLines) : [plan.line];
  let after = Math.max(0, ...own.filter((x): x is number => !!x));
  const firstElement = [plan.feed?.derived ? undefined : plan.feed?.line, plan.mainSwitch?.line, plan.mainFuse?.line, plan.groups[0]?.line].filter((x): x is number => !!x);
  if (firstElement.length && after >= Math.min(...firstElement)) after = Math.min(...firstElement) - 1;
  return insertLines(src, after, [netLine(net)]);
}

/** Vertauscht zwei einzelne Zeilen (z.B. Hauptsicherung und Hauptschalter in der Einspeisung). */
export function swapLines(src: string, a: number, b: number): EditResult {
  const lines = split(src);
  [lines[a - 1], lines[b - 1]] = [lines[b - 1], lines[a - 1]];
  return { source: lines.join('\n'), line: b };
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

// --- Mehrere Verteiler ------------------------------------------------------------------

const sameName = (a: string | undefined, b: string | undefined) =>
  a !== undefined && b !== undefined && a.trim().toLowerCase().replace(/\s+/g, ' ') === b.trim().toLowerCase().replace(/\s+/g, ' ');

/** Freier Name für einen neuen Verteiler: „UV 2“, „UV 3“ … */
export function newDistributorName(plans: Plan[]): string {
  for (let i = plans.length + 1; ; i++) {
    const name = `UV ${i}`;
    if (!plans.some((p) => sameName(p.title, name))) return name;
  }
}

/**
 * Legt einen neuen Verteiler am Ende an (mit Hauptschalter und einem RCD mit einem Stromkreis).
 * Hat der erste Verteiler noch keinen Namen, bekommt er einen; sonst würde die neue Zeile
 * „verteiler“ nur ihn benennen. `line` ist die Zeile des neuen Verteilers.
 */
export function addDistributor(src: string, plans: Plan[], name: string, firstLines: string[]): EditResult {
  const block = [`verteiler "${name.replace(/"/g, "'")}"`, ...firstLines];
  // Bei einem Verteiler darf die Örtlichkeit unter „verteiler“ stehen; mit einem zweiten gälte sie dann nur
  // noch für den ersten. Deshalb vor die Zeile „verteiler“ ziehen, damit sie Vorgabe für alle bleibt.
  const loc = plans[0].headerLines['örtlichkeit'];
  const v = plans[0].line;
  if (plans.length === 1 && loc !== undefined && v !== undefined && loc > v) {
    const lines = split(src);
    const [moved] = lines.splice(loc - 1, 1);
    lines.splice(v - 1, 0, moved);
    src = lines.join('\n');
  }
  let r = appendGroup(src, block);
  if (plans[0].line === undefined) {
    const first = setHeader(r.source, plans[0], 'verteiler', plans.length === 1 && name !== 'HV' ? 'HV' : 'Verteiler 1');
    r = { source: first.source, line: r.line! + 1 };
  }
  return r;
}

/**
 * Entfernt einen Verteiler: seine Zeile „verteiler“, Zuleitung, Hauptschalter und alle Gruppen.
 * Projektangaben, die dazwischen stehen, bleiben. Abgänge, die ihn versorgt haben, verlieren das „nach“.
 */
export function deleteDistributor(src: string, plans: Plan[], plan: Plan): EditResult {
  let out = src;
  for (const p of plans) {
    if (p === plan) continue;
    for (const { circuit: c, rcd } of allCircuits(p)) {
      if (c.targetIndex === plan.index || (c.target !== undefined && sameName(c.target, plan.title))) {
        out = replaceLine(out, c.line, circuitLine({ ...c, target: undefined }, rcd)).source;
      }
    }
  }
  const remove = new Set<number>();
  if (plan.line !== undefined) remove.add(plan.line);
  if (plan.feed && !plan.feed.derived) remove.add(plan.feed.line);
  if (plan.mainSwitch) remove.add(plan.mainSwitch.line);
  if (plan.mainFuse) remove.add(plan.mainFuse.line);
  if (plan.ownLocation) remove.add(plan.ownLocation.line);
  if (plan.net?.source === 'angegeben' && plan.net.line) remove.add(plan.net.line);
  for (const g of plan.groups) {
    const [a, b] = blockRange(g);
    for (let l = a; l <= b; l++) remove.add(l);
  }
  const lines = split(out);
  const kept: string[] = [];
  lines.forEach((l, i) => {
    if (remove.has(i + 1)) return;
    // keine doppelten Leerzeilen zurücklassen
    if (!l.trim() && kept.length && !kept[kept.length - 1].trim()) return;
    kept.push(l);
  });
  while (kept.length > 1 && !kept[kept.length - 1].trim() && !kept[kept.length - 2].trim()) kept.pop();
  return { source: kept.join('\n') };
}

/** Benennt einen Verteiler um und ändert die Abgänge mit, die ihn versorgen. */
export function renameDistributor(src: string, plans: Plan[], plan: Plan, name: string): EditResult {
  const value = name.trim();
  // Bei mehreren Verteilern muss jeder seinen Namen behalten, sonst verschmilzt er mit dem vorigen
  if (!value && plans.length > 1) return { source: src };
  let out = src;
  for (const p of plans) {
    for (const { circuit: c, rcd } of allCircuits(p)) {
      if (c.targetIndex === plan.index) out = replaceLine(out, c.line, circuitLine({ ...c, target: value }, rcd)).source;
    }
  }
  return setHeader(out, plan, 'verteiler', value);
}
