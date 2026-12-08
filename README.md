# Stromplan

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

Ganz oben stehen die **Projektdaten** für das Schriftfeld: Projekt, Anlage (Adresse), Örtlichkeit,
Auftraggeber, Verteiler, Bearbeiter, Firma, Datum und die Standard-Verlegeart. Solange Projekt,
Anlage, Verteiler oder Bearbeiter fehlen, ist der Bereich aufgeklappt und die leeren Felder sind
markiert. Ein Klick aufs Schriftfeld im Plan springt ebenfalls dorthin. Bearbeiter und Firma
merkt sich der Browser (nur lokal) und trägt sie bei „Neu“ zusammen mit dem heutigen Datum ein.

**Mehrere Pläne im Gerät:** Jeder Plan wird beim Tippen automatisch im Browser gespeichert.
Der Knopf mit dem Plannamen oben öffnet die Liste „Pläne im Gerät“: dort wechselt man zwischen
Plänen, teilt oder löscht sie (mit Rückfrage). „Neu“, „Beispiel laden“ und „Öffnen…“ legen
immer einen **neuen** Plan an, ersetzen also nichts; eine schon vorhandene gleiche Datei wird
nur geöffnet. Der Name in der Liste ergibt sich aus Projekt und Verteiler.

**Abgleich zwischen Geräten (optional):** Unter „Abgleich…“ trägt jede Person ihren eigenen
Gitea-Server, ein privates Repository und ein Zugriffstoken ein (bleibt nur im Browser). Jeder
Plan liegt dann als `<ordner>/plaene/<id>.json` im Repo (Ordner standardmäßig `stromplan`, damit
sich ein Repo mit anderen Apps teilen lässt). Abgeglichen wird beim Öffnen, kurz nach Änderungen,
alle 5 Minuten und sobald wieder Netz da ist; die Wolke oben zeigt den Stand und gleicht auf
Tippen sofort ab. Pro Plan gilt die jüngste Änderung, gelöschte Pläne bleiben über einen
Löschvermerk auf allen Geräten gelöscht. Der Server muss CORS für die Adresse der App erlauben
(Anleitung im Dialog). Logik: `src/core/sync.ts`, Anbindung: `src/web/abgleich.ts`.

**Teilen** gibt den Plan als `.strom`-Datei über das Teilen-Menü des Geräts weiter (WhatsApp,
Mail, Drive …). Chrome lässt beim Teilen nur bekannte Endungen zu, daher heißt die Datei
`….strom.txt`; „Öffnen…“ liest sie genauso. Kann der Browser keine Dateien teilen (z. B. Firefox
auf Android), wird der Text geteilt; ohne Teilen-Funktion (z. B. Firefox am PC) wird die Datei
heruntergeladen. Umgekehrt erscheint die **installierte** App im Teilen-Menü von
Android: Eine dorthin geteilte `.strom`-Datei öffnet sich als neuer Plan.

„Speichern“ lädt die `.strom`-Datei herunter. „Text kopieren“, SVG-Export und die Druckansicht
nur des Plans stehen im Menü „Exportieren“.

**Text**: Dieselbe Beschreibung als Text (Syntax siehe unten), praktisch zum schnellen
Tippen, Kopieren und Versionieren.

Beide Ansichten zeigen dasselbe: Das Formular ändert im Hintergrund nur die betroffene
Textzeile. Kommentare im Text bleiben erhalten. Rückgängig/Wiederholen (↶ ↷, Strg+Z / Strg+Y)
gilt für beide Ansichten.

