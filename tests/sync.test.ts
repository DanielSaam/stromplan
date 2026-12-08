import { describe, expect, it } from 'vitest';
import { parse } from '../src/core/index';
import {
  abgleichen,
  giteaSpeicher,
  KonfliktFehler,
  lesePlanDatei,
  planDatei,
  pruefeGitea,
  type GiteaEinstellung,
  type SyncSpeicher,
} from '../src/core/sync';
import { planSyncApp, vorschlagAusAnderenApps } from '../src/web/abgleich';
import { PlanStore, planName, type KeyValueStore } from '../src/web/store';

function memory(init: Record<string, string> = {}): KeyValueStore & { data: Map<string, string> } {
  const data = new Map(Object.entries(init));
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}
const describePlan = (text: string) => ({ name: planName(parse(text).plan.title) });

const E: GiteaEinstellung = { typ: 'gitea', url: 'https://gitea.example.org', repo: 'max/sync', ordner: 'stromplan', token: 't' };

/** Server im Arbeitsspeicher, prüft Fassungen wie Gitea */
function server() {
  const dateien = new Map<string, { text: string; sha: string }>();
  let n = 0;
  let konflikte = 0;
  const sp: SyncSpeicher & { dateien: typeof dateien; konfliktBeimNaechsten(): void; schreibvorgaenge: number } = {
    dateien,
    schreibvorgaenge: 0,
    konfliktBeimNaechsten: () => void konflikte++,
    async liste() {
      return Object.fromEntries([...dateien].map(([name, d]) => [name, d.sha]));
    },
    async lies(sha) {
      return [...dateien.values()].find((d) => d.sha === sha)!.text;
    },
    async schreibe(neu) {
      if (konflikte) {
        konflikte--;
        throw new KonfliktFehler();
      }
      for (const d of neu) if ((dateien.get(d.name)?.sha ?? undefined) !== d.sha) throw new KonfliktFehler();
      sp.schreibvorgaenge++;
      const out: Record<string, string> = {};
      for (const d of neu) dateien.set(d.name, { text: d.text, sha: (out[d.name] = `s${++n}`) });
      return out;
    },
  };
  return sp;
}

function geraet(start: number) {
  const kv = memory();
  let t = start;
  const store = new PlanStore(kv, describePlan, () => (t += 1000));
  return { kv, store, app: (opts = {}) => planSyncApp(store, kv, E, opts), uhr: (ms: number) => (t = ms) };
}

