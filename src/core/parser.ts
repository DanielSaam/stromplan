// Parser für die Plan-Beschreibungssprache.
//
// Jede Zeile beschreibt ein Element. Eingerückte Zeilen unter einem `rcd` gehören zu diesem RCD.
// Die Reihenfolge der Angaben in einer Zeile ist frei; erkannt wird anhand der Form:
//   B16 → Charakteristik + Nennstrom, 40A → Nennstrom, 30mA → Fehlerstrom, L1 → Phase,
//   3p → Polzahl, NYM-J 3x2,5 → Leitung, 18m → Länge, 2kW → Leistung, -F3 → BMK, "…" → Bezeichnung

import { DEFAULT_COLUMNS_PER_SHEET } from './model';
import type { Cable, Circuit, Diagnostic, Group, Phase, Plan, Rcd, RcdType, Spd, Verlegeart } from './model';

export interface ParseResult {
  plan: Plan;
  diagnostics: Diagnostic[];
}

interface Token {
  text: string;
  quoted: boolean;
}

const VERLEGEARTEN: Verlegeart[] = ['A1', 'A2', 'B1', 'B2', 'C', 'E'];
const RCD_TYPES: Record<string, RcdType> = { ac: 'AC', a: 'A', f: 'F', b: 'B', 'b+': 'B+' };
const FLAGS = ['ohne-rcd', 'wallbox', 'dc-erkennung'];

const RE_NUM = '(\\d+(?:[.,]\\d+)?)';
const RE_CHAR = new RegExp(`^([BCDKZ])${RE_NUM}A?$`, 'i');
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
    } else if ((lower === 'verlegeart' || lower === 'va') && toks[i + 1]) {
      const v = toks[++i].text.toUpperCase() as Verlegeart;
      if (VERLEGEARTEN.includes(v)) a.verlegeart = v;
      else diags.push({ severity: 'fehler', line, message: `Unbekannte Verlegeart „${toks[i].text}“ (möglich: ${VERLEGEARTEN.join(', ')})` });
    } else if (FLAGS.includes(lower)) {
      a.flags.add(lower);
    } else if ((m = s.match(RE_MA))) {
      a.residual = num(m[1]);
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
    characteristic: 'Charakteristik', residual: 'Fehlerstrom', typ: 'Typ', cable: 'Leitung', length: 'Länge',
    power: 'Leistung', verlegeart: 'Verlegeart', source: 'Herkunft (von)', poles: 'Polzahl',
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

function buildCircuit(kind: 'ls' | 'rcbo', a: Attrs, line: number, diags: Diagnostic[]): Circuit {
  warnUnused(a, line, diags, ['characteristic', 'currents', 'residual', 'typ', 'phases', 'poles', 'cable', 'length', 'power', 'bmk', 'strings', 'verlegeart', 'flags'], kind);
  let characteristic = a.characteristic;
  let current = a.current;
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
    line,
  };
  if (kind === 'rcbo') {
    c.residualCurrent = a.residual ?? 30;
    if (a.residual === undefined) diags.push({ severity: 'hinweis', line, message: 'Bemessungsfehlerstrom nicht angegeben, angenommen werden 30 mA' });
    c.rcdType = rcdType(a, line, diags);
  } else if (a.residual !== undefined || a.typ) {
    diags.push({ severity: 'warnung', line, message: 'Fehlerstrom/Typ bei „ls“ angegeben. Meintest du „rcbo“?' });
  }
  return c;
}

export function parse(source: string): ParseResult {
  const diags: Diagnostic[] = [];
  const plan: Plan = { verlegeart: 'C', groups: [], headerLines: {} };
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
    const rawArgs = ['datum', 'verlegeart', 'kreise'].includes(keyword);
    const a = rawArgs ? parseAttrs([], line, diags) : parseAttrs(tokens, line, diags);

    const indented = currentRcd !== undefined && indent > rcdIndent;
    if (!indented) currentRcd = undefined;
    if (indent > 0 && !indented) {
      diags.push({ severity: 'fehler', line, message: 'Eingerückte Zeile ohne übergeordneten RCD' });
    }

    switch (keyword) {
      case 'verteiler':
        warnUnused(a, line, diags, ['strings'], keyword);
        plan.title = a.strings[0];
        plan.headerLines.verteiler = line;
        break;
      case 'projekt':
        warnUnused(a, line, diags, ['strings'], keyword);
        plan.project = a.strings[0];
        plan.headerLines.projekt = line;
        break;
      case 'bearbeiter':
        warnUnused(a, line, diags, ['strings'], keyword);
        plan.author = a.strings[0];
        plan.headerLines.bearbeiter = line;
        break;
      case 'anlage':
        warnUnused(a, line, diags, ['strings'], keyword);
        plan.site = a.strings[0];
        plan.headerLines.anlage = line;
        break;
      case 'auftraggeber':
        warnUnused(a, line, diags, ['strings'], keyword);
        plan.client = a.strings[0];
        plan.headerLines.auftraggeber = line;
        break;
      case 'firma':
        warnUnused(a, line, diags, ['strings'], keyword);
        plan.company = a.strings[0];
        plan.headerLines.firma = line;
        break;
      case 'datum':
        plan.date = tokens.map((t) => t.text).join(' ');
        plan.headerLines.datum = line;
        break;
      case 'verlegeart': {
        const v = tokens[0]?.text.toUpperCase() as Verlegeart;
        plan.headerLines.verlegeart = line;
        if (VERLEGEARTEN.includes(v)) plan.verlegeart = v;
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
          plan.columnsPerSheet = n;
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
      case 'zuleitung':
        warnUnused(a, line, diags, ['cable', 'source', 'currents', 'strings'], keyword);
        if (plan.feed) diags.push({ severity: 'fehler', line, message: 'Zuleitung ist bereits angegeben' });
        plan.feed = { cable: a.cable, source: a.source ?? a.strings[0], fuse: a.currents[0], line };
        break;
      case 'hauptschalter':
        warnUnused(a, line, diags, ['currents', 'poles', 'bmk'], keyword);
        if (plan.mainSwitch) diags.push({ severity: 'fehler', line, message: 'Hauptschalter ist bereits angegeben' });
        if (!a.currents.length) diags.push({ severity: 'fehler', line, message: 'Nennstrom des Hauptschalters fehlt (z.B. 63A)' });
        plan.mainSwitch = { bmk: a.bmk ?? '', bmkExplicit: a.bmk !== undefined, ratedCurrent: a.currents[0] ?? 0, poles: a.poles ?? 3, line };
        break;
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
      case 'fi/ls': {
        const kind = keyword === 'ls' ? 'ls' : 'rcbo';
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
          message: `Unbekanntes Schlüsselwort „${keyword}“ (möglich: verteiler, projekt, anlage, auftraggeber, bearbeiter, firma, datum, verlegeart, kreise, zuleitung, hauptschalter, üss, rcd, ls, rcbo)`,
        });
    }
  });

  assignBmk(plan, diags);
  return { plan, diagnostics: diags };
}

/** Vergibt fehlende Betriebsmittelkennzeichen fortlaufend; selbst vergebene werden übersprungen. */
function assignBmk(plan: Plan, diags: Diagnostic[]) {
  const items: { bmk: string; prefix: string; line: number; set: (b: string) => void }[] = [];
  if (plan.mainSwitch) {
    const ms = plan.mainSwitch;
    items.push({ bmk: ms.bmk, prefix: 'Q', line: ms.line, set: (b) => (ms.bmk = b) });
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
