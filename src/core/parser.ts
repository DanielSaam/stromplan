// Parser für die Plan-Beschreibungssprache.
//
// Jede Zeile beschreibt ein Element. Eingerückte Zeilen unter einem `rcd` gehören zu diesem RCD.
// Die Reihenfolge der Angaben in einer Zeile ist frei; erkannt wird anhand der Form:
//   B16 → Charakteristik + Nennstrom, 40A → Nennstrom, 30mA → Fehlerstrom, L1 → Phase,
//   3p → Polzahl, NYM-J 3x2,5 → Leitung, 18m → Länge, 2kW → Leistung, -F3 → BMK, "…" → Bezeichnung

import { allCircuits, DEFAULT_COLUMNS_PER_SHEET, formatNumber, FUSE_SIZE_MAX, NETZFORMEN, PHASES } from './model';
import type { Cable, Circuit, Diagnostic, Group, Phase, Plan, Rcd, RcdType, Spd, Verlegeart, Net, Netzform } from './model';
import { DEFAULT_NET, inheritNet, netTransition } from './net';

export interface ParseResult {
  /** Erster Verteiler (bei Dateien mit nur einem Verteiler: der ganze Plan) */
  plan: Plan;
  /** Alle Verteiler des Projekts in Textreihenfolge, mindestens einer */
  plans: Plan[];
  diagnostics: Diagnostic[];
}

/** Angaben, die für das ganze Projekt gelten, egal wo sie im Text stehen. */
type ProjectFields = Pick<Plan, 'project' | 'author' | 'company' | 'site' | 'location' | 'client' | 'date' | 'verlegeart' | 'columnsPerSheet'>;

interface Token {
  text: string;
  quoted: boolean;
}

const VERLEGEARTEN: Verlegeart[] = ['A1', 'A2', 'B1', 'B2', 'C', 'E'];
const RCD_TYPES: Record<string, RcdType> = { ac: 'AC', a: 'A', f: 'F', b: 'B', 'b+': 'B+' };
const FLAGS = ['ohne-rcd', 'wallbox', 'dc-erkennung', 'neozed'];

const RE_NUM = '(\\d+(?:[.,]\\d+)?)';
const RE_CHAR = new RegExp(`^([BCDEKZ])${RE_NUM}A?$`, 'i');
const RE_FUSE_CLASS = new RegExp(`^(g[GL])(?:${RE_NUM}A?)?$`, 'i');
const RE_FUSE_SIZE = /^(D0[123]|DIII|DII|NH000|NH00|NH0|NH[123])$/i;
const RE_AMP = new RegExp(`^${RE_NUM}A$`, 'i');
const RE_MA = new RegExp(`^${RE_NUM}mA$`, 'i');
const RE_PHASE = /^L([123])$/i;
const RE_POLES = /^([1-4])p(?:\+N)?$/i;
const RE_CROSS = new RegExp(`^(\\d+)\\s*[xX×G]\\s*${RE_NUM}(?:mm²?|qmm)?$`);
const RE_LENGTH = new RegExp(`^${RE_NUM}m$`);
const RE_POWER = new RegExp(`^${RE_NUM}(k?)(W|VA)$`, 'i');
const RE_BMK = /^-[A-Z]+\d+(?:\.\d+)?$/;
const RE_TYP = /^typ\s*([a-z0-9+]+)$/i;
const RE_CABLE_TYPE = /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+$|^N[A-Z]+$/;

/** Trennt einen Kommentar (# …) ab; ein # innerhalb von Anführungszeichen zählt nicht. */
export function splitComment(raw: string): { code: string; comment: string } {
  let quote: string | null = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (ch === quote || (quote === '“' && ch === '”') || (quote === '“' && ch === '"')) quote = null;
    } else if (ch === '"') quote = '"';
    else if (ch === '„') quote = '“';
    else if (ch === '#' && (i === 0 || /\s/.test(raw[i - 1]))) return { code: raw.slice(0, i), comment: raw.slice(i) };
  }
  return { code: raw, comment: '' };
}

function num(s: string): number {
  return parseFloat(s.replace(',', '.'));
}

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  const re = /"([^"]*)"|„([^“”"]*)[“”"]|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    if (m[1] !== undefined) tokens.push({ text: m[1], quoted: true });
    else if (m[2] !== undefined) tokens.push({ text: m[2], quoted: true });
    else tokens.push({ text: m[3], quoted: false });
  }
  return tokens;
}

/** Zerlegt "typ A" in ein Token "typA", damit beide Schreibweisen funktionieren. */
function joinTyp(tokens: Token[]): Token[] {
  const out: Token[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (!t.quoted && /^typ$/i.test(t.text) && tokens[i + 1] && !tokens[i + 1].quoted) {
      out.push({ text: 'typ' + tokens[i + 1].text, quoted: false });
      i++;
    } else out.push(t);
  }
  return out;
}

/** Angaben einer Zeile, nach Art sortiert. */
interface Attrs {
  characteristic?: string;
  /** Bauform einer Sicherung (D02, NH00 …) */
  fuseSize?: string;
  current?: number;
  currents: number[];
  residual?: number;
  typ?: string;
  phases: Phase[];
  poles?: number;
  cable?: Cable;
  length?: number;
  power?: number;
  bmk?: string;
  strings: string[];
  verlegeart?: Verlegeart;
  source?: string;
  target?: string;
  flags: Set<string>;
}

