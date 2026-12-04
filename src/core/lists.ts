// Listen, die aus dem Modell abgeleitet werden: Stromkreisliste und Stückliste.

import { voltageDrop } from './checks';
import { allCircuits, formatCable, formatNumber, formatRcdType, mainFuseText } from './model';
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
  if (c.kind === 'sicherung') return `${c.characteristic} ${formatNumber(c.ratedCurrent)}A`;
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
      protection: (c.kind === 'rcbo' ? 'FI/LS ' : c.kind === 'sicherung' ? 'Sicherung ' : 'LS ') + protectionLabel(c) + (c.fuseSize ? ` ${c.fuseSize}` : ''),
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

/** Ein Reiheneinbaugerät in Einbaureihenfolge (Hauptschalter, ÜSS, RCD mit seinen Kreisen, …). */
export interface Device {
  bmk: string;
  /** Text für die Stückliste, z.B. „LS B16 1-polig“ */
  description: string;
  /** Teilungseinheiten (Richtwert), daraus ergibt sich die Breite (1 TE = 17,5 mm) */
  te: number;
  /** Beschriftung auf dem Streifen: Stromkreisname oder Gerätebezeichnung */
  label: string;
  /** Kurzangabe neben dem BMK, z.B. „B16“ oder „30 mA“ */
  rating: string;
  /** BMK des RCD, zu dessen Gruppe das Gerät gehört (auch der RCD selbst) */
  group?: string;
}

/** Breite einer Teilungseinheit in mm (DIN 43880). */
export const TE_MM = 17.5;

/**
 * Sicherung als Gerät. Breite je Pol (Richtwert): D0/D-Sicherungssockel bzw. -Lasttrennschalter 27 mm = 1,5 TE,
 * NH000/NH00-Lasttrennschalter für Hutschiene etwa 2 TE; größere NH-Sicherungen sitzen nicht auf der Hutschiene.
 */
function fuseDevice(c: Circuit, group?: string): Device {
  const poles = c.threePhase ? 3 : 1;
  const size = c.fuseSize;
  const offRail = !!size && /^NH[0-3]$/.test(size);
  const perPole = offRail ? 0 : size === 'NH000' || size === 'NH00' ? 2 : 1.5;
  const label = `Sicherung ${protectionLabel(c)}`;
  return {
    bmk: c.bmk,
    description: `Sicherung ${c.characteristic} ${formatNumber(c.ratedCurrent)} A ${poles}-polig${size ? ` ${size}` : ''}${offRail ? ' (nicht auf Hutschiene)' : ''}`,
    te: poles * perPole,
    label: c.name || label,
    rating: protectionLabel(c),
    group,
  };
}

/** Alle Reiheneinbaugeräte in Planreihenfolge mit Richtwerten für die Breite in TE. */
export function devices(plan: Plan): Device[] {
  const out: Device[] = [];
  const ms = plan.mainSwitch;
  const mf = plan.mainFuse;
  const fuseFirst = !!mf && (!ms || mf.line < ms.line);
  const mainFuseDevice = (m: NonNullable<typeof mf>): Device => {
    const offRail = m.kind === 'sicherung' && !!m.fuseSize && /^NH[0-3]$/.test(m.fuseSize);
    const perPole = m.kind === 'ls' ? 1 : offRail ? 0 : m.fuseSize === 'NH000' || m.fuseSize === 'NH00' ? 2 : 1.5;
    return {
      bmk: m.bmk,
      description: `${mainFuseText(m).replace(/ (D0[123]|DIII|DII|NH\d+)$/, '')} ${m.poles}-polig${m.fuseSize && m.kind === 'sicherung' ? ' ' + m.fuseSize : ''}${offRail ? ' (nicht auf Hutschiene)' : ''}`,
      te: m.poles * perPole,
      label: 'Hauptsicherung',
      rating: m.kind === 'sicherung' ? `${m.characteristic} ${formatNumber(m.ratedCurrent)}A` : `${m.characteristic}${formatNumber(m.ratedCurrent)}`,
    };
  };
  if (mf && fuseFirst) out.push(mainFuseDevice(mf));
  if (ms) {
    out.push({
      bmk: ms.bmk,
      description: ms.neozed
        ? `Neozed-Lasttrennschalter${ms.neozed.size ? ' ' + ms.neozed.size : ''} ${formatNumber(ms.ratedCurrent)} A ${ms.poles}-polig`
        : `Hauptschalter ${formatNumber(ms.ratedCurrent)} A ${ms.poles}-polig`,
      // Neozed-Lasttrennschalter: 27 mm je Pol (Richtwert)
      te: ms.neozed ? ms.poles * 1.5 : ms.poles,
      label: 'Hauptschalter',
      rating: ms.neozed?.fuse !== undefined ? `${ms.neozed.fuseClass ?? 'gG'} ${formatNumber(ms.neozed.fuse)}A` : `${formatNumber(ms.ratedCurrent)} A`,
    });
  }
  if (mf && !fuseFirst) out.push(mainFuseDevice(mf));
  const circuit = (c: Circuit, group?: string): Device =>
    c.kind === 'sicherung'
      ? fuseDevice(c, group)
      : c.kind === 'rcbo'
      ? {
          bmk: c.bmk,
          description: `FI/LS ${protectionLabel(c)} ${formatRcdType(c.rcdType!)} ${c.threePhase ? '3+N' : '1+N'}-polig`,
          te: c.threePhase ? 4 : 2,
          label: c.name || `FI/LS ${protectionLabel(c)}`,
          rating: `${c.characteristic}${formatNumber(c.ratedCurrent)}`,
          group,
        }
      : {
          bmk: c.bmk,
          description: `LS ${protectionLabel(c)} ${c.threePhase ? 3 : 1}-polig`,
          te: c.threePhase ? 3 : 1,
          label: c.name || `LS ${protectionLabel(c)}`,
          rating: protectionLabel(c),
          group,
        };
  for (const g of plan.groups) {
    if (g.kind === 'spd') {
      out.push({ bmk: g.bmk, description: `Überspannungsschutz Typ ${g.spdType}`, te: 4, label: 'Überspannungsschutz', rating: `Typ ${g.spdType}` });
    } else if (g.kind === 'rcd') {
      const first = g.children[0]?.bmk;
      const lastBmk = g.children[g.children.length - 1]?.bmk;
      out.push({
        bmk: g.bmk,
        description: `RCD ${formatNumber(g.ratedCurrent)} A / ${formatNumber(g.residualCurrent)} mA ${formatRcdType(g.rcdType)} ${g.poles}-polig`,
        te: g.poles,
        label: first ? `RCD für ${first === lastBmk ? first : `${first} … ${lastBmk}`}` : 'RCD',
        rating: `${formatNumber(g.residualCurrent)} mA`,
        group: g.bmk,
      });
      for (const c of g.children) out.push(circuit(c, g.bmk));
    } else out.push(circuit(g));
  }
  return out;
}

