# Books2Kindle

Bringt **EPUBs und PDFs aus Apple Books** auf deinen **Kindle**, über Amazons
„Send to Kindle“ per E-Mail. Die Bücher landen in deiner Kindle-Bibliothek
(synchronisiert auf alle Geräte und die Kindle-App), und du kannst dort
**Schriftgröße, Schriftart, Zeilenabstand und Ränder frei einstellen**, auch bei PDFs.
Diese werden vorher automatisch in fließenden Text umgewandelt (siehe unten).

> **Was nicht geht:** Bücher, die du im **Apple Book Store gekauft** hast, sind mit Apple-DRM
> (FairPlay) geschützt. Das Tool erkennt sie, zeigt sie als `🔒 DRM` an und überspringt sie.
> Übertragen lassen sich alle DRM-freien Dateien, die du selbst in Books importiert hast:
> PDFs, EPUBs von DRM-freien Shops, Verlagen, Project Gutenberg usw.

---

## Einmalig einrichten (5 Minuten)

1. **Kindle-Adresse herausfinden:** amazon.de → *Konten und Listen* → *Inhalte und Geräte*
   → *Einstellungen* → *Persönliche Dokumente-Einstellungen*. Dort steht pro Gerät eine
   Adresse wie `deinname_123@kindle.com`.
2. **Absender freigeben:** Trag auf derselben Seite unter *E-Mail-Liste für genehmigte persönliche
   Dokumente* die E-Mail-Adresse ein, mit der du in Apple Mail sendest.
   **Ohne diesen Schritt kommt nichts an.**
3. Den Ordner `books2kindle` z. B. in deinen *Programme*- oder *Dokumente*-Ordner legen.
4. **`Books2Kindle.command` doppelklicken.**
   * Falls macOS meldet, dass die Datei nicht geöffnet werden kann: Rechtsklick → *Öffnen* →
     *Öffnen*. Oder einmal im Terminal ausführen:
     `xattr -d com.apple.quarantine ~/Pfad/zu/books2kindle/*` und
     `chmod +x ~/Pfad/zu/books2kindle/Books2Kindle.command`
   * Fehlt Python 3, bietet macOS die Installation der Entwicklerwerkzeuge an. Das ist
     einmalig, danach erneut doppelklicken.
5. Beim ersten Start fragt das Tool nach deiner Kindle-Adresse und der Versandart.
6. macOS fragt eventuell nach Rechten. Bitte **erlauben**:
   * *„Terminal möchte auf Daten anderer Apps zugreifen“*: das ist der Zugriff auf die
     Books-Bibliothek. Falls trotzdem nichts gefunden wird: *Systemeinstellungen →
     Datenschutz & Sicherheit → Festplattenvollzugriff → Terminal* einschalten.
   * *„Terminal möchte Mail steuern“*: das ist der Versand über Apple Mail.

## Web-App (Handy, Tablet und Computer)

**https://25-vd.github.io/Pages/** · Oberfläche auf Englisch · Quellcode in `docs/`

Zum Weitergeben an Freunde: Link öffnen, PDF auswählen, fertiges Buch herunterladen oder an den
Kindle schicken. Kein Konto, keine Installation. Alles läuft im Browser, die Datei wird nirgends
hochgeladen.

1. **Choose a PDF** (oder die Datei auf die Seite ziehen). Bücher aus Apple Books liegen am iPhone in
   der Dateien-App unter *iCloud Drive → Books*, wenn die iCloud-Synchronisierung für Books an ist.
2. Das Buch erscheint auf dem gezeichneten Reader. Dort lässt sich blättern und die Schrift ändern,
   wie später am Kindle. Titel, Autor und Cover sind änderbar.
