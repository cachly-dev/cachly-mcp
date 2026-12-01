# Vorregistrierung: Dateipfade in der Einblendung (01.12.2026, vor jeder Auswertung)

## WAS
Enthält ein Prompt einen Dateipfad, soll die Einblendung die passende Lektion trotzdem finden.
Feldtest (Brain n8n-test, MCP 0.11.11): Dieselbe deutsche Frage liegt ohne Pfad bei Nähe 0,57 (über 0,55),
mit Pfad darunter und bleibt draußen. Zusatzbefund: `file_paths` der Lektion zählen weder im Wort-Tor
noch bei den Kandidaten.

## Messstand
- Basis: die 499 Lektionen und 3.003 Prüffragen wie in VORREGISTRIERUNG-einblendung-sinn.md, 300 kurze fremde Fragen.
- Der Korpus hat kein Feld `file_paths`. Bei 16 Lektionen stehen die Pfade als Tag im Text. Sie werden
  herausgelesen (`einblendung-pfad-satz.ts`, nur Einträge, die selbst ein Pfad sind).
- Pfad-Prüfsatz: die 99 Prüffragen, deren erwartete Lektion zu diesen 16 gehört (Hälfte A 51, Hälfte B 48 Fragen;
  Hälfte = gerade/ungerade Zeile im Prüfsatz wie bisher). Je Frage 2 Vorlagen mit echtem Pfad der Lektion
  (A: "<frage> (<pfad>)", B: "In <pfad>: <frage>"; Pfadwahl Saat 7) = 198 Prompts.
- KONTROLLE: dieselben 198 Prompts mit dem Pfad einer fremden Lektion (ohne gemeinsamen Dateinamen).
- Grenze: Nur 16 Lektionen, 48 Fragen auf B. Ein Unterschied von 10 Punkten sind knapp 5 Fragen je Vorlage.
- Zwei Bedingungen für den Wortindex: **Feld** (Pfad-Tag aus dem Text entfernt, Pfade nur als `file_paths`,
  so sieht der Hook den echten Bestand mit Feld; HAUPTBEDINGUNG) und **Text** (Korpus unverändert, der Pfad steht im Text).
- Vektoren: bge-m3 auf node-1 wie in Produktion; Text mit Pfad und Text ohne Pfad werden beide eingebettet.
- Ohne Leser (Stichprobe mit Leser nur, wenn Zeit bleibt, und nur zur Ansicht).
- Grundform für alle Arme ("heute"): Bedeutung zuerst, Schwelle 0,55, Abstand 0,03, höchstens 2 Plätze, dann Wortliste
  (Tor: mindestens 2 Belege), höchstens 3 insgesamt.

## Bauformen
- **(i) Entfernen:** Pfade, Code-Spans und Links werden vor dem Fragevektor UND vor dem Wortweg entfernt
  (`ohnePfade`). Sonst unverändert.
- **(ii) Abgleich:** Die Pfade der Frage werden gegen `file_paths` jeder Lektion verglichen, vom Ende her
  (`pfadGuete`: 1 = nur Dateiname gleich, 2 und mehr = Ordner/Datei gleich). Eine Lektion mit Pfadgüte >= G darf
  eingeblendet werden, wenn sie zusätzlich INHALTLICH ein Mindestmaß trägt: Bedeutungsnähe >= Tp ODER mindestens
  Bp Wortbelege. Sie steht dann bei den Bedeutungs-Plätzen, sortiert nach Pfadgüte, dann Nähe. Fragevektor und Wortweg
  bleiben mit Pfad.
- **(iii) beides:** (i) und danach (ii) mit Fragevektor und Wortweg ohne Pfad; der Abgleich nutzt die Pfade der Originalfrage.

Der inhaltliche Mindestwert ist Absicht: Ein Pfad allein darf nichts einblenden.
Eine unpassende Frage zur selben Datei muss draußen bleiben.