function parseAttrs(tokens: Token[], line: number, diags: Diagnostic[]): Attrs {
  const a: Attrs = { currents: [], phases: [], strings: [], flags: new Set() };
  const toks = joinTyp(tokens);
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    const s = t.text;
    let m: RegExpMatchArray | null;
    if (t.quoted) {
      a.strings.push(s);
      continue;
    }
    const lower = s.toLowerCase();
    if (lower === 'von' && toks[i + 1]) {
      a.source = toks[++i].text;
    } else if (lower === 'nach' && toks[i + 1]) {
      a.target = toks[++i].text;
    } else if ((lower === 'verlegeart' || lower === 'va') && toks[i + 1]) {
      const v = toks[++i].text.toUpperCase() as Verlegeart;
      if (VERLEGEARTEN.includes(v)) a.verlegeart = v;
      else diags.push({ severity: 'fehler', line, message: `Unbekannte Verlegeart „${toks[i].text}“ (möglich: ${VERLEGEARTEN.join(', ')})` });
    } else if (FLAGS.includes(lower)) {
      a.flags.add(lower);
    } else if ((m = s.match(RE_MA))) {
      a.residual = num(m[1]);
    } else if ((m = s.match(RE_FUSE_CLASS))) {
      a.characteristic = 'g' + m[1][1].toUpperCase();
      if (m[2] !== undefined) a.current = num(m[2]);
      // „gG 35A“: der Strom direkt dahinter gehört zur Sicherung
      else if (toks[i + 1] && !toks[i + 1].quoted && (m = toks[i + 1].text.match(RE_AMP))) {
        a.current = num(m[1]);
        i++;
      }
    } else if ((m = s.match(RE_FUSE_SIZE))) {
      a.fuseSize = m[1].toUpperCase();
    } else if ((m = s.match(RE_CHAR))) {
      a.characteristic = m[1].toUpperCase();
      a.current = num(m[2]);
    } else if ((m = s.match(RE_AMP))) {
      a.currents.push(num(m[1]));
    } else if ((m = s.match(RE_PHASE))) {
      a.phases.push(('L' + m[1]) as Phase);
    } else if ((m = s.match(RE_POLES))) {
      a.poles = parseInt(m[1], 10) + (/\+N$/i.test(s) ? 1 : 0);
    } else if ((m = s.match(RE_TYP))) {
      a.typ = m[1].toLowerCase();
    } else if ((m = s.match(RE_CROSS))) {
      a.cable = { cores: parseInt(m[1], 10), crossSection: num(m[2]) };
    } else if (RE_CABLE_TYPE.test(s) && toks[i + 1] && RE_CROSS.test(toks[i + 1].text)) {
      const cm = toks[++i].text.match(RE_CROSS)!;
      a.cable = { type: s, cores: parseInt(cm[1], 10), crossSection: num(cm[2]) };
    } else if ((m = s.match(RE_LENGTH))) {
      a.length = num(m[1]);
    } else if ((m = s.match(RE_POWER))) {
      a.power = num(m[1]) * (m[2] ? 1000 : 1);
    } else if (RE_BMK.test(s)) {
      a.bmk = s;
    } else {
      diags.push({ severity: 'fehler', line, message: `Unbekannte Angabe „${s}“` });
    }
  }
  return a;
}

function rcdType(a: Attrs, line: number, diags: Diagnostic[]): RcdType {
  if (!a.typ) {
    diags.push({ severity: 'hinweis', line, message: 'RCD-Typ nicht angegeben, angenommen wird Typ A' });
    return 'A';
  }
  const t = RCD_TYPES[a.typ];
  if (!t) {
    diags.push({ severity: 'fehler', line, message: `Unbekannter RCD-Typ „${a.typ}“ (möglich: AC, A, F, B, B+)` });
    return 'A';
  }
  return t;
}

function warnUnused(a: Attrs, line: number, diags: Diagnostic[], allowed: (keyof Attrs)[], what: string) {
  const labels: Partial<Record<keyof Attrs, string>> = {
    characteristic: 'Charakteristik', fuseSize: 'Bauform', residual: 'Fehlerstrom', typ: 'Typ', cable: 'Leitung', length: 'Länge',
    power: 'Leistung', verlegeart: 'Verlegeart', source: 'Herkunft (von)', target: 'Versorgter Verteiler (nach)', poles: 'Polzahl',
  };
  for (const k of Object.keys(labels) as (keyof Attrs)[]) {
    if (!allowed.includes(k) && a[k] !== undefined) {
      diags.push({ severity: 'warnung', line, message: `${labels[k]} wird bei „${what}“ nicht ausgewertet` });
    }
  }
  if (!allowed.includes('phases') && a.phases.length) diags.push({ severity: 'warnung', line, message: `Phase wird bei „${what}“ nicht ausgewertet` });
  if (!allowed.includes('currents') && a.currents.length) diags.push({ severity: 'warnung', line, message: `Stromangabe wird bei „${what}“ nicht ausgewertet` });
  if (!allowed.includes('strings') && a.strings.length) diags.push({ severity: 'warnung', line, message: `Text „${a.strings[0]}“ wird bei „${what}“ nicht ausgewertet` });
  if (!allowed.includes('flags') && a.flags.size) diags.push({ severity: 'warnung', line, message: `„${[...a.flags][0]}“ wird bei „${what}“ nicht ausgewertet` });
}

