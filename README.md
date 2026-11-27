# Faltnotiz

Notiz-App für iPad + Apple Pencil, die im Browser läuft (PWA). Sie bietet eine **endlose Seite in A4-Breite**, von der man waagerechte Streifen wie bei Papier **einklappen** kann, auch beliebig oft und verschachtelt. Alles ist als Vektoren gespeichert, sodass Zoomen und Skalieren immer scharf bleiben.

## Bedienung

| Was | Wie |
|---|---|
| Zeichnen | Apple Pencil (die Maus geht auch). Finger = scrollen, damit der Handballen nichts zeichnet |
| Zoomen | Mit zwei Fingern zoomen. Doppeltipp mit einem Finger: Seitenbreite ↔ 2,5× |
| Rückgängig / Wiederholen | Mit zwei bzw. drei Fingern tippen oder die Pfeile oben benutzen |
| Werkzeug-Einstellungen | Das aktive Werkzeug noch einmal antippen oder den Farbpunkt rechts antippen |
| **Einklappen** | Falt-Werkzeug wählen, mit dem Stift an der Falzstelle aufsetzen und **nach oben oder unten ziehen**. Der überstrichene Streifen verschwindet unter dem Papier |
| **Ausklappen** | Im Reiter rechts auf `↕ 24 mm` tippen oder die Falzkante antippen (mit jedem Werkzeug oder mit dem Finger) |
| **Abschnitt benennen** | Direkt nach dem Einklappen erscheinen Vorschläge (Skizze, Erklärung, Notiz, Beispiel, Rechnung, Idee, Aufgabe, Zusammenfassung) oder ein eigener Name. Später links im Reiter auf den Namen tippen |
| **Abschnitt verschieben** | Den Reiter mit Finger oder Stift nach oben oder unten ziehen; eine blaue Linie zeigt das Ziel. Am Bildschirmrand scrollt die Seite mit |
| Vollbild | Mit dem ⛶-Knopf verschwindet die Leiste und die Seite füllt die ganze Breite. Im Menü gibt es „Ganze A4-Seite anzeigen“ |
| Formen | Linie, Kreis, Rechteck oder Dreieck zeichnen und den Stift am Ende kurz halten → wird gerade |
| Lineal | Über die Lineal-Taste einblenden; mit einem Finger verschieben, mit zwei Fingern drehen. Wer am Rand entlang zeichnet, bekommt eine gerade Linie |
| Lasso | Etwas umkreisen. Danach verschieben, an den Ecken skalieren, am blauen Punkt drehen. Im Menü: Kopieren, Farbe, Zoom auf die Auswahl |
| Hintergrund | Den ◐-Knopf benutzen: Weiß oder Schwarz. Die Stiftfarben passen sich automatisch an |

Werkzeuge: Fineliner, Kugelschreiber, Füller (Kalligrafie), Bleistift, Textmarker, Radierer (ganzer Strich oder Pixel), Lasso, Falten und Lineal.
Papier: blanko, liniert, kariert oder punktiert, wahlweise mit A4-Seitenlinien.

## Daten

Die Notizen liegen **nur lokal auf dem iPad** (IndexedDB der Home-Bildschirm-App). Eine Sicherung geht über **Notizliste → „Alles sichern“** (JSON-Datei, z. B. in die Dateien-App). Zurückholen kannst du sie über **Importieren**.
Weitere Exporte: SVG (Vektor, alles ausgeklappt) und PNG (wie angezeigt, mit Falten).

## Auf dem iPad installieren

1. Die GitHub-Pages-URL in **Safari** öffnen.
2. Teilen-Symbol → **„Zum Home-Bildschirm“**.
3. Die App vom Home-Bildschirm starten. Sie läuft dann im Vollbild und auch offline.

## Entwicklung

Es gibt keinen Build-Schritt und keine Abhängigkeiten, nur reines HTML, CSS und ES-Module.

```bash
python3 tools/serve.py 8792     # lokaler Server ohne Cache
npm test                        # Unit-Tests (Falten-Logik, Geometrie, Farben)
python3 tools/make_icons.py     # App-Icons neu erzeugen
```

Zum Testen auf dem iPad im selben WLAN: `http://<IP-des-Macs>:8792`. Offline-Modus und „Zum Home-Bildschirm“ funktionieren erst über HTTPS, also über GitHub Pages.

### Aufbau

- `js/model.js` – Dokument, Falten-Layout (Inhalt ↔ Anzeige), Undo-Verlauf
- `js/geometry.js` – Pinsel, Strich-Konturen, Formerkennung, Treffer und Geometrie
- `js/render.js` – Canvas-Rendering inklusive Faltanimation
- `js/app.js` – Ansicht, Eingabe (Stift/Finger), Werkzeuge, Speichern
- `js/ui.js` – Werkzeugleiste, Menüs, Notizliste
- `js/theme.js`, `js/storage.js`, `js/exporter.js`, `sw.js`

### Deployment (GitHub Pages)

Repository → Settings → Pages → Source: *Deploy from a branch*, Branch `main`, Ordner `/ (root)`.
Nach jedem Push ist die neue Version online. Der Service Worker lädt immer zuerst vom Netz und nutzt den Cache nur offline.
Wer eine neue Datei hinzufügt, trägt sie in `sw.js` in die Liste `FILES` ein.
