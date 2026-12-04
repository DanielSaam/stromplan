// Formular-Ansicht: Der Verteiler als Liste mit Buttons und Auswahlfeldern.
// Jede Änderung wird als Textänderung (src/core/edit.ts) ausgeführt; der Text bleibt die Wahrheit.

import {
  addDistributor,
  addToRcd,
  appendGroup,
  circuitLine,
  deleteDistributor,
  deleteElement,
  feedInsertPoint,
  feedLine,
  formatNumber,
  FUSE_SIZES,
  FUSE_SIZE_MAX,
  fuseText,
  insertLines,
  mainSwitchLine,
  mainFuseLine,
  mainFuseText,
  swapLines,
  moveCircuit,
  moveElement,
  NETZFORM_INFO,
  NETZFORMEN,
  netLine,
  netOf,
  netSummary,
  newDistributorName,
  rcdLine,
  renameDistributor,
  replaceLine,
  setHeader,
  setOwnLocation,
  setNet,
  spdLine,
  suggestPhase,
} from '../core/index';
import { forget, remember, remembered } from './person';
import type { Cable, Circuit, CompileResult, Diagnostic, EditResult, Feed, Group, HeaderKey, MainFuse, MainSwitch, Net, Netzform, Phase, Plan, Rcd, RcdType, Spd, Verlegeart } from '../core/index';

export interface FormContext {
  result(): CompileResult;
  /** Der gewählte Verteiler */
  plan(): Plan;
  /** Anderen Verteiler wählen; `refresh` = Ansicht gleich neu aufbauen */
  select(index: number, refresh?: boolean): void;
  source(): string;
  /** Neuen Text übernehmen (mit Rückgängig-Schritt); `line` = Element, das danach geöffnet sein soll */
  apply(edit: EditResult, keepOpen?: boolean): void;
  /** In die Textansicht wechseln und die Zeile markieren */
  showInText(line: number): void;
  toast(message: string, undo: boolean): void;
}

type Item =
  | { kind: 'net'; el: Net }
  | { kind: 'feed'; el: Feed }
  | { kind: 'main'; el: MainSwitch }
  | { kind: 'mainfuse'; el: MainFuse }
  | { kind: 'spd'; el: Spd }
  | { kind: 'rcd'; el: Rcd }
  | { kind: 'circuit'; el: Circuit; parent?: Rcd };

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const n = formatNumber;
const RANK = { fehler: 0, warnung: 1, hinweis: 2 } as const;
const LABEL = { fehler: 'Fehler', warnung: 'Warnung', hinweis: 'Hinweis' } as const;
/** Projektdaten, die im Schriftfeld nicht fehlen sollten (Feld wird markiert) */
const IMPORTANT: Partial<Record<HeaderKey, string>> = { projekt: 'Projekt', anlage: 'Anlage', bearbeiter: 'Bearbeiter' };
/** Inhalt eines neuen Verteilers */
const NEW_DISTRIBUTOR = ['hauptschalter 40A 3p', '', 'rcd 40A 30mA typ A 4p:', '  ls B16 L1 "Stromkreis 1" NYM-J 3x2,5'];

const FUSE_CURRENTS = [2, 4, 6, 10, 13, 16, 20, 25, 32, 35, 40, 50, 63, 80, 100, 125, 160];
const FUSE_CLASSES: [string, string][] = [['gG', 'gG'], ['gL', 'gL']];
const FUSE_SIZE_OPTS: [string, string][] = [['', 'keine Angabe'], ...FUSE_SIZES.map((f): [string, string] => [f, f])];
const MAIN_CHARS: [string, string][] = [['B', 'B'], ['C', 'C'], ['D', 'D'], ['E', 'E (SLS)']];
const MAIN_LS_CURRENTS = [16, 20, 25, 32, 35, 40, 50, 63, 80, 100];
const LS_CURRENTS = [2, 4, 6, 10, 13, 16, 20, 25, 32, 40, 50, 63];
const RCD_CURRENTS = [16, 25, 40, 63, 80, 100, 125];
const MAIN_CURRENTS = [16, 25, 32, 40, 50, 63, 80, 100, 125];
const FUSES = [25, 32, 35, 40, 50, 63, 80, 100, 125];
const RESIDUALS = [10, 30, 100, 300, 500];
const RCD_TYPES: [RcdType, string][] = [['A', 'Typ A'], ['F', 'Typ F'], ['B', 'Typ B'], ['B+', 'Typ B+'], ['AC', 'Typ AC (in DE nicht zulässig)']];
const CHARS: [string, string][] = [['B', 'B'], ['C', 'C'], ['D', 'D'], ['K', 'K'], ['Z', 'Z']];
const CORES = [2, 3, 4, 5, 7];
const SECTIONS = [1.5, 2.5, 4, 6, 10, 16, 25, 35];
/** Gängige Leitungstypen für die Auswahl; andere Typen über „Andere …“ */
const CABLE_TYPES = ['NYM-J', 'NYM-O', 'NYY-J', 'NYY-O', 'H07BQ-F', 'H07RN-F', 'NHXMH-J'];
const OTHER_CABLE = '__andere';
const NEOZED_SIZES: [string, string][] = [['', 'keine Angabe'], ['D01', 'D01 (bis 16 A)'], ['D02', 'D02 (bis 63 A)'], ['D03', 'D03 (bis 100 A)']];
const VERLEGEARTEN: Verlegeart[] = ['A1', 'A2', 'B1', 'B2', 'C', 'E'];
const VA_LABEL: Record<Verlegeart, string> = {
  A1: 'A1 – Aderleitungen im Rohr in Wärmedämmung',
  A2: 'A2 – Mantelleitung im Rohr in Wärmedämmung',
  B1: 'B1 – Aderleitungen im Rohr auf/in Wand',
  B2: 'B2 – Mantelleitung im Rohr auf/in Wand',
  C: 'C – direkt auf/in der Wand',
  E: 'E – frei in Luft',
};

function parseNum(s: string): number | undefined {
  const t = s.trim().replace(',', '.');
  if (!t) return undefined;
  const v = Number(t);
  return Number.isFinite(v) && v >= 0 ? v : undefined;
}

function withCurrent<T extends string | number>(list: T[], current: T | undefined): T[] {
  return current === undefined || list.includes(current) ? list : [...list, current].sort((a, b) => (a < b ? -1 : 1));
}

/** Phasenauswahl; bei einphasiger Versorgung nur L1 (eine abweichende Angabe bleibt sichtbar, damit sie korrigiert werden kann) */
function phaseOptions(phases: 1 | 3, c: Circuit): [string, string][] {
  const all: [string, string][] = [['L1', 'L1'], ['L2', 'L2'], ['L3', 'L3'], ['3p', 'Drehstrom']];
  if (phases === 3) return all;
  const cur = c.threePhase ? '3p' : c.phases[0];
  return all.filter(([v]) => v === 'L1' || v === cur);
}

// --- Feld-Bausteine -------------------------------------------------------------------

