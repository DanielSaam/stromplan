/// <reference types="vite/client" />
import example from '../../beispiele/einfamilienhaus.strom?raw';
import { billOfMaterials, circuitList, compile, formatNumber, MAX_UNBALANCE, parse, phaseLoads, planAtLine, spaceRequirement } from '../core/index';
import type { CompileResult, Diagnostic, EditResult } from '../core/index';
import { FormView } from './form';
import { remembered } from './person';
import { fileBaseName, PlanStore, planName, type KeyValueStore } from './store';
import { abgleichen, KonfliktFehler, ORDNER_STD, ordnerVon, pruefeGitea, speicherFuer, type PlanSatz, type SyncEinstellung } from '../core/sync';
import { istOffen, ladeSync, planSyncApp, setzeOffen, speichereSync, vergissStand, vorschlagAusAnderenApps } from './abgleich';

const VIEW_KEY = 'stromplan.view';
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const source = $<HTMLTextAreaElement>('source');
const gutter = $<HTMLPreElement>('gutter');
const planEl = $<HTMLDivElement>('plan');
let last: CompileResult | undefined;
/** Gewählter Verteiler (Index im Projekt) für Formular, Planansicht und Listen */
let current = 0;
/** Verteilerübersicht statt der Planblätter des gewählten Verteilers anzeigen */
let showOverview = false;

