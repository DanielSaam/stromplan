import { describe, expect, it } from 'vitest';
import { billOfMaterials, compile, mainSwitchLine, parse, setHeader } from '../src/core/index';
import type { Circuit, Diagnostic } from '../src/core/index';

const messages = (ds: Diagnostic[], severity?: Diagnostic['severity']) =>
  ds.filter((d) => !severity || d.severity === severity).map((d) => d.message);

describe('Neozed-Lasttrennschalter als Hauptschalter', () => {
  it('liest Bauform und Sicherungseinsatz', () => {
    const m = parse('hauptschalter neozed 63A 3p D02 gG 35A').plan.mainSwitch!;
    expect(m).toMatchObject({ ratedCurrent: 63, poles: 3, neozed: { size: 'D02', fuseClass: 'gG', fuse: 35 } });
    // Bauform reicht, der Bemessungsstrom kommt dann aus der Bauform
    expect(parse('hauptschalter D02 gL35 3p').plan.mainSwitch).toMatchObject({ ratedCurrent: 63, neozed: { size: 'D02', fuseClass: 'gL', fuse: 35 } });
    // gewöhnlicher Hauptschalter bleibt wie gehabt
    expect(parse('hauptschalter 63A 3p').plan.mainSwitch!.neozed).toBeUndefined();
  });

  it('schreibt die Zeile zurück', () => {
    const line = 'hauptschalter neozed 63A 3p D02 gG 35A';
    expect(mainSwitchLine(parse(line).plan.mainSwitch!)).toBe(line);
    expect(mainSwitchLine(parse('hauptschalter 40A 3p').plan.mainSwitch!)).toBe('hauptschalter 40A 3p');
  });

  it('zeichnet das Symbol und führt die Einsätze in der Stückliste', () => {
    const { svg, plan } = compile('zuleitung NYM-J 5x10 50A\nhauptschalter neozed 63A 3p D02 gG 35A');
    expect(svg).toContain('Neozed-Lasttrennschalter D02 63A 3p, gG 35 A');
    expect(svg).toContain('transform="rotate(');
    const bom = billOfMaterials(plan);
    expect(bom.find((b) => b.description === 'Neozed-Lasttrennschalter D02 63 A 3-polig')?.te).toBe(4.5);
    expect(bom.find((b) => b.description === 'Neozed-Sicherungseinsatz gG 35 A D02')?.count).toBe(3);
  });

  it('prüft Einsatz gegen Schalter, Bauform und Vorsicherung', () => {
    const zuGross = compile('hauptschalter neozed 40A 3p gG 50A');
    expect(messages(zuGross.diagnostics, 'fehler').some((m) => m.includes('größer als der Bemessungsstrom'))).toBe(true);
    const bauform = compile('hauptschalter neozed 16A 3p D01 gG 25A');
    expect(messages(bauform.diagnostics, 'fehler').some((m) => m.includes('Bauform D01'))).toBe(true);
    const sel = compile('zuleitung NYM-J 5x10 35A\nhauptschalter neozed 63A 3p D02 gG 35A');
    expect(messages(sel.diagnostics, 'hinweis').some((m) => m.includes('Selektivität'))).toBe(true);
    // Schalter 40 A hinter 63 A Vorsicherung ist durch den eigenen Einsatz geschützt
    const ok = compile('zuleitung NYY-J 5x16 63A\nhauptschalter neozed 40A 3p D02 gG 35A');
    expect(messages(ok.diagnostics, 'warnung').filter((m) => m.includes('Hauptschalter'))).toEqual([]);
    const ohne = compile('hauptschalter neozed 63A 3p D02');
    expect(messages(ohne.diagnostics, 'hinweis').some((m) => m.includes('Sicherungseinsatz'))).toBe(true);
  });

  it('prüft die Bauform auch bei Sicherungen im Stromkreis', () => {
    const { diagnostics } = compile('sicherung gG 25A L1 D01 NYM-J 3x4');
    expect(messages(diagnostics, 'fehler').some((m) => m.includes('Bauform D01'))).toBe(true);
    expect((parse('sicherung gG 16A L1').plan.groups[0] as Circuit).ratedCurrent).toBe(16);
  });
});

describe('Örtlichkeit', () => {
  it('liest, zeigt und ändert die Örtlichkeit', () => {
    const src = 'projekt "Haus"\nanlage "Musterweg 1"\nörtlichkeit "Keller, Technikraum"';
    const { plan, planSheets, sheets } = compile(src);
    expect(plan.location).toBe('Keller, Technikraum');
    expect(planSheets[0]).toContain('Örtlichkeit');
    expect(planSheets[0]).toContain('Keller, Technikraum');
    expect(sheets[0]).toContain('Keller, Technikraum');
    const r = setHeader(src, plan, 'örtlichkeit', 'Garage');
    expect(r.source).toBe('projekt "Haus"\nanlage "Musterweg 1"\nörtlichkeit "Garage"');
    const neu = setHeader('projekt "Haus"\nanlage "Musterweg 1"', parse('projekt "Haus"\nanlage "Musterweg 1"').plan, 'örtlichkeit', 'Keller');
    expect(neu.source).toBe('projekt "Haus"\nanlage "Musterweg 1"\nörtlichkeit "Keller"');
    expect(parse('oertlichkeit "Keller"').plan.location).toBe('Keller');
  });
});
