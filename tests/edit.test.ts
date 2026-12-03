import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  addToRcd,
  appendGroup,
  circuitLine,
  deleteElement,
  feedLine,
  mainSwitchLine,
  moveCircuit,
  moveElement,
  parse,
  rcdLine,
  replaceLine,
  setHeader,
  spdLine,
  suggestPhase,
} from '../src/core/index';
import type { Circuit, Rcd } from '../src/core/index';

const example = readFileSync(new URL('../beispiele/einfamilienhaus.strom', import.meta.url), 'utf8');

/** Vergleichbare Form eines Plans (ohne Zeilennummern). */
function shape(src: string) {
  const { plan } = parse(src);
  const strip = (o: object) => JSON.parse(JSON.stringify(o, (k, v) => (k === 'line' || k === 'headerLines' ? undefined : v instanceof Set ? [...v] : v)));
  return strip(plan);
}

describe('Rückschreiben (serialize)', () => {
  it('jede Zeile des Beispiels ergibt neu geschrieben dasselbe Modell', () => {
    const { plan } = parse(example);
    let src = example;
    src = replaceLine(src, plan.feed!.line, feedLine(plan.feed!)).source;
    src = replaceLine(src, plan.mainSwitch!.line, mainSwitchLine(plan.mainSwitch!)).source;
    for (const g of plan.groups) {
      if (g.kind === 'spd') src = replaceLine(src, g.line, spdLine(g)).source;
      else if (g.kind === 'rcd') {
        src = replaceLine(src, g.line, rcdLine(g)).source;
        for (const c of g.children) src = replaceLine(src, c.line, circuitLine(c, g)).source;
      } else src = replaceLine(src, g.line, circuitLine(g)).source;
    }
    expect(shape(src)).toEqual(shape(example));
  });

  it('schreibt alle Angaben eines Stromkreises', () => {
    const src = 'ls C10 L2 "Werkstatt" H07RN-F 3x1,5 12,5m 800W verlegeart B2 ohne-rcd -F9';
    const c = parse(src).plan.groups[0] as Circuit;
    expect(circuitLine(c)).toBe('ls C10 L2 "Werkstatt" H07RN-F 3x1,5 12,5m 800W verlegeart B2 ohne-rcd -F9');
  });

  it('automatische BMK werden nicht in den Text geschrieben', () => {
    const c = parse('ls B16 L1').plan.groups[0] as Circuit;
    expect(c.bmk).toBe('-F1');
    expect(circuitLine(c)).toBe('ls B16 L1');
  });

  it('Phase eines 2-poligen RCD wird nicht wiederholt', () => {
    const rcd = parse('rcd 25A 30mA typ A 2p L3:\n  ls B16').plan.groups[0] as Rcd;
    expect(rcdLine(rcd)).toBe('rcd 25A 30mA typ A 2p L3:');
    expect(circuitLine(rcd.children[0], rcd)).toBe('ls B16');
  });

  it('Anführungszeichen und # in Bezeichnungen', () => {
    const c = parse('ls B16 L1 "Raum #2"  # Kommentar').plan.groups[0] as Circuit;
    expect(c.name).toBe('Raum #2');
    expect(circuitLine({ ...c, name: 'Zoll "6"' })).toBe(`ls B16 L1 "Zoll '6'"`);
  });
});

