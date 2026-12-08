# Stromplan – Hinweise für Claude

- Sprache: Deutsch (Code-Kommentare, Commits, Oberfläche, Antworten).
- Git: Änderungen direkt auf `main` committen und pushen, keine Feature-Branches (Wunsch des Projektinhabers).
- Haupt-Repo ist GitHub (`https://github.com/DanielSaam/stromplan`). Gitea (`gitea.dansbude.org/daniel/stromplan`) ist nur ein Pull-Spiegel: dorthin nie pushen.
- Jeder Push auf `main` veröffentlicht über `.github/workflows/pages.yml` nach GitHub Pages.
- Vor dem Commit: `npm test && npm run typecheck && npm run build`.
- Nach Änderungen an Parser oder Renderer das Beispiel-SVG neu erzeugen:
  `npm run plan -- beispiele/einfamilienhaus.strom -o beispiele/einfamilienhaus.svg`
- Schreibweise: sichtbar immer „Stromplan“ (groß). Klein bleiben nur technische Bezeichner: Speicherschlüssel `stromplan.*`, Cache-Namen, Paketname, Repo-URLs, CLI-Befehl.
- Der Text (.strom) ist die einzige Wahrheit; die Formular-Ansicht ändert nur Textzeilen (`src/core/edit.ts`).
- Abgleich (optional, eigener Gitea): `src/core/sync.ts` (eine Datei pro Plan unter `<ordner>/plaene/`, jüngste Änderung gewinnt, Löschvermerke), Anbindung `src/web/abgleich.ts`. Jede Änderung an Plänen muss über `PlanStore` laufen (setzt `updated` bzw. Löschvermerk in `stromplan.geloescht`), sonst geht sie beim Abgleich verloren. Zugangsdaten (`stromplan.sync`) nie in Pläne oder geteilte Dateien.
