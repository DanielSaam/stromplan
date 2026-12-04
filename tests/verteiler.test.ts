import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { addDistributor, appendGroup, compile, deleteDistributor, parse, phaseLoads, planAtLine, renameDistributor, setHeader } from '../src/core/index';
import type { Circuit, Diagnostic } from '../src/core/index';

const messages = (ds: Diagnostic[]) => ds.map((d) => d.message);
const BEISPIEL = readFileSync(new URL('../beispiele/haus-mit-unterverteilungen.strom', import.meta.url), 'utf8');

const SRC = `projekt "P"
verteiler "HV"
zuleitung NYM-J 5x16 50A
hauptschalter 63A 3p
üss typ 2
ls B32 3p "UV 1" NYM-J 5x10 8m nach "UV 1"
ls B16 L1 "Keller" NYM-J 3x2,5 ohne-rcd

verteiler "UV 1"
bearbeiter "D. M."
hauptschalter 40A 3p
rcd 40A 30mA typ A 4p:
  ls B16 L1 "Küche" NYM-J 3x2,5 2kW
  ls B16 3p "Herd" NYM-J 5x2,5 6kW
`;

describe('Mehrere Verteiler', () => {
  it('teilt den Text an jeder Zeile „verteiler“, Projektangaben gelten überall', () => {
    const { plans, diagnostics } = parse(SRC);
    expect(diagnostics.filter((d) => d.severity === 'fehler')).toEqual([]);
    expect(plans.map((p) => p.title)).toEqual(['HV', 'UV 1']);
    expect(plans.map((p) => p.author)).toEqual(['D. M.', 'D. M.']);
    expect(plans.map((p) => p.project)).toEqual(['P', 'P']);
    expect(plans[1].groups).toHaveLength(1);
    expect(plans[1].mainSwitch?.bmk).toBe('-Q1');
    // BMK zählen je Verteiler
    expect(plans[1].groups[0].bmk).toBe('-F1');
  });

  it('ältere Dateien mit einem Verteiler bleiben ein Verteiler, auch wenn „verteiler“ spät steht', () => {
    const { plans } = parse('ls B16 L1\nverteiler "UV EG"\nls B16 L2');
    expect(plans).toHaveLength(1);
    expect(plans[0].title).toBe('UV EG');
    expect(plans[0].groups).toHaveLength(2);
  });

  it('übernimmt die Zuleitung aus dem versorgenden Abgang', () => {
    const { plans } = parse(SRC);
    const uv = plans[1];
    expect(uv.supply?.plan).toBe(0);
    expect(uv.feed).toMatchObject({ derived: true, fuse: 32, source: 'HV -F2', cable: { cores: 5, crossSection: 10 } });
    expect((plans[0].groups[1] as Circuit).targetIndex).toBe(1);
  });

  it('zählt die Leistung der UV in der Phasenbelastung der HV mit', () => {
    const { plans } = parse(SRC);
    const loads = phaseLoads(plans[0]).map((l) => l.power);
    expect(loads).toEqual([4000, 2000, 2000]);
  });

  it('meldet unbekannte, doppelte und ringförmige Verknüpfungen', () => {
    expect(messages(parse('verteiler "A"\nls B16 3p nach "X"').diagnostics).join()).toMatch(/„X“ gibt es nicht/);
    expect(messages(parse('verteiler "A"\nls B16 3p nach "A"').diagnostics).join()).toMatch(/eigenen Verteiler/);
    expect(messages(parse('verteiler "A"\nls B16 3p nach "B"\nls B16 3p nach "B"\nverteiler "B"').diagnostics).join()).toMatch(/schon von A -F1/);
    expect(messages(parse('verteiler "A"\nls B16 3p nach "B"\nverteiler "B"\nls B16 3p nach "A"').diagnostics).join()).toMatch(/Ring/);
    expect(messages(parse('verteiler "A"\nverteiler "a"').diagnostics).join()).toMatch(/gibt es schon/);
  });

  it('warnt, wenn eine eigene Zuleitung nicht zum Abgang passt', () => {
    const ds = parse('verteiler "A"\nls B32 3p NYM-J 5x10 nach "B"\nverteiler "B"\nzuleitung NYM-J 5x6 25A').diagnostics;
    expect(messages(ds).join()).toMatch(/passt nicht zur Leitung/);
    expect(messages(ds).join()).toMatch(/Vorsicherung 25 A passt nicht/);
  });

  it('verlangt keinen RCD am Abgang zur UV', () => {
    const { diagnostics } = compile(SRC);
    expect(messages(diagnostics).join()).not.toMatch(/-F2 \(UV 1\): Kein RCD/);
  });

  it('nummeriert die Blätter durchs Projekt und verweist zwischen den Verteilern', () => {
    const { sheets, byPlan } = compile(SRC, { date: '01.01.2027' });
    // je Verteiler Plan, Stromkreisliste, Stückliste, Beschriftung; dazu Stückliste gesamt
    expect(byPlan.map((b) => b.all.length)).toEqual([4, 4]);
    // Blatt 2 ist die Verteilerübersicht
    expect(sheets).toHaveLength(11);
    expect(sheets[0]).toContain('>Titelblatt<');
    expect(sheets[1]).toContain('>Verteilerübersicht<');
    expect(sheets[1]).toContain('2 von 11');
    expect(sheets[2]).toContain('3 von 11');
    expect(sheets[6]).toContain('7 von 11');
    expect(sheets[10]).toContain('Stückliste gesamt');
    expect(byPlan[0].plan[0]).toContain('→ Blatt 7');
    expect(byPlan[1].plan[0]).toContain('von HV -F2, Blatt 3');
  });

  it('zeigt auf der Verteilerübersicht, wie die Verteiler zusammenhängen', () => {
    const { overview, sheets } = compile(BEISPIEL, { date: '01.01.2027' });
    expect(overview).toBe(sheets[1]);
    // Einspeisung, Verteiler mit Blattbereich, Abgänge mit Schutzorgan und Leitung
    expect(overview).toContain('>Zählerschrank<');
    expect(overview).toContain('>NYY-J 5x16<');
    expect(overview).toContain('>Vorsicherung 50 A<');
    expect(overview).toMatch(/data-v="0"[\s\S]*?>HV Keller</);
    expect(overview).toMatch(/>HV Keller -F\d+ \(Blatt 3\)</);
    expect(overview).toContain('>LS B32 3p<');
    expect(overview).toContain('>NYM-J 5x10 · 18 m<');
    expect(overview).toContain('>UV Obergeschoss<');
    expect(overview).toContain('>Obergeschoss, Flur<');
    // ein einzelner Verteiler braucht keine Übersicht
    expect(compile('verteiler "A"\nls B16 L1').overview).toBeUndefined();
  });

  it('das Beispiel mit Unterverteilungen hat keine Fehler', () => {
    const { plans, diagnostics } = compile(BEISPIEL);
    expect(plans).toHaveLength(3);
    expect(diagnostics.filter((d) => d.severity === 'fehler')).toEqual([]);
  });

  it('ordnet Zeilen dem Verteiler zu', () => {
    const { plans } = parse(SRC);
    expect(planAtLine(plans, 6).index).toBe(0);
    expect(planAtLine(plans, 12).index).toBe(1);
  });
});

