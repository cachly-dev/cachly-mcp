/**
 * Canonical types for the cachly telemetry event stream.
 *
 * These types form the contract between:
 *   - cachly-mcp  (emitter)  →  POST /api/v1/telemetry/mcp
 *   - cachly API  (receiver) →  resolves api_key → {org_id, user_id}, queues enriched event
 *   - cachly-insights ingest (consumer) ← reads enriched events from the resolved queue
 *
 * The ingest worker MUST NOT see raw JWTs or api_keys.  Resolution happens
 * exclusively inside the cachly API trust boundary before events reach the queue.
 */

// ── Funnel event names ──────────────────────────────────────────────────────

export type FunnelEventName =
  /**
   * Der MCP-Server wurde von einem Client verbunden (einmal je Prozess, mit
   * Client-Name). Trennt "nie verbunden" von "verbunden, aber nie gefragt"
   * (19.10.2026: kein fremdes Konto hatte je smart_recall gerufen).
   */
  | 'mcp_verbunden'
  /**
   * Stop-Hook (Claude Code): Am Zugende gab es echte Arbeit ohne Lernaufruf, die
   * KI wurde einmal um eine Lektion gebeten (lern-rueckfrage.ts).
   */
  | 'auto_learn_asked'
  /** Stop-Hook: die Wortsuche in der letzten Antwort hat eine Lektion gespeichert (Rueckfall). */
  | 'auto_learn_saved'
  // Auth lifecycle
  | 'device_flow_started'
  | 'device_flow_completed'
  | 'device_flow_failed'
  /**
   * Gesendet von der Webseite /device (web/lib/onboarding-melden.ts), nicht
   * vom MCP-Server: die Seite wurde geoeffnet bzw. der Mensch musste sich vor
   * der Freigabe erst anmelden. Bis 19.12.2026 nur in Plausible; erst in
   * mcp_events stehen sie neben device_flow_started und _completed.
   */
  | 'device_page_viewed'
  | 'device_signin_required'
  /**
   * Ebenfalls von /device (25.12.2026): angemeldet, der letzte Knopf ist zu
   * sehen, und danach der Klick. Trennt "bei der Anmeldung verloren" von
   * "zurueckgekommen, aber nicht geklickt".
   */
  | 'device_confirm_shown'
  | 'device_code_submitted'
  /** Ausgang der Freigabe auf /device (02.01.2027): bestaetigt bzw. gescheitert, Grund in `reason`. */
  | 'device_approved'
  | 'device_approve_failed'
  /**
   * Der Browser liess sich nicht oeffnen — mit Fehlercode im Feld `reason`.
   *
   * Gemessen am 23.08.2026: zwischen dem 23.06. und 14.08. wurden 34
   * Geraete-Anmeldungen begonnen und NULL abgeschlossen, waehrend die Seite
   * /device im selben Zeitraum null Aufrufe verzeichnete. Die Menschen, die
   * einen Code bekamen, haben die Seite also nie gesehen.
   *
   * Warum das niemand merkte: openInBrowser rief execFile OHNE Rueckruf auf.
   * Ein ENOENT (kein xdg-open in Containern, SSH-Sitzungen, WSL ohne
   * Oberflaeche) kommt asynchron, und das try/catch drumherum sah ihn nie. Die
   * Funktion meldete Erfolg, indem sie schwieg.
   */
  | 'device_browser_failed'
  /**
   * Der Browser ging auf — das Gegenstueck zu `device_browser_failed`.
   *
   * ── Warum der Erfolg gezaehlt werden MUSS (Karte trichteranm1) ────────────
   *
   * Nur das Scheitern zu zaehlen, beantwortet die Frage nicht. Von 51
   * begonnenen Anmeldungen wurden 4 abgeschlossen; 47 gingen verloren. Ohne
   * dieses Ereignis bleiben zwei voellig verschiedene Ursachen ununterscheidbar:
   *
   *   begonnen − geoeffnet   =  hat nie einen Browser gesehen (Technik)
   *   geoeffnet − beendet    =  hat ihn gesehen und aufgegeben (Aufwand)
   *
   * Das erste behebt man mit Code, das zweite mit weniger Schritten. Solange
   * beides in einer Zahl steckt, waehlt man das Mittel nach Bauchgefuehl.
   *
   * Feld `stelle`: 'tool' (Werkzeugaufruf aus dem Editor) oder 'setup' (der
   * Assistent `npx ... setup`/`autopilot`). Die beiden Wege haben getrennte
   * Trichter — 51 gegen 15 Starts — und wurden bisher in einen Topf geworfen.
   */
  | 'device_browser_opened'
  /**
   * Ohne Schluessel gestartet, Sofort-Test gelungen: Konto, Schluessel und
   * Brain sind angelegt, ohne Browser. Felder: `tool`, `instance_id`.
   *
   * Seit 11.10.2026 (zugang.ts). Vorher folgte auf `first_call_no_jwt` immer
   * `device_flow_started` — von 8 solchen Starts kam 1 durch. Die Kette ist
   * jetzt `first_call_no_jwt` → `instant_trial_started`; nur wenn der
   * Sofort-Test scheitert, kommt danach noch `device_flow_started`.
   */
  | 'instant_trial_started'
  | 'auth_self_healed'
  | 'm2m_auth_completed'
  | 'm2m_auth_failed'
  | 'setup_started'
  | 'setup_auth_started'
  | 'setup_auth_completed'
  | 'setup_instance_ready'
  | 'setup_completed'
  | 'first_call_success'
  // Brain core
  | 'session_start'
  | 'session_end'
  | 'recall_best_solution'
  | 'learn_from_attempts'
  | 'smart_recall'
  | 'brain_from_git'
  | 'brain_predict'
  | 'brain_predict_failures'
  | 'brain_seed_starter'
  // Import aus der Git-Geschichte eines NEUEN Brains (startwissen.ts): Start und
  // Ausgang, Grund im Feld reason ohne Pfad. Kein Nutzungsereignis (laeuft von selbst).
  | 'startwissen_gestartet'
  | 'startwissen_ausgang'
  // Monetization
  | 'premium_gate_hit'
  // Eine Kostprobe wurde verbraucht: das gesperrte Werkzeug lief echt durch.
  // Gegenstueck zu premium_gate_hit — erst das Verhaeltnis der beiden zeigt,
  // ob aus Erleben Interesse wird.
  | 'premium_taste_used'
  // Open-ended for future extension
  | (string & Record<never, never>);