```
projekt "Einfamilienhaus Muster"
verteiler "UV Erdgeschoss"

netz TN-C-S 3p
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
| `projekt`, `bearbeiter` | `projekt "Einfamilienhaus Muster"` |
| `verteiler` | `verteiler "UV Erdgeschoss"` (jede weitere Zeile `verteiler` beginnt einen neuen Verteiler, siehe unten) |
| `anlage`, `auftraggeber`, `firma` | `anlage "Musterweg 1, 12345 Musterstadt"` (erscheinen im Schriftfeld) |
| `örtlichkeit` | `örtlichkeit "Keller, Technikraum"` (Ort innerhalb der Anlage; Schriftfeld und Titelblatt; je Verteiler möglich, siehe unten) |
| `datum` | `datum 03.12.2026` (sonst das heutige Datum) |
| `verlegeart` | `verlegeart B2` (Standard für alle Stromkreise; Vorgabe `C`) |
| `kreise` | `kreise je blatt 12` (höchstens so viele Abgänge je Planblatt; Vorgabe 14, ÜSS zählt mit) |
| `netz` | `netz TN-C-S 3p`, `netz TT 1p erder 30Ω` (Netzform und Versorgung des Verteilers, siehe unten) |
| `zuleitung` | `zuleitung NYM-J 5x10 von "Zählerschrank" 35A` (35A = Vorsicherung, auch `gG 35A NH00`) |
| `hauptsicherung` | `hauptsicherung gG 35A 3p D02` oder `hauptsicherung E40 3p` (Sicherung bzw. LS/SLS in der Einspeisung, vor oder statt dem Hauptschalter; Reihenfolge wie im Text) |
| `hauptschalter` | `hauptschalter 63A 3p`; Neozed-Lasttrennschalter: `hauptschalter neozed 63A 3p D02 gG 35A` (Bauform D01/D02/D03, Sicherungseinsatz) |
| `üss` | `üss typ 2` (Typ 1, 2, 1+2, 3) |
| `rcd` | `rcd 40A 30mA typ A 4p:` (2p mit Phase: `rcd 25A 30mA typ A 2p L1:`) |
| `ls` | `ls B16 L1 "Küche" NYM-J 3x2,5 14m 2kW` |
| `rcbo` | `rcbo B16 30mA typ A L3 "Bad" NYM-J 3x2,5` |
| `sicherung` | `sicherung gG 35A 3p "Werkstatt" NYY-J 5x10 D02` (Schmelzsicherung; wie `ls` auch hinter einem RCD) |

### Angaben

| Form | Bedeutung |
|---|---|
| `B16`, `C10`, `D20` … | Auslösecharakteristik und Nennstrom (`E40` = selektiver Hauptleitungsschutzschalter, SLS) |
| `gG 16A`, `gL35` | Betriebsklasse und Nennstrom einer Sicherung (gL ist die alte Bezeichnung für gG) |
| `D01`, `D02`, `D03`, `DII`, `DIII`, `NH000` … `NH3` | Bauform der Sicherung (Neozed, Diazed, NH) |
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
| `nach "UV OG"` | Abgang versorgt diesen Verteiler (siehe unten) |

### Netzform

`netz` legt fest, wie der Verteiler versorgt wird. Davon hängen die nötigen Adern der Zuleitung,
die Netzangabe im Plan und mehrere Prüfungen ab.

| Angabe | Bedeutung |
|---|---|
| `TN-C-S`, `TN-S`, `TN-C`, `TT`, `IT` | Netzform |
| `3p` / `drehstrom` / `400V` | Drehstrom 3/N/PE ~ 400/230 V (Vorgabe) |
| `1p` / `wechselstrom` / `230V` | Wechselstrom 1/N/PE ~ 230 V |
| `erder 30Ω` | Erdungswiderstand RA des Anlagenerders (nur TT) |

Nötige Adern der Zuleitung: TN-S/TN-C-S 5 bzw. 3 (mit N und PE), TN-C 4 bzw. 2 (PEN),
TT 4 bzw. 2 (der PE kommt vom Anlagenerder, z.B. `zuleitung NYY-J 2x6` bei `netz TT 1p`).
Auch Stromkreise dürfen im TT-Netz ohne PE geführt werden (z.B. `NYY-O 2x6` zu einem Verbraucher
mit eigenem Erder); das gibt nur einen Hinweis.

- Ohne Angabe gilt TN-C-S 3p (mit Hinweis).
- Ein Unterverteiler übernimmt das Netz des versorgenden Verteilers: nach der PEN-Aufteilung wird
  aus TN-C-S ein TN-S, ein einphasiger Abgang ergibt Wechselstrom. Eine eigene `netz`-Zeile wird
  gegen den Abgang geprüft (z.B. kein TN-C hinter TN-S, kein Drehstrom an einem 1p-Abgang).

### Mehrere Verteiler

Eine Datei kann mehrere Verteiler enthalten, z. B. eine Hauptverteilung mit Unterverteilungen
(siehe [`beispiele/haus-mit-unterverteilungen.strom`](beispiele/haus-mit-unterverteilungen.strom)).
Jede Zeile `verteiler "…"` beginnt einen neuen Verteiler; alles darunter gehört zu ihm. Projekt,
Anlage, Örtlichkeit, Auftraggeber, Bearbeiter, Firma, Datum, Verlegeart und `kreise je blatt` gelten für alle.

```
verteiler "HV Keller"
zuleitung NYY-J 5x16 von "Zählerschrank" 50A
hauptschalter 63A 3p
ls B32 3p "UV Erdgeschoss" NYM-J 5x10 12m nach "UV Erdgeschoss"