/** Stückliste mit Richtwerten für die Breite in Teilungseinheiten (TE). */
export function billOfMaterials(plan: Plan): BomRow[] {
  const rows = new Map<string, BomRow>();
  for (const d of devices(plan)) {
    const r = rows.get(d.description);
    if (r) r.count++;
    else rows.set(d.description, { count: 1, description: d.description, te: d.te });
  }
  // Sicherungseinsätze des Neozed-Lasttrennschalters (je Pol einer, ohne eigene Breite)
  const nz = plan.mainSwitch?.neozed;
  if (nz?.fuse !== undefined) {
    const description = `Neozed-Sicherungseinsatz ${nz.fuseClass ?? 'gG'} ${formatNumber(nz.fuse)} A${nz.size ? ' ' + nz.size : ''}`;
    rows.set(description, { count: plan.mainSwitch!.poles, description, te: 0 });
  }
  return [...rows.values()];
}

/** Geräte einer Hutschiene (Reihe) im Verteiler. */
export interface Rail {
  devices: Device[];
  /** belegte TE */
  te: number;
}

/**
 * Verteilt die Geräte auf Hutschienen mit `tePerRail` TE (Annahme: 12 TE je Reihe).
 * Eine RCD-Gruppe (RCD mit seinen Kreisen) beginnt eine neue Reihe, wenn sie in der laufenden
 * keinen Platz mehr hat; nur eine Gruppe, die breiter als eine ganze Reihe ist, wird geteilt.
 */
export function railLayout(plan: Plan, tePerRail = 12): Rail[] {
  const list = devices(plan);
  const rails: Rail[] = [];
  let cur: Rail = { devices: [], te: 0 };
  const flush = () => {
    if (cur.devices.length) rails.push(cur);
    cur = { devices: [], te: 0 };
  };
  for (let i = 0; i < list.length; i++) {
    const d = list[i];
    // Breite des Blocks, der zusammenbleiben soll: ganze RCD-Gruppe ab ihrem RCD, sonst das Gerät
    let blockTe = d.te;
    if (d.group === d.bmk) for (let j = i + 1; j < list.length && list[j].group === d.bmk; j++) blockTe += list[j].te;
    if (cur.te + (blockTe <= tePerRail ? blockTe : d.te) > tePerRail) flush();
    cur.devices.push(d);
    cur.te += d.te;
  }
  flush();
  return rails;
}

/** Summe der Teilungseinheiten und Anzahl benötigter Reihen bei 12 TE je Reihe. */
export function spaceRequirement(plan: Plan, tePerRow = 12): { te: number; rows: number } {
  const te = billOfMaterials(plan).reduce((s, r) => s + r.count * r.te, 0);
  return { te, rows: Math.ceil(te / tePerRow) };
}
