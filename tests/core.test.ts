import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ampacity, billOfMaterials, compile, devices, railLayout, TE_MM, UNITS_PER_MM, DEFAULT_COLUMNS_PER_SHEET, paginatePlan, parse, phaseLoads, spaceRequirement, voltageDrop } from '../src/core/index';
import type { Circuit, Diagnostic, Rcd } from '../src/core/index';
import { textWidth } from '../src/core/svg';
import { fitLines } from '../src/core/sheets';

const messages = (ds: Diagnostic[], severity?: Diagnostic['severity']) =>
  ds.filter((d) => !severity || d.severity === severity).map((d) => d.message);

/** Kopf ohne Hinweise auf fehlende Zuleitung / ÜSS. */
const HEAD = 'zuleitung NYM-J 5x10 von "Zählerschrank" 35A\nhauptschalter 63A 3p\nüss typ 2\n';

describe('Parser', () => {
  it('liest das Beispiel ohne Fehler', () => {
    const src = readFileSync(new URL('../beispiele/einfamilienhaus.strom', import.meta.url), 'utf8');
    const { diagnostics, plan, svg } = compile(src);
    expect(messages(diagnostics, 'fehler')).toEqual([]);
    expect(plan.title).toBe('UV Erdgeschoss');
    expect(plan.groups).toHaveLength(7);
    expect(svg).toContain('<svg');
    expect(svg).toContain('Wallbox Garage');
  });

  it('erkennt Angaben unabhängig von der Reihenfolge', () => {
    const { plan, diagnostics } = parse('rcd 40A typ A 30mA:\n  ls "Küche" NYM-J 3x2,5 L2 B16 18m 2,5kW');
    expect(diagnostics.filter((d) => d.severity === 'fehler')).toEqual([]);
    const rcd = plan.groups[0] as Rcd;
    expect(rcd).toMatchObject({ kind: 'rcd', ratedCurrent: 40, residualCurrent: 30, rcdType: 'A', poles: 4 });
    expect(rcd.children[0]).toMatchObject({
      characteristic: 'B',
      ratedCurrent: 16,
      phases: ['L2'],
      name: 'Küche',
      cable: { type: 'NYM-J', cores: 3, crossSection: 2.5 },
      length: 18,
      power: 2500,
    });
  });

  it('ordnet eingerückte Zeilen dem RCD zu und beendet den Block beim Ausrücken', () => {
    const { plan } = parse('rcd 40A 30mA typ A:\n  ls B16 L1\n  ls B16 L2\nls B10 L3 ohne-rcd');
    expect(plan.groups).toHaveLength(2);
    expect((plan.groups[0] as Rcd).children).toHaveLength(2);
    expect(plan.groups[1].kind).toBe('ls');
  });

  it('vergibt BMK fortlaufend und überspringt selbst vergebene', () => {
    const { plan } = parse('hauptschalter 63A\nrcd 40A 30mA typ A:\n  ls B16 L1 -F2\n  ls B16 L2\nrcbo B16 30mA typ A L3');
    const rcd = plan.groups[0] as Rcd;
    expect(plan.mainSwitch!.bmk).toBe('-Q1');
    expect(rcd.bmk).toBe('-F1');
    expect(rcd.children.map((c) => c.bmk)).toEqual(['-F2', '-F3']);
    expect(plan.groups[1].bmk).toBe('-F4');
  });

  it('meldet doppelte BMK', () => {
    const { diagnostics } = parse('ls B16 L1 -F1\nls B16 L2 -F1');
    expect(messages(diagnostics, 'fehler')).toContain('BMK -F1 ist bereits in Zeile 1 vergeben');
  });

  it('meldet unbekannte Schlüsselwörter und Angaben mit Zeilennummer', () => {
    const { diagnostics } = parse('verteiler "X"\nsteckdose B16\nls B16 L1 blau');
    expect(diagnostics).toContainEqual(expect.objectContaining({ severity: 'fehler', line: 2 }));
    expect(diagnostics).toContainEqual({ severity: 'fehler', line: 3, message: 'Unbekannte Angabe „blau“' });
  });

  it('meldet eingerückte Zeilen ohne RCD', () => {
    const { diagnostics } = parse('ls B16 L1\n  ls B16 L2');
    expect(diagnostics).toContainEqual(expect.objectContaining({ severity: 'fehler', line: 2, message: 'Eingerückte Zeile ohne übergeordneten RCD' }));
  });

  it('versteht Kommentare, „typ A“ und „typA“ sowie Drehstrom', () => {
    const { plan, diagnostics } = parse('# Kommentar\nrcbo B16 30mA typB 3p "Wallbox" # Garage');
    expect(diagnostics.filter((d) => d.severity === 'fehler')).toEqual([]);
    const c = plan.groups[0] as Circuit;
    expect(c).toMatchObject({ kind: 'rcbo', rcdType: 'B', threePhase: true, phases: ['L1', 'L2', 'L3'], name: 'Wallbox' });
  });
});

