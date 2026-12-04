#!/bin/sh
# Baut Stromplan und kopiert das Ergebnis auf den Server.
# Aufruf:  npm run deploy -- benutzer@server:/pfad/zum/ordner/html
# Beispiel: npm run deploy -- daniel@dansbude.org:/opt/stromplan/html
set -eu
ZIEL="${1:-${STROMPLAN_ZIEL:-}}"
if [ -z "$ZIEL" ]; then
  echo "Ziel fehlt. Aufruf: npm run deploy -- benutzer@server:/pfad/html" >&2
  echo "(oder Umgebungsvariable STROMPLAN_ZIEL setzen)" >&2
  exit 1
fi
npm test
npm run typecheck
npm run build
# --delete entfernt alte Dateien mit Prüfsumme im Namen; der Service Worker hat die neuen schon in seiner Liste
rsync -av --delete dist/ "$ZIEL/"
echo "Fertig. Auf dem Handy die App einmal mit Netz öffnen, dann ist die neue Version im Gerät."
