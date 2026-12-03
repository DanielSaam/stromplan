#!/usr/bin/env node
// Kommandozeile: stromplan <plan.strom> [-o plan.svg] [--blaetter]
// Gibt die Prüfergebnisse aus und schreibt den Plan als SVG; bei vielen Stromkreisen hat er
// Folgeblätter (plan-2.svg, plan-3.svg …). Mit --blaetter alle Blätter: Titelblatt (plan.svg), Plan,
// Stromkreisliste, Stückliste und Beschriftungsstreifen (in mm, maßhaltig); Dateinummer = Blattnummer. Exit-Code 1 bei Fehlern (für CI).

import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { compile } from './core/index';

const args = process.argv.slice(2);
const input = args.find((a) => !a.startsWith('-') && args[args.indexOf(a) - 1] !== '-o');
const oIdx = args.indexOf('-o');
if (!input || args.includes('-h') || args.includes('--help')) {
  console.error('Aufruf: stromplan <plan.strom> [-o plan.svg] [--blaetter]');
  process.exit(input ? 0 : 2);
}
const output = oIdx >= 0 ? args[oIdx + 1] : input.replace(/\.[^.]+$/, '') + '.svg';

const { diagnostics, sheets, planSheets } = compile(readFileSync(input, 'utf8'), { date: new Date().toLocaleDateString('de-DE') });
const icon = { fehler: 'FEHLER ', warnung: 'WARNUNG', hinweis: 'HINWEIS' } as const;
for (const d of diagnostics) {
  console.error(`${basename(input)}${d.line ? ':' + d.line : ''}  ${icon[d.severity]}  ${d.message}`);
}
const all = args.includes('--blaetter');
const written = (all ? sheets : planSheets).map((svg, i) => {
  const file = i === 0 ? output : output.replace(/(\.svg)?$/i, `-${i + 1}.svg`);
  writeFileSync(file, svg);
  return file;
});
const errors = diagnostics.filter((d) => d.severity === 'fehler').length;
console.error(`${written.join(', ')} geschrieben (${errors} Fehler, ${diagnostics.length - errors} Warnungen/Hinweise)`);
process.exit(errors ? 1 : 0);
