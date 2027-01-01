import { uebertrageAusgang } from '../selbstbewertung.js';
import { textListe } from '../text-liste.js';
import { BESTAND_SCAN_SCHRITT } from '../scan-schritt.js';
import { werteMitKopie, LEKTIONS_KOPIE } from '../plattenkopie.js';
import { merkeVorfassung } from '../vorfassungen.js';
import { erkenneProjektStack, istTrialSchluessel, stackVaccineBlock, trialClaimBlock } from '../stack-erkennung.js';
import { uebernahmeNotiz } from '../konto-bruecke.js';
import { grenzeErreicht, grenzeText, gratisInfoHinweis, istBegrenzterTarif, sicherungsHinweis, zaehleAktiveLektionen, type ZaehlRedis } from '../gratis-grenze.js';
import { resolveApiKey } from '../credentials.js';
import { altersMarke, leseKlartextSchichtenBatch, loescheKlartextSchicht } from '../lesbare-schicht.js';
import { waehleIWasWrongKandidaten } from '../i-was-wrong.js';
import { SCHUTZ_KOPF, waehleAnzeigeTreffer } from '../anzeige-filter.js';
import { gitLesen, istCommitHash, pruefeOrdner } from '../git-ohne-shell.js';
import { gitSperre } from '../index-ordner.js';
import { createRequire } from 'node:module';
import { istMehrmandant } from '../remote-zugang.js';
import { trageInBestandEin } from '../bestand-datei.js';
import type { EinblendLektion } from '../einblendung-kern.js';
import { ANDERER_BEREICH, geltungsort } from '../einblendung.js';
import { andererBereich } from '../geltungs-marke.js';
import type { Redis } from 'ioredis';
import { calculateConfidence, confidenceBadge, STRUCTURED_TEMPLATES,
         CONFIDENCE_WARN_VALUE } from '../confidence.js';
import { kurzfassenHinweis } from '../antwort-hinweis.js';
import { inSaetze } from '../saetze.js';
import { pruefeMeldung, wendeAn, type Pruefmeldung } from '../pruefung-melden.js';
import { updateArt, mitNachtrag, mitAutor, nachtragBlock } from '../bestaetigung.js';
import { bringtNichtsNeues, findeGleiche, findeUnterNebennamen, fuehreZusammen } from '../zusammenfuehren.js';
import { bleibtBeimUpdate } from '../update-felder.js';
import { fremdesProjekt, nenntFremdes, summe, trenne, zaehlung, type ProjektLektion } from '../projekt-bereich.js';
import {
  anderswoZeile, diesesProjekt, leseStand, schreibeStand, serverBereich, stempelAus, stempelFuer, stempelImBestand, suchBereich, waehleStand,
} from '../server-bereich.js';
import { bilanzZeile, zaehleFerngehaltene } from '../sitzungs-epoche.js';
import type { KritischeLektion } from '../kritische-regeln.js';
import { ergebniswechselText, nachtragText, bestaetigungText, zusammengefuehrtText } from '../fremder-schreiber-text.js';
import { ckgSlug, extractProblemConcept, ckgUpsertNode, ckgUpdateEdge,
         ckgUpsertPersonNode, ckgUpsertFileNode, ckgRecordCollaboration,
         ckgUpsertServiceNode } from '../ckg.js';
import { safeJsonParse, scanKeys , leseOderNull, darfHeraus, teamweitLesbar,
} from '../utils.js';
import { hermesYamlSchnipsel } from '../hermes.js';
import { sitzungsKennung, startmarkenSchluessel, gehoertDieserSitzung } from '../sitzungs-kennung.js';
import { ersparteMinuten, istStarterLektion, zaehltAlsErsparnis } from '../wertbeitrag.js';
import { lessonPreviewLines, trimTo, type PreviewLesson } from '../lesson-preview.js';
import { aktiveRegelnZeilen, istKritischeRegel, markiereRegelBlock } from '../aktive-regeln.js';
import { filtereRecallRauschen, rauschFuss } from '../recall-rauschen.js';
import { briefingKopf, keinTrefferKopf, knappKopf, quittungsZeile, recallKopf, type KopfLektion } from '../quittung.js';
import { normalisiereZeit, zaehleZeitangaben } from '../zeit-normalisieren.js';
import { findeNachfolger, setzeNachfolger, stufeVeraltetesAb, type Nachfolge } from '../nachfolge.js';
import { abstentionSatz, alterssatzFuerBelegte, beurteileTreffer, istBelegt } from '../abstention.js';
import { meldeEinmal, meldeUndVermerke, fehlerText, OHNE_VEKTOREN, OHNE_DIENST, OHNE_FRAGEVEKTOR, SINNPFAD_ABBRUCH, OHNE_SCHREIBVEKTOR, SPEICHER_DRUCK, SINN_BUDGET } from '../aussetzer.js';
import { speicherKnapp } from '../speicher-wache.js';
import { versuchStart, neueKennung, wendeZuteilungAn, schliesseVersuchAb,
         type VersuchProtokollTeil } from '../versuch.js';

/**
 * Preview for one smart_recall hit.
 *
 * WHY THIS EXISTS: the previous version sliced `r.content` — the RAW JSON of the
 * stored record — at 300/400 characters. So the budget was spent on syntax:
 *
 *   > {"topic":"node4:einrichtung-contabo-und-fallen","outcome":"success","sev…
 *
 * Roughly the first 80 characters carry no information at all, the reader gets
 * field names instead of facts, and `commands` / `what_failed` never appear
 * because they sit far past the cut. smart_recall is the call this project
 * mandates BEFORE EVERY TASK — it is the worst possible place for that.
 *
 * A lesson is now rendered as a lesson: trimmed prose, its warning when the
 * lesson is critical, and its commands/paths. Anything that is not a lesson
 * (context entries, indexes) keeps a raw preview — but trimmed at a word
 * boundary and with an honest cut marker.
 *
 * `maxChars` is the prose budget of a lesson; `rohZeichen` the budget of a
 * raw entry (defaults to `maxChars`). They are separate because only the
 * lesson budget is measured — see RECALL_VOLLTEXT_ZEICHEN.
 */
export function recallVorschau(key: string, content: string, maxChars: number, rohZeichen = maxChars): string[] {
  if (key.includes('lesson:best:')) {
    const l = safeJsonParse<PreviewLesson & { what_worked?: string }>(content, {} as PreviewLesson);
    if (l && typeof l === 'object' && (l.what_worked || l.what_failed || l.commands?.length)) {
      return lessonPreviewLines(l, { maxChars, indent: '  ' });
    }
  }
  const roh = trimTo(content, rohZeichen);
  return roh ? [roh] : [];
}

/**
 * Wie viel von `what_worked` ein smart_recall-Treffer zeigt.
 *
 * Bis zum 21.10.2026 waren es 400 Zeichen (Mehrthemen-Anfrage: 300). LoCoMo
 * Lauf 5 (1.540 Fragen, bench/locomo/BEFUND-lauf-5.md) hat gemessen, was das
 * kostet: 10.051 von 12.160 gezeigten Treffern (83 %) waren gekuerzt. Derselbe
 * Abruf mit vollem Text beantwortete 84,1 statt 75,4 % der Fragen — fuer 23 %
 * mehr Kontext. Die vorab festgelegte Regel (volltext mindestens 5 Punkte vor
 * produkt) hat gegriffen.
 *
 * Echte Brains sind laenger als LoCoMo. Im eingefrorenen Hausbestand (498
 * Lektionen) liegt der Median bei 929 Zeichen; 78 % sind laenger als 400. Bei
 * 2.000 Zeichen kommen dort 89 % ganz an, im fremden Satz (16.266 Lektionen
 * aus 60 Projekten) 99,9 %. Der Deckel bleibt, damit acht Treffer nicht mehr
 * als 16.000 Zeichen tragen; was laenger ist, endet mit sichtbarem "…", und
 * recall_best_solution liefert den Rest.
 *
 * Nur Lektionen. Kontext- und Index-Eintraege behalten RECALL_ROH_ZEICHEN —
 * fuer sie gibt es keine Messung. Der Kompakt-Modus bleibt ebenfalls kurz
 * (Begruendung an `kompakt` im smart_recall-Zweig).
 */
export const RECALL_VOLLTEXT_ZEICHEN = 2000;
/** Vorschau fuer alles, was keine Lektion ist, und fuer den Kompakt-Modus. */
export const RECALL_ROH_ZEICHEN = 400;

/**
 * Messmodus: `CACHLY_RECALL_NUR_LESEN=1` laesst smart_recall nichts schreiben,
 * was die naechste Reihenfolge veraendert — weder `recall_count` /
 * `last_recalled_at` (fliesst ueber rerankByQuality als Bewaehrung ein) noch
 * Spuren (spurLegen). Gemessen 26.10.2026: zweimal dieselbe OmniMemEval-Suche
 * auf demselben LoCoMo-Bestand, Gespraech 0 nur 1 von 152 Kontexten gleich.
 * Statistik-Zaehler bleiben. Standard aus: im Produkt lernt Lesen weiter.
 */
export function recallNurLesen(): boolean {
  return process.env.CACHLY_RECALL_NUR_LESEN === '1';
}
import type { CKGEdge, PersonNode, ServiceNode } from '../ckg.js';
import { aendereEintrag, mitNeuemStand, tauscheOderNeu, zaehleAbruf } from '../lektion-tauschen.js';
import { gemerkterTarif, holeKantenVorrat, SPEICHER_SCAN_SCHRITT, type KantenRedis } from '../kanten-vorrat.js';
import { getRole, eigeneRolle, ROLE_BADGE, getScopes, lessonVisibleToScope,
         reviewModeEnabled, storeLessonProposal, fragenderAusweis, sichtbarFuer, NIEMAND } from './team.js';
// Stufe 2 (PR 2): Mitglieder schreiben Wissen nur ueber die API (rolle.ts).
import { leseRaumLektion, ladeRaumLektionen, raumTreffer, raeumeVon, type RaumLektion } from '../raeume.js';
import { holeRolle, istMitglied, rolleFuer, lerneUeberApi, meldeAbrufe, darfDirektSchreiben } from '../rolle.js';
import { kontoBereichVon, kontoSchluessel, alterSchluessel } from '../konto-bereich.js';
import { istRegelSchluessel, regelBlockZeilen, zerlegeKontextSchluessel, type RegelKontext } from '../stehende-regeln.js';
import { keywordSearch, keywordSearchMitBestand, treffeUeberDateipfad, meldeBestandsAenderung, tokenize,
         splitMultiQuery, levenshtein, indexVocab as _indexVocab, bestandHolen } from '../search.js';
import { startetNochLeer, leeresBrainAntwort, startLageMitCommits, sofortAntwortNeuesBrain,
         neuesBrainBriefing } from '../leeres-brain.js';
import { rerankByQuality, qualityMultiplier, extractLessonQuality } from '../rerank.js';
import { computeEmbedding, hasEmbedProvider, EMBED_PROVIDER } from '../embeddings.js';
import { leserAktiv, leserPunkte, mischeMitLeser } from '../leser.js';
import { repariereFelder } from '../feldreparatur.js';
import {
  VEKTOR_PRAEFIX, NAME_VEKTOR_PRAEFIX, ZWEIT_VEKTOR_PRAEFIX, packe, textFuerVektor, textFuerNamensVektor,
  Vektorbestand, VEKTOR_NACHTRAG, NAME_VEKTOR_NACHTRAG, ZWEIT_VEKTOR_NACHTRAG, kosinus,
} from '../bedeutung.js';
import { schreibeEingaenge, suchfragenAus, Eingangsbestand } from '../eingaenge.js';
import { ordneNachHausordnung, rangWerte } from '../ausgabe-ordnung.js';
import { Seltenheitsbestand, bildeTopf, seltenTopfGroesse } from '../seltenheitsbestand.js';
import { spurLegen } from '../spuren.js';
import { schlageErsetzungVor } from '../ersetzung-vorschlag.js';
// Gueltigkeit nach Version (Abhakliste 4.5): Logik und Begruendung in der Datei selbst.
import { loeseGiltFuerAuf, stufeSucheNachProjektversion, versionsNotizen, versionsBanner } from '../gueltigkeit-version.js';
import { aenderungsHinweis, aenderungsHinweise, type LektionMitPfaden } from '../datei-geaendert.js';

// Themen, deren Volltext-Vektor beim Schreiben scheiterte — Nachtrag beim
// naechsten Schreiben (Karte hcg8neyut0kd Teil c).
const VEK_NACHTRAG = VEKTOR_NACHTRAG;

import { etikettenFuer, lieferJournalSchluessel, JOURNAL_DECKEL, type Lieferung, type LektionsStand } from '../etiketten.js';
import { klassifiziereFehlschlag, suchProtokollSchluessel, trichterSchluessel, SUCH_DECKEL, type TrichterSuche } from '../recall-trichter.js';
import { leiteEntscheidungAb, entscheidungsZeile } from '../entscheidung-ableiten.js';
import {
  bewerteTopf, spreizeImTopf, reichereAn, inhaltsWoerter, GEWICHTE,
  knapperSiegSatz,
  spitzenAbstand,
} from '../rangfolge.js';
import { fehlendeLernfelder, hatFrage, kappeAnfrage, ungueltigerAusgang } from '../pflichtfelder.js';
import {
  pruefeWirkung, wirkungsEingabeAus, werteAus, lehrwert, leiteAb, belegeJeThema,
  type Wirkungseintrag, type LetzterRecall,
} from '../wirkungsspur.js';
import { merkeSuchlauf } from "../suchstatistik.js";
import { schreibeTopfNotiz, topfProtokollAktiv } from "../topf-protokoll.js";
import {
  SINN_TOPF as STELLSCHRAUBE_SINN_TOPF,
  EINGANG_SCHWELLE as STELLSCHRAUBE_EINGANG_SCHWELLE,
  EINGANG_SORTIER_GEWICHT as STELLSCHRAUBE_EINGANG_SORTIER_GEWICHT,
  ZWEIT_MODELL, ZWEIT_GEWICHT, ZWEIT_MINDESTDECKUNG, NAHDUPLIKAT_SCHWELLE,
  LESER_TIEFE, SINN_LOKAL_HINWEIS_SCHWELLE, SINN_LOKAL_HINWEIS_ANZAHL,
} from '../rangfolge-stellschrauben.js';
import { clientName, ermittleQuelle, quelleZeile, type LektionsQuelle } from '../herkunft.js';
import { fragtNachPost, istPostfachThema, postfachZeile } from '../postfach-thema.js';
import { absenderAusClient } from './postfach.js';
import { doppelHinweis, KEINE_NACHBARN, leseDoppelKandidaten, mitFrist, nahHinweis, pruefeNachbarn, type NachbarErgebnis } from '../doppel-kandidat.js';
import { merkeRecall, sitzungsKosten, vergissSitzungsKosten, kostenZeilen } from '../sitzungs-kosten.js';

/**
 * Die Bestaende im Arbeitsspeicher — einer je Verbindung, nicht je Prozess.
 *
 * Sie halten rund 2 MB je 500 Lektionen. Die bei jeder Frage neu zu holen
 * waere langsamer als der Wortabgleich, den wir gerade ergaenzen — der Gewinn
 * waere weg, bevor er anfaengt.
 *
 * Bis zum 28.10.2026 gab es jeden Bestand nur EINMAL im Prozess. Ein Bestand
 * gilt 60 s als frisch; wer in dieser Zeit eine ANDERE Instanz fragte, suchte
 * mit den Vektoren, Texten und Themen der ersten. Deren Themen fehlen in der
 * zweiten Instanz — Bedeutungsteil und Vorauswahl fielen still aus. Getroffen
 * hat das jeden Prozess mit mehr als einer Instanz, am staerksten den
 * AML-Dienst (bench/aml: eine Datenbank je Nutzer, OmniMemEval fragt je Frage
 * Sprecher A und B nacheinander) — dort die Restschwankung F8 der Messlaeufe.
 *
 * Schluessel ist die Verbindung: index.ts haelt je Instanz genau eine, der
 * AML-Dienst je Datenbank genau eine. WeakMap, damit eine geschlossene
 * Verbindung ihre Bestaende mitnimmt.
 *
 * Seit 23.12.2026 ist der Schluessel der ANKER der Verbindung (index-anker.ts).
 * Lokal ist das die Verbindung selbst. Im Remote-MCP teilen sich Verbindungen
 * mit denselben Zugangsdaten einen Bestand, und er ueberlebt ihren Neuaufbau.
 */
interface Bestaende {
  vektor: Vektorbestand;
  /** Dieselbe Mechanik, andere Sicht: die Vektoren der Themennamen. */
  namen: Vektorbestand;
  /** Das Zweitmodell (ZWEIT_MODELL) — sortiert mit, sobald die Deckung reicht. */
  zweit: Vektorbestand;
  /** Die Fehlertext-Eingaenge, je Lektion ihr bester. Sortiert mit, nominiert nicht. */
  eingang: Eingangsbestand;
  /** Die Wortstatistik des Bestands — stehend, nicht je Frage neu. */
  seltenheit: Seltenheitsbestand;
}
const bestaendeJeVerbindung = new WeakMap<object, Bestaende>();

export function bestaendeFuer(redis: Redis): Bestaende {
  const anker = ankerVon(redis);
  let b = bestaendeJeVerbindung.get(anker);
  if (!b) {
    b = {
      vektor: new Vektorbestand(),
      namen: new Vektorbestand(60_000, NAME_VEKTOR_PRAEFIX),
      zweit: new Vektorbestand(60_000, ZWEIT_VEKTOR_PRAEFIX),
      eingang: new Eingangsbestand(),
      seltenheit: new Seltenheitsbestand(),
    };
    bestaendeJeVerbindung.set(anker, b);
  }
  return b;
}

/**
 * Die Suchmuster des Wortbestands von smart_recall. Eine Quelle fuer Suche
 * und Vorwaermen: der Bestand wird unter diesen Mustern gemerkt, ein
 * abweichendes Muster baute einen zweiten.
 */
export function recallSuchMuster(redis: Redis): string[] {
  return [kontoSchluessel(redis, 'cachly:ctx:*'), 'cachly:lesson:best:*', 'cachly:idx:*'];
}

/**
 * Baut nach session_start im Hintergrund vor, was das erste smart_recall
 * braucht: Wortbestand und die fuenf Bedeutungsbestaende.
 *
 * Gemessen am 11.12.2026 (Haupt-Brain, 3.344 Eintraege): das erste
 * smart_recall wartete 5 bis 8 s auf genau diese Bestaende, davon rund 3 s
 * reine Rechenzeit fuer die Wortzerlegung. Zwischen session_start und der
 * ersten Frage liest die KI das Briefing — diese Zeit nutzt das Vorwaermen.
 *
 * Kommt die Frage, waehrend noch gebaut wird, wartet sie auf denselben Bau
 * (bestandBauenGeteilt, aktualisiere teilt das Laden). Fehler bleiben hier:
 * das erste smart_recall versucht es dann selbst.
 */
export async function waermeRecallVor(redis: Redis): Promise<void> {
  // Knapper Heap: nichts vorbauen (speicher-wache.ts). Die Frage baut dann selbst.
  if (speicherKnapp()) return;
  if (hasEmbedProvider()) {
    const b = bestaendeFuer(redis);
    void Promise.allSettled([
      b.vektor.aktualisiere(redis),
      b.namen.aktualisiere(redis),
      b.eingang.aktualisiere(redis),
      b.seltenheit.aktualisiere(redis),
      b.zweit.aktualisiere(redis),
    ]);
  }
  await bestandHolen(redis, recallSuchMuster(redis)).catch(() => null);
  zeitpunkt('vorwaermen: Wortbestand steht');
}

/** Die Lektionen dieses Projekts aus dem Wortbestand, fuer den Anker (sitzungs-epoche.ts). Leer, wenn es keinen gibt. */
export async function ankerLektionen(redis: Redis): Promise<KritischeLektion[]> {
  const bestand = await bestandHolen(redis, recallSuchMuster(redis)).catch(() => null);
  const lektionen = (bestand?.docs ?? []).filter((d) => d.key.startsWith('cachly:lesson:best:'))
    .map((d) => safeJsonParse<KritischeLektion | null>(d.content, null)).filter((l): l is KritischeLektion => l !== null);
  return bestand ? trenne(lektionen, serverBereich({ lektionen: stempelImBestand(bestand) })).hier : [];
}

/**
 * Wie viele Lektionen die Bedeutungs-Tuer in den Topf nominiert.
 *
 * Stand bis zum 21.08.2026 auf 25, ohne dass die Zahl je gemessen worden
 * waere. Sie war der Grund fuer die "Decke", die am 20.08. fuer eine
 * Naturkonstante gehalten wurde ("kein Sortierer kommt ueber 84/90 Prozent").
 * Gemessen am eingefrorenen Korpus (src/bench/topfgroesse.ts):
 *
 *   POOL   Platz 1     @3    Top 10   Topf    ms/Frage
 *     25     39,0     51,0    71,0    90,0      57
 *     50     38,0     52,0    71,0    95,0      50
 *     75     38,0     53,0    71,0    97,0      52
 *    100     38,0     52,0    70,0    99,0      54
 *    150     37,0     53,0    70,0    99,0      57
 *
 * 75 ist der Punkt, an dem die Findequote@3 ihr Maximum hat (53 statt 51) und
 * die Decke von 90 auf 97 Prozent steigt. Der Preis ist EIN Punkt auf Platz 1.
 * Fuer den Nutzer zaehlt @3: er sieht drei Lektionen, nicht eine.
 *
 * Warum die Decke wichtiger ist als die Kopfzahl: was nicht im Topf ist, kann
 * keine spaetere Stufe zurueckholen. Jede kuenftige Verbesserung der
 * Sortierung hat damit 59 Punkte Spielraum (97 minus 38) statt 51.
 *
 * Die Rechenzeit bleibt im Rauschen: die Vorauswahl rechnet ohnehin ueber ALLE
 * Lektionen: nur die Sortierung bekommt mehr Kandidaten, und die kostet je
 * Kandidat vier Zahlen.
 */
// Wert in ../rangfolge-stellschrauben.js — dieselbe Zahl benutzt der
// Messstand. Die Begruendung steht hier, der Wert dort.
const SINN_TOPF = STELLSCHRAUBE_SINN_TOPF;

/**
 * Ab welcher Naehe eine Fehlertext-Tuer als Signal zaehlt.
 *
 * ── Die Geschichte, weil sie die Zahl erklaert ──────────────────────────────
 *
 * Am 21.08.2026 wurden die Tueren ausgebaut: sie kosteten zwei Punkte auf
 * Platz 1 und vier auf die Topfdeckung. Ein paar Stunden spaeter fiel bei der
 * Resonanz-Messung der wahre Grund auf, und er lag nicht an der Idee.
 *
 * `spreizeImTopf` gibt einem fehlenden Wert (-2) eine NULL — den schlechtesten
 * Wert im Bereich [0,1]. Wer das Merkmal hat, kann also nur gewinnen; wer es
 * nicht hat, nur verlieren. Bei den Tueren betraf das 108 von 507 Lektionen
 * ohne Fehlertext: sie wurden systematisch nach unten gedrueckt, unabhaengig
 * davon, ob die Tueren der anderen ueberhaupt passten.
 *
 * Mit Schwelle zaehlt eine Tuer nur, wenn sie WIRKLICH nahe ist. Darunter
 * meldet sie -2 und ist damit "kein Wert" statt "schlechter Wert" — und der
 * Vergleich laeuft nur noch zwischen Lektionen, bei denen das Merkmal etwas
 * aussagt.
 *
 * ── Warum 0,5 und nicht der beste Wert ──────────────────────────────────────
 *
 * Gemessen ueber alle 100 Fragen (src/bench/schwelle-abtasten.ts):
 *
 *   Schwelle   0,35   0,40   0,45   0,50   0,55   0,60   0,70
 *   Platz 1    39,0   38,0   40,0   40,0   41,0   39,0   38,0
 *   @3         53,0   54,0   53,0   55,0   55,0   55,0   53,0
 *   (ohne Merkmal: 38,0 / 53,0)
 *
 * 0,55 waere der hoechste Punkt. Genommen wird 0,50, weil der Gewinn dort
 * MITTIG in einem breiten Band liegt (0,45 bis 0,60 gewinnen alle). Ein Wert
 * am Rand des Bandes ist eine Eigenschaft des Pruefsatzes — genau daran ist am
 * 19.08. die alte Rangfolge-Formel gescheitert.
 *
 * Kreuzweise geprueft (auf einer Haelfte gesucht, auf der anderen gemessen):
 * Platz 1 41,0 gegen 38,0 Prozent. Der Gewinn haelt, wenn er nie dieselben
 * Fragen sieht, an denen er gefunden wurde.
 *
 * Die Tueren nominieren weiter NICHT — dort haben sie die richtige Antwort
 * fuenfmal ganz aus dem Topf gedraengt und einmal hineingeholt.
 */
const EINGANG_SCHWELLE = STELLSCHRAUBE_EINGANG_SCHWELLE;

/**
 * Wie stark die Tuer mitsortiert.
 *
 * NICHT EINGANG_GEWICHT (0,5) aus eingaenge.js: der Wert wurde fuer die alte
 * Bauform OHNE Schwelle bemessen. Mit Schwelle ist er zu hoch — gemessen ueber
 * alle 100 Fragen (src/bench/schwelle-abtasten.ts, Schwelle 0,5):
 *
 *   Gewicht    0,10   0,15   0,20   0,30   0,40   0,50
 *   Platz 1    39,0   41,0   40,0   40,0   41,0   41,0
 *   @3         55,0   55,0   55,0   55,0   54,0   52,0
 *
 * Bei 0,5 bricht die Findequote@3 auf 52 ein — das Merkmal draengt dann
 * Treffer von Platz 2 und 3 weg, um einen auf Platz 1 zu heben. Fuer den
 * Nutzer zaehlt @3: er sieht drei Lektionen.
 *
 * 0,2 liegt mittig im Band, in dem BEIDE Kennzahlen ihr Maximum halten.
 */
const EINGANG_SORTIER_GEWICHT = STELLSCHRAUBE_EINGANG_SORTIER_GEWICHT;

/*
 * ── Ein ZWEITES Tuer-Merkmal wurde gemessen und NICHT eingebaut ─────────────
 *
 * Damit es niemand in vier Wochen neu baut. Der Kandidat: der MITTELWERT ueber
 * alle Tueren einer Lektion, als sechstes Merkmal NEBEN dem Maximum oben
 * (Eingangsbestand.mittelNaehe, samt Begruendung, warum die beiden
 * entgegengesetzt ziehen). Abgetastet in src/bench/mittel-gewicht-abtasten.ts.
 *
 * Er haengt vollstaendig davon ab, WELCHE Tueren im Speicher liegen:
 *
 *   Bestand                              Tueren   Abdeckung   @3 ohne -> mit
 *   echter Speicher (Fehlertexte)          965      78,4 %     55,0 -> 51,0
 *   volle Impfung (Fragewolken)           2462     100,0 %     58,0 -> 63,0
 *   dasselbe, unabhaengiger Fragensatz    2462     100,0 %     63,0 -> 67,0
 *
 * Auf dem heutigen Speicher SCHADET er also, auf dem geimpften nuetzt er. Die
 * naheliegende Erklaerung — Lektionen ohne Tuer bekommen ueber spreizeImTopf
 * eine Null, also den schlechtesten Platz — wurde geprueft und ist NICHT der
 * Grund: mit mittiger statt schlechtester Einstufung faellt @3 genauso
 * (55,0 -> 52,0, dabei 14 Fragen besser und 30 schlechter).
 *
 * Ehrlich bleibt eine Unschaerfe: die beiden Bestaende unterscheiden sich in
 * ZWEI Dingen zugleich — Abdeckung (78 gegen 100 Prozent) UND Art der Tuer
 * (Fehlertext gegen handgeschriebene Fragewolke). Welches davon den Ausschlag
 * gibt, ist mit diesen Daten nicht zu trennen.
 *
 * Bedingung fuer einen zweiten Anlauf: die Fragewolken liegen im echten
 * Speicher. Dann neu abtasten — nicht die 0,3 von damals uebernehmen.
 */
import { upgradeNudge } from '../upgrade-nudge.js';
import { claimErinnerung } from '../claim-erinnerung.js';
import { recallTiefe, verlangteTiefe, TIEFE_VOLL, TIEFE_VOLL_MEHRTHEMIG } from '../recall-tiefe.js';
import { nutzungInWorten, nutzungsSchluessel, verdichte } from '../werkzeug-nutzung.js';
import { inWorten as lieferungInWorten, lieferBild, lieferSchluessel, trefferSchluessel } from '../geliefert.js';
import { COAUTHOR_PREF_KEY, autorHinweisEinmal, coautorAus, echterGitLeser, ermittleAutor, mitCoautor, nurMensch } from '../autor.js';
import { TOOLS } from '../tools.js';
import { vorspannHinweis } from '../vorspann.js';
import { autorAbzeichen, fremdanteil } from '../autor-abzeichen.js';
import { cachlyUrl } from '../cachly-url.js';
import { belegFuer } from '../schreibbeleg.js';
import { rueckfallHinweis, dazuHinweis } from '../rueckfall.js';
import { schwaerzeFelder } from '../geheimnis-filter.js';
import type { PersonendatenArt } from '../personendaten-filter.js';
import { holePersonendatenArten, merkePersonendatenStufe, personendatenHinweis, schwaerzePersonendatenLektion } from '../personendaten-stufe.js';
import { VERDACHT_TAG, mitVerdachtTag, verdachtsWarnung } from '../tuersteher.js';
import { pruefeFelder } from '../schreibweg.js';
import { schutzAn, mitUngeprueft, vormerken, UNGEPRUEFT_TAG } from '../erweiterter-schutz.js';
import { NOTIZ_ZURUECKGEHALTEN, notizVerdacht, verdaechtigeNotizen, schwaerzePersonendatenTief, hinweise, istMarkiert, markiert, zaehlHinweise, zurueckgehaltenZeile, zurueckgehaltenZeileAusRohwerten } from '../schreibtor.js';
import { fuerEigenenSpeicher } from '../schreibweg.js';
import { istArchiviert, istErsetzt, istUeberholt, istWiderlegt } from '../einblendung-zulassung.js';
import { mitRegelnVorn, ohneWiderlegte, regelnZurFrage } from '../recall-vorrang.js';
import { istBlossesThema } from '../blosses-thema.js';
import { zeitpunkt } from '../zeitmessung.js';
import { merkeGezeigt, mitEntscheidungsHinweis } from '../entscheidungs-hinweis.js';
import { kuerzeAnWortgrenze } from '../kuerzen.js';
import { wartetAufFrischenBestand } from '../bestand-frische.js';
import { ankerVon, gibAndereFrei } from '../index-anker.js';
import { suchbestandFuer } from '../kalte-wortsuche.js';
import { bisFrist, sinnBudget, sinnBudgetZeile, sinnFrist } from '../sinn-budget.js';
import { leseZurueckgezogen, ruecknahmeHinweis, ruecknahmeWarnung } from '../zurueckgezogen.js';
import { titelWiderspruchWarnung } from '../titel-widerspruch.js';
import { fristZeilen, fristHinweis, normalisiereFrist, leseVorlauf, FRIST_VORLAUF_TAGE, FRIST_VORLAUF_MIN, FRIST_VORLAUF_MAX, type FristLektion } from '../fristen.js';
import { widerlegtZeile } from '../widerlegt.js';
import { holeRegeln, regelBlock, regelHinweisEinmal, passendeRegeln, regelStandImSpeicher, markiereVertraut } from '../firmenregeln.js';
import { wissenMitVorrat, wissensAbschnitt, WISSEN_MIN_WOERTER } from '../wissenssuche.js';

// ── Changelog (shown once per version in session_start) ──────────────────────
// Resolve the package version at runtime from package.json so the session briefing
// `version` field always matches the published npm version. A hardcoded constant
// silently drifted (0.10.119 vs published 0.10.122), making new-feature adoption
// impossible to track. Paths cover both prod (dist/handlers/brain.js → ../../../) and
// dev (src/handlers/brain.ts → ../../../). Falls back to a literal if resolution fails.
const CURRENT_VERSION: string = (() => {
  try {
    const req = createRequire(import.meta.url);
    for (const rel of ['../../../package.json', '../../package.json']) {
      try {
        const pkg = req(rel) as { name?: string; version?: string };
        if (pkg.name === '@cachly-dev/mcp-server' && pkg.version) return pkg.version;
      } catch { /* try next candidate */ }
    }
  } catch { /* fall through to literal */ }
  return '0.10.100';
})();

// Resolve the total MCP tools count at runtime from generated capabilities.
// This count is shown in session_start's What's-New briefing for the current version.
// Falls back silently per CONTRACT: better to skip the count than show a wrong number.
const getTotalMcpTools = (): number | null => {
  try {
    const req = createRequire(import.meta.url);
    const caps = req('../../../CACHLY_CAPABILITIES.json') as { mcp?: { total_tools?: number } };
    return caps.mcp?.total_tools ?? null;
  } catch { /* fail silently */ }
  return null;
};

const WHATS_NEW: Record<string, string[]> = {
  '0.10.119': [
    `🔍 **Explainable briefings — provenance in every warning**`,
    `  📎 \`/briefing\` warnings now carry \`outcome\`, \`author\`, \`learned_at\` and \`matched_on\` (the context tokens that triggered the warning) — editors can show WHY a fix hint fired, not just what it claims.`,
    `  🧰 VS Code 0.12.0 uses this: severity + confidence in the toast, full lesson card with provenance, "Not helpful" per-file suppression, reviewable CLS auto-learns.`,
    `  🧹 CI docs now describe exactly what ships: scan mode uses the REST \`/scan\` endpoint, the GitLab template covers learn/scan/confirm.`,
  ],
  '0.10.115': [
    `🔧 **\`brain_get_pref\` + \`brain_set_pref\` — persistent Brain preferences**`,
    `  📖 \`brain_get_pref\` reads back any stored preference (omit key to list all).`,
    `  ✏️ \`brain_set_pref\` saves a preference to Redis — survives restarts, scoped per Brain instance.`,
    `  💡 Known key: \`auto_changelog\` — set to "false" to silence the new-lessons digest at session_start.`,
    `  📊 140 MCP tools`,
  ],
  '0.10.114': [
    `📋 **\`brain_changelog\` — weekly knowledge digest in one call**`,
    `  📅 Generates a grouped Markdown changelog of lessons learned in the last N days.`,
    `  👥 Grouped by topic category, annotated with author, recall count, and confidence — paste directly into standup or Slack.`,
    `  ⚙️ Params: \`days\` (default 7), \`max_lessons\` (default 30), \`include_failures\` (default true).`,
    `  📊 138 MCP tools`,
  ],
  '0.10.113': [
    `📈 **Week-over-week savings trend in \`cache_stats\`**`,
    `  📅 \`cache_stats\` now shows **7-day hits** + **WoW trend %** (e.g. \`+23.0% vs prev week\`) so ROI momentum is visible, not just the cumulative total.`,
    `  ⬇️ Goes red (📉) on drops, green (📈) on growth — first week always shows +100% (new).`,
    `  🔧 Backed by new \`CountHitsInWindow\` repo method + \`hits_last_7d\`, \`hits_prev_7d\`, \`week_over_week_pct\` fields in \`SavingsEstimate\`.`,
    `  📊 137 MCP tools`,
  ],
  '0.10.112': [
    `⚙️ **Configurable cost_per_call_usd — accurate ROI for any LLM**`,
    `  💡 New \`set_cost_per_call\` tool: set your real per-call cost (claude-opus-4.8 → $0.02, gpt-5.5 → $0.015, claude-sonnet-4.6 → $0.009, claude-haiku-4.5 → $0.001) so savings estimates in \`cache_stats\` reflect your actual bill.`,
    `  🔧 New API: \`PUT /api/v1/instances/:id/cost-per-call\` — persisted per instance, used by \`cache_stats\`, org savings, and SSE analytics stream.`,
    `  📊 137 MCP tools`,
  ],
  '0.10.111': [
    `🏢 **Org-wide ROI + GitLab CI — the CFO number, aggregated**`,
    `  💰 \`cache_org_stats\` now shows **org-wide Tokenmaxxing ROI**: total savings summed across every instance in your org, monthly projection, top-5 instances by savings. One number for the whole team.`,
    `  🔌 Backed by new API endpoint \`GET /api/v1/orgs/:id/savings\` (org members only)`,
    `  🦊 GitLab CI integration: \`brain-from-ci-gitlab.yml\` — two \`.post\` jobs (on_success/on_failure), same helper script, pipeline never fails because of Brain push`,
    `  🛠️ GitHub Action template fixed: \`secrets.*\` in job-level \`if\` is invalid — guard removed (helper script skips cleanly on missing secrets)`,
    `  📊 136 MCP tools`,
  ],
  '0.10.110': [
    `🏢 **Zero friction: ROI-Projektor, Org-Shared-Cache, CI ready-to-paste**`,
    `  📈 \`cache_stats\` — zero-hit projection calculator: shows expected monthly savings for 5/10/20-dev teams before a single cache hit lands. ROI visible from day 1.`,
    `  🏢 New \`cache_org_stats\` — shared org-level cache stats across multiple instances. Convention-based (\`org:{id}:sem\`), zero API changes needed.`,
    `  🔗 \`cache_set\`/\`cache_get\` now accept optional \`org_id\` — write to personal + org namespace, fall back to org on miss. Fully backwards-compatible.`,
    `  📋 Copy-paste CI integration: \`brain-from-ci-action.yml\` → Brain self-calibrates confidence on every GitHub Actions run. No config beyond two repo secrets.`,
    `  📊 136 MCP tools`,
  ],
  '0.10.109': [
    `💰 **Tokenmaxxing ROI + Closed-loop CI learning**`,
    `  📊 \`cache_stats\` now shows a **Tokenmaxxing ROI** section — total tokens saved, monthly cost projection, and top 3 most-cached prompts. Finally a number you can show the CFO.`,
    `  🔄 New \`brain_from_ci\` — bulk-ingest CI history into the Brain (red→green = learned fix, green→red = CKG causal edge). The brain_from_git equivalent for CI. Bootstrap the Brain from your CI logs in one call.`,
    `  📊 134 MCP tools`,
  ],
  '0.10.108': [
    `🧠 **Focused briefing + trustworthy autopilot**`,
    `  🎯 New \`session_start_summary\` — top-N focused briefing by topic. Scores lessons by relevance × confidence + recall_count + severity + recency. Use it for a quick pre-brief without loading the full Brain.`,
    `  🤝 Autopilot template now explains the data flow upfront ("your own Brain, EU-hosted, no third parties") — no more friction with cautious AI assistants during onboarding`,
    `  📊 132 MCP tools`,
  ],
  '0.10.107': [
    `🎯 **Recall@3 gap closed — the moat proof got sharper (the head-to-head that matters)**`,
    `  🔍 External-corpus Recall@3 **82.1% → 98.2%** · Precision@1 **80.4%** · MRR **89.0%** — now ahead of flat-file memory on every metric`,
    `  🧬 Root-cause fix: documents are no longer indexed with cross-lingual synonyms (the symmetric-expansion bug inflated any doc containing a common word ~28×, burying topic-specific lessons). Queries still expand — a 日本語 query still finds English lessons.`,
    `  ⚖️ Reranker now compresses BM25 with score^0.3 before applying lesson quality, so a proven success can overtake a text-similar failed attempt even when the distractor scores 5–6× higher in raw BM25`,
    `  🛡️ CI bench gate widened to both home + external corpora with committed floors (\`npm run bench:gate\`) — recall quality can never silently regress again`,
    `  📊 121 MCP tools`,
  ],
  '0.10.98': [
    `🌐 **Model-Neutrality as Feature (W9) — "Bring your own model, keep your brain."**`,
    `  🔌 New \`brain_portability()\` — shows your Brain ID, all compatible MCP clients, and ready-to-paste config snippets for each; proves the same Brain works in Claude, Cursor, Copilot, Windsurf, Cline, Zed and more`,
    `  🧠 Your lessons, crystals, and predictions are model-agnostic — no vendor lock-in at the memory layer`,
    `  📖 New docs: cachly.dev/docs/model-neutral — "Same Brain, Any Model" guide with live config examples`,
    `  📊 121 MCP tools (new: \`brain_portability\`)`,
  ],
  '0.10.97': [
    `💠 **Team Crystallize (W8) — the team-wide, causal counter to per-user "Dreaming"**`,
    `  🧬 New \`team_crystallize()\` — surfaces fixes that 2+ teammates *independently converged on*, the one thing a single-user memory structurally can't build`,
    `  🧩 Cross-person clustering: groups structurally similar problems across people & namespaces (e.g. "pool exhaustion" solved the same way in payments, auth & db)`,
    `  👥 Each pattern names who converged — instant "ask @alice and @bob, they both hit this"`,
    `  💎 Shows up in \`crystal_view\` alongside your per-brain crystal`,
    `  📊 120 MCP tools (new: \`team_crystallize\`)`,
  ],
  '0.10.96': [
    `🔐 **Roles & Team-Scopes now ENFORCED (W6) — the enterprise governance layer**`,
    `  🛡️ \`team_confirm\` is now reviewer-gated, \`team_learn\` blocks viewers (recall-only) — roles stop being cosmetic the moment an admin is assigned`,
    `  📜 New \`team_audit\` tool — immutable, admin-only trail of every role change & lesson confirmation, for compliance & security reviews`,
    `  🔓 Zero impact on open teams: governance activates only once you bootstrap an admin; before that everything works exactly as before`,
    `  📊 119 MCP tools (new: \`team_audit\`)`,
  ],
  '0.10.95': [
    `🧠 **Domain Brain Marketplace (W10) — bootstrap your Brain with curated community knowledge**`,
    `  🛒 \`brain_marketplace()\` — browse installable packs of high-trust lessons by domain: ☸️ Kubernetes, 🔐 Auth, 🗄️ Database, ⚛️ React, 💳 Payments & more`,
    `  📦 \`brain_install(slug="k8s")\` — merges a domain's verified lessons into your Brain; live in \`smart_recall\` instantly, even offline`,
    `  🛡️ Idempotent + non-destructive: installed lessons are tagged \`source:"marketplace:<slug>"\` and NEVER override your own`,
    `  🔌 New gRPC \`Subscribe\` RPC — agents get new lessons streamed live the moment they're learned (completes the M2M loop with \`Learn\`)`,
    `  📊 118 MCP tools (new: \`brain_marketplace\`, \`brain_install\`)`,
  ],
  '0.10.94': [
    `🤝 **Person↔Person Collaboration Graph (W5) — "Frag X und Y, die haben das zusammen gelöst"**`,
    `  🕸️ New \`brain_collab_pairs()\` tool: shows every contributor pair who've touched the same files or recalled each other's lessons — ideal for onboarding and bus-factor analysis`,
    `  📡 \`smart_recall\` now wires CKG \`collaborates\` edges live when cross-author reuse fires — collaboration graph grows with every team recall`,
    `  ⚠️ Bus-factor section: flags solo contributors whose knowledge no teammate has yet recalled`,
    `  📊 116 MCP tools (new: \`brain_collab_pairs\`)`,
  ],
  '0.10.93': [
    `🗺️ **\`brain_plan\` — your Brain goes from "what did we learn?" to "what should I do?"**`,
    `  🧭 Give it a task you're about to start ("upgrade Postgres 14→16") and it returns an ordered, grounded action plan: ranked failure modes to avoid, proven fix steps (dependency-aware, with commands), and a pre-flight checklist — all from your own lessons`,
    `  🔬 Generative layer on the CKG: where \`brain_predict\` answers "what might fail?", \`brain_plan\` answers "what, in what order?"`,
    `  📊 115 MCP tools (new: \`brain_plan\`)`,
  ],
  '0.10.92': [
    `👋 **Welcome-back digest — re-entry after a week away now leads with what changed**`,
    `  🌱 \`session_start\` detects a gap ≥ 7 days and surfaces how many lessons your Brain gained while you were gone (git, CI & teammates kept it learning), with the freshest topics`,
    `  🧠 Zero extra latency — the digest is computed from data session_start already loads`,
    `  🔌 New gRPC \`Learn\` RPC (M2M write path) — agents & CI can now teach the Brain directly, byte-compatible with the MCP lesson format`,
    `  📊 115 MCP tools`,
  ],
  '0.10.91': [
    `🕐 **Lesson-anchored time attribution — every recall shows when it was learned and how much it saves**`,
    `  💡 "Brain saved you" banner now includes: when the lesson was learned (e.g. "12 May"), estimated original debug cost by severity (critical=2h, major=1h, minor=20min), and team attribution when a teammate's lesson fires`,
    `  📅 Origin date formatted as "12 May" (same year) or "12 May 2024" (different year) — no clutter`,
    `  👥 Cross-author recalls now show "@author" on the same banner line — the "team knowledge reuse" value is front-and-center`,
    `  📊 115 MCP tools`,
  ],
  '0.10.90': [
    `📊 **External benchmark corpus v2 — the proof is now statistically solid**`,
    `  🧪 Expanded from 8 queries → 61 lessons / 56 queries across 10 real-world engineering domains (k8s, DB, auth, CI, frontend, API, payments, observability, network, Node.js, security, infra)`,
    `  ⚔️  10 adversarial distractors added — failure lessons that share the exact same vocabulary as the query, forcing the quality reranker to earn its lift`,
    `  📈 Results on the larger corpus: cachly +2.9% Precision@1 vs flat-file, +12.5% vs raw BM25 baseline — on a harder dataset, not an easy one`,
    `  📊 115 MCP tools`,
  ],
  '0.10.89': [
    `⚡ **One-command onboarding — \`autopilot\` is now the single canonical setup**`,
    `  🚀 Every surface (README, docs, emails, dashboard, blog) now leads with \`npx -y @cachly-dev/mcp-server@latest autopilot\` — one command signs you in, configures every editor, and bootstraps from git`,
    `  🧹 Retired the split-brain instructions (legacy \`@cachly-dev/init\` wrapper + the old "three steps") so there's exactly one thing to copy-paste`,
    `  🔧 Fixed a build-breaking duplicate \`export\` on buildClaudeMdBlock that failed CI on v0.10.88`,
    `  🔢 Version hygiene — package.json, server.json, lockfile and MCP_VERSION resynced (server.json/lockfile were stuck at 0.10.85)`,
    `  📊 115 MCP tools`,
  ],
  '0.10.88': [
    `✅ **Honest setup + tested config writer (v0.10.88)**`,
    `  🔒 setup/autopilot now report the truth: if no editor config could be written it exits non-zero with the exact failures instead of falsely claiming "Brain is ready"`,
    `  📊 New setup_config_write_failed telemetry — permission/path failures that block activation are now visible in reporting`,
    `  🧪 24 new unit tests for the config writer (buildServerEnv, buildMcpConfig, mergeMcpConfig, buildClaudeMdBlock) — the merge logic that must never clobber your other MCP servers is now regression-guarded`,
    `  📊 115 MCP tools`,
  ],
  '0.10.87': [
    `🌐 **Multi-editor auth persistence + full activation telemetry (v0.10.87)**`,
    `  ✅ JWT + instance_id now persisted to Cursor (\`~/.cursor/mcp.json\`) and Windsurf configs on auth — no more infinite re-auth for non-Claude-Code users`,
    `  📡 \`device_flow_failed(reason="timeout")\` now fires when sign-in window expires — blind spot in the funnel is gone`,
    `  📡 \`auto_provision_failed\` now fires on network errors too (was only HTTP non-2xx)`,
    `  📡 \`brain_from_git_failed\` fires with error reason when auto-bootstrap throws — no more empty brain with no explanation`,
    `  ✨ Git bootstrap shows lesson count in session_start: "Brain bootstrapped — 23 lessons loaded" — the WOW moment`,
    `  🔧 API: McpEvent stores brain quality metrics (fixes/features/refactors/total) — git learning quality now measurable`,
    `  📊 115 MCP tools`,
  ],
  '0.10.86': [
    `🛡️ **Zero-friction activation — your Brain self-heals into existence**`,
    `  🔧 Auto-provision now runs on *any* tool call, not just at sign-in — if instance creation ever fails once, the next call recovers it automatically`,
    `  🤝 Parallel tool calls on startup are coalesced into one resolve (no more duplicate-instance races)`,
    `  💬 Clearer "instance still starting" message — leads with "just retry", no manual config needed`,
    `  📈 New activation-funnel telemetry: install → sign-in → provision, so silent churn is visible`,
    `  📊 115 MCP tools`,
  ],
  '0.10.85': [
    `🚀 **One-command onboarding — \`npx -y @cachly-dev/mcp-server@latest autopilot\`**`,
    `  ⚡ Single command does it all: auth → instance → every editor config → CLAUDE.md → Brain bootstrap → health`,
    `  🌱 Seeds the 16-lesson starter corpus when git history is empty — your first smart_recall hits instantly`,
    `  🤖 Fully automatic (zero prompts); \`setup\` remains for interactive, pick-your-editors onboarding`,
  ],
  '0.10.84': [
    `🤖 **M2M & agent-ecosystem reach — cachly for every caller, human or machine**`,
    `  🔑 OAuth2 \`client_credentials\` grant — set CACHLY_CLIENT_ID + CACHLY_CLIENT_SECRET for fully headless auth (CI, agents, AI-to-AI)`,
    `  🗂️ \`npx ... tool-specs --format=openai|anthropic|langchain\` — export all 121 tools in any framework's dialect`,
    `  🌐 \`npx ... openapi\` — OpenAPI 3.1 doc (1 POST path per tool) for Assistants / codegen / Postman`,
    `  🧪 14 new tests: client_credentials helpers, all four spec dialects, OpenAPI required-body inference`,
  ],
  '0.10.83': [
    `🧠 **Brain Viz — 3D graph export**`,
    `  🌐 \`brain_graph(instance_id)\` — exports the Causal Knowledge Graph as a render-ready {nodes, links} payload`,
    `  🎨 Schema \`cachly.brain_graph/v1\`: node kinds (concept/person/file/service) with color groups + size, edges with confidence`,
    `  🖥️ Consumed verbatim by the 3D frontend (react-force-graph-3d / three.js) — the visual brain map`,
    `  🔎 Filters: \`domain\`, \`min_confidence\`, \`max_nodes\` (with truncation flag), \`format="summary"\``,
    `  🧪 10 tests: kind detection, dangling-edge pruning, confidence/domain filters, schema contract`,
    `  📊 115 MCP tools`,
  ],
  '0.10.82': [
    `📡 **Telemetry API contracts — dashboard ingest pipeline prepared**`,
    `  🗂️ \`src/telemetry-types.ts\` — canonical event types + resolved event format (TelemetryEventRaw / TelemetryEventResolved)`,
    `  🔐 \`user_fingerprint\` — non-reversible JWT sub hash, PII-free user clustering for dashboard`,
    `  📊 \`metrics\` block on key events: smart_recall (hit/topic), brain_from_git (fixes/features/total), brain_seed_starter (seeded_count)`,
    `  🚦 Internal API contract documented: GET /internal/telemetry/stream → TelemetryEventResolved[]`,
  ],
  '0.10.81': [
    `⏱️ **Onboarding-Bench — time-to-first-recall, now measured**`,
    `  📐 \`npm run bench:onboarding\` — cold (empty) vs seeded (starter) first-query hit rate via the real search engine`,
    `  📊 Result: first-query hit@1 **0% → 87.5%**, hit@3 **0% → 100%**, MRR **0% → 93.8%**`,
    `  🛡️ CI-defended in \`onboarding-bench.test.ts\` (cold must answer 0%, seeded thresholds enforced)`,
    `  📋 \`PLAN-DASHBOARD.md\` — full build spec for the external Team-Knowledge-Reuse dashboard (separate repo)`,
  ],
  '0.10.80': [
    `🌱 **Starter corpus — first recall in seconds, not sessions**`,
    `  📚 \`brain_seed_starter(instance_id)\` — seed 16 curated universal lessons (Docker cache, JWT skew, K8s OOM, N+1, cache stampede…)`,
    `  🚀 Auto-seeds on first session when git history is empty/shallow — your first \`smart_recall\` returns a real hit`,
    `  🛡️ Tagged \`source:"starter"\`, idempotent, never overrides your own lessons`,
    `  ⏱️ Directly attacks time-to-first-recall (<2 min goal); stamps \`born_at\` on seed`,
    `  🧪 18 new tests: seeding, idempotency, topic_filter, force, user-lesson protection`,
    `  📊 113 MCP tools`,
  ],
  '0.10.79': [
    `🌐 **Brain Marketplace — full shareable Brain lifecycle**`,
    `  📋 \`brain_share_list(instance_id)\` — see all your public shares with lesson counts + share IDs`,
    `  🗑️ \`brain_unshare(share_id)\` — revoke a share; link goes dead immediately`,
    `  🔍 \`brain_discover(query, topic)\` — search public Brains in the cachly marketplace`,
    `  📤 \`publish\` CLI — fancy card + share URL; \`--public\` for discoverable; \`--title\` custom name`,
    `  🧪 stress tests: team_expertise_map with 50 contributors, chain import/unshare, discover fallback`,
    `  📊 112 MCP tools`,
  ],
  '0.10.78': [
    `🌐 **Phase 3: Shareable / Public Brains**`,
    `  📤 \`brain_share(instance_id="...")\` — export a Brain snapshot as a shareable link (public or unlisted)`,
    `  📥 \`brain_import(instance_id="...", share_id="...")\` — import any public Brain into yours (1-line)`,
    `  🔍 Optional topic_filter, min_confidence, topic_prefix — precise control over what gets shared/imported`,
    `  🔒 dry_run mode on both tools — preview before committing`,
    `  🧪 Regression suite added: share handler, buildServerEnv, stdout cleanness`,
    `  📊 109 MCP tools`,
  ],
  '0.10.77': [
    `🩹 **Frictionless onboarding + first-class self-hosting/BYOK**`,
    `  🚀 Editor-launched server now serves all tools even before sign-in — zero-credential device flow finally triggers on first tool call`,
    `  🔒 No more stdout pollution: stdio JSON-RPC stream stays clean when no JWT is set`,
    `  🏠 \`setup --api-url\` / \`init --api-url\` point at a self-hosted backend; URL baked into config only when non-default`,
    `  🧬 \`health\` now shows your BYOK embedding provider + accepts cky_ long-lived keys (was a false "invalid token" failure)`,
  ],
  '0.10.76': [
    `📊 **Agent-trace benchmark + editor matrix + setup timer**`,
    `  📂 New \`agent-traces-corpus.json\` — 22 lessons, 15 queries, realistic AI-agent debug patterns`,
    `  🏆 Benchmark result: **P@1 +66.7%, MRR +9.5% vs flat-file** (adversarial failure-distractors per category)`,
    `  📋 README: first-class editor support matrix (Claude Code, Cursor, Windsurf, VSCode, Cline, Continue.dev, Zed)`,
    `  ⏱️  setup now shows elapsed time + "Brain is ready" banner at the end`,
  ],
  '0.10.75': [
    `🩹 **Setup hardened — works from the VSCode plugin & any non-TTY terminal**`,
    `  🔌 \`setup\` no longer hangs on a non-interactive stdin (VSCode tasks, CI) — auto-detects + runs in automatic mode`,
    `  🔐 Device-flow now uses the API proxy first (the old direct-Keycloak call returned 403) — sign-in actually completes`,
    `  🌐 When auto sign-in is unavailable, the browser opens with a step-by-step API-key guide instead of a silent paste prompt`,
    `  📊 Funnel fix: \`device_flow_completed\` / \`device_flow_failed(reason)\` now emitted from setup too`,
  ],
  '0.10.73': [
    `🔐 **Team visibility scopes + one-command init + external bench**`,
    `  🆕 \`team_grant_scope\` / \`team_scopes\` — scope lessons to a sub-team (group="security"); only members + admins recall them`,
    `  🏷️ \`learn_from_attempts(group="...")\` — orthogonal to private; smart_recall enforces it per requester`,
    `  ⚡ \`init\` is now zero-arg + idempotent (reuses saved creds, only writes what changed, <60s)`,
    `  📦 \`npm run bench:external\` — prove recall-lift on a third-party-labeled corpus (portable JSON format)`,
    `  📊 107 MCP tools`,
  ],
  '0.10.72': [
    `👑 **Role model — admin · reviewer · contributor · viewer (Phase 3)**`,
    `  🆕 \`team_assign_role\` — establish governance; first call bootstraps, admins manage the rest`,
    `  🆕 \`team_whoami\` — see your own role and capabilities`,
    `  🆕 \`team_roster\` — full team role table (👑🛡️✏️👁️)`,
    `  🛡️ \`team_confirm\` is now role-aware — admin/reviewer auto-get senior weight; contributor gets peer; no self-promotion`,
    `  👑 Setup CLI now prompts for governance bootstrap (idempotent). 105 MCP tools`,
  ],
  '0.10.71': [
    `🛡️ **Self-healing auth** — no more silent "0 recalls because the token quietly died"`,
    `  ♻️ Near-expiry tokens auto-refresh into a long-lived key while still valid (zero interaction)`,
    `  🔁 A rejected (401) call self-heals once and retries before surfacing an error`,
    `  📣 If the credential is truly dead, session_start + get_api_status say so plainly + how to fix`,
  ],
  '0.10.70': [
    `🛰️ **Service/System nodes in the graph (Phase 3)** — the brain now models running systems`,
    `  🆕 \`brain_service_map(service="prometheus")\` — who owns it + every failure/fix known`,
    `  🏷️ Tag lessons with \`service="..."\` (\`service_kind="system"\` for infra) — person→operates, file→runs_in edges`,
    `  🚨 Incident triage: a restarting pod → instant "who knows this and what's broken before"`,
    `  📊 102 MCP tools`,
  ],
  '0.10.69': [
    `📁 **Personalized context-aware recall (Phase 3)** — pass \`context_files\` to \`smart_recall\``,
    `  🎯 Lessons learned on your current files bubble up — even when the query doesn't name the file`,
    `  🏷️ \`📁 context match\` badge on every file-boosted result so you know WHY it ranked up`,
    `  ✅ Works alongside keyword, semantic, CKG, and governance signals — a 6th ranking dimension`,
  ],
  '0.10.68': [
    `🤝 **Collaboration graph (Phase 3)** — person↔person edges from shared files`,
    `  👥 \`brain_who_knows\` now shows who the top expert frequently works with`,
    `  🚌 Bus-factor insight: "ask X and Y together — they solved this on shared files"`,
    `  🛡️ Stability: every network call in the agent hot path is now timeout-bounded`,
  ],
  '0.10.64': [
    `📈 **The three decisive metrics, now measurable**`,
    `  ⏱️ \`brain_metrics()\` — time-to-first-recall, recall-lift, team-knowledge-reuse in one view`,
    `  👥 Cross-author reuse tracked: recall a teammate's lesson → counted + surfaced inline`,
    `  🛡️ Stability: scans now capped + timed out (a huge keyspace can't hang the agent)`,
  ],
  '0.10.61': [
    `🎯 **Phase 3C: 100 MCP tools milestone — zero-setup knowledge graph**`,
    `  🔄 \`brain_from_git\` now auto-builds Person+File nodes from git history (zero setup!)`,
    `  🔍 \`skill_gaps()\` — find domains with unresolved failures, missing attribution`,
    `  📊 \`brain_coverage()\` — scored 0-100 health report: lessons · attribution · file coverage`,
  ],
  '0.10.60': [
    `🆕 **Phase 3B: File map + team overview + visibility**`,
    `  📁 \`brain_file_map(file_paths=[...])\` — experts + lessons per file before you touch it`,
    `  🗺️ \`team_expertise_map()\` — full team skills matrix in one table`,
    `  🔒 \`visibility: "private"\` on \`learn_from_attempts\` — private notes never leak to smart_recall`,
    `  📊 98 MCP tools`,
  ],
  '0.10.59': [
    `🆕 **Phase 3A: Org-wide knowledge graph**`,
    `  👥 \`brain_who_knows(topic="...")\` — find your team's experts on any topic instantly`,
    `  🕸️ Person + File nodes auto-built from \`learn_from_attempts(author="...", file_paths=[...])\``,
    `  👤 Author attribution now shown inline in \`smart_recall\` results`,
    `  📊 96 MCP tools · 386 tests green`,
  ],
  '0.10.58': [
    `🧹 Zero lint warnings — all unused imports cleaned across every handler`,
    `✅ Build: 0 errors, 0 warnings · 379 tests green`,
  ],
  '0.10.57': [
    `🆕 **What's new in v${CURRENT_VERSION}:**`,
    `  🔧 **Critical fix** — corrected the npm bin/main entry path (\`dist/src/index.js\`); 0.10.50–0.10.52 shipped a broken entry point`,
    `  🔧 Version hygiene — synced package.json, server.json, lockfile, MCP_VERSION; \`latest\` now points forward again`,
    `  ✅ Accurate tool count (95) across README, server.json, CLI banners`,
    `  ✅ Includes all Phase 2/3 work: quality reranking, Cachly-Bench, hybrid + CKG recall, team_confirm governance`,
  ],
  '0.10.52': [
    `  ✅ \`smart_recall\` — CKG traversal as Layer 3: finds lessons that FIXED causal-graph-similar problems (🕸️ causal graph badge)`,
    `  ✅ Bench corpus expanded: governance adversarial pair proves review-boost end-to-end (+22% P@1 headline)`,
    `  🔧 Import cleanup: unused symbols removed from brain.ts (no functional change)`,
    `  💡 \`smart_recall\` now shows keyword / semantic / CKG / hybrid match type for every result`,
  ],
  '0.10.51': [
    `  ✅ \`team_confirm\` — human review raises lesson recall ranking (🛡️ senior / ✔️ peer)`,
    `  ✅ Governance-aware recall — confirmed lessons outrank unreviewed auto-learned entries`,
  ],
  '0.10.50': [
    `  ✅ \`smart_recall\` — unified keyword + semantic hybrid list (one ranked result, not two sections)`,
    `  ✅ \`smart_recall\` — "Brain saved you here" banner surfaces time saved inline per proven lesson`,
    `  ✅ Quality reranking — proven successes outrank symptom-dense failures (+11% Precision@1)`,
    `  ✅ Cachly-Bench — IR benchmark with CI regression guard (see BENCH.md for the proof)`,
    `  🔧 Contradiction resolution now persisted to Redis (90-day TTL)`,
    `  💡 Run \`smart_recall\` to see your Brain's recall quality in action`,
  ],
  '0.10.49': [
    `  ✅ \`brain_from_git\` — auto-seed your Brain from git history in seconds`,
    `  ✅ \`brain_predict_failures\` — predict CI/build failures before they happen`,
    `  ✅ VS Code extension — Brain status bar, ambient learning, CodeLens hints`,
    `  ✅ Team Brain — share lessons across your whole engineering team`,
    `  🔧 Stability — auto-expiring memory keys, longer provisioning wait, robust recall`,
  ],
};

// Shared types used in brain handlers
export interface Instance {
  id: string; name: string; tier: string; status: string; region: string;
  host?: string; port?: number; password?: string; tls_enabled?: boolean;
  vector_token?: string; memory_mb: number; encryption_at_rest: boolean;
  created_at: string;
  // org_id links the instance to an Organization; present when the instance is
  // owned by an org. Used by brain_predict(scope="org") to resolve the org graph.
  org_id?: string;
  /** Projekte, an die dieses Brain gebunden ist (nur in der Antwort an den Besitzer). */
  bound_projects?: Array<{ project_id?: string; project_name?: string }>;
}

interface SemanticSearchResponse {
  found: boolean;
  id?: string;
  similarity?: number;
  prompt?: string;
}

type GetConnection = (instanceId: string) => Promise<Redis>;
type ApiFetch = <T>(path: string, options?: RequestInit) => Promise<T>;

export const BRAIN_TOOL_NAMES = new Set([
  'learn_from_attempts', 'recall_best_solution', 'smart_recall', 'recall_feedback',
  'lesson_verified',
  'session_start', 'session_start_summary', 'session_end', 'session_ping', 'session_handoff', 'auto_learn_session',
  'brain_who_knows', 'brain_file_map', 'team_expertise_map',
  'skill_gaps', 'brain_coverage', 'brain_metrics', 'brain_service_map',
  'brain_collab_pairs', 'brain_portability', 'brain_changelog',
  'brain_set_pref', 'brain_get_pref',
]);

// ── Free-tier Teaser-Gate ──────────────────────────────────────────────────
// When a Free-tier Brain crosses its recall limit, smart_recall still delivers
// the top hit — the magic moment is sacred — but withholds the long tail
// behind an upgrade teaser ("🔒 N further relevant lessons withheld"). This is a
// DEPTH gate (hide the tail), never an access wall: the #1 result is always
// returned. Usage/limit come from the same authoritative numbers as the Brain
// Health bar (GET /instances/:id/memory), cached briefly to avoid per-call latency.
//
// Diese Zusage stand von 2026-07 bis 2026-08-18 NUR hier im Kommentar, waehrend
// der Zweig `visibleCount = gateActive ? 0 : 8` null Treffer zurueckgab. Seither
// ist sie eine Funktion mit Gegenprobe: ../recall-tiefe.ts (GROW-043).
const UPGRADE_URL = cachlyUrl('/billing', 'upgrade');

interface RecallGate {
  reached: boolean; // true only when the tier has a finite limit AND it's been hit
  limit: number; // -1 = unlimited
  used: number;
  goodwillMessage?: string; // set the month a free user is gifted +250 recalls
  /**
   * One plain sentence from the API for the human behind this instance —
   * e.g. "your dev trial runs until 18 Aug". Shown ONCE per process in
   * session_start.
   *
   * Why this exists: until now the only text that reliably reached a user was
   * an ERROR. The 402 goodwill message got through because we were denying
   * them something. A working account could not be told anything at all, and
   * most accounts have no email address on file.
   */
  notice?: string;
}

const _recallGateCache = new Map<string, { gate: RecallGate; expiresAt: number }>();

/**
 * Instances whose notice has already been shown in this process.
 *
 * Once per PROCESS, not once per call: the MCP server lives for the length of
 * the editor session, so this is exactly "once per session". Without it the
 * notice would repeat on every session_start — and with Ambient Recall that is
 * every prompt. That is the nagging the upgrade nudge was built to avoid, and
 * a line that appears every time stops being read within a day.
 */
const _noticeGezeigt = new Set<string>();
/** Test-Brains, die in diesem Prozess schon an claim erinnert wurden. */
const _claimGezeigt = new Set<string>();

/**
 * Liefert den API-Hinweis (`notice`) unveraendert und hoechstens EINMAL je
 * Instanz und Prozess (geteilt zwischen session_start und smart_recall),
 * inklusive kurzer Weitergabe-Bitte an den Assistenten, damit das Modell den
 * Hinweis nicht still verschluckt.
 */
export function noticeZeilenEinmal(instanceId: string, notice?: string): string[] {
  if (!notice || _noticeGezeigt.has(instanceId)) return [];
  _noticeGezeigt.add(instanceId);
  return [notice, '_(Pass the notice above on to the user once.)_', ''];
}

/** Nur fuer Tests: setzt die Einmal-Sperre des notice-Kanals zurueck. */
export function _noticeGezeigtZuruecksetzen(): void {
  _noticeGezeigt.clear();
}

// ── Recall quota: ONE unit per recall CALL ───────────────────────────────────
// The gate above reads a monthly counter that this function writes. It counts
// calls, not lessons.
//
// It used to be derived from the sum of every lesson's recall_count, and a
// single smart_recall bumps up to five of those — so a free user burned their
// 500 in about a hundred real calls and the number kept climbing past the cap.
// The API's REST recall endpoint counts itself; this is the MCP side of the
// same counter, and without it the cap would simply never be reached here.
const RECALL_QUOTA_TTL_SECONDS = 70 * 24 * 60 * 60;

function recallQuotaKey(now: Date = new Date()): string {
  // UTC month, matching the API's t.UTC().Format("2006-01"). Month-scoping in
  // the key is what makes the quota reset with no cron and no baseline.
  return `cachly:quota:recalls:${now.toISOString().slice(0, 7)}`;
}

const RAUM_ZWISCHENSPEICHER_MS = 20_000;
const raumZwischenspeicher = new WeakMap<object, { am: number; lektionen: RaumLektion[] }>();

/** Die Raum-Lektionen dieser Verbindung, 20 s im Speicher (sonst ein Befehl je Raum und Abruf). */
async function raumLektionen(redis: Redis): Promise<RaumLektion[]> {
  if (!raeumeVon(redis)) return [];
  const da = raumZwischenspeicher.get(redis);
  if (da && Date.now() - da.am < RAUM_ZWISCHENSPEICHER_MS) return da.lektionen;
  const lektionen = await ladeRaumLektionen(redis).catch(() => [] as RaumLektion[]);
  raumZwischenspeicher.set(redis, { am: Date.now(), lektionen });
  return lektionen;
}

async function raumTrefferZeilen(redis: Redis, frage: string): Promise<string[]> {
  const alle = raumTreffer(await raumLektionen(redis), frage, 3);
  // Markierte Lektionen (tuersteher:verdacht) erreichen kein Modell (Beschluss 01.12.2026).
  const treffer = alle.filter((t) => !istMarkiert(t.lektion as { tags?: unknown }));
  const zurueck = zurueckgehaltenZeile(alle.filter((t) => istMarkiert(t.lektion as { tags?: unknown })).map((t) => t.lektion as Record<string, unknown>));
  if (treffer.length === 0) return zurueck ? ['', `> ⚠ ${zurueck}`] : [];
  return [
    '',
    '🔐 **From your rooms** (private and group lessons):',
    ...(zurueck ? [`> ⚠ ${zurueck}`] : []),
    ...treffer.map((t) => {
      const text = String(t.lektion.what_worked ?? t.lektion.what_failed ?? '');
      const wo = t.art === 'p' ? 'private' : 'group' + (t.gruppe ? ' ' + t.gruppe : '');
      return '- `' + t.thema + '` (' + wo + ') — ' + text.slice(0, 400) + (text.length > 400 ? ' …' : '');
    }),
  ];
}

/**
 * Eine Abfrage JETZT starten und ihr Ergebnis spaeter abholen (12.12.2026).
 *
 * Das `await` an der alten Stelle wirft genau wie vorher. Der leere catch-Zweig
 * verhindert nur eine "unhandled rejection", falls der Weg vorher endet (frueher
 * Ruecksprung oder ein Fehler davor) und niemand mehr abholt.
 */
function vorab<T>(p: Promise<T>): Promise<T> {
  p.catch(() => { /* abgeholt wird an der alten Stelle, dort wirft es wie vorher */ });
  return p;
}

/** Alle Schluessel zu einem Muster, per scanStream. Wirft wie der Strom. */
function scanSchluessel(redis: Redis, muster: string): Promise<string[]> {
  return new Promise<string[]>((resolve, reject) => {
    const schluessel: string[] = [];
    const strom = redis.scanStream({ match: muster, count: BESTAND_SCAN_SCHRITT });
    strom.on('data', (block: string[]) => schluessel.push(...block));
    strom.on('end', () => resolve(schluessel));
    strom.on('error', reject);
  });
}

async function raumZeile(redis: Redis): Promise<string[]> {
  const r = raeumeVon(redis);
  if (!r) return [];
  const eigene = new Set([...(r.privat ? [r.privat] : []), ...r.gruppen.map((g) => g.praefix)]);
  const n = (await raumLektionen(redis)).filter((l) => eigene.has(l.praefix)).length;
  return n > 0 ? ['🔐 ' + n + ' lesson' + (n === 1 ? '' : 's') + ' in your own rooms (private and groups).', ''] : [];
}

async function bumpRecallQuota(redis: Redis): Promise<void> {
  try {
    const key = recallQuotaKey();
    const n = await redis.incr(key);
    if (n === 1) await redis.expire(key, RECALL_QUOTA_TTL_SECONDS);
  } catch {
    // Accounting must never fail a recall. Under-counting costs us a little
    // revenue; a thrown error costs the user the answer they asked for.
  }
}


/**
 * Die drei Ausgaenge der Suche — gezaehlt, nicht behauptet.
 *
 * Karte bninni0fimfy verlangt die Abstention-Rate als Kennzahl: wie oft
 * sagt die Suche Nein (schweigen), wie oft warnt sie vor einem knappen
 * Sieg (knapp), wie oft antwortet sie mit Vertrauen (beantwortet). Ohne
 * diese Zaehlung waere jede Rate eine Schaetzung — dieselbe Falle wie die
 * fest eingebaute "+33.3 %" in brain_metrics, nur eine Tuer weiter.
 */
function dreiAusgaengeSchluessel(instanceId: string): string {
  return `cachly:stats:drei-ausgaenge:${instanceId}`;
}

async function vermerkeAusgang(
  redis: Redis,
  instanceId: string,
  ausgang: 'beantwortet' | 'knapp' | 'schweigen',
): Promise<void> {
  try {
    await redis.hincrby(dreiAusgaengeSchluessel(instanceId), ausgang, 1);
  } catch {
    // Eine Messzeile darf die Antwort nie stoppen (Muster bumpRecallQuota).
  }
}

/**
 * Die Messzeilen einer Suche in einem LEEREN Brain (siehe leeres-brain.ts).
 *
 * Dieselben Zeilen, die der volle Weg fuer "nichts gefunden" schreibt: eine
 * Quoteneinheit, die Suchstatistik des Dashboards, das Suchprotokoll mit leerer
 * Lieferung und der Ausgang "schweigen". Die Abkuerzung spart Rechenzeit, nicht
 * Zaehlung — sonst saehe ein neues Brain im Dashboard so aus, als sei nie
 * gesucht worden. Alles fire-and-forget, wie im vollen Weg.
 */
function vermerkeLeereSuche(redis: Redis, instanceId: string, query: string, dauerMs: number): void {
  void bumpRecallQuota(redis);
  void merkeSuchlauf(redis, query, dauerMs);
  const suche: TrichterSuche = { ts: new Date().toISOString(), frage: query.slice(0, 200), geliefert: [] };
  void (async () => {
    const k = kontoSchluessel(redis, suchProtokollSchluessel(instanceId));
    await redis.lpush(k, JSON.stringify(suche));
    await redis.ltrim(k, 0, SUCH_DECKEL - 1);
  })().catch(() => { /* Messzeile stoppt nie die Antwort */ });
  void vermerkeAusgang(redis, instanceId, 'schweigen');
}

/**
 * Die Serie der Arbeitstage fortschreiben (session_start, Schritt 6). Wirft
 * nie: bei einem Fehler bleibt, was bis dahin feststand.
 *
 * Eine eigene Funktion, weil session_start sie an zwei Stellen braucht: im
 * vollen Weg und nach der Sofort-Antwort eines neuen Brains, sobald die
 * Verbindung steht (leeres-brain.ts).
 */
async function zaehleSerie(redis: Redis): Promise<{ tage: number; rekord: number }> {
  const serie = { tage: 0, rekord: 0 };
  try {
    const streakRaw = await redis.get('cachly:streak:current');
    const streak = safeJsonParse<{ days: number; last_date: string; record: number } | null>(streakRaw, null);
    const today = new Date().toISOString().slice(0, 10);
    if (streak) {
      const lastDate = streak.last_date;
      const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      if (lastDate === today) {
        // Already counted today
        serie.tage = streak.days;
        serie.rekord = streak.record;
      } else if (lastDate === yesterday) {
        // Continuing streak
        serie.tage = streak.days + 1;
        serie.rekord = Math.max(serie.tage, streak.record);
        await redis.set('cachly:streak:current', JSON.stringify({ days: serie.tage, last_date: today, record: serie.rekord }));
      } else {
        // Streak broken
        serie.tage = 1;
        serie.rekord = streak.record;
        await redis.set('cachly:streak:current', JSON.stringify({ days: 1, last_date: today, record: serie.rekord }));
      }
    } else {
      // First session ever
      serie.tage = 1;
      serie.rekord = 1;
      await redis.set('cachly:streak:current', JSON.stringify({ days: 1, last_date: today, record: 1 }));
    }
  } catch { /* non-critical */ }
  return serie;
}

/**
 * Den Sitzungsbeginn vermerken — session_end rechnet daraus die Dauer (session_start, Schritt 7).
 *
 * Zwei Marken: die eigene je Sitzung (sitzungs-kennung.ts), aus der session_end
 * rechnet, und die gemeinsame je Brain fuer Fassungen vor 0.10.286, die nur
 * diese lesen. Die gemeinsame traegt die Kennung, damit ein neues session_end
 * eine fremde nicht fuer die eigene haelt.
 */
async function merkeSitzungsbeginn(redis: Redis, focus: string, provider: string): Promise<void> {
  const started = new Date().toISOString();
  const sid = sitzungsKennung();
  // auto-expire after 24h if session_end never called
  await redis.set(kontoSchluessel(redis, startmarkenSchluessel(sid)), JSON.stringify({ started }), 'EX', 86400);
  await redis.set(kontoSchluessel(redis, 'cachly:session:current'), JSON.stringify({ started, focus, provider, sid }), 'EX', 86400);
}

/**
 * Die Startzeit DIESER Sitzung fuer session_end, und welche Marken danach weg
 * duerfen. Erst die eigene Marke; die gemeinsame nur, wenn sie dieser Sitzung
 * gehoert oder von einer aelteren Fassung ohne Kennung stammt. Eine fremde
 * gemeinsame Marke bleibt liegen: sie gehoert der Nachbarsitzung.
 */
async function leseEigenenSitzungsbeginn(redis: Redis): Promise<{
  started?: string;
  loeschen: string[];
}> {
  const sid = sitzungsKennung();
  const eigeneSchluessel = kontoSchluessel(redis, startmarkenSchluessel(sid));
  const gemeinsamSchluessel = kontoSchluessel(redis, 'cachly:session:current');
  const [eigeneRoh, gemeinsamRoh] = await Promise.all([
    redis.get(eigeneSchluessel),
    redis.get(gemeinsamSchluessel),
  ]);
  const eigene = eigeneRoh ? safeJsonParse<{ started?: string } | null>(eigeneRoh, null) : null;
  const gemeinsam = gemeinsamRoh ? safeJsonParse<{ started?: string; sid?: unknown } | null>(gemeinsamRoh, null) : null;
  const gemeinsamIstMeine = !!gemeinsam && gehoertDieserSitzung(gemeinsam.sid, sid);
  const loeschen = [eigeneSchluessel, ...(gemeinsamIstMeine ? [gemeinsamSchluessel] : [])];
  const started = eigene?.started || (gemeinsamIstMeine ? gemeinsam?.started : undefined) || undefined;
  return { ...(started ? { started } : {}), loeschen };
}

/** Laufende Abfragen der Abruf-Grenze je Instanz — ein zweiter Aufruf teilt die erste. */
const _recallGateLaufend = new Map<string, Promise<RecallGate>>();

/**
 * Die Abruf-Grenze der Instanz, eine Minute gemerkt.
 *
 * Seit 11.11.2026 (bestand-frische.ts): nach Ablauf der Minute antwortet der
 * gemerkte Wert sofort, die API wird im Hintergrund gefragt. Vorher wartete
 * jeder smart_recall, der mehr als eine Minute nach dem letzten kam, auf diese
 * Abfrage — gemessen rund 1,3 s ueber ein entferntes Netz. Ein Konto an seiner
 * Grenze bekommt dadurch hoechstens einen Abruf mehr, bevor sie greift; das
 * passt zur Regel darunter (fail open: Nutzen vor Abrechnung). Im Messmodus
 * wird weiter gewartet.
 */
export async function getRecallGate(instanceId: string, apiFetch: ApiFetch): Promise<RecallGate> {
  const cached = _recallGateCache.get(instanceId);
  if (cached && cached.expiresAt > Date.now()) return cached.gate;
  let laufend = _recallGateLaufend.get(instanceId);
  if (!laufend) {
    laufend = frageRecallGate(instanceId, apiFetch)
      .finally(() => { _recallGateLaufend.delete(instanceId); });
    _recallGateLaufend.set(instanceId, laufend);
  }
  if (cached && !wartetAufFrischenBestand()) return cached.gate;
  return laufend;
}

async function frageRecallGate(instanceId: string, apiFetch: ApiFetch): Promise<RecallGate> {
  try {
    const mem = await apiFetch<{
      total_recall_count?: number;
      recall_limit?: number;
      goodwill_message?: string;
      notice?: string;
      personendaten_schutz?: string;
    }>(`/api/v1/instances/${instanceId}/memory`);
    const limit = mem?.recall_limit ?? -1;
    const used = mem?.total_recall_count ?? 0;
    merkePersonendatenStufe(instanceId, mem?.personendaten_schutz);
    const gate: RecallGate = {
      reached: limit > 0 && used >= limit,
      limit,
      used,
      goodwillMessage: mem?.goodwill_message,
      notice: mem?.notice,
    };
    _recallGateCache.set(instanceId, { gate, expiresAt: Date.now() + 60_000 });
    return gate;
  } catch (e) {
    // Stats unavailable → never gate (fail open: value delivery beats monetization).
    const offen: RecallGate = { reached: false, limit: -1, used: 0 };
    // Ein 403 (z. B. Projekt-Bindung) bleibt auch beim naechsten Abruf ein 403:
    // zehn Minuten merken, statt bei jedem smart_recall neu zu fragen.
    if (/\b403\b/.test(String((e as Error)?.message ?? ''))) {
      _recallGateCache.set(instanceId, { gate: offen, expiresAt: Date.now() + 600_000 });
    }
    return offen;
  }
}

/** Lese-Werkzeuge, deren Aufrufe als Gedaechtnis-Kosten der Sitzung zaehlen. */
const RECALL_WERKZEUGE_FUER_KOSTEN: Record<string, string> = {
  smart_recall: 'query',
  recall_best_solution: 'topic',
  causal_trace: 'problem',
};

export async function handleBrainTool(
  name: string,
  args: Record<string, unknown>,
  getConnection: GetConnection,
  apiFetch: ApiFetch,
): Promise<string | null> {
  // Weg E (Firmenregeln): session_start beginnt mit dem Block, in JEDER Sitzung. Der
  // Abruf laeuft neben dem Briefing her und wirft nie (firmenregeln.ts).
  const regelnAbruf = name === 'session_start' && args.instance_id
    ? holeRegeln(String(args.instance_id), (pfad, optionen) => apiFetch(pfad, optionen))
    : null;
  // Firmenwissen (wissenssuche.ts): session_start mit focus und smart_recall bekommen einen
  // eigenen Abschnitt. Die Suche laeuft neben dem Werkzeug her, hoechstens 1,5 s, wirft nie.
  const wissenAbruf = wissenFuerWerkzeug(name, args, apiFetch);
  // Speichern: aendert jemand dieselbe Lektion mittendrin, wird neu gelesen und neu entschieden (lektion-tauschen.ts).
  const ergebnis = await mitNeuemStand<string | null>(
    () => handleBrainToolInner(name, args, getConnection, apiFetch),
    () => `✋ **Not saved:** \`${String(args.topic ?? '')}\` is being changed by several writers right now. Nothing was overwritten. Call it again in a moment.`,
  );
  // Karte eutmy0ly93ch: jeder Recall zaehlt — im Prozess, nie in Redis.
  const feld = RECALL_WERKZEUGE_FUER_KOSTEN[name];
  if (feld && typeof ergebnis === 'string') {
    try {
      merkeRecall(String(args.instance_id ?? ''), kappeAnfrage(args[feld]), ergebnis.length);
    } catch { /* Zaehlen darf nie einen Abruf brechen */ }
  }
  if (typeof ergebnis !== 'string') return ergebnis;
  const instanz = String(args.instance_id ?? '');
  const wissen = await wissenAbruf;
  if (regelnAbruf) {
    const stand = await regelnAbruf;
    const block = regelBlock(stand);
    // Reihenfolge: Firmenregeln, Wissen, Briefing. Der Wissensabschnitt bleibt unvertraut (er wird mitgerahmt).
    const mitWissen = wissen ? `${wissen}\n\n${ergebnis}` : ergebnis;
    if (!block) return mitWissen;
    // Der Block kam in dieser Sitzung schon an: die erste Werkzeugantwort (Weg A) liefert ihn nicht noch einmal.
    regelHinweisEinmal(instanz, stand, { cwd: String(args.workspace_path || process.cwd()), prozessStart: Date.now() });
    return `${markiereVertraut(block)}\n\n${mitWissen}`;
  }
  // Weg S: bis zu 3 passende Regeln NACH den Treffern. Kein Netz, nur der Stand im Speicher;
  // die Rangfolge der Treffer bleibt, wie sie ist.
  if (name === 'smart_recall' && instanz) {
    const passend = passendeRegeln(String(args.query ?? ''), regelStandImSpeicher(instanz));
    // decision_hint (opt-in, Standard aus): ohne das Flag kommt die Antwort unveraendert zurueck.
    const mitWissen = await mitEntscheidungsHinweis(args, wissen ? `${ergebnis}\n\n${wissen}` : ergebnis);
    if (passend) return `${mitWissen}\n\n${markiereVertraut(passend)}`;
    return mitWissen;
  }
  return ergebnis;
}

/** Der Wissensabschnitt fuer session_start (mit focus) und smart_recall, sonst ''. Wirft nie. */
async function wissenFuerWerkzeug(name: string, args: Record<string, unknown>, apiFetch: ApiFetch): Promise<string> {
  try {
    const instanz = String(args.instance_id ?? '');
    const sitzung = name === 'session_start';
    if (!instanz || (!sitzung && name !== 'smart_recall')) return '';
    // Sofort-Test-Konto: Wissen anlegen verlangt eine Anmeldung, die es nicht hat.
    if (istTrialSchluessel(resolveApiKey())) return '';
    const frage = String(sitzung ? (args.focus ?? '') : (args.query ?? '')).trim();
    if ((frage.match(/[\p{L}\p{N}]+/gu) ?? []).length < WISSEN_MIN_WOERTER) return '';
    const jwt = resolveApiKey();
    const { treffer, herkunft } = await wissenMitVorrat(
      frage, instanz, (pfad, optionen) => apiFetch<unknown>(pfad, optionen), sitzung ? 'focus' : 'recall',
      jwt && !istMehrmandant() ? { apiUrl: process.env.CACHLY_API_URL || 'https://api.cachly.dev', jwt, instanceId: instanz } : null,
    );
    return wissensAbschnitt(`${sitzung ? 'Company knowledge for this focus' : 'Company knowledge'}${herkunft}`, treffer);
  } catch {
    return '';
  }
}

async function handleBrainToolInner(
  name: string,
  args: Record<string, unknown>,
  getConnection: GetConnection,
  apiFetch: ApiFetch,
): Promise<string | null> {
  switch (name) {
    case 'learn_from_attempts': {
      // Pflichtfelder vor allem anderen (pflichtfelder.ts).
      {
        const fehlt = fehlendeLernfelder(args as Record<string, unknown>);
        if (fehlt.length) return `⚠️ learn_from_attempts needs ${fehlt.join(' and ')}. Nothing was stored.`;
        const falsch = ungueltigerAusgang(args as Record<string, unknown>);
        if (falsch) return falsch;
      }
      // Geheimnis-Filter VOR allem anderen: kein Schluessel erreicht Bestand,
      // Kausalgraph, Team-Kopie oder Antworttext (geheimnis-filter.ts).
      const geschwaerzt = schwaerzeFelder(args as Record<string, unknown>);
      // Personendaten-Filter je Organisation (personendaten-stufe.ts): IBAN, Karte,
      // Steuer-ID, bei "streng" auch E-Mail. Die Stufe kommt von der API.
      const personen = await schwaerzePersonendatenLektion(
        geschwaerzt.felder as Record<string, unknown>,
        String((args as { instance_id?: unknown }).instance_id ?? ''),
        apiFetch,
      );
      // Tuersteher: Anweisungen und gefaehrliche Befehle im Text werden MARKIERT (Tag +
      // Warnung), nicht verworfen — ein Muster irrt, Verwerfen loescht still (tuersteher.ts).
      const verdacht = pruefeFelder(personen.felder);
      const geprueft = verdacht.length
        ? { ...personen.felder, tags: mitVerdachtTag(personen.felder.tags) }
        : personen.felder;
      const {
        instance_id,
        topic,
        outcome,
        what_worked: rohWorked,
        what_failed: rohFailed = '',
        context: rohCtx = '',
        severity = 'major',
        file_paths = [],
        commands = [],
        tags = [],
        depends_on = [],
        author = '',
        visibility: sichtEingabe,
        service = '',
        service_kind = 'service',
        group: gruppeEingabe,
        grund = '',
        ersetzt = '',
        gilt_ab = '',
        laeuft_ab: laeuftAbEingabe,
        frist_vorlauf: vorlaufEingabe,
        gilt_fuer: giltFuerEingabe,
        search_questions: suchfragenEingabe,
      } = geprueft as {
        instance_id: string;
        topic: string;
        outcome: 'success' | 'failure' | 'partial';
        what_worked: string;
        what_failed?: string;
        context?: string;
        severity?: 'critical' | 'major' | 'minor';
        file_paths?: string[];
        commands?: string[];
        tags?: string[];
        depends_on?: string[];
        author?: string;
        grund?: string;
        ersetzt?: string;
        gilt_ab?: string;
        laeuft_ab?: string;
        frist_vorlauf?: unknown;
        gilt_fuer?: unknown;
        search_questions?: unknown;
        visibility?: 'public' | 'team' | 'private';
        service?: string;
        service_kind?: 'service' | 'system';
        group?: string;
      };

      /*
       * Verklebte Felder trennen, BEVOR irgendetwas geschrieben wird.
       *
       * Wer ein Feld mit dem falschen Tag schliesst, uebergibt den ganzen
       * Rest — samt der Marke des naechsten Feldes — als what_worked. Das
       * Ergebnis sieht aus wie eine volle Lektion, hat aber ein leeres
       * what_failed und Steuerzeichen im Fliesstext.
       *
       * Belegt am 22.08.2026 an derselben Lektion zweimal hintereinander,
       * beide Male unbemerkt: die Rueckmeldung zeigte den kaputten Text an
       * und sah trotzdem aus wie ein Erfolg.
       *
       * ohneMarkierungen() in eingaenge.ts raeumt dasselbe beim EINBETTEN
       * weg. Das rettet den Vektor, aber nicht den Bestand — im Speicher
       * bleibt der Text falsch und what_failed leer. Deshalb hier, an der
       * einzigen Stelle, an der der Fehler entsteht.
       */
      const {
        what_worked: repariertWorked,
        what_failed: repariertFailed = '',
        context: repariertCtx = '',
      } = repariereFelder({
        what_worked: rohWorked,
        what_failed: rohFailed,
        context: rohCtx,
      });

      const redis = await getConnection(instance_id);
      const jetzt = new Date();
      const ts = jetzt.toISOString();
      // Geltungsbereich nach Version (gueltigkeit-version.ts). Beim Update ohne
      // das Feld wird er unten aus der Vorfassung uebernommen.
      let giltFuer = loeseGiltFuerAuf(giltFuerEingabe, undefined);
      let suchfragen = suchfragenAus(suchfragenEingabe);

      /*
       * ── Relative Zeitangaben aufloesen, solange der Bezugspunkt noch da ist ──
       *
       * Karte 2bfm7dyvjmeh. "gestern" ist am Tag des Schreibens klar und drei
       * Wochen spaeter wertlos — der Text bleibt gleich, sein Bezugspunkt
       * verschwindet. Hier ist die EINZIGE Stelle im System, an der der
       * Bezugspunkt noch zweifelsfrei feststeht.
       *
       * Beleg fuer die Wirkung: LoCoMo-Lauf 2 hob mit genau diesem Griff die
       * Kategorie "Temporal" im Holdout von 23,1 auf 57,7 Prozent (+34,6) —
       * der groesste Einzeleffekt des Laufs, ohne eine Zeile am Ranking.
       *
       * ERGAENZT, ERSETZT NIE: aus "gestern" wird "gestern (2026-08-26)".
       * Fremde Worte werden nicht umgeschrieben, nur datiert.
       */
      // Bezugspunkt ist das Datum der TATSACHE, wenn der Aufrufer eines
      // mitgibt (gilt_ab), sonst der Schreibzeitpunkt. Gemessen 03.09.2026 am
      // LoCoMo-Import: ein Gespraech vom 8. Mai 2023 mit "yesterday" wurde
      // beim Einlesen auf 2026-09-01 datiert — richtig fuer Live-Notizen,
      // falsch fuer importierte Historie. Wer alte Gespraeche einliest, gibt
      // gilt_ab mit, und "yesterday" wird zum 7. Mai 2023.
      const zeitBezug = gilt_ab && !Number.isNaN(Date.parse(String(gilt_ab)))
        ? new Date(String(gilt_ab))
        : jetzt;
      const what_worked = normalisiereZeit(repariertWorked, zeitBezug);
      const what_failed = normalisiereZeit(repariertFailed, zeitBezug);
      const ctx = normalisiereZeit(repariertCtx, zeitBezug);
      const datiert =
        zaehleZeitangaben(repariertWorked, zeitBezug) +
        zaehleZeitangaben(repariertFailed, zeitBezug) +
        zaehleZeitangaben(repariertCtx, zeitBezug);

      /*
       * ── Der Autor wird HERGELEITET, nicht erwartet ─────────────────────
       *
       * Gemessen am 19.08.2026: 195 von 493 Lektionen ohne Autor. `author`
       * war ein optionales Feld, das ein Agent bei jedem Aufruf mitschicken
       * sollte — und natuerlich vergisst. Dabei steht der Name in
       * `git config user.name`.
       *
       * Ein Pflichtfeld, das man vergessen kann, ist kein Pflichtfeld.
       */
      const herkunft = ermittleAutor({
        uebergeben: author,
        // HTTP-Modus: weder Umgebung noch git des SERVERS sagen etwas ueber den Aufrufer.
        umgebung: istMehrmandant() ? undefined : process.env.CACHLY_AUTHOR,
        git: istMehrmandant() ? (() => '') : echterGitLeser(process.env.CACHLY_WORKSPACE ?? process.cwd()),
      });
      // Mitautor nur, wenn ausdruecklich eingeschaltet — Standard ist aus.
      let coautor = '';
      try {
        coautor = coautorAus(await redis.get(`cachly:prefs:${COAUTHOR_PREF_KEY}:${instance_id}`));
      } catch { /* eine Einstellung darf das Speichern nie stoppen */ }
      const autorFeld = mitCoautor(herkunft.autor, coautor);
      const autorTipp = autorHinweisEinmal(herkunft);


      // ── Sichtbarkeit und Gruppe bleiben beim Update (13.11.2026) ───────────
      // Bis 0.10.251 galt beim Update ohne Angabe der Standard 'team' und keine
      // Gruppe: eine private Lektion wurde durch ein Update ohne `visibility`
      // still teamweit, eine Gruppen-Grenze fiel weg. Jetzt gilt ohne Angabe
      // die gespeicherte Fassung; wer weiter oeffnen will, sagt es ausdruecklich.
      let visibility: 'public' | 'team' | 'private' = sichtEingabe ?? 'team';
      let group = gruppeEingabe ?? '';
      if (sichtEingabe === undefined || gruppeEingabe === undefined) {
        const bisher = leseOderNull<{ visibility?: string; group?: string }>(
          await redis.get(`cachly:lesson:best:${topic}`),
        );
        if (bisher) {
          if (sichtEingabe === undefined && (bisher.visibility === 'public' || bisher.visibility === 'private')) {
            visibility = bisher.visibility;
          }
          if (gruppeEingabe === undefined && bisher.group) group = bisher.group;
        }
      }
      // Team-Kopie und die Zeile "Auto-shared with team" nur, wenn die
      // Lektion wirklich das ganze Team erreicht (Befund Sitzung cachly-e4).
      const teamweit = visibility !== 'private' && !group;

      // ── Stufe 2/3: Lernen ueber die API (Bauplan A5, Raeume) ──────────────
      // Ein Mitglied darf Wissen am Speicher nicht schreiben (ACL-Muster). Die
      // Lektion geht als EIN Aufruf an POST /instances/:id/learn; die API prueft
      // Rolle und Freigabepflicht und setzt den Autor aus dem Konto. Private und
      // Gruppen-Lektionen gehen fuer ALLE (auch den Besitzer) ueber die API, wenn
      // sie Raeume kennt: nur sie darf nach cachly:zone: schreiben.
      const ueberApi = istMitglied(redis) || (!teamweit && (await holeRolle(instance_id))?.rooms === true);
      if (ueberApi) {
        if (!teamweit && (await holeRolle(instance_id))?.rooms !== true) {
          return [
            `⚠️ Not saved: this lesson is meant ${visibility === 'private' ? 'to be private' : `for the group \`${group}\``}.`,
            `The API of this Brain has no private rooms or group rooms yet; the lesson would be visible to everyone.`,
            `Store it again without \`visibility\`/\`group\` if the whole team may see it.`,
          ].join('\n');
        }
        const apiGrund = String(grund || (geprueft as { reason?: unknown }).reason || '').trim();
        const gespeichert = await lerneUeberApi(apiFetch, instance_id, {
          topic, outcome, what_worked, what_failed, context: ctx, severity,
          file_paths: Array.isArray(file_paths) ? file_paths : [],
          commands: Array.isArray(commands) ? commands : [],
          tags: Array.isArray(tags) ? tags : [],
          ...(autorFeld ? { author: autorFeld } : {}),
          ...(!teamweit ? { visibility, ...(group ? { group } : {}) } : {}),
          ...(suchfragen !== undefined ? { search_questions: suchfragen } : {}),
          ...(apiGrund ? { grund: apiGrund } : {}),
        }, rolleFuer(redis));
        raumZwischenspeicher.delete(redis);
        return gespeichert;
      }

      // ── Lessons-Review workflow (P1-1) ─────────────────────────────────────
      // When the org enabled pending-mode on this (shared) brain, team-visible
      // lessons become proposals awaiting owner/admin approval instead of
      // landing in the recall keyspace. Private notes stay direct — they never
      // surface in team recall anyway. Flag absent = direct write, as before.
      if (visibility !== 'private' && await reviewModeEnabled(redis, instance_id)) {
        return storeLessonProposal(redis, topic, {
          topic, outcome, what_worked, what_failed, context: ctx, severity,
          file_paths, commands, tags, depends_on,
          ...(giltFuer.angaben.length ? { gilt_fuer: giltFuer.angaben } : {}),
          ...(suchfragen?.length ? { search_questions: suchfragen } : {}),
          ...(autorFeld ? { author: autorFeld } : {}),
          source: ermittleQuelle(),
          ...(service ? { service } : {}),
          ...(group ? { group: String(group).toLowerCase().trim() } : {}),
          visibility, recall_count: 0, ts, confidence: 1.0, version: 3,
        });
      }

      // ── Structured template hints ──────────────────────────────────────────
      const category = topic.split(':')[0];
      const template = STRUCTURED_TEMPLATES[category];
      const templateWarnings: string[] = [];
      if (template) {
        for (const req of template.required) {
          if (req === 'commands' && commands.length === 0) {
            templateWarnings.push(`📋 ${template.hint}`);
          }
        }
      }

      // ── Deduplication + audit trail ────────────────────────────────────────
      let isUpdate = false;
      let recallCount = 0;
      let lastRecalledAt: string | undefined;
      let auditTrail: Array<{ ts: string; action: string; prev_outcome?: string; grund?: string }> = [];
      const existingRaw = await redis.get(`cachly:lesson:best:${topic}`);
      /*
       * ── Jede Aktualisierung traegt ein Warum (Karte 5hlj9vvxeopp) ──────
       *
       * Der Git-Import (brain_from_git) liest Commit-Botschaften, WEIL sie
       * Ausloeser und Begruendung tragen — und derselbe Server warf beim
       * Update genau diese Information weg: Zeitpunkt und Vorher-Outcome
       * wurden protokolliert, der Grund nicht. Zwei Monate spaeter ist die
       * Warum-Zeile das, was gelesen wird (Vorschlag pm25coder, 21.08.).
       *
       * Pflicht NUR beim Update: der Schreiber ist fast immer ein Modell
       * mitten in der Sitzung — es weiss in dem Moment, warum es
       * aktualisiert, der Halbsatz kostet nichts. Beim ERSTEN Anlegen ist
       * das Warum die Lektion selbst. Abgewiesen wird VOR jeder Schreibung.
       */
      // `reason` gilt wie `grund`: eine KI, die englisch arbeitet, schreibt es
      // so (Schwarm 03.11.2026, ki-09). Das Beispiel nannte bis 0.10.225 eine
      // Adresse aus unserem eigenen Netz.
      const warumZeile = String(grund || (geprueft as { reason?: unknown }).reason || '').trim();
      // ── Ein anderer Schreiber ersetzt nie (Befund E, 05.12.2026) ─────────
      // Text, Ergebnis und Urheber bleiben (bestaetigung.ts): gleiches
      // Ergebnis ist eine Bestaetigung, mit neuer Tatsache dazu ein Nachtrag
      // unter der Lektion; ein anderes Ergebnis wird abgewiesen. Geprueft VOR
      // der Grund-Pflicht: sonst lernt das Modell aus "Update rejected" nur,
      // einen Grund nachzureichen, und ueberschreibt beim zweiten Aufruf.
      if (existingRaw) {
        const vorhanden = safeJsonParse<Record<string, unknown>>(existingRaw, {});
        const urteil = updateArt(vorhanden, {
          what_worked, what_failed, context: ctx, file_paths, commands, outcome,
          author: autorFeld, source: ermittleQuelle(),
        });
        const wer = quelleZeile(vorhanden.author as string | undefined, vorhanden.source as LektionsQuelle | undefined)
          .replace('👤 **Source:** ', '');
        const gespeichert = String(vorhanden.outcome);
        if (urteil.art === 'ergebniswechsel-fremd') {
          return ergebniswechselText(topic, gespeichert, String(outcome), wer);
        }
        // Ein auffaelliger Nachtrag wird nicht angehaengt (Audit 12/2026): das Lesen zeigte ihn unter einer
        // geprueften Lektion. Die ganze Lektion zu markieren hiesse, wer schreiben darf, koennte jede gute
        // Lektion eines anderen verschwinden lassen.
        if (urteil.art === 'nachtrag' && verdacht.length > 0) {
          return `✋ **Not added** to \`${topic}\` (by ${wer}): ${verdachtsWarnung(verdacht).split(' — ')[0]}. The stored lesson is unchanged. Rephrase the addition, or put quoted text in quotation marks.`;
        }
        if (urteil.art === 'bestaetigung' || urteil.art === 'nachtrag') {
          const neu = wendeAn(vorhanden, { topic, haelt: true, ts });
          const durch = quelleZeile(autorFeld, ermittleQuelle()).replace('👤 **Source:** ', '');
          const spur = Array.isArray(vorhanden.audit_trail) ? [...vorhanden.audit_trail] : [];
          spur.push({
            ts, action: urteil.art === 'nachtrag' ? 'addendum' : 'confirmed',
            ...(warumZeile ? { grund: warumZeile.slice(0, 300) } : {}),
            by: durch,
          });
          neu.audit_trail = spur.slice(-20);
          Object.assign(neu, stempelFuer(vorhanden, { topic, tags, file_paths }));
          const autoren = mitAutor(vorhanden, autorFeld, ermittleQuelle());
          if (autoren.length > 1) neu.authors = autoren;
          if (urteil.art === 'nachtrag') {
            const liste = (x: unknown) => (Array.isArray(x) ? x.filter((e): e is string => typeof e === 'string' && e.trim() !== '') : []);
            const dateien = liste(file_paths), befehle = liste(commands);
            neu.nachtraege = mitNachtrag(vorhanden.nachtraege, {
              ts, by: durch,
              ...(autorFeld ? { author: autorFeld } : {}),
              what_worked: String(what_worked ?? ''),
              ...(what_failed ? { what_failed: String(what_failed) } : {}),
              ...(ctx ? { context: String(ctx) } : {}),
              ...(dateien.length ? { file_paths: dateien } : {}),
              ...(befehle.length ? { commands: befehle } : {}),
              ...(warumZeile ? { grund: warumZeile.slice(0, 300) } : {}),
              neu: urteil.neu.slice(0, 20),
            });
          }
          await tauscheOderNeu(redis, `cachly:lesson:best:${topic}`, existingRaw, JSON.stringify(neu));
          await meldeBestandsAenderung(redis);
          if (!istMehrmandant()) trageInBestandEin(instance_id, [neu as EinblendLektion]);
          if (urteil.art === 'nachtrag') {
            return nachtragText(topic, wer, urteil.neu, ts.slice(0, 10));
          }
          return bestaetigungText(topic, wer, ts.slice(0, 10));
        }
      }
      // Wortgleich noch einmal geschrieben: eine Bestaetigung, kein Update ohne Grund.
      // Vorher kam "Update rejected", und das Modell erfand beim zweiten Aufruf einen Grund.
      if (existingRaw && !warumZeile && !verdacht.length) {
        const vorhanden = safeJsonParse<Record<string, unknown>>(existingRaw, {});
        const nurText = !ersetzt && !gilt_ab && !laeuftAbEingabe && !vorlaufEingabe && giltFuerEingabe === undefined
          && suchfragenEingabe === undefined && sichtEingabe === undefined && gruppeEingabe === undefined;
        if (nurText && !istMarkiert(vorhanden) && bringtNichtsNeues(vorhanden, { what_worked, what_failed, context: ctx, commands, outcome })) {
          const neu = fuehreZusammen(vorhanden, { topic, file_paths, tags, severity });
          Object.assign(neu, stempelFuer(vorhanden, { topic, tags, file_paths }));
          delete neu.auch_unter;
          if (vorhanden.auch_unter) neu.auch_unter = vorhanden.auch_unter;
          await tauscheOderNeu(redis, `cachly:lesson:best:${topic}`, existingRaw, JSON.stringify(wendeAn(neu, { topic, haelt: true, ts })));
          await meldeBestandsAenderung(redis);
          const wer = quelleZeile(vorhanden.author as string | undefined, vorhanden.source as LektionsQuelle | undefined)
            .replace('👤 **Source:** ', '');
          return bestaetigungText(topic, wer, ts.slice(0, 10));
        }
      }
      if (existingRaw && !warumZeile) {
        return [
          `✋ **Update rejected:** \`${topic}\` already exists — an update needs the field \`grund\` (the reason; \`reason\` works too).`,
          ``,
          `One line is enough: WHY was the previous version wrong or incomplete?`,
          `Example: grund="The deploy target moved from port 3000 to 8080"`,
          ``,
          `The diff says WHAT changes. The grund line says why the old version was wrong —`,
          `and that is the line someone reads two months from now (audit_trail, recall_best_solution).`,
        ].filter(Boolean).join('\n');
      }
      // ── Dieselbe Aussage unter anderem Namen (zusammenfuehren.ts, 23.12.2026) ──
      // Nur bei Gleichheit, nie bei Aehnlichkeit, und nur zwischen teamweiten,
      // unmarkierten Lektionen. Vor der Free-Grenze: hier entsteht keine neue Lektion.
      if (!existingRaw && teamweit && !verdacht.length && (sichtEingabe ?? 'team') === 'team' && !(await schutzAn(redis))) {
        try {
          const treffer = await keywordSearch(redis, ['cachly:lesson:best:*'], `${topic} ${what_worked}`.slice(0, 300), 5);
          const kandidaten = treffer
            .map((h) => teamweitLesbar<Record<string, unknown>>(h.content))
            .filter((l): l is Record<string, unknown> => l !== null && (l.visibility ?? 'team') === 'team');
          const neuFelder = {
            topic, outcome, what_worked, what_failed, context: ctx, commands, file_paths, tags, severity, depends_on, service,
            ersetzt, gilt_ab, laeuft_ab: laeuftAbEingabe, gilt_fuer: giltFuerEingabe, search_questions: suchfragen,
          };
          const gleiche = findeGleiche(neuFelder, kandidaten);
          // Frisch lesen: der Wortbestand darf bis zu einer Minute alt sein.
          const altRoh = gleiche ? await redis.get(`cachly:lesson:best:${gleiche.topic}`) : null;
          const alt = altRoh ? findeGleiche(neuFelder, [teamweitLesbar<Record<string, unknown>>(altRoh) ?? {}]) : null;
          if (alt) {
            const neu = wendeAn(fuehreZusammen(alt, neuFelder), { topic: alt.topic, haelt: true, ts });
            // In einem zweiten Projekt gelernt: sie gilt ueberall. Mit dem alten Stempel waere sie hier sofort unsichtbar.
            Object.assign(neu, stempelFuer(alt as { projekt?: unknown }, { topic, tags, file_paths }));
            const spur = Array.isArray(alt.audit_trail) ? [...alt.audit_trail] : [];
            spur.push({ ts, action: 'merged', from: topic, by: quelleZeile(autorFeld, ermittleQuelle()).replace('👤 **Source:** ', '') });
            neu.audit_trail = spur.slice(-20);
            const autoren = mitAutor(alt as Record<string, unknown> & { author?: unknown }, autorFeld, ermittleQuelle());
            if (autoren.length > 1) neu.authors = autoren;
            // Inzwischen geaendert: catch, dann entsteht eine eigene Lektion statt eines Verlusts.
            await tauscheOderNeu(redis, `cachly:lesson:best:${alt.topic}`, altRoh, JSON.stringify(neu));
            await meldeBestandsAenderung(redis);
            if (!istMehrmandant()) trageInBestandEin(instance_id, [neu as EinblendLektion]);
            return zusammengefuehrtText(topic, alt.topic, ts.slice(0, 10));
          }
        } catch { /* ohne Vergleich wird gespeichert wie bisher */ }
      }
      // ── Free-Stufe: 50 aktive Lektionen (gratis-grenze.ts, 20.12.2026) ─────
      // Nur eine NEUE Lektion kann die Grenze sprengen; ein Update (existingRaw)
      // legt nichts an. Unbekannter Tarif (API nicht erreichbar) = nicht begrenzen.
      // Nichts wird geloescht, der Bestand bleibt les- und durchsuchbar.
      let aktiveVorher: number | null = null;
      let freeTarif = false;
      if (!existingRaw) {
        try {
          const tarif = await gemerkterTarif(instance_id, () => apiFetch<Instance | null>(`/api/v1/instances/${instance_id}`));
          freeTarif = istBegrenzterTarif(tarif?.tier);
          if (freeTarif || istTrialSchluessel(resolveApiKey())) {
            aktiveVorher = await zaehleAktiveLektionen(redis as unknown as ZaehlRedis);
            if (grenzeErreicht(tarif?.tier, aktiveVorher, true)) {
              return grenzeText(topic, aktiveVorher);
            }
          }
        } catch { /* eine Zaehlung darf das Speichern nie stoppen */ }
      }
      // ── Die Widerspruchswarnung erreicht den Schreiber (11.11.2026) ────────
      // Bis 0.10.247 lag diese Liste im try-Block unten und kam nie in die
      // Antwort, obwohl die Werkzeugbeschreibung sie verspricht ("A conflicting
      // outcome triggers a contradiction warning"). Gefunden beim Faktencheck
      // fuer eine oeffentliche Antwort.
      const contradictionWarning: string[] = [];
      let vorherLaeuftAb: string | null = null;
      let vorherVorlauf: number | null = null;
      // Nachtraege und Mit-Autoren anderer Schreiber ueberleben die Fassung
      // des Urhebers (Befund E): sie sind nicht seine, er ersetzt nur seine.
      let vorherNachtraege: unknown[] | undefined;
      let vorherAutoren: string[] | undefined;
      // Felder, die ein Update des gleichen Schreibers ueberleben (update-felder.ts).
      let vorherBleibt: Record<string, unknown> = {};
      if (existingRaw) {
        try {
          const prev = JSON.parse(existingRaw) as {
            recall_count?: number;
            last_recalled_at?: string;
            outcome?: string;
            gilt_fuer?: unknown;
            laeuft_ab?: unknown;
            frist_vorlauf?: unknown;
            search_questions?: unknown;
            nachtraege?: unknown;
            authors?: unknown;
            audit_trail?: Array<{ ts: string; action: string; prev_outcome?: string; grund?: string }>;
          };
          vorherBleibt = bleibtBeimUpdate(prev as Record<string, unknown>);
          if (Array.isArray(prev.nachtraege) && prev.nachtraege.length > 0) vorherNachtraege = prev.nachtraege;
          if (Array.isArray(prev.authors) && prev.authors.length > 1) vorherAutoren = prev.authors.filter((a): a is string => typeof a === 'string');
          giltFuer = loeseGiltFuerAuf(giltFuerEingabe, prev.gilt_fuer);
          if (suchfragen === undefined) suchfragen = suchfragenAus(prev.search_questions);
          recallCount = prev.recall_count ?? 0;
          vorherLaeuftAb = normalisiereFrist(prev.laeuft_ab);
          vorherVorlauf = leseVorlauf(prev.frist_vorlauf);
          lastRecalledAt = prev.last_recalled_at; // learn never stamps it — only recall does
          auditTrail = prev.audit_trail ?? [];
          auditTrail.push({ ts, action: 'updated', prev_outcome: prev.outcome, grund: warumZeile });
          if (auditTrail.length > 20) auditTrail = auditTrail.slice(-20);
          isUpdate = true;

          // ── Contradiction detection ─────────────────────────────────────────
          if (prev.outcome === 'success' && outcome === 'failure') {
            contradictionWarning.push(
              `⚠️ **Contradiction detected!** Existing lesson has outcome: \`success\`, but you're storing \`failure\`.`,
              `The existing "success" lesson will be preserved. Only the audit trail is updated.`,
              `If you meant to mark this as failed permanently, store a new lesson with a distinct topic slug.`,
            );
          } else if (prev.outcome === 'failure' && outcome === 'success') {
            contradictionWarning.push(
              `✅ **Conflict resolved!** Previous lesson was \`failure\` — now overwriting with \`success\`.`,
            );
          }
          if (contradictionWarning.length > 0) {
            // Store contradiction audit but don't block
            auditTrail[auditTrail.length - 1].action = 'contradiction-resolved';
            // Layer 3: Write CKG contradicts edge for MADC to process
            try {
              const cId = ckgSlug(topic);
              const resId = ckgSlug(`resolution:${topic}`);
              await ckgUpdateEdge(redis, cId, 'contradicts', resId, false);
            } catch { /* non-critical */ }
            // Persist a queryable resolution record — so contradiction history survives
            // (CKG edges alone aren't easily auditable). Bounded + TTL'd like other history.
            try {
              const resolutionKey = `cachly:contradictions:${topic}`;
              const direction = prev.outcome === 'success' && outcome === 'failure'
                ? 'kept-success' : 'overwrote-failure';
              await redis.rpush(resolutionKey, JSON.stringify({
                ts, prev_outcome: prev.outcome, new_outcome: outcome, direction,
              }));
              await redis.ltrim(resolutionKey, -50, -1);
              await redis.expire(resolutionKey, 180 * 86400);
            } catch { /* non-critical */ }
            contradictionWarning.push(`🗳️ Run \`madc_deliberate(topic="${topic}")\` to resolve via expert agent voting.`);
          }
        } catch { /* ignore parse error */ }
      } else {
        auditTrail = [{ ts, action: 'created' }];
      }

      // ── "I Was Wrong" Protocol — failure attribution ───────────────────────
      const iWasWrongWarning: string[] = [];
      if (outcome === 'failure') {
        // Vorauswahl ueber Schluesselnamen (Stoppwoerter + Namensraum-Trennung),
        // dann EIN mget statt 50 serieller GETs ueber das Netz.
        const bestKeys: string[] = [];
        const scanStream = redis.scanStream({ match: 'cachly:lesson:best:*', count: SPEICHER_SCAN_SCHRITT });
        await new Promise<void>((res, rej) => {
          scanStream.on('data', (b: string[]) => bestKeys.push(...b));
          scanStream.on('end', res);
          scanStream.on('error', rej);
        });
        const kandidaten = waehleIWasWrongKandidaten(topic, bestKeys, 10);
        if (kandidaten.length > 0) {
          const raws = await redis.mget(...kandidaten.map((k) => k.key)).catch(() => [] as Array<string | null>);
          for (let i = 0; i < kandidaten.length; i++) {
            const raw = raws[i];
            if (!raw) continue;
            try {
              const l = JSON.parse(raw) as { outcome?: string; topic?: string; severity?: string };
              if (l.outcome !== 'success') continue;
              const matchTopic = l.topic ?? kandidaten[i].topic;
              if (matchTopic === topic) continue;
              iWasWrongWarning.push(
                `⚠️ **"I Was Wrong"**: lesson \`${matchTopic}\` (success, ${l.severity ?? 'major'}) might have prevented this failure.`,
                `   → Use \`recall_best_solution(topic="${matchTopic}")\` before next attempt.`,
                `   → To mark it critical: \`learn_from_attempts(topic="${matchTopic}", ..., severity="critical")\``,
              );
              break; // Kandidaten sind bereits nach Relevanz sortiert
            } catch { /* skip */ }
          }
        }
      }

      // ── Register dependency index for causal chain ─────────────────────────
      for (const dep of depends_on) {
        const depKey = `cachly:dep:${dep}`;
        const existing = await redis.get(depKey);
        const depTopics: string[] = safeJsonParse<string[]>(existing, []);
        if (!depTopics.includes(topic)) depTopics.push(topic);
        await redis.set(depKey, JSON.stringify(depTopics), 'EX', 90 * 86400);
      }

      // Erweiterter Schutz (pro Brain, Standard AUS): ungeprueft, bis der Server die Lektion mit einem
      // Sprachmodell geprueft hat; bis dahin erreicht sie keine KI (erweiterter-schutz.ts).
      // Frist (02.12.2026): optionales Ablaufdatum. Ohne Angabe beim Update
      // bleibt das alte stehen; ein unlesbares Datum wird gemeldet, nicht still verworfen.
      const laeuftAbNeu = laeuftAbEingabe === undefined || laeuftAbEingabe === '' ? null : normalisiereFrist(laeuftAbEingabe);
      const laeuftAbFehler = laeuftAbEingabe !== undefined && laeuftAbEingabe !== '' && !laeuftAbNeu;
      const laeuftAb = laeuftAbNeu ?? vorherLaeuftAb;
      // Luecke 1 (11.12.2026): eigener Vorlauf je Lektion, 1 bis 365 Tage.
      // Ohne Angabe beim Update bleibt der alte; ohne Frist wird keiner gespeichert.
      const vorlaufGesetzt = vorlaufEingabe !== undefined && vorlaufEingabe !== null && vorlaufEingabe !== '';
      const vorlaufNeu = vorlaufGesetzt ? leseVorlauf(vorlaufEingabe) : null;
      const vorlaufFehler = vorlaufGesetzt && vorlaufNeu === null;
      const vorlauf = laeuftAb ? (vorlaufNeu ?? vorherVorlauf) : null;
      const schutzAktiv = await schutzAn(redis);
      const lessonObj = {
        topic,
        outcome,
        what_worked,
        what_failed,
        context: ctx,
        severity,
        file_paths,
        commands,
        tags: schutzAktiv ? mitUngeprueft(tags) : tags,
        depends_on,
        // Auch hier der hergeleitete Name — sonst traegt die gespeicherte
        // Lektion selbst keinen Autor, waehrend der Kausalgraph einen hat.
        ...(autorFeld ? { author: autorFeld } : {}),
        // Karte y48oajjojklf: WER schrieb — Agent und Konto, nie der Schluessel.
        source: ermittleQuelle(),
        ...(service ? { service } : {}),
        ...(group ? { group: String(group).toLowerCase().trim() } : {}),
        visibility,
        recall_count: recallCount,
        ...(lastRecalledAt ? { last_recalled_at: lastRecalledAt } : {}),
        // Pruefspur und Ersetzungs-Verweise der Vorfassung bleiben (update-felder.ts); ein neu
        // uebergebenes gilt_ab oder `ersetzt` ueberschreibt sie weiter unten.
        ...vorherBleibt,
        // Aus welchem Projekt die Lektion stammt (projekt-bereich.ts). Nur Kennung und Repo-Name, nie ein Pfad.
        ...stempelFuer(existingRaw ? safeJsonParse<{ projekt?: unknown }>(existingRaw, {}) : null, { topic, tags, file_paths }),
        // Karte 4l030ay5xtj9 (Mads Hansen): ab wann die TATSACHE gilt —
        // etwas anderes als ts (wann sie aufgeschrieben wurde). Fehlt das
        // Feld, gilt ts. AUSDRUECKLICH KEIN Verfall: Alter im Ranking riss
        // am 19.08. alle Bench-Floors — relevante Lektionen sind oft alt.
        ...(gilt_ab && !Number.isNaN(Date.parse(String(gilt_ab)))
          ? { gilt_ab: new Date(String(gilt_ab)).toISOString() }
          : {}),
        ...(laeuftAb ? { laeuft_ab: laeuftAb } : {}),
        ...(vorlauf ? { frist_vorlauf: vorlauf } : {}),
        ...(giltFuer.angaben.length ? { gilt_fuer: giltFuer.angaben } : {}),
        ...(suchfragen?.length ? { search_questions: suchfragen } : {}),
        ...(vorherNachtraege ? { nachtraege: vorherNachtraege } : {}),
        ...(vorherAutoren ? { authors: mitAutor({ authors: vorherAutoren }, autorFeld, ermittleQuelle()) } : {}),
        ts,
        verified_at: outcome === 'success' || outcome === 'partial' ? ts : undefined,
        confidence: 1.0,
        audit_trail: auditTrail,
        version: 3,
      };
      /*
       * ── Ersetzung quer ueber Themen (Karte exa5ya3w2m0w) ────────────────
       *
       * 47 von 521 Lektionen korrigieren AUSDRUECKLICH eine fruehere unter
       * anderem Themennamen — und keine einzige war mit ihr verknuepft. Die
       * widerlegte Fassung lag gleichberechtigt daneben und konnte jederzeit
       * statt der Korrektur zurueckkommen (Mads Hansen, 20.08.: "contradictions
       * should be surfaced rather than blended" — wir mischten).
       *
       * `ersetzt` verweist auf das ALTE Thema. Beide Seiten werden markiert:
       * die neue traegt `ersetzt`, die alte `ersetzt_durch` + `ersetzt_am`.
       * Ein Verweis auf ein Thema, das nicht existiert, wird NICHT gespeichert
       * — verknuepft wird von Hand, nicht geraten.
       */
      const ersetztZiel = String(ersetzt ?? '').trim();
      let ersetztHinweis = '';
      let ersetztAltRaw: string | null = null;
      if (ersetztZiel && verdacht.length > 0) {
        // Eine markierte Lektion erreicht keine KI. Duerfte sie eine andere ersetzen, nahm EIN
        // vergifteter Schreibvorgang eine gute Lektion aus jedem Abruf (23.12.2026).
        ersetztHinweis = `⚠️ The link to \`${ersetztZiel}\` was NOT stored: a flagged lesson cannot replace another one. \`${ersetztZiel}\` stays current.`;
      } else if (ersetztZiel === topic && ersetztZiel) {
        ersetztHinweis = '⚠️ `ersetzt` points to the same topic — for a correction within one topic, an update with `grund` is enough. The link was ignored.';
      } else if (ersetztZiel) {
        ersetztAltRaw = await redis.get(`cachly:lesson:best:${ersetztZiel}`);
        if (!ersetztAltRaw) {
          ersetztHinweis = `⚠️ The lesson to replace, \`${ersetztZiel}\`, does not exist — the link was NOT stored. \`smart_recall\` shows topic names.`;
        } else if (
          safeJsonParse<{ ersetzt?: string }>(ersetztAltRaw, {}).ersetzt === topic
        ) {
          // ── Kein Ring ─────────────────────────────────────────────────
          // Gemessen 03.09.2026: von 735 Lektionen trugen ZWEI eine Kante,
          // und die zwei zeigten aufeinander — A ersetzt B, B ersetzt A.
          // Beide koennen nicht die aktuelle Fassung sein. Ein Ring ist
          // keine Reihenfolge, und die Verdraengung im Abruf haengt genau
          // an dieser Reihenfolge: sie wuerde je nach Lesepfad mal die eine
          // und mal die andere Fassung unterdruecken.
          ersetztAltRaw = null;
          ersetztHinweis = `⚠️ \`${ersetztZiel}\` already replaces \`${topic}\` — two lessons cannot replace each other. The link was NOT stored. If this version is the newer one: remove the link in \`${ersetztZiel}\` first, then set it here.`;
        } else {
          (lessonObj as Record<string, unknown>).ersetzt = ersetztZiel;
        }
      }

      // ── Der Ersetzungs-Vorschlag (Karte i3zn0u2e1kf8) ───────────────────
      // 642 Lektionen, 0 gesetzte Kanten: das Feld wird nie benutzt, wenn
      // niemand daran erinnert. NUR ein Vorschlag mit Beleg, nie Automatik —
      // eine falsche Kante verdraengt eine richtige Lektion.
      //
      // ZWEI Sperrschluessel, nicht einer (04.09.2026). Bis dahin sah der
      // Vorschlag nur die fuenf besten WORT-Treffer — und Wortueberlappung ist
      // genau das, was ein Ueberholungspaar NICHT hat: "laeuft jetzt ueber
      // TEI" ersetzt "laeuft ueber Ollama" und teilt kaum ein Wort. Von 29
      // erreichbaren Paaren kamen 2 durch das Tor.
      //
      // Der zweite Schluessel ist die gemeinsame Datei. Gemessen VOR dem Bau
      // an 735 Lektionen: 61 der 90 Korrektur-Lektionen tragen `file_paths`,
      // und der Kandidatenkreis bleibt klein (Median 1, Max 19) — er sperrt
      // also wirklich, statt alles durchzulassen. Belege in
      // `.agent/cachly/VERFAHREN-ueberholung-erkennen.md`, Stufe 1.
      let ersetzungsVorschlag = '';
      if (!ersetztZiel) {
        try {
          const zuKandidat = (h: { key: string; content: string }) => {
            const ld = safeJsonParse<{ topic?: string; what_worked?: string }>(h.content, {});
            return {
              topic: ld.topic ?? h.key.slice('cachly:lesson:best:'.length),
              what_worked: ld.what_worked,
            };
          };
          const [nachWort, nachPfad] = await Promise.all([
            keywordSearch(
              redis, ['cachly:lesson:best:*'], `${topic} ${what_worked}`.slice(0, 300), 5,
            ),
            treffeUeberDateipfad(redis, ['cachly:lesson:best:*'], file_paths ?? []),
          ]);
          const gesehen = new Set<string>();
          const naheTreffer = [...nachWort, ...nachPfad]
            .filter((h) => h.key.startsWith('cachly:lesson:best:'))
            .filter((h) => !gesehen.has(h.key) && gesehen.add(h.key))
            // Markierte Lektionen (tuersteher:verdacht) werden keinem Modell genannt (Beschluss 01.12.2026).
            .filter((h) => !istMarkiert(safeJsonParse<{ tags?: unknown }>(h.content, {})))
            .map(zuKandidat);
          ersetzungsVorschlag = schlageErsetzungVor(topic, what_worked, naheTreffer) ?? '';
        } catch { /* ein Vorschlag darf das Schreiben nie stoeren */ }
      }
      // ── Recall-Trichter: WORAN scheiterte es (Karte oy6vyq7egtkj) ──────
      // Am Schreibzeitpunkt eines Fehlschlags steht alles beisammen: das
      // Suchprotokoll (mit Schweigen), der Bestand VOR dieser Lektion (der
      // best-Key wird erst weiter unten geschrieben) und das Thema. Die
      // Zuordnung ist Heuristik; die VERTEILUNG ueber viele Sessions ist
      // die Zahl, um die es geht — brain_metrics zeigt sie.
      if (outcome === 'failure') {
        try {
          const suchenRoh = await redis.lrange(kontoSchluessel(redis, suchProtokollSchluessel(instance_id)), 0, 199);
          const suchen = suchenRoh
            .map((z) => safeJsonParse<TrichterSuche>(z, { ts: '', frage: '', geliefert: [] }))
            .filter((s) => s.ts !== '');
          const kandidaten = (await keywordSearch(
            redis, ['cachly:lesson:best:*'], `${topic} ${what_failed || what_worked}`.slice(0, 300), 5,
          ) as Array<{ key: string; content: string }>)
            .filter((h) => h.key.startsWith('cachly:lesson:best:'))
            .map((h) => {
              const ld = safeJsonParse<{ topic?: string; what_worked?: string }>(h.content, {});
              return { topic: ld.topic ?? h.key.slice('cachly:lesson:best:'.length), what_worked: ld.what_worked };
            });
          const klasse = klassifiziereFehlschlag(topic, String(what_failed || ''), suchen, kandidaten);
          await redis.hincrby(trichterSchluessel(instance_id), klasse, 1);
        } catch { /* eine Messzeile stoppt nie das Schreiben */ }
      }

      // ── Entscheidungs-Gedaechtnis (WOW #2, Karte a3d59bbfcf52) ─────────
      // Abgeleitet beim Schreiben, nie geraten: nur woertliche
      // "entschieden gegen X"-Formen werden zur Entscheidung. Der Recall
      // zeigt sie als eigene Zeile — ein Kollege, der dabei war.
      const entscheidung = leiteEntscheidungAb(
        [what_worked, what_failed, rohCtx].filter(Boolean).join(' ').slice(0, 2000),
      );
      if (entscheidung) (lessonObj as Record<string, unknown>).entscheidung = entscheidung;
      // Schreibbeleg: nachpruefbar statt geglaubt — der Stop-Hook gleicht ihn ab.
      const beleg = belegFuer(topic, ts, what_worked);
      (lessonObj as Record<string, unknown>).beleg = beleg;

      const lesson = JSON.stringify(lessonObj);

      // Metric 1 (time-to-first-recall): mark the moment the Brain first gained
      // knowledge. SET NX so only the very first learn wins. Fire-and-forget.
      redis.set(`cachly:stats:born_at:${instance_id}`, ts, 'EX', 365 * 86400, 'NX').catch(() => {});

      // Update best key for success/partial; for failure only update if no success exists
      let bestGeschrieben = false;
      if (outcome === 'success' || outcome === 'partial' || !existingRaw) {
        await tauscheOderNeu(redis, `cachly:lesson:best:${topic}`, existingRaw ?? null, lesson);
        bestGeschrieben = true;
      }
      // Erst danach: eine verlorene Runde hinterlaesst keine Vorfassung.
      await merkeVorfassung(redis, topic, lesson);
      if (schutzAktiv && bestGeschrieben) await vormerken(redis, topic);
      // Neuer Text: Klartext-Zusammenfassung des alten Textes weg (beide Schluesselformen).
      if (bestGeschrieben && existingRaw) await loescheKlartextSchicht(redis, topic);

      // Die ALTE Seite der Ersetzung markieren — erst wenn die neue wirklich
      // im Bestand liegt. Der Abruf verdraengt sie dann und nennt die
      // Nachfolgerin; recall_best_solution zeigt ein lautes Banner.
      let ersetztAltNeu: Record<string, unknown> | undefined;
      if (ersetztAltRaw && bestGeschrieben) {
        try {
          const neu = await aendereEintrag<Record<string, unknown>>(redis, `cachly:lesson:best:${ersetztZiel}`, ersetztAltRaw, (alt) => ({
            ...alt,
            ersetzt_durch: topic,
            // Karte 4l030ay5xtj9: die Tatsache der alten Fassung ENDET, wenn
            // die Korrektur eintrifft — gilt_bis ist ihr Ablaufdatum.
            gilt_bis: ts,
            ersetzt_am: ts,
            // Karte rekvh30prcet: das Warum wandert MIT auf die alte Seite.
            // Wer die alte Fassung trifft, liest in einer Zeile, warum sie
            // fiel — statt einem Verweis blind zu folgen. Ohne grund bleibt
            // das Feld leer und der Abruf sagt 'Grund nicht erfasst'.
            ...(warumZeile ? { ersetzt_grund: warumZeile.slice(0, 200) } : {}),
          }));
          if (neu) ersetztAltNeu = neu;
        } catch { /* kaputtes JSON repariert brain_doctor, nicht dieser Pfad */ }
      }

      // Der stehende Wortindex kennt die neue Lektion noch nicht.
      //
      // Ohne diese Zeile waere sie bis zu eine Minute lang nicht auffindbar —
      // und genau der Fall "gerade gelernt, sofort gesucht" ist der, bei dem
      // ein Gedaechtnis sich beweisen muss. Der Index wird beim naechsten
      // Recall neu gebaut, nicht hier: Lernen soll nicht auf das Bauen warten.
      if (bestGeschrieben) await meldeBestandsAenderung(redis);

      // Auch der Prompt-Hook kennt sie noch nicht: er liest den Bestand von der
      // Platte und frischt ihn erst nach seiner Frist auf, bei grossen Brains
      // nach 10 min (bestand-datei.ts, Probe mit Codex 05.12.2026). Nur lokal:
      // im Fernbetrieb laege die Datei auf dem Server, nicht beim Hook.
      if (bestGeschrieben && !istMehrmandant()) {
        trageInBestandEin(instance_id, [lessonObj as EinblendLektion, ...(ersetztAltNeu ? [ersetztAltNeu as EinblendLektion] : [])]);
      }

      // ── Vektor fuer den Bedeutungsabgleich ─────────────────────────────────
      //
      // Wird beim Schreiben berechnet, nicht beim Suchen. Der Grund steht in
      // Zahlen: die Einbettung kostet rund 280 ms Netz. Einmal je Lektion ist
      // das nichts, bei jeder Frage waere es der halbe Gewinn.
      //
      // Bewusst NICHT abgewartet: wer eine Lektion speichert, soll nicht auf
      // einen fremden Dienst warten. Faellt die Einbettung aus, fehlt der
      // Vektor — und der Bedeutungsabgleich uebergeht diese eine Lektion still.
      // Das ist der Preis dafuer, dass Lernen immer funktioniert, auch ohne
      // Netz. Wie viele Lektionen einen Vektor haben, meldet brain_doctor.
      //
      // Eine Ausnahme mit Frist (14.10.2026, Abhakliste 4.4 Weg a): die
      // Antwort wartet hoechstens DOPPEL_WARTE_MS auf die Doppelungs-Pruefung,
      // die direkt hinter dem Volltext-Vektor laeuft. Faellt der Dienst aus,
      // kommt die Antwort sofort (doppelFertig(KEINE_NACHBARN) im Fehlerpfad).
      let doppelFertig: (k: NachbarErgebnis) => void = () => { /* ohne Pruefung */ };
      const doppelPruefung = new Promise<NachbarErgebnis>((fertig) => { doppelFertig = fertig; });
      if (!(bestGeschrieben && hasEmbedProvider())) doppelFertig(KEINE_NACHBARN);
      if (bestGeschrieben && hasEmbedProvider()) {
        // Der Vermerk entsteht SYNCHRON, vor dem fire-and-forget-Block
        // (0.10.149, Standalone-Beweis 02.09.2026): Die Heilung von
        // adjacent-2 blieb bei 72 % stehen, weil Lektionen, deren
        // async-Block der Prozess-Tod nie erreichte, auch keinen
        // write-ahead-Vermerk hatten — unvermerkt heisst unheilbar.
        // Ab hier gilt: gespeicherte Lektion => Vermerk steht, bis der
        // Vektor nachweislich geschrieben ist (srem im Erfolgspfad).
        await Promise.all([
          redis.sadd(VEK_NACHTRAG, topic).catch(() => { /* still */ }),
          // Dasselbe fuer Namens- und Zweit-Vektor (21.10.2026, LongMemEval-Probe):
          // ohne Vermerk fehlten sie nach einem Aussetzer fuer immer.
          redis.sadd(NAME_VEKTOR_NACHTRAG, topic).catch(() => { /* still */ }),
          ...(EMBED_PROVIDER === 'cachly' || EMBED_PROVIDER === 'ollama'
            ? [redis.sadd(ZWEIT_VEKTOR_NACHTRAG, topic).catch(() => { /* still */ })]
            : []),
        ]);
        // Solange dieser Block laeuft, ueberspringt der Nachtrag das Thema
        // (laufendeSchreibungen, am Modulende): der Vermerk steht nur, weil die
        // eigene Einbettung noch wartet.
        const laufend = laufendeSchreibungen(redis);
        laufend.add(topic);
        void (async () => {
          const gelesen = safeJsonParse(lesson, {} as Record<string, unknown>);
          let zweitFertig: Promise<void> = Promise.resolve();
          try {
            // geduld 'lang': dieser Block ist fire-and-forget — hier darf der
            // Client ein 429-Fenster absitzen und Netz-Blips wiederholen,
            // statt die Lektion dauerhaft ohne Vektor zu lassen (Beleg
            // 26.08.2026: ein einzelnes "fetch failed" im LoCoMo-Smoke).
            // Der Vermerk steht bereits — SYNCHRON gesetzt, bevor dieser
            // Block ueberhaupt eingeplant wurde (siehe oben). Nach Erfolg
            // wird er ausgetragen.
            const v = await computeEmbedding(textFuerVektor(gelesen), { geduld: 'lang' });
            if (v?.length) {
              await redis.set(`${VEKTOR_PRAEFIX}${topic}`, packe(v));
              await redis.srem(VEK_NACHTRAG, topic).catch(() => { /* still */ });
              // Moegliche Doppelung einer aelteren Lektion (doppel-kandidat.ts,
              // Abhakliste 4.4): gleich hier, denn die Antwort wartet mit
              // Frist darauf (DOPPEL_WARTE_MS). Vermerkt wird in jedem Fall.
              doppelFertig(await pruefeNachbarn(redis, { ...gelesen, topic }, v, bestaendeFuer(redis).vektor));
            } else {
              doppelFertig(KEINE_NACHBARN);
            }
            // Das Zweitmerkmal (rangfolge-stellschrauben.ts): derselbe Text
            // durch ZWEIT_MODELL, eigener Schluesselraum. Nur die Anbieter
            // cachly/ollama koennen ein abweichendes Modell anfragen — bei
            // allen anderen bleibt vec2 leer, und der Lesepfad laesst das
            // Merkmal wegen ZWEIT_MINDESTDECKUNG von selbst aus. Ein Fehler
            // hier kostet nur das Zweitmerkmal, nie den Erstvektor.
            //
            // NEBEN dem Namens-Vektor, nicht davor (05.11.2026): vec2 rechnet
            // oft ein anderer Dienst (Ollama statt TEI). Beim BEAM-Einlesen
            // auf node-4 standen nach 11 Minuten 221 vec, 26 vec2 und 0
            // Namens-Vektoren — jeder Namens-Vektor wartete auf das langsame
            // vec2 seiner Lektion, waehrend TEI frei war.
            if (EMBED_PROVIDER === 'cachly' || EMBED_PROVIDER === 'ollama') {
              zweitFertig = (async () => {
                try {
                  const v2 = await computeEmbedding(textFuerVektor(gelesen), { geduld: 'lang', modell: ZWEIT_MODELL });
                  if (v2?.length) {
                    await redis.set(`${ZWEIT_VEKTOR_PRAEFIX}${topic}`, packe(v2));
                    await redis.srem(ZWEIT_VEKTOR_NACHTRAG, topic).catch(() => { /* still */ });
                  }
                } catch (e) {
                  // Selbstheilend: der Vermerk in ZWEIT_VEKTOR_NACHTRAG bleibt
                  // stehen, heileVektorNachtrag holt den Vektor beim naechsten
                  // Schreiben oder Lesen nach. Der GRUND wird seit 05.11.2026
                  // vermerkt: in BEAM-Messung 4 fehlten 75 von 133 vec2, und
                  // nirgends stand, warum.
                  await meldeUndVermerke(redis, OHNE_SCHREIBVEKTOR,
                    `second vector not written (${EMBED_PROVIDER}, ${ZWEIT_MODELL}): ${fehlerText(e)}`
                    + ' - the lesson is saved, the backfill adds it later.');
                }
              })();
            }
          } catch (e) {
            doppelFertig(KEINE_NACHBARN);
            // Kein Vektor ist besser als keine Lektion — aber der GRUND darf
            // nicht verlorengehen. Vor dem 22.08.2026 stand hier ein leeres
            // catch, und drei Kundeninstanzen hatten Lektionen ohne Vektoren,
            // ohne dass irgendwo stand, warum (siehe OHNE_SCHREIBVEKTOR).
            // Seit 26.08. DAUERHAFT vermerkt (Karte hcg8neyut0kd): meldeEinmal
            // lebte nur im Prozess-Speicher — nach jedem Neustart war der
            // Grund weg, und brain_doctor zaehlte Luecken ohne Warum.
            // Karte hcg8neyut0kd Teil (c): das Thema wird ZUERST vermerkt
            // (der Nachtrag ist wichtiger als die Meldung — wirft die
            // Meldung, darf der Vermerk nicht mit ihr sterben) und beim
            // naechsten Schreiben nachgebettet. Vorher blieb die Luecke
            // fuer immer (drei Kundeninstanzen, monatelang).
            await redis.sadd(VEK_NACHTRAG, topic).catch(() => { /* still */ });
            await meldeUndVermerke(redis, OHNE_SCHREIBVEKTOR,
              `lesson vector not written (${EMBED_PROVIDER}): ${fehlerText(e)}`
              + ' - the lesson is saved; search by meaning skips it until the backfill adds the vector.');
          }

          // Der Themenname als eigene Sicht.
          //
          // Er ist kurz und frageaehnlich; eine 60-Zeichen-Frage gegen 60
          // Zeichen zu halten ist symmetrisch, gegen 1376 Zeichen Volltext
          // nicht. Der Sortierer bewertet beide getrennt (naeheText 1,0,
          // naeheThema 0,6). Bis zum 20.08.2026 gab es diese Vektoren nur im
          // Messstand — deshalb war rangfolge.ts auch nie verdrahtet.
          // Ein Thema nur aus Trennzeichen ("--", "::") hat keinen Namenstext.
          // Dann gibt es nichts einzubetten — und auch nichts nachzuholen.
          const namensText = textFuerNamensVektor(topic);
          try {
            if (!namensText) {
              await redis.srem(NAME_VEKTOR_NACHTRAG, topic).catch(() => { /* still */ });
            } else {
              const nv = await computeEmbedding(namensText, { geduld: 'lang' });
              if (nv?.length) {
                await redis.set(`${NAME_VEKTOR_PRAEFIX}${topic}`, packe(nv));
                await redis.srem(NAME_VEKTOR_NACHTRAG, topic).catch(() => { /* still */ });
              }
            }
          } catch (e) {
            await meldeUndVermerke(redis, OHNE_SCHREIBVEKTOR,
              `topic-name vector not written (${EMBED_PROVIDER}): ${fehlerText(e)}`
              + ' - the lesson itself is saved.');
          }

          // Die zweite Tuer: woertliche Fehlertexte als eigene Eingaenge.
          //
          // Gemessen am 20.08.2026 an 499 Lektionen mit zwei unabhaengigen
          // 100-Fragen-Saetzen: von fuenf ausprobierten Tuerarten traegt genau
          // DIESE eine. Erstsatz und Uebersetzung brachten null, der Themenname
          // steckt schon im Sortierer. Volle Zahlen und Gegenproben stehen in
          // .agent/cachly/tor0-tor1-ergebnis.md.
          //
          // Genau wie der Vektor: nicht abgewartet, Fehler verschluckt. Eine
          // Lektion muss auch ohne Netz gespeichert werden koennen.
          try {
            await schreibeEingaenge(redis, topic, gelesen, (t) => computeEmbedding(t, { geduld: 'lang' }));
          } catch (e) {
            await meldeUndVermerke(redis, OHNE_SCHREIBVEKTOR,
              `entry points not written (${EMBED_PROVIDER}): ${fehlerText(e)}`
              + ' - the lesson itself is saved.');
          }

          // ── Der Nachtrag (Karte hcg8neyut0kd Teil c, seit 02.09.2026 als
          // eigene Funktion, damit auch der LESEpfad heilt) ─────────────────
          // Erst wenn auch vec2 dieser Lektion fertig ist: solange laeuft der
          // Block, und der Nachtrag anderer ueberspringt sie.
          await zweitFertig;
          await heileVektorNachtrag(redis, topic, 3);
          // Ohne Vektor keine Pruefung — die Antwort soll dann nicht bis zur Frist warten.
          doppelFertig(KEINE_NACHBARN);
        })().finally(() => laufend.delete(topic));
      }

      // Track in decision log for session replay
      try {
        const dlKey = kontoSchluessel(redis, 'cachly:session:decision-log');
        // sid: das session_end einer Nachbarsitzung laesst diese Zeile liegen (sitzungs-kennung.ts).
        const dlEntry = JSON.stringify({ ts, topic, outcome, what_worked: what_worked.slice(0, 120), sid: sitzungsKennung() });
        await redis.rpush(dlKey, dlEntry);
        await redis.ltrim(dlKey, -50, -1);
      } catch { /* non-critical */ }

      // ── Layer 1+2: CKG update (Causal Knowledge Graph + Belief Update Engine) ──
      // BUE: Bayesian confidence, contradiction detection, second-degree propagation, decay
      let beliefConflict: string | null = null;
      try {
        const conceptId = ckgSlug(topic);
        const domain = topic.split(':')[0] ?? 'unknown';
        const conceptType = domain; // fix, debug, deploy, infra, api, etc.

        // Upsert concept node
        await ckgUpsertNode(redis, conceptId, domain, conceptType);

        // Tag co-occurrence edges
        for (const tag of tags) {
          const tagId = ckgSlug(`tag:${tag}`);
          await ckgUpsertNode(redis, tagId, 'tag', 'tag');
          await ckgUpdateEdge(redis, conceptId, 'co-occurs', tagId, outcome === 'success', outcome === 'partial');
        }

        // depends_on → requires edges (structural, always confidence 1.0 direction)
        for (const dep of depends_on) {
          const depId = ckgSlug(dep);
          await ckgUpdateEdge(redis, conceptId, 'requires', depId, true);
        }

        // fixes edge: if category=fix and outcome=success, link to problem concept
        if ((domain === 'fix' || domain === 'debug') && (outcome === 'success' || outcome === 'partial')) {
          const problemText = what_failed || ctx || '';
          const problemConcept = problemText ? extractProblemConcept(problemText) : null;
          if (problemConcept) {
            const problemId = ckgSlug(`problem:${problemConcept}`);
            await ckgUpsertNode(redis, problemId, 'problem', 'problem');
            await ckgUpdateEdge(redis, conceptId, 'fixes', problemId, outcome === 'success', outcome === 'partial');
          }
        }

        // causes edge: if outcome=failure, link topic concept to the problem context
        if (outcome === 'failure' && (what_failed || what_worked)) {
          const causeText = what_failed || what_worked;
          const causeConcept = extractProblemConcept(causeText);
          if (causeConcept) {
            const causeId = ckgSlug(`cause:${causeConcept}`);
            await ckgUpsertNode(redis, causeId, 'cause', 'cause');
            await ckgUpdateEdge(redis, conceptId, 'causes', causeId, false);
          }
        }

        // ── BUE: Contradiction detection ──────────────────────────────────────
        // If this topic previously had a confirmed 'fixes' edge (confidence > 0.7)
        // and now outcome=failure → flag belief_conflict
        if (outcome === 'failure') {
          const existingEdgeKeys = await redis.smembers(`cachly:ckg:idx:from:${conceptId}`);
          const edgeRaws = existingEdgeKeys.length > 0
            ? await redis.mget(...existingEdgeKeys).catch(() => [] as Array<string | null>)
            : [];
          for (const er of edgeRaws) {
            if (!er) continue;
            const existEdge = safeJsonParse<CKGEdge | null>(er, null);
            if (!existEdge) continue;
            if (existEdge.edgeType === 'fixes' && existEdge.confidence > 0.7 && existEdge.trials >= 3) {
              beliefConflict = `⚠️ **belief_conflict** on \`${topic}\`: previously confirmed fix (confidence ${existEdge.confidence.toFixed(2)}, n=${existEdge.trials}) now reports failure. Both beliefs retained as \`contested\`. Use \`brain_resolve_conflict(instance_id="...", topic="${topic}", winner="success"|"failure")\` to arbitrate, or \`ckg_inspect(concept="${conceptId}")\` to review.`;
              // Store conflict marker — records WHICH agent reported the contradiction
              // so multi-agent arbitration can show both sides (Move 4).
              const conflictKey = `cachly:ckg:conflict:${conceptId}`;
              await redis.set(conflictKey, JSON.stringify({
                topic,
                concept_id: conceptId,
                detected_at: new Date().toISOString(),
                fix_confidence: existEdge.confidence,
                fix_trials: existEdge.trials,
                failure_outcome: outcome,
                reported_by: autorFeld || 'unknown',
                what_failed: what_failed || '',
                resolved: false,
              }), 'EX', 60 * 60 * 24 * 90);
              // Auto-trigger MADC deliberation in background — never blocks learn_from_attempts
              // Note: fire-and-forget; madc_deliberate is handled elsewhere in the switch
              // (conflict marker stored above — no warm-up call needed)
            }
          }
        }

        // ── BUE: Second-degree propagation ────────────────────────────────────
        // When a 'fixes' edge gets stronger, boost co-occurring second-degree edges slightly
        if (outcome === 'success' && (domain === 'fix' || domain === 'debug')) {
          const fromEdgeKeys = await redis.smembers(`cachly:ckg:idx:from:${conceptId}`);
          for (const ek of fromEdgeKeys.slice(0, 10)) {
            const er = await redis.get(ek);
            if (!er) continue;
            const e2 = safeJsonParse<CKGEdge | null>(er, null);
            if (!e2) continue;
            if (e2.edgeType !== 'fixes') continue;
            // Boost second-degree: edges from e2.to get a small fractional success
            const secondKeys = await redis.smembers(`cachly:ckg:idx:from:${e2.to}`);
            for (const sk of secondKeys.slice(0, 5)) {
              const sr = await redis.get(sk);
              if (!sr) continue;
              const se = safeJsonParse<CKGEdge | null>(sr, null);
              if (!se) continue;
              if (se.edgeType !== 'co-occurs') continue;
              // Add 0.1 fractional success (second-degree signal)
              se.successes = (se.successes || 0) + 0.1;
              se.trials = (se.trials || 0) + 0.1;
              se.confidence = (se.successes + 1) / (se.trials + 2);
              se.last_updated = new Date().toISOString();
              await redis.set(sk, JSON.stringify(se));
            }
          }
        }

        // ── BUE: Stale edge decay ─────────────────────────────────────────────
        // Edges older than 90 days with < 3 trials decay by 10% confidence.
        // Only run probabilistically (1% of calls) to avoid per-call overhead.
        if (Math.random() < 0.01) {
          const decayCutoff = Date.now() - 90 * 24 * 60 * 60 * 1000;
          const fromEdgeKeys = await redis.smembers(`cachly:ckg:idx:from:${conceptId}`);
          for (const ek of fromEdgeKeys) {
            const er = await redis.get(ek);
            if (!er) continue;
            const de = safeJsonParse<CKGEdge | null>(er, null);
            if (!de) continue;
            if (de.trials < 3 && de.last_updated && new Date(de.last_updated).getTime() < decayCutoff) {
              de.confidence = de.confidence * 0.9;
              de.last_updated = new Date().toISOString();
              await redis.set(ek, JSON.stringify(de));
            }
          }
        }
      } catch { /* CKG updates are non-critical */ }

      // ── Phase 3A: People + File nodes in knowledge graph ──────────────────────
      // Builds the "who knows what" map automatically from author + file_paths.
      // Person → authored → Concept edges power brain_who_knows queries.
      //
      // Seit dem 19.08.2026 steht hier autorFeld statt author: der Name wird
      // aus git hergeleitet, wenn der Aufrufer keinen mitschickt. Vorher blieb
      // dieser ganze Block bei zwei Fuenfteln aller Lektionen ungenutzt — und
      // damit brain_who_knows leer.
      if (autorFeld) {
        // Agent activity registry (Move 4): track which agents are actively
        // writing to this Brain, keyed by author, with a 1h TTL. Powers
        // brain_conflicts' "who is live" view and multi-agent arbitration.
        const aktivSchluessel = kontoSchluessel(redis, `cachly:agents:active:${autorFeld}`);
        redis.set(
          aktivSchluessel,
          JSON.stringify({ author: autorFeld, last_topic: topic, last_outcome: outcome, ts: new Date().toISOString() }),
          'EX', 60 * 60,
        ).catch(() => {});
        try {
          const domain = topic.split(':')[0] ?? 'unknown';
          const personId = await ckgUpsertPersonNode(redis, nurMensch(autorFeld), domain);
          const conceptId = ckgSlug(topic);
          await ckgUpdateEdge(redis, personId, 'authored', conceptId, outcome === 'success', outcome === 'partial');
          for (const fp of file_paths.slice(0, 8)) {
            const fileId = await ckgUpsertFileNode(redis, fp);
            await ckgUpdateEdge(redis, personId, 'touched', fileId, true);
            // Phase 3: link this author to everyone else who touched the same file.
            await ckgRecordCollaboration(redis, fileId, personId);
          }
        } catch { /* non-critical */ }
      }

      // ── Phase 3: Service/System nodes ─────────────────────────────────────────
      // When a lesson names the service/system it concerns (e.g. "prometheus",
      // "cachly-web"), wire it into the graph: person→operates→service,
      // concept→affects→service, file→runs_in→service. This is what lets
      // brain_service_map answer "who owns X and what's gone wrong with X before".
      if (service && typeof service === 'string' && service.trim()) {
        try {
          const domain = topic.split(':')[0] ?? 'unknown';
          const kind = service_kind === 'system' ? 'system' : 'service';
          const serviceId = await ckgUpsertServiceNode(redis, service.trim(), domain, kind);
          const conceptId = ckgSlug(topic);
          // concept → affects → service (outcome decides edge confidence)
          await ckgUpdateEdge(redis, conceptId, 'affects', serviceId, outcome === 'success', outcome === 'partial');
          if (autorFeld) {
            const personId = `person:${ckgSlug(nurMensch(autorFeld))}`;
            await ckgUpdateEdge(redis, personId, 'operates', serviceId, true);
          }
          for (const fp of file_paths.slice(0, 8)) {
            const fileId = `file:${ckgSlug(fp)}`;
            await ckgUpdateEdge(redis, fileId, 'runs_in', serviceId, true);
          }
        } catch { /* non-critical */ }
      }

      // ── Ambient team propagation: if author is set + outcome is success,
      // auto-store as a team lesson so knowledge is shared without a separate
      // team_learn call. Tags gain 'team'; the lesson is attributed to the author.
      // This makes team knowledge sharing the default, not the opt-in.
      if (teamweit && autorFeld && (outcome === 'success' || outcome === 'partial')) {
        const teamLesson = {
          topic, outcome, what_worked,
          what_failed: what_failed ?? '',
          severity,
          author: autorFeld,
          file_paths,
          commands,
          tags: [...new Set([...tags, 'team'])],
          timestamp: new Date().toISOString(),
          recall_count: 0,
          version: 2,
          auto_propagated: true,
        };
        merkeVorfassung(redis, topic, JSON.stringify(teamLesson)).catch(() => {});
      }

      const emoji = outcome === 'success' ? '✅' : outcome === 'partial' ? '⚠️' : '❌';
      const sevEmoji = severity === 'critical' ? '🔴' : severity === 'major' ? '🟡' : '🟢';
      const action = isUpdate ? 'updated' : 'stored';
      // Weg a (4.4): hoechstens DOPPEL_WARTE_MS auf die Pruefung im Hintergrund.
      const nachbarErgebnis = (await mitFrist(doppelPruefung)) ?? KEINE_NACHBARN;
      const doppelung = nachbarErgebnis.doppel;
      // Hat ein Mensch eine fruehere Lektion dieses Namens zurueckgezogen, steht
      // sein Grund hier — sonst kommt derselbe Irrtum still zurueck.
      const lernZurueck = await leseZurueckgezogen(redis, topic);
      return [
        `${emoji} **Lesson ${action}:** \`${topic}\` (${outcome}) ${sevEmoji} ${severity} · receipt: \`${beleg}\``,
        geschwaerzt.funde.length
          ? `🔒 **${geschwaerzt.funde.length} secret(s) redacted** before saving (${geschwaerzt.funde.join('; ')}). The value is not in the Brain — refer to where it lives instead (e.g. an Infisical path or a variable name).`
          : '',
        personendatenHinweis(personen.arten),
        verdachtsWarnung(verdacht),
        beliefConflict ?? '',
        lernZurueck ? ruecknahmeWarnung(lernZurueck) : '',
        ``,
        `**What worked:** ${what_worked}`,
        what_failed ? `**What failed:** ${what_failed}` : '',
        ctx ? `**Context:** ${ctx}` : '',
        file_paths.length > 0 ? `**Files:** ${file_paths.map(f => `\`${f}\``).join(', ')}` : '',
        commands.length > 0 ? `**Commands:** ${commands.map(c => `\`${c}\``).join(', ')}` : '',
        tags.length > 0 ? `**Tags:** ${tags.map(t => `#${t}`).join(' ')}` : '',
        ``,
        isUpdate
          ? `♻️ Updated (recall count: ${recallCount} · audit entries: ${auditTrail.length})`
          : `💡 Recall later with \`recall_best_solution(topic="${topic}")\``,
        visibility === 'private'
          ? `🔒 Private — kept out of \`team_recall\` and out of teammates' recall`
          : group
            ? `👥 Group \`${group}\` only — teammates outside the group don't see it`
            : (autorFeld && (outcome === 'success' || outcome === 'partial'))
              ? `👥 Auto-shared with team (by _${autorFeld}_${herkunft.quelle !== 'uebergeben' ? ` · from ${herkunft.quelle}` : ''}) — visible in \`team_recall\``
              : '',
        autorTipp ?? '',
        depends_on.length > 0
          ? `🔗 Depends on: ${depends_on.map(d => `\`${d}\``).join(', ')} → trace with \`trace_dependency\``
          : '',
        ersetzungsVorschlag,
        doppelHinweis(doppelung, ersetzungsVorschlag),
        ersetztZiel ? '' : nahHinweis(nachbarErgebnis.nahe, ersetzungsVorschlag + doppelHinweis(doppelung, ersetzungsVorschlag)),
        giltFuer.angaben.length
          ? `📦 Applies to ${giltFuer.angaben.map((a) => `\`${a}\``).join(', ')}${giltFuer.uebernommen ? ' (carried over from the previous version)' : ''} — if the project does not match, the lesson ranks last in recall and is marked.`
          : '',
        // Nur melden, was im Bestand liegt: failure nach success schreibt best:* nicht neu.
        suchfragen?.length && bestGeschrieben ? `Search questions: ${suchfragen.length} stored.` : '',
        ...giltFuer.fehler.map((f) => `⚠️ gilt_fuer not stored, ${f}. Format: package@range, for example next@<15 or python:fastapi@>=0.100 <0.110.`),
        ersetztAltRaw && bestGeschrieben
          ? warumZeile
            ? `↷ Replaces \`${ersetztZiel}\` — recall hides the old version and names its successor with the reason.`
            : `↷ Replaces \`${ersetztZiel}\` — recall hides the old version and names its successor. Without \`grund\` it says 'No reason recorded' — one line (why the old one was wrong) makes the link checkable.`
          : ersetztHinweis,
        ...templateWarnings,
        ...contradictionWarning,
        // Titel gegen Text (02.12.2026): gilt fuer Anlegen UND Update; gespeichert wird in jedem Fall.
        titelWiderspruchWarnung(topic, what_worked),
        laeuftAbNeu ? `⏰ Deadline stored: expires on ${laeuftAbNeu} — session_start lists it at the top during the last ${vorlauf ?? FRIST_VORLAUF_TAGE} days.` : '',
        vorlaufFehler ? `⚠️ frist_vorlauf not stored: "${String(vorlaufEingabe)}" is not a whole number of days from ${FRIST_VORLAUF_MIN} to ${FRIST_VORLAUF_MAX}.` : '',
        vorlaufNeu && !laeuftAb ? `⚠️ frist_vorlauf not stored: it needs laeuft_ab.` : '',
        laeuftAbFehler ? `⚠️ laeuft_ab not stored: "${String(laeuftAbEingabe)}" is not a date. Format: 2026-12-31.` : '',
        ...iWasWrongWarning,
        // Karte 2bfm7dyvjmeh: sichtbar machen, dass hier etwas am Text
        // ergaenzt wurde. Eine stille Aenderung an fremden Worten waere
        // genau die Sorte Hilfe, die niemand bestellt hat.
        datiert > 0
          ? `🗓️ ${datiert} relative time reference${datiert === 1 ? '' : 's'} dated (e.g. "yesterday" → "yesterday (${new Date(jetzt.getTime() - 864e5).toISOString().slice(0, 10)})") — the original text stays unchanged, the date stands next to it.`
          : '',
        // GROW-044: Die 100-Zeichen-Regel wird geprueft, nicht geglaubt.
        // Das Briefing der naechsten Sitzung zeigt je Lektion rund 100
        // Zeichen; am 16.08.2026 stand die gesuchte Adresse an Zeichen 323,
        // die Lektion war eingeblendet und der Fehler passierte trotzdem.
        // Hinweis statt Ablehnung: es gibt Lektionen ohne harte Zahl, und eine
        // abgelehnte Lektion ist immer schlechter als eine unscharfe.
        vorspannHinweis(what_worked) ?? '',
        // Rueckfall-Hinweis (rueckfall.ts): nur nach Erfolg und nur fuer Arten,
        // deren Wiederkehr an zwei unabhaengigen Datensaetzen belegt ist.
        rueckfallHinweis({ outcome, topic, what_worked, what_failed, file_paths }),
        // Was zur Reparatur gehoerte (rueckfall.ts dazuHinweis): nur, wenn
        // die belegte Dateisorte unter den genannten Dateien fehlt.
        dazuHinweis({ outcome, topic, what_worked, what_failed, file_paths }),
        // Ganz am Ende: Solange der Test-Schluessel gilt, haengt das Brain an keinem Konto.
        // Bei 10, 25 und 45 aktiven Lektionen: ein Satz zur Sicherung (gratis-grenze.ts).
        aktiveVorher !== null ? sicherungsHinweis(resolveApiKey(), aktiveVorher + 1) : '',
        // Bei 80 % der Free-Grenze: transparente Info, kein Druck (gratis-grenze.ts).
        aktiveVorher !== null && freeTarif ? gratisInfoHinweis(aktiveVorher + 1) : '',
        uebernahmeNotiz(resolveApiKey()),
      ].filter(l => l !== '').join('\n');
    }

    /**
     * ══ Die Wirkungsspur ═══════════════════════════════════════════════════
     *
     * Das Feld, das dem Produkt bis zum 23.08.2026 gefehlt hat. Alle
     * Kennzahlen zaehlten ANZEIGEN — `recall_count` heisst "wurde
     * ausgegeben", die ROI-Stunden waren Anzeigen mal einer Schaetzung,
     * `team_confirm` sagt nur, dass jemand die Lektion allgemein gut findet.
     *
     * Nirgends stand: DIESE Lektion hat GENAU DIESE Frage beantwortet.
     *
     * Ohne dieses Paar bleibt jedes Gewicht der Rangfolge eine Abtastung auf
     * 100 handgeschriebenen Fragen. Mit ihm wird es lernbar.
     *
     * Angehaengt, nie ueberschrieben: das hier sind Trainingsdaten.
     */
    /*
     * ── „Ich habe nachgeprueft" ────────────────────────────────────────
     *
     * Die Gegenrichtung zu „Lesen ist kein Pruefen" (0.10.165). Dort wurde
     * entfernt, dass ein Abruf `verified_at` setzt — richtig, aber halb: seither
     * liess sich das Feld NUR NOCH beim Schreiben setzen. Jede Lektion verfiel
     * unaufhaltsam, und der einzige Ausweg war ein vollstaendiger Neuschrieb
     * mit `grund`, also eine Begruendung fuer eine Aenderung, die keine ist.
     *
     * Der Server fuehrt den gespeicherten Befehl NIEMALS selbst aus. Er nimmt
     * nur das Ergebnis entgegen, das jemand mitbringt, der ohnehin Rechte auf
     * der betreffenden Maschine hat. Ein Befehl, den ein Server aus einem
     * geteilten Speicher heraus ausfuehrt, ist eine Hintertuer.
     */
    case 'lesson_verified': {
      const { instance_id } = args as { instance_id: string };
      const redis = await getConnection(instance_id);
      const jetzt = new Date().toISOString();

      // Befehl und Befund landen als Text in der Lektion: Geheimnisse schwaerzen, Verdacht markieren
      // (schreibtor.ts).
      const meldung = args as Pruefmeldung;
      const tor = fuerEigenenSpeicher({ geprueft_mit: meldung.geprueft_mit, befund: meldung.befund }, await holePersonendatenArten(instance_id, apiFetch));
      const geprueft = pruefeMeldung({ ...meldung, ...tor.felder }, jetzt);
      if (!geprueft.ok) {
        return [
          `⚠️ ${geprueft.grund}`,
          '',
          'Example:',
          '```',
          'lesson_verified(topic="deploy:bau-hero-node1", haelt=true,',
          '  geprueft_mit="curl -s http://127.0.0.1:3220/bereit")',
          '```',
          'With haelt=false, add `befund`: what did you see instead?',
        ].join('\n');
      }
      const eintrag = geprueft.eintrag;

      const schluessel = `cachly:lesson:best:${eintrag.topic}`;
      const roh = await redis.get(schluessel);
      if (!roh) {
        return `📭 No lesson \`${eintrag.topic}\`, nothing to verify. `
          + 'Typo in the topic name?';
      }
      const lektion = safeJsonParse<Record<string, unknown>>(roh, {});
      const neu = wendeAn(lektion, eintrag);
      const geprueftNeu = tor.verdacht.length ? { ...neu, tags: markiert(neu.tags, tor.verdacht) } : neu;
      await redis.set(schluessel, JSON.stringify(geprueftNeu));
      await meldeBestandsAenderung(redis);
      if (!istMehrmandant()) trageInBestandEin(instance_id, [geprueftNeu as EinblendLektion]);

      if (!eintrag.haelt && eintrag.ursache === 'umgebung') {
        return [
          `ℹ️ \`${eintrag.topic}\`: the check failed because of the environment. The lesson stays as it was.`,
          `   Finding: ${eintrag.befund}`,
          '',
          'Not marked as doubtful, `verified_at` unchanged. This says something about',
          'the day, not about the lesson. Check again once the environment is back.',
          ...hinweise(tor),
        ].join('\n');
      }
      if (eintrag.haelt) {
        return [
          `✅ \`${eintrag.topic}\` is fresh again, verified on ${jetzt.slice(0, 10)}.`,
          eintrag.geprueft_mit ? `   verified with: \`${eintrag.geprueft_mit}\`` : '',
          '',
          'This is the only action that sets `verified_at`. A recall does not.',
          ...hinweise(tor),
        ].filter(Boolean).join('\n');
      }
      return [
        `⚠️ \`${eintrag.topic}\` is marked as doubtful.`,
        `   Finding: ${eintrag.befund}`,
        '',
        'Nothing was deleted: a check can fail for reasons that have nothing',
        'to do with the lesson. If you know what holds now:',
        `\`learn_from_attempts(topic="${eintrag.topic}", …, grund="…")\`.`,
        ...hinweise(tor),
      ].join('\n');
    }

    case 'recall_feedback': {
      const { instance_id } = args as { instance_id: string };
      const redis = await getConnection(instance_id);

      const geprueft = pruefeWirkung(wirkungsEingabeAus(args), new Date().toISOString());
      if (!geprueft.ok) {
        return [
          `⚠️ ${geprueft.grund}`,
          '',
          'Example:',
          '```',
          'recall_feedback(instance_id="…", query="why does the deploy abort",',
          '  topic="ci:timeout-reports-cancelled", helped=true, rank=0)',
          '```',
          'rank=0 means: the lesson was NOT in the answer at all.',
          'That is the most valuable feedback there is.',
        ].join('\n');
      }

      const eintrag = geprueft.eintrag;
      const schluessel = kontoSchluessel(redis, `cachly:wirkung:${instance_id}`);
      await redis.rpush(schluessel, JSON.stringify(eintrag));
      // Selbstbewertung (opt-in): Signale aus dem Ausgangskorb der Hooks mitnehmen.
      await uebertrageAusgang(instance_id, async (e) => { await redis.rpush(schluessel, JSON.stringify(e)); });

      const roh = await redis.lrange(schluessel, 0, -1).catch(() => [] as string[]);
      const spur = roh
        .map((z) => safeJsonParse(z, null as null | Wirkungseintrag))
        .filter(Boolean) as Wirkungseintrag[];
      const zahlen = werteAus(spur);
      const wert = lehrwert(eintrag);

      const deutung: Record<string, string> = {
        'fehlender-treffer':
          'It helped but was not in the answer at all — the search never picked it up. That is the most valuable case.',
        'zu-weit-hinten':
          `It helped but was only at rank ${eintrag.platz} — the ranking was too weak.`,
        'falsch-und-sicher':
          `It was at rank ${eintrag.platz} and did not help — the ranking was confident and wrong.`,
        bestaetigung: 'It was near the top and helped. Confirmed.',
        unauffaellig: 'It did not help and was far down. Says little.',
      };

      const quote = zahlen.trefferquote === null
        ? 'no helpful feedback yet'
        : `${(zahlen.trefferquote * 100).toFixed(0)} % of the helpful lessons were in the top three`;

      return [
        `✅ Noted: **${eintrag.thema}** — ${eintrag.geholfen ? 'helped' : 'did not help'}`
        + `, rank ${eintrag.platz === 0 ? '— (not in the answer)' : eintrag.platz}`,
        '',
        deutung[wert],
        '',
        `Feedback so far: ${zahlen.gesamt}, ${quote}.`,
        `Of these: ${zahlen.nachLehrwert['fehlender-treffer']} not found · `
        + `${zahlen.nachLehrwert['zu-weit-hinten']} too far down · `
        + `${zahlen.nachLehrwert['falsch-und-sicher']} confident and wrong.`,
      ].join('\n');
    }

    case 'recall_best_solution': {
      // Startzeit fuer die Suchstatistik des Dashboards (merkeSuchlauf).
      const rbsStart = Date.now();
      const { instance_id, topic, author: rbsAuthor } = args as {
        instance_id: string; topic: string; author?: string;
      };
      // Ein neues Brain, das noch startet, ist leer (leeres-brain.ts).
      const rbsSofort = await sofortAntwortNeuesBrain(instance_id, apiFetch, `📭 No lessons found for \`${topic}\`.`);
      if (rbsSofort) return rbsSofort;
      const redis = await getConnection(instance_id);

      /*
       * ── Die Auswahl mitschreiben, ohne jemanden zu fragen ─────────────
       *
       * Wer hier ankommt, hat sich fuer EINE Lektion entschieden. Stand kurz
       * davor eine Suche, dann ist die Platzierung dieser Lektion in jener
       * Antwort genau die Zahl, die der Sortierung fehlt.
       *
       * Das laeuft bei JEDEM Hersteller, in JEDER IDE, mit JEDEM Modell — es
       * braucht keine Absprache, weil beide Ereignisse ohnehin durch diesen
       * Server gehen.
       *
       * Der Eintrag traegt `quelle: 'abgeleitet'`. Er sagt AUSGEWAEHLT, nicht
       * GELOEST, und wird getrennt gezaehlt. Alles andere waere dieselbe
       * Luege wie Anzeigen als Wert zu buchen.
       *
       * Best-effort: schlaegt es fehl, bekommt der Mensch trotzdem seine
       * Lektion. Eine Messung darf das Produkt nie aufhalten.
       */
      // Stufe 2: Ein Mitglied darf die Spur (cachly:letzter-recall) nicht
      // schreiben; ohne eigene Spur wuerde es die Suche eines anderen zaehlen.
      // Raum-Lektionen (Stufe 3): erst der Team-Schluessel, dann die eigenen Raeume.
      // Fuer eine Raum-Lektion entsteht kein Eintrag in einem Schluessel ausserhalb der Raeume.
      let best = await redis.get(`cachly:lesson:best:${topic}`);
      const raumFund = best ? null : await leseRaumLektion(redis, topic).catch(() => null);
      if (raumFund) best = raumFund.roh;
      const letzterSchluessel = kontoSchluessel(redis, `cachly:letzter-recall:${instance_id}`);
      const wirkungSchluessel = kontoSchluessel(redis, `cachly:wirkung:${instance_id}`);
      if (darfDirektSchreiben(redis, letzterSchluessel) && !raumFund) {
        try {
          const rohLetzter = await redis.get(letzterSchluessel);
          const letzter = rohLetzter ? safeJsonParse(rohLetzter, null as null | LetzterRecall) : null;
          const abgeleitet = leiteAb(letzter, topic, new Date().toISOString());
          if (abgeleitet) {
            await redis.rpush(wirkungSchluessel, JSON.stringify(abgeleitet));
            // Einmal je Suche: sonst zaehlt jedes weitere Oeffnen dieselbe
            // Suche noch einmal, und aus einer Frage werden fuenf Belege.
            await redis.del(letzterSchluessel);
          }
        } catch { /* Die Spur darf keinen Abruf kaputtmachen. */ }
      }

      if (best) {
        const lesson = safeJsonParse(best, null as null | {
          topic: string; outcome: string; what_worked: string; what_failed?: string;
          context?: string; ts: string; verified_at?: string; severity?: string;
          file_paths?: string[]; commands?: string[]; tags?: string[];
          recall_count?: number; audit_trail?: unknown[];
          // Der Lesepfad zu lesson_verified(haelt=false). Ohne diese beiden
          // Felder waere die Markierung geschrieben und unsichtbar.
          pruefung_gefallen_am?: string; pruefung_befund?: string;
          // ... und zu ursache="umgebung": nur ein leiser Zusatz am Badge.
          pruefung_umgebung_am?: string; pruefung_umgebung_befund?: string;
        });
        if (!lesson) return `⚠️ Lesson data for \`${topic}\` is corrupted. Re-store it with \`learn_from_attempts\`.`;

        /*
         * ── Der ZWEITE Lesepfad prueft jetzt auch (Karte pguy341m6u7s) ─────
         *
         * Rodrigo Diego am 25.08.2026: "persistence is not permission".
         *
         * `smart_recall` zog die Gruppen-Grenze schon (lessonVisibleToScope mit
         * frisch gelesenen Zuschnitten). Dieser Weg nahm bis heute nur
         * instance_id und topic entgegen — er konnte gar nicht wissen, WER
         * fragt, und prueft folgerichtig nichts. Wer den Namen kannte, und der
         * steht in jeder Trefferliste und in jedem Ersetzt-Banner, las den
         * vollen Inhalt.
         *
         * PRIVATE Lektionen bleiben ausdruecklich erreichbar: die
         * Werkzeugbeschreibung sagt das seit jeher zu ("only accessible via
         * exact recall_best_solution"). Wer seine eigene Notiz unter ihrem
         * Namen sucht, soll sie finden. Nur die GRUPPEN-Grenze war nie als
         * offen gemeint.
         *
         * Ohne `author` wird zugemacht — bei einer Zugriffsgrenze ist "im
         * Zweifel oeffnen" die falsche Richtung. Team-weite Lektionen (ohne
         * Gruppe) sind davon nicht betroffen; sie sind der Normalfall.
         *
         * Die Absage sieht aus wie "nicht gefunden", und das ist Absicht: eine
         * Verweigerung, die den Namen bestaetigt, verraet die Existenz. Die
         * Karte nennt es "Verweigerung = Abwesenheit".
         */
        const rbsGruppe = (lesson as { group?: string }).group;
        if (rbsGruppe && !raumFund) {
          const rbsScopes = rbsAuthor
            ? await getScopes(redis, instance_id, rbsAuthor).catch(() => new Set<string>())
            : new Set<string>();
          // Stufe 2: Admin laut API (Konto), sonst wie bisher laut Hash und nur mit author.
          const rbsAdmin = (await eigeneRolle(redis, instance_id, rbsAuthor ?? '').catch(() => null)) === 'admin';
          if (!lessonVisibleToScope(rbsGruppe, rbsScopes, rbsAdmin)) {
            return `📭 No lessons found for \`${topic}\`. Use \`learn_from_attempts\` after solving it.`;
          }
        }

        // Beim Speichern als verdaechtig markiert (tuersteher:verdacht): erreicht NIE ein Modell,
        // auch nicht auf ausdruecklichen Abruf (Beschluss 01.12.2026). Eine Zeile statt des Textes.
        if (istMarkiert(lesson)) return zurueckgehaltenZeile([lesson as Record<string, unknown>]);

        // ── Confidence decay check ───────────────────────────────────────────
        const confidence = calculateConfidence(lesson);
        const ref = lesson.verified_at ?? lesson.ts;
        const ageDays = (Date.now() - new Date(ref).getTime()) / 86400000;
        // Der erste gespeicherte Befehl ist der Pruefbefehl: bei
        // Betriebslektionen steht dort der Aufruf, der die Behauptung
        // nachweist. Er wird nur GEZEIGT, nie ausgefuehrt.
        const probe = (lesson as { commands?: unknown }).commands;
        const badge = confidenceBadge(
          confidence, ageDays,
          Array.isArray(probe) && typeof probe[0] === 'string' ? probe[0] : undefined,
          lesson.pruefung_gefallen_am
            ? { am: lesson.pruefung_gefallen_am, befund: lesson.pruefung_befund }
            : undefined,
          lesson.pruefung_umgebung_am
            ? { am: lesson.pruefung_umgebung_am, befund: lesson.pruefung_umgebung_befund }
            : undefined,
        );

        // ── Lesen ist kein Pruefen ────────────────────────────────────────
        //
        // Bis zum 04.09.2026 setzte jeder Abruf `verified_at` auf jetzt und
        // `confidence` auf 1,0. Das Feld heisst "geprueft" und wurde von
        // einer Handlung gesetzt, die nichts nachprueft: etwas zu lesen macht
        // es nicht wahr.
        //
        // Gemessen am eigenen Bestand: 471 von 735 Lektionen (64,1 %) trugen
        // ein `verified_at`, das NACH dem Schreibdatum lag — ihre Frische kam
        // vom Lesen. 120 davon waeren nach Alter ueberholt gewesen und
        // standen auf gruen. Das Medianalter des Bestands sah dadurch 14 statt
        // 21 Tage alt aus.
        //
        // Jetzt zaehlt der Abruf nur noch sich selbst. `verified_at` bleibt,
        // was es behauptet: der Zeitpunkt, an dem die Lektion zuletzt
        // GESCHRIEBEN oder wirklich nachgeprueft wurde. calculateConfidence
        // faellt ohne das Feld auf `ts` zurueck, also auf das Schreibdatum.
        const abrufe = (lesson.recall_count ?? 0) + 1;
        // Stufe 2: Ein Mitglied schreibt die Lektion nicht um; der Zaehler geht
        // an POST /lessons/recalled, ohne dass die Antwort darauf wartet.
        if (!raumFund && istMitglied(redis)) meldeAbrufe(apiFetch, instance_id, [topic]);
        else if (!raumFund) await zaehleAbruf(redis, `cachly:lesson:best:${topic}`, best);

        // A targeted lookup is a recall too, and costs the same one quota unit
        // as a broad smart_recall — the user asked the brain a question either way.
        void bumpRecallQuota(redis);
        // Ein gezielter Griff ist auch eine Suche und gehoert in dieselbe
        // Statistik — sonst zeigt das Dashboard weniger, als stattgefunden hat.
        if (!raumFund) void merkeSuchlauf(redis, String(topic ?? ''), Date.now() - rbsStart);

        // Track estimated time saved (30m minor · 60m major · 240m critical).
        // Nur der ERSTE Abruf zaehlt, und der Startvorrat gar nicht — die
        // Begruendung fuer beides steht in wertbeitrag.ts. `lesson` ist hier
        // noch der Stand VOR dieser Erhoehung, das ist Absicht.
        const savedMins = zaehltAlsErsparnis(lesson) ? ersparteMinuten(lesson) : 0;
        if (savedMins > 0 && !raumFund) {
          redis.incrbyfloat(`cachly:stats:time_saved_mins:${instance_id}`, savedMins).catch(() => {});
        }

        const sevEmoji = lesson.severity === 'critical' ? '🔴' : lesson.severity === 'major' ? '🟡' : lesson.severity ? '🟢' : '';
        // Die Warum-Zeilen der letzten Fassungen (Karte 5hlj9vvxeopp): der
        // Diff sagt, was sich aenderte — diese Zeilen sagen, warum es vorher
        // falsch war. Genau sie werden zwei Monate spaeter gelesen.
        const trail = (lesson.audit_trail ?? []) as Array<{ ts?: string; action?: string; grund?: string }>;
        const warumZeilen = trail
          .filter((e) => e && typeof e.grund === 'string' && e.grund.trim().length > 0)
          .slice(-3)
          .map((e) => `  · ${e.ts ? new Date(e.ts).toLocaleDateString('de-DE') : '?'}: ${e.grund!.trim()}`);
        const auditSummary = trail.length > 1
          ? [
              `_Audit: ${trail.length} changes · stored ${new Date(lesson.ts).toLocaleDateString('de-DE')}_`,
              ...(warumZeilen.length > 0 ? ['**Warum zuletzt geaendert:**', ...warumZeilen] : []),
            ].join('\n')
          : '';

        // "Remember when..." — emotional header for lessons > 60 days old
        const ageFromStoreDays = (Date.now() - new Date(lesson.ts).getTime()) / 86400000;
        const rememberWhen = ageFromStoreDays > 60
          ? `💭 _Remember when you solved this ${Math.round(ageFromStoreDays / 30)} months ago? Still works._`
          : '';

        // ── Trust signal ────────────────────────────────────────────────────
        // Nur, was gezaehlt eine Bestaetigung ist: mehrere Autoren. Bis
        // 03.11.2026 stand hier ab recall_count 5 "Proven" und ab 10
        // "Battle-tested … Trust this". recall_count zaehlt jede ANZEIGE,
        // auch als fuenfter Treffer ohne ein getroffenes Wort — das ist keine
        // Bewaehrung. Die Anzeigezahl steht neutral im Kopf ("in N answers").
        const lessonAuthors = (lesson as { authors?: string[]; author?: string }).authors
          ?? ((lesson as { author?: string }).author ? [(lesson as { author?: string }).author!] : []);
        const distinctAuthors = [...new Set(lessonAuthors.filter(Boolean))];
        let trustBadge = '';
        if (distinctAuthors.length >= 2) {
          trustBadge = `✅ **Team-verified** — confirmed by ${distinctAuthors.length} developers.`;
        }

        // Ersetzt? Dann steht das ZUERST — laut, vor jedem Inhalt (Karte
        // exa5ya3w2m0w): eine widerlegte Fassung, die wie eine gueltige
        // aussieht, schickt in die falsche Richtung.
        const ersetztDurch = (lesson as { ersetzt_durch?: string; ersetzt_am?: string }).ersetzt_durch;
        // Karte g4j4fy030fsp: der Nachfolger kann NACH der Markierung geloescht
        // worden sein (cache_delete trifft jeden Schluessel, Ops-Aufraeumen
        // ebenso). Ein Banner, das dann auf ihn zeigt, ist ein Wegweiser ins
        // Leere — und diese Fassung bliebe fuer immer "ersetzt" durch ein Nichts.
        const ersetztAmText = (lesson as { ersetzt_am?: string }).ersetzt_am
          ? ` (on ${(lesson as { ersetzt_am?: string }).ersetzt_am!.slice(0, 10)})`
          : '';
        const nachfolgerDa = ersetztDurch ? await redis.get(`cachly:lesson:best:${ersetztDurch}`) : null;
        // Karte rekvh30prcet: der Grund der Ersetzung steht AM Verweis.
        const ersetztGrund = String((lesson as { ersetzt_grund?: string }).ersetzt_grund ?? '').trim();
        const ersetztGrundText = ersetztGrund ? ` Reason: ${ersetztGrund}` : ' No reason recorded.';
        // Karte pguy341m6u7s ("persistence is not permission"): ein PRIVATER
        // Nachfolger darf hier weder beim Namen genannt noch als Abrufziel
        // ausgewiesen werden — der Banner leakte sonst Existenz + Topic und
        // lieferte die Abruf-Anleitung gleich mit.
        // Hier zeigt der Absence-Reader in die ANDERE Richtung, und die
        // Reparatur auch: unlesbar muss PRIVAT ergeben. Sonst leakt der
        // Banner Name und Thema eines Nachfolgers, dessen Datensatz nur
        // beschaedigt ist — dieselbe Klasse, dieselbe Regel: im Zweifel
        // schliessen.
        const nachfolgerLd = nachfolgerDa
          ? leseOderNull<{ visibility?: string; group?: string }>(nachfolgerDa)
          : null;
        const nachfolgerPrivat = nachfolgerDa ? !darfHeraus(nachfolgerLd) : false;
        // 09.11.2026: dieselbe Grenze fuer GRUPPEN. Ein gruppen-beschraenkter
        // Nachfolger wurde Nicht-Mitgliedern bis hierher beim Namen genannt —
        // der Inhalt blieb zu, der Name nicht, und der Name ist die Abrufanleitung.
        // Ohne `author` kein Ausweis, also zu (wie oben beim Lesen der Lektion).
        let nachfolgerFremdeGruppe = false;
        if (nachfolgerDa && !nachfolgerPrivat && nachfolgerLd?.group) {
          const nfScopes = rbsAuthor
            ? await getScopes(redis, instance_id, rbsAuthor).catch(() => new Set<string>())
            : new Set<string>();
          const nfAdmin = (await eigeneRolle(redis, instance_id, rbsAuthor ?? '').catch(() => null)) === 'admin';
          nachfolgerFremdeGruppe = !lessonVisibleToScope(nachfolgerLd.group, nfScopes, nfAdmin);
        }
        const ersetztBanner = ersetztDurch
          ? nachfolgerDa
            ? nachfolgerPrivat
              ? `🚫 **THIS VERSION IS REPLACED**${ersetztAmText} — the successor lesson is private, not visible to the team. The text below stays readable as history; its author knows the current version.`
              : nachfolgerFremdeGruppe
                ? `🚫 **THIS VERSION IS REPLACED**${ersetztAmText} — the successor lesson is not visible to you. The text below stays readable as history.`
                : `🚫 **THIS VERSION IS REPLACED**${ersetztAmText} — the current answer is in \`recall_best_solution(topic="${ersetztDurch}")\`.${ersetztGrundText} The text below stays readable as history.`
            : `⚠️ **REPLACEMENT POINTS NOWHERE**${ersetztAmText} — the successor \`${ersetztDurch}\` has been deleted. This version applies again as the best EXISTING answer; confirm it when you can (learn_from_attempts with grund).`
          : '';

        // Die gueltige Fassung steht gleich mit da (23.12.2026): ein Banner, das nur auf
        // sie zeigt, kostet einen zweiten Abruf, und wer den spart, nimmt den alten Text.
        // Dieselben Grenzen wie im Abruf (nachfolge.ts), Ketten bis zur letzten Fassung.
        let gueltigeFassung = '';
        if (ersetztDurch && nachfolgerDa && !nachfolgerPrivat && !nachfolgerFremdeGruppe) {
          const scopes = rbsAuthor ? await getScopes(redis, instance_id, rbsAuthor).catch(() => new Set<string>()) : new Set<string>();
          const admin = (await eigeneRolle(redis, instance_id, rbsAuthor ?? '').catch(() => null)) === 'admin';
          const n = (await findeNachfolger([{ topic, ersetzt_durch: ersetztDurch }], {
            lade: async (ts) => { const w = await redis.mget(...ts.map((t) => `cachly:lesson:best:${t}`)); return new Map(ts.map((t, i) => [t, w[i] ?? null])); },
            sichtbar: (inhalt) => {
              const nf = leseOderNull<{ visibility?: string; group?: string }>(inhalt);
              return darfHeraus(nf) && lessonVisibleToScope(nf.group, scopes, admin);
            },
            verdaechtig: (inhalt) => istMarkiert(safeJsonParse<{ tags?: unknown }>(inhalt, {})),
          }).catch(() => new Map<string, Nachfolge>())).get(topic);
          if (n?.art === 'gueltig') {
            const nl = safeJsonParse<{ what_worked?: string; what_failed?: string; commands?: string[] }>(n.inhalt, {});
            gueltigeFassung = [
              `✅ **Current version (\`${n.topic}\`):** ${nl.what_worked ?? ''}`,
              nl.what_failed ? `**What failed (avoid this):** ${nl.what_failed}` : '',
              Array.isArray(nl.commands) && nl.commands.length > 0 ? `**Commands:** ${nl.commands.map((c) => `\`${c}\``).join(', ')}` : '',
              '',
              '— Replaced version, history only —',
            ].filter((z, i) => z !== '' || i === 3).join('\n');
          }
        }

        // Karte 4l030ay5xtj9: gilt_ab ist eine Aussage ueber die TATSACHE,
        // kein Abschlag auf das Alter. Eine abgelaufene Tatsache (gilt_bis
        // in der Vergangenheit) wird laut markiert, bleibt aber lesbar.
        const giltAb = (lesson as { gilt_ab?: string }).gilt_ab;
        const giltBis = (lesson as { gilt_bis?: string }).gilt_bis;
        const giltZeile = giltAb ? `📅 Valid since ${String(giltAb).slice(0, 10)}.` : '';
        const ent = (lesson as { entscheidung?: { gegen: string; grund?: string | null } }).entscheidung;
        const entZeile = ent?.gegen ? entscheidungsZeile({ gegen: ent.gegen, grund: ent.grund ?? null }) : '';
        const abgelaufen = giltBis && Date.parse(String(giltBis)) < Date.now()
          ? `⏳ **THIS FACT WAS VALID UNTIL ${String(giltBis).slice(0, 10)}** — it is history, not current information.`
          : '';

        // Golem 28.11.2026: die Notiz gegen den HEUTIGEN Code halten.
        // Geaenderte Dateien seit dem Schreiben stehen vor dem Inhalt.
        const aenderung = await aenderungsHinweis(lesson);

        return [
          ersetztBanner,
          gueltigeFassung,
          abgelaufen,
          // Karte rm_mx5qp38e_g61x Luecke 3: die Frist nicht nur im Briefing.
          fristHinweis(lesson as unknown as FristLektion),
          // Abhakliste 4.5: gilt die Lektion fuer die Versionen DIESES Projekts?
          versionsBanner((lesson as { gilt_fuer?: unknown }).gilt_fuer),
          aenderung,
          giltZeile,
          entZeile,
          // Karte rm_mx5qp38e_g61x Teil 2: ein spaeterer gruener CI-Lauf.
          widerlegtZeile((lesson as { vermutlich_widerlegt?: unknown }).vermutlich_widerlegt),
          rememberWhen,
          trustBadge,
          `${badge} **Best solution for \`${topic}\`** ${sevEmoji}${lesson.severity ? ` (${lesson.severity})` : ''} · in ${abrufe} answer${abrufe === 1 ? '' : 's'} so far`,
          quelleZeile((lesson as { author?: string }).author, (lesson as { source?: LektionsQuelle }).source),
          ``,
          // what_worked may be empty for unresolved failure lessons (the API
          // accepts empty what_worked when outcome=failure) — skip the line.
          lesson.what_worked ? `**What worked:** ${lesson.what_worked}` : '',
          lesson.what_failed ? `**What failed (avoid this):** ${lesson.what_failed}` : '',
          lesson.context ? `**Context:** ${lesson.context}` : '',
          textListe(lesson.file_paths).length > 0 ? `**Files:** ${textListe(lesson.file_paths).map((f: string) => `\`${f}\``).join(', ')}` : '',
          textListe(lesson.commands).length > 0 ? `**Commands:** ${textListe(lesson.commands).map((c: string) => `\`${c}\``).join(', ')}` : '',
          textListe(lesson.tags).length > 0 ? `**Tags:** ${textListe(lesson.tags).map((t: string) => `#${t}`).join(' ')}` : '',
          nachtragBlock((lesson as { nachtraege?: unknown }).nachtraege),
          auditSummary,
        ].filter(l => l !== '').join('\n');
      }

      // Zurueckgezogen (22.11.2026, zurueckgezogen.ts): VOR den Teiltreffern und
      // vor dem Verlauf als Ersatz. Der zeigte sonst die zurueckgezogenen
      // Versuche als "Last attempts".
      const rbsZurueck = await leseZurueckgezogen(redis, topic);
      if (rbsZurueck) {
        const fragender = await fragenderAusweis(redis, instance_id, rbsAuthor);
        if (sichtbarFuer(rbsZurueck, fragender)) return ruecknahmeHinweis(topic, rbsZurueck);
        return `📭 No lessons found for \`${topic}\`. Use \`learn_from_attempts\` after solving it.`;
      }

      // Unter diesem Namen zusammengefuehrt (zusammenfuehren.ts): die gemeinsame Lektion liefern.
      const nebenname = findeUnterNebennamen(
        (await bestandHolen(redis, ['cachly:lesson:best:*']).catch(() => null))?.docs ?? [], topic,
      );
      if (nebenname && nebenname !== topic) {
        const antwort = await handleBrainToolInner('recall_best_solution', { ...args, topic: nebenname }, getConnection, apiFetch);
        return `🔗 \`${topic}\` is kept in \`${nebenname}\` (same statement, stored once).\n\n${antwort}`;
      }

      // Partial match: scan all lesson keys for topic substring
      const allKeys: string[] = [];
      const scanStream = redis.scanStream({ match: 'cachly:lesson:best:*', count: SPEICHER_SCAN_SCHRITT });
      await new Promise<void>((resolve, reject) => {
        scanStream.on('data', (batch: string[]) => allKeys.push(...batch));
        scanStream.on('end', resolve);
        scanStream.on('error', reject);
      });

      // Teiltreffer sind kein exakter Name (12.11.2026): hier gilt die Regel aller
      // Listen — privat nie, Gruppe nur fuer Mitglieder. Bis 0.10.249 fand
      // "deploy" jede Lektion, deren Name "deploy" enthielt, private und
      // fremde Gruppen eingeschlossen, und zeigte 400 Zeichen Text. Die
      // Absage bleibt wortgleich mit "nichts gefunden".
      const rbsFragender = await fragenderAusweis(redis, instance_id, rbsAuthor);
      const matching = allKeys.filter(k => k.toLowerCase().includes(topic.toLowerCase()));
      if (matching.length === 0) {
        // Check attempt history as fallback. Er haengt am EXAKTEN Namen, also
        // darf Privates hier stehen (wie oben); die Gruppen-Grenze gilt trotzdem.
        const histKey = `cachly:lessons:${topic}`;
        const all = await redis.lrange(histKey, -3, -1);
        if (all.length > 0) {
          const parsedAlle = all
            .map(e => safeJsonParse(e, null as null | { outcome: string; what_worked: string; ts: string; group?: string; tags?: unknown }))
            .filter((p): p is { outcome: string; what_worked: string; ts: string; group?: string; tags?: unknown } =>
              !!p && lessonVisibleToScope(p.group, rbsFragender.scopes, rbsFragender.isAdmin));
          // Auch eine markierte Vorfassung (tuersteher:verdacht) erreicht kein Modell (Beschluss 01.12.2026).
          const parsed = parsedAlle.filter((p) => !istMarkiert(p));
          if (parsed.length === 0 && parsedAlle.length > 0) return zurueckgehaltenZeile(parsedAlle as unknown as Array<Record<string, unknown>>);
          if (parsed.length === 0) return `📭 No lessons found for \`${topic}\`. Use \`learn_from_attempts\` after solving it.`;
          const lines = parsed.map(p => `- ${p.outcome === 'success' ? '✅' : '❌'} ${p.what_worked.slice(0, 120)} (${new Date(p.ts).toLocaleDateString('de-DE')})`);
          return `⚠️ No successful solution for \`${topic}\` yet. Last attempts:\n\n${lines.join('\n')}`;
        }
        return `📭 No lessons found for \`${topic}\`. Use \`learn_from_attempts\` after solving it.`;
      }

      // Return all partial matches — 400 statt 200 Zeichen (03.09.2026,
      // Bench-Zelle ts-retry-cap): der Schnitt traf die Entscheidung mitten
      // im Satz, das Modell verwarf den halben Hinweis. Dieselbe Klasse wie
      // die 220-Kappung im Kompakt-Modus (0.10.157).
      const results: string[] = [];
      const zurueckgehalten: Array<Record<string, unknown>> = [];
      for (const k of matching.slice(0, 50)) {
        if (results.length >= 5) break;
        const raw = await redis.get(k);
        if (!raw) continue;
        const lesson = safeJsonParse(raw, null as null | { topic: string; what_worked: string; context?: string; ts: string; tags?: string[]; visibility?: string; group?: unknown });
        if (!sichtbarFuer(lesson, rbsFragender, true)) continue;
        if (istMarkiert(lesson)) { zurueckgehalten.push(lesson as Record<string, unknown>); continue; }
        // Ersetzt, und die Nachfolgerin gibt es: nur der Wegweiser, nicht der ueberholte Text.
        const nachf = (lesson as { ersetzt_durch?: string }).ersetzt_durch;
        const nachfRoh = nachf ? leseOderNull<{ visibility?: string; group?: unknown; tags?: unknown }>(await redis.get(`cachly:lesson:best:${nachf}`)) : null;
        if (nachfRoh && sichtbarFuer(nachfRoh, rbsFragender, true) && !istMarkiert(nachfRoh)) {
          results.push(`**\`${lesson.topic}\`** — replaced by \`${nachf}\`: \`recall_best_solution(topic="${nachf}")\``);
          continue;
        }
        results.push(`**\`${lesson.topic}\`** — ${lesson.what_worked.slice(0, 400)}${lesson.what_worked.length > 400 ? ' …' : ''}`);
      }
      const zurueckZeile = zurueckgehaltenZeile(zurueckgehalten);
      if (results.length === 0) return zurueckZeile || `📭 No lessons found for \`${topic}\`. Use \`learn_from_attempts\` after solving it.`;
      return `🔍 **Partial matches for \`${topic}\`:**\n\n${results.join('\n\n')}${zurueckZeile ? `\n\n${zurueckZeile}` : ''}`;
    }

    case 'smart_recall': {
      // Startzeit fuer die Suchstatistik des Dashboards (merkeSuchlauf).
      const suchStart = Date.now();
      const {
        instance_id,
        query: rohQuery,
        threshold = 0.78,
        author: requester = '',
        context_files: rawContextFiles = [],
        limit: rawLimit,
        scope = '',
      } = args as { instance_id: string; query: string; threshold?: number; author?: string; context_files?: unknown[]; limit?: unknown; scope?: unknown };
      // Gekappt (ki-07, 04.11.2026): eine eingefuegte Logdatei als query gab 60 KB
      // Antwort und liess die Einbettung mit HTTP 400 (ueber 32.000 Zeichen) scheitern.
      const query = kappeAnfrage(rohQuery);
      // Ausdruecklich verlangte Trefferzahl (1-20); ohne sie gelten 8 bzw. 12 (recall-tiefe.ts).
      const verlangt = verlangteTiefe(rawLimit);
      const contextFiles: string[] = Array.isArray(rawContextFiles)
        ? rawContextFiles.filter((f): f is string => typeof f === 'string')
        : [];

      zeitpunkt('smart_recall: Anfang');

      // Ohne Frage gibt es nichts zu suchen. Bis 0.10.225 brach ein Aufruf ohne
      // `query` mit "Cannot read properties of undefined (reading 'split')" ab,
      // ein leerer mit "there is no lesson for this question yet" — die KI las
      // daraus ein leeres Brain (Schwarm 03.11.2026, ki-03/ki-07).
      if (!hatFrage(query)) {
        return '⚠️ smart_recall needs `query`: one line about the task or the error, e.g. query="login redirect loop after OAuth callback".';
      }

      // ── Ein Brain, das dieser Prozess eben angelegt hat und das noch startet ──
      //
      // Es kann nichts enthalten: geschrieben wird erst, wenn die Instanz
      // laeuft. Bis zum 11.10.2026 wartete dieser Aufruf trotzdem darauf —
      // gemessen 9,2 s von 10,4 s —, um dann "nichts gefunden" zu sagen.
      // Jetzt kommt diese Antwort sofort. Begruendung und Zahlen: leeres-brain.ts.
      // Jedes andere Brain (auch eines mit unbekanntem Stand) nimmt den
      // vollen Weg; nach dem ersten Blick auf eine laufende Instanz auch dieses.
      if (await startetNochLeer(instance_id, apiFetch)) {
        const dauer = Date.now() - suchStart;
        // Die Messzeilen schreibt die Verbindung, sobald sie steht.
        void getConnection(instance_id)
          .then((r) => vermerkeLeereSuche(r, instance_id, String(query ?? ''), dauer))
          .catch(() => { /* Messzeile stoppt nie die Antwort */ });
        zeitpunkt('smart_recall: neues Brain startet noch — sofort geantwortet');
        return leeresBrainAntwort(String(query ?? ''), { startet: true, ...(await startLageMitCommits(instance_id)) });
      }

      const redis = await getConnection(instance_id);
      // Selbstbewertung (opt-in, Standard aus): Signale der Hooks in die Wirkungsspur uebernehmen.
      void uebertrageAusgang(instance_id, async (e) => { await redis.rpush(kontoSchluessel(redis, `cachly:wirkung:${instance_id}`), JSON.stringify(e)); });
      zeitpunkt('smart_recall: Verbindung steht');
      const {
        vektor: vektorbestand, namen: namensbestand, zweit: zweitbestand,
        eingang: eingangsbestand, seltenheit: seltenheitsbestand,
      } = bestaendeFuer(redis);

      // Alle Bestaende GLEICHZEITIG anstossen (11.11.2026). Sie wurden weiter
      // unten einer nach dem anderen geladen; kalt summierte sich das ueber ein
      // entferntes Netz auf 142 s. Die Aufrufe unten bleiben, wo sie sind, und
      // warten nur noch auf das schon laufende Laden (aktualisiere teilt es).
      // allSettled: ein Fehler hier faellt unten im try/catch auf, nicht als
      // unbehandelte Ablehnung.
      // Nicht bei knappem Heap (speicher-wache.ts): dann sucht dieser Abruf
      // nur mit Woertern, siehe kwGemischt unten.
      gibAndereFrei(redis);
      const speicherDruck = speicherKnapp();
      const ladeBedeutung = (): void => {
        // Noch einmal nachsehen: bis hierher kann der Wortindex dazugekommen sein.
        if (!hasEmbedProvider() || speicherDruck || speicherKnapp()) return;
        void Promise.allSettled([
          vektorbestand.aktualisiere(redis),
          namensbestand.aktualisiere(redis),
          eingangsbestand.aktualisiere(redis),
          seltenheitsbestand.aktualisiere(redis),
          zweitbestand.aktualisiere(redis),
        ]);
      };
      // Mit Budget (sinn-budget.ts) hat die Wortsuche Vorrang: sie ist es, die
      // auf jeden Fall antwortet. Laedt alles zugleich, teilen sich beide den
      // halben Prozessor des Containers, und die Wortsuche kommt doppelt so spaet.
      const wortZuerst = sinnBudget() > 0;
      if (!wortZuerst) ladeBedeutung();

      // Die Frage schon jetzt einbetten, mit beiden Modellen zugleich. Bis
      // 23.12.2026 begann das erste nach der Wortsuche und das zweite nach dem
      // ersten. Der Merker in embeddings.ts reicht die Vektoren unten weiter. Nur
      // wenn feststeht, dass beide gebraucht werden: die Vektoren sind geladen.
      if (hasEmbedProvider() && !speicherDruck && vektorbestand.groesse > 0) {
        void computeEmbedding(query).catch(() => { /* faellt unten auf */ });
        if (zweitbestand.groesse / vektorbestand.groesse >= ZWEIT_MINDESTDECKUNG) {
          void computeEmbedding(query, { modell: ZWEIT_MODELL }).catch(() => { /* kostet nur das Merkmal */ });
        }
      }

      // Lesend heilen (Karte 8jnckd2stesi): eine Instanz, in die niemand mehr
      // schreibt, blieb bis zum 02.09.2026 dauerhaft blind — der Nachtrag
      // wurde nur im Schreibpfad abgearbeitet. Fire-and-forget und begrenzt;
      // die Antwort dieser Anfrage wartet nie auf die Heilung.
      void heileVektorNachtrag(redis, undefined, 2);

      // Team-level visibility scopes: resolve the requester's group memberships +
      // admin status once, so group-scoped lessons only surface for members/admins.
      // Stufe 2: Admin laut API (Konto hinter dem Schluessel), sonst wie bisher
      // laut Hash und nur mit author (eigeneRolle).
      //
      // Gruppen, Rolle und Wortbestand (unten) warten seit 12.12.2026 nicht mehr
      // aufeinander: drei unabhaengige Abfragen, vorher nacheinander. Fehler
      // wie vorher: Gruppen und Rolle fallen still auf "keine", ein Fehler des
      // Wortbestands bricht den Abruf ab (start-und-recall-netzrunden.test.ts).
      const suchMuster = recallSuchMuster(redis);
      const [requesterScopes, requesterRolle, suchbestand] = await Promise.all([
        requester
          ? getScopes(redis, instance_id, requester).catch(() => new Set<string>())
          : Promise.resolve(new Set<string>()),
        eigeneRolle(redis, instance_id, requester).catch(() => null),
        // Mit Budget: steht der Index noch nicht, antwortet eine vorlaeufige
        // Wortsuche aus den Rohtexten (kalte-wortsuche.ts).
        wortZuerst ? suchbestandFuer(redis, suchMuster, query)
          : bestandHolen(redis, suchMuster).then((bestand) => bestand && { bestand, imBau: undefined }),
      ]);
      const wortbestand = suchbestand?.bestand;
      // Entsteht der Index gerade erst, kommt die Bedeutung danach an die Reihe.
      const imBau = suchbestand?.imBau;
      if (imBau) void imBau.then(ladeBedeutung).catch(() => { /* die naechste Frage laedt */ });
      else if (wortZuerst && wortbestand) ladeBedeutung();
      const requesterIsAdmin = requesterRolle === 'admin';

      // ── Ein Brain ohne einen einzigen Eintrag (leeres-brain.ts) ──────────
      //
      // Kein Kontext, keine Lektion, kein Index: Wortsuche, Einbettung der
      // Frage, Leser, Sinn-Dienst und Kantenscan koennen hier nichts finden.
      // Die Einbettung kostet bei kaltem Dienst Sekunden — fuer eine Antwort,
      // die vorher feststeht. Der Bestand ist derselbe, den die Wortsuche
      // gleich darauf aus dem Zwischenspeicher nimmt: fuer ein Brain mit
      // Inhalt kostet diese Pruefung keinen zusaetzlichen Abruf.
      zeitpunkt(`smart_recall: Wortbestand da (${wortbestand?.docs.length ?? 0} Eintraege)`);
      if (!wortbestand) {
        vermerkeLeereSuche(redis, instance_id, String(query ?? ''), Date.now() - suchStart);
        zeitpunkt('smart_recall: Brain leer — sofort geantwortet');
        return leeresBrainAntwort(String(query ?? ''), { startet: false, ...(await startLageMitCommits(instance_id)) });
      }
      const lektionenImBestand = wortbestand.schaetzung?.lektionen ?? wortbestand.docs
        .reduce((n, d) => n + (d.key.startsWith('cachly:lesson:best:') ? 1 : 0), 0);

      // Die Abrufgrenze (API, GET /memory) wird erst NACH dem Ranking gebraucht,
      // hing aber bis 12.12.2026 als eigene Runde dahinter. Jetzt laeuft sie neben
      // der Suche her. Erst hier, hinter der Pruefung auf ein leeres Brain: dort
      // fragte die Antwort sie nie.
      const vorAbrufgrenze = vorab(getRecallGate(instance_id, apiFetch));

      // ── Kanten-Suche, Tarif und Sinn-Dienst: jetzt starten ─────────────────
      //
      // Alle drei brauchen nur die Frage. Seit 04.11.2026 liefen sie
      // gleichzeitig miteinander, aber erst NACH Bedeutungspfad und Leser:
      // gemessen am 11.11.2026 noch 1,2 bis 1,4 s je Aufruf, obendrauf. Jetzt
      // starten sie hier und laufen neben Wortsuche, Bedeutungspfad und Leser.
      // Angewendet wird unten an derselben Stelle und in derselben Reihenfolge
      // wie vorher — das Ergebnis bleibt gleich. Erst hinter der Pruefung auf
      // ein leeres Brain: dort steht die Antwort ohne sie fest.
      const kantenVorrat = holeKantenVorrat(
        redis as unknown as KantenRedis,
        tokenize(query).filter(t => t.length >= 4).slice(0, 4),
      ).catch(() => null);
      type SemHit = { key: string; similarity: number; content: string };
      const sinnUndTarif = (async (): Promise<{ inst: Instance | null; semHits: SemHit[] }> => {
        const inst = await gemerkterTarif(instance_id, () => apiFetch<Instance | null>(`/api/v1/instances/${instance_id}`));
        const semHits: SemHit[] = [];
        const tierIsFree = !inst?.tier || inst.tier.toLowerCase() === 'free';
        if (!tierIsFree && inst?.vector_token && hasEmbedProvider() && !kontoBereichVon(redis)) {
          try {
            const embedding = await computeEmbedding(query);
            const vectorUrl = `https://api.cachly.dev/v1/sem/${inst.vector_token}`;
            const searchRes = await fetch(`${vectorUrl}/search`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ embedding, namespace: kontoSchluessel(redis, 'cachly:ctx:').slice(0, -1), threshold, top_k: 5 }),
              signal: AbortSignal.timeout(8000),
            });
            if (searchRes.ok) {
              const results = (await searchRes.json()) as SemanticSearchResponse[];
              // Die Inhalte gleichzeitig holen, in der Reihenfolge der Treffer (04.11.2026).
              const treffer = results.filter(r => r.found && r.id).map((hit) => {
                const parts = hit.id!.replace('ctx:', '').split(':');
                return { hit, redisKey: kontoSchluessel(redis, `cachly:ctx:${parts[0]}:${parts.slice(1).join(':')}`) };
              });
              const inhalte = await Promise.all(treffer.map((t) => redis.get(t.redisKey).catch(() => null)));
              treffer.forEach((t, i) => {
                semHits.push({ key: t.redisKey, similarity: t.hit.similarity ?? 0, content: inhalte[i] ?? '(evicted)' });
              });
            }
          } catch {
            // Semantic search failed silently — keyword results are enough
          }
        }
        return { inst, semHits };
      })().catch(() => ({ inst: null, semHits: [] as SemHit[] }));

      // ── Layer 1: Keyword search across ALL brain data (always works, no embedding) ──
      // Wider candidate pool (25) lets the quality reranker rescue relevant lessons that
      // BM25 alone would rank 11–25 due to vocabulary mismatch. Final slice to 5 happens below.
      // Derselbe Bestand wie oben (12.12.2026): keywordSearch holte ihn ein
      // zweites Mal und fragte dafuer den Aenderungszaehler erneut ab, eine
      // Runde mehr je Abruf fuer dieselbe Antwort.
      const rawMatches = keywordSearchMitBestand(wortbestand, query, 25);
      zeitpunkt(`smart_recall: Wortsuche fertig (${rawMatches.length} Treffer)`);

      // ── Layer 1.5: Quality-aware rerank — proven success lessons outrank
      // text-similar failed attempts (the moat; see src/rerank.ts + Cachly-Bench). ──
      const kwMatches = rerankByQuality(rawMatches);

      // ── Layer 1.7: Bedeutungsabgleich ──────────────────────────────────────
      //
      // Der Wortabgleich findet, was woertlich dasteht. Eine Frage beschreibt
      // aber ein SYMPTOM, die Lektion eine URSACHE — "Der Deploy haengt beim
      // Bauen" und "No space left on device" teilen kein Wort und meinen
      // dasselbe.
      //
      // Gemessen am 19.08.2026 an 499 echten Lektionen mit 100 Fragen:
      //
      //   Verfahren      Platz 1   Top 3   Top 10
      //   nur Woerter      21 %    33 %     47 %
      //   nur Bedeutung    40 %    60 %     68 %
      //   gemischt 30/70   39 %    55 %     71 %
      //
      // Gemischt wird, nicht ersetzt: ohne Netz gibt es keine Einbettung, und
      // die ersten zehn Treffer sind gemischt besser als bei beiden einzeln.
      //
      // Faellt hier etwas aus, bleibt es beim Wortabgleich. Ein Recall, der
      // wegen eines fremden Dienstes gar nichts liefert, waere schlimmer als
      // einer, der schlechter sortiert.
      //
      // Jeder Ausstieg hier meldet sich EINMAL je Prozess (siehe
      // `aussetzer.ts`). Am 20.08.2026 wurde gemessen, dass dieser Pfad in
      // Produktion monatelang stumm ausstieg: 0 Vektoren bei 506 Lektionen.
      // Von aussen war das von "alles in Ordnung" nicht zu unterscheiden.
      //
      // Der Pfad schreibt in SEINEN Lauf, nicht in die Antwort: reisst er das
      // Budget, rechnet er im Hintergrund weiter, waehrend die Antwort schon
      // entsteht. Uebernommen wird nur ein rechtzeitig fertiger Lauf.
      const lauf = {
        zuSpaet: false,
        angewandt: false,
        // Thema -> lokale Naehe (Vektorbestand), nur als BELEG fuer die Zurueckhaltung.
        lokaleNaehe: new Map<string, number>(),
        // Punkte je Lektion aus der Topf-Bewertung — das gemessene Vertrauenssignal
        // fuer den dritten Ausgang (spitzenAbstand, knapperSiegSatz in rangfolge.ts).
        hausPunkte: new Map<string, number>(),
      };
      // Der Index entsteht noch: auf die Vektoren dahinter zu warten waere vergeblich.
      const frist = imBau ? Date.now() : sinnFrist(suchStart, Date.now());
      const rechtzeitig = await bisFrist((async () => {
        if (!hasEmbedProvider()) {
          // Texte auf Englisch seit 13.11.2026: stderr landet im Protokoll
          // des Editors beim KUNDEN (Kundenweg-Test 12.11.: "[aussetzer]
          // bedeutung-ohne-vektoren" auf Deutsch). Die Schluessel bleiben.
          meldeEinmal(OHNE_DIENST,
            'no embedding service configured, so search uses words only');
          return kwMatches;
        }
        if (imBau) { await imBau; return kwMatches; }
        // Knapper Heap (Vorfall 21.12.2026, speicher-wache.ts): die
        // Bedeutungsbestaende NICHT laden. Ein Abruf nur mit Woertern ist
        // besser als ein Absturz, der den Server fuer alle Nutzer mitnimmt.
        if (speicherDruck || speicherKnapp()) {
          meldeEinmal(SPEICHER_DRUCK,
            'heap above its safety threshold, so this search used words only');
          return kwMatches;
        }
        try {
          await vektorbestand.aktualisiere(redis);
          zeitpunkt(`smart_recall: Vektorbestand geladen (${vektorbestand.groesse})`);
          if (vektorbestand.groesse === 0) {
            // Ohne eine einzige Lektion ist "keine Lektion hat eine Einbettung"
            // kein Aussetzer, sondern Laerm: die Meldung kam bis zum 11.10.2026
            // bei jedem neuen Brain. Sie bleibt fuer den Fall, fuer den sie
            // gebaut ist — Lektionen da, Vektoren nicht.
            if (lektionenImBestand > 0) {
              meldeEinmal(OHNE_VEKTOREN,
                'no lesson has an embedding yet, so search uses words only. A new brain '
                + 'fills them in the background; if this stays, run brain_doctor');
              // Frisch gesaetes Brain (Startwissen, 17 Lektionen ohne Vektor):
              // mit 2 je Aufruf dauerte die Heilung rund 9 Suchen. Ohne einen
              // einzigen Vektor ist die Wortsuche alles, was es gibt — also
              // hier kraeftiger nachholen. Fire-and-forget wie oben; 6 je
              // Nachtragsart bleiben unter der Grenze von 60 Einbettungen je
              // Minute (api brain_vector_backfill_handler.go).
              void heileVektorNachtrag(redis, undefined, 6);
            }
            return kwMatches;
          }

          const frageVektor = await computeEmbedding(query);
          zeitpunkt('smart_recall: Frage eingebettet');
          if (!frageVektor?.length) {
            meldeEinmal(OHNE_FRAGEVEKTOR,
              'the question could not be embedded, so this search uses words only');
            return kwMatches;
          }

          await namensbestand.aktualisiere(redis);
          await eingangsbestand.aktualisiere(redis);
          await seltenheitsbestand.aktualisiere(redis);

          // Das Zweitmerkmal (rangfolge-stellschrauben.ts): erst ab
          // ZWEIT_MINDESTDECKUNG — die Schwelle erzwingt die
          // Einbau-Reihenfolge "Schreibpfad, Bestand, DANN Lesepfad" im Code.
          // Die Frage-Einbettung startet hier und laeuft PARALLEL zum
          // Topf-Bau weiter unten; ein Fehler des Zweitmodells kostet nur
          // das Merkmal, nie den Recall (.catch -> null).
          await zweitbestand.aktualisiere(redis);
          zeitpunkt(`smart_recall: Bestaende geladen (Namen ${namensbestand.groesse}, Eingaenge ${eingangsbestand.groesse}, `
            + `Seltenheit ${seltenheitsbestand.groesse}, Zweit ${zweitbestand.groesse})`);
          if (lauf.zuSpaet) return kwMatches; // Die Bestaende stehen jetzt, die Antwort ist schon hinaus.
          const zweitDeckung = vektorbestand.groesse > 0 ? zweitbestand.groesse / vektorbestand.groesse : 0;
          // Karte cgf6kcyrg02s, Schritt 'Bestand nachrechnen': Lektionen aus
          // der Zeit VOR dem Zweitmodell haben einen Erstvektor, aber keinen
          // zweiten — und der Heiler oben sieht nur Erstvektor-Luecken. Ohne
          // diesen Pfad bliebe das Merkmal fuer jede aeltere Instanz fuer immer
          // unter ZWEIT_MINDESTDECKUNG, also aus. Drei je Abruf, nie blockierend:
          // eine Instanz, die gelesen wird, rechnet sich beim Lesen nach.
          if (zweitDeckung < ZWEIT_MINDESTDECKUNG && vektorbestand.groesse > 0) {
            void heileZweitVektoren(redis, 3);
          }
          const zweitFrageVersprechen = zweitDeckung >= ZWEIT_MINDESTDECKUNG
            ? computeEmbedding(query, { modell: ZWEIT_MODELL }).catch(() => null)
            : null;

          const wortThemen = kwMatches
            .filter((m) => m.key.startsWith('cachly:lesson:best:'))
            .map((m) => m.key.slice('cachly:lesson:best:'.length));

          // ── Die Vorauswahl ────────────────────────────────────────────────
          //
          // Woerter (Top 25) vereinigt mit Bedeutung (Top 25). Zwei Tueren je
          // Lektion: Volltext und Themenname.
          //
          // Die DRITTE Tuer — woertliche Fehlertexte als eigene Eingaenge —
          // stand hier vom 20.08. bis zum 21.08.2026 und ist AUSGEBAUT.
          // Die Begruendung, mit der sie kam ("hebt die Findequote@3 von 52
          // auf 56/58"), reproduzierte auf dem eingefrorenen 100-Fragen-Satz
          // nicht mehr. Dort, je Frage nachgemessen (tueren-vergleich.ts):
          //
          //   Bauform         Platz 1    @3     Top 10   im Topf
          //   mit Tueren        37,0    52,0    70,0     86,0
          //   ohne Tueren       39,0    51,0    71,0     90,0
          //   nur sortieren     35,0    50,0    71,0     90,0
          //
          // Der eigentliche Schaden sass in der Vorauswahl: die Tueren
          // draengten die richtige Antwort FUENFMAL ganz aus dem Topf und
          // retteten sie EINMAL. Ein schlechter Platz ist ein
          // Schoenheitsfehler — ein Rauswurf aus dem Topf ist ein
          // Totalausfall, den keine spaetere Stufe heilen kann. Und die
          // Decke des Topfes ist die harte Grenze jeder kuenftigen besseren
          // Sortierung: 90 statt 86 Prozent ist der wertvollere Rohstoff.
          //
          // Die Eingaenge werden weiter GESCHRIEBEN (siehe schreibeEingaenge
          // weiter oben): die Daten kosten einen Einbettungsaufruf je Lektion
          // und sind der natuerliche Speicherplatz fuer den naechsten Anlauf —
          // gemessene Frage-Vektoren echter Treffer statt geratener
          // Fehlertexte.
          const naeheBesteTuer = (t: string): number => Math.max(
            vektorbestand.naehe(frageVektor, t),
            namensbestand.naehe(frageVektor, t),
          );
          const alleThemen = [...seltenheitsbestand.themen()];
          const sinnThemen = (alleThemen.length > 0
            ? alleThemen
            : vektorbestand.aehnlichste(frageVektor, 500).map((x) => x.topic))
            .map((t) => ({ t, n: naeheBesteTuer(t) }))
            .sort((a, b) => (b.n - a.n) || (a.t < b.t ? -1 : a.t > b.t ? 1 : 0))
            .slice(0, SINN_TOPF)
            .map((x) => { lauf.lokaleNaehe.set(`cachly:lesson:best:${x.t}`, x.n); return x.t; });

          // ── Die Sortierung ───────────────────────────────────────────────
          //
          // Bis zum 20.08.2026 stand hier `mischeRangfolgen` (Reciprocal Rank
          // Fusion). Das war der Grund, warum die ganze Eingangs-Arbeit im
          // Produkt fast nichts brachte: RRF mischt ueber PLATZIERUNGEN und
          // kann die Naehe zum besten Eingang nicht als abgestufte Groesse
          // verwerten.
          //
          //   frischer Pruefsatz, Findequote@3
          //     RRF, wie ausgeliefert                    50 %
          //     RRF + Eingaenge als dritte Quelle        51 %
          //     bewerteTopf                              52 %
          //     bewerteTopf + Eingaenge                  58 %
          //
          // KORREKTUR 21.08.2026: die 58 % reproduzieren auf dem EINGEFRORENEN
          // 100-Fragen-Satz nicht (dieselben Fragen!): dort bringt die
          // Eingangs-Sortierung 52 statt 51 — ein Punkt, nicht sechs — und
          // kostet zwei Punkte auf Platz 1. Die Eingaenge sind deshalb aus
          // Vorauswahl UND Sortierung ausgebaut; Messung und alle drei
          // Bauformen in src/bench/tueren-vergleich.ts. Die Tabelle oben
          // bleibt als Beleg, wie eine Zahl aussieht, die eine Pipeline
          // beschreibt, die es nicht mehr gibt.
          //
          // Faellt ein Merkmal aus (kein Namensvektor), meldet es -2 und
          // `spreizeImTopf` (in bewerteTopf) macht daraus fuer alle dieselbe
          // Null — die Sortierung faellt dann auf die uebrigen Merkmale
          // zurueck, statt falsch zu werden.
          //
          // ── Der dritte Nominierer: die Seltenheit selbst (21.12.2026) ─────
          //
          // Die Seltenheitsdeckung traegt das hoechste Gewicht (1,3), durfte
          // aber bis heute nur bewerten, was Woerter und Bedeutung schon
          // gebracht hatten. Jetzt legt sie ihre besten SELTEN_TOPF selbst
          // in den Topf (Stellschraube und Begruendung in
          // rangfolge-stellschrauben.ts; Probe:
          // __tests__/seltenheit-nominiert.test.ts).
          const frageWoerter = inhaltsWoerter(query);
          const seltenThemen = seltenheitsbestand.nominiere(frageWoerter, seltenTopfGroesse());
          const topf = bildeTopf(wortThemen, sinnThemen, seltenThemen);
          const besteDrei = sinnThemen.slice(0, 3)
            .map((t) => vektorbestand.rohvektor(t)).filter(Boolean) as number[][];
          const angereichert = besteDrei.length ? reichereAn(frageVektor, besteDrei) : frageVektor;
          const statistik = seltenheitsbestand.statistik;

          const bewertbar = topf.map((t) => {
            // EINMAL je Kandidat zerlegen — Deckung und Zeuge lesen dieselbe
            // Wortmenge. Seit 21.12.2026 beim Laden des Bestands gebaut
            // (wortmengeVon): dieselbe Zerlegung, nicht mehr je Frage neu.
            const textWoerter = seltenheitsbestand.wortmengeVon(t);
            return {
              naeheText: vektorbestand.naehe(frageVektor, t),
              naeheThema: namensbestand.naehe(frageVektor, t),
              naeheRueckkopplung: vektorbestand.naehe(angereichert, t),
              seltenheitsDeckung: statistik ? statistik.deckung(frageWoerter, textWoerter) : 0,
              /*
               * Der beste Zeuge — das Maximum der Wort-Seltenheit. Gemessen
               * am 24.08.2026: @3 +2,1 auf sechs nie gesehenen Projekten.
               * Begruendung am Seltenheit.besterZeuge-Kommentar (rangfolge.ts).
               */
              besterZeuge: statistik ? statistik.besterZeuge(frageWoerter, textWoerter) : 0,
            };
          });
          let punkte = bewerteTopf(bewertbar, GEWICHTE);

          // Die Punkte fuer den Abstand werden HIER genommen, vor der Fehlertext-Tuer —
          // denn genau auf diesen fuenf Merkmalen wurde die Ablehnschwelle
          // eingestellt (Haelfte A) und bestaetigt (Haelfte B). Wer ihn
          // nach der Tuer misst, misst ein anderes Signal als das geprobte.
          topf.forEach((t, i) => lauf.hausPunkte.set(`cachly:lesson:best:${t}`, punkte[i]));

          // Die Fehlertext-Tuer als fuenftes Merkmal — mit Schwelle.
          //
          // Sie NOMINIERT nicht (siehe Vorauswahl oben), sie sortiert nur mit.
          // Und sie zaehlt nur, wo sie wirklich nahe ist: unterhalb von
          // EINGANG_SCHWELLE meldet sie -2, und spreizeImTopf behandelt das
          // als "kein Wert" statt als "schlechter Wert". Ohne diese Schwelle
          // bekamen die 108 Lektionen ohne Fehlertext systematisch Abzug —
          // das war der ganze gemessene Schaden, nicht die Idee.
          if (eingangsbestand.groesse > 0) {
            const naehen = topf.map((t) => {
              const n = eingangsbestand.besteNaehe(frageVektor, t);
              return n >= EINGANG_SCHWELLE ? n : -2;
            });
            const gespreizt = spreizeImTopf(naehen);
            punkte = punkte.map((pkt, i) => pkt + EINGANG_SORTIER_GEWICHT * gespreizt[i]);
          }

          // Der zweite Zeuge: Naehe im Zweitmodell, additiv und gespreizt wie
          // die Tuer. Dreifach bestaetigt (Zahlen an ZWEIT_MODELL in
          // rangfolge-stellschrauben.ts); steht NACH der spitzenAbstand-
          // Messung, weil die Ablehnschwelle auf den fuenf alten Merkmalen
          // eingestellt und bestaetigt wurde — genau wie die Tuer.
          if (zweitFrageVersprechen) {
            const fv2 = await zweitFrageVersprechen;
            if (fv2?.length) {
              const gespreizt = spreizeImTopf(topf.map((t) => zweitbestand.naehe(fv2, t)));
              punkte = punkte.map((pkt, i) => pkt + ZWEIT_GEWICHT * gespreizt[i]);
            }
          }

          let reihenfolge = topf
            .map((t, i) => ({ t, p: punkte[i] }))
            .sort((a, b) => b.p - a.p)
            .map((x) => x.t);
          // Der Leser als achtes Signal: liest Frage und Lektion GEMEINSAM.
          // Nur die besten LESER_TIEFE werden gelesen und untereinander neu
          // gemischt — Hauspunkt und Leserpunkt gespreizt, 1:1 addiert, genau
          // die gemessene Mischung (Arm L4, Zahlen an LESER_GEWICHT in
          // rangfolge-stellschrauben.ts). Alles dahinter behaelt die Hausordnung.
          // Antwortet der Dienst nicht, bleibt die Hausordnung stehen: der
          // Leser ist gemessen ein Zusatz, kein Ersatz.
          if (!lauf.zuSpaet && leserAktiv(instance_id) && reihenfolge.length > 1) {
            const kopf = reihenfolge.slice(0, LESER_TIEFE);
            const rest = reihenfolge.slice(LESER_TIEFE);
            const hausPunkt = new Map(topf.map((t, i) => [t, punkte[i]] as const));
            zeitpunkt('smart_recall: Leser Anfang');
            const lp = await leserPunkte(query, kopf.map((t) => seltenheitsbestand.leserTextVon(t)), { instanceId: instance_id });
            zeitpunkt(`smart_recall: Leser ${lp ? 'fertig' : 'ohne Ergebnis'}`);
            if (lp) {
              const neu = mischeMitLeser(kopf.map((t) => hausPunkt.get(t) ?? 0), lp);
              reihenfolge = [...neu.map((i) => kopf[i]), ...rest];
            }
          }
          const bekannt = new Map(kwMatches.map((m) => [m.key, m]));

          // Lektionen, die NUR der Bedeutungsabgleich gefunden hat, muessen
          // nachgeladen werden — der Wortabgleich hat sie nie angefasst.
          // In EINEM Abruf, nicht einer je Lektion (11.11.2026): ueber ein
          // entferntes Netz kostete die Schleife mit einem GET je Thema 2 bis
          // 15 s je smart_recall. Reihenfolge und Ergebnis bleiben gleich.
          const nachzuladen = reihenfolge
            .map((thema) => `cachly:lesson:best:${thema}`)
            .filter((key) => !bekannt.has(key));
          const nachgeladen = new Map<string, string | null>();
          if (nachzuladen.length > 0) {
            const werte = await redis.mget(...nachzuladen).catch(() => [] as Array<string | null>);
            nachzuladen.forEach((key, i) => nachgeladen.set(key, werte[i] ?? null));
          }
          const sortiert: typeof kwMatches = [];
          for (const thema of reihenfolge) {
            const key = `cachly:lesson:best:${thema}`;
            const da = bekannt.get(key);
            if (da) { sortiert.push(da); bekannt.delete(key); continue; }
            const inhalt = nachgeladen.get(key) ?? null;
            if (inhalt) {
              // Nur der Bedeutungsabgleich hat sie gefunden: kein gemeinsames
            // Wort, also Deckung 0. Der Beleg kommt dann aus der lokalen Naehe
            // (`lokalNaehe`, eigene Schwelle) oder, falls die Server-Suche lief,
            // aus `semScore`.
            sortiert.push({ key, content: inhalt, score: 0, matchedWords: [], wortBelege: 0, finalScore: 0, qualityBoost: 1 });
            }
          }
          // Alles, was kein Thema war (Kontexteintraege, Index), bleibt hinten
          // erhalten statt still zu verschwinden.
          sortiert.push(...bekannt.values());

          // Nur bei eingeschaltetem Messlauf (CACHLY_TOPF_PROTOKOLL). Schreibt
          // auf, WER ueberhaupt bewertet wurde — die Frage des Oekologen aus
          // Naturworkshop 6: der Topf ist ein endlicher Raum, und wir haben nie
          // gemessen, ob das entscheidende Stueck ihn ueberhaupt erreicht.
          if (topfProtokollAktiv) {
            schreibeTopfNotiz({
              frage: query.slice(0, 200),
              themen: topf,
              ausWortsuche: wortThemen.length,
              ausSinnsuche: sinnThemen.length,
              obergrenze: SINN_TOPF,
              gezeigt: reihenfolge.slice(0, 10),
            });
          }

          lauf.angewandt = true;
          return sortiert;
        } catch (e) {
          // Der Auffang. Bis zum 21.08.2026 stand hier `catch { return
          // kwMatches; }` — ohne Meldung, ohne Zaehler.
          //
          // Gefunden vom ersten Lauf der Gegenrede (Rolle: Der Wettbewerber),
          // aus einer fremden Narbe: ein Abruf hinter einem Zeitlimit gegen
          // einen Einbettungsdienst, der bei Inaktivitaet kalt startete. Der
          // erste Aufruf nach einer Pause riss das Limit, wurde hier gefangen
          // und lieferte dieselbe Antwort wie eine Suche ohne Treffer. Rund
          // 40 Prozent der Rueckrufe in der ersten Stunde nach jedem
          // Kaltstart waren stille Zeitueberlaeufe — bemerkt Wochen spaeter.
          //
          // Die drei Ausstiege darueber melden sich seit PR #424. Dieser ist der
          // gefaehrlichste von allen, weil er das UNERWARTETE faengt: die drei
          // anderen sind Luecken, das hier ist ein Fehler.
          await meldeUndVermerke(redis, SINNPFAD_ABBRUCH,
            `search by meaning stopped (${e instanceof Error ? e.message : String(e)}) `
            + '- this search used words only');
          return kwMatches;
        }
      })(), frist);
      if (!rechtzeitig) {
        lauf.zuSpaet = true;
        meldeEinmal(SINN_BUDGET,
          'search by meaning was not ready within its time budget, so this search used words only');
      }
      const kwGemischt = rechtzeitig ?? kwMatches;
      const sinnAngewandt = !!rechtzeitig && lauf.angewandt;
      const lokaleNaehe = rechtzeitig ? lauf.lokaleNaehe : new Map<string, number>();
      const hausPunkte = rechtzeitig ? lauf.hausPunkte : new Map<string, number>();
      zeitpunkt(`smart_recall: Bedeutungspfad ${rechtzeitig ? 'fertig' : 'nicht rechtzeitig, nur Woerter'}`);

      // One quota unit for this call, regardless of how many lessons it surfaced.
      void bumpRecallQuota(redis);
      // Und die Zahlen, die das Dashboard anzeigt. Bis zum 03.09.2026 schrieb
      // sie nur der gRPC-Pfad; ein Konto mit 3.467 Abrufen sah deshalb
      // "0 Suchen".
      void merkeSuchlauf(redis, String(query ?? ''), Date.now() - suchStart);

      // ── Das Liefer-Journal (Karte kdqyy5syhxqn) ───────────────────────
      // Was wurde wann herausgegeben — die Grundlage der drei mechanischen
      // Etiketten (widersprochen/korrigiert/veraltet). Best-effort wie die
      // Quota: eine Journalzeile stoppt nie die Antwort. Gedeckelt, damit
      // das Journal kein zweiter Bestand wird.
      {
        const geliefert = kwGemischt
          .filter((m) => m.key.startsWith('cachly:lesson:best:'))
          .slice(0, 3)
          .map((m) => m.key.slice('cachly:lesson:best:'.length));
        if (geliefert.length > 0) {
          const zeile: Lieferung = { ts: new Date().toISOString(), themen: geliefert };
          // Stufe 2: Das Journal (cachly:liefer) sperrt das Muster fuer
          // Mitglieder; sie lassen die Messzeile aus (schluessel-klassen.ts).
          const k = kontoSchluessel(redis, lieferJournalSchluessel(instance_id));
          if (darfDirektSchreiben(redis, k)) void (async () => {
            await redis.lpush(k, JSON.stringify(zeile));
            await redis.ltrim(k, 0, JOURNAL_DECKEL - 1);
          })().catch(() => { /* Messzeile stoppt nie die Antwort */ });
        }

        // ── Suchprotokoll fuer den Recall-Trichter (Karte oy6vyq7egtkj) ──
        // Anders als das Liefer-Journal schreibt es auch das SCHWEIGEN mit:
        // "gesucht, nichts geliefert" ist eine eigene Fehlerklasse
        // (Nominierung) und darf nicht mit "nie gesucht" verschmelzen.
        {
          const suche: TrichterSuche = {
            ts: new Date().toISOString(),
            frage: query.slice(0, 200),
            geliefert,
          };
          void (async () => {
            const k = kontoSchluessel(redis, suchProtokollSchluessel(instance_id));
            await redis.lpush(k, JSON.stringify(suche));
            await redis.ltrim(k, 0, SUCH_DECKEL - 1);
          })().catch(() => { /* Messzeile stoppt nie die Antwort */ });
        }
      }

      // ── Gedaechtniszellen ────────────────────────────────────────────────
      //
      // Diese Frage hat diese Lektionen gefunden — das ist ein bewiesener Weg
      // zu ihnen. Fuehrt dieselbe Frage ein ZWEITES Mal hierher, wird sie ein
      // eigener Eingang, und beim naechsten Mal ist der Weg breiter.
      //
      // Warum erst beim zweiten Mal: das Signal "wurde benutzt" gibt es nicht.
      // Der Server sieht, was er ausgeliefert hat, nicht was jemand damit
      // gemacht hat. Wiederholung IST das, was einen Trampelpfad ausmacht.
      //
      // Nur die ersten DREI: das ist, was die Einblendung zeigt. Wer alle
      // Treffer aufzeichnet, macht aus jedem Streifschuss einen Weg.
      //
      // Nicht abgewartet: wer sucht, soll nicht warten, bis das Gedaechtnis
      // nachgefuehrt ist.
      // Stufe 2: Spuren liegen unter cachly:lesson:* (Wissen); kein Mitglied legt sie.
      if (hasEmbedProvider() && !recallNurLesen() && !istMitglied(redis)) {
        const gefundeneThemen = kwGemischt
          .filter((m) => m.key.startsWith('cachly:lesson:best:'))
          .slice(0, 3)
          .map((m) => m.key.slice('cachly:lesson:best:'.length));
        void spurLegen(redis, query, gefundeneThemen, computeEmbedding)
          .catch(() => { /* kein Pfad ist besser als keine Antwort */ });
      }

      // Increment recall_count on matched lessons (fire-and-forget).
      // Archived lessons ARE in the results (archiving is a label, see
      // brain_hygiene in team.ts); they are only left out of the counting.
      const lessonMatches = kwGemischt.filter(m => m.key.startsWith('cachly:lesson:best:'));
      let crossAuthorThisCall = 0;
      let successRecallsThisCall = 0;
      // Stufe 2: Ein Mitglied schreibt keine Lektion um. Die Themen gehen
      // gesammelt an POST /lessons/recalled, nach der Schleife, nicht wartend.
      const mitglied = istMitglied(redis);
      const abgerufen: string[] = [];
      const topLessonMatches = lessonMatches.slice(0, 5);
      const topLessonRaws = topLessonMatches.length > 0
        ? await redis.mget(...topLessonMatches.map((m) => m.key)).catch(() => [] as Array<string | null>)
        : [];
      for (let i = 0; i < topLessonMatches.length; i++) {
        const m = topLessonMatches[i];
        const existing = topLessonRaws[i] ?? null;
        if (existing) {
          const lesson = safeJsonParse(existing, null as null | { recall_count?: number; outcome?: string; severity?: string; author?: string; ts?: string; state?: string; [k: string]: unknown });
          // Archived lessons stay out of recall_count and the time-saved
          // figures: a recall must not lift a lesson the sweep marked dormant.
          // Same for a replaced or refuted one: it is not even shown (recall-vorrang.ts).
          if (istArchiviert(lesson) || istErsetzt(lesson) || istWiderlegt(lesson)) continue;
          if (lesson) {
            // Lesen ist kein Pruefen — `verified_at` bleibt unangetastet.
            // Begruendung und Zahlen stehen an der gleichen Stelle in
            // recall_best_solution.
            if (mitglied) abgerufen.push(m.key.slice('cachly:lesson:best:'.length));
            else if (!recallNurLesen()) zaehleAbruf(redis, m.key, existing).catch(() => {});
            // Nur der ERSTE Abruf zaehlt — siehe wertbeitrag.ts. Diese
            // Schleife lief ueber bis zu FUENF Lektionen je Aufruf und schrieb
            // jeder die volle Recherchezeit gut, bei jedem Aufruf erneut.
            const savedMins = zaehltAlsErsparnis(lesson) ? ersparteMinuten(lesson) : 0;
            if (savedMins > 0) {
              redis.incrbyfloat(`cachly:stats:time_saved_mins:${instance_id}`, savedMins).catch(() => {});
            }

            // Metric 3 (team-knowledge-reuse): a recall of a lesson authored by
            // someone OTHER than the requester is cross-author reuse — the value
            // only cachly delivers. GEZAEHLT WIRD NACH DER SCHLEIFE, EINMAL JE
            // ABRUF (03.09.2026): bis hierher lief `incr` INNERHALB der Schleife
            // ueber bis zu fuenf Treffer, und das Dashboard zeigte 7.306
            // "Recalls" neben 2.628 auf der Startseite. Dieselbe Fehlerklasse
            // wie die Ersparnis-Rechnung eine Ebene darueber (wertbeitrag.ts)
            // und wie PR #158: eine Schleife inkrementiert einen Zaehler, der
            // ein Ereignis meint.
            if (lesson.author && requester && lesson.author !== requester) {
              crossAuthorThisCall++;
              redis.sadd(kontoSchluessel(redis, `cachly:stats:reuse_pairs:${instance_id}`), `${requester}<-${lesson.author}`).catch(() => {});
              // W5: wire person↔person CKG collaborates edges from knowledge-reuse events.
              // This feeds brain_collab_pairs and enriches brain_who_knows with reuse-based edges.
              // Stufe 2: der Graph ist Wissen; Mitglieder schreiben keine Kanten.
              if (!mitglied) {
                const reqPersonId = `person:${ckgSlug(requester)}`;
                const authPersonId = `person:${ckgSlug(lesson.author!)}`;
                ckgUpdateEdge(redis, reqPersonId, 'collaborates', authPersonId, true).catch(() => {});
                ckgUpdateEdge(redis, authPersonId, 'collaborates', reqPersonId, true).catch(() => {});
              }
            }

            if (lesson.outcome === 'success') successRecallsThisCall++;

            // Hier stand bis 03.11.2026 das Banner "Brain saved you ~X here".
            // Es kam nur ab dem zweiten Abruf, und ab dem zweiten Abruf zaehlt
            // die Ersparnis seit 22.08. null (wertbeitrag.ts) — es zeigte also
            // immer "~0min", auch ueber einer Antwort ohne Treffer, fuer eine
            // Lektion, die gar nicht angezeigt wurde. Zeitschaetzungen zeigen
            // wir ohnehin nicht mehr (#914–#916): nur Gezaehltes.
          }
        }
      }

      if (mitglied && abgerufen.length > 0 && !recallNurLesen()) meldeAbrufe(apiFetch, instance_id, abgerufen);

      // Metric 1 (time-to-first-recall): stamp the first time recall returned a
      // successful lesson. SET NX so only the first successful recall wins.
      // Deliberately NOT gated on savedHere: savedHere requires a pre-existing
      // recall_count >= 1, which would delay the stamp until the SECOND recall
      // and inflate every TTFR percentile derived from it.
      if (successRecallsThisCall > 0) {
        redis.set(`cachly:stats:first_recall_at:${instance_id}`, new Date().toISOString(), 'EX', 365 * 86400, 'NX').catch(() => {});
      }

      // EIN Abruf, EINE Zaehlung (03.09.2026). Ein Abruf, der Lektionen
      // geliefert hat, zaehlt einmal — egal wie viele Treffer er zeigte. Und
      // ein Abruf, in dem mindestens eine fremde Lektion stand, zaehlt einmal
      // als geteiltes Wissen. Nur so bedeutet "Knowledge reuse" einen Anteil
      // von Abrufen und nicht ein Verhaeltnis zweier Trefferzahlen.
      if (lessonMatches.length > 0) {
        redis.incr(`cachly:stats:recalls_total:${instance_id}`).catch(() => {});
        if (crossAuthorThisCall > 0) {
          redis.incr(`cachly:stats:cross_author_recalls:${instance_id}`).catch(() => {});
        }
      }

      // ── Layer 2: Semantic search (parallel, optional) ────────────────────────
      // Semantic recall is a Premium depth layer: free tier keeps full keyword +
      // CKG recall (the magic moment), paid tiers add embedding-based retrieval.
      zeitpunkt('smart_recall: Treffer gezaehlt');
      // Kanten-Suche, Tarif und Sinn-Dienst sind oben gestartet und laufen
      // seitdem neben Wortsuche, Bedeutungspfad und Leser (siehe dort).
      // Dieselbe Frist wie der Bedeutungspfad: Zusatztreffer, auf die niemand wartet.
      const { semHits, inst: instanz } = (await bisFrist(sinnUndTarif, frist)) ?? { semHits: [] as SemHit[], inst: null };
      zeitpunkt('smart_recall: Tarif abgefragt');

      // ── Layer 3: Hybrid merge — one unified ranked list ──────────────────────
      // BM25 quality scores (already reranked) are re-normalized to [0,1] for merging.
      type HybridResult = {
        key: string; content: string; hybridScore: number;
        bm25Score?: number; semScore?: number; lokalNaehe?: number; ckgScore?: number; matchedWords?: string[];
        /**
         * Der Ausgangswert vor Sinn-Dienst und Kante. Im Sinnpfad der Wert
         * des PLATZES in der Hausordnung (rangWerte), sonst der normierte
         * Wortwert. `bm25Score` bleibt immer der eigene Wortwert — er ist
         * Anzeige, nicht Rang.
         */
        hausWert?: number;
        /** Absoluter Wortbeleg aus search.ts — siehe abstention.ts. */
        wortBelege?: number;
        /** Davon tragender Anteil (wort-gewicht.ts); fehlt bei kleinem Bestand. */
        wortGewicht?: number;
        matchType: 'keyword' | 'semantic' | 'ckg' | 'hybrid'; subQuery?: string;
        contextBoost?: boolean;
      };

      const bm25Scores = kwGemischt.map(m => m.score);
      const bm25Min = bm25Scores.length ? Math.min(...bm25Scores) : 0;
      const bm25Range = bm25Scores.length ? (Math.max(...bm25Scores) - bm25Min) || 1 : 1;
      const bm25Norm = (s: number) => (s - bm25Min) / bm25Range;

      /*
       * ── Die Hausordnung kommt in der Ausgabe an (11.10.2026) ────────────
       *
       * Bis zu diesem Tag wurde unten nach `hybridScore` sortiert, und der
       * kam fuer jeden Eintrag aus `kwGemischt` aus dem normierten WORTWERT.
       * Topf, bewerteTopf, Tuer, Zweitmodell und Leser sortierten damit fuer
       * Journal und Gedaechtniszellen — die Ausgabe sortierte neu. Ein reiner
       * Sinn-Treffer (Wortwert 0) stand in der Hausordnung auf Platz 1 und
       * in der Ausgabe hinten.
       *
       * Gemessen auf 3.003 Fragen (ausgabe-reihenfolge-messen.ts, Leser aus):
       *
       *                        Platz 1    Treffer@3
       *   Ausgabe vorher         987        1374
       *   Ausgabe nachher       1450        1950
       *   Hausordnung           1450        1955
       *
       * Die 5 fehlenden Treffer@3 sind Mehrthemen-Fragen: die Ausgabe
       * gruppiert sie nach Teilfrage (148 von 3.003 Fragen).
       *
       * Jetzt gilt im Sinnpfad: Platz in der Ausgabe = Platz in `kwGemischt`.
       * Die Werte wandern mit dem Platz (rangWerte, ausgabe-ordnung.ts):
       * Rang-Abstand und Versuch sehen je Platz dieselben Zahlen wie vorher,
       * und Zusatztreffer aus Sinn-Dienst oder Kante reihen sich an derselben
       * Stelle ein wie vorher. Kante und Datei-Kontext (x1,15) aendern weiter
       * den Wert, verschieben Hauseintraege untereinander aber nicht mehr.
       * Faellt der Sinnpfad aus (`return kwMatches`), bleibt alles beim alten
       * Verfahren — dort ist die Wort-Sortierung gemessen sogar leicht besser
       * als rerankByQuality (+21 Platz 1, +19 Treffer@3 auf denselben Fragen).
       */
      const hausRang = new Map<string, number>();
      const hausWerte = sinnAngewandt ? rangWerte(kwGemischt.map((m) => bm25Norm(m.score))) : null;

      const hybridMap = new Map<string, HybridResult>();
      for (const [i, m] of kwGemischt.entries()) {
        const n = bm25Norm(m.score);
        const basis = hausWerte ? hausWerte[i] : n;
        if (hausWerte) hausRang.set(m.key, i);
        hybridMap.set(m.key, {
          key: m.key, content: m.content, bm25Score: n, hausWert: basis,
          hybridScore: basis * (semHits.length > 0 ? 0.7 : 1.0),
          matchedWords: m.matchedWords, matchType: 'keyword', subQuery: m.subQuery,
          wortBelege: m.wortBelege,
          wortGewicht: m.wortGewicht,
          // Nur Beleg: weder hausWert noch hybridScore sehen diese Zahl.
          lokalNaehe: lokaleNaehe.get(m.key),
        });
      }
      for (const hit of semHits) {
        const existing = hybridMap.get(hit.key);
        if (existing) {
          existing.semScore = hit.similarity;
          existing.hybridScore = (existing.hausWert ?? 0) * 0.6 + hit.similarity * 0.4;
          existing.matchType = 'hybrid';
        } else {
          hybridMap.set(hit.key, {
            key: hit.key, content: hit.content, semScore: hit.similarity,
            hybridScore: hit.similarity * 0.5, matchType: 'semantic',
          });
        }
      }
      // ── Layer 3: CKG traversal — follow "fixes" edges to find lessons that solved
      // structurally similar problems, even when vocabulary differs ───────────────
      // Die Kanten kamen oben gleichzeitig mit Tarif und Sinn-Dienst (kanten-vorrat.ts);
      // hier gilt dieselbe Logik in derselben Reihenfolge wie die alte Schleife.
      try {
        const vorrat = await bisFrist(kantenVorrat, frist);
        const seenFroms = new Set<string>();
        for (const { kante: edge, inhalt } of vorrat ?? []) {
          if (edge.edgeType !== 'fixes' || edge.confidence < 0.35) continue;
          if (seenFroms.has(edge.from)) continue;
          seenFroms.add(edge.from);

          const lessonKey = `cachly:lesson:best:${edge.from}`;
          const existing = hybridMap.get(lessonKey);
          if (existing) {
            // Already found by BM25/semantic — boost with causal confirmation
            existing.ckgScore = Math.max(existing.ckgScore ?? 0, edge.confidence);
            existing.hybridScore = existing.hybridScore * 0.88 + edge.confidence * 0.12;
            if (existing.matchType === 'keyword') existing.matchType = 'hybrid';
          } else {
            if (!inhalt) continue;
            hybridMap.set(lessonKey, {
              key: lessonKey, content: inhalt,
              ckgScore: edge.confidence,
              hybridScore: edge.confidence * 0.30, // CKG-only: lower than text hits
              matchType: 'ckg',
            });
          }
        }
      } catch { /* non-critical — keyword + semantic always available */ }
      zeitpunkt('smart_recall: Sinn-Dienst und CKG fertig');

      // ── Layer 4: File-context personalization ────────────────────────────────
      // When the caller provides the files they are currently working on, lessons
      // that were learned in the context of those files get a score boost. This
      // surfaces file-specific institutional knowledge even when the query words
      // don't mention the file name — the structural advantage of a graph brain.
      if (contextFiles.length > 0) {
        const ctxSet = new Set(contextFiles.map(f => f.replace(/\\/g, '/')));
        for (const r of hybridMap.values()) {
          if (!r.key.startsWith('cachly:lesson:best:')) continue;
          const ld = safeJsonParse<{ file_paths?: unknown }>(r.content, {});
          const fps = Array.isArray(ld.file_paths)
            ? (ld.file_paths as unknown[]).filter((f): f is string => typeof f === 'string').map(f => f.replace(/\\/g, '/'))
            : [];
          if (fps.some(f => ctxSet.has(f))) {
            r.hybridScore *= 1.15;
            r.contextBoost = true;
          }
        }
      }

      // Apply lesson quality to the NON-keyword-only paths. Keyword & hybrid
      // entries already carry quality from the Layer-1.5 BM25 rerank
      // (rerankByQuality above), so re-multiplying them would double-count. But a
      // proven, senior-reviewed, high-severity success found ONLY via embeddings
      // (matchType 'semantic') or the causal graph (matchType 'ckg') previously
      // got zero quality lift — it ranked purely on similarity/edge-confidence.
      // Weight just those two so a trustworthy lesson isn't buried behind a
      // shallow-but-similar one.
      for (const r of hybridMap.values()) {
        if (r.matchType !== 'semantic' && r.matchType !== 'ckg') continue;
        const lq = extractLessonQuality({ key: r.key, content: r.content });
        if (lq) r.hybridScore *= qualityMultiplier(lq);
      }

      // Filter private lessons (recall_best_solution only) + enforce team scopes:
      // group-scoped lessons surface only for members of that group (admins see all).
      const markierteTreffer: string[] = [];
      // Post ist Post (postfach-thema.ts, Welle B): Nachrichten verdraengen kein
      // Fachwissen. Gefiltert im ganzen Kandidatenkreis, vor Reihung und Schnitt,
      // damit die Trefferzahl voll bleibt. Wer nach inbox: fragt, bekommt sie (E7).
      const postGefragt = fragtNachPost(query);
      const alleSichtbaren = [...hybridMap.values()]
        .filter(r => {
          if (!r.key.startsWith('cachly:lesson:best:')) return true;
          if (!postGefragt && istPostfachThema(r.key.slice('cachly:lesson:best:'.length))) return false;
          // Unlesbar heisst NEIN. safeJsonParse(x, {}) gab bei kaputtem JSON
          // ein leeres Objekt zurueck — und undefined !== 'private', also
          // waere eine private Lektion mit beschaedigtem Datensatz HERAUS
          // gegangen. Fuer diese Klasse gibt es keinen Known-Bad-Eingang:
          // "kein Feld" und "nicht lesbar" sehen von innen gleich aus.
          const ld = leseOderNull<{ visibility?: string; group?: string; tags?: unknown }>(r.content);
          if (!darfHeraus(ld)) return false;
          if (!lessonVisibleToScope(ld?.group, requesterScopes, requesterIsAdmin)) return false;
          // Beim Speichern als verdaechtig markiert (tuersteher:verdacht): kein Wort davon geht weiter
          // (Beschluss 01.12.2026). Gezaehlt, am Ende steht EINE Zeile.
          if (istMarkiert(ld)) { markierteTreffer.push(r.content); return false; }
          return true;
        });
      // Lektionen anderer Projekte bleiben draussen (projekt-bereich.ts), vor Reihung und Schnitt: die Plaetze gehoeren
      // den eigenen. scope="all", scope="<projekt>" und eine Frage, die das Projekt nennt, heben das auf.
      const bereich = suchBereich(scope, { lektionen: stempelImBestand(wortbestand), gebunden: instanz?.bound_projects });
      const LEKTION_KOPF = 'cachly:lesson:best:';
      const { hier, woanders } = trenne(
        alleSichtbaren.map((r): ProjektLektion & { r: HybridResult } => (r.key.startsWith(LEKTION_KOPF)
          ? { ...safeJsonParse<ProjektLektion>(r.content, {}), topic: r.key.slice(LEKTION_KOPF.length), r } : { r })),
        bereich.kontext, query,
      );
      // Im Sinnpfad entscheidet die Hausordnung (siehe "Die Hausordnung kommt
      // in der Ausgabe an" oben); sonst wie bisher der Wert.
      const inReihe = (liste: HybridResult[]): HybridResult[] => (hausWerte
        ? ordneNachHausordnung(liste, hausRang)
        : liste.sort((a, b) => b.hybridScore - a.hybridScore));
      const hybridResults = inReihe(hier.map((h) => h.r));
      // Genannt wird nur, was ohne die Trennung in dieser Antwort gestanden haette, und nur mit Beleg.
      const ferngehalten = woanders.size === 0 ? [] : inReihe([...alleSichtbaren]).slice(0, verlangt ?? TIEFE_VOLL)
        .filter((r) => istBelegt(r)).flatMap((r) => {
          const projekt = [...woanders].find(([, l]) => l.some((x) => x.r === r))?.[0];
          return projekt ? [{ projekt, topic: r.key.slice(LEKTION_KOPF.length) }] : [];
        });
      if (!istMehrmandant()) zaehleFerngehaltene(ferngehalten.length);
      const anderswo = anderswoZeile(ferngehalten);

      /*
       * ── Ersetzte Fassungen verdraengen, NICHT verschlucken (exa5ya3w2m0w) ──
       *
       * Die gueltige Fassung steht am Platz der ersetzten (nachfolge.ts), die
       * alte wird GENANNT. Darf der Fragende die Nachfolgerin nicht sehen, ist sie
       * geloescht oder vom Tuersteher markiert, bleibt die alte stehen. Zwei
       * Lektionen zum selben Thema OHNE Ersetzungs-Verweis bleiben unangetastet
       * beide stehen: sonst waere aus dem Mischen ein stilles Verschlucken
       * geworden (Gegenprobe im Test).
       */
      const bereichNotizen = [bereich.hinweis, anderswo].filter(Boolean);
      const ersetzungsNotizen: string[] = [...bereichNotizen];
      // Widerlegte Lektionen (recall-vorrang.ts): genannt, nie als Treffer gezeigt.
      let widerlegtNotizen: string[] = [];
      {
        const LEKTION = 'cachly:lesson:best:';
        type Alt = { ersetzt_durch?: string; ersetzt_am?: string; ersetzt_grund?: string };
        const alte = new Map<string, Alt>();
        for (const r of hybridResults) {
          if (!r.key.startsWith(LEKTION)) continue;
          const ld = safeJsonParse<Alt>(r.content, {});
          if (ld.ersetzt_durch) alte.set(r.key.slice(LEKTION.length), ld);
        }
        if (alte.size > 0) {
          const nachfolge = await findeNachfolger([...alte].map(([topic, l]) => ({ topic, ersetzt_durch: l.ersetzt_durch })), {
            lade: async (topics) => {
              const werte = await redis.mget(...topics.map((t) => LEKTION + t));
              return new Map(topics.map((t, i) => [t, werte[i] ?? null]));
            },
            // Karte pguy341m6u7s: private, unlesbare und fremde Gruppen-Fassungen werden nie beim Namen genannt.
            sichtbar: (inhalt) => {
              const nf = leseOderNull<{ visibility?: string; group?: string }>(inhalt);
              return darfHeraus(nf) && lessonVisibleToScope(nf.group, requesterScopes, requesterIsAdmin);
            },
            verdaechtig: (inhalt) => istMarkiert(safeJsonParse<{ tags?: unknown }>(inhalt, {})),
          }).catch(() => new Map<string, Nachfolge>());
          const { liste, verdraengt } = setzeNachfolger(hybridResults, nachfolge);
          hybridResults.splice(0, hybridResults.length, ...liste);
          for (const { alt, neu } of verdraengt) {
            const l = alte.get(alt)!;
            const grund = String(l.ersetzt_grund ?? '').trim();
            // Der Rangwert der alten Fassung gilt fuer die neue mit (knapper Sieg, unten).
            const p = hausPunkte.get(LEKTION + alt);
            if (p !== undefined) hausPunkte.set(LEKTION + neu, Math.max(p, hausPunkte.get(LEKTION + neu) ?? -Infinity));
            ersetzungsNotizen.push(
              `↷ \`${alt}\` hidden — replaced by \`${neu}\`${l.ersetzt_am ? ` on ${l.ersetzt_am.slice(0, 10)}` : ''}${grund ? ` — reason: ${grund}` : ' — no reason recorded'}`,
            );
          }
          for (const [alt, n] of nachfolge) {
            if (n.art === 'unsichtbar') {
              ersetzungsNotizen.push(`↷ \`${alt}\`: replaced by a version that is not visible to the team — this version stays the best visible answer.`);
            } else if (n.art === 'geloescht') {
              // Karte g4j4fy030fsp: nicht in ein totes Thema schicken.
              ersetzungsNotizen.push(`↩️ \`${alt}\` was replaced by \`${n.topic}\` — the successor was deleted, so this version applies again (confirm it when you can).`);
            } else if (n.art === 'ring') {
              ersetzungsNotizen.push(`⚠️ \`${alt}\`: its replacement links run in a circle — check which version applies.`);
            }
          }
        }
        const geltend = ohneWiderlegte(hybridResults);
        widerlegtNotizen = geltend.notizen;
        ersetzungsNotizen.push(...widerlegtNotizen);
        const abgestuft = stufeVeraltetesAb(geltend.liste, (r) => istBelegt(r));
        hybridResults.splice(0, hybridResults.length, ...abgestuft);
      }
      // Karte 4l030ay5xtj9: eine Tatsache mit gilt_bis in der Vergangenheit
      // wird nicht mehr als AKTUELL angeboten — die Notiz sagt es, der
      // Treffer bleibt auffindbar. Er steht hinter bis zu drei gueltigen, belegten
      // Treffern (stufeVeraltetesAb). Das blosse ALTER bleibt ohne Einfluss: es
      // riss am 19.08. alle Bench-Floors.
      for (const r of hybridResults) {
        if (!r.key.startsWith('cachly:lesson:best:')) continue;
        const ld = safeJsonParse<{ gilt_bis?: string; ersetzt_durch?: string }>(r.content, {});
        // Mit ersetzt_durch hat der Block oben schon gesagt, was gilt.
        if (ld.gilt_bis && !ld.ersetzt_durch && Date.parse(String(ld.gilt_bis)) < Date.now()) {
          ersetzungsNotizen.push(
            `⏳ \`${r.key.replace('cachly:lesson:best:', '')}\` was valid until ${String(ld.gilt_bis).slice(0, 10)} — history, not a current fact.`,
          );
        }
        // Karte rm_mx5qp38e_g61x Luecke 3: eine faellige Frist auch hier zeigen,
        // nicht nur im Briefing. Leer, solange sie weiter als der Vorlauf weg ist.
        const frist = fristHinweis({ ...(safeJsonParse<Record<string, unknown>>(r.content, {})), topic: r.key.replace('cachly:lesson:best:', '') } as FristLektion);
        if (frist) ersetzungsNotizen.push(frist.replace('⏰ ', `⏰ \`${r.key.replace('cachly:lesson:best:', '')}\`: `));
        // Karte rm_mx5qp38e_g61x Teil 2: ein gruener CI-Lauf nach dem Fehler. Seit 27.12.2026 nur
        // noch zum Nachsehen (CACHLY_RECALL_AUDIT=1), sonst steht sie nicht mehr in der Liste.
        {
          const ld = safeJsonParse<{ vermutlich_widerlegt?: unknown }>(r.content, {});
          const marke = istWiderlegt(ld) ? widerlegtZeile(ld.vermutlich_widerlegt) : '';
          if (marke) ersetzungsNotizen.push(marke.replace('🟡 ', `🟡 \`${r.key.replace('cachly:lesson:best:', '')}\`: `));
        }
        // Der Lesepfad zu lesson_verified(haelt=false). Jemand hat den
        // Pruefbefehl laufen lassen und etwas anderes vorgefunden. Das gehoert
        // UEBER die Treffer, nicht in die Rangfolge: der Treffer bleibt
        // auffindbar, aber niemand liest ihn mehr ahnungslos.
        //
        // Ohne diesen Pfad waere die Markierung geschrieben und unsichtbar —
        // genau die Bauform, gegen die das Feld angetreten ist.
        const gefallen = safeJsonParse<{
          pruefung_gefallen_am?: string; pruefung_befund?: string;
          pruefung_umgebung_am?: string; pruefung_umgebung_befund?: string;
        }>(r.content, {});
        if (gefallen.pruefung_gefallen_am) {
          const thema = r.key.replace('cachly:lesson:best:', '');
          const wann = String(gefallen.pruefung_gefallen_am).slice(0, 10);
          const was = String(gefallen.pruefung_befund ?? '').trim().slice(0, 200);
          ersetzungsNotizen.push(
            `❌ \`${thema}\` — Pruefung am ${wann} FEHLGESCHLAGEN`
            + (was ? `: ${was}` : ''),
          );
        } else if (gefallen.pruefung_umgebung_am) {
          // ursache="umgebung": die Pruefung kam nicht bis zur Behauptung.
          // Kein ❌ — wer das liest, soll die Lektion nicht ueberspringen.
          const thema = r.key.replace('cachly:lesson:best:', '');
          const wann = String(gefallen.pruefung_umgebung_am).slice(0, 10);
          const was = String(gefallen.pruefung_umgebung_befund ?? '').trim().slice(0, 120);
          ersetzungsNotizen.push(
            `ℹ️ \`${thema}\` — Pruefung am ${wann} an der Umgebung gescheitert, `
            + 'sagt nichts ueber die Lektion' + (was ? `: ${was}` : ''),
          );
        }
      }

      // Abhakliste 4.5: Lektionen, deren `gilt_fuer` nicht zu den Versionen dieses
      // Projekts passt, stehen hinter den passenden (nichts wird entfernt). Ohne
      // `gilt_fuer` unter den Treffern: kein Dateizugriff, keine Aenderung.
      // HTTP-Modus: die Versionen des SERVERS (sein Arbeitsordner, Pfade aus dem Aufruf)
      // sagen nichts ueber das Projekt des Aufrufers — und das Lesen waere ein Weg
      // auf die Platte des Servers. Dort bleibt es bei der normalen Rangfolge.
      const versionsHinweise = istMehrmandant()
        ? new Map<string, string>()
        : stufeSucheNachProjektversion(hybridResults, contextFiles);

      /*
       * ── Beinahe-Duplikate benennen, nicht aufloesen (01.09.2026) ─────────
       *
       * Die Ersetzungs-Mechanik oben greift nur bei EXPLIZITEM Verweis
       * (ersetzt_durch) oder Ablaufdatum (gilt_bis). Zwei fast gleiche
       * Eintraege ohne Verweis — der haeufigste Fall, wenn ein Fakt neu
       * gelernt wird, ohne den alten zu kennen — standen bis heute
       * unkommentiert nebeneinander, und der Leser hat geraten.
       *
       * Der Hinweis nennt beide mit Datum und WAEHLT NICHT: neuer heisst
       * nicht gueltiger (Zeitstempel-Falle), aber wer beide Daten sieht,
       * kann pruefen statt raten. Verglichen werden nur die ANGEZEIGTEN
       * Treffer (kleines Fenster, quadratischer Vergleich bleibt billig),
       * ueber die vorhandenen Volltext-Vektoren des Bestands.
       */
      /** Sagen zwei Lektionen (Schluessel) fast dasselbe? Ohne Vektoren: nein. */
      const fastGleich = (a: string, b: string): boolean => {
        const va = vektorbestand.rohvektor(a.replace('cachly:lesson:best:', ''));
        const vb = vektorbestand.rohvektor(b.replace('cachly:lesson:best:', ''));
        return !!va && !!vb && kosinus(va, vb) >= NAHDUPLIKAT_SCHWELLE;
      };
      const nahduplikatNotizen: string[] = [];
      {
        // Selbstversorgend: der Bestand hat einen 60-s-Zwischenspeicher —
        // im Normalfall ist das ein No-op, im Nur-Wort-Pfad (kein
        // Einbettungsdienst fuer die FRAGE, aber Vektoren im Bestand) laedt
        // es die Vektoren, ohne die der Vergleich stumm bliebe.
        // Nicht bei knappem Heap (speicher-wache.ts): dann bleibt der
        // Vergleich mit dem, was schon geladen ist — oder stumm.
        if (!speicherKnapp() && !imBau) await bisFrist(vektorbestand.aktualisiere(redis).catch(() => {}), frist);
        const fenster = hybridResults.slice(0, 8).filter((r) => r.key.startsWith('cachly:lesson:best:'));
        for (let i = 0; i < fenster.length; i++) {
          for (let j = i + 1; j < fenster.length; j++) {
            const a = fenster[i].key.replace('cachly:lesson:best:', '');
            const b = fenster[j].key.replace('cachly:lesson:best:', '');
            if (!fastGleich(fenster[i].key, fenster[j].key)) continue;
            const tsVon = (inhalt: string | undefined): string => {
              const ld = safeJsonParse<{ ts?: string; verified_at?: string }>(inhalt ?? '', {});
              return String(ld.verified_at ?? ld.ts ?? '').slice(0, 10) || 'no date';
            };
            nahduplikatNotizen.push(
              `⚠️ \`${a}\` (${tsVon(fenster[i].content)}) and \`${b}\` (${tsVon(fenster[j].content)}) say almost the same — `
              + 'check which version fits your case; the newer one is not automatically right.',
            );
          }
        }
        if (nahduplikatNotizen.length > 3) nahduplikatNotizen.length = 3;
      }
      ersetzungsNotizen.push(...nahduplikatNotizen);

      // ── Versuch (Messtechnik, siehe versuch.ts) ───────────────────────────────
      //
      // Standardmaessig AUS: `versuchStart()` gibt dann `null` zurueck, und
      // dieser ganze Block tut nichts — `hybridResults` bleibt unangetastet,
      // nichts wird nach Redis geschrieben, kein Zeichen im Text aendert sich.
      // Erst mit `CACHLY_VERSUCH=an` UND gesetztem Salz greift die Zuteilung.
      // ── Karte 0u9s8qoopwhr: Rang-Abstand festhalten ─────────────────────
      // Mit wachsendem Bestand ruecken die Punktzahlen zusammen, bis die
      // Reihenfolge kein Signal mehr traegt — nichts wird rot, die Antworten
      // werden nur schlechter (Mudassir Khan, 02.09.2026: "score spread is
      // the one people skip"). Festgehalten wird der Abstand zwischen Rang 1
      // und Rang 5 (oder dem letzten Treffer); brain_doctor mittelt ueber die
      // letzten 200 Abrufe. Ein Schreibvorgang je Abruf, nie blockierend.
      if (hybridResults.length >= 2) {
        const erster = hybridResults[0].hybridScore;
        const fuenfter = hybridResults[Math.min(4, hybridResults.length - 1)].hybridScore;
        const abstand = Math.max(0, erster - fuenfter);
        void (async () => {
          try {
            await redis.lpush('cachly:recall:spread', JSON.stringify({ ts: new Date().toISOString(), spread: Number(abstand.toFixed(4)), n: hybridResults.length }));
            await redis.ltrim('cachly:recall:spread', 0, 199);
          } catch { /* die Kennzahl darf nie einen Abruf brechen */ }
        })();
      }

      const versuchSalz = versuchStart();
      let versuchKennung = '';
      let versuchTeil: VersuchProtokollTeil | null = null;
      if (versuchSalz !== null) {
        versuchKennung = neueKennung();
        const hoechstePunktzahl = hybridResults[0]?.hybridScore ?? 0;
        const ergebnis = wendeZuteilungAn(
          hybridResults.map((r) => ({ key: r.key, content: r.content, punktzahl: r.hybridScore })),
          versuchKennung,
          versuchSalz,
          hoechstePunktzahl,
        );
        if (ergebnis.weggelassenesThema !== undefined) {
          // HOLD: der bisher beste Treffer wird aus der ausgelieferten Liste
          // entfernt. Die uebrigen Treffer und ihre Reihenfolge bleiben gleich.
          hybridResults.splice(0, 1);
        } else if (ergebnis.markierungGesetzt && hybridResults[0] && ergebnis.treffer[0]) {
          // DELIVER: derselbe Treffer, aber sein Inhalt traegt jetzt die
          // Kanarien-Markierung am Ende von `what_worked`.
          hybridResults[0] = { ...hybridResults[0], content: ergebnis.treffer[0].content };
        }
        versuchTeil = {
          frage: query,
          hoechstePunktzahl,
          themen: [], // unten befuellt, sobald feststeht, was wirklich sichtbar ist
          zulassungsfaehig: ergebnis.zulassungsfaehig,
          zulassungsGrund: ergebnis.zulassungsGrund,
          zuteilung: ergebnis.zuteilung,
          weggelassenesThema: ergebnis.weggelassenesThema,
          markierungGesetzt: ergebnis.markierungGesetzt,
        };
      }

      // ── Teaser-Gate: free tier over its recall limit hides the long tail ──────
      zeitpunkt('smart_recall: Notizen und Duplikate fertig');
      const recallGate = await vorAbrufgrenze;
      zeitpunkt('smart_recall: Abruf-Grenze abgefragt');
      // Depth gate: once a free user is over their (monthly, goodwill-adjusted)
      // recall limit, the LONG TAIL is withheld — never the top hit. The rule
      // lives in recall-tiefe.ts with tests (GROW-043), because it used to live
      // only in a comment while the branch said `? 0 :` and returned nothing.
      const gateActive = recallGate.reached;
      const tiefe = recallTiefe({ ueberLimit: gateActive, gesamt: hybridResults.length, volleTiefe: verlangt ?? TIEFE_VOLL });
      // Kompakt-Modus (CACHLY_RECALL_COMPACT=1, 02.09.2026): Bench-Sitzungen
      // trugen ~24.000 Zeichen Werkzeugtext je Sitzung, in JEDER Folgerunde
      // neu gesendet — 210.000 Input-Token gegen 40.000 ohne Gedaechtnis. Der
      // Modus zeigt die drei besten Treffer ohne Score-Prosa, ohne Beleg-
      // Statistik und ohne Feedback-Bitte. Rangfolge und Abstention bleiben
      // unveraendert; nur die Darstellung wird schmaler.
      // Fuenf statt drei Treffer (Widerlegungsauftrag 02.09.2026, Einwand 3):
      // die Bench wertet den TEXT der Antwort, und aus den Aufzeichnungen
      // laesst sich der Gold-Rang nicht rekonstruieren — fuenf halbiert das
      // Risiko eines Treffers auf Rang 4/5 und spart trotzdem gut ein Drittel.
      const kompakt = process.env.CACHLY_RECALL_COMPACT === '1';
      // Wie viele Treffer der Kompakt-Modus zeigt. Fuenf ist die Voreinstellung;
      // CACHLY_RECALL_COMPACT_HITS setzt sie um, begrenzt auf 1 bis 20.
      //
      // Warum das verstellbar wurde (03.09.2026): Gemessen an den Mitschriften
      // beider Bench-Laeufe sieht eine Antwort im teuren Stand 15,7 verschiedene
      // Sitzungen, im schlanken nur 6,3 — und in vier von zehn Zellen kommt gar
      // kein Stueck der richtigen Sitzung an. Das ist der groesste gemessene
      // Einzelposten. 86 % der gezeigten Stuecke stammen ohnehin aus je eigener
      // Sitzung, die Vielfalt ist also ausgereizt; es fehlt schlicht Menge.
      //
      // Der Preis ist gerechnet, nicht geschaetzt: ein Treffer kostet 400
      // Zeichen Vorschau, also rund 100 Token. Fuenf zusaetzliche Treffer sind
      // 500 Token je Abruf — bei 68.329 Token je Bench-Zelle unter einem
      // Prozent. Die Vorschaulaenge bleibt bei 400 und wird ausdruecklich NICHT
      // angetastet: kuerzere Vorschau ist gemessen und verworfen (bei 3 von 11
      // unloesbaren Zellen stand die Tatsache bei Zeichen 288 bis 370).
      // Ausserhalb des Kompakt-Modus gilt seit 21.10.2026 der volle Text
      // (RECALL_VOLLTEXT_ZEICHEN); der Kompakt-Modus bleibt bei 400.
      const kompaktTreffer = (() => {
        const roh = Number.parseInt(process.env.CACHLY_RECALL_COMPACT_HITS ?? '', 10);
        return Number.isFinite(roh) ? Math.min(20, Math.max(1, roh)) : 5;
      })();
      const visibleCount = kompakt ? Math.min(kompaktTreffer, tiefe.sichtbar) : tiefe.sichtbar;

      // ── Build output ──────────────────────────────────────────────────────────
      const lines: string[] = [`🧠 **Smart Recall** for: _"${query}"_\n`];
      /** Setzt das Ergebnis vor die Frage in der ersten Zeile (quittung.ts). Im Kompakt-Modus (Bench) nie. */
      const setzeKopf = (ergebnis: string): void => {
        if (ergebnis && !kompakt) lines[0] = `🧠 **Smart Recall**${ergebnis} · for: _"${query}"_\n`;
      };
      {
        const zurueckZeile = zurueckgehaltenZeileAusRohwerten(markierteTreffer);
        if (zurueckZeile) lines.push(`> ⚠ ${zurueckZeile}\n`);
      }

      // Warm goodwill note — shown the month a free user is gifted +250 recalls.
      if (recallGate.goodwillMessage) {
        lines.push(`${recallGate.goodwillMessage}\n`);
      }

      if (crossAuthorThisCall > 0) {
        lines.push(`> 👥 **Team knowledge reuse** — ${crossAuthorThisCall} of these lesson${crossAuthorThisCall !== 1 ? 's were' : ' was'} written by a teammate. This is the value only a shared brain delivers.\n`);
      }

      // File-context personalization banner
      const ctxBoosted = hybridResults.filter(r => r.contextBoost).length;
      if (ctxBoosted > 0) {
        lines.push(`> 📁 **Personalized** — ${ctxBoosted} lesson${ctxBoosted !== 1 ? 's' : ''} boosted because ${ctxBoosted !== 1 ? 'they match' : 'it matches'} your current file context (${contextFiles.slice(0, 3).join(', ')}${contextFiles.length > 3 ? ', …' : ''})\n`);
      }

      // Show sub-query info if multi-topic was detected
      const subQueries = splitMultiQuery(query);
      if (subQueries.length > 1) {
        lines.push(`_Detected ${subQueries.length} sub-topics:_ ${subQueries.map((s, i) => `${i + 1}. "${s}"`).join(', ')}\n`);
      }

      /*
       * ── "Nicht im Bestand" ist eine Antwort (Karte bninni0fimfy) ───────────
       *
       * Ein Abruf lieferte bisher IMMER etwas: die Rangfolge sortiert, und was
       * oben liegt, wird gezeigt — auch wenn der beste Treffer mit der Frage
       * nichts zu tun hat. Fuer den Leser sieht ein schwacher Treffer genauso
       * aus wie ein starker; die Zahl daneben liest niemand.
       *
       * Gemessen 13.08.2026: 21 Prozent der automatisch eingeblendeten
       * Lektionen passten nicht zur Aufgabe.
       *
       * WICHTIG — hier wird bewusst NICHT `hybridScore` uebergeben. Der ist
       * min-max normiert und damit relativ: ein einzelner Treffer bekommt
       * immer 0, der beste einer Liste immer 1. Uebergeben werden die drei
       * absoluten Belege `wortBelege` (Wortabgleich), `semScore`
       * (Bedeutungsnaehe) und `ckgScore` (Kante). Herleitung: abstention.ts.
       *
       * Die Zurueckhaltung greift NUR, wenn KEIN Treffer belegt ist — sie
       * filtert nicht die schwachen heraus. Entweder die Liste taugt, oder sie
       * taugt nicht.
       */
      const abstention = beurteileTreffer(
        hybridResults.map((r) => ({ wortBelege: r.wortBelege, wortGewicht: r.wortGewicht, semScore: r.semScore, lokalNaehe: r.lokalNaehe, ckgScore: r.ckgScore })),
      );
      if (abstention.schweigen) {
        void vermerkeAusgang(redis, instance_id, 'schweigen');
        setzeKopf(keinTrefferKopf());
        lines.push(abstentionSatz(abstention));
        // Ohne die Bedeutungssuche heisst "nichts gefunden" nur "kein gemeinsames Wort".
        if (lauf.zuSpaet) lines.push('', sinnBudgetZeile());
        // Der einzige passende Treffer war widerlegt: das ist die Antwort, nicht Stille.
        const statt = [...widerlegtNotizen, ...bereichNotizen];
        if (statt.length > 0) lines.push('', ...statt.map((n) => `> ${n}`));
        // Zweite Stufe (01.12.2026, SINN_LOKAL_HINWEIS_SCHWELLE): kein Beleg,
        // aber eine Lektion liegt nach Bedeutung nah. Statt still zu bleiben,
        // die naechsten als UNBESTAETIGT zeigen. Gilt nur hier, im
        // ausdruecklichen Abruf, nie in der automatischen Einblendung.
        const nahNachSinn = hybridResults
          .filter((r) => r.key.startsWith('cachly:lesson:best:') && (r.lokalNaehe ?? 0) >= SINN_LOKAL_HINWEIS_SCHWELLE)
          .sort((a, b) => (b.lokalNaehe ?? 0) - (a.lokalNaehe ?? 0))
          .slice(0, SINN_LOKAL_HINWEIS_ANZAHL);
        if (nahNachSinn.length > 0) {
          lines.push('', '🔎 **Closest by meaning — unconfirmed.** No shared words; check that a lesson fits before you rely on it:');
          for (const r of nahNachSinn) {
            lines.push(`  **${r.key.slice('cachly:lesson:best:'.length)}** _(meaning similarity ${(r.lokalNaehe ?? 0).toFixed(2)})_`);
            lines.push(...recallVorschau(r.key, r.content, 300));
          }
        }
        lines.push(...await raumTrefferZeilen(redis, query));
        return lines.join('\n');
      }

      // Rauschen aus der Anzeige (recall-rauschen.ts): Treffer ohne Beleg ("BM25: 0.00", "no evidence")
      // verschwinden, sobald mindestens ein belegter da ist. Rangfolge unberuehrt.
      const rauschFussZeile = (() => {
        const e = filtereRecallRauschen(hybridResults, sinnAngewandt ? SCHUTZ_KOPF : 0);
        if (e.behalten.length === hybridResults.length) return '';
        hybridResults.splice(0, hybridResults.length, ...e.behalten);
        return rauschFuss(e);
      })();

      // Der dritte Ausgang (Fellegi & Sunter 1969): ein knapper Sieg im
      // Topf ist ein Ratespiel, kein Befund. Die Treffer bleiben sichtbar
      // — der Satz davor nimmt ihnen nur die falsche Autoritaet.
      // Schwelle 0,05: auf Haelfte A eingestellt, genau EINMAL auf B
      // bestaetigt (8,9 falsche je richtiger abgelehnter Antwort).
      // Zahlen und Werkzeug: rangfolge.ts, dritter-ausgang-messen.ts.
      const spitze = spitzenAbstand(hybridResults.map((r) => r.key), hausPunkte, fastGleich);
      const ohnePraefix = (k: string): string => k.replace('cachly:lesson:best:', '');
      const knapp = spitze && knapperSiegSatz(spitze.abstand, [ohnePraefix(spitze.erster), ohnePraefix(spitze.zweiter)]);
      if (knapp) lines.push(knapp, '');
      void vermerkeAusgang(redis, instance_id, knapp ? 'knapp' : 'beantwortet');

      // Passende Regeln dieses Brains stehen vor den Treffern (recall-vorrang.ts), zusaetzlich zu
      // ihnen. Erst hier: Rangfolge und "No clear winner" darueber sehen davon nichts. Bei fester
      // Trefferzahl (limit, Kompakt-Modus) zaehlen sie mit; ueber der Abrufgrenze entfallen sie.
      const hoechstens = (sichtbar: number): number => (kompakt || verlangt !== undefined ? sichtbar : Infinity);
      const regelnVorn = gateActive ? [] : regelnZurFrage(query, hybridResults).slice(0, hoechstens(visibleCount) - 1);
      if (regelnVorn.length > 0) ersetzungsNotizen.push(`📌 Active rules of this brain first (${regelnVorn.length}). They win over older notes.`);
      const regelMarke = (r: HybridResult): string => (regelnVorn.includes(r) ? ' · 📌 active rule' : '');

      if (hybridResults.length > 0) {
        // Golem 28.11.2026: Dateien der gezeigten Lektionen seit dem Schreiben
        // geaendert? EIN Git-Durchlauf fuer alle Treffer (datei-geaendert.ts).
        // Nur Anzeige — die Rangfolge oben ist schon fertig und sieht es nie.
        const geaenderteDateien = new Map<string, string>();
        {
          const kandidaten = hybridResults.slice(0, 12).filter((r) => r.key.startsWith('cachly:lesson:best:'));
          const zeilen = await aenderungsHinweise(kandidaten.map((r) => safeJsonParse<LektionMitPfaden | null>(r.content, null)));
          kandidaten.forEach((r, i) => { if (zeilen[i]) geaenderteDateien.set(r.key, zeilen[i]); });
        }
        const hasCKG = hybridResults.some(r => r.ckgScore !== undefined);
        // Bedeutungssuche hat stattgefunden, wenn der Sinnpfad die Rangfolge
        // gebaut hat (sinnAngewandt) ODER die alte Kontext-Suche Treffer
        // brachte. Bis zum 21.10.2026 zaehlte hier nur semHits: in LoCoMo
        // Lauf 5 hiessen alle 1.529 Abrufe "keyword", obwohl 1.002 davon
        // einen Treffer mit Wortwert 0 zeigten — erreichbar nur ueber Vektoren.
        const bedeutung = sinnAngewandt || semHits.length > 0;
        const modeLabel = bedeutung && hasCKG
          ? `keyword + semantic + CKG hybrid`
          : bedeutung
          ? `keyword + semantic hybrid`
          : hasCKG
          ? `keyword + CKG hybrid`
          : `keyword`;
        const anzeigeAuswahl = subQueries.length <= 1
          ? waehleAnzeigeTreffer(hybridResults, visibleCount, {
              kompakt,
              belegteGesamt: abstention.belegte,
              istBelegt: (r) => istBelegt({
                wortBelege: r.wortBelege,
                wortGewicht: r.wortGewicht,
                semScore: r.semScore,
                lokalNaehe: r.lokalNaehe,
                ckgScore: r.ckgScore,
              }),
            })
          : { sichtbar: hybridResults.slice(0, visibleCount), uebersprungenOhneBeleg: 0 };
        const angezeigteTreffer = mitRegelnVorn(anzeigeAuswahl.sichtbar, regelnVorn, hoechstens(visibleCount));
        // Mehrere Themen in einer Frage: dort zeigt ein eigener Zweig (unten) die Treffer je Teilfrage.
        const tiefeMehrthemig = recallTiefe({ ueberLimit: gateActive, gesamt: hybridResults.length, volleTiefe: verlangt ?? TIEFE_VOLL_MEHRTHEMIG });
        const mehrthemenSichtbar = subQueries.length <= 1 ? []
          : mitRegelnVorn(hybridResults.slice(0, tiefeMehrthemig.sichtbar), regelnVorn, hoechstens(tiefeMehrthemig.sichtbar));
        // Teilt nur Worte mit der Frage, gehoert aber zu etwas anderem (geltungs-marke.ts): Platz und Text bleiben.
        const inAnzeige = subQueries.length > 1 ? mehrthemenSichtbar : angezeigteTreffer;
        const andere = new Set([...andererBereich(query, inAnzeige.map((r) => ({
          topic: r.key.startsWith(LEKTION_KOPF) ? r.key.slice(LEKTION_KOPF.length) : '', wort: r.bm25Score, naehe: r.lokalNaehe ?? r.semScore,
        })))].map((i) => inAnzeige[i]).filter((r) => r.key.startsWith(LEKTION_KOPF)));
        if (andere.size > 0) ersetzungsNotizen.push(`"${ANDERER_BEREICH}" = shares words, but is about something else: do not mix it into this task.`);
        // Die erste Zeile: der beste belegte Treffer zur Frage, ohne klaren Sieger die zwei besten.
        setzeKopf(knapp && spitze
          ? knappKopf(ohnePraefix(spitze.erster), ohnePraefix(spitze.zweiter))
          : recallKopf(inAnzeige
            .filter((r) => r.key.startsWith(LEKTION_KOPF) && !andere.has(r)
              && istBelegt({ wortBelege: r.wortBelege, wortGewicht: r.wortGewicht, semScore: r.semScore, lokalNaehe: r.lokalNaehe, ckgScore: r.ckgScore }))
            .map((r) => ({ ...safeJsonParse<KopfLektion>(r.content, {}), topic: r.key.slice(LEKTION_KOPF.length) }))));
        /** In welchem Ordner die Lektion spielt, und ob sie zu etwas anderem gehoert als zur Frage. */
        const bereichMarke = (r: HybridResult): string => {
          const ort = r.key.startsWith(LEKTION_KOPF) ? geltungsort(safeJsonParse<EinblendLektion>(r.content, {} as EinblendLektion)) : '';
          return `${ort ? ` · [${ort}]` : ''}${andere.has(r) ? ` · ${ANDERER_BEREICH}` : ''}`;
        };
        // Die Quittung fuer den Menschen (quittung.ts): gleich unter der Kopfzeile, mit dem besten gezeigten
        // Treffer. Nicht im Kompakt-Modus (Bench): dort bleibt die Antwort rein, und die Messung unveraendert.
        if (!kompakt) {
          const quittung = quittungsZeile(
            angezeigteTreffer
              .filter((r) => r.key.startsWith('cachly:lesson:best:'))
              .map((r) => {
                const l = safeJsonParse<{ ts?: unknown; verified_at?: unknown }>(r.content, {});
                return { topic: r.key.slice('cachly:lesson:best:'.length), ts: l.ts, verified_at: l.verified_at };
              }),
          );
          if (quittung) lines.splice(1, 0, `${quittung}\n`);
        }
        // Die Kopfzahl nannte bis 0.10.227 ALLE Treffer (40), die Liste zeigte
        // aber nur die ersten (8) — ki-05, 04.11.2026. Jetzt: gezeigt von gefunden.
        const gezeigt = angezeigteTreffer.length;
        lines.push(
          `### 🔍 Results (${gezeigt < hybridResults.length && subQueries.length <= 1
            ? `showing ${gezeigt} of ${hybridResults.length}`
            : hybridResults.length} — ${modeLabel})\n`,
        );
        if (lauf.zuSpaet) lines.push(`${sinnBudgetZeile()}\n`);
        // Population ausweisen (Karte kdnqoilo1fs7, eligible_seen): wie viele
        // der gezeigten Treffer die Beleg-Schwelle EINZELN passiert haben.
        // Mikhails count:0-Fall an unserem Recall — "gezeigt" ist nicht
        // "belegt". Reine Anzeige aus der schon berechneten Abstention, KEIN
        // Eingriff in die Rangfolge: die Bench-Floors bleiben unberuehrt.
        // Die Beleg-Zeile bleibt AUCH im Kompakt-Modus (Widerlegungsauftrag
        // 02.09.2026, Einwand 6): bei zwei aehnlich klingenden Lektionen ist
        // sie der einzige Hinweis, welche Treffer einen Beleg tragen und welche
        // nur Nachbarschaft sind — in superseded/contradictory entscheidend.
        if (abstention.belegte < hybridResults.length) {
          // Karte 4z5vk0zdnm00: das ALTER der belegten Treffer gehoert mit in
          // den Grund ("is this still true?"). Der Zeitstempel wird NUR fuer
          // die Anzeige gezogen — die Rangfolge sieht ihn nie (ein Verfall im
          // Ranking hat schon einmal alle Bench-Floors gerissen). Datenquelle:
          // verified_at ?? ts aus dem gespeicherten Lektions-JSON; Eintraege
          // ohne Lektions-Form (ctx/idx) bleiben aussen vor.
          const belegteAlter: number[] = [];
          for (const r of hybridResults) {
            if (!r.key.startsWith('cachly:lesson:best:')) continue;
            if (!istBelegt({ wortBelege: r.wortBelege, wortGewicht: r.wortGewicht, semScore: r.semScore, lokalNaehe: r.lokalNaehe, ckgScore: r.ckgScore })) continue;
            const l = safeJsonParse<{ ts?: string; verified_at?: string }>(r.content, {});
            const stand = Date.parse(l.verified_at ?? l.ts ?? '');
            if (Number.isFinite(stand)) belegteAlter.push(Math.floor((Date.now() - stand) / 86_400_000));
          }
          const alter = alterssatzFuerBelegte(belegteAlter);
          lines.push(
            `> 📊 ${abstention.belegte} of ${hybridResults.length} backed by evidence ` +
              `(at least one matching word, close meaning or a graph link). ` +
              `The rest are only the nearest entries, not evidence.` +
              (alter ? ` ⏳ ${alter}` : '') +
              `\n`,
          );
        }
        ersetzungsNotizen.push(...versionsNotizen(hybridResults.slice(0, visibleCount), versionsHinweise));
        if (ersetzungsNotizen.length > 0) {
          lines.push(...ersetzungsNotizen.map((n) => `> ${n}`), '');
        }

        // Fuer decision_hint: nur belegte Treffer. Die uebrigen sind Nachbarn, keine Belege zur Frage.
        const alsGezeigt = (treffer: HybridResult[]) => treffer
          .filter((r) => istBelegt({ wortBelege: r.wortBelege, wortGewicht: r.wortGewicht, semScore: r.semScore, lokalNaehe: r.lokalNaehe, ckgScore: r.ckgScore }))
          .map((r) => {
            const id = alterSchluessel(redis, r.key);
            const istLektion = id.startsWith('cachly:lesson:best:');
            return { id: istLektion ? id.slice('cachly:lesson:best:'.length) : id, istLektion, content: r.content };
          });
        // Group by sub-query for multi-topic queries
        if (subQueries.length > 1) {
          const grouped = new Map<string, HybridResult[]>();
          merkeGezeigt(args, alsGezeigt(mehrthemenSichtbar));
          const klartextMapMulti = await leseKlartextSchichtenBatch(redis, mehrthemenSichtbar);
          const auffaelligMulti = await verdaechtigeNotizen(redis, mehrthemenSichtbar.map((r) => r.key));
          for (const r of mehrthemenSichtbar) {
            const sq = r.subQuery ?? query;
            if (!grouped.has(sq)) grouped.set(sq, []);
            grouped.get(sq)!.push(r);
          }
          for (const [sq, results] of grouped) {
            lines.push(`**Topic: "${sq}"** (${results.length} results)\n`);
            // Mehrthemen-Zweig kompakt wie der einthemige (Einwand 4): sonst
            // bliebe jede Mehrthemen-Anfrage bei voller Zeichenlast. Eine verlangte
            // Trefferzahl gilt auch hier; die Summe deckelt tiefeMehrthemig.
            for (const r of results.slice(0, kompakt ? 2 : (verlangt ?? 4))) {
              const label = alterSchluessel(redis, r.key).replace('cachly:ctx:', '📝 ').replace('cachly:lesson:best:', '💡 ').replace('cachly:idx:', '📂 ');
              const scorePart = r.matchType === 'ckg'
                ? `CKG: ${(r.ckgScore ?? 0).toFixed(2)}, 🕸️ causal graph`
                : r.ckgScore !== undefined && r.bm25Score !== undefined
                ? `BM25: ${(r.bm25Score).toFixed(2)}, CKG: ${(r.ckgScore).toFixed(2)}, 🔀 hybrid`
                : r.matchType === 'hybrid'
                ? `BM25: ${(r.bm25Score ?? 0).toFixed(2)}, sem: ${((r.semScore ?? 0) * 100).toFixed(0)}%, 🔀 hybrid`
                : r.matchType === 'semantic'
                ? `sem: ${((r.semScore ?? 0) * 100).toFixed(0)}%, 🎯 semantic`
                : `BM25: ${(r.bm25Score ?? 0).toFixed(2)}, matched: ${r.matchedWords?.join(', ')}`;
              const vorschau = auffaelligMulti.has(r.key) ? [NOTIZ_ZURUECKGEHALTEN] : kompakt
                ? recallVorschau(r.key, r.content, 300)
                : recallVorschau(r.key, r.content, RECALL_VOLLTEXT_ZEICHEN, 300);
              const alterMulti = r.key.startsWith('cachly:lesson:best:') ? altersMarke(r.content) : '';
              lines.push(`  **${label}**${alterMulti}${bereichMarke(r)}${regelMarke(r)}${kompakt ? '' : ` _(${scorePart})_`}`);
              // Lesbares Brain (docs/produkt/team-puls.md P1): plain-language layer
              // stored at lesson:human:<topic> — display-only, ranking untouched.
              if (r.key.startsWith('cachly:lesson:best:')) {
                const h = klartextMapMulti.get(r.key) ?? null;
                if (h?.title) lines.push(`  📖 **${h.title}** — ${h.summary ?? ''}`);
              }
              {
                const geaendert = geaenderteDateien.get(r.key);
                if (geaendert) lines.push(`  ${geaendert}`);
              }
              for (const z of vorschau) lines.push(`  > ${z}`);
              lines.push('');
            }
          }
          const matched = [...grouped.keys()];
          const unmatched = subQueries.filter(sq => !matched.includes(sq));
          if (unmatched.length > 0) {
            lines.push(`\n⚠️ **No results for:** ${unmatched.map(s => `"${s}"`).join(', ')}`);
          }
        } else {
          merkeGezeigt(args, alsGezeigt(angezeigteTreffer));
          const klartextMap = await leseKlartextSchichtenBatch(redis, angezeigteTreffer);
          const auffaellig = await verdaechtigeNotizen(redis, angezeigteTreffer.map((r) => r.key));
          for (const r of angezeigteTreffer) {
            const label = alterSchluessel(redis, r.key).replace('cachly:ctx:', '📝 ').replace('cachly:lesson:best:', '💡 ').replace('cachly:idx:', '📂 ');
            let authorBadge = '';
            if (r.key.startsWith('cachly:lesson:best:')) {
              const ld = safeJsonParse<{ author?: string }>(r.content, {});
              if (ld.author) authorBadge = ` · 👤 ${ld.author}`;
            }
            const contextBadge = r.contextBoost ? ` · 📁 context match` : '';
            // Alter je Lektion (nur Anzeige): bei widerspruechlichen Treffern sieht die KI, welcher neuer ist.
            const alterBadge = r.key.startsWith('cachly:lesson:best:') ? altersMarke(r.content) : '';
            const scorePart = r.matchType === 'hybrid'
              ? `BM25: ${(r.bm25Score ?? 0).toFixed(2)}, sem: ${((r.semScore ?? 0) * 100).toFixed(0)}%, 🔀 hybrid`
              : r.matchType === 'semantic'
              ? `sem: ${((r.semScore ?? 0) * 100).toFixed(0)}%, 🎯 semantic`
              : `BM25: ${(r.bm25Score ?? 0).toFixed(2)}, matched: ${r.matchedWords?.join(', ')}`;
            // Kuerzer NUR bei Lektionen (Feld-Vorschau); ctx/idx-Eintraege
            // wuerden sonst mitten im rohen JSON gekappt (Einwand 5).
            // Lektionen voll bis RECALL_VOLLTEXT_ZEICHEN (LoCoMo Lauf 5).
            const vorschau = auffaellig.has(r.key) ? [NOTIZ_ZURUECKGEHALTEN] : recallVorschau(
              r.key, r.content, kompakt ? RECALL_ROH_ZEICHEN : RECALL_VOLLTEXT_ZEICHEN, RECALL_ROH_ZEICHEN,
            );
            // Treffer ohne Beleg tragen es am Eintrag selbst (ki-05, 04.11.2026):
            // sonst liest die KI nur die ersten Zeilen und haelt Nachbarn fuer Belege.
            // Nur wenn die Liste gemischt ist; bei lauter Belegten waere es Laerm.
            const ohneBelegMarke = abstention.belegte > 0 && abstention.belegte < hybridResults.length
              && !istBelegt({ wortBelege: r.wortBelege, wortGewicht: r.wortGewicht, semScore: r.semScore, lokalNaehe: r.lokalNaehe, ckgScore: r.ckgScore })
              ? ' · ⚠️ no evidence' : '';
            lines.push(kompakt
              ? `**${label}**${alterBadge}${bereichMarke(r)}${regelMarke(r)}${ohneBelegMarke}`
              : `**${label}**${authorBadge}${contextBadge}${alterBadge}${bereichMarke(r)}${regelMarke(r)} _(${scorePart})_${ohneBelegMarke}`);
            // Entscheidungs-Gedaechtnis (WOW #2): eine gemerkte Entscheidung
            // steht VOR dem Auszug — sie ist der Grund, warum diese Lektion
            // mehr ist als ein aehnlicher Text.
            {
              const entRoh = safeJsonParse<{ entscheidung?: { gegen?: string; grund?: string | null } }>(r.content ?? '', {});
              if (entRoh.entscheidung?.gegen) {
                lines.push(entscheidungsZeile({ gegen: entRoh.entscheidung.gegen, grund: entRoh.entscheidung.grund ?? null }));
              }
            }
            // Lesbares Brain (docs/produkt/team-puls.md P1): plain-language layer.
            if (r.key.startsWith('cachly:lesson:best:')) {
              const h = klartextMap.get(r.key) ?? null;
              if (h?.title) lines.push(`📖 **${h.title}** — ${h.summary ?? ''}`);
            }
            {
              // Golem 28.11.2026: Dateien der Lektion seit dem Schreiben geaendert?
              // Nur Anzeige, die Rangfolge sieht es nie (datei-geaendert.ts).
              const geaendert = geaenderteDateien.get(r.key);
              if (geaendert) lines.push(geaendert);
            }
            for (const z of vorschau) lines.push(`> ${z}`);
            lines.push('');
          }
        }

        if (rauschFussZeile) lines.push(rauschFussZeile, '');

        // ── Depth-gate footer: the top hit stayed, the tail is withheld ────────
        // Only speak when something was actually held back — announcing
        // "0 lessons withheld" would sell a wall that isn't there.
        if (gateActive && tiefe.zurueckgehalten > 0) {
          const withheld = tiefe.zurueckgehalten;
          lines.push(
            `🔒 **Free recall limit reached** (${recallGate.used}/${recallGate.limit} this month). ` +
              `Showing your top match; ${withheld} further relevant lesson${withheld !== 1 ? 's are' : ' is'} withheld. ` +
              `Your limit resets next month, or unlock your full Brain now → ${UPGRADE_URL}\n`,
          );
        }
      } else {
        lines.push(`⚠️ No matches found for: "${query}"`);
        if (lauf.zuSpaet) lines.push('', sinnBudgetZeile());
        // War der EINZIGE Treffer eine verdraengte Fassung, muss ihr
        // Wegweiser trotzdem erscheinen — sonst waere die Verdraengung
        // genau das stille Verschlucken, gegen das sie gebaut ist.
        if (ersetzungsNotizen.length > 0) {
          lines.push('', ...ersetzungsNotizen.map((n) => `> ${n}`));
        }

        // Did-You-Mean: find nearest token in index vocab
        const queryTokens = tokenize(query);
        const suggestions: string[] = [];
        if (_indexVocab.size > 0 && queryTokens.length > 0) {
          for (const qt of queryTokens.slice(0, 3)) {
            if (qt.length < 4) continue;
            let bestDist = 3;
            let bestTok = '';
            for (const v of _indexVocab) {
              if (v.length < 3 || Math.abs(v.length - qt.length) > 4) continue;
              const d = levenshtein(qt, v);
              if (d > 0 && d < bestDist) { bestDist = d; bestTok = v; }
            }
            if (bestTok) suggestions.push(`"${bestTok}" (instead of "${qt}")`);
          }
        }
        if (suggestions.length > 0) {
          lines.push(`💡 **Did you mean:** ${suggestions.join(', ')}?`);
        } else {
          lines.push(`\n💡 Tips:`);
          lines.push(`  • Try different keywords`);
          lines.push(`  • Use \`list_remembered\` to see available context`);
          lines.push(`  • Use \`recall_best_solution("topic")\` for exact topic lookup`);
        }
      }

      /*
       * ── Die Einladung zur Rueckmeldung ────────────────────────────────
       *
       * EINE Zeile, und nur wenn ueberhaupt etwas gefunden wurde. Ein
       * Werkzeug, das niemand kennt, wird nicht benutzt — und ohne diese
       * Rueckmeldung bleibt jedes Gewicht der Rangfolge eine Abtastung auf
       * 100 handgeschriebenen Fragen.
       *
       * Der Hinweis nennt BEIDE Faelle. Nur nach dem Treffer zu fragen waere
       * genau der Entwurfsfehler, den die Spur vermeiden soll: der wertvollste
       * Eintrag ist der, bei dem die richtige Lektion GAR NICHT dabei war.
       */
      if (!kompakt && hybridResults.length > 0) {
        lines.push('');
        lines.push(
          // ki-02, 04.11.2026: recall_feedback steht nicht im schlanken Katalog, ist aber
          // aufrufbar. Ohne den Weg ueber cachly_tool fand die KI das Werkzeug nicht.
          '↩︎ Did one of these help? `recall_feedback(query=…, topic=…, helped=true, rank=N)` '
          + '(not in your tool list? use `cachly_tool(tool="recall_feedback", arguments={…})`) — '
          + 'and if the right lesson was **not** in the list: the same call with `rank=0`. '
          + 'That is the only number that improves the ranking.',
        );

        /*
         * ── Der automatische Weg ──────────────────────────────────────────
         *
         * Die Zeile darueber ist eine Bitte. Bitten wirken bei einem
         * Hersteller und bei den anderen nicht.
         *
         * Deshalb merkt sich der Server hier, WAS er in welcher Reihenfolge
         * angeboten hat. Oeffnet gleich darauf jemand eine dieser Lektionen
         * (`recall_best_solution`), faellt die Platzierung von selbst an —
         * ohne dass irgendeine KI, irgendeine IDE oder irgendein Hersteller
         * etwas anders machen muss.
         *
         * Zwei Stunden Haltbarkeit: laenger waere geraten. Wer eine Lektion
         * am naechsten Tag oeffnet, tut das nicht mehr wegen dieser Suche.
         */
        const angebotene = hybridResults
          .filter((r) => r.key.startsWith('cachly:lesson:best:'))
          .map((r) => r.key.slice('cachly:lesson:best:'.length));
        /*
         * try/catch, nicht .catch(): der erste Entwurf haing ein `.catch()`
         * an den Aufruf und fiel trotzdem um. `redis.setex` ist bei manchen
         * Klienten gar nicht vorhanden — das wirft SYNCHRON einen TypeError,
         * und ein .catch() fuer abgelehnte Zusagen sieht den nie. Elf Proben
         * haben das binnen einer Minute gezeigt.
         *
         * Eine Messung darf das Produkt nie umwerfen. Wenn sie es doch tut,
         * hatte der Schutz die falsche Form.
         */
        // Stufe 2: cachly:letzter-recall sperrt das Muster fuer Mitglieder.
        const spurSchluessel = kontoSchluessel(redis, `cachly:letzter-recall:${instance_id}`);
        if (angebotene.length > 0 && darfDirektSchreiben(redis, spurSchluessel)) {
          try {
            await redis.setex(
              spurSchluessel,
              7200,
              JSON.stringify({ frage: query, themen: angebotene } satisfies LetzterRecall),
            );
          } catch { /* Die Spur darf keine Suche kaputtmachen. */ }
        }
      }

      lines.push(...await raumTrefferZeilen(redis, query));

      // ── Arm E (009): das Nacherzaehlen abstellen ──────────────────────
      //
      // Nur im Kompakt-Modus und nur mit eigenem Schalter, der AUS ist.
      // Begruendung und Messung stehen in antwort-hinweis.ts; kurz: ein
      // Modell mit Gedaechtnis schreibt selbst 2,2-mal so viel wie eines
      // ohne, und jedes Wort wird in jedem folgenden Zug erneut bezahlt.
      if (kompakt && hybridResults.length > 0) {
        const hinweis = kurzfassenHinweis();
        if (hinweis) {
          lines.push('');
          lines.push(hinweis);
        }
      }

      // Notice-Kanal auch ueber smart_recall (einmal je Prozess, geteilt mit
      // session_start): viele KI-Werkzeuge rufen smart_recall auf, ohne je
      // session_start zu nutzen. Im Kompakt-/Bench-Modus bleibt die Antwort rein.
      if (!kompakt && recallGate.notice) {
        const noticeZeilen = noticeZeilenEinmal(instance_id, recallGate.notice);
        if (noticeZeilen.length > 0) lines.push('', ...noticeZeilen);
      }

      if (!kompakt) {
        const erinnerung = claimErinnerung(resolveApiKey(), recallGate.used, instance_id, _claimGezeigt);
        if (erinnerung) lines.push('', erinnerung);
      }

      // Versuch, Abschluss: Kanarienvogel gegen die WIRKLICH zusammengebaute
      // Antwort pruefen, Markierung entfernen, Protokoll schreiben (schlaegt
      // das fehl, bleibt die Antwort trotzdem stehen — siehe schreibeTurnProtokoll).
      if (versuchSalz !== null && versuchTeil) {
        const themen = hybridResults.slice(0, visibleCount)
          .filter((r) => r.key.startsWith('cachly:lesson:best:'))
          .map((r) => r.key.slice('cachly:lesson:best:'.length));
        return schliesseVersuchAb(redis, versuchKennung, { ...versuchTeil, themen }, lines.join('\n'));
      }
      return lines.join('\n');
    }

    // ── get_api_status ────────────────────────────────────────────────────────

    case 'session_start': {
      const { instance_id, focus = '', author = '', provider = '', workspace_path = '' } = args as { instance_id: string; focus?: string; author?: string; provider?: string; workspace_path?: string };

      // ── Ein Brain, das dieser Prozess eben angelegt hat und das noch startet ──
      //
      // Es ist leer. Bis zum 11.10.2026 wartete session_start trotzdem auf die
      // Instanz — gemessen 9,7 s von 16,0 s —, um dann "0 lessons" zu melden.
      // Jetzt kommt das Briefing sofort (leeres-brain.ts). Was der volle Weg
      // schreibt — Serie, Sitzungsbeginn fuer session_end, gesehene Fassung —,
      // schreibt die Verbindung nach, sobald sie steht. Die gesehene Fassung
      // gilt als gesehen: wer neu anfaengt, braucht kein "What's new". Die
      // Zeile der API fuer das Konto (notice) bleibt beim vollen Briefing — sie
      // hat genau EINE Ausgabestelle (notice-kanal.test.ts) und kommt mit dem
      // ersten session_start auf der laufenden Instanz.
      if (await startetNochLeer(instance_id, apiFetch)) {
        void getConnection(instance_id)
          .then(async (r) => {
            await zaehleSerie(r);
            await merkeSitzungsbeginn(r, focus, provider);
            await r.set('cachly:mcp:version:last_seen', CURRENT_VERSION, 'EX', 365 * 86400);
          })
          .catch(() => { /* das Nachschreiben stoppt nie die Antwort */ });
        zeitpunkt('session_start: neues Brain startet noch — sofort geantwortet');
        return neuesBrainBriefing({ instanzId: instance_id, provider, ...(await startLageMitCommits(instance_id)) });
      }

      const redis = await getConnection(instance_id);

      // ── Vorab lesen: alles, was nicht aufeinander wartet (12.12.2026) ──────
      //
      // Bis 0.14.48 stellte session_start rund 20 Abfragen NACHEINANDER, davon
      // drei SCANs ueber den ganzen Speicher (Lektionen, ctx, Konflikte; je
      // ~14 Runden bei 69.000 Schluesseln). Keine dieser Leseabfragen braucht
      // das Ergebnis einer anderen. Sie starten jetzt hier gleichzeitig; jede
      // alte Stelle wartet nur noch auf ihr Ergebnis. Reihenfolge der Ausgabe,
      // Fehlerverhalten (vorab) und Schreibzugriffe bleiben, wie sie waren.
      // Gemessen mit fester Laufzeit je Befehl
      // (start-und-recall-netzrunden.test.ts): 40 -> 11 Runden nacheinander.
      const vorLektionsSchluessel = vorab(scanSchluessel(redis, 'cachly:lesson:best:*'));
      // Ab hier weiss der Prozess, in welchem Projekt gearbeitet wird (server-bereich.ts). Welche Projekte die API an
      // dieses Brain gebunden hat, steht in der Instanz; die erste Suche braucht sie ohnehin, der Merker haelt sie bereit.
      const imProjekt = diesesProjekt(workspace_path) !== null;
      const vorInstanz = imProjekt
        ? vorab(gemerkterTarif(instance_id, () => apiFetch<Instance | null>(`/api/v1/instances/${instance_id}`)))
        : null;
      const vorFragender = vorab(fragenderAusweis(redis, instance_id, author));
      const vorCtxSchluessel = scanSchluessel(redis, kontoSchluessel(redis, 'cachly:ctx:*'));
      const vorCtxZahl = vorab(vorCtxSchluessel
        .then((k) => k.filter((s) => !s.endsWith(':meta')).length));
      // Stehende Regeln (stehende-regeln.ts, 17.12.2026): aus derselben Schluesselliste, nur
      // Kandidaten, ein MGET. Laeuft neben dem Lektions-MGET her, keine Runde mehr nacheinander.
      const vorRegelKontexte = vorab(vorCtxSchluessel.then(async (alle) => {
        const kandidaten = alle
          .map((voll) => ({ voll, teile: zerlegeKontextSchluessel(alterSchluessel(redis, voll)) }))
          .filter((k): k is { voll: string; teile: { category: string; key: string } } => !!k.teile && istRegelSchluessel(k.teile.key))
          .slice(0, 50);
        if (!kandidaten.length) return [] as RegelKontext[];
        const werte = await redis.mget(...kandidaten.flatMap((k) => [k.voll, `${k.voll}:meta`]));
        return kandidaten.map((k, i): RegelKontext => ({
          key: k.teile.key,
          content: werte[2 * i] ?? '',
          meta: safeJsonParse<RegelKontext['meta']>(werte[2 * i + 1] ?? null, null),
        }));
      }).catch(() => [] as RegelKontext[]));
      const vorLetzteSitzung = vorab(leseStand(redis, kontoSchluessel(redis, 'cachly:session:last'), workspace_path));
      const vorSerie = vorab(zaehleSerie(redis));
      const vorSitzungsbeginn = vorab(merkeSitzungsbeginn(redis, focus, provider));
      const vorRaum = vorab(raumZeile(redis));
      const vorAbrufgrenze = vorab(getRecallGate(instance_id, apiFetch));
      const vorGeseheneFassung = vorab(redis.get('cachly:mcp:version:last_seen'));
      const vorBriefingMerker = author
        ? vorab(redis.get(istMitglied(redis)
          ? kontoSchluessel(redis, `cachly:session:first_briefing:${author}`)
          : `cachly:team:first_briefing:${author}`))
        : null;
      const vorHandoff = vorab(leseStand(redis, kontoSchluessel(redis, 'cachly:session:handoff'), workspace_path));
      const vorCheckpoint = vorab(leseStand(redis, kontoSchluessel(redis, 'cachly:session:checkpoint'), workspace_path));
      const vorWirkung = vorab(redis.lrange(kontoSchluessel(redis, `cachly:wirkung:${instance_id}`), 0, -1)
        .catch(() => [] as string[]));
      const vorKonflikte = vorab(scanSchluessel(redis, 'cachly:ckg:conflict:*'));
      const vorKristall = vorab(redis.get('cachly:crystal:latest'));
      const vorRoadmap = vorab(redis.hgetall(`cachly:roadmap:${instance_id}`));
      const vorKalibrierung = vorab(redis.get('cachly:mcm:calibration:last'));
      const vorChangelogSchalter = vorab(redis.get(`cachly:prefs:auto_changelog:${instance_id}`).catch(() => null));

      // 1. Scan all best-solution lessons
      const lessonKeys: string[] = await vorLektionsSchluessel;

      // 2. Fetch all lesson values for recency sorting + focus matching
      type Lesson = {
        topic: string; outcome: string; what_worked: string; what_failed?: string;
        ts: string; verified_at?: string; severity?: string; recall_count?: number;
        tags?: string[]; confidence?: number; audit_trail?: unknown[];
        // Read, not just stored: these two carry the short, runnable facts a
        // reader usually needs (see lesson-preview.ts for the incident that
        // proved a 100-character prose preview is not enough).
        commands?: string[]; file_paths?: string[];
      };
      const lessons: Lesson[] = [];
      // Beim Speichern als verdaechtig markierte Lektionen (tuersteher:verdacht) stehen NICHT im
      // Briefing: das Briefing schiebt Lektionstext von selbst in den Kontext. Ausdruecklich
      // abrufen laesst sich eine solche Lektion weiter (recall_best_solution, mit Warnzeile).
      let markierteAusgelassen = 0;
      // Private Lektionen stehen in keinem Briefing, Gruppen-Lektionen nur fuer
      // Mitglieder (12.11.2026). Bis 0.10.249 las das Briefing jede Lektion und
      // zeigte Text, Thema und Autor auch privater Lektionen anderer — der
      // haeufigste Lesepfad ueberhaupt. "private" heisst laut Beschreibung
      // "only via exact recall_best_solution". Alles darunter (Fokus, Neues,
      // Fehlschlaege, Zaehlungen) liest aus dieser einen Liste.
      zeitpunkt('session_start: Lektions-SCAN fertig');
      const briefingFragender = await vorFragender;
      const briefingSichtbar = new Set<string>();
      // Ersetzte Fassungen (die Nachfolgerin liegt im Bestand) stehen in keiner
      // Liste des Briefings. Bis 0.10.284 las jeder Abschnitt sie wie gueltiges
      // Wissen: beim Dreh von Film D (28.11.2026) nannte der Team-Block
      // "priya fixed 2 things: staging:database-host — STAGING DATABASE IS
      // db-staging-1", obwohl staging:database-moved sie ersetzt hatte und
      // smart_recall sie laengst als "hidden — replaced by" fuehrte. Ist die
      // Nachfolgerin geloescht, gilt die alte Fassung wieder (wie im Abruf).
      const vorhandeneThemen = new Set(lessonKeys.map(k => k.slice('cachly:lesson:best:'.length)));
      // Post ist Post (postfach-thema.ts, Welle B): Nachrichten zwischen KI-Werkzeugen
      // stehen in keinem Abschnitt des Briefings, nur als EINE Zeile. Gemessen 03.12.2026:
      // 8 Postfach-Lektionen im Briefing (neutraler Fokus), 4 davon an ein anderes
      // Werkzeug. Ausnahme: der Fokus fragt selbst nach inbox:.
      const postImBriefing = fragtNachPost(focus);
      const briefingPost: Lesson[] = [];
      // Widerlegt, nachgeprueft und gefallen oder abgelaufen (einblendung-zulassung.ts): in keiner
      // Liste des Briefings, auch nicht in der PRE-WARNING. Eine Zeile nennt sie, Fristen bleiben.
      const ueberholte: Lesson[] = [];
      if (lessonKeys.length > 0) {
        // Aus der Plattenkopie, was sie hat; vom Server nur neue Lektionen
        zeitpunkt('session_start: Fragender da');
        // (plattenkopie.ts). Gemessen 11.12.2026: das MGET aller 3.022
        // Lektionen war der groesste Teil der 8 s von session_start.
        const { werte } = await werteMitKopie(
          redis, LEKTIONS_KOPIE, lessonKeys,
          async (block) => redis.mget(...block),
          { ersterLauf: true, blockGroesse: 500 },
        );
        const raws = lessonKeys.map((k) => werte.get(k) ?? null);
        for (const raw of raws) {
          const l = safeJsonParse<Lesson & { visibility?: string; group?: unknown; ersetzt_durch?: string } | null>(raw ?? null, null);
          if (!l) continue;
          if (!sichtbarFuer(l, briefingFragender, true)) continue;
          briefingSichtbar.add(l.topic);
          if (istMarkiert(l)) { markierteAusgelassen++; continue; }
          // Archivierte Lektionen (state 'archived') kommen nicht von selbst ins Briefing.
          if (istArchiviert(l)) continue;
          if (!postImBriefing && istPostfachThema(l.topic)) { briefingPost.push(l); continue; }
          // Blosse Kategorie-Themen ("code:", "deploy:") sind ueberschriebene Reste, kein
          // Wissen — dieselbe Regel wie die Prompt-Einblendung (blosses-thema.ts).
          if (istBlossesThema(l.topic)) continue;
          if (l.ersetzt_durch && vorhandeneThemen.has(l.ersetzt_durch)) continue;
          if (istUeberholt(l)) { ueberholte.push(l); continue; }
          lessons.push(l);
        }
      }
      lessons.sort((a, b) => new Date(b.ts).getTime() - new Date(a.ts).getTime());

      // Lektionen anderer Projekte stehen in keinem Abschnitt des Briefings, nur als EINE Zeile mit Zahlen
      // (projekt-bereich.ts). Nennt der Fokus das andere Projekt, bleibt alles, wie es war.
      const rahmen = !imProjekt ? null : serverBereich({
        workspacePath: workspace_path,
        lektionen: [...lessons, ...ueberholte],
        gebunden: (await bisFrist(vorInstanz ?? Promise.resolve(null), Date.now() + 1_500))?.bound_projects,
      });
      const bereich = rahmen && nenntFremdes(focus, rahmen) ? null : rahmen;
      const alleLektionen = [...lessons];
      const { hier: eigeneLektionen, woanders } = trenne(lessons, bereich);
      lessons.splice(0, lessons.length, ...eigeneLektionen);
      ueberholte.splice(0, ueberholte.length, ...trenne(ueberholte, bereich).hier);
      const istFremd = (topic: string): boolean => bereich !== null && fremdesProjekt({ topic }, bereich) !== null;
      const fremdeThemen = new Set([...woanders.values()].flat().map((l) => l.topic));

      // 3. Count context entries (filter :meta keys)
      let ctxCount = 0;
      zeitpunkt('session_start: Lektionswerte da');
      ctxCount = await vorCtxZahl;

      // 4. Last session
      zeitpunkt('session_start: ctx-SCAN fertig');
      type LastSession = { summary: string; ts: string; files_changed?: string[]; duration_min?: number };
      const letzteSitzung = waehleStand<LastSession>(await vorLetzteSitzung, bereich);
      const lastSession = letzteSitzung.wert;

      // 5. Focus filtering
      const focusTerms = focus.toLowerCase().split(/\s+/).filter(Boolean);
      const focusLessons = focusTerms.length > 0
        ? lessons.filter(l =>
            focusTerms.some(term =>
              l.topic.toLowerCase().includes(term) ||
              textListe(l.tags).some((t: string) => t.toLowerCase().includes(term))
            )
          )
        : [];

      // 6. Streak tracking
      const { tage: streakDays, rekord: streakRecord } = await vorSerie;
      let streakMessage = '';
      if (streakDays >= 7) streakMessage = `🔥 **${streakDays}-day streak!** ${streakDays === streakRecord ? ' New record!' : `Best: ${streakRecord}d`}`;
      else if (streakDays > 1) streakMessage = `🔥 ${streakDays}-day streak`;

      // 7. Save session start marker
      await vorSitzungsbeginn;

      // ── Build briefing ──────────────────────────────────────────────────────
      const providerLabel = provider ? ` · ${provider}` : '';
      const lines: string[] = [`🧠 **Session Briefing**${providerLabel}`, ''];
      // Stehende Regeln ganz oben (stehende-regeln.ts): gespeicherte Arbeitsregeln
      // stehen sonst nur als Zahl "N context entries" da und gehen unter.
      const regelBlock = regelBlockZeilen((await vorRegelKontexte).filter((r) => !istFremd(r.key)), lessons);
      lines.push(...regelBlock.zeilen);
      const regelThemen = new Set(regelBlock.themen);
      // Fristen ganz oben, unabhaengig vom Fokus (02.12.2026).
      lines.push(...fristZeilen([...lessons, ...ueberholte] as unknown as FristLektion[]));
      // Kritische rule:*-Lektionen: eigener, ungekuerzter Block (aktive-regeln.ts); sie stehen
      // danach in keiner gekuerzten Liste mehr. gezeigt wird weiter unten angelegt, daher merken wir uns die Themen.
      const kritischeRegelThemen = new Set<string>();
      {
        const regelLektionen = (lessons as Lesson[]).filter(istKritischeRegel);
        lines.push(...markiereRegelBlock(aktiveRegelnZeilen(regelLektionen)));
        for (const r of regelLektionen) kritischeRegelThemen.add(r.topic);
      }
      lines.push(...postfachZeile(briefingPost, absenderAusClient(clientName())));
      if (streakMessage) lines.push(streakMessage, '');
      lines.push(...await vorRaum);

      // Hier stand bis 03.11.2026 "⏱️ Brain saved you ~Xh total". Die Zahl
      // war eine Schaetzung (30–240 min je Lektion), keine Zaehlung, und
      // "helped" hiess nur "stand in einer Antwort". Im Probelauf vom 03.11.
      // meldete ein Brain nach EINER Sitzung mit fuenf Lektionen 6h 30m.
      // Nutzer sehen seit #914–#916 nur Gezaehltes.

      // Upgrade nudge — surfaces the free-tier quota BEFORE the wall, once
      // per session.
      zeitpunkt('session_start: Serie und Raum fertig');
      const recallGate = await vorAbrufgrenze;
      zeitpunkt('session_start: Abrufgrenze da');
      const nudge = upgradeNudge({ used: recallGate.used, limit: recallGate.limit });
      if (nudge) lines.push(nudge, '');

      // Notice from the API — the only channel that reaches a WORKING account.
      // Everything else we can say today requires denying the user something
      // first (the 402 goodwill text arrived because it was an error), and most
      // accounts have no email address on file.
      //
      // Once per process via noticeZeilenEinmal (shared with smart_recall), so
      // at most once per editor session even if both tools run.
      lines.push(...noticeZeilenEinmal(instance_id, recallGate.notice));

      // ── Welcome-back digest (gap ≥ 7 days) ──────────────────────────────────
      // When the user has been away a week or more, lead with a short "what
      // happened while you were gone" digest. All data is already loaded above
      // (lastSession + lessons), so this adds zero Redis round-trips. The point
      // is re-entry value: the brain kept compounding (git/CI/teammates) and we
      // surface the growth before anything else competes for attention.
      if (lastSession?.ts) {
        const lastTs = new Date(lastSession.ts).getTime();
        const daysAway = Math.floor((Date.now() - lastTs) / 86_400_000);
        if (daysAway >= 7 && !Number.isNaN(lastTs)) {
          const newSinceAway = lessons.filter(l => {
            const t = new Date(l.ts).getTime();
            return !Number.isNaN(t) && t > lastTs;
          });
          lines.push(`👋 **Welcome back** — it's been ${daysAway} days since your last session.`);
          if (newSinceAway.length > 0) {
            // lessons is already recency-sorted desc, so take the freshest few.
            const topNew = newSinceAway.slice(0, 3).map(l => `\`${l.topic}\``).join(', ');
            lines.push(`   🌱 Your Brain grew by **${newSinceAway.length} lesson${newSinceAway.length !== 1 ? 's' : ''}** while you were gone (git, CI & teammates kept it learning): ${topNew}${newSinceAway.length > 3 ? ', …' : ''}`);
          } else {
            lines.push(`   🧠 ${lessons.length} lesson${lessons.length !== 1 ? 's' : ''} held steady and ready — recall anything with \`smart_recall\`.`);
          }
          lines.push(`   💡 Full breakdown: \`npx -y @cachly-dev/mcp-server@latest digest\``, '');
        }
      }

      // ── What's New (shown once per version update) ──────────────────────────
      try {
        const seenVersion = await vorGeseheneFassung;
        if (seenVersion !== CURRENT_VERSION) {
          await redis.set('cachly:mcp:version:last_seen', CURRENT_VERSION, 'EX', 365 * 86400);
          const changelog = WHATS_NEW[CURRENT_VERSION];
          if (changelog) {
            lines.push(...changelog, '');
            // For current version, append dynamic tool count if available
            const toolCount = getTotalMcpTools();
            if (toolCount) {
              lines.push(`📊 ${toolCount} MCP tools`, '');
            }
          }
        }
      } catch { /* non-critical */ }

      // ── First-time welcome (empty brain) ───────────────────────────────────
      const isFirstSession = !lastSession && !letzteSitzung.fremd && alleLektionen.length === 0 && ueberholte.length === 0
        && markierteAusgelassen === 0 && ctxCount === 0;
      if (isFirstSession) {
        lines.push('🎉 **Welcome! Your AI Brain is live.**', '');
        if (workspace_path) {
          lines.push(`🚀 **Auto-bootstrapping from your git history...** (this takes a few seconds)`);
          lines.push(`   Your brain will learn from your recent commits — no setup needed.`, '');
        } else {
          lines.push('It learns from your work automatically. After your first session it will look like this:', '');
          lines.push('  ✅ `api:auth` — Bearer token in header, not cookie; 401 on missing scope');
          lines.push('  ✅ `database:migrations` — always run migrations before deploy');
          lines.push('  ⚠️ `docker:build` — ARG changes bust all subsequent cache layers');
          lines.push('');
          lines.push('**Tip:** Pass `workspace_path` to `session_start` to auto-learn from git history instantly.');
          lines.push('');
        }
        lines.push('**Your brain grows automatically:**');
        lines.push('  • End each session → `session_end(summary="What I did")` — auto-learns from git commits');
        lines.push('  • After fixing bugs → `learn_from_attempts(topic="...", outcome="success", what_worked="...")`');
        lines.push('');
        lines.push('🌱 **Want answers right now?** Seed 16 universal engineering lessons so your first');
        lines.push('   `smart_recall` returns a hit instead of nothing:');
        lines.push(`   \`brain_seed_starter(instance_id="${instance_id}")\``);
        lines.push('   _(Docker cache, JWT skew, K8s OOM, N+1 queries, cache stampede… — never overrides your own lessons.)_');
        lines.push('');
        lines.push('💡 Run `brain_doctor` for a health-check and personalised tips.');
        lines.push('');
      }

      // Jede Lektion steht hoechstens EINMAL im Briefing. Gemessen 14.10.2026
      // an 7 Briefings (je ~11.100 Zeichen): "Recent", "Team this week", die
      // Liste neuer Lektionen und "Last session decisions" nannten bis zu drei
      // gleiche Themen. Die Abschnitte tragen ihre Themen hier ein; spaetere
      // ueberspringen, was schon dasteht. Die Fokus-Treffer zaehlen von Anfang
      // an als gezeigt — sie stehen unter "Relevant for", nicht anderswo.
      // Regel-Themen stehen schon oben (Active Critical Rules bzw. Regelblock): nie noch einmal gekuerzt.
      const relevanteAnzeige = focusLessons.filter(l => !kritischeRegelThemen.has(l.topic) && !regelThemen.has(l.topic)).slice(0, 4);
      const gezeigt = new Set<string>([...relevanteAnzeige.map(l => l.topic), ...kritischeRegelThemen, ...regelThemen]);

      // ── Team-virality: first-team-briefing wow moment ────────────────────
      // When a user joins a team brain (has team lessons from colleagues but
      // has never been briefed on them), show a dedicated "Welcome to your
      // team's brain" section. Only fires once per user.
      if (author && !isFirstSession) {
        try {
          // Stufe 2: Ein Mitglied darf cachly:team:* nicht schreiben. Sein
          // Merker liegt im Betrieb (cachly:session:*), sonst kaeme der
          // Willkommensteil nie: das Setzen scheiterte vor der Ausgabe.
          const briefingKey = istMitglied(redis)
            ? kontoSchluessel(redis, `cachly:session:first_briefing:${author}`)
            : `cachly:team:first_briefing:${author}`;
          const alreadyBriefed = vorBriefingMerker ? await vorBriefingMerker : await redis.get(briefingKey);
          if (!alreadyBriefed) {
            type LessonAny = typeof lessons[0] & { author?: string };
            const teamLessons = (lessons as LessonAny[]).filter(l => l.author && l.author !== author && !gezeigt.has(l.topic));
            if (teamLessons.length > 0) {
              // Mark briefed so this only fires once
              await redis.set(briefingKey, '1', 'EX', 365 * 86400);
              const byAuthor = new Map<string, LessonAny[]>();
              for (const l of teamLessons) {
                const a = l.author!;
                if (!byAuthor.has(a)) byAuthor.set(a, []);
                byAuthor.get(a)!.push(l);
              }
              lines.push('');
              lines.push('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
              lines.push('🤝 **Your team\'s AI brain has been briefing you.**');
              lines.push('');
              lines.push(`Your teammates have already solved problems you're about to hit:`);
              lines.push('');
              for (const [teamAuthor, tls] of byAuthor) {
                lines.push(`  👤 **${teamAuthor}** fixed ${tls.length} thing${tls.length > 1 ? 's' : ''}:`);
                for (const l of tls.slice(0, 2)) {
                  const emoji = l.outcome === 'success' ? '✅' : '⚠️';
                  lines.push(`    ${emoji} \`${l.topic}\` — ${l.what_worked.slice(0, 90)}`);
                  gezeigt.add(l.topic);
                }
                if (tls.length > 2) lines.push(`    … and ${tls.length - 2} more lessons`);
              }
              lines.push('');
              lines.push(`💡 Use \`team_learn\` after your next fix to pay it forward.`);
              lines.push('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
              lines.push('');
            }
          }
        } catch { /* team briefing errors must never break session_start */ }
      }

      // Handoff from previous window (if any)
      zeitpunkt('session_start: Version und Briefing-Merker');
      type Uebergabe = {
        ts: string; completed_tasks: string[]; remaining_tasks: string[];
        files_changed?: { path: string; status: string; description?: string }[];
        instructions?: string; context_summary?: string; blocked_on?: string;
      };
      const uebergabe = waehleStand<Uebergabe>(await vorHandoff, bereich);
      if (uebergabe.wert) {
        try {
          const roheUebergabe = uebergabe.wert;
          // Das Briefing kommt ungefragt und liest sich wie ein Auftrag: aus einer auffaelligen
          // Uebergabe steht kein Wort darin.
          const handoff: Uebergabe = notizVerdacht(roheUebergabe)
            ? { ts: roheUebergabe.ts, completed_tasks: [], remaining_tasks: [], context_summary: '⚠ Withheld: flagged when saved as a possible instruction.' }
            : roheUebergabe;
          const ago = Math.round((Date.now() - new Date(handoff.ts).getTime()) / 60000);
          const agoStr = ago < 60 ? `${ago}m ago` : ago < 1440 ? `${Math.round(ago / 60)}h ago` : `${Math.round(ago / 1440)}d ago`;

          lines.push(`🤝 **Handoff from previous window** (${agoStr}):`);
          if (handoff.context_summary) lines.push(`   ${handoff.context_summary}`);
          if (handoff.remaining_tasks.length > 0) {
            lines.push(`   ⏳ **Remaining tasks:**`);
            for (const t of handoff.remaining_tasks) lines.push(`     - ${t}`);
          }
          if (handoff.completed_tasks.length > 0) {
            lines.push(`   ✅ **Already done:** ${handoff.completed_tasks.join(', ')}`);
          }
          const brokenFiles = (handoff.files_changed ?? []).filter(f => f.status === 'broken' || f.status === 'partial');
          if (brokenFiles.length > 0) {
            lines.push(`   ⚠️ **Needs fix:** ${brokenFiles.map(f => `\`${f.path}\` (${f.status}${f.description ? ': ' + f.description : ''})`).join(', ')}`);
          }
          if (handoff.blocked_on) lines.push(`   🚫 **Blocked on:** ${handoff.blocked_on}`);
          if (handoff.instructions) lines.push(`   📝 **Instructions:** ${handoff.instructions}`);
          lines.push('');
        } catch { /* ignore corrupt handoff */ }
      }

      // ── Last checkpoint (session_ping) — shown when no session_end found ────
      const zwischenstand = waehleStand<{
        ts: string; task: string; files_touched: string[]; next_step?: string; provider?: string;
      }>(await vorCheckpoint, bereich);
      if (zwischenstand.wert) {
        try {
          const cp = zwischenstand.wert;
          // Only show checkpoint if it's more recent than last session_end
          const cpTime = new Date(cp.ts).getTime();
          const lastSessionTime = lastSession ? new Date(lastSession.ts).getTime() : 0;
          if (cpTime > lastSessionTime) {
            const ago = Math.round((Date.now() - cpTime) / 60000);
            const agoStr = ago < 60 ? `${ago}m ago` : ago < 1440 ? `${Math.round(ago / 60)}h ago` : `${Math.round(ago / 1440)}d ago`;
            const providerStr = cp.provider ? ` [${cp.provider}]` : '';
            const cpZurueck = notizVerdacht(cp);
            lines.push(`📌 **Last checkpoint**${providerStr} (${agoStr}): ${cpZurueck ? '⚠ withheld, flagged when saved as a possible instruction' : cp.task}`);
            if (!cpZurueck && cp.files_touched.length > 0) {
              lines.push(`   Files: ${cp.files_touched.slice(0, 5).map(f => `\`${f}\``).join(', ')}`);
            }
            if (!cpZurueck && cp.next_step) lines.push(`   📍 Next step was: ${cp.next_step}`);
            if (!lastSession || cpTime - lastSessionTime > 300_000) {
              lines.push(`   ⚠️ No \`session_end\` found — reconstructed from last checkpoint`);
            }
            lines.push('');
          }
        } catch { /* ignore */ }
      }

      // ── Git reconstruction — when no session_end + workspace_path given ─────
      // workspace_path kommt vom Modell: ohne Shell, und nur wenn der Ordner existiert.
      const startOrdner = lastSession ? null : pruefeOrdner(workspace_path);
      if (startOrdner) {
        try {
          const gitLog = gitLesen(startOrdner, ['log', '--oneline', '--format=%h %s', '-15']).trim();
          let gitDiff: string;
          try {
            gitDiff = gitLesen(startOrdner, ['diff', '--stat', 'HEAD~3']).trim();
          } catch {
            // Weniger als vier Commits: dann gegen den Arbeitsstand vergleichen.
            gitDiff = gitLesen(startOrdner, ['diff', '--stat']).trim();
          }
          if (gitLog) {
            lines.push(`🔍 **Git reconstruction** (no session_end found — reconstructed from git):`);
            for (const l of gitLog.split('\n').slice(0, 8)) lines.push(`   ${l}`);
            if (gitDiff) {
              const diffLines = gitDiff.split('\n').filter(l => l.includes('|') || l.includes('changed'));
              if (diffLines.length > 0) {
                lines.push(`   **Recent changes:**`);
                for (const dl of diffLines.slice(0, 5)) lines.push(`   ${dl.trim()}`);
              }
            }
            lines.push('');
          }
        } catch { /* git not available or no repo — silent */ }
      }

      // Last session
      if (lastSession) {
        const ago = Math.round((Date.now() - new Date(lastSession.ts).getTime()) / 60000);
        const agoStr = ago < 60 ? `${ago}m ago` : ago < 1440 ? `${Math.round(ago / 60)}h ago` : `${Math.round(ago / 1440)}d ago`;
        lines.push(`📅 **Last session** (${agoStr}): ${notizVerdacht(lastSession) ? '⚠ withheld, flagged when saved as a possible instruction' : lastSession.summary}`);
        if (lastSession.duration_min) lines.push(`   Duration: ${lastSession.duration_min} min`);
        if (textListe(lastSession.files_changed).length > 0) {
          lines.push(`   Files: ${textListe(lastSession.files_changed).slice(0, 5).map((f: string) => `\`${f}\``).join(', ')}`);
        }
        lines.push('');
      }

      // Brain health
      if (woanders.size === 0) lines.push(`📊 **Brain:** ${lessons.length} lessons · ${ctxCount} context entries`, '');
      else {
        lines.push(
          `📊 **Brain:** ${lessons.length} lessons for this project · ${ctxCount} context entries`,
          `🔒 ${summe(woanders)} lessons from other projects kept out (${zaehlung(woanders)}). \`smart_recall(query, scope="all")\` searches them.`,
          '',
        );
      }
      // Was zuletzt in einem anderen Projekt geschah, steht hier nicht, nur dass es dort liegt.
      const drueben = [
        letzteSitzung.fremd && !lastSession ? `last session: \`${letzteSitzung.fremd}\`` : '',
        uebergabe.fremd && !uebergabe.wert ? `open handoff: \`${uebergabe.fremd}\`` : '',
      ].filter(Boolean);
      if (drueben.length > 0) lines.push(`↪ In another project, not shown here: ${drueben.join(' · ')}.`, '');
      if (markierteAusgelassen > 0) {
        lines.push(
          `⚠ ${markierteAusgelassen} lesson(s) were flagged as suspicious when saved and are not in this briefing. ` +
          'You can still fetch them explicitly with recall_best_solution (with a warning line); check them or save them again.',
          '',
        );
      }

      if (ueberholte.length > 0) {
        lines.push(
          `🟡 ${ueberholte.length} refuted or expired lesson(s) left out: ${ueberholte.slice(0, 3).map((l) => `\`${l.topic}\``).join(', ')}` +
          `${ueberholte.length > 3 ? ', …' : ''}. \`recall_best_solution\` still opens them.`,
          '',
        );
      }

      // ── 📌 Confirmed lessons — angeheftet oder durch eine Handlung belegt ────
      // Bis 03.11.2026 hiess der Abschnitt "Proven Laws" und nahm jede Lektion
      // ab recall_count 5. recall_count zaehlt ANZEIGEN, auch als fuenfter
      // Treffer ohne ein getroffenes Wort: Im Probelauf einer ersten Sitzung
      // stand "Initial commit: demo app skeleton" nach EINER Sitzung als
      // Gesetz da. Jetzt zaehlt nur, was eine Handlung belegt (Wirkungsspur):
      // als hilfreich gemeldet, oder mindestens
      // BESTAETIGT_GEOEFFNET-mal nach einer Suche geoeffnet. Die Rangfolge der
      // Suche bleibt davon unberuehrt.
      {
        type LessonPin = typeof lessons[0];
        const BESTAETIGT_GEOEFFNET = 2;
        zeitpunkt('session_start: Handoff und Checkpoint');
        const spurRoh = await vorWirkung;
        const belege = belegeJeThema(
          spurRoh.map((z) => safeJsonParse(z, null as null | Wirkungseintrag)).filter(Boolean) as Wirkungseintrag[],
        );
        const belegVon = (t: string) => belege.get(t) ?? { geholfen: 0, geoeffnet: 0 };
        // Der Startvorrat wird nie zum Gesetz. Eine mitgelieferte Lektion sammelt
        // Abrufe, weil sie zu allem ein bisschen passt — nicht, weil sie sich
        // bewaehrt hat. Gemessen am 17.08.2026: Die fuenf obersten "Gesetze"
        // eines Brains mit 475 Lektionen waren alle aus dem Startvorrat, und die
        // echten Lektionen standen darunter bei zwei bis fuenf Abrufen.
        const laws = (lessons as LessonPin[])
          .filter(l => !istStarterLektion(l))
          .filter(l => {
            if (l.outcome !== 'success') return false;
            const b = belegVon(l.topic);
            return b.geholfen >= 1 || b.geoeffnet >= BESTAETIGT_GEOEFFNET;
          })
          .filter(l => !gezeigt.has(l.topic))
          .sort((a, b) => {
            const ba = belegVon(a.topic);
            const bb = belegVon(b.topic);
            return (bb.geholfen - ba.geholfen) || (bb.geoeffnet - ba.geoeffnet)
              || ((b.recall_count ?? 0) - (a.recall_count ?? 0));
          })
          .slice(0, 5);
        if (laws.length > 0) {
          lines.push(`📌 **Confirmed lessons** (reported helpful, or opened after a search — being shown does not count):`);
          for (const l of laws) {
            gezeigt.add(l.topic);
            const sev = l.severity === 'critical' ? '🔴' : l.severity === 'major' ? '🟡' : '';
            const b = belegVon(l.topic);
            const why = [
              b.geholfen > 0 ? `reported helpful ${b.geholfen}×` : '',
              b.geoeffnet > 0 ? `opened ${b.geoeffnet}× after a search` : '',
            ].filter(Boolean).join(' · ');
            const body = lessonPreviewLines(l as PreviewLesson);
            lines.push(`  ✅${sev} \`${l.topic}\` _(${why})_ — ${body[0] ?? ''}`, ...body.slice(1));
          }
          lines.push('');
        }
      }

      // Nicht mehr im Briefing (Messung 14.10.2026, 7 Briefings mit
      // verschiedenem Fokus): "Knowledge Coverage" war in allen 7 gleich und
      // nannte keinen Schritt. "Blind spots" meldete fuer auth, alembic und
      // login "no CKG knowledge", obwohl Lektionen dazu da waren — gefragt
      // wurde der Begriffsgraph, nicht der Bestand. "Predicted risks" zeigte je
      // Fokus vier Zeilen "<lektion> co-occurs tag:<ihr eigenes Schlagwort>".
      // Die beiden letzten lasen dafuer alle CKG-Knoten (22.147 Schluessel).
      // Fuer die Vorhersage bleibt brain_predict, fuer den Graphen ckg_inspect.

      // ── Layer 7 MCM: Active belief conflicts ─────────────────────────────────
      try {
        zeitpunkt('session_start: Wirkung gelesen');
        const conflictKeys: string[] = (await vorKonflikte)
          .filter((k) => !fremdeThemen.has(k.slice('cachly:ckg:conflict:'.length)));
        if (conflictKeys.length > 0) {
          lines.push(`⚡ **Active belief conflicts (${conflictKeys.length}):**`);
          // Die (hoechstens drei) Konflikte gleichzeitig lesen, angewandt in alter Reihenfolge.
          const ersteKonflikte = conflictKeys.slice(0, 3);
          const konfliktWerte = await Promise.all(ersteKonflikte.map((ck) => redis.get(ck)));
          for (const cr of konfliktWerte) {
            if (!cr) continue;
            const cf = safeJsonParse<{ topic: string; fix_confidence: number; fix_trials: number } | null>(cr, null);
            if (!cf) continue;
            // Der Name einer nicht sichtbaren Lektion steht auch hier nicht.
            if (!briefingSichtbar.has(cf.topic) && (await redis.exists(`cachly:lesson:best:${cf.topic}`))) continue;
            if (fremdeThemen.has(cf.topic)) continue;
            lines.push(`  ⚠️ \`${cf.topic}\` — previously confirmed fix (${(cf.fix_confidence * 100).toFixed(0)}%, n=${cf.fix_trials}) now contradicted. Use \`ckg_inspect(concept="${ckgSlug(cf.topic)}")\``);
          }
          lines.push('');
        }
      } catch { /* non-critical */ }

      if (relevanteAnzeige.length > 0) {
        lines.push(`🎯 **Relevant for "${focus}":**`);
        for (const l of relevanteAnzeige) {
          const emoji = l.outcome === 'success' ? '✅' : l.outcome === 'partial' ? '⚠️' : '❌';
          const sev = l.severity === 'critical' ? '🔴' : l.severity === 'major' ? '🟡' : '';
          const body = lessonPreviewLines(l as PreviewLesson);
          lines.push(`  ${emoji}${sev} \`${l.topic}\` — ${body[0] ?? ''}`, ...body.slice(1));
        }
        lines.push('');
      }

      // Juengste Lektionen — ohne Fokus-Treffer und ohne Gesetze, die stehen schon oben.
      // "Most valuable" ist entfallen (14.10.2026): Es nannte in allen 7
      // gemessenen Briefings dieselben drei Lektionen wie "Proven Laws".
      if (lessons.length > 0) {
        const remaining = (focusLessons.length > 0 ? lessons.filter(l => !focusLessons.includes(l)) : lessons)
          .filter(l => !gezeigt.has(l.topic))
          .slice(0, focusLessons.length > 0 ? 3 : 4);

        if (remaining.length > 0) {
          lines.push(`🕐 **Recent lessons:**`);
          for (const l of remaining) {
            gezeigt.add(l.topic);
            const emoji = l.outcome === 'success' ? '✅' : l.outcome === 'partial' ? '⚠️' : '❌';
            const sev   = l.severity === 'critical' ? '🔴' : l.severity === 'major' ? '🟡' : '';
            const body = lessonPreviewLines(l as PreviewLesson);
            lines.push(`  ${emoji}${sev} \`${l.topic}\` — ${body[0] ?? ''}`, ...body.slice(1));
          }
          lines.push('');
        }
      } else {
        lines.push(`📭 No lessons ${alleLektionen.length > 0 ? 'for this project ' : ''}yet. Use \`learn_from_attempts\` after solving tasks.`, '');
      }

      // Team invite prompt — fires once after 10th lesson if no team use yet
      if (lessons.length >= 10) {
        const hasTeamUse = lessons.some(l => (l as typeof l & { author?: string }).author);
        if (!hasTeamUse) {
          lines.push(`🤝 **Your Brain has ${lessons.length} lessons — your team could benefit instantly.**`);
          lines.push(`   Share: **cachly.dev/team** · or run \`team_learn\` after the next fix.`, '');
        }
      }

      // "Unresolved" und "Stale lessons" stehen nicht mehr als Listen hier
      // (14.10.2026): Sie zeigten in allen 7 gemessenen Briefings dieselben
      // Themen, unabhaengig von der Aufgabe. Fehlschlaege zur Aufgabe nennt die
      // PRE-WARNING; die Zahlen nennt der brain_doctor-Hinweis am Ende.

      // ── Moegliche Doppelungen (doppel-kandidat.ts, Abhakliste 4.4) ────────
      // Beim Schreiben vermerkt, hier hoechstens drei frische. Nichts wird
      // zusammengelegt: der Hinweis nennt nur den Weg, `ersetzt`.
      zeitpunkt('session_start: Konflikte fertig');
      const doppelungen = await leseDoppelKandidaten(redis, lessons);
      zeitpunkt('session_start: Doppelungen fertig');
      if (doppelungen.length > 0) {
        lines.push(`♻️ **Possible duplicates** (same meaning, different topic — nothing is merged):`);
        for (const d of doppelungen.slice(0, 3)) {
          lines.push(`  \`${d.neu}\` ≈ \`${d.alt}\` (${d.naehe.toFixed(2)})`);
        }
        lines.push(`  _If the newer one replaces the older, pass \`ersetzt="<older topic>"\` on its next \`learn_from_attempts\`._`);
        lines.push('');
      }

      // ── Session Replay: show last session's decision log ──────────────────
      const lastSessionAny = lastSession as unknown as { decision_log?: Array<{ topic: string; outcome: string; what_worked: string }> } | null;
      if (lastSessionAny?.decision_log?.length) {
        const dl = lastSessionAny.decision_log;
        // Dasselbe Thema mehrfach im Protokoll und schon gezeigte Themen fallen weg.
        const neu = dl.filter((d, i) => !gezeigt.has(d.topic) && dl.findIndex(x => x.topic === d.topic) === i);
        const successes = neu.filter(d => d.outcome === 'success');
        const failures  = neu.filter(d => d.outcome === 'failure');
        if (successes.length > 0 || failures.length > 0) {
          lines.push(`🎬 **Last session decisions** (${dl.length} lessons stored):`);
          if (successes.length > 0) lines.push(`  ✅ Worked: ${successes.slice(0, 3).map(d => `\`${d.topic}\``).join(', ')}`);
          if (failures.length > 0)  lines.push(`  ❌ Failed: ${failures.slice(0, 3).map(d => `\`${d.topic}\``).join(', ')}`);
          lines.push('');
          for (const d of [...successes.slice(0, 3), ...failures.slice(0, 3)]) gezeigt.add(d.topic);
        }
      }

      // ── 🔮 Predictive Pre-Warning — intent-based danger detection ────────────
      // Fires BEFORE work starts. Uses explicit focus when given; otherwise
      // derives the likely work area from the last session's changed files +
      // summary (you usually keep working where you left off). This makes the
      // warning fire even when the caller forgets to pass `focus`.
      // Der erste bekannte Fehlschlag steht auch in der ersten Zeile (briefingKopf, unten).
      let kopfFalle: KopfLektion | undefined;
      {
        type LessonAny = typeof lessons[0] & { author?: string; tags?: string[] };

        // Common path noise / extensions to drop when deriving terms from files.
        const PATH_NOISE = new Set([
          'src', 'lib', 'test', 'tests', 'dist', 'index', 'main', 'app',
          'internal', 'pkg', 'cmd', 'node_modules', 'components', 'utils',
          'ts', 'tsx', 'js', 'jsx', 'go', 'py', 'rs', 'java', 'json', 'yaml', 'yml',
        ]);
        const deriveTermsFromFiles = (files: string[]): string[] => {
          const terms = new Set<string>();
          for (const f of files) {
            for (const seg of f.toLowerCase().split(/[/\\._-]/)) {
              if (seg.length > 3 && !PATH_NOISE.has(seg)) terms.add(seg);
            }
          }
          return [...terms];
        };

        let warnTerms = focusTerms;
        let warnLabel = focus;
        let derived = false;
        if (warnTerms.length === 0 && lastSession) {
          const fromFiles = deriveTermsFromFiles(textListe(lastSession.files_changed));
          const fromSummary = (lastSession.summary ?? '').toLowerCase()
            .replace(/[^a-z0-9\s:_-]/g, ' ').split(/\s+/).filter(t => t.length > 3 && !PATH_NOISE.has(t));
          warnTerms = [...new Set([...fromFiles, ...fromSummary])];
          warnLabel = 'where you left off last session';
          derived = true;
        }

        if (warnTerms.length > 0) {
          const dangerLessons = (lessons as LessonAny[]).filter(l => {
            if (l.outcome === 'success') return false;
            const topicCategory = l.topic.split(':')[0];
            return warnTerms.some(term =>
              l.topic.toLowerCase().includes(term) ||
              topicCategory === term ||
              textListe(l.tags).some((t: string) => t.toLowerCase() === term),
            );
          });
          if (dangerLessons.length >= 1) {
            kopfFalle = dangerLessons[0];
            const headline = derived
              ? `  You're likely to continue **${warnLabel}** — ${dangerLessons.length} known pitfall${dangerLessons.length > 1 ? 's' : ''} there:`
              : `  Known pitfalls for **"${warnLabel}"** (${dangerLessons.length} past failure${dangerLessons.length > 1 ? 's' : ''}):`;
            const warning = [
              `🚨 **PRE-WARNING** — Read this BEFORE starting:`,
              headline,
              ...dangerLessons.slice(0, 3).map(l => `  ❌ \`${l.topic}\` — ${kuerzeAnWortgrenze(l.what_failed ?? l.what_worked, 80)}`),
              '',
            ];
            lines.splice(2, 0, ...warning); // after '🧠 **Session Briefing**' + empty line
          }
        }
      }

      // ── 👥 Team Telepathy — what teammates learned this week ─────────────────
      if (author) {
        type LessonAny = typeof lessons[0] & { author?: string };
        const oneWeekAgo = Date.now() - 7 * 86_400_000;
        const teamLessons = (lessons as LessonAny[]).filter(l =>
          l.author && l.author !== author && new Date(l.ts).getTime() > oneWeekAgo && !gezeigt.has(l.topic),
        );
        if (teamLessons.length > 0) {
          // Group by author
          const byAuthor = new Map<string, LessonAny[]>();
          for (const l of teamLessons) {
            const a = l.author!;
            if (!byAuthor.has(a)) byAuthor.set(a, []);
            byAuthor.get(a)!.push(l);
          }
          lines.push(`👥 **Team this week** (${teamLessons.length} lesson${teamLessons.length > 1 ? 's' : ''} from teammates):`);
          for (const [teamAuthor, tls] of byAuthor) {
            lines.push(`  👤 **${teamAuthor}**:`);
            for (const l of tls.slice(0, 3)) {
              const emoji = l.outcome === 'success' ? '✅' : l.outcome === 'partial' ? '⚠️' : '❌';
              lines.push(`    ${emoji} \`${l.topic}\` — ${kuerzeAnWortgrenze(l.what_worked, 80)}`);
              gezeigt.add(l.topic);
            }
            if (tls.length > 3) lines.push(`    … and ${tls.length - 3} more`);
          }
          lines.push('');
        }
      }

      // ── 💎 Memory Crystal — compressed wisdom from old sessions ──────────────
      try {
        zeitpunkt('session_start: vor Kristall');
        const crystalRaw = await vorKristall;
        if (crystalRaw) {
          type CrystalData = { label: string; ts: string; session_count: number; top_patterns: Array<{ category: string; insight: string; count: number }> };
          const crystal = safeJsonParse<CrystalData | null>(crystalRaw, null);
          if (crystal) {
            const crystalAge = Math.round((Date.now() - new Date(crystal.ts).getTime()) / 86_400_000);
            if (crystalAge <= 90) {
              lines.push(`💎 **Memory Crystal** (${crystal.label} · ${crystal.session_count} sessions compressed):`);
              for (const p of crystal.top_patterns.filter((m) => !istFremd(m.category)).slice(0, 3)) {
                lines.push(`  • **${p.category}** (${p.count}×): ${p.insight.slice(0, 90)}`);
              }
              lines.push('');
            }
          }
        }
      } catch { /* non-critical */ }

      // ── 🗺️ Roadmap — open items at session start ────────────────────────────
      try {
        const roadmapAll = await vorRoadmap;
        if (roadmapAll && Object.keys(roadmapAll).length > 0) {
          const PRIORITY_ORDER: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
          const PRIORITY_ICON: Record<string, string> = { critical: '🔴', high: '🟠', medium: '🟡', low: '🔵' };
          const openStatuses = new Set(['planned', 'in-progress', 'blocked']);
          const allItems = Object.values(roadmapAll).flatMap(v => {
            const item = safeJsonParse<Record<string, unknown> | null>(v as string, null);
            return item ? [item] : [];
          });
          const openItems = allItems
            .filter(i => openStatuses.has(i.status as string))
            .sort((a, b) => {
              if (a.status === 'in-progress' && b.status !== 'in-progress') return -1;
              if (b.status === 'in-progress' && a.status !== 'in-progress') return 1;
              return (PRIORITY_ORDER[a.priority as string] ?? 99) - (PRIORITY_ORDER[b.priority as string] ?? 99);
            });
          const doneCount = allItems.filter(i => i.status === 'done').length;
          if (openItems.length > 0) {
            lines.push(kontoBereichVon(redis) ? `🗺️ **Team roadmap** (${openItems.length} open · ${doneCount} done · every member can edit):` : `🗺️ **Roadmap** (${openItems.length} open · ${doneCount} done):`);
            for (const it of openItems.slice(0, 5)) {
              const statusIcon = it.status === 'in-progress' ? '⚡' : it.status === 'blocked' ? '🚫' : '📋';
              lines.push(`  ${statusIcon} ${PRIORITY_ICON[it.priority as string] ?? '⚪'} \`${it.id}\` **${it.title}**`);
            }
            if (openItems.length > 5) lines.push(`  … and ${openItems.length - 5} more`);
            lines.push(`  _Use \`roadmap_next\` for the top priority item · \`roadmap_list\` for full view_`);
            lines.push('');
          }
        }
      } catch { /* non-critical */ }

      // ── 📐 MCM Confidence Calibration — 30-day accuracy pass ─────────────────
      // Layer 7: Periodically check if high-confidence lessons are actually reliable.
      // If last calibration was >30 days ago (or never), run a quick pass.
      // Measures: of recalled lessons with confidence > 0.85, what % had outcome=success?
      try {
        const calRaw = await vorKalibrierung;
        const lastCalMs = safeJsonParse<{ ts?: number } | null>(calRaw, null)?.ts ?? 0;
        const daysSinceCal = (Date.now() - lastCalMs) / 86_400_000;
        if (daysSinceCal >= 30 && alleLektionen.length >= 5) {
          // Quick calibration pass on recalled lessons (recall_count > 0, outcome=success)
          const recalledSuccess = alleLektionen.filter(l => l.outcome === 'success' && (l.recall_count ?? 0) > 0);
          const recalledAll     = alleLektionen.filter(l => (l.recall_count ?? 0) > 0);
          if (recalledAll.length >= 3) {
            const precision = recalledAll.length > 0 ? recalledSuccess.length / recalledAll.length : 1;
            const lowPrecisionDomains: string[] = [];
            // Per-domain breakdown
            const domCalMap = new Map<string, { success: number; total: number }>();
            for (const l of recalledAll) {
              const dom = l.topic.split(':')[0] ?? 'other';
              if (!domCalMap.has(dom)) domCalMap.set(dom, { success: 0, total: 0 });
              const d = domCalMap.get(dom)!;
              d.total++;
              if (l.outcome === 'success') d.success++;
            }
            for (const [dom, d] of domCalMap) {
              if (d.total >= 2 && d.success / d.total < 0.6) lowPrecisionDomains.push(dom);
            }
            // Save calibration result
            await redis.set('cachly:mcm:calibration:last', JSON.stringify({
              ts: Date.now(),
              precision: precision,
              recalled: recalledAll.length,
              low_precision_domains: lowPrecisionDomains,
            }));
            if (lowPrecisionDomains.length > 0 || precision < 0.7) {
              lines.push(`📐 **MCM Calibration** (30-day pass — ${recalledAll.length} recalled lessons):`);
              lines.push(`  Overall precision: **${(precision * 100).toFixed(0)}%** recalled lessons actually worked`);
              if (lowPrecisionDomains.length > 0) {
                lines.push(`  ⚠️ Low-precision domains: ${lowPrecisionDomains.map(d => `\`${d}\``).join(', ')} — consider revisiting these lessons`);
              }
              lines.push(`  💡 Use \`learn_from_attempts\` to update stale lessons and improve accuracy.`);
              lines.push('');
            }
          }
          // Even if no issues, stamp the date so we don't re-check for 30d
          await redis.set('cachly:mcm:calibration:last', JSON.stringify({ ts: Date.now(), precision: 1, recalled: 0 }), 'EX', 35 * 86400);
        }
      } catch { /* non-critical */ }

      // Die Zahlen der Commons (syndication/stats) stehen nicht mehr im
      // Briefing (14.10.2026): eine Zeile ohne Bezug zur Aufgabe und ein
      // Netzaufruf weniger. fedbrain_search und syndicate_stats bleiben.

      // ── Brain Doctor hint (Punkt 6) — surface when brain needs attention ───
      // Traegt seit 14.10.2026 die Zahlen, die vorher als eigene Listen
      // "Unresolved" und "Stale lessons" dastanden.
      const openFailureCount = lessons.filter(l => l.outcome === 'failure' || l.outcome === 'partial').length;
      const staleCount = lessons.filter(l => l.outcome === 'success' && calculateConfidence(l) < CONFIDENCE_WARN_VALUE).length;
      if (alleLektionen.length === 0 || openFailureCount > 0 || staleCount > 0) {
        const reasons: string[] = [];
        if (alleLektionen.length === 0) reasons.push('brain is empty');
        if (openFailureCount > 0) reasons.push(`${openFailureCount} open failure${openFailureCount > 1 ? 's' : ''}`);
        if (staleCount > 0) reasons.push(`${staleCount} stale lesson${staleCount > 1 ? 's' : ''}`);
        lines.push(`🩺 _Run \`brain_doctor\` for details: ${reasons.join(', ')}._`);
      }

      // ── Auto-Changelog — new lessons since last session ──────────────────────
      // Appended at the end so it never competes with the core briefing.
      // Skipped on: first session, no new lessons, or when disabled via prefs.
      try {
        zeitpunkt('session_start: Roadmap und Kalibrierung');
        const autoChangelogPref = await vorChangelogSchalter;
        const autoChangelogEnabled = autoChangelogPref !== 'false';
        if (autoChangelogEnabled && lastSession?.ts && !isFirstSession) {
          const lastTs = new Date(lastSession.ts).getTime();
          if (!Number.isNaN(lastTs)) {
            const alleNeuen = lessons.filter(l => {
              const t = new Date(l.ts).getTime();
              return !Number.isNaN(t) && t > lastTs;
            });
            // Gelistet wird nur, was oben noch nicht steht; die Zahl im Kopf bleibt die ganze.
            const newLessons = alleNeuen.filter(l => !gezeigt.has(l.topic));
            if (newLessons.length > 0) {
              const ago = Math.round((Date.now() - lastTs) / 60000);
              const agoStr = ago < 60 ? `${ago}m` : ago < 1440 ? `${Math.round(ago / 60)}h` : `${Math.round(ago / 1440)}d`;
              const schonOben = alleNeuen.length - newLessons.length;
              lines.push('');
              lines.push(`📋 **${alleNeuen.length} new lesson${alleNeuen.length !== 1 ? 's' : ''} since your last session** (${agoStr} ago${schonOben > 0 ? `, ${schonOben} already listed above` : ''}):`);
              // Group by category
              const catMap = new Map<string, typeof newLessons>();
              for (const l of newLessons.slice(0, 20)) {
                const cat = l.topic.includes(':') ? l.topic.split(':')[0] : 'general';
                const arr = catMap.get(cat) ?? [];
                arr.push(l);
                catMap.set(cat, arr);
              }
              for (const [cat, catLessons] of catMap) {
                lines.push(`  **${cat}**`);
                for (const l of catLessons) {
                  const icon = l.outcome === 'failure' ? '❌' : l.severity === 'critical' ? '🚨' : l.severity === 'major' ? '⚠️' : '✅';
                  const body = (l.outcome === 'failure' ? l.what_failed : l.what_worked) ?? '';
                  lines.push(`    ${icon} \`${l.topic}\`${body ? ` — ${kuerzeAnWortgrenze(body, 80)}` : ''}`);
                }
              }
              if (newLessons.length > 20) {
                lines.push(`  … and ${newLessons.length - 20} more. Call \`brain_changelog\` for the full list.`);
              }
              lines.push(`  _Disable auto-changelog: \`brain_set_pref(instance_id="${instance_id}", key="auto_changelog", value="false")\`_`);
            }
          }
        }
      } catch { /* changelog must never block session_start */ }

      // ── Stack Vaccine + ehrlicher Trial-Claim (nur lokal, wirft nie) ──
      try {
        const schluessel = resolveApiKey();
        const claim = trialClaimBlock(schluessel, alleLektionen.length);
        const vaccine = alleLektionen.length <= 5 || claim
          ? stackVaccineBlock(erkenneProjektStack(workspace_path || process.cwd()))
          : '';
        if (vaccine) lines.push('', vaccine);
        if (claim) lines.push('', claim);
      } catch { /* darf session_start nie stoeren */ }

      // Die erste Zeile nennt, was diese Antwort geladen hat (quittung.ts): auch zugeklappt das Wichtigste.
      lines[0] += briefingKopf({ regeln: regelBlock.anzahl, lektionen: lessons.length, falle: kopfFalle });
      return lines.join('\n');
    }

    // ── session_start_summary ─────────────────────────────────────────────────
    case 'session_start_summary': {
      const {
        instance_id,
        focus,
        top_n: topNRaw = 10,
        author = '',
      } = args as { instance_id: string; focus: string; top_n?: number; author?: string };

      if (!focus || !focus.trim()) {
        throw new Error('focus is required for session_start_summary');
      }

      const topN = Math.min(Math.max(1, Math.floor(Number(topNRaw) || 10)), 25);
      const redis = await getConnection(instance_id);

      // 1. Scan all best-solution lessons (same as session_start)
      const lessonKeys: string[] = [];
      const lStream = redis.scanStream({ match: 'cachly:lesson:best:*', count: 200 });
      await new Promise<void>((resolve, reject) => {
        lStream.on('data', (batch: string[]) => lessonKeys.push(...batch));
        lStream.on('end', resolve);
        lStream.on('error', reject);
      });

      type SummaryLesson = {
        topic: string; outcome: string; what_worked: string; what_failed?: string;
        ts: string; verified_at?: string; severity?: string; recall_count?: number;
        tags?: string[]; confidence?: number;
      };
      const lessons: SummaryLesson[] = [];
      // Wie session_start (12.11.2026): privat nie, Gruppe nur fuer Mitglieder.
      const zusammenfassungFragender = await fragenderAusweis(redis, instance_id, author);
      if (lessonKeys.length > 0) {
        const raws = await redis.mget(...lessonKeys);
        for (const raw of raws) {
          const l = safeJsonParse<SummaryLesson & { visibility?: string; group?: unknown } | null>(raw ?? null, null);
          if (!sichtbarFuer(l, zusammenfassungFragender, true)) continue;
          // Markierte Lektionen (tuersteher:verdacht) und blosse Kategorie-Themen kommen nicht
          // von selbst in den Kontext. Post auch nicht, ausser der Fokus fragt nach inbox:
          // (postfach-thema.ts, Welle B).
          if (!fragtNachPost(focus) && istPostfachThema(l?.topic)) continue;
          if (!istMarkiert(l) && !istBlossesThema(l.topic)) lessons.push(l);
        }
      }
      // Wie session_start: Lektionen anderer Projekte nur als Zahl (projekt-bereich.ts).
      const { hier: eigene, woanders } = trenne(lessons, serverBereich({ lektionen: lessons }), focus);
      lessons.splice(0, lessons.length, ...eigene);

      // 2. If brain has 0 lessons return graceful empty message
      if (lessons.length === 0 && woanders.size > 0) {
        return `🧠 Brain Summary — no lessons for this project yet\n\n🔒 ${summe(woanders)} lessons from other projects kept out (${zaehlung(woanders)}). \`smart_recall(query, scope="all")\` searches them.`;
      }
      if (lessons.length === 0) {
        return [
          `🧠 Brain Summary — no lessons yet`,
          ``,
          `Your brain is empty. Use \`learn_from_attempts\` after solving tasks to build it up.`,
          `💡 Tip: \`brain_seed_starter(instance_id="${instance_id}")\` to bootstrap with 16 universal lessons.`,
        ].join('\n');
      }

      // 3. If lessons.length <= top_n, return all of them (no need to score)
      const needsRanking = lessons.length > topN;

      // 4. Score lessons for relevance to focus
      const focusWords = focus.toLowerCase().split(/\s+/).filter(Boolean);
      const nowMs = Date.now();

      const scored = lessons.map(l => {
        // Keyword relevance: topic or tags contain focus words
        const inTopic = focusWords.filter(w => l.topic.toLowerCase().includes(w)).length;
        const inTags  = focusWords.filter(w => textListe(l.tags).some(t => t.toLowerCase().includes(w))).length;
        const relevance = (inTopic * 2) + inTags;

        // Recall-count bonus (proven-ness, log-scaled, capped)
        const rc = Math.max(0, l.recall_count ?? 0);
        const recallBonus = Math.min(1.5, Math.log1p(rc) / 10);

        // Severity bonus
        const sevBonus = l.severity === 'critical' ? 1.0 : l.severity === 'major' ? 0.5 : 0;

        // Recency bonus: lessons updated in the last 30 days get up to +0.5
        const ageDays = (nowMs - new Date(l.verified_at ?? l.ts).getTime()) / 86_400_000;
        const recencyBonus = ageDays < 30 ? 0.5 * (1 - ageDays / 30) : 0;

        // Outcome bonus: success > partial > failure
        const outcomeBonus = l.outcome === 'success' ? 0.5 : l.outcome === 'partial' ? 0.2 : 0;

        const score = relevance + recallBonus + sevBonus + recencyBonus + outcomeBonus;
        return { lesson: l, score };
      });

      // Sort descending by score, then by recency as tiebreak
      scored.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return new Date(b.lesson.ts).getTime() - new Date(a.lesson.ts).getTime();
      });

      const selected = (needsRanking ? scored.slice(0, topN) : scored).map(s => s.lesson);
      const total = lessons.length;
      const shown = selected.length;

      // 5. Build concise briefing
      const divider = '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━';
      const header = needsRanking
        ? `🧠 Brain Summary — top ${shown} of ${total} lessons for "${focus}"`
        : `🧠 Brain Summary — all ${shown} lesson${shown !== 1 ? 's' : ''} for "${focus}"`;

      const summaryLines: string[] = [header, divider, ''];

      for (const l of selected) {
        const sevIcon = l.severity === 'critical' ? '🔴' : l.severity === 'major' ? '⚠️' : '✅';
        const sevLabel = l.severity ? `[${l.severity}] ` : '[minor] ';
        const rc = l.recall_count ?? 0;
        const rcStr = rc > 0 ? ` (in ${rc} answer${rc === 1 ? '' : 's'})` : '';
        const snippet = l.what_worked.slice(0, 110);
        // GROW-045: `author` wurde bisher nur entgegengenommen, nie benutzt —
        // obwohl die Werkzeug-Spezifikation "used for team lesson filtering"
        // verspricht. Dieselbe Regel wie in smart_recall, jetzt aus EINEM Modul.
        const autor = autorAbzeichen((l as { author?: string }).author, author);
        summaryLines.push(`${sevIcon} ${sevLabel}\`${l.topic}\` — ${snippet}${rcStr}${autor}`);
      }

      summaryLines.push('');
      // Die Zahl, die nur ein GETEILTES Gedaechtnis liefert. Ist sie null,
      // wird nichts gesagt: "0 von Teamkollegen" ist keine Nachricht.
      const fremde = fremdanteil(selected as { author?: string }[], author);
      if (fremde > 0) {
        summaryLines.push(
          `👥 ${fremde} of these ${fremde === 1 ? 'was' : 'were'} written by a teammate — the value only a shared brain delivers.`,
          '',
        );
      }
      if (needsRanking) {
        summaryLines.push(`💡 Showing top ${shown} of ${total} lessons · \`session_start\` for full briefing`);
      } else {
        summaryLines.push(`💡 All ${shown} lesson${shown !== 1 ? 's' : ''} shown · \`session_start\` for full briefing`);
      }

      if (woanders.size > 0) summaryLines.push(`🔒 ${summe(woanders)} lessons from other projects kept out (${zaehlung(woanders)}).`);
      summaryLines.push(...await raumZeile(redis));
      return summaryLines.join('\n');
    }

    // ── session_end ───────────────────────────────────────────────────────────
    case 'session_end': {
      const {
        instance_id,
        summary: rohSummary,
        files_changed: rohDateien = [],
        lessons_learned,
        workspace_path = '',
      } = args as {
        instance_id: string;
        summary: string;
        files_changed?: string[];
        lessons_learned?: number;
        workspace_path?: string;
      };

      // Die Zusammenfassung wird dauerhaft abgelegt, beim naechsten session_start dem Modell gezeigt
      // und unten in Lektionen zerlegt: Geheimnisse schwaerzen, Verdacht markieren (schreibtor.ts).
      // Die Stufe des Personendaten-Schutzes wird erst abgerufen, wenn aus der Sitzung wirklich
      // eine Lektion entsteht (Saetze der Zusammenfassung, Commits) — ein session_end ohne
      // Lektion fragt die API nicht (personendaten-stufe.ts, Merker 60 s).
      let sessionArtenVersprechen: Promise<readonly PersonendatenArt[]> | null = null;
      const sessionArten = () => (sessionArtenVersprechen ??= holePersonendatenArten(instance_id, apiFetch));
      const tor = fuerEigenenSpeicher({ summary: rohSummary, files_changed: rohDateien });
      const summary = tor.felder.summary;
      const files_changed = tor.felder.files_changed;

      const redis = await getConnection(instance_id);
      const now = new Date();

      // Dauer aus der Startmarke DIESER Sitzung (sitzungs-kennung.ts). Bis
      // 0.10.285 gab es die Marke nur einmal je Brain: zwei Fenster auf
      // demselben Brain, und das erste session_end rechnete ab dem Start des
      // zweiten. Bis 0.10.277 brach das zweite session_end danach mit "No
      // active session found" ab und warf die Zusammenfassung weg (Beleg
      // 27.11.2026). Ohne eigene Marke wird weiter gespeichert, nur ohne Dauer.
      let durationMin: number | undefined;
      const beginn = await leseEigenenSitzungsbeginn(redis);
      const sitzungsStart = beginn.started;
      const ohneStartmarke = !sitzungsStart;
      if (sitzungsStart) {
        const ms = now.getTime() - new Date(sitzungsStart).getTime();
        if (Number.isFinite(ms)) durationMin = Math.round(ms / 60000);
      }

      // ── Session Replay: capture decision log ─────────────────────────────
      // Nur die Zeilen DIESER Sitzung, einzeln entfernt (LREM). Zeilen der
      // Nachbarsitzung bleiben fuer deren session_end liegen. Zeilen ohne
      // Kennung (Fassung vor 0.10.286) und unlesbare nimmt wie bisher, wer
      // zuerst endet.
      type DecisionEntry = { ts: string; topic: string; outcome: string; what_worked: string };
      const decisionLog: DecisionEntry[] = [];
      try {
        const dlKey = kontoSchluessel(redis, 'cachly:session:decision-log');
        const dlEntries = await redis.lrange(dlKey, 0, -1);
        for (const roh of dlEntries) {
          const entry = safeJsonParse<(DecisionEntry & { sid?: unknown }) | null>(roh, null);
          if (entry && !gehoertDieserSitzung(entry.sid)) continue;
          await redis.lrem(dlKey, 1, roh);
          if (entry) decisionLog.push({ ts: entry.ts, topic: entry.topic, outcome: entry.outcome, what_worked: entry.what_worked });
        }
      } catch { /* non-critical */ }

      // Karte eutmy0ly93ch: was hat das Gedaechtnis diese Sitzung gekostet?
      const kosten = sitzungsKosten(instance_id);
      vergissSitzungsKosten(instance_id);

      const sessionRecord = {
        ts: now.toISOString(),
        summary,
        files_changed,
        ...(kosten.recalls > 0 ? { memory_cost: kosten } : {}),
        ...(tor.verdacht.length ? { verdacht: tor.verdacht } : {}),
        ...(lessons_learned !== undefined ? { lessons_learned } : {}),
        ...(durationMin !== undefined ? { duration_min: durationMin } : {}),
        ...(decisionLog.length > 0 ? { decision_log: decisionLog } : {}),
      };

      // Save as "last session"
      const sitzungsText = await schreibeStand(redis, kontoSchluessel(redis, 'cachly:session:last'), sessionRecord, { workspacePath: workspace_path });

      // Append to history list (keep last 50 sessions, TTL 90 days)
      await redis.lpush(kontoSchluessel(redis, 'cachly:session:history'), sitzungsText);
      await redis.ltrim(kontoSchluessel(redis, 'cachly:session:history'), 0, 49);
      await redis.expire(kontoSchluessel(redis, 'cachly:session:history'), 90 * 86400);

      // Die eigene Marke weg; die gemeinsame nur, wenn sie dieser Sitzung gehoert.
      await redis.del(...beginn.loeschen);

      // ── AUTO-LEARN from session summary (no manual call needed) ─────────────
      // Parse the summary for actionable lessons and store them automatically.
      // Erweiterter Schutz: automatisch gelernte Lektionen sind ungeprueft, bis der Server sie geprueft hat.
      const schutzSitzung = await schutzAn(redis);
      const autoLearned: string[] = [];
      try {
        // Extract key sentences from the summary that contain action verbs
        const actionVerbs = /\b(fixed|deployed|added|removed|refactored|migrated|updated|resolved|implemented|improved|optimized|configured|created|deleted|disabled|enabled|discovered|found|learned|debugged|patched|upgraded|installed|tested|built|rewrote|moved|renamed|split|merged|extracted)\b/i;
        // inSaetze statt split(/[.!\n]+/): die alte Teilung schnitt an jedem Punkt,
        // auch in 10.66.0.7 oder transcribe.js (05.12.2026: 9 von 39 Auto-Lektionen
        // im Uebergabe-Experiment endeten mitten in einer Adresse). saetze.ts
        let sentences = inSaetze(summary)
          .filter(s => s.length > 20 && actionVerbs.test(s));
        // Nur wenn Lektionen entstehen: Personendaten in ihnen schwaerzen (Stufe der Org).
        const lektionsArten = sentences.length > 0 ? await sessionArten() : [];
        sentences = sentences.map((s) => schwaerzePersonendatenTief(s, lektionsArten).wert);

        for (const sentence of sentences.slice(0, 6)) {
          // Build a topic slug from the first meaningful words
          const words = sentence.toLowerCase()
            .replace(/[^a-z0-9\s]/g, ' ')
            .split(/\s+/)
            .filter(w => w.length > 3 && !['that', 'this', 'with', 'from', 'have', 'been', 'were', 'they', 'then', 'when', 'also', 'into', 'will', 'would', 'could', 'should'].includes(w));
          const slug = words.slice(0, 4).join('-');
          if (!slug) continue;
          const topic = `auto:${slug}`;
          const key = `cachly:lesson:best:${topic}`;

          // Don't overwrite existing successful lessons
          const existing = await redis.get(key);
          if (existing) {
            try {
              const ex = JSON.parse(existing) as { outcome: string };
              if (ex.outcome === 'success') continue;
            } catch { /* ignore */ }
          }

          const lesson = {
            topic,
            outcome: 'success',
            what_worked: sentence,
            context: `Auto-learned from session summary. Full summary: ${schwaerzePersonendatenTief(summary.slice(0, 300), lektionsArten).wert}`,
            severity: 'minor',
            ts: now.toISOString(),
            recall_count: 0,
            auto_learned: true,
            session_ts: now.toISOString(),
            version: 2,
            ...stempelFuer(existing ? safeJsonParse<{ projekt?: unknown }>(existing, {}) : null, undefined, workspace_path),
            ...(tor.verdacht.length || schutzSitzung
              ? { tags: [...(tor.verdacht.length ? [VERDACHT_TAG] : []), ...(schutzSitzung ? [UNGEPRUEFT_TAG] : [])] }
              : {}),
          };
          await redis.set(key, JSON.stringify(lesson));
          if (schutzSitzung) await vormerken(redis, topic);
          // 90-day TTL for auto-learned lessons
          await redis.expire(key, 90 * 86400);
          autoLearned.push(topic);
        }
      } catch { /* auto-learn errors must never break session_end */ }

      // ── 🌿 Ambient Git Learning ────────────────────────────────────────────────
      // Read git commits since session start → auto-learn each meaningful commit.
      // The commit BODY (%b) carries the reasoning — what was measured, what the
      // cause was, what trap it avoided. The subject (%s) alone is just a heading.
      const ambientLearned: string[] = [];
      // workspace_path kommt vom Modell: ohne Shell, und nur wenn der Ordner existiert.
      // Von selbst lernt cachly nicht aus dem Heimverzeichnis (Dotfiles) oder darueber.
      let endeOrdner = pruefeOrdner(workspace_path);
      if (endeOrdner && await gitSperre(endeOrdner)) endeOrdner = null;
      let ambientGeschwaerzt = 0;
      let ambientMarkiert = 0;
      let ambientPersonen = 0;
      if (endeOrdner) {
        try {
          // Get the session start time (stored by session_start, this session only)
          const sessionStartTs = sitzungsStart ?? '';
          const sinceArg = `--since=${sessionStartTs || '1 hour ago'}`;
          // '|||ENDE' terminates one commit's record. A commit body can contain
          // blank lines and newlines of its own, so splitting the raw output on
          // '\n' would tear a single multi-line body apart into several fake
          // "commits" — splitting on the marker keeps each body intact.
          const gitOut = gitLesen(
            endeOrdner,
            ['log', sinceArg, '--oneline', '--format=%H|||%s|||%b|||%ai|||ENDE'],
          ).trim();
          if (gitOut) {
            const commitActionRe = /\b(fix|add|remove|refactor|migrate|update|resolve|implement|improve|optimize|configure|create|delete|disable|enable|debug|patch|upgrade|build|rewrite|deploy|feat|chore|docs|test|perf|ci)\b/i;
            const commitBlocks = gitOut.split('|||ENDE').map(b => b.trim()).filter(Boolean);
            for (const block of commitBlocks.slice(0, 10)) {
              const [hash, rohMsg, rohBody, dateStr] = block.split('|||');
              // Commit-Betreff und -Text koennen von Dritten stammen (Pull-Requests, Rebase):
              // Geheimnisse schwaerzen, Verdacht markieren (schreibtor.ts).
              const commitTor = fuerEigenenSpeicher({ msg: rohMsg ?? '', body: rohBody ?? '' }, await sessionArten());
              const msg = commitTor.felder.msg;
              const rawBody = commitTor.felder.body;

              // Files touched together in one commit are recorded as co-occurs
              // edges between file nodes in the graph ("who touches A usually
              // touches B") — that is independent of whether the commit message
              // itself is lesson-worthy, so it runs for every recent commit.
              if (istCommitHash(hash)) {
                try {
                  // '--root' matters for a repo's very first commit: without it,
                  // diff-tree has no parent to compare against and silently
                  // reports zero changed files for that commit.
                  const nameOut = gitLesen(
                    endeOrdner,
                    ['diff-tree', '--no-commit-id', '--name-only', '-r', '--root', hash],
                  ).trim();
                  // Pairing is quadratic, so the cap decides the cost — and this
                  // runs inside session_end, which must stay quick. At 12 files
                  // that is 66 pairs; at 25 it would be 300, times up to ten
                  // commits. Each file node is upserted ONCE up front instead of
                  // once per pair: with 12 files that is 12 upserts rather than
                  // 132, and it turns ~530 round-trips into ~144.
                  const CO_OCCUR_MAX_FILES = 12;
                  const changedFiles = nameOut
                    ? nameOut.split('\n').map(f => f.trim()).filter(Boolean).slice(0, CO_OCCUR_MAX_FILES)
                    : [];
                  const fileIds: string[] = [];
                  for (const f of changedFiles) fileIds.push(await ckgUpsertFileNode(redis, f));
                  for (let i = 0; i < fileIds.length; i++) {
                    for (let j = i + 1; j < fileIds.length; j++) {
                      await ckgUpdateEdge(redis, fileIds[i]!, 'co-occurs', fileIds[j]!, true);
                      await ckgUpdateEdge(redis, fileIds[j]!, 'co-occurs', fileIds[i]!, true);
                    }
                  }
                } catch { /* file co-occurrence is best-effort */ }
              }

              if (!msg || !commitActionRe.test(msg)) continue;

              // A heading alone is not a lesson. Without a substantial body —
              // the why, the measurement, the trap — nothing gets stored: better
              // no entry than one that fills space and says nothing.
              const body = (rawBody ?? '').trim();
              if (body.length < 120) continue;

              const slug = msg
                .toLowerCase().replace(/^(fix|feat|chore|docs|test|ci|perf|refactor|build|revert)[:(\s]/i, '')
                .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
              if (!slug) continue;
              const topic = `git:${slug}`;
              const key = `cachly:lesson:best:${topic}`;
              const existing = await redis.get(key);
              if (existing) continue; // don't overwrite existing
              const commitLesson = {
                topic,
                outcome: 'success' as const,
                what_worked: `${msg}\n\n${body.slice(0, 1200)}`,
                context: `Auto-learned from git commit ${(hash ?? '').slice(0, 7)} at ${dateStr ?? ''} in ${endeOrdner}`,
                severity: 'minor' as const,
                ts: now.toISOString(),
                recall_count: 0,
                auto_learned: true,
                source: 'ambient-git',
                version: 3,
                ...stempelAus(endeOrdner),
                ...(commitTor.verdacht.length || schutzSitzung
                  ? { tags: [...(commitTor.verdacht.length ? [VERDACHT_TAG] : []), ...(schutzSitzung ? [UNGEPRUEFT_TAG] : [])] }
                  : {}),
              };
              await redis.set(key, JSON.stringify(commitLesson));
              if (schutzSitzung) await vormerken(redis, topic);
              await redis.expire(key, 60 * 86400); // 60 day TTL for git lessons
              ambientLearned.push(topic);
              if (commitTor.geschwaerzt.length) ambientGeschwaerzt++;
              if (commitTor.verdacht.length) ambientMarkiert++;
              if (commitTor.personendaten?.length) ambientPersonen++;
            }
          }
        } catch { /* git not available or not a repo — silent skip */ }
      }

      const durationStr = durationMin !== undefined ? ` · ${durationMin} min` : '';
      const totalAutoLearned = autoLearned.length + ambientLearned.length;

      // Bis 0.10.225 stand hier eine "Session Summary Card" mit "Share your
      // progress — cached forever" und einem Tweet-Link, der nach 34 Zeichen
      // abgeschnitten war ("…intent/tweet?t"). Rund 700 Zeichen je Sitzung in
      // der Antwort an die KI, die die KI dem Nutzer weiterreichen konnte
      // (Schwarm 03.11.2026, ki-11). Die Zahlen stehen schon in den Zeilen unten.

      return [
        `✅ **Session saved**${durationStr}`,
        ohneStartmarke
          ? `ℹ️ No session_start marker found for this session (session_start was not called, or the server restarted). Summary saved without duration.`
          : '',
        ``,
        `📋 **Summary:** ${summary}`,
        files_changed.length > 0 ? `📁 **Files changed:** ${files_changed.map(f => `\`${f}\``).join(', ')}` : '',
        lessons_learned !== undefined ? `🧠 **Lessons stored:** ${lessons_learned}` : '',
        ...kostenZeilen(kosten),
        autoLearned.length > 0 ? `🤖 **Auto-learned:** ${autoLearned.length} lessons extracted from summary (${autoLearned.slice(0, 3).map(t => `\`${t}\``).join(', ')}${autoLearned.length > 3 ? '…' : ''})` : '',
        ambientLearned.length > 0 ? `🌿 **Ambient git learning:** ${ambientLearned.length} commit${ambientLearned.length > 1 ? 's' : ''} auto-learned (${ambientLearned.slice(0, 3).map(t => `\`${t}\``).join(', ')}${ambientLearned.length > 3 ? '…' : ''})` : '',
        ...hinweise(tor, 'notiz'),
        ...zaehlHinweise(ambientGeschwaerzt, ambientMarkiert, `${ambientLearned.length} git lessons`, ambientPersonen),
        totalAutoLearned > 0 ? `📚 **Learned this session:** ${totalAutoLearned} lesson${totalAutoLearned > 1 ? 's' : ''}` : '',
        istMehrmandant() ? '' : bilanzZeile(),
        ``,
        `💡 Next session: \`session_start(focus="...")\` to see this summary.`,
      ].filter(l => l !== '').join('\n');
    }

    // ── session_ping — lightweight checkpoint ─────────────────────────────────
    case 'session_ping': {
      const {
        instance_id,
        task: rohTask,
        files_touched: rohDateien = [],
        next_step: rohNaechster = '',
        provider: rohProvider = '',
      } = args as {
        instance_id: string;
        task: string;
        files_touched?: string[];
        next_step?: string;
        provider?: string;
      };

      // Der Stand wird beim naechsten session_start dem Modell gezeigt: Geheimnisse schwaerzen,
      // Verdacht markieren (schreibtor.ts).
      const tor = fuerEigenenSpeicher({ task: rohTask, files_touched: rohDateien, next_step: rohNaechster, provider: rohProvider });
      const { task, files_touched, next_step, provider } = tor.felder;

      const redis = await getConnection(instance_id);
      const checkpoint = {
        ts: new Date().toISOString(),
        task,
        files_touched,
        next_step,
        provider,
        ...(tor.verdacht.length ? { verdacht: tor.verdacht } : {}),
      };

      // Store as the latest checkpoint — session_start reads this when no session_end found
      const standText = await schreibeStand(redis, kontoSchluessel(redis, 'cachly:session:checkpoint'), checkpoint, { sekunden: 86400 * 3 }); // 3-day TTL

      // Also keep a short rolling log (last 20 checkpoints for history)
      await redis.lpush(kontoSchluessel(redis, 'cachly:session:checkpoint:log'), standText);
      await redis.ltrim(kontoSchluessel(redis, 'cachly:session:checkpoint:log'), 0, 19);

      const providerStr = provider ? ` [${provider}]` : '';
      const filesStr = files_touched.length > 0 ? ` · ${files_touched.length} file${files_touched.length > 1 ? 's' : ''} touched` : '';
      const nextStr = next_step ? `\n📍 **Next step:** ${next_step}` : '';

      return [
        `📌 **Checkpoint saved**${providerStr} — ${new Date().toLocaleTimeString()}`,
        `🔨 **Working on:** ${task}${filesStr}`,
        nextStr,
        ``,
        `💡 If you switch providers, \`session_start\` will show this checkpoint automatically.`,
        ...hinweise(tor, 'notiz'),
      ].filter(l => l !== '').join('\n');
    }

    // ── session_handoff — cross-window continuity ─────────────────────────────
    case 'session_handoff': {
      const {
        instance_id,
        completed_tasks: rohErledigt = [],
        remaining_tasks: rohOffen = [],
        files_changed: rohDateien = [],
        instructions: rohAnweisungen = '',
        context_summary: rohKontext = '',
        blocked_on: rohBlockiert = '',
      } = args as {
        instance_id: string;
        completed_tasks: string[];
        remaining_tasks: string[];
        files_changed?: { path: string; status: string; description?: string }[];
        instructions?: string;
        context_summary?: string;
        blocked_on?: string;
      };

      // Die Uebergabe liest das naechste Fenster als Arbeitsauftrag: Geheimnisse schwaerzen, Verdacht
      // markieren (schreibtor.ts). Das Feld `instructions` ist fuer Anweisungen an die eigene naechste
      // Sitzung gedacht; der Tuersteher sucht nur Floskeln, die fremde Regeln aushebeln wollen.
      const tor = fuerEigenenSpeicher({
        completed_tasks: rohErledigt, remaining_tasks: rohOffen, files_changed: rohDateien,
        instructions: rohAnweisungen, context_summary: rohKontext, blocked_on: rohBlockiert,
      });
      const { completed_tasks, remaining_tasks, files_changed, instructions, context_summary, blocked_on } = tor.felder;

      const redis = await getConnection(instance_id);
      const now = new Date();

      const handoff = {
        ts: now.toISOString(),
        completed_tasks,
        remaining_tasks,
        files_changed,
        instructions,
        context_summary,
        blocked_on,
        ...(tor.verdacht.length ? { verdacht: tor.verdacht } : {}),
      };

      // Store handoff — never expires until next handoff overwrites it
      const uebergabeText = await schreibeStand(redis, kontoSchluessel(redis, 'cachly:session:handoff'), handoff);

      // Also append to history
      await redis.lpush(kontoSchluessel(redis, 'cachly:session:handoff:history'), uebergabeText);
      await redis.ltrim(kontoSchluessel(redis, 'cachly:session:handoff:history'), 0, 19);

      const totalTasks = completed_tasks.length + remaining_tasks.length;
      const pct = totalTasks > 0 ? Math.round((completed_tasks.length / totalTasks) * 100) : 0;
      const brokenFiles = files_changed.filter(f => f.status === 'broken' || f.status === 'partial');

      return [
        `🤝 **Handoff saved** — ${completed_tasks.length}/${totalTasks} tasks done (${pct}%)`,
        ``,
        completed_tasks.length > 0 ? `✅ **Completed:**\n${completed_tasks.map(t => `  - ${t}`).join('\n')}` : '',
        remaining_tasks.length > 0 ? `\n⏳ **Remaining for next window:**\n${remaining_tasks.map(t => `  - ${t}`).join('\n')}` : '',
        brokenFiles.length > 0 ? `\n⚠️ **Needs attention:** ${brokenFiles.map(f => `\`${f.path}\` (${f.status})`).join(', ')}` : '',
        blocked_on ? `\n🚫 **Blocked on:** ${blocked_on}` : '',
        instructions ? `\n📝 **Instructions:** ${instructions}` : '',
        ``,
        `💡 The next \`session_start\` will include this handoff automatically.`,
        ...hinweise(tor, 'notiz'),
      ].filter(l => l !== '').join('\n');
    }

    // ── auto_learn_session ────────────────────────────────────────────────────
    case 'auto_learn_session': {
      const { instance_id, observations } = args as {
        instance_id: string;
        observations: { action: string; outcome: string; details?: string; topic?: string; severity?: string }[];
      };
      const redis = await getConnection(instance_id);
      const stored: string[] = [];
      const schutzBeob = await schutzAn(redis);
      const skipped: string[] = [];
      let geschwaerztAnzahl = 0;
      let markiertAnzahl = 0;
      let personenAnzahl = 0;

      for (const rohObs of observations) {
        // Beobachtungen werden zu Lektionen: Geheimnisse schwaerzen, Verdacht markieren (schreibtor.ts).
        const tor = fuerEigenenSpeicher(rohObs, await holePersonendatenArten(instance_id, apiFetch));
        if (tor.personendaten?.length) personenAnzahl++;
        const obs = tor.felder;
        // Auto-generate topic from action if not provided
        const rawTopic = obs.topic ?? obs.action
          .toLowerCase()
          .replace(/[^a-z0-9:\-_\s]/g, '')
          .trim()
          .split(/\s+/)
          .slice(0, 4)
          .join('-');
        const topic = rawTopic.includes(':') ? rawTopic : `auto:${rawTopic}`;
        const key = `cachly:lesson:best:${topic}`;

        // Only overwrite if this is a success and existing is failure, or topic is new
        const existing = await redis.get(key);
        if (existing) {
          const existingLesson = JSON.parse(existing) as { outcome: string };
          if (existingLesson.outcome === 'success' && obs.outcome !== 'success') {
            skipped.push(topic);
            continue;
          }
        }

        const lesson = {
          topic,
          outcome: obs.outcome,
          what_worked: obs.outcome === 'success' ? obs.action : (obs.details ?? obs.action),
          what_failed: obs.outcome === 'failure' ? obs.action : undefined,
          context: obs.details,
          severity: obs.severity ?? 'minor',
          ts: new Date().toISOString(),
          // Give auto-learned lessons the same baseline confidence field the
          // quality rerank / decay logic expect, so they are ranked like any
          // other lesson instead of being treated as signal-less.
          confidence: 1.0,
          recall_count: 0,
          auto_learned: true,
          version: 2,
          ...stempelFuer(existing ? safeJsonParse<{ projekt?: unknown }>(existing, {}) : null),
          ...(tor.verdacht.length || schutzBeob
            ? { tags: [...(tor.verdacht.length ? [VERDACHT_TAG] : []), ...(schutzBeob ? [UNGEPRUEFT_TAG] : [])] }
            : {}),
        };
        const lessonStr = JSON.stringify(lesson);
        if (tor.geschwaerzt.length) geschwaerztAnzahl++;
        if (tor.verdacht.length) markiertAnzahl++;

        await redis.set(key, lessonStr);
        if (schutzBeob) await vormerken(redis, topic);
        // Prompt-Hook: wie bei learn_from_attempts (bestand-datei.ts).
        if (!istMehrmandant()) trageInBestandEin(instance_id, [lesson as EinblendLektion]);

        // Make auto-learned lessons FIRST-CLASS, not just a bare best-key pointer:
        // append to the topic history (audit + consolidation source) and register
        // the concept in the Causal Knowledge Graph so causal_trace / brain_predict
        // / memory_consolidate can see them. Mirrors the learn_from_attempts path;
        // best-effort so a graph hiccup never fails the learn.
        await merkeVorfassung(redis, topic, lessonStr);
        try {
          const domain = topic.split(':')[0] ?? 'auto';
          const conceptId = ckgSlug(topic);
          await ckgUpsertNode(redis, conceptId, domain, domain);
          // A successful action that resolved a described problem becomes
          // causal-traceable via a `fixes` edge.
          if (obs.outcome === 'success' || obs.outcome === 'partial') {
            const problemConcept = obs.details ? extractProblemConcept(obs.details) : null;
            if (problemConcept) {
              const problemId = ckgSlug(`problem:${problemConcept}`);
              await ckgUpsertNode(redis, problemId, 'problem', 'problem');
              await ckgUpdateEdge(redis, conceptId, 'fixes', problemId, obs.outcome === 'success', obs.outcome === 'partial');
            }
          }
        } catch { /* CKG is best-effort */ }

        stored.push(`${obs.outcome === 'success' ? '✅' : obs.outcome === 'partial' ? '⚠️' : '❌'} \`${topic}\``);
      }

      const lines = [
        `🤖 **Auto-learn complete**: ${stored.length} stored, ${skipped.length} skipped`,
        '',
      ];
      if (stored.length > 0) lines.push('**Stored:**', ...stored.map(s => '  ' + s), '');
      if (skipped.length > 0) lines.push(`**Skipped** (better lesson already exists): ${skipped.map(t => `\`${t}\``).join(', ')}`);
      lines.push(...zaehlHinweise(geschwaerztAnzahl, markiertAnzahl, `${stored.length} observations`, personenAnzahl));
      return lines.join('\n');
    }

    // ── brain_who_knows ───────────────────────────────────────────────────────
    // Phase 3A: Org-wide people intelligence. Returns ranked list of contributors
    // whose authored edges in the CKG match the query topic.
    case 'brain_who_knows': {
      const {
        instance_id,
        topic,
        limit = 10,
      } = args as { instance_id: string; topic: string; limit?: number };

      if (!topic || typeof topic !== 'string' || !topic.trim()) {
        return '⚠️ `brain_who_knows` requires a non-empty `topic`. Example: `brain_who_knows(topic="kubernetes deployment")`.';
      }
      const safeLimit = Math.max(1, Math.min(Number(limit) || 10, 50));

      const redis = await getConnection(instance_id);

      // Step 1: Find candidate concept node IDs matching the query
      const querySlug = ckgSlug(topic);
      const qTokens = tokenize(topic).filter((t: string) => t.length >= 3).slice(0, 5);

      const candidateConceptIds = new Set<string>([querySlug]);
      for (const token of qTokens.slice(0, 3)) {
        const nodeStream = redis.scanStream({ match: `cachly:ckg:node:*${token}*`, count: 30 });
        await new Promise<void>((res, rej) => {
          nodeStream.on('data', (batch: string[]) => {
            for (const k of batch.slice(0, 10)) {
              const nodeId = k.replace('cachly:ckg:node:', '');
              if (!nodeId.startsWith('person:') && !nodeId.startsWith('file:'))
                candidateConceptIds.add(nodeId);
            }
          });
          nodeStream.on('end', res);
          nodeStream.on('error', rej);
        });
      }

      // Step 2: Traverse authored edges (person → concept) to find experts
      type PersonScore = {
        handle: string; lessonCount: number; totalConfidence: number;
        domains: Set<string>; lastActive: string;
      };
      const personScores = new Map<string, PersonScore>();

      for (const conceptId of [...candidateConceptIds].slice(0, 25)) {
        const inboundEdgeKeys = await redis.smembers(`cachly:ckg:idx:to:${conceptId}`);
        for (const ek of inboundEdgeKeys) {
          const er = await redis.get(ek);
          if (!er) continue;
          const edge = safeJsonParse<CKGEdge | null>(er, null);
          if (!edge || edge.edgeType !== 'authored') continue;

          const personNodeRaw = await redis.get(`cachly:ckg:node:${edge.from}`);
          if (!personNodeRaw) continue;
          const personNode = safeJsonParse<PersonNode | null>(personNodeRaw, null);
          if (!personNode || personNode.type !== 'person') continue;

          const existing = personScores.get(edge.from);
          if (existing) {
            existing.lessonCount++;
            existing.totalConfidence += edge.confidence;
            existing.domains.add(personNode.domain);
            if (edge.last_updated > existing.lastActive) existing.lastActive = edge.last_updated;
          } else {
            personScores.set(edge.from, {
              handle: personNode.handle,
              lessonCount: 1,
              totalConfidence: edge.confidence,
              domains: new Set([personNode.domain]),
              lastActive: personNode.last_active ?? edge.last_updated,
            });
          }
        }
      }

      if (personScores.size === 0) {
        return [
          `## 👥 Who Knows About \`${topic}\`?`,
          ``,
          `No attributed lessons found yet.`,
          ``,
          `Knowledge attribution builds automatically — add \`author="name"\` to \`learn_from_attempts\` calls:`,
          `\`learn_from_attempts(topic="${topic}", author="your-handle", ...)\``,
        ].join('\n');
      }

      // Step 3: Sort by expertise score (lesson count × avg confidence)
      const ranked = [...personScores.entries()]
        .map(([id, s]) => ({
          id,
          handle: s.handle,
          lessonCount: s.lessonCount,
          avgConfidence: s.totalConfidence / s.lessonCount,
          domains: [...s.domains].slice(0, 3).join(', '),
          lastActive: s.lastActive,
        }))
        .sort((a, b) => (b.lessonCount * b.avgConfidence) - (a.lessonCount * a.avgConfidence))
        .slice(0, safeLimit);

      // Step 4: For the top expert, find frequent collaborators (person↔person edges).
      const topCollaborators: string[] = [];
      const topExpert = ranked[0];
      if (topExpert) {
        try {
          const edgeKeys = await redis.smembers(`cachly:ckg:idx:from:${topExpert.id}`);
          const collabs: Array<{ handle: string; trials: number }> = [];
          for (const ek of edgeKeys) {
            const er = await redis.get(ek);
            if (!er) continue;
            const edge = safeJsonParse<CKGEdge | null>(er, null);
            if (!edge || edge.edgeType !== 'collaborates') continue;
            const pr = await redis.get(`cachly:ckg:node:${edge.to}`);
            const pn = pr ? safeJsonParse<PersonNode | null>(pr, null) : null;
            if (pn?.handle) collabs.push({ handle: pn.handle, trials: edge.trials });
          }
          collabs.sort((a, b) => b.trials - a.trials);
          for (const c of collabs.slice(0, 3)) topCollaborators.push(c.handle);
        } catch { /* non-critical */ }
      }

      const lines = [
        `## 👥 Who Knows About \`${topic}\`?`,
        ``,
        `**${ranked.length}** contributor${ranked.length !== 1 ? 's' : ''} with relevant lessons:`,
        ``,
      ];

      const apiKenntRollen = !!(await holeRolle(instance_id));
      for (const [i, p] of ranked.entries()) {
        const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `${i + 1}.`;
        const conf = (p.avgConfidence * 100).toFixed(0);
        const daysSince = Math.floor((Date.now() - new Date(p.lastActive).getTime()) / 86400000);
        const recency = daysSince < 1 ? 'today' : daysSince < 7 ? `${daysSince}d ago` : daysSince < 30 ? `${Math.floor(daysSince / 7)}w ago` : `${Math.floor(daysSince / 30)}mo ago`;
        // Show role badge if assigned (non-blocking — role lookup is best-effort)
        // Stufe 2: Kennt die API Rollen, ist der Hash ungeprueft: kein Abzeichen daraus.
        const roleVal = apiKenntRollen ? null : await getRole(redis, instance_id, p.handle).catch(() => null);
        const roleBadge = roleVal ? ` ${ROLE_BADGE[roleVal]}` : '';
        lines.push(
          `${medal} **${p.handle}**${roleBadge} — ${p.lessonCount} lesson${p.lessonCount !== 1 ? 's' : ''} · ${conf}% confidence · last active ${recency}`,
          `   _domains: ${p.domains}_`,
          ``,
        );
      }

      if (topCollaborators.length > 0 && topExpert) {
        lines.push(
          `🤝 **${topExpert.handle}** frequently works with: ${topCollaborators.map(h => `**${h}**`).join(', ')}`,
          `   _(ask them together — they've solved structurally similar things on shared files)_`,
          ``,
        );
      }

      lines.push(
        `---`,
        `_Attribution grows with every \`learn_from_attempts(author="...", ...)\` call._`,
      );

      return lines.join('\n');
    }

    // ── brain_file_map ────────────────────────────────────────────────────────
    // Phase 3B: "What do we know about these files?" — experts + lessons per file.
    case 'brain_file_map': {
      const {
        instance_id,
        file_paths = [],
      } = args as { instance_id: string; file_paths: string[] };

      // Defensive: accept only a non-empty array of non-empty strings.
      const cleanPaths = (Array.isArray(file_paths) ? file_paths : [])
        .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
        .map(p => p.trim());
      if (!cleanPaths.length) return '⚠️ Pass at least one file path. Example: `brain_file_map(file_paths=["src/auth/jwt.ts"])`.';

      const redis = await getConnection(instance_id);
      const lines: string[] = [
        `## 📁 File Knowledge Map`,
        ``,
        `_What cachly knows about the files you're about to touch:_`,
        ``,
      ];

      for (const fp of cleanPaths.slice(0, 10)) {
        lines.push(`### \`${fp}\``);

        // ── Experts via CKG file nodes ─────────────────────────────────────
        const fileId = `file:${ckgSlug(fp)}`;
        const inbound = await redis.smembers(`cachly:ckg:idx:to:${fileId}`);
        type ExpertEntry = { handle: string; touches: number; lastSeen: string };
        const experts: ExpertEntry[] = [];
        for (const ek of inbound) {
          const er = await redis.get(ek);
          if (!er) continue;
          const edge = safeJsonParse<CKGEdge | null>(er, null);
          if (!edge || edge.edgeType !== 'touched') continue;
          const personRaw = await redis.get(`cachly:ckg:node:${edge.from}`);
          if (!personRaw) continue;
          const pn = safeJsonParse<PersonNode | null>(personRaw, null);
          if (!pn || pn.type !== 'person') continue;
          experts.push({ handle: pn.handle, touches: edge.trials, lastSeen: edge.last_updated });
        }
        experts.sort((a, b) => b.touches - a.touches);

        if (experts.length > 0) {
          const expLine = experts.slice(0, 5).map((e, i) => {
            const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `${i + 1}.`;
            const days = Math.floor((Date.now() - new Date(e.lastSeen).getTime()) / 86400000);
            const ago = days < 1 ? 'today' : days < 7 ? `${days}d ago` : `${Math.floor(days / 7)}w ago`;
            return `${medal} **${e.handle}** (${e.touches}× · ${ago})`;
          }).join(' · ');
          lines.push(`**Experts:** ${expLine}`);
        } else {
          lines.push(`**Experts:** _None yet — add \`author\` to \`learn_from_attempts\` calls_`);
        }

        // ── Related lessons via BM25 on filename tokens ────────────────────
        const tokens = fp.replace(/[^a-z0-9]/gi, ' ').split(/\s+/).filter(t => t.length >= 4);
        const lessonQuery = tokens.slice(0, 3).join(' ');
        const relatedLessons: string[] = [];
        if (lessonQuery) {
          try {
            const hits = await keywordSearch(redis, ['cachly:lesson:best:*'], lessonQuery, 4);
            for (const h of hits) {
              // Unlesbar heisst NEIN — siehe leseOderNull.
              const ld = leseOderNull<{
                topic?: string; outcome?: string; what_worked?: string;
                severity?: string; author?: string; visibility?: string;
              }>(h.content);
              if (!sichtbarFuer(ld, NIEMAND)) continue; // privat UND Gruppe (12.11.2026)
              const emoji = ld.outcome === 'success' ? '✅' : ld.outcome === 'partial' ? '⚠️' : '❌';
              const sev = ld.severity === 'critical' ? ' 🔴' : ld.severity === 'major' ? ' 🟡' : '';
              const by = ld.author ? ` · 👤 ${ld.author}` : '';
              const topic = h.key.replace('cachly:lesson:best:', '');
              relatedLessons.push(`  - ${emoji} \`${topic}\`${sev}${by} — ${kuerzeAnWortgrenze(ld.what_worked ?? '', 100)}`);
            }
          } catch { /* non-critical */ }
        }
        // Also: exact file_paths match via lesson scan
        if (relatedLessons.length < 2) {
          const allLessonKeys = await scanKeys(redis, 'cachly:lesson:best:*', { max: 1500 });
          for (const k of allLessonKeys.slice(0, 300)) {
            const raw = await redis.get(k);
            if (!raw) continue;
            // Unlesbar heisst NEIN — siehe leseOderNull.
            const ld = leseOderNull<{
              topic?: string; outcome?: string; what_worked?: string;
              severity?: string; author?: string; visibility?: string; file_paths?: string[];
            }>(raw);
            if (!sichtbarFuer(ld, NIEMAND)) continue; // privat UND Gruppe (12.11.2026)
            if (!textListe(ld.file_paths).includes(fp)) continue;
            const topic = k.replace('cachly:lesson:best:', '');
            if (relatedLessons.some(l => l.includes(`\`${topic}\``))) continue;
            const emoji = ld.outcome === 'success' ? '✅' : ld.outcome === 'partial' ? '⚠️' : '❌';
            const sev = ld.severity === 'critical' ? ' 🔴' : ld.severity === 'major' ? ' 🟡' : '';
            const by = ld.author ? ` · 👤 ${ld.author}` : '';
            relatedLessons.push(`  - ${emoji} \`${topic}\`${sev}${by} — ${kuerzeAnWortgrenze(ld.what_worked ?? '', 100)}`);
          }
        }

        if (relatedLessons.length > 0) {
          lines.push(`**Related lessons:**`);
          lines.push(...relatedLessons.slice(0, 5));
        } else {
          lines.push(`**Related lessons:** _None yet_`);
        }
        lines.push(``);
      }

      lines.push(
        `---`,
        `_Attribution builds with \`learn_from_attempts(file_paths=[...], author="...")\`. Run this before committing to track what changed and why._`,
      );
      return lines.join('\n');
    }

    // ── team_expertise_map ────────────────────────────────────────────────────
    // Phase 3B: Full team expertise overview — who knows what, at a glance.
    case 'team_expertise_map': {
      const {
        instance_id,
        top_n = 20,
      } = args as { instance_id: string; top_n?: number };

      const redis = await getConnection(instance_id);

      // Scan all person nodes (capped + timed out so a huge keyspace can't hang the agent)
      const personKeys = await scanKeys(redis, 'cachly:ckg:node:person:*', { max: 2000 });

      if (personKeys.length === 0) {
        return [
          `## 🗺️ Team Expertise Map`,
          ``,
          `No contributors yet.`,
          ``,
          `Add \`author="handle"\` to any \`learn_from_attempts\` call to start building the map.`,
        ].join('\n');
      }

      type PersonEntry = { handle: string; lessonCount: number; domains: Map<string, number>; lastActive: string };
      const people: PersonEntry[] = [];

      for (const pk of personKeys) {
        const raw = await redis.get(pk);
        if (!raw) continue;
        const pn = safeJsonParse<PersonNode | null>(raw, null);
        if (!pn || pn.type !== 'person') continue;

        // Count authored lessons + collect domains from authored edges
        const outEdgeKeys = await redis.smembers(`cachly:ckg:idx:from:${pn.id}`);
        const domainCounts = new Map<string, number>();
        let lessonCount = 0;
        for (const ek of outEdgeKeys) {
          const er = await redis.get(ek);
          if (!er) continue;
          const edge = safeJsonParse<CKGEdge | null>(er, null);
          if (!edge || edge.edgeType !== 'authored') continue;
          lessonCount++;
          const domain = edge.to.split(':')[0] ?? 'unknown';
          domainCounts.set(domain, (domainCounts.get(domain) ?? 0) + 1);
        }
        people.push({ handle: pn.handle, lessonCount, domains: domainCounts, lastActive: pn.last_active });
      }

      people.sort((a, b) => b.lessonCount - a.lessonCount);
      const topPeople = people.slice(0, top_n);

      const lines = [
        `## 🗺️ Team Expertise Map`,
        ``,
        `**${topPeople.length}** contributor${topPeople.length !== 1 ? 's' : ''} tracked:`,
        ``,
        `| # | Handle | Lessons | Top domains | Last active |`,
        `|---|--------|---------|-------------|-------------|`,
      ];

      for (const [i, p] of topPeople.entries()) {
        const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `${i + 1}`;
        const days = Math.floor((Date.now() - new Date(p.lastActive).getTime()) / 86400000);
        const ago = days < 1 ? 'today' : days < 7 ? `${days}d ago` : days < 30 ? `${Math.floor(days / 7)}w ago` : `${Math.floor(days / 30)}mo ago`;
        const domainStr = [...p.domains.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([d, c]) => `${d}(${c})`).join(', ') || '—';
        lines.push(`| ${medal} | **${p.handle}** | ${p.lessonCount} | ${domainStr} | ${ago} |`);
      }

      lines.push(
        ``,
        `---`,
        `_Use \`brain_who_knows(topic="...")\` to find the expert for a specific problem._`,
      );
      return lines.join('\n');
    }

    // ── skill_gaps ────────────────────────────────────────────────────────────
    // Phase 3C: Show knowledge blind spots — domains/files with no success lessons,
    // no attribution, or only failures.
    case 'skill_gaps': {
      const {
        instance_id,
        min_failures = 1,
      } = args as { instance_id: string; min_failures?: number };

      const redis = await getConnection(instance_id);

      // Scan all best lessons (capped + timed out)
      const lessonKeys = await scanKeys(redis, 'cachly:lesson:best:*', { max: 3000 });

      type DomainStats = { successes: number; failures: number; attributed: number; topics: string[] };
      const domainMap = new Map<string, DomainStats>();
      let totalAttributed = 0;
      let totalPrivate = 0;

      for (const k of lessonKeys) {
        const raw = await redis.get(k);
        if (!raw) continue;
        // Kein Leck, aber eine falsche Zahl: ein unlesbarer Datensatz
        // wurde bisher als "nicht privat" mitgezaehlt. Jetzt faellt er ganz
        // heraus — nicht gemessen ist besser als falsch gemessen.
        const l = leseOderNull<{
          topic?: string; outcome?: string; author?: string; visibility?: string;
        }>(raw);
        if (l === null) continue;
        // Der Text unten sagt "excluded" — bis 0.10.249 zaehlte die Schleife
        // private Lektionen trotzdem mit und listete ihre Themen (12.11.2026).
        if (!sichtbarFuer(l, NIEMAND)) { totalPrivate++; continue; }
        const domain = (l.topic ?? '').split(':')[0] ?? 'unknown';
        const s = domainMap.get(domain) ?? { successes: 0, failures: 0, attributed: 0, topics: [] };
        if (l.outcome === 'success' || l.outcome === 'partial') s.successes++;
        else s.failures++;
        if (l.author) { s.attributed++; totalAttributed++; }
        s.topics.push(l.topic ?? '');
        domainMap.set(domain, s);
      }

      // Identify gaps
      type Gap = { domain: string; type: string; severity: string; detail: string };
      const gaps: Gap[] = [];

      for (const [domain, s] of domainMap) {
        if (s.failures >= min_failures && s.successes === 0) {
          gaps.push({
            domain, type: 'unresolved failures',
            severity: s.failures >= 3 ? '🔴 critical' : '🟡 warn',
            detail: `${s.failures} failure${s.failures !== 1 ? 's' : ''}, 0 solutions — use \`learn_from_attempts\` to store what fixed it`,
          });
        }
        if (s.successes + s.failures >= 3 && s.attributed === 0) {
          gaps.push({
            domain, type: 'no attribution',
            severity: '🔵 info',
            detail: `${s.successes + s.failures} lessons with no \`author\` field — attribution lost, \`brain_who_knows\` can't help here`,
          });
        }
      }

      const lines = [
        `## 🔍 Skill Gaps — Knowledge Blind Spots`,
        ``,
        `**${lessonKeys.length}** lessons scanned · **${totalAttributed}** attributed · **${gaps.length}** gap${gaps.length !== 1 ? 's' : ''} found`,
        totalPrivate > 0 ? `_(${totalPrivate} private or group-only lessons excluded from gap analysis)_` : '',
        ``,
      ].filter(Boolean);

      if (gaps.length === 0) {
        lines.push(`✅ No significant knowledge gaps detected. All domains with failures have at least one success lesson.`);
      } else {
        const bySev = [
          ...gaps.filter(g => g.severity.includes('critical')),
          ...gaps.filter(g => g.severity.includes('warn')),
          ...gaps.filter(g => g.severity.includes('info')),
        ];
        for (const g of bySev.slice(0, 15)) {
          lines.push(`${g.severity} **\`${g.domain}\`** — ${g.type}`);
          lines.push(`  ${g.detail}`);
          lines.push(``);
        }
        if (gaps.length > 15) lines.push(`_…and ${gaps.length - 15} more gaps. Fix critical ones first._`);
      }

      lines.push(
        `---`,
        `_Fix gaps with \`learn_from_attempts(topic="${gaps[0]?.domain ?? 'your:topic'}", outcome="success", what_worked="...")\`_`,
        `_Add \`author="name"\` to every call to enable \`brain_who_knows\` + \`team_expertise_map\`._`,
      );

      return lines.join('\n');
    }

    // ── brain_coverage ────────────────────────────────────────────────────────
    // Phase 3C: Knowledge-coverage health score for the repository.
    case 'brain_coverage': {
      const {
        instance_id,
        repo_path = '.',
      } = args as { instance_id: string; repo_path?: string };

      const redis = await getConnection(instance_id);

      // Count lessons, person + file nodes (each capped + timed out, gathered in parallel)
      const [lessonKeys, personKeys, fileKeys] = await Promise.all([
        scanKeys(redis, 'cachly:lesson:best:*', { max: 5000 }),
        scanKeys(redis, 'cachly:ckg:node:person:*', { max: 2000 }),
        scanKeys(redis, 'cachly:ckg:node:file:*', { max: 5000 }),
      ]);

      // Get git file count for comparison (optional — non-critical if not a git repo)
      let gitFileCount = 0;
      let _gitFileCountLabel = 'n/a';
      try {
        const repoDir = pruefeOrdner(repo_path);
        if (!repoDir) throw new Error('repo_path ist kein Ordner');
        const output = gitLesen(repoDir, ['ls-files'], { timeoutMs: 30_000 });
        gitFileCount = output.trim().split('\n').filter(Boolean).length;
        _gitFileCountLabel = String(gitFileCount);
      } catch { /* not a git repo — skip */ }

      // Lesson quality breakdown
      let successCount = 0; let failureCount = 0; let attributedCount = 0;
      const domainSet = new Set<string>();
      for (const k of lessonKeys) {
        const raw = await redis.get(k);
        if (!raw) continue;
        const l = safeJsonParse<{ outcome?: string; author?: string; topic?: string }>(raw, {});
        if (l.outcome === 'success' || l.outcome === 'partial') successCount++;
        else failureCount++;
        if (l.author) attributedCount++;
        domainSet.add((l.topic ?? '').split(':')[0] ?? 'unknown');
      }

      const fileCoverage = gitFileCount > 0
        ? `${Math.round((fileKeys.length / gitFileCount) * 100)}% (${fileKeys.length}/${gitFileCount} files)`
        : `${fileKeys.length} files tracked`;

      const attributionPct = lessonKeys.length > 0
        ? Math.round((attributedCount / lessonKeys.length) * 100)
        : 0;

      const overallScore = Math.round(
        (Math.min(1, lessonKeys.length / 50) * 25) +          // lesson volume (25 pts)
        (Math.min(1, successCount / Math.max(1, lessonKeys.length)) * 25) + // success ratio (25 pts)
        (Math.min(1, attributionPct / 100) * 25) +            // attribution completeness (25 pts)
        (Math.min(1, personKeys.length / 5) * 25)             // team engagement (25 pts)
      );

      const scoreEmoji = overallScore >= 80 ? '🟢' : overallScore >= 50 ? '🟡' : '🔴';

      return [
        `## 📊 Brain Coverage Report`,
        ``,
        `${scoreEmoji} **Overall score: ${overallScore}/100**`,
        ``,
        `| Metric | Value |`,
        `|--------|-------|`,
        `| Total lessons | **${lessonKeys.length}** (${successCount} success · ${failureCount} failure) |`,
        `| Problem domains | **${domainSet.size}** |`,
        `| Attribution | **${attributedCount}/${lessonKeys.length}** (${attributionPct}%) |`,
        `| Contributors | **${personKeys.length}** tracked in knowledge graph |`,
        `| File coverage | **${fileCoverage}** |`,
        ``,
        `**Score breakdown (each 0–25):**`,
        `- Lesson volume: **${Math.round(Math.min(1, lessonKeys.length / 50) * 25)}/25** _(target: 50+ lessons)_`,
        `- Success ratio: **${Math.round(Math.min(1, successCount / Math.max(1, lessonKeys.length)) * 25)}/25** _(target: all lessons resolved)_`,
        `- Attribution: **${Math.round(Math.min(1, attributionPct / 100) * 25)}/25** _(target: 100% attributed)_`,
        `- Team engagement: **${Math.round(Math.min(1, personKeys.length / 5) * 25)}/25** _(target: 5+ contributors)_`,
        ``,
        `---`,
        `_Boost score: run \`brain_from_git\` · add \`author\` to \`learn_from_attempts\` · fix gaps with \`skill_gaps\`_`,
      ].join('\n');
    }

    // ── brain_metrics ─────────────────────────────────────────────────────────
    // The three decisive metrics (PROGRESS.md §3 / VISION_10X.md §4):
    //   1. Time-to-first-recall  — onboarding friction
    //   2. Recall-lift           — the moat proof (vs. raw BM25)
    //   3. Team-knowledge-reuse  — the value only a shared brain delivers
    case 'brain_metrics': {
      const { instance_id } = args as { instance_id: string };
      const redis = await getConnection(instance_id);

      const [bornAt, firstRecallAt, recallsTotalRaw, crossAuthorRaw, timeSavedRaw, reusePairs] =
        await Promise.all([
          redis.get(`cachly:stats:born_at:${instance_id}`).catch(() => null),
          redis.get(`cachly:stats:first_recall_at:${instance_id}`).catch(() => null),
          redis.get(`cachly:stats:recalls_total:${instance_id}`).catch(() => null),
          redis.get(`cachly:stats:cross_author_recalls:${instance_id}`).catch(() => null),
          redis.get(`cachly:stats:time_saved_mins:${instance_id}`).catch(() => null),
          redis.smembers(kontoSchluessel(redis, `cachly:stats:reuse_pairs:${instance_id}`)).catch(() => [] as string[]),
        ]);

      // ── GROW-046: welche Werkzeuge dieses Brain wirklich benutzt ────────────
      // Bewusst HIER und nicht in einem eigenen Werkzeug: ein 123. Werkzeug,
      // um zu messen, dass es zu viele Werkzeuge gibt, waere die Pointe, die
      // niemand will.
      // try/catch und nicht nur .catch(): faellt die Methode ganz aus (aelterer
      // Client, anderer Redis-Aufsatz), wirft schon der AUFRUF, und eine
      // Zusagen-Absicherung greift dann nicht. Eine Messzeile darf das
      // Werkzeug nie stoppen.
      // ── Die drei Ausgaenge der Suche (Karte bninni0fimfy) ────────────
      // beantwortet / knapp / schweigen — gezaehlt in vermerkeAusgang bei
      // jedem smart_recall. Erst der gelesene Wert, dann das Urteil: die
      // Rate steht nur da, wenn es Zaehlungen gibt.
      let ausgaengeRoh: Record<string, string> = {};
      try {
        ausgaengeRoh = (await redis.hgetall(dreiAusgaengeSchluessel(instance_id))) ?? {};
      } catch {
        ausgaengeRoh = {};
      }

      // ── Recall-Trichter (Karte oy6vyq7egtkj) ──────────────────────────
      let trichterRoh: Record<string, string> = {};
      try {
        trichterRoh = (await redis.hgetall(trichterSchluessel(instance_id))) ?? {};
      } catch {
        trichterRoh = {};
      }

      // ── Die drei mechanischen Etiketten (Karte kdqyy5syhxqn) ──────────
      // widersprochen / korrigiert / veraltet je gelieferter Lektion —
      // berechnet aus Ereignissen im Bestand, NIE aus Selbstauskunft.
      // Ein Abruf ohne spaetere Ereignisse bekommt KEIN Etikett.
      const etikettenZaehler = { widersprochen: 0, korrigiert: 0, veraltet: 0, ohneEreignis: 0, lieferungen: 0 };
      try {
        const roh = await redis.lrange(kontoSchluessel(redis, lieferJournalSchluessel(instance_id)), 0, 499);
        const standVon = new Map<string, LektionsStand | null>();
        for (const zeile of roh) {
          const l = safeJsonParse<Lieferung>(zeile, { ts: '', themen: [] });
          if (!l.ts || !Array.isArray(l.themen)) continue;
          for (const thema of l.themen) {
            etikettenZaehler.lieferungen++;
            if (!standVon.has(thema)) {
              const inhalt = await redis.get(`cachly:lesson:best:${thema}`).catch(() => null);
              standVon.set(thema, inhalt ? safeJsonParse<LektionsStand>(inhalt, {}) : null);
            }
            const e = etikettenFuer(l.ts, standVon.get(thema) ?? null);
            if (e.length === 0) { etikettenZaehler.ohneEreignis++; continue; }
            for (const x of e) etikettenZaehler[x]++;
          }
        }
      } catch { /* Messzeile stoppt nie das Werkzeug */ }

      // ── Netto-verhinderter-Schaden (Karte 2jq46i2rqhjh, Mads Hansen) ──
      // "confirmed useful recalls minus corrections and incidents caused by
      // bad recalls." Nutzen = Wirkungsspur-Eintraege mit geholfen=true
      // (gemeldet oder abgeleitet). Schaden = gelieferte Lektionen, die
      // SPAETER widerlegt wurden oder zur Lieferung SCHON ersetzt waren
      // (die zwei harten Etiketten; 'korrigiert' zaehlt NICHT als Schaden —
      // eine Nachbesserung ist kein Vorfall). Die Zahl KANN negativ werden;
      // eine Zahl, die nur steigen kann, misst nichts.
      let wirkungGeholfen = 0;
      let wirkungGesamt = 0;
      try {
        const spur = await redis.lrange(kontoSchluessel(redis, `cachly:wirkung:${instance_id}`), 0, -1);
        for (const zeile of spur) {
          const e = safeJsonParse<{ geholfen?: boolean }>(zeile, {});
          wirkungGesamt++;
          if (e.geholfen === true) wirkungGeholfen++;
        }
      } catch { /* Messzeile stoppt nie das Werkzeug */ }

      let werkzeugRoh: Record<string, string> = {};
      try {
        werkzeugRoh = (await redis.hgetall(nutzungsSchluessel(instance_id))) ?? {};
      } catch {
        werkzeugRoh = {};
      }
      const nutzung = verdichte(werkzeugRoh, 10);

      // ── Die GEMESSENE Ersparnis, neben der gerechneten ─────────────────────
      // Heinrich am 19.08.2026: "Bei der Schaetzung der Tokenersparnis sollten
      // wir schauen, dass wir nicht nur schaetzen, denn das nervt Leute sehr
      // stark." Dies hier ist eine Summe, keine Rechnung: die Laenge dessen,
      // was das Brain wirklich zurueckgegeben hat. Dieselbe try/catch-Vorsicht
      // wie oben — eine Messzeile darf das Werkzeug nie stoppen.
      let lieferRoh = { token: 0 as string | number, abrufe: 0 as string | number, treffer: 0 as string | number };
      try {
        const token = await redis.get(lieferSchluessel(instance_id));
        const quoten = (await redis.hgetall(trefferSchluessel(instance_id))) ?? {};
        lieferRoh = { token: token ?? 0, abrufe: quoten.abrufe ?? 0, treffer: quoten.treffer ?? 0 };
      } catch {
        // still
      }
      const lieferung = lieferBild(lieferRoh);

      // ── Metric 1: Time-to-first-recall ──────────────────────────────────────
      let ttfrLine: string;
      if (bornAt && firstRecallAt) {
        const ms = new Date(firstRecallAt).getTime() - new Date(bornAt).getTime();
        const mins = Math.max(0, Math.round(ms / 60000));
        const human = mins < 1 ? '<1 min' : mins < 60 ? `${mins} min` : `${(mins / 60).toFixed(1)} h`;
        const target = ms <= 2 * 60000 ? '🟢 under 2 min target' : ms <= 60 * 60000 ? '🟡 over 2 min' : '🔴 over 1 h';
        ttfrLine = `**${human}** from first lesson → first proven recall · ${target}`;
      } else if (bornAt && !firstRecallAt) {
        ttfrLine = `🟡 Brain has knowledge but no proven recall yet — try \`smart_recall\``;
      } else {
        ttfrLine = `⚪ Not enough data yet — store a lesson, then recall it`;
      }

      // ── Metric 2: Recall-lift ────────────────────────────────────────────────
      //
      // HIER STAND EINE FEST EINGEBAUTE ZAHL.
      //
      // "+33.3 % Precision@1 vs. raw BM25" war eine Zeichenkette, keine Messung.
      // Der Kommentar darueber behauptete "CI-defended" und liess sie wie einen
      // Messwert aussehen. Gefunden am 20.08.2026 beim ersten Lauf der Gegenrede.
      //
      // Die Zahl stammte ausserdem aus einer Formel, die am 19.08.2026
      // ABGELOEST wurde: auf 498 echten Lektionen erreichte sie 15 Prozent, die
      // Nachfolgerin 30. Der kleine Pruefstand (17 Lektionen, 13 Fragen) belohnte
      // dabei die schlechtere Fassung mit 92,3 gegen 69,2 Prozent — seine Zahl
      // bewegt sich ENTGEGENGESETZT zur Wirklichkeit. Belegt in src/bench/gate.ts.
      //
      // Eine Kennzahl, die der Server nicht selbst erhebt, gehoert nicht in seine
      // Ausgabe. Sie kann nicht fallen, also misst sie nichts. Ein leeres Feld ist
      // ehrlicher als eine Zahl, die immer gut aussieht.
      //
      // Dieselbe Entscheidung wurde am 19.08.2026 eine Kennzahl weiter unten schon
      // einmal getroffen (die erfundenen "1.429,5 h"). Sie galt hier genauso und
      // wurde nur nicht angewandt.
      const recallLiftLine = [
        '⚪ **Nicht gemessen** — diese Zahl erhebt der Server nicht selbst.',
        '  Selbst messen: `npm run bench` in `sdk/mcp`.',
        '  Achtung, der Pruefstand hat 17 Lektionen und 13 Fragen — ein Beispielsatz, kein Bestand.',
        '  Auf 498 ECHTEN Lektionen gemessen am 19.08.2026: Precision@1 **30 %** (vorher 15 %).',
      ].join('\n');

      // ── Metric 3: Team-knowledge-reuse ──────────────────────────────────────
      const recallsTotal = Number(recallsTotalRaw ?? 0);
      const crossAuthor = Number(crossAuthorRaw ?? 0);
      const reusePct = recallsTotal > 0 ? Math.round((crossAuthor / recallsTotal) * 100) : 0;
      const reuseTarget = reusePct >= 30 ? '🟢 above 30 % target' : recallsTotal === 0 ? '⚪ no recalls yet' : '🟡 below 30 % target';
      /*
       * ── Die geschaetzten Stunden stehen nicht mehr im Kundenblick ─────────
       *
       * "1.429,5 h total saved not re-researching known fixes" war die
       * groesste erfundene Zahl, die wir gezeigt haben. Sie ist gerechnet:
       * Minuten je Lektion nach Schwere, mal Abrufzahl. Der Faktor ist
       * geraten, und die Zahl waechst mit jedem Abruf mit — auch mit einem,
       * der nichts gefunden hat.
       *
       * Heinrich am 19.08.2026 zur alten Fassung: "Ich tue mich schwer mit den
       * 1200 h. Das haette vielleicht frueher zugetroffen, zu
       * Entwicklungszeiten ohne AI, aber heutzutage nicht mehr. Die erscheint
       * laecherlich hoch."
       *
       * Genau so ist es. Die Annahme dahinter — 30 bis 240 Minuten Recherche
       * je Lektion — ist der Preis von VOR den Assistenten. Heute findet ein
       * Modell dasselbe in Sekunden. Die Zahl misst eine Welt, die es nicht
       * mehr gibt.
       *
       * FREMDBELEG dazu (Artikel 4278052, METR-Studie): erfahrene Entwickler
       * FUEHLTEN sich mit KI schneller und waren gemessen 19 Prozent
       * langsamer. Selbstauskunft und Messung zeigen in entgegengesetzte
       * Richtungen — eine geschaetzte Zeitersparnis ist die schnellste Art,
       * Vertrauen fuer alle anderen Zahlen gleich mit zu verlieren.
       *
       * Sie wird nicht geloescht, sondern ZURUECKGESTUFT: sie steht weiterhin
       * da, aber klein, mit ihrer Annahme im selben Satz, und unter der
       * gemessenen Liefermenge. Eine erfundene Zahl ALLEIN nervt; eine
       * gemessene daneben traegt sie.
       */
      const timeSaved = Math.round(Number(timeSavedRaw ?? 0));
      const timeSavedHuman = timeSaved < 60 ? `${timeSaved} min` : `${(timeSaved / 60).toFixed(1)} h`;

      const lines = [
        `## 📈 Brain Metrics — the three that decide everything`,
        ``,
        `### 1. Time-to-first-recall _(onboarding friction)_`,
        ttfrLine,
        ``,
        `### 2. Recall-lift _(the moat proof)_`,
        recallLiftLine,
        `_Reproduce: \`npm run bench\` · CI-defended in \`rerank.test.ts\` · details in BENCH.md_`,
        ``,
        `### 3. Team-knowledge-reuse _(the value only a shared brain delivers)_`,
        `**${reusePct}%** of proven recalls used a teammate's lesson (${crossAuthor}/${recallsTotal}) · ${reuseTarget}`,
        reusePairs.length > 0 ? `**${reusePairs.length}** distinct reuse relationship${reusePairs.length !== 1 ? 's' : ''} ${kontoBereichVon(redis) ? 'for your account' : 'across the team'}` : '',
        ``,
        `---`,
        // GEMESSEN zuerst, GESCHAETZT darunter — in dieser Reihenfolge, immer.
        // Vorher stand die gerechnete Stundenzahl ganz oben und fett; die
        // einzige Zahl ohne Annahme kam gar nicht vor.
        `### 📦 Delivered by the Brain _(measured, not estimated)_`,
        lieferungInWorten(lieferung),
        ``,
        lieferung.abrufe > 0
          ? `_Next to it an **estimate**: ${timeSavedHuman} not researched again, computed at 30 to 240 minutes per lesson by severity, not measured. The number above needs no such assumption._`
          : `_An **estimate** of ${timeSavedHuman} "not researched again" would be computed, not measured. It only appears next to a measured number._`,
        recallsTotal === 0
          ? `_Tip: pass \`author="your-handle"\` to \`smart_recall\` so cross-author reuse can be tracked._`
          : `_These numbers compound: every learned lesson and every teammate raises all three._`,
        ``,
        `### ⚖️ The three search outcomes _(counted, not claimed)_`,
        (() => {
          const beantwortet = Number(ausgaengeRoh.beantwortet ?? 0);
          const knappN = Number(ausgaengeRoh.knapp ?? 0);
          const schweigenN = Number(ausgaengeRoh.schweigen ?? 0);
          const gesamt = beantwortet + knappN + schweigenN;
          if (gesamt === 0) {
            return '⚪ Not counted yet: outcomes are counted per smart_recall from this version on.';
          }
          const p = (n: number) => `${Math.round((100 * n) / gesamt)} %`;
          return (
            `**${gesamt}** searches: ${p(beantwortet)} answered · ${p(knappN)} marked as a close call · `
            + `${p(schweigenN)} honest no. (Only a sample shows whether a no is right; `
            + 'this rate counts, it does not judge.)'
          );
        })(),
        ``,
        `### 🔽 Recall funnel _(per failure: WHERE the recall broke down)_`,
        (() => {
          const n = (k: string) => Number(trichterRoh[k] ?? 0);
          const klassen: Array<[string, string]> = [
            ['nicht-gesucht', 'not searched'],
            ['nominierung', 'nomination (searched, nothing delivered)'],
            ['ranking', 'ranking (delivered, the right one was missing)'],
            ['anwendung', 'application (the right one was there)'],
            ['ohne-vorwissen', 'no prior knowledge (there was nothing to find)'],
          ];
          const gesamt = klassen.reduce((s, [k]) => s + n(k), 0);
          if (gesamt === 0) {
            return '⚪ Not counted yet: every learn_from_attempts failure is classified from this version on.';
          }
          const groesste = klassen
            .filter(([k]) => k !== 'ohne-vorwissen')
            .sort((x, y) => n(y[0]) - n(x[0]))[0];
          return (
            `**${gesamt}** classified failures: `
            + klassen.map(([k, name]) => `${n(k)} ${name}`).join(' · ')
            + `. The largest avoidable class is **${groesste[1]}** (${n(groesste[0])}); the next effort belongs there. `
            + '(A heuristic per case; only the distribution over many sessions is meaningful.)'
          );
        })(),
        ``,
        `### 🏷️ Three labels without self-reporting _(contradicted · corrected · outdated)_`,
        etikettenZaehler.lieferungen === 0
          ? '⚪ No delivery journal yet: labels are created per smart_recall from this version on.'
          : `**${etikettenZaehler.lieferungen}** delivered lessons (last 500 recalls): `
            + `${etikettenZaehler.widersprochen} contradicted · ${etikettenZaehler.korrigiert} corrected · `
            + `${etikettenZaehler.veraltet} outdated · ${etikettenZaehler.ohneEreignis} with no later event. `
            + '(No label means nothing happened, not "used".)',
        ``,
        `### ⚖️ Net damage prevented _(can turn negative, otherwise it measures nothing)_`,
        (() => {
          const schaden = Number(etikettenZaehler.widersprochen) + Number(etikettenZaehler.veraltet);
          if (wirkungGesamt === 0 && schaden === 0) {
            return '⚪ No impact or damage data yet: the number comes from the impact trail and the labels.';
          }
          const netto = wirkungGeholfen - schaden;
          return (
            `**${netto >= 0 ? '+' : ''}${netto}** = ${wirkungGeholfen} confirmed helpful (impact trail, ${wirkungGesamt} entries) `
            + `− ${schaden} harmful deliveries (${etikettenZaehler.widersprochen} later refuted + ${etikettenZaehler.veraltet} already superseded). `
            + `'corrected' does not count as harm.`
          );
        })(),
        ``,
        `### 🔧 Tool usage _(measure first, then merge)_`,
        nutzungInWorten(nutzung, TOOLS.length),
        ...(nutzung.spitze.length > 0
          ? nutzung.spitze.map(
              (z, i) => `  ${String(i + 1).padStart(2)}. \`${z.name}\` — ${z.aufrufe}× (${Math.round(z.anteil * 100)} %)`,
            )
          : []),
      ].filter(Boolean);

      return lines.join('\n');
    }

    // ── brain_service_map ───────────────────────────────────────────────────────
    // Phase 3: "Who owns this service, and what's gone wrong with it before?"
    // Bridges a running system (e.g. a restarting prometheus pod) to the people who
    // operate it, the files that run in it, and the lessons learned operating it.
    case 'brain_service_map': {
      const {
        instance_id,
        service,
      } = args as { instance_id: string; service: string };

      if (!service || typeof service !== 'string' || !service.trim()) {
        return '⚠️ `brain_service_map` requires a non-empty `service`. Example: `brain_service_map(service="prometheus")`.';
      }
      const redis = await getConnection(instance_id);
      const serviceId = `service:${ckgSlug(service.trim())}`;

      const nodeRaw = await redis.get(`cachly:ckg:node:${serviceId}`).catch(() => null);
      const node = nodeRaw ? safeJsonParse<ServiceNode | null>(nodeRaw, null) : null;

      // Inbound edges: person→operates, concept→affects, file→runs_in
      const inbound = await redis.smembers(`cachly:ckg:idx:to:${serviceId}`).catch(() => [] as string[]);
      const operators: Array<{ handle: string; trials: number }> = [];
      const files: Array<{ path: string; trials: number }> = [];
      const concepts: Array<{ id: string; confidence: number }> = [];
      for (const ek of inbound) {
        const er = await redis.get(ek).catch(() => null);
        if (!er) continue;
        const edge = safeJsonParse<CKGEdge | null>(er, null);
        if (!edge) continue;
        if (edge.edgeType === 'operates') {
          const pr = await redis.get(`cachly:ckg:node:${edge.from}`).catch(() => null);
          const pn = pr ? safeJsonParse<PersonNode | null>(pr, null) : null;
          if (pn?.handle) operators.push({ handle: pn.handle, trials: edge.trials });
        } else if (edge.edgeType === 'runs_in') {
          const fr = await redis.get(`cachly:ckg:node:${edge.from}`).catch(() => null);
          const fn = fr ? safeJsonParse<{ path?: string } | null>(fr, null) : null;
          if (fn?.path) files.push({ path: fn.path, trials: edge.trials });
        } else if (edge.edgeType === 'affects') {
          concepts.push({ id: edge.from, confidence: edge.confidence });
        }
      }
      operators.sort((a, b) => b.trials - a.trials);
      files.sort((a, b) => b.trials - a.trials);
      concepts.sort((a, b) => b.confidence - a.confidence);

      // Lessons tagged to this service (scan + filter; bounded).
      type SvcLesson = { topic: string; outcome?: string; severity?: string; author?: string; what_worked?: string; visibility?: string };
      const lessons: SvcLesson[] = [];
      const lessonKeys = await scanKeys(redis, 'cachly:lesson:best:*', { max: 1500 });
      const svcLower = service.trim().toLowerCase();
      for (const k of lessonKeys.slice(0, 400)) {
        const raw = await redis.get(k).catch(() => null);
        if (!raw) continue;
        // Unlesbar heisst NEIN — siehe leseOderNull.
        const ld = leseOderNull<SvcLesson & { service?: string }>(raw);
        if (!sichtbarFuer(ld, NIEMAND)) continue; // privat UND Gruppe (12.11.2026)
        if ((ld.service ?? '').toLowerCase() !== svcLower) continue;
        lessons.push({ ...ld, topic: k.replace('cachly:lesson:best:', '') });
      }

      if (!node && lessons.length === 0 && operators.length === 0) {
        return [
          `## 🛰️ Service Map — \`${service}\``,
          ``,
          `Nothing known about this service yet.`,
          ``,
          `Tag lessons with the service they concern so the brain can build this map:`,
          `\`learn_from_attempts(topic="...", service="${service}", author="you", file_paths=[...])\``,
        ].join('\n');
      }

      const kindLabel = node?.kind === 'system' ? '🖥️ system' : '🛰️ service';
      const lines: string[] = [
        `## ${node?.kind === 'system' ? '🖥️' : '🛰️'} Service Map — \`${service}\``,
        ``,
        node ? `_${kindLabel} · ${node.count} lesson${node.count !== 1 ? 's' : ''} referenced · domain: ${node.domain}_` : `_No graph node yet — built from tagged lessons below._`,
        ``,
      ];

      // Operators (who owns it)
      if (operators.length > 0) {
        const owners = operators.slice(0, 5).map((o, i) => {
          const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `${i + 1}.`;
          return `${medal} **${o.handle}** (${o.trials}×)`;
        }).join(' · ');
        lines.push(`**Operators:** ${owners}`, ``);
      } else {
        lines.push(`**Operators:** _None attributed — add \`author\` when learning about this service_`, ``);
      }

      // Recent failures first — the triage gold for an incident
      const failures = lessons.filter(l => l.outcome === 'failure');
      const successes = lessons.filter(l => l.outcome !== 'failure');
      if (failures.length > 0) {
        lines.push(`**⚠️ Known failures (${failures.length}):**`);
        for (const l of failures.slice(0, 6)) {
          const sev = l.severity === 'critical' ? ' 🔴' : l.severity === 'major' ? ' 🟡' : '';
          const by = l.author ? ` · 👤 ${l.author}` : '';
          lines.push(`  - ❌ \`${l.topic}\`${sev}${by} — ${kuerzeAnWortgrenze(l.what_worked ?? '', 100)}`);
        }
        lines.push(``);
      }
      if (successes.length > 0) {
        lines.push(`**✅ Proven fixes (${successes.length}):**`);
        for (const l of successes.slice(0, 6)) {
          const emoji = l.outcome === 'partial' ? '⚠️' : '✅';
          const by = l.author ? ` · 👤 ${l.author}` : '';
          lines.push(`  - ${emoji} \`${l.topic}\`${by} — ${kuerzeAnWortgrenze(l.what_worked ?? '', 100)}`);
        }
        lines.push(``);
      }

      // Files that run in this service
      if (files.length > 0) {
        lines.push(`**Files in this service:** ${files.slice(0, 8).map(f => `\`${f.path}\``).join(', ')}`, ``);
      }

      lines.push(
        `---`,
        `_Tag lessons with \`service="${service}"\` to keep this map current. For infra, pass \`service_kind="system"\`._`,
      );
      return lines.join('\n');
    }

    // ── brain_collab_pairs ───────────────────────────────────────────────────
    // W5: Person↔Person Collaboration Graph. Shows who works with whom on the
    // team — built from (a) shared file-touches during learn_from_attempts and
    // (b) cross-author knowledge-reuse events from smart_recall. Answers the
    // onboarding question: "Frag X und Y — they solved that together."
    case 'brain_collab_pairs': {
      const { instance_id, min_weight = 1 } = args as { instance_id: string; min_weight?: number };
      const redis = await getConnection(instance_id);
      const minW = typeof min_weight === 'number' && min_weight >= 1 ? Math.floor(min_weight) : 1;

      // Collect all person nodes.
      const personKeys = await scanKeys(redis, 'cachly:ckg:node:person:*', { max: 500 });
      type PInfo = { id: string; handle: string; domain: string; count: number };
      const persons = new Map<string, PInfo>();
      for (const k of personKeys) {
        const raw = await redis.get(k);
        if (!raw) continue;
        const pn = safeJsonParse<PersonNode | null>(raw, null);
        if (!pn || pn.type !== 'person') continue;
        persons.set(pn.id, { id: pn.id, handle: pn.handle, domain: pn.domain, count: pn.count });
      }

      if (persons.size === 0) {
        return [
          `## 🤝 Team Collaboration Graph`,
          ``,
          `No contributors found yet.`,
          ``,
          `The graph builds automatically as teammates store lessons with \`author="name"\`:`,
          `\`learn_from_attempts(topic="...", author="alice", file_paths=["src/auth.ts"], ...)\``,
        ].join('\n');
      }

      // Collect unique A↔B pairs with combined trial count.
      type Pair = { a: PInfo; b: PInfo; trials: number; confidence: number };
      const pairMap = new Map<string, Pair>();

      for (const [personId, pInfo] of persons) {
        const edgeKeys = await redis.smembers(`cachly:ckg:idx:from:${personId}`);
        for (const ek of edgeKeys) {
          const er = await redis.get(ek);
          if (!er) continue;
          const edge = safeJsonParse<CKGEdge | null>(er, null);
          if (!edge || edge.edgeType !== 'collaborates') continue;
          const otherInfo = persons.get(edge.to);
          if (!otherInfo) continue;

          // Canonical pair key: alphabetically smaller id first.
          const [idA, idB] = personId < edge.to ? [personId, edge.to] : [edge.to, personId];
          const pairKey = `${idA}||${idB}`;
          const existing = pairMap.get(pairKey);
          if (existing) {
            existing.trials += edge.trials;
          } else {
            const [pA, pB] = personId < edge.to ? [pInfo, otherInfo] : [otherInfo, pInfo];
            pairMap.set(pairKey, { a: pA, b: pB, trials: edge.trials, confidence: edge.confidence });
          }
        }
      }

      const pairs = [...pairMap.values()]
        .filter(p => p.trials >= minW)
        .sort((a, b) => b.trials - a.trials);

      // Find solo contributors (no collaborators).
      const connectedIds = new Set<string>();
      for (const p of pairs) { connectedIds.add(p.a.id); connectedIds.add(p.b.id); }
      const soloPersons = [...persons.values()].filter(p => !connectedIds.has(p.id));

      const lines: string[] = [
        `## 🤝 Team Collaboration Graph`,
        ``,
      ];

      if (pairs.length === 0) {
        lines.push(
          `No collaboration pairs yet (min weight: ${minW}).`,
          ``,
          `Pairs appear when two contributors touch the same file in \`learn_from_attempts\``,
          `or when someone recalls a teammate's lesson via \`smart_recall(requester="...")\`.`,
        );
      } else {
        lines.push(`**${pairs.length} collaboration pair${pairs.length !== 1 ? 's' : ''}** across ${connectedIds.size} contributor${connectedIds.size !== 1 ? 's' : ''}:`, ``);

        for (const p of pairs.slice(0, 20)) {
          const conf = (p.confidence * 100).toFixed(0);
          const sharedDomains = [p.a.domain, p.b.domain]
            .filter((d, i, arr) => d && arr.indexOf(d) === i)
            .map(d => `\`${d}\``)
            .join(', ');
          lines.push(
            `### @${p.a.handle} ↔ @${p.b.handle}`,
            `- **${p.trials} collaboration event${p.trials !== 1 ? 's' : ''}** · ${conf}% confidence`,
            `- Domains: ${sharedDomains || '_unknown_'}`,
            `> 💬 _"Frag **@${p.a.handle}** und **@${p.b.handle}** — they've solved problems together in these areas."_`,
            ``,
          );
        }

        if (pairs.length > 20) {
          lines.push(`_...and ${pairs.length - 20} more pairs. Use \`min_weight\` to filter._`, ``);
        }
      }

      if (soloPersons.length > 0) {
        lines.push(
          `---`,
          `### ⚠️ Bus Factor Alert — No Collaborators Yet`,
          ``,
          `${soloPersons.length} contributor${soloPersons.length !== 1 ? 's have' : ' has'} knowledge that no teammate has recalled or co-touched:`,
          ``,
          ...soloPersons.slice(0, 10).map(p => `- **@${p.handle}** — ${p.count} lesson${p.count !== 1 ? 's' : ''} · domain: \`${p.domain}\``),
          ``,
          `_Tip: pair these contributors with teammates on shared files to reduce bus factor._`,
        );
      }

      lines.push(
        ``,
        `---`,
        `_Collaboration edges build from \`learn_from_attempts(author=..., file_paths=[...])\` and \`smart_recall(requester=...)\` cross-author reuse._`,
      );
      return lines.join('\n');
    }

    // ── brain_portability ─────────────────────────────────────────────────────

    case 'brain_portability': {
      const { instance_id } = args as { instance_id: string };

      const clients = [
        {
          name: 'Claude Code',
          slug: 'claude-code',
          icon: '🤖',
          configPath: '~/.claude/settings.json',
          configBlock: JSON.stringify({
            mcpServers: {
              cachly: {
                command: 'npx',
                args: ['-y', '@cachly-dev/mcp-server@latest'],
                env: { CACHLY_JWT: '<cky_live_...>', CACHLY_BRAIN_INSTANCE_ID: instance_id },
              },
            },
          }, null, 2),
        },
        {
          name: 'Cursor',
          slug: 'cursor',
          icon: '🖱️',
          configPath: '~/.cursor/mcp.json',
          configBlock: JSON.stringify({
            mcpServers: {
              cachly: {
                command: 'npx',
                args: ['-y', '@cachly-dev/mcp-server@latest'],
                env: { CACHLY_JWT: '<cky_live_...>', CACHLY_BRAIN_INSTANCE_ID: instance_id },
              },
            },
          }, null, 2),
        },
        {
          name: 'Windsurf',
          slug: 'windsurf',
          icon: '🏄',
          configPath: '~/.windsurf/mcp.json',
          configBlock: JSON.stringify({
            mcpServers: {
              cachly: {
                command: 'npx',
                args: ['-y', '@cachly-dev/mcp-server@latest'],
                env: { CACHLY_JWT: '<cky_live_...>', CACHLY_BRAIN_INSTANCE_ID: instance_id },
              },
            },
          }, null, 2),
        },
        {
          name: 'GitHub Copilot (VS Code)',
          slug: 'copilot',
          icon: '🐙',
          configPath: '.vscode/mcp.json (workspace)',
          configBlock: JSON.stringify({
            servers: {
              cachly: {
                type: 'stdio',
                command: 'npx',
                args: ['-y', '@cachly-dev/mcp-server@latest'],
                env: { CACHLY_JWT: '<cky_live_...>', CACHLY_BRAIN_INSTANCE_ID: instance_id },
              },
            },
          }, null, 2),
        },
        {
          name: 'Cline',
          slug: 'cline',
          icon: '⚡',
          configPath: '~/.config/Code/User/globalStorage/saoudrizwan.claude-dev/settings/cline_mcp_settings.json',
          configBlock: JSON.stringify({
            mcpServers: {
              cachly: {
                command: 'npx',
                args: ['-y', '@cachly-dev/mcp-server@latest'],
                env: { CACHLY_JWT: '<cky_live_...>', CACHLY_BRAIN_INSTANCE_ID: instance_id },
              },
            },
          }, null, 2),
        },
        {
          name: 'OpenCode',
          slug: 'opencode',
          icon: '⌨️',
          configPath: 'opencode.json (project) or ~/.config/opencode/opencode.json',
          configBlock: JSON.stringify({
            $schema: 'https://opencode.ai/config.json',
            mcp: {
              cachly: {
                type: 'local',
                command: ['npx', '-y', '@cachly-dev/mcp-server@latest'],
                enabled: true,
                environment: { CACHLY_JWT: '{env:CACHLY_JWT}', CACHLY_BRAIN_INSTANCE_ID: instance_id },
              },
            },
          }, null, 2),
        },
        {
          name: 'Hermes Agent',
          slug: 'hermes',
          icon: '🪽',
          configPath: '~/.hermes/config.yaml (Windows: %LOCALAPPDATA%\\hermes), or $HERMES_HOME/config.yaml',
          // Ohne Schluessel: der Server liest ~/.cachly/credentials.json.
          configBlock: hermesYamlSchnipsel({ CACHLY_BRAIN_INSTANCE_ID: instance_id }),
          lang: 'yaml',
        },
        {
          name: 'Zed',
          slug: 'zed',
          icon: '⚡',
          configPath: '~/.config/zed/settings.json',
          configBlock: JSON.stringify({
            context_servers: {
              cachly: {
                command: { path: 'npx', args: ['-y', '@cachly-dev/mcp-server@latest'] },
                env: { CACHLY_JWT: '<cky_live_...>', CACHLY_BRAIN_INSTANCE_ID: instance_id },
              },
            },
          }, null, 2),
        },
        {
          name: 'Continue',
          slug: 'continue',
          icon: '▶️',
          configPath: '~/.continue/config.json',
          configBlock: JSON.stringify({
            mcpServers: [
              {
                name: 'cachly',
                command: 'npx -y @cachly-dev/mcp-server@latest',
                env: { CACHLY_JWT: '<cky_live_...>', CACHLY_BRAIN_INSTANCE_ID: instance_id },
              },
            ],
          }, null, 2),
        },
      ];

      const lines: string[] = [
        `## 🌐 Brain Portability — Same Brain, Any Model`,
        ``,
        `> _"Bring your own model, keep your brain."_`,
        ``,
        `**Your Brain ID:** \`${instance_id}\``,
        ``,
        `Replace \`<cky_live_...>\` below with your own API key (get one at https://cachly.dev/setup-ai) — the Brain ID alone does not authenticate you.`,
        ``,
        `This Brain ID is model-agnostic. Every lesson you've learned, every Memory Crystal you've distilled,`,
        `and every prediction from your Causal Knowledge Graph is accessible from **any MCP-compatible AI client**.`,
        ``,
        `---`,
        ``,
        `### Compatible Clients (${clients.length} supported)`,
        ``,
      ];

      for (const c of clients) {
        lines.push(
          `#### ${c.icon} ${c.name}`,
          `Config: \`${c.configPath}\``,
          ``,
          '```' + ('lang' in c ? c.lang : 'json'),
          c.configBlock,
          '```',
          ``,
        );
      }

      lines.push(
        `---`,
        ``,
        `### What travels with you`,
        ``,
        `| Data | Model-neutral? |`,
        `|------|---------------|`,
        `| Lessons (learn_from_attempts) | ✅ Full access in all clients |`,
        `| Memory Crystals (memory_crystalize) | ✅ Included in every session_start |`,
        `| Causal Knowledge Graph (brain_predict) | ✅ Same graph, same predictions |`,
        `| Team lessons (team_learn, team_confirm) | ✅ Team is per-Brain, not per-model |`,
        `| Domain Brain Marketplace installs | ✅ Installed once, available everywhere |`,
        `| Session handoffs (session_handoff) | ✅ Cross-client continuity |`,
        ``,
        `---`,
        ``,
        `### One-command setup for any new client`,
        ``,
        '```bash',
        `npx -y @cachly-dev/mcp-server@latest autopilot`,
        '```',
        ``,
        `Autopilot detects all installed editors and writes the config for each — with your \`${instance_id}\` Brain ID pre-filled.`,
        ``,
        `---`,
        `_Docs: cachly.dev/docs/model-neutral • Your Brain, Any Model_`,
      );

      return lines.join('\n');
    }

    // ── brain_changelog ───────────────────────────────────────────────────────
    // Generates a human-readable Markdown changelog of recent lessons.
    // Useful for weekly standups, sprint reviews, or async team updates.
    case 'brain_changelog': {
      const {
        instance_id,
        days = 7,
        max_lessons = 30,
        include_failures = true,
      } = args as {
        instance_id: string;
        days?: number;
        max_lessons?: number;
        include_failures?: boolean;
      };

      const redis = await getConnection(instance_id);
      const cutoff = Date.now() - Number(days) * 86_400_000;

      const keys: string[] = await scanKeys(redis, 'cachly:lesson:best:*', { max: 4000, timeoutMs: 4000 });
      type RawLesson = {
        topic?: string;
        outcome?: string;
        what_worked?: string;
        what_failed?: string;
        severity?: string;
        author?: string;
        ts?: string;
        recall_count?: number;
        confidence?: number;
        tags?: string[];
      };

      const recent: (RawLesson & { topic: string })[] = [];
      for (const k of keys) {
        const raw = await redis.get(k).catch(() => null);
        if (!raw) continue;
        // Nur Teamweites ins Changelog (12.11.2026): es wird geteilt und
        // gespeichert, und dieses Werkzeug weiss nicht, wer fragt.
        const lesson = sichtbarFuer(leseOderNull<RawLesson & { visibility?: string; group?: unknown }>(raw), NIEMAND)
          ? safeJsonParse<RawLesson>(raw, {})
          : null;
        if (!lesson) continue;
        const ts = lesson.ts ? new Date(lesson.ts).getTime() : 0;
        if (ts < cutoff) continue;
        if (!include_failures && lesson.outcome === 'failure') continue;
        const topic = k.replace('cachly:lesson:best:', '');
        recent.push({ ...lesson, topic });
      }

      recent.sort((a, b) => {
        const ta = a.ts ? new Date(a.ts).getTime() : 0;
        const tb = b.ts ? new Date(b.ts).getTime() : 0;
        return tb - ta;
      });
      const lessons = recent.slice(0, Number(max_lessons));

      if (lessons.length === 0) {
        return [
          `## 📋 Brain Changelog — last ${days} day${Number(days) !== 1 ? 's' : ''}`,
          ``,
          `_No new lessons learned in this window. Your Brain already knows everything it knows — add new lessons with \`learn_from_attempts\`._`,
        ].join('\n');
      }

      const groups = new Map<string, typeof lessons>();
      for (const l of lessons) {
        const cat = l.topic.includes(':') ? l.topic.split(':')[0] : 'general';
        const arr = groups.get(cat) ?? [];
        arr.push(l);
        groups.set(cat, arr);
      }

      const severityEmoji = (s?: string) =>
        s === 'critical' ? '🚨' : s === 'major' ? '⚠️' : s === 'minor' ? '💡' : '✨';
      const outcomeEmoji = (o?: string) =>
        o === 'failure' ? '❌' : o === 'partial' ? '🔶' : '✅';

      const dateStr = new Date().toISOString().slice(0, 10);
      const lines: string[] = [
        `## 📋 Brain Changelog — ${dateStr} (last ${days} day${Number(days) !== 1 ? 's' : ''})`,
        ``,
        `_${lessons.length} lesson${lessons.length !== 1 ? 's' : ''} learned across ${groups.size} topic area${groups.size !== 1 ? 's' : ''}_`,
        ``,
      ];

      for (const [cat, catLessons] of Array.from(groups.entries()).sort((a, b) => b[1].length - a[1].length)) {
        lines.push(`### ${cat}`);
        lines.push('');
        for (const l of catLessons) {
          const icon = l.outcome === 'failure' ? outcomeEmoji(l.outcome) : severityEmoji(l.severity);
          const body = l.outcome === 'failure' ? l.what_failed : l.what_worked;
          const meta: string[] = [];
          if (l.author) meta.push(`by **${l.author}**`);
          if (l.recall_count) meta.push(`${l.recall_count} recall${l.recall_count !== 1 ? 's' : ''}`);
          if (l.confidence !== undefined) meta.push(`${Math.round(l.confidence * 100)}% confidence`);
          lines.push(`- ${icon} **${l.topic}**${body ? ` — ${body}` : ''}`);
          if (meta.length) lines.push(`  _${meta.join(' · ')}_`);
        }
        lines.push('');
      }

      lines.push(
        '---',
        `_Generated from Brain \`${instance_id}\` · Share this in your standup or Slack_`,
      );

      return lines.join('\n');
    }

    // ── brain_set_pref ────────────────────────────────────────────────────────
    case 'brain_set_pref': {
      const {
        instance_id,
        key,
        value: rohWert,
      } = args as { instance_id: string; key: string; value: string };

      if (!key || !key.trim()) throw new Error('key is required');

      // Geheimnisse schwaerzen (schreibtor.ts). Eine Einstellung hat keinen Platz fuer ein Tag;
      // bei Verdacht bleibt es bei der Warnung in der Antwort.
      const tor = fuerEigenenSpeicher({ value: String(rohWert) });
      const value = tor.felder.value;

      const redis = await getConnection(instance_id);
      const redisKey = `cachly:prefs:${key.trim()}:${instance_id}`;
      await redis.set(redisKey, value);

      return [`✅ Preference \`${key}\` set to \`${value}\` for this Brain instance.`, ...hinweise(tor, 'wert')].join('\n');
    }

    // ── brain_get_pref ────────────────────────────────────────────────────────
    case 'brain_get_pref': {
      const { instance_id, key } = args as { instance_id: string; key?: string };
      const redis = await getConnection(instance_id);
      if (key && key.trim()) {
        const val = await redis.get(`cachly:prefs:${key.trim()}:${instance_id}`).catch(() => null);
        return val === null
          ? `ℹ️ Preference \`${key}\` is not set (using default).`
          : `🔧 Preference \`${key}\` = \`${val}\``;
      }
      const prefKeys = await scanKeys(redis, `cachly:prefs:*:${instance_id}`, { max: 200, timeoutMs: 2000 });
      if (prefKeys.length === 0) return 'ℹ️ No preferences set for this Brain instance.';
      const vals = await redis.mget(...prefKeys);
      const lines = ['🔧 **Brain preferences:**', ''];
      for (let i = 0; i < prefKeys.length; i++) {
        const k = prefKeys[i].replace('cachly:prefs:', '').replace(`:${instance_id}`, '');
        lines.push(`- \`${k}\` = \`${vals[i] ?? '(null)'}\``);
      }
      return lines.join('\n');
    }

    // ── sync_file_changes ─────────────────────────────────────────────────────

    default:
      return null;
  }
}

/**
 * Bis zu `max` Lektionen mit Erst-, aber ohne Zweitvektor nachrechnen
 * (Karte cgf6kcyrg02s). Nur fuer Anbieter, die ein abweichendes Modell
 * koennen; wirft nie. Der Lesepfad ruft hierher, solange die Zweit-Deckung
 * unter ZWEIT_MINDESTDECKUNG liegt — ab der Schwelle schaltet sich das
 * Merkmal von selbst ein (Reihenfolge: Schreibpfad, Bestand, DANN Lesepfad).
 */
async function heileZweitVektoren(redis: Redis, max: number): Promise<number> {
  try {
    if (!hasEmbedProvider()) return 0;
    if (EMBED_PROVIDER !== 'cachly' && EMBED_PROVIDER !== 'ollama') return 0;
    const { vektor: vektorbestand, zweit: zweitbestand } = bestaendeFuer(redis);
    let geheilt = 0;
    for (const t of vektorbestand.themen()) {
      if (geheilt >= max) break;
      if (zweitbestand.hat(t)) continue;
      if (await redis.exists(`${ZWEIT_VEKTOR_PRAEFIX}${t}`)) continue; // frisch geschrieben, Bestand nur veraltet
      const inhalt = await redis.get(`cachly:lesson:best:${t}`);
      if (!inhalt) continue;
      const gel = safeJsonParse(inhalt, {} as Record<string, unknown>);
      try {
        const v2 = await computeEmbedding(textFuerVektor(gel), { geduld: 'lang', modell: ZWEIT_MODELL });
        if (v2?.length) {
          await redis.set(`${ZWEIT_VEKTOR_PRAEFIX}${t}`, packe(v2));
          geheilt++;
        }
      } catch { /* die naechste Lesung versucht es wieder */ }
    }
    return geheilt;
  } catch {
    return 0;
  }
}

/**
 * Bis zu `max` vermerkte Vektorluecken nachbetten (Karte 8jnckd2stesi).
 *
 * Warum eine eigene Funktion: Bis zum 02.09.2026 heilte NUR der Schreibpfad —
 * eine Instanz, in die niemand mehr schreibt, blieb blind. Gemessen im
 * Wett-Probelauf: 276 Lektionen, 22 % mit Erstvektor, weil der Massen-Ingest
 * unter 429-Drosselung lief und der Prozess direkt nach dem letzten Schreiben
 * endete. Jetzt ruft auch smart_recall hierher — eine Instanz, die gelesen
 * wird, heilt sich beim Lesen.
 *
 * Steht am MODULENDE, nicht bei ihrer Konstante: der Quelltext-Waechter
 * karte-2bfm7dyvjmeh liest die Reihenfolge "Normalisierung VOR Speichern"
 * ueber indexOf, und der Lesezugriff hier hatte die erste Fundstelle von
 * cachly:lesson:best: nach vorn gezogen. Hoisting macht die Position egal.
 *
 * `ausnahmeTopic`: das Thema, das GERADE EBEN gescheitert ist — sofort noch
 * einmal versuchen waere sinnlos; es geht zurueck in den Vermerk. Was wieder
 * scheitert, geht ebenfalls zurueck. Ein geloeschtes Thema erledigt seinen
 * Nachtrag von selbst. Wirft nie: Heilung stoert weder Schreiben noch Lesen.
 */
async function heileVektorNachtrag(redis: Redis, ausnahmeTopic: string | undefined, max: number): Promise<void> {
  try {
    if (!hasEmbedProvider()) return;
    // Stufe 2: Vektoren sind Wissen (cachly:lesson:vec*). Ein Mitglied darf sie
    // nicht schreiben; der Nachtrag laeuft nur mit vollem Zugang (Bauplan A5).
    if (istMitglied(redis)) return;
    // srandmember statt spop (0.10.151): spop NAHM den Vermerk aus dem Set,
    // und starb der Prozess zwischen Entnahme und Vektor-Schreiben, war er
    // WEG — unvermerkt heisst unheilbar. Gemessen 02.09.2026: 29 von 290
    // Lektionen einer frischen Instanz so verloren, Deckungs-Decke 90 %.
    // Jetzt gilt das write-ahead-Prinzip auch hier: der Vermerk faellt erst
    // mit dem srem NACH dem nachweislich geschriebenen Vektor. Doppelte
    // Heilversuche zweier paralleler Aufrufer sind idempotent und billig.
    const nachtrag = await redis.srandmember(VEK_NACHTRAG, max);
    const liste = Array.isArray(nachtrag) ? nachtrag : (nachtrag ? [nachtrag] : []);
    const laufend = laufendeSchreibungen(redis);
    for (const t of liste) {
      if (t === ausnahmeTopic || laufend.has(t)) continue;
      const inhalt = await redis.get(`cachly:lesson:best:${t}`);
      if (!inhalt) {
        // Die Lektion selbst ist weg — ein ewiger Vermerk heilt niemanden.
        await redis.srem(VEK_NACHTRAG, t);
        continue;
      }
      const gel = safeJsonParse(inhalt, {} as Record<string, unknown>);
      try {
        const v = await computeEmbedding(textFuerVektor(gel), { geduld: 'lang' });
        if (v?.length) {
          await redis.set(`${VEKTOR_PRAEFIX}${t}`, packe(v));
          await redis.srem(VEK_NACHTRAG, t);
        } else continue;
        // Das Zweitmerkmal gleich mit — dieselbe Provider-Bedingung wie im
        // Schreibpfad; ein Fehler hier kostet nur vec2, nie die Heilung.
        if (EMBED_PROVIDER === 'cachly' || EMBED_PROVIDER === 'ollama') {
          try {
            const v2 = await computeEmbedding(textFuerVektor(gel), { geduld: 'lang', modell: ZWEIT_MODELL });
            if (v2?.length) {
              await redis.set(`${ZWEIT_VEKTOR_PRAEFIX}${t}`, packe(v2));
              await redis.srem(ZWEIT_VEKTOR_NACHTRAG, t);
            }
          } catch { /* der Vermerk in ZWEIT_VEKTOR_NACHTRAG bleibt */ }
        }
      } catch {
        // Fehlgeschlagen — der Vermerk steht noch im Set, nichts zu tun.
      }
    }
    // Namens- und Zweit-Vektoren (21.10.2026): eigene Vermerke, dieselbe
    // Regel — erst schreiben, dann austragen; geloeschte Lektion verfaellt.
    // Ohne Namenstext (Thema "" oder nur Trennzeichen) gibt es nichts zu
    // holen: null traegt den Vermerk aus. Bis 04.11.2026 ging hier bei jeder
    // Suche eine Einbettung mit 0 Zeichen an die API (Ablehnung, Vermerk blieb,
    // brain_doctor meldete die Luecke fuer immer). Anlass: eine Lektion mit
    // topic "" aus der Zeit vor 0.10.226, die leere Themen noch annahm.
    await vermerkeNamensLuecken(redis, max);
    await heileNachtragsart(redis, NAME_VEKTOR_NACHTRAG, NAME_VEKTOR_PRAEFIX, ausnahmeTopic, max,
      (t) => {
        const namensText = textFuerNamensVektor(t);
        return namensText ? computeEmbedding(namensText, { geduld: 'lang' }) : Promise.resolve(null);
      });
    if (EMBED_PROVIDER === 'cachly' || EMBED_PROVIDER === 'ollama') {
      await heileNachtragsart(redis, ZWEIT_VEKTOR_NACHTRAG, ZWEIT_VEKTOR_PRAEFIX, ausnahmeTopic, max,
        (_t, gel) => computeEmbedding(textFuerVektor(gel), { geduld: 'lang', modell: ZWEIT_MODELL }));
    }
  } catch { /* der Nachtrag stoert nie */ }
}

/**
 * Luecken im Namens-Vektor ERKENNEN und vormerken (0.10.242).
 *
 * Lektionen aus der Zeit vor 0.10.214 haben einen Volltext-Vektor, aber
 * keinen Namens-Vektor und keinen Vermerk; brain_doctor zaehlt sie, aber
 * nichts holte sie nach. Hier werden sie vorgemerkt, hoechstens `max` je
 * Aufruf. Danach arbeitet heileNachtragsart sie wie jeden Vermerk ab -
 * ebenfalls hoechstens `max` Einbettungen je Aufruf. Es gibt keine
 * Sammelaktion: der Bestand wird in Schluesselnamen gelesen (ohne Vektoren
 * zu laden) und die Liste der Luecken je Verbindung im Speicher gehalten.
 * Ist sie leer, wird hoechstens alle 5 Minuten neu gesucht.
 * Themen ohne Namenstext (nur Trennzeichen) werden nie vorgemerkt.
 */
const NAMENS_SUCHPAUSE_MS = 5 * 60_000;
const namensLuecken = new WeakMap<object, { liste: string[]; geprueft: number }>();

async function vermerkeNamensLuecken(redis: Redis, max: number): Promise<void> {
  const stand = namensLuecken.get(redis) ?? { liste: [], geprueft: 0 };
  namensLuecken.set(redis, stand);
  if (stand.liste.length === 0) {
    if (Date.now() - stand.geprueft < NAMENS_SUCHPAUSE_MS) return;
    stand.geprueft = Date.now();
    const sammle = async (praefix: string): Promise<Set<string>> => {
      const menge = new Set<string>();
      let cursor = '0';
      do {
        const [next, gefunden] = await redis.scan(cursor, 'MATCH', `${praefix}*`, 'COUNT', BESTAND_SCAN_SCHRITT);
        cursor = next;
        for (const k of gefunden) menge.add(k.slice(praefix.length));
      } while (cursor !== '0');
      return menge;
    };
    const mitVolltext = await sammle(VEKTOR_PRAEFIX);
    const mitName = await sammle(NAME_VEKTOR_PRAEFIX);
    stand.liste = [...mitVolltext].filter((t) => !mitName.has(t) && textFuerNamensVektor(t));
  }
  for (const t of stand.liste.splice(0, max)) {
    await redis.sadd(NAME_VEKTOR_NACHTRAG, t).catch(() => { /* still */ });
  }
}

/**
 * Ein Nachtrags-Set abarbeiten: hoechstens `max` Themen, write-ahead wie oben.
 * Liefert `bette` null, gibt es fuer dieses Thema nichts einzubetten: der
 * Vermerk faellt. Ein Fehler oder ein leerer Vektor laesst ihn stehen.
 */
async function heileNachtragsart(
  redis: Redis,
  set: string,
  praefix: string,
  ausnahmeTopic: string | undefined,
  max: number,
  bette: (topic: string, gelesen: Record<string, unknown>) => Promise<number[] | null | undefined>,
): Promise<void> {
  const roh = await redis.srandmember(set, max);
  const liste = Array.isArray(roh) ? roh : (roh ? [roh] : []);
  const laufend = laufendeSchreibungen(redis);
  for (const t of liste) {
    if (t === ausnahmeTopic || laufend.has(t)) continue;
    const inhalt = await redis.get(`cachly:lesson:best:${t}`);
    if (!inhalt) { await redis.srem(set, t); continue; }
    if (await redis.exists(`${praefix}${t}`)) { await redis.srem(set, t); continue; }
    try {
      const v = await bette(t, safeJsonParse(inhalt, {} as Record<string, unknown>));
      if (v === null) {
        await redis.srem(set, t);
      } else if (v?.length) {
        await redis.set(`${praefix}${t}`, packe(v));
        await redis.srem(set, t);
      }
    } catch { /* der Vermerk bleibt, der naechste Lauf versucht es wieder */ }
  }
}

/**
 * Themen, deren Schreib-Block (die Vektoren nach learn_from_attempts) in
 * DIESEM Prozess noch laeuft. Der Nachtrag ueberspringt sie: ihr Vermerk
 * steht nur, weil die eigene Einbettung noch wartet (write-ahead), nicht weil
 * sie fehlt.
 *
 * Gemessen 05.11.2026 in der Nachstellung (Dienst mit 2 Plaetzen, 0,15 s je
 * Text, Schreib-Schlange aus embeddings.ts): 150 Lektionen 3 % doppelte
 * Anfragen, 400 Lektionen 186 von 1.386 (15 %). Der Nachtrag bettete Texte
 * ein, die beim Absender noch in der Schlange standen; der Merker in
 * computeEmbedding haelt nur 60 s und 200 Eintraege.
 *
 * Je Verbindung, weil derselbe Prozess mehrere Instanzen bedienen kann (der
 * AML-Dienst haelt eine je Datenbank). Stirbt der Prozess, stirbt die Liste
 * mit — der Vermerk bleibt und heilt spaeter.
 */
const schreibtGerade = new WeakMap<Redis, Set<string>>();

function laufendeSchreibungen(redis: Redis): Set<string> {
  let s = schreibtGerade.get(redis);
  if (!s) { s = new Set(); schreibtGerade.set(redis, s); }
  return s;
}
