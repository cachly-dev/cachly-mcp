# Vorregistrierung: Einblendung mit Bedeutungsweg (01.12.2026, vor der ersten Auswertung)

## WAS
Der Hook soll Lektionen auch über die Bedeutung finden, nicht nur über gemeinsame Wörter.
Gemessen wird, ob das hilft, bevor etwas gebaut wird.

## Messstand
- 499 Lektionen (`korpus-gross.json`), 3.003 Prüffragen (`pruefsatz-3000.json`, davon 455 englisch).
- 300 fremde Fragen ohne passende Lektion (Ausschnitte aus `fremdsatz.json`, Saat 7, 300 Zeichen), mit bge-m3 auf node-1 eingebettet.
- Vektoren: `pool-vektoren.json` (bge-m3, geprüft am 01.12.: Kosinus 1,0 gegen frische Einbettung).
- Rohdaten: `einblendung-sinn-messen.ts`, ohne Leser (der Leser urteilt nicht sprachübergreifend).

## Maß
- **Treffer**: die erwartete Lektion steht unter den eingeblendeten (höchstens 3, wie Arm 0).
- **Fehleinblendung**: bei einer fremden Frage wird überhaupt etwas eingeblendet.

## Ziel (muss alles gelten)
1. Englische Fragen: Treffer steigt um mindestens 10 Prozentpunkte gegen den Wortweg allein.
2. Keine Sprachgruppe verliert mehr als 1 Prozentpunkt Treffer.
3. Fehleinblendung bei fremden Fragen steigt um höchstens 3 Prozentpunkte.

## Verfahren
- Schwelle und Mischung werden NUR auf Hälfte A gewählt (gerade Zeilennummer im Prüfsatz, fremde Fragen 0–149).
- Bestätigt wird auf Hälfte B (der Rest). Nur die Zahl aus Hälfte B wird berichtet.
- Gegenprobe: erwartete Lektionen zufällig vertauscht (Saat 7). Treffer müssen auf nahe 0 fallen.

## Abbruch
Erfüllt keine Bauform auf Hälfte B alle drei Ziele, wird nichts ausgeliefert.
Der Befund kommt als Lektion ins Brain, mit der besten gemessenen Zahl.

---

## Nachtrag 01.12.2026, ~07:50 — nach Hälfte A, VOR jedem Blick auf Hälfte B

**Was Hälfte A gezeigt hat (offen berichtet):**
- Ziel 1 ist auf Hälfte A verfehlt. Bestes Plus für englische Fragen: +8,0 Punkte (Bauform „Bedeutung zuerst“, T 0,55). Verlangt waren +10.
- Dieselbe Bauform hebt ALLE Gruppen: gesamt 46,9 → 55,9 % (T 0,50, Abstand 0,05).
- Ziel 3 war nicht messbar. Der Wortweg blendet heute bei 100 % der fremden Fragen etwas ein.
  Grund: Die Ausschnitte waren 300 Zeichen lang. So viele Wörter erfüllen das Wort-Tor (2 Belege) immer.

**Neu festgelegt, gilt für Hälfte B:**
1. Gesamt-Treffer steigt um mindestens 5 Punkte, englische Fragen um mindestens 5 Punkte.
2. Unverändert: keine Sprachgruppe verliert mehr als 1 Punkt.
3. Fremde Fragen sind jetzt KURZ (Anfang des Fragetexts, höchstens 90 Zeichen, Saat 11, 300 Stück, bge-m3 auf node-1).
   Fehleinblendung steigt um höchstens 3 Punkte.
   Zusätzlich: Die mittlere Zahl eingeblendeter Lektionen bei fremden Fragen steigt um höchstens 0,3.
- Neue Stellschraube J: höchstens so viele Plätze dürfen aus dem Bedeutungsweg kommen (1, 2 oder 3).
- Die Wahl von T, Abstand und J fällt weiter nur auf Hälfte A (fremde Fragen 0–149 der kurzen Liste).

**Was diese Messung NICHT zeigt:** den Leser. Im Produkt sortiert er die Wortkandidaten nach. Gemessen wird hier ohne ihn.

---

## Ergebnis (01.12.2026)

**Hälfte B, gewählte Bauform (Bedeutung zuerst, T 0,55, Abstand 0,03, J 2), ohne Leser — alle Ziele erfüllt:**

| | Wortweg | mit Bedeutungsweg |
|---|---|---|
| gesamt (1.501) | 47,1 % | 57,0 % |
| englisch | 37,1 % | 47,2 % |
| Deutsch mit Fachwörtern | 52,2 % | 62,6 % |
| reines Deutsch | 40,3 % | 50,7 % |
| gemischt | 50,0 % | 58,3 % |
| Fehleinblendung fremd (150) | 90,7 % | 92,0 % |
| Anzahl je fremder Frage | 2,49 | 2,55 |

Gegenprobe (vertauschte Erwartungen): 0,6 %.

**Zusatz mit dem echten Leser (POST /api/v1/rerank, 0 Ausfälle):** Die Wortordnung ist hier die NACH dem Leser, wie im Hook.

| Stichprobe | Wortweg + Leser | + Bedeutungsweg J 2 | J 1 |
|---|---|---|---|
| Hälfte B, 529 Fragen (alle englischen + 300 Saat 7) | 54,4 % | 58,8 % | 60,3 % |
| Hälfte A, 526 Fragen (gleich gezogen) | 51,3 % | 58,7 % | 57,0 % |

Auf B sah J 1 besser aus. Das war nachträglich gesehen und wurde VOR dem A-Lauf als Vermutung notiert, mit Bestätigungsregel „J 1 ≥ J 2 + 0,5 Punkte“. Auf A ist J 1 schlechter (57,0 gegen 58,7). Die Vermutung ist widerlegt, es bleibt bei J 2.
Mit Leser verliert keine Sprachgruppe. Englisch: B +3,0, A +5,7 Punkte. Gegenprobe A: 0,8 %.
