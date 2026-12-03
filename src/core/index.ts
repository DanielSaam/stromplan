// Öffentliche Schnittstelle des Kerns.
import { check } from './checks';
import type { Diagnostic, Plan } from './model';
import { parse } from './parser';
import { renderAllSheets, type SheetOptions } from './sheets';

export * from './model';
export { parse } from './parser';
export { check, ampacity, voltageDrop, phaseLoads, MAX_UNBALANCE, MAX_VOLTAGE_DROP } from './checks';
export { render, renderPlan, paginatePlan } from './render';
export type { PlanPart } from './render';
export { renderSheets } from './sheets';
export { UNITS_PER_MM, PRINT_HEIGHT_MM } from './svg';
export { circuitList, billOfMaterials, spaceRequirement, devices, railLayout, TE_MM } from './lists';
export type { Device, Rail } from './lists';
export * from './serialize';
export * from './edit';

export interface CompileResult {
  plan: Plan;
  diagnostics: Diagnostic[];
  /** Erstes Planblatt */
  svg: string;
  /** Alle Planblätter (bei vielen Stromkreisen mehrere) */
  planSheets: string[];
  /** Alle Druckblätter: Plan, Stromkreisliste, Stückliste */
  sheets: string[];
}

const ORDER = { fehler: 0, warnung: 1, hinweis: 2 } as const;

/** Text → Modell → Prüfungen → SVG-Blätter in einem Schritt. */
export function compile(source: string, opts: SheetOptions = {}): CompileResult {
  const { plan, diagnostics } = parse(source);
  const all = [...diagnostics, ...check(plan)].sort(
    (a, b) => ORDER[a.severity] - ORDER[b.severity] || (a.line ?? Infinity) - (b.line ?? Infinity),
  );
  const { plan: planSheets, all: sheets } = renderAllSheets(plan, opts);
  return { plan, diagnostics: all, svg: planSheets[0], planSheets, sheets };
}
