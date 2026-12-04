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
  /** Betriebsklasse der Vorsicherung (gG, gL), falls angegeben */
  fuseClass?: string;
  /** Bauform der Vorsicherung (D02, NH00 …), falls angegeben */
  fuseSize?: string;
  line: number;
  /** Aus dem versorgenden Abgang eines anderen Verteilers übernommen (keine eigene Zeile; `line` ist die Zeile des Abgangs) */
  derived?: boolean;
}

/** Netzsysteme nach DIN VDE 0100-100 */
export type Netzform = 'TN-C-S' | 'TN-S' | 'TN-C' | 'TT' | 'IT';
export const NETZFORMEN: Netzform[] = ['TN-C-S', 'TN-S', 'TN-C', 'TT', 'IT'];

/** Netz am Verteiler (`netz TT 1p erder 30Ω`) */
export interface Net {
  form: Netzform;
  /** 3 = Drehstrom 400/230 V, 1 = Wechselstrom 230 V */
  phases: 1 | 3;
  /** Erdungswiderstand des Anlagenerders RA in Ω (für das TT-Netz) */
  earthResistance?: number;
  /** Zeile `netz …`, wenn im Verteiler angegeben */
  line?: number;
  /** angegeben = eigene Zeile, übernommen = vom versorgenden Verteiler, angenommen = Standard */
  source: 'angegeben' | 'übernommen' | 'angenommen';
}

export interface MainSwitch {
  bmk: string;
  /** true, wenn das BMK im Text steht (sonst automatisch vergeben) */
  bmkExplicit?: boolean;
  ratedCurrent: number;
  poles: number;
  /**
   * Neozed-Lasttrennschalter (Sicherungs-Lasttrennschalter D0): Bauform und eingesetzte Sicherung.
   * Fehlt `neozed`, ist es ein gewöhnlicher Lasttrennschalter.
   */
  neozed?: { size?: string; fuseClass?: string; fuse?: number };
  line: number;
}

/** Größter Sicherungseinsatz je Bauform (DIN VDE 0636-3): D01 16 A, D02 63 A, D03 100 A, DII 25 A, DIII 63 A */
export const FUSE_SIZE_MAX: Record<string, number> = { D01: 16, D02: 63, D03: 100, DII: 25, DIII: 63, NH000: 100, NH00: 160, NH0: 160, NH1: 250, NH2: 400, NH3: 630 };

/** Hauptschalter als Text, z.B. „Hauptschalter 63A 3p“ oder „Neozed-Lasttrennschalter D02 63A 3p, gG 35 A“ */
export function mainSwitchText(m: MainSwitch): string {
  if (!m.neozed) return `Hauptschalter ${formatNumber(m.ratedCurrent)}A ${m.poles}p`;
  const n = m.neozed;
  const fuse = n.fuse !== undefined ? `, ${n.fuseClass ?? 'gG'} ${formatNumber(n.fuse)} A` : '';
  return `Neozed-Lasttrennschalter${n.size ? ' ' + n.size : ''} ${formatNumber(m.ratedCurrent)}A ${m.poles}p${fuse}`;
}

/**
 * Überstromschutz in der Einspeisung des Verteilers (`hauptsicherung`): Schmelzsicherung (gG/gL)
 * oder LS bzw. selektiver Hauptleitungsschutzschalter (SLS, Charakteristik E). Kann zusätzlich zum
 * Hauptschalter oder statt ihm stehen; die Reihenfolge im Text ist die Reihenfolge in der Zuleitung.
 */
export interface MainFuse {
  kind: 'ls' | 'sicherung';
  bmk: string;
  bmkExplicit?: boolean;
  /** gG, gL oder B, C, D, E, K, Z */
  characteristic: string;
  ratedCurrent: number;
  poles: number;
  /** Polzahl steht im Text (sonst aus dem Netz: 1 bei Wechselstrom, 3 bei Drehstrom) */
  polesExplicit?: boolean;
  /** Bauform der Sicherung (D02, NH00 …) */
  fuseSize?: string;
  line: number;
}

/** Hauptsicherung als Text, z.B. „Sicherung gG 35 A“ oder „LS E40“ */
export function mainFuseText(m: MainFuse): string {
  return m.kind === 'sicherung'
    ? `Sicherung ${m.characteristic} ${formatNumber(m.ratedCurrent)} A${m.fuseSize ? ' ' + m.fuseSize : ''}`
    : `${m.characteristic === 'E' ? 'SLS' : 'LS'} ${m.characteristic}${formatNumber(m.ratedCurrent)}`;
}

export interface Spd {
  kind: 'spd';
  bmk: string;
  bmkExplicit?: boolean;
  /** "1", "2", "1+2", "3" */
  spdType: string;
  line: number;
}