function buildCircuit(kind: Circuit['kind'], a: Attrs, line: number, diags: Diagnostic[]): Circuit {
  warnUnused(a, line, diags, ['characteristic', 'fuseSize', 'currents', 'residual', 'typ', 'phases', 'poles', 'cable', 'length', 'power', 'bmk', 'strings', 'verlegeart', 'flags', 'target'], kind);
  if (a.flags.delete('neozed')) diags.push({ severity: 'warnung', line, message: '„neozed“ gilt nur für den Hauptschalter; für Stromkreise „sicherung gG 16A D02“ schreiben' });
  let characteristic = a.characteristic;
  let current = a.current;
  const fuse = kind === 'sicherung';
  if (fuse) {
    // Sicherung: Betriebsklasse gG (gL ist die alte Bezeichnung), Nennstrom als 35A oder gG35
    if (characteristic && !characteristic.startsWith('g')) {
      diags.push({ severity: 'fehler', line, message: `Sicherung mit Charakteristik ${characteristic}: möglich sind gG und gL (für LS-Schalter „ls“ schreiben)` });
      characteristic = 'gG';
    }
    if (current === undefined) current = a.currents[0];
    if (!characteristic) {
      characteristic = 'gG';
      diags.push({ severity: 'hinweis', line, message: 'Betriebsklasse nicht angegeben, angenommen wird gG (schreibe z.B. gG 35A)' });
    }
    if (current === undefined) {
      diags.push({ severity: 'fehler', line, message: 'Nennstrom fehlt (z.B. gG 35A)' });
      current = 0;
    }
  } else if (characteristic?.startsWith('g')) {
    diags.push({ severity: 'fehler', line, message: `${characteristic} ist eine Betriebsklasse für Schmelzsicherungen; schreibe „sicherung ${characteristic} …“` });
    characteristic = 'B';
  } else if (a.fuseSize) {
    diags.push({ severity: 'warnung', line, message: `Bauform ${a.fuseSize} gilt nur für Sicherungen und wird ignoriert` });
  }
  if (!characteristic) {
    if (a.currents.length) {
      current = a.currents[0];
      characteristic = 'B';
      diags.push({ severity: 'hinweis', line, message: 'Auslösecharakteristik nicht angegeben, angenommen wird B (schreibe z.B. B16)' });
    } else {
      diags.push({ severity: 'fehler', line, message: 'Nennstrom fehlt (z.B. B16)' });
      characteristic = 'B';
      current = 0;
    }
  }
  const threePhase = a.poles !== undefined ? a.poles >= 3 : false;
  let phases = a.phases;
  if (threePhase) {
    if (phases.length && phases.length !== 3) {
      diags.push({ severity: 'warnung', line, message: 'Drehstromkreis (3p) belegt immer L1, L2 und L3; Phasenangabe wird ignoriert' });
    }
    phases = ['L1', 'L2', 'L3'];
  } else if (phases.length > 1) {
    diags.push({ severity: 'fehler', line, message: `Mehrere Phasen (${phases.join(', ')}) angegeben, aber nicht 3p` });
    phases = [phases[0]];
  }
  if (a.strings.length > 1) diags.push({ severity: 'warnung', line, message: 'Mehrere Texte angegeben, nur der erste wird als Bezeichnung verwendet' });
  const c: Circuit = {
    kind,
    bmk: a.bmk ?? '',
    bmkExplicit: a.bmk !== undefined,
    characteristic,
    ratedCurrent: current!,
    phases,
    threePhase,
    name: a.strings[0],
    cable: a.cable,
    length: a.length,
    power: a.power,
    verlegeart: a.verlegeart,
    flags: a.flags,
    ...(a.target !== undefined ? { target: a.target } : {}),
    ...(fuse && a.fuseSize ? { fuseSize: a.fuseSize } : {}),
    line,
  };
  if (kind === 'rcbo') {
    c.residualCurrent = a.residual ?? 30;
    if (a.residual === undefined) diags.push({ severity: 'hinweis', line, message: 'Bemessungsfehlerstrom nicht angegeben, angenommen werden 30 mA' });
    c.rcdType = rcdType(a, line, diags);
  } else if (a.residual !== undefined || a.typ) {
    diags.push({ severity: 'warnung', line, message: `Fehlerstrom/Typ bei „${kind}“ angegeben. Meintest du „rcbo“?` });
  }
  return c;
}

