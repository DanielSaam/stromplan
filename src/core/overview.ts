// Verteilerübersicht: schematischer Plan, wie die Verteiler zusammenhängen. Oben die Einspeisung
// (z.B. Zählerschrank), darunter die Verteiler als Kästen, verbunden über ihre Zuleitungen. An jeder
// Verbindung stehen Abgang, Schutzorgan, Leitung und Länge, in jedem Kasten Name, Örtlichkeit,
// Netz, Einspeisung (Hauptsicherung, Hauptschalter) und Umfang.

import { protectionLabel } from './lists';
import { allCircuits, formatCable, formatNumber, fuseText, locationOf, mainFuseText, mainSwitchText } from './model';
import type { Circuit, Plan } from './model';
import { netLabel, netOf } from './net';
import { Svg, textWidth } from './svg';

/** Blattnummern, damit Kästen und Verbindungen auf die Planblätter verweisen können */
export interface OverviewRefs {
  /** Blattbereich der Blätter eines Verteilers */
  sheets?: (plan: Plan) => { from: number; to: number } | undefined;
  /** Planblatt, auf dem ein Abgang steht */
  circuitSheet?: (plan: Plan, circuit: Circuit) => number | undefined;
}

interface Node {
  plan?: Plan;
  /** Einspeisung ohne eigenen Verteiler (z.B. „Zählerschrank“) */
  source?: string;
  /** Angaben zur Verbindung vom übergeordneten Knoten */
  edge: string[];
  children: Node[];
  depth: number;
  x: number;
}

const BOX_W = 240;
const SLOT_W = BOX_W + 60;
const SOURCE_H = 34;
const EDGE_H = 120;
const LINE = 14;
const PAD = 10;

const name = (p: Plan) => p.title ?? `Verteiler ${p.index + 1}`;

/** Text auf eine Breite kürzen */
function clip(text: string, maxW: number, size: number, bold = false): string {
  let t = text;
  while (t.length > 1 && textWidth(t, size, bold) > maxW) t = t.slice(0, -2) + '…';
  return t;
}

/** Zeilenumbruch nach Breite an Leerzeichen (lange Wörter werden gekürzt) */
function wrapWidth(text: string, maxW: number, size: number): string[] {
  const out: string[] = [];
  let cur = '';
  for (const word of text.split(' ')) {
    const next = cur ? `${cur} ${word}` : word;
    if (cur && textWidth(next, size) > maxW) {
      out.push(cur);
      cur = word;
    } else cur = next;
  }
  if (cur) out.push(cur);
  return out.map((l) => clip(l, maxW, size));
}

/** Zeilen im Kasten eines Verteilers (ohne den fett gesetzten Namen) */
function boxLines(p: Plan, refs: OverviewRefs): string[] {
  const net = netOf(p);
  const lines: string[] = [];
  const loc = locationOf(p);
  if (loc) lines.push(loc);
  lines.push(`${net.form} ${netLabel(net)}`);
  // Geräte der Einspeisung in Textreihenfolge
  const incoming: { line: number; text: string }[] = [];
  if (p.mainFuse) incoming.push({ line: p.mainFuse.line, text: `${p.mainFuse.bmk} ${mainFuseText(p.mainFuse)}` });
  if (p.mainSwitch) incoming.push({ line: p.mainSwitch.line, text: `${p.mainSwitch.bmk} ${mainSwitchText(p.mainSwitch)}` });
  incoming.sort((a, b) => a.line - b.line).forEach((i) => lines.push(i.text));
  const n = allCircuits(p).length;
  const r = refs.sheets?.(p);
  const sheet = r ? (r.to > r.from ? `Blatt ${r.from}–${r.to}` : `Blatt ${r.from}`) : '';
  lines.push([`${n} Stromkreis${n === 1 ? '' : 'e'}`, sheet].filter(Boolean).join(' · '));
  return lines;
}

/** Angaben an der Verbindung zu einem versorgten Verteiler: Abgang, Leitung, Länge */
function feederLines(from: Plan, c: Circuit, refs: OverviewRefs): string[] {
  const kind = c.kind === 'rcbo' ? 'FI/LS ' : c.kind === 'sicherung' ? 'Sicherung ' : 'LS ';
  const poles = c.threePhase ? ' 3p' : c.phases[0] ? ` ${c.phases[0]}` : '';
  const sheet = refs.circuitSheet?.(from, c);
  return [
    `${name(from)} ${c.bmk}${sheet !== undefined ? ` (Blatt ${sheet})` : ''}`,
    `${kind}${protectionLabel(c)}${poles}`,
    [c.cable ? formatCable(c.cable) : 'Leitung?', c.length !== undefined ? `${formatNumber(c.length)} m` : ''].filter(Boolean).join(' · '),
  ];
}

/** Angaben an der Zuleitung eines Verteilers ohne versorgenden Verteiler */
function feedLines(p: Plan): string[] {
  const f = p.feed;
  if (!f) return ['Zuleitung nicht angegeben'];
  return [f.cable ? formatCable(f.cable) : 'Leitung?', f.fuse !== undefined ? `Vorsicherung ${fuseText(f)}` : ''].filter(Boolean);
}

