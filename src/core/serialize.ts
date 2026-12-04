// Modell → Textzeile. Gegenstück zum Parser; parse(serialize(x)) ergibt wieder x.
// Wird von der Formular-Ansicht benutzt, um genau eine Zeile neu zu schreiben.

import { formatNumber } from './model';
import type { Cable, Circuit, Feed, MainFuse, MainSwitch, Net, Rcd, Spd } from './model';

const n = formatNumber;

/** Bezeichnungen stehen in "…"; ein " im Text würde die Zeile zerbrechen. */
function quote(s: string): string {
  return `"${s.replace(/"/g, "'")}"`;
}

export function cableText(c: Cable): string {
  return `${c.type ? c.type + ' ' : ''}${c.cores}x${n(c.crossSection)}`;
}

function powerText(w: number): string {
  return w >= 1000 ? `${n(w / 1000)}kW` : `${n(w)}W`;
}

/** Stromkreis als Zeile. `rcd` ist der vorgeschaltete RCD (für die Phase eines 2-poligen RCD). */
export function circuitLine(c: Circuit, rcd?: Rcd): string {
  const p: string[] = c.kind === 'sicherung' ? [c.kind, c.characteristic, `${n(c.ratedCurrent)}A`, ...(c.fuseSize ? [c.fuseSize] : [])] : [c.kind, `${c.characteristic}${n(c.ratedCurrent)}`];
  if (c.kind === 'rcbo') p.push(`${n(c.residualCurrent ?? 30)}mA`, `typ ${c.rcdType ?? 'A'}`);
  if (c.threePhase) p.push('3p');
  else if (c.phases[0] && !(rcd?.poles === 2 && rcd.phase === c.phases[0])) p.push(c.phases[0]);
  if (c.name) p.push(quote(c.name));
  if (c.cable) p.push(cableText(c.cable));
  if (c.length !== undefined) p.push(`${n(c.length)}m`);
  if (c.power !== undefined) p.push(powerText(c.power));
  if (c.verlegeart) p.push(`verlegeart ${c.verlegeart}`);
  for (const f of ['ohne-rcd', 'wallbox', 'dc-erkennung']) if (c.flags.has(f)) p.push(f);
  if (c.target) p.push('nach', quote(c.target));
  if (c.bmkExplicit && c.bmk) p.push(c.bmk);
  return p.join(' ');
}

export function rcdLine(r: Rcd): string {
  const p = ['rcd', `${n(r.ratedCurrent)}A`, `${n(r.residualCurrent)}mA`, `typ ${r.rcdType}`, `${r.poles}p`];
  if (r.poles === 2 && r.phase) p.push(r.phase);
  if (r.bmkExplicit && r.bmk) p.push(r.bmk);
  return p.join(' ') + ':';
}

export function spdLine(s: Spd): string {
  return ['üss', `typ ${s.spdType}`, ...(s.bmkExplicit && s.bmk ? [s.bmk] : [])].join(' ');
}

/** `hauptsicherung gG 35A 3p D02` bzw. `hauptsicherung E40 3p` */
export function mainFuseLine(m: Omit<MainFuse, 'line'>): string {
  const p = ['hauptsicherung'];
  if (m.kind === 'sicherung') p.push(m.characteristic, `${n(m.ratedCurrent)}A`);
  else p.push(`${m.characteristic}${n(m.ratedCurrent)}`);
  if (m.polesExplicit !== false) p.push(`${m.poles}p`);
  if (m.kind === 'sicherung' && m.fuseSize) p.push(m.fuseSize);
  if (m.bmkExplicit && m.bmk) p.push(m.bmk);
  return p.join(' ');
}

export function mainSwitchLine(m: MainSwitch): string {
  const p = ['hauptschalter'];
  if (m.neozed) p.push('neozed');
  p.push(`${n(m.ratedCurrent)}A`, `${m.poles}p`);
  if (m.neozed?.size) p.push(m.neozed.size);
  if (m.neozed?.fuse !== undefined) p.push(m.neozed.fuseClass ?? 'gG', `${n(m.neozed.fuse)}A`);
  if (m.bmkExplicit && m.bmk) p.push(m.bmk);
  return p.join(' ');
}

/** `netz TT 1p erder 30Ω` */
export function netLine(net: Pick<Net, 'form' | 'phases' | 'earthResistance'>): string {
  const p = ['netz', net.form, `${net.phases}p`];
  if (net.form === 'TT' && net.earthResistance !== undefined) p.push('erder', `${n(net.earthResistance)}Ω`);
  return p.join(' ');
}

export function feedLine(f: Omit<Feed, 'line'>): string {
  const p = ['zuleitung'];
  if (f.cable) p.push(cableText(f.cable));
  if (f.source) p.push('von', quote(f.source));
  if (f.fuseClass && f.fuse !== undefined) p.push(f.fuseClass);
  if (f.fuse !== undefined) p.push(`${n(f.fuse)}A`);
  if (f.fuseSize && f.fuse !== undefined) p.push(f.fuseSize);
  return p.join(' ');
}

export function headerLine(key: string, value: string): string {
  if (key === 'datum' || key === 'verlegeart') return `${key} ${value}`;
  return `${key} ${quote(value)}`;
}