export function parse(source: string): ParseResult {
  const diags: Diagnostic[] = [];
  const project: ProjectFields = { verlegeart: 'C' };
  const projectLines: Plan['headerLines'] = {};
  const newPlan = (): Plan => ({ index: plans.length, lastLine: 0, verlegeart: 'C', groups: [], headerLines: {} });
  const plans: Plan[] = [];
  let plan = newPlan();
  plans.push(plan);
  const lines = source.split(/\r?\n/);
  let currentRcd: Rcd | undefined;
  let rcdIndent = -1;

  lines.forEach((raw, idx) => {
    const line = idx + 1;
    const withoutComment = splitComment(raw).code;
    if (!withoutComment.trim()) return;
    const indent = withoutComment.match(/^\s*/)![0].replace(/\t/g, '    ').length;
    let text = withoutComment.trim();
    if (text.endsWith(':')) text = text.slice(0, -1).trimEnd();
    const tokens = tokenize(text);
    const keyword = tokens.shift()!.text.toLowerCase();
    const rawArgs = ['datum', 'verlegeart', 'kreise', 'netz'].includes(keyword);
    const a = rawArgs ? parseAttrs([], line, diags) : parseAttrs(tokens, line, diags);

    const indented = currentRcd !== undefined && indent > rcdIndent;
    if (!indented) currentRcd = undefined;
    if (indent > 0 && !indented) {
      diags.push({ severity: 'fehler', line, message: 'Eingerückte Zeile ohne übergeordneten RCD' });
    }

    // Projektangaben gehören zu keinem Verteiler; alles andere zum zuletzt begonnenen
    if (!PROJECT_KEYWORDS.has(keyword)) {
      // Eine Zeile „verteiler“ beginnt einen neuen Verteiler, wenn der laufende schon einen Namen hat.
      // Ohne Namen benennt sie den laufenden (so bleiben ältere Dateien mit einem Verteiler gültig).
      if (keyword === 'verteiler' && plan.headerLines.verteiler !== undefined) {
        plan = newPlan();
        plans.push(plan);
      }
      plan.lastLine = line;
    }

    switch (keyword) {
      case 'verteiler':
        warnUnused(a, line, diags, ['strings'], keyword);
        plan.title = a.strings[0];
        plan.headerLines.verteiler = line;
        plan.line = line;
        if (!plan.title) diags.push({ severity: 'warnung', line, message: 'Name des Verteilers fehlt, z.B. verteiler "UV Obergeschoss"' });
        break;
      case 'projekt':
        warnUnused(a, line, diags, ['strings'], keyword);
        project.project = a.strings[0];
        projectLines.projekt = line;
        break;
      case 'bearbeiter':
        warnUnused(a, line, diags, ['strings'], keyword);
        project.author = a.strings[0];
        projectLines.bearbeiter = line;
        break;
      case 'anlage':
        warnUnused(a, line, diags, ['strings'], keyword);
        project.site = a.strings[0];
        projectLines.anlage = line;
        break;
      case 'örtlichkeit':
      case 'oertlichkeit':
      case 'ortlichkeit':
        warnUnused(a, line, diags, ['strings'], keyword);
        // unterhalb einer Zeile „verteiler“: gilt nur für diesen Verteiler, sonst Vorgabe für alle
        if (plan.headerLines.verteiler !== undefined) {
          if (plan.ownLocation) diags.push({ severity: 'fehler', line, message: `Örtlichkeit ist für diesen Verteiler bereits angegeben (Zeile ${plan.ownLocation.line})` });
          plan.ownLocation = { value: a.strings[0] ?? '', line };
          plan.lastLine = line;
        } else {
          if (projectLines['örtlichkeit'] !== undefined) diags.push({ severity: 'fehler', line, message: `Örtlichkeit ist bereits angegeben (Zeile ${projectLines['örtlichkeit']})` });
          project.location = a.strings[0];
          projectLines['örtlichkeit'] = line;
        }
        break;
      case 'auftraggeber':
        warnUnused(a, line, diags, ['strings'], keyword);
        project.client = a.strings[0];
        projectLines.auftraggeber = line;
        break;
      case 'firma':
        warnUnused(a, line, diags, ['strings'], keyword);
        project.company = a.strings[0];
        projectLines.firma = line;
        break;
      case 'datum':
        project.date = tokens.map((t) => t.text).join(' ');
        projectLines.datum = line;
        break;
      case 'verlegeart': {
        const v = tokens[0]?.text.toUpperCase() as Verlegeart;
        projectLines.verlegeart = line;
        if (VERLEGEARTEN.includes(v)) project.verlegeart = v;
        else diags.push({ severity: 'fehler', line, message: `Unbekannte Verlegeart (möglich: ${VERLEGEARTEN.join(', ')})` });
        break;
      }
      case 'kreise': {
        // kreise je blatt 12 (auch „kreise pro blatt“) – Höchstzahl an Abgängen je Planblatt
        const words = tokens.map((t) => t.text.toLowerCase());
        const n = Number(words.at(-1));
        if (!/^(je|pro)$/.test(words[0] ?? '') || words[1] !== 'blatt' || words.length !== 3 || !Number.isInteger(n)) {
          diags.push({ severity: 'fehler', line, message: 'Schreibweise: kreise je blatt 14' });
        } else if (n < 1) {
          diags.push({ severity: 'fehler', line, message: 'Es muss mindestens ein Stromkreis auf ein Blatt passen' });
        } else {
          project.columnsPerSheet = n;
          if (n > DEFAULT_COLUMNS_PER_SHEET) {
            diags.push({
              severity: 'hinweis',
              line,
              message: `Mehr als ${DEFAULT_COLUMNS_PER_SHEET} Abgänge je Blatt: das Planblatt wird zum Drucken verkleinert, die Schrift wird kleiner`,
            });
          }
        }
        break;
      }
      case 'netz':
        if (plan.net) diags.push({ severity: 'fehler', line, message: `Netz ist für diesen Verteiler bereits angegeben (Zeile ${plan.net.line})` });
        plan.net = parseNet(tokens.map((t) => t.text), line, diags);
        break;
      case 'zuleitung':
        warnUnused(a, line, diags, ['cable', 'source', 'currents', 'strings', 'characteristic', 'fuseSize'], keyword);
        if (plan.feed) diags.push({ severity: 'fehler', line, message: 'Zuleitung ist bereits angegeben' });
        if (a.characteristic && !a.characteristic.startsWith('g')) {
          diags.push({ severity: 'warnung', line, message: `Vorsicherung ${a.characteristic}: als Betriebsklasse sind gG und gL möglich, sonst nur den Nennstrom angeben (z.B. 35A)` });
        }
        plan.feed = {
          cable: a.cable,
          source: a.source ?? a.strings[0],
          fuse: a.current ?? a.currents[0],
          ...(a.characteristic?.startsWith('g') ? { fuseClass: a.characteristic } : {}),
          ...(a.fuseSize ? { fuseSize: a.fuseSize } : {}),
          line,
        };
        break;
      case 'hauptsicherung':
      case 'haupt-ls':
      case 'sls': {
        warnUnused(a, line, diags, ['characteristic', 'fuseSize', 'currents', 'poles', 'bmk'], keyword);
        if (plan.mainFuse) diags.push({ severity: 'fehler', line, message: `Hauptsicherung ist bereits angegeben (Zeile ${plan.mainFuse.line})` });
        let ch = a.characteristic ?? (keyword === 'sls' ? 'E' : undefined);
        const isLs = ch !== undefined && !ch.startsWith('g');
        if (!ch) {
          ch = 'gG';
          diags.push({ severity: 'hinweis', line, message: 'Art nicht angegeben, angenommen wird eine Sicherung gG (z.B. gG 35A, oder C40 für einen LS)' });
        }
        if (isLs && a.fuseSize) diags.push({ severity: 'warnung', line, message: `Bauform ${a.fuseSize} gilt nur für Sicherungen und wird ignoriert` });
        const current = a.current ?? a.currents[0];
        if (current === undefined) diags.push({ severity: 'fehler', line, message: 'Nennstrom fehlt (z.B. gG 35A oder E40)' });
        plan.mainFuse = {
          kind: isLs ? 'ls' : 'sicherung',
          bmk: a.bmk ?? '',
          bmkExplicit: a.bmk !== undefined,
          characteristic: ch,
          ratedCurrent: current ?? 0,
          poles: a.poles ?? 3,
          polesExplicit: a.poles !== undefined,
          ...(!isLs && a.fuseSize ? { fuseSize: a.fuseSize } : {}),
          line,
        };
        break;
      }
      case 'hauptschalter':
      case 'lasttrennschalter': {
        warnUnused(a, line, diags, ['currents', 'poles', 'bmk', 'characteristic', 'fuseSize', 'flags'], keyword);
        if (plan.mainSwitch) diags.push({ severity: 'fehler', line, message: 'Hauptschalter ist bereits angegeben' });
        // Neozed-Lasttrennschalter: Wort „neozed“, Bauform D01/D02/D03 oder ein Sicherungseinsatz gG/gL
        const neozed = a.flags.has('neozed') || /^D0[123]$/.test(a.fuseSize ?? '') || !!a.characteristic?.startsWith('g');
        for (const f of a.flags) if (f !== 'neozed') diags.push({ severity: 'warnung', line, message: `„${f}“ wird bei „${keyword}“ nicht ausgewertet` });
        if (a.characteristic && !a.characteristic.startsWith('g')) {
          diags.push({ severity: 'warnung', line, message: `Charakteristik ${a.characteristic} wird beim Hauptschalter nicht ausgewertet (für einen LS: hauptsicherung ${a.characteristic}…)` });
        }
        if (a.fuseSize && !/^D0[123]$/.test(a.fuseSize)) {
          diags.push({ severity: 'warnung', line, message: `Bauform ${a.fuseSize}: Neozed-Lasttrennschalter gibt es als D01, D02 und D03` });
        }
        const size = a.fuseSize && /^D0[123]$/.test(a.fuseSize) ? a.fuseSize : undefined;
        // Bemessungsstrom: angegeben, sonst aus der Bauform
        const rated = a.currents[0] ?? (neozed && size ? FUSE_SIZE_MAX[size] : undefined);
        if (rated === undefined) diags.push({ severity: 'fehler', line, message: 'Nennstrom des Hauptschalters fehlt (z.B. 63A)' });
        if (a.currents.length > 1) diags.push({ severity: 'warnung', line, message: `Mehrere Ströme angegeben; ${formatNumber(a.currents[0])} A gilt als Bemessungsstrom, den Sicherungseinsatz als „gG 35A“ schreiben` });
        plan.mainSwitch = {
          bmk: a.bmk ?? '',
          bmkExplicit: a.bmk !== undefined,
          ratedCurrent: rated ?? 0,
          poles: a.poles ?? 3,
          ...(neozed
            ? {
                neozed: {
                  ...(size ? { size } : {}),
                  ...(a.current !== undefined ? { fuseClass: a.characteristic?.startsWith('g') ? a.characteristic : 'gG', fuse: a.current } : {}),
                },
              }
            : {}),
          line,
        };
        break;
      }
      case 'üss':
      case 'uess':
      case 'spd': {
        warnUnused(a, line, diags, ['typ', 'bmk'], 'üss');
        const t = tokens.find((x) => RE_TYP.test(x.text) || /^typ$/i.test(x.text));
        const spdType = a.typ?.replace(/^typ/, '') ?? '2';
        if (!t) diags.push({ severity: 'hinweis', line, message: 'ÜSS-Typ nicht angegeben, angenommen wird Typ 2' });
        else if (!['1', '2', '3', '1+2'].includes(spdType)) diags.push({ severity: 'fehler', line, message: 'ÜSS-Typ muss 1, 2, 1+2 oder 3 sein' });
        const spd: Spd = { kind: 'spd', bmk: a.bmk ?? '', bmkExplicit: a.bmk !== undefined, spdType, line };
        if (indented) diags.push({ severity: 'fehler', line, message: 'ÜSS gehört nicht hinter einen RCD' });
        plan.groups.push(spd);
        break;
      }
      case 'rcd':
      case 'fi': {
        warnUnused(a, line, diags, ['currents', 'residual', 'typ', 'poles', 'bmk', 'phases', 'strings'], keyword);
        if (indented) {
          diags.push({ severity: 'fehler', line, message: 'RCD hinter RCD wird nicht unterstützt' });
          break;
        }
        if (!a.currents.length) diags.push({ severity: 'fehler', line, message: 'Bemessungsstrom des RCD fehlt (z.B. 40A)' });
        if (a.residual === undefined) diags.push({ severity: 'hinweis', line, message: 'Bemessungsfehlerstrom nicht angegeben, angenommen werden 30 mA' });
        let poles: 2 | 4 = 4;
        if (a.poles !== undefined) {
          if (a.poles === 2 || a.poles === 4) poles = a.poles;
          else diags.push({ severity: 'fehler', line, message: 'RCD muss 2- oder 4-polig sein (2p oder 4p)' });
        }
        if (a.phases.length > 1 || (a.phases.length && poles === 4)) {
          diags.push({ severity: 'fehler', line, message: 'Eine Phasenangabe ist nur bei einem 2-poligen RCD möglich' });
        }
        const rcd: Rcd = {
          kind: 'rcd',
          phase: poles === 2 ? a.phases[0] : undefined,
          bmk: a.bmk ?? '',
          bmkExplicit: a.bmk !== undefined,
          ratedCurrent: a.currents[0] ?? 0,
          residualCurrent: a.residual ?? 30,
          rcdType: rcdType(a, line, diags),
          poles,
          children: [],
          line,
        };
        plan.groups.push(rcd);
        currentRcd = rcd;
        rcdIndent = indent;
        break;
      }
      case 'ls':
      case 'rcbo':
      case 'fi/ls':
      case 'sicherung': {
        const kind = keyword === 'ls' ? 'ls' : keyword === 'sicherung' ? 'sicherung' : 'rcbo';
        const c = buildCircuit(kind, a, line, diags);
        if (indented && kind === 'rcbo') {
          diags.push({ severity: 'fehler', line, message: 'RCBO hinter RCD wird nicht unterstützt' });
          plan.groups.push(c);
        } else if (indented) {
          // Hinter einem 2-poligen RCD liegt der Stromkreis auf dessen Phase
          if (currentRcd!.phase && !c.threePhase && !c.phases.length) c.phases = [currentRcd!.phase];
          currentRcd!.children.push(c);
        }
        else plan.groups.push(c);
        break;
      }
      default:
        diags.push({
          severity: 'fehler',
          line,
          message: `Unbekanntes Schlüsselwort „${keyword}“ (möglich: verteiler, projekt, anlage, örtlichkeit, auftraggeber, bearbeiter, firma, datum, verlegeart, kreise, netz, zuleitung, hauptsicherung, hauptschalter, üss, rcd, ls, rcbo, sicherung)`,
        });
    }
  });

  // Bei nur einem Verteiler ist dessen Örtlichkeit zugleich die des Projekts (eine Angabe im Formular)
  const single = plans.length === 1 ? plans[0] : undefined;
  if (single?.ownLocation && projectLines['örtlichkeit'] === undefined) {
    project.location = single.ownLocation.value;
    projectLines['örtlichkeit'] = single.ownLocation.line;
    delete single.ownLocation;
  }
  for (const p of plans) {
    Object.assign(p, project);
    if (plans[1]?.line !== undefined) p.secondLine = plans[1].line;
    if (plans[0].line !== undefined) p.firstLine = plans[0].line;
    p.headerLines = { ...projectLines, ...(p.line !== undefined ? { verteiler: p.line } : {}) };
    assignBmk(p, diags);
  }
  link(plans, diags);
  return { plan: plans[0], plans, diagnostics: diags };
}

