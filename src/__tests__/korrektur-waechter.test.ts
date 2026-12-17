/**
 * Korrektur-Waechter (17.12.2026): der Hook erkennt eine Korrektur oder Dauerregel
 * des Menschen ohne Modell, ohne Netz, in unter 1 ms.
 *
 * Zwei Listen halten die Grenze fest:
 *   - KORREKTUREN: echte Saetze, wie ein Mensch sie dem Assistenten sagt (DE und EN). Jeder muss feuern.
 *   - NORMALE_FRAGEN: Entwicklerfragen und Arbeitsauftraege mit denselben Reizwoertern
 *     ("immer", "nie wieder", "again", "stop using"). Keiner darf feuern.
 * Wer ein Muster lockert, sieht hier sofort, welche normale Frage plötzlich Alarm schlaegt.
 */

import { describe, it, expect } from 'vitest';
import {
  erkenneKorrektur,
  erkenneKorrekturen,
  korrekturHinweis,
  KORREKTUR_HINWEIS_KOPF,
  MAX_ANALYSE_ZEICHEN,
  MAX_SATZ_ZEICHEN,
} from '../korrektur-waechter.js';

const KORREKTUREN_DE = [
  'Mach das nie wieder!',
  'Nie wieder force-push auf main.',
  'Das darf nie wieder passieren.',
  'Tu das bitte nie wieder.',
  'Vergiss das nie wieder.',
  'Nutze immer pnpm statt npm.',
  'nutze immer Y statt Z',
  'Benutze bitte immer die Staging-DB.',
  'Nimm immer den Worktree, nie die Hauptkopie.',
  'Antworte immer auf Deutsch.',
  'Schon wieder hast du die Tests nicht gestartet.',
  'Du hast schon wieder die Datei überschrieben!',
  'Warum machst du das schon wieder falsch?',
  'Jetzt hast du mal wieder die Regel ignoriert.',
  'Du hast die Regel ignoriert.',
  'Bitte ab jetzt immer zuerst smart_recall aufrufen.',
  'Ab sofort immer auf Deutsch antworten.',
  'Ab jetzt nie mehr ohne Tests committen.',
  'Von nun an keine langen Gedankenstriche.',
  'In Zukunft immer vorher fragen.',
  'Künftig bitte erst lesen, dann schreiben.',
  'Merke dir: keine langen Gedankenstriche.',
  'Merk dir das bitte.',
  'Merk es dir für immer.',
  'Ich habe dir schon dreimal gesagt, dass du keine Mocks nutzen sollst.',
  'Wie oft muss ich dir das noch sagen?',
  'Das habe ich dir doch schon gesagt!',
  'Ich sagte doch, keine Gedankenstriche.',
  'Du sollst niemals Secrets ins Repo schreiben.',
  'Du darfst nie ohne Rückfrage löschen.',
  'Niemals Mocks für die Datenbank benutzen.',
  'Nie force-pushen.',
  'Immer zuerst die Tests laufen lassen.',
  'Stets erst lesen, dann ändern.',
  'Hör auf zu raten und frag nach.',
  'Lass das bitte sein.',
  'Regel: Antworten immer auf Deutsch.',
  'Neue Regel: Commit-Nachrichten ohne KI-Zuschreibung.',
  'Das ist eine feste Regel: keine Mocks.',
  'Kannst du bitte künftig immer die Version prüfen?',
  'Bitte nie wieder alles mit git add -A stagen.',
  'Bitte nicht mehr so viele Kommentare schreiben.',
  'Schreib dir das hinter die Ohren: erst prüfen, dann behaupten.',
  'Speichere das als Regel im Brain.',
  'Mach daraus eine Regel.',
];

