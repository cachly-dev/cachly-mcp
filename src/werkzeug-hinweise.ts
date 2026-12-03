/**
 * Werkzeug-Hinweise (MCP tool annotations) fuer den sichtbaren Katalog.
 *
 * Wozu (Quellen, gelesen 30.11.2026):
 *   - Anthropic, Konnektor-Verzeichnis (claude.com/docs/connectors/building/
 *     submission): "Every tool has a `title` and a `readOnlyHint` or
 *     `destructiveHint` annotation: the portal flags tools that are missing them".
 *   - OpenAI, Developer Mode: "Tools without this hint are treated as write
 *     actions" — und Schreibaktionen brauchen dort jedes Mal eine Bestaetigung.
 *     Ohne Hinweis musste ein ChatGPT-Nutzer also auch jedes smart_recall bestaetigen.
 *
 * Die Regel fuer die Einteilung (Vorgaben der Spezifikation: readOnlyHint
 * false, destructiveHint true, openWorldHint true):
 *   - readOnlyHint true: aendert keine gespeicherten Daten. Zaehler fuer die
 *     Nutzung (Abrufe) zaehlen nicht als Aenderung.
 *   - destructiveHint false: fuegt nur hinzu, oder aendert und behaelt die alte
 *     Fassung. Lektionen: jede Fassung landet per merkeVorfassung im Verlauf
 *     (vorfassungen.ts, 90 Tage, 100 je Thema); brain_from_git schreibt nur
 *     Themen, die es noch nicht gibt. Uebergabe: Verlauf in
 *     cachly:session:handoff:history.
 *   - destructiveHint true: ueberschreibt oder loescht ohne alte Fassung.
 *   - openWorldHint false: das Werkzeug arbeitet nur im eigenen Brain, Cache
 *     oder Projekt. Nur der Verteiler bleibt offen: hinter ihm stehen auch
 *     Werkzeuge mit fremden Diensten.
 *
 * Werkzeuge mit einem Schalter, der Vorhandenes ersetzt (brain_import overwrite=true,
 * brain_seed_starter force=true), gelten als zerstoerend, auch wenn der Standard sicher ist.
 *
 * Jedes Werkzeug in TOOLS braucht hier einen Eintrag, nicht nur die sichtbaren:
 * der volle Katalog (CACHLY_ALLE_WERKZEUGE=1) und die Ausgabe des Verteilers
 * (describe:true) tragen sie ebenfalls. Der Test werkzeug-hinweise.test.ts
 * schlaegt sonst an.
 *   - idempotentHint true nur, wo ein zweiter Aufruf mit gleichen Argumenten
 *     nichts mehr aendert. Fehlt die Angabe, gilt "nicht gesichert".
 *   - openWorldHint true: Inhalt geht an Dritte oder kommt von ihnen
 *     (oeffentliche Bibliothek, gemeinsames Wissen, Einladungs-Mail, Freigabe-Link).
 * Jedes Byte der sichtbaren Werkzeuge steht in JEDER Anfrage: darum kein
 * doppelter Titel, und idempotentHint nur dort, wo es stimmt.
 */
import { VERTEILER } from './werkzeug-auswahl.js';

export interface WerkzeugHinweise {
  title: string;
  readOnlyHint: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint: boolean;
}

/** Optionen: idem = wiederholter Aufruf mit gleichen Argumenten aendert nichts mehr; offen = Inhalt geht an Dritte oder kommt von ihnen. */
interface Opt { idem?: boolean; offen?: boolean }

const lesen = (title: string, o: Opt = {}): WerkzeugHinweise => ({ title, readOnlyHint: true, openWorldHint: !!o.offen });
const hinzufuegen = (title: string, o: Opt = {}): WerkzeugHinweise => ({
  title, readOnlyHint: false, destructiveHint: false, ...(o.idem ? { idempotentHint: true } : {}), openWorldHint: !!o.offen,
});
const ueberschreiben = (title: string, o: Opt = {}): WerkzeugHinweise => ({
  title, readOnlyHint: false, destructiveHint: true, ...(o.idem ? { idempotentHint: true } : {}), openWorldHint: !!o.offen,
});

