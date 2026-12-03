# stromplan

Verteilerpläne für die Hausinstallation **aus Text erzeugen und automatisch prüfen**:
Zuleitung, Hauptschalter, Überspannungsschutz, RCD, RCBO (FI/LS) und LS.

Links stellt man den Verteiler zusammen, per **Formular mit Buttons** oder als **Text**.
Rechts erscheint sofort der einpolige Übersichtsschaltplan mit Beschriftungstabelle und
Schriftfeld. Darunter stehen Prüfergebnisse, Phasenbelastung, Stromkreisliste und Stückliste.

## Bedienung: Formular oder Text

**Formular** (Standard): Der Verteiler erscheint als Liste. Mit „+ RCD mit LS“, „+ FI/LS“,
„+ LS ohne RCD“, „+ ÜSS“ und „+ LS in …“ legt man Geräte an. Ein Klick auf ein Gerät öffnet
seine Einstellungen; Werte wie Nennstrom, Querschnitt oder RCD-Typ wählt man aus Listen.
Mit ↑ ↓ ändert man die Reihenfolge, mit „Hängt an“ setzt man einen LS hinter einen anderen
RCD, ✕ löscht. Neue Stromkreise bekommen automatisch die am wenigsten belastete Phase.
Prüfmeldungen stehen direkt am Gerät.

Ganz oben stehen die **Projektdaten** für das Schriftfeld: Projekt, Anlage (Adresse),
Auftraggeber, Verteiler, Bearbeiter, Firma, Datum und die Standard-Verlegeart. Solange Projekt,
Anlage, Verteiler oder Bearbeiter fehlen, ist der Bereich aufgeklappt und die leeren Felder sind
markiert. Ein Klick aufs Schriftfeld im Plan springt ebenfalls dorthin. Bearbeiter und Firma
merkt sich der Browser (nur lokal) und trägt sie bei „Neu“ zusammen mit dem heutigen Datum ein.

„Neu“, „Beispiel laden“ und „Öffnen…“ fragen nach, wenn der aktuelle Plan seit dem letzten
Speichern geändert wurde. „Text kopieren“, SVG-Export und die Druckansicht nur des Plans
stehen im Menü „Exportieren“.

**Text**: Dieselbe Beschreibung als Text (Syntax siehe unten), praktisch zum schnellen
Tippen, Kopieren und Versionieren.

Beide Ansichten zeigen dasselbe: Das Formular ändert im Hintergrund nur die betroffene
Textzeile. Kommentare im Text bleiben erhalten. Rückgängig/Wiederholen (↶ ↷, Strg+Z / Strg+Y)
gilt für beide Ansichten.

```
projekt "Einfamilienhaus Muster"
verteiler "UV Erdgeschoss"

zuleitung NYM-J 5x10 von "Zählerschrank" 35A
hauptschalter 63A 3p
üss typ 2

rcd 40A 30mA typ A 4p:
  ls B16 L1 "Küche Arbeitsfläche"  NYM-J 3x2,5 14m 2kW
  ls B16 3p "Herd"                 NYM-J 5x2,5 8m 7,5kW
  ls B10 L3 "Licht Wohnen/Essen"   NYM-J 3x1,5 22m

rcbo B16 30mA typ A L1 "Bad"       NYM-J 3x2,5 12m
rcbo B16 30mA typ B 3p "Wallbox"   NYM-J 5x6 25m 11kW
```

Ein vollständiges Beispiel liegt in [`beispiele/einfamilienhaus.strom`](beispiele/einfamilienhaus.strom).
Daraus erzeugter Plan:

![Verteilerplan des Beispiels](beispiele/einfamilienhaus.svg)

## Konzept

1. **Das Modell ist die Wahrheit.** Der Text beschreibt den Verteiler als Baum
   (Zuleitung → Hauptschalter → RCD → LS → Stromkreis). Zeichnung, Listen und Prüfungen
   werden daraus abgeleitet. Es gibt keine Linien, die „nur gezeichnet“ sind.
