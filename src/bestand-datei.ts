/**
 * Die Datei, aus der der Prompt-Hook liest: der Bestand einer Instanz auf der
 * Platte (`tmpdir()/cachly-ambient-bestand-<sha1[0:12]>.json`).
 *
 * Eigenes Modul, weil der MCP-Server sie auch schreibt (trageInBestandEin) und
 * dafuer nicht den ganzen Hook-Code laden soll. einblendung.ts zieht Leser,
 * Sinnweg und Regeln nach; der Server misst seine Startzeit (startprobe).
 * Nur node:-Module hier.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import type { EinblendLektion } from './einblendung-kern.js';

export function kurzHash(instanceId: string): string {
  return createHash('sha1').update(instanceId).digest('hex').slice(0, 12);
}

/** Wo der Bestand einer Instanz auf der Platte liegt. Hook und Server teilen ihn. */
export function bestandPfad(instanceId: string): string {
  return join(tmpdir(), `cachly-ambient-bestand-${kurzHash(instanceId)}.json`);
}

export interface BestandDatei {
  /** Zeitpunkt des letzten Abrufs vom Server. Daran misst der Hook die Frist. */
  at: number;
  /** Zeitpunkt des ersten Bestands dieser Instanz. */
  seit: number;
  lessons: EinblendLektion[];
  vorab?: EinblendLektion[];
}

export function leseBestand(pfad: string): BestandDatei | null {
  try {
    const c = JSON.parse(readFileSync(pfad, 'utf8'));
    if (Array.isArray(c?.lessons)) {
      const at = Number(c.at) || 0;
      return { at, seit: Number(c.seit) || at, lessons: c.lessons, ...(Array.isArray(c.vorab) ? { vorab: c.vorab } : {}) };
    }
  } catch { /* kaputte Datei = kein Bestand */ }
  return null;
}

/**
 * Traegt gerade gespeicherte Lektionen in den Bestand auf der Platte ein:
 * gleiches Thema wird ersetzt, neues angehaengt. Rueckgabe: wie viele.
 *
 * Warum (05.12.2026, Probe mit Codex): Eine Lektion war um 08:35 gespeichert.
 * Der naechste Prompt bekam trotzdem die falsche Lektion eingeblendet. Der Hook
 * liest den Bestand von der Platte und frischt ihn erst nach der Frist auf
 * (60 s bei kleinen, 10 min bei grossen Brains), und auch dann nur im
 * Hintergrund. Mit dem frischen Bestand stand dieselbe Lektion auf Platz 1.
 *
 * `at` bleibt stehen. Der Eintrag macht den Bestand nicht frischer: Lektionen
 * anderer Teammitglieder fehlen weiter bis zum naechsten Abruf.
 *
 * Kein Bestand auf der Platte = nichts zu tun: dann holt der Hook beim
 * naechsten Prompt ohnehin vom Server. Bestes Bemuehen, wirft nie.
 */
export function trageInBestandEin(instanceId: string, lektionen: EinblendLektion[]): number {
  if (!instanceId) return 0;
  const neu = new Map<string, EinblendLektion>();
  for (const l of lektionen) {
    if (l && typeof l.topic === 'string' && l.topic) neu.set(l.topic, l);
  }
  if (neu.size === 0) return 0;
  const pfad = bestandPfad(instanceId);
  const alt = leseBestand(pfad);
  if (!alt) return 0;
  const anzahl = neu.size;
  const lessons = alt.lessons.map((l) => {
    const ersatz = typeof l?.topic === 'string' ? neu.get(l.topic) : undefined;
    if (ersatz) neu.delete(l.topic as string);
    return ersatz ?? l;
  });
  lessons.push(...neu.values());
  try {
    mkdirSync(dirname(pfad), { recursive: true });
    writeFileSync(pfad, JSON.stringify({ at: alt.at, seit: alt.seit, lessons, ...(alt.vorab ? { vorab: alt.vorab } : {}) }), { mode: 0o600 });
  } catch { return 0; }
  return anzahl;
}
