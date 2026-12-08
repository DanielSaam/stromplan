/**
 * Abgleich der Pläne mit einem eigenen Gitea-Server (optional).
 * Jede Person trägt ihren eigenen Server, ihr eigenes (privates) Repository und ihr Token ein;
 * nichts ist fest verdrahtet. Ablage im Repository unterhalb des gewählten Ordners (Standard „stromplan“):
 *
 *   <ordner>/plaene/<id>.json   ein Plan {id, geaendert, name, text} – oder ein Löschvermerk {id, geaendert, geloescht}
 *
 * Zusammengeführt wird pro Plan: die jüngste Änderung gewinnt. Gelöschte Pläne bleiben über den
 * Löschvermerk gelöscht und kommen nicht von anderen Geräten zurück. So kann dasselbe Repository
 * auch die Daten anderer Apps (z. B. Arbeitstag) halten.
 */

export interface GiteaEinstellung {
  typ: 'gitea';
  /** z. B. https://gitea.example.org */
  url: string;
  /** „besitzer/repo“ */
  repo: string;
  /** Ordner im Repository, Standard „stromplan“ */
  ordner: string;
  /** Persönliches Zugriffstoken (bleibt nur auf dem Gerät) */
  token: string;
}

export type SyncEinstellung = GiteaEinstellung;

export const ORDNER_STD = 'stromplan';

export class SyncFehler extends Error {}
export class KonfliktFehler extends Error {
  constructor() {
    super('Die Daten wurden zwischenzeitlich von einem anderen Gerät geändert.');
  }
}

/** Ein Plan oder ein Löschvermerk (dann ohne `text`) */
export interface PlanSatz {
  id: string;
  /** Zeitpunkt der letzten Änderung bzw. der Löschung (ms seit 1970) */
  t: number;
  /** Anzeigename, nur zur Lesbarkeit im Repository */
  name?: string;
  /** Plantext (.strom); fehlt bei gelöschten Plänen */
  text?: string;
}

/** Merker je Plan vom letzten Abgleich: Fassung auf dem Server und deren Zeitstempel */
export type SyncStand = Record<string, { sha: string; t: number }>;

export interface SyncSpeicher {
  /** Dateien im Plan-Ordner: Dateiname → Fassung (SHA) */
  liste(): Promise<Record<string, string>>;
  /** Inhalt einer Datei über ihre Fassung */
  lies(sha: string): Promise<string>;
  /** Schreibt mehrere Dateien in einem Schritt. Mit `sha` nur, wenn die Fassung noch stimmt. → Dateiname → neue SHA */
  schreibe(dateien: { name: string; text: string; sha?: string }[], nachricht: string): Promise<Record<string, string>>;
}

/** Verbindung zu den Daten der App */
export interface SyncApp {
  /** Alle lokalen Pläne und Löschvermerke, die abgeglichen werden sollen */
  saetze(): PlanSatz[];
  stand(): SyncStand;
  setzeStand(s: SyncStand): void;
  /** Server ist neuer: lokal übernehmen. false = gerade in Bearbeitung, beim nächsten Mal */
  uebernimm(satz: PlanSatz): boolean;
}

export interface SyncErgebnis {
  geholt: number;
  hochgeladen: number;
  /** Dateien auf dem Server, die nicht lesbar waren */
  fehlerhaft: number;
}

export const ordnerVon = (e: Pick<GiteaEinstellung, 'ordner'>) => (e.ordner ?? '').trim().replace(/^\/+|\/+$/g, '') || ORDNER_STD;

/** Prüft die Eingaben und liefert eine verständliche Meldung, sonst null */
export function pruefeGitea(e: GiteaEinstellung): string | null {
  if (!/^https?:\/\/[^/\s]+/i.test(e.url.trim())) return 'Server-Adresse fehlt (z. B. https://gitea.example.org).';
  if (!/^[\w.-]+\/[\w.-]+$/.test(e.repo.trim())) return 'Repository bitte als „besitzer/name“ angeben.';
  const o = ordnerVon(e);
  if (!/^[\w.-]+(\/[\w.-]+)*$/.test(o) || /(^|\/)\.\.?(\/|$)/.test(o))
    return 'Ordnername bitte nur mit Buchstaben, Ziffern, - _ . und / (z. B. stromplan).';
  if (!e.token.trim()) return 'Zugriffstoken fehlt.';
  return null;
}