export const HINWEISE: Readonly<Record<string, WerkzeugHinweise>> = {
  // ══ Die sichtbaren Werkzeuge (Kern, lean, recall) ══

  // ── nur lesen ──
  smart_recall: lesen('Recall lessons'),
  recall_best_solution: lesen('Best known solution'),
  recall_context: lesen('Read saved context'),
  list_remembered: lesen('List saved context'),
  causal_trace: lesen('Trace root cause'),
  brain_predict: lesen('Predict failures'),
  semantic_search: lesen('Search by meaning'),
  brain_search: lesen('Search the brain'),
  brain_doctor: lesen('Brain health check'),
  team_recall: lesen('Recall team lessons'),
  cache_get: lesen('Read cache key'),
  roadmap_list: lesen('List roadmap'),
  roadmap_next: lesen('Next roadmap item'),

  // ── fuegt hinzu, alte Fassungen bleiben ──
  session_start: hinzufuegen('Start session'),
  session_end: hinzufuegen('End session'),
  session_handoff: hinzufuegen('Hand off session'),
  learn_from_attempts: hinzufuegen('Save a lesson'),
  team_learn: hinzufuegen('Save team lesson'),
  brain_from_git: hinzufuegen('Import from git', { idem: true }),
  index_project: hinzufuegen('Index project files', { idem: true }),
  roadmap_add: hinzufuegen('Add roadmap item'),
  // send legt eine Nachricht an, read setzt den Gelesen-Stand: beides fuegt hinzu.
  // Titel kurz: die Hinweise des Standardkatalogs duerfen hoechstens 2.900 Byte kosten.
  agent_inbox: hinzufuegen('AI inbox'),

  // ── ueberschreibt oder loescht ──
  remember_context: ueberschreiben('Save context', { idem: true }),
  forget_context: ueberschreiben('Delete context', { idem: true }),
  cache_set: ueberschreiben('Write cache key', { idem: true }),
  roadmap_update: ueberschreiben('Update roadmap item', { idem: true }),
  autopilot: ueberschreiben('Write AI instructions file', { idem: true }),

  // ══ Die Werkzeuge hinter dem Verteiler (sichtbar nur mit CACHLY_ALLE_WERKZEUGE=1 oder per describe) ══

  // ── Instanzen und Organisationen ──
  list_instances: lesen('List cache instances'),
  get_instance: lesen('Get instance details'),
  get_connection_string: lesen('Get connection string'),
  get_api_status: lesen('API status check'),
  create_instance: hinzufuegen('Create cache instance'),
  delete_instance: ueberschreiben('Delete cache instance', { idem: true }),
  list_orgs: lesen('List organizations'),
  get_org_plan: lesen('Get organization plan'),
  create_org: hinzufuegen('Create organization'),
  invite_member: hinzufuegen('Invite team member', { offen: true }),

  // ── Cache ──
  cache_exists: lesen('Check key exists'),
  cache_ttl: lesen('Read key TTL'),
  cache_keys: lesen('List cache keys'),
  cache_stats: lesen('Cache statistics'),
  cache_mget: lesen('Read many cache keys'),
  cache_stream_get: lesen('Read cached stream'),
  cache_org_stats: lesen('Org cache statistics'),
  detect_namespace: lesen('Classify prompt namespace'),
  cache_warmup: hinzufuegen('Warm up semantic cache', { idem: true }),
  cache_lock_acquire: hinzufuegen('Acquire cache lock'),
  cache_mset: ueberschreiben('Write many cache keys', { idem: true }),
  cache_delete: ueberschreiben('Delete cache keys', { idem: true }),
  cache_lock_release: ueberschreiben('Release cache lock', { idem: true }),
  cache_stream_set: ueberschreiben('Cache a chunk stream', { idem: true }),
  set_cost_per_call: ueberschreiben('Set cost per call', { idem: true }),

  // ── Sitzung und Lektionen ──
  session_start_summary: lesen('Focused session briefing'),
  compact_recover: lesen('Recover after compaction'),
  recall_at: lesen('Recall lesson at a date'),
  brain_diff: lesen('Brain changes since date'),
  knowledge_decay: lesen('Lesson confidence decay'),
  brain_changelog: lesen('Brain changelog'),
  crystal_view: lesen('View memory crystal'),
  brain_predict_failures: lesen('Predict deploy failures'),
  brain_plan: lesen('Plan from past lessons'),
  brain_briefing: lesen('Warn about known pitfalls'),
  ckg_inspect: lesen('Inspect knowledge graph'),
  brain_graph: lesen('Export knowledge graph'),
  brain_get_pref: lesen('Read brain preference'),
  brain_conflicts: lesen('List lesson conflicts'),
  global_recall: lesen('Recall global lessons'),
  recall_feedback: hinzufuegen('Rate a recalled lesson'),
  lesson_verified: hinzufuegen('Confirm lesson verified', { idem: true }),
  session_ping: hinzufuegen('Save session checkpoint'),
  auto_learn_session: hinzufuegen('Learn from session notes'),
  sync_file_changes: hinzufuegen('Link file changes'),
  trace_dependency: hinzufuegen('Trace dependent lessons', { idem: true }),
  memory_crystalize: hinzufuegen('Condense memory crystal'),
  brain_hygiene: hinzufuegen('Sweep brain hygiene', { idem: true }),
  brain_from_ci: hinzufuegen('Import CI history'),
  brain_confirm_ci: hinzufuegen('Report CI result'),
  cls_ingest: hinzufuegen('Ingest learning signals'),
  brain_seed_starter: ueberschreiben('Seed starter lessons', { idem: true }),
  brain_watch: hinzufuegen('Install git commit hook', { idem: true }),
  setup_ai_memory: hinzufuegen('Set up AI memory files', { idem: true }),
  cls_install_hooks: lesen('Show learning hook scripts'),
  global_learn: ueberschreiben('Save global lesson', { idem: true }),
  brain_set_pref: ueberschreiben('Set brain preference', { idem: true }),
  brain_resolve_conflict: ueberschreiben('Resolve lesson conflict', { idem: true }),
  madc_deliberate: ueberschreiben('Deliberate on a conflict'),
  memory_consolidate: ueberschreiben('Consolidate brain memory', { idem: true }),

  // ── Team ──
  team_whoami: lesen('Show my team role'),
  team_roster: lesen('List team roles'),
  team_audit: lesen('Team audit log'),
  team_scopes: lesen('List team groups'),
  team_synthesize: lesen('Merge team lessons'),
  brain_who_knows: lesen('Find topic experts'),
  brain_file_map: lesen('Experts and lessons per file'),
  team_expertise_map: lesen('Team expertise map'),
  brain_collab_pairs: lesen('Collaboration pairs'),
  brain_service_map: lesen('Map a service'),
  skill_gaps: lesen('Find knowledge gaps'),
  brain_coverage: lesen('Knowledge coverage score'),
  brain_metrics: lesen('Brain metrics'),
  brain_portability: lesen('Brain setup snippets'),
  team_confirm: hinzufuegen('Confirm team lesson', { idem: true }),
  team_crystallize: hinzufuegen('Create team crystal'),
  team_assign_role: ueberschreiben('Assign team role', { idem: true }),
  team_grant_scope: ueberschreiben('Change team group', { idem: true }),
  brain_federate: hinzufuegen('Copy lessons from org brain', { idem: true }),

  // ── Gemeinsames Wissen ausserhalb des eigenen Brains (offen) ──
  syndicate_search: lesen('Search global commons', { offen: true }),
  syndicate_stats: lesen('Global commons stats', { offen: true }),
  syndicate_trending: lesen('Trending global lessons', { offen: true }),
  brain_marketplace: lesen('Browse domain brains', { offen: true }),
  brain_discover: lesen('Browse shared brains', { offen: true }),
  fedbrain_search: lesen('Search commons by stack', { offen: true }),
  fedbrain_status: lesen('Federation status'),
  brain_share_list: lesen('List my shared brains'),
  syndicate: hinzufuegen('Share lesson to commons', { offen: true }),
  publish_lesson: hinzufuegen('Publish public lesson', { offen: true }),
  import_public_brain: hinzufuegen('Import public lessons', { idem: true, offen: true }),
  brain_install: hinzufuegen('Install domain brain', { idem: true, offen: true }),
  brain_contribute_signal: hinzufuegen('Share anonymous signal', { offen: true }),
  brain_import_meta: hinzufuegen('Import meta-lessons', { idem: true, offen: true }),
  fedbrain_contribute: hinzufuegen('Contribute certified lesson', { offen: true }),
  fedbrain_confirm: hinzufuegen('Confirm commons lesson', { offen: true }),
  brain_share: hinzufuegen('Share brain by link', { offen: true }),
  brain_import: ueberschreiben('Import shared brain', { idem: true, offen: true }),
  brain_unshare: ueberschreiben('Revoke brain share', { idem: true, offen: true }),

  // ── der Verteiler: erreicht auch loeschende Werkzeuge und fremde Dienste ──
  [VERTEILER]: { title: 'Run a cachly tool', readOnlyHint: false, destructiveHint: true, openWorldHint: true },
};

/**
 * Haengt die Hinweise an die Werkzeuge des Katalogs. Ein Werkzeug ohne Eintrag
 * bleibt, wie es ist (dann gelten die vorsichtigen Vorgaben der Spezifikation).
 * Die Eingabe wird nicht veraendert.
 */
export function mitHinweisen<T extends { name: string }>(katalog: readonly T[]): (T & { annotations?: WerkzeugHinweise })[] {
  return katalog.map((w) => (HINWEISE[w.name] ? { ...w, annotations: HINWEISE[w.name] } : w));
}