// localStorage kann in eingebetteten Umgebungen gesperrt sein
function load(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function save(text: string, key: string) {
  try {
    localStorage.setItem(key, text);
  } catch {
    /* ohne Speicher weiterarbeiten */
  }
}

// --- Pläne im Gerät -----------------------------------------------------------------------
function browserStorage(): KeyValueStore {
  try {
    if (localStorage) return localStorage;
  } catch {
    /* gesperrt: unten nur im Arbeitsspeicher */
  }
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}
const kv = browserStorage();
const store = new PlanStore(kv, (text) => {
  const { plan, plans } = parse(text);
  const name = planName(plan.project, plans.length > 1 ? `${plans.length} Verteiler` : plan.title);
  return { name, ...(plan.site ? { site: plan.site } : {}) };
});
let currentId = '';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const LABEL = { fehler: 'Fehler', warnung: 'Warnung', hinweis: 'Hinweis' } as const;

function today() {
  return new Date().toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function table(el: HTMLTableElement, head: string[], rows: (string | number)[][], rowAttrs?: (i: number) => string) {
  el.innerHTML =
    `<thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>` +
    `<tbody>${rows.map((r, i) => `<tr ${rowAttrs?.(i) ?? ''}>${r.map((c) => `<td>${esc(String(c))}</td>`).join('')}</tr>`).join('')}</tbody>`;
}

function updateGutter(diags: Diagnostic[]) {
  const n = source.value.split('\n').length;
  const worst = new Map<number, Diagnostic['severity']>();
  const rank = { fehler: 0, warnung: 1, hinweis: 2 };
  for (const d of diags) {
    if (!d.line) continue;
    const cur = worst.get(d.line);
    if (!cur || rank[d.severity] < rank[cur]) worst.set(d.line, d.severity);
  }
  let html = '';
  for (let i = 1; i <= n; i++) {
    const s = worst.get(i);
    html += s ? `<span class="mark-${s}" title="${LABEL[s]}">${i}</span>\n` : `${i}\n`;
  }
  gutter.innerHTML = html;
  gutter.scrollTop = source.scrollTop;
}

function jumpToLine(line: number) {
  const lines = source.value.split('\n');
  const start = lines.slice(0, line - 1).reduce((s, l) => s + l.length + 1, 0);
  source.focus();
  source.setSelectionRange(start, start + lines[line - 1].length);
  const lh = parseFloat(getComputedStyle(source).lineHeight);
  source.scrollTop = Math.max(0, (line - 4) * lh);
}

function update() {
  const text = source.value;
  store.update(currentId, text);
  updatePlanSwitch();
  last = compile(text, { date: today(), link: planLink });
  const { plans, diagnostics, planSheets, sheets } = last;
  current = Math.min(current, plans.length - 1);
  const plan = plans[current];

  if (!last.overview) showOverview = false;
  planEl.innerHTML = showOverview ? last.overview! : last.byPlan[current].plan.join('');
  renderPlanPick();
  if (previewOpen()) $('print-stage').innerHTML = previewSheets(planSheets);
  $('print-pages').innerHTML = sheets.map((s) => `<div class="print-page">${s}</div>`).join('');
  updateGutter(diagnostics);
  if (view === 'form') formView.render();

  // Prüfung
  const count = (s: Diagnostic['severity']) => diagnostics.filter((d) => d.severity === s).length;
  const [e, w, h] = [count('fehler'), count('warnung'), count('hinweis')];
  $('summary').innerHTML =
    e + w + h === 0
      ? '<span class="ok">keine Auffälligkeiten</span>'
      : [e && `<span class="sev-fehler">${e} Fehler</span>`, w && `<span class="sev-warnung">${w} Warnung${w > 1 ? 'en' : ''}</span>`, h && `<span class="sev-hinweis">${h} Hinweis${h > 1 ? 'e' : ''}</span>`]
          .filter(Boolean)
          .join(' · ');
  // Zähler am Umschalter „Plan & Prüfung“ (schmale Bildschirme)
  const badge = $('pane-badge');
  badge.hidden = e + w === 0;
  badge.textContent = String(e + w);
  badge.className = `pane-badge ${e ? 'sev-fehler' : 'sev-warnung'}`;
  $('diagnostics').innerHTML = diagnostics
    .map(
      (d) =>
        `<li class="sev-${d.severity}"${d.line ? ` data-line="${d.line}"` : ''}><span class="badge">${LABEL[d.severity]}</span>` +
        `${d.line ? `<span class="line">Zeile ${d.line}</span>` : ''}<span>${esc(d.message)}</span></li>`,
    )
    .join('');

  // Listen gelten für den gewählten Verteiler
  document.querySelectorAll('.rep-v').forEach((el) => (el.textContent = plans.length > 1 ? `– ${plan.title ?? `Verteiler ${current + 1}`}` : ''));

  // Phasenbelastung
  const loads = phaseLoads(plan);
  const hasPower = loads.some((l) => l.power > 0);
  const max = Math.max(...loads.map((l) => l.power));
  table(
    $('phases'),
    ['Phase', 'Kreise', 'Leistung', ''],
    loads.map((l) => [l.phase, l.circuits, hasPower ? `${formatNumber(l.power / 1000)} kW` : '–', '']),
  );
  // Balken für die Leistung
  if (hasPower) {
    const scale = Math.max(max, MAX_UNBALANCE);
    $('phases').querySelectorAll('tbody tr').forEach((tr, i) => {
      tr.lastElementChild!.innerHTML = `<div class="bar" style="width:${(loads[i].power / scale) * 100}%"></div>`;
    });
  }

  // Stromkreisliste
  const rows = circuitList(plan);
  table(
    $('circuits'),
    ['BMK', 'Stromkreis', 'Schutz', 'RCD', 'Phase', 'Leitung', 'Länge', 'Leistung', 'ΔU'],
    rows.map((r) => [r.bmk, r.name, r.protection, r.rcd, r.phase, r.cable, r.length, r.power, r.voltageDrop]),
    (i) => `data-line="${rows[i].line}"`,
  );

  // Stückliste
  const bom = billOfMaterials(plan);
  table(
    $('bom'),
    ['Anzahl', 'Gerät', 'TE je Gerät'],
    bom.map((b) => [b.count, b.description, b.te]),
  );
  const space = spaceRequirement(plan);
  $('space').textContent = space.te
    ? `Platzbedarf: ${space.te} TE, also ${space.rows} Reihe${space.rows > 1 ? 'n' : ''} à 12 TE (Richtwerte, ohne Reserve und Klemmen).`
    : '';
}

// --- Verlauf (Rückgängig / Wiederholen) ---------------------------------------------
// Schnappschüsse des Textes. Tippen im Textfeld wird zu Schritten zusammengefasst.
const undoStack: string[] = [];
const redoStack: string[] = [];
let committed = '';
let lastTyping = 0;

function pushHistory(previous: string) {
  if (undoStack[undoStack.length - 1] === previous) return;
  undoStack.push(previous);
  if (undoStack.length > 200) undoStack.shift();
  redoStack.length = 0;
  updateHistoryButtons();
}

function updateHistoryButtons() {
  $<HTMLButtonElement>('btn-undo').disabled = !undoStack.length;
  $<HTMLButtonElement>('btn-redo').disabled = !redoStack.length;
}

/** Neuen Text übernehmen, als ein Rückgängig-Schritt. */
function applySource(text: string) {
  if (text === source.value) return;
  pushHistory(source.value);
  source.value = text;
  committed = text;
  update();
}

function undo() {
  const prev = undoStack.pop();
  if (prev === undefined) return;
  redoStack.push(source.value);
  source.value = committed = prev;
  update();
  updateHistoryButtons();
}

function redo() {
  const next = redoStack.pop();
  if (next === undefined) return;
  undoStack.push(source.value);
  source.value = committed = next;
  update();
  updateHistoryButtons();
}

let timer: number | undefined;
source.addEventListener('input', () => {
  const now = Date.now();
  if (now - lastTyping > 1500) pushHistory(committed);
  lastTyping = now;
  clearTimeout(timer);
  timer = window.setTimeout(() => {
    timer = undefined;
    committed = source.value;
    update();
  }, 120);
});
source.addEventListener('scroll', () => (gutter.scrollTop = source.scrollTop));

// Tab rückt ein statt den Fokus zu wechseln
source.addEventListener('keydown', (ev) => {
  if (ev.key === 'Tab' && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
    ev.preventDefault();
    const { selectionStart: s, selectionEnd: e } = source;
    source.setRangeText('  ', s, e, 'end');
    source.dispatchEvent(new Event('input'));
  }
});

// Klick auf Prüfmeldung oder Stromkreisliste: Element öffnen
$('reports').addEventListener('click', (ev) => {
  const li = (ev.target as HTMLElement).closest<HTMLElement>('[data-line]');
  if (li) focusLine(Number(li.dataset.line));
});

/** Verteiler über dem Plan wählen (nur bei mehreren Verteilern sichtbar) */
const planPick = $('plan-pick');
function renderPlanPick() {
  const plans = last!.plans;
  planPick.hidden = plans.length < 2;
  if (plans.length < 2) return;
  planPick.innerHTML =
    `<button type="button" data-v="ov" aria-pressed="${showOverview}" title="Wie die Verteiler zusammenhängen">Übersicht</button>` +
    plans
      .map((p) => `<button type="button" data-v="${p.index}" aria-pressed="${!showOverview && p.index === current}">${esc(p.title ?? `Verteiler ${p.index + 1}`)}</button>`)
      .join('');
}
planPick.addEventListener('click', (ev) => {
  const b = (ev.target as HTMLElement).closest<HTMLButtonElement>('button[data-v]');
  if (!b) return;
  if (b.dataset.v === 'ov') {
    showOverview = true;
    update();
  } else selectPlan(Number(b.dataset.v));
});

/**
 * Adresse, die diesen Plan (und bei mehreren Verteilern den Verteiler) in der App öffnet – für den
 * QR-Code auf dem Beschriftungsstreifen. Die Kennung ist auf allen Geräten gleich, die den Plan über
 * den Gitea-Abgleich haben; die Adresse ist die, unter der die App gerade läuft (nichts fest verdrahtet).
 */
function planLink(index: number): string | undefined {
  if (!/^https?:$/.test(location.protocol) || !currentId) return undefined;
  const u = new URL(location.pathname, location.origin);
  u.searchParams.set('plan', currentId);
  if (index > 0) u.searchParams.set('v', String(index + 1));
  return u.href;
}

function selectPlan(index: number, refresh = true) {
  current = index;
  showOverview = false;
  if (refresh) update();
}

function focusLine(line: number) {
  if (last) {
    const p = planAtLine(last.plans, line);
    if (p.index !== current) selectPlan(p.index);
  }
  setPane('edit');
  if (view === 'form' && formView.has(line)) formView.open(line);
  else {
    setView('text');
    jumpToLine(line);
  }
}

// --- Ansichten -------------------------------------------------------------------------
type View = 'form' | 'text';
let view: View = load(VIEW_KEY) === 'text' ? 'text' : 'form';

const formView = new FormView($('form-view'), {
  result: () => last!,
  plan: () => last!.plans[Math.min(current, last!.plans.length - 1)],
  select: (i, refresh) => selectPlan(i, refresh),
  source: () => source.value,
  apply: (edit: EditResult) => applySource(edit.source),
  showInText: (line) => {
    setView('text');
    jumpToLine(line);
  },
  toast: (msg, withUndo) => toast(msg, withUndo),
});

function setView(v: View) {
  if (v === view && document.body.dataset.view === v) return;
  view = v;
  save(v, VIEW_KEY);
  document.body.dataset.view = v;
  document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === v)));
  if (v === 'form') {
    clearTimeout(timer);
    committed = source.value;
    update();
  }
}