/** Kennung des Speicherorts: ändert sich Server, Repository oder Ordner, beginnt der Abgleich-Stand neu */
export function kennung(e: GiteaEinstellung): string {
  return [e.url.trim().replace(/\/+$/, '').toLowerCase(), e.repo.trim().toLowerCase(), ordnerVon(e)].join('|');
}

// --- Dateiformat ----------------------------------------------------------------------------

const ID = /^[A-Za-z0-9_-]{1,60}$/;
const DATEI = /^([A-Za-z0-9_-]{1,60})\.json$/;

export function planDatei(s: PlanSatz): string {
  const inhalt =
    s.text === undefined ? { id: s.id, geaendert: s.t, geloescht: true } : { id: s.id, geaendert: s.t, name: s.name ?? '', text: s.text };
  return `${JSON.stringify(inhalt, null, 1)}\n`;
}

/** Liest eine Plan-Datei vom Server; null, wenn unbrauchbar */
export function lesePlanDatei(inhalt: string, id: string): PlanSatz | null {
  let j: unknown;
  try {
    j = JSON.parse(inhalt);
  } catch {
    return null;
  }
  if (!j || typeof j !== 'object') return null;
  const o = j as Record<string, unknown>;
  const t = Number(o.geaendert);
  if (o.id !== id || !Number.isFinite(t) || t <= 0) return null;
  if (o.geloescht === true) return { id, t };
  if (typeof o.text !== 'string') return null;
  return { id, t, text: o.text, ...(typeof o.name === 'string' ? { name: o.name } : {}) };
}

// --- Gitea ----------------------------------------------------------------------------------