## Stellschrauben (nur Hälfte A)
G in {1, 2}; Tp in {0,35, 0,40, 0,45, 0,50, aus}; Bp in {1, 2, aus}; Abstand zum 10. Platz für Pfad-Nominierte in {0, 0,03}.
Gewählt wird die Bauform/Einstellung mit höchstem Treffer auf Pfad-Fragen (Haupt Feld) auf A, die auf A alle
Nebenziele erfüllt. Gleichstand: strengere Einstellung.

## Ziele (alle müssen auf Hälfte B gelten, Bedingung Feld)
1. Treffer auf Pfad-Fragen (beide Vorlagen) steigt um mindestens 10 Punkte gegen heute.
2. Auf dem unveränderten Prüfsatz (alle 3.003 Fragen, Hälfte B) verliert keine Sprachgruppe mehr als 1 Punkt.
3. Fehleinblendung bei fremden kurzen Fragen (Hälfte B) steigt um höchstens 3 Punkte.
4. Kontrolle (fremder Pfad): Treffer steigt um höchstens 2 Punkte gegen heute.

## Verfahren
- Wahl nur auf Hälfte A, Bestätigung genau einmal auf B. Nur die B-Zahl wird berichtet (A daneben).
- Bedingung Text wird als Nebenbefund berichtet, entscheidet nicht.

## Abbruch
Erfüllt keine Bauform auf B alle vier Ziele, wird nichts ausgeliefert. Der Befund steht unten in diesem Dokument.

---

## Festlegungen (ehrlicher Stand: Gleichstandsregel nach dem ersten A-Lauf ergänzt, VOR jedem Blick auf Hälfte B; das Übrige stand schon im Messskript)
- Grundform "heute": Bedeutung zuerst, Schwelle 0,55, Abstand 0,03, 2 Plätze, danach Wortliste mit mindestens 2 Belegen, höchstens 3.
- (ii) und (iii): Pfad-Nominierte stehen VOR den Bedeutungsplätzen, sortiert nach Pfadgüte, dann Nähe; die 2 Plätze bleiben die Obergrenze.
- Bei Gleichstand auf A gewinnt die strengere Einstellung (höhere Güte G, höhere Nähe Tp, höheres Bp, Abstand 0,03).
- `ohnePfade` ändert eine Frage ohne Pfad, Code-Span und Link nicht (gleicher Text, gleicher Vektor).

## Ergebnis (01.12.2026) — ausgeliefert: Bauform (iii)

Hälfte A, Bedingung Feld (Gitter 2 x 5 x 3 x 2 je Bauform). Pfad-Fragen 102 Prompts, heute 75,5 %.
Beste Einstellung je Bauform (alle vier Ziele erfüllt):
- (i) allein: verfehlt (Pfad-Treffer 75,5 -> 60,8 %).
- (ii) G 1, Bp 1 (Tp aus), Abstand 0,03: Pfad 99,0 %, Kontrolle 56,9 -> 48,0 %.
- (iii) G 1, Bp 1 (Tp aus), Abstand 0,03: Pfad 100,0 %, Kontrolle 56,9 -> 54,9 %, Prüfsatz 55,7 -> 55,3 %, fremd 95,3 -> 94,7 %.
- Die Nähe-Schwelle Tp ändert nichts, sobald Bp 1 gilt (alle Tp-Werte gleich); Bp 2 ist schlechter.
Gewählt nach der Vorregel (höchster Pfad-Treffer auf A): (iii).

Hälfte B, einmal bestätigt, Bedingung Feld (Pfad 96 Prompts, Prüfsatz 1.501, fremd 150):