describe('Verteiler bearbeiten', () => {
  it('legt einen Verteiler an und benennt einen unbenannten ersten', () => {
    const src = 'projekt "P"\nls B16 L1\n';
    const r = addDistributor(src, parse(src).plans, 'UV 2', ['hauptschalter 40A 3p']);
    const { plans } = parse(r.source);
    expect(plans.map((p) => p.title)).toEqual(['HV', 'UV 2']);
    expect(r.source.split('\n')[r.line! - 1]).toBe('verteiler "UV 2"');
  });

  it('hängt neue Gruppen am Ende des gewählten Verteilers an', () => {
    const plans = parse(SRC).plans;
    const r = appendGroup(SRC, ['ls B10 L2 "Neu"'], plans[0].lastLine);
    const after = parse(r.source).plans;
    expect(after[0].groups.map((g) => (g as Circuit).name)).toContain('Neu');
    expect(after[1].groups).toHaveLength(1);
  });

  it('benennt um und ändert die versorgenden Abgänge mit', () => {
    const plans = parse(SRC).plans;
    const r = renameDistributor(SRC, plans, plans[1], 'UV Keller');
    const after = parse(r.source);
    expect(after.plans[1].title).toBe('UV Keller');
    expect(after.plans[1].supply).toBeDefined();
    expect(after.diagnostics.filter((d) => d.severity === 'fehler')).toEqual([]);
    // leerer Name bei mehreren Verteilern: nichts ändern
    expect(renameDistributor(SRC, plans, plans[1], ' ').source).toBe(SRC);
  });

  it('löscht einen Verteiler samt Verweisen, Projektangaben bleiben', () => {
    const plans = parse(SRC).plans;
    const r = deleteDistributor(SRC, plans, plans[1]);
    const after = parse(r.source);
    expect(after.plans).toHaveLength(1);
    expect(after.plan.author).toBe('D. M.');
    expect(r.source).not.toMatch(/nach/);
    expect(after.diagnostics.filter((d) => d.severity === 'fehler')).toEqual([]);
  });

  it('fügt fehlende Projektangaben oben ein, nicht beim späteren Verteiler', () => {
    const plans = parse(SRC).plans;
    const r = setHeader(SRC, plans[1], 'firma', 'X GmbH');
    expect(r.line).toBeLessThan(plans[1].line!);
  });
});