3. **Download** speichert das EPUB. **Send to my Kindle** bringt es auf den Kindle:
   * iPhone, iPad und Safari am Mac: Das Teilen-Menü öffnet sich. *Kindle* wählen (wenn die App
     installiert ist) oder *Mail*. Die Kindle-Adresse ist dann schon kopiert. Am Mac geschieht das, sobald
     eine Kindle-Adresse gespeichert ist. Vorher zeigt die Seite beide Wege wie in anderen Browsern.
   * Andere Browser können keine EPUBs weitergeben. Dort wird das Buch heruntergeladen, und die Seite
     zeigt den Weg zu Amazons Upload-Seite oder eine fertig adressierte E-Mail.
   * Für E-Mails sind 15 MB die Grenze. Größere Bücher gehen über die Kindle-App oder Amazons
     Upload-Seite (bis 200 MB).
4. **Get my Kindle email** führt zu den Kindle-Einstellungen bei Amazon. Nach dem Anmelden steht die
   Adresse unter *Persönliche Dokumente-Einstellungen*. Sie wird nur im eigenen Browser gespeichert.
   Wer per E-Mail schickt, trägt dort auch die eigene E-Mail-Adresse als Absender ein. Fragt Amazon
   danach per E-Mail, ob das Buch wirklich von dir ist, den Knopf darin innerhalb von 48 Stunden
   antippen, sonst kommt es nicht an.

Was mit einer PDF passiert: Kopfzeilen und Seitenzahlen verschwinden, Absätze, Kapitel und Listen
werden erkannt (auch bei zwei Spalten), Fußnoten werden verlinkt. Tabellen mit Linien oder Streifen
bleiben echte Tabellen, auch über mehrere Seiten, Bilder und Diagramme werden ausgeschnitten. Hat eine
PDF ein Passwort, fragt die Seite danach. EPUBs gehen unverändert durch. Nur wenn etwas fehlt oder kaputt ist,
woran Amazon hängen bleibt (Sprache, Angabe zum Zeichensatz, tote Links, überflüssige Dateien), wird
genau das repariert. Bücher mit Kopierschutz und gescannte PDFs erkennt die Seite und sagt es.

Als App: am iPhone *Teilen → Zum Home-Bildschirm*, unter Android im Menü von Chrome *Zum Startbildschirm
hinzufügen*. Danach funktioniert sie auch offline.

GitHub Pages: *Settings → Pages → Deploy from a branch → `main` / `/docs`* (Repository muss öffentlich sein).
Technik: pdf.js 6.4.299 von Mozilla (Apache-2.0) unter `docs/vendor/pdfjs/`, Schrift Literata (OFL)
unter `docs/fonts/`, sonst keine fremden Bibliotheken und keine Server-Aufrufe. Nach Änderungen in
`docs/` die Versionsnummer erhöhen, sonst zeigen Browser noch alte Teile:

```bash
./web-version.sh 13
```

## Installation von GitHub (auf jedem Mac)

```bash
git clone https://github.com/25-VD/Pages.git ~/books2kindle
```

Danach `~/books2kindle/Books2Kindle.command` doppelklicken. Neue Version holen:

```bash
cd ~/books2kindle && git pull
```

Einstellungen (Kindle-Adresse) und Verlauf liegen pro Mac in `~/.config/books2kindle/`,
nicht im Repository. Im Repo stehen also keine persönlichen Daten.

## Benutzung

Doppelklick auf `Books2Kindle.command` zeigt deine Bibliothek:

```
 Nr  Typ      Größe  Status      Titel — Autor
  1  EPUB   1,2 MB              Der Steppenwolf — Hermann Hesse
  2  PDF    4,8 MB  ✓ gesendet  Steuererklärung 2025
  3  EPUB   0,9 MB  ☁ iCloud    Kurzgeschichten — …

Welche Bücher? (z. B. 1,3,5-7 | a = alle | n = alle neuen | s = Suche | q = Ende):
```

Gib Nummern ein und wähl dann **[s] senden** oder **[e] exportieren**. Nach ein paar Minuten
sind die Bücher auf dem Kindle.

* **`k` = Kindle-Adresse ändern**: geht im Menü jederzeit, auch kurz vor dem Senden (`[k] andere Kindle-Adresse`).
* **`n` = alle neuen**: das Tool merkt sich, was schon gesendet wurde. So kannst du regelmäßig
  nur die neu hinzugefügten Bücher schicken.