2. **Automatisches Layout.** Weil ein Verteiler ein Baum ist, kann das Programm ihn immer
   gleich und sauber anordnen. Man muss nichts verschieben.
3. **Automatische Prüfungen.** Typische Planungsfehler werden beim Tippen gemeldet, mit
   Zeilennummer. Ein Klick auf die Meldung springt zur Zeile.
4. **Text statt Maus.** Pläne lassen sich schnell schreiben, kopieren, als Vorlage verwenden
   und mit Git versionieren.

Aufbau des Codes:

| Datei | Aufgabe |
|---|---|
| `src/core/model.ts` | Datenmodell (Verteiler, RCD, Stromkreis, Leitung …) |
| `src/core/parser.ts` | Text → Modell, inkl. automatischer BMK-Vergabe |
| `src/core/checks.ts` | Prüfungen, Strombelastbarkeit, Spannungsfall, Phasenbelastung |
| `src/core/lists.ts` | Stromkreisliste, Stückliste, Platzbedarf in TE |
| `src/core/render.ts` | Modell → SVG (einpoliger Übersichtsschaltplan) |
| `src/core/sheets.ts` | Druckblätter: Plan, Stromkreisliste, Stückliste, Beschriftungsstreifen (A4 quer, Folgeblätter bei langen Listen) |
| `src/core/svg.ts` | Gemeinsame SVG-Bausteine: Blatt mit Rahmen, Schriftfeld und Blattnummer |
| `src/core/serialize.ts` | Modell → Textzeile (Gegenstück zum Parser) |
| `src/core/edit.ts` | Textänderungen für das Formular: Zeile ersetzen, einfügen, verschieben, löschen |
| `src/web/form.ts` | Formular-Ansicht |
| `src/web/main.ts` | Web-Oberfläche: Text-Editor, Live-Vorschau, Verlauf, Listen |
| `src/cli.ts` | Kommandozeile, z.B. für CI |

Der Kern (`src/core`) hat keine Abhängigkeiten und läuft im Browser wie in Node.

## Syntax

Eine Zeile pro Element. Die **Reihenfolge der Angaben in einer Zeile ist egal**; erkannt wird
an der Form. Eingerückte Zeilen gehören zum `rcd` darüber. `#` leitet einen Kommentar ein.

### Schlüsselwörter

| Schlüsselwort | Beispiel |
|---|---|
| `projekt`, `verteiler`, `bearbeiter` | `verteiler "UV Erdgeschoss"` |
| `anlage`, `auftraggeber`, `firma` | `anlage "Musterweg 1, 12345 Musterstadt"` (erscheinen im Schriftfeld) |
| `datum` | `datum 03.12.2026` (sonst das heutige Datum) |
| `verlegeart` | `verlegeart B2` (Standard für alle Stromkreise; Vorgabe `C`) |
| `kreise` | `kreise je blatt 12` (höchstens so viele Abgänge je Planblatt; Vorgabe 14, ÜSS zählt mit) |
| `zuleitung` | `zuleitung NYM-J 5x10 von "Zählerschrank" 35A` (35A = Vorsicherung) |
| `hauptschalter` | `hauptschalter 63A 3p` |
| `üss` | `üss typ 2` (Typ 1, 2, 1+2, 3) |
| `rcd` | `rcd 40A 30mA typ A 4p:` (2p mit Phase: `rcd 25A 30mA typ A 2p L1:`) |
| `ls` | `ls B16 L1 "Küche" NYM-J 3x2,5 14m 2kW` |
| `rcbo` | `rcbo B16 30mA typ A L3 "Bad" NYM-J 3x2,5` |

### Angaben