describe('Prüfungen', () => {
  const check = (body: string) => compile(HEAD + body).diagnostics;

  it('ein sauberer Plan hat keine Fehler und Warnungen', () => {
    const ds = check('rcd 40A 30mA typ A:\n  ls B16 L1 "Steckdosen" NYM-J 3x2,5 10m');
    expect(ds.filter((d) => d.severity !== 'hinweis')).toEqual([]);
  });

  it('Querschnitt zu klein für den LS', () => {
    const ds = check('rcd 40A 30mA typ A:\n  ls B20 L1 NYM-J 3x1,5');
    expect(messages(ds, 'fehler')).toEqual([expect.stringContaining('B20 an 1,5 mm² ist zu hoch, Iz = 19,5 A')]);
  });

  it('berücksichtigt die Verlegeart', () => {
    expect(ampacity(1.5, 'B2', 2)).toBe(16.5);
    expect(ampacity(1.5, 'A1', 2)).toBe(14.5);
    const ds = check('rcd 40A 30mA typ A:\n  ls B16 L1 NYM-J 3x1,5 verlegeart A1');
    expect(messages(ds, 'fehler')).toEqual([expect.stringContaining('Verlegeart A1')]);
  });

  it('zu wenige Adern', () => {
    const ds = check('rcd 40A 30mA typ A:\n  ls B16 3p NYM-J 3x2,5');
    expect(messages(ds, 'fehler')).toEqual([expect.stringContaining('3 Adern reichen nicht')]);
  });

  it('fehlender RCD wird gewarnt, außer mit ohne-rcd', () => {
    expect(messages(check('ls B16 L1 NYM-J 3x2,5'), 'warnung')).toEqual([expect.stringContaining('Kein RCD ≤ 30 mA')]);
    expect(messages(check('ls B16 L1 NYM-J 3x2,5 ohne-rcd'), 'warnung')).toEqual([]);
    expect(messages(check('rcd 40A 300mA typ A:\n  ls B16 L1 NYM-J 3x2,5'), 'warnung')).toEqual([expect.stringContaining('Kein RCD ≤ 30 mA')]);
  });

  it('Wallbox braucht Typ B oder DC-Erkennung', () => {
    const typA = 'rcbo B16 30mA typ A 3p "Wallbox" NYM-J 5x6';
    expect(messages(check(typA), 'warnung')).toEqual([expect.stringContaining('Ladepunkt braucht RCD Typ B')]);
    expect(messages(check(typA + ' dc-erkennung'), 'warnung')).toEqual([]);
    expect(messages(check('rcbo B16 30mA typ B 3p "Wallbox" NYM-J 5x6'), 'warnung')).toEqual([]);
  });

  it('Typ AC wird gewarnt', () => {
    expect(messages(check('rcd 40A 30mA typ AC:\n  ls B16 L1 NYM-J 3x2,5'), 'warnung')).toEqual([expect.stringContaining('Typ AC')]);
  });

  it('2-poliger RCD mit Stromkreisen auf verschiedenen Phasen', () => {
    const ds = check('rcd 40A 30mA typ A 2p:\n  ls B16 L1 NYM-J 3x2,5\n  ls B16 L2 NYM-J 3x2,5');
    expect(messages(ds, 'fehler')).toEqual([expect.stringContaining('2-poliger RCD führt nur einen Außenleiter')]);
  });

  it('Stromkreise übernehmen die Phase eines 2-poligen RCD', () => {
    const { plan } = parse('rcd 25A 30mA typ A 2p L2:\n  ls B16 NYM-J 3x2,5');
    expect((plan.groups[0] as Rcd).children[0].phases).toEqual(['L2']);
  });

  it('Drehstrom hinter 2-poligem RCD', () => {
    const ds = check('rcd 40A 30mA typ A 2p:\n  ls B16 3p NYM-J 5x2,5');
    expect(messages(ds, 'fehler')).toEqual([expect.stringContaining('Drehstromkreis hinter 2-poligem RCD')]);
  });

  it('Zuleitung zu hoch abgesichert', () => {
    const ds = compile('zuleitung NYM-J 5x6 63A\nüss typ 2').diagnostics;
    expect(messages(ds, 'fehler')).toEqual([expect.stringContaining('Zuleitung 6 mm²')]);
  });

  it('Hauptschalter kleiner als Vorsicherung', () => {
    const ds = compile('zuleitung NYM-J 5x16 63A\nhauptschalter 40A\nüss typ 2').diagnostics;
    expect(messages(ds, 'warnung')).toEqual([expect.stringContaining('Hauptschalter (40 A) ist kleiner als die Vorsicherung')]);
  });

  it('Spannungsfall', () => {
    const { plan } = parse('ls B16 L1 NYM-J 3x1,5 40m');
    const du = voltageDrop(plan.groups[0] as Circuit)!;
    // 2 · 40 m · 16 A / (56 · 1,5 mm²) / 230 V = 6,63 %
    expect(du).toBeCloseTo(6.63, 2);
    expect(messages(check('rcd 40A 30mA typ A:\n  ls B10 L1 NYM-J 3x1,5 40m'), 'warnung')).toEqual([expect.stringContaining('Spannungsfall')]);
  });

  it('Phasenbelastung und Schieflast', () => {
    const body = 'rcd 40A 30mA typ A:\n  ls B16 L1 NYM-J 3x2,5 3kW\n  ls B16 L1 NYM-J 3x2,5 3,5kW\n  ls B16 3p NYM-J 5x2,5 6kW';
    const { plan, diagnostics } = compile(HEAD + body);
    expect(phaseLoads(plan)).toEqual([
      { phase: 'L1', circuits: 3, power: 8500 },
      { phase: 'L2', circuits: 1, power: 2000 },
      { phase: 'L3', circuits: 1, power: 2000 },
    ]);
    expect(messages(diagnostics, 'hinweis')).toContainEqual(expect.stringContaining('Schieflast'));
  });
});