document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view as View)));

// --- Schmale Bildschirme (Handy, Tablet hochkant) ---------------------------------------
// Bearbeiten und Plan liegen dort nicht nebeneinander, sondern werden unten umgeschaltet.
type Pane = 'edit' | 'plan';
function setPane(p: Pane) {
  document.body.dataset.pane = p;
  document.querySelectorAll<HTMLButtonElement>('[data-pane]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.pane === p)));
}
document.querySelectorAll<HTMLButtonElement>('[data-pane]').forEach((b) => b.addEventListener('click', () => setPane(b.dataset.pane as Pane)));

// Kopfleiste: auf dem Handy stecken alle Befehle hinter „☰ Menü“
const menuBtn = $<HTMLButtonElement>('btn-menu');
const actions = $('toolbar-actions');
function setMenu(open: boolean) {
  actions.classList.toggle('open', open);
  menuBtn.setAttribute('aria-expanded', String(open));
}
menuBtn.addEventListener('click', () => setMenu(!actions.classList.contains('open')));
actions.addEventListener('click', (ev) => {
  const t = ev.target as HTMLElement;
  if (t.closest('summary') || !t.closest('button, label')) return;
  setTimeout(() => setMenu(false), t.closest('#btn-copy') ? 1500 : 0);
});
document.addEventListener('click', (ev) => {
  if (actions.classList.contains('open') && !actions.contains(ev.target as Node) && ev.target !== menuBtn) setMenu(false);
});
$('btn-undo').addEventListener('click', undo);
$('btn-redo').addEventListener('click', redo);

// Strg+Z / Strg+Y in der Formular-Ansicht (in Textfeldern bleibt das Verhalten des Browsers)
document.addEventListener('keydown', (ev) => {
  if (view !== 'form' || !(ev.ctrlKey || ev.metaKey)) return;
  const t = ev.target as HTMLElement;
  if (t instanceof HTMLInputElement && t.type !== 'checkbox' && t.type !== 'radio') return;
  if (t instanceof HTMLTextAreaElement) return;
  const key = ev.key.toLowerCase();
  if (key === 'z' && !ev.shiftKey) {
    ev.preventDefault();
    undo();
  } else if (key === 'y' || (key === 'z' && ev.shiftKey)) {
    ev.preventDefault();
    redo();
  }
});

let toastTimer: number | undefined;
function toast(message: string, withUndo: boolean) {
  const el = $('toast');
  el.querySelector('span')!.textContent = message;
  el.querySelector('button')!.hidden = !withUndo;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (el.hidden = true), 6000);
}
$('toast').querySelector('button')!.addEventListener('click', () => {
  undo();
  $('toast').hidden = true;
});

