import { describe, it, expect } from 'vitest';
import {
  CODEMODE_WERKZEUGE,
  KERNWERKZEUGE,
  RECALL_WERKZEUGE,
  SCHLANK_WERKZEUGE,
  VERTEILER,
  sichtbareWerkzeuge,
  verteilerBeschreibung,
  type Werkzeug,
} from './werkzeug-auswahl.js';
import { TOOLS } from './tools.js';

const ALLE = TOOLS as unknown as Werkzeug[];

/*
── Was hier bewacht wird ────────────────────────────────────────────────────

Gemessen am 28.08.2026 an docs/generated/tool-specs/cachly.anthropic.json:

    vorher    123 Werkzeuge   111.014 B   ~27.754 Token
    nachher    27 Werkzeuge    32.422 B    ~8.106 Token   -71 %

Davon 1.763 B aus gekuerzten Feldbeschreibungen: die langen Fassungen
erklaerten, was wir mit dem Wert SPAETER machen ("Powers brain_service_map",
"the value only a shared brain delivers"). Das ist Architektur- und
Werbetext. Er kostete in jeder Anfrage Token und half beim Ausfuellen nicht.
Geblieben ist Zweck, Format, Beispiel und jede Bedingung. Kein Feld
entfernt.

Diese Token gehen in JEDER Anfrage mit. Bei 200k Fenster waren 14 % weg,
bevor der Nutzer ein Wort gesagt hatte.

Die gefährliche Seite der Sparsamkeit: ein Werkzeug, das aus dem Katalog
fliegt und auch nicht im Verteiler steht, ist für ein Modell nicht mehr
auffindbar — ohne dass irgendwo ein Fehler entsteht. Genau dagegen steht die
Probe "kein Werkzeug verschwindet spurlos".
*/

