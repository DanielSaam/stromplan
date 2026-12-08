// Verbindung zwischen den Plänen im Gerät (PlanStore) und dem Abgleich (core/sync).
// Zugangsdaten und Abgleich-Stand bleiben nur in diesem Browser; sie gehören nie in einen Plan.
//
// Schlüssel:  stromplan.sync         Zugangsdaten (Server, Repository, Ordner, Token)
//             stromplan.sync.stand   Fassungen vom letzten Abgleich {k: Kennung, d: SyncStand}
//             stromplan.sync.offen   „1“, solange lokale Änderungen noch nicht hochgeladen sind

import { kennung, ORDNER_STD, type GiteaEinstellung, type PlanSatz, type SyncApp, type SyncEinstellung, type SyncStand } from '../core/sync';
import type { KeyValueStore, PlanStore } from './store';

const SYNC_KEY = 'stromplan.sync';
const STAND_KEY = 'stromplan.sync.stand';
const OFFEN_KEY = 'stromplan.sync.offen';

function lies(kv: KeyValueStore, key: string): string | null {
  try {
    return kv.getItem(key);
  } catch {
    return null;
  }
}
function schreib(kv: KeyValueStore, key: string, value: string | null) {
  try {
    if (value === null) kv.removeItem(key);
    else kv.setItem(key, value);
  } catch {
    /* ohne Speicher weiterarbeiten */
  }
}

export function ladeSync(kv: KeyValueStore): SyncEinstellung | null {
  try {
    const e = JSON.parse(lies(kv, SYNC_KEY) ?? 'null');
    return e && e.typ === 'gitea' ? { ...e, ordner: e.ordner || ORDNER_STD } : null;
  } catch {
    return null;
  }
}

export function speichereSync(kv: KeyValueStore, e: SyncEinstellung | null) {
  schreib(kv, SYNC_KEY, e ? JSON.stringify(e) : null);
}

/**
 * Zugangsdaten anderer Apps auf derselben Seite (Arbeitstag, Messprotokolle), um das Formular
 * vorzubelegen. Nur Server, Repository und Token; übernommen wird erst mit „Verbinden“.
 */
export function vorschlagAusAnderenApps(kv: KeyValueStore): { e: GiteaEinstellung; app: string } | null {
  for (const [key, app] of [
    ['workday.sync', 'Arbeitstag'],
    ['mp-sync', 'Messprotokolle'],
  ] as const) {
    try {
      const e = JSON.parse(lies(kv, key) ?? 'null');
      if (e && e.typ === 'gitea' && typeof e.url === 'string' && typeof e.repo === 'string' && typeof e.token === 'string')
        return { e: { typ: 'gitea', url: e.url, repo: e.repo, token: e.token, ordner: ORDNER_STD }, app };
    } catch {
      /* nächste versuchen */
    }
  }
  return null;
}

export function setzeOffen(kv: KeyValueStore, offen: boolean) {
  schreib(kv, OFFEN_KEY, offen ? '1' : null);
}
export function istOffen(kv: KeyValueStore): boolean {
  return lies(kv, OFFEN_KEY) === '1';
}

export function vergissStand(kv: KeyValueStore) {
  schreib(kv, STAND_KEY, null);
}

/**
 * Die Pläne im Gerät als Datensätze für den Abgleich.
 * `ausnehmen`: Pläne, die nicht hochgeladen werden (z. B. das unveränderte Beispiel, das jedes Gerät beim ersten Start anlegt).
 * `uebernimm`: Rückfrage der Oberfläche vor dem Übernehmen; false = später (z. B. während am Plan getippt wird).
 */
export function planSyncApp(
  store: PlanStore,
  kv: KeyValueStore,
  e: SyncEinstellung,
  opts: { ausnehmen?: (text: string) => boolean; uebernimm?: (satz: PlanSatz) => boolean } = {},
): SyncApp {
  const k = kennung(e);
  return {
    saetze() {
      const out: PlanSatz[] = [];
      for (const m of store.list()) {
        const text = store.text(m.id);
        if (text === null || opts.ausnehmen?.(text)) continue;
        out.push({ id: m.id, t: m.updated, name: m.name, text });
      }
      for (const [id, t] of Object.entries(store.deletions())) if (!store.has(id)) out.push({ id, t });
      return out;
    },
    stand() {
      try {
        const s = JSON.parse(lies(kv, STAND_KEY) ?? '{}');
        return s && s.k === k && s.d && typeof s.d === 'object' ? (s.d as SyncStand) : {};
      } catch {
        return {};
      }
    },
    setzeStand(d) {
      schreib(kv, STAND_KEY, JSON.stringify({ k, d }));
    },
    uebernimm(satz) {
      if (opts.uebernimm && !opts.uebernimm(satz)) return false;
      if (satz.text === undefined) store.applyRemoteDelete(satz.id, satz.t);
      else store.applyRemote(satz.id, satz.text, satz.t);
      return true;
    },
  };
}
