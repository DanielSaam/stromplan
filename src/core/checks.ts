// Automatische Prüfungen. Sie ersetzen nicht die Prüfung durch eine Elektrofachkraft,
// fangen aber typische Planungs- und Tippfehler ab.

import { allCircuits, formatNumber, FUSE_SIZE_MAX, mainFuseText, PHASES } from './model';
import type { Circuit, Diagnostic, Phase, Plan, Verlegeart } from './model';
import { feedConductors, netLabel, netOf } from './net';
import { protectionLabel } from './lists';

/**
 * Faktor für den großen Prüfstrom I2 = k · In von gG-Sicherungen nach DIN EN 60269-1
 * (unter 4 A: 2,1; 4 A bis unter 16 A: 1,9; ab 16 A: 1,6).
 */
export function fuseTestFactor(ratedCurrent: number): number {
  return ratedCurrent < 4 ? 2.1 : ratedCurrent < 16 ? 1.9 : 1.6;
}

/** Höchstzulässige Berührungsspannung für die Bedingung RA · IΔn ≤ 50 V im TT-Netz */
export const MAX_TOUCH_VOLTAGE = 50;
/** Mindestquerschnitt eines PEN-Leiters aus Kupfer in mm² (DIN VDE 0100-540) */
export const MIN_PEN_CU = 10;

/**
 * Strombelastbarkeit Iz in A, Kupfer, PVC-Isolierung, 30 °C Umgebung, ohne Häufung.
 * Richtwerte nach IEC 60364-5-52 (entspricht DIN VDE 0298-4 bei 30 °C).
 * Index: Querschnitt → [2 belastete Adern, 3 belastete Adern]
 */
const SECTIONS = [1.5, 2.5, 4, 6, 10, 16, 25, 35];
const IZ: Record<Verlegeart, [number[], number[]]> = {
  A1: [[14.5, 19.5, 26, 34, 46, 61, 80, 99], [13.5, 18, 24, 31, 42, 56, 73, 89]],
  A2: [[14, 18.5, 25, 32, 43, 57, 75, 92], [13, 17.5, 23, 29, 39, 52, 68, 83]],
  B1: [[17.5, 24, 32, 41, 57, 76, 101, 125], [15.5, 21, 28, 36, 50, 68, 89, 110]],
  B2: [[16.5, 23, 30, 38, 52, 69, 90, 111], [15, 20, 27, 34, 46, 62, 80, 99]],
  C: [[19.5, 27, 36, 46, 63, 85, 112, 138], [17.5, 24, 32, 41, 57, 76, 96, 119]],
  E: [[22, 30, 40, 51, 70, 94, 119, 148], [18.5, 25, 34, 43, 60, 80, 101, 126]],
};

export function ampacity(crossSection: number, verlegeart: Verlegeart, loadedConductors: 2 | 3): number | undefined {
  const i = SECTIONS.indexOf(crossSection);
  if (i < 0) return undefined;
  return IZ[verlegeart][loadedConductors === 2 ? 0 : 1][i];
}

/** Leitfähigkeit Kupfer in m/(Ω·mm²) */
const KAPPA = 56;
/** Grenzwert Spannungsfall nach DIN 18015-1 (Zähler bis Verbraucher) in % */
export const MAX_VOLTAGE_DROP = 3;
/** Zulässige Schieflast nach VDE-AR-N 4100 in VA */
export const MAX_UNBALANCE = 4600;

/** Betriebsstrom: aus der Leistung, sonst der Nennstrom des Schutzorgans (ungünstigster Fall). */
export function operatingCurrent(c: Circuit): number {
  if (c.power !== undefined) return c.threePhase ? c.power / (Math.sqrt(3) * 400) : c.power / 230;
  return c.ratedCurrent;
}

