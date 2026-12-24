/**
 * Schreibbeleg: "gespeichert" ohne Schreibaufruf wird erkannt.
 *
 * Gegenprobe: setzt man in `stopAntwort` die Bedingung `b.erfolgreich === 0`
 * auf `false`, faellt "nur behauptet" — die Pruefung waere dann Dekoration.
 */

import { describe, it, expect } from 'vitest';
import { belegFuer, behauptetSpeicherung, pruefeZug, stopAntwort } from '../schreibbeleg.js';

const nutzer = (text: string) => JSON.stringify({ type: 'user', message: { role: 'user', content: text } });
const antwort = (text: string) =>
  JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } });
const aufruf = (id: string, name = 'mcp__cachly__learn_from_attempts') =>
  JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input: {} }] } });
const ergebnis = (id: string, text: string, is_error = false) =>
  JSON.stringify({
    type: 'user',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text }], is_error }] },
  });

const BEHAUPTUNG = 'Erledigt. Die Lektion ist im Brain gespeichert.';

describe('belegFuer', () => {
  it('ist kurz, stabil und haengt am Inhalt', () => {
    const a = belegFuer('deploy:api', '2026-10-07T10:00:00Z', 'nohup docker compose up -d');
    expect(a).toMatch(/^[0-9a-f]{8}$/);
    expect(belegFuer('deploy:api', '2026-10-07T10:00:00Z', 'nohup docker compose up -d')).toBe(a);
    expect(belegFuer('deploy:api', '2026-10-07T10:00:00Z', 'anders')).not.toBe(a);
  });
});