| | heute | (ii) | (iii) |
|---|---|---|---|
| Treffer Pfad-Fragen | 74,0 | 99,0 (+25,0) | 95,8 (+21,9) |
| Kontrolle (fremder Pfad) | 60,4 | 52,1 (-8,3) | 59,4 (-1,0) |
| Prüfsatz gesamt | 57,0 | 57,1 | 56,8 (-0,3) |
| größter Verlust einer Sprachgruppe | | 0 | 0,7 |
| Fehleinblendung fremd | 92,0 | 92,0 | 88,7 (-3,3) |
| (i) allein | Pfad 67,7 (-6,2), Kontrolle 67,7 (+7,3) | | |

Alle vier Ziele erfüllt für (ii) und (iii). Bedingung Text (Nebenbefund): (iii) Pfad 81,2 -> 95,8 (+14,6), Kontrolle -2,1, Prüfsatz -0,3, fremd -3,3.
Ausgeliefert wird (iii), wie vorab festgelegt. Grenzen: 16 Lektionen, 48 Fragen auf B (eine Frage = 2 Punkte je Vorlage);
Kontrolle fällt bei (ii) um 8,3 Punkte, weil eine fremde Lektion mit gleichem Dateinamen (z. B. CLAUDE.md) den Platz belegt.
Ohne Leser gemessen; die Pfad-Fragen mit dem echten Leser wurden nicht gemessen.

---

## Nachtrag E2b, 01.12.2026, vor jeder Auswertung

### Anlass
Live-Probe (npm-Fassungen gegen api.cachly.dev, Brain n8n-test): Die Frage
`in C:/work/n8n/src/invoice/pdf-render.ts:142 steht abends das falsche datum auf der rechnung, einen tag zu frueh`
blendet die Lektion `invoice:pdf-date-timezone-berlin` (ohne `file_paths`) in 0.11.12 ein (2 von 2 Laeufen),
in 0.11.13 und 0.11.14 NICHT (reproduzierbar). Dieselbe Frage ohne Pfad blendet in allen Fassungen ein.
Ursache: `ohnePfade` macht daraus `in C::142 steht abends ...`. (a) Laufwerk `C:` und Zeilennummer `:142` bleiben als
Rauschen stehen. (b) Die Woerter im Pfad (invoice, pdf, render) verschwinden, obwohl sie die Bedeutung tragen.
Die E2-Messung hatte nur Prompts mit dem EIGENEN Pfad der Lektion, wo der `file_paths`-Abgleich (ii) immer greift.
Der Alltagsfall "Pfad im Prompt, Lektion ohne passende `file_paths`" war nicht gemessen. Genau dort wirkt nur (i),
und (i) allein senkte schon in E2 den Treffer (B: -6,2 Punkte).

### Neue Bedingung und neue Vorlagen
- **Bedingung "ohne Feld" (neue HAUPTBEDINGUNG fuer E2b):** dieselben Pfad-Prompts, aber die Lektion hat KEINE
  `file_paths`, und der Pfad-Tag ist aus ihrem Text entfernt. Das ist der Live-Fall. Der Abgleich (ii) kann hier
  nichts nominieren; es zaehlen nur Fragevektor und Wortweg. Die Bedingung "Feld" aus E2 bleibt als Pruefung (Ziel 2).
- **Zwei zusaetzliche Vorlagen im Windows-Format** (je mit dem eigenen Pfad der Lektion und, als Kontrolle, mit fremdem Pfad;
  Pfadwahl, Zeile und Spalte Saat 11, ohne Ansehen von Ergebnissen; Pfad der Lektion ohne fuehrendes `./` oder `/`):
  - C: `In C:/work/n8n/<pfad>:<zeile>: <frage>` (Zeile 1 bis 400)
  - D: `<frage> (C:\work\n8n\<pfad mit Rueckstrichen>:<zeile>:<spalte>)` (Zeile 1 bis 400, Spalte 1 bis 80)
  Die alten Vorlagen A und B bleiben. Damit gibt es 4 Vorlagen = 396 Pfad-Prompts + 396 Kontroll-Prompts je Bedingung
  (A 204 und B 192 je Art).