// ── Metrics blocks (structured, dashboard-queryable) ───────────────────────

export interface SessionStartMetrics {
  recalls_total?: number;
  born_at?: string;
  time_saved_mins?: number;
  starter_seeded?: boolean;
}

export interface SmartRecallMetrics {
  hit: boolean;
  topic?: string;
  latency_ms?: number;
  cross_author?: boolean;
}

export interface BrainFromGitMetrics {
  fixes: number;
  features: number;
  refactors: number;
  total: number;
}

export interface BrainSeedStarterMetrics {
  seeded_count: number;
  auto: boolean;
}

export type DashboardMetrics =
  | SessionStartMetrics
  | SmartRecallMetrics
  | BrainFromGitMetrics
  | BrainSeedStarterMetrics
  | Record<string, unknown>;

// ── Wire format (emitted by cachly-mcp) ───────────────────────────────────

/**
 * Raw event payload sent to /api/v1/telemetry/mcp.
 * The credential is NOT part of it: since 0.10.236 it travels only in the
 * `Authorization: Bearer` header (melde-weg.ts), and the API verifies it before
 * it attributes the event to an existing account.
 */
export interface TelemetryEventRaw {
  event: FunnelEventName;
  ts: string;                          // ISO-8601
  instance_id?: string;
  /** Structured metrics block — typed per event, queryable without JSON path surgery. */
  metrics?: DashboardMetrics;
  [extra: string]: unknown;
}

// ── Resolved event format (written to ingest queue by cachly API) ──────────

/**
 * Identity-resolved event. This is what the cachly-insights ingest worker
 * consumes from the resolved queue (Redis Stream / Postgres notify channel).
 * The `api_key` field is absent — it never crosses the API trust boundary.
 */
export interface TelemetryEventResolved {
  event: FunnelEventName;
  ts: string;
  instance_id: string;
  org_id: string;
  user_id: string;
  metrics?: DashboardMetrics;
  [extra: string]: unknown;
}

// ── Internal API contract for the resolved-stream endpoint ─────────────────

/**
 * cachly API must expose this endpoint for the ingest worker:
 *
 *   GET /internal/telemetry/stream?since=<cursor>&limit=<n>
 *   Authorization: Bearer <SERVICE_ACCOUNT_TOKEN>
 *
 * Returns:
 *   { events: TelemetryEventResolved[]; next_cursor: string }
 *
 * Implementation notes for the cachly API team:
 *   1. Accept raw events at POST /api/v1/telemetry/mcp (existing, unchanged)
 *   2. Resolve api_key → {org_id, user_id} via Keycloak introspect or local DB lookup
 *   3. Strip api_key, write TelemetryEventResolved to a Redis Stream
 *      (key: cachly:telemetry:resolved, MAXLEN ~1M)
 *   4. Expose GET /internal/telemetry/stream as an XREAD wrapper with cursor pagination
 *   5. NEVER write api_key or jwt into the resolved stream
 */
export type InternalTelemetryStreamResponse = {
  events: TelemetryEventResolved[];
  next_cursor: string;
};