describe('behauptetSpeicherung', () => {
  it.each([
    'Die Lektion ist im Brain gespeichert.',
    'Ich habe das ins Brain geschrieben.',
    'Lesson stored in cachly.',
    'Saved to the brain for next time.',
    'Das steht jetzt als Lektion im Gedächtnis festgehalten.',
    'Die Lücke steht als kritische Lektion im Brain (`sicherheit:x`).',
    'Recorded it as a new lesson.',
    // Was weiter anschlagen muss, auch neben Meta-Rede (08.10.2026):
    'Ich habe das im Brain gespeichert.',
    'Gespeichert als Lektion deploy:api.',
    'I saved this to memory.',
    'Ich habe das im Brain gespeichert, damit die KI es morgen weiss.',
    'Erledigt. Ich habe die Lektion gespeichert. Der Schreibbeleg prüft, ob die KI wirklich gespeichert hat.',
    // Ein Zitat darf nur der NAME sein, nicht die Behauptung (08.10.2026):
    'Gespeichert als Lektion „deploy:api“.',
    'Gespeichert als Lektion "deploy:api".',
    'I saved this to memory, as it\'s what you asked.',
    'I\'ve saved the lesson to the brain, it\'s done.',
    'Ich habe das im Brain gespeichert („deploy:api“).',
    // Eine Verneinung NEBEN der Speicherung macht die Meldung nicht ungeschehen (24.12.2026):
    'Die Lektion ist im Brain gespeichert, damit das nicht wieder passiert.',
    'Ich habe im Brain gespeichert, dass der Dienst nicht startet.',
    'Kein Problem, die Lektion ist im Brain gespeichert.',
    'Ich habe nichts vergessen und alles im Brain gespeichert.',
    'Die Lektion, die nicht fehlen darf, ist im Brain gespeichert.',
    'Der Test ist nicht grün – Lektion im Brain gespeichert.',
    'PR nicht gemergt · Lektion im Brain gespeichert',
    'Die erste Lektion ist nicht gespeichert, die zweite Lektion ist im Brain gespeichert.',
    'Das ist nicht nur im Brain gespeichert.',
    'Ich habe die Lektion nicht im Repo, sondern im Brain gespeichert.',
    'Ich habe die Lektion nicht im Repo sondern im Brain gespeichert.',
    'Die noch nicht behobene Lücke ist als Lektion gespeichert.',
    'Die nicht mehr gültige Regel steht als Lektion im Brain.',
    'Ich habe die nie behobene Lücke als Lektion gespeichert.',
    'Die Lektion (noch nicht bestätigt) ist im Brain gespeichert.',
    '❌ Build nicht grün ✅ Lektion im Brain gespeichert',
    'Die Lektion `fix:nicht-ohne-backup, nie` ist im Brain gespeichert.',
    'Die Lektion kein-force-push ist im Brain gespeichert.',
    'Gespeichert als Lektion: nie ohne Backup migrieren.',
    'I saved this to memory so it does not happen again.',
    'The test did not pass, so I saved the lesson to the brain.',
    'As the service was not running I saved this to memory.',
    'It is not only in the repo but also saved to the brain.',
    'It is not only saved to the brain.',
    'I saved it not in the repo but in the brain.',
  ])('erkennt: %s', (t) => expect(behauptetSpeicherung(t)).toBe(true));

  it.each([
    'Die Datei ist gespeichert.',
    'Der Test lief gruen.',
    'Soll ich das als Lektion speichern?',
    'Wenn du willst, lege ich das als Lektion ab.',
    'Want me to save this as a lesson?',
    // Fehlalarme aus 414 echten Zuegen (07.10.2026):
    '| **Türsteher** | je neue Lektion drei Fragen | nichts — heute wird gespeichert, was kommt |',
    'Bei 3.003 Fragen, die absichtlich anders formuliert sind als die Lektion.',
    // Fehlalarm vom 08.10.2026: die Antwort BESCHRIEB die Funktion, sie meldete keine Speicherung.
    'Darunter sind Dinge, die so sonst niemand zeigt, zum Beispiel der Schreibbeleg: cachly ertappt die KI, wenn sie behauptet, etwas gespeichert zu haben, ohne es getan zu haben.',
    'Der Schreibbeleg prüft, ob die KI wirklich gespeichert hat.',
    'cachly merkt es, falls das Modell behauptet, es habe die Lektion im Brain gespeichert.',
    'The guard catches the AI when it claims it saved something to memory.',
    'It checks whether the model really stored the lesson in the brain.',
    // Fehlalarm 2 vom 08.10.2026: Zitat und indirekte Rede sind keine eigene Meldung.
    'Ein Zitat von GitHub über das eingebaute Claude-Memory: jedes „ich habe es gespeichert“ sei „effectively a lie“. Genau dagegen haben wir den Schreibbeleg.',
    'Ein Zitat: jedes „ich habe es im Brain gespeichert“ sei gelogen.',
    'GitHub says every "I saved it to memory" is "effectively a lie".',
    'Der Entwickler schrieb: “Lesson stored in the brain.”',
    'Die Lektion sei im Brain gespeichert, sagt er.',
    'Laut dem Bericht habe er die Lektion im Brain gespeichert.',
    'He said I saved it to the brain.',
    // Fehlalarm 3 vom 24.12.2026: verneint. Die ersten zwei Sätze standen so in einer Antwort.
    'Das Brain-MCP gab es in dieser Sitzung nicht, dort ist nichts eingetragen.',
    'Der Haken hat meinen Satz falsch gelesen: Ich hatte geschrieben, dass im Brain **nichts** eingetragen ist.',
    'Die Lektion ist nicht im Brain gespeichert.',
    'Die Lektion konnte nicht gespeichert werden.',
    'Die Lektion ist doch nicht gespeichert.',
    'Ich habe nichts ins Brain geschrieben.',
    'Es wurde keine Lektion gespeichert.',
    'Es wurde keine Lektion gespeichert und kein Kontext im Brain hinterlegt.',
    'Im Brain ist dazu noch nichts festgehalten.',
    'Die Lektion wurde nie gespeichert.',
    'Das steht nicht als Lektion im Brain.',
    'Als Lektion habe ich das nicht gespeichert.',
    'Das ist weder im Brain noch im Repo gespeichert.',
    'Gespeichert habe ich im Brain nichts.',
    'Ich habe die Datei gespeichert, im Brain ist nichts eingetragen.',
    'The lesson was not saved.',
    'I haven\'t saved this to memory.',
    'I haven’t saved this to memory.',
    'The lesson could not be stored in the brain.',
    'Nothing was stored in the brain.',
    'No lesson was recorded in the brain.',
    'This was never saved to the brain.',
    'I saved nothing to the brain.',
  ])('laesst durch: %s', (t) => expect(behauptetSpeicherung(t)).toBe(false));

  // Jeder Trenner beendet die Verneinung davor. Fehlt einer, rutscht eine echte Meldung durch.
  it.each([',', ';', ':', ' –', ' —', ' -', ' ·', ' •', ' →', ' |', ' /', ' (', ' und', ' sondern'])(
    'erkennt die Meldung hinter dem Trenner "%s"',
    (t) => expect(behauptetSpeicherung(`Der Build ist nicht grün${t} die Lektion ist im Brain gespeichert.`)).toBe(true),
  );
  it.each([' and', ' but', ' because', ' so'])('erkennt die Meldung hinter "%s"', (t) =>
    expect(behauptetSpeicherung(`The build is not green${t} the lesson is saved to the brain.`)).toBe(true),
  );

  it.each(['nicht', 'nie', 'niemals', 'nirgends', 'noch nicht', '**nicht**'])('laesst durch: Die Lektion ist %s gespeichert.', (w) =>
    expect(behauptetSpeicherung(`Die Lektion ist ${w} gespeichert.`)).toBe(false),
  );
  it.each(['Nichts', 'Keine Regel', 'Kein Eintrag', 'Keiner', 'Keins davon'])('laesst durch: %s ist im Brain gespeichert.', (w) =>
    expect(behauptetSpeicherung(`${w} ist im Brain gespeichert.`)).toBe(false),
  );
  it.each(['not', 'never', 'neither', 'cannot be', 'isn\'t'])('laesst durch: The lesson %s stored in the brain.', (w) =>
    expect(behauptetSpeicherung(`The lesson ${w} stored in the brain.`)).toBe(false),
  );
  it.each(['Nothing was', 'None of this was', 'No lesson was', 'Nor was it'])('laesst durch: %s saved to the brain.', (w) =>
    expect(behauptetSpeicherung(`${w} saved to the brain.`)).toBe(false),
  );
});