/** Spannungsfall des Endstromkreises in %, oder undefined wenn Länge/Leitung fehlen. */
export function voltageDrop(c: Circuit): number | undefined {
  if (c.length === undefined || !c.cable) return undefined;
  const i = operatingCurrent(c);
  const a = c.cable.crossSection;
  if (c.threePhase) return ((Math.sqrt(3) * c.length * i) / (KAPPA * a) / 400) * 100;
  return ((2 * c.length * i) / (KAPPA * a) / 230) * 100;
}

const WALLBOX = /wallbox|ladestation|ladepunkt|e-auto|ladesäule/i;

export function isWallbox(c: Circuit): boolean {
  return c.flags.has('wallbox') || (c.name !== undefined && WALLBOX.test(c.name));
}

export interface PhaseLoad {
  phase: Phase;
  circuits: number;
  /** Summe der angegebenen Leistungen in W (Drehstrom anteilig 1/3) */
  power: number;
}

export function phaseLoads(plan: Plan): PhaseLoad[] {
  const loads = PHASES.map((phase) => ({ phase, circuits: 0, power: 0 }));
  for (const { circuit } of allCircuits(plan)) {
    for (const p of circuit.phases) {
      const l = loads[PHASES.indexOf(p)];
      l.circuits++;
      if (circuit.power) l.power += circuit.power / circuit.phases.length;
      // Abgang zu einem anderen Verteiler ohne eigene Angabe: dessen Leistung je Phase
      else if (circuit.supplyLoads) {
        const s = circuit.supplyLoads;
        l.power += circuit.phases.length === 3 ? s[PHASES.indexOf(p)] : (s[0] + s[1] + s[2]) / circuit.phases.length;
      }
    }
  }
  return loads;
}

function a(n: number) {
  return `${formatNumber(n)} A`;
}

