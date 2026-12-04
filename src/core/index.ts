// Öffentliche Schnittstelle des Kerns.
import { check } from './checks';
import type { Diagnostic, Plan } from './model';
import { parse } from './parser';
import { renderAllSheets, type SheetOptions } from './sheets';

export * from './model';
export { parse, planAtLine } from './parser';
export { check, ampacity, voltageDrop, phaseLoads, MAX_UNBALANCE, MAX_VOLTAGE_DROP } from './checks';
export { render, renderPlan, paginatePlan } from './render';
export type { PlanPart, PlanRefs } from './render';
export { renderSheets } from './sheets';
export { UNITS_PER_MM, PRINT_HEIGHT_MM } from './svg';
export { circuitList, billOfMaterials, spaceRequirement, devices, railLayout, TE_MM } from './lists';
export type { Device, Rail } from './lists';
export * from './serialize';
export * from './edit';
export { netOf, netLabel, netSummary, feedConductors, NETZFORM_INFO, DEFAULT_NET } from './net';

export interface CompileResult {
  /** Erster Verteiler */
  plan: Plan;
  /** Alle Verteiler des Projekts */
  plans: Plan[];
  diagnostics: Diagnostic[];
  /** Erstes Planblatt */
  svg: string;
  /** Alle Planblätter aller Verteiler (bei vielen Stromkreisen mehrere je Verteiler) */
  planSheets: string[];
  /** Alle Druckblätter: je Verteiler Plan, Stromkreisliste, Stückliste, Beschriftung; bei mehreren Verteilern Gesamt-Stückliste */
  sheets: string[];
  /** Blätter je Verteiler */
  byPlan: { plan: string[]; all: string[] }[];
  /** Verteilerübersicht (Blatt 2), nur bei mehreren Verteilern */
  overview?: string;
}

const ORDER = { fehler: 0, warnung: 1, hinweis: 2 } as const;

/** Text → Modell → Prüfungen → SVG-Blätter in einem Schritt. */
export function compile(source: string, opts: SheetOptions = {}): CompileResult {
  const { plan, plans, diagnostics } = parse(source);
  // Meldungen ohne Zeile (z.B. „Kein Überspannungsschutz“) bei mehreren Verteilern mit dessen Namen
  const checks = plans.flatMap((p) =>
    check(p, plans).map((d) => (d.line === undefined && plans.length > 1 ? { ...d, message: `${p.title ?? `Verteiler ${p.index + 1}`}: ${d.message}` } : d)),
  );
  const all = [...diagnostics, ...checks].sort(
    (a, b) => ORDER[a.severity] - ORDER[b.severity] || (a.line ?? Infinity) - (b.line ?? Infinity),
  );
  const { plan: planSheets, all: sheets, byPlan, overview } = renderAllSheets(plans, opts);
  return { plan, plans, diagnostics: all, svg: planSheets[0], planSheets, sheets, byPlan, overview };
}
