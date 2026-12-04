import { describe, expect, it } from 'vitest';
import { compile, netLine, netOf, parse, setNet, suggestPhase } from '../src/core/index';
import type { Diagnostic } from '../src/core/index';

const messages = (ds: Diagnostic[], severity?: Diagnostic['severity']) =>
  ds.filter((d) => !severity || d.severity === severity).map((d) => d.message);

describe('Netzform', () => {
  it('liest netz mit Form, Versorgung und Erder', () => {
    const { plan, diagnostics } = parse('netz tt 1p erder 30Ω\nzuleitung NYY-J 2x6 32A');
    expect(messages(diagnostics, 'fehler')).toEqual([]);
    expect(plan.net).toMatchObject({ form: 'TT', phases: 1, earthResistance: 30, source: 'angegeben', line: 1 });
  });

  it('nimmt ohne Angabe TN-C-S Drehstrom an und weist darauf hin', () => {
    const { plan, diagnostics } = compile('zuleitung NYM-J 5x10 35A\nüss typ 2');
    expect(netOf(plan)).toMatchObject({ form: 'TN-C-S', phases: 3, source: 'angenommen' });
    expect(messages(diagnostics, 'hinweis').some((m) => m.includes('Netzform nicht angegeben'))).toBe(true);
  });

  it('meldet unbekannte Angaben und fehlende Netzform', () => {
    expect(messages(parse('netz 3p').diagnostics, 'fehler').length).toBeGreaterThan(0);
    expect(messages(parse('netz TT 3p blau').diagnostics, 'fehler').length).toBeGreaterThan(0);
  });

  it('akzeptiert im TT-Netz eine Zuleitung 2x6 bei Wechselstrom', () => {
    const { diagnostics } = compile('netz TT 1p erder 30Ω\nzuleitung NYY-J 2x6 32A\nhauptschalter 40A 2p\nüss typ 2\nrcd 40A 30mA typ A 2p:\n  ls B16 L1 "Steckdosen" NYM-J 3x2,5');
    expect(messages(diagnostics, 'fehler')).toEqual([]);
    expect(messages(diagnostics).filter((m) => m.includes('Adern'))).toEqual([]);
  });

  it('verlangt im TN-S-Netz 5 Adern bei Drehstrom', () => {
    const { diagnostics } = compile('netz TN-S 3p\nzuleitung NYM-J 3x10 35A');
    expect(messages(diagnostics, 'fehler').some((m) => m.includes('3 Adern') && m.includes('braucht 5'))).toBe(true);
  });

  it('prüft RA · IΔn ≤ 50 V im TT-Netz', () => {
    const ok = compile('netz TT 3p erder 100Ω\nzuleitung NYY-J 4x10 35A\nrcd 40A 300mA typ A 4p:\n  ls B16 L1 NYM-J 3x2,5');
    expect(messages(ok.diagnostics, 'fehler')).toEqual([]);
    const bad = compile('netz TT 3p erder 200Ω\nzuleitung NYY-J 4x10 35A\nrcd 40A 300mA typ A 4p:\n  ls B16 L1 NYM-J 3x2,5');
    expect(messages(bad.diagnostics, 'fehler').some((m) => m.includes('60 V'))).toBe(true);
  });

  it('warnt im TT-Netz vor Stromkreisen ohne RCD, auch mit ohne-rcd', () => {
    const { diagnostics } = compile('netz TT 3p erder 30Ω\nzuleitung NYY-J 4x10 35A\nls B16 L1 "Licht" NYM-J 3x1,5 ohne-rcd');
    expect(messages(diagnostics, 'warnung').some((m) => m.includes('TT-Netz'))).toBe(true);
  });

  it('meldet RCD im TN-C-Netz und zu dünnen PEN', () => {
    const { diagnostics } = compile('netz TN-C 3p\nzuleitung NYY-J 4x6 35A\nrcd 40A 30mA typ A 4p:\n  ls B16 L1 NYM-J 3x2,5');
    const f = messages(diagnostics, 'fehler');
    expect(f.some((m) => m.includes('TN-C'))).toBe(true);
    expect(f.some((m) => m.includes('PEN'))).toBe(true);
  });

  it('erlaubt bei Wechselstrom nur L1', () => {
    const { plan, diagnostics } = compile('netz TN-S 1p\nzuleitung NYM-J 3x10 35A\nls B16 L2 NYM-J 3x2,5\nls B16 3p NYM-J 5x2,5');
    const f = messages(diagnostics, 'fehler');
    expect(f.some((m) => m.includes('L2 gibt es'))).toBe(true);
    expect(f.some((m) => m.includes('Drehstromkreis'))).toBe(true);
    expect(suggestPhase(plan)).toBe('L1');
  });

  it('übernimmt das Netz im Unterverteiler (TN-C-S wird TN-S, 1p-Abgang ergibt Wechselstrom)', () => {
    const src = [
      'verteiler "HV"',
      'netz TN-C-S 3p',
      'zuleitung NYY-J 5x16 50A',
      'ls B32 3p "UV" NYM-J 5x10 nach "UV"',
      'ls B16 L1 "Garten" NYM-J 3x2,5 nach "Garten"',
      'verteiler "UV"',
      'verteiler "Garten"',
    ].join('\n');
    const { plans } = compile(src);
    expect(netOf(plans[1])).toMatchObject({ form: 'TN-S', phases: 3, source: 'übernommen' });
    expect(netOf(plans[2])).toMatchObject({ form: 'TN-S', phases: 1, source: 'übernommen' });
  });

  it('meldet Drehstrom an einem einphasigen Abgang und TN-C hinter TN-S', () => {
    const src = [
      'verteiler "HV"',
      'netz TN-S 3p',
      'zuleitung NYY-J 5x16 50A',
      'ls B16 L1 "Garten" NYM-J 3x2,5 nach "Garten"',
      'verteiler "Garten"',
      'netz TN-C 3p',
    ].join('\n');
    const f = messages(compile(src).diagnostics, 'fehler');
    expect(f.length).toBeGreaterThanOrEqual(2);
  });

  it('zeigt die Netzangabe im Plan', () => {
    const { svg } = compile('netz TT 1p erder 30Ω\nzuleitung NYY-J 2x6 32A');
    expect(svg).toContain('TT  1/N/PE ~ 230 V 50 Hz');
    expect(svg).toContain('RA = 30 Ω');
  });

  it('schreibt die Netzangabe zurück und fügt sie vor der Zuleitung ein', () => {
    expect(netLine({ form: 'TT', phases: 1, earthResistance: 30 })).toBe('netz TT 1p erder 30Ω');
    expect(netLine({ form: 'TN-S', phases: 3 })).toBe('netz TN-S 3p');
    const src = 'projekt "X"\nzuleitung NYY-J 2x6 32A\nls B16 L1';
    const r = setNet(src, parse(src).plan, { form: 'TT', phases: 1, earthResistance: 30 });
    expect(r.source).toBe('projekt "X"\nnetz TT 1p erder 30Ω\nzuleitung NYY-J 2x6 32A\nls B16 L1');
    const again = parse(r.source).plan;
    const changed = setNet(r.source, again, { form: 'TN-C-S', phases: 3 });
    expect(changed.source).toContain('netz TN-C-S 3p');
    expect(setNet(changed.source, parse(changed.source).plan, undefined).source).toBe(src);
  });

  it('erlaubt im TT-Netz Stromkreise ohne PE in der Leitung (Erder am Verbraucher)', () => {
    const tt = compile('netz TT 1p erder 30Ω\nzuleitung NYY-O 2x6 32A\nls B16 L1 "WHZ 1" NYY-O 2x6 18m 3kW ohne-rcd');
    expect(messages(tt.diagnostics, 'fehler')).toEqual([]);
    expect(messages(tt.diagnostics, 'hinweis').some((m) => m.includes('ohne PE'))).toBe(true);
    const tn = compile('netz TN-S 1p\nzuleitung NYY-J 3x6 32A\nls B16 L1 NYY-O 2x6');
    expect(messages(tn.diagnostics, 'fehler').some((m) => m.includes('2 Adern reichen nicht'))).toBe(true);
    const zuWenig = compile('netz TT 1p erder 30Ω\nzuleitung NYY-O 2x6 32A\nls B16 L1 NYY-O 1x6');
    expect(messages(zuWenig.diagnostics, 'fehler').some((m) => m.includes('braucht 2 (L, N)'))).toBe(true);
  });
});