const KORREKTUREN_EN = [
  'Never do that again.',
  'Never ever push to main.',
  'Never use force push.',
  'Stop using var, always use const.',
  'Stop doing that.',
  'Always use pnpm instead of npm.',
  'Always check the lockfile before committing.',
  'You did it again.',
  'You forgot to run the tests again!',
  "You've broken the build again.",
  "You're doing it again.",
  'You keep using mocks.',
  'You always forget the migration.',
  'Why do you keep adding comments?',
  'I told you not to touch the config.',
  "I've told you this three times already.",
  'How many times do I have to tell you?',
  'What did I just tell you?',
  "That's the third time you ignored the style guide.",
  'From now on, always ask before deleting files.',
  'Going forward, never commit to main.',
  'From now on use the staging database.',
  'Remember this rule: no em dashes.',
  'Please remember this for next time: use the staging DB.',
  'Make this a permanent rule.',
  'Remember: never run migrations on prod.',
  'Please never use force push.',
  "Don't ever do that again.",
  "Don't use sudo again.",
  'Do not touch the lockfile anymore.',
  'New rule: tests first.',
  'Rule: always answer in German.',
  'You should never delete files without asking.',
  'You must always run the linter.',
  "Make sure to always run the tests.",
  'And never guess, ask me.',
  'Please always answer in German.',
];

const NORMALE_FRAGEN = [
  // Deutsch: Fragen zu Systemen
  'Wie funktioniert der UserPromptSubmit-Hook in Claude Code?',
  'Warum startet der Server nie wieder, wenn ich den Port ändere?',
  'Erkläre mir, warum der Test schon wieder fehlschlägt.',
  'Kannst du erklären, warum der Test schon wieder rot ist?',
  'Wie benutze ich immer die neueste Version von React?',
  'Immer wenn ich auf Speichern klicke, stürzt die App ab.',
  'Ab Version 5 wird das Feature nicht mehr unterstützt.',
  'Wird das in Zukunft nicht mehr unterstützt?',
  'Ab jetzt gibt es keine Breaking Changes mehr im Changelog.',
  'Soll ich bei jedem Request immer einen neuen Client erzeugen?',
  'Wann sollte man nie wieder eine Migration zurückrollen?',
  'Warum hat die Datenbank schon wieder die Verbindung abgebrochen?',
  'Immer noch derselbe Fehler nach dem Update.',
  'Nie zuvor habe ich so einen Fehler gesehen.',
  'Ich habe nie mehr als 10 Zeilen geändert.',
  'Zeig mir, wie ich nie mehr als drei Retries mache.',
  'Du hast recht, das war mein Fehler.',
  'Merke ich mir den Wert im State oder in einer Ref?',
  'Bitte erkläre, wie ich immer die aktuelle Version bekomme.',
  'Das Deployment hat nicht funktioniert, bitte nochmal versuchen.',
  'Der Server ist wieder abgestürzt.',
  'Welche Variante nutzt man in der Praxis immer?',
  // Deutsch: Arbeitsauftraege
  'Lies die Datei sdk/mcp/src/ambient-cli.ts und fasse sie zusammen.',
  'Fasse die Änderungen zusammen und schreibe die Commit-Nachricht.',
  'Schreibe einen Test für die Funktion frageAusPrompt.',
  'Mach einen Pull Request mit den Änderungen.',
  'Prüfe bitte, ob der Build grün ist.',
  'Starte den Dev-Server neu.',
  'Mach den Button immer sichtbar.',
  'Schreibe eine Funktion, die immer true zurückgibt.',
  'Schreibe Tests, die nie wieder flackern.',
  'Baue eine Tabelle, die immer sortiert ist.',
  'Gib immer den Statuscode zurück.',
  'Zeige mir die Logs der letzten Stunde.',
  'Was bedeutet "nie wieder" in der Fehlermeldung?',
  'Wo steht die Konfiguration, die ab jetzt gilt?',
  // Englisch: Fragen und Auftraege
  'How do I always use the latest version of a package?',
  'Should I always use async/await?',
  'Why does the build fail again after the upgrade?',
  'Never mind, it works now.',
  'Never had this problem before.',
  "What does 'stop using' mean in the deprecation warning?",
  'How can I stop using npm and switch to pnpm?',
  'Stop the server and restart it.',
  'Remember this value in localStorage and reuse it.',
  'Remember to commit your changes.',
  'From now on the API returns JSON instead of XML.',
  'Going forward, we plan to migrate to Postgres.',
  'In the future, this endpoint will be deprecated.',
  'You can always use the CLI instead.',
  'Do you always need to pass the flag?',
  'Is it true you should never mutate state directly?',
  'Why does it fail again on Windows?',
  'Write a function that always returns true.',
  'Can you explain how to use always() in GitHub Actions?',
  'It never works on the first try.',
  'The test fails again on CI.',
  'I told you the build fails on node 18.',
  'Use fetch instead of axios here.',
  'Please add a unit test for the parser.',
  "Don't forget to update the changelog.",
  'Is there a rule in ESLint that forbids unused variables?',
  'Add a new rule to the nginx config for /api.',
  'Which time zone does the server use?',
];