function download(name: string, content: string, type: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function fileBase() {
  return fileBaseName(store.meta(currentId)?.name ?? 'Stromplan');
}

/** Plan aus dem Gerät in den Editor laden; Rückgängig beginnt neu */
function openPlan(id: string) {
  clearTimeout(timer);
  if (currentId && store.has(currentId)) store.update(currentId, source.value);
  currentId = id;
  store.setCurrent(id);
  source.value = committed = store.text(id) ?? '';
  undoStack.length = redoStack.length = 0;
  updateHistoryButtons();
  source.scrollTop = 0;
  formView.projectDataOpen = undefined;
  current = 0;
  update();
}

/** Text als neuen Plan anlegen und öffnen; gleicher Text vorhanden → diesen öffnen */
function createPlan(text: string, message: string) {
  const same = store.list().find((p) => store.text(p.id) === text && text !== newPlan());
  if (same) {
    openPlan(same.id);
    toast(`„${same.name}“ war schon im Gerät und ist jetzt geöffnet`, false);
    return;
  }
  openPlan(store.create(text));
  toast(message, false);
}

function updatePlanSwitch() {
  const btn = $('btn-plans');
  const name = store.meta(currentId)?.name ?? 'Plan';
  btn.querySelector('.pn-name')!.textContent = name;
  const n = store.list().length;
  btn.querySelector('.pn-count')!.textContent = n > 1 ? `(${n})` : '';
}

/** Rückfrage mit eigenem Dialog. true = bestätigt. */
async function confirmDialog(title: string, text: string, ok: string): Promise<boolean> {
  const dlg = $<HTMLDialogElement>('dlg-confirm');
  $('dlg-confirm-title').textContent = title;
  $('dlg-confirm-text').textContent = text;
  $('dlg-confirm-ok').textContent = ok;
  dlg.returnValue = 'cancel';
  dlg.showModal();
  await new Promise((r) => dlg.addEventListener('close', r, { once: true }));
  return dlg.returnValue === 'ok';
}

function saveFile() {
  download(`${fileBase()}.strom`, source.value, 'text/plain;charset=utf-8');
}

/**
 * Plan als Datei über das Teilen-Menü des Geräts weitergeben (WhatsApp, Mail, Drive …).
 * Chrome teilt nur Dateien mit bekannter Endung. Das prüft erst das eigentliche Teilen,
 * nicht canShare(): eine .strom-Datei scheitert dort mit NotAllowedError. Deshalb immer .strom.txt.
 * Kann der Browser keine Dateien teilen (z. B. Firefox auf Android), wird der Text geteilt;
 * geht gar kein Teilen (z. B. Firefox am PC), wird die Datei heruntergeladen.
 * Wichtig: navigator.share() muss direkt im Tipp aufgerufen werden (ohne vorheriges await),
 * sonst lehnt der Browser mit NotAllowedError ab.
 */
function sharePlan(id: string) {
  const name = store.meta(id)?.name ?? 'Stromplan';
  const text = id === currentId ? source.value : (store.text(id) ?? '');
  const base = fileBaseName(name);
  const fallback = (why: string) => {
    download(`${base}.strom`, text, 'text/plain;charset=utf-8');
    toast(`${why} – Datei heruntergeladen`, false);
  };
  const canShare = (data: ShareData) => {
    try {
      return !!navigator.share && (navigator.canShare ? navigator.canShare(data) : !data.files);
    } catch {
      return false;
    }
  };
  const candidates: ShareData[] = [
    { files: [new File([text], `${base}.strom.txt`, { type: 'text/plain' })] },
    { title: name, text },
  ];
  const data = candidates.find(canShare);
  if (!data) return fallback('Teilen geht in diesem Browser nicht');
  navigator.share(data).catch((e: unknown) => {
    const err = e as { name?: string; message?: string };
    if (err?.name === 'AbortError') return; // Teilen-Menü geschlossen
    console.error('Teilen fehlgeschlagen', e);
    fallback(`Teilen hat nicht geklappt (${err?.name ?? 'Fehler'}${err?.message ? `: ${err.message}` : ''})`);
  });
}

/** Vorlage für „Neu“: Bearbeiter, Firma und Datum vorbelegt, Projekt und Anlage im Formular auszufüllen. */
function newPlan() {
  const quote = (s: string) => `"${s.replace(/"/g, "'")}"`;
  const author = remembered('bearbeiter');
  const company = remembered('firma');
  return [
    ...(author ? [`bearbeiter ${quote(author)}`] : []),
    ...(company ? [`firma ${quote(company)}`] : []),
    `datum ${today()}`,
    '',
    'zuleitung NYM-J 5x10 35A',
    'hauptschalter 63A 3p',
    'üss typ 2',
    '',
    'rcd 40A 30mA typ A:',
    '  ls B16 L1 "Stromkreis 1" NYM-J 3x2,5',
    '',
  ].join('\n');
}

function newFromTemplate() {
  createPlan(newPlan(), 'Neuer Plan angelegt');
  setPane('edit');
  setView('form');
  formView.showProjectData();
}
const newExample = () => createPlan(example, 'Beispiel als neuer Plan angelegt');
$('btn-example').addEventListener('click', newExample);
$('btn-new').addEventListener('click', newFromTemplate);
$('btn-save').addEventListener('click', saveFile);
$('btn-share').addEventListener('click', () => sharePlan(currentId));
// Bei mehreren Planblättern je Blatt eine Datei: plan.svg, plan-2.svg … (wie im CLI)
$('btn-svg').addEventListener('click', () =>
  last?.planSheets.forEach((svg, i) => download(`${fileBase()}${i ? `-${i + 1}` : ''}.svg`, svg, 'image/svg+xml')),
);
$('btn-print').addEventListener('click', () => window.print());

// --- Druckansicht ------------------------------------------------------------------------
// Zeigt die Planblätter (A4 quer) so, wie sie gedruckt werden; Drucken von hier gibt nur die Planblätter aus.
const previewOpen = () => !$('print-view').hidden;
const previewSheets = (svgs: string[]) => svgs.map((svg) => `<div class="print-sheet">${svg}</div>`).join('');

function openPreview() {
  if (!last) return;
  $('print-stage').innerHTML = previewSheets(last.planSheets);
  $('print-view').hidden = false;
  document.body.dataset.print = 'plan';
  $('pv-close').focus();
}

function closePreview() {
  $('print-view').hidden = true;
  delete document.body.dataset.print;
  $('print-stage').innerHTML = '';
  $('menu-export').querySelector('summary')!.focus();
}

$('btn-preview').addEventListener('click', openPreview);
$('pv-close').addEventListener('click', closePreview);
$('pv-print').addEventListener('click', () => window.print());
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && previewOpen()) closePreview();
});
$<HTMLInputElement>('file-open').addEventListener('change', async (ev) => {
  const input = ev.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) createPlan(await file.text(), `„${file.name}“ als neuer Plan geöffnet`);
  input.value = '';
});