describe('Abgleich der Pläne', () => {
  it('bringt neue, geänderte und gelöschte Pläne auf das andere Gerät', async () => {
    const sp = server();
    const a = geraet(1e6);
    const b = geraet(2e6);
    const id = a.store.create('verteiler "Keller"');
    expect(await abgleichen(sp, a.app())).toMatchObject({ hochgeladen: 1, geholt: 0 });
    expect([...sp.dateien.keys()]).toEqual([`${id}.json`]);

    expect(await abgleichen(sp, b.app())).toMatchObject({ hochgeladen: 0, geholt: 1 });
    expect(b.store.text(id)).toBe('verteiler "Keller"');
    expect(b.store.meta(id)).toMatchObject({ name: 'Keller', updated: a.store.meta(id)!.updated });

    b.store.update(id, 'verteiler "Keller neu"');
    await abgleichen(sp, b.app());
    expect(await abgleichen(sp, a.app())).toMatchObject({ geholt: 1 });
    expect(a.store.text(id)).toBe('verteiler "Keller neu"');

    // Nichts geändert: kein weiterer Schreibvorgang
    const vorher = sp.schreibvorgaenge;
    await abgleichen(sp, a.app());
    await abgleichen(sp, b.app());
    expect(sp.schreibvorgaenge).toBe(vorher);

    a.uhr(9e6);
    a.store.remove(id);
    await abgleichen(sp, a.app());
    expect(lesePlanDatei(sp.dateien.get(`${id}.json`)!.text, id)).toEqual({ id, t: expect.any(Number) });
    await abgleichen(sp, b.app());
    expect(b.store.has(id)).toBe(false);
    // Gelöscht bleibt gelöscht, auch nach weiteren Abgleichen
    await abgleichen(sp, b.app());
    await abgleichen(sp, a.app());
    expect(a.store.has(id)).toBe(false);
    expect(b.store.has(id)).toBe(false);
  });

  it('nimmt die jüngere Änderung, egal von welchem Gerät', async () => {
    const sp = server();
    const a = geraet(1e6);
    const b = geraet(1e6);
    const id = a.store.create('verteiler "X"');
    await abgleichen(sp, a.app());
    await abgleichen(sp, b.app());
    b.uhr(5e6);
    b.store.update(id, 'verteiler "von B"');
    a.uhr(3e6);
    a.store.update(id, 'verteiler "von A"');
    // A gleicht zuerst ab, B ist aber jünger
    await abgleichen(sp, a.app());
    await abgleichen(sp, b.app());
    await abgleichen(sp, a.app());
    expect(a.store.text(id)).toBe('verteiler "von B"');
    expect(b.store.text(id)).toBe('verteiler "von B"');
  });

  it('holt einen gelöschten Plan nicht zurück, wenn er woanders älter ist', async () => {
    const sp = server();
    const a = geraet(1e6);
    const b = geraet(1e6);
    const id = a.store.create('verteiler "X"');
    await abgleichen(sp, a.app());
    await abgleichen(sp, b.app());
    b.uhr(9e6);
    b.store.remove(id);
    await abgleichen(sp, b.app());
    await abgleichen(sp, a.app());
    expect(a.store.has(id)).toBe(false);
    expect(a.store.deletions()[id]).toBe(9e6 + 1000);
  });

  it('lädt Löschvermerke für nie abgeglichene Pläne und ausgenommene Pläne nicht hoch', async () => {
    const sp = server();
    const a = geraet(1e6);
    const weg = a.store.create('verteiler "kurz"');
    a.store.remove(weg);
    a.store.create('BEISPIEL');
    await abgleichen(sp, a.app({ ausnehmen: (t: string) => t === 'BEISPIEL' }));
    expect(sp.dateien.size).toBe(0);
  });

  it('wartet mit der Übernahme, solange die Oberfläche ablehnt', async () => {
    const sp = server();
    const a = geraet(1e6);
    const b = geraet(1e6);
    const id = a.store.create('verteiler "X"');
    await abgleichen(sp, a.app());
    expect(await abgleichen(sp, b.app({ uebernimm: () => false }))).toMatchObject({ geholt: 0 });
    expect(b.store.has(id)).toBe(false);
    expect(await abgleichen(sp, b.app())).toMatchObject({ geholt: 1 });
    expect(b.store.has(id)).toBe(true);
  });

  it('setzt nach gleichzeitigem Schreiben eines anderen Geräts neu an', async () => {
    const sp = server();
    const a = geraet(1e6);
    a.store.create('verteiler "X"');
    sp.konfliktBeimNaechsten();
    expect(await abgleichen(sp, a.app())).toMatchObject({ hochgeladen: 1 });
    expect(sp.dateien.size).toBe(1);
  });

  it('überschreibt eine unlesbare Datei mit dem lokalen Stand', async () => {
    const sp = server();
    const a = geraet(1e6);
    const id = a.store.create('verteiler "X"');
    sp.dateien.set(`${id}.json`, { text: '{kaputt', sha: 'x1' });
    expect(await abgleichen(sp, a.app())).toMatchObject({ fehlerhaft: 1, hochgeladen: 1 });
    expect(lesePlanDatei(sp.dateien.get(`${id}.json`)!.text, id)?.text).toBe('verteiler "X"');
  });
});

describe('Plan-Dateien', () => {
  it('schreibt und liest Pläne und Löschvermerke', () => {
    const p = { id: 'abc', t: 5, name: 'Haus', text: 'verteiler "A"\n' };
    expect(lesePlanDatei(planDatei(p), 'abc')).toEqual(p);
    expect(lesePlanDatei(planDatei({ id: 'abc', t: 7 }), 'abc')).toEqual({ id: 'abc', t: 7 });
  });
  it('verwirft fremde oder kaputte Inhalte', () => {
    expect(lesePlanDatei('nix', 'a')).toBeNull();
    expect(lesePlanDatei(planDatei({ id: 'b', t: 1, text: '' }), 'a')).toBeNull();
    expect(lesePlanDatei('{"id":"a","geaendert":0,"text":""}', 'a')).toBeNull();
  });
});