| Form | Bedeutung |
|---|---|
| `B16`, `C10`, `D20` … | Auslösecharakteristik und Nennstrom |
| `40A` | Bemessungsstrom (RCD, Hauptschalter) bzw. Vorsicherung (Zuleitung) |
| `30mA` | Bemessungsfehlerstrom |
| `typ A`, `typA` | RCD-Typ: AC, A, F, B, B+ |
| `L1`, `L2`, `L3` | Außenleiter (Wechselstrom) |
| `3p` | Drehstrom bzw. Polzahl (`2p`, `4p` beim RCD) |
| `NYM-J 3x2,5` | Leitung (Typ optional, auch `5G2,5`) |
| `14m` | Leitungslänge (für den Spannungsfall) |
| `2kW` | Leistung (für Phasenbelastung und Spannungsfall) |
| `-F12` | eigenes Betriebsmittelkennzeichen, sonst automatisch (`-Q1`, `-F1`, `-F2` …) |
| `verlegeart B2` | Verlegeart nur für diesen Stromkreis |
| `ohne-rcd` | Stromkreis bewusst ohne RCD (unterdrückt die Warnung) |
| `wallbox` | Ladepunkt (wird auch an „Wallbox“, „Ladestation“ … im Namen erkannt) |
| `dc-erkennung` | Wallbox mit eingebauter 6-mA-DC-Fehlerstromerkennung |

## Prüfungen

| Stufe | Prüfung |
|---|---|
| Fehler | Unbekannte Schlüsselwörter/Angaben, doppelte BMK, Einrückung ohne RCD |
| Fehler | Nennstrom des LS größer als Strombelastbarkeit Iz der Leitung (je Verlegeart) |
| Fehler | Zu wenige Adern (Wechselstrom 3, Drehstrom mindestens 4) |
| Fehler | Zuleitung zu hoch abgesichert |
| Fehler | 2-poliger RCD mit Stromkreisen auf verschiedenen Phasen oder mit Drehstromkreis |
| Warnung | Stromkreis ohne RCD ≤ 30 mA (DIN VDE 0100-410), außer mit `ohne-rcd` |
| Warnung | Ladepunkt ohne RCD Typ B bzw. ohne DC-Fehlerstromerkennung (DIN VDE 0100-722) |
| Warnung | RCD Typ AC (in Deutschland nicht zulässig, DIN VDE 0100-530) |
| Warnung | Spannungsfall im Endstromkreis über 3 % (DIN 18015-1) |
| Warnung | Angegebene Leistung größer als Nennstrom; LS größer als RCD; Hauptschalter kleiner als Vorsicherung |
| Hinweis | Kein ÜSS, Phase oder Leitung fehlt, Schieflast über 4,6 kVA (VDE-AR-N 4100) |

Rechengrundlagen:

- **Strombelastbarkeit:** Richtwerte nach IEC 60364-5-52 (entspricht DIN VDE 0298-4) für Kupfer,
  PVC, 30 °C Umgebung, **ohne Häufung**. 2 belastete Adern bei Wechselstrom, 3 bei Drehstrom.
- **Spannungsfall:** κ = 56 m/(Ω·mm²), cos φ = 1. Strom aus der angegebenen Leistung, sonst der
  Nennstrom des Schutzorgans (ungünstigster Fall). Der Grenzwert von 3 % gilt nach DIN 18015-1
  für den gesamten Weg ab Zähler; geprüft wird hier nur der Endstromkreis.
- **Teilungseinheiten:** Richtwerte je Gerät (LS 1p = 1 TE, RCD 4p = 4 TE, FI/LS 1+N = 2 TE …).

> Die Prüfungen sind eine Planungshilfe. Sie ersetzen nicht die Bemessung und Prüfung durch
> eine Elektrofachkraft (z.B. Häufung, Umgebungstemperatur, Abschaltbedingungen, Selektivität).

## Benutzung

Voraussetzung: Node.js ≥ 20.

```bash
npm install
```

Web-Oberfläche mit Live-Vorschau starten:

```bash
npm run dev
```