describe('Werkzeug-Auswahl: weniger im Katalog, nichts verloren', () => {
  it('kein Werkzeug verschwindet spurlos', () => {
    const { katalog, uebrige } = sichtbareWerkzeuge(ALLE, {});
    const sichtbar = new Set(katalog.map((w) => w.name));
    const imVerteiler = new Set(uebrige);

    const verloren = ALLE.map((w) => w.name).filter(
      (n) => !sichtbar.has(n) && !imVerteiler.has(n),
    );
    expect(
      verloren,
      'Diese Werkzeuge stehen weder im Katalog noch beim Verteiler. Ein Modell\n' +
        'kann sie nicht finden, und es entsteht dabei kein Fehler — die\n' +
        'schlimmste Sorte Verlust:\n  ' + verloren.join('\n  '),
    ).toEqual([]);
  });

  it('die Beschreibung des Verteilers nennt JEDEN uebrigen Namen', () => {
    // Die Namen sind das Einzige, was von den 98 Werkzeugen ueberbleibt.
    // Fehlt einer im Text, ist er unauffindbar.
    const { uebrige } = sichtbareWerkzeuge(ALLE, {});
    const text = verteilerBeschreibung(uebrige);
    const fehlend = uebrige.filter((n) => !text.includes(n));
    expect(fehlend, `nicht in der Beschreibung: ${fehlend.join(', ')}`).toEqual([]);
  });

  it('die Beschreibung sagt, wann man die fuenf starken Werkzeuge hinter dem Verteiler braucht', () => {
    // 08.10.2026: brain_conflicts, brain_predict_failures, brain_plan,
    // memory_crystalize und compact_recover standen nur als Name in der Liste.
    // Sie bleiben ABSICHTLICH ausserhalb des Katalogs (Katalogmiete je Anfrage);
    // auffindbar sind sie nur, wenn die Beschreibung den Anlass nennt.
    // Und der Zusatz bleibt klein: ~60 Token, gemessen 223 Zeichen.
    const { uebrige } = sichtbareWerkzeuge(ALLE, {});
    const text = verteilerBeschreibung(uebrige);
    const zeile = text.split('\n').find((z) => z.startsWith('When: '));
    expect(zeile, 'Zeile "When: ..." fehlt').toBeDefined();
    for (const n of ['brain_conflicts', 'brain_predict_failures', 'brain_plan', 'memory_crystalize', 'compact_recover']) {
      expect(uebrige, `${n} steht nicht hinter dem Verteiler`).toContain(n);
      expect(zeile, `${n} ohne Anlass`).toContain(n);
    }
    expect(zeile!.length + 1).toBeLessThanOrEqual(230);
    // Wer nicht hinter dem Verteiler steht, bekommt keinen Hinweis (Profil 'recall' hat keinen Verteiler).
    expect(verteilerBeschreibung(['team_roster'])).not.toContain('When: ');
  });

  it('die Roadmap bleibt VOLLSTAENDIG eigenstaendig', () => {
    // Ausdruecklicher Wunsch, und deshalb festgenagelt: alle vier, nicht drei.
    const { katalog } = sichtbareWerkzeuge(ALLE, {});
    const drin = new Set(katalog.map((w) => w.name));
    for (const r of ['roadmap_add', 'roadmap_list', 'roadmap_next', 'roadmap_update']) {
      expect(drin.has(r), `${r} fehlt im Katalog`).toBe(true);
    }
  });

  it('was unsere eigene CLAUDE.md vorschreibt, steht eigenstaendig drin', () => {
    // Diese sechs stehen als Pflicht in jeder Sitzung. Haengt eines davon
    // hinter dem Verteiler, kostet jeder Pflichtaufruf einen Umweg.
    const { katalog } = sichtbareWerkzeuge(ALLE, {});
    const drin = new Set(katalog.map((w) => w.name));
    for (const p of [
      'session_start', 'smart_recall', 'remember_context',
      'learn_from_attempts', 'causal_trace', 'session_end',
    ]) {
      expect(drin.has(p), `${p} ist Pflicht laut CLAUDE.md, steht aber nicht im Katalog`).toBe(true);
    }
  });

  it('der Verteiler ist genau EINMAL da', () => {
    const { katalog } = sichtbareWerkzeuge(ALLE, {});
    expect(katalog.filter((w) => w.name === VERTEILER)).toHaveLength(1);
  });

  it('CACHLY_ALLE_WERKZEUGE=1 stellt den vollen Katalog her', () => {
    // Der Rueckweg. Ohne ihn waere die Sparsamkeit eine Einbahnstrasse.
    const { katalog, uebrige } = sichtbareWerkzeuge(ALLE, { CACHLY_ALLE_WERKZEUGE: '1' });
    expect(katalog).toHaveLength(ALLE.length);
    expect(uebrige).toEqual([]);
    expect(katalog.some((w) => w.name === VERTEILER)).toBe(false);
  });

  it('ein Kernname ohne Werkzeug wird GEMELDET, nicht verschluckt', () => {
    // Sonst stuende er weder eigenstaendig im Katalog noch beim Verteiler —
    // und niemand saehe, dass eine Zeile in KERNWERKZEUGE ins Leere zeigt.
    const nur = ALLE.slice(0, 3);
    const { unbekannteKernnamen } = sichtbareWerkzeuge(nur, {});
    expect(unbekannteKernnamen.length).toBeGreaterThan(0);
  });

  it('heute zeigt KEIN Kernname ins Leere', () => {
    const { unbekannteKernnamen } = sichtbareWerkzeuge(ALLE, {});
    expect(unbekannteKernnamen, `KERNWERKZEUGE nennt Werkzeuge, die es nicht gibt`).toEqual([]);
  });

  it('gaebe es nichts zu verstecken, waere der Verteiler nur Ballast', () => {
    const nurKern = ALLE.filter((w) => KERNWERKZEUGE.includes(w.name));
    const { katalog } = sichtbareWerkzeuge(nurKern, {});
    expect(katalog.some((w) => w.name === VERTEILER)).toBe(false);
  });

  /*
   * ── Die Sperrklinke ────────────────────────────────────────────────────
   *
   * Wer ein Werkzeug in KERNWERKZEUGE aufnimmt, bezahlt es in JEDER Anfrage
   * — und sieht hier, wie viel.
   *
   * Sie hat sofort funktioniert: der erste Entwurf stand auf 34.000, und die
   * Aufnahme von cache_get und cache_set (1.877 B) riss sie auf 34.185.
   *
   * DIE GRENZE WURDE DARAUFHIN ANGEHOBEN — bewusst, nicht still. Der Zweck
   * einer Sperrklinke ist, DRIFT zu verhindern, nicht Entscheidungen. Eine
   * Entscheidung mit Begruendung und gemessener Zahl darf sie bewegen; ein
   * unbemerktes Anwachsen nicht.
   *
   * Die Begruendung steht in werkzeug-auswahl.ts bei den beiden Namen: der
   * Cache ist das zweite Produkt, und ein Umweg beim naheliegendsten Satz
   * ("cache das") ist teuer erkauft.
   *
   *     34.000  erster Entwurf, 25 Werkzeuge
   *     35.000  angehoben fuer cache_get/cache_set (34.185 gemessen)
   *     33.000  nach dem Kuerzen der Feldprosa (32.422 gemessen)
   *     33.500  angehoben fuer search_questions an learn_from_attempts (E6b,
   *             33.253 gemessen). Entscheidung F2 vom 28.11.2026: rund 72 Token
   *             je Sitzungsstart fuer +5,5 Punkte Findequote@3 (3.003 Fragen).
   *     34.100  angehoben fuer agent_inbox (KI-Postfach Stufe 3, Welle A,
   *             34.009 gemessen, +517 Byte ~ 130 Token). BAUPLAN-postfach-
   *             stufe-3.md E4: ein Kernwerkzeug, damit es auch remote
   *             erscheint; Budget hoechstens 1.000 Byte, eingehalten.
   */
  const OBERGRENZE_BYTE = 34_100;

  it('der Katalog bleibt unter der Obergrenze', () => {
    const { katalog } = sichtbareWerkzeuge(ALLE, {});
    const gross = JSON.stringify(katalog).length;
    // Der gelesene Wert steht IMMER da, nicht nur beim Scheitern — sonst
    // laesst sich die Grenze nie nachziehen.
    console.log(`[werkzeuge] ${katalog.length} im Katalog, ${gross} Byte (~${Math.round(gross / 4)} Token), Grenze ${OBERGRENZE_BYTE}`);
    expect(
      gross,
      `Der Katalog geht in JEDER Anfrage mit. Vor dem Umbau waren es 111.014 Byte\n` +
        `(~27.754 Token). Wer die Grenze anhebt, hebt die Kosten jeder Anfrage.`,
    ).toBeLessThanOrEqual(OBERGRENZE_BYTE);
  });

  it('GEGENPROBE: die Grenze wuerde den alten Katalog reissen', () => {
    // Ohne diese Zeile bewiese die Sperrklinke nichts: eine zu grosszuegige
    // Grenze ist gruen und bewacht Luft.
    expect(JSON.stringify(ALLE).length).toBeGreaterThan(OBERGRENZE_BYTE);
  });

  /**
   * Das lean-Profil (0.10.152, Anlass: Bojan Tomics 8.866-Token-Messung):
   * acht Werkzeuge plus Verteiler, eigene Sperrklinke. Dieselbe Regel wie
   * oben: eine Anhebung braucht Begruendung und Zahl, nie Drift.
   *
   *     14.000  erster Entwurf (geschaetzt)
   *     15.000  gemessen 14.848 — learn_from_attempts traegt allein 4.303
   *             Byte Feldprosa; die zu kuerzen ist eine EIGENE Aufgabe
   *             (Beschreibungen steuern Modellverhalten), keine Zeile hier.
   *     15.500  angehoben fuer search_questions (E6b, 15.288 gemessen),
   *             gleiche Entscheidung wie oben (F2 vom 28.11.2026).
   */
  const LEAN_OBERGRENZE_BYTE = 15_500;

  it('lean-Profil: acht Werkzeuge plus Verteiler, unter der eigenen Grenze', () => {
    const { katalog, uebrige } = sichtbareWerkzeuge(ALLE, { CACHLY_PROFILE: 'lean' });
    const gross = JSON.stringify(katalog).length;
    console.log(`[werkzeuge:lean] ${katalog.length} im Katalog, ${gross} Byte (~${Math.round(gross / 4)} Token), Grenze ${LEAN_OBERGRENZE_BYTE}`);
    expect(katalog.length).toBe(SCHLANK_WERKZEUGE.length + 1);
    expect(gross).toBeLessThanOrEqual(LEAN_OBERGRENZE_BYTE);
    // Nichts geht verloren: alles Uebrige haengt am Verteiler.
    expect(uebrige.length + SCHLANK_WERKZEUGE.length).toBe(ALLE.length);
  });

  it('lean-Profil: jedes Schlank-Werkzeug existiert wirklich', () => {
    const vorhanden = new Set(ALLE.map((w) => w.name));
    for (const name of SCHLANK_WERKZEUGE) expect(vorhanden.has(name), name).toBe(true);
  });

  it('GEGENPROBE: ohne CACHLY_PROFILE bleibt der Katalog der bisherige Kern', () => {
    const normal = sichtbareWerkzeuge(ALLE, {});
    const lean = sichtbareWerkzeuge(ALLE, { CACHLY_PROFILE: 'lean' });
    expect(normal.katalog.length).toBeGreaterThan(lean.katalog.length);
  });

  /**
   * Das recall-Profil (Anlass 02.09.2026: 133.000 von 210.000 Input-Token
   * einer Bench-Sitzung waren Katalog). Drei Lese-Werkzeuge, kein Verteiler,
   * eigene Sperrklinke bei 4.000 Byte (~1.000 Token).
   */
  const RECALL_OBERGRENZE_BYTE = 4_000;

  it('recall-Profil: genau die drei Lese-Werkzeuge, kein Verteiler, unter 4.000 Byte', () => {
    const { katalog } = sichtbareWerkzeuge(ALLE, { CACHLY_PROFILE: 'recall' });
    const gross = JSON.stringify(katalog).length;
    console.log(`[werkzeuge:recall] ${katalog.length} im Katalog, ${gross} Byte (~${Math.round(gross / 4)} Token), Grenze ${RECALL_OBERGRENZE_BYTE}`);
    expect(katalog.map((w) => w.name).sort()).toEqual([...RECALL_WERKZEUGE].sort());
    expect(katalog.some((w) => w.name === VERTEILER)).toBe(false);
    expect(gross).toBeLessThanOrEqual(RECALL_OBERGRENZE_BYTE);
  });

  it('CACHLY_ALLE_WERKZEUGE=1 schlaegt das lean-Profil', () => {
    const { katalog } = sichtbareWerkzeuge(ALLE, { CACHLY_ALLE_WERKZEUGE: '1', CACHLY_PROFILE: 'lean' });
    expect(katalog.length).toBe(ALLE.length);
  });

  const CODEMODE_OBERGRENZE_BYTE = 9_500;

  it('codemode-Profil: genau smart_recall, learn_from_attempts und cachly_tool (inkl. steps)', () => {
    const { katalog, uebrige } = sichtbareWerkzeuge(ALLE, { CACHLY_PROFILE: 'codemode' });
    const gross = JSON.stringify(katalog).length;
    console.log(`[werkzeuge:codemode] ${katalog.length} im Katalog, ${gross} Byte (~${Math.round(gross / 4)} Token), Grenze ${CODEMODE_OBERGRENZE_BYTE}`);
    expect(katalog.map((w) => w.name).sort()).toEqual([...CODEMODE_WERKZEUGE, VERTEILER].sort());
    expect(uebrige.length + CODEMODE_WERKZEUGE.length).toBe(ALLE.length);
    const verteiler = katalog.find((w) => w.name === VERTEILER)!;
    const props = (verteiler.inputSchema as { properties?: Record<string, unknown> }).properties ?? {};
    expect(props).toHaveProperty('steps');
    expect(gross).toBeLessThanOrEqual(CODEMODE_OBERGRENZE_BYTE);
  });
});