const PROJECT_KEYWORDS = new Set(['projekt', 'anlage', 'örtlichkeit', 'oertlichkeit', 'ortlichkeit', 'auftraggeber', 'bearbeiter', 'firma', 'datum', 'verlegeart', 'kreise']);

const nameKey = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Verknüpft Abgänge mit `nach "…"` mit dem versorgten Verteiler: Dieser bekommt seine Zuleitung
 * aus dem Abgang (wenn er keine eigene hat), und dessen Leistung zählt im versorgenden Verteiler mit.
 */
function link(plans: Plan[], diags: Diagnostic[]) {
  const byName = new Map<string, Plan>();
  for (const p of plans) {
    if (!p.title) continue;
    const k = nameKey(p.title);
    const other = byName.get(k);
    if (other) diags.push({ severity: 'fehler', line: p.line, message: `Verteiler „${p.title}“ gibt es schon (Zeile ${other.line})` });
    else byName.set(k, p);
  }
  for (const p of plans) {
    for (const { circuit: c } of allCircuits(p)) {
      if (c.target === undefined) continue;
      const t = byName.get(nameKey(c.target));
      if (!t) {
        const known = plans.filter((x) => x !== p && x.title).map((x) => `„${x.title}“`);
        diags.push({ severity: 'fehler', line: c.line, message: `Verteiler „${c.target}“ gibt es nicht${known.length ? ` (vorhanden: ${known.join(', ')})` : ''}` });
      } else if (t === p) {
        diags.push({ severity: 'fehler', line: c.line, message: 'Ein Abgang kann nicht den eigenen Verteiler versorgen' });
      } else if (t.supply) {
        diags.push({ severity: 'fehler', line: c.line, message: `„${t.title}“ wird schon von ${plans[t.supply.plan].title} ${t.supply.circuit.bmk} (Zeile ${t.supply.circuit.line}) versorgt` });
      } else {
        t.supply = { plan: p.index, circuit: c };
        c.targetIndex = t.index;
      }
    }
  }
  // Ringe (A versorgt B, B versorgt A) auflösen
  for (const p of plans) {
    const seen = new Set<Plan>([p]);
    let up = p.supply ? plans[p.supply.plan] : undefined;
    while (up && !seen.has(up)) {
      seen.add(up);
      up = up.supply ? plans[up.supply.plan] : undefined;
    }
    if (up === p && p.supply) {
      const c = p.supply.circuit;
      diags.push({ severity: 'fehler', line: c.line, message: `Ring: „${p.title}“ würde sich über andere Verteiler selbst versorgen` });
      delete c.targetIndex;
      delete p.supply;
    }
  }
  for (const p of plans) {
    if (!p.supply) continue;
    const c = p.supply.circuit;
    const from = plans[p.supply.plan];
    if (!p.feed) {
      p.feed = { cable: c.cable, fuse: c.ratedCurrent, ...(c.kind === 'sicherung' ? { fuseClass: c.characteristic, fuseSize: c.fuseSize } : {}), source: [from.title, c.bmk].filter(Boolean).join(' '), line: c.line, derived: true };
      continue;
    }
    const f = p.feed;
    const label = `${from.title} ${c.bmk}`;
    if (f.cable && c.cable && (f.cable.cores !== c.cable.cores || f.cable.crossSection !== c.cable.crossSection)) {
      diags.push({ severity: 'warnung', line: f.line, message: `Zuleitung passt nicht zur Leitung am Abgang ${label} (${c.cable.cores}x${formatNumber(c.cable.crossSection)}). Die Zeile kann entfallen, dann gilt der Abgang` });
    }
    if (f.fuse !== undefined && f.fuse !== c.ratedCurrent) {
      diags.push({ severity: 'warnung', line: f.line, message: `Vorsicherung ${formatNumber(f.fuse)} A passt nicht zum Abgang ${label} (${formatNumber(c.ratedCurrent)} A)` });
    }
  }
  resolveNets(plans, diags);
  for (const p of plans) if (p.mainFuse && !p.mainFuse.polesExplicit && p.net?.phases === 1) p.mainFuse.poles = 1;

  // Leistung je Phase der versorgten Verteiler, von unten nach oben
  const done = new Map<Plan, [number, number, number]>();
  const loadsOf = (p: Plan): [number, number, number] => {
    const known = done.get(p);
    if (known) return known;
    const sum: [number, number, number] = [0, 0, 0];
    done.set(p, sum);
    for (const { circuit: c } of allCircuits(p)) {
      if (c.targetIndex !== undefined) {
        c.supplyLoads = [...loadsOf(plans[c.targetIndex])];
        if (c.power === undefined) {
          const total = c.supplyLoads.reduce((a, b) => a + b, 0);
          if (c.phases.length === 3) c.supplyLoads.forEach((w, i) => (sum[i] += w));
          else c.phases.forEach((ph) => (sum[PHASES.indexOf(ph)] += total / c.phases.length));
        }
        else c.phases.forEach((ph) => (sum[PHASES.indexOf(ph)] += c.power! / c.phases.length));
      } else if (c.power) c.phases.forEach((ph) => (sum[PHASES.indexOf(ph)] += c.power! / c.phases.length));
    }
    return sum;
  };
  plans.forEach(loadsOf);
}