/** Baum der Verteiler: Einspeisungen oben, darunter jeweils die versorgten Verteiler. */
function buildTree(plans: Plan[], refs: OverviewRefs): Node[] {
  const seen = new Set<number>();
  const node = (p: Plan, edge: string[], depth: number): Node => {
    seen.add(p.index);
    const children = allCircuits(p)
      .filter(({ circuit: c }) => c.targetIndex !== undefined && !seen.has(c.targetIndex) && plans[c.targetIndex].supply?.plan === p.index)
      .map(({ circuit: c }) => node(plans[c.targetIndex!], feederLines(p, c, refs), depth + 1));
    return { plan: p, edge, children, depth, x: 0 };
  };
  // Verteiler ohne versorgenden Verteiler hängen an ihrer Einspeisung; gleiche Herkunft = ein Knoten
  const sources = new Map<string, Node>();
  for (const p of plans) {
    if (p.supply || seen.has(p.index)) continue;
    const label = p.feed?.source ?? 'Einspeisung';
    let s = sources.get(label);
    if (!s) sources.set(label, (s = { source: label, edge: [], children: [], depth: 0, x: 0 }));
    s.children.push(node(p, feedLines(p), 1));
  }
  // Was über eine fehlerhafte Verknüpfung nicht erreicht wurde, trotzdem zeigen
  const rest = plans.filter((p) => !seen.has(p.index));
  if (rest.length) {
    const s: Node = { source: 'Einspeisung unklar', edge: [], children: [], depth: 0, x: 0 };
    for (const p of rest) if (!seen.has(p.index)) s.children.push(node(p, feedLines(p), 1));
    sources.set(s.source!, s);
  }
  return [...sources.values()];
}

/** x-Positionen: Blätter fortlaufend, Eltern mittig über ihren Kindern. Liefert die Anzahl Spalten. */
function place(nodes: Node[], start = 0): number {
  let slot = start;
  for (const n of nodes) {
    if (n.children.length) {
      slot = place(n.children, slot);
      n.x = (n.children[0].x + n.children[n.children.length - 1].x) / 2;
    } else n.x = slot++ * SLOT_W + SLOT_W / 2;
  }
  return slot;
}

function walk(nodes: Node[], f: (n: Node, parent?: Node) => void, parent?: Node) {
  for (const n of nodes) {
    f(n, parent);
    walk(n.children, f, n);
  }
}

/**
 * Zeichnet die Verteilerübersicht in den Bereich (left, top, width, height); bei vielen Verteilern
 * wird verkleinert. Kästen tragen `data-v` (Index des Verteilers), damit die Oberfläche dorthin springen kann.
 */
export function renderOverview(plans: Plan[], area: { left: number; top: number; width: number; height: number }, refs: OverviewRefs = {}): string[] {
  const roots = buildTree(plans, refs);
  const cols = place(roots);
  const lines = new Map<Plan, string[]>();
  for (const p of plans) lines.set(p, boxLines(p, refs).flatMap((l) => wrapWidth(l, BOX_W - 2 * PAD, 10)));
  const boxH = 2 * PAD + 18 + Math.max(...[...lines.values()].map((l) => l.length)) * LINE;
  let maxDepth = 0;
  walk(roots, (n) => (maxDepth = Math.max(maxDepth, n.depth)));
  const yOf = (depth: number) => (depth === 0 ? 0 : SOURCE_H + EDGE_H + (depth - 1) * (boxH + EDGE_H));
  const w = cols * SLOT_W;
  const h = yOf(maxDepth) + boxH;

  const s = new Svg();
  walk(roots, (n, parent) => {
    const y = yOf(n.depth);
    if (parent) {
      // Verbindung: vom Elternknoten senkrecht nach unten, waagrecht zum Kind, senkrecht in den Kasten
      const py = parent.source ? yOf(0) + SOURCE_H : yOf(parent.depth) + boxH;
      const mid = py + 24;
      s.line(parent.x, py, parent.x, mid);
      if (parent.x !== n.x) s.line(parent.x, mid, n.x, mid);
      s.line(n.x, mid, n.x, y);
      s.raw(`<polygon points="${n.x - 4},${y - 8} ${n.x + 4},${y - 8} ${n.x},${y}" stroke="none"/>`);
      n.edge.forEach((t, i) => s.text(n.x + 6, mid + 18 + i * 13, clip(t, SLOT_W - BOX_W / 2 + 40, 9.5, i === 0 && !!parent.plan), { size: 9.5, bold: i === 0 && !!parent.plan }));
    }
    if (n.source) {
      // Einspeisung: gestrichelter Kasten
      const sw = Math.max(160, textWidth(n.source, 12, true) + 30);
      s.raw(`<rect x="${n.x - sw / 2}" y="${y}" width="${sw}" height="${SOURCE_H}" fill="white" stroke-dasharray="5 3" stroke-width="1.2"/>`);
      s.text(n.x, y + 22, n.source, { size: 12, bold: true, anchor: 'middle' });
      return;
    }
    const p = n.plan!;
    const left = n.x - BOX_W / 2;
    s.raw(`<g data-v="${p.index}" class="ov-box">`);
    s.raw(`<rect x="${left}" y="${y}" width="${BOX_W}" height="${boxH}" fill="white" stroke-width="1.8"/>`);
    s.text(left + PAD, y + PAD + 13, clip(name(p), BOX_W - 2 * PAD, 13, true), { size: 13, bold: true });
    s.line(left, y + PAD + 20, left + BOX_W, y + PAD + 20, ' stroke-width="0.6"');
    lines.get(p)!.forEach((t, i) => s.text(left + PAD, y + PAD + 20 + 15 + i * LINE, clip(t, BOX_W - 2 * PAD, 10), { size: 10 }));
    s.raw('</g>');
  });

  // In den Bereich einpassen (höchstens 1:1), waagrecht mittig
  const scale = Math.min(1, area.width / w, area.height / h);
  const dx = area.left + (area.width - w * scale) / 2;
  return [`<g transform="translate(${Math.round(dx * 10) / 10} ${area.top}) scale(${Math.round(scale * 1000) / 1000})">`, ...s.parts, '</g>'];
}