/*
── Die erzeugten Anleitungen duerfen nur Kernwerkzeuge nennen ───────────────

Ein Werkzeug, das nicht in tools/list steht, bekommt das MODELL gar nicht
angeboten — der Server wuerde es zwar bedienen, aber niemand ruft es. Nennt
unsere erzeugte CLAUDE.md also einen Namen, der aus dem Katalog geflogen ist,
dann steht dort eine Anweisung, die nicht ausfuehrbar ist.

Das faellt nirgends auf: keine Fehlermeldung, kein roter Lauf. Nur eine
Pflicht, die still nicht mehr erfuellt wird.

Geprueft wird der Text, den buildClaudeMdBlock wirklich erzeugt — nicht eine
Liste daneben, die auseinanderlaufen kann.
*/
describe('Erzeugte Anleitungen nennen nur Werkzeuge, die im Katalog stehen', async () => {
  const { buildClaudeMdBlock } = await import('./index.js');

  it('jeder genannte Werkzeugname ist ein Kernwerkzeug', () => {
    const text = buildClaudeMdBlock('00000000-0000-0000-0000-000000000000');
    const alleNamen = new Set(ALLE.map((w) => w.name));
    const kern = new Set(KERNWERKZEUGE);

    // Nur echte Werkzeugnamen, nicht jedes Wort mit Unterstrich.
    const genannt = [...new Set(
      (text.match(/\b[a-z][a-z0-9_]{4,}\b/g) ?? []).filter((n) => alleNamen.has(n)),
    )];

    expect(genannt.length, 'die Anleitung nennt gar kein Werkzeug — dann prueft dieser Test nichts')
      .toBeGreaterThan(3);

    const unerreichbar = genannt.filter((n) => !kern.has(n));
    expect(
      unerreichbar,
      'Diese Namen stehen in der erzeugten Anleitung, aber nicht im Katalog.\n' +
        'Das Modell bekommt sie nicht angeboten — die Anweisung ist tot, ohne\n' +
        'dass irgendwo ein Fehler entsteht. Entweder in KERNWERKZEUGE aufnehmen\n' +
        'oder die Anleitung auf cachly_tool umstellen:\n  ' + unerreichbar.join('\n  '),
    ).toEqual([]);
  });
});