describe('Korrektur-Waechter: echte Korrekturen feuern', () => {
  for (const satz of [...KORREKTUREN_DE, ...KORREKTUREN_EN]) {
    it(`feuert: ${satz}`, () => {
      expect(erkenneKorrektur(satz), satz).not.toBeNull();
    });
  }
});

describe('Korrektur-Waechter: normale Fragen feuern nicht', () => {
  for (const satz of NORMALE_FRAGEN) {
    it(`schweigt: ${satz}`, () => {
      const t = erkenneKorrektur(satz);
      expect(t === null ? null : `${t.muster}: ${t.satz}`, satz).toBeNull();
    });
  }
  it('zaehlt: mindestens 40 Korrekturen und 60 normale Fragen', () => {
    expect(KORREKTUREN_DE.length + KORREKTUREN_EN.length).toBeGreaterThanOrEqual(75);
    expect(NORMALE_FRAGEN.length).toBeGreaterThanOrEqual(60);
  });
});

describe('Korrektur-Waechter: Rahmen um den Satz', () => {
  it('liest nur den Satz mit der Korrektur, nicht den Rest der Nachricht', () => {
    const t = erkenneKorrektur('Der Build ist rot. Mach das nie wieder. Danke fuer die Hilfe.');
    expect(t?.satz).toBe('Mach das nie wieder.');
  });

  it('findet die Korrektur auch mitten in einer laengeren Nachricht', () => {
    const t = erkenneKorrektur('Ich schaue mir das gleich an.\nDu hast schon wieder die Datei überschrieben!\nBitte pruefen.');
    expect(t?.muster).toBe('de-schon-wieder-du');
  });

  it('Code-Bloecke, Inline-Code, Links und Zitatzeilen zaehlen nicht', () => {
    expect(erkenneKorrektur('Schau dir das an:\n```\n// Never do that again.\nalways use const\n```')).toBeNull();
    expect(erkenneKorrektur('Die Zeile `Mach das nie wieder` steht im Log.')).toBeNull();
    expect(erkenneKorrektur('Siehe https://example.com/never-again/always-use-this fuer Details.')).toBeNull();
    expect(erkenneKorrektur('> Stop doing that.\n> Never use force push.\nWas meinst du dazu?')).toBeNull();
  });

  it('eine Hintergrundmeldung des Editors ist keine Korrektur', () => {
    const meldung = '<task-notification><summary>Mach das nie wieder</summary></task-notification>';
    expect(erkenneKorrektur(meldung)).toBeNull();
    expect(korrekturHinweis(meldung)).toBe('');
  });

  it('lange Eingaben: nur Anfang und Ende werden gelesen, die Mitte nicht', () => {
    const fuell = 'Das ist ein langer Absatz ueber die Architektur der Anwendung. '.repeat(60);
    expect(fuell.length).toBeGreaterThan(MAX_ANALYSE_ZEICHEN);
    const inDerMitte = `${fuell.slice(0, 1000)}\nNutze immer pnpm statt npm.\n${fuell.slice(0, 1000)}`;
    expect(erkenneKorrektur(inDerMitte)).toBeNull();
    expect(erkenneKorrektur(`${fuell}\nMach das nie wieder.`)?.satz).toBe('Mach das nie wieder.');
    expect(erkenneKorrektur(`Mach das nie wieder.\n${fuell}`)?.satz).toBe('Mach das nie wieder.');
  });

  it('ein Satz ueber der Laengengrenze ist eingefuegter Text, keine Korrektur', () => {
    const lang = `Nutze immer ${'sehr '.repeat(80)}pnpm.`;
    expect(lang.length).toBeGreaterThan(MAX_SATZ_ZEICHEN);
    expect(erkenneKorrektur(lang)).toBeNull();
  });

  it('erkenneKorrekturen liefert mehrere Saetze in Textreihenfolge, hoechstens max', () => {
    const text = 'Nutze immer pnpm. Das ist normal. Mach das nie wieder. Merk dir das.';
    expect(erkenneKorrekturen(text).map((t) => t.satz)).toEqual(['Nutze immer pnpm.', 'Mach das nie wieder.', 'Merk dir das.']);
    expect(erkenneKorrekturen(text, 2)).toHaveLength(2);
  });

  it('wirft nie, auch bei Muell', () => {
    for (const x of [undefined, null, 42, {}, '', '   ', '\u0000\u0001', '?!?!', '🙂'.repeat(500)]) {
      expect(() => erkenneKorrektur(x as unknown as string)).not.toThrow();
      expect(erkenneKorrektur(x as unknown as string)).toBeNull();
    }
  });
});

