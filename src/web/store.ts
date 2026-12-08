// Mehrere Pläne im Gerät (Browserspeicher). Jeder Plan ist nur sein Text (.strom);
// die Liste merkt sich zusätzlich Name, Anlage und Änderungszeit für die Anzeige.
//
// Schlüssel:  stromplan.plans        Liste (JSON, PlanMeta[])
//             stromplan.plan.<id>    Text eines Plans
//             stromplan.current      zuletzt geöffneter Plan
//             stromplan.geloescht    Löschvermerke {id: Zeitpunkt} für den Abgleich
// Älterer Stand (ein Speicherplatz) unter stromplan.source wird beim ersten Start übernommen
// und als Sicherung liegen gelassen.

/** Das Nötigste von `Storage`, damit Tests ohne Browser auskommen */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface PlanMeta {
  id: string;
  /** Anzeigename, z. B. „Einfamilienhaus Muster – UV Erdgeschoss“ */
  name: string;
  /** Anlagenadresse, falls angegeben */
  site?: string;
  /** Zeitpunkt der letzten Änderung (ms seit 1970) */
  updated: number;
}

export interface PlanInfo {
  name: string;
  site?: string;
}

const LIST_KEY = 'stromplan.plans';
const CURRENT_KEY = 'stromplan.current';
const LEGACY_KEY = 'stromplan.source';
const DELETED_KEY = 'stromplan.geloescht';
const textKey = (id: string) => `stromplan.plan.${id}`;

export class PlanStore {
  private plans: PlanMeta[] = [];
  private deleted: Record<string, number> = {};
  /** Wird bei jeder Änderung von hier aus aufgerufen (nicht bei Übernahmen vom Server) */
  onChange?: () => void;

  constructor(
    private readonly storage: KeyValueStore,
    /** Name und Anlage aus dem Text ermitteln (im Browser über den Parser) */
    private readonly describe: (text: string) => PlanInfo,
    private readonly now: () => number = Date.now,
  ) {
    try {
      const d = JSON.parse(this.read(DELETED_KEY) ?? '{}');
      if (d && typeof d === 'object' && !Array.isArray(d)) this.deleted = d;
    } catch {
      /* ohne Löschvermerke weiterarbeiten */
    }
    const raw = this.read(LIST_KEY);
    if (raw !== null) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) this.plans = parsed.filter((p) => p && typeof p.id === 'string');
      } catch {
        /* defekte Liste: mit leerer Liste weiterarbeiten */
      }
      return;
    }
    // Erster Start mit Planliste: bisherigen einzelnen Plan übernehmen
    const legacy = this.read(LEGACY_KEY);
    if (legacy !== null && legacy.trim()) {
      const id = this.create(legacy);
      this.write(CURRENT_KEY, id);
    } else this.persist();
  }

  /** Alle Pläne, zuletzt geänderter zuerst */
  list(): PlanMeta[] {
    return [...this.plans].sort((a, b) => b.updated - a.updated);
  }

  has(id: string): boolean {
    return this.plans.some((p) => p.id === id);
  }

  meta(id: string): PlanMeta | undefined {
    return this.plans.find((p) => p.id === id);
  }

  text(id: string): string | null {
    return this.has(id) ? this.read(textKey(id)) : null;
  }

  /** Zuletzt geöffneter Plan, sonst der zuletzt geänderte */
  current(): string | undefined {
    const id = this.read(CURRENT_KEY);
    if (id && this.has(id)) return id;
    return this.list()[0]?.id;
  }

  setCurrent(id: string) {
    this.write(CURRENT_KEY, id);
  }

  create(text: string): string {
    // Zufallsanteil: Pläne verschiedener Geräte dürfen beim Abgleich nicht dieselbe Kennung bekommen
    let id = this.now().toString(36) + Math.random().toString(36).slice(2, 6);
    while (this.has(id) || id in this.deleted) id += 'x';
    this.plans.push({ id, ...this.describe(text), updated: this.now() });
    this.write(textKey(id), text);
    this.persist();
    this.onChange?.();
    return id;
  }

  /** Text speichern; Änderungszeit nur bei echter Änderung */
  update(id: string, text: string) {
    const meta = this.meta(id);
    if (!meta) return;
    if (this.read(textKey(id)) === text) return;
    this.write(textKey(id), text);
    Object.assign(meta, this.describe(text), { updated: this.now() });
    if (meta.site === undefined) delete meta.site;
    this.persist();
    this.onChange?.();
  }

  remove(id: string) {
    if (!this.has(id)) return;
    this.drop(id, this.now());
    this.onChange?.();
  }

  /** Löschvermerke: Kennung → Zeitpunkt der Löschung */
  deletions(): Record<string, number> {
    return { ...this.deleted };
  }

  /** Stand vom Server übernehmen (Abgleich): Text und Änderungszeit wie dort */
  applyRemote(id: string, text: string, updated: number) {
    let meta = this.meta(id);
    if (!meta) {
      meta = { id, name: '', updated };
      this.plans.push(meta);
    }
    this.write(textKey(id), text);
    Object.assign(meta, this.describe(text), { updated });
    if (meta.site === undefined) delete meta.site;
    delete this.deleted[id];
    this.persist();
  }

  /** Löschung vom Server übernehmen (Abgleich) */
  applyRemoteDelete(id: string, deleted: number) {
    this.drop(id, deleted);
  }

  private drop(id: string, when: number) {
    this.plans = this.plans.filter((p) => p.id !== id);
    this.storage.removeItem(textKey(id));
    if (this.read(CURRENT_KEY) === id) this.storage.removeItem(CURRENT_KEY);
    this.deleted[id] = when;
    this.persist();
  }

  private persist() {
    this.write(LIST_KEY, JSON.stringify(this.plans));
    this.write(DELETED_KEY, JSON.stringify(this.deleted));
  }

  // localStorage kann gesperrt oder voll sein: dann ohne Speicher weiterarbeiten
  private read(key: string): string | null {
    try {
      return this.storage.getItem(key);
    } catch {
      return null;
    }
  }
  private write(key: string, value: string) {
    try {
      this.storage.setItem(key, value);
    } catch {
      /* ohne Speicher weiterarbeiten */
    }
  }
}

/** Anzeigename eines Plans aus Projekt und Verteiler */
export function planName(project?: string, distributor?: string): string {
  return [project, distributor].filter((s) => s && s.trim()).join(' – ') || 'Unbenannter Plan';
}

/** Dateiname ohne Endung, nur Buchstaben, Ziffern, _ und - */
export function fileBaseName(name: string): string {
  return name.replace(/[^\p{L}\p{N}_-]+/gu, '_').replace(/^_+|_+$/g, '') || 'Stromplan';
}
