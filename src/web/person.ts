// Eigene Angaben (Bearbeiter, Firma), die der Browser für neue Pläne merkt.
// Nur im localStorage dieses Browsers, nie im Plan selbst außer als normale Textzeile.

const KEYS = { bearbeiter: 'stromplan.bearbeiter', firma: 'stromplan.firma' } as const;
export type PersonKey = keyof typeof KEYS;

export function remembered(key: PersonKey): string {
  try {
    return localStorage.getItem(KEYS[key]) ?? '';
  } catch {
    return '';
  }
}

export function remember(key: PersonKey, value: string) {
  try {
    if (value.trim()) localStorage.setItem(KEYS[key], value.trim());
    else localStorage.removeItem(KEYS[key]);
  } catch {
    /* ohne Speicher weiterarbeiten */
  }
}

export function forget() {
  for (const k of Object.keys(KEYS) as PersonKey[]) remember(k, '');
}
