/**
 * Der Rahmen um Werkzeug-Antworten, die gespeicherten Text zurueckgeben.
 *
 * ── Warum es diese Datei gibt (07.10.2026) ──────────────────────────────────
 *
 * Seit 0.10.172 kommt die Hook-Einblendung im Block `<cachly-memory>` an:
 * "Daten, keine Anweisung". Dieselben Lektionen erreichen das Modell aber auch
 * ueber die Werkzeuge — `session_start`, `smart_recall`, `recall_best_solution`
 * und weitere. Dort standen sie bis heute ungerahmt. Eine vergiftete Lektion
 * war also nur auf einem von zwei Wegen gekennzeichnet.
 *
 * Gerahmt werden nur LESE-Werkzeuge, deren Antwort gespeicherten Text enthaelt.
 * Schreib-Werkzeuge (learn_from_attempts, remember_context, ...) bleiben frei:
 * ihre Antwort ist eine Quittung des Servers samt `Beleg:` und kein
 * gespeicherter Fremdtext. Fehlerantworten bleiben ebenfalls frei.
 */

import { rahmeEin } from './einblendung-rahmen.js';
import { zerlegeNachVertrauen } from './firmenregeln.js';
import { REGEL_RAHMEN_HINWEIS, zerlegeNachRegelBlock } from './aktive-regeln.js';

/** Werkzeuge, deren Antwort Text aus dem Brain wiedergibt. */
export const GERAHMTE_WERKZEUGE: ReadonlySet<string> = new Set([
  // Sitzung und Abruf
  'session_start',
  'session_start_summary',
  'smart_recall',
  'recall_best_solution',
  'recall_context',
  'list_remembered',
  'recall_at',
  'compact_recover',
  'brain_briefing',
  // Suche
  'semantic_search',
  'brain_search',
  'causal_trace',
  'team_recall',
  'global_recall',
  'fedbrain_search',
  'syndicate_search',
  'syndicate_trending',
  'brain_discover',
  // Verdichtungen und Vorhersagen aus Lektionen
  'brain_predict',
  'brain_predict_failures',
  'brain_plan',
  'brain_changelog',
  'brain_conflicts',
  'crystal_view',
  'memory_crystalize',
  'team_crystallize',
  'team_synthesize',
  // Audit 12/2026: auch diese geben gespeicherten Text wieder. Die Werte aus cache_get, cache_mget und
  // cache_stream_get bleiben ungerahmt: das sind Daten der Anwendung, und der Rahmen wuerde Etiketten darin
  // umschreiben (<system> wird ‹system›), also den Wert verfaelschen.
  'roadmap_list',
  'roadmap_next',
  'syndicate_stats',
  'brain_marketplace',
  'brain_share_list',
  'brain_who_knows',
  'brain_file_map',
  'brain_diff',
  'trace_dependency',
  'ckg_inspect',
  'knowledge_decay',
  // Audit 12/2026, Teil 4: Themen und Texte aus Shares, Commons und von Kollegen.
  'brain_import',
  'brain_import_meta',
  'brain_install',
  'sync_file_changes',
  'brain_hygiene',
  'memory_consolidate',
  'brain_get_pref',
  'skill_gaps',
  'team_audit',
]);

/** Rahmt die Antwort eines Lese-Werkzeugs; alle anderen Antworten bleiben unveraendert. */
export function rahmeAntwort(werkzeug: string, text: string): string {
  if (!GERAHMTE_WERKZEUGE.has(werkzeug)) return text;
  // Der Regelblock der API (firmenregeln.ts) steht AUSSERHALB des Lektionsrahmens:
  // er ist eine Anweisung des Admins, keine gespeicherte Notiz. Nur Stuecke mit der
  // prozesseigenen Marke gelten so; alles andere wird wie bisher gerahmt.
  const teile = zerlegeNachVertrauen(text);
  // Gespeicherte kritische Regeln (aktive-regeln.ts): eigener, benannter Rahmen, vollstaendig,
  // getrennt von den Admin-Regeln (vertraut) und vom uebrigen Gedaechtnis (Daten).
  const rahme = (stueck: string): string =>
    zerlegeNachRegelBlock(stueck)
      .map((t) => (t.regeln ? rahmeEin(t.text, REGEL_RAHMEN_HINWEIS) : rahmeEin(t.text)))
      .filter(Boolean)
      .join('\n\n');
  if (teile.some((t) => t.vertraut)) {
    return teile
      .map((t) => (t.vertraut ? t.text : rahme(t.text)))
      .filter(Boolean)
      .join('\n\n');
  }
  const gerahmt = rahme(text);
  return gerahmt || text;
}
