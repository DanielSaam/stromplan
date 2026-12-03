/// <reference types="vite/client" />
import example from '../../beispiele/einfamilienhaus.strom?raw';
import { billOfMaterials, circuitList, compile, formatNumber, MAX_UNBALANCE, phaseLoads, spaceRequirement } from '../core/index';
import type { CompileResult, Diagnostic, EditResult } from '../core/index';
import { FormView } from './form';
import { remembered } from './person';

const STORAGE_KEY = 'stromplan.source';
const VIEW_KEY = 'stromplan.view';
/** Text beim letzten Speichern/Öffnen, um ungespeicherte Änderungen zu erkennen */
const SAVED_KEY = 'stromplan.saved';
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const source = $<HTMLTextAreaElement>('source');
const gutter = $<HTMLPreElement>('gutter');
const planEl = $<HTMLDivElement>('plan');
let last: CompileResult | undefined;

// localStorage kann in eingebetteten Umgebungen gesperrt sein
function load(key = STORAGE_KEY): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function save(text: string, key = STORAGE_KEY) {
  try {
    localStorage.setItem(key, text);
  } catch {
    /* ohne Speicher weiterarbeiten */
  }
}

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
  save(text);
  last = compile(text, { date: today() });
  const { plan, diagnostics, planSheets, sheets } = last;

  planEl.innerHTML = planSheets.join('');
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

function focusLine(line: number) {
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
  return (last?.plan.title ?? 'stromplan').replace(/[^\p{L}\p{N}_-]+/gu, '_');
}

function setSource(text: string) {
  applySource(text);
  source.scrollTop = 0;
  formView.projectDataOpen = undefined;
  if (view === 'form') formView.render();
  markSaved();
  toast('Plan ersetzt', true);
}

// --- Ungespeicherte Änderungen ---------------------------------------------------------
function markSaved() {
  save(source.value, SAVED_KEY);
}
const unsaved = () => source.value.trim() !== '' && source.value !== load(SAVED_KEY) && source.value !== example;

/** Fragt nach, falls der Plan ungespeichert ist. true = weitermachen. */
async function confirmReplace(): Promise<boolean> {
  if (!unsaved()) return true;
  const dlg = $<HTMLDialogElement>('dlg-replace');
  dlg.returnValue = 'cancel';
  dlg.showModal();
  await new Promise((r) => dlg.addEventListener('close', r, { once: true }));
  if (dlg.returnValue === 'save') {
    saveFile();
    return true;
  }
  return dlg.returnValue === 'discard';
}

function saveFile() {
  download(`${fileBase()}.strom`, source.value, 'text/plain;charset=utf-8');
  markSaved();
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

$('btn-example').addEventListener('click', async () => {
  if (await confirmReplace()) setSource(example);
});
$('btn-new').addEventListener('click', async () => {
  if (!(await confirmReplace())) return;
  setSource(newPlan());
  setPane('edit');
  setView('form');
  formView.showProjectData();
});
$('btn-save').addEventListener('click', saveFile);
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
// Vor dem Dateidialog nachfragen, sonst wäre die Datei schon gewählt
$('file-open').parentElement!.addEventListener('click', async (ev) => {
  if (ev.target === $('file-open') || !unsaved()) return;
  ev.preventDefault();
  if (await confirmReplace()) {
    markSaved(); // nicht erneut fragen
    $('file-open').click();
  }
});
$<HTMLInputElement>('file-open').addEventListener('change', async (ev) => {
  const input = ev.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) setSource(await file.text());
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

source.value = committed = load() ?? example;
if (load(SAVED_KEY) === null && source.value === example) markSaved();
updateHistoryButtons();
document.body.dataset.view = '';
setView(view);
setPane('edit');
update();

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