$('btn-copy').addEventListener('click', async (ev) => {
  const btn = ev.currentTarget as HTMLButtonElement;
  try {
    await navigator.clipboard.writeText(source.value);
    btn.textContent = 'Kopiert ✓';
  } catch {
    source.focus();
    source.select();
    btn.textContent = 'Markiert, Strg+C';
  }
  setTimeout(() => (btn.textContent = 'Text kopieren'), 1500);
});

// Eingebettet (z.B. als Vorschau in einem sandboxed iframe) sind Downloads und Drucken meist gesperrt
let embedded = false;
try {
  embedded = window.self !== window.top;
} catch {
  embedded = true;
}
if (embedded) {
  for (const id of ['btn-save', 'btn-svg', 'btn-print', 'pv-print']) {
    const b = $<HTMLButtonElement>(id);
    b.disabled = true;
    b.title = 'In der eingebetteten Vorschau nicht verfügbar – App selbst hosten (npm run dev / npm run build)';
  }
}

// Klick aufs Schriftfeld öffnet die Projektdaten, sonst Vergrößern/Verkleinern
planEl.addEventListener('click', (ev) => {
  // In der Verteilerübersicht: Klick auf einen Verteiler öffnet dessen Plan
  const box = (ev.target as Element).closest<SVGGElement>('.ov-box');
  if (box) {
    selectPlan(Number(box.dataset.v));
    return;
  }
  if ((ev.target as Element).closest('.schriftfeld')) {
    setPane('edit');
    setView('form');
    formView.showProjectData();
  } else planEl.classList.toggle('zoom');
});

// Menü „Exportieren“: nach Auswahl oder Klick daneben schließen
const exportMenu = $<HTMLDetailsElement>('menu-export');
exportMenu.querySelectorAll('.menu-list button').forEach((b) => b.addEventListener('click', () => setTimeout(() => (exportMenu.open = false), b.id === 'btn-copy' ? 1500 : 0)));
document.addEventListener('click', (ev) => {
  if (exportMenu.open && !exportMenu.contains(ev.target as Node)) exportMenu.open = false;
});
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && exportMenu.open) {
    exportMenu.open = false;
    exportMenu.querySelector('summary')!.focus();
  } else if (ev.key === 'Escape' && actions.classList.contains('open')) {
    setMenu(false);
    menuBtn.focus();
  }
});

// --- Liste der Pläne im Gerät -------------------------------------------------------------
const plansDlg = $<HTMLDialogElement>('dlg-plans');
const when = new Intl.DateTimeFormat('de-DE', { dateStyle: 'short', timeStyle: 'short' });

function renderPlanList() {
  $('plan-list').innerHTML = store
    .list()
    .map(
      (p) =>
        `<li data-id="${esc(p.id)}"${p.id === currentId ? ' class="current"' : ''}>` +
        `<button type="button" data-act="open" class="pl-main"><strong>${esc(p.name)}</strong>` +
        `${p.site ? `<span>${esc(p.site)}</span>` : ''}<small>${p.id === currentId ? 'geöffnet · ' : ''}geändert ${when.format(p.updated)}</small></button>` +
        `<button type="button" data-act="share">Teilen</button>` +
        `<button type="button" data-act="del" class="icon" title="Löschen" aria-label="${esc(p.name)} löschen">✕</button></li>`,
    )
    .join('');
}