describe('Korrektur-Waechter: der Pflicht-Hinweis', () => {
  it('hat zwei Zeilen und beginnt mit dem festen Wortlaut', () => {
    const h = korrekturHinweis('Mach das nie wieder!');
    const zeilen = h.split('\n');
    expect(zeilen).toHaveLength(2);
    expect(zeilen[0]).toBe(KORREKTUR_HINWEIS_KOPF);
    expect(zeilen[0]).toBe(
      '⚠️ USER CORRECTION / RULE DETECTED: Call learn_from_attempts(severity="critical", tags=["rule"], ...) in THIS turn before finishing so future sessions never repeat this mistake.',
    );
    expect(zeilen[1]).toContain('topic="rule:<keyword>"');
    expect(zeilen[1]).toContain('Mach das nie wieder!');
  });

  it('bei einer normalen Frage ist er leer', () => {
    expect(korrekturHinweis('Wie funktioniert der Hook?')).toBe('');
    expect(korrekturHinweis('')).toBe('');
  });

  it('der angezeigte Satz hat keine spitzen Klammern, Backticks oder Zeilenumbrueche und ist gekuerzt', () => {
    const h = korrekturHinweis('Nutze immer <script>alert(1)</script> statt Z. ' + 'x'.repeat(10));
    const zitat = h.split('\n')[1]!.split("message: ")[1]!;
    expect(zitat).toContain('Nutze immer');
    expect(zitat).not.toMatch(/[<>`]/);
    const lang = korrekturHinweis(`Nutze immer ${'a '.repeat(140)}statt b.`);
    expect(lang.split('\n')[1]!.length).toBeLessThan(400);
  });
});

describe('Korrektur-Waechter: Tempo', () => {
  it('2000 Zeichen im Mittel unter 1 ms (ohne Treffer und mit Treffer)', () => {
    const satz = 'Bitte schau dir die Funktion an und sag mir, was sie macht. ';
    const ohne = satz.repeat(34).slice(0, 2000);
    const mit = `${satz.repeat(8)}Mach das nie wieder.`;
    for (const text of [ohne, mit]) {
      for (let i = 0; i < 50; i++) erkenneKorrektur(text); // Aufwaermen
      const n = 500;
      const t0 = process.hrtime.bigint();
      for (let i = 0; i < n; i++) erkenneKorrektur(text);
      const ms = Number(process.hrtime.bigint() - t0) / 1e6 / n;
      expect(ms).toBeLessThan(1);
    }
  });

  it('boesartige Eingabe (tausend Fuellwoerter) haelt die Frist', () => {
    const boese = `${'bitte und also aber '.repeat(15)}nutze`;
    const t0 = process.hrtime.bigint();
    for (let i = 0; i < 100; i++) erkenneKorrektur(boese);
    const ms = Number(process.hrtime.bigint() - t0) / 1e6 / 100;
    expect(ms).toBeLessThan(2);
  });
});