/** Bauformen von Schmelzsicherungen: D0 (Neozed), D (Diazed), NH */
export const FUSE_SIZES = ['D01', 'D02', 'D03', 'DII', 'DIII', 'NH000', 'NH00', 'NH0', 'NH1', 'NH2', 'NH3'];

/** Vorsicherung als Text, z.B. „gG 35 A“ oder „35 A“ */
export function fuseText(f: Pick<Feed, 'fuse' | 'fuseClass' | 'fuseSize'>): string {
  return f.fuse === undefined ? '' : `${f.fuseClass ? f.fuseClass + ' ' : ''}${formatNumber(f.fuse)} A${f.fuseSize ? ' ' + f.fuseSize : ''}`;
}

/** Leitungsschutzschalter (ls), FI/LS-Schalter (rcbo) oder Schmelzsicherung (sicherung). */
export interface Circuit {
  kind: 'ls' | 'rcbo' | 'sicherung';
  bmk: string;
  bmkExplicit?: boolean;
  /** Auslösecharakteristik B, C, D, K, Z; bei Sicherungen die Betriebsklasse gG oder gL */
  characteristic: string;
  /** Bauform der Sicherung, z.B. D02 oder NH00 */
  fuseSize?: string;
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
  /** Versorgter Verteiler (`nach "UV Obergeschoss"`) */
  target?: string;
  /** Index des versorgten Verteilers im Projekt, wenn die Verknüpfung gültig ist */
  targetIndex?: number;
  /** Leistung des versorgten Verteilers je Phase (L1, L2, L3) in W, für die Phasenbelastung */
  supplyLoads?: [number, number, number];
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

/**
 * Ein Verteiler. Ein Projekt (eine .strom-Datei) hat einen oder mehrere; jede Zeile `verteiler "…"`
 * beginnt einen neuen. Die Projektangaben (Projekt, Anlage, Bearbeiter …) stehen in jedem Verteiler gleich.
 */
export interface Plan {
  /** Position im Projekt (0 = erster Verteiler) */
  index: number;
  /** Zeile `verteiler "…"`, falls vorhanden */
  line?: number;
  /** Zeile, ab der ein zweiter Verteiler beginnt (Projektangaben werden davor eingefügt) */
  secondLine?: number;
  /** Zeile `verteiler` des ersten Verteilers (Projektangaben, die für alle gelten, stehen davor) */
  firstLine?: number;
  /** Letzte Zeile mit Inhalt, die zu diesem Verteiler gehört (0 = keine) */
  lastLine: number;
  /** Versorgender Abgang in einem anderen Verteiler (`nach "…"` dort) */
  supply?: { plan: number; circuit: Circuit };
  title?: string;
  project?: string;
  author?: string;
  /** Firma des Bearbeiters (`firma "…"`) */
  company?: string;
  /** Anlagenadresse bzw. Standort (`anlage "…"`) */
  site?: string;
  /** Örtlichkeit als Vorgabe für alle Verteiler, z.B. „Keller, Technikraum“ (`örtlichkeit "…"` vor dem ersten `verteiler`) */
  location?: string;
  /** Eigene Örtlichkeit dieses Verteilers (`örtlichkeit "…"` unterhalb seiner Zeile `verteiler`); geht der Vorgabe vor */
  ownLocation?: { value: string; line: number };
  /** Auftraggeber bzw. Kunde (`auftraggeber "…"`) */
  client?: string;
  date?: string;
  verlegeart: Verlegeart;
  feed?: Feed;
  /** Netz (immer gesetzt nach parse(); ohne Angabe übernommen oder angenommen) */
  net?: Net;
  mainSwitch?: MainSwitch;
  /** Sicherung oder LS in der Einspeisung (vor oder statt dem Hauptschalter) */
  mainFuse?: MainFuse;
  groups: Group[];
  /** Höchstzahl an Abgängen je Planblatt (`kreise je blatt 12`); ohne Angabe gilt der Standardwert */
  columnsPerSheet?: number;
  /** Zeilen der Kopfangaben, damit Formulare sie ändern können */
  headerLines: Partial<Record<HeaderKey, number>>;
}

/** Örtlichkeit eines Verteilers: die eigene, sonst die Vorgabe des Projekts */
export function locationOf(plan: Plan): string | undefined {
  return plan.ownLocation?.value ?? plan.location;
}

export type HeaderKey = 'projekt' | 'anlage' | 'örtlichkeit' | 'auftraggeber' | 'verteiler' | 'bearbeiter' | 'firma' | 'datum' | 'verlegeart';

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
    else if (g.kind === 'ls' || g.kind === 'rcbo' || g.kind === 'sicherung') out.push({ circuit: g });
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