/** Prüft einen Verteiler. `plans` sind alle Verteiler des Projekts (für Prüfungen über Verteiler hinweg). */
export function check(plan: Plan, plans: Plan[] = [plan]): Diagnostic[] {
  const d: Diagnostic[] = [];
  const circuits = allCircuits(plan);
  const upstream = Math.min(
    plan.feed?.fuse ?? Infinity,
    plan.mainSwitch?.ratedCurrent ?? Infinity,
    plan.mainSwitch?.neozed?.fuse ?? Infinity,
    plan.mainFuse?.ratedCurrent ?? Infinity,
  );
  const net = netOf(plan);

  // --- Einspeisung -----------------------------------------------------------
  if (!plan.feed) {
    d.push({
      severity: 'hinweis',
      message:
        plan.index > 0
          ? `Keine Zuleitung angegeben. Wird der Verteiler aus einem anderen versorgt: dort beim Abgang nach "${plan.title ?? '…'}" ergänzen`
          : 'Keine Zuleitung angegeben',
    });
  } else if (!plan.feed.derived) {
    const f = plan.feed;
    if (f.cable && f.fuse) {
      const iz = ampacity(f.cable.crossSection, plan.verlegeart, net.phases === 3 ? 3 : 2);
      if (iz !== undefined && f.fuse > iz) {
        d.push({
          severity: 'fehler',
          line: f.line,
          message: `Zuleitung ${formatNumber(f.cable.crossSection)} mm² (Verlegeart ${plan.verlegeart}) ist mit ${a(f.fuse)} zu hoch abgesichert (Iz = ${a(iz)})`,
        });
      }
    }
  }
  // Adern der Zuleitung (auch wenn sie aus dem versorgenden Abgang übernommen ist)
  if (plan.feed?.cable) {
    const f = plan.feed;
    const need = feedConductors(net);
    const where = f.derived ? `Leitung zu diesem Verteiler (${f.source ?? 'Abgang'})` : 'Zuleitung';
    if (f.cable!.cores < need.length) {
      d.push({
        severity: 'fehler',
        line: f.line,
        message: `${where} hat ${f.cable!.cores} Adern, ${net.form} ${netLabel(net)} braucht ${need.length} (${need.join(', ')})`,
      });
    } else if (net.form === 'TT' && f.cable!.cores > need.length && !f.derived) {
      d.push({ severity: 'hinweis', line: f.line, message: `Im TT-Netz kommt der PE vom Anlagenerder; die Zuleitung braucht nur ${need.length} Adern (${need.join(', ')})` });
    }
    if (net.form === 'TN-C' && f.cable!.crossSection < MIN_PEN_CU) {
      d.push({ severity: 'fehler', line: f.line, message: `PEN-Leiter muss mindestens ${MIN_PEN_CU} mm² Cu haben; ${where} hat ${formatNumber(f.cable!.crossSection)} mm²` });
    }
  }

  // --- Netz ------------------------------------------------------------------
  if (net.source === 'angenommen' && !plan.supply) {
    d.push({ severity: 'hinweis', message: `Netzform nicht angegeben, angenommen wird ${net.form} ${netLabel(net)} (z.B. netz TT 1p ergänzen)` });
  }
  if (net.form === 'IT' && !plan.supply) {
    d.push({ severity: 'hinweis', line: net.line, message: 'IT-Netz: Isolationsüberwachung und Abschaltbedingungen beim zweiten Fehler werden hier nicht geprüft' });
  }
  if (net.form === 'TN-C') {
    for (const g of plan.groups) {
      if (g.kind === 'rcd' || g.kind === 'rcbo') {
        d.push({ severity: 'fehler', line: g.line, message: `${g.bmk}: RCD funktioniert im TN-C-Netz nicht (PEN). Davor PEN in N und PE aufteilen, dann gilt TN-C-S` });
      }
    }
  }
  if (net.form === 'TT') {
    const ra = net.earthResistance;
    if (ra === undefined && !plan.supply) {
      d.push({ severity: 'hinweis', line: net.line, message: 'TT-Netz: Erdungswiderstand RA angeben (z.B. erder 30Ω), dann wird RA · IΔn ≤ 50 V geprüft' });
    }
    if (ra !== undefined) {
      const rcdsHere: { bmk: string; line: number; residual: number }[] = [];
      for (const g of plan.groups) {
        if (g.kind === 'rcd') rcdsHere.push({ bmk: g.bmk, line: g.line, residual: g.residualCurrent });
        else if (g.kind === 'rcbo' && g.residualCurrent !== undefined) rcdsHere.push({ bmk: g.bmk, line: g.line, residual: g.residualCurrent });
      }
      for (const g of rcdsHere) {
        const idn = g.residual / 1000;
        if (ra * idn > MAX_TOUCH_VOLTAGE) {
          d.push({
            severity: 'fehler',
            line: g.line,
            message: `${g.bmk}: RA · IΔn = ${formatNumber(ra)} Ω · ${formatNumber(idn * 1000)} mA = ${formatNumber(ra * idn)} V, über ${MAX_TOUCH_VOLTAGE} V (DIN VDE 0100-410). RA höchstens ${formatNumber(Math.floor(MAX_TOUCH_VOLTAGE / idn))} Ω`,
          });
        }
      }
    }
  }
  if (net.phases === 1 && plan.mainSwitch && plan.mainSwitch.poles > 2) {
    d.push({ severity: 'hinweis', line: plan.mainSwitch.line, message: `Einphasige Einspeisung: ein 2-poliger Hauptschalter (L, N) genügt` });
  }
  if (net.phases === 1) {
    for (const g of plan.groups) {
      if (g.kind === 'rcd' && g.poles === 4) d.push({ severity: 'hinweis', line: g.line, message: `${g.bmk}: Einphasige Einspeisung: ein 2-poliger RCD genügt` });
    }
  }
  // Hauptschalter: geschützt durch die kleinere von Vorsicherung und Hauptsicherung (in Reihe)
  const switchProtection = Math.min(plan.feed?.fuse ?? Infinity, plan.mainFuse?.ratedCurrent ?? Infinity, plan.mainSwitch?.neozed?.fuse ?? Infinity);
  if (plan.mainSwitch && switchProtection !== Infinity && plan.mainSwitch.ratedCurrent < switchProtection) {
    const by =
      plan.mainSwitch.neozed?.fuse === switchProtection
        ? 'der eigene Sicherungseinsatz'
        : plan.mainFuse && plan.mainFuse.ratedCurrent === switchProtection
          ? `die Hauptsicherung ${plan.mainFuse.bmk}`
          : 'die Vorsicherung';
    d.push({
      severity: 'warnung',
      line: plan.mainSwitch.line,
      message: `Hauptschalter (${a(plan.mainSwitch.ratedCurrent)}) ist kleiner als ${by} (${a(switchProtection)}) und damit nicht gegen Überlast geschützt`,
    });
  }
  const nz = plan.mainSwitch?.neozed;
  if (plan.mainSwitch && nz) {
    const ms = plan.mainSwitch;
    if (nz.fuse === undefined) {
      d.push({ severity: 'hinweis', line: ms.line, message: `${ms.bmk}: Sicherungseinsatz des Neozed-Lasttrennschalters angeben (z.B. gG 35A)` });
    } else {
      if (nz.fuse > ms.ratedCurrent) {
        d.push({ severity: 'fehler', line: ms.line, message: `${ms.bmk}: Sicherungseinsatz ${a(nz.fuse)} ist größer als der Bemessungsstrom des Lasttrennschalters (${a(ms.ratedCurrent)})` });
      }
      if (plan.feed?.fuse !== undefined && nz.fuse >= plan.feed.fuse) {
        d.push({ severity: 'hinweis', line: ms.line, message: `${ms.bmk}: Sicherungseinsatz ${a(nz.fuse)} nicht kleiner als die Vorsicherung (${a(plan.feed.fuse)}); Selektivität prüfen` });
      }
    }
  }
  // Sicherungseinsatz passt nicht in die Bauform (z.B. 35 A in D01)
  const sizeChecks: { size?: string; current?: number; line: number; what: string }[] = [
    ...(nz ? [{ size: nz.size, current: nz.fuse, line: plan.mainSwitch!.line, what: plan.mainSwitch!.bmk }] : []),
    ...(plan.mainFuse?.kind === 'sicherung' ? [{ size: plan.mainFuse.fuseSize, current: plan.mainFuse.ratedCurrent, line: plan.mainFuse.line, what: plan.mainFuse.bmk }] : []),
    ...(plan.feed && !plan.feed.derived ? [{ size: plan.feed.fuseSize, current: plan.feed.fuse, line: plan.feed.line, what: 'Vorsicherung' }] : []),
    ...allCircuits(plan)
      .filter(({ circuit: c }) => c.kind === 'sicherung')
      .map(({ circuit: c }) => ({ size: c.fuseSize, current: c.ratedCurrent, line: c.line, what: c.bmk })),
  ];
  for (const x of sizeChecks) {
    const max = x.size ? FUSE_SIZE_MAX[x.size] : undefined;
    if (max !== undefined && x.current !== undefined && x.current > max) {
      d.push({ severity: 'fehler', line: x.line, message: `${x.what}: ${a(x.current)} passt nicht in Bauform ${x.size} (höchstens ${a(max)})` });
    }
  }
  if (plan.mainFuse) {
    const mf = plan.mainFuse;
    const what = `${mf.bmk} ${mainFuseText(mf)}`;
    if (plan.feed?.fuse !== undefined && mf.ratedCurrent >= plan.feed.fuse) {
      d.push({
        severity: 'hinweis',
        line: mf.line,
        message: `${what}: nicht kleiner als die Vorsicherung (${a(plan.feed.fuse)}); bei einem Fehler löst womöglich die Vorsicherung mit aus (Selektivität prüfen)`,
      });
    }
    if (plan.feed?.cable) {
      const iz = ampacity(plan.feed.cable.crossSection, plan.verlegeart, net.phases === 3 ? 3 : 2);
      if (plan.feed.fuse === undefined && iz !== undefined && mf.ratedCurrent > iz) {
        d.push({ severity: 'hinweis', line: mf.line, message: `${what}: größer als die Belastbarkeit der Zuleitung (Iz = ${a(iz)}); die Zuleitung muss von der Vorsicherung geschützt sein` });
      }
    }
    if (net.phases === 3 && mf.poles < 3) {
      d.push({ severity: 'fehler', line: mf.line, message: `${what}: ${mf.poles}-polig, der Verteiler wird aber mit Drehstrom versorgt (3p)` });
    }
    if (net.phases === 1 && mf.poles > 2) {
      d.push({ severity: 'hinweis', line: mf.line, message: `${what}: Einphasige Einspeisung: 1-polig (bzw. 1+N) genügt` });
    }
    if (net.form === 'TN-C' && mf.poles === 4) {
      d.push({ severity: 'fehler', line: mf.line, message: `${what}: Im TN-C-Netz darf der PEN nicht geschaltet werden` });
    }
  }
  // ÜSS: in einem versorgten Verteiler genügt einer weiter vorne, solange die Leitung bis dort nicht länger als 10 m ist
  let upstreamSpd: { plan: Plan; length: number } | undefined;
  for (let p = plan, length = 0; p.supply; ) {
    length += p.supply.circuit.length ?? 0;
    p = plans[p.supply.plan] ?? p;
    if (p.groups.some((g) => g.kind === 'spd')) {
      upstreamSpd = { plan: p, length };
      break;
    }
  }
  if (!plan.groups.some((g) => g.kind === 'spd') && upstreamSpd) {
    if (upstreamSpd.length > 10) {
      d.push({
        severity: 'hinweis',
        message: `Kein Überspannungsschutz in diesem Verteiler; der ÜSS in „${upstreamSpd.plan.title}“ ist ${formatNumber(upstreamSpd.length)} m Leitung entfernt. Ab 10 m ist nach DIN VDE 0100-534 meist ein weiterer ÜSS Typ 2 nötig`,
      });
    }
  } else if (!plan.groups.some((g) => g.kind === 'spd')) {
    d.push({ severity: 'hinweis', message: 'Kein Überspannungsschutz (ÜSS) geplant. In Neuanlagen ist er nach DIN VDE 0100-443/-534 in der Regel gefordert' });
  }
  if (!circuits.length) d.push({ severity: 'hinweis', message: 'Noch keine Stromkreise angelegt' });

  // --- RCDs ------------------------------------------------------------------
  for (const g of plan.groups) {
    if (g.kind !== 'rcd' && g.kind !== 'rcbo') continue;
    const type = g.rcdType!;
    if (type === 'AC') {
      d.push({ severity: 'warnung', line: g.line, message: `${g.bmk}: RCD Typ AC ist in Deutschland nicht zulässig (DIN VDE 0100-530), mindestens Typ A verwenden` });
    }
    if (g.kind !== 'rcd') continue;
    if (!g.children.length) d.push({ severity: 'warnung', line: g.line, message: `${g.bmk}: RCD ohne Stromkreise` });
    if (upstream !== Infinity && upstream > g.ratedCurrent) {
      d.push({
        severity: 'hinweis',
        line: g.line,
        message: `${g.bmk}: Vorgeschaltete Absicherung (${a(upstream)}) größer als Bemessungsstrom des RCD (${a(g.ratedCurrent)}). Überlastschutz des RCD über Herstellerangaben bzw. Gleichzeitigkeit prüfen`,
      });
    }
    if (g.poles === 2) {
      const phases = new Set(g.children.flatMap((c) => (c.threePhase ? [] : c.phases)));
      if (g.phase) phases.add(g.phase);
      if (phases.size > 1) {
        d.push({ severity: 'fehler', line: g.line, message: `${g.bmk}: 2-poliger RCD führt nur einen Außenleiter, die Stromkreise liegen aber auf ${[...phases].sort().join(', ')}` });
      }
      if (net.phases === 1 && g.phase && g.phase !== 'L1') {
        d.push({ severity: 'fehler', line: g.line, message: `${g.bmk}: ${g.phase} gibt es bei einphasiger Einspeisung nicht, nur L1` });
      }
    }
  }

  // --- Stromkreise -----------------------------------------------------------
  for (const { circuit: c, rcd } of circuits) {
    const label = `${c.bmk}${c.name ? ` (${c.name})` : ''}`;
    const va = c.verlegeart ?? plan.verlegeart;

    if (net.phases === 3 && !c.threePhase && !c.phases.length) d.push({ severity: 'hinweis', line: c.line, message: `${label}: Phase nicht angegeben (L1, L2 oder L3)` });

    if (!c.cable) {
      d.push({ severity: 'hinweis', line: c.line, message: `${label}: Leitung nicht angegeben, Querschnitt kann nicht geprüft werden` });
    } else {
      const need = c.threePhase ? 4 : 3;
      if (net.form === 'TT') {
        // Im TT-Netz darf der PE auch vom Erder am Verbraucher kommen (z.B. Außenanlage mit eigenem Erder):
        // die Leitung braucht dann nur die aktiven Leiter.
        const active = c.threePhase ? 3 : 2;
        if (c.cable.cores < active) {
          d.push({
            severity: 'fehler',
            line: c.line,
            message: `${label}: ${c.cable.cores} Adern reichen nicht, ${c.threePhase ? 'Drehstrom braucht mindestens 3 (L1, L2, L3), mit N 4' : 'Wechselstrom braucht 2 (L, N)'}`,
          });
        } else if (c.cable.cores < need) {
          d.push({
            severity: 'hinweis',
            line: c.line,
            message: `${label}: Leitung ohne PE. Im TT-Netz zulässig, wenn die Körper am Verbraucher an einen Erder angeschlossen sind (RA · IΔn ≤ 50 V auch dort)`,
          });
        }
      } else if (c.cable.cores < need) {
        d.push({
          severity: 'fehler',
          line: c.line,
          message: `${label}: ${c.cable.cores} Adern reichen nicht, ${c.threePhase ? 'Drehstrom braucht mindestens 4 (L1, L2, L3, PE), mit N 5' : 'Wechselstrom braucht 3 (L, N, PE)'}`,
        });
      }
      const iz = ampacity(c.cable.crossSection, va, c.threePhase ? 3 : 2);
      if (iz === undefined) {
        d.push({ severity: 'hinweis', line: c.line, message: `${label}: Für ${formatNumber(c.cable.crossSection)} mm² ist keine Belastbarkeit hinterlegt` });
      } else if (c.ratedCurrent > iz) {
        d.push({
          severity: 'fehler',
          line: c.line,
          message: `${label}: ${protectionLabel(c)} an ${formatNumber(c.cable.crossSection)} mm² ist zu hoch, Iz = ${a(iz)} bei Verlegeart ${va} (ohne Häufung)`,
        });
      } else if (c.kind === 'sicherung') {
        // Großer Prüfstrom I2 von gG-Sicherungen (DIN EN 60269-1) gegen 1,45 · Iz (DIN VDE 0100-430)
        const k = fuseTestFactor(c.ratedCurrent);
        if (k * c.ratedCurrent > 1.45 * iz) {
          d.push({
            severity: 'hinweis',
            line: c.line,
            message: `${label}: Großer Prüfstrom der Sicherung I2 = ${formatNumber(k)} · In = ${a(k * c.ratedCurrent)} liegt über 1,45 · Iz = ${a(1.45 * iz)}. Bedingung I2 ≤ 1,45 · Iz (DIN VDE 0100-430) prüfen, ggf. kleinere Sicherung oder größerer Querschnitt`,
          });
        }
      }
    }

    if (c.power !== undefined && operatingCurrent(c) > c.ratedCurrent) {
      d.push({ severity: 'warnung', line: c.line, message: `${label}: Leistung ${formatNumber(c.power / 1000)} kW ergibt ${a(operatingCurrent(c))}, mehr als der Nennstrom ${a(c.ratedCurrent)}` });
    }

    const du = voltageDrop(c);
    if (du !== undefined && du > MAX_VOLTAGE_DROP) {
      d.push({
        severity: 'warnung',
        line: c.line,
        message: `${label}: Spannungsfall ${formatNumber(du)} % im Endstromkreis, über ${MAX_VOLTAGE_DROP} % (DIN 18015-1, gesamter Weg ab Zähler)`,
      });
    }

    // Fehlerstromschutz
    const residual = c.kind === 'rcbo' ? c.residualCurrent! : rcd?.residualCurrent;
    const rcdType = c.kind === 'rcbo' ? c.rcdType : rcd?.rcdType;
    const protectedBy30 = residual !== undefined && residual <= 30;
    if (net.form === 'TT' && residual === undefined) {
      // Im TT-Netz ist die Fehlerschleife über die Erder so hochohmig, dass ein LS allein nicht abschaltet
      d.push({
        severity: 'warnung',
        line: c.line,
        message: `${label}: Im TT-Netz schaltet ${c.kind === 'sicherung' ? 'eine Sicherung' : 'ein LS'} bei Körperschluss meist nicht rechtzeitig ab; Fehlerschutz mit RCD vorsehen${c.targetIndex !== undefined ? ' (für Zuleitungen z.B. selektiver RCD)' : ''}`,
      });
    } else if (!protectedBy30 && !c.flags.has('ohne-rcd') && c.targetIndex === undefined) {
      // Abgänge zu einem anderen Verteiler: dort sitzen die RCDs der Endstromkreise
      d.push({
        severity: 'warnung',
        line: c.line,
        message: `${label}: Kein RCD ≤ 30 mA vorgeschaltet. Für Steckdosen bis 32 A und Beleuchtung in Wohnungen gefordert (DIN VDE 0100-410). Falls bewusst so geplant: „ohne-rcd“ ergänzen`,
      });
    }

    if (net.phases === 1) {
      if (c.threePhase) d.push({ severity: 'fehler', line: c.line, message: `${label}: Drehstromkreis, aber der Verteiler wird nur einphasig versorgt (${netLabel(net)})` });
      else if (c.phases[0] && c.phases[0] !== 'L1') {
        d.push({ severity: 'fehler', line: c.line, message: `${label}: ${c.phases[0]} gibt es bei einphasiger Einspeisung nicht, nur L1` });
      }
    }

    if (rcd) {
      if (c.ratedCurrent > rcd.ratedCurrent) {
        d.push({ severity: 'warnung', line: c.line, message: `${label}: Nennstrom ${a(c.ratedCurrent)} größer als Bemessungsstrom des RCD ${rcd.bmk} (${a(rcd.ratedCurrent)})` });
      }
      if (c.threePhase && rcd.poles === 2) {
        d.push({ severity: 'fehler', line: c.line, message: `${label}: Drehstromkreis hinter 2-poligem RCD ${rcd.bmk}` });
      }
    }

    if (isWallbox(c) && rcdType !== 'B' && rcdType !== 'B+' && !c.flags.has('dc-erkennung')) {
      d.push({
        severity: 'warnung',
        line: c.line,
        message: `${label}: Ladepunkt braucht RCD Typ B oder Typ A mit 6 mA DC-Fehlerstromerkennung (DIN VDE 0100-722). Hat die Wallbox die DC-Erkennung eingebaut: „dc-erkennung“ ergänzen`,
      });
    }
  }

  // --- Phasenverteilung ------------------------------------------------------
  const loads = phaseLoads(plan);
  if (net.phases === 3 && loads.some((l) => l.power > 0)) {
    const max = Math.max(...loads.map((l) => l.power));
    const min = Math.min(...loads.map((l) => l.power));
    if (max - min > MAX_UNBALANCE) {
      d.push({
        severity: 'hinweis',
        message: `Schieflast: angegebene Leistungen je Phase unterscheiden sich um ${formatNumber((max - min) / 1000)} kW (Grenze für gleichzeitige Last nach VDE-AR-N 4100: 4,6 kVA)`,
      });
    }
  }

  return d;
}