Statische Version bauen (Ordner `dist/`, lässt sich auf jedem Webserver ablegen):

```bash
npm run build
```

Plan auf der Kommandozeile prüfen und als SVG speichern (Exit-Code 1 bei Fehlern):

```bash
npm run plan -- beispiele/einfamilienhaus.strom -o einfamilienhaus.svg
```

Tests und Typprüfung:

```bash
npm test && npm run typecheck
```

Bei vielen Stromkreisen hat der Plan Folgeblätter (höchstens 14 Abgänge je Blatt, damit die
Schrift im Ausdruck lesbar bleibt). Sie werden als `einfamilienhaus-2.svg` … mitgeschrieben.
Getrennt wird zwischen Gruppen; nur ein RCD mit mehr Kreisen als auf ein Blatt passen läuft
mit „Fortsetzung“ auf das nächste Blatt weiter.

Zusätzlich Stromkreisliste, Stückliste und Beschriftungsstreifen als weitere, fortlaufend nummerierte Blätter speichern:

```bash
npm run plan -- beispiele/einfamilienhaus.strom -o einfamilienhaus.svg --blaetter
```

PDF: In der Web-Oberfläche auf „Drucken / PDF“ klicken und als PDF speichern. Gedruckt werden
nur fertige Blätter im Format A4 quer, alle mit Rahmen, Schriftfeld und „Blatt n von m“:
zuerst der Plan (ein oder mehrere Blätter), danach die Stromkreisliste (mit Phasenbelastung), die Stückliste (mit
Platzbedarf) und die Beschriftungsstreifen. Lange Listen laufen auf Folgeblätter weiter, der Tabellenkopf wird wiederholt.

### Beschriftungsstreifen für die Hutschiene

Je Hutschiene ein Streifen zum Ausschneiden; jedes Feld ist so breit wie das Gerät (TE × 17,5 mm)
und zeigt BMK, Kurzangabe (z.B. B16, 30 mA) und Stromkreisname. Das Blatt ist maßhaltig, wenn es in
tatsächlicher Größe gedruckt wird (Skalierung 100 %, nicht „An Seite anpassen“). Ein Kontrollmaß von
100 mm steht mit auf dem Blatt. Annahmen: 12 TE je Hutschiene, Streifenhöhe 12 mm, Schrift 2,8 mm
(BMK) bzw. 2,1 mm (Name); eine RCD-Gruppe bleibt auf einer Hutschiene, wenn sie hineinpasst.
Die Breiten sind Richtwerte aus der Stückliste (`src/core/lists.ts`).
Die Prüfmeldungen stehen nur auf dem Bildschirm.

## Unterwegs: Handy und Tablet

stromplan ist eine installierbare Web-App (PWA). Einmal mit Netz im Browser öffnen (Chrome auf
Android), dann im Menü ⋮ „App installieren“ bzw. „Zum Startbildschirm hinzufügen“ wählen. Danach
startet sie wie eine App vom Homescreen und läuft **auch ohne Netz**: Ein Service Worker hält alle
Dateien im Gerät, der Plan selbst liegt im Speicher des Browsers. Nach einem Update auf dem Server
genügt es, die App einmal mit Netz zu öffnen.

Auf schmalen Bildschirmen (Handy, Tablet hochkant) schaltet die Leiste unten zwischen
**Bearbeiten** und **Plan & Prüfung** um; die Zahl daran zeigt Fehler und Warnungen. Die Befehle der
Kopfleiste stecken hinter „☰ Menü“. Antippen des Plans vergrößert ihn, mit dem Finger verschieben.
Auf dem Tablet quer bleibt die Ansicht wie am PC nebeneinander.

Achtung: Der Plan im Browser ist nur eine Arbeitskopie. Wichtige Pläne mit „Speichern“ als
`.strom`-Datei sichern.

### Auf dem eigenen Server bereitstellen

