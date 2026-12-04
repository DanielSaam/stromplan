import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Layout-Abschnitte für schmale Bildschirme dürfen beim Drucken nicht greifen: Sonst stehen
// z.B. die Umschaltleiste „Bearbeiten / Plan & Prüfung“ und ein fixierter body auf Seite 1,
// und die Blätter rutschen auf die Folgeseiten. Deshalb immer „@media screen and (…)“.
describe('Stylesheet', () => {
  it('Breiten- und Zeiger-Abfragen gelten nur für den Bildschirm', () => {
    const css = readFileSync(new URL('../src/web/style.css', import.meta.url), 'utf8');
    const queries = [...css.matchAll(/@media([^{]+)\{/g)].map((m) => m[1].trim());
    const layout = queries.filter((q) => /width|height|pointer|hover|orientation/.test(q));
    expect(layout.length).toBeGreaterThan(0);
    expect(layout.filter((q) => !/^screen\b/.test(q))).toEqual([]);
  });
});