describe('Listen', () => {
  it('Stückliste und Platzbedarf', () => {
    const { plan } = parse(HEAD + 'rcd 40A 30mA typ A:\n  ls B16 L1\n  ls B16 L2\n  ls B16 3p\nrcbo B16 30mA typ A L3');
    expect(billOfMaterials(plan)).toEqual([
      { count: 1, description: 'Hauptschalter 63 A 3-polig', te: 3 },
      { count: 1, description: 'Überspannungsschutz Typ 2', te: 4 },
      { count: 1, description: 'RCD 40 A / 30 mA Typ A 4-polig', te: 4 },
      { count: 2, description: 'LS B16 1-polig', te: 1 },
      { count: 1, description: 'LS B16 3-polig', te: 3 },
      { count: 1, description: 'FI/LS B16 30mA Typ A 1+N-polig', te: 2 },
    ]);
    expect(spaceRequirement(plan)).toEqual({ te: 18, rows: 2 });
  });
});

describe('Druckblätter', () => {
  const src = readFileSync(new URL('../beispiele/einfamilienhaus.strom', import.meta.url), 'utf8');

  it('erzeugt Plan, Stromkreisliste, Stückliste und Beschriftung mit Blattnummern', () => {
    const { sheets, svg } = compile(src, { date: '01.01.2027' });
    expect(sheets).toHaveLength(5);
    expect(sheets[0]).toContain('>Titelblatt<');
    expect(sheets[0]).toContain('1 von 5');
    expect(sheets[1]).toBe(svg);
    expect(sheets[1]).toContain('2 von 5');
    expect(sheets[2]).toContain('Stromkreisliste');
    expect(sheets[2]).toContain('3 von 5');
    expect(sheets[2]).toContain('Wallbox Garage');
    expect(sheets[2]).toContain('Phasenbelastung');
    expect(sheets[3]).toContain('Stückliste');
    expect(sheets[3]).toContain('4 von 5');
    expect(sheets[4]).toContain('>Beschriftungsstreifen<');
    expect(sheets[4]).toContain('5 von 5');
    expect(sheets[3]).toContain('Platzbedarf: 36,5 TE');
    for (const s of sheets) expect(s).toContain('UV Erdgeschoss');
  });

  it('verteilt lange Stromkreislisten auf Folgeblätter mit wiederholtem Kopf', () => {
    let text = HEAD + 'rcd 40A 30mA typ A:\n';
    for (let i = 1; i <= 70; i++) text += `  ls B16 L1 "Kreis ${i}" NYM-J 3x2,5\n`;
    const { sheets } = compile(text);
    const lists = sheets.slice(1).filter((s) => s.includes('>Stromkreisliste<'));
    expect(lists.length).toBeGreaterThan(1);
    expect(sheets.at(-1)).toContain(`${sheets.length} von ${sheets.length}`);
    for (const s of lists) expect(s).toContain('>Schutzorgan<');
    expect(lists[0]).toContain('Teil 1 von');
    // jeder Stromkreis genau einmal
    const all = lists.join('');
    for (const n of [1, 35, 70]) expect(all.split(`>Kreis ${n}<`).length - 1).toBe(1);
  });

  it('liefert auch für einen leeren Plan druckbare Blätter', () => {
    const { sheets } = compile('');
    expect(sheets).toHaveLength(5);
    expect(sheets[0]).toContain('>Stromlaufplan<');
    expect(sheets[2]).toContain('Keine Einträge.');
    expect(sheets[4]).toContain('Keine Einträge.');
  });
});