Die App ist rein statisch (keine Datenbank, kein Server-Programm). Nötig ist nur ein Webserver
mit **HTTPS** (ohne HTTPS kein Offline-Betrieb und keine Installation). Vorlagen in `deploy/`:

1. Auf dem Server einen Ordner anlegen, z. B. `/opt/stromplan`, und `deploy/docker-compose.yml`
   sowie `deploy/nginx.conf` hineinkopieren, Unterordner `html` anlegen.
2. Vom Rechner mit dem Repo aus bauen und hochladen:
   `npm run deploy -- benutzer@server:/opt/stromplan/html` (braucht `rsync` und SSH-Zugang).
3. Auf dem Server `docker compose up -d` im Ordner `/opt/stromplan` (Port 8085).
4. Im Reverse-Proxy (z. B. Nginx Proxy Manager) einen Proxy-Host, etwa `strom.example.org`,
   auf `http://<server>:8085` anlegen und ein Let's-Encrypt-Zertifikat aktivieren.

Ohne Docker: Den Inhalt von `dist/` in einen vorhandenen nginx legen und die Regeln aus
`deploy/nginx.conf` übernehmen (wichtig: `sw.js` mit `Cache-Control: no-cache`).

### GitHub Pages (Spiegel des Gitea-Repos)

Der Build nutzt relative Pfade, läuft also unverändert auch unter einem Unterpfad wie
`https://<login>.github.io/stromplan/`, inklusive Offline-Betrieb und Installation. Der Workflow
`.github/workflows/pages.yml` baut und veröffentlicht bei jedem Push auf `main`. Er läuft nur auf
GitHub; auf Gitea sorgt der Ordner `.gitea/workflows/` dafür, dass er nicht anspringt.

**Achtung:** Im kostenlosen GitHub-Tarif geht Pages nur mit einem **öffentlichen** Repo. Dann ist
der ganze Quelltext samt Verlauf öffentlich sichtbar. (Pages aus einem privaten Repo braucht
GitHub Pro.)

1. Auf GitHub ein **leeres** Repo `stromplan` anlegen (ohne README, ohne Lizenz).
2. Auf GitHub ein Token anlegen: Settings → Developer settings → Personal access tokens →
   Fine-grained tokens → nur Repo `stromplan`, Rechte **Contents: Read and write** und
   **Workflows: Read and write** (sonst lehnt GitHub den Workflow-Ordner ab).
3. In Gitea: Repo → Einstellungen → Repository → Spiegel-Einstellungen → Push-Spiegel:
   URL `https://github.com/<login>/stromplan.git`, Benutzername = GitHub-Login, Passwort = Token,
   „Synchronisieren, wenn Commits gepusht werden“ anhaken, dann „Jetzt synchronisieren“.
   (Fehlt der Bereich, ist er in der `app.ini` des Gitea-Servers unter `[mirror]` abgeschaltet.)
4. Auf GitHub: Repo → Settings → Pages → Build and deployment → Source **GitHub Actions**.
   Danach unter Actions den Workflow „GitHub Pages“ einmal von Hand starten (Run workflow).
5. Nach ein bis zwei Minuten läuft die App unter `https://<login>.github.io/stromplan/`.

Jede Adresse hat ihren eigenen Browserspeicher: Ein Plan, der in der App von GitHub Pages liegt,
ist in der App vom eigenen Server nicht zu sehen (und umgekehrt). Austausch über „Speichern“/„Öffnen“.

## Ideen für die nächsten Versionen

- Mehrere Verteiler (Zählerschrank → UV EG → UV OG) mit Verweisen
- Allpolige Darstellung (L1/L2/L3/N/PE einzeln)
- Häufung und Umgebungstemperatur in der Querschnittsprüfung, Abschaltbedingung/Schleifenimpedanz
- Automatische Phasenverteilung als Vorschlag
- Gerät durch Anklicken in der Zeichnung auswählen
- Editor mit Syntaxhervorhebung und Autovervollständigung
