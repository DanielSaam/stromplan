import { describe, expect, it } from 'vitest';
import { addDistributor, billOfMaterials, compile, locationOf, mainSwitchLine, parse, setHeader, setOwnLocation } from '../src/core/index';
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

describe('Örtlichkeit je Verteiler', () => {
  const src = [
    'projekt "Haus"',
    'örtlichkeit "Keller, Technikraum"',
    'verteiler "HV"',
    'ls B32 3p "UV" NYM-J 5x10 nach "UV"',
    'verteiler "UV"',
    'örtlichkeit "Obergeschoss, Flur"',
    'ls B16 L1 NYM-J 3x2,5',
  ].join('\n');

  it('unter „verteiler“ gilt sie nur für diesen Verteiler', () => {
    const { plans, planSheets, sheets, diagnostics } = compile(src);
    expect(messages(diagnostics, 'fehler')).toEqual([]);
    expect(locationOf(plans[0])).toBe('Keller, Technikraum');
    expect(locationOf(plans[1])).toBe('Obergeschoss, Flur');
    expect(planSheets[0]).toContain('Keller, Technikraum');
    expect(planSheets[1]).toContain('Obergeschoss, Flur');
    expect(sheets[0]).toContain('HV: Keller, Technikraum · UV: Obergeschoss, Flur');
  });

  it('setzt, ändert und entfernt die eigene Örtlichkeit', () => {
    const { plans } = parse(src);
    const hv = setOwnLocation(src, plans[0], 'Keller, Hausanschlussraum');
    expect(hv.source.split('\n').slice(2, 4)).toEqual(['verteiler "HV"', 'örtlichkeit "Keller, Hausanschlussraum"']);
    expect(locationOf(parse(hv.source).plans[0])).toBe('Keller, Hausanschlussraum');
    const changed = setOwnLocation(src, plans[1], 'OG Bad');
    expect(changed.source).toContain('örtlichkeit "OG Bad"');
    const removed = setOwnLocation(src, plans[1], '');
    expect(locationOf(parse(removed.source).plans[1])).toBe('Keller, Technikraum');
  });

  it('Vorgabe wird bei mehreren Verteilern vor dem ersten eingefügt', () => {
    const ohne = src.replace('örtlichkeit "Keller, Technikraum"\n', '');
    const r = setHeader(ohne, parse(ohne).plans[1], 'örtlichkeit', 'Keller');
    const { plans } = parse(r.source);
    expect(plans[0].ownLocation).toBeUndefined();
    expect(locationOf(plans[0])).toBe('Keller');
  });

  it('bei einem Verteiler ist die Örtlichkeit unter „verteiler“ die des Projekts und bleibt es beim Hinzufügen', () => {
    const one = 'projekt "Haus"\nverteiler "UV"\nörtlichkeit "Keller"\nls B16 L1';
    const p = parse(one).plan;
    expect(p.location).toBe('Keller');
    expect(p.ownLocation).toBeUndefined();
    const two = addDistributor(one, parse(one).plans, 'UV 2', ['ls B16 L1']);
    const { plans } = parse(two.source);
    expect(plans.map((x) => locationOf(x))).toEqual(['Keller', 'Keller']);
  });
});
