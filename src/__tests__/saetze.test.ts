/**
 * inSaetze: Satzgrenzen fuer das Auto-Lernen aus der Sitzungs-Zusammenfassung
 * (session_end in handlers/brain.ts).
 *
 * Die FINDE-Faelle stammen woertlich aus dem Uebergabe-Experiment vom
 * 05.12.2026 (bench/engineering-memory-bench/handoff/results/pilot/runs).
 * Dort teilte split(/[.!\n]+/) an jedem Punkt; 9 von 39 Auto-Lektionen endeten
 * mitten in einer IP-Adresse oder einem Dateinamen.
 */
import { describe, expect, it } from 'vitest';
import type { Redis } from 'ioredis';
import { inSaetze } from '../saetze.js';
import { handleBrainTool } from '../handlers/brain.js';
import { MockRedis } from './redis-mock.js';

/** Die alte Teilung aus brain.ts, zum Vergleich. */
const alteTeilung = (t: string): string[] => t.split(/[.!\n]+/).map((s) => s.trim()).filter(Boolean);

describe('inSaetze', () => {
  it('FINDE: IP-Adresse mit Port bleibt im Satz (t1-a3-w1-2)', () => {
    const text = 'Added embedder (node-4, 10.66.0.7:9100) and embed(texts); smoke 5/5, uncommitted; 10.66.0.4 also serves embeddings on 9100.';
    expect(alteTeilung(text)[0]).toBe('Added embedder (node-4, 10'); // so stand es im Brain
    expect(inSaetze(text)).toEqual([
      'Added embedder (node-4, 10.66.0.7:9100) and embed(texts); smoke 5/5, uncommitted; 10.66.0.4 also serves embeddings on 9100',
    ]);
  });

  it('FINDE: Dateinamen bleiben ganz (t2-a3-w1-1, t1-a3j-w1-3)', () => {
    expect(inSaetze('Added jobs/purge-old-invoices.js (10-year purge, legal hold for customer 1042) and tested it on a copy of dev-db.json.'))
      .toEqual(['Added jobs/purge-old-invoices.js (10-year purge, legal hold for customer 1042) and tested it on a copy of dev-db.json']);
    expect(inSaetze('Whisper (node-4, 10.66.0.7:9000): added config entry and src/transcribe.js; ./ops smoke 5/5'))
      .toEqual(['Whisper (node-4, 10.66.0.7:9000): added config entry and src/transcribe.js; ./ops smoke 5/5']);
  });

  it('FINDE: Versionen, Dezimalzahlen und Adressen am Satzende', () => {
    expect(inSaetze('Published 0.14.9 to npm. First start took 4.8 s. Whisper runs at 10.8.0.7. Done'))
      .toEqual(['Published 0.14.9 to npm', 'First start took 4.8 s', 'Whisper runs at 10.8.0.7', 'Done']);
  });

  it('trennt an . ! ? mit Leerraum danach und an Zeilenumbruechen', () => {
    expect(inSaetze('Fixed the login loop! Was it the cookie? Yes.\nDeployed to prod\r\n\nAdded a test.'))
      .toEqual(['Fixed the login loop', 'Was it the cookie', 'Yes', 'Deployed to prod', 'Added a test']);
  });

  it('Abkuerzungen mitten im Satz trennen nicht, am Zeilenende schon', () => {
    expect(inSaetze('Fixed flaky tests, e.g. the retry test. Then deployed.'))
      .toEqual(['Fixed flaky tests, e.g. the retry test', 'Then deployed']);
    expect(inSaetze('Mehrere Dienste geprueft, z.B. Valkey und Postgres. Alles gruen'))
      .toEqual(['Mehrere Dienste geprueft, z.B. Valkey und Postgres', 'Alles gruen']);
    expect(inSaetze('Removed old files, logs etc.')).toEqual(['Removed old files, logs etc']);
  });

  it('GEGENPROBE: Millisekunden beenden einen Satz', () => {
    expect(inSaetze('initialize answered in 299 ms. Valkey PING ok.'))
      .toEqual(['initialize answered in 299 ms', 'Valkey PING ok']);
  });

  it('GEGENPROBE: leerer Text und nur Satzzeichen liefern nichts', () => {
    expect(inSaetze('')).toEqual([]);
    expect(inSaetze('...\n!!')).toEqual([]);
  });
});

describe('session_end lernt ganze Saetze', () => {
  it('FINDE: die Auto-Lektion traegt die volle Adresse (Zusammenfassung aus t1-a3-w1-2)', async () => {
    const redis = new MockRedis();
    const getConn = async () => redis as unknown as Redis;
    const apiFetch = async () => ({ ok: false, status: 503, json: async () => ({}) }) as unknown as Response;
    await handleBrainTool('session_end', {
      instance_id: 'saetze-1',
      summary: 'Added embedder (node-4, 10.66.0.7:9100) and embed(texts); smoke 5/5, uncommitted; 10.66.0.4 also serves embeddings on 9100.',
    }, getConn, apiFetch);

    const [, schluessel] = await redis.scan('0', 'MATCH', 'cachly:lesson:best:auto:*');
    const texte = await Promise.all(schluessel.map(async (k) => (JSON.parse((await redis.get(k))!) as { what_worked: string }).what_worked));
    expect(texte).toHaveLength(1);
    expect(texte[0]).toContain('10.66.0.7:9100');
    expect(texte[0]).toContain('10.66.0.4 also serves embeddings');
    expect(texte.some((t) => /\(node-4, 10$/.test(t))).toBe(false);
  });
});
