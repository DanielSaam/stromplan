# stromplan – Hinweise für Claude

- Sprache: Deutsch (Code-Kommentare, Commits, Oberfläche, Antworten).
- Git: Änderungen direkt auf `main` committen und pushen, keine Feature-Branches (Wunsch des Projektinhabers).
- Vor dem Commit: `npm test && npm run typecheck && npm run build`.
- Nach Änderungen an Parser oder Renderer das Beispiel-SVG neu erzeugen:
  `npm run plan -- beispiele/einfamilienhaus.strom -o beispiele/einfamilienhaus.svg`
- Der Text (.strom) ist die einzige Wahrheit; die Formular-Ansicht ändert nur Textzeilen (`src/core/edit.ts`).