/**
 * Liest `netz TT 1p erder 30Ω`. Reihenfolge egal; Netzform ist Pflicht, ohne Phasenangabe gilt Drehstrom.
 * Auch: `3p`/`1p`, `drehstrom`/`wechselstrom`, `400V`/`230V`, `ra 30Ω`, `30ohm`.
 */
function parseNet(words: string[], line: number, diags: Diagnostic[]): Net {
  let form: Netzform | undefined;
  let phases: 1 | 3 | undefined;
  let earthResistance: number | undefined;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const lower = w.toLowerCase();
    const f = NETZFORMEN.find((x) => x.toLowerCase() === lower);
    let m: RegExpMatchArray | null;
    if (f) form = f;
    else if (/^(3p|drehstrom|dreiphasig|400v|400\/230v)$/.test(lower)) phases = 3;
    else if (/^(1p|1p\+n|wechselstrom|einphasig|230v)$/.test(lower)) phases = 1;
    else if ((lower === 'erder' || lower === 'ra') && words[i + 1]) {
      const v = words[++i].match(/^(\d+(?:[.,]\d+)?)\s*(?:Ω|ohm)?$/i);
      if (v) earthResistance = num(v[1]);
      else diags.push({ severity: 'fehler', line, message: `Erdungswiderstand „${words[i]}“ nicht lesbar, z.B. erder 30Ω` });
    } else if ((m = w.match(/^(\d+(?:[.,]\d+)?)\s*(?:Ω|ohm)$/i))) earthResistance = num(m[1]);
    else diags.push({ severity: 'fehler', line, message: `Unbekannte Angabe „${w}“ beim Netz (möglich: ${NETZFORMEN.join(', ')}, 3p, 1p, erder 30Ω)` });
  }
  if (!form) diags.push({ severity: 'fehler', line, message: `Netzform fehlt, z.B. netz TN-C-S 3p oder netz TT 1p (möglich: ${NETZFORMEN.join(', ')})` });
  if (earthResistance !== undefined && form && form !== 'TT') {
    diags.push({ severity: 'hinweis', line, message: 'Der Erdungswiderstand wird nur im TT-Netz ausgewertet' });
  }
  return { form: form ?? DEFAULT_NET.form, phases: phases ?? 3, earthResistance, line, source: 'angegeben' };
}