* **☁ iCloud**: Bücher, die nur in iCloud liegen, lädt das Tool automatisch herunter.
* **PDFs** werden standardmäßig in fließenden Text umgewandelt, damit die Schrift einstellbar ist
  (siehe nächster Abschnitt). Pro Sendung kannst du auch „als PDF lassen“ wählen.

## PDFs mit einstellbarer Schrift

Eine PDF hat ein **festes Seitenlayout**. Auf dem Kindle kannst du sie nur zoomen, aber
weder Schriftgröße noch Schriftart ändern. Deshalb wandelt Books2Kindle PDFs vor dem Senden
in ein EPUB mit **fließendem Text** um. In der Kindle-App gilt dann (über das „Aa“-Menü)
alles, was du einstellst: Schriftgröße (und damit Wörter pro Seite), Schriftart, Zeilenabstand,
Ränder, Blocksatz und Hell/Dunkel.

Was der Konverter dabei macht:

* entfernt **Kopf- und Fußzeilen und Seitenzahlen**
* fügt die Zeilen wieder zu **Absätzen** zusammen, auch wenn ein Satz über einen Seitenwechsel geht
* löst **Silbentrennungen** auf („wi-dersprüchlich“ wird zu „widersprüchlich“, „Ost-West“ bleibt)
* erkennt **Kapitel und Überschriften** und baut daraus ein Inhaltsverzeichnis für den Kindle
* übernimmt **fett, kursiv, Fußnotenzeichen, Aufzählungen und Bilder**. Seiten mit Diagrammen
  werden als Bild eingefügt, die Titelseite wird zum Cover
* setzt **keine festen Schriftgrößen oder -arten**, damit am Kindle deine Einstellungen gelten

Beim ersten Umwandeln fragt das Tool, ob es die dafür nötige Bibliothek **PyMuPDF**
installieren darf (ca. 30 MB, einmalig, nur für Books2Kindle unter
`~/Library/Application Support/books2kindle`). Sagst du nein, übernimmt Amazon die Umwandlung
(Betreff „Convert“). Das funktioniert auch, das Ergebnis ist aber meist schlechter
(Seitenzahlen mitten im Text, abgehackte Absätze).

**Gut geeignet:** Romane, Sachbücher, Berichte, Artikel, also alles, was hauptsächlich Text ist.

**Weniger geeignet, besser „als PDF lassen“:** Noten, Formulare, Comics, Kochbücher mit
aufwendigem Layout, Bücher mit vielen Tabellen oder Formeln sowie mehrspaltige Zeitschriften.

**Gescannte PDFs** (die Seiten sind nur Fotos, Text lässt sich nicht markieren) können nicht
umgewandelt werden. Das Tool erkennt das und schickt sie als PDF.

**Ergebnis vorher ansehen:** Wandle die PDF um und öffne das EPUB per Doppelklick (z. B. in
Apple Books), bevor du sendest:

```bash
python3 books2kindle.py umwandeln ~/Downloads/meine-datei.pdf
```

Die Standard-Einstellung für PDFs änderst du mit `python3 books2kindle.py setup`.

### Im Terminal (für Fortgeschrittene)

```bash
cd ~/Pfad/zu/books2kindle
```

```bash
python3 books2kindle.py list                 # Bibliothek anzeigen (--alle: auch DRM-Bücher)
```

```bash
python3 books2kindle.py send 1 3 5-7         # bestimmte Bücher senden
```

```bash
python3 books2kindle.py send --neu           # alle noch nicht gesendeten
```

```bash
python3 books2kindle.py send --suche Hesse   # nach Titel/Autor
```

```bash
python3 books2kindle.py send 4 --pdf pdf     # PDF diesmal unverändert lassen (pdf | epub | amazon)
```

```bash
python3 books2kindle.py send --alle --testlauf   # nur zeigen, was passieren würde
```

```bash
python3 books2kindle.py export --alle -o ~/Desktop/Kindle   # als Dateien exportieren
```

