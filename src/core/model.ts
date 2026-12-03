// Datenmodell eines Verteilers (einpolige Darstellung).
// Das Modell ist die einzige Wahrheit: Zeichnung, Listen und Prüfungen werden daraus erzeugt.

export type Phase = 'L1' | 'L2' | 'L3';
export const PHASES: Phase[] = ['L1', 'L2', 'L3'];

/** Verlegearten nach DIN VDE 0298-4 / IEC 60364-5-52 (Auswahl). */
export type Verlegeart = 'A1' | 'A2' | 'B1' | 'B2' | 'C' | 'E';

/** Typen von Fehlerstrom-Schutzeinrichtungen. */
export type RcdType = 'AC' | 'A' | 'F' | 'B' | 'B+';

export interface Cable {
  /** z.B. "NYM-J" */
  type?: string;
  /** Anzahl der Adern, z.B. 3 bei 3x2,5 */
  cores: number;
  /** Querschnitt in mm² */
  crossSection: number;
}

export interface Feed {
  cable?: Cable;
  /** Herkunft, z.B. "Zählerschrank" */
  source?: string;
  /** Vorsicherung in A */
  fuse?: number;
  line: number;
}

export interface MainSwitch {
  bmk: string;
  /** true, wenn das BMK im Text steht (sonst automatisch vergeben) */
  bmkExplicit?: boolean;
  ratedCurrent: number;
  poles: number;
  line: number;
}

export interface Spd {
  kind: 'spd';
  bmk: string;
  bmkExplicit?: boolean;
  /** "1", "2", "1+2", "3" */
  spdType: string;
  line: number;
}

/** Leitungsschutzschalter (ls) oder FI/LS-Schalter (rcbo). */
export interface Circuit {
  kind: 'ls' | 'rcbo';
  bmk: string;
  bmkExplicit?: boolean;
  /** Auslösecharakteristik B, C, D, K, Z */
  characteristic: string;
  ratedCurrent: number;
  /** Bemessungsfehlerstrom in mA (nur rcbo) */
  residualCurrent?: number;
  /** nur rcbo */
  rcdType?: RcdType;
  /** Leitende Außenleiter. Leer = nicht angegeben. Drehstrom = [L1, L2, L3]. */
  phases: Phase[];
  threePhase: boolean;
  name?: string;
  cable?: Cable;
  /** Leitungslänge in m */
  length?: number;
  /** Leistung in W */
  power?: number;
  verlegeart?: Verlegeart;
  flags: Set<string>;
  line: number;
}

export interface Rcd {
  kind: 'rcd';
  bmk: string;
  bmkExplicit?: boolean;
  ratedCurrent: number;
  residualCurrent: number;
  rcdType: RcdType;
  poles: 2 | 4;
  /** Außenleiter bei 2-poligem RCD */
  phase?: Phase;
  children: Circuit[];
  line: number;
}

export type Group = Rcd | Circuit | Spd;

/**
 * Höchstzahl an Abgängen (Spalten) je Planblatt, wenn im Plan nichts angegeben ist.
 * Bei 14 Spalten reicht das Blatt in Mindestgröße (A4 quer) ohne Verkleinerung, die Schrift
 * bleibt im Ausdruck so groß wie auf den Listenblättern. ÜSS zählt mit, weil er eine Spalte belegt.
 */
export const DEFAULT_COLUMNS_PER_SHEET = 14;

export interface Plan {
  title?: string;
  project?: string;
  author?: string;
  /** Firma des Bearbeiters (`firma "…"`) */
  company?: string;
  /** Anlagenadresse bzw. Standort (`anlage "…"`) */
  site?: string;
  /** Auftraggeber bzw. Kunde (`auftraggeber "…"`) */
  client?: string;
  date?: string;
  verlegeart: Verlegeart;
  feed?: Feed;
  mainSwitch?: MainSwitch;
  groups: Group[];
  /** Höchstzahl an Abgängen je Planblatt (`kreise je blatt 12`); ohne Angabe gilt der Standardwert */
  columnsPerSheet?: number;
  /** Zeilen der Kopfangaben, damit Formulare sie ändern können */
  headerLines: Partial<Record<HeaderKey, number>>;
}

export type HeaderKey = 'projekt' | 'anlage' | 'auftraggeber' | 'verteiler' | 'bearbeiter' | 'firma' | 'datum' | 'verlegeart';

export type Severity = 'fehler' | 'warnung' | 'hinweis';

export interface Diagnostic {
  severity: Severity;
  message: string;
  /** Zeile in der Eingabe (1-basiert), falls zuordenbar */
  line?: number;
}

/** Alle Stromkreise (LS und RCBO) in Planreihenfolge, mit vorgeschaltetem RCD. */
export function allCircuits(plan: Plan): { circuit: Circuit; rcd?: Rcd }[] {
  const out: { circuit: Circuit; rcd?: Rcd }[] = [];
  for (const g of plan.groups) {
    if (g.kind === 'rcd') for (const c of g.children) out.push({ circuit: c, rcd: g });
    else if (g.kind === 'ls' || g.kind === 'rcbo') out.push({ circuit: g });
  }
  return out;
}

export function formatNumber(n: number): string {
  return String(Math.round(n * 100) / 100).replace('.', ',');
}

export function formatCable(c: Cable): string {
  return `${c.type ? c.type + ' ' : ''}${c.cores}x${formatNumber(c.crossSection)}`;
}

export function formatRcdType(t: RcdType): string {
  return `Typ ${t}`;
}