- Ein Pfad im Sinn dieser Messung schliesst Laufwerk `X:` und `:zeile(:spalte)` ein. `pfadeAusFrage` liefert fuer den
  `file_paths`-Abgleich weiter nur den reinen Pfad (ohne Laufwerk, ohne Zeile), mit `/` als Trenner.

### Arme (alle behalten den `file_paths`-Abgleich (ii) mit G 1, Bp 1, Tp aus, Abstand 0,03 wie in (iii))
- **roh (0.11.12-Stand):** keine Pfad-Behandlung, kein (ii). Nur als Untergrenze.
- **(iii) heute (0.11.13-Stand):** die ausgelieferte `ohnePfade` (Pfade, Code-Spans, Links weg; Laufwerk und Zeile bleiben)
  plus (ii). Zur Messung wird der alte Code unveraendert als Kopie in `src/bench/` gehalten.
- **(iv) Woerter statt Loeschen:** Der Pfad (samt Laufwerk und Zeile) wird durch seine Woerter ersetzt. Zerlegen an
  `/ \ . _ -`; Endung der letzten Datei, reine Zahlen und Laufwerksbuchstabe fallen weg; ausserdem diese allgemeinen
  Ordnernamen (ohne Gross/Klein): src, lib, app, internal, pkg, cmd, components, utils, work, home, users, test, tests,
  dist, build, node_modules. Reihenfolge der Woerter bleibt, Doppel bleiben. Links und Code-Spans ohne Pfad werden wie in (iii) entfernt.
  Fragevektor UND Wortweg nutzen diesen Text.
- **(v) zwei Fragevektoren:** Vektor der Originalfrage UND Vektor der Frage ohne Pfad (wie (iii), aber mit der
  neuen Erkennung von Laufwerk/Zeile); je Lektion zaehlt die hoehere Naehe. Wortweg mit der Frage ohne Pfad.
- **(vi) (iv) plus (v):** Vektor der Woerter-Fassung und Vektor der Frage ohne Pfad; je Lektion zaehlt die hoehere Naehe.
  Wortweg mit der Woerter-Fassung.
Grundform sonst unveraendert: Bedeutung zuerst, Schwelle 0,55, Abstand 0,03, hoechstens 2 Plaetze, dann Wortliste
(Tor: mindestens 2 Belege), hoechstens 3 insgesamt. Keine Stellschrauben-Gitter: die Arme sind festgelegt.
Eine Frage ohne Pfad bleibt in allen Armen Text- und Vektor-gleich (kein zweiter Aufruf der Einbettung).

### Ziele (alle muessen auf Haelfte B gelten)
1. **Ohne Feld, Treffer auf Pfad-Fragen** (alle 4 Vorlagen UND die beiden alten Vorlagen A/B allein): mindestens auf dem
   Stand roh (0.11.12). Zielwert: hoeher als roh.
2. **Mit Feld, Treffer auf Pfad-Fragen** (alle 4 Vorlagen): hoechstens 2 Punkte unter (iii).
3. **Pruefsatz** (alle 3.003 Fragen, Haelfte B): keine Sprachgruppe verliert mehr als 1 Punkt gegen (iii).
4. **Fehleinblendung fremd** (kurze fremde Fragen, Haelfte B): steigt um hoechstens 3 Punkte gegen (iii).
5. **Kontrolle** (fremder Pfad): Treffer steigt um hoechstens 2 Punkte gegen (iii).
Ziele 3 bis 5 gelten in BEIDEN Bedingungen (Feld und ohne Feld); verfehlt eine, ist das Ziel verfehlt.

### Verfahren
- Wahl nur auf Haelfte A: unter den Armen, die auf A alle Ziele erfuellen, gewinnt der mit dem hoechsten Treffer auf
  Pfad-Fragen ohne Feld. Unterschied unter 0,5 Punkte gilt als Gleichstand; dann gewinnt der einfachere Arm
  (Reihenfolge iv, v, vi). Erfuellt kein Arm auf A alle Ziele, wird B nicht angesehen und nichts gebaut.
