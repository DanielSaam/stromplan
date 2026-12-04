// Netzsystem und Art der Einspeisung: Beschriftung, Leiter der Zuleitung, Standardwerte.

import { formatNumber } from './model';
import type { Net, Netzform, Plan } from './model';

/** Ohne Angabe: übliches Hausnetz in Deutschland, Drehstrom */
export const DEFAULT_NET: Net = { form: 'TN-C-S', phases: 3, source: 'angenommen' };

export function netOf(plan: Plan): Net {
  return plan.net ?? DEFAULT_NET;
}

export const NETZFORM_INFO: Record<Netzform, string> = {
  'TN-C-S': 'PEN bis zum Hausanschluss, danach N und PE getrennt',
  'TN-S': 'N und PE durchgehend getrennt',
  'TN-C': 'gemeinsamer PEN-Leiter',
  TT: 'PE über eigenen Anlagenerder',
  IT: 'isoliertes Netz',
};

/** Leiter, die die Zuleitung führen muss. Im TT-Netz kommt der PE vom Anlagenerder. */
export function feedConductors(net: Net): string[] {
  const l = net.phases === 3 ? ['L1', 'L2', 'L3'] : ['L'];
  switch (net.form) {
    case 'TN-C':
      return [...l, 'PEN'];
    case 'TT':
      return [...l, 'N'];
    case 'IT':
      return net.phases === 3 ? l : [...l, 'N'];
    default:
      return [...l, 'N', 'PE'];
  }
}

/** Kurzbezeichnung wie auf Plänen üblich, z.B. „3/N/PE ~ 400/230 V 50 Hz“ */
export function netLabel(net: Net): string {
  const n = net.phases === 3 ? '3' : '1';
  let conductors: string;
  if (net.form === 'TN-C') conductors = `${n}/PEN`;
  else if (net.form === 'IT') conductors = net.phases === 3 ? '3/PE' : '1/N/PE';
  else conductors = `${n}/N/PE`;
  const voltage = net.phases === 3 ? (net.form === 'IT' ? '400 V' : '400/230 V') : '230 V';
  return `${conductors} ~ ${voltage} 50 Hz`;
}

/** Vollständige Angabe mit Netzform, z.B. „TT · 1/N/PE ~ 230 V 50 Hz · RA = 30 Ω“ */
export function netSummary(net: Net): string {
  const ra = net.form === 'TT' && net.earthResistance !== undefined ? ` · RA = ${formatNumber(net.earthResistance)} Ω` : '';
  return `${net.form} · ${netLabel(net)}${ra}`;
}

/**
 * Netzform eines versorgten Verteilers aus dem versorgenden. Nach der Aufteilung des PEN
 * (TN-C-S) ist der Unterverteiler ein TN-S-Netz; ein einphasiger Abgang ergibt Wechselstrom.
 */
export function inheritNet(up: Net, feederThreePhase: boolean): Net {
  return {
    form: up.form === 'TN-C-S' ? 'TN-S' : up.form,
    phases: up.phases === 3 && feederThreePhase ? 3 : 1,
    earthResistance: up.earthResistance,
    source: 'übernommen',
  };
}

/**
 * Darf ein Verteiler mit Netzform `down` aus einem mit `up` versorgt werden?
 * - TN untereinander ist in Ordnung, nur ein schon aufgeteilter PEN darf nicht wieder
 *   zusammengeführt werden (TN-S/TN-C-S → TN-C).
 * - Wechsel zwischen TN, TT und IT ist ungewöhnlich (z.B. Nebengebäude mit eigenem Erder).
 */
export function netTransition(up: Netzform, down: Netzform): 'ok' | 'fehler' | 'warnung' {
  if (up === down) return 'ok';
  const tn = (f: Netzform) => f.startsWith('TN');
  if (tn(up) && tn(down)) return up !== 'TN-C' && down === 'TN-C' ? 'fehler' : 'ok';
  return 'warnung';
}