function base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function vonBase64(b64: string): string {
  const bin = atob(b64.replace(/\s/g, ''));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

type Fetch = typeof fetch;

/**
 * Gitea-API: Ordner über die Contents-API auflisten, Inhalte per Blob-SHA holen,
 * Änderungen gesammelt in einem Commit schreiben (POST contents). Nur GET und POST nötig.
 */
export function giteaSpeicher(e: GiteaEinstellung, f: Fetch = (...a) => fetch(...a)): SyncSpeicher {
  const basis = `${e.url.trim().replace(/\/+$/, '')}/api/v1/repos/${e.repo.trim()}`;
  const ordner = `${ordnerVon(e)}/plaene`;
  const kopf = { Authorization: `token ${e.token.trim()}`, 'Content-Type': 'application/json', Accept: 'application/json' };

  async function anfrage(pfad: string, methode = 'GET', body?: unknown): Promise<Response> {
    try {
      return await f(basis + pfad, { method: methode, headers: kopf, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
    } catch {
      // Netzfehler oder vom Browser blockiert (CORS) – beides sieht im Browser gleich aus
      throw new SyncFehler('Server nicht erreichbar (offline, falsche Adresse oder CORS am Server nicht freigegeben).');
    }
  }

  async function fehler(r: Response): Promise<never> {
    if (r.status === 401 || r.status === 403) throw new SyncFehler('Zugriff verweigert: Token prüfen (braucht Lese- und Schreibrecht für Repositories).');
    if (r.status === 404) throw new SyncFehler('Repository nicht gefunden: Adresse und „besitzer/name“ prüfen.');
    if (r.status === 409 || r.status === 412 || r.status === 422) throw new KonfliktFehler();
    if (r.status === 413) throw new SyncFehler('Der Server lehnt die Datenmenge ab (413). Am Webserver die erlaubte Größe von Anfragen erhöhen.');
    let text = '';
    try {
      text = ((await r.json()) as { message?: string }).message ?? '';
    } catch {
      /* egal */
    }
    throw new SyncFehler(`Server meldet Fehler ${r.status}${text ? `: ${text}` : ''}`);
  }

  return {
    async liste() {
      const r = await anfrage(`/contents/${ordner.split('/').map(encodeURIComponent).join('/')}`);
      if (r.status === 404) {
        // Ordner fehlt (noch nichts abgeglichen) – oder das ganze Repo? Das Repo selbst prüfen
        const repo = await anfrage('');
        if (repo.ok) return {};
        return fehler(repo);
      }
      if (!r.ok) return fehler(r);
      const j = (await r.json()) as unknown;
      if (!Array.isArray(j)) throw new SyncFehler(`„${ordner}“ ist im Repository eine Datei, kein Ordner.`);
      const out: Record<string, string> = {};
      for (const x of j as { type?: string; name?: string; sha?: string }[])
        if (x.type === 'file' && x.name && x.sha) out[x.name] = x.sha;
      return out;
    },
    async lies(sha) {
      const r = await anfrage(`/git/blobs/${encodeURIComponent(sha)}`);
      if (!r.ok) return fehler(r);
      return vonBase64(((await r.json()) as { content?: string }).content ?? '');
    },
    async schreibe(dateien, nachricht) {
      const files = dateien.map((d) => ({
        operation: d.sha ? 'update' : 'create',
        path: `${ordner}/${d.name}`,
        content: base64(d.text),
        ...(d.sha ? { sha: d.sha } : {}),
      }));
      const r = await anfrage('/contents', 'POST', { message: nachricht, files });
      if (!r.ok) return fehler(r);
      const j = (await r.json()) as { files?: ({ path?: string; sha?: string } | null)[] };
      const out: Record<string, string> = {};
      (j.files ?? []).forEach((x, i) => {
        if (x?.sha) out[(x.path ?? files[i].path).slice(ordner.length + 1)] = x.sha;
      });
      return out;
    },
  };
}

export function speicherFuer(e: SyncEinstellung, f?: Fetch): SyncSpeicher {
  switch (e.typ) {
    case 'gitea':
      return giteaSpeicher(e, f);
  }
}

// --- Abgleich -------------------------------------------------------------------------------

/** Höchstens so viele Zeichen pro Commit, damit keine einzelne Anfrage zu groß wird */
const PAKET = 1_000_000;

function pakete<T extends { text: string }>(dateien: T[]): T[][] {
  const out: T[][] = [];
  let p: T[] = [];
  let n = 0;
  for (const d of dateien) {
    if (p.length && n + d.text.length > PAKET) {
      out.push(p);
      p = [];
      n = 0;
    }
    p.push(d);
    n += d.text.length;
  }
  if (p.length) out.push(p);
  return out;
}

/**
 * Ein Abgleich: geänderte Pläne vom Server holen, neuere lokale hochladen.
 * Hat ein anderes Gerät dazwischen geschrieben, wird bis zu dreimal neu angesetzt.
 */
export async function abgleichen(sp: SyncSpeicher, app: SyncApp): Promise<SyncErgebnis> {
  for (let versuch = 0; ; versuch++) {
    const stand = app.stand();
    try {
      const fern: Record<string, string> = {};
      for (const [name, sha] of Object.entries(await sp.liste())) {
        const m = DATEI.exec(name);
        if (m) fern[m[1]] = sha;
      }
      const lokal = new Map(app.saetze().filter((s) => ID.test(s.id)).map((s) => [s.id, s]));
      const hoch: { satz: PlanSatz; sha?: string }[] = [];
      let geholt = 0;
      let fehlerhaft = 0;
      for (const id of new Set([...Object.keys(fern), ...lokal.keys()])) {
        const l = lokal.get(id);
        const s = stand[id];
        const sha = fern[id];
        if (sha && (!s || s.sha !== sha)) {
          // Auf dem Server geändert (oder neu): holen und vergleichen
          const d = lesePlanDatei(await sp.lies(sha), id);
          if (!d) {
            fehlerhaft++;
            if (l && (!s || l.t > s.t)) hoch.push({ satz: l, sha });
          } else if (!l || d.t > l.t) {
            if (app.uebernimm(d)) {
              stand[id] = { sha, t: d.t };
              geholt++;
            }
          } else if (l.t > d.t) hoch.push({ satz: l, sha });
          else stand[id] = { sha, t: d.t };
        } else if (l && (!sha || !s || l.t > s.t)) {
          // Löschvermerk für einen Plan, der nie auf dem Server war: nichts zu tun
          if (l.text === undefined && !sha) continue;
          hoch.push({ satz: l, sha });
        }
      }
      const dateien = hoch.map((h) => ({ name: `${h.satz.id}.json`, text: planDatei(h.satz), sha: h.sha, h }));
      for (const p of pakete(dateien)) {
        const neu = await sp.schreibe(
          p.map(({ name, text, sha }) => ({ name, text, ...(sha ? { sha } : {}) })),
          p.length === 1 ? `Stromplan: ${p[0].h.satz.text === undefined ? 'gelöscht' : (p[0].h.satz.name ?? 'Plan')}` : `Stromplan: ${p.length} Pläne abgeglichen`,
        );
        for (const d of p) stand[d.h.satz.id] = { sha: neu[d.name] ?? '', t: d.h.satz.t };
      }
      return { geholt, hochgeladen: hoch.length, fehlerhaft };
    } catch (e) {
      if (e instanceof KonfliktFehler && versuch < 2) continue;
      throw e;
    } finally {
      app.setzeStand(stand);
    }
  }
}
