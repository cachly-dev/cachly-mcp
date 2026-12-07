/**
 * Prompts und Skills aus dem Dashboard als MCP-Prompts (Stufe 1, 07.12.2026).
 *
 * Die API liefert unter `GET /api/v1/instances/:id/prompts` die geltenden
 * Eintraege dieses Kontos (eigene und die der Organisation des Brains). Dieser
 * Server zeigt sie ueber `prompts/list` und `prompts/get`. Welche Eintraege
 * gelten, entscheidet allein die API. Es gibt kein neues Werkzeug.
 *
 * Reine Funktionen: Abruf und Netz werden hineingereicht, nichts hier liest
 * Umgebung oder Dateien. Der Abruf wirft nie.
 */

/** Laenger wartet keine Antwort auf die Liste. */
export const PROMPT_ABRUF_MS = 4000;

export interface PromptEintrag {
  name: string;
  titel: string;
  beschreibung: string;
  art: string;
  ebene: string;
  version: number;
  inhalt: string;
}

/** Wie ein Abruf aussieht: Pfad und Abbruch-Signal; liefert den ausgelesenen JSON-Rumpf. */
export type PromptAbruf = (pfad: string, signal: AbortSignal) => Promise<unknown>;

/** Nimmt nur Eintraege mit allen Pflichtfeldern auf; alles andere faellt weg. */
export function pruefeListe(roh: unknown): PromptEintrag[] {
  const liste = roh && typeof roh === 'object' ? (roh as { prompts?: unknown }).prompts : undefined;
  if (!Array.isArray(liste)) return [];
  const aus: PromptEintrag[] = [];
  const gesehen = new Set<string>();
  for (const e of liste) {
    if (!e || typeof e !== 'object') continue;
    const o = e as Record<string, unknown>;
    if (typeof o.name !== 'string' || !o.name || typeof o.inhalt !== 'string') continue;
    if (gesehen.has(o.name)) continue;
    gesehen.add(o.name);
    aus.push({
      name: o.name,
      titel: typeof o.titel === 'string' ? o.titel : o.name,
      beschreibung: typeof o.beschreibung === 'string' ? o.beschreibung : '',
      art: typeof o.art === 'string' ? o.art : 'prompt',
      ebene: typeof o.ebene === 'string' ? o.ebene : 'person',
      version: typeof o.version === 'number' ? o.version : 1,
      inhalt: o.inhalt,
    });
  }
  return aus;
}

/**
 * Holt die Liste. Ohne Schluessel, ohne Instanz, bei Fehler, Zeitueberschreitung
 * oder kaputtem JSON: leere Liste. Wirft nie.
 */
export async function holePrompts(
  schluessel: string,
  instanzId: string,
  abruf: PromptAbruf,
  fristMs: number = PROMPT_ABRUF_MS,
): Promise<PromptEintrag[]> {
  if (!schluessel || !instanzId) return [];
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), fristMs);
  try {
    const antwort = await Promise.race([
      abruf(`/api/v1/instances/${encodeURIComponent(instanzId)}/prompts`, ac.signal),
      new Promise<never>((_, nein) => ac.signal.addEventListener('abort', () => nein(new Error('timeout')), { once: true })),
    ]);
    return pruefeListe(antwort);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/** Antwort auf `prompts/list`: Name, Titel, Beschreibung (oder Art), keine Argumente. */
export function alsListe(eintraege: PromptEintrag[]): { prompts: { name: string; title: string; description: string }[] } {
  return {
    prompts: eintraege.map((e) => ({ name: e.name, title: e.titel, description: e.beschreibung || e.art })),
  };
}

/** Antwort auf `prompts/get`; unbekannter Name → undefined (der Aufrufer wirft InvalidParams). */
export function alsNachricht(
  eintraege: PromptEintrag[],
  name: string,
): { description: string; messages: { role: 'user'; content: { type: 'text'; text: string } }[] } | undefined {
  const e = eintraege.find((x) => x.name === name);
  if (!e) return undefined;
  return {
    description: e.beschreibung || e.art,
    messages: [{ role: 'user', content: { type: 'text', text: e.inhalt } }],
  };
}

/** Laenger wartet das Zaehlen eines Abrufs. */
export const ABRUF_ZAEHLEN_MS = 2000;

/**
 * Zaehlt einen ausgelieferten Prompt (`POST .../prompts/<name>/abruf`). Feuer und
 * vergessen: wirft nie, schreibt nichts nach stdout, der Aufrufer wartet nicht.
 * Liefert das Versprechen nur, damit Tests warten koennen. 404 (Server noch ohne
 * die Route) und jeder andere Fehler bleiben still.
 */
export function zaehleAbruf(
  schluessel: string,
  instanzId: string,
  name: string,
  senden: (pfad: string, signal: AbortSignal) => Promise<unknown>,
  fristMs: number = ABRUF_ZAEHLEN_MS,
): Promise<void> {
  if (!schluessel || !instanzId || !name) return Promise.resolve();
  try {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), fristMs);
    const pfad = `/api/v1/instances/${encodeURIComponent(instanzId)}/prompts/${encodeURIComponent(name)}/abruf`;
    let p: Promise<unknown>;
    try {
      p = Promise.resolve(senden(pfad, ac.signal));
    } catch {
      clearTimeout(timer);
      return Promise.resolve();
    }
    return p.then(
      () => undefined,
      () => undefined,
    ).finally(() => clearTimeout(timer));
  } catch {
    return Promise.resolve();
  }
}