describe('Textänderungen (edit)', () => {
  it('replaceLine behält Einrückung und Kommentar', () => {
    const r = replaceLine('rcd 40A:\n    ls B16 L1   # wichtig', 2, 'ls B10 L2');
    expect(r.source).toBe('rcd 40A:\n    ls B10 L2 # wichtig');
  });

  it('neuer Stromkreis am Ende eines RCD mit gleicher Einrückung', () => {
    const src = 'rcd 40A 30mA typ A:\n    ls B16 L1\n\nrcbo B16 L2';
    const rcd = parse(src).plan.groups[0] as Rcd;
    const r = addToRcd(src, rcd, 'ls B10 L3');
    expect(r.source).toBe('rcd 40A 30mA typ A:\n    ls B16 L1\n    ls B10 L3\n\nrcbo B16 L2');
    expect(r.line).toBe(3);
  });

  it('neuer Stromkreis in leerem RCD wird um 2 Zeichen eingerückt', () => {
    const src = 'rcd 40A 30mA typ A:';
    const r = addToRcd(src, parse(src).plan.groups[0] as Rcd, 'ls B16 L1');
    expect(r.source).toBe('rcd 40A 30mA typ A:\n  ls B16 L1');
  });

  it('appendGroup hängt mit Leerzeile an', () => {
    const r = appendGroup('ls B16 L1\n\n\n', ['rcd 40A 30mA typ A 4p:', '  ls B16 L2']);
    expect(r.source).toBe('ls B16 L1\n\nrcd 40A 30mA typ A 4p:\n  ls B16 L2\n');
    expect(r.line).toBe(3);
  });

  it('RCD löschen entfernt seine Stromkreise', () => {
    const src = 'üss typ 2\n\nrcd 40A:\n  ls B16 L1\n  ls B16 L2\n\nrcbo B16 L3';
    const rcd = parse(src).plan.groups[1];
    expect(deleteElement(src, rcd).source).toBe('üss typ 2\n\nrcbo B16 L3');
  });

  it('Stromkreise im RCD verschieben', () => {
    const src = 'rcd 40A:\n  ls B16 L1 "A"\n  ls B16 L2 "B"';
    const { plan } = parse(src);
    const b = (plan.groups[0] as Rcd).children[1];
    const r = moveElement(src, plan, b, -1);
    expect(r.source).toBe('rcd 40A:\n  ls B16 L2 "B"\n  ls B16 L1 "A"');
    expect(r.line).toBe(2);
  });

  it('Gruppen samt Block verschieben, Leerzeilen bleiben stehen', () => {
    const src = 'rcd 40A:\n  ls B16 L1 "A"\n\nrcbo B16 L2 "B"\n';
    const { plan } = parse(src);
    const r = moveElement(src, plan, plan.groups[0], 1);
    expect(r.source).toBe('rcbo B16 L2 "B"\n\nrcd 40A:\n  ls B16 L1 "A"\n');
    expect(r.line).toBe(3);
    const moved = parse(r.source).plan;
    const back = moveElement(r.source, moved, moved.groups[1], -1);
    expect(back.source).toBe(src);
  });

  it('Stromkreis an anderen RCD hängen', () => {
    const src = 'rcd 40A:\n  ls B16 L1 "A"\n  ls B16 L2 "B"\nrcd 40A:\n  ls B16 L3 "C"';
    const { plan } = parse(src);
    const [r1, r2] = plan.groups as Rcd[];
    const r = moveCircuit(src, plan, r1.children[0], r2);
    expect(r.source).toBe('rcd 40A:\n  ls B16 L2 "B"\nrcd 40A:\n  ls B16 L3 "C"\n  ls B16 L1 "A"');
    expect(r.line).toBe(5);
    expect(parse(r.source).plan.groups.map((g) => (g as Rcd).children.map((c) => c.name))).toEqual([['B'], ['C', 'A']]);
  });

  it('Stromkreis an die Sammelschiene und zurück', () => {
    const src = 'rcd 40A:\n  ls B16 L1 "A"\n  ls B16 L2 "B"\nrcbo B16 L3 "C"';
    let { plan } = parse(src);
    const r = moveCircuit(src, plan, (plan.groups[0] as Rcd).children[0], undefined);
    expect(r.source).toBe('rcd 40A:\n  ls B16 L2 "B"\nls B16 L1 "A"\nrcbo B16 L3 "C"');
    expect(r.line).toBe(3);
    plan = parse(r.source).plan;
    const back = moveCircuit(r.source, plan, plan.groups[1] as Circuit, plan.groups[0] as Rcd);
    expect(back.source).toBe('rcd 40A:\n  ls B16 L2 "B"\n  ls B16 L1 "A"\nrcbo B16 L3 "C"');
    expect(back.line).toBe(3);
  });

  it('Kopfangaben setzen, ändern und entfernen', () => {
    let src = '# Kommentar\nzuleitung NYM-J 5x10';
    src = setHeader(src, parse(src).plan, 'verteiler', 'UV OG').source;
    expect(src).toBe('# Kommentar\nverteiler "UV OG"\nzuleitung NYM-J 5x10');
    src = setHeader(src, parse(src).plan, 'datum', '01.01.2027').source;
    expect(src).toBe('# Kommentar\nverteiler "UV OG"\ndatum 01.01.2027\nzuleitung NYM-J 5x10');
    src = setHeader(src, parse(src).plan, 'verteiler', 'UV EG').source;
    src = setHeader(src, parse(src).plan, 'datum', '').source;
    expect(src).toBe('# Kommentar\nverteiler "UV EG"\nzuleitung NYM-J 5x10');
    src = setHeader(src, parse(src).plan, 'anlage', 'Musterweg 1, 12345 Musterstadt').source;
    src = setHeader(src, parse(src).plan, 'firma', 'Elektro Muster GmbH').source;
    expect(src).toBe('# Kommentar\nverteiler "UV EG"\nanlage "Musterweg 1, 12345 Musterstadt"\nfirma "Elektro Muster GmbH"\nzuleitung NYM-J 5x10');
  });

  it('schlägt die am wenigsten belastete Phase vor', () => {
    expect(suggestPhase(parse('ls B16 L1 2kW\nls B16 L2 1kW\nls B16 L3 3kW').plan)).toBe('L2');
    expect(suggestPhase(parse('ls B16 L1\nls B16 L3').plan)).toBe('L2');
  });
});
