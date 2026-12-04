import { describe, expect, it } from 'vitest';
import { parse } from '../src/core/index';
import { fileBaseName, PlanStore, planName, type KeyValueStore } from '../src/web/store';

function memory(init: Record<string, string> = {}): KeyValueStore & { data: Map<string, string> } {
  const data = new Map(Object.entries(init));
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}
const describePlan = (text: string) => {
  const { plan } = parse(text);
  return { name: planName(plan.project, plan.title), ...(plan.site ? { site: plan.site } : {}) };
};
function clock(start = 1000) {
  let t = start;
  return () => (t += 1000);
}

describe('PlanStore', () => {
  it('übernimmt den bisherigen einzelnen Plan und lässt ihn als Sicherung liegen', () => {
    const old = 'projekt "Altbau"\nverteiler "UV Keller"\nanlage "Hauptstr. 5"\n';
    const kv = memory({ 'stromplan.source': old });
    const store = new PlanStore(kv, describePlan, clock());
    const [meta] = store.list();
    expect(store.list()).toHaveLength(1);
    expect(meta.name).toBe('Altbau – UV Keller');
    expect(meta.site).toBe('Hauptstr. 5');
    expect(store.text(meta.id)).toBe(old);
    expect(store.current()).toBe(meta.id);
    expect(kv.data.get('stromplan.source')).toBe(old);
    // zweiter Start übernimmt nicht noch einmal
    expect(new PlanStore(kv, describePlan, clock(9e6)).list()).toHaveLength(1);
  });

  it('beginnt ohne alten Plan mit leerer Liste', () => {
    const store = new PlanStore(memory(), describePlan, clock());
    expect(store.list()).toEqual([]);
    expect(store.current()).toBeUndefined();
  });

  it('legt an, ändert, sortiert nach Änderung und löscht', () => {
    const kv = memory();
    const store = new PlanStore(kv, describePlan, clock());
    const a = store.create('verteiler "A"');
    const b = store.create('verteiler "B"');
    expect(store.list().map((p) => p.name)).toEqual(['B', 'A']);
    store.update(a, 'verteiler "A2"');
    expect(store.list().map((p) => p.name)).toEqual(['A2', 'B']);
    const before = store.meta(b)!.updated;
    store.update(b, 'verteiler "B"'); // unverändert: Zeit bleibt
    expect(store.meta(b)!.updated).toBe(before);

    store.setCurrent(a);
    store.remove(a);
    expect(store.has(a)).toBe(false);
    expect(kv.data.has(`stromplan.plan.${a}`)).toBe(false);
    expect(store.current()).toBe(b);
    // bleibt nach Neustart erhalten
    expect(new PlanStore(kv, describePlan).list().map((p) => p.id)).toEqual([b]);
  });

  it('vergibt auch bei gleicher Zeit eindeutige Kennungen', () => {
    const store = new PlanStore(memory(), describePlan, () => 5);
    const a = store.create('');
    const b = store.create('');
    expect(a).not.toBe(b);
    expect(store.list()).toHaveLength(2);
  });

  it('arbeitet weiter, wenn der Speicher gesperrt ist', () => {
    const blocked: KeyValueStore = {
      getItem: () => {
        throw new Error('gesperrt');
      },
      setItem: () => {
        throw new Error('gesperrt');
      },
      removeItem: () => {},
    };
    const store = new PlanStore(blocked, describePlan, clock());
    const id = store.create('verteiler "X"');
    expect(store.list().map((p) => p.name)).toEqual(['X']);
    expect(store.text(id)).toBeNull();
  });
});

describe('Namen', () => {
  it('setzt den Anzeigenamen aus Projekt und Verteiler zusammen', () => {
    expect(planName('Haus', 'UV EG')).toBe('Haus – UV EG');
    expect(planName(undefined, 'UV EG')).toBe('UV EG');
    expect(planName(' ', undefined)).toBe('Unbenannter Plan');
  });
  it('macht daraus einen Dateinamen', () => {
    expect(fileBaseName('Haus Muster – UV EG')).toBe('Haus_Muster_UV_EG');
    expect(fileBaseName('???')).toBe('Stromplan');
  });
});