describe('Schriftfeld', () => {
  it('liest Anlage, Auftraggeber und Firma und druckt sie auf jedes Blatt', () => {
    const src = 'projekt "EFH"\nanlage "Musterweg 1, 12345 Musterstadt"\nauftraggeber "Familie Muster"\nbearbeiter "D. M."\nfirma "Elektro Muster GmbH"\n' + HEAD;
    const { plan, diagnostics, sheets } = compile(src);
    expect(messages(diagnostics, 'fehler')).toEqual([]);
    expect(plan).toMatchObject({ site: 'Musterweg 1, 12345 Musterstadt', client: 'Familie Muster', company: 'Elektro Muster GmbH' });
    expect(plan.headerLines).toMatchObject({ anlage: 2, auftraggeber: 3, firma: 5 });
    for (const svg of sheets) {
      expect(svg).toContain('class="schriftfeld"');
      for (const t of ['Anlage', 'Musterweg 1, 12345 Musterstadt', 'Familie Muster', 'Elektro Muster GmbH']) expect(svg).toContain(`>${t}</text>`);
    }
  });

  it('verkleinert oder kürzt zu lange Angaben, statt über den Rand zu schreiben', () => {
    const long = 'Sehr lange Anlagenadresse mit Gebäudeteil, Stockwerk und Raumnummer, Hauptstraße 123a, 12345 Irgendwo';
    const { svg } = compile(`anlage "${long}"\n` + HEAD);
    const m = svg.match(/<text stroke="none" x="([\d.]+)" y="[\d.]+" font-size="([\d.]+)">([^<]*)<\/text>/g)!.find((t) => t.includes('Sehr lange'))!;
    const [, , size, text] = m.match(/x="([\d.]+)" y="[\d.]+" font-size="([\d.]+)">([^<]*)</)!;
    expect(Number(size)).toBeGreaterThanOrEqual(6);
    expect(textWidth(text, Number(size))).toBeLessThanOrEqual(360 - 80 - 12);
  });
});