/** Netz jedes Verteilers: angegeben, vom versorgenden Abgang übernommen oder angenommen. */
function resolveNets(plans: Plan[], diags: Diagnostic[]) {
  const resolving = new Set<Plan>();
  const resolve = (p: Plan): Net => {
    if (p.net && p.net.source !== 'angegeben') return p.net;
    const up = p.supply && !resolving.has(p) ? (resolving.add(p), resolve(plans[p.supply.plan])) : undefined;
    if (p.net) {
      if (up && p.supply) {
        const c = p.supply.circuit;
        const label = `${plans[p.supply.plan].title ?? ''} ${c.bmk}`.trim();
        if (p.net.phases === 3 && (up.phases === 1 || !c.threePhase)) {
          diags.push({ severity: 'fehler', line: p.net.line, message: `Drehstrom angegeben, aber der Abgang ${label} liefert nur Wechselstrom (1 Phase)` });
        }
        const t = netTransition(up.form, p.net.form);
        if (t === 'fehler') {
          diags.push({ severity: 'fehler', line: p.net.line, message: `${p.net.form} hinter ${up.form}: ein einmal in N und PE aufgeteilter PEN darf nicht wieder zusammengeführt werden` });
        } else if (t === 'warnung') {
          diags.push({ severity: 'warnung', line: p.net.line, message: `Netzform ${p.net.form} weicht vom versorgenden Verteiler (${up.form}) ab. Bewusst so geplant, z.B. Nebengebäude mit eigenem Erder?` });
        }
      }
      return p.net;
    }
    p.net = up && p.supply ? inheritNet(up, p.supply.circuit.threePhase) : { ...DEFAULT_NET };
    return p.net;
  };
  plans.forEach(resolve);
}

