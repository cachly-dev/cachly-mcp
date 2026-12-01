# Vorregistrierung: Personendaten-Filter fuer Lektionen (01.12.2026, vor jeder Auswertung)

## Frage
Schwaerzt ein Filter E-Mail-Adressen, IBAN, Kartennummern, Telefonnummern und
Steuer-IDs in Lektionen, ohne echte Lektionen zu beschaedigen?

## Bestand
- `brain-8e03.json`: Abzug des eigenen Brains 8e03addd, 01.12.2026, 1.869 Lektionen.
- Felder: topic, what_worked, what_failed, context, commands, file_paths.
- Teilung: Haelfte A = erstes Byte von sha256(topic) gerade, Haelfte B = ungerade.
- Regeln und Ausnahmen werden NUR an Haelfte A eingestellt. Haelfte B wird erst
  ausgewertet, wenn die Regeln eingefroren sind (Commit-Stand im Bericht nennen).

## Arten (eingefroren)
| Art | Erkennung |
|---|---|
| email | lokaler Teil @ Domain mit Buchstaben-TLD; Ausnahmen werden an A bestimmt |
| iban | Laendercode + Pruefziffer, Laenge je Land, Pruefsumme mod 97 = 1 |
| karte | 13 bis 19 Ziffern (Leer/Bindestrich erlaubt), Luhn gueltig, bekannte Vorsilbe (4, 51-55, 2221-2720, 34, 37, 6011, 65) |
| telefon | internationales Format mit `+` oder `00` und Laendervorwahl, 8 bis 15 Ziffern |
| steuer_id | 11 Ziffern, erste nicht 0, Pruefziffer ISO 7064 MOD 11,10, UND Kontextwort (Steuer-ID, IdNr, Identifikationsnummer, Tax ID, TIN) in hoechstens 30 Zeichen davor |

IPv4-Adressen, Namen und Postanschriften gehoeren NICHT dazu (Abschnitt "Nicht geloest").

## Kriterien (Haelfte B)
1. **Fehltreffer:** Jeder Treffer wird von Hand als "Personendatum" oder "kein
   Personendatum" beurteilt. Bestanden bei hoechstens 2 Lektionen mit
   Fehltreffer auf Haelfte B (rund 1 je 500 Lektionen).
2. **Fund (eingespielt):** 200 Lektionen aus B bekommen je einen erzeugten,
   gueltigen Wert einer zufaelligen Art an zufaelliger Stelle (Startwert 20261201).
   Bestanden bei mindestens 98 % geschwaerzt fuer email, iban, karte und
   mindestens 90 % fuer telefon und steuer_id (Steuer-ID mit Kontextwort eingespielt).
3. **Gegenprobe:** Dieselben 200 Stellen mit absichtlich falscher Pruefsumme
   (IBAN, Karte, Steuer-ID). Bestanden, wenn hoechstens 5 % davon geschwaerzt
   werden. Zeigt, dass die Pruefsumme entscheidet und nicht die Form.
4. Zusaetzlich berichtet, kein Kriterium: Anzahl echter Personendaten im eigenen
   Bestand je Art.

## Abbruch
Faellt Kriterium 1 nach EINER Einstellrunde an A, wird die Verdrahtung nicht
gebaut. Bericht an Heinrich mit den Fehltreffern.

## Nicht geloest (steht im Bericht und spaeter im Produkttext)
- Namen von Personen und Postanschriften (ohne Sprachmodell nicht verlaesslich erkennbar).
- Steuer-ID ohne Kontextwort, Telefonnummern ohne Laendervorwahl.
- Lektionen, die ein MCP-Server aelter als die neue Version direkt schreibt.

---

## Ergebnis (01.12.2026, 14:13, Regeln eingefroren: proto.py sha256 dd5523f92e23ea31)

Einstellrunde an A: Telefon nur mit `+`, Karte nur in Kartenform (keine UUID-Stuecke),
E-Mail ohne Rollenadressen (info@, support@ ...), Beispiel-Domains, Testkonten (demo@, test@ ...).

| Kriterium | Soll | Ist (Haelfte B, 936 Lektionen) | Urteil |
|---|---|---|---|
| 1 Fehltreffer | <= 2 Lektionen | rund 6 Lektionen: hi@cachly.dev, anmeldetest@cachly.dev, cachly@polsia.app, 0000...@in.tco-app.com, `mcp-server@...tgz` (npm), +49 30 5000 0 (Behoerdennummer) | DURCHGEFALLEN |
| 2 Fund | >= 98 % / >= 90 % | email 51/51, iban 39/39, karte 32/32, steuer_id 42/42, telefon 32/36 = 88,9 % | telefon DURCHGEFALLEN, Rest bestanden |
| 3 Gegenprobe | <= 5 % | iban 0/50, karte 0/33, steuer_id 0/45 | bestanden |
| 4 echte Personendaten im eigenen Bestand | (Bericht) | Haelfte B: 14 Treffer echter Personen-Adressen (privat, Kunden, Berater) | - |

Befund: IBAN, Karte und Steuer-ID bestehen alle drei Kriterien (0 Fehltreffer auf A und B).
E-Mail scheitert, weil ein Muster eine Personen-Adresse nicht von Rollen-, Test- und
Dienstadressen unterscheiden kann. Telefon scheitert an beiden Kriterien.
Folge laut Abbruchregel: Verdrahtung NICHT gebaut, Entscheidung bei Heinrich.