describe('Plan', () => {
  /** rechte Kante der ÜSS-Beschriftung und linke Kante der gestrichelten Wirklinie des ersten RCD */
  function edges(text: string) {
    const { svg } = compile(text);
    const label = svg.match(/<text stroke="none" x="([\d.]+)"[^>]*>ÜSS Typ 2</)!;
    const trip = svg.match(/<polyline points="[\d.]+,[\d.]+ ([\d.]+),[^"]*" fill="none" stroke-dasharray/)!;
    return { labelRight: Number(label[1]) + textWidth('ÜSS Typ 2', 9), tripLeft: Number(trip[1]) };
  }

  it('ÜSS-Beschriftung überlappt bei wenigen Kreisen nicht den RCD daneben', () => {
    const { labelRight, tripLeft } = edges(HEAD + 'rcd 40A 30mA typ A:\n  ls B16 L1 "Steckdosen" NYM-J 3x2,5\n');
    expect(labelRight).toBeLessThan(tripLeft);
  });

  it('lässt das Raster bei RCDs mit vielen Kreisen unverändert', () => {
    let text = HEAD + 'rcd 40A 30mA typ A:\n';
    for (let i = 1; i <= 4; i++) text += `  ls B16 L1 "Kreis ${i}" NYM-J 3x2,5\n`;
    const { svg } = compile(text);
    // Kreise liegen weiter im 76er-Raster direkt neben dem ÜSS (x = 180, 256, …)
    expect(svg).toContain('<line x1="256" y1="310" x2="484" y2="310" stroke-width="2.5"/>');
  });
});

describe('Planblätter', () => {
  /** n RCDs mit je k Stromkreisen hinter dem üblichen Kopf (mit ÜSS) */
  function rcds(n: number, k: number, extra = '') {
    let text = HEAD + extra;
    let no = 1;
    for (let r = 0; r < n; r++) {
      text += 'rcd 40A 30mA typ A:\n';
      for (let i = 0; i < k; i++) text += `  ls B16 L1 "Kreis ${no++}" NYM-J 3x2,5\n`;
    }
    return text;
  }
  const width = (svg: string) => Number(svg.match(/<svg[^>]* width="(\d+)"/)![1]);
  const columns = (part: ReturnType<typeof paginatePlan>[number]) =>
    part.reduce((n, p) => n + (p.group.kind === 'rcd' ? Math.max(1, p.children!.length) : 1), 0);

  it('bleibt beim Beispiel auf einem Blatt', () => {
    const src = readFileSync(new URL('../beispiele/einfamilienhaus.strom', import.meta.url), 'utf8');
    const { planSheets, sheets } = compile(src);
    expect(planSheets).toHaveLength(1);
    expect(sheets).toHaveLength(5);
  });

  it('verteilt 48 Stromkreise an RCD-Grenzen auf mehrere Blätter gleicher Größe', () => {
    const { plan, planSheets, sheets } = compile(rcds(12, 4));
    const pages = paginatePlan(plan);
    // ÜSS + 12 × 4 Kreise = 49 Spalten, je Blatt höchstens 14 und nur ganze RCDs → 13, 12, 12, 12
    expect(pages.map(columns)).toEqual([13, 12, 12, 12]);
    for (const p of pages) for (const part of p) expect(part.continued || part.more).toBeFalsy();
    expect(planSheets).toHaveLength(4);
    expect(sheets.slice(1, 5)).toEqual(planSheets);
    expect(sheets[5]).toContain('>Stromkreisliste<');
    planSheets.forEach((s, i) => expect(s).toContain(`>${i + 2} von ${sheets.length}<`));
    // gleicher Maßstab wie ein einzelnes Blatt: keines wird breiter als die Mindestgröße
    for (const s of planSheets) expect(width(s)).toBe(1319);
    // Zuleitung nur auf Blatt 1, Sammelschiene mit Verweisen
    expect(planSheets[0]).toContain('>Zuleitung<');
    expect(planSheets[1]).not.toContain('>Zuleitung<');
    expect(planSheets[0]).toContain('>Blatt 3<');
    expect(planSheets[1]).toContain('>von Blatt 2<');
    expect(planSheets[3]).toContain('>von Blatt 4<');
    expect(planSheets[3]).not.toContain('>Blatt 6<');
    // jeder Stromkreis genau einmal
    const all = planSheets.join('');
    for (let n = 1; n <= 48; n++) expect(all.split(`>Kreis ${n}<`).length - 1).toBe(1);
  });

  it('teilt einen RCD mit mehr Kreisen als auf ein Blatt passen, mit Fortsetzungsverweis', () => {
    const { plan, planSheets } = compile(rcds(1, 30));
    const pages = paginatePlan(plan);
    expect(pages.map(columns)).toEqual([14, 14, 3]);
    expect(pages[0][1]).toMatchObject({ more: true, continued: false });
    expect(pages[1][0]).toMatchObject({ more: true, continued: true });
    expect(pages[2][0]).toMatchObject({ more: false, continued: true });
    expect(planSheets[1]).toContain('>-F2 Fortsetzung<');
    expect(planSheets[1]).toContain('>von Blatt 2<');
    expect(planSheets[1]).toContain('>Blatt 4<');
    // nur ein RCD-Symbol (Blatt 1); auf den Folgeblättern hängt nichts an der Sammelschiene
    expect(planSheets[1]).not.toContain('3/N/PE');
  });

  it('nimmt die Höchstzahl aus „kreise je blatt“', () => {
    const { plan, planSheets, diagnostics } = compile(rcds(4, 4, 'kreise je blatt 8\n'));
    expect(DEFAULT_COLUMNS_PER_SHEET).toBe(14);
    expect(plan.columnsPerSheet).toBe(8);
    expect(messages(diagnostics, 'fehler')).toEqual([]);
    expect(paginatePlan(plan).map(columns)).toEqual([5, 8, 4]);
    expect(planSheets).toHaveLength(3);
  });

  it('meldet falsche Schreibweise und zu große Werte', () => {
    expect(messages(parse('kreise blatt 8').diagnostics, 'fehler')).toEqual(['Schreibweise: kreise je blatt 14']);
    expect(messages(parse('kreise je blatt 0').diagnostics, 'fehler')).toHaveLength(1);
    expect(parse('kreise pro blatt 20').plan.columnsPerSheet).toBe(20);
    expect(messages(parse('kreise pro blatt 20').diagnostics, 'hinweis')[0]).toMatch(/verkleinert/);
  });
});