function showPlans() {
  store.update(currentId, source.value);
  renderPlanList();
  setMenu(false);
  plansDlg.showModal();
}

$('btn-plans').addEventListener('click', showPlans);
$('pl-close').addEventListener('click', () => plansDlg.close());
// Tippen neben den Dialog schließt ihn
plansDlg.addEventListener('click', (ev) => {
  if (ev.target === plansDlg) plansDlg.close();
});
$('pl-new').addEventListener('click', () => {
  plansDlg.close();
  newFromTemplate();
});
$('pl-example').addEventListener('click', () => {
  plansDlg.close();
  newExample();
});
$('pl-open').addEventListener('click', () => {
  plansDlg.close();
  $('file-open').click();
});
$('plan-list').addEventListener('click', async (ev) => {
  const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('button[data-act]');
  const id = btn?.closest<HTMLElement>('li')?.dataset.id;
  if (!btn || !id) return;
  const act = btn.dataset.act;
  if (act === 'open') {
    plansDlg.close();
    if (id !== currentId) openPlan(id);
    setPane('edit');
  } else if (act === 'share') sharePlan(id);
  else if (act === 'del') {
    const name = store.meta(id)?.name ?? 'Plan';
    const ok = await confirmDialog(
      `„${name}“ löschen?`,
      'Der Plan wird aus diesem Gerät entfernt und lässt sich nicht wiederherstellen. Wenn du ihn noch brauchst, vorher teilen oder speichern.',
      'Löschen',
    );
    if (!ok) return;
    store.remove(id);
    if (id === currentId) {
      currentId = '';
      openPlan(store.current() ?? store.create(newPlan()));
    }
    updatePlanSwitch();
    renderPlanList();
    toast(`„${name}“ gelöscht`, false);
  }
});

// --- Plan über Link öffnen (QR-Code auf dem Beschriftungsstreifen) ---------------------------
interface Linked {
  id: string;
  /** Verteiler im Projekt, ab 0 */
  index: number;
}
function openLinked(l: Linked) {
  if (plansDlg.open) plansDlg.close();
  if (l.id !== currentId) openPlan(l.id);
  if (l.index < (last?.plans.length ?? 0)) selectPlan(l.index);
  setPane('plan');
}

// --- Abgleich über eigenen Gitea-Server (optional) ------------------------------------------
// Jeder Plan liegt als eigene Datei im Repository (core/sync.ts). Abgeglichen wird beim Öffnen,
// kurz nach Änderungen, alle 5 Minuten, beim Zurückkehren in die App und wenn wieder Netz da ist.
let sync: SyncEinstellung | null = ladeSync(kv);
const syncBtn = $<HTMLButtonElement>('btn-sync');
const syncDlg = $<HTMLDialogElement>('dlg-sync');
let syncTimer = 0;
let syncRunning = false;
let syncAgain = false;
let syncError = '';
/** Zeitpunkt der letzten Änderung auf diesem Gerät: so lange wird der offene Plan nicht vom Server überschrieben */
let lastLocalChange = 0;
/** Plan aus einem QR-Code, der erst mit dem Abgleich auf dieses Gerät kommt */
let pendingLink: Linked | null = null;

store.onChange = () => {
  lastLocalChange = Date.now();
  if (!sync) return;
  setzeOffen(kv, true);
  planSync(5000);
};

type SyncState = 'ok' | 'offen' | 'laeuft' | 'fehler';
function showSync(state: SyncState, title?: string) {
  syncBtn.hidden = !sync;
  syncBtn.className = `sync-status ${state}`;
  const texts: Record<SyncState, string> = { ok: 'synchron', offen: 'nicht synchron', laeuft: 'gleiche ab …', fehler: 'Fehler' };
  syncBtn.querySelector('span')!.textContent = texts[state];
  syncBtn.title = title ?? (state === 'fehler' ? `Abgleich fehlgeschlagen: ${syncError}` : 'Jetzt abgleichen');
  $('plans-note').firstChild!.textContent = sync
    ? 'Die Pläne werden mit deinem Gitea-Server abgeglichen. Einstellungen unter '
    : 'Die Pläne liegen nur in diesem Browser auf diesem Gerät. Zum Sichern oder Weitergeben „Teilen“ oder „Speichern“ nutzen, oder den ';
  $('pl-sync').textContent = sync ? 'Abgleich' : 'Abgleich über eigenen Gitea-Server';
  $('pl-sync').nextSibling!.textContent = sync ? '.' : ' einrichten.';
}

function planSync(ms = 3000) {
  if (!sync) return;
  clearTimeout(syncTimer);
  if (!syncRunning) showSync('offen');
  syncTimer = window.setTimeout(() => void syncNow(), ms);
}

/** Vom Server Geholtes im Editor nachziehen, falls es den offenen Plan betrifft */
function afterRemote(satz: PlanSatz) {
  if (satz.id !== currentId) return;
  if (satz.text === undefined) {
    currentId = '';
    openPlan(store.current() ?? store.create(newPlan()));
    toast('Der geöffnete Plan wurde auf einem anderen Gerät gelöscht', false);
    return;
  }
  const text = store.text(satz.id) ?? '';
  if (text === source.value) return;
  const pos = source.selectionStart;
  pushHistory(source.value);
  source.value = committed = text;
  if (document.activeElement === source) source.setSelectionRange(pos, pos);
  update();
  toast('Plan wurde auf einem anderen Gerät geändert und übernommen', true);
}

