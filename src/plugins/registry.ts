/**
 * Opt-in-Schalter fuer zubuchbare Module (Pro/Enterprise-Add-ons).
 *
 * Grundsatz: AUS ist der Normalzustand. Ein Modul, das nicht ausdruecklich
 * eingeschaltet wurde, wird weder geladen noch gerechnet — die Module selbst
 * pruefen den Schalter an ihrem Einstieg und geben sonst eine feste
 * Null-Attrappe zurueck (siehe guardrails/index.ts, consolidation/index.ts).
 *
 * Einschalten: CACHLY_PLUGINS=guardrails,consolidation (Komma-Liste).
 * Spaetere Lizenzpruefung (zubuchbar): `freigabe` — ein Rueckruf, der pro
 * Modulname ja/nein sagt. Ohne ihn zaehlt allein der Schalter.
 */

export const PLUGIN_NAMEN = ['guardrails', 'consolidation'] as const;
export type PluginName = (typeof PLUGIN_NAMEN)[number];

export type Freigabe = (name: PluginName) => boolean;

export interface PluginOptionen {
  env?: Record<string, string | undefined>;
  /** Zusaetzliche Bedingung (Lizenz/Tarif). Muss ebenfalls ja sagen. */
  freigabe?: Freigabe;
}

/** Die eingeschalteten Modulnamen. Unbekannte Namen werden ignoriert. */
export function eingeschalteteModule(env: Record<string, string | undefined> = process.env): Set<PluginName> {
  const roh = String(env.CACHLY_PLUGINS ?? '');
  const aus = new Set<PluginName>();
  for (const teil of roh.split(',')) {
    const n = teil.trim().toLowerCase();
    if ((PLUGIN_NAMEN as readonly string[]).includes(n)) aus.add(n as PluginName);
  }
  return aus;
}

/** Ist das Modul eingeschaltet UND (falls gesetzt) freigegeben? Wirft nie. */
export function istPluginAktiv(name: PluginName, o: PluginOptionen = {}): boolean {
  try {
    if (!eingeschalteteModule(o.env ?? process.env).has(name)) return false;
    return o.freigabe ? o.freigabe(name) === true : true;
  } catch {
    return false;
  }
}
