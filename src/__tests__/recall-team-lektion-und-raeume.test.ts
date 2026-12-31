/**
 * smart_recall, 02.12.2026: zwei Befunde.
 *
 * 1. Privatsphaere: der Abschnitt "From your rooms" zeigte private Lektionen
 *    ueber Belege und Bewerbungen unter einer Frage zu MCP-Einstellungen.
 *    Er muss dieselbe Beleg-Schwelle bestehen wie die Hauptliste.
 * 2. Eine ueber team_learn gespeicherte Lektion (Google Antigravity, MCP) lag
 *    bei smart_recall nicht unter den ersten Treffern.
 */
import { describe, it, expect, vi } from 'vitest';

/** Ein Vektor je Begriffsfeld: gleiche Richtung heisst gleiche Bedeutung. */
vi.mock('../embeddings.js', async (original) => {
  const echt = await original<typeof import('../embeddings.js')>();
  const richtung = (t: string): number => {
    const s = t.toLowerCase();
    if (s.includes('antigravity') || s.includes('agy')) return 0;
    if (s.includes('beleg') || s.includes('bewerbung')) return 1;
    return 2 + (s.length % 20);
  };
  return {
    ...echt,
    hasEmbedProvider: () => true,
    EMBED_PROVIDER: 'cachly',
    computeEmbedding: vi.fn(async (t: string) => {
      const v = new Array(32).fill(0); v[richtung(t)] = 1; return v;
    }),
  };
});

import { handleBrainTool } from '../handlers/brain.js';
import { handleTeamTool } from '../handlers/team.js';
import { VEKTOR_PRAEFIX, VEKTOR_NACHTRAG } from '../bedeutung.js';
import { AENDERUNGS_SCHLUESSEL } from '../search.js';
import { raumTreffer, type RaumLektion } from '../raeume.js';
import type { Redis } from 'ioredis';
import { MockRedis } from './redis-mock.js';

const noopApiFetch = async () => ({ ok: false, status: 503, json: async () => ({}) }) as unknown as Response;
const warte = () => new Promise((r) => setTimeout(r, 80));
const FRAGE = 'Wo liest Google Antigravity seine MCP-Konfiguration?';

function raumLektion(thema: string, text: string, art: 'p' | 'g' = 'p'): RaumLektion {
  return { thema, art, lektion: { what_worked: text, tags: [] } } as unknown as RaumLektion;
}

describe('Raum-Treffer bestehen dieselbe Beleg-Schwelle wie die Hauptliste', () => {
  const belege = raumLektion('privat:belege-ablage', 'Die Belege werden einmal im Monat sortiert und an den Steuerberater gegeben.');
  const bewerbung = raumLektion('privat:bewerbung-ablauf', 'Bewerbungen gehen immer mit Lebenslauf und Anschreiben raus, seine Fristen stehen im Kalender.');

  it('unpassende private Lektionen werden NICHT gezeigt (auch nicht ueber Fuellwoerter wie "seine")', () => {
    expect(raumTreffer([belege, bewerbung], FRAGE, 3)).toEqual([]);
  });

  it('eine private Lektion, die zur Frage passt, wird gezeigt', () => {
    const passt = raumLektion('privat:antigravity-pfad', 'Google Antigravity liest MCP-Server aus einer eigenen Datei im Heimordner.');
    const aus = raumTreffer([belege, bewerbung, passt], FRAGE, 3);
    expect(aus.map((t) => t.thema)).toEqual(['privat:antigravity-pfad']);
  });
});

/*
 * Befund 03.12.2026, MCP 0.11.42: Unter einer Frage zu npm-Ablaeufen standen drei
 * Lebenslauf-Lektionen. Gemeinsam war nur ein Allerweltswort ("Fassung"), und
 * ein Wort reichte. Jetzt muss ein Drittel der Kernwoerter der Frage passen.
 */
describe('Raum-Treffer brauchen einen Anteil der Frage, nicht nur ein Wort (RAUM_ABDECKUNG)', () => {
  const lebenslauf = raumLektion(
    'bewerbung:cv-zuschnitt-java',
    'Die gueltige Fassung heisst CV_Java_11_2026.pdf in Downloads, 10 Seiten. Eigene Produkte stehen am Ende.',
  );
  const NPM_FRAGE = 'sdk-publish.yml npm sdk eigener Workflow, init und n8n Fassung anheben, Trusted Publisher';

  it('ein gemeinsames Allerweltswort zeigt die private Lektion NICHT', () => {
    expect(raumTreffer([lebenslauf], NPM_FRAGE, 3)).toEqual([]);
  });

  it('GEGENPROBE: dieselbe Lektion erscheint, wenn die Frage zu ihr passt', () => {
    expect(raumTreffer([lebenslauf], 'Welche Fassung meines Java-Lebenslaufs liegt in Downloads?', 3).map((t) => t.thema))
      .toEqual(['bewerbung:cv-zuschnitt-java']);
  });

  it('die Woerter des Themas zaehlen, auch wenn sie im Text nicht stehen', () => {
    const fotos = raumLektion('privat:belegfotos-als-pdf-verkleinern', 'Auf 1754 Pixel lange Seite, JPEG 75: von 335 auf 25 MB.');
    expect(raumTreffer([fotos, lebenslauf], 'Belegfotos als PDF verkleinern', 3).map((t) => t.thema))
      .toEqual(['privat:belegfotos-als-pdf-verkleinern']);
  });
});