async function syncNow(): Promise<boolean> {
  if (!sync) return false;
  clearTimeout(syncTimer);
  if (syncRunning) {
    syncAgain = true;
    return false;
  }
  if (!navigator.onLine) {
    showSync(istOffen(kv) ? 'offen' : 'ok', 'Offline – wird nachgeholt, sobald wieder Netz da ist');
    return false;
  }
  // Noch nicht gespeichertes Tippen zuerst übernehmen
  if (timer !== undefined) {
    clearTimeout(timer);
    timer = undefined;
    committed = source.value;
    update();
  }
  syncRunning = true;
  showSync('laeuft');
  const changeBefore = lastLocalChange;
  try {
    const app = planSyncApp(store, kv, sync, {
      // Das unveränderte Beispiel (legt jedes Gerät beim ersten Start an) und eine unberührte leere Vorlage nicht hochladen
      ausnehmen: (text) => text === example || text === newPlan(),
      uebernimm: (satz) => {
        // Am offenen Plan wird gerade gearbeitet: beim nächsten Abgleich
        if (satz.id === currentId && (Date.now() - lastLocalChange < 5000 || Date.now() - lastTyping < 5000 || timer !== undefined)) {
          syncAgain = true;
          return false;
        }
        queueMicrotask(() => afterRemote(satz));
        return true;
      },
    });
    const r = await abgleichen(speicherFuer(sync), app);
    const changedMeanwhile = lastLocalChange !== changeBefore;
    setzeOffen(kv, changedMeanwhile);
    syncError = '';
    if (r.geholt) {
      // Neues Gerät: statt des automatisch angelegten Beispiels den zuletzt geänderten Plan vom Server zeigen
      if (source.value === example && undoStack.length === 0) {
        const other = store.list().find((p) => store.text(p.id) !== example);
        if (other) openPlan(other.id);
      }
      updatePlanSwitch();
      if (plansDlg.open) renderPlanList();
    }
    if (pendingLink) {
      const l = pendingLink;
      pendingLink = null;
      if (store.has(l.id)) openLinked(l);
      else toast('Der Plan aus dem QR-Code ist auch auf dem Server nicht zu finden.', false);
    }
    const now = new Date();
    showSync(changedMeanwhile ? 'offen' : 'ok', `Zuletzt abgeglichen ${now.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}${r.fehlerhaft ? ` – ${r.fehlerhaft} Datei(en) auf dem Server nicht lesbar` : ''}`);
    if (changedMeanwhile) syncAgain = true;
    return true;
  } catch (e) {
    syncError = e instanceof KonfliktFehler ? 'Andere Geräte schreiben gerade gleichzeitig – später erneut.' : (e as Error).message;
    showSync('fehler');
    return false;
  } finally {
    syncRunning = false;
    if (syncAgain) {
      syncAgain = false;
      planSync(5000);
    }
  }
}

syncBtn.addEventListener('click', async () => {
  const ok = await syncNow();
  if (ok) toast('Abgleich fertig', false);
  else if (syncError) toast(`Abgleich fehlgeschlagen: ${syncError}`, false);
});
window.addEventListener('online', () => planSync(500));
// Alle 5 Minuten nachsehen, solange die App sichtbar ist (z. B. Änderungen vom PC)
setInterval(() => {
  if (document.visibilityState === 'visible') void syncNow();
}, 5 * 60 * 1000);
document.addEventListener('visibilitychange', () => {
  if (!sync) return;
  if (document.visibilityState === 'visible') void syncNow();
  // Beim Wegwischen der App noch schnell hochladen
  else if (istOffen(kv)) void syncNow();
});

// Einstellungen
const sUrl = $<HTMLInputElement>('s-url');
const sRepo = $<HTMLInputElement>('s-repo');
const sOrdner = $<HTMLInputElement>('s-ordner');
const sToken = $<HTMLInputElement>('s-token');
const sMsg = $('sync-meldung');
syncDlg.querySelector('.anleitung .origin')!.textContent = location.origin;

function showSyncDialog() {
  setMenu(false);
  if (plansDlg.open) plansDlg.close();
  const suggestion = sync ? null : vorschlagAusAnderenApps(kv);
  const e = sync ?? suggestion?.e;
  sUrl.value = e?.url ?? '';
  sRepo.value = e?.repo ?? '';
  sOrdner.value = e ? ordnerVon(e) : ORDNER_STD;
  sToken.value = e?.token ?? '';
  $('btn-sync-aus').hidden = !sync;
  sMsg.className = 'sync-meldung';
  sMsg.textContent = sync
    ? syncError
      ? `Letzter Abgleich fehlgeschlagen: ${syncError}`
      : 'Abgleich ist eingerichtet.'
    : suggestion
      ? `Angaben aus ${suggestion.app} übernommen. Stromplan nutzt darin den eigenen Ordner – einfach „Verbinden“ tippen.`
      : '';
  syncDlg.showModal();
}
$('btn-sync-setup').addEventListener('click', showSyncDialog);
$('pl-sync').addEventListener('click', showSyncDialog);
$('sy-close').addEventListener('click', () => syncDlg.close());
syncDlg.addEventListener('click', (ev) => {
  if (ev.target === syncDlg) syncDlg.close();
});