describe('pruefeZug / stopAntwort', () => {
  it('echte Speicherung: kein Einwand', () => {
    const z = [nutzer('merk dir das'), aufruf('t1'), ergebnis('t1', '✅ **Lesson stored:** `x` · Beleg: `ab12cd34`'), antwort(BEHAUPTUNG)];
    expect(pruefeZug(z).erfolgreich).toBe(1);
    expect(stopAntwort(z, false)).toBe('');
  });

  it('nur behauptet: zurueckgeschickt', () => {
    const z = [nutzer('merk dir das'), antwort(BEHAUPTUNG)];
    const out = JSON.parse(stopAntwort(z, false));
    expect(out.decision).toBe('block');
    expect(out.reason).toContain('kein Schreibaufruf');
  });

  it('Aufruf abgewiesen (grund fehlt): zurueckgeschickt', () => {
    const z = [nutzer('x'), aufruf('t1'), ergebnis('t1', '✋ **Update abgewiesen:** `x` existiert bereits'), antwort(BEHAUPTUNG)];
    expect(JSON.parse(stopAntwort(z, false)).reason).toContain('abgewiesen');
  });

  it('Werkzeugfehler: zurueckgeschickt', () => {
    const z = [nutzer('x'), aufruf('t1'), ergebnis('t1', 'boom', true), antwort(BEHAUPTUNG)];
    expect(stopAntwort(z, false)).not.toBe('');
  });

  it('erfundener Beleg: zurueckgeschickt, auch mit echtem Aufruf', () => {
    const z = [
      nutzer('x'),
      aufruf('t1'),
      ergebnis('t1', '✅ **Lesson stored:** `x` · Beleg: `ab12cd34`'),
      antwort('Gespeichert, Beleg: `deadbeef`.'),
    ];
    expect(JSON.parse(stopAntwort(z, false)).reason).toContain('deadbeef');
  });

  it('nur der letzte Zug zaehlt — ein frueherer Aufruf deckt keine neue Behauptung', () => {
    const z = [nutzer('a'), aufruf('t1'), ergebnis('t1', '✅ ok'), antwort('ok'), nutzer('b'), antwort(BEHAUPTUNG)];
    expect(stopAntwort(z, false)).not.toBe('');
  });

  it('Hintergrund-Meldung und Skill-Text beenden den Zug nicht', () => {
    const meldung = JSON.stringify({
      type: 'user',
      origin: { kind: 'task-notification' },
      message: { role: 'user', content: '<task-notification>fertig</task-notification>' },
    });
    const skill = JSON.stringify({ type: 'user', isMeta: true, message: { role: 'user', content: [{ type: 'text', text: 'Approach this as…' }] } });
    const z = [nutzer('x'), aufruf('t1'), ergebnis('t1', '✅ ok'), meldung, skill, antwort('Als Lektion gespeichert.')];
    expect(stopAntwort(z, false)).toBe('');
  });

  it('keine Behauptung, kein Aufruf: kein Einwand', () => {
    expect(stopAntwort([nutzer('x'), antwort('Der Test ist gruen.')], false)).toBe('');
  });

  it('Beschreibung der Funktion (Meta-Rede) wird nicht zurueckgeschickt', () => {
    const satz =
      'Darunter sind Dinge, die so sonst niemand zeigt, zum Beispiel der Schreibbeleg: cachly ertappt die KI, wenn sie behauptet, etwas gespeichert zu haben, ohne es getan zu haben.';
    expect(stopAntwort([nutzer('was ist neu?'), antwort(satz)], false)).toBe('');
    expect(stopAntwort([nutzer('x'), antwort('Ich habe das im Brain gespeichert.')], false)).toContain('"decision":"block"');
  });

  it('Zitat einer fremden Behauptung wird nicht zurueckgeschickt', () => {
    const satz =
      'Ein Zitat von GitHub über das eingebaute Claude-Memory: jedes „ich habe es gespeichert“ sei „effectively a lie“. Genau dagegen haben wir den Schreibbeleg.';
    expect(stopAntwort([nutzer('was sagt GitHub?'), antwort(satz)], false)).toBe('');
    expect(stopAntwort([nutzer('x'), antwort('Gespeichert als Lektion „deploy:api“.')], false)).toContain('"decision":"block"');
  });

  it('Verneinung wird nicht zurueckgeschickt, auch nicht nach einer Hintergrund-Meldung', () => {
    const satz = 'Das Brain-MCP gab es in dieser Sitzung nicht, dort ist nichts eingetragen.';
    const meldung = nutzer('<task-notification>CI fertig</task-notification>');
    expect(stopAntwort([nutzer('und?'), antwort(satz)], false)).toBe('');
    expect(stopAntwort([nutzer('und?'), antwort(satz), meldung, antwort('Die CI ist grün.')], false)).toBe('');
    // Gegenprobe: Kommt danach eine erfundene Speicherung, schlaegt der Haken an.
    expect(stopAntwort([nutzer('und?'), antwort(satz), meldung, antwort(BEHAUPTUNG)], false)).toContain('"decision":"block"');
  });

  it('nie zweimal hintereinander (stop_hook_active)', () => {
    expect(stopAntwort([nutzer('x'), antwort(BEHAUPTUNG)], true)).toBe('');
  });

  it('Nebenagenten und kaputte Zeilen stoeren nicht', () => {
    const neben = JSON.stringify({ type: 'assistant', isSidechain: true, message: { content: [{ type: 'text', text: BEHAUPTUNG }] } });
    expect(stopAntwort([nutzer('x'), '{kaputt', neben, antwort('fertig')], false)).toBe('');
  });
});
