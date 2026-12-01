/**
 * Personendaten-Stufe je Instanz — der MCP-Server schreibt Lektionen direkt in
 * den Speicher und muss deshalb wissen, welche Stufe die Organisation gewaehlt
 * hat (Entscheidung vom 01.12.2026): aus, standard (IBAN, Karte, Steuer-ID) oder
 * streng (zusaetzlich E-Mail-Adressen).
 *
 * Die Stufe kommt von der API: GET /api/v1/instances/:id/personendaten-schutz
 * (`{"modus":...}`, schlank; /memory scannt alle Lektionen und dauert rund 1,3 s).
 * Wo /memory ohnehin gelesen wird (Abruf-Schalter in handlers/brain.ts), fuellt
 * es den Merker mit. Sie wird je Instanz 60 s im Prozess
 * gemerkt (wie der Abruf-Schalter in handlers/brain.ts).
 *
 * Faellt die Abfrage aus: die zuletzt bekannte Stufe. Ist keine bekannt:
 * "standard" (sicher geschlossen). Standard hat in der Messung 0 Fehltreffer auf
 * 1.869 Lektionen, kostet also niemanden etwas.
 *
 * Gegenstueck zur Go-Seite: api/internal/service/personendaten_schutz.go.
 */

import {
  STANDARD, STRENG, schwaerzePersonendatenFelder,
  type PersonendatenArt,
} from './personendaten-filter.js';

export type PersonendatenStufe = 'aus' | 'standard' | 'streng';

type ApiFetch = <T>(path: string, options?: RequestInit) => Promise<T>;

const FRIST_MS = 60_000;

/** Je Instanz: letzte bekannte Stufe und wann sie abgelaufen ist. */
const _stufen = new Map<string, { stufe: PersonendatenStufe; bis: number }>();

/** Nur fuer Tests. */
export function setzePersonendatenStufenZurueck(): void {
  _stufen.clear();
}

export function istStufe(x: unknown): x is PersonendatenStufe {
  return x === 'aus' || x === 'standard' || x === 'streng';
}

/** Merkt eine Stufe, die schon bekannt ist (z. B. aus dem Abruf-Schalter). */
export function merkePersonendatenStufe(instanceId: string, stufe: unknown): void {
  if (instanceId && istStufe(stufe)) _stufen.set(instanceId, { stufe, bis: Date.now() + FRIST_MS });
}

export function artenFuerStufe(stufe: PersonendatenStufe): readonly PersonendatenArt[] {
  if (stufe === 'standard') return STANDARD;
  if (stufe === 'streng') return STRENG;
  return [];
}

/** Die wirksame Stufe der Instanz (siehe Kopf der Datei fuer die Ausfall-Regeln). */
export async function holePersonendatenStufe(instanceId: string, apiFetch: ApiFetch): Promise<PersonendatenStufe> {
  const bekannt = _stufen.get(instanceId);
  if (bekannt && bekannt.bis > Date.now()) return bekannt.stufe;
  try {
    const antwort = await apiFetch<{ modus?: unknown } | null>(`/api/v1/instances/${instanceId}/personendaten-schutz`);
    const stufe = antwort?.modus;
    if (istStufe(stufe)) {
      merkePersonendatenStufe(instanceId, stufe);
      return stufe;
    }
    // Antwort ohne das Feld (aeltere API): wie ein Ausfall behandeln.
  } catch {
    // Abfrage ausgefallen: weiter unten.
  }
  return bekannt?.stufe ?? 'standard';
}

/** Die Felder einer Lektion, die geschwaerzt werden (gleiche Liste wie auf der Go-Seite). */
const LEKTIONSFELDER = ['topic', 'what_worked', 'what_failed', 'context', 'commands', 'file_paths', 'search_questions'];

/**
 * Schwaerzt die Textfelder einer Lektion nach der Stufe der Instanz. Gibt die
 * Felder und die gefundenen Arten zurueck (nie die Werte).
 */
export async function schwaerzePersonendatenLektion<T extends Record<string, unknown>>(
  felder: T,
  instanceId: string,
  apiFetch: ApiFetch,
): Promise<{ felder: T; arten: PersonendatenArt[] }> {
  const arten = artenFuerStufe(await holePersonendatenStufe(instanceId, apiFetch));
  if (arten.length === 0) return { felder, arten: [] };
  const teil: Record<string, unknown> = {};
  for (const k of LEKTIONSFELDER) if (k in felder) teil[k] = felder[k];
  const r = schwaerzePersonendatenFelder(teil, arten);
  return { felder: { ...felder, ...r.felder } as T, arten: r.arten };
}

/** Eine Zeile fuer die Antwort an die KI: nennt Arten, nie Werte. */
export function personendatenHinweis(arten: readonly PersonendatenArt[]): string {
  if (arten.length === 0) return '';
  return `🔒 **Personal data redacted** before saving (${arten.join(', ')}). The values are not in the Brain.`;
}

/** Die Arten der Stufe dieser Instanz (fuer fuerEigenenSpeicher in schreibtor.ts). */
export async function holePersonendatenArten(instanceId: string, apiFetch: ApiFetch): Promise<readonly PersonendatenArt[]> {
  return artenFuerStufe(await holePersonendatenStufe(instanceId, apiFetch));
}