$<HTMLFormElement>('sync-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const neu: SyncEinstellung = {
    typ: 'gitea',
    url: sUrl.value.trim(),
    repo: sRepo.value.trim(),
    ordner: sOrdner.value.trim() || ORDNER_STD,
    token: sToken.value.trim(),
  };
  sMsg.className = 'sync-meldung';
  const problem = pruefeGitea(neu);
  if (problem) {
    sMsg.classList.add('fehler');
    sMsg.textContent = problem;
    return;
  }
  const old = sync;
  sync = neu;
  sMsg.textContent = 'Verbinde …';
  const ok = await syncNow();
  if (ok) {
    speichereSync(kv, neu);
    sMsg.classList.add('ok');
    const n = store.list().length;
    sMsg.textContent = `Verbunden, ${n === 1 ? '1 Plan' : `${n} Pläne`} abgeglichen.`;
    $('btn-sync-aus').hidden = false;
  } else {
    sync = old;
    if (old) showSync('fehler');
    else syncBtn.hidden = true;
    sMsg.classList.add('fehler');
    sMsg.textContent = `Nicht gespeichert: ${syncError || 'Abgleich nicht möglich.'}`;
    syncError = '';
  }
});

$('btn-sync-aus').addEventListener('click', () => {
  sync = null;
  speichereSync(kv, null);
  vergissStand(kv);
  setzeOffen(kv, false);
  clearTimeout(syncTimer);
  showSync('ok');
  $('btn-sync-aus').hidden = true;
  sMsg.className = 'sync-meldung';
  sMsg.textContent = 'Abgleich ausgeschaltet. Die Pläne bleiben auf diesem Gerät und auf dem Server.';
});

// --- Von anderen Apps geteilte Datei empfangen ---------------------------------------------
// Als installierte App erscheint Stromplan im Teilen-Menü von Android. Der Service Worker legt
// die Datei ab und leitet auf ?geteilt weiter; hier wird sie als neuer Plan geöffnet.
async function importShared() {
  if (!new URLSearchParams(location.search).has('geteilt')) return;
  history.replaceState(null, '', location.pathname);
  try {
    const cache = await caches.open('geteilt-stromplan');
    const res = await cache.match('geteilt');
    if (!res) return;
    await cache.delete('geteilt');
    const { name, text } = (await res.json()) as { name: string; text: string };
    if (text.trim()) createPlan(text, `„${name}“ als neuer Plan geöffnet`);
  } catch {
    toast('Die geteilte Datei konnte nicht geöffnet werden', false);
  }
}

document.body.dataset.view = '';
setView(view);
setPane('edit');
// Aufruf über den QR-Code am Verteiler: ?plan=<Kennung>&v=<Verteiler, ab 1>
const linked = ((): Linked | null => {
  const q = new URLSearchParams(location.search);
  const id = q.get('plan');
  if (!id) return null;
  history.replaceState(null, '', location.pathname);
  const v = Number(q.get('v') ?? '1');
  return { id, index: Number.isInteger(v) && v > 0 ? v - 1 : 0 };
})();
if (linked && store.has(linked.id)) openLinked(linked);
else {
  openPlan(store.current() ?? store.create(example));
  if (linked) {
    if (linked.id in store.deletions()) toast('Der Plan aus dem QR-Code wurde gelöscht.', false);
    else if (sync && navigator.onLine) {
      pendingLink = linked;
      toast('Plan aus dem QR-Code wird vom Server geholt …', false);
    } else
      toast(
        sync
          ? 'Der Plan aus dem QR-Code ist noch nicht auf diesem Gerät – kommt beim nächsten Abgleich (gerade offline).'
          : 'Der Plan aus dem QR-Code ist nicht auf diesem Gerät. Mit „Abgleich…“ im Menü haben alle deine Geräte dieselben Pläne.',
        false,
      );
  }
}
importShared();
showSync(istOffen(kv) ? 'offen' : 'ok');
if (sync) void syncNow();

// --- Offline-Betrieb ---------------------------------------------------------------------
// Der Service Worker (sw.js, beim Build erzeugt) speichert die App im Gerät. Der Plan selbst
// liegt ohnehin im Browserspeicher. Nur im fertigen Build, nicht bei npm run dev.
if ('serviceWorker' in navigator && import.meta.env.PROD && !embedded) {
  const first = !navigator.serviceWorker.controller;
  navigator.serviceWorker
    .register('./sw.js')
    .then((reg) => {
      if (!first) return;
      const sw = reg.installing ?? reg.waiting;
      sw?.addEventListener('statechange', () => {
        if (sw.state === 'activated') toast('Bereit für den Offline-Betrieb', false);
      });
    })
    .catch(() => {
      /* ohne Offline-Betrieb weiterarbeiten */
    });
}
// Als installierte App: den Browser bitten, den gespeicherten Plan nicht von sich aus zu löschen
if (window.matchMedia('(display-mode: standalone)').matches) navigator.storage?.persist?.().catch(() => {});