- Bestaetigung genau einmal auf Haelfte B. Berichtet werden B, A daneben.
- Abbruch wie oben (E2): Erfuellt der gewaehlte Arm auf B nicht alle Ziele, wird nichts ausgeliefert; der Befund steht
  dann unten in diesem Dokument.

### Grenzen (offen benannt)
- Nur 16 Lektionen mit Pfad im Korpus (48 Fragen auf B); eine Frage sind 2 Punkte je Vorlage-Paar. Die Windows-Pfade
  tragen dieselben Lektionspfade wie A/B, es sind keine 16 neuen Lektionen.
- Die Lektionsvektoren stammen aus dem unveraenderten Korpus (mit Tag im Text); "ohne Feld" aendert nur Wortweg und
  `file_paths`, nicht den Vektor der Lektion. Das ist naeher an der Produktion (Vektoren werden vom Server gebaut), aber
  eine Naeherung.
- Ohne Leser gemessen. Die Liste der allgemeinen Ordnernamen ist vorab festgelegt und wird nach der Messung nicht angepasst.

### Ergebnis E2b (01.12.2026): ABBRUCH auf Haelfte A, nichts ausgeliefert, Haelfte B nicht angesehen

Aufbau wie vorab festgelegt (Werkzeuge: `einblendung-pfad-satz2.ts`, `einblendung-pfad-messen2.ts`,
`einblendung-pfad-auswerten2.py`; Messkopien des Codes: `einblendung-pfad-alt.ts` = ausgeliefert, `einblendung-pfad-neu.ts` = Arme iv bis vi;
Vektoren bge-m3 auf node-1 wie in Produktion). Ein erster Lauf wurde verworfen: Die Vorlage D war durch einen Schreibfehler im
Skript kaputt (Rueckstriche verschluckt). Die Zahlen unten stammen aus dem Neulauf mit korrigierter Vorlage und neu eingebetteten Texten.
Haelfte A, Pfad-Prompts 204 (alle 4 Vorlagen), je Arm in %:

| Arm | Bedingung | Pfad | A/B-Vorlagen | C/D-Vorlagen | Kontrolle | Pruefsatz | Fehleinblendung fremd |
|---|---|---|---|---|---|---|---|
| roh (0.11.12) | ohne Feld | 74,0 | 75,5 | 72,5 | 56,4 | 55,7 | 95,3 |
| (iii) ausgeliefert | ohne Feld | 63,7 | 60,8 | 66,7 | 61,8 | 55,3 | 94,7 |
| (iv) Woerter | ohne Feld | 69,1 | 67,6 | 70,6 | 56,9 | 55,7 | 94,7 |
| (v) zwei Vektoren | ohne Feld | 68,6 | 69,6 | 67,6 | 59,8 | 55,5 | 94,7 |
| (vi) iv plus v | ohne Feld | 71,6 | 69,6 | 73,5 | 56,4 | 55,6 | 94,7 |
| roh | Feld | 74,0 | 75,5 | 72,5 | 56,4 | 55,7 | 95,3 |
| (iii) ausgeliefert | Feld | 99,5 | 100,0 | 99,0 | 53,9 | 55,3 | 94,7 |
| (iv) | Feld | 99,5 | 99,0 | 100,0 | 45,6 | 55,7 | 94,7 |
| (v) | Feld | 99,5 | 99,0 | 100,0 | 52,5 | 55,5 | 94,7 |
| (vi) | Feld | 99,5 | 99,0 | 100,0 | 46,6 | 55,6 | 94,7 |

