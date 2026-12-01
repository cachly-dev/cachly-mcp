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
