import { describe, expect, it } from 'vitest';
import { compile, devices, mainFuseLine, parse, swapLines } from '../src/core/index';
import type { Diagnostic } from '../src/core/index';

const messages = (ds: Diagnostic[], severity?: Diagnostic['severity']) =>
  ds.filter((d) => !severity || d.severity === severity).map((d) => d.message);

describe('Hauptsicherung', () => {
  it('liest Sicherung und LS/SLS in der Einspeisung', () => {
    const a = parse('hauptsicherung gG 35A 3p D02').plan.mainFuse;
    expect(a).toMatchObject({ kind: 'sicherung', characteristic: 'gG', ratedCurrent: 35, poles: 3, fuseSize: 'D02', bmk: '-F1' });
    const b = parse('hauptsicherung E40 3p').plan.mainFuse;
    expect(b).toMatchObject({ kind: 'ls', characteristic: 'E', ratedCurrent: 40 });
    expect(parse('sls 50A').plan.mainFuse).toMatchObject({ kind: 'ls', characteristic: 'E', ratedCurrent: 50 });
    expect(parse('hauptsicherung C32 3p').plan.mainFuse).toMatchObject({ kind: 'ls', characteristic: 'C', ratedCurrent: 32 });
  });

  it('nimmt bei Wechselstrom 1-polig an', () => {
    expect(parse('netz TT 1p\nhauptsicherung gG 25A').plan.mainFuse!.poles).toBe(1);
  });

  it('schreibt die Zeile zurück', () => {
    const m = parse('hauptsicherung gG 35A 3p D02').plan.mainFuse!;
    expect(mainFuseLine(m)).toBe('hauptsicherung gG 35A 3p D02');
    expect(mainFuseLine({ ...parse('hauptsicherung E40 3p').plan.mainFuse! })).toBe('hauptsicherung E40 3p');
  });

  it('zeichnet Hauptsicherung und Hauptschalter in Textreihenfolge', () => {
    const src = 'netz TN-S 3p\nzuleitung NYY-J 5x16 50A\nhauptsicherung gG 35A 3p D02\nhauptschalter 40A 3p\nüss typ 2';
    const { svg, plan, diagnostics } = compile(src);
    expect(messages(diagnostics, 'fehler')).toEqual([]);
    expect(svg).toContain('Sicherung gG 35 A D02 3p');
    expect(svg).toContain('Hauptschalter 40A 3p');
    expect(svg.indexOf('Sicherung gG 35 A D02 3p')).toBeLessThan(svg.indexOf('Hauptschalter 40A 3p'));
    expect(devices(plan).slice(0, 2).map((d) => d.bmk)).toEqual(['-F1', '-Q1']);
    // getauscht: Schalter oben
    const swapped = swapLines(src, 3, 4).source;
    expect(devices(parse(swapped).plan).slice(0, 2).map((d) => d.bmk)).toEqual(['-Q1', '-F1']);
  });

  it('geht auch ohne Hauptschalter', () => {
    const { svg, diagnostics } = compile('netz TN-S 3p\nzuleitung NYY-J 5x16 50A\nhauptsicherung C40 3p\nüss typ 2');
    expect(messages(diagnostics, 'fehler')).toEqual([]);
    expect(svg).toContain('LS C40 3p');
  });

  it('prüft Selektivität, Polzahl und den Schutz des Hauptschalters', () => {
    const sel = compile('zuleitung NYY-J 5x16 35A\nhauptsicherung gG 35A 3p');
    expect(messages(sel.diagnostics, 'hinweis').some((m) => m.includes('Selektivität'))).toBe(true);
    const poles = compile('netz TN-S 3p\nhauptsicherung gG 35A 1p');
    expect(messages(poles.diagnostics, 'fehler').some((m) => m.includes('1-polig'))).toBe(true);
    // Hauptschalter 40 A hinter Hauptsicherung 35 A ist geschützt, obwohl die Vorsicherung 63 A hat
    const ok = compile('zuleitung NYY-J 5x16 63A\nhauptsicherung gG 35A 3p\nhauptschalter 40A 3p');
    expect(messages(ok.diagnostics, 'warnung').filter((m) => m.includes('Hauptschalter'))).toEqual([]);
    const notOk = compile('zuleitung NYY-J 5x16 63A\nhauptschalter 40A 3p');
    expect(messages(notOk.diagnostics, 'warnung').some((m) => m.includes('Hauptschalter'))).toBe(true);
  });
});