describe('smart_recall: Abschnitt "From your rooms"', () => {
  it('ohne Treffer steht weder Kopfzeile noch Fuelltext da', async () => {
    const redis = new MockRedis();
    const getConn = async () => redis as unknown as Redis;
    await handleBrainTool('learn_from_attempts', {
      instance_id: 'r1', topic: 'mcp:cursor-pfad', outcome: 'success',
      what_worked: 'Cursor liest MCP-Server aus .cursor/mcp.json im Projektordner.',
    }, getConn, noopApiFetch);
    await warte();
    const aus = String(await handleBrainTool('smart_recall', { instance_id: 'r1', query: FRAGE }, getConn, noopApiFetch));
    expect(aus).not.toContain('From your rooms');
  });
});

describe('smart_recall findet eine ueber team_learn gespeicherte Lektion', () => {
  it('Google Antigravity + MCP: die neue Lektion steht unter den ersten Treffern', async () => {
    const redis = new MockRedis();
    const getConn = async () => redis as unknown as Redis;
    const lerne = (topic: string, what: string, extra: Record<string, unknown> = {}) =>
      handleBrainTool('learn_from_attempts', { instance_id: 'r2', topic, outcome: 'success', what_worked: what, ...extra }, getConn, noopApiFetch);

    await lerne('antigravity:agy-cli-mit-cachly', 'Google Antigravity (agy) mit cachly: die config liegt im Heimordner, google login noetig.', { severity: 'major' });
    for (let i = 1; i <= 30; i++) {
      await lerne(`ablage:notiz-${i}`, `Notiz ${i}: Konfiguration der Ablage ${i} und des Servers wurde angepasst, config geprueft.`, { severity: 'major' });
    }
    // Nur nah nach Bedeutung (gleiche Vektor-Richtung), ohne gemeinsames Wort mit der Frage.
    for (let i = 1; i <= 12; i++) {
      await lerne(`agy:nachbar-${i}`, `Nachbar ${i}: agy Sitzung ${i} startet nach dem Rechnungslauf.`, { severity: 'major' });
    }
    await handleTeamTool('team_learn', {
      instance_id: 'r2', author: 'antigravity', topic: 'mcp:antigravity-cli-config', outcome: 'success', severity: 'minor',
      what_worked: 'Google Antigravity (CLI agy and IDE) reads global MCP servers from ~/.gemini/config/mcp_config.json (or plugins/<name>/mcp_config.json), NOT .mcp.json in the project.',
    }, getConn, noopApiFetch);
    await warte();
    // Gleich nach team_learn steht der Vermerk "Vektor fehlt noch" (wie bei learn_from_attempts).
    expect(await redis.sismember(VEKTOR_NACHTRAG, 'mcp:antigravity-cli-config')).toBe(1);

    const aus = String(await handleBrainTool('smart_recall', { instance_id: 'r2', query: FRAGE }, getConn, noopApiFetch));
    // Ursache des Befunds: team_learn schrieb weder Vektor noch Vermerk. Jetzt steht der Vermerk,
    // und smart_recall holt den Vektor nach (heileVektorNachtrag).
    await warte();
    await warte();
    expect(await redis.get(`${VEKTOR_PRAEFIX}mcp:antigravity-cli-config`)).not.toBeNull();
    expect(await redis.sismember(VEKTOR_NACHTRAG, 'mcp:antigravity-cli-config')).toBe(0);
    // Gemessen wird die Trefferliste: darueber nennen erste Zeile und Quittung den besten noch einmal.
    const liste = aus.slice(aus.indexOf('### 🔍 Results'));
    const pos = liste.indexOf('mcp:antigravity-cli-config');
    expect(pos).toBeGreaterThan(-1);
    const alt = liste.indexOf('antigravity:agy-cli-mit-cachly');
    if (alt > -1) expect(pos).toBeLessThan(alt + 400);
  });
});

describe('smart_recall sieht eine Lektion, die ein ANDERER Prozess gerade geschrieben hat', () => {
  it('Antigravity Dogfooding Befunde: frisch gespeichert, sofort im naechsten smart_recall', async () => {
    const redis = new MockRedis();
    const getConn = async () => redis as unknown as Redis;
    for (let i = 1; i <= 20; i++) {
      await handleBrainTool('learn_from_attempts', {
        instance_id: 'r3', topic: `ablage:notiz-${i}`, outcome: 'success',
        what_worked: `Notiz ${i}: Ablage ${i} wurde sortiert und geprueft.`,
      }, getConn, noopApiFetch);
    }
    await warte();
    const frage = 'Antigravity Dogfooding Befunde';
    // Erste Suche baut den Wortbestand dieses Prozesses.
    await handleBrainTool('smart_recall', { instance_id: 'r3', query: frage }, getConn, noopApiFetch);

    // Ein fremder Prozess (Antigravity) schreibt: Lektion plus Zaehler, OHNE den Bestand dieses Prozesses zu kennen.
    const thema = 'cross-agent:antigravity-live-und-4-dogfooding-befunde-2026-12-02';
    await redis.set(`cachly:lesson:best:${thema}`, JSON.stringify({
      topic: thema, outcome: 'success', author: 'antigravity', severity: 'minor', tags: ['team'],
      what_worked: 'Vier Dogfooding-Befunde aus dem Live-Lauf von Google Antigravity gegen cachly.',
      what_failed: '', file_paths: [], commands: [], timestamp: new Date().toISOString(), ts: new Date().toISOString(), recall_count: 0, version: 2,
    }));
    await redis.incr(AENDERUNGS_SCHLUESSEL);

    const aus = String(await handleBrainTool('smart_recall', { instance_id: 'r3', query: frage }, getConn, noopApiFetch));
    expect(aus).toContain(thema);
  });
});