/** Verteiler, zu dem eine Zeile gehört (Projektangaben: der erste). */
export function planAtLine(plans: Plan[], line: number): Plan {
  for (let i = plans.length - 1; i > 0; i--) if (plans[i].line !== undefined && plans[i].line! <= line) return plans[i];
  return plans[0];
}

/** Vergibt fehlende Betriebsmittelkennzeichen fortlaufend; selbst vergebene werden übersprungen. */
function assignBmk(plan: Plan, diags: Diagnostic[]) {
  const items: { bmk: string; prefix: string; line: number; set: (b: string) => void }[] = [];
  if (plan.mainSwitch) {
    const ms = plan.mainSwitch;
    items.push({ bmk: ms.bmk, prefix: 'Q', line: ms.line, set: (b) => (ms.bmk = b) });
  }
  if (plan.mainFuse) {
    const mf = plan.mainFuse;
    items.push({ bmk: mf.bmk, prefix: 'F', line: mf.line, set: (b) => (mf.bmk = b) });
  }
  for (const g of plan.groups) {
    items.push({ bmk: g.bmk, prefix: 'F', line: g.line, set: (b) => (g.bmk = b) });
    if (g.kind === 'rcd') for (const c of g.children) items.push({ bmk: c.bmk, prefix: 'F', line: c.line, set: (b) => (c.bmk = b) });
  }
  const used = new Map<string, number>();
  for (const it of items) {
    if (!it.bmk) continue;
    const prev = used.get(it.bmk);
    if (prev !== undefined) diags.push({ severity: 'fehler', line: it.line, message: `BMK ${it.bmk} ist bereits in Zeile ${prev} vergeben` });
    else used.set(it.bmk, it.line);
  }
  const counters: Record<string, number> = {};
  for (const it of items) {
    if (it.bmk) continue;
    let n = counters[it.prefix] ?? 1;
    while (used.has(`-${it.prefix}${n}`)) n++;
    const b = `-${it.prefix}${n}`;
    used.set(b, it.line);
    counters[it.prefix] = n + 1;
    it.set(b);
  }
}
