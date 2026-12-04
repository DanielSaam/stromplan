import { describe, expect, it } from 'vitest';
import { billOfMaterials, circuitLine, compile, feedLine, parse } from '../src/core/index';
import type { Circuit, Diagnostic } from '../src/core/index';

const messages = (ds: Diagnostic[], severity?: Diagnostic['severity']) =>
  ds.filter((d) => !severity || d.severity === severity).map((d) => d.message);

const HEAD = 'netz TN-C-S 3p\nzuleitung NYM-J 5x10 35A\nüss typ 2\n';

describe('Schmelzsicherungen', () => {
  it('liest gG und gL in beiden Schreibweisen', () => {
    const { plan, diagnostics } = parse('sicherung gG 16A L1 "Garten" NYY-J 3x2,5 D02\nsicherung gl35 3p "Werkstatt" NYY-J 5x10');
    expect(messages(diagnostics, 'fehler')).toEqual([]);
    const [a, b] = plan.groups as Circuit[];
    expect(a).toMatchObject({ kind: 'sicherung', characteristic: 'gG', ratedCurrent: 16, fuseSize: 'D02', phases: ['L1'] });
    expect(b).toMatchObject({ kind: 'sicherung', characteristic: 'gL', ratedCurrent: 35, threePhase: true });
  });

  it('schreibt Sicherungen zurück, wie sie gelesen werden', () => {
    const line = 'sicherung gG 16A L1 "Garten" NYY-J 3x2,5 D02';
    const c = parse(line).plan.groups[0] as Circuit;
    expect(circuitLine(c)).toBe('sicherung gG 16A D02 L1 "Garten" NYY-J 3x2,5');
    expect(circuitLine(parse(circuitLine(c)).plan.groups[0] as Circuit)).toBe(circuitLine(c));
  });

  it('meldet LS-Charakteristik bei Sicherung und gG bei LS', () => {
    expect(messages(parse('sicherung B16 L1').diagnostics, 'fehler').length).toBe(1);
    expect(messages(parse('ls gG16 L1').diagnostics, 'fehler').length).toBe(1);
    expect(messages(parse('sicherung 16A L1').diagnostics, 'hinweis').some((m) => m.includes('gG'))).toBe(true);
  });

  it('prüft Nennstrom gegen Iz und den großen Prüfstrom', () => {
    const zuHoch = compile(HEAD + 'sicherung gG 35A L1 NYM-J 3x2,5');
    expect(messages(zuHoch.diagnostics, 'fehler').some((m) => m.includes('gG 35A an 2,5 mm²'))).toBe(true);
    // 3x1,5 in C: Iz = 19,5 A; gG16: I2 = 25,6 A ≤ 1,45 · 19,5 = 28,3 A
    const ok = compile(HEAD + 'rcd 40A 30mA typ A:\n  sicherung gG 16A L1 NYM-J 3x1,5');
    expect(messages(ok.diagnostics).filter((m) => m.includes('Prüfstrom'))).toEqual([]);
    // 3x1,5 in A1: Iz = 14,5 A → gG 13A: I2 = 24,7 A > 21 A
    const knapp = compile(HEAD + 'rcd 40A 30mA typ A:\n  sicherung gG 13A L1 NYM-J 3x1,5 verlegeart A1');
    expect(messages(knapp.diagnostics, 'hinweis').some((m) => m.includes('Prüfstrom'))).toBe(true);
  });

  it('zeichnet das Sicherungssymbol und führt die Sicherung in der Stückliste', () => {
    const { svg, plan } = compile(HEAD + 'rcd 40A 30mA typ A:\n  sicherung gG 16A L1 "Garten" NYM-J 3x2,5 D02\nsicherung gG 63A 3p "Wärmepumpe" NYY-J 5x16 NH00 ohne-rcd');
    expect(svg).toContain('width="10" height="28"');
    expect(svg).toContain('gG 16A');
    const bom = billOfMaterials(plan);
    expect(bom.find((b) => b.description === 'Sicherung gG 16 A 1-polig D02')?.te).toBe(1.5);
    expect(bom.find((b) => b.description === 'Sicherung gG 63 A 3-polig NH00')?.te).toBe(6);
  });

  it('liest Betriebsklasse und Bauform der Vorsicherung', () => {
    const { plan, svg } = compile('zuleitung NYY-J 5x16 gG 63A NH00');
    expect(plan.feed).toMatchObject({ fuse: 63, fuseClass: 'gG', fuseSize: 'NH00' });
    expect(feedLine(plan.feed!)).toBe('zuleitung NYY-J 5x16 gG 63A NH00');
    expect(svg).toContain('Vorsicherung gG 63 A NH00');
  });
});
