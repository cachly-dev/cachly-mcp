/**
 * `cachly-mcp consolidate` — der Schlaf-Zyklus als Befehl (Modul `consolidation`, opt-in).
 *
 *   consolidate                         Dry-Run: zeigt den Plan, schreibt NICHTS
 *   consolidate --apply                 schliesst ueberholte Lektionen (gilt_bis + ersetzt_durch), mit Lauf-Journal
 *   consolidate --undo <lauf>           stellt die Vorwerte eines Laufs wieder her
 *   consolidate --vectors               nimmt zusaetzlich Doppelungen nach Vektor-Naehe hinein (rechnet quadratisch)
 *   consolidate --json                  maschinenlesbar
 *
 * Aus (CACHLY_PLUGINS ohne `consolidation`): eine Zeile Hinweis, Exit 1, Redis wird nicht geoeffnet.
 * Schreiben braucht Eigentuemer-Rechte am Speicher (Lektionen und Journal liegen in Klasse W).
 * Reine Logik hier; Verbindung und Vektoren reicht index.ts hinein (wie okf.ts).
 */

import { leseFlag } from '../../cli-argumente.js';
import { istPluginAktiv } from '../registry.js';
import { konsolidiere, type AehnlichesPaar, type JobErgebnis, type Modus, type RedisLike } from './index.js';

export interface KonsolidierungsDeps {
  env: Record<string, string | undefined>;
  /** Wird erst aufgerufen, wenn das Modul an ist. */
  redis: () => Promise<RedisLike>;
  /** Nur mit --vectors. */
  aehnlich?: (redis: RedisLike) => Promise<AehnlichesPaar[]>;
  log?: (zeile: string) => void;
  jetzt?: Date;
}

export const KONSOLIDIEREN_HILFE = [
  'Usage: consolidate [--apply | --undo <run-id>] [--vectors] [--json]',
  '  (default)     dry run: shows what would be closed, changes nothing',
  '  --apply       closes superseded lessons (valid_to + replaced-by); reversible with --undo',
  '  --undo <id>   restores the values a run replaced',
  '  --vectors     also find duplicates by meaning (slower)',
  'Needs CACHLY_PLUGINS=consolidation. Writing needs owner rights on the Brain.',
];

const kurz = (t: string, n = 140) => (t.length > n ? `${t.slice(0, n)}…` : t).replace(/\s+/g, ' ');

export function formatiere(r: JobErgebnis): string[] {
  const z: string[] = [];
  if (r.zurueck) {
    z.push(`↩️  Undo of run ${r.zurueck.lauf}: ${r.zurueck.wiederhergestellt.length} restored.`);
    for (const t of r.zurueck.wiederhergestellt) z.push(`  ✓ ${t}`);
    for (const u of r.zurueck.uebersprungen) z.push(`  – ${u.topic}: ${u.grund}`);
    return z;
  }
  const p = r.plan!;
  const a = r.angewandt!;
  z.push(`🔬 Memory consolidation — ${a.trocken ? 'DRY RUN (nothing written)' : `APPLIED, run ${a.lauf}`}`);
  z.push(`   clusters: ${p.cluster.length} · to close: ${p.schliessungen.length} · for a human: ${p.handpruefung.length} · summaries proposed: ${p.vorschlaege.length}`);
  for (const s of p.schliessungen) z.push(`  ✂ ${s.topic} → valid until ${s.gilt_bis.slice(0, 10)}, replaced by ${s.durch} (${s.kategorie}: ${kurz(s.grund, 80)})`);
  for (const h of p.handpruefung) z.push(`  ❓ ${h.a} ↔ ${h.b}: ${h.grund}`);
  for (const v of p.vorschlaege) z.push(`  📝 ${v.topic} (from ${v.quellen.length}): ${kurz(v.what_worked, 200)}`);
  for (const u of a.uebersprungen) z.push(`  – skipped ${u.topic}: ${u.grund}`);
  if (a.trocken) {
    if (p.schliessungen.length) z.push('Run again with --apply to close them. Nothing is deleted; --undo <run-id> restores everything.');
  } else if (a.geschlossen.length) {
    z.push(`Closed ${a.geschlossen.length}. Undo: consolidate --undo ${a.lauf}`);
  }
  return z;
}

/** Exit-Code: 0 ok, 1 Aufruf falsch, Modul aus oder Fehler. */
export async function konsolidiereKommando(argv: readonly string[], deps: KonsolidierungsDeps): Promise<number> {
  const log = deps.log ?? ((z: string) => console.log(z));
  try {
    const apply = argv.includes('--apply');
    const undoWunsch = argv.includes('--undo');
    const undoId = leseFlag(argv, 'undo');
    if (argv.includes('--help') || (undoWunsch && !undoId) || (apply && undoWunsch)) {
      KONSOLIDIEREN_HILFE.forEach(log);
      return 1;
    }
    if (!istPluginAktiv('consolidation', { env: deps.env })) {
      log('The consolidation module is off. Turn it on with CACHLY_PLUGINS=consolidation (opt-in add-on).');
      return 1;
    }
    const modus: Modus = undoWunsch ? 'undo' : apply ? 'apply' : 'dry-run';
    const redis = await deps.redis();
    const aehnlich = argv.includes('--vectors') && deps.aehnlich && modus !== 'undo' ? await deps.aehnlich(redis) : undefined;
    const r = await konsolidiere(redis, { env: deps.env, modus, lauf: undoId, aehnlich, jetzt: deps.jetzt });
    if (argv.includes('--json')) log(JSON.stringify(r, null, 2));
    else formatiere(r).forEach(log);
    return 0;
  } catch (e) {
    log(`consolidate failed: ${(e as Error).message}`);
    return 1;
  }
}
