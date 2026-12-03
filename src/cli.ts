#!/usr/bin/env node
// Kommandozeile: stromplan <plan.strom> [-o plan.svg]
// Gibt die Prüfergebnisse aus und schreibt den Plan als SVG. Exit-Code 1 bei Fehlern (für CI).

import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { compile } from './core/index';

const args = process.argv.slice(2);
const input = args.find((a) => !a.startsWith('-') && args[args.indexOf(a) - 1] !== '-o');
const oIdx = args.indexOf('-o');
if (!input || args.includes('-h') || args.includes('--help')) {
  console.error('Aufruf: stromplan <plan.strom> [-o plan.svg]');
  process.exit(input ? 0 : 2);
}
const output = oIdx >= 0 ? args[oIdx + 1] : input.replace(/\.[^.]+$/, '') + '.svg';

const { diagnostics, svg } = compile(readFileSync(input, 'utf8'), { date: new Date().toLocaleDateString('de-DE') });
const icon = { fehler: 'FEHLER ', warnung: 'WARNUNG', hinweis: 'HINWEIS' } as const;
for (const d of diagnostics) {
  console.error(`${basename(input)}${d.line ? ':' + d.line : ''}  ${icon[d.severity]}  ${d.message}`);
}
writeFileSync(output, svg);
const errors = diagnostics.filter((d) => d.severity === 'fehler').length;
console.error(`${output} geschrieben (${errors} Fehler, ${diagnostics.length - errors} Warnungen/Hinweise)`);
process.exit(errors ? 1 : 0);