describe('Beschriftungsstreifen', () => {
  const src = readFileSync(new URL('../beispiele/einfamilienhaus.strom', import.meta.url), 'utf8');

  it('Geräte in Einbaureihenfolge mit Breite und Beschriftung', () => {
    const { plan } = parse(src);
    const ds = devices(plan);
    expect(ds.map((d) => `${d.bmk}:${d.te}`).slice(0, 4)).toEqual(['-Q1:3', '-F1:4', '-F2:4', '-F3:1']);
    expect(ds.find((d) => d.bmk === '-F5')).toMatchObject({ te: 3, label: 'Herd', rating: 'B16', group: '-F2' });
    expect(ds.find((d) => d.bmk === '-F2')!.label).toBe('RCD für -F3 … -F6');
    expect(ds.find((d) => d.bmk === '-F12')).toMatchObject({ te: 1.5, label: 'Außensteckdosen Terrasse', rating: 'gG 16A', group: '-F7' });
    expect(ds.find((d) => d.bmk === '-F16')).toMatchObject({ te: 4, label: 'Wallbox Garage' });
    // Summe wie Platzbedarf der Stückliste
    expect(ds.reduce((s, d) => s + d.te, 0)).toBe(spaceRequirement(plan).te);
  });

  it('RCD-Gruppen bleiben auf einer Hutschiene', () => {
    const { plan } = parse(src);
    const rails = railLayout(plan);
    expect(rails.map((r) => r.devices.map((d) => d.bmk).join(' '))).toEqual([
      '-Q1 -F1',
      '-F2 -F3 -F4 -F5 -F6',
      '-F7 -F8 -F9 -F10 -F11 -F12 -F13',
      '-F14 -F15 -F16',
    ]);
    for (const r of rails) expect(r.te).toBeLessThanOrEqual(12);
  });

  it('teilt nur eine RCD-Gruppe, die breiter als eine Hutschiene ist', () => {
    let text = 'rcd 40A 30mA typ A 4p:\n';
    for (let i = 0; i < 10; i++) text += '  ls B16 L1\n';
    const rails = railLayout(parse(text).plan);
    expect(rails.map((r) => r.te)).toEqual([12, 2]);
  });

  it('ist maßhaltig: Blatt in mm, Feldbreite = TE × 17,5 mm', () => {
    const { sheets } = compile(src);
    const svg = sheets[4];
    expect(svg).toMatch(/<svg[^>]* width="274mm" height="188mm" viewBox="0 0 1319 905"/);
    // Hutschiene 12 TE = 210 mm
    expect(svg).toContain(`width="${Math.round(12 * TE_MM * UNITS_PER_MM * 100) / 100}"`);
    // Trennlinie nach -Q1 (3 TE) bei 52,5 mm vom linken Rand des Streifens
    const x = Math.round(3 * TE_MM * UNITS_PER_MM * 100) / 100 + 40;
    expect(svg).toContain(`x1="${x}"`);
    expect(svg).toContain('>Küche<');
    expect(svg).toContain('Kontrollmaß');
    // die übrigen Blätter behalten ihre Pixelgröße
    expect(sheets[2]).toMatch(/<svg[^>]* width="1319" height="905"/);
  });

  it('bricht Namen auf die Feldbreite um und kürzt zu lange Texte', () => {
    const max = 15.9 * UNITS_PER_MM;
    const size = 2.1 * UNITS_PER_MM;
    const lines = fitLines('Küche Arbeitsfläche links', max, size, 3);
    expect(lines).toEqual(['Küche', 'Arbeitsfläche', 'links']);
    const long = fitLines('Außensteckdosen Terrasse und Gartenhaus hinten', max, size, 3);
    expect(long).toHaveLength(3);
    expect(long[2].endsWith('…')).toBe(true);
    for (const l of [...lines, ...long]) expect(textWidth(l, size)).toBeLessThanOrEqual(max);
    const word = fitLines('Unterverteilungszuleitung', max, size, 3);
    expect(word.length).toBeGreaterThan(1);
    expect(word[0].endsWith('-')).toBe(true);
  });
});