describe('Einstellungen', () => {
  it('prüft die Eingaben', () => {
    expect(pruefeGitea(E)).toBeNull();
    expect(pruefeGitea({ ...E, url: 'gitea' })).toMatch(/Server/);
    expect(pruefeGitea({ ...E, repo: 'nurname' })).toMatch(/besitzer/);
    expect(pruefeGitea({ ...E, ordner: '../x' })).toMatch(/Ordner/);
    expect(pruefeGitea({ ...E, ordner: '' })).toBeNull();
    expect(pruefeGitea({ ...E, token: ' ' })).toMatch(/token/i);
  });
  it('schlägt Zugangsdaten aus Arbeitstag vor, aber mit eigenem Ordner', () => {
    const kv = memory({ 'workday.sync': JSON.stringify({ typ: 'gitea', url: 'https://g.example', repo: 'a/b', datei: 'arbeitstag.json', token: 'x' }) });
    expect(vorschlagAusAnderenApps(kv)).toEqual({ app: 'Arbeitstag', e: { typ: 'gitea', url: 'https://g.example', repo: 'a/b', token: 'x', ordner: 'stromplan' } });
    expect(vorschlagAusAnderenApps(memory())).toBeNull();
  });
});

describe('Gitea-Anbindung', () => {
  function fakeFetch(antworten: Record<string, { status: number; body?: unknown }>) {
    const aufrufe: { url: string; init?: RequestInit }[] = [];
    const f = (async (url: string, init?: RequestInit) => {
      aufrufe.push({ url, init });
      const a = antworten[`${init?.method ?? 'GET'} ${url}`] ?? { status: 404 };
      return new Response(a.body === undefined ? null : JSON.stringify(a.body), { status: a.status });
    }) as typeof fetch;
    return { f, aufrufe };
  }
  const API = 'https://gitea.example.org/api/v1/repos/max/sync';

  it('liest den Ordner, und ein fehlender Ordner heißt „noch leer“', async () => {
    const { f } = fakeFetch({
      [`GET ${API}/contents/stromplan/plaene`]: { status: 200, body: [{ type: 'file', name: 'a.json', sha: 's1' }, { type: 'dir', name: 'x', sha: 's2' }] },
    });
    expect(await giteaSpeicher(E, f).liste()).toEqual({ 'a.json': 's1' });
    const leer = fakeFetch({ [`GET ${API}`]: { status: 200, body: {} } });
    expect(await giteaSpeicher(E, leer.f).liste()).toEqual({});
    await expect(giteaSpeicher(E, fakeFetch({}).f).liste()).rejects.toThrow(/Repository nicht gefunden/);
  });

  it('schreibt mehrere Dateien in einem Commit', async () => {
    const { f, aufrufe } = fakeFetch({
      [`POST ${API}/contents`]: { status: 201, body: { files: [{ path: 'stromplan/plaene/a.json', sha: 'n1' }, { path: 'stromplan/plaene/b.json', sha: 'n2' }] } },
    });
    const r = await giteaSpeicher(E, f).schreibe(
      [
        { name: 'a.json', text: 'ä' },
        { name: 'b.json', text: 'b', sha: 'alt' },
      ],
      'Test',
    );
    expect(r).toEqual({ 'a.json': 'n1', 'b.json': 'n2' });
    const body = JSON.parse(String(aufrufe[0].init!.body));
    expect(body.files).toEqual([
      { operation: 'create', path: 'stromplan/plaene/a.json', content: 'w6Q=' },
      { operation: 'update', path: 'stromplan/plaene/b.json', content: 'Yg==', sha: 'alt' },
    ]);
    expect((aufrufe[0].init!.headers as Record<string, string>).Authorization).toBe('token t');
  });

  it('meldet Konflikte und verweigerten Zugriff verständlich', async () => {
    const konflikt = fakeFetch({ [`POST ${API}/contents`]: { status: 422, body: { message: 'sha' } } });
    await expect(giteaSpeicher(E, konflikt.f).schreibe([{ name: 'a.json', text: '' }], 'x')).rejects.toBeInstanceOf(KonfliktFehler);
    const verboten = fakeFetch({ [`GET ${API}/contents/stromplan/plaene`]: { status: 401 } });
    await expect(giteaSpeicher(E, verboten.f).liste()).rejects.toThrow(/Token prüfen/);
  });
});
