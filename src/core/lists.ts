// Listen, die aus dem Modell abgeleitet werden: Stromkreisliste und Stückliste.

import { voltageDrop } from './checks';
import { allCircuits, formatCable, formatNumber, formatRcdType } from './model';
import type { Circuit, Plan } from './model';

export interface CircuitRow {
  bmk: string;
  name: string;
  protection: string;
  rcd: string;
  phase: string;
  cable: string;
  length: string;
  power: string;
  voltageDrop: string;
  line: number;
}

export function protectionLabel(c: Circuit): string {
  const base = `${c.characteristic}${formatNumber(c.ratedCurrent)}`;
  if (c.kind === 'rcbo') return `${base} ${formatNumber(c.residualCurrent!)}mA`;
  return base;
}

export function phaseLabel(c: Circuit): string {
  if (c.threePhase) return 'L1-L3';
  return c.phases[0] ?? '?';
}

export function circuitList(plan: Plan): CircuitRow[] {
  return allCircuits(plan).map(({ circuit: c, rcd }) => {
    const du = voltageDrop(c);
    return {
      bmk: c.bmk,
      name: c.name ?? '',
      protection: (c.kind === 'rcbo' ? 'FI/LS ' : 'LS ') + protectionLabel(c),
      rcd: c.kind === 'rcbo' ? `eigener (${formatRcdType(c.rcdType!)})` : rcd ? rcd.bmk : 'keiner',
      phase: phaseLabel(c),
      cable: c.cable ? formatCable(c.cable) : '',
      length: c.length !== undefined ? `${formatNumber(c.length)} m` : '',
      power: c.power !== undefined ? `${formatNumber(c.power / 1000)} kW` : '',
      voltageDrop: du !== undefined ? `${formatNumber(du)} %` : '',
      line: c.line,
    };
  });
}

export interface BomRow {
  count: number;
  description: string;
  /** Teilungseinheiten je Gerät (Richtwert) */
  te: number;
}

/** Stückliste mit Richtwerten für die Breite in Teilungseinheiten (TE). */
export function billOfMaterials(plan: Plan): BomRow[] {
  const rows = new Map<string, BomRow>();
  const add = (description: string, te: number) => {
    const r = rows.get(description);
    if (r) r.count++;
    else rows.set(description, { count: 1, description, te });
  };
  if (plan.mainSwitch) add(`Hauptschalter ${formatNumber(plan.mainSwitch.ratedCurrent)} A ${plan.mainSwitch.poles}-polig`, plan.mainSwitch.poles);
  for (const g of plan.groups) {
    if (g.kind === 'spd') add(`Überspannungsschutz Typ ${g.spdType}`, 4);
    else if (g.kind === 'rcd') {
      add(`RCD ${formatNumber(g.ratedCurrent)} A / ${formatNumber(g.residualCurrent)} mA ${formatRcdType(g.rcdType)} ${g.poles}-polig`, g.poles);
      for (const c of g.children) addCircuit(c);
    } else addCircuit(g);
  }
  function addCircuit(c: Circuit) {
    if (c.kind === 'rcbo') {
      add(`FI/LS ${protectionLabel(c)} ${formatRcdType(c.rcdType!)} ${c.threePhase ? '3+N' : '1+N'}-polig`, c.threePhase ? 4 : 2);
    } else add(`LS ${protectionLabel(c)} ${c.threePhase ? 3 : 1}-polig`, c.threePhase ? 3 : 1);
  }
  return [...rows.values()];
}

/** Summe der Teilungseinheiten und Anzahl benötigter Reihen bei 12 TE je Reihe. */
export function spaceRequirement(plan: Plan, tePerRow = 12): { te: number; rows: number } {
  const te = billOfMaterials(plan).reduce((s, r) => s + r.count * r.te, 0);
  return { te, rows: Math.ceil(te / tePerRow) };
}
