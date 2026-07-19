# Turnier-Manager

Mobilfreundliche Web-App zur Turnierverwaltung für Sportspiele (Fußball, Volleyball, etc.) mit Gruppenphase, KO-System und Kombi-Modus.

## Nutzung

Keine Installation, kein Build-Schritt nötig – reines HTML/CSS/JS.

- Lokal öffnen: `index.html` direkt im Browser öffnen, oder
- Per lokalem Server: `python3 -m http.server 8080` im Projektordner, dann `http://localhost:8080` öffnen
- Oder über GitHub Pages hosten (Einstellungen → Pages → Branch auswählen)

Alle Turnierdaten werden im `localStorage` des Browsers gespeichert – die App funktioniert komplett offline und Turniere können jederzeit pausiert/fortgesetzt werden.

## Funktionen

- Beliebig viele Gruppen mit frei wählbaren Namen und Teams
- Drei Modi: Gruppenphase (Jeder-gegen-Jeden), KO-System, Kombi-Modus (Gruppenphase → KO)
- Zufalls-Verteilung der Teams auf Gruppen bzw. zufällige KO-Auslosung mit fairer Freilos-Verteilung
- Schnelle Ergebniseingabe über große Touch-Buttons
- Countdown-Timer pro Spiel mit Start/Pause/Reset und akustischem Signal
- Automatische Tabellenberechnung (S/U/N, Tordifferenz, Punkte) und KO-Bracket mit automatischem Aufrücken der Sieger
- Übersicht mit nächstem Spiel, letzten Ergebnissen und bereits ausgeschiedenen Teams
- Export des aktuellen Stands als PNG oder PDF (Drucken-Dialog)