Ziel 1 (ohne Feld mindestens auf dem Stand roh) verfehlen alle drei Arme auf A: 69,1 / 68,6 / 71,6 gegen 74,0 (alle Vorlagen)
und 67,6 / 69,6 / 69,6 gegen 75,5 (A/B-Vorlagen). Die Ziele 2 bis 5 erfuellen sie. Nach der Vorregel entfaellt damit die Wahl;
Haelfte B wurde nicht ausgewertet und nichts gebaut. Wichtigste Zahl: Der ausgelieferte Stand (iii) liegt ohne Feld
10,3 Punkte UNTER roh (63,7 gegen 74,0); die Arme holen 4,9 bis 7,9 Punkte davon zurueck, keiner alles.

Orientierung, NICHT vorregistriert, nur Haelfte A, ohne Feld (kein Beleg, nur Richtung fuer eine neue Vorregistrierung):
Die Luecke kommt vor allem aus dem WORTWEG, nicht aus dem Fragevektor. Vektor roh, Wortweg ohne Pfad: 67,6 (roh mit Wortweg roh: 74,0).
Vektor max(roh, ohne Pfad) mit Wortweg ROH (die Pfadwoerter zaehlen dort als Belege): 74,5 (Kontrolle 58,8, Pruefsatz 55,7, fremd 95,3);
Vektor (iii) mit Wortweg roh: 73,0. Die Pfadwoerter helfen im Wortweg als Treffer-Belege; das Loeschen nimmt sie ihm.
Ein naechster Versuch sollte den Wortweg mit dem Pfad (oder seinen Woertern) behalten und nur den Fragevektor und die Reste von
Laufwerk und Zeile behandeln. Das ist eine neue Bauform und braucht eine neue Vorregistrierung, bevor Haelfte B angesehen wird.

Offen: Der Live-Fall (Rechnungsfrage mit Pfad) ist damit NICHT behoben; 0.11.13 und 0.11.14 blenden ihn weiter nicht ein.
Grenzen wie oben: 16 Lektionen, Lektionsvektoren aus dem Korpus mit Tag im Text, ohne Leser.

### Nachtrag E2c (01.12.2026): (iii) wird auf (ii) zurueckgenommen

Entscheidung: Ausgeliefert wird ab 0.11.15 wieder Bauform (ii): Fragevektor und Wortweg bekommen den unveraenderten Prompt, nur der
`file_paths`-Abgleich (`pfadTreffer`) nominiert. `ohnePfade` wird im Einblende-Weg nicht mehr benutzt.

Begruendung aus den Zahlen:
- E2b, Haelfte A, ohne Feld (Lektion ohne passende `file_paths`, der Alltagsfall): (iii) 63,7 % gegen roh 74,0 %. (iii) schadet also
  genau im ungemessenen Alltagsfall, 10,3 Punkte. Live bestaetigt: Die Rechnungsfrage mit Pfad blendet in 0.11.13 und 0.11.14 nichts ein,
  in 0.11.12 schon.
- E2, Haelfte B, Bedingung Feld: (ii) allein erfuellte alle vier E2-Ziele (Pfad 99,0 %, +25,0; Pruefsatz 57,1 %; groesster
  Sprachgruppen-Verlust 0; fremd 92,0 %, unveraendert).
- Ohne Feld ist (ii) per Bau identisch mit roh (kein Text wird veraendert, der Abgleich findet nichts): 74,0 %.

Das ist KEINE neue Wahl auf Haelfte B. Es ist der Rueckgriff auf eine dort bereits gemessene Bauform, weil (iii) im ungemessenen
Alltagsfall schadet. Es wurde nichts neu auf Haelfte B ausgewertet.

Grenzen, offen: Die Kontrolle (fremde Lektion mit gleichem Dateinamen) faellt bei (ii) um 8,3 Punkte. Nur 16 Lektionen mit Pfad. Links
werden nicht mehr aus dem Text entfernt; ein Pfad nur als Link nominiert nichts. Die Orientierungsrichtung aus E2b (Wortweg mit Pfad,
Vektor ohne Reste) bleibt eine moegliche, noch nicht vorregistrierte Verbesserung.
