/**
 * Personendaten-Filter auf den Eigenspeicher-Wegen des MCP-Servers (schreibtor.ts):
 * brain_from_git (commitAlsLektion), cls_ingest, session_end-Commits und weitere.
 * Stufe aus: nichts. standard: IBAN, Karte, Steuer-ID. streng: auch E-Mail.
 */

import { describe, it, expect, afterAll } from 'vitest';
import { Redis } from 'ioredis';
import { commitAlsLektion, type GitCommit } from '../git-lektionen.js';
import { fuerEigenenSpeicher, hinweise, schwaerzePersonendatenTief } from '../schreibtor.js';
import { STANDARD, STRENG } from '../personendaten-filter.js';
import { handleFedbrainTool } from '../handlers/fedbrain.js';
import { setzePersonendatenStufenZurueck } from '../personendaten-stufe.js';

const IBAN = 'DE02120300000000202051';
const IBAN_FALSCH = 'DE02120300000000202052';
const MAIL = 'max.muster@firma.de';
const TEXT = `fix: Rueckbuchung auf ${IBAN} Signed-off-by: Max Muster <${MAIL}>`;

const commit = (subject: string): GitCommit => ({ sha: 'abcdef1234567890', subject, date: '2026-12-01', author: 'Max Muster', files: ['a.go'] });

describe('commitAlsLektion (brain_from_git)', () => {
  it('streng: IBAN und E-Mail weg, in Lektion und Kopfdaten', () => {
    const r = commitAlsLektion(commit(TEXT), STRENG);
    expect(r.lektion!.what_worked).not.toContain(IBAN);
    expect(r.lektion!.what_worked).not.toContain(MAIL);
    expect(r.commit.subject).not.toContain(MAIL);
    expect(r.personendaten).toBe(true);
  });

  it('standard: nur die IBAN, die E-Mail bleibt', () => {
    const r = commitAlsLektion(commit(TEXT), STANDARD);
    expect(r.lektion!.what_worked).not.toContain(IBAN);
    expect(r.lektion!.what_worked).toContain(MAIL);
    expect(r.personendaten).toBe(true);
  });

  it('aus (keine Arten): nichts wird veraendert', () => {
    const r = commitAlsLektion(commit(TEXT));
    expect(r.lektion!.what_worked).toContain(IBAN);
    expect(r.lektion!.what_worked).toContain(MAIL);
    expect(r.personendaten).toBe(false);
  });

  it('Gegenprobe: IBAN mit falscher Pruefziffer bleibt in jeder Stufe', () => {
    for (const arten of [STANDARD, STRENG]) {
      const r = commitAlsLektion(commit(`fix: Konto ${IBAN_FALSCH} Tippfehler`), arten);
      expect(r.lektion!.what_worked).toContain(IBAN_FALSCH);
      expect(r.personendaten).toBe(false);
    }
  });

  it('Verfasser und Etiketten bleiben unberuehrt', () => {
    const r = commitAlsLektion({ ...commit(TEXT), author: MAIL }, STRENG);
    expect(r.lektion!.author).toBe(MAIL);
    expect(r.lektion!.tags).toContain('brain_from_git');
  });
});

describe('fuerEigenenSpeicher', () => {
  it('schwaerzt verschachtelt, nennt die Arten und meldet sie im Hinweis, nie den Wert', () => {
    const tor = fuerEigenenSpeicher({ a: { b: [`x ${IBAN}`, `y ${MAIL}`] }, source: MAIL, tags: [MAIL] }, STRENG);
    expect(JSON.stringify(tor.felder.a)).not.toContain(IBAN);
    expect(JSON.stringify(tor.felder.a)).not.toContain(MAIL);
    expect(tor.felder.source).toBe(MAIL); // Kennung, kein Text
    expect(tor.felder.tags).toEqual([MAIL]); // Etiketten wie auf der Go-Seite nicht
    expect(tor.personendaten).toEqual(['email', 'iban']);
    const z = hinweise(tor).join('\n');
    expect(z).toContain('Personal data redacted');
    expect(z).not.toContain(IBAN);
  });

  it('ohne Arten kommt derselbe Wert zurueck', () => {
    const felder = { a: IBAN };
    expect(schwaerzePersonendatenTief(felder, []).wert).toBe(felder);
    expect(fuerEigenenSpeicher(felder).personendaten).toEqual([]);
  });
});

const ADRESSE = process.env.CACHLY_TEST_VALKEY_URL ?? '';

/** Eigene Datenbank-Nummer: die Nummer in der URL wuerde die Option `db` ueberstimmen und in DB 0 schreiben. */
const verbinde = (db: number): Redis => {
  const u = new URL(ADRESSE);
  return new Redis({ host: u.hostname, port: Number(u.port || 6379), db, ...(u.password ? { password: decodeURIComponent(u.password) } : {}) });
};

describe.runIf(ADRESSE)('cls_ingest gegen echten Valkey', () => {
  const DB = 13; // eigene, freie Nummer (8 bis 12 belegt)
  const IID = 'pd-eigen-probe';
  let redis: Redis;
  const keys: string[] = [];

  const ingest = async (stufe: string, message: string) => {
    setzePersonendatenStufenZurueck();
    if (!redis) { redis = verbinde(DB); await redis.flushdb(); }
    const api = (async (pfad: string) => {
      if (pfad.endsWith('/personendaten-schutz')) return { modus: stufe };
      throw new Error('503');
    }) as never;
    const antwort = String(await handleFedbrainTool('cls_ingest',
      { instance_id: IID, source: 'git_commit', payload: { message, sha: 'abc12345', files: ['a.go'] } }, async () => redis, api));
    const slug = [...(await redis.keys('cachly:lesson:best:*'))].filter((k) => !keys.includes(k));
    keys.push(...slug);
    const gespeichert = slug.length ? (await redis.get(slug[0]!)) ?? '' : '';
    return { antwort, gespeichert };
  };

  afterAll(async () => {
    if (!redis) return;
    await redis.flushdb(); // nur die eigene Datenbank
    await redis.quit();
  });

  it.each([
    ['streng', false, false],
    ['standard', false, true],
    ['aus', true, true],
  ])('%s: IBAN erhalten=%s, E-Mail erhalten=%s', async (stufe, ibanBleibt, mailBleibt) => {
    // Eindeutiger Anfang je Lauf, damit das Thema (aus der Nachricht) nicht kollidiert.
    const msg = `fix: pd${stufe} Rueckbuchung ${IBAN} Signed-off-by: Max Muster <${MAIL}>`;
    const r = await ingest(stufe, msg);
    expect(r.gespeichert).not.toBe('');
    expect(r.gespeichert.includes(IBAN)).toBe(ibanBleibt);
    expect(r.gespeichert.includes(MAIL)).toBe(mailBleibt);
    expect(r.antwort.includes(IBAN)).toBe(ibanBleibt);
    if (!ibanBleibt) expect(r.antwort).toContain('Personal data redacted');
  });
});