function field(label: string, control: string, wide: boolean | 'span2' = false) {
  const cls = wide === 'span2' ? ' span2' : wide ? ' wide' : '';
  return `<label class="ff${cls}"><span>${esc(label)}</span>${control}</label>`;
}

function select(f: string, options: [string | number, string][], value: string | number | undefined) {
  return `<select data-f="${f}">${options
    .map(([v, l]) => `<option value="${esc(String(v))}"${String(v) === String(value ?? '') ? ' selected' : ''}>${esc(l)}</option>`)
    .join('')}</select>`;
}

function numSelect(f: string, list: number[], value: number | undefined, unit: string, empty?: string) {
  const opts: [string | number, string][] = withCurrent(list, value).map((v) => [v, `${n(v)} ${unit}`]);
  return select(f, empty !== undefined ? [['', empty], ...opts] : opts, value);
}

function input(f: string, value: string, attrs = '') {
  return `<input data-f="${f}" value="${esc(value)}" ${attrs}/>`;
}

function seg(f: string, line: number, options: [string, string][], value: string) {
  return `<div class="seg" role="radiogroup">${options
    .map(
      ([v, l]) =>
        `<label><input type="radio" name="${f}-${line}" data-f="${f}" value="${v}"${v === value ? ' checked' : ''}/><span>${esc(l)}</span></label>`,
    )
    .join('')}</div>`;
}

function check(f: string, label: string, checked: boolean) {
  return `<label class="chk"><input type="checkbox" data-f="${f}"${checked ? ' checked' : ''}/> ${esc(label)}</label>`;
}

function cableFields(c: Cable | undefined, custom = false) {
  const type = c?.type ?? '';
  const other = custom || (!!type && !CABLE_TYPES.includes(type));
  const opts: [string, string][] = [['', 'keine Angabe'], ...CABLE_TYPES.map((t): [string, string] => [t, t]), [OTHER_CABLE, 'Andere …']];
  const typeControl = other
    ? select('ctype', opts, OTHER_CABLE) + input('ctype-x', type, 'placeholder="Leitungstyp, z.B. NHXH-J" autocomplete="off" spellcheck="false" class="fv-sub-input"')
    : select('ctype', opts, type);
  return (
    field('Leitungstyp', typeControl) +
    field('Adern', numSelect('cores', CORES, c?.cores ?? 3, 'Adern')) +
    field('Querschnitt', numSelect('cs', SECTIONS, c?.crossSection, 'mm²', 'keine Angabe'))
  );
}

function readCable(v: Record<string, string>): Cable | undefined {
  const cs = parseNum(v.cs ?? '');
  if (cs === undefined) return undefined;
  const type = (v.ctype === OTHER_CABLE ? (v['ctype-x'] ?? '') : (v.ctype ?? '')).trim().toUpperCase();
  return { type: type || undefined, cores: Number(v.cores) || 3, crossSection: cs };
}

function bmkField(bmk: string, explicit: boolean | undefined) {
  return field('BMK', input('bmk', explicit ? bmk : '', `placeholder="${esc(bmk)} (automatisch)" autocomplete="off" spellcheck="false"`));
}

function readBmk(v: string): { bmk?: string; bmkExplicit: boolean } {
  let t = v.trim().toUpperCase().replace(/\s+/g, '');
  if (!t) return { bmkExplicit: false };
  if (!t.startsWith('-')) t = '-' + t;
  return { bmk: t, bmkExplicit: true };
}

// --- Zusammenfassungen für die Zeilen ---------------------------------------------------

function cableText(c?: Cable) {
  return c ? `${c.type ? c.type + ' ' : ''}${c.cores}x${n(c.crossSection)}` : '';
}

function circuitSummary(c: Circuit): { title: string; details: string[] } {
  const title =
    c.kind === 'rcbo'
      ? `FI/LS ${c.characteristic}${n(c.ratedCurrent)} ${n(c.residualCurrent!)}mA Typ ${c.rcdType}`
      : c.kind === 'sicherung'
        ? `Sicherung ${c.characteristic} ${n(c.ratedCurrent)} A${c.fuseSize ? ' ' + c.fuseSize : ''}`
        : `LS ${c.characteristic}${n(c.ratedCurrent)}`;
  const details = [
    c.threePhase ? 'L1-L3' : (c.phases[0] ?? 'Phase?'),
    c.name ?? '',
    cableText(c.cable),
    c.length !== undefined ? `${n(c.length)} m` : '',
    c.power !== undefined ? `${n(c.power / 1000)} kW` : '',
    c.flags.has('ohne-rcd') ? 'ohne RCD' : '',
    c.target ? `→ ${c.target}` : '',
  ].filter(Boolean);
  return { title, details };
}

// --- Ansicht ---------------------------------------------------------------------------

export class FormView {
  openLine: number | undefined;
  /** Projektdaten auf- oder zugeklappt; undefined = automatisch (offen, solange Angaben fehlen) */
  projectDataOpen: boolean | undefined;
  private items = new Map<number, Item>();
  private focusAfterRender: { line?: number; f?: string; value?: string; act?: string } | undefined;
  /** Zeile, deren Leitungstyp gerade als „Andere …“ frei eingegeben wird */
  private customCable: number | undefined;

