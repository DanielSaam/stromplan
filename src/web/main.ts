/// <reference types="vite/client" />
import example from '../../beispiele/einfamilienhaus.strom?raw';
import { billOfMaterials, circuitList, compile, formatNumber, MAX_UNBALANCE, phaseLoads, spaceRequirement } from '../core/index';
import type { CompileResult, Diagnostic } from '../core/index';

const STORAGE_KEY = 'stromplan.source';
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const source = $<HTMLTextAreaElement>('source');
const gutter = $<HTMLPreElement>('gutter');
const planEl = $<HTMLDivElement>('plan');
let last: CompileResult | undefined;

// localStorage kann in eingebetteten Umgebungen gesperrt sein
function load(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}
function save(text: string) {
  try {
    localStorage.setItem(STORAGE_KEY, text);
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
  const { plan, diagnostics, svg } = last;

  planEl.innerHTML = svg;
  updateGutter(diagnostics);

  // Prüfung
  const count = (s: Diagnostic['severity']) => diagnostics.filter((d) => d.severity === s).length;
  const [e, w, h] = [count('fehler'), count('warnung'), count('hinweis')];
  $('summary').innerHTML =
    e + w + h === 0
      ? '<span class="ok">keine Auffälligkeiten</span>'
      : [e && `<span class="sev-fehler">${e} Fehler</span>`, w && `<span class="sev-warnung">${w} Warnung${w > 1 ? 'en' : ''}</span>`, h && `<span class="sev-hinweis">${h} Hinweis${h > 1 ? 'e' : ''}</span>`]
          .filter(Boolean)
          .join(' · ');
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

let timer: number | undefined;
source.addEventListener('input', () => {
  clearTimeout(timer);
  timer = window.setTimeout(update, 120);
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

document.addEventListener('click', (ev) => {
  const li = (ev.target as HTMLElement).closest<HTMLElement>('[data-line]');
  if (li) jumpToLine(Number(li.dataset.line));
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

/** Ersetzt den Text so, dass Strg+Z ihn wiederherstellt (keine Rückfrage nötig). */
function setSource(text: string, undoable = true) {
  source.focus();
  source.select();
  if (!undoable || !document.execCommand('insertText', false, text)) source.value = text;
  source.setSelectionRange(0, 0);
  source.scrollTop = 0;
  update();
}

$('btn-example').addEventListener('click', () => setSource(example));
$('btn-new').addEventListener('click', () => {
  setSource('verteiler "Neuer Verteiler"\nzuleitung NYM-J 5x10 35A\nhauptschalter 63A 3p\nüss typ 2\n\nrcd 40A 30mA typ A:\n  ls B16 L1 "Stromkreis 1" NYM-J 3x2,5\n');
});
$('btn-save').addEventListener('click', () => download(`${fileBase()}.strom`, source.value, 'text/plain;charset=utf-8'));
$('btn-svg').addEventListener('click', () => last && download(`${fileBase()}.svg`, last.svg, 'image/svg+xml'));
$('btn-print').addEventListener('click', () => window.print());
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
  for (const id of ['btn-save', 'btn-svg', 'btn-print']) {
    const b = $<HTMLButtonElement>(id);
    b.disabled = true;
    b.title = 'In der eingebetteten Vorschau nicht verfügbar – App selbst hosten (npm run dev / npm run build)';
  }
}

planEl.addEventListener('click', () => planEl.classList.toggle('zoom'));

setSource(load() ?? example, false);