verteiler "UV Erdgeschoss"
hauptschalter 40A 3p
rcd 40A 30mA typ A 4p:
  ls B16 L1 "Küche" NYM-J 3x2,5
```

- Ein Abgang mit `nach "…"` versorgt diesen Verteiler. Dessen Zuleitung (Leitung, Vorsicherung,
  Herkunft) wird aus dem Abgang übernommen; eine eigene `zuleitung` darf stehen bleiben und wird
  gegen den Abgang geprüft. Im Plan stehen Verweise in beide Richtungen mit Blattnummer.
- Die Leistung der Unterverteilung zählt in der Phasenbelastung des versorgenden Verteilers mit,
  wenn am Abgang keine eigene Leistung steht.
- Örtlichkeit: Eine Zeile `örtlichkeit` vor dem ersten `verteiler` gilt für alle Verteiler. Steht sie
  unter einer Zeile `verteiler`, gilt sie nur für diesen und geht der Vorgabe vor. Im Formular steht
  dafür beim Verteiler das Feld „Örtlichkeit dieses Verteilers“.
- BMK zählen je Verteiler ab `-Q1`/`-F1`.
- **Verteilerübersicht** (Blatt 2): ein schematischer Plan, wie die Verteiler zusammenhängen. Oben die
  Einspeisung (Herkunft der Zuleitung, z.B. Zählerschrank), darunter die Verteiler als Kästen mit
  Örtlichkeit, Netz, Hauptsicherung/Hauptschalter, Anzahl Stromkreise und Blattbereich. An jeder
  Verbindung stehen der Abgang (BMK und Blatt), das Schutzorgan und die Leitung mit Länge. In der App
  zeigt der Knopf „Übersicht“ über der Zeichnung das Blatt; ein Klick auf einen Verteiler öffnet dessen Plan.
- Blätter: vorne das Titelblatt und die Verteilerübersicht, dann je Verteiler Plan, Stromkreisliste, Stückliste und Beschriftungsstreifen, am Ende eine
  Stückliste über alle Verteiler. Die Blattnummern laufen durch das ganze Projekt.
- Ältere Dateien mit einem Verteiler gelten unverändert: Eine Zeile `verteiler` benennt den
  laufenden Verteiler, solange er noch keinen Namen hat.

## Prüfungen

| Stufe | Prüfung |
|---|---|
| Fehler | Unbekannte Schlüsselwörter/Angaben, doppelte BMK, Einrückung ohne RCD |
| Fehler | Nennstrom des LS bzw. der Sicherung größer als Strombelastbarkeit Iz der Leitung (je Verlegeart) |
| Fehler | Zu wenige Adern (Wechselstrom 3, Drehstrom mindestens 4; im TT-Netz ohne PE 2 bzw. 3, siehe Netzform; Zuleitung je nach Netzform) |
| Fehler | TT: RA · IΔn > 50 V (DIN VDE 0100-410); TN-C: RCD am PEN, PEN unter 10 mm² |
| Fehler | Einphasige Versorgung: Stromkreis auf L2/L3 oder Drehstromkreis |
| Warnung | TT: Stromkreis ohne RCD (ein LS allein schaltet bei Körperschluss meist nicht ab) |
| Fehler | Zuleitung zu hoch abgesichert |
| Fehler | 2-poliger RCD mit Stromkreisen auf verschiedenen Phasen oder mit Drehstromkreis |
| Warnung | Stromkreis ohne RCD ≤ 30 mA (DIN VDE 0100-410), außer mit `ohne-rcd` |
| Warnung | Ladepunkt ohne RCD Typ B bzw. ohne DC-Fehlerstromerkennung (DIN VDE 0100-722) |
| Warnung | RCD Typ AC (in Deutschland nicht zulässig, DIN VDE 0100-530) |
| Warnung | Spannungsfall im Endstromkreis über 3 % (DIN 18015-1) |
| Warnung | Angegebene Leistung größer als Nennstrom; LS größer als RCD; Hauptschalter kleiner als Vorsicherung bzw. Hauptsicherung |
| Hinweis | Hauptsicherung nicht kleiner als die Vorsicherung (Selektivität) |
| Hinweis | Kein ÜSS, Phase oder Leitung fehlt, Schieflast über 4,6 kVA (VDE-AR-N 4100), Netzform oder RA fehlt |

Rechengrundlagen:

- **Strombelastbarkeit:** Richtwerte nach IEC 60364-5-52 (entspricht DIN VDE 0298-4) für Kupfer,
  PVC, 30 °C Umgebung, **ohne Häufung**. 2 belastete Adern bei Wechselstrom, 3 bei Drehstrom.
- **Spannungsfall:** κ = 56 m/(Ω·mm²), cos φ = 1. Strom aus der angegebenen Leistung, sonst der
  Nennstrom des Schutzorgans (ungünstigster Fall). Der Grenzwert von 3 % gilt nach DIN 18015-1
  für den gesamten Weg ab Zähler; geprüft wird hier nur der Endstromkreis.
- **Sicherungen gG/gL:** zusätzlich zu In ≤ Iz ein Hinweis, wenn der große Prüfstrom
  I2 = 1,6 · In (ab 16 A; 4–16 A: 1,9; unter 4 A: 2,1, DIN EN 60269-1) über 1,45 · Iz liegt
  (DIN VDE 0100-430).
- **Teilungseinheiten:** Richtwerte je Gerät (LS 1p = 1 TE, RCD 4p = 4 TE, FI/LS 1+N = 2 TE, D0-Sicherung 1,5 TE je Pol, NH00 2 TE je Pol …).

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

Alle Blätter (Titelblatt, Plan, Stromkreisliste, Stückliste, Beschriftungsstreifen) fortlaufend nummeriert speichern;
die Dateinummer ist die Blattnummer, also `einfamilienhaus.svg` = Titelblatt, `einfamilienhaus-2.svg` = Plan usw.:

```bash
npm run plan -- beispiele/einfamilienhaus.strom -o einfamilienhaus.svg --blaetter
```

PDF: In der Web-Oberfläche auf „Drucken / PDF“ klicken und als PDF speichern. Gedruckt werden
nur fertige Blätter im Format A4 quer, alle mit Rahmen, Schriftfeld und „Blatt n von m“:
zuerst das Titelblatt, dann der Plan (ein oder mehrere Blätter), danach die Stromkreisliste (mit Phasenbelastung), die Stückliste (mit
Platzbedarf) und die Beschriftungsstreifen. Lange Listen laufen auf Folgeblätter weiter, der Tabellenkopf wird wiederholt.

Das Titelblatt (Blatt 1) zeigt Projektname, Anlage, Örtlichkeit, Auftraggeber, Ersteller, Datum und Umfang,
ein Inhaltsverzeichnis aller Blätter mit Blattnummern (je Verteiler gruppiert) sowie ein Feld für den
Änderungsstand und die Unterschrift. Die Druckansicht zeigt weiterhin nur den Plan.

### Beschriftungsstreifen für die Hutschiene

Je Hutschiene ein Streifen zum Ausschneiden; jedes Feld ist so breit wie das Gerät (TE × 17,5 mm)
und zeigt BMK, Kurzangabe (z.B. B16, 30 mA) und Stromkreisname. Das Blatt ist maßhaltig, wenn es in
tatsächlicher Größe gedruckt wird (Skalierung 100 %, nicht „An Seite anpassen“). Ein Kontrollmaß von
100 mm steht mit auf dem Blatt. Annahmen: 12 TE je Hutschiene, Streifenhöhe 12 mm, Schrift 2,8 mm
(BMK) bzw. 2,1 mm (Name); eine RCD-Gruppe bleibt auf einer Hutschiene, wenn sie hineinpasst.
Die Breiten sind Richtwerte aus der Stückliste (`src/core/lists.ts`).
Die Prüfmeldungen stehen nur auf dem Bildschirm.

Rechts neben den Streifen steht ein **QR-Code** (25 mm, zum Ausschneiden, z. B. für die Innenseite der
Verteilertür). Er führt zu `…/?plan=<Kennung>&v=<Verteiler>` unter der Adresse, unter der die App
gerade läuft, und öffnet dort genau diesen Plan und Verteiler mit der Planansicht. Das klappt auf
jedem Gerät, das den Plan hat, also mit dem Gitea-Abgleich auf allen eigenen Geräten; fehlt der Plan,
holt die App ihn beim Abgleich oder sagt, dass er nicht da ist. Im CLI-Ausdruck gibt es keinen QR-Code.

## Unterwegs: Handy und Tablet

Stromplan ist eine installierbare Web-App (PWA). Einmal mit Netz im Browser öffnen (Chrome auf
Android), dann im Menü ⋮ „App installieren“ bzw. „Zum Startbildschirm hinzufügen“ wählen. Danach
startet sie wie eine App vom Homescreen und läuft **auch ohne Netz**: Ein Service Worker hält alle
Dateien im Gerät, der Plan selbst liegt im Speicher des Browsers. Nach einem Update auf dem Server
genügt es, die App einmal mit Netz zu öffnen.

Auf schmalen Bildschirmen (Handy, Tablet hochkant) schaltet die Leiste unten zwischen
**Bearbeiten** und **Plan & Prüfung** um; die Zahl daran zeigt Fehler und Warnungen. Die Befehle der
Kopfleiste stecken hinter „☰ Menü“. Antippen des Plans vergrößert ihn, mit dem Finger verschieben.
Auf dem Tablet quer bleibt die Ansicht wie am PC nebeneinander.

Achtung: Die Pläne liegen nur im Browser dieses Geräts. Löscht man die Browserdaten oder die
App, sind sie weg. Wichtige Pläne deshalb teilen (z. B. nach Drive) oder mit „Speichern“ sichern.
Ein älterer Stand mit nur einem Speicherplatz wird beim ersten Start in die Liste übernommen.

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

### GitHub Pages

Haupt-Repo ist https://github.com/DanielSaam/stromplan. Der Workflow `.github/workflows/pages.yml`
testet, baut und veröffentlicht bei jedem Push auf `main` nach **https://danielsaam.github.io/stromplan/**
(einmalig nötig: Repo → Settings → Pages → Source „GitHub Actions“). Der Build nutzt relative Pfade
und läuft deshalb unverändert unter dem Unterpfad, inklusive Offline-Betrieb und Installation.

Jede Adresse hat ihren eigenen Browserspeicher: Ein Plan in der App von GitHub Pages ist in der
App vom eigenen Server nicht zu sehen (und umgekehrt). Austausch über „Speichern“/„Öffnen“
oder den Abgleich über Gitea.

### Gitea als Spiegel

Gitea (`gitea.dansbude.org/daniel/stromplan`) holt sich alles per **Pull-Spiegel** von GitHub;
dorthin wird nicht mehr direkt gepusht. Ein vorhandenes Gitea-Repo lässt sich nicht nachträglich
in einen Spiegel umwandeln, daher einmalig:

1. In Gitea das alte Repo umbenennen (z. B. `stromplan-alt`) oder löschen.
2. „+“ → „Neue Migration“ → GitHub → URL `https://github.com/DanielSaam/stromplan`,
   Haken **„Dieses Repository wird ein Mirror sein“**, Name `stromplan`.
   (Das Repo ist öffentlich, ein Token braucht es dafür nicht.)
3. Intervall nach Wunsch (z. B. 1 h); „Jetzt synchronisieren“ holt sofort.

Der Ordner `.gitea/workflows/` ist absichtlich leer, damit Gitea den GitHub-Workflow nicht übernimmt.

## Ideen für die nächsten Versionen

- Allpolige Darstellung (L1/L2/L3/N/PE einzeln)
- Häufung und Umgebungstemperatur in der Querschnittsprüfung, Abschaltbedingung/Schleifenimpedanz
- Automatische Phasenverteilung als Vorschlag
- Gerät durch Anklicken in der Zeichnung auswählen
- Editor mit Syntaxhervorhebung und Autovervollständigung