```bash
python3 books2kindle.py setup                # Einstellungen ändern
```

```bash
python3 books2kindle.py verlauf              # was wurde wann gesendet
```

## Versandarten

| | Apple Mail (Standard) | SMTP |
|---|---|---|
| Einrichtung | keine, nutzt dein Mail-Konto | Server, Benutzer, App-Passwort |
| Passwort | nicht nötig | wird im macOS-Schlüsselbund gespeichert |
| Hinweis | Mail kurz offen lassen, bis gesendet ist | läuft ohne Mail-App |

SMTP-Beispiele: iCloud `smtp.mail.me.com` Port 587, Gmail `smtp.gmail.com` Port 587. Bei beiden
brauchst du ein **App-spezifisches Passwort**, nicht dein normales Passwort.

## Größenlimits

* Standard: max. **20 MB pro E-Mail**. Das funktioniert mit iCloud-Mail, Gmail, GMX usw. Mehrere
  kleine Bücher werden automatisch in eine Mail gepackt (max. 25 Anhänge), große auf
  mehrere Mails verteilt.
* Wenn dein Mail-Anbieter mehr erlaubt, kannst du in `setup` bis zu 50 MB einstellen (Amazons Limit).
  Achtung bei iCloud: Über 20 MB macht Mail daraus einen „Mail Drop“-Link, und den nimmt Amazon nicht an.
* **Größere Dateien** legt das Tool bereit und öffnet den Finder. Zieh sie dann auf
  **https://www.amazon.de/sendtokindle** (bis 200 MB) oder in die Mac-App „Send to Kindle“.

## Was das Tool technisch macht

* Es durchsucht die Books-Bibliothek in
  `~/Library/Mobile Documents/iCloud~com~apple~iBooks/Documents` (iCloud) und
  `~/Library/Containers/com.apple.BKAgentService/Data/Documents/iBooks/Books` (lokal).
* EPUBs mit **festem Seitenlayout** (z. B. Bilderbücher) zeigt die Liste mit „Layout fix“ an.
  Auch bei ihnen lässt sich die Schrift am Kindle nicht ändern.
* Titel und Autor kommen aus Apple Books' eigener Datenbank, wenn vorhanden. So bekommen auch
  PDFs mit kryptischem Dateinamen ihren richtigen Titel. Sonst kommen sie aus den EPUB-Metadaten.
* Apple Books speichert EPUBs **entpackt als Ordner**. Das Tool baut daraus wieder eine gültige
  `.epub`-Datei und entfernt dabei Apple-eigene Zusatzdateien (`iTunesMetadata.plist`).
* An deinen Books-Dateien wird **nichts verändert**. Es wird nur gelesen und kopiert.
* Einstellungen: `~/.config/books2kindle/`. Temporäre Dateien: `~/Library/Caches/books2kindle/`
  (wird nach 2 Tagen automatisch aufgeräumt).

## Probleme?

| Problem | Lösung |
|---|---|
| Keine Bücher gefunden | Festplattenvollzugriff für Terminal erlauben (siehe oben) |
| Mail kommt nicht auf dem Kindle an | Absender bei Amazon genehmigt? Amazon schickt bei Problemen eine E-Mail an dein Amazon-Konto |
| „nicht berechtigt, Mail zu steuern“ | Systemeinstellungen → Datenschutz & Sicherheit → Automation → Terminal → Mail |
| Mail ohne Anhang verschickt | in `setup` auf SMTP umstellen |
| EPUB wird von Amazon abgelehnt | Seltene, fehlerhafte EPUBs: mit [Calibre](https://calibre-ebook.com) öffnen und neu als EPUB speichern |
| Umgewandelte PDF sieht komisch aus | per `--pdf pdf` als PDF senden, oder mit `umwandeln` vorher prüfen |
| Installation von PyMuPDF schlägt fehl | `xcode-select --install` ausführen und erneut versuchen |
| Falsches SMTP-Passwort gespeichert | `security delete-generic-password -s books2kindle` und neu senden |