describe('Titelblatt', () => {
  const src = readFileSync(new URL('../beispiele/einfamilienhaus.strom', import.meta.url), 'utf8');

  it('steht vorne mit Projektangaben und Inhaltsverzeichnis', () => {
    const { sheets } = compile(src, { date: '01.01.2027' });
    const t = sheets[0];
    expect(t).toContain('>Einfamilienhaus Muster<');
    expect(t).toContain('>Musterweg 1, 12345 Musterstadt<');
    expect(t).toContain('>Familie Muster<');
    expect(t).toContain('>Elektro Muster GmbH, D. M.<');
    expect(t).toContain('>Änderungsstand<');
    // Inhalt: jede Blattart mit Blattnummer
    for (const [k, n] of [['Titelblatt', 1], ['Einpoliger Übersichtsschaltplan', 2], ['Stromkreisliste', 3], ['Stückliste', 4], ['Beschriftungsstreifen', 5]] as const) {
      expect(t).toMatch(new RegExp(`>${k}<[\\s\\S]*?>${n}<`));
    }
  });

  it('gruppiert das Inhaltsverzeichnis nach Verteilern und nennt Blattbereiche', () => {
    let text = 'projekt "P"\nverteiler "HV"\nrcd 40A 30mA typ A:\n';
    for (let i = 1; i <= 30; i++) text += `  ls B16 L1 "Kreis ${i}"\n`;
    text += 'ls B32 3p nach "UV"\nverteiler "UV"\nls B16 L1 "X"\n';
    const { sheets } = compile(text);
    const t = sheets[0];
    expect(t).toMatch(/>HV<[\s\S]*?>Einpoliger Übersichtsschaltplan<[\s\S]*?>3–5</);
    expect(t).toContain('>Verteilerübersicht<');
    expect(t).toContain('>UV<');
    expect(t).toContain('>Stückliste gesamt (alle Verteiler)<');
    expect(t).toContain(`>${sheets.length}<`);
  });
});