  constructor(
    private root: HTMLElement,
    private ctx: FormContext,
  ) {
    root.addEventListener('click', (ev) => this.onClick(ev));
    root.addEventListener('change', (ev) => this.onChange(ev));
    // „toggle“ steigt nicht auf, daher in der Capture-Phase
    root.addEventListener(
      'toggle',
      (ev) => {
        if ((ev.target as HTMLElement).classList?.contains('fv-meta')) this.projectDataOpen = (ev.target as HTMLDetailsElement).open;
      },
      true,
    );
    root.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && this.openLine !== undefined) {
        const line = this.openLine;
        this.openLine = undefined;
        this.focusAfterRender = { act: 'toggle', line };
        this.render();
      }
    });
  }

  /** Projektdaten aufklappen, hinscrollen und das erste leere Feld fokussieren. */
  showProjectData() {
    this.projectDataOpen = true;
    this.render();
    const meta = this.root.querySelector<HTMLElement>('.fv-meta');
    meta?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    const empty = [...(meta?.querySelectorAll<HTMLInputElement>('input[data-h]') ?? [])].find((i) => !i.value);
    (empty ?? meta?.querySelector<HTMLInputElement>('input[data-h]'))?.focus({ preventScroll: true });
  }

  has(line: number) {
    return this.items.has(line);
  }

  open(line: number) {
    this.openLine = line;
    this.render();
    this.root.querySelector(`.fv-row[data-line="${line}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  /** Merkt sich das fokussierte Feld, damit es nach dem Neuzeichnen wieder fokussiert wird. */
  rememberFocus(nextLine?: number) {
    const a = document.activeElement as HTMLElement | null;
    if (!a || !this.root.contains(a)) return;
    const holder = a.closest<HTMLElement>('[data-line]');
    const line = nextLine ?? (holder ? Number(holder.dataset.line) : undefined);
    if (a.dataset.f) this.focusAfterRender = { line, f: a.dataset.f, value: (a as HTMLInputElement).type === 'radio' ? (a as HTMLInputElement).value : undefined };
    else if (a.dataset.act) this.focusAfterRender = { line, act: a.dataset.act };
  }

  render() {
    const { diagnostics, plans } = this.ctx.result();
    const plan = this.ctx.plan();
    if (this.focusAfterRender === undefined) this.rememberFocus();
    this.items.clear();
    if (plan.net?.source === 'angegeben' && plan.net.line) this.items.set(plan.net.line, { kind: 'net', el: plan.net });
    if (plan.feed && !plan.feed.derived) this.items.set(plan.feed.line, { kind: 'feed', el: plan.feed });
    if (plan.mainSwitch) this.items.set(plan.mainSwitch.line, { kind: 'main', el: plan.mainSwitch });
    if (plan.mainFuse) this.items.set(plan.mainFuse.line, { kind: 'mainfuse', el: plan.mainFuse });
    for (const g of plan.groups) {
      if (g.kind === 'spd') this.items.set(g.line, { kind: 'spd', el: g });
      else if (g.kind === 'rcd') {
        this.items.set(g.line, { kind: 'rcd', el: g });
        for (const c of g.children) this.items.set(c.line, { kind: 'circuit', el: c, parent: g });
      } else this.items.set(g.line, { kind: 'circuit', el: g });
    }
    if (this.openLine !== undefined && !this.items.has(this.openLine) && this.openLine !== -1) this.openLine = undefined;

    const byLine = new Map<number, Diagnostic[]>();
    for (const d of diagnostics) if (d.line) byLine.set(d.line, [...(byLine.get(d.line) ?? []), d]);
    // Zeilen anderer Verteiler zeigt deren Ansicht
    const mine = (l: number) => plans.length === 1 || (l >= (plan.line ?? 0) && l <= Math.max(plan.lastLine, plan.line ?? 0)) || (plan.index === 0 && l < (plans[1]?.line ?? Infinity));
    const loose = diagnostics.filter((d) => d.line && d.severity === 'fehler' && !this.items.has(d.line) && !Object.values(plan.headerLines).includes(d.line) && mine(d.line));

    const h: string[] = [];
    if (loose.length) {
      h.push(`<div class="fv-banner"><strong>Diese Zeilen konnten nicht gelesen werden:</strong><ul>`);
      for (const d of loose) h.push(`<li>Zeile ${d.line}: ${esc(d.message)} <button type="button" class="link" data-act="text" data-line="${d.line}">im Text zeigen</button></li>`);
      h.push('</ul></div>');
    }

    h.push(this.renderHeader(plan, plans));
    h.push(this.renderDistributors(plans, plan, byLine));

    h.push('<h3 class="fv-h">Einspeisung</h3><div class="fv-list">');
    const net = netOf(plan);
    if (net.source === 'angegeben' && net.line) h.push(this.row(net.line, 0, `Netz ${net.form}`, '', [netSummary(net).split(' · ').slice(1).join(' · '), NETZFORM_INFO[net.form]], byLine, { del: true }));
    else {
      const why = net.source === 'übernommen' ? 'vom versorgenden Verteiler übernommen' : 'nicht angegeben, angenommen';
      h.push(`<div class="fv-row lvl-0 fv-derived">
        <div class="fv-main"><span class="fv-title">Netz ${esc(net.form)}</span>
        <span class="fv-details">${esc(netSummary(net).split(' · ').slice(1).join(' · '))} · ${esc(why)}</span></div>
        <span class="fv-tools"><button type="button" class="link" data-act="add-net">Netzform festlegen</button></span>
      </div>`);
    }
    if (plan.feed?.derived && plan.supply) {
      const from = plans[plan.supply.plan];
      const c = plan.supply.circuit;
      h.push(`<div class="fv-row lvl-0 fv-derived">
        <div class="fv-main"><span class="fv-title">Zuleitung aus ${esc(from.title ?? '')} ${esc(c.bmk)}</span>
        <span class="fv-details">${[cableText(plan.feed.cable), plan.feed.fuse ? `Vorsicherung ${fuseText(plan.feed)}` : '', 'aus dem Abgang übernommen'].filter(Boolean).map(esc).join(' · ')}</span></div>
        <span class="fv-tools"><button type="button" class="link" data-act="goto" data-v="${from.index}" data-line="${c.line}">Abgang öffnen</button></span>
      </div>`);
    } else if (plan.feed) h.push(this.row(plan.feed.line, 0, 'Zuleitung', '', [cableText(plan.feed.cable), plan.feed.source ? `von ${plan.feed.source}` : '', plan.feed.fuse ? `Vorsicherung ${fuseText(plan.feed)}` : ''], byLine, { del: true }));
    else h.push(`<button type="button" class="fv-add-inline" data-act="add-feed">+ Zuleitung</button>`);
    // Hauptsicherung und Hauptschalter in Textreihenfolge (oben = näher an der Zuleitung)
    const incoming: { line: number; html: (first: boolean, last: boolean) => string }[] = [];
    const both = !!plan.mainSwitch && !!plan.mainFuse;
    if (plan.mainSwitch) {
      const m = plan.mainSwitch;
      const title = m.neozed ? `Neozed-Lasttrennschalter ${n(m.ratedCurrent)} A` : `Hauptschalter ${n(m.ratedCurrent)} A`;
      const details = [`${m.poles}-polig`, m.neozed?.size ?? '', m.neozed?.fuse !== undefined ? `Einsatz ${m.neozed.fuseClass ?? 'gG'} ${n(m.neozed.fuse)} A` : ''];
      incoming.push({ line: m.line, html: (first, last) => this.row(m.line, 0, title, m.bmk, details, byLine, both ? { up: !first, down: !last, del: true } : { del: true }) });
    }
    if (plan.mainFuse) {
      const f = plan.mainFuse;
      incoming.push({ line: f.line, html: (first, last) => this.row(f.line, 0, `Hauptsicherung: ${mainFuseText(f)}`, f.bmk, [`${f.poles}-polig`], byLine, both ? { up: !first, down: !last, del: true } : { del: true }) });
    }
    incoming.sort((a, b) => a.line - b.line).forEach((d, i) => h.push(d.html(i === 0, i === incoming.length - 1)));
    if (!plan.mainSwitch || !plan.mainFuse) {
      h.push(`<div class="fv-addrow">${plan.mainFuse ? '' : '<button type="button" class="fv-add-inline" data-act="add-mainfuse">+ Hauptsicherung / LS</button>'}${plan.mainSwitch ? '' : '<button type="button" class="fv-add-inline" data-act="add-main">+ Hauptschalter</button>'}</div>`);
    }
    h.push('</div>');

    h.push('<h3 class="fv-h">Schutzgeräte und Stromkreise</h3><div class="fv-list">');
    const groups = plan.groups;
    groups.forEach((g, i) => {
      const move = { up: i > 0, down: i < groups.length - 1, del: true };
      if (g.kind === 'spd') h.push(this.row(g.line, 0, `Überspannungsschutz Typ ${g.spdType}`, g.bmk, [], byLine, move));
      else if (g.kind === 'rcd') {
        h.push(
          this.row(g.line, 0, `RCD ${n(g.ratedCurrent)} A ${n(g.residualCurrent)} mA Typ ${g.rcdType}`, g.bmk, [`${g.poles}-polig${g.phase ? ' ' + g.phase : ''}`, `${g.children.length} Stromkreis${g.children.length === 1 ? '' : 'e'}`], byLine, move, 'rcd'),
        );
        h.push('<div class="fv-children">');
        g.children.forEach((c, j) => {
          const s = circuitSummary(c);
          h.push(this.row(c.line, 1, s.title, c.bmk, s.details, byLine, { up: j > 0, down: j < g.children.length - 1, del: true }));
        });
        h.push(`<button type="button" class="fv-add-inline" data-act="add-ls" data-line="${g.line}">+ LS in ${esc(g.bmk)}</button></div>`);
      } else {
        const s = circuitSummary(g);
        h.push(this.row(g.line, 0, s.title, g.bmk, s.details, byLine, move));
      }
    });
    if (!groups.length) h.push('<p class="fv-empty">Noch keine Schutzgeräte. Lege unten einen RCD oder FI/LS an.</p>');
    h.push('</div>');

    const hasSpd = groups.some((g) => g.kind === 'spd');
    h.push(`<div class="fv-addbar">
      <button type="button" data-act="add-rcd">+ RCD mit LS</button>
      <button type="button" data-act="add-rcbo">+ FI/LS</button>
      <button type="button" data-act="add-ls-bus">+ LS ohne RCD</button>
      <button type="button" data-act="add-fuse">+ Sicherung</button>
      ${hasSpd ? '' : '<button type="button" data-act="add-spd">+ ÜSS</button>'}
    </div>`);

    this.root.innerHTML = h.join('');
    this.restoreFocus();
  }

  private restoreFocus() {
    const f = this.focusAfterRender;
    this.focusAfterRender = undefined;
    if (!f || f.line === undefined) return;
    let el: HTMLElement | null = null;
    if (f.f) {
      const scope = this.root.querySelector(f.line < 0 ? `[data-line="${f.line}"]` : `.fv-form[data-line="${f.line}"]`);
      el = scope?.querySelector<HTMLElement>(f.value !== undefined ? `[data-f="${f.f}"][value="${f.value}"]` : `[data-f="${f.f}"]`) ?? null;
    } else if (f.act) {
      el = this.root.querySelector<HTMLElement>(`[data-act="${f.act}"][data-line="${f.line}"]`) ?? this.root.querySelector<HTMLElement>(`[data-act="toggle"][data-line="${f.line}"]`);
    }
    el?.focus({ preventScroll: false });
  }

  private renderHeader(plan: Plan, plans: Plan[]) {
    const f = (key: HeaderKey, label: string, value: string, attrs = '', wide: boolean | 'span2' = false) =>
      field(label, `<input data-h="${key}" data-f="h-${key}" value="${esc(value)}" ${attrs}${IMPORTANT[key] && !value ? ' class="missing"' : ''}/>`, wide);
    const vaOpts: [string, string][] = [['', 'Standard (C)'], ...VERLEGEARTEN.map((v): [string, string] => [v, VA_LABEL[v]])];
    const values: Partial<Record<HeaderKey, string | undefined>> = { projekt: plan.project, anlage: plan.site, bearbeiter: plan.author };
    const missing = (Object.keys(IMPORTANT) as HeaderKey[]).filter((k) => !values[k]).map((k) => IMPORTANT[k]!);
    const open = this.projectDataOpen ?? missing.length > 0;
    const sub = [plan.site, plan.author, plan.date].filter(Boolean).join(' · ');
    const hint = missing.length ? `<span class="fv-meta-missing">${esc(missing.join(', '))} fehl${missing.length === 1 ? 't' : 'en'}</span>` : '';
    const mine = remembered('bearbeiter') || remembered('firma');
    return `<details class="fv-meta" data-line="-1"${open ? ' open' : ''}>
      <summary><span class="fv-meta-label">Projektdaten</span><span class="fv-meta-title">${esc(plan.project ?? 'Ohne Namen')}</span><span class="fv-meta-sub">${esc(sub)}</span>${hint}</summary>
      <div class="fv-grid">
        ${f('projekt', 'Projekt', plan.project ?? '', 'placeholder="z.B. Einfamilienhaus Muster"', 'span2')}
        ${f('anlage', 'Anlage (Adresse)', plan.site ?? '', 'placeholder="Straße, PLZ Ort"', 'span2')}
        ${f('örtlichkeit', plans.length > 1 ? 'Örtlichkeit (Vorgabe für alle Verteiler)' : 'Örtlichkeit', plan.location ?? '', 'placeholder="z.B. Keller, Technikraum"', 'span2')}
        ${f('auftraggeber', 'Auftraggeber', plan.client ?? '', 'placeholder="optional"')}
        ${f('bearbeiter', 'Bearbeiter', plan.author ?? '', 'placeholder="dein Name"')}
        ${f('firma', 'Firma', plan.company ?? '', 'placeholder="optional"')}
        ${f('datum', 'Datum', plan.date ?? '', 'placeholder="leer = heute"')}
        ${field('Verlegeart (Standard)', `<select data-h="verlegeart" data-f="h-verlegeart">${vaOpts
          .map(([v, l]) => `<option value="${v}"${(plan.headerLines.verlegeart ? plan.verlegeart : '') === v ? ' selected' : ''}>${esc(l)}</option>`)
          .join('')}</select>`)}
        <p class="fv-note wide">Bearbeiter und Firma merkt sich dieser Browser und trägt sie bei „Neu“ ein.${
          mine ? ` <button type="button" class="link" data-act="forget-person">Nicht mehr merken</button>` : ''
        }</p>
      </div>
    </details>`;
  }

  /** Auswahl der Verteiler, Name des gewählten und Verweis auf den versorgenden Abgang. */
  private renderDistributors(plans: Plan[], plan: Plan, byLine: Map<number, Diagnostic[]>) {
    const name = (p: Plan) => p.title ?? `Verteiler ${p.index + 1}`;
    const tabs = plans
      .map(
        (p) =>
          `<button type="button" data-act="select-v" data-v="${p.index}" data-line="-2" aria-pressed="${p === plan}">${esc(name(p))}</button>`,
      )
      .join('');
    const pick =
      plans.length > 1
        ? `<select class="fv-dist-select" data-sel="v" aria-label="Verteiler wählen">${plans
            .map((p) => `<option value="${p.index}"${p === plan ? ' selected' : ''}>${esc(name(p))}</option>`)
            .join('')}</select>`
        : '';
    const sup = plan.supply;
    const from = sup
      ? `<p class="fv-note fv-dist-note">Versorgt aus ${esc(name(plans[sup.plan]))} ${esc(sup.circuit.bmk)}${sup.circuit.name ? ` „${esc(sup.circuit.name)}“` : ''}. <button type="button" class="link" data-act="goto" data-v="${sup.plan}" data-line="${sup.circuit.line}">Abgang öffnen</button></p>`
      : plans.length > 1 && plan.index > 0
        ? '<p class="fv-note fv-dist-note">Wird dieser Verteiler aus einem anderen versorgt, dort beim Abgang „Versorgt Verteiler“ wählen.</p>'
        : '';
    const ds = plan.line !== undefined ? (byLine.get(plan.line) ?? []) : [];
    const diags = ds.length ? `<ul class="fv-diags">${ds.map((d) => `<li class="sev-${d.severity}"><span class="badge">${LABEL[d.severity]}</span>${esc(d.message)}</li>`).join('')}</ul>` : '';
    return `<section class="fv-dist" data-line="-2">
      <div class="fv-dist-bar">
        <span class="fv-meta-label">Verteiler${plans.length > 1 ? ` (${plans.length})` : ''}</span>
        <div class="fv-dist-tabs" role="group" aria-label="Verteiler">${tabs}</div>
        ${pick}
        <button type="button" class="fv-add-inline" data-act="add-v" data-line="-2">+ Verteiler</button>
      </div>
      ${diags}
      <div class="fv-grid">
        ${field('Name des Verteilers', `<input data-h="verteiler" data-f="h-verteiler" value="${esc(plan.title ?? '')}" placeholder="z.B. UV Erdgeschoss"${plan.title ? '' : ' class="missing"'}/>`, true)}
        ${
          plans.length > 1
            ? field(
                'Örtlichkeit dieses Verteilers',
                `<input data-loc="1" data-f="h-own-location" value="${esc(plan.ownLocation?.value ?? '')}" placeholder="${esc(plan.location ? `wie Projekt: ${plan.location}` : 'z.B. Obergeschoss, Flur')}"/>`,
                true,
              )
            : ''
        }
      </div>
      ${from}
      ${plans.length > 1 ? `<div class="fv-dist-foot"><button type="button" class="link danger" data-act="del-v" data-line="-2">Diesen Verteiler löschen</button></div>` : ''}
    </section>`;
  }

  private row(
    line: number,
    level: number,
    title: string,
    bmk: string,
    details: string[],
    byLine: Map<number, Diagnostic[]>,
    tools: { up?: boolean; down?: boolean; del?: boolean },
    cls = '',
  ) {
    const ds = (byLine.get(line) ?? []).sort((a, b) => RANK[a.severity] - RANK[b.severity]);
    const worst = ds[0]?.severity;
    const open = this.openLine === line;
    const badge = worst ? `<span class="fv-badge sev-${worst}" title="${ds.length} ${LABEL[worst]}">${ds.length}</span>` : '';
    const btn = (act: string, label: string, sym: string, enabled = true) =>
      `<button type="button" class="icon" data-act="${act}" data-line="${line}" title="${label}" aria-label="${label}"${enabled ? '' : ' disabled'}>${sym}</button>`;
    return `<div class="fv-row lvl-${level} ${cls}${open ? ' open' : ''}${worst ? ' has-' + worst : ''}" data-line="${line}">
      <button type="button" class="fv-main" data-act="toggle" data-line="${line}" aria-expanded="${open}">
        ${bmk ? `<span class="fv-bmk">${esc(bmk)}</span>` : ''}<span class="fv-title">${esc(title)}</span>${badge}
        <span class="fv-details">${details.filter(Boolean).map(esc).join(' · ')}</span>
      </button>
      <span class="fv-tools">
        ${tools.up !== undefined ? btn('up', 'Nach oben', '↑', tools.up) + btn('down', 'Nach unten', '↓', tools.down) : ''}
        ${tools.del ? btn('del', 'Löschen', '✕') : ''}
      </span>
    </div>${open ? this.renderForm(line, ds) : ''}`;
  }

  private renderForm(line: number, ds: Diagnostic[]) {
    const item = this.items.get(line)!;
    const { plans } = this.ctx.result();
    const plan = this.ctx.plan();
    let body = '';
    switch (item.kind) {
      case 'net': {
        const nt = item.el;
        body =
          field('Netzform', select('form', NETZFORMEN.map((f): [string, string] => [f, `${f} – ${NETZFORM_INFO[f]}`]), nt.form), true) +
          field('Versorgung', seg('phases', line, [['3', 'Drehstrom 400/230 V'], ['1', 'Wechselstrom 230 V']], String(nt.phases)), 'span2') +
          (nt.form === 'TT'
            ? field('Erdungswiderstand RA', input('ra', nt.earthResistance !== undefined ? n(nt.earthResistance) : '', 'inputmode="decimal" placeholder="z.B. 30"') + '<em>Ω</em>')
            : '');
        break;
      }
      case 'feed': {
        const f = item.el;
        body = cableFields(f.cable, this.customCable === line) + field('Herkunft', input('source', f.source ?? '', 'placeholder="z.B. Zählerschrank"')) + field('Vorsicherung', numSelect('fuse', FUSES, f.fuse, 'A', 'keine Angabe')) +
          field('Betriebsklasse', select('fclass', [['', 'keine Angabe'], ...FUSE_CLASSES], f.fuseClass ?? '')) +
          field('Bauform', select('fsize', FUSE_SIZE_OPTS, f.fuseSize ?? ''));
        break;
      }
      case 'mainfuse': {
        const m = item.el;
        const fuse = m.kind === 'sicherung';
        body =
          field('Art', seg('mfkind', line, [['sicherung', 'Schmelzsicherung'], ['ls', 'LS / SLS']], m.kind), 'span2') +
          (fuse
            ? field('Betriebsklasse', seg('char', line, FUSE_CLASSES, m.characteristic)) + field('Bauform', select('fsize', FUSE_SIZE_OPTS, m.fuseSize ?? ''))
            : field('Charakteristik', seg('char', line, MAIN_CHARS, m.characteristic), 'span2')) +
          field('Nennstrom', numSelect('current', fuse ? FUSE_CURRENTS : MAIN_LS_CURRENTS, m.ratedCurrent, 'A')) +
          field('Polzahl', seg('poles', line, [['1', '1-polig'], ['3', '3-polig'], ['4', '4-polig']], String(m.poles))) +
          bmkField(m.bmk, m.bmkExplicit);
        break;
      }
      case 'main': {
        const m = item.el;
        const nz = m.neozed;
        body =
          field('Art', seg('mskind', line, [['lts', 'Lasttrennschalter'], ['neozed', 'Neozed-Lasttrennschalter']], nz ? 'neozed' : 'lts'), 'span2') +
          field('Nennstrom', numSelect('current', MAIN_CURRENTS, m.ratedCurrent, 'A')) +
          field('Polzahl', seg('poles', line, [['2', '2-polig'], ['3', '3-polig'], ['4', '4-polig']], String(m.poles))) +
          (nz
            ? field('Bauform', select('fsize', NEOZED_SIZES, nz.size ?? '')) +
              field('Einsatz', seg('fclass', line, FUSE_CLASSES, nz.fuseClass ?? 'gG')) +
              field('Einsatz Nennstrom', numSelect('fuse', FUSE_CURRENTS.filter((c) => c <= (nz.size ? FUSE_SIZE_MAX[nz.size] : 100)), nz.fuse, 'A', 'keine Angabe'))
            : '') +
          bmkField(m.bmk, m.bmkExplicit);
        break;
      }
      case 'spd': {
        const s = item.el;
        body = field('Typ', seg('spdtype', line, [['1', 'Typ 1'], ['1+2', 'Typ 1+2'], ['2', 'Typ 2'], ['3', 'Typ 3']], s.spdType), 'span2') + bmkField(s.bmk, s.bmkExplicit);
        break;
      }
      case 'rcd': {
        const r = item.el;
        body =
          field('Bemessungsstrom', numSelect('current', RCD_CURRENTS, r.ratedCurrent, 'A')) +
          field('Fehlerstrom', numSelect('residual', RESIDUALS, r.residualCurrent, 'mA')) +
          field('Typ', select('rcdtype', RCD_TYPES, r.rcdType)) +
          field('Polzahl', seg('poles', line, [['2', '2-polig'], ['4', '4-polig']], String(r.poles))) +
          (r.poles === 2 ? field('Phase', seg('phase', line, [['', 'offen'], ['L1', 'L1'], ['L2', 'L2'], ['L3', 'L3']], r.phase ?? ''), 'span2') : '') +
          bmkField(r.bmk, r.bmkExplicit);
        break;
      }
      case 'circuit': {
        const c = item.el;
        const rcds = plan.groups.filter((g): g is Rcd => g.kind === 'rcd');
        const parentOpts: [string, string][] = [
          ['', 'Sammelschiene (ohne RCD)'],
          ...rcds.map((r): [string, string] => [String(r.line), `${r.bmk} RCD ${n(r.ratedCurrent)} A ${n(r.residualCurrent)} mA Typ ${r.rcdType}`]),
        ];
        const others = plans.filter((p) => p !== plan && p.title).map((p): [string, string] => [p.title!, p.title!]);
        if (c.target && !others.some(([v]) => v === c.target)) others.push([c.target, `${c.target} (gibt es nicht)`]);
        body =
          field('Bezeichnung', input('name', c.name ?? '', 'placeholder="z.B. Küche Steckdosen"'), true) +
          (others.length ? field('Versorgt Verteiler', select('target', [['', 'keinen (Endstromkreis)'], ...others], c.target ?? ''), true) : '') +
          (c.kind !== 'rcbo' ? field('Hängt an', select('parent', parentOpts, item.parent ? String(item.parent.line) : ''), true) : '') +
          (c.kind === 'sicherung'
            ? field('Betriebsklasse', seg('char', line, FUSE_CLASSES, c.characteristic)) +
              field('Bauform', select('fsize', FUSE_SIZE_OPTS, c.fuseSize ?? '')) +
              field('Nennstrom', numSelect('current', FUSE_CURRENTS, c.ratedCurrent, 'A'))
            : field('Charakteristik', seg('char', line, CHARS, c.characteristic), 'span2') + field('Nennstrom', numSelect('current', LS_CURRENTS, c.ratedCurrent, 'A'))) +
          (c.kind === 'rcbo' ? field('Fehlerstrom', numSelect('residual', RESIDUALS, c.residualCurrent, 'mA')) + field('Typ', select('rcdtype', RCD_TYPES, c.rcdType)) : '') +
          field('Phase', seg('phase', line, phaseOptions(netOf(plan).phases, c), c.threePhase ? '3p' : (c.phases[0] ?? '')), 'span2') +
          cableFields(c.cable, this.customCable === line) +
          field('Länge', input('length', c.length !== undefined ? n(c.length) : '', 'inputmode="decimal"') + '<em>m</em>') +
          field('Leistung', input('power', c.power !== undefined ? n(c.power / 1000) : '', 'inputmode="decimal"') + '<em>kW</em>') +
          field('Verlegeart', select('va', [['', `wie Plan (${plan.verlegeart})`], ...VERLEGEARTEN.map((v): [string, string] => [v, VA_LABEL[v]])], c.verlegeart ?? ''), true) +
          `<div class="ff wide chks">${check('ohne-rcd', 'bewusst ohne RCD', c.flags.has('ohne-rcd'))}${check('wallbox', 'Ladepunkt / Wallbox', c.flags.has('wallbox'))}${check('dc-erkennung', 'Wallbox mit 6-mA-DC-Erkennung', c.flags.has('dc-erkennung'))}</div>` +
          bmkField(c.bmk, c.bmkExplicit);
        break;
      }
    }
    const parseErrors = ds.some((d) => d.severity === 'fehler' && /Unbekannt|Mehrere Texte/.test(d.message));
    return `<div class="fv-form" data-line="${line}">
      ${ds.length ? `<ul class="fv-diags">${ds.map((d) => `<li class="sev-${d.severity}"><span class="badge">${LABEL[d.severity]}</span>${esc(d.message)}</li>`).join('')}</ul>` : ''}
      ${parseErrors ? `<p class="fv-warn">Die Zeile enthält Angaben, die das Formular nicht kennt. Eine Änderung hier entfernt sie. <button type="button" class="link" data-act="text" data-line="${line}">Im Text bearbeiten</button></p>` : ''}
      <div class="fv-grid">${body}</div>
      <div class="fv-form-foot"><button type="button" class="link" data-act="text" data-line="${line}">Zeile ${line} im Text zeigen</button><button type="button" data-act="toggle" data-line="${line}">Fertig</button></div>
    </div>`;
  }

  // --- Ereignisse -------------------------------------------------------------------------

  private values(form: Element): Record<string, string> {
    const v: Record<string, string> = {};
    form.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-f]').forEach((el) => {
      if (el instanceof HTMLInputElement && el.type === 'radio') {
        if (el.checked) v[el.dataset.f!] = el.value;
      } else if (el instanceof HTMLInputElement && el.type === 'checkbox') v[el.dataset.f!] = el.checked ? '1' : '';
      else v[el.dataset.f!] = el.value;
    });
    return v;
  }

  private onChange(ev: Event) {
    const target = ev.target as HTMLElement;
    const src = this.ctx.source();
    const plan = this.ctx.plan();

    if (target.dataset.f === 'ctype' && (target as HTMLSelectElement).value === OTHER_CABLE) {
      const form = target.closest<HTMLElement>('.fv-form');
      this.customCable = Number(form?.dataset.line);
      this.focusAfterRender = { line: this.customCable, f: 'ctype-x' };
      this.render();
      return;
    }
    if (target.dataset.f === 'ctype') this.customCable = undefined;
    if (target.dataset.sel === 'v') {
      this.openLine = undefined;
      this.ctx.select(Number((target as HTMLSelectElement).value));
      return;
    }
    if (target.dataset.loc) {
      const value = (target as HTMLInputElement).value;
      this.deferApply(() => setOwnLocation(this.ctx.source(), this.ctx.plan(), value), -2);
      return;
    }
    if (target.dataset.h) {
      const key = target.dataset.h as HeaderKey;
      if (key === 'bearbeiter' || key === 'firma') remember(key, (target as HTMLInputElement).value);
      const value = (target as HTMLInputElement).value;
      // erst beim Übernehmen berechnen: schnell nacheinander geänderte Felder überschreiben sich sonst
      if (key === 'verteiler') {
        if (!value.trim() && this.ctx.result().plans.length > 1) this.ctx.toast('Bei mehreren Verteilern braucht jeder einen Namen', false);
        this.deferApply(() => renameDistributor(this.ctx.source(), this.ctx.result().plans, this.ctx.plan(), value), -2);
      } else this.deferApply(() => setHeader(this.ctx.source(), this.ctx.plan(), key, value), -1);
      return;
    }

    const form = target.closest<HTMLElement>('.fv-form');
    if (!form) return;
    const line = Number(form.dataset.line);
    const item = this.items.get(line);
    if (!item) return;
    const v = this.values(form);

    switch (item.kind) {
      case 'net': {
        const nt = { form: v.form as Netzform, phases: v.phases === '1' ? 1 : 3, earthResistance: v.form === 'TT' ? parseNum(v.ra ?? '') : undefined } as const;
        this.deferApply(replaceLine(src, line, netLine(nt)), line);
        break;
      }
      case 'feed': {
        const f: Omit<Feed, 'line'> = { cable: readCable(v), source: v.source.trim() || undefined, fuse: parseNum(v.fuse), fuseClass: v.fclass || undefined, fuseSize: v.fsize || undefined };
        this.deferApply(replaceLine(src, line, feedLine(f)), line);
        break;
      }
      case 'mainfuse': {
        const old = item.el;
        const kind = v.mfkind === 'ls' ? 'ls' : 'sicherung';
        // Beim Wechsel der Art passende Charakteristik vorgeben
        const characteristic = kind === old.kind ? v.char : kind === 'ls' ? 'E' : 'gG';
        const m: MainFuse = {
          ...old,
          kind,
          characteristic,
          ratedCurrent: Number(v.current),
          poles: Number(v.poles),
          polesExplicit: true,
          fuseSize: kind === 'sicherung' ? v.fsize || undefined : undefined,
          ...readBmk(v.bmk),
        } as MainFuse;
        this.deferApply(replaceLine(src, line, mainFuseLine(m)), line);
        break;
      }
      case 'main': {
        const neozed = v.mskind === 'neozed';
        const old = item.el;
        const size = neozed ? (old.neozed ? v.fsize || undefined : 'D02') : undefined;
        // Wechsel auf Neozed: Bemessungsstrom der Bauform, Einsatz bleibt offen
        const rated = neozed && !old.neozed && size ? FUSE_SIZE_MAX[size] : Number(v.current);
        const fuse = neozed && old.neozed ? parseNum(v.fuse ?? '') : undefined;
        const m: MainSwitch = {
          ...old,
          ratedCurrent: rated,
          poles: Number(v.poles),
          neozed: neozed ? { size, ...(fuse !== undefined ? { fuseClass: v.fclass || 'gG', fuse } : {}) } : undefined,
          ...readBmk(v.bmk),
        } as MainSwitch;
        this.deferApply(replaceLine(src, line, mainSwitchLine(m)), line);
        break;
      }
      case 'spd': {
        const s: Spd = { ...item.el, spdType: v.spdtype, ...readBmk(v.bmk) } as Spd;
        this.deferApply(replaceLine(src, line, spdLine(s)), line);
        break;
      }
      case 'rcd': {
        const poles = Number(v.poles) === 2 ? 2 : 4;
        const r: Rcd = {
          ...item.el,
          ratedCurrent: Number(v.current),
          residualCurrent: Number(v.residual),
          rcdType: v.rcdtype as RcdType,
          poles,
          phase: poles === 2 ? ((v.phase || undefined) as Phase | undefined) : undefined,
          ...readBmk(v.bmk),
        } as Rcd;
        this.deferApply(replaceLine(src, line, rcdLine(r)), line);
        break;
      }
      case 'circuit': {
        const old = item.el;
        const flags = new Set<string>();
        for (const f of ['ohne-rcd', 'wallbox', 'dc-erkennung']) if (v[f]) flags.add(f);
        const threePhase = v.phase === '3p';
        const c: Circuit = {
          ...old,
          name: v.name.trim() || undefined,
          characteristic: v.char,
          ratedCurrent: Number(v.current),
          residualCurrent: old.kind === 'rcbo' ? Number(v.residual) : undefined,
          rcdType: old.kind === 'rcbo' ? (v.rcdtype as RcdType) : undefined,
          fuseSize: old.kind === 'sicherung' ? v.fsize || undefined : undefined,
          threePhase,
          phases: threePhase ? ['L1', 'L2', 'L3'] : v.phase ? [v.phase as Phase] : [],
          cable: readCable(v),
          length: parseNum(v.length),
          power: parseNum(v.power) !== undefined ? parseNum(v.power)! * 1000 : undefined,
          verlegeart: (v.va || undefined) as Verlegeart | undefined,
          flags,
          target: v.target !== undefined ? v.target || undefined : old.target,
          ...readBmk(v.bmk),
        } as Circuit;
        // Phase eines 2-poligen RCD: nicht explizit übernehmen, wenn sie nur geerbt war
        if (old.kind !== 'rcbo' && 'parent' in v) {
          const target = v.parent ? (plan.groups.find((g) => g.kind === 'rcd' && g.line === Number(v.parent)) as Rcd) : undefined;
          if (target !== item.parent) {
            this.deferApply(moveCircuit(src, plan, c, target), undefined, true);
            return;
          }
        }
        this.deferApply(replaceLine(src, line, circuitLine(c, item.parent)), line);
        break;
      }
    }
  }

  /** Erst übernehmen, wenn der Fokus (z.B. per Tab) zum nächsten Feld gewandert ist. */
  private deferApply(editOrFn: EditResult | (() => EditResult), focusLine: number | undefined, followLine = false) {
    setTimeout(() => {
      const edit = typeof editOrFn === 'function' ? editOrFn() : editOrFn;
      this.rememberFocus(followLine ? edit.line : focusLine);
      if (followLine && edit.line) this.openLine = edit.line;
      this.ctx.apply(edit, true);
    }, 0);
  }

  private onClick(ev: MouseEvent) {
    const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('button[data-act]');
    if (!btn) return;
    const act = btn.dataset.act!;
    const line = Number(btn.dataset.line);
    const src = this.ctx.source();
    const { plans } = this.ctx.result();
    const plan = this.ctx.plan();
    const item = this.items.get(line);
    const newCircuit = (kind: Circuit['kind'], phase?: Phase) =>
      [kind, kind === 'sicherung' ? 'gG 16A' : 'B16', ...(kind === 'rcbo' ? ['30mA', 'typ A'] : []), ...(phase ? [phase] : []), '"Neuer Stromkreis"', 'NYM-J 3x2,5'].join(' ');

    const go = (edit: EditResult, open: number | undefined, focusAct?: string) => {
      this.openLine = open;
      this.focusAfterRender = focusAct ? { act: focusAct, line: open ?? edit.line } : open !== undefined ? { line: open, f: 'name' } : undefined;
      this.ctx.apply(edit);
    };

    switch (act) {
      case 'forget-person':
        forget();
        this.ctx.toast('Bearbeiter und Firma werden nicht mehr gemerkt', false);
        this.render();
        return;
      case 'select-v':
        this.openLine = undefined;
        this.focusAfterRender = { act: 'select-v', line: -2 };
        this.ctx.select(Number(btn.dataset.v));
        return;
      case 'goto':
        this.ctx.select(Number(btn.dataset.v), false);
        this.open(line);
        return;
      case 'add-v': {
        const name = newDistributorName(plans);
        const r = addDistributor(src, plans, name, NEW_DISTRIBUTOR);
        this.openLine = undefined;
        this.ctx.select(plans.length, false);
        this.focusAfterRender = { line: -2, f: 'h-verteiler' };
        this.ctx.apply(r);
        this.root.querySelector<HTMLInputElement>('[data-f="h-verteiler"]')?.select();
        this.root.querySelector('.fv-dist')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
        this.ctx.toast(`Verteiler „${name}“ angelegt`, true);
        return;
      }
      case 'del-v': {
        if (plans.length < 2) return;
        const name = plan.title ?? `Verteiler ${plan.index + 1}`;
        this.openLine = undefined;
        this.ctx.select(Math.max(0, plan.index - 1), false);
        this.ctx.apply(deleteDistributor(src, plans, plan));
        this.ctx.toast(`Verteiler „${name}“ gelöscht`, true);
        return;
      }
      case 'toggle':
        this.openLine = this.openLine === line ? undefined : line;
        this.focusAfterRender = { act: 'toggle', line };
        this.render();
        if (this.openLine !== undefined) {
          const first = this.root.querySelector<HTMLElement>(`.fv-form[data-line="${line}"] [data-f]`);
          first?.focus({ preventScroll: true });
          this.root.querySelector(`.fv-form[data-line="${line}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
        return;
      case 'text':
        this.ctx.showInText(line);
        return;
      case 'up':
      case 'down': {
        if (!item || item.kind === 'feed' || item.kind === 'net') return;
        if (item.kind === 'main' || item.kind === 'mainfuse') {
          const other = item.kind === 'main' ? plan.mainFuse : plan.mainSwitch;
          if (!other) return;
          const r = swapLines(src, line, other.line);
          this.openLine = this.openLine === line ? other.line : undefined;
          this.focusAfterRender = { act, line: other.line };
          this.ctx.apply(r, true);
          return;
        }
        const r = moveElement(src, plan, item.el as Group, act === 'up' ? -1 : 1);
        this.openLine = this.openLine === line ? r.line : undefined;
        this.focusAfterRender = { act, line: r.line };
        this.ctx.apply(r, true);
        return;
      }
      case 'del': {
        if (!item) return;
        const label =
          item.kind === 'net' ? 'Netzangabe' : item.kind === 'feed' ? 'Zuleitung' : item.kind === 'main' ? 'Hauptschalter' : item.kind === 'mainfuse' ? 'Hauptsicherung' : item.kind === 'circuit' ? `${item.el.bmk}${item.el.name ? ' ' + item.el.name : ''}` : item.el.bmk;
        const what = item.kind === 'rcd' && item.el.children.length ? `${label} mit ${item.el.children.length} Stromkreis${item.el.children.length > 1 ? 'en' : ''}` : label;
        this.openLine = undefined;
        this.ctx.apply(deleteElement(src, item.kind === 'net' ? { line: item.el.line! } : item.kind === 'feed' || item.kind === 'main' || item.kind === 'mainfuse' ? item.el : (item.el as Group)));
        this.ctx.toast(`${what} gelöscht`, true);
        return;
      }
      case 'add-ls': {
        const rcd = plan.groups.find((g): g is Rcd => g.kind === 'rcd' && g.line === line);
        if (!rcd) return;
        const phase = rcd.poles === 2 && rcd.phase ? undefined : suggestPhase(plan);
        const r = addToRcd(src, rcd, newCircuit('ls', phase));
        go(r, r.line);
        return;
      }
      case 'add-rcd': {
        const r = appendGroup(src, [netOf(plan).phases === 1 ? 'rcd 40A 30mA typ A 2p:' : 'rcd 40A 30mA typ A 4p:', '  ' + newCircuit('ls', suggestPhase(plan))], plan.lastLine);
        go(r, r.line! + 1);
        return;
      }
      case 'add-rcbo': {
        const r = appendGroup(src, [newCircuit('rcbo', suggestPhase(plan))], plan.lastLine);
        go(r, r.line);
        return;
      }
      case 'add-fuse': {
        const r = appendGroup(src, [newCircuit('sicherung', suggestPhase(plan))], plan.lastLine);
        go(r, r.line);
        return;
      }
      case 'add-ls-bus': {
        const r = appendGroup(src, [newCircuit('ls', suggestPhase(plan))], plan.lastLine);
        go(r, r.line);
        return;
      }
      case 'add-spd': {
        const r = insertLines(src, feedInsertPoint(plan), ['üss typ 2']);
        go(r, undefined, 'toggle');
        return;
      }
      case 'add-feed': {
        const firstIncoming = Math.min(plan.mainSwitch?.line ?? Infinity, plan.mainFuse?.line ?? Infinity);
        const after = firstIncoming !== Infinity ? firstIncoming - 1 : feedInsertPoint(plan);
        const r = insertLines(src, after, ['zuleitung NYM-J 5x10 35A']);
        this.openLine = r.line;
        this.ctx.apply(r);
        return;
      }
      case 'add-net': {
        const cur = netOf(plan);
        const r = setNet(src, plan, { form: cur.form, phases: cur.phases, earthResistance: cur.earthResistance });
        this.openLine = r.line;
        this.ctx.apply(r);
        return;
      }
      case 'add-mainfuse': {
        // vor den Hauptschalter, sonst ans Ende der Einspeisung
        const after = plan.mainSwitch ? plan.mainSwitch.line - 1 : feedInsertPoint(plan);
        // Nennstrom so wählen, dass die Vorsicherung selektiv bleibt (gG zu gG: Faktor 1,6)
        const limit = plan.feed?.fuse !== undefined ? plan.feed.fuse / 1.6 : 35;
        const current = [...FUSE_CURRENTS].reverse().find((c) => c <= limit) ?? FUSE_CURRENTS[0];
        const r = insertLines(src, after, [`hauptsicherung gG ${current}A ${netOf(plan).phases === 1 ? '1p' : '3p'} D02`]);
        this.openLine = r.line;
        this.ctx.apply(r);
        return;
      }
      case 'add-main': {
        // hinter die Zuleitung bzw. eine vorhandene Hauptsicherung
        const after = plan.mainFuse ? plan.mainFuse.line : plan.feed && !plan.feed.derived ? plan.feed.line : feedInsertPoint(plan);
        const r = insertLines(src, after, [netOf(plan).phases === 1 ? 'hauptschalter 63A 2p' : 'hauptschalter 63A 3p']);
        this.openLine = r.line;
        this.ctx.apply(r);
        return;
      }
    }
  }
}
