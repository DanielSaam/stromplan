// Öffentliche Schnittstelle des Kerns.
import { check } from './checks';
import type { Diagnostic, Plan } from './model';
import { parse } from './parser';
import { render, type RenderOptions } from './render';

export * from './model';
export { parse } from './parser';
export { check, ampacity, voltageDrop, phaseLoads, MAX_UNBALANCE, MAX_VOLTAGE_DROP } from './checks';
export { render } from './render';
export { circuitList, billOfMaterials, spaceRequirement } from './lists';
export * from './serialize';
export * from './edit';

export interface CompileResult {
  plan: Plan;
  diagnostics: Diagnostic[];
  svg: string;
}

const ORDER = { fehler: 0, warnung: 1, hinweis: 2 } as const;

/** Text → Modell → Prüfungen → SVG in einem Schritt. */
export function compile(source: string, opts: RenderOptions = {}): CompileResult {
  const { plan, diagnostics } = parse(source);
  const all = [...diagnostics, ...check(plan)].sort(
    (a, b) => ORDER[a.severity] - ORDER[b.severity] || (a.line ?? Infinity) - (b.line ?? Infinity),
  );
  return { plan, diagnostics: all, svg: render(plan, opts) };
}
