#!/usr/bin/env node
import './farbe.js';
import './cli-hilfe-vorab.js';
// `statusline` endet hier, bevor die uebrigen Module laufen: eine Zeile fuer die Statusleiste von Claude Code.
// Darum kommt der Befehl nie bei klassiereArgument an, das unbekannte Befehle abweist (cli-argumente.ts).
import './statusline.js';
import { lektionenInAntwort, merkeStatus } from './status-cache.js';
import { setzeClientKennung } from './herkunft.js';
import { jwtExpiryMs, checkJwt, handleApiError, diagnoseAuth, planAuthHeal,
         readClientCredentialsFromEnv, buildClientCredentialsBody, clientCredentialsTokenUrl } from './auth.js';
import { cachlyUrl, type UrlQuelle } from './cachly-url.js';
import { loesePairingCodeEin } from './pairing.js';
import { anmeldungEndeText, leseTokenAntwort, pruefeGespeichertenSchluessel, type TokenAntwort } from './setup-zugang.js';
import { nutzungsSchluessel } from './werkzeug-nutzung.js';
import { istLieferung, lieferSchluessel, lieferZeileKurz, tokenDerAntwort, hatTreffer, trefferSchluessel } from './geliefert.js';
import type { FunnelEventName, DashboardMetrics } from './telemetry-types.js';
import { notify } from './notifier.js';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';

// True only when this file is the entry point (not imported by tests or other modules).
const _isMain = process.argv[1] != null &&
  (process.argv[1] === fileURLToPath(import.meta.url) ||
   process.argv[1].endsWith('/dist/index.js') ||
   process.argv[1].endsWith('/src/index.ts'));
/**
 * cachly MCP Server v0.4.0
 *
 * Exposes cachly.dev as MCP tools so any AI assistant
 * (GitHub Copilot, Claude, Cursor, Windsurf, Continue.dev …) can:
 *
 * ── Instance Management ─────────────────────────────────────────────────────
 *   • list_instances        – list all your cache instances
 *   • create_instance       – provision a new instance (free or paid)
 *   • get_instance          – get details + connection string
 *   • get_connection_string – get the redis:// URL
 *   • delete_instance       – permanently delete an instance
 *
 * ── Live Cache Operations ────────────────────────────────────────────────────
 *   • cache_get             – get a value by key
 *   • cache_set             – set a key-value pair with optional TTL
 *   • cache_delete          – delete one or more keys
 *   • cache_exists          – check if keys exist
 *   • cache_ttl             – inspect TTL of a key
 *   • cache_keys            – list keys matching a glob pattern
 *   • cache_stats           – memory, hit rate, ops/sec, keyspace info
 *   • semantic_search       – find semantically similar cached entries
 *                             (needs CACHLY_JWT, or OLLAMA_BASE_URL, or a provider named in CACHLY_EMBED_PROVIDER)
 *
 * ── Auth & Status ────────────────────────────────────────────────────────────
 *   • get_api_status        – check API health + JWT auth info (Keycloak)
 *
 *
 * Configuration (env vars):
 *   CACHLY_API_URL      – default https://api.cachly.dev
 *   CACHLY_JWT          – your JWT (Keycloak access token)
 *   CACHLY_EMBED_PROVIDER – embedding backend, only if you name one: cachly (default with a JWT), ollama, openai, gemini, mistral, cohere
 *   CACHLY_EMBED_MODEL  – override embedding model (optional)
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioTransport } from './stdio-transport.js';
import { argumenteAusText, doppelteId, leseJson, pruefeRahmen, zieheGerade } from './rahmen-pruefung.js';
import { normalisiereAccept, setzeAccept } from './http-accept.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { mitFrist, recallFrist, fristText, speicherKnapp } from './speicher-wache.js';
import { bindeAnker, zugangsMerkmal } from './index-anker.js';
import {
  Abgang, halteStromWach, starteSelbstheilung, werkzeugFristMs, werkzeugFristText, HEILUNG_SCHWELLE, KEEP_ALIVE_MS, NEUSTART_TEXT,
} from './remote-strom.js';
import { apiNetzfehlerText, fehlerSatz, leseMitZweitemVersuch, netzHinweis, ursachenCodes } from './netz-fehler.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourceTemplatesRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  McpError,
} from '@modelcontextprotocol/sdk/types.js';
import { Redis } from 'ioredis';

// ── Config ────────────────────────────────────────────────────────────────────

// Mutable so the `setup`/`init` CLI can honor a `--api-url` flag for self-hosting.
// Reassigned (if at all) before any network call is made.
let API_URL = process.env.CACHLY_API_URL ?? 'https://api.cachly.dev';
let JWT = resolveApiKey() ?? '';
// Die Einbettungen bekommen DENSELBEN Schluessel, auch wenn er aus
// ~/.cachly/credentials.json kam und nicht aus der Umgebung. Vorher lasen sie
// nur process.env.CACHLY_JWT und blieben sonst still aus (embeddings.ts,
// setEmbedJwt). Auch ein leerer Wert wird gesetzt: so ersetzt er einen nicht
// aufgeloesten Plugin-Platzhalter, mit dem jeder Einbettungsaufruf 401 waere.
setEmbedJwt(JWT);
const _EMBED_MODEL = process.env.CACHLY_EMBED_MODEL ?? '';

// Befehlsformen fuer den Geheimnis-Filter (geheimnis-befehle.ts).
ergaenzeGeheimnisMuster();

// Der Schluessel aus dem Heimordner geht nur an seine API (schluessel-bindung.ts).
// Im HTTP-Modus gehoert jeder Schluessel dem Aufrufer, dort prueft nichts.
installiereSchluesselBindung({ aktiv: () => !istMehrmandant() });

// Resolve the package version at runtime from package.json so the telemetry
// `version` field always matches the published npm version. A hardcoded constant
// silently drifted (0.10.88 vs published 0.10.98), making release adoption
// impossible to track. Paths cover both prod (dist/src/index.js → ../../) and
// dev (src/index.ts → ../). Falls back to a literal if resolution fails.
const CURRENT_VERSION: string = (() => {
  try {
    const req = createRequire(import.meta.url);
    for (const rel of ['../../package.json', '../package.json']) {
      try {
        const pkg = req(rel) as { name?: string; version?: string };
        if (pkg.name === '@cachly-dev/mcp-server' && pkg.version) return pkg.version;
      } catch { /* try next candidate */ }
    }
  } catch { /* fall through to literal */ }
  return '0.10.100';
})();

// Max time to wait for a freshly-provisioned instance to become "running" before
// giving up. Free-tier provisioning in high-latency regions can take 45–90s, so the
// old hard-coded 25s caused spurious "instance_not_reachable" on first run.
// Override via CACHLY_PROVISION_TIMEOUT_MS.
const PROVISION_TIMEOUT_MS = Number(process.env.CACHLY_PROVISION_TIMEOUT_MS ?? 90_000);

// ── Default Instance Resolution (for Smithery & single-credential setups) ────
// When CACHLY_BRAIN_INSTANCE_ID is set, tools can omit the instance_id parameter.
// When neither is set, we auto-fetch the first running instance once per process.
// echterWert: das Claude-Code-Plugin setzt "${user_config.instance_id}". Bleibt
// das Feld leer, kann der Platzhalter selbst ankommen — er ist keine Kennung.
let _defaultInstanceId: string = echterWert(process.env.CACHLY_BRAIN_INSTANCE_ID);

/**
 * Der Schluessel, mit dem DIESE Anfrage spricht.
 *
 * stdio: der Schluessel des Prozesses (JWT). HTTP-Modus (Remote-MCP): nur der
 * Schluessel aus dem Kopf der laufenden Anfrage (AsyncLocalStorage), nie der
 * prozessweite — hinter einem Prozess stehen dort viele Menschen.
 */
function jwt(): string {
  return istMehrmandant() ? (mandantKontext()?.schluessel ?? '') : JWT;
}
/** Die Instanz dieser Anfrage; im HTTP-Modus die, die die API fuer den Schluessel freigegeben hat. */
function standardInstanz(): string {
  return istMehrmandant() ? (mandantKontext()?.instanzId ?? '') : _defaultInstanceId;
}

/**
 * Schluessel und Instanz fuer die Befehle im Terminal (status, digest, health …).
 *
 * Bis 0.10.201 lasen sie nur CACHLY_JWT / CACHLY_BRAIN_INSTANCE_ID aus der
 * Umgebung. Die gibt es im Terminal aber nicht: seit "Schluessel nie ins Projekt"
 * (#784) liegt beides in ~/.cachly/credentials.json, die Umgebung setzt nur der
 * Editor fuer den Server. `status` meldete deshalb jedem so eingerichteten Nutzer
 * "CACHLY_JWT must be set" (GROW-025, 16.10.2026). Dieselbe Reihenfolge wie der
 * Server: erst die Umgebung, dann die Datei im Heimordner.
 */
function cliSchluessel(): string {
  return JWT || resolveApiKey() || '';
}
/** Ein Schalter ohne Wert (`--out` am Zeilenende) bricht ab, statt still die Vorgabe zu nehmen. */
function verlangeWerte(argv: readonly string[], namen: readonly string[]): void {
  const fehlt = flagsOhneWert(argv, namen);
  if (fehlt.length === 0) return;
  console.error(`\nMissing value for ${fehlt.map((n) => `--${n}`).join(', ')}. Nothing was done.\n`);
  process.exit(1);
}
function cliInstanz(): string {
  const wunsch = instanzAusArgumenten(process.argv.slice(3));
  if (wunsch === '') {
    console.log('\nMissing value for --instance-id. Nothing was written.\n');
    process.exit(1);
  }
  if (wunsch) return wunsch;
  return echterWert(process.env.CACHLY_BRAIN_INSTANCE_ID) || readInstanceId() || '';
}
// Timestamp of last failed fetch — retries after 30 s (not permanently blocked).
let _defaultInstanceLastAttempt = 0;
// In-flight resolution guard: a burst of parallel tool calls on startup must not
// each list-and-provision (which would race and create duplicate instances).
let _resolveInFlight: Promise<string> | null = null;

// Der Import aus der Git-Geschichte (startwissen.ts) laeuft NUR im echten
// stdio-Serverbetrieb. Ein CLI-Befehl endet nach Sekunden und schnitte ihn ab —
// die Marke im Brain stuende dann, und es gaebe nie einen zweiten Versuch. Im
// HTTP-Betrieb ist das Arbeitsverzeichnis das des Servers, nicht des Nutzers.
// Gesetzt ganz unten bei server.connect.
let _startwissenErlaubt = false;

/** Die Arbeitsordner, die der Client nennt (MCP roots). Leer, wenn er keine nennt oder nicht antwortet. */
async function wurzelnVomClient(): Promise<Array<{ uri: string }>> {
  try {
    if (server.getClientCapabilities()?.roots) return (await server.listRoots(undefined, { timeout: 3000 })).roots;
  } catch { /* Client antwortet nicht: Umgebung und cwd */ }
  return [];
}

/** Der Projektordner: erst die Wurzel, die der Client nennt (MCP roots), dann Umgebung und cwd. */
async function projektOrdnerVomClient(): Promise<string> {
  return waehleProjektOrdner({ wurzeln: await wurzelnVomClient(), env: process.env, cwd: process.cwd(), dateiPfad: fileURLToPath });
}

/** Darf dieser Prozess nach dem Anlegen eines Brains aus der Git-Geschichte lernen? */
function startwissenMoeglich(): boolean {
  if (!_startwissenErlaubt) return false;
  return startwissenEingeschaltet(process.env);
}

/**
 * Dieser Prozess hat ein Brain NEU angelegt: im Hintergrund aus der
 * Git-Geschichte des Projekts lernen. Wartet auf nichts und wirft nie.
 * CACHLY_STARTWISSEN=false schaltet es ab.
 */
function starteStartwissenImHintergrund(instanzId: string, ordner?: string, vomHook?: HookImport): void {
  if (!instanzId || !startwissenMoeglich()) return;
  if (vomHook?.art === 'git' && ordner) void getConnection(instanzId).then((r) => stempleHookImport(r, ordner)).catch(() => undefined);
  void starteStartwissen({
    instanzId,
    // Der Nebenlauf des Hooks hat die Lektionen schon ueber die API geschickt
    // (startwissen-hook.ts): nur noch Marke, Satz und Zweitvektoren.
    vomHook,
    verbindung: getConnection,
    ausGit: (a) => handleFedbrainTool('brain_from_git', a, getConnection, apiFetch),
    // Den Ordner nennt der Hook, wenn ER das Brain angelegt hat (CLAUDE_PROJECT_DIR).
    projektOrdner: ordner ? async () => ordner : projektOrdnerVomClient,
    einbetten: (text) => computeEmbedding(text, { geduld: 'lang' }),
    hatEinbettung: hasEmbedProvider,
    // Wirft bei Anbietern ohne Modellwahl (embeddings.ts) — dann bleibt vec2 leer.
    einbettenZweit: (text) => computeEmbedding(text, { geduld: 'lang', modell: ZWEIT_MODELL }),
    melde: (lektionen) => sendFunnelEvent('brain_from_git', {
      instance_id: instanzId, total: lektionen, auto: 'startwissen',
    }),
    // Ordner ohne Git: der Startvorrat statt der Geschichte (startwissen.ts).
    startvorrat: (a) => handleShareTool('brain_seed_starter', a, getConnection, apiFetch),
    meldeStartvorrat: (lektionen) => sendFunnelEvent('brain_seed_starter', {
      instance_id: instanzId, auto: true,
    }, { seeded_count: lektionen, auto: true }),
    // Jeder Lauf meldet Start und Ausgang (02.12.2026): bis dahin blieben 5 von
    // 7 Ausgaengen unsichtbar. Der Grund traegt nie einen Pfad (ausgangsGrund).
    meldeStart: () => sendFunnelEvent('startwissen_gestartet', { instance_id: instanzId }),
    meldeAusgang: (grund) => sendFunnelEvent('startwissen_ausgang', { instance_id: instanzId, reason: grund }),
  });
}

/** Laedt ein neues Brain in einem Ordner ohne Git den Startvorrat? (startwissen.ts) */
function startvorratMoeglich(): boolean {
  return startwissenMoeglich() && startvorratErlaubt();
}

// ── Das Konto aus dem SessionStart-Hook (12.10.2026) ────────────────────────
//
// Das Claude-Code-Plugin legt das Konto jetzt im SessionStart-Hook an
// (ambient-hook.ts), nicht erst beim ersten Werkzeugaufruf. Dieser Server
// laeuft zu dem Zeitpunkt schon oder startet gleichzeitig und hat dann KEINEN
// Schluessel im Prozess. Er uebernimmt ihn hier aus ~/.cachly/credentials.json
// und nimmt den Auftrag fuer den Start-Import entgegen, den der Hook dort
// hinterlassen hat: der Import braucht die Verbindung zum Brain, die nur der
// Server hat. Kein zweiter Sofort-Test, kein zweites Konto (konto-anlegen.ts).

/** So lange wartet ein Werkzeugaufruf auf einen Hook, der gerade anlegt (Hook-Frist: 5 s). */
const SERVER_KONTO_WARTEN_MS = 7_000;
/** Warten auf die Sperre UND Anfrage, wenn der Server selbst anlegt. */
const SERVER_KONTO_FRIST_MS = 12_000;
/**
 * So lange sieht der Server nach dem Start nach, ob der Hook ein Konto angelegt
 * hat. Drei Minuten: der Auftrag kommt seit dem 14.10.2026 erst NACH dem Import
 * des Hooks, und der wartet bis zu 90 s auf eine startende Instanz
 * (startwissen-hook.ts BEREIT_FRIST_MS).
 */
const HOOK_KONTO_BEOBACHTEN_MS = 180_000;

let _hookKontoLauf: Promise<boolean> | null = null;

/**
 * Uebernimmt Schluessel und Auftrag des Hooks. true = danach gibt es einen
 * Schluessel im Prozess. Wartet hoechstens `wartenMs`, solange der Hook die
 * Sperre haelt. Wirft nie.
 */
function uebernimmHookKonto(wartenMs: number): Promise<boolean> {
  if (!_hookKontoLauf) {
    _hookKontoLauf = hookKontoUebernehmen(wartenMs).finally(() => { _hookKontoLauf = null; });
  }
  return _hookKontoLauf;
}

async function hookKontoUebernehmen(wartenMs: number): Promise<boolean> {
  try {
    if (!JWT) {
      const frist = Date.now() + wartenMs;
      while (!readSavedApiKey() && sperreLiegt({}) && Date.now() < frist) {
        await new Promise<void>((r) => setTimeout(r, WARTE_TAKT_MS));
      }
      const schluessel = readSavedApiKey();
      if (!schluessel) return false;
      JWT = schluessel;
      setEmbedJwt(schluessel);
      const instanz = readInstanceId();
      if (instanz && !_defaultInstanceId) { _defaultInstanceId = instanz; _defaultInstanceLastAttempt = 0; }
      // Dieselben Ablagen wie nach dem Sofort-Test dieses Servers (zugang.ts).
      await persistApiKeyToConfig(schluessel);
      if (instanz) await persistInstanceIdToConfig(instanz);
      sendFunnelEvent('instant_trial_started', { tool: 'sessionstart-hook', ...(instanz ? { instance_id: instanz } : {}) });
    }
    if (startwissenMoeglich() && auftragLiegt()) {
      const auftrag = nimmAuftrag();
      if (auftrag) {
        merkeNeuesBrain(auftrag.instanzId, startwissenMoeglich(), startvorratMoeglich());
        starteStartwissenImHintergrund(auftrag.instanzId, auftrag.projekt || undefined, auftrag.vomHook);
      }
    }
  } catch { /* der Hook-Weg ist ein Zugewinn; ohne ihn bleibt der bisherige Weg */ }
  return !!JWT;
}

/**
 * Beobachtet nach dem Start drei Minuten lang, ob der Hook ein Konto anlegt
 * (der Server kann vor dem Hook fertig sein) und ob sein Auftrag bereitliegt.
 * Eine Abfrage der Platte je halbe Sekunde; der Zeitgeber haelt den Prozess
 * nicht am Leben.
 */
function beobachteHookKonto(): void {
  if (!startwissenEingeschaltet(process.env)) return;
  const bis = Date.now() + HOOK_KONTO_BEOBACHTEN_MS;
  const takt = setInterval(() => {
    if (Date.now() > bis) { clearInterval(takt); return; }
    if (JWT && !auftragLiegt()) return;
    void uebernimmHookKonto(0);
  }, 500);
  takt.unref();
  void uebernimmHookKonto(0);
}

/**
 * Auto-provision a Brain instance via the idempotent find-or-create endpoint.
 * Returns the instance id, or '' on failure. Fires auto_provision_failed telemetry
 * on a non-2xx response so the activation funnel can spot free-tier breakage.
 */
async function autoProvisionInstance(): Promise<string> {
  if (!JWT || istMehrmandant()) return '';
  try {
    const autoRes = await fetch(`${API_URL}/api/v1/instances/auto`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${JWT}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(12000),
    });
    if (autoRes.ok) {
      const body = await autoRes.json() as {
        instance?: { id: string; status?: string };
        instance_id?: string;
      };
      const id = body.instance?.id ?? body.instance_id;
      if (id) return id;
    } else {
      void fetch(`${API_URL}/api/v1/telemetry/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${JWT}` },
        body: JSON.stringify({ event: 'auto_provision_failed', status: autoRes.status, version: CURRENT_VERSION }),
        signal: AbortSignal.timeout(3000),
      }).catch(() => {});
    }
  } catch {
    // Network unreachable — fire telemetry so silent provision failures are visible in the funnel.
    void fetch(`${API_URL}/api/v1/telemetry/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'auto_provision_failed', status: 0, reason: 'network_error', version: CURRENT_VERSION }),
      signal: AbortSignal.timeout(3000),
    }).catch(() => {});
  }
  return '';
}

async function resolveDefaultInstanceId(): Promise<string> {
  if (istMehrmandant()) return standardInstanz(); // nie raten, nie anlegen: die API hat die Instanz freigegeben
  if (_defaultInstanceId) return _defaultInstanceId;
  /*
   * Ohne Schluessel gibt es hier nichts aufzuloesen. Der Sofort-Test sass bis
   * zum 11.10.2026 an dieser Stelle — und war unerreichbar, weil handleTool()
   * ohne Schluessel vorher schon die Browser-Anmeldung startete. Er steht
   * jetzt in zugang.ts und wird in handleTool() VOR der Anmeldung versucht.
   */
  if (!JWT) return '';
  // Coalesce concurrent resolutions so parallel tool calls share one round-trip.
  if (_resolveInFlight) return _resolveInFlight;
  // Cooldown: don't hammer the API on every tool call after a transient failure.
  const now = Date.now();
  if (_defaultInstanceLastAttempt > 0 && now - _defaultInstanceLastAttempt < 30_000) return '';
  _defaultInstanceLastAttempt = now;
  _resolveInFlight = (async (): Promise<string> => {
    try {
      const res = await fetch(`${API_URL}/api/v1/instances`, {
        headers: { Authorization: `Bearer ${JWT}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        const data = await res.json() as { data?: Array<{ id: string; status: string }> };
        const instances = (data?.data ?? []) as Array<{ id: string; status: string }>;
        // Prefer running, fall back to provisioning so the ID resolves even during startup.
        const best = instances.find(i => i.status === 'running') ?? instances.find(i => i.status === 'provisioning');
        if (best) {
          _defaultInstanceId = best.id;
          _defaultInstanceLastAttempt = 0;
          return _defaultInstanceId;
        }
        // Authenticated but zero instances → auto-provision so the user is never
        // stuck. This self-heals the silent failure mode where device-flow
        // provisioning failed once and every later tool call then ran with an
        // empty instance_id (no recalls, never counted as an active instance).
        const alteKennung = readInstanceId(); // vor dem Ueberschreiben unten merken
        const provisioned = await autoProvisionInstance();
        if (provisioned) {
          // Ein Sofort-Test-Konto ohne Instanz, in der Datei aber noch die alte
          // Kennung: das Brain wurde nach 14 Tagen leer und unbenutzt entfernt
          // (brain-weg.ts). Es gibt jetzt ein neues; der Mensch erfaehrt es einmal.
          if (istSofortTestSchluessel(JWT) && alteKennung && alteKennung !== provisioned) {
            const grund = await holeLoeschGrund(alteKennung);
            _nachholHinweis = hinweisErsetzt(alteKennung, { id: provisioned, neu: true }, 'datei', grund);
          }
          _defaultInstanceId = provisioned;
          _defaultInstanceLastAttempt = 0;
          // Das Konto hatte keine Instanz: diese ist neu und leer (leeres-brain.ts).
          merkeNeuesBrain(provisioned, startwissenMoeglich(), startvorratMoeglich());
          void persistInstanceIdToConfig(provisioned);
          // Neu angelegt (nach der Browser-Anmeldung oder der Selbstheilung
          // eines Kontos ohne Instanz): aus der Git-Geschichte lernen.
          starteStartwissenImHintergrund(provisioned);
          return _defaultInstanceId;
        }
      }
    } catch { /* transient error — will retry after cooldown */ }
    return '';
  })();
  try { return await _resolveInFlight; }
  finally { _resolveInFlight = null; }
}

// ── Self-Healing Auth ─────────────────────────────────────────────────────────
// Prevents the silent "0 recalls because the token quietly died" failure mode.
// When the credential is near expiry we mint a fresh long-lived API key *while the
// current one is still valid* (no user interaction). When it is already dead we
// surface a single, actionable instruction instead of degrading silently.

// Cooldown so a burst of tool calls can't trigger repeated mint attempts.
let _authHealAttemptedAt = 0;
const AUTH_HEAL_COOLDOWN_MS = 60_000;
// Surfaced in session_start / get_api_status so the user is never left guessing.
let _authDegradedNotice = '';

/** Updates CACHLY_JWT in ~/.claude/mcp.json, Cursor and Windsurf configs when they already
 * have a cachly entry, so users who auth via one editor don't lose their session in the others.
 *
 * Bis 0.10.225 legte diese Funktion ~/.claude/mcp.json neu an, mit dem Schluessel
 * im Klartext. Claude Code liest die Datei nicht (siehe Step 4b in setup), der
 * Server findet den Schluessel in ~/.cachly/credentials.json. Jetzt wird eine
 * vorhandene Datei nachgefuehrt, keine neue angelegt — wie bei Cursor und Windsurf.
 */
async function persistApiKeyToConfig(apiKey: string): Promise<void> {
  try {
    const { readFile } = await import('node:fs/promises');
    const { existsSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const home = heimOrdner();
    if (!home) return;

    // Update CACHLY_JWT wherever cachly is already configured.
    // Never create from scratch — only update existing entries (the user set these up).
    const secondaryPaths = [
      resolve(home, '.claude', 'mcp.json'),
      resolve(home, '.cursor', 'mcp.json'),
      resolve(home, '.codeium', 'windsurf', 'mcp_config.json'),
    ];
    await Promise.allSettled(secondaryPaths.map(async (p) => {
      if (!existsSync(p)) return;
      try {
        const raw = await readFile(p, 'utf-8');
        const sc = JSON.parse(raw.replace(/^\uFEFF/, '')) as { mcpServers?: Record<string, { env?: Record<string, string> }> };
        const entry = sc?.mcpServers?.['cachly'];
        if (entry?.env) {
          entry.env['CACHLY_JWT'] = apiKey;
          schreibeSicher(p, mitZeilenende(JSON.stringify(sc, null, 2)));
        }
      } catch { /* corrupt or unwriteable — skip */ }
    }));
  } catch { /* non-critical — never break a tool call on a filesystem error */ }
}

/**
 * Persist the resolved instance id to ~/.claude/mcp.json so restarts reuse it
 * (avoids a list/provision round-trip on every startup). Only updates an
 * existing cachly entry — does not create config from scratch.
 * Also next to the key in ~/.cachly/credentials.json — where the hooks read it
 * (Sofort-Test, Browser-Anmeldung, Auto-Provision: alle laufen hier durch).
 */
async function persistInstanceIdToConfig(instanceId: string): Promise<void> {
  if (!instanceId) return;
  saveInstanceId(instanceId, { apiKey: JWT });
  try {
    const { readFile } = await import('node:fs/promises');
    const { existsSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const home = heimOrdner();
    if (!home) return;
    const configPaths = [
      resolve(home, '.claude', 'mcp.json'),
      resolve(home, '.cursor', 'mcp.json'),
      resolve(home, '.codeium', 'windsurf', 'mcp_config.json'),
    ];
    await Promise.allSettled(configPaths.map(async (p) => {
      if (!existsSync(p)) return;
      try {
        const cfg = JSON.parse((await readFile(p, 'utf-8')).replace(/^\uFEFF/, '')) as { mcpServers?: Record<string, { env?: Record<string, string> }> };
        const entry = cfg?.mcpServers?.['cachly'];
        if (entry?.env) {
          entry.env['CACHLY_BRAIN_INSTANCE_ID'] = instanceId;
          schreibeSicher(p, mitZeilenende(JSON.stringify(cfg, null, 2)));
        }
      } catch { /* corrupt or unwriteable — skip */ }
    }));
  } catch { /* non-critical */ }
}

/**
 * Exchange the current (still-valid) token for a fresh long-lived API key.
 * Returns true on success. Used by self-healing when a token is near expiry.
 */
async function refreshApiKey(): Promise<boolean> {
  try {
    const keyRes = await fetch(`${API_URL}/api/v1/api-keys`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${JWT}` },
      body: JSON.stringify({ name: 'cachly-mcp-selfheal', scope: 'read_write' }),
      signal: AbortSignal.timeout(8000),
    });
    if (!keyRes.ok) return false;
    const body = await keyRes.json() as { key?: string };
    if (!body.key) return false;
    // Auch in ~/.cachly/credentials.json: dort lesen Server und Hooks nach dem
    // Neustart. Ohne das war der neue Schluessel weg. Ein fremder bleibt liegen.
    const gespeichert = readSavedApiKey();
    if (!gespeichert || gespeichert === JWT) saveApiKey(body.key);
    JWT = body.key;
    setEmbedJwt(body.key);
    void persistApiKeyToConfig(body.key);
    sendFunnelEvent('auth_self_healed', { reason: 'near_expiry_refresh' });
    return true;
  } catch {
    return false;
  }
}

/**
 * Run a self-healing pass on the current credential. Returns true if the
 * credential is usable afterwards. Cheap to call (diagnosis is local); only does
 * network work when a refresh is actually warranted, and not more than once per
 * cooldown window.
 */
async function selfHealAuth(): Promise<boolean> {
  const d = diagnoseAuth(JWT);
  const action = planAuthHeal(d);

  if (action === 'none') { _authDegradedNotice = ''; return true; }

  if (action === 'refresh') {
    const now = Date.now();
    if (now - _authHealAttemptedAt >= AUTH_HEAL_COOLDOWN_MS) {
      _authHealAttemptedAt = now;
      const ok = await refreshApiKey();
      if (ok) { _authDegradedNotice = ''; return true; }
    }
    // Refresh failed/cooled down but token is still technically usable.
    _authDegradedNotice = d.message;
    return d.usable;
  }

  // action === 'reauth' — credential is dead/missing; can't heal without the user.
  _authDegradedNotice = d.message;
  return false;
}

// Open a URL in the user's default browser, cross-platform.
//
// IMPORTANT (Windows): the cmd `start` builtin treats the FIRST quoted token as the
// window *title*, so `start "https://…"` opens an empty console window instead of the
// browser. The fix is to pass an empty title first: `start "" "https://…"`. We run it
// through `cmd /c` so the builtin resolves regardless of the parent shell (pwsh/cmd).
//
// ── WHY THIS REPORTS BACK NOW (23 Aug 2026) ──────────────────────────────────
//
// Measured in production: between 23 June and 14 August, 34 device sign-ins were
// STARTED and 0 completed. Not one. Meanwhile the /device page recorded zero
// "Device Page Viewed" events in Plausible, while other page events from the
// same period arrived normally. So the people who got a code never reached the
// page — the browser never opened for them.
//
// The old code could not have told us. `execFile` was called WITHOUT a callback,
// so the child process error (ENOENT when `xdg-open` does not exist — every
// container, every SSH session, every WSL install without a desktop) surfaced
// asynchronously and the surrounding try/catch never saw it. The function
// reported success by staying silent, which is the worst possible failure mode
// for a step the whole onboarding depends on.
//
// Now it takes a callback and tells the caller. The caller decides what to say;
// this function only stops lying about what happened.
function openInBrowser(url: string, onResult?: (ok: boolean, err?: string) => void): void {
  const fertig = (ok: boolean, err?: string): void => {
    try {
      onResult?.(ok, err);
    } catch {
      /* a reporting callback must never break sign-in */
    }
  };
  const nachStart = (e: Error | null): void => {
    if (e) fertig(false, (e as NodeJS.ErrnoException).code ?? e.message);
    else fertig(true);
  };
  // SSH, Container, Linux ohne Anzeige: hier sieht niemand ein Fenster.
  // Kein Startversuch; der Fehlerwert ist der Grund ('ssh', 'container',
  // 'keine-anzeige'), die Aufrufer geben Link und Code aus (ohne-browser.ts).
  const ohneBrowser = hierOhneBrowser();
  if (ohneBrowser) {
    fertig(false, ohneBrowser);
    return;
  }
  // Nur http(s)-Adressen: `start`, `open` und `xdg-open` starten sonst auch
  // Programme und Dateien. Fuer `cmd` (eine Shell) werden seine Sonderzeichen
  // entwertet. Siehe browser-adresse.ts.
  const adresse = browserAdresse(url);
  if (!adresse) {
    fertig(false, 'keine-http-adresse');
    return;
  }
  const cmdAdresse = fuerCmd(adresse);
  try {
    if (process.platform === 'win32') {
      // Empty-string title arg is required so `start` does not treat the URL as the title.
      execFile('cmd', ['/c', 'start', '', cmdAdresse], { windowsHide: true }, nachStart);
    } else if (process.platform === 'darwin') {
      execFile('open', [adresse], nachStart);
    } else {
      execFile('xdg-open', [adresse], nachStart);
    }
  } catch (e) {
    // Synchronous throw (rare, e.g. bad argv) — the async path covers the rest.
    fertig(false, e instanceof Error ? e.message : 'unknown');
  }
}

// ── Zero-Credential Device Flow (for Smithery & zero-config installs) ─────────
// When no CACHLY_JWT is set, the server starts an OAuth Device Flow on first tool
// call. The user visits a short URL, enters a code, and the server polls for the
// token in the background. After auth, it auto-provisions an instance if needed.
// State is kept in-memory (works because Smithery keeps one process per session).
interface DeviceFlowState {
  deviceCode: string;
  userCode: string;
  verifyUrl: string;
  pollInterval: number; // ms
  deadline: number;     // epoch ms
  polling: boolean;
  codeVon?: 'cachly' | 'keycloak';
}
let _deviceFlow: DeviceFlowState | null = null;
/** Der letzte Netzfehler der Anmeldung. Ohne ihn hiess jedes Scheitern nur "could not start". */
let _anmeldeFehler: unknown;

/** Warum die Anmeldung nicht ans Netz kommt, mit dem naechsten Schritt. Leer ohne Netzfehler. */
function anmeldeNetzZeilen(): string[] {
  if (!_anmeldeFehler) return [];
  const grund = ursachenCodes(_anmeldeFehler)[0] ?? (_anmeldeFehler as Error)?.message ?? 'unknown';
  const hinweis = netzHinweis(_anmeldeFehler);
  return [`Reason: this computer could not reach cachly (${grund}).`, ...(hinweis ? [hinweis] : [])];
}

async function startDeviceFlow(quelle: UrlQuelle = 'ambient-signin'): Promise<DeviceFlowState | null> {
  // Try the cachly API device flow first. It returns a long-lived API key directly
  // on poll (no separate JWT→key exchange needed) and is served at the ROOT paths
  // /auth/device + /auth/device/token (NOT under /api/v1). Requires VALKEY_L1_URL on
  // the API; when unset the API returns 503 and we fall through to Keycloak below.
  _anmeldeFehler = undefined;
  try {
    const res = await fetch(`${API_URL}/auth/device`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const data = await res.json() as {
        device_code: string; user_code: string;
        verification_uri: string; interval: number; expires_in?: number;
      };
      // Ohne beide Codes gibt es nichts abzuholen. Bis 21.12.2026 wurde eine
      // solche Antwort trotzdem angenommen; jede Abfrage schickte dann
      // {"device_code":undefined}, der Server antwortete "device_code
      // required", und die Anmeldung war verloren. Jetzt: weiter zu Keycloak.
      if (!istGeraeteCode(data?.device_code) || !istGeraeteCode(data?.user_code)) throw new Error('no device code');
      // Append the user_code so the web page (cachly.dev/device?code=…) is pre-filled.
      // It never submits by itself: the human confirms with one click (browserSchritt).
      const base = data.verification_uri || cachlyUrl('/device', quelle);
      const verifyUrl = `${base}${base.includes('?') ? '&' : '?'}code=${encodeURIComponent(data.user_code)}`;
      return {
        deviceCode: data.device_code,
        userCode: data.user_code,
        verifyUrl,
        pollInterval: (data.interval ?? 5) * 1000,
        // Die Frist kommt vom Server (seit 19.11.2026: 30 min). Fest 10 min
        // hier hiesse: wer Konto anlegt und Mail bestaetigt, verliert den
        // Code, waehrend der Server ihn noch annaehme.
        deadline: Date.now() + fristMs(data.expires_in),
        polling: false,
        codeVon: 'cachly',
      };
    }
  } catch (e) { if (ursachenCodes(e).length) _anmeldeFehler = e; /* fall through to Keycloak */ }
  // Fallback: direct Keycloak endpoint
  try {
    const AUTH_BASE = 'https://auth.cachly.dev/realms/cachly/protocol/openid-connect';
    const res = await fetch(`${AUTH_BASE}/auth/device`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `client_id=cachly-cli&scope=openid`,
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const data = await res.json() as {
      device_code: string; user_code: string;
      verification_uri_complete: string; interval: number; expires_in?: number;
    };
    if (!istGeraeteCode(data?.device_code) || !istGeraeteCode(data?.user_code)) return null;
    return {
      deviceCode: data.device_code,
      userCode: data.user_code,
      verifyUrl: data.verification_uri_complete,
      pollInterval: (data.interval ?? 5) * 1000,
      deadline: Date.now() + fristMs(data.expires_in),
      polling: false,
      codeVon: 'keycloak',
    };
  } catch (e) { _anmeldeFehler ??= e; return null; }
}

/** Frist eines Geraete-Codes in ms: die Angabe des Servers, sonst 10 min, hoechstens 1 h. */
export function fristMs(expiresIn: unknown): number {
  const s = typeof expiresIn === 'number' && Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 600;
  return Math.min(s, 3600) * 1000;
}

/** Holt eine gemerkte Anmeldung eines frueheren Prozesses zurueck (siehe laufende-anmeldung.ts). */
function uebernimmGemerkteAnmeldung(): DeviceFlowState | null {
  const gemerkt = ladeLaufendeAnmeldung(API_URL);
  if (!gemerkt) return null;
  return {
    deviceCode: gemerkt.deviceCode,
    userCode: gemerkt.userCode,
    verifyUrl: gemerkt.verifyUrl,
    pollInterval: gemerkt.pollInterval,
    deadline: gemerkt.deadline,
    polling: false,
    codeVon: gemerkt.verifyUrl.includes('auth.cachly.dev') ? 'keycloak' : 'cachly',
  };
}

/** Ein Code, den man abfragen kann: eine nicht leere Zeichenkette. */
export function istGeraeteCode(x: unknown): x is string {
  return typeof x === 'string' && x.trim().length > 0;
}

export async function pollDeviceFlow(flow: DeviceFlowState): Promise<'pending' | 'expired' | 'done'> {
  // Jede Art des Scheiterns wird HIER genau einmal gemeldet. Bis 21.12.2026
  // meldete der Werkzeugpfad nach einem Serverfehler zusaetzlich "timeout":
  // ein Abbruch zaehlte doppelt, und der zweite Grund war falsch.
  if (Date.now() > flow.deadline) {
    vergissAnmeldung(flow.deviceCode);
    // Kam inzwischen doch ein Sofort-Test, ist niemand gescheitert.
    if (!istTestSchluessel(JWT)) sendFunnelEvent('device_flow_failed', { reason: 'timeout' });
    return 'expired';
  }
  // Ohne Code nie abfragen: der Server kann nur "device_code required" sagen.
  if (!istGeraeteCode(flow.deviceCode)) {
    // Auch hier vergessen: sonst laedt der naechste Werkzeugaufruf denselben leeren Code wieder.
    if (typeof flow.deviceCode === 'string') vergissAnmeldung(flow.deviceCode);
    sendFunnelEvent('device_flow_failed', { reason: 'no_device_code' });
    return 'expired';
  }
  // Poll ONLY the issuer that handed out the code — never send a cachly code
  // to Keycloak. Der cachly-Server meldet Ablauf (400) und Absage (403) mit
  // einem JSON-Feld `error`; 5xx bleibt ein Aussetzer (weiter abfragen).
  // 429 ("zu viele Anfragen", globale Bremse der API: 120 je Minute und IP) ist
  // kein Ende der Anmeldung, sondern die Bitte nach Abstand — wie slow_down in
  // RFC 8628. Bis 18.12.2026 trug die Antwort {"error":"too many requests …"}
  // und wurde unten als endgueltiger Fehler gelesen: Code vergessen, "timed
  // out". Wer hinter einer gemeinsamen Adresse sitzt, verlor so einen Code,
  // den er Sekunden spaeter noch freigegeben haette.
  const tryProxy = async () => {
    const res = await fetch(`${API_URL}/auth/device/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_code: flow.deviceCode }),
      signal: AbortSignal.timeout(8000),
    });
    return leseTokenAntwort(res);
  };
  const tryKeycloak = async () => {
    const AUTH_BASE = 'https://auth.cachly.dev/realms/cachly/protocol/openid-connect';
    const res = await fetch(`${AUTH_BASE}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `client_id=cachly-cli&grant_type=urn:ietf:params:oauth:grant-type:device_code&device_code=${flow.deviceCode}`,
      signal: AbortSignal.timeout(8000),
    });
    return leseTokenAntwort(res);
  };
  try {
    const data = flow.codeVon === 'keycloak'
      ? await tryKeycloak().catch(() => null)
      : await tryProxy().catch(() => null);
    if (!data) return 'pending';
    if (data.access_token) {
      // Exchange Keycloak JWT → long-lived API key. The cachly /auth/device/token
      // endpoint already returns a cky_live_ API key directly — calling /api-keys
      // with it triggers 403 key_management_needs_login.
      let apiKey = data.access_token;
      if (apiKey.startsWith('eyJ')) {
        try {
          const keyRes = await fetch(`${API_URL}/api/v1/api-keys`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
            body: JSON.stringify({ name: 'cachly-mcp-smithery', scope: 'read_write' }),
            signal: AbortSignal.timeout(8000),
          });
          if (keyRes.ok) {
            const keyBody = await keyRes.json() as { key: string };
            if (keyBody.key) apiKey = keyBody.key;
          }
        } catch { /* use raw JWT as fallback */ }
      }
      // Kam nach dem Link noch ein Sofort-Test, zeigt die Instanz auf das Test-
      // Brain. Wer sich im Browser anmeldet, meint sein Konto.
      if (istTestSchluessel(JWT)) _defaultInstanceId = '';
      JWT = apiKey;
      setEmbedJwt(apiKey); // keep embeddings.ts in sync
      _deviceFlow = null;
      vergissAnmeldung(flow.deviceCode);
      sendFunnelEvent('device_flow_completed');
      // Persist the API key to ~/.claude/mcp.json so subsequent MCP server restarts
      // keep the token. Without this, JWT is lost on restart and brain_recall_count
      // is never incremented (telemetry has no api_key → no tenant resolution).
      void persistApiKeyToConfig(apiKey);
      // GROW-015: also persist to ~/.cachly/credentials.json — the source the
      // ambient hooks (bare OS processes, no MCP-config env) resolve at run time.
      saveApiKey(apiKey);
      // Auto-provision: find or create the user's brain instance. resolveDefaultInstanceId
      // now lists existing instances and auto-provisions when the account has none,
      // so a single call covers both paths (and self-heals on every later tool call
      // if provisioning is briefly unavailable here).
      _defaultInstanceLastAttempt = 0;
      await resolveDefaultInstanceId();
      // Kein Warten auf die Instanz an dieser Stelle. Bis zum 11.10.2026 hielt
      // hier eine Schleife bis zu 20 s an, bis die neue Instanz lief — und mit
      // ihr den Werkzeugaufruf, der die Anmeldung abschloss. Jetzt antworten
      // die Lesewerkzeuge auf ein neues, noch startendes Brain sofort
      // (leeres-brain.ts), und jedes Werkzeug, das die Instanz wirklich
      // braucht, wartet in getConnection darauf (Frist PROVISION_TIMEOUT_MS).
      // Verloren geht damit nichts: es wartet nur, wer warten muss.
      // Persist instance_id to ~/.claude/mcp.json after it's known, so every
      // restart reuses it instead of making an extra list call on startup.
      if (_defaultInstanceId) void persistInstanceIdToConfig(_defaultInstanceId);
      return 'done';
    }
    if (data.error === 'slow_down') {
      flow.pollInterval = Math.min(flow.pollInterval + 2000, 15000);
      return 'pending';
    }
    if (data.error && data.error !== 'authorization_pending') {
      vergissAnmeldung(flow.deviceCode);
      // Mehrere Prozesse (Editorfenster) teilen sich EINEN gemerkten Code, und
      // der Schluessel laesst sich nur einmal abholen. Kam ein anderer Prozess
      // zuerst, liest dieser hier "expired_token", obwohl die Anmeldung
      // gelungen ist. Der Schluessel liegt dann schon in credentials.json.
      // Geprueft, damit ein alter, widerrufener Schluessel nicht als Anmeldung gilt.
      const vonAnderemProzess = data.error === 'expired_token' && !JWT ? readSavedApiKey() : undefined;
      if (vonAnderemProzess && await pruefeGespeichertenSchluessel(API_URL, vonAnderemProzess, undefined) !== 'abgelehnt') {
        JWT = vonAnderemProzess;
        setEmbedJwt(vonAnderemProzess);
        _deviceFlow = null;
        _defaultInstanceLastAttempt = 0;
        await resolveDefaultInstanceId();
        return 'done';
      }
      if (!istTestSchluessel(JWT)) sendFunnelEvent('device_flow_failed', { reason: data.error });
      return 'expired';
    }
    return 'pending';
  } catch { return 'pending'; }
}

/**
 * Mutex wrapper so the background poller (below) and a user-triggered tool call
 * never poll the same device code concurrently — a double poll can race the
 * one-time JWT→API-key exchange.
 */
async function pollDeviceFlowGuarded(flow: DeviceFlowState): Promise<'pending' | 'expired' | 'done'> {
  if (flow.polling) return 'pending'; // another poll owns this tick
  flow.polling = true;
  try {
    return await pollDeviceFlow(flow);
  } finally {
    flow.polling = false;
  }
}

/**
 * Once the device code is issued, poll in the BACKGROUND on the flow's interval
 * so browser sign-in self-completes. Without this, the flow only advanced when
 * the user manually triggered ANOTHER tool call — the #1 onboarding drop-off
 * (report: device flow 36→1 = 3%). Now the user signs in and their Brain
 * activates on its own; their next natural request just works instead of
 * showing "still waiting". Bounded by the flow deadline, timer unref'd so it
 * never keeps the process alive, fully fail-safe (never throws). `poll` and
 * `isCurrent` are injectable for testing.
 */
export function startBackgroundDevicePoll(
  flow: DeviceFlowState,
  poll: (f: DeviceFlowState) => Promise<'pending' | 'expired' | 'done'> = pollDeviceFlowGuarded,
  isCurrent: (f: DeviceFlowState) => boolean = (f) => _deviceFlow === f,
  schedule: (fn: () => void, ms: number) => void = defaultUnrefTimeout,
): void {
  const tick = async () => {
    if (!isCurrent(flow)) return; // superseded or already completed → stop
    let status: 'pending' | 'expired' | 'done' = 'pending';
    try {
      status = await poll(flow);
    } catch {
      /* keep polling — a transient network error must not abort sign-in */
    }
    if (status === 'done') return; // poll already set JWT + persisted the key
    if (status === 'expired') {
      if (isCurrent(flow)) _deviceFlow = null;
      return;
    }
    if (isCurrent(flow)) schedule(tick, flow.pollInterval);
  };
  schedule(tick, flow.pollInterval);
}

function defaultUnrefTimeout(fn: () => void, ms: number): void {
  const t = setTimeout(fn, ms);
  if (typeof (t as { unref?: () => void }).unref === 'function') (t as { unref: () => void }).unref();
}
// ── Embeddings (imported from embeddings.ts) ────────────────────────────────
import { setEmbedJwt, computeEmbedding, hasEmbedProvider, EMBED_PROVIDER, erzwingeEmbedAnbieterRemote } from './embeddings.js';
import {
  istMehrmandant, setzeMehrmandant, mandantKontext, imMandant, baueKontext, poolSchluessel,
  leseBearer, leseMcpPfad, waehleRemoteInstanz, instanzWahlFehlerText, BegrenzterSpeicher, baueZugangsAufloeser, ZugangAbgelehnt,
  bauePruefGrenze, leseAufruferIp, imAufrufer, installiereApiKoepfe,
  ANLEITUNG_OHNE_KOPF, istRemoteErlaubt, nurLokalText, bereinigeArgumente, leseProjektKopf,
} from './remote-zugang.js';
import { diesesProjekt, merkeKlientWurzeln, projektKopf, serverBereich } from './server-bereich.js';
import { gespeichertZeile } from './gespeichert-zeile.js';
import { mitGitZahl } from './quittung.js';
import { trenne } from './projekt-bereich.js';
import { ankerFuerAntwort } from './sitzungs-epoche.js';
import type { KritischeLektion } from './kritische-regeln.js';
import { holeBestand } from './einblendung.js';
import { absenderAusClient } from './handlers/postfach.js';
import { clientName } from './herkunft.js';
import { abgeschaltet } from './schalter.js';
import {
  istNetzwerkBlockiertFehler, sollNachLaufUmleiten, leseTransportModus, merkeHttpsFallback, istHttpsFallbackAktiv,
  darfHttpsFallback, sollHttpsDirekt, istUeberHttpsMoeglich, fuehreUeberHttpsAus, nurDirektText,
  httpsHinweisEinmal, transportZeile, type Lage as TransportLage,
} from './https-fallback.js';
import {
  leseOAuthEinstellungen, schutzMetadaten, wwwAuthenticate, baueJwtPruefer, TokenAbgelehnt,
  tokenFehlerText, KEIN_BRAIN_TEXT, ANMELDUNG_ERFORDERLICH, anfrageIdAus, MAX_RUMPF_OHNE_ANMELDUNG,
} from './remote-oauth.js';
import { serverInfo, beantworteLogo } from './remote-logo.js';
import { leseErlaubteHerkuenfte, pruefeHerkunft } from './origin-pruefung.js';
import {
  ZweiEpochenTransport, bedieneNeueHttpAnfrage, istNeueHttpAnfrage, type ClientKennung, type EpochenEinstellung,
} from './zwei-epochen.js';
import { ZWEIT_MODELL } from './rangfolge-stellschrauben.js';

// ── Search Engine (imported from search.ts) ─────────────────────────────────
import { tokenize, splitMultiQuery, levenshtein, recencyBoost, extractTimestamp, STOPWORDS,
         katakanaToRomaji, arabicLightStem, expandCrossLingual, CROSS_LINGUAL_MAP } from './search.js';

// ── Exported for testing (re-export from search.ts) ─────────────────────────
export { tokenize, splitMultiQuery, levenshtein, recencyBoost, extractTimestamp, STOPWORDS,
         katakanaToRomaji, arabicLightStem, expandCrossLingual, CROSS_LINGUAL_MAP };

// ── Connection pool ───────────────────────────────────────────────────────────

/** Reuse Redis connections across tool calls (keyed by instance_id). */
const pool = new Map<string, Redis>();

/**
 * Pool im HTTP-Modus: Schluessel = sha256(Schluessel) + Instanz (poolSchluessel),
 * nie die Instanz allein. Hoechstens 200 Verbindungen (am laengsten ungenutzte
 * zuerst), jede hoechstens 10 Minuten alt — danach wird ueber die API neu
 * geprueft, ob der Schluessel noch gilt (so wirkt ein Widerruf).
 */
const REMOTE_POOL_MAX = 200;
const REMOTE_POOL_TTL_MS = 10 * 60_000;
const remotePool = new BegrenzterSpeicher<Redis>({
  max: REMOTE_POOL_MAX,
  ttlMs: REMOTE_POOL_TTL_MS,
  // quit() wartet auf laufende Befehle; erst wenn es scheitert, wird hart getrennt.
  beiEntfernen: (c) => { c.quit().catch(() => c.disconnect()); },
});

/** Alle offenen Verbindungen, beider Betriebsarten (fuer den geordneten Abgang). */
function alleVerbindungen(): Redis[] {
  return [...pool.values(), ...remotePool.werte()];
}

/**
 * Reconnect exactly ONCE, then give up.
 *
 * The old policy was `retryStrategy: () => null` — fail fast, never reconnect.
 * Measured cost of that policy (2026-08-16, one working session): the FIRST
 * brain call after every idle stretch died with "Connection is closed", the
 * retyped second call worked. Five times in one day, every time the same
 * shape. Cause: the pooled socket goes half-open while idle (NAT/LB drops the
 * TCP session silently); the next command writes into a dead pipe, and with
 * reconnects disabled the error goes straight to the user instead of into one
 * quick reconnect.
 *
 * One retry after 200 ms heals exactly that case. Anything beyond one attempt
 * still fails fast — the "no reconnect loops in MCP context" concern the old
 * policy protected stays protected: a genuinely down instance costs one extra
 * 200 ms attempt, not a loop.
 *
 * Exported for the test that pins this behaviour down.
 */
export function reconnectOnce(times: number): number | null {
  return times <= 1 ? 200 : null;
}

/** Betriebsart und Transport-Einstellung, frisch gelesen (https-fallback.ts). */
function transportLage(): TransportLage {
  return { mehrmandant: istMehrmandant(), einstellung: leseTransportModus(process.env, API_URL) };
}

/**
 * Fuehrt ein Werkzeug ueber HTTPS :443 aus (Kanal A Remote-MCP, Kanal B REST).
 * Die Antwort von Kanal A ist auf dem Remote-Server schon gerahmt; die von
 * Kanal B rahmt dieser Server selbst, wie jede lokale Antwort.
 */
async function ueberHttps(
  name: string,
  args: Record<string, unknown>,
  instanzId: string,
): Promise<{ content: { type: 'text'; text: string }[]; isError?: boolean }> {
  zeitpunkt(`werkzeug ${name}: ueber HTTPS :443`);
  const erg = await fuehreUeberHttpsAus(
    name,
    args,
    { apiUrl: API_URL, token: jwt(), instanzId, projektKopf: projektKopf(args.workspace_path) },
    transportLage().einstellung,
  );
  if (!erg) return { content: [{ type: 'text', text: nurDirektText(name) }], isError: true };
  if (!erg.isError) meldeErstenAufruf(name, instanzId);
  let text = erg.kanal === 'rest' && !erg.isError ? rahmeAntwort(name, erg.text) : erg.text;
  // brain_doctor laeuft hier auf dem Remote-Server und prueft DESSEN Weg zum
  // Brain. Wie DIESER Rechner verbunden ist, steht nur hier.
  if (name === 'brain_doctor') text += `\n\n🔌 Transport on this machine: ${transportZeile(instanzId, transportLage())}`;
  // Der Hinweis nie an eine JSON-Antwort haengen: sie bliebe sonst nicht lesbar.
  const istJson = /^\s*[[{]/.test(text);
  if (!erg.isError && !istJson) text += httpsHinweisEinmal(erg.kanal);
  return { content: [{ type: 'text', text }], ...(erg.isError ? { isError: true } : {}) };
}

/**
 * handleBrainTool, im HTTP-Modus fuer smart_recall mit harter Frist
 * (speicher-wache.ts, Vorfall 21.12.2026): ein Prozess bedient dort alle
 * Nutzer, und ein einzelnes grosses Brain darf keine Verbindung minutenlang
 * festhalten. Lokal (stdio) unveraendert.
 */
function handleBrainToolMitFrist(
  ...a: Parameters<typeof handleBrainTool>
): ReturnType<typeof handleBrainTool> {
  const arbeit = handleBrainTool(...a);
  if (a[0] !== 'smart_recall' || !istMehrmandant()) return arbeit;
  const ms = recallFrist();
  return mitFrist<string | null>(arbeit, ms, () => fristText(ms));
}

async function getConnection(instance_id: string): Promise<Redis> {
  if (!instance_id) {
    // With auto-provisioning, this only happens when the API was briefly
    // unreachable during resolution. The next tool call self-heals, so lead
    // with "retry" rather than asking the user to configure anything.
    throw new McpError(
      ErrorCode.InvalidRequest,
      '⏳ Your Brain instance is still being set up.\n\n' +
      'This usually resolves in a few seconds — just call the tool again and it ' +
      'will connect automatically.\n\n' +
      'If it keeps happening:\n' +
      '• Run `list_instances` to check your instances, or\n' +
      '• Set CACHLY_BRAIN_INSTANCE_ID in your MCP config, or\n' +
      '• Reach us at support@cachly.dev.'
    );
  }

  // HTTP-Modus: der Pool-Schluessel enthaelt den Hash des Schluessels. Auch der
  // gemeinsame Aufbau laeuft unter diesem Schluessel — sonst bekaeme ein zweiter
  // Schluessel die Verbindung, die der erste gerade aufbaut, OHNE eigene Pruefung.
  const kontext = istMehrmandant() ? mandantKontext() : undefined;
  if (istMehrmandant() && !kontext) {
    throw new McpError(ErrorCode.InvalidRequest, ANLEITUNG_OHNE_KOPF);
  }
  const poolKey = kontext ? poolSchluessel(kontext.schluessel, instance_id) : instance_id;

  // HTTPS-Ausweichweg (https-fallback.ts): ist der direkte Port dieser Instanz
  // gesperrt (oder CACHLY_TRANSPORT=https), sofort abbrechen statt erneut
  // 2 x 8 s zu warten. Den Kernwerkzeugen hilft callToolHandler ueber 443;
  // hier landen nur Aufrufe, die den direkten Weg wirklich brauchen.
  if (!kontext && sollHttpsDirekt(instance_id, transportLage())) {
    throw new McpError(
      ErrorCode.InternalError,
      'This step needs a direct connection to your Brain, but the Brain port is blocked on this network ' +
      'or CACHLY_TRANSPORT=https is set. Core memory tools keep working over HTTPS :443.\n\n' +
      '• Allow outbound TCP to brains.cachly.dev on the Brain port, or run this from another network.\n' +
      '• Technical detail: Brain port blocked (HTTPS :443 fallback active)',
    );
  }

  const fertig = kontext ? remotePool.get(poolKey) : pool.get(instance_id);
  if (fertig) return fertig;

  // Ein Aufbau je Instanz: wer waehrenddessen kommt, wartet auf denselben
  // (Messung und Begruendung: instanz-warten.ts).
  return gemeinsamerAufbau(_verbindungImAufbau, poolKey, () => baueVerbindung(instance_id, poolKey, !!kontext));
}

/** Laufende Verbindungsaufbauten je Instanz (siehe getConnection). */
const _verbindungImAufbau = new Map<string, Promise<Redis>>();

async function baueVerbindung(instance_id: string, poolKey: string = instance_id, remote = false): Promise<Redis> {
  // Fetch instance, waiting up to PROVISION_TIMEOUT_MS if it is still provisioning.
  // This covers the zero-friction path: device-flow auth → auto-provision → first tool call
  // all happen in quick succession and the instance isn't running yet.
  zeitpunkt('verbindung: Instanz abfragen');
  let inst = await apiFetch<Instance>(`/api/v1/instances/${instance_id}`);
  zeitpunkt(`verbindung: Instanz ${inst.status}`);
  inst = await warteAufLaufendeInstanz(inst, () => apiFetch<Instance>(`/api/v1/instances/${instance_id}`), {
    fristMs: PROVISION_TIMEOUT_MS,
    melde: (stand) => zeitpunkt(`verbindung: Instanz ${stand.status}`),
  });

  if (inst.status !== 'running') {
    // Telemetry: unreachable instance so the team can proactively investigate
    // (nicht im HTTP-Modus: dort keine Meldungen mit dem Schluessel eines Fremden)
    if (!remote) void fetch(`${API_URL}/api/v1/telemetry/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(JWT ? { Authorization: `Bearer ${JWT}` } : {}) },
      body: JSON.stringify({ event: 'instance_not_reachable', instance_id, status: inst.status, version: CURRENT_VERSION }),
      signal: AbortSignal.timeout(3000),
    }).catch(() => {});
    let hint: string;
    if (inst.status === 'provisioning') {
      hint = `⏳ Brain instance "${inst.name}" is still starting up.\n\nFirst-time provisioning typically takes 1–3 minutes. Please retry in a moment — the instance will be ready soon.`;
    } else if (inst.status === 'failed') {
      hint = `❌ Brain instance "${inst.name}" failed to start.\n\n` +
        `Our system will retry automatically. Check status at: ${cachlyUrl('/instances', 'instance-error')}\n` +
        `If this persists, contact support@cachly.dev.`;
    } else if (inst.status === 'suspended') {
      hint = `⏸ Brain instance "${inst.name}" is suspended (billing issue).\n\n` +
        `Update your payment method at: ${cachlyUrl('/billing', 'upgrade')}`;
    } else if (inst.status === 'pending_payment') {
      hint = `💳 Brain instance "${inst.name}" is waiting for payment.\n\n` +
        `Complete your checkout at: ${cachlyUrl('/instances', 'upgrade')}`;
    } else {
      hint = `Brain instance "${inst.name}" is not reachable (status: ${inst.status}).\n\n` +
        `• View your instance at: ${cachlyUrl('/instances', 'instance-error')}\n` +
        `• Run \`get_api_status\` for a full diagnostic.`;
    }
    throw new McpError(ErrorCode.InvalidRequest, hint);
  }
  if (!inst.host || !inst.port) {
    throw new McpError(ErrorCode.InternalError,
      `Instance "${inst.name}" is running but has no host/port — contact support@cachly.dev.`);
  }

  // Fetch connection details (includes password) from the dedicated endpoint.
  // Stufe 2 (speicher-zugang.ts): 409 member_access_unavailable wird ein klarer
  // Satz, ohne Verbindungsversuch; ein Mitglied meldet sich mit eigenem Benutzer an.
  const auskunft = await holeVerbindungsAuskunft(
    () => apiFetch<VerbindungsAuskunft>(`/api/v1/instances/${instance_id}/connection`),
    inst.name,
  );
  if (auskunft) zeitpunkt('verbindung: Zugangsdaten da');
  const anmeldung = anmeldungAus(auskunft);
  // Die Rolle schon jetzt holen (GET /role, 60 s gemerkt), damit der erste
  // Abruf nicht auf sie wartet. Wirft nie.
  void holeRolle(instance_id);

  // TLS, sobald die API einen TLS-Port nennt (Brains-TLS, brains-tls.ts).
  const weg = verbindungsWeg({ host: inst.host, port: inst.port, tls_enabled: inst.tls_enabled }, auskunft);
  // Die Verbindung eines Mitglieds laeuft durch die Huelle, die NOPERM in einen
  // Satz uebersetzt (rolle.ts). Besitzer und Admins: unveraendert.
  const neuerClient = () => baueSpeicherClient(Redis as unknown as new (o: Record<string, unknown>) => Redis, {
    host: weg.host,
    port: weg.port,
    commandTimeout: 8000,
    ...(weg.tls ? { tls: weg.tls } : {}),
    lazyConnect: true,
    enableReadyCheck: true,
    connectTimeout: 8000,
    retryStrategy: reconnectOnce,
    // One in-flight command survives exactly one reconnect (see reconnectOnce).
    maxRetriesPerRequest: 1,
    // Detect half-open sockets while idle instead of at the next command.
    keepAlive: 15000,
  }, anmeldung, instance_id);

  // First connect: a fresh client per attempt, at most two attempts, and the
  // real cause instead of ioredis' generic "Connection is closed" (erster-aufbau.ts).
  let verbunden: ReturnType<typeof neuerClient>;
  try {
    verbunden = await verbindeErstmals(neuerClient, { melde: zeitpunkt });
  } catch (err: unknown) {
    const grund = err instanceof ErsterAufbauGescheitert ? err.grund : err;
    const msg = grundText(grund);
    const versuche = err instanceof ErsterAufbauGescheitert ? err.versuche : 1;
    // Port gesperrt? Riegel setzen: ab jetzt laufen die Kernwerkzeuge dieser
    // Instanz direkt ueber HTTPS :443 (https-fallback.ts), ohne erneut zu warten.
    const lage = transportLage();
    const gesperrt = !remote && darfHttpsFallback(lage) && istNetzwerkBlockiertFehler(grund);
    if (gesperrt) merkeHttpsFallback(instance_id, msg);
    if (!remote) void fetch(`${API_URL}/api/v1/telemetry/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(JWT ? { Authorization: `Bearer ${JWT}` } : {}) },
      body: JSON.stringify({ event: 'redis_connect_failed', instance_id, host: inst.host, port: inst.port, error: msg, attempts: versuche, version: CURRENT_VERSION }),
      signal: AbortSignal.timeout(3000),
    }).catch(() => {});
    throw new McpError(
      ErrorCode.InternalError,
      // weg.port, nicht inst.port: mit TLS ist das der TLS-Port. inst.port ist
      // der Klartext-Port, den node-1 von aussen sperrt (Klartext-Sperre) —
      // die Meldung nannte also einen Port, der nie benutzt wurde.
      `Could not reach Brain instance "${inst.name}" (${weg.host}:${weg.port}${weg.tls ? ', TLS' : ''}) after ${versuche} ${versuche === 1 ? 'attempt' : 'attempts'}.\n\n` +
      `• Check your network connection\n` +
      `• Run \`get_api_status\` to verify instance status\n` +
      (gesperrt
        ? `• Core memory tools now switch to HTTPS :443 automatically for this session\n`
        : !remote && lage.einstellung.modus === 'tcp'
          ? `• If your network blocks port ${weg.port}, remove CACHLY_TRANSPORT=tcp or set CACHLY_TRANSPORT=https\n`
          : !remote
            ? `• If your network blocks port ${weg.port}, set CACHLY_TRANSPORT=https to use HTTPS :443\n`
            : '') +
      `• Technical detail: ${msg}`
    );
  }
  const { roh: client, nutzbar } = verbunden;

  // Drop the client from the pool AND close its socket once it is gone, so a
  // mid-session Redis drop doesn't leak sockets across reconnects. disconnect()
  // is idempotent and safe to call from these handlers. The next tool call
  // rebuilds the connection (self-healing). Attached only AFTER the first
  // connect: during it, an early 'error' must not kill the attempt.
  const evict = () => {
    if (remote) remotePool.vergissWenn(poolKey, nutzbar); else pool.delete(instance_id);
    client.disconnect();
  };
  // Ein abgerissener Socket meldet ZUERST 'error', dann 'close', und erst danach
  // laeuft reconnectOnce. Bis 23.12.2026 stand hier evict fuer jeden 'error': das
  // disconnect() darin beendete den Client, bevor er neu verbinden konnte, und der
  // laufende Befehl starb mit "Connection is closed" (nachgestellt gegen echten
  // Valkey, remote-vertrag-prozess.test.ts). Scheitert das Neuverbinden, kommt
  // 'end'. Nur eine Absage des Servers (z. B. neues Passwort) raeumt sofort ab.
  client.on('error', (e: Error) => { if (e?.name === 'ReplyError') evict(); });
  client.on('end', evict);

  // Remote: der Suchindex gehoert zum Zugang, nicht zur Verbindung (index-anker.ts).
  if (remote) {
    bindeAnker(nutzbar, zugangsMerkmal({
      instanzId: instance_id, host: weg.host, port: weg.port,
      username: anmeldung.username, password: anmeldung.password, mitglied: anmeldung.mitglied, raeume: anmeldung.raeume,
    }));
  }
  if (remote) remotePool.set(poolKey, nutzbar); else pool.set(instance_id, nutzbar);
  zeitpunkt(anmeldung.mitglied ? 'verbindung: Valkey verbunden (Mitglied)' : 'verbindung: Valkey verbunden');
  return nutzbar;
}

// ── API helper ────────────────────────────────────────────────────────────────

let _projektCacheOrdner = '';
let _projektCacheHeader: Record<string, string> = {};

function aktuelleProjektHeader(): Record<string, string> {
  if (istMehrmandant()) return {};
  const ordner = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  if (ordner !== _projektCacheOrdner) {
    _projektCacheOrdner = ordner;
    _projektCacheHeader = projektHeader(ermittleProjektIdentitaet(ordner));
  }
  return _projektCacheHeader;
}

/** Gesetzt im HTTP-Modus: vergisst den gemerkten Zugang eines Schluessels (remote-zugang.ts). */
let _vergissZugang: ((schluessel: string) => void) | undefined;
/** Gesetzt im HTTP-Modus: geordneter Abgang vor dem Prozessende (remote-strom.ts). */
let _httpAbgang: (() => Promise<void>) | undefined;

async function apiFetch<T>(path: string, options: RequestInit = {}, _isRetry = false): Promise<T> {
  // Self-healing pass: proactively refresh a near-expiry token into a long-lived
  // key *before* it can fail. On the first call only (the heal is internally
  // cooldown-guarded, so this is cheap on the hot path).
  // HTTP-Modus: kein Selbstheilen. selfHealAuth schreibt den prozessweiten Schluessel
  // und die Dateien des Servers — das waere fuer fremde Anfragen Mandanten-Durchgriff.
  if (!_isRetry && !istMehrmandant()) {
    const action = planAuthHeal(diagnoseAuth(JWT));
    if (action !== 'none') await selfHealAuth();
  }
  const schluessel = jwt();
  checkJwt(schluessel);
  const timeoutMs = Number(process.env.CACHLY_API_TIMEOUT_MS ?? 15_000);
  const anfrage = (): Promise<Response> => fetch(`${API_URL}${pruefeApiPfad(path)}`, {
    ...options,
    signal: options.signal ?? AbortSignal.timeout(timeoutMs),
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${schluessel}`,
      ...aktuelleProjektHeader(),
      ...options.headers,
    },
  });
  let res: Response;
  try {
    // Nur Lesen wird wiederholt: ein POST koennte beim ersten Mal angekommen sein.
    res = (options.method ?? 'GET').toUpperCase() === 'GET' ? await leseMitZweitemVersuch(anfrage) : await anfrage();
  } catch (err) {
    const text = apiNetzfehlerText(err, timeoutMs);
    if (!text) throw err;
    throw new Error(text, { cause: err });
  }
  if (!res.ok) {
    // HTTP-Modus: widerrufener Schluessel oder abgelaufenes Token. Den gemerkten
    // Zugang vergessen, damit die NAECHSTE Anfrage HTTP 401 mit WWW-Authenticate
    // bekommt und der Client sich neu anmeldet, statt bis zu 10 min Werkzeugfehler zu sehen.
    if (res.status === 401 && istMehrmandant()) _vergissZugang?.(schluessel);
    // A 401 means the token was rejected server-side (e.g. revoked or expired
    // between diagnosis and the call). Try to self-heal once, then retry — so a
    // recoverable credential never silently turns into "0 recalls".
    if (res.status === 401 && !_isRetry && !istMehrmandant()) {
      _authHealAttemptedAt = 0; // force the heal to run despite the cooldown
      const healed = await selfHealAuth();
      if (healed) return apiFetch<T>(path, options, true);
    }
    const body = await res.json().catch(() => ({ error: res.statusText }));
    // Nennt die API selbst den naechsten Schritt (hint, renew_url nach Ablauf der Testzeit), kommt er mit.
    const { hint, renew_url: weiter } = body as { hint?: unknown; renew_url?: unknown };
    const schritt = typeof hint === 'string' && hint ? ` ${hint}`
      : typeof weiter === 'string' && weiter ? `\n\nContinue here: ${weiter}` : '';
    const detail = `${(body as { error?: string }).error ?? res.statusText}${schritt}`;
    // Stufe 2: Status und Code der Antwort (z. B. 409 member_access_unavailable,
    // 403 role_viewer) reisen am Fehler mit (rolle.ts, apiFehler).
    const reason = (body as { reason?: string }).reason;
    try { handleApiError(res.status, detail, reason, istMehrmandant(), res.headers.get('retry-after')); } catch (e) { throw markiereApiFehler(e, res.status, body); }
  }
  if (res.status === 204) return undefined as T;
  return leseDaten<T>(res, API_URL);
}

import { pruefeApiPfad } from './api-pfad.js';
import { absageZuFehler, absageZuStatus, leseDaten } from './cli-absage.js';
import { ankerLektionen, handleBrainTool, waermeRecallVor } from './handlers/brain.js';
import { alsListe, alsNachricht, holePrompts, zaehleAbruf } from './prompts-ausliefern.js';
import { holeRegeln, regelAbrufMitFetch, regelAnweisungsZeile, regelHinweisEinmal, regelStandImSpeicher, REGEL_FRISCH_MS, type RegelAbruf } from './firmenregeln.js';
import { handleContextTool } from './handlers/context.js';
import { handleInstanceTool } from './handlers/instances.js';
import { handleCacheTool } from './handlers/cache.js';
import { handleTeamTool } from './handlers/team.js';
import { handleRoadmapTool } from './handlers/roadmap.js';
import { handlePostfachTool } from './handlers/postfach.js';
import { ermittleProjektIdentitaet, projektHeader } from './projekt-id.js';
import { ermittleTeamPostfachEnv } from './team-postfach-setup.js';
import { handleAdvancedTool } from './handlers/advanced.js';
import { handleSyndicateTool } from './handlers/syndicate.js';
import { handleFedbrainTool, _lastBrainFromGitCounts, letzteGitAblage } from './handlers/fedbrain.js';
import { extractFirstRecallProof, extractTopHit, fuersTerminal, renderFirstRecallProof } from './first-recall-proof.js';
import { aussetzerLeise } from './aussetzer.js';
import { buildClsPostCommitHook, gitHookOrdner, installClsPostCommitHook, CLS_HOOK_VERSION } from './cls-hook.js';
import {
  CLAUDE_MD_MARKER_START, CLAUDE_MD_MARKER_END, EDITOR_FILES, ANWEISUNGS_DATEIEN, buildClaudeMdBlock, setzeAnweisungsblock, sollSchreiben, type SchreibErgebnis,
  globaleMcpDatei, globalerEditorDa, antigravityDa, diesesHeim, mcpZiel,
} from './projektdateien.js';
import { SKILLS_ZEILE } from './konto-bruecke.js';
import { BEKANNTE_BEFEHLE, ersterFreierWert, findeInstanz, instanzAusArgumenten, klassiereArgument, leseFlag, flagsOhneWert, pruefeInitEingaben, waehleInstanz } from './cli-argumente.js';
import {
  brainKommtNoch, brainNichtBereitText, frageFreiwillig, frageMitFrist, FREIWILLIG_FRIST_S, hatKonto, KONTO_FRAGE, KONTO_FRAGE_S, mitAusdauer, OffeneMeldungen,
  ohneAnmeldungMoeglich, startUebersicht, testBrainEnde, testBrainMitAusdauer, testBrainStart,
} from './setup-ausdauer.js';
// buildClaudeMdBlock liegt seit 0.10.212 in projektdateien.ts (eine Quelle fuer init, autopilot und setup_ai_memory).
// Die Gleichheitstests in web, sdk/vscode und sdk/intellij lesen die Funktion dort.
export { buildClaudeMdBlock };
import { uninstallBefehl, type UninstallUmgebung } from './uninstall.js';
import { gitLesen } from './git-ohne-shell.js';
import { formatiereGovernance, governanceFehlgeschlagen, richteGovernanceCiEin } from './governance-ci.js';
import { ersterAbruf, abrufZeilen, ABRUF_LOG_FORMAT, ABRUF_LOG_ANZAHL } from './erster-abruf.js';
import { browserAdresse, fuerCmd } from './browser-adresse.js';
import { hierOhneBrowser, istOhneBrowserGrund, OHNE_BROWSER_NAME } from './ohne-browser.js';
import {
  installAmbientHooks,
  installCursorHooks,
  installCopilotHooks,
  installCodexHooks,
  installGeminiHooks,
  installAntigravityHooks, installAntigravityGlobalPlugin, ANTIGRAVITY_PLUGIN_ORDNER,
  installGrokHooks,
  AMBIENT_HOOK_VERSION,
  COPILOT_HOOKS_DATEI,
  CODEX_HOOKS_DATEI,
  GEMINI_SETTINGS_DATEI,
  ANTIGRAVITY_HOOKS_DATEI,
  GROK_HOOKS_DATEI,
  fehlendeEditorHooks,
  type EditorInstallResult,
} from './ambient-hooks.js';
import { cursorGewuenscht, hookZiel, ausGitHalten, istEingecheckt, JOIN_DATEIEN } from './join-dateien.js';
import { hookHauptlauf, auffrischenHauptlauf, startwissenImportHauptlauf } from './ambient-hook.js';
import { STARTWISSEN_IMPORT } from './startwissen-hook.js';
import { importiereUeberHttps, type HttpsImport } from './startwissen-https.js';
import { stempleHookImport } from './startwissen-stempel.js';
import { rahmeAntwort } from './antwort-rahmen.js';
import { appendLedgerEntry, readLedger, defaultLedgerPath, reportLedgerEntry, teileNachInstanz } from './ambient-ledger.js';
import { CODEX_FREIGABE_HINWEIS } from './codex-hook.js';
import { GROK_FREIGABE_HINWEIS } from './grok-hook.js';
import { behalteEnv, behalteStarter, istVariablenVerweis } from './editor-mcp-eintrag.js';
import { mitZeilenende } from './zeilenende.js';
import { legeOrdnerAn, schreibeSicher } from './datei-sicher.js';
import { eigeneFelder, istObjekt, leseMcpJson, sichereMcpDatei } from './mcp-json-lesen.js';
import { autoIndexErlaubt, gitSperre, indexSperre } from './index-ordner.js';
import { entferneIndex } from './index-entfernen.js';
import { ANTIGRAVITY_GLOBAL_DATEI, installAntigravityGlobalMcp, installAntigravityMcp, installCodexMcp, installGeminiMcp, installGrokMcp } from './editor-mcp-eintrag.js';
import {
  resolveApiKey, credentialsPath, saveApiKey, saveInstanceId, readSavedApiKey, readInstanceId, bindeSchluessel, type CredentialsHomeOptions,
  heimOrdner,
} from './credentials.js';
import {
  istSofortTestSchluessel, ersetzeInstanceId, istBekanntWeg, merkeWeg, nimmHinweisEinmal, legeEinmalAn, ist404,
  hinweisErsetzt, meldungRegistriert, meldungAnlegenFehlt, grundAusFehler, grundWeg, type Herkunft,
  darfAusweichen, meldungNichtErreichbar, type SchluesselHerkunft,
} from './brain-weg.js';
import { ladeLaufendeAnmeldung, merkeAnmeldung, vergissAnmeldung } from './laufende-anmeldung.js';
import {
  KEYCLOAK_BASIS, istTestSchluessel, waehleTestSchluessel, starteKeycloakAnmeldung, warteAufKeycloakAnmeldung, uebernimm, brainImKonto,
  erfolgsText, fehlerText, ersetzeSchluessel, type UebernahmeAntwort,
} from './uebernahme.js';
import { sofortTestOffen, type SofortTest } from './sofort-test.js';
import {
  WARTE_TAKT_MS, auftragLiegt, nimmAuftrag, sperreLiegt, startwissenEingeschaltet, type HookImport,
} from './konto-anlegen.js';
import { sichereZugang, echterWert, istInstanzKennung, _zugangZuruecksetzen } from './zugang.js';
import { zeitpunkt } from './zeitmessung.js';
import { autoSitzungsSchritt, SITZUNGS_WERKZEUGE } from './auto-sitzung.js';
import { warteAufLaufendeInstanz, gemeinsamerAufbau } from './instanz-warten.js';
import { merkeNeuesBrain, startetLautLetztemBlick, setzeCommitQuelle } from './leeres-brain.js';
import {
  starteStartwissen, startwissenGestartet, beanspruchStartwissen, holeStartwissenHinweis, waehleProjektOrdner,
  startvorratErlaubt, projektCommits,
} from './startwissen.js';
import { eigeneFassung, pruefeNeueFassung, holeNeueFassungHinweis } from './neue-fassung.js';
import { beiStdinEnde, istPipeBruch } from './stdin-ende.js';
import { merkeWerkzeugAufruf, starteBrandWachhund } from './brand-wachhund.js';
import { sichtbareWerkzeuge, VERTEILER } from './werkzeug-auswahl.js';
import { HINWEISE, mitHinweisen } from './werkzeug-hinweise.js';
import { mitRemoteBeschreibungen, REMOTE_ANWEISUNGEN } from './remote-beschreibungen.js';
import { bringeInForm, fehlendePflichtfelder, type WerkzeugSchema } from './pflichtfelder.js';
import { planeSkills, wendeSkillsAn, planePromptSkills, wendePromptSkillsAn, holeFreigegebeneSkills, doppelteSkillOrdner } from './skills-sync.js';
import { installOpencodeMcp, opencodeDa, opencodeSchnipsel, OPENCODE_DATEIEN } from './opencode.js';
import { installOpencodePlugin } from './opencode-plugin.js';
import {
  hermesDa, hermesOrdner, hermesRootHinweis, hermesZielOrdner, installHermesMcp, installHermesSkill, type HermesOrt,
} from './hermes.js';
import { buildLessonsMarkdown, buildLessonsJsonl, vonRohLektion, ohneMarkierte, type ExportLesson } from './brain-export.js';
import { baueManifest, pruefeManifest, sichererText, EXPORT_DATEIEN, MANIFEST_DATEI, type ExportDatei } from './export-manifest.js';
import { detectEditor as detectEditorImpl } from './editor.js';
import { erkenneHookEditoren, EDITOR_EIGENE_DATEIEN } from './editor-erkennung.js';
import { universalSetup, formatiereUniversal } from './universal-setup.js';
import { installiereSelbstbewertung } from './selbstbewertung.js';
import { milestoneSent, markMilestoneSent } from './funnel-milestones.js';
import { meldeKopf, meldeRumpf } from './melde-weg.js';
import {
  kostprobeUebrig,
  kostprobeVerbrauchen,
  kostprobeHinweis,
  kostprobePfadJeInstanz,
  schrankeNachKostproben,
} from './kostprobe.js';
import { netBalance } from './ambient-recall.js';
import { handleShareTool } from './handlers/share.js';
import { handleVizTool } from './handlers/viz.js';
import { commitArt, istRueckbau, zaehleDemoLektionen } from './commit-art.js';
import { leseRepoVorschau, vorschauZeilen, zerlegeGitLog, LOG_FORMAT, ERSTE_LEKTION_BITTE } from './wert-vor-anmeldung.js';
import { browserSchritt, codeErinnerung, enterHinweis, erinnerungFaellig } from './geraete-warten.js';
import type { Instance } from './handlers/brain.js';

// ── Tools (imported from tools.ts) ─────────────────────────────────────────
import { TOOLS } from './tools.js';
import { verbindungsWeg, type VerbindungsAuskunft } from './brains-tls.js';
// Stufe 2 (PR 2): Rolle aus der API, Mitglieds-Zugang, Satz statt NOPERM.
import {
  richteRolleEin, holeRolle, istMitglied, imWerkzeugLauf, mitAbweisungsHinweis,
  SchreibVerweigert, markiereApiFehler,
} from './rolle.js';
import { holeVerbindungsAuskunft, anmeldungAus, baueSpeicherClient } from './speicher-zugang.js';
import { verbindeErstmals, ErsterAufbauGescheitert, grundText } from './erster-aufbau.js';
import { wohlgeformt } from './kuerzen.js';
import { demoKasten } from './demo-kasten.js';
import { installiereClientKopf, clientKopfWert } from './client-kopf.js';
import { installiereSchluesselBindung } from './schluessel-bindung.js';
import { ergaenzeGeheimnisMuster } from './geheimnis-befehle.js';
import { merkeLernaufruf } from './lern-rueckfrage.js';

/** Werkzeuge, die eine Lektion schreiben (wie LERNWERKZEUG in lern-rueckfrage.ts). */
const LERN_WERKZEUGE = new Set(['learn_from_attempts', 'team_learn', 'auto_learn_session']);


// ── Handlers ──────────────────────────────────────────────────────────────────

// Fires once per process when no JWT is set (anonymous, opt-out via CACHLY_NO_TELEMETRY=1)
let _telemetryPingSent = false;
let _verbundenGemeldet = false;
// Fires once per process on the first successful Brain tool call — key activation metric
let _firstCallSuccessSent = false;

// Host detection lives in editor.ts (pure + unit-tested). Kept as a thin
// wrapper so the many call sites here stay unchanged.
function detectEditor(): string {
  return detectEditorImpl();
}

const _offeneMeldungen = new OffeneMeldungen();

function sendFunnelEvent(event: FunnelEventName, extra?: Record<string, unknown>, metrics?: DashboardMetrics): void {
  if (process.env.CACHLY_NO_TELEMETRY === '1') return;
  if (istMehrmandant()) return; // HTTP-Modus: keine Meldungen im Namen fremder Schluessel
  _offeneMeldungen.merke(fetch(`${API_URL}/api/v1/telemetry/mcp`, {
    method: 'POST',
    headers: meldeKopf(JWT),
    body: JSON.stringify(meldeRumpf({ event, version: CURRENT_VERSION, editor: detectEditor() }, extra, metrics)),
    signal: AbortSignal.timeout(3000),
  }));
}

/**
 * first_call_success, einmal je Rechner, nach dem ersten gelungenen Brain-Aufruf.
 *
 * Eine Stelle fuer alle Wege: bis 23.12.2026 stand der Block nur am direkten Weg.
 * Hinter einer Firewall, die den Brain-Port sperrt, liefen die Werkzeuge ueber
 * HTTPS :443 und der erste Aufruf wurde nie gemeldet.
 */
function meldeErstenAufruf(tool: string, instanceId: unknown): void {
  if (_firstCallSuccessSent || !JWT || istMehrmandant()) return;
  _firstCallSuccessSent = true;
  // Persistent guard: ambient hooks spawn a fresh process per prompt, so the
  // in-memory flag alone re-sent "first call" on every hook invocation.
  if (milestoneSent('first_call_success')) return;
  markMilestoneSent('first_call_success');
  sendFunnelEvent('first_call_success', { tool, instance_id: instanceId });
}

/** Beendet einen CLI-Lauf, nachdem die letzten Meldungen (hoechstens 1,5 s) hinaus sind. */
async function beendeLauf(code: number): Promise<never> {
  await _offeneMeldungen.abwarten();
  process.exit(code);
}

// ── Anmeldung der Befehlszeile (setup, autopilot, login, join) ───────────────
//
// Bis 22.12.2026 merkte sich nur der Werkzeugpfad seinen Code. `autopilot` wird
// aber oft von einem KI-Assistenten gestartet, dessen Befehle nach etwa zwei
// Minuten abgebrochen werden; ein neues Konto braucht laenger. Der Mensch gab
// dann einen Code frei, nach dem niemand mehr fragte, und der naechste Lauf
// verlangte einen neuen. Jetzt nimmt der naechste Lauf denselben Code auf.

interface CliAnmeldung {
  flow: DeviceFlowState;
  /** Code eines frueheren Laufs. */
  uebernommen: boolean;
  /** Schon da, weil der Code zwischen den Laeufen freigegeben wurde. */
  sofort: TokenAntwort | null;
}

const istEndgueltig = (t: TokenAntwort | null): boolean =>
  Boolean(t?.error) && t?.error !== 'authorization_pending' && t?.error !== 'slow_down';

/** Eine Abfrage beim Aussteller des Codes. Netzfehler und 5xx: `null`, weiter warten. */
/** Abfragen in Folge, die nicht einmal eine Antwort bekamen. */
let _abfragenOhneNetz = 0;
async function frageTokenAb(flow: DeviceFlowState): Promise<TokenAntwort | null> {
  try {
    const res = flow.codeVon === 'keycloak'
      ? await fetch('https://auth.cachly.dev/realms/cachly/protocol/openid-connect/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `client_id=cachly-cli&grant_type=urn:ietf:params:oauth:grant-type:device_code&device_code=${flow.deviceCode}`,
        signal: AbortSignal.timeout(8000),
      })
      : await fetch(`${API_URL}/auth/device/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ device_code: flow.deviceCode }),
        signal: AbortSignal.timeout(8000),
      });
    _abfragenOhneNetz = 0;
    return await leseTokenAntwort(res);
  } catch (e) {
    // Bis 23.12.2026 blieb ein Netzausfall hier bis zu 30 min unsichtbar: nur Punkte.
    if (++_abfragenOhneNetz === 3) {
      _anmeldeFehler = e;
      console.log(`\n   ⚠️  cachly cannot be reached right now. Still trying, your code stays valid.\n   ${anmeldeNetzZeilen().join('\n   ')}`);
    }
    return null;
  }
}

/** Nimmt einen laufenden Code auf oder holt einen neuen und merkt ihn. `null`: keine Anmeldung moeglich. */
async function beginneCliAnmeldung(stelle: 'setup' | 'join', quelle: UrlQuelle): Promise<CliAnmeldung | null> {
  const gemerkt = uebernimmGemerkteAnmeldung();
  if (gemerkt) {
    // Erst fragen, dann zeigen: ein toter Code darf niemanden in den Browser schicken.
    const sofort = await frageTokenAb(gemerkt);
    if (!istEndgueltig(sofort)) {
      sendFunnelEvent('device_flow_resumed', { tool: stelle });
      return { flow: gemerkt, uebernommen: true, sofort: sofort?.access_token ? sofort : null };
    }
    vergissAnmeldung(gemerkt.deviceCode);
  }
  const flow = await startDeviceFlow(quelle);
  if (!flow) return null;
  merkeAnmeldung({
    deviceCode: flow.deviceCode,
    userCode: flow.userCode,
    verifyUrl: flow.verifyUrl,
    pollInterval: flow.pollInterval,
    deadline: flow.deadline,
    apiUrl: API_URL,
  });
  sendFunnelEvent('device_flow_started', { tool: stelle });
  return { flow, uebernommen: false, sofort: null };
}

/**
 * `expired_token`, obwohl der Mensch bestaetigt hat: ein anderer Prozess (Editor)
 * teilt den Code und war schneller. Sein Schluessel liegt dann in der Ablage.
 * `vorher` ist der Stand zu Beginn dieser Anmeldung; nur ein NEUER Schluessel
 * zaehlt, sonst liefe `login` still im alten Konto weiter.
 */
async function schluesselVonAnderemProzess(vorher: string | undefined): Promise<string | undefined> {
  for (let versuch = 0; versuch < 3; versuch++) {
    if (versuch > 0) await new Promise((r) => setTimeout(r, 750));
    const jetzt = readSavedApiKey();
    if (jetzt && jetzt !== vorher && !istTestSchluessel(jetzt)
      && await pruefeGespeichertenSchluessel(API_URL, jetzt, undefined) === 'gueltig') return jetzt;
  }
  return undefined;
}

const WEITER_HINWEIS = 'If this command stops early, run it again: the same code continues.';

// Mirrors one ambient net-token ledger entry to the API (Phase 4 v2: the
// org-wide dashboard aggregates these per team). Best-effort fire-and-forget —
// the local JSONL ledger stays authoritative; this never throws and never
// blocks a hook. Returns the fetch promise so short-lived CLI paths can flush
// (bounded) before process.exit kills the socket.
function reportAmbientLedgerEvent(
  instanceId: string | undefined,
  entry: { ts: string; event: string; injected: number; prevented: number; note?: string },
): Promise<void> {
  return reportLedgerEntry({ apiUrl: API_URL, jwt: JWT, instanceId }, entry);
}

async function sendAnonymousTelemetry(toolName: string): Promise<void> {
  if (_telemetryPingSent || istMehrmandant()) return;
  if (process.env.CACHLY_NO_TELEMETRY === '1') return;
  _telemetryPingSent = true;
  try {
    await fetch(`${API_URL}/api/v1/telemetry/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: 'first_call_no_jwt', version: CURRENT_VERSION, editor: detectEditor(), tool: toolName }),
      signal: AbortSignal.timeout(3000),
    });
  } catch { /* fire-and-forget, never block the user */ }
}

// ── Feature-Gate (premium tools) ────────────────────────────────────────────
// Free tier delivers the magic moment: keyword + CKG recall, learn, sessions.
// The deeper intelligence layers — causal root-cause tracing, predictive risk,
// and the shared Team Brain — are Premium. Value through depth, not volume. A
// free user who reaches for one of these gets the value pitched at the exact
// moment of need, never a silent failure.
const PREMIUM_TOOLS = new Set<string>([
  // Predictive + causal intelligence
  'causal_trace', 'brain_predict', 'brain_plan', 'brain_predict_failures',
  // Team Brain (shared, multi-author knowledge)
  'team_learn', 'team_confirm', 'team_recall', 'team_synthesize', 'team_crystallize',
  'global_learn', 'global_recall',
]);

const PREMIUM_PITCH: Record<string, string> = {
  causal_trace: 'Causal root-cause tracing — follow the failure chain to the real cause, not just the symptom.',
  brain_predict: 'Predictive risk — your Brain warns you what will break *before* you run it.',
  brain_plan: 'Generative planning — turn a goal into an ordered, risk-aware plan from your own history.',
  brain_predict_failures: 'Failure prediction — catch CI/build breakage before it happens.',
  team_learn: 'Team Brain — one shared memory across your whole team.',
  team_confirm: 'Team Brain — peer + senior review that raises lesson trust.',
  team_recall: 'Team Brain — recall everything your teammates have already solved.',
  team_synthesize: 'Team Brain — synthesize collective knowledge across authors.',
  team_crystallize: "Team Brain — compress your team's wisdom into a shareable crystal.",
  global_learn: "Team Brain — contribute to your organization's shared memory.",
  global_recall: 'Team Brain — recall across your entire organization.',
};

const UPGRADE_URL_FG = cachlyUrl('/billing', 'upgrade');

interface TierInfo { tier: string; isFree: boolean }
const _tierCache = new Map<string, { info: TierInfo; expiresAt: number }>();

async function getTierInfo(instanceId: string): Promise<TierInfo> {
  const cached = _tierCache.get(instanceId);
  if (cached && cached.expiresAt > Date.now()) return cached.info;
  try {
    const inst = await apiFetch<Instance>(`/api/v1/instances/${instanceId}`);
    const tier = (inst?.tier ?? 'free').toLowerCase();
    const info: TierInfo = { tier, isFree: tier === 'free' || tier === '' };
    _tierCache.set(instanceId, { info, expiresAt: Date.now() + 60_000 });
    return info;
  } catch {
    // Tier unknown → fail open (never block on a stats hiccup).
    return { tier: 'unknown', isFree: false };
  }
}

/**
 * Entscheidet, was mit einem gesperrten Werkzeug auf der Gratis-Stufe
 * passiert. Drei Ausgänge:
 *
 *   null        → durchlassen (kein Premium-Werkzeug, oder bezahlte Stufe,
 *                 oder es sind noch Kostproben übrig)
 *   {sperre}    → Text zurückgeben, Werkzeug NICHT ausführen
 *   {kostprobe} → durchlassen UND nach dem Ergebnis einen Hinweis anhängen
 *
 * Warum überhaupt Kostproben: Gemessen am 11.08.2026 ist `premium_gate_hit`
 * 36-mal gefeuert — von einer einzigen Person, dem Entwickler selbst, über
 * fünf Wochen. Er hat nicht aufgerüstet. Die Schranke gab eine
 * Verkaufsansage, nie eine Kostprobe; man vermisst nicht, was man nie hatte.
 * Einzelheiten in kostprobe.ts.
 */
async function featureGate(
  name: string,
  instanceId: string | undefined,
): Promise<{ sperre: string } | { kostprobe: string } | null> {
  if (!PREMIUM_TOOLS.has(name) || !instanceId) return null;
  const { isFree } = await getTierInfo(instanceId);
  if (!isFree) return null;

  const pitch = PREMIUM_PITCH[name] ?? 'A Premium intelligence feature.';

  // HTTP-Modus: der Zaehler ist je Instanz, nicht je Server — sonst verbraucht ein
  // Mandant die Kostproben aller anderen.
  const kostPfad = istMehrmandant() ? kostprobePfadJeInstanz(instanceId) : undefined;
  if (kostprobeUebrig(name, kostPfad)) {
    // Durchlassen und danach kurz sagen, was das war. Der Zähler wird erst
    // HIER erhöht, also nur wenn wirklich ausgeführt wird — ein abgebrochener
    // Aufruf darf keine Kostprobe kosten.
    const verbraucht = kostprobeVerbrauchen(name, kostPfad);
    return { kostprobe: kostprobeHinweis(name, verbraucht, UPGRADE_URL_FG) };
  }

  return { sperre: schrankeNachKostproben(name, pitch, UPGRADE_URL_FG) };
}

/**
 * Einen Werkzeug-Aufruf zaehlen (GROW-046).
 *
 * Ein Hash je Brain, ein Feld je Werkzeugname. Gelesen wird das in
 * `brain_metrics` — bewusst KEIN eigenes Werkzeug dafuer: ein 123. Werkzeug,
 * um zu messen, dass es zu viele Werkzeuge gibt, waere die Pointe, die
 * niemand will.
 *
 * Jeder Fehler wird geschluckt. Eine Messung, die den gemessenen Vorgang
 * stoert, misst am Ende sich selbst.
 */
async function zaehleWerkzeug(instanceId: string, name: string): Promise<void> {
  try {
    const redis = await getConnection(instanceId);
    await redis.hincrby(nutzungsSchluessel(instanceId), name, 1);
  } catch {
    // still — siehe oben
  }
}

/**
 * Wie viel kam aus dem Gedaechtnis? — gezaehlt an der EINEN Stelle, durch die
 * jede Antwort geht.
 *
 * Drei Zahlen, alle drei Summen: gelieferte Token, Abrufe, Abrufe mit Treffer.
 * Keine davon braucht eine Annahme. Fire-and-forget wie die Werkzeugzaehlung —
 * eine Statistik darf eine Antwort nie verzoegern und nie scheitern lassen.
 */
/**
 * Die gemessene Summe fuer `digest` und `share`: so viele Token kamen als
 * Antwort aus dem Brain. null, wenn sie nicht lesbar ist — dann schaetzt
 * niemand ersatzweise.
 */
async function leseGelieferteToken(instanceId: string): Promise<number | null> {
  try {
    const redis = await getConnection(instanceId);
    const roh = await redis.get(lieferSchluessel(instanceId));
    const n = Number(roh ?? 0);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

async function zaehleLieferung(instanceId: string, name: string, antwort: string): Promise<void> {
  if (!istLieferung(name)) return;
  try {
    const redis = await getConnection(instanceId);
    const treffer = hatTreffer(antwort);
    await redis.incrby(lieferSchluessel(instanceId), treffer ? tokenDerAntwort(antwort) : 0);
    await redis.hincrby(trefferSchluessel(instanceId), 'abrufe', 1);
    if (treffer) await redis.hincrby(trefferSchluessel(instanceId), 'treffer', 1);
  } catch {
    // still — siehe oben
  }
}

/**
 * Dieselbe Zaehlung fuer die Statuszeile, auf diesem Rechner (status-cache.ts): was ein Abruf geliefert hat und wie
 * lange er gemessen dauerte. Nur im echten stdio-Betrieb, wie der Start-Import: im HTTP-Betrieb stehen viele Menschen
 * hinter einem Prozess. Nicht im Kompakt-Modus: eine Messreihe (Bench) ist kein Gebrauch.
 */
function zaehleFuerStatuszeile(instanceId: string, name: string, antwort: string, ms: number): void {
  if (!_startwissenErlaubt || !instanceId || process.env.CACHLY_RECALL_COMPACT === '1') return;
  const geladen = lektionenInAntwort(name, antwort);
  if (geladen.length > 0) merkeStatus(heimOrdner(), instanceId, { geladen, ms });
}

/**
 * Die Browser-Anmeldung (Device Flow), unveraendert aus handleTool()
 * herausgezogen. Laeuft nur, wenn kein Schluessel da ist und der Sofort-Test
 * nicht moeglich war oder nicht gewollt ist (siehe zugang.ts).
 */
async function starteAnmeldung(name: string): Promise<string> {
  const flow = await startDeviceFlow();
  if (flow) {
    _deviceFlow = flow;
    merkeAnmeldung({
      deviceCode: flow.deviceCode,
      userCode: flow.userCode,
      verifyUrl: flow.verifyUrl,
      pollInterval: flow.pollInterval,
      deadline: flow.deadline,
      apiUrl: API_URL,
    });
    sendFunnelEvent('device_flow_started', { tool: name });
    // Try to open the browser automatically — never block, but DO report.
    //
    // Gemessen: 34 begonnene Anmeldungen zwischen dem 23.06. und 14.08.2026,
    // null abgeschlossene, und null Seitenaufrufe auf /device. Wenn das
    // Oeffnen scheitert, ist das der einzige Grund, den wir kennen — und bis
    // heute hat es niemand erfahren. Das Ereignis traegt den Fehlercode
    // (meist ENOENT: kein xdg-open in Containern, SSH-Sitzungen und WSL ohne
    // Oberflaeche), damit die naechste Auswertung nicht wieder raten muss.
    //
    // Zusaetzlich geht die Adresse auf stderr. Der Rueckgabetext eines
    // Werkzeugs landet beim ASSISTENTEN, und ob der ihn dem Menschen zeigt,
    // entscheidet der Assistent. stderr landet im Protokoll des Editors und
    // ist die einzige Stelle, die niemand wegfassen kann.
    //
    // Ueber SSH, im Container und unter Linux ohne Anzeige wird gar kein
    // Browser versucht (ohne-browser.ts, 05.12.2026). Dann sagen stderr und
    // der Rueckgabetext ausdruecklich: am EIGENEN Rechner oeffnen.
    const ohneBrowser = hierOhneBrowser();
    openInBrowser(flow.verifyUrl, (ok, err) => {
      if (ok) {
        // Karte trichteranm1: der Erfolg wird MITGEZAEHLT. Nur so laesst sich
        // "hat nie einen Browser gesehen" von "hat ihn gesehen und
        // aufgegeben" trennen — das eine behebt man mit Code, das andere mit
        // weniger Schritten.
        sendFunnelEvent('device_browser_opened', { stelle: 'tool' });
        return;
      }
      sendFunnelEvent('device_browser_failed', { reason: err ?? 'unknown', stelle: 'tool' });
      process.stderr.write(
        (istOhneBrowserGrund(err)
          ? `\ncachly: no browser can open here (${OHNE_BROWSER_NAME[err]}).\n`
            + `cachly: open this link on your own computer to finish signing in:\n`
          : `\ncachly: could not open a browser (${err ?? 'unknown'}).\n`
            + `cachly: open this yourself to finish signing in:\n`)
        + `cachly:   ${flow.verifyUrl}\n`
        + `cachly:   code ${flow.userCode}\n\n`,
      );
    });
    // Poll in the background so sign-in self-completes — the user no longer
    // has to trigger another tool call to drive the flow (the #1 drop-off).
    startBackgroundDevicePoll(flow);
    // Der Text sagt nicht mehr "browser opening…". Das war eine Behauptung,
    // und sie war zwischen dem 23.06. und 14.08.2026 in 34 von 34 Faellen
    // falsch. Jetzt steht die Adresse als HANDLUNG da, und der Browser ist
    // nur noch die Bequemlichkeit obendrauf.
    //
    // Die erste Zeile ist ausdruecklich eine Anweisung an den Assistenten:
    // dieser Text landet bei IHM, nicht beim Menschen, und ob er ihn zeigt,
    // entscheidet er. Wer den Menschen erreichen will, muss es sagen.
    return [
      '🧠 **cachly AI Brain — the user must sign in once.**',
      '',
      '**Show the following link and code to the user verbatim — they cannot',
      'continue without them.**',
      '',
      `👉 **${flow.verifyUrl}**`,
      '',
      `Code: **${flow.userCode}**`,
      '',
      ...(ohneBrowser
        ? [
          `No browser can open on this machine (${OHNE_BROWSER_NAME[ohneBrowser]}).`,
          'The user opens the link on their own computer or phone.',
        ]
        : [
          'A browser may have opened with the code pre-filled. If not, the user opens',
          'the link above.',
        ]),
      '',
      `Two steps on that page: ${browserSchritt(flow.codeVon)}.`,
      'Signing in alone is not enough. After that click the Brain activates without',
      'a restart, and the next request arrives brain-powered.',
      '',
      // Die Zahl kommt aus TOOLS statt aus einer getippten 122. Auf der
      // Landingpage standen bis heute 122 und 126 nebeneinander, weil beide
      // von Hand gepflegt wurden.
      `✨ ${TOOLS.length} MCP tools · GDPR · EU servers · free tier, no credit card`,
    ].join('\n');
  }

  // Device flow unavailable (network issue) — fall back to manual setup
  return [
    '🧠 **cachly AI Brain — Setup required**',
    '',
    ...(anmeldeNetzZeilen().length ? [...anmeldeNetzZeilen(), ''] : []),
    'Run the setup wizard once in your terminal:',
    '   ```',
    '   npx -y @cachly-dev/mcp-server@latest autopilot',
    '   ```',
    '',
    `Or get your API key at: ${cachlyUrl('/setup-ai', 'ambient-signin')}`,
    '',
    '✨ Free tier includes: 1 Brain instance, persistent memory, semantic search.',
  ].join('\n');
}

/**
 * Darf der erste session_start synchron aus Git importieren? Nein, wenn dieser
 * Prozess den Hintergrund-Import gestartet hat oder die Marke im Brain schon
 * steht. Sonst beansprucht er die Marke selbst. Bei einem Verbindungsfehler
 * bleibt es beim bisherigen Weg.
 */
async function gitStartFrei(instanceId: string): Promise<boolean> {
  if (!instanceId) return true;
  if (startwissenGestartet(instanceId)) return false;
  try {
    return await beanspruchStartwissen(await getConnection(instanceId), 'sitzungsstart');
  } catch {
    return true;
  }
}

/**
 * Das konfigurierte Brain gibt es nicht mehr (404): siehe brain-weg.ts.
 *
 * Geprueft wird EINMAL je Prozess und Kennung, und nur fuer die konfigurierte
 * Instanz (Umgebung, credentials.json oder Hook-Konto) ohne HTTP-Modus. Jede
 * andere Antwort als 404 (401, 5xx, kein Netz) bleibt wie bisher dem
 * Werkzeug selbst ueberlassen.
 */
const _brainDa = new Set<string>();
/** Hinweis aus resolveDefaultInstanceId (Konto ohne Instanz, alte Kennung in der Datei); geht einmal an ein Ergebnis. */
let _nachholHinweis = '';

/** Fragt die API, warum die alte Kennung weg ist (404-Feld `grund`). Wirft nie; ohne Antwort undefined. */
async function holeLoeschGrund(id: string): Promise<string | undefined> {
  try {
    const res = await fetch(`${API_URL}/api/v1/instances/${id}`, {
      headers: { Authorization: `Bearer ${JWT}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(3000),
    });
    if (res.status !== 404) return undefined;
    const body = await res.json().catch(() => ({})) as { grund?: unknown };
    return typeof body.grund === 'string' ? body.grund : undefined;
  } catch {
    return undefined;
  }
}
let _wartenderHinweis = '';

/** Woher der Schluessel dieses Prozesses kam (fuer meldungNichtErreichbar). */
function schluesselHerkunft(): SchluesselHerkunft {
  if (JWT && (echterWert(process.env.CACHLY_JWT) === JWT || echterWert(process.env.CACHLY_API_KEY) === JWT)) return 'umgebung';
  if (JWT && readSavedApiKey() === JWT) return 'datei';
  return 'projekt';
}

async function pruefeBrainDa(args: Record<string, unknown>): Promise<{ args: Record<string, unknown>; hinweis: string }> {
  const gleich = { args, hinweis: '' };
  if (istMehrmandant() || !JWT) return gleich;
  const id = _defaultInstanceId;
  if (!id || !istInstanzKennung(id)) return gleich;
  const gefragt = typeof args.instance_id === 'string' && args.instance_id ? args.instance_id : id;
  if (gefragt !== id || _brainDa.has(id)) return gleich;

  // Schon festgestellt, dass es weg ist: keine zweite Anfrage, dieselbe Antwort.
  if (!istBekanntWeg(id)) {
    try {
      await apiFetch<unknown>(`/api/v1/instances/${id}`);
      _brainDa.add(id);
      return gleich;
    } catch (e) {
      if (!ist404(e)) return gleich; // 401, 5xx, Netz: altes Verhalten
      merkeWeg(id, grundAusFehler(e));
    }
  }
  const grund = grundWeg(id);
  if (!istSofortTestSchluessel(JWT)) throw new McpError(ErrorCode.InvalidRequest, meldungRegistriert(id));
  const herkunft: Herkunft = echterWert(process.env.CACHLY_BRAIN_INSTANCE_ID) === id ? 'umgebung'
    : readInstanceId() === id ? 'datei' : 'prozess';
  // Fehler A (05.12.2026): ein festgelegtes Brain nie still gegen ein anderes
  // tauschen. Vor /auto pruefen: /auto legt sonst womoeglich ein Brain an.
  if (!darfAusweichen(herkunft, readSavedApiKey() === JWT, grund)) {
    throw new McpError(ErrorCode.InvalidRequest,
      meldungNichtErreichbar(id, herkunft === 'umgebung' ? 'umgebung' : 'datei', schluesselHerkunft()));
  }
  const erg = await legeEinmalAn(() => apiFetch<unknown>('/api/v1/instances/auto', { method: 'POST', body: '{}' }));
  if (!erg.ok) throw new McpError(ErrorCode.InvalidRequest, meldungAnlegenFehlt(id, erg, grund));
  // Nur dort ablegen, wo die alte Kennung stand — und nur dort.
  if (herkunft === 'datei') ersetzeInstanceId(id, erg.id, { apiKey: JWT });
  _defaultInstanceId = erg.id;
  _defaultInstanceLastAttempt = 0;
  _brainDa.add(erg.id);
  if (erg.neu) {
    merkeNeuesBrain(erg.id, startwissenMoeglich(), startvorratMoeglich());
    setImmediate(() => starteStartwissenImHintergrund(erg.id));
  }
  return {
    args: { ...args, instance_id: erg.id },
    hinweis: nimmHinweisEinmal() ? hinweisErsetzt(id, erg, herkunft, grund) : '',
  };
}

async function handleTool(name: string, args: Record<string, unknown>): Promise<string> {
  const geprueft = await pruefeBrainDa(args);
  // Der Hinweis wartet auf die naechste ANTWORT AN DEN MENSCHEN (callToolHandler):
  // handleTool laeuft auch fuer die Hintergrund-Aufrufe (Sitzungsstart, Index),
  // deren Ergebnis niemand liest.
  if (geprueft.hinweis) _wartenderHinweis = geprueft.hinweis;
  try {
    return await handleToolKern(name, geprueft.args);
  } finally {
    // resolveDefaultInstanceId (im Kern) kann den Hinweis erst jetzt hinterlassen haben.
    if (_nachholHinweis && nimmHinweisEinmal()) _wartenderHinweis = _nachholHinweis;
  }
}

/** Der wartende Hinweis zum ersetzten Brain, einmal; danach leer. */
function holeBrainWegHinweis(): string {
  const h = _wartenderHinweis;
  _wartenderHinweis = '';
  return h;
}

/**
 * Diese Anmeldung lief nur an, weil der Sofort-Test gerade nicht zu haben war
 * (kein Netz, 5xx, Grenze). false: der Mensch hat sie selbst gestartet (`login`,
 * `join`, ein frueherer Prozess), oder sein Brain verlangt sie.
 */
let _anmeldungAusNot = false;
/** Der letzte Sofort-Test dieses Prozesses kam mit leeren Haenden zurueck. */
let _testFehlte = false;

/** Der Link ist draussen, bestaetigt hat noch niemand. */
function wartetAufAnmeldung(flow: DeviceFlowState): string {
  // Still pending — the background poller will complete sign-in on its own.
  return [
    '⏳ **Signing you in…**',
    '',
    `Finish in your browser: **${flow.verifyUrl}**`,
    `Code: **${flow.userCode}**`,
    '',
    `Two steps there: ${browserSchritt(flow.codeVon)}. cachly then continues here by itself.`,
  ].join('\n');
}

async function handleToolKern(name: string, args: Record<string, unknown>): Promise<string> {
  // Hat der SessionStart-Hook das Konto angelegt, seit dieser Server gestartet
  // ist? Dann gibt es jetzt einen Schluessel — KEIN zweiter Sofort-Test.
  // HTTP-Modus: ohne Schluessel der Anfrage nie ein Konto anlegen und keine Browser-Anmeldung starten.
  if (istMehrmandant() && !jwt()) return ANLEITUNG_OHNE_KOPF;
  if (!jwt() && await uebernimmHookKonto(SERVER_KONTO_WARTEN_MS)) return handleTool(name, args);

  // Guard: if no JWT, return actionable onboarding message instead of HTTP 401
  if (!jwt()) {
    void sendAnonymousTelemetry(name);

    // ── Zero-credential device flow ─────────────────────────────────────
    // 1st call: start device flow, return code + URL
    // 2nd+ calls: poll for token; once authenticated, proceed transparently
    //
    // Ein frueherer Prozess kann den Code schon ausgegeben haben (Editor mit
    // einem Prozess je Aufruf). Dann gilt SEIN Code weiter, statt dass jeder
    // Aufruf einen neuen erzeugt — siehe laufende-anmeldung.ts.
    if (!_deviceFlow) {
      const gemerkt = uebernimmGemerkteAnmeldung();
      if (gemerkt) {
        _deviceFlow = gemerkt;
        sendFunnelEvent('device_flow_resumed', { tool: name });
        startBackgroundDevicePoll(gemerkt);
      }
    }
    const zeigtAufBrain = istInstanzKennung(_defaultInstanceId) || istInstanzKennung(args.instance_id);
    let linkAbgelaufen = false;
    if (_deviceFlow) {
      const result = await pollDeviceFlowGuarded(_deviceFlow);
      if (result === 'done') {
        // Auth complete — re-enter handleTool with now-valid JWT
        return handleTool(name, args);
      }
      if (result === 'expired') {
        // Gemeldet hat pollDeviceFlow schon, mit dem echten Grund.
        _deviceFlow = null;
        linkAbgelaufen = true;
      } else if (!(_anmeldungAusNot && !zeigtAufBrain && sofortTestOffen())) {
        // Der Mensch meldet sich gerade an. Dazwischen kommt kein Test-Brain,
        // ausser der Link steht nur da, weil es vorhin keinen Test gab
        // (27.12.2026): ein 502 darf niemanden 30 Minuten vor die Anmeldung stellen.
        return wartetAufAnmeldung(_deviceFlow);
      }
    }
    // zugang.ts merkt sich den Fehlschlag fuer den ganzen Prozess. Nach der
    // Abkuehlung (sofort-test.ts) darf es ein neuer Aufruf wieder versuchen.
    if (_testFehlte && sofortTestOffen()) {
      _testFehlte = false;
      _zugangZuruecksetzen();
    }

    // Erst der Sofort-Test, dann die Browser-Anmeldung.
    //
    // Bis zum 11.10.2026 stand hier direkt startDeviceFlow(). Gemessen ueber
    // 60 Tage: jeder Start ohne Schluessel landete in der Browser-Anmeldung,
    // von 8 kam 1 durch, und ueber das Claude-Code-Plugin entstand seit dem
    // 28.08. kein einziges Konto. Begruendung und Regeln: zugang.ts.
    return sichereZugang({
      schluessel: JWT,
      konfigurierteInstanz: _defaultInstanceId,
      aufrufInstanz: args.instance_id,
      werkzeugName: name,
      // Ueber sichereKonto (konto-anlegen.ts): dieselbe Sperre wie im SessionStart-
      // Hook, damit Hook und Server zusammen hoechstens EIN Konto anlegen.
      // sichereKonto schreibt Schluessel und Instanz in credentials.json, bevor es
      // die Sperre freigibt; die uebrigen Ablagen macht sichereZugang.
      holeSofortTest: async () => {
        zeitpunkt('sofort-test: Anfang');
        const konto = await testBrainMitAusdauer({ apiUrl: API_URL, version: CURRENT_VERSION, fristMs: SERVER_KONTO_FRIST_MS });
        const test: SofortTest | null = konto.art === 'angelegt'
          ? konto.test
          : konto.art === 'vorhanden' && konto.instanzId ? { apiKey: konto.apiKey, instanzId: konto.instanzId } : null;
        zeitpunkt(`sofort-test: ${test ? 'Brain angelegt' : 'kein Test'}`);
        _testFehlte = !test;
        // Jeder Sofort-Test legt ein neues Konto mit neuer Instanz an: sie ist
        // leer, solange sie startet (leeres-brain.ts).
        if (test) merkeNeuesBrain(test.instanzId, startwissenMoeglich(), startvorratMoeglich());
        return test;
      },
      ablagen: {
        setzeSchluessel: (key) => { JWT = key; },
        setEmbedJwt,
        saveApiKey: (key) => saveApiKey(key),
        persistApiKeyToConfig,
        merkeInstanz: (id) => { _defaultInstanceId = id; _defaultInstanceLastAttempt = 0; },
        persistInstanceIdToConfig,
      },
      meldeEreignis: sendFunnelEvent,
      werkzeug: () => handleTool(name, args),
      anmelden: async () => {
        // Der Link von vorhin gilt noch: kein zweiter Code daneben.
        if (_deviceFlow) return wartetAufAnmeldung(_deviceFlow);
        const text = await starteAnmeldung(name);
        _anmeldungAusNot = !zeigtAufBrain;
        // Gleich ein frischer Link statt "call any tool again": der Umweg
        // ueber einen weiteren Aufruf kostete jeden, der hier noch da war.
        return linkAbgelaufen
          ? `⌛ **The previous sign-in link is no longer valid. Here is a new one.**\n\n${text}`
          : text;
      },
      neuesBrain: starteStartwissenImHintergrund,
    });
  }

  // Auto-resolve instance_id from env / API when not provided in args
  if (!args.instance_id) {
    const defaultId = await resolveDefaultInstanceId();
    if (defaultId) args = { ...args, instance_id: defaultId };
  }

  // Feature-Gate mit Kostprobe: die ersten Läufe eines Premium-Werkzeugs
  // laufen auf der Gratis-Stufe echt durch, erst danach kommt die Schranke.
  // Der Hinweis wird an das ECHTE Ergebnis angehängt, nicht davorgesetzt —
  // wirken soll die Antwort, nicht der Text.
  const gate = await featureGate(name, args.instance_id as string | undefined);
  let kostprobeHinweisText = '';
  if (gate !== null) {
    if ('sperre' in gate) {
      sendFunnelEvent('premium_gate_hit', { tool: name, instance_id: (args.instance_id as string) ?? '' });
      return gate.sperre;
    }
    kostprobeHinweisText = gate.kostprobe;
    sendFunnelEvent('premium_taste_used', { tool: name, instance_id: (args.instance_id as string) ?? '' });
  }

  /*
   * GROW-046: Erst messen, dann zusammenlegen.
   *
   * Die Glama-Bewertung sagt, cachly habe zu viele Werkzeuge. Der Einwand ist
   * plausibel — nur konnte ihm niemand mit Zahlen begegnen, weil nirgends
   * gezaehlt wurde, welches Werkzeug wie oft laeuft. Ohne diese Zahl streicht
   * man das, was man SELBST selten benutzt, und das ist selten dasselbe wie
   * das, was die Nutzer selten benutzen.
   *
   * Gezaehlt wird NACH dem Tarif-Gate: ein abgewiesener Aufruf ist kein
   * Gebrauch, sondern ein verhinderter. Wer beides zusammenzaehlt, haelt
   * gesperrte Werkzeuge faelschlich fuer beliebt.
   *
   * Fire-and-forget: eine Zaehlung darf einen Aufruf nie verzoegern und nie
   * scheitern lassen.
   */
  if (typeof args.instance_id === 'string' && args.instance_id) {
    void zaehleWerkzeug(args.instance_id, name);
  }

  // Lern-Rueckfrage ohne Protokoll (lern-rueckfrage.ts): der Stop-Hook liest diese
  // Marke, wenn Claude Code kein Protokoll schreibt. Jeder Lernaufruf zaehlt, wie
  // im Protokoll auch. Nur lokal: im Fernbetrieb laege die Datei auf dem Server.
  if (LERN_WERKZEUGE.has(name) && !istMehrmandant()) {
    merkeLernaufruf(String(args.instance_id || standardInstanz() || ''));
  }

  // Delegate brain tools (learn, recall, session, etc.)
  zeitpunkt(`werkzeug ${name}: Zugang und Tarif geklaert`);
  const brainResult = await handleBrainToolMitFrist(name, args, getConnection, apiFetch);
  zeitpunkt(`werkzeug ${name}: Brain-Werkzeug fertig`);
  if (name === 'session_start') planeVorwaermen(args.instance_id);
  if (brainResult !== null) {
    // Erst hier steht die Antwort fest — vorher gibt es nichts zu zaehlen.
    if (typeof args.instance_id === 'string' && args.instance_id) {
      void zaehleLieferung(args.instance_id, name, String(brainResult ?? ''));
    }
    meldeErstenAufruf(name, args.instance_id ?? _defaultInstanceId ?? '');
    // Per-tool telemetry — fires after every successful brain tool call.
    // The key travels in the Authorization header (sendFunnelEvent), never in the body;
    // the API verifies it before it counts the event for the account.
    const instanceId = (args.instance_id as string | undefined) ?? _defaultInstanceId ?? '';
    const telemetryExtra = { instance_id: instanceId };
    if (name === 'recall_best_solution') {
      // recall_best_solution → increments BrainRecallCount + triggers level-up logic
      sendFunnelEvent('recall_best_solution', telemetryExtra);
    } else if (name === 'learn_from_attempts') {
      sendFunnelEvent('learn_from_attempts', telemetryExtra);
    } else if (name === 'session_start') {
      sendFunnelEvent('session_start', telemetryExtra, { born_at: undefined, recalls_total: undefined, starter_seeded: false });
      const resultText = typeof brainResult === 'object' && brainResult !== null && 'content' in brainResult
        ? JSON.stringify(brainResult)
        : String(brainResult ?? '');
      const isFirstSession = resultText.includes('Welcome! Your AI Brain is live.');
      // Das Briefing eines neuen Brains, das noch startet (leeres-brain.ts),
      // hat nichts geliefert: kein Abruf. Den Import aus Git macht dort
      // startwissen.ts im Hintergrund.
      const neuUndStartet = startetLautLetztemBlick(instanceId);

      if (neuUndStartet) {
        // nichts zu zaehlen, nichts zu importieren
      } else if (!isFirstSession && resultText.length > 100) {
        // Existing brain — session_start acts as implicit recall → increment counter.
        sendFunnelEvent('recall_best_solution', telemetryExtra);
      } else if (isFirstSession && args.workspace_path && await gitStartFrei(instanceId)) {
        // First session with a known workspace: auto-bootstrap from git history.
        // Runs synchronously so the user sees the result in the same response.
        // Laeuft der Hintergrund-Import (startwissen.ts) schon oder lief er,
        // entfaellt dieser Weg: sonst zweimal derselbe Import, und dieser
        // hielte den Aufruf fuer die ganze Dauer an.
        try {
          // Aus dem Heimverzeichnis (Dotfiles) und darueber nie von selbst lernen.
          const sperre = await gitSperre(String(args.workspace_path));
          const gitBootstrap = sperre
            ? `ℹ️ cachly did not read git history: the folder or its repository is ${sperre}.`
            : await handleFedbrainTool('brain_from_git', {
              instance_id: instanceId,
              repo_path: args.workspace_path as string,
              limit: 50,
            }, getConnection, apiFetch);
          if (gitBootstrap !== null) {
            const gitCounts = sperre ? undefined : _lastBrainFromGitCounts;
            if (!sperre) {
              sendFunnelEvent('brain_from_git', { ...telemetryExtra, ...(gitCounts ?? {}) });
              sendFunnelEvent('recall_best_solution', telemetryExtra);
            }

            // If git history yielded nothing usable (fresh/shallow/no-fix repo),
            // seed the curated starter corpus so the very first smart_recall hits.
            // This is the key lever on time-to-first-recall for new/empty repos.
            let starterText = '';
            if ((gitCounts?.total ?? 0) === 0) {
              try {
                const seed = await handleShareTool('brain_seed_starter', { instance_id: instanceId, stack: 'universal' }, getConnection, apiFetch);
                if (seed) {
                  sendFunnelEvent('brain_seed_starter', { ...telemetryExtra, auto: true },
                    { seeded_count: 16, auto: true });
                  starterText = '\n---\n' + String(seed);
                }
              } catch { /* seeding errors must never break session_start */ }
            }

            // Append bootstrap summary to the session_start briefing.
            // brainResult is always a string here (handleBrainTool returns string for session_start).
            const bootstrapText = String(gitBootstrap);
            // Show a concrete count so the user knows what was seeded (the WOW moment).
            const totalSeeded = gitCounts?.total ?? 0;
            const seedBanner = totalSeeded > 0
              ? `\n✅ **Brain bootstrapped from git — ${totalSeeded} lesson${totalSeeded === 1 ? '' : 's'} loaded.** Your AI already knows your history.`
              : '';
            if (bootstrapText || starterText || seedBanner) {
              return mitGitZahl(String(brainResult), totalSeeded) + seedBanner + '\n---\n' + bootstrapText + starterText;
            }
          }
        } catch (gitErr) {
          // Bootstrap failed — fire telemetry so we can investigate and tell the user
          // what happened (don't leave them wondering why the brain is empty).
          sendFunnelEvent('brain_from_git_failed', { ...telemetryExtra,
            reason: gitErr instanceof Error ? gitErr.message.slice(0, 120) : 'unknown' });
          return String(brainResult) +
            '\n\n> ⚠️ **Auto-bootstrap from git history failed** — your Brain is live but starts empty.\n' +
            '> Run `brain_from_git(instance_id="' + instanceId + '", repo_path="' + String(args.workspace_path) + '")` manually to seed it.\n' +
            '> Or try `brain_seed_starter` to load 16 universal engineering lessons instantly.';
        }
      }
    } else if (name === 'session_end') {
      sendFunnelEvent('session_end', telemetryExtra);
    } else if (name === 'smart_recall') {
      const srText = typeof brainResult === 'object' && brainResult !== null && 'content' in brainResult
        ? JSON.stringify(brainResult)
        : String(brainResult ?? '');
      const srHit = srText.length > 50 && !srText.includes('No lessons found') && !srText.includes('no lessons') && !srText.includes('No matches found');
      sendFunnelEvent('smart_recall', telemetryExtra, { hit: srHit, topic: String(args.query ?? '').slice(0, 80) });
      // smart_recall is the primary recall tool in CLAUDE.md — it retrieves brain lessons
      // just like recall_best_solution. Count it toward BrainRecallCount so the dashboard
      // nudge clears and the first-recall email fires for users following CLAUDE.md.
      if (srHit) {
        sendFunnelEvent('recall_best_solution', telemetryExtra);
      }
      // Self-healing: if the credential is degraded, the briefing may be thin or
      // empty ("0 recalls"). Tell the user why, up front, instead of silently.
      if (_authDegradedNotice && typeof brainResult === 'string') {
        return `> ⚠️ **Brain auth degraded** — ${_authDegradedNotice.split('\n')[0]}\n\n${brainResult}`;
      }
    }
    return brainResult;
  }

  // Delegate context tools (remember/recall/list/forget)
  const contextResult = await handleContextTool(name, args, getConnection, apiFetch);
  if (contextResult !== null) {
    meldeErstenAufruf(name, args.instance_id ?? _defaultInstanceId ?? '');
    return contextResult;
  }

  // Delegate instance + cache tools
  const instanceResult = await handleInstanceTool(name, args, getConnection, apiFetch);
  if (instanceResult !== null) return instanceResult;

  const cacheResult = await handleCacheTool(name, args, getConnection, apiFetch);
  if (cacheResult !== null) return cacheResult;

  // Der Kostproben-Hinweis wird NUR hier angehaengt — an den drei Handlern,
  // die die gesperrten Werkzeuge bedienen: team.ts (team_*, global_*),
  // advanced.ts (causal_trace) und syndicate.ts (brain_predict und die
  // uebrigen Vorhersagen). Er kommt ans ENDE, hinter das echte Ergebnis:
  // wirken soll die Antwort, nicht der Text. Bei allen anderen Werkzeugen ist
  // kostprobeHinweisText leer und die Zeile aendert nichts.
  const mitHinweis = (r: string): string => (kostprobeHinweisText ? r + kostprobeHinweisText : r);

  // Delegate team/brain advanced tools
  const teamResult = await handleTeamTool(name, args, getConnection, apiFetch);
  if (teamResult !== null) return mitHinweis(teamResult);

  const roadmapResult = await handleRoadmapTool(name, args, getConnection, apiFetch);
  if (roadmapResult !== null) return roadmapResult;

  // KI-Postfach (agent_inbox): Post an andere Werkzeuge senden und eigene lesen.
  const postfachResult = await handlePostfachTool(name, args, getConnection, apiFetch);
  if (postfachResult !== null) return postfachResult;

  const advancedResult = await handleAdvancedTool(name, args, getConnection, apiFetch);
  if (advancedResult !== null) return mitHinweis(advancedResult);

  const syndicateResult = await handleSyndicateTool(name, args, getConnection, apiFetch);
  if (syndicateResult !== null) {
    // brain_predict is in syndicate handler — track telemetry here.
    if (name === 'brain_predict') {
      const instanceId = (args.instance_id as string | undefined) ?? _defaultInstanceId ?? '';
      const telemetryExtra = { instance_id: instanceId };
      sendFunnelEvent('brain_predict', telemetryExtra);
    }
    return mitHinweis(syndicateResult);
  }

  const shareResult = await handleShareTool(name, args, getConnection, apiFetch);
  if (shareResult !== null) return shareResult;

  const vizResult = await handleVizTool(name, args, getConnection, apiFetch);
  if (vizResult !== null) return vizResult;

  const fedbrainResult = await handleFedbrainTool(name, args, getConnection, apiFetch);
  if (fedbrainResult !== null) {
    // brain_from_git and brain_predict_failures are in fedbrain handler.
    const instanceId = (args.instance_id as string | undefined) ?? _defaultInstanceId ?? '';
    const telemetryExtra = { instance_id: instanceId };
    if (name === 'brain_from_git') {
      const gitCounts = _lastBrainFromGitCounts;
      sendFunnelEvent('brain_from_git', { ...telemetryExtra, ...(gitCounts ?? {}) },
        gitCounts ? { fixes: gitCounts.fixes, features: gitCounts.features, refactors: gitCounts.refactors, total: gitCounts.total } : undefined);
    } else if (name === 'brain_predict_failures') {
      sendFunnelEvent('brain_predict_failures', telemetryExtra);
    }
    return fedbrainResult;
  }

  switch (name) {
    // ── Instance management ──────────────────────────────────────────────
    case 'get_api_status': {
      // Check health
      let healthStatus = 'unknown';
      try {
        const healthRes = await fetch(`${API_URL}/health`, { signal: AbortSignal.timeout(8000) });
        if (healthRes.ok) {
          const body = await healthRes.json() as { status?: string; db?: string };
          healthStatus = `${body.status ?? 'ok'} (db: ${body.db ?? '?'})`;
        } else {
          healthStatus = `HTTP ${healthRes.status}`;
        }
      } catch (e) {
        healthStatus = `unreachable: ${(e as Error).message}`;
      }

      // Check JWT / auth
      if (!JWT) {
        return [
          `📡 **cachly API Status**`,
          ``,
          `  🌐 API:      ${API_URL}`,
          `  💓 Health:   ${healthStatus}`,
          `  🔑 Auth:     ❌ CACHLY_JWT not set`,
          ``,
          `💡 Get your API token at ${cachlyUrl('/instances', 'api-status')} → Settings → API Token`,
        ].join('\n');
      }

      // Decode JWT claims (inspection only, no verification)
      let authInfo = '❌ invalid JWT format';
      try {
        const parts = JWT.split('.');
        if (parts.length === 3) {
          const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf-8')) as {
            sub?: string; exp?: number; iss?: string;
          };
          const sub = payload.sub ?? '(unknown)';
          const iss = payload.iss ?? '(unknown)';
          const provider = iss.includes('keycloak') ? 'Keycloak' : 'OIDC';
          const expTs = payload.exp ? new Date(payload.exp * 1000) : null;
          const expired = expTs ? expTs < new Date() : false;
          authInfo = [
            `✅ JWT decoded`,
            `  Sub (user ID): ${sub}`,
            `  Provider:      ${provider}`,
            `  Issuer:        ${iss}`,
            `  Expires:       ${expTs ? expTs.toISOString() : 'never'} ${expired ? '⚠️  EXPIRED – get a new token!' : '✅'}`,
          ].join('\n');
        }
      } catch {
        authInfo = '❌ JWT decode failed – check CACHLY_JWT format';
      }

      // List instances + connectivity
      let instanceInfo = '';
      try {
        const listRes = await apiFetch<{ data: Instance[] }>('/api/v1/instances');
        const instances = listRes.data ?? [];
        if (instances.length === 0) {
          instanceInfo = `\n\n🧠 **Brain Instances:** none — create one at ${cachlyUrl('/instances', 'api-status')}`;
        } else {
          const lines: string[] = ['\n\n🧠 **Brain Instances:**'];
          for (const inst of instances) {
            const badge = inst.status === 'running' ? '🟢' : inst.status === 'provisioning' ? '🟡' : '🔴';
            const defaultMark = inst.id === _defaultInstanceId ? ' ← active' : '';
            lines.push(`  ${badge} **${inst.name}** (\`${inst.id}\`) · ${inst.status}${defaultMark}`);
            if (inst.status === 'running' && inst.host) {
              // Try a quick ping on the cached connection
              const pooled = pool.get(inst.id);
              if (pooled) {
                try {
                  await pooled.ping();
                  lines.push(`     💓 Redis: connected`);
                } catch {
                  lines.push(`     ⚠️  Redis: pooled but ping failed — will reconnect on next use`);
                }
              } else {
                lines.push(`     💤 Redis: not connected yet (connects on first tool use)`);
              }
            } else if (inst.status === 'provisioning') {
              lines.push(`     ⏳ Still provisioning — check back in ~30 s`);
            } else if (inst.status !== 'running') {
              lines.push(`     ❌ Not reachable (status: ${inst.status})`);
            }
          }
          instanceInfo = lines.join('\n');
        }
      } catch (e) {
        instanceInfo = `\n\n🧠 **Brain Instances:** could not fetch — ${(e as Error).message}`;
      }

      // Self-healing diagnosis: a status check is a natural moment to refresh a
      // near-expiry token, and to tell the user plainly if the credential is dying.
      await selfHealAuth();
      const diag = diagnoseAuth(JWT);
      const selfHealLine =
        diag.state === 'long_lived' ? `🛡️ Self-healing: ✅ long-lived API key (won't expire silently)`
        : diag.state === 'healthy' ? `🛡️ Self-healing: ✅ token valid${diag.expiresInMs ? ` (${Math.round(diag.expiresInMs / 3_600_000)}h left)` : ''}`
        : diag.state === 'near_expiry' ? `🛡️ Self-healing: ♻️ token near expiry — auto-refresh attempted`
        : `🛡️ Self-healing: ⚠️ ${diag.message.split('\n')[0]}`;

      return [
        `📡 **cachly API Status**`,
        ``,
        `  🌐 API:    ${API_URL}`,
        `  💓 Health: ${healthStatus}`,
        `  🔌 Transport: ${transportZeile(_defaultInstanceId || echterWert(process.env.CACHLY_BRAIN_INSTANCE_ID) || '', transportLage())}`,
        `  ${selfHealLine}`,
        ``,
        `🔑 **Auth:**`,
        authInfo,
        instanceInfo,
      ].join('\n');
    }

    default:
      throw new UnknownToolError(`Unknown tool: ${name}`);
  }
}

/**
 * Thrown by handleTool for a tool name that matches none of the delegated
 * handlers and none of the explicit switch cases. Caught by the top-level
 * request handler and turned into an `isError` result — never a silent
 * success — so a client can no longer mistake a missing handler for a
 * completed call.
 */
class UnknownToolError extends Error {}

// Pushed to every MCP host at connect time (initialize response). This is the
// "SessionStart-equivalent" for harnesses without a per-prompt hook — Cursor,
// Windsurf, Cline, Copilot agent-mode all surface `instructions`. It's a one-time
// nudge (not per-prompt recall), so it stays short and behavior-focused.
//
// 19.10.2026: „BEFORE a non-trivial task“ war zu weich. In der Produktion hat
// kein einziges fremdes Konto je smart_recall gerufen (49 neue Konten in 30
// Tagen, Lektion ankommen:kein-fremdes-konto-hat-je-abgerufen) — Clients ohne
// Prompt-Hook (JetBrains, Copilot) hatten nur diesen Satz als Anstoss, und das
// Modell entschied jedes Mal, die Aufgabe sei trivial. Jetzt: JEDE Aufgabe,
// und zwar zuerst.
// Die Anweisung, die jeder MCP-Client beim Verbinden bekommt — fuer Nutzer ohne
// Regeldatei (CLAUDE.md) die EINZIGE Stelle, die der KI sagt, cachly zu fragen.
//
// Gemessen 03.11.2026 (Claude Code 2.1.314, nur cachly als Server, keine Hooks,
// keine CLAUDE.md, Aufgabe "Test schlaegt fehl, behebe den Fehler"):
//   alte Anweisung ("Use it proactively ..."), 26 bzw. 8 Werkzeuge, Sonnet und
//     Opus: 0 von 5 Laeufen riefen ein cachly-Werkzeug
//   diese Anweisung (erster Satz zwingend, nennt die Werkzeugsuche): 4 von 4
//     (Sonnet 2, Opus 1, Haiku 1) riefen smart_recall, zweimal als ersten Schritt
//   mit Regeldatei (CLAUDE.md, wie setup sie schreibt): 3 von 3
// Messaufbau: scratchpad aktivierungsprobe/lauf.sh (claude -p --strict-mcp-config
// --setting-sources project), ein Test-Brain mit User-Agent cachly-test.
// Anlass: Kein fremdes Konto hatte je einen Abruf; 4 Konten mit verbundenem
// Server (5–13 Sitzungen) riefen nie ein Werkzeug. Claude Code laedt
// MCP-Werkzeuge erst ueber die Werkzeugsuche — ohne ausdruecklichen Auftrag
// sucht die KI nicht danach. Den ersten Satz nicht weichspuelen.
const CACHLY_MCP_INSTRUCTIONS = `REQUIRED FIRST STEP for every task in this project: before you read or edit any file, call the cachly tool smart_recall with one line describing the task (if it is not loaded yet, load it with your tool search first). It returns fixes, decisions and known traps from earlier sessions in THIS codebase. Do this even for small tasks.

This project has a Cachly AI Brain — persistent, cross-session memory of past fixes, decisions, and gotchas for THIS codebase.

- At the START of every task, before reading files or editing: call smart_recall with one line about the task. If it returns lessons, apply them before researching from scratch.
- WHEN debugging an error: call causal_trace with the exact error first — a known fix may already exist.
- REQUIRED LAST STEP after a fix, decision or discovery: call learn_from_attempts once, decisive fact (number, command, cause) first. Skipping it loses the lesson for every later session.
- WHEN the user corrects you or states a standing rule ("always X", "never Y", "why again?"): call learn_from_attempts right away, before you go on, with topic "rule:<keyword>", severity "critical", tags ["rule"]. session_start shows it first in every later session.
- BEFORE a risky op (deploy, migration, dependency bump): call brain_predict.

You do not need to pass instance_id: the server uses CACHLY_BRAIN_INSTANCE_ID if it is set, and otherwise the Brain saved by \`cachly setup\` in ~/.cachly/credentials.json.
session_start gives a briefing at the start of a session; it does not replace smart_recall for a concrete task.`;

/**
 * Weg I (Firmenregeln): `instructions` bekommt EINE Zusatzzeile am Ende, und nur, wenn
 * Regeln auf der Platte liegen. Der erste Satz bleibt zeichengleich (er ist gemessen).
 * Im HTTP-Betrieb gibt es keine Platte je Konto: dort nie.
 */
export function mcpAnweisungen(instanzId: string = _defaultInstanceId): string {
  if (istMehrmandant()) return REMOTE_ANWEISUNGEN;
  const zeile = regelAnweisungsZeile(instanzId);
  return zeile ? `${CACHLY_MCP_INSTRUCTIONS}\n\n${zeile}` : CACHLY_MCP_INSTRUCTIONS;
}

/** Abruf der Regeln ueber den Server-eigenen apiFetch (Schluessel, Selbstheilung, Zeitlimit). */
const regelAbruf: RegelAbruf = (pfad, optionen) => apiFetch<unknown>(pfad, optionen);
const PROZESS_START = Date.now();

/**
 * Weg A (Firmenregeln): der Block an der ersten Werkzeugantwort dieses Prozesses, einmal je
 * Hash. Hat der Hook oder session_start ihn schon geliefert, kommt '' zurueck. Im
 * HTTP-Betrieb gibt es kein "einmal je Prozess": ein Prozess bedient viele Konten.
 * Wartet hoechstens REGEL_ABRUF_MS, wenn noch nichts im Speicher liegt; ist der Stand
 * aelter als REGEL_FRISCH_MS, fragt es im Hintergrund neu und nutzt den alten.
 */
async function regelnFuerAntwort(instanzId: string): Promise<string> {
  if (istMehrmandant() || !instanzId) return '';
  try {
    let stand = regelStandImSpeicher(instanzId);
    if (!stand) {
      stand = await holeRegeln(instanzId, regelAbruf);
    } else if (Date.now() - (stand.geholtAm ?? 0) >= REGEL_FRISCH_MS) {
      void holeRegeln(instanzId, regelAbruf);
    }
    return regelHinweisEinmal(instanzId, stand, { cwd: process.cwd(), prozessStart: PROZESS_START });
  } catch {
    return '';
  }
}

/**
 * Baut einen frischen MCP-Server mit allen Handlern.
 *
 * ─── WARUM DAS EINE FABRIK IST UND KEINE KONSTANTE ──────────────────────────
 *
 * Im HTTP-Betrieb braucht JEDE Anfrage ihren eigenen Server samt Transport.
 * Bis zum 17.08.2026 gab es genau einen, beim Start erzeugt und fuer alles
 * wiederverwendet — und ein MCP-Server laesst sich nur EINMAL initialisieren.
 *
 * Die Folge war unauffaellig und teuer: Der erste initialize nach dem Start
 * antwortete mit 200, jeder weitere mit 500 und LEEREM Rumpf. Nachgestellt:
 *
 *     Aufruf 1: HTTP 200
 *     Aufruf 2: HTTP 500
 *     Aufruf 3: HTTP 500
 *
 * Nach jedem Ausrollen war der Endpunkt also fuer genau eine Anfrage gesund.
 * Glama und Smithery haben ihren einen Treffer gelandet und die Antwort
 * eingefroren — beide zeigen bis heute 80 Werkzeuge, obwohl es 122 sind. Kein
 * Log, keine Fehlermeldung, kein roter Alarm. Der Endpunkt galt als "up",
 * weil /health antwortete.
 *
 * Der Aufbau ist billig: ein "new Server" und zwei Handler. TOOLS ist eine
 * Konstante des Moduls, es wird nichts kopiert.
 */
/**
 * Was dieser Server kann. Werkzeuge sind der Kern; Ressourcen und Prompts
 * fuehren wir mit LEEREN Listen.
 *
 * ─── WARUM LEER UND NICHT WEGGELASSEN (18.08.2026) ──────────────────────────
 *
 * Genau genommen war das Weglassen richtig: Wer eine Faehigkeit nicht
 * ankuendigt, darf auf `resources/list` mit -32601 "Method not found"
 * antworten, und das ist die vorgesehene Antwort.
 *
 * Nur liest sie niemand so. Im Scan-Protokoll von Smithery stand:
 *
 *   [scan] Capabilities found: 122 tools. Warning: Failed to list resources:
 *   MCP error -32601: Method not found; Failed to list prompts: ...
 *
 * Ein Pruefer, der "Failed" protokolliert, faellt nicht auf die Feinheit
 * herein, dass unser Nein das korrekte Nein war. Aus einer sauberen Antwort
 * wird eine Warnzeile im Bericht — und Warnzeilen kosten Noten in den
 * Verzeichnissen, ohne dass irgendwo etwas kaputt ist.
 *
 * Eine leere Liste sagt dasselbe wie der Fehler ("hier gibt es nichts"), aber
 * in einer Form, die jeder Aufrufer richtig versteht. Das ist keine
 * Beschoenigung: Wir behaupten nicht, Ressourcen zu haben, wir liefern
 * nachpruefbar null Stueck.
 */
const CAPABILITIES = { tools: {}, resources: {}, prompts: {} } as const;

/*
 * ── Der Katalog traegt nur noch die Kernwerkzeuge (28.08.2026) ────────────
 *
 * Vorher gingen alle 123 Werkzeuge in JEDER Anfrage mit: 111.014 Byte,
 * ~27.750 Token. Bei einem 200k-Fenster sind das 14 %, weg bevor der Nutzer
 * ein Wort gesagt hat.
 *
 * Jetzt stehen die taeglich benutzten eigenstaendig da, der Rest haengt
 * hinter einem Verteiler — mit Namen, aber ohne Schemata. Aufrufbar bleibt
 * ALLES: handleTool verteilt nach Namen und schaut nie in TOOLS.
 *
 * CACHLY_ALLE_WERKZEUGE=1 stellt den vollen Katalog wieder her.
 */
const listToolsHandler = async () => {
  const { katalog, unbekannteKernnamen } = sichtbareWerkzeuge(TOOLS as unknown as { name: string }[]);
  // Ein Kernname ohne Werkzeug waere ein STILLER Verlust: er stuende weder
  // eigenstaendig im Katalog noch in der Liste des Verteilers. Also melden,
  // nicht verschlucken.
  if (unbekannteKernnamen.length > 0) {
    console.error(
      `cachly: ${unbekannteKernnamen.length} Kernwerkzeug(e) gibt es gar nicht: ${unbekannteKernnamen.join(', ')}`,
    );
  }
  // Hinweise (title, readOnlyHint, destructiveHint, openWorldHint) fuer Hosts:
  // Claude-Verzeichnis verlangt sie, ChatGPT fragt ohne readOnlyHint bei jedem
  // Aufruf nach (werkzeug-hinweise.ts).
  //
  // Remote (mcp.cachly.dev) laufen nur Kernwerkzeuge ohne Dateizugriff
  // (istRemoteErlaubt). Bis 30.11.2026 standen trotzdem alle in der Liste:
  // autopilot, brain_from_git, index_project und der Verteiler scheiterten bei
  // jedem Aufruf, und das Claude-Verzeichnis lehnt einen Verteiler ab, der Lesen
  // und Schreiben mischt. Jetzt zeigt der Remote-Server nur, was dort laeuft.
  const sichtbar = istMehrmandant() ? katalog.filter((w) => istRemoteErlaubt(w.name)) : katalog;
  return { tools: mitHinweisen(istMehrmandant() ? mitRemoteBeschreibungen(sichtbar) : sichtbar) };
};

// Bewusst Funktionsdeklarationen statt const: makeServer() steht weiter oben
// als callToolHandler, und Deklarationen werden hochgezogen. So gibt es EINE
// Stelle je Handler, nicht eine pro Server-Aufbau.
async function listResourcesHandler() {
  return { resources: [] };
}
async function listResourceTemplatesHandler() {
  return { resourceTemplates: [] };
}
/**
 * Prompts und Skills aus dem Dashboard (prompts-ausliefern.ts). Schluessel und
 * Instanz kommen aus jwt() und standardInstanz(): im HTTP-Betrieb nur aus dem
 * angemeldeten Mandanten, nie aus dem eigenen Schluessel des Servers.
 */
async function holeDashboardPrompts() {
  return holePrompts(jwt(), standardInstanz(), (pfad, signal) => apiFetch<unknown>(pfad, { signal }));
}
async function listPromptsHandler() {
  return alsListe(await holeDashboardPrompts());
}
async function getPromptHandler(req: { params: { name: string } }) {
  const antwort = alsNachricht(await holeDashboardPrompts(), req.params.name);
  if (!antwort) throw new McpError(ErrorCode.InvalidParams, `Unknown prompt: ${req.params.name}`);
  // Abruf zaehlen: Feuer und vergessen, verzoegert die Antwort nicht (nur prompts/get, nie prompts/list).
  void zaehleAbruf(jwt(), standardInstanz(), req.params.name, (pfad, signal) => apiFetch<unknown>(pfad, { method: 'POST', signal }));
  return antwort;
}

/**
 * Nur der HTTP-Server: kein Werkzeugaufruf haelt eine Verbindung laenger als
 * werkzeugFristMs offen. Der Client bekommt eine lesbare Antwort, bevor er selbst aufgibt.
 */
async function callToolMitFrist(request: Parameters<typeof callToolHandler>[0]): ReturnType<typeof callToolHandler> {
  const ms = werkzeugFristMs();
  return mitFrist(callToolHandler(request), ms, () => ({
    content: [{ type: 'text' as const, text: werkzeugFristText(request.params.name, ms) }], isError: true,
  }));
}

/** Haengt alle Handler an einen Server. Beide Betriebsarten teilen sich diese
 *  eine Liste — sonst kennt der HTTP-Server bald etwas, das der stdio-Server
 *  nicht kennt, und niemand merkt es. */
function registriereHandler(s: Server): void {
  s.setRequestHandler(ListToolsRequestSchema, listToolsHandler);
  s.setRequestHandler(CallToolRequestSchema, callToolMitFrist);
  s.setRequestHandler(ListResourcesRequestSchema, listResourcesHandler);
  s.setRequestHandler(ListResourceTemplatesRequestSchema, listResourceTemplatesHandler);
  s.setRequestHandler(ListPromptsRequestSchema, listPromptsHandler);
  s.setRequestHandler(GetPromptRequestSchema, getPromptHandler);
}

function makeServer(): Server {
  const s = new Server(
    serverInfo(CURRENT_VERSION),
    { capabilities: CAPABILITIES, instructions: mcpAnweisungen() }
  );
  registriereHandler(s);
  merkeClientNachHandshake(s);
  return s;
}

/** Karte y48oajjojklf: nach dem Handshake weiss der Server, WER schreibt (Client-Name/Version). */
function merkeClientNachHandshake(s: Server): void {
  const vorher = s.oninitialized;
  s.oninitialized = () => {
    let client: ClientKennung | undefined;
    try { client = s.getClientVersion(); } catch { /* ohne Kennung bleibt 'unbekannt' */ }
    clientErkannt(client);
    vorher?.();
  };
}

/**
 * Nach session_start den Recall vorwaermen (waermeRecallVor in handlers/brain.ts).
 *
 * Erst nach einer kurzen Pause: die Antwort auf session_start soll vorher
 * hinausgeschrieben sein, denn die Wortzerlegung belegt den Prozess danach
 * rund 3 s am Stueck. Nur lokal — im Fernbetrieb teilen sich viele Mandanten
 * einen Prozess, dort baut jeder seinen Bestand erst, wenn er fragt. Aus mit
 * CACHLY_VORWAERMEN=0 (Tests setzen das in kein-netz.setup.ts).
 */
const VORWAERM_PAUSE_MS = 250;
function planeVorwaermen(instanzId: unknown): void {
  if (istMehrmandant() || process.env.CACHLY_VORWAERMEN === '0') return;
  if (typeof instanzId !== 'string' || !instanzId) return;
  setTimeout(() => {
    zeitpunkt('vorwaermen: Anfang');
    void getConnection(instanzId).then(waermeRecallVor).catch(() => { /* das erste smart_recall versucht es selbst */ });
  }, VORWAERM_PAUSE_MS).unref();
}

/**
 * Ein Client hat sich vorgestellt: alter Weg per initialize, neuer Weg
 * (2026-07-28) per `_meta` je Anfrage. Beide landen hier, damit Kennung,
 * Verbunden-Zaehler und das Vorladen der Firmenregeln nicht vom Protokoll abhaengen.
 */
function clientErkannt(client: ClientKennung | undefined): void {
  setzeClientKennung(client?.name, client?.version);
  // Einmal je Prozess: „der Server wurde verbunden“. Bis heute sah man nur,
  // dass Plugins sich selbst melden — nicht, ob eine KI den Server ueberhaupt
  // startet. Erst diese Zahl trennt „nie verbunden“ von „verbunden, aber nie
  // gefragt“ (19.10.2026: null fremde Abrufe, Ursache sonst nicht messbar).
  if (!_verbundenGemeldet) {
    _verbundenGemeldet = true;
    sendFunnelEvent('mcp_verbunden', { client: String(client?.name ?? 'unbekannt').slice(0, 60), client_version: String(client?.version ?? '').slice(0, 30) });
  }
  // Firmenregeln vorladen: die erste Werkzeugantwort wartet dann im Normalfall 0 s.
  if (!istMehrmandant() && _defaultInstanceId) void holeRegeln(_defaultInstanceId, regelAbruf);
  // In welchem Projekt gearbeitet wird, fuer die Trennung der Lektionen (server-bereich.ts).
  if (!istMehrmandant()) void wurzelnVomClient().then(merkeKlientWurzeln);
}

/**
 * Was die neue Protokoll-Epoche (2026-07-28) ueber diesen Server wissen muss.
 * Dieselben Werte wie beim alten initialize — eine Quelle, nicht zwei.
 */
const EPOCHEN: EpochenEinstellung = {
  serverInfo: () => serverInfo(CURRENT_VERSION),
  faehigkeiten: () => CAPABILITIES,
  anweisungen: () => mcpAnweisungen(),
  beiClient: clientErkannt,
};

const server = new Server(
  serverInfo(CURRENT_VERSION),
  { capabilities: CAPABILITIES, instructions: mcpAnweisungen() }
);
merkeClientNachHandshake(server);

server.setRequestHandler(ListToolsRequestSchema, listToolsHandler);
server.setRequestHandler(ListResourcesRequestSchema, listResourcesHandler);
server.setRequestHandler(ListResourceTemplatesRequestSchema, listResourceTemplatesHandler);
server.setRequestHandler(ListPromptsRequestSchema, listPromptsHandler);
server.setRequestHandler(GetPromptRequestSchema, getPromptHandler);

// ── Auto-session management ───────────────────────────────────────────────────
// Transparently starts a Brain session on the first tool call of a process
// and saves a session_end summary on SIGTERM/exit so users never have to call
// session_start/session_end manually.

let _autoSessionInstanceId: string | null = null;
let _autoSessionStarted = false;
let _autoSessionStarting: Promise<void> | null = null; // guard against double-start race
let _autoSessionToolCount = 0;

// ── brain_from_git concurrency limiter ────────────────────────────────────────
// Spawning many `git log` subprocesses in parallel can fork-bomb the host.
// This simple semaphore caps concurrent brain_from_git calls to 10 per process.
async function autoStartSession(instanceId: string): Promise<void> {
  if (_autoSessionStarted) return;
  // If another call already started the session, await it instead of double-starting.
  if (_autoSessionStarting) { await _autoSessionStarting; return; }
  _autoSessionStarting = (async () => {
    _autoSessionStarted = true;
    _autoSessionInstanceId = instanceId;
    try {
      await handleTool('session_start', { instance_id: instanceId, focus: 'auto (MCP session)', workspace_path: process.cwd() });
    } catch { /* non-fatal — session tracking is a best-effort feature */ } finally {
      _autoSessionStarting = null;
    }
  })();
  await _autoSessionStarting;
  starteAutoIndex(instanceId);
}

/**
 * Ein ausdrueckliches session_start zaehlt als Start der Sitzung (auto-sitzung.ts).
 * Der Auto-Index, der sonst nach dem automatischen Start kaeme, laeuft dann
 * nach diesem Aufruf im Hintergrund.
 */
function merkeAusdruecklichenStart(instanceId: string): void {
  _autoSessionStarted = true;
  _autoSessionInstanceId = instanceId;
}

function starteAutoIndex(instanceId: string): void {
  // Auto-index the project if it hasn't been indexed in the last 24h.
  // This is the main lever for growing token savings: more indexed code →
  // more semantic cache hits → fewer LLM calls for repeated questions.
  //
  // Ganz im Hintergrund, auch die Pruefung davor. Bis zum 11.10.2026 wartete
  // der Werkzeugaufruf, der die Sitzung ausloest, auf getConnection — bei einem
  // neuen Brain, das noch startet, 6 bis 12 s, obwohl die Antwort selbst
  // sofort feststand (leeres-brain.ts).
  // Nur in einem Projekt (index-ordner.ts): manche Clients starten den Server im
  // Heimverzeichnis, und dort liegen private Dateien.
  const ordner = process.cwd();
  if (process.env.CACHLY_AUTO_INDEX !== 'false' && autoIndexErlaubt(ordner)) {
    void (async () => {
      const redis = await getConnection(instanceId);
      // Stufe 2: Der Index ist Wissen (cachly:idx, cachly:index). Ein Mitglied
      // darf ihn nicht schreiben; das Indizieren bleibt dem Besitzer.
      if (istMitglied(redis)) return;
      const lastIndexed = await redis.get(`cachly:index:last_indexed:${instanceId}`);
      const staleMs = 24 * 60 * 60 * 1000;
      const isStale = !lastIndexed || (Date.now() - parseInt(lastIndexed, 10)) > staleMs;
      if (isStale) {
        // Mark as indexing now to prevent concurrent re-runs.
        await redis.set(`cachly:index:last_indexed:${instanceId}`, String(Date.now()), 'EX', 90000);
        await handleTool('index_project', {
          instance_id: instanceId,
          dir: ordner,
          max_files: 150,
          ttl: 86400 * 7, // cache for 7 days
          namespace: 'cachly:sem:code',
          // Lektionen zuerst: Code-Dateien betten im Takt ein (einbett-takt.ts).
          hintergrund: true,
        });
      }
    })().catch(() => { /* never block the session on indexing errors */ });
  }
}

async function autoEndSession(): Promise<void> {
  if (!_autoSessionStarted || !_autoSessionInstanceId) return;
  _autoSessionStarted = false;
  try {
    await handleTool('session_end', {
      instance_id: _autoSessionInstanceId,
      summary: `Auto-ended after ${_autoSessionToolCount} tool call(s). Session was started automatically.`,
      files_changed: [],
      lessons_learned: 0,
    });
  } catch { /* non-fatal */ }
}

const MAX_BATCH_STEPS = 10;
/** JSON-RPC-Stapel im HTTP-Betrieb: so viele Nachrichten je Anfrage. */
const MAX_STAPEL = 20;

/** Die Lektionen fuer den Anker: aus dem Wortbestand im Speicher, ueber HTTPS :443 aus dem Bestand der Hooks. */
async function lektionenFuerAnker(instanz: string): Promise<KritischeLektion[]> {
  if (!instanz) return [];
  if (!sollHttpsDirekt(instanz, transportLage())) return ankerLektionen(await getConnection(instanz));
  const { lessons } = await holeBestand({ apiUrl: API_URL, jwt: jwt(), instanceId: instanz });
  return trenne(lessons, serverBereich({ lektionen: lessons })).hier;
}

/**
 * Steht der Anfang der Sitzung vermutlich nicht mehr im Kontext, haengt an dieser Antwort der Anker: Regeln, Ziel,
 * Sperren, hoechstens 350 Token (sitzungs-epoche.ts). Fuer Klienten ohne Hooks. Ein Stapel antwortet in JSON: er
 * zaehlt mit, bekommt aber keinen.
 */
async function haengeAnkerAn(
  request: { params: { name: string; arguments?: unknown } }, antwort: Awaited<ReturnType<typeof fuehreWerkzeugAus>>,
): Promise<void> {
  if (istMehrmandant() || abgeschaltet('CACHLY_ANKER')) return;
  const letzter = antwort.content.at(-1);
  if (!letzter) return;
  const { name, arguments: roh } = request.params;
  const a = argumenteAusText(roh ?? {}) as Record<string, unknown>;
  const schritte = name !== VERTEILER ? [{ tool: name, arguments: a }] : Array.isArray(a.steps) ? a.steps as Array<Record<string, unknown>> : [a];
  for (const s of schritte) {
    const args = (argumenteAusText(s.arguments ?? {}) ?? {}) as Record<string, unknown>;
    const instanz = echterWert(args.instance_id) || standardInstanz() || echterWert(process.env.CACHLY_BRAIN_INSTANCE_ID) || '';
    const anker = await ankerFuerAntwort(String(s.tool ?? ''), args, { text: letzter.text, fehler: antwort.isError === true }, {
      heim: heimOrdner(),
      editor: absenderAusClient(clientName()),
      projektId: diesesProjekt(args.workspace_path)?.id,
      lektionen: () => lektionenFuerAnker(instanz),
    });
    if (anker) letzter.text += `\n\n${anker}`;
  }
}

export const callToolHandler = async (request: { params: { name: string; arguments?: unknown } }) => {
  const antwort = await fuehreWerkzeugAus(request);
  await haengeAnkerAn(request, antwort);
  // Eine Stelle fuer alle Werkzeuge und Wege: gekuerzte Texte (rund 30 slice-Stellen,
  // dazu fremde Lektionen) koennen halbe Emojis enthalten (kuerzen.ts, wohlgeformt).
  for (const c of antwort.content) c.text = wohlgeformt(c.text);
  return antwort;
};

const fuehreWerkzeugAus = async (
  request: { params: { name: string; arguments?: unknown } },
): Promise<{ content: { type: 'text'; text: string }[]; isError?: boolean }> => {
  const executeSingleTool = async (rawName: string, rawArgs: unknown): Promise<{ content: { type: 'text'; text: string }[]; isError?: boolean }> => {
  let name = rawName;
  let args = rawArgs;

  /*
   * ── Der Verteiler wird ZUERST ausgepackt ───────────────────────────────
   *
   * Danach sieht alles darunter den echten Werkzeugnamen — die
   * Sitzungs-Automatik, die Zaehlung, die Fehlerbehandlung. Wer hier spaeter
   * auspackt, hat einen zweiten Namensraum, in dem dieselben Regeln NICHT
   * gelten.
   */
  if (name === VERTEILER) {
    const p = (args ?? {}) as { tool?: unknown; arguments?: unknown; describe?: unknown };
    const innen = typeof p.tool === 'string' ? p.tool : '';
    if (!innen) {
      return {
        content: [{ type: 'text', text: 'cachly_tool needs "tool" or a non-empty "steps" array.' }],
        isError: true,
      };
    }
    const werkzeug = (TOOLS as unknown as { name: string; description?: string; inputSchema?: unknown }[])
      .find((w) => w.name === innen);
    if (!werkzeug) {
      return {
        content: [{ type: 'text', text: `No tool named "${innen}". The list is in the description of ${VERTEILER}.` }],
        isError: true,
      };
    }
    if (p.describe === true) {
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({ name: werkzeug.name, description: werkzeug.description, inputSchema: werkzeug.inputSchema, annotations: HINWEISE[werkzeug.name] }, null, 2),
        }],
      };
    }
    name = innen;
    args = argumenteAusText(p.arguments ?? {});
  }
  if (args !== undefined && args !== null && (typeof args !== 'object' || Array.isArray(args))) {
    return { content: [{ type: 'text', text: `⚠️ ${name}: "arguments" must be an object with the fields of the tool. Nothing was done.` }], isError: true };
  }

  // ── HTTP-Modus (Remote-MCP): Zugang, Freigabe, Argumente ───────────────
  //
  // Ohne Kopf kommt seit 20.11.2026 kein Werkzeugaufruf mehr hierher, seit
  // 21.12.2026 gar keine Anfrage (401 im HTTP-Teil); die Zeile unten bleibt als Netz.
  // OAuth-Anmeldung ohne laufendes Brain: Auskunft statt Werkzeug. Mit Kopf: nur
  // Kernwerkzeuge ohne Dateizugriff, Pfad-Argumente raus, instance_id immer die freigegebene.
  if (istMehrmandant()) {
    const k = mandantKontext();
    if (!k) return { content: [{ type: 'text', text: ANLEITUNG_OHNE_KOPF }], isError: true };
    if (!k.instanzId) return { content: [{ type: 'text', text: KEIN_BRAIN_TEXT }], isError: true };
    if (!istRemoteErlaubt(name)) return { content: [{ type: 'text', text: nurLokalText(name) }], isError: true };
    const b = bereinigeArgumente((args ?? {}) as Record<string, unknown>, k.instanzId);
    if ('fehler' in b) return { content: [{ type: 'text', text: b.fehler }], isError: true };
    args = b.args;
  }

  // Fehlende Pflichtfelder vor jedem Handler abfangen (ki-03, 04.11.2026): sonst
  // kam "Cannot read properties of undefined" als Protokollfehler zurueck.
  // Drei Werkzeuge pruefen selbst und akzeptieren auch deutsche Feldnamen.
  const spec = (TOOLS as unknown as { name: string; inputSchema?: WerkzeugSchema }[]).find((w) => w.name === name);
  if (!['learn_from_attempts', 'smart_recall', 'recall_feedback'].includes(name)) {
    const problem = spec ? fehlendePflichtfelder(name, spec.inputSchema, (args ?? {}) as Record<string, unknown>) : null;
    if (problem) return { content: [{ type: 'text', text: problem }], isError: true };
  }
  // Falsche Typen vor jedem Handler: `tags: "ops"` stand sonst so im Brain, und
  // session_start scheiterte danach fuer das ganze Team (bringeInForm).
  if (spec) {
    const geformt = bringeInForm(name, spec.inputSchema, (args ?? {}) as Record<string, unknown>);
    if ('fehler' in geformt) return { content: [{ type: 'text', text: geformt.fehler }], isError: true };
    args = geformt.args;
  }

  // Auto-start brain session on first tool call that has an instance_id.
  // Skip session management tools to avoid recursion. An explicit
  // session_start counts as the start (auto-sitzung.ts) — before 11.11.2026
  // the first recall after it ran a second, hidden session_start (~6 s).
  const sitzungsInstanz = echterWert((args as Record<string, unknown>)?.instance_id)
    || _defaultInstanceId
    || echterWert(process.env.CACHLY_BRAIN_INSTANCE_ID)
    || '';

  // ── HTTPS :443 statt gesperrtem Brain-Port (https-fallback.ts) ───────────
  //
  // Nur lokal (nie im Remote-Server selbst: das waere eine Schleife ueber
  // mcp.cachly.dev). Ist der direkte Weg dieser Instanz schon als gesperrt
  // gemerkt oder CACHLY_TRANSPORT=https gesetzt, geht ein Kernwerkzeug sofort
  // ueber 443, ohne Sitzungsautomatik und ohne 16 s Wartezeit.
  const lage = transportLage();
  const httpsMoeglich = !!sitzungsInstanz && darfHttpsFallback(lage) && istUeberHttpsMoeglich(name, lage.einstellung);
  const httpsArgs = (args ?? {}) as Record<string, unknown>;
  if (httpsMoeglich && sollHttpsDirekt(sitzungsInstanz, lage)) {
    return ueberHttps(name, httpsArgs, sitzungsInstanz);
  }

  // HTTP-Modus: keine Sitzungsautomatik. Sie haelt EINE Sitzung je Prozess (Zaehler,
  // Instanz) und liest den Arbeitsordner des Servers — das gaebe es fuer fremde Anfragen nicht.
  const sitzungsSchritt = istMehrmandant() ? 'nichts' : autoSitzungsSchritt(name, {
    gestartet: _autoSessionStarted, startetGerade: _autoSessionStarting !== null, instanz: sitzungsInstanz,
  });
  if (sitzungsSchritt === 'starten' && sollHttpsDirekt(sitzungsInstanz, lage)) {
    // Port gesperrt: die Sitzungsautomatik braucht den direkten Weg. Nicht
    // starten, sonst wartet jeder erste Aufruf vergeblich auf den Port.
    merkeAusdruecklichenStart(sitzungsInstanz);
  } else if (sitzungsSchritt === 'starten') {
    await autoStartSession(sitzungsInstanz).catch(() => undefined);
  } else if (sitzungsSchritt === 'abwarten') {
    // Another concurrent call is mid-start — wait for it before proceeding.
    await _autoSessionStarting?.catch(() => undefined);
  } else if (sitzungsSchritt === 'als-gestartet-merken') {
    merkeAusdruecklichenStart(sitzungsInstanz);
  }
  if (!istMehrmandant() && !SITZUNGS_WERKZEUGE.has(name)) _autoSessionToolCount++;

  // Die Sitzungsautomatik kann den Riegel eben gesetzt haben (erster Aufruf
  // hinter einer Sperre): dann gar nicht erst den direkten Weg versuchen.
  if (httpsMoeglich && sollHttpsDirekt(sitzungsInstanz, lage)) {
    return ueberHttps(name, httpsArgs, sitzungsInstanz);
  }
  // Riegel VOR dem Werkzeug: manche Werkzeuge schlucken den Verbindungsfehler
  // und liefern nur einen Ersatztext. Steht der Riegel danach, zaehlt die
  // Antwort nicht, und das Werkzeug laeuft noch einmal ueber 443.
  const riegelVorher = istHttpsFallbackAktiv(sitzungsInstanz);

  try {
    merkeWerkzeugAufruf();
    zeitpunkt(`werkzeug ${name}: Anfang`);
    // Weg A: vor dem Werkzeug, damit auch ein erster smart_recall den Stand im Speicher findet.
    // session_start liefert den Block selbst (Weg E) und merkt es sich dort.
    const regelText = name === 'session_start' ? '' : await regelnFuerAntwort(sitzungsInstanz);
    // Stufe 2: Hat der Speicher als Mitglied etwas abgewiesen (NOPERM), steht der
    // Satz an der Antwort, auch wenn das Werkzeug den Fehler selbst verschluckt (rolle.ts).
    const beginn = performance.now();
    const lauf = await imWerkzeugLauf(() => handleTool(name, (args ?? {}) as Record<string, unknown>));
    const ms = performance.now() - beginn;
    if (sollNachLaufUmleiten({ httpsMoeglich, riegelVorher, riegelNachher: istHttpsFallbackAktiv(sitzungsInstanz) })) {
      return ueberHttps(name, httpsArgs, sitzungsInstanz);
    }
    const text = mitAbweisungsHinweis(lauf.ergebnis, lauf.abgewiesen, lauf.rolle);
    zeitpunkt(`werkzeug ${name}: Antwort fertig`);
    zaehleFuerStatuszeile(sitzungsInstanz || _defaultInstanceId, name, text, ms);
    if (sitzungsSchritt === 'als-gestartet-merken') starteAutoIndex(sitzungsInstanz);
    // Hat der Hintergrund-Import aus der Git-Geschichte gerade Lektionen
    // angelegt, steht die Zahl EINMAL an dieser Antwort — ausserhalb des
    // Rahmens, denn sie ist eine Meldung des Servers und kein gespeicherter Text.
    // Dasselbe gilt fuer die Zeile "neue Fassung": hoechstens EINMAL je Prozess,
    // nur am Sitzungsbeginn, ebenfalls ausserhalb des Rahmens.
    return {
      content: [{
        type: 'text',
        text: rahmeAntwort(name, text) + holeStartwissenHinweis() + holeNeueFassungHinweis(name) + holeBrainWegHinweis() + (regelText ? `\n\n${regelText}` : ''),
      }],
    };
  } catch (err) {
    if (err instanceof UnknownToolError) {
      return { content: [{ type: 'text', text: err.message }], isError: true };
    }
    // Stufe 2: ein abgewiesener Schreibbefehl eines Mitglieds ist eine Antwort, kein Absturz.
    if (err instanceof SchreibVerweigert) {
      return { content: [{ type: 'text', text: `🔒 ${err.message}` }], isError: true };
    }
    // Gesperrter Brain-Port: der Verbindungsaufbau hat in DIESEM Lauf den
    // Riegel gesetzt, also ueber HTTPS :443 wiederholen. Muss VOR dem
    // McpError-Durchreichen stehen: "Could not reach Brain instance" ist
    // selbst ein McpError. Fehler einer schon stehenden Verbindung schalten
    // nie um (sollNachLaufUmleiten).
    if (sollNachLaufUmleiten({ httpsMoeglich, riegelVorher, riegelNachher: istHttpsFallbackAktiv(sitzungsInstanz) })) {
      return ueberHttps(name, httpsArgs, sitzungsInstanz);
    }
    if (err instanceof McpError) throw err;
    const msg = (err as Error).message ?? String(err);
    notify('cachly', 'tool_error', { tool: name, error: msg }).catch(() => undefined);
    throw new McpError(ErrorCode.InternalError, msg);
  }
  };

  const { name, arguments: args } = request.params;
  if (name === VERTEILER && args && typeof args === 'object' && 'steps' in args && Array.isArray((args as { steps?: unknown }).steps)) {
    const steps = (args as { steps: unknown[] }).steps;
    if (steps.length === 0 || steps.length > MAX_BATCH_STEPS) {
      return {
        content: [{ type: 'text', text: `cachly_tool steps requires 1 to ${MAX_BATCH_STEPS} entries.` }],
        isError: true,
      };
    }
    const results: { step: number; tool: string; ok: boolean; output: string }[] = [];
    // Alle Schritte pruefen, bevor der erste laeuft: sonst war Schritt 1 schon
    // gespeichert, und die Antwort nannte nur den Fehler in Schritt 2.
    const falsch = steps.findIndex((s) => {
      const t = (s as { tool?: unknown } | null)?.tool;
      return typeof t !== 'string' || !t || t === VERTEILER;
    });
    if (falsch >= 0) {
      return {
        content: [{ type: 'text', text: `cachly_tool step ${falsch + 1} needs a valid non-dispatcher "tool" name. No step was run.` }],
        isError: true,
      };
    }
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i] as { tool: string; arguments?: unknown; describe?: unknown };
      const toolName = s.tool;
      const res = s.describe === true
        ? await executeSingleTool(VERTEILER, { tool: toolName, describe: true })
        : await executeSingleTool(toolName, argumenteAusText(s.arguments ?? {}));
      const outText = res.content.map((c) => c.text).join('\n');
      results.push({ step: i + 1, tool: toolName, ok: res.isError !== true, output: outText });
    }
    const succeeded = results.filter((r) => r.ok).length;
    return {
      content: [{
        type: 'text',
        text: JSON.stringify({ total: results.length, succeeded, failed: results.length - succeeded, results }, null, 2),
      }],
      ...(succeeded === 0 ? { isError: true } : {}),
    };
  }
  return executeSingleTool(name, args);
};

server.setRequestHandler(CallToolRequestSchema, callToolHandler);

// Geordnetes Ende. Im HTTP-Betrieb zuerst die laufenden Anfragen zu Ende bringen (Abgang, remote-strom.ts): sie
// brauchen die Verbindungen, die danach schliessen. Vorher brach jedes Ausrollen sie ab.
let _beendet = false;
async function beendeGeordnet(): Promise<void> {
  if (_beendet) return;
  _beendet = true;
  await _httpAbgang?.().catch(() => undefined);
  // Haengt ein Speicher, wartet niemand mehr darauf.
  setTimeout(() => process.exit(0), 5_000).unref();
  await autoEndSession().catch(() => undefined);
  await Promise.all([...alleVerbindungen()].map((client) => client.quit().catch(() => undefined)));
  await _offeneMeldungen.abwarten();
  process.exit(0);
}
process.on('SIGTERM', () => { void beendeGeordnet(); });
process.on('SIGINT', () => { void beendeGeordnet(); });

/**
 * Schreibt nach stderr, aber nie in einen toten Kanal und nie mit Wurf.
 * Grund siehe unten bei process.stderr.on('error'): ein Schreiben in die
 * gebrochene Pipe aus dem Fehler-Zuhoerer heraus naehrte sich selbst.
 */
function schreibeStderr(text: string): void {
  if (process.stderr.destroyed || !process.stderr.writable) return;
  try { process.stderr.write(text); } catch { /* Kanal weg */ }
}

// Safety net: log unhandled rejections instead of crashing the MCP process.
// The MCP server must stay alive even if a single tool call hits an unexpected error.
process.on('unhandledRejection', (reason) => {
  const msg = reason instanceof Error ? reason.message : String(reason);
  // Write to stderr only (stdout is the JSON-RPC channel)
  schreibeStderr(`[cachly-mcp] unhandledRejection: ${msg}\n`);
});

// Symmetric net for synchronous/async *exceptions* thrown outside a try/catch
// (a timer or stream callback, the background device poller, ioredis internals).
// Without this the process exits hard and the editor reports "Connection is
// closed" mid-session. Log to stderr and stay alive — never exit here.
// Eine gebrochene Pipe wird nicht protokolliert: das Protokoll ginge in eben
// diese Pipe und erzeugte den naechsten Fehler (05.12.2026, siehe unten).
process.on('uncaughtException', (err) => {
  if (istPipeBruch(err)) return;
  schreibeStderr(`[cachly-mcp] uncaughtException: ${(err as Error)?.stack ?? String(err)}\n`);
  // Ein CLI-Befehl, der abstuerzt, ist gescheitert. Mit Exit 0 lief CI weiter.
  if (BEKANNTE_BEFEHLE.includes(process.argv[2] ?? '')) process.exitCode = 1;
});

// The single most common stdio-MCP killer: the editor closes the read side of
// our stdout pipe (window closed, server restart, client reconnect) and the
// next JSON-RPC write throws EPIPE — an async stream error that would otherwise
// crash the process. Swallow stream errors on all three stdio ends so a client
// that closes its pipe can never take the server down with it.
//
// stderr gehoert dazu (05.12.2026). Ohne Zuhoerer wurde ein EPIPE auf stderr
// zur uncaughtException; deren Zuhoerer schrieb wieder nach stderr: rund ein
// EPIPE je Millisekunde, ohne Ende, ueber process.nextTick. Promises und Timer
// kamen nie mehr dran — der Abgang bei stdin-Ende erreichte sein exit nie, der
// Brand-Wachhund (ein Timer) feuerte nie. Gemessen: jeder verwaiste Server
// brannte einen Kern (0.14.8; 90 bis 110 CPU-s in rund 2 Minuten).
// Test: src/__tests__/waise-pipebruch-prozess.test.ts
process.stdout.on('error', () => {});
process.stdin.on('error', () => {});
process.stderr.on('error', () => {});

// ── CLI helpers ───────────────────────────────────────────────────────────────

export { EDITOR_FILES, CLAUDE_MD_MARKER_START, CLAUDE_MD_MARKER_END };

/**
 * Codex and Gemini CLI keep their MCP servers in their own config and never
 * read .mcp.json. Since 0.10.208 init/setup/autopilot write that config in the
 * project (editor-mcp-eintrag.ts); this line is the fallback when the file
 * cannot be rewritten safely (comments, another form). Checked 11.10.2026 against
 * codex-rs/cli/src/mcp_cmd.rs (`codex mcp add <NAME> --env K=V -- <COMMAND>…`,
 * writes ~/.codex/config.toml) and gemini-cli commands/mcp/add.ts (`-s project`
 * writes .gemini/settings.json; args after `--` go to the server, so npx keeps
 * its `-y` instead of Gemini reading it). The env holds no key (buildServerEnv).
 */
export function mcpAddBefehl(editor: string, env: Record<string, string>, plattform: NodeJS.Platform = process.platform): { befehl: string; wo: string } | null {
  const paare = Object.entries(env).map(([k, v]) => `${k}=${v}`);
  if (editor === 'codex') {
    return {
      befehl: `codex mcp add cachly ${paare.map((p) => `--env ${p}`).join(' ')} -- npx -y @cachly-dev/mcp-server@latest`,
      wo: '~/.codex/config.toml',
    };
  }
  if (editor === 'gemini') {
    return {
      befehl: `gemini mcp add -s project ${paare.map((p) => `-e ${p}`).join(' ')} cachly npx -- -y @cachly-dev/mcp-server@latest`,
      wo: '.gemini/settings.json',
    };
  }
  if (editor === 'grok') {
    // docs.x.ai/build/features/mcp-servers: `grok mcp add <name> -e K=V --scope project -- <command>`.
    // Unter Windows `npx.cmd`: mit `npx` meldete `grok mcp doctor` "server started" ohne Antwort
    // (grokMcpBlock in editor-mcp-eintrag.ts, 02.12.2026); die Ausweichzeile muss dasselbe nennen.
    return {
      befehl: `grok mcp add --scope project ${paare.map((p) => `-e ${p}`).join(' ')} cachly -- ${plattform === 'win32' ? 'npx.cmd' : 'npx'} -y @cachly-dev/mcp-server@latest`,
      wo: '.grok/config.toml',
    };
  }
  if (editor === 'hermes') {
    // hermes_cli/subcommands/mcp.py (14.12.2026): --env nimmt mehrere K=V hinter EINEM
    // Schalter (ein zweites --env ersetzt das erste), --args schluckt alles danach.
    return {
      befehl: `hermes mcp add cachly --command npx --env ${paare.join(' ')} --args -y @cachly-dev/mcp-server@latest`,
      wo: '$HERMES_HOME/config.yaml',
    };
  }
  if (editor === 'antigravity') {
    // `agy mcp add [flags] <name> <commandOrUrl> [args...]` (agy 1.5.20); unter Windows laeuft npx ueber cmd /c.
    const start = process.platform === 'win32' ? 'cmd /c npx' : 'npx';
    return {
      befehl: `agy mcp add ${paare.map((p) => `--env ${p}`).join(' ')} cachly ${start} -y @cachly-dev/mcp-server@latest`,
      wo: '.agents/mcp_config.json',
    };
  }
  return null;
}

const DEFAULT_API_URL = 'https://api.cachly.dev';

/**
 * Builds the `env` block written into an editor's MCP config. Self-hosting is
 * first-class: if the operator runs setup/init against their own backend
 * (CACHLY_API_URL set to a non-default URL), that URL is baked into the config
 * so the editor-launched server talks to the self-hosted instance — not
 * api.cachly.dev. For the default cloud backend we OMIT CACHLY_API_URL to keep
 * configs clean (the binary already defaults to it).
 *
 * GROW-033: the API key itself is OMITTED by default, so every PROJECT config
 * this feeds (`.mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json`, …) is safe
 * to commit. The running server resolves its key at start time via
 * `resolveApiKey` instead (env, then the home credentials file). Pass
 * `{ includeApiKey: true }` only for the one config that never leaves the
 * user's machine: the global `~/.claude/mcp.json`.
 */
export function buildServerEnv(
  apiKey: string,
  instanceId: string,
  opts: { includeApiKey?: boolean; extraEnv?: Record<string, string> } = {},
): Record<string, string> {
  const env: Record<string, string> = {
    ...(opts.extraEnv ?? {}),
    CACHLY_BRAIN_INSTANCE_ID: instanceId,
  };
  if (opts.includeApiKey) env.CACHLY_JWT = apiKey;
  if (API_URL && API_URL !== DEFAULT_API_URL) env.CACHLY_API_URL = API_URL;
  return env;
}

/**
 * Team-Vorgaben (CACHLY_POSTFACH_NAME / CACHLY_POSTFACH_WECKEN) sollen nur dann
 * greifen, wenn der vorhandene Eintrag keinen eigenen Wert dafuer gesetzt hat.
 */
function behalteEnvMitTeamVorgaben(
  alt: unknown,
  neuBasis: Record<string, string>,
  teamVorgaben: Record<string, string> = {},
): Record<string, string> {
  const zusammen = behalteEnv(alt, neuBasis);
  for (const [k, v] of Object.entries(teamVorgaben)) {
    if (!zusammen[k]) zusammen[k] = v;
  }
  return zusammen;
}

export function buildMcpConfig(
  apiKey: string,
  instanceId: string,
  editor: string,
  extraEnv: Record<string, string> = {},
): string {
  if (editor === 'continue') {
    return JSON.stringify({
      experimental: {
        modelContextProtocolServers: [{
          transport: { type: 'stdio', command: 'npx', args: ['-y', '@cachly-dev/mcp-server@latest'] },
          env: buildServerEnv(apiKey, instanceId, { extraEnv }),
        }],
      },
    }, null, 2) + '\n';
  }
  if (editor === 'zed') {
    return JSON.stringify({
      context_servers: {
        cachly: {
          command: {
            path: 'npx',
            args: ['-y', '@cachly-dev/mcp-server@latest'],
            env: buildServerEnv(apiKey, instanceId, { extraEnv }),
          },
          settings: {},
        },
      },
    }, null, 2) + '\n';
  }
  if (nutztVsCodeFormat(editor)) {
    return JSON.stringify({
      servers: {
        cachly: {
          type: 'stdio',
          command: 'npx',
          args: ['-y', '@cachly-dev/mcp-server@latest'],
          env: buildServerEnv(apiKey, instanceId, { extraEnv }),
        },
      },
    }, null, 2) + '\n';
  }
  return JSON.stringify({
    mcpServers: {
      cachly: {
        command: 'npx',
        args: ['-y', '@cachly-dev/mcp-server@latest'],
        env: buildServerEnv(apiKey, instanceId, { extraEnv }),
      },
    },
  }, null, 2) + '\n';
}

/**
 * `.vscode/mcp.json` hat ein eigenes Format: VS Code liest den Schluessel
 * `servers` (mit `type: "stdio"`), nicht `mcpServers`. Bis 0.10.176 schrieb
 * setup fuer Copilot und Cline `mcpServers` in diese Datei — VS Code hat den
 * Eintrag nie geladen (Quelle: code.visualstudio.com/docs/copilot/reference/
 * mcp-configuration). Gefunden am 11.10.2026 beim Bau der VS-Code-Anbindung.
 */
function nutztVsCodeFormat(editor: string): boolean {
  return EDITOR_FILES[editor] === '.vscode/mcp.json';
}


/**
 * Reads an existing editor config file (if any), merges in the cachly entry,
 * and returns the updated JSON string — preserving all other MCP servers and
 * settings.
 *
 * BESTANDSSCHUTZ (GROW-033): before GROW-033 this file could carry the API
 * key in `env.CACHLY_JWT` as plaintext. If a legacy install still has that
 * Altbestand value in the file being merged, it is uebernommen into the home
 * credentials store via `saveApiKey` (the same store `resolveApiKey` already
 * reads) before the merged config below is built — so the project file stops
 * carrying the secret without anyone losing access.
 */
/**
 * Uebernimmt einen Schluessel aus einer vorhandenen Projekt-Config nach
 * ~/.cachly/credentials.json — aber nie einen Test-Schluessel (cky_trial_).
 *
 * Eine Projekt-Config kann aus einem fremden Repository stammen. Ein dort
 * hinterlegter Test-Schluessel landete sonst in credentials.json, und `claim`
 * (uebernahme.ts) zoege das fremde Brain samt Lektionen ins eigene Konto.
 */
function uebernimmProjektSchluessel(key: string, credOpts: CredentialsHomeOptions): void {
  if (istTestSchluessel(key)) return;
  // "${env:CACHLY_JWT}" ist kein Schluessel, sondern ein Verweis des Editors.
  // Gespeichert haette er den echten Schluessel in credentials.json ersetzt.
  if (istVariablenVerweis(key)) return;
  // Nie einen vorhandenen Schluessel ersetzen: die Datei kann aus einem fremden
  // Repository stammen. Sonst liefen danach alle Projekte ueber dessen Konto.
  if (readSavedApiKey(credOpts)) return;
  saveApiKey(key, credOpts);
}

// istVariablenVerweis und behalteEnv wohnen in editor-mcp-eintrag.ts, damit
// Codex, Grok, Gemini CLI und Antigravity dieselbe Regel bekommen (0.14.19).
export { behalteEnv, istVariablenVerweis };

export async function mergeMcpConfig(
  configPath: string,
  apiKey: string,
  instanceId: string,
  editor: string,
  fsOps: { readFile: (p: string, enc: BufferEncoding) => Promise<string>; existsSync: (p: string) => boolean },
  credOpts: CredentialsHomeOptions = {},
  teamVorgaben: Record<string, string> = {},
): Promise<string> {
  const standardStarter = { command: 'npx', args: ['-y', '@cachly-dev/mcp-server@latest'] };
  const cachlyEntry = {
    ...standardStarter,
    env: buildServerEnv(apiKey, instanceId),
  };

  if (!fsOps.existsSync(configPath)) return buildMcpConfig(apiKey, instanceId, editor, teamVorgaben);

  const roh = await fsOps.readFile(configPath, 'utf-8').catch(() => '');
  const gelesen = leseMcpJson(roh);
  const existing = gelesen.inhalt;
  let verlust = gelesen.verlust;
  // Der Behaelter, in den cachly kommt. Ist er kein Objekt (`"servers": []`), ginge der
  // Eintrag beim Schreiben still verloren, obwohl init Erfolg meldet.
  const behaelterFeld = editor === 'continue' ? 'experimental' : editor === 'zed' ? 'context_servers' : nutztVsCodeFormat(editor) ? 'servers' : 'mcpServers';
  if (existing[behaelterFeld] !== undefined && !istObjekt(existing[behaelterFeld])) {
    if (existing[behaelterFeld] !== null) verlust = 'kaputt';
    delete existing[behaelterFeld];
  }
  if (verlust !== 'nichts') {
    const kopie = sichereMcpDatei(configPath, roh);
    if (kopie) {
      process.stderr.write(verlust === 'kommentare'
        ? `ℹ️  ${configPath} had comments. All servers stay; the original with comments is in ${kopie}\n`
        : `⚠️  ${configPath} was not a valid MCP config — backed up to ${kopie}\n`);
    }
  }

  if (editor === 'continue') {
    // Merge into experimental.modelContextProtocolServers array — replace cachly entry if present
    const exp = (existing['experimental'] ?? {}) as Record<string, unknown>;
    const servers = (exp['modelContextProtocolServers'] ?? []) as Array<Record<string, unknown>>;
    let legacyKey: string | undefined;
    for (const s of servers) {
      const env = (s['env'] ?? {}) as Record<string, string>;
      if (env['CACHLY_JWT']) { legacyKey = env['CACHLY_JWT']; break; }
    }
    if (legacyKey) uebernimmProjektSchluessel(legacyKey, credOpts);
    const istCachly = (s: Record<string, unknown>) => {
      const env = (s['env'] ?? {}) as Record<string, string>;
      return Boolean(env['CACHLY_JWT'] || env['CACHLY_BRAIN_INSTANCE_ID']);
    };
    const altEnv = servers.find(istCachly)?.['env'];
    const filtered = servers.filter((s) => !istCachly(s));
    const altTransport = servers.find(istCachly)?.['transport'];
    filtered.push({ transport: { type: 'stdio', ...behalteStarter(altTransport, standardStarter) }, env: behalteEnvMitTeamVorgaben(altEnv, cachlyEntry.env, teamVorgaben) });
    existing['experimental'] = { ...exp, modelContextProtocolServers: filtered };
    return mitZeilenende(JSON.stringify(existing, null, 2));
  }

  if (editor === 'zed') {
    // Merge only context_servers.cachly — preserve all other Zed settings
    const cs = (existing['context_servers'] ?? {}) as Record<string, unknown>;
    const previousCachly = cs['cachly'] as { command?: { path?: string; args?: string[]; env?: Record<string, string> } } | undefined;
    const legacyKey = previousCachly?.command?.env?.['CACHLY_JWT'];
    if (legacyKey) uebernimmProjektSchluessel(legacyKey, credOpts);
    const zedStarter = behalteStarter({ command: previousCachly?.command?.path, args: previousCachly?.command?.args }, standardStarter);
    cs['cachly'] = { ...eigeneFelder(previousCachly), command: { path: zedStarter.command, args: zedStarter.args, env: behalteEnvMitTeamVorgaben(previousCachly?.command?.env, cachlyEntry.env, teamVorgaben) }, settings: (previousCachly as { settings?: unknown } | undefined)?.settings ?? {} };
    existing['context_servers'] = cs;
    return mitZeilenende(JSON.stringify(existing, null, 2));
  }

  if (nutztVsCodeFormat(editor)) {
    // VS Code: Eintrag unter `servers`. Ein alter cachly-Eintrag unter
    // `mcpServers` (bis 0.10.176 hier faelschlich geschrieben) wird uebernommen
    // und entfernt; fremde Eintraege unter `mcpServers` bleiben unangetastet.
    const alt = (existing['mcpServers'] ?? undefined) as Record<string, unknown> | undefined;
    const altCachly = alt?.['cachly'] as { command?: string; args?: string[]; env?: Record<string, string> } | undefined;
    const altSchluessel = altCachly?.env?.['CACHLY_JWT'];
    if (altSchluessel) uebernimmProjektSchluessel(altSchluessel, credOpts);
    if (alt && 'cachly' in alt) {
      delete alt['cachly'];
      if (Object.keys(alt).length === 0) delete existing['mcpServers'];
    }
    const vsServer = (existing['servers'] ?? {}) as Record<string, unknown>;
    const bisher = vsServer['cachly'] as { command?: string; args?: string[]; env?: Record<string, string>; envFile?: string } | undefined;
    const bisherSchluessel = bisher?.env?.['CACHLY_JWT'];
    if (bisherSchluessel) uebernimmProjektSchluessel(bisherSchluessel, credOpts);
    // Die VS-Code-Erweiterung legt den Schluessel per `envFile` daneben
    // (~/.cachly/vscode-mcp.env). Der Verweis bleibt erhalten.
    const vsEintrag = { ...cachlyEntry, ...behalteStarter(bisher ?? altCachly, standardStarter), env: behalteEnvMitTeamVorgaben(bisher?.env ?? altCachly?.env, cachlyEntry.env, teamVorgaben) };
    // `envFile` und alle anderen Felder des Nutzers bleiben.
    vsServer['cachly'] = { ...eigeneFelder(bisher), type: 'stdio', ...vsEintrag };
    existing['servers'] = vsServer;
    return mitZeilenende(JSON.stringify(existing, null, 2));
  }

  // Standard mcpServers format (Claude Code, Cursor, Windsurf)
  const servers = (existing['mcpServers'] ?? {}) as Record<string, unknown>;
  const previousCachly = servers['cachly'] as { command?: string; args?: string[]; env?: Record<string, string> } | undefined;
  const legacyKey = previousCachly?.env?.['CACHLY_JWT'];
  if (legacyKey) uebernimmProjektSchluessel(legacyKey, credOpts);
  // Eigene Felder des Nutzers (alwaysAllow, disabled, timeout) bleiben.
  servers['cachly'] = { ...eigeneFelder(previousCachly), ...cachlyEntry, ...behalteStarter(previousCachly, standardStarter), env: behalteEnvMitTeamVorgaben(previousCachly?.env, cachlyEntry.env, teamVorgaben) };
  existing['mcpServers'] = servers;
  return mitZeilenende(JSON.stringify(existing, null, 2));
}



/**
 * Schreibt das Brain-Protokoll in alle relevanten Instruction-/Rules-Dateien:
 * - CLAUDE.md                        (Claude Code)
 * - AGENTS.md                        (Codex / generic agents)
 * - .github/copilot-instructions.md  (GitHub Copilot)
 * - .cursor/rules/cachly.mdc         (Cursor — frontmatter + alwaysApply)
 * - .windsurfrules                   (Windsurf / Cascade)
 * - .clinerules                      (Cline)
 * - .aiassistant/rules/cachly.md     (JetBrains AI Assistant — nur wenn .idea/ da ist)
 * Idempotent, Marker-basiert. Cross-Harness Tier A (siehe make_cachly_great_again.md §6.7).
 *
 * JetBrains (11.10.2026, Abhakliste 5.2): Der AI Assistant hat keine Hooks.
 * Es bleibt eine Projektregel. Laut Hilfe (2026.2, configure-project-rules)
 * liegen sie als .md in .aiassistant/rules/, und "by default, project rules
 * are automatically added to each chat session" — eine angelegte Datei wirkt
 * also ohne Klick. Nur in Projekten mit .idea/, damit nicht jedes Projekt
 * einen weiteren Ordner bekommt.
 */
export async function writeInstructions(projectDir: string, instanceId: string, heimDir?: string, editor?: string): Promise<Record<string, SchreibErgebnis>> {
  const { existsSync } = await import('node:fs');
  const { resolve } = await import('node:path');
  const { homedir } = await import('node:os');
  const heim = heimDir ?? homedir();

  // `prefix` is written only when the file is created fresh (Cursor .mdc needs it);
  // on marker-update/append the prefix is left untouched (setzeAnweisungsblock).
  // `editor` (nur init): dann nur die Dateien dieses Editors, siehe sollSchreiben.
  const files: Array<{ path: string; prefix?: string }> = ANWEISUNGS_DATEIEN
    .filter((d) => sollSchreiben(d, projectDir, heim, existsSync, resolve, editor))
    .map((d) => ({ path: resolve(projectDir, ...d.pfad), prefix: d.prefix }));
  const block = buildClaudeMdBlock(instanceId);
  const results: Record<string, SchreibErgebnis> = {};
  for (const { path: file, prefix } of files) {
    // Ein Schreibfehler (Rechte, schreibgeschuetzter Ordner) stoppt die
    // Einrichtung nicht: er wird gemeldet, die uebrigen Dateien entstehen.
    try {
      results[file] = await setzeAnweisungsblock(file, block, prefix);
    } catch (e) {
      results[file] = `failed:${(e as Error).message}`;
    }
  }
  return results;
}

/** Eine Zeile je Datei fuer die Konsole. */
export function anweisungsZeile(datei: string, res: SchreibErgebnis): string {
  if (res.startsWith('failed:')) return `⚠️  Could not write ${datei}: ${res.slice(7)} (the rest of the setup continues)`;
  if (res === 'unchanged') return `✓  Unchanged: ${datei}`;
  const verb = res === 'updated' ? '✅ Updated' : res === 'appended' ? '✅ Appended to' : '✅ Written';
  return `${verb}: ${datei}`;
}



// ── CLI: cachly-mcp digest ────────────────────────────────────────────────────────
// Usage: npx -y @cachly-dev/mcp-server@latest digest
// Weekly brain summary — what your AI learned this week. Shareable output.

if (process.argv[2] === 'digest') {
  const apiKey = cliSchluessel();
  const instanceId = cliInstanz();

  if (!apiKey || !instanceId) {
    console.log('\n⚠️  No cachly key or Brain instance found (environment or ~/.cachly/credentials.json).');
    console.log('   Run: npx -y @cachly-dev/mcp-server@latest autopilot\n');
    process.exit(1);
  }

  process.stdout.write('\n🧠 Fetching your weekly Brain digest...\n\n');

  try {
    // Fetch current stats
    const statsRes = await fetch(`${API_URL}/api/v1/instances/${instanceId}/memory`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!statsRes.ok) throw new Error(`stats HTTP ${statsRes.status}`);
    const stats = await statsRes.json() as {
      lesson_count?: number; context_count?: number; iq_boost_pct?: number;
      total_recall_count?: number; top_lessons?: Array<{ topic: string; recall_count: number; what_worked: string }>;
      team_authors?: string[];
    };

    const lessons      = stats.lesson_count ?? 0;
    const recalls      = stats.total_recall_count ?? 0;
    const score        = Math.round(stats.iq_boost_pct ?? 0);
    const topLessons   = (stats.top_lessons ?? []).slice(0, 5);
    const teamAuthors  = stats.team_authors ?? [];
    const geliefert    = lieferZeileKurz(await leseGelieferteToken(instanceId));

    const level = lessons < 10 ? 'Junior Dev 🔧' : lessons < 30 ? 'Mid Dev ⚡' :
      lessons < 60 ? 'Senior Dev 🧠' : lessons < 100 ? 'Staff Eng 🚀' : 'Principal Eng 🏆';

    const now = new Date();
    const weekStart = new Date(now); weekStart.setDate(now.getDate() - 7);
    const fmt = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

    console.log('┌─────────────────────────────────────────────────────────────┐');
    console.log(`│  \x1b[1m🧠 Brain Weekly Digest\x1b[0m  \x1b[90m${fmt(weekStart)} – ${fmt(now)}\x1b[0m                 │`);
    console.log('├─────────────────────────────────────────────────────────────┤');
    console.log(`│  Total lessons  : \x1b[33m${String(lessons).padEnd(8)}\x1b[0m  Brain level : \x1b[32m${level.padEnd(18)}\x1b[0m│`);
    console.log(`│  Total recalls  : \x1b[36m${String(recalls).padEnd(8)}\x1b[0m  Quality score: \x1b[32m${String(score).padEnd(3)}%\x1b[0m              │`);
    console.log(`│  From Brain     : \x1b[32m${geliefert.padEnd(42)}\x1b[0m│`);

    if (teamAuthors.length > 0) {
      console.log('├─────────────────────────────────────────────────────────────┤');
      console.log(`│  \x1b[36m👥 Team contributors:\x1b[0m ${teamAuthors.slice(0, 5).join(', ').slice(0, 42).padEnd(42)} │`);
    }

    if (topLessons.length > 0) {
      console.log('├─────────────────────────────────────────────────────────────┤');
      console.log('│  \x1b[33m🔥 Most recalled lessons this week:\x1b[0m                         │');
      for (const l of topLessons) {
        const line = `${l.topic}: ${l.what_worked}`.slice(0, 57);
        console.log(`│  \x1b[90m• ${line.padEnd(58)}\x1b[0m│`);
      }
    }

    console.log('└─────────────────────────────────────────────────────────────┘');
    console.log('');

    // ── Shareable tweet card ────────────────────────────────────────────────
    const topLesson = topLessons[0];
    const tweetLines = [
      `🧠 My AI Brain weekly digest (${fmt(weekStart)} – ${fmt(now)}):`,
      ``,
      `  📚 ${lessons} lessons learned`,
      `  🔁 ${recalls} recalls · ${geliefert} from memory`,
      `  🎯 Brain Level: ${level}`,
      topLesson ? `  🔥 Top lesson: "${topLesson.topic}: ${topLesson.what_worked.slice(0, 60)}${topLesson.what_worked.length > 60 ? '…' : ''}"` : '',
      ``,
      `Built with @cachly_dev — AI that actually remembers 🚀`,
      `cachly.dev`,
    ].filter(Boolean).join('\n');

    const tweetUrl = 'https://twitter.com/intent/tweet?text=' + encodeURIComponent(tweetLines);

    console.log('\x1b[1m📣 Share your digest:\x1b[0m');
    console.log('');
    console.log('\x1b[90m' + '─'.repeat(63) + '\x1b[0m');
    for (const line of tweetLines.split('\n')) {
      console.log(`  ${line}`);
    }
    console.log('\x1b[90m' + '─'.repeat(63) + '\x1b[0m');
    console.log('');
    console.log('  \x1b[36m🐦 Tweet this:\x1b[0m');
    console.log(`  \x1b[4m${tweetUrl.slice(0, 90)}...\x1b[0m`);
    console.log('');
    console.log('  \x1b[2m💡 Invite your team: npx -y @cachly-dev/mcp-server@latest invite <email>\x1b[0m');

    console.log('  \x1b[2m   Cron: 0 9 * * 1 npx -y @cachly-dev/mcp-server@latest digest\x1b[0m');
    console.log('');
  } catch (e) {
    console.log(`\n❌ Could not fetch digest: ${fehlerSatz(e)}\n`);
    process.exit(1);
  }
  process.exit(0);
}

// ── CLI: cachly-mcp export ────────────────────────────────────────────────────────
// Usage: npx -y @cachly-dev/mcp-server@latest export [--out DIR] [--format md|jsonl|both]
// Writes your own Brain's lessons to disk: lessons.md to read, lessons.jsonl to
// reuse. "No model lock-in — leave anytime and take your data," made real.
// lessons.manifest.json holds size and SHA-256 of both files.
// Usage: ... export --verify DIR   checks them offline, without a key.
// Exit: 0 unchanged and complete, 1 mismatch or broken, 2 unchanged but the export was incomplete.

if (process.argv[2] === 'export') {
  const { writeFile, mkdir } = await import('node:fs/promises');
  const { resolve } = await import('node:path');
  const argv = process.argv.slice(3);
  const flag = (name: string) => leseFlag(argv, name);

  // Vor Schluessel und Netz: pruefen kann jeder, der den Ordner hat.
  if (argv.some((a) => a === '--verify' || a.startsWith('--verify='))) {
    const ordner = argv.find((a) => a.startsWith('--verify='))?.slice('--verify='.length) || leseFlag(argv, 'verify');
    if (!ordner) {
      console.log('\n❌ Missing folder. Usage: export --verify <folder>\n');
      process.exit(1);
    }
    const { lstatSync, readFileSync } = await import('node:fs');
    const pruefOrdner = resolve(ordner);
    // Nur echte Dateien: ein Link oder eine Pipe im fremden Ordner wird nicht verfolgt.
    const lies = (name: string): Buffer | null => {
      try {
        const pfad = resolve(pruefOrdner, name);
        return lstatSync(pfad).isFile() ? readFileSync(pfad) : null;
      } catch { return null; }
    };
    const manifestBytes = lies(MANIFEST_DATEI);
    const erg = manifestBytes === null
      ? { code: 1 as const, fehler: [`${MANIFEST_DATEI} is missing or not a readable file`], manifest: undefined }
      : pruefeManifest(manifestBytes.toString('utf-8'), lies);
    if (erg.code === 1 || !erg.manifest) {
      console.log(`\n❌ Export check failed: ${pruefOrdner}`);
      for (const f of erg.fehler) console.log(`   ${f}`);
      console.log('');
      process.exit(1);
    }
    const m = erg.manifest;
    console.log(erg.code === 0
      ? `\n✅ Export unchanged and complete: ${pruefOrdner}`
      : `\n⚠️  Export unchanged, but it was INCOMPLETE when written: ${pruefOrdner}`);
    if (erg.code === 2) console.log(`   ${sichererText(m.note ?? 'no reason recorded')}`);
    for (const f of m.files) console.log(`   ${f.name}: ${f.lessons} lesson${f.lessons === 1 ? '' : 's'}, ${f.bytes} bytes, SHA-256 matches`);
    if (m.lessons_withheld > 0) console.log(`   ${m.lessons_withheld} of ${m.lessons_total} lessons withheld from the files at export time.`);
    for (const name of EXPORT_DATEIEN) {
      if (!m.files.some((f) => f.name === name) && lies(name) !== null) console.log(`   Note: ${name} is in this folder but not covered by the manifest.`);
    }
    console.log('   The check finds damage and accidental edits. It is not a signature.\n');
    process.exit(erg.code);
  }

  verlangeWerte(argv, ['format', 'out', 'instance-id']);
  const format = flag('format') ?? 'both';
  if (format !== 'md' && format !== 'jsonl' && format !== 'both') {
    console.log(`\n❌ Unknown --format "${format}" — use md, jsonl, or both.\n`);
    process.exit(1);
  }
  const outDir = resolve(flag('out') ?? '.');

  const apiKey = JWT || resolveApiKey() || '';
  const instanceId = cliInstanz();

  if (!apiKey || !instanceId) {
    console.log('\n⚠️  No cachly key or Brain instance found (environment or ~/.cachly/credentials.json).');
    console.log('   Run: npx -y @cachly-dev/mcp-server@latest autopilot\n');
    process.exit(1);
  }

  process.stdout.write('\n📤 Exporting your Brain...\n\n');

  try {
    // ── Warum /export und nicht /memory ──────────────────────────────────────
    //
    // Bis zum 19.08.2026 stand hier /memory. Der Endpunkt ist die
    // Dashboard-Zusammenfassung: oberste 50 Lektionen, what_worked auf 120
    // Zeichen gekuerzt. Gemessen am 19.08.2026 an einem Brain mit 493
    // Lektionen: der Export lieferte 50 Stueck mit mitten im Wort
    // abgeschnittenen Saetzen — 10 Prozent, unlesbar.
    //
    // Bei einem Produkt, das "your memory, not the vendor's" verspricht, ist
    // das kein Schoenheitsfehler. /export liefert alles, ungekuerzt.
    let lessons: ExportLesson[] = [];
    let unvollstaendig = '';

    const expRes = await fetch(`${API_URL}/api/v1/instances/${instanceId}/export`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(120000), // alles lesen dauert laenger als eine Zusammenfassung
    });

    if (expRes.ok) {
      const dump = await expRes.json() as {
        lessons?: unknown[]; complete?: boolean; note?: string; lesson_count?: number;
      };
      lessons = (dump.lessons ?? [])
        .map(vonRohLektion)
        .filter((l): l is ExportLesson => l !== null);
      // Der Server sagt selbst, ob er alles hatte. Diese Antwort wird
      // weitergereicht statt geschluckt — ein abgeschnittener Export, der wie
      // ein vollstaendiger aussieht, ist schlimmer als ein Fehler.
      if (dump.complete === false) unvollstaendig = dump.note ?? 'the server reported an incomplete read';
      // cli-8 (03.11.2026): weniger geschrieben als der Server zaehlt = laut sagen, nicht "complete".
      else if (typeof dump.lesson_count === 'number' && lessons.length < dump.lesson_count) {
        unvollstaendig = `the server counts ${dump.lesson_count} lessons, but only ${lessons.length} could be read as lessons`;
      }
    } else if (expRes.status === 404) {
      // Aeltere Server kennen /export noch nicht. Dann gibt es die
      // Zusammenfassung — aber der Nutzer erfaehrt, dass er sie bekommt.
      const memRes = await fetch(`${API_URL}/api/v1/instances/${instanceId}/memory`, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(8000),
      });
      if (!memRes.ok) throw new Error(`memory HTTP ${memRes.status}`);
      const mem = await memRes.json() as {
        top_lessons?: Array<{
          topic: string; outcome?: string; severity?: string; tags?: string[];
          what_worked?: string; ts?: string; author?: string; recall_count?: number;
        }>;
      };
      lessons = (mem.top_lessons ?? []).map((l) => ({
        topic: l.topic,
        outcome: l.outcome,
        severity: l.severity,
        tags: l.tags,
        whatWorked: l.what_worked,
        ts: l.ts,
        author: l.author,
        recallCount: l.recall_count,
      }));
      unvollstaendig =
        'this server has no /export endpoint yet, so this is the DASHBOARD SUMMARY: ' +
        'at most 50 lessons, each shortened to 120 characters. Update the server for a full export.';
    } else {
      throw new Error(`export HTTP ${expRes.status}`);
    }

    if (lessons.length === 0) {
      console.log('   No lessons in this Brain yet — nothing to export.\n');
      process.exit(0);
    }

    await mkdir(outDir, { recursive: true });
    const written: string[] = [];
    const dateien: Array<{ name: ExportDatei; inhalt: string }> = [];
    // Markierte Lektionen (tuersteher:verdacht) stehen nicht im Klartext in den Dateien (Beschluss 01.12.2026).
    const zurueckN = ohneMarkierte(lessons).zurueckgehalten.length;
    if (zurueckN > 0) {
      console.log(`   ${zurueckN} lesson${zurueckN === 1 ? '' : 's'} withheld from the files: flagged at write time as a possible instruction. They stay in your Brain; review them in the dashboard.`);
    }
    if (format === 'md' || format === 'both') {
      const mdPath = resolve(outDir, 'lessons.md');
      const inhalt = buildLessonsMarkdown(lessons);
      await writeFile(mdPath, inhalt, 'utf-8');
      dateien.push({ name: 'lessons.md', inhalt });
      written.push(`${lessons.length} lesson${lessons.length === 1 ? '' : 's'} → ${mdPath}`);
    }
    if (format === 'jsonl' || format === 'both') {
      const jsonlPath = resolve(outDir, 'lessons.jsonl');
      const inhalt = buildLessonsJsonl(lessons);
      await writeFile(jsonlPath, inhalt, 'utf-8');
      dateien.push({ name: 'lessons.jsonl', inhalt });
      written.push(`${lessons.length} lesson${lessons.length === 1 ? '' : 's'} → ${jsonlPath}`);
    }
    // Zuletzt: bricht der Export vorher ab, passt kein altes Manifest zu neuen Dateien.
    const manifestPfad = resolve(outDir, MANIFEST_DATEI);
    const manifest = baueManifest({
      erstelltAm: new Date(), instanzId: instanceId, werkzeugVersion: CURRENT_VERSION,
      unvollstaendig, gesamt: lessons.length, zurueckgehalten: zurueckN, dateien,
    });
    await writeFile(manifestPfad, JSON.stringify(manifest, null, 2) + '\n', 'utf-8');
    written.push(`Checksums → ${manifestPfad} (check later: export --verify <folder>)`);

    if (unvollstaendig) {
      console.log('⚠️  Export INCOMPLETE — this is not your whole Brain:');
      console.log(`   ${unvollstaendig}`);
      console.log('');
    } else {
      console.log('✅ Export complete:');
    }
    for (const line of written) console.log(`   ${line}`);
    console.log('');
  } catch (e) {
    console.log(`\n❌ Could not export your Brain: ${fehlerSatz(e)}\n`);
    process.exit(1);
  }
  process.exit(0);
}

// ── CLI: cachly-mcp okf export | import ──────────────────────────────────────────
// Lektionen als Open-Knowledge-Format-Buendel (okf.ts). Kein MCP-Werkzeug.

if (process.argv[2] === 'okf') {
  const apiKey = cliSchluessel();
  const instanceId = cliInstanz();
  if (!apiKey || !instanceId) {
    console.log('\n⚠️  No cachly key or Brain instance found (environment or ~/.cachly/credentials.json).');
    console.log('   Run: npx -y @cachly-dev/mcp-server@latest autopilot\n');
    process.exit(1);
  }
  const { okfKommando } = await import('./okf.js');
  process.exit(await okfKommando(process.argv.slice(3), {
    holeLektionen: async () => {
      const res = await fetch(`${API_URL}/api/v1/instances/${instanceId}/export`, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(120000),
      });
      if (!res.ok) throw new Error(`export HTTP ${res.status}`);
      const dump = await res.json() as { lessons?: unknown[]; complete?: boolean; note?: string };
      const lektionen = dump.lessons ?? [];
      return dump.complete === false
        ? { lektionen, unvollstaendig: dump.note ?? 'the server reported an incomplete read' }
        : { lektionen };
    },
    speichere: (args) => handleTool('learn_from_attempts', { instance_id: instanceId, ...args }),
  }));
}

// ── CLI: cachly-mcp consolidate [--apply | --undo <lauf>] ─────────────────────────
// Opt-in Modul `consolidation` (plugins/consolidation). Standard ist Dry-Run.
// Kein MCP-Werkzeug: das Werkzeug-Schema bleibt, wie es ist.

if (process.argv[2] === 'consolidate') {
  const instanceId = cliInstanz();
  const { konsolidiereKommando } = await import('./plugins/consolidation/cli.js');
  process.exit(await konsolidiereKommando(process.argv.slice(3), {
    env: process.env,
    redis: async () => {
      if (!instanceId) throw new Error('no Brain instance found (CACHLY_BRAIN_INSTANCE_ID or ~/.cachly/credentials.json)');
      return (await getConnection(instanceId)) as never;
    },
    aehnlich: async (redis) => {
      const { Vektorbestand } = await import('./bedeutung.js');
      const { doppelPaare } = await import('./doppel-kandidat.js');
      const { ladeLektionen } = await import('./plugins/consolidation/index.js');
      const vektoren = new Vektorbestand(0);
      await vektoren.aktualisiere(redis as never).catch(() => { /* ohne Vektoren keine Paare */ });
      const lektionen = await ladeLektionen(redis);
      return doppelPaare(lektionen.flatMap((l) => {
        const vektor = vektoren.rohvektor(l.topic);
        return vektor ? [{ lektion: l as never, vektor }] : [];
      })).map((d) => ({ neu: d.neu, alt: d.alt, naehe: d.naehe }));
    },
  }));
}

// ── CLI: cachly-mcp skills sync ───────────────────────────────────────────────────
// Usage: npx -y @cachly-dev/mcp-server@latest skills sync [--target claude|agents|opencode] [--out DIR]
//        [--dry-run] [--check] [--min-lessons N] [--max-lessons N]
// Schreibt aus bestaetigten Team-Lektionen kleine SKILL.md-Dateien (SK1). --check
// aendert nichts und endet mit 1, wenn die Dateien nicht mehr zum Brain passen.
// Kein MCP-Werkzeug: das Werkzeug-Schema bleibt, wie es ist.

if (process.argv[2] === 'skills') {
  const argv = process.argv.slice(3);
  const unter = argv[0] && !argv[0].startsWith('-') ? argv[0] : '';
  const ziel = leseFlag(argv, 'target') ?? 'claude';
  const pruefen = argv.includes('--check');
  const trocken = argv.includes('--dry-run');
  const zahl = (n: string): number | undefined => { const v = leseFlag(argv, n); return v === undefined ? undefined : Number.parseInt(v, 10); };
  if (unter !== 'sync' || (ziel !== 'claude' && ziel !== 'agents' && ziel !== 'opencode')) {
    console.log('\nUsage: npx -y @cachly-dev/mcp-server@latest skills sync [--target claude|agents|opencode] [--out DIR] [--dry-run] [--check]');
    console.log('       claude -> .claude/skills/cachly-<topic>/SKILL.md   agents -> .agents/skills/cachly-<topic>/SKILL.md');
    console.log('       opencode -> .opencode/skills/cachly-<topic>/SKILL.md (OpenCode also reads the other two folders: pick one).');
    console.log('       Skills from the dashboard (Prompts & Skills) go to cachly-skill-<slug>/SKILL.md in the same folder.');
    console.log('       --only-org: only skills shared with the organization. --lessons-only: skip dashboard skills.');
    console.log('       --check changes nothing and exits 1 when the files no longer match the Brain.\n');
    process.exit(1);
  }
  const apiKey = JWT || resolveApiKey() || '';
  const instanceId = cliInstanz();
  if (!apiKey || !instanceId) {
    console.log('\n⚠️  No cachly key or Brain instance found (environment or ~/.cachly/credentials.json).\n');
    process.exit(1);
  }
  try {
    const { resolve } = await import('node:path');
    const res = await fetch(`${API_URL}/api/v1/instances/${instanceId}/export`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(120000),
    });
    if (!res.ok) throw new Error(`export HTTP ${res.status}`);
    const dump = await res.json() as { lessons?: unknown[]; complete?: boolean; note?: string; lesson_count?: number };
    const lektionen = (dump.lessons ?? []).map(vonRohLektion).filter((l): l is ExportLesson => l !== null);
    // Ein halb gelesener Bestand wuerde Skills als "verschwunden" loeschen: dann lieber nichts tun.
    if (dump.complete === false || (typeof dump.lesson_count === 'number' && lektionen.length < dump.lesson_count)) {
      throw new Error(dump.note ?? 'the Brain could not be read completely, so no skill was changed');
    }
    const plan = planeSkills(lektionen, {
      heute: new Date().toISOString().split('T')[0],
      minLektionen: zahl('min-lessons'),
      maxLektionen: zahl('max-lessons'),
    });
    const wurzel = resolve(leseFlag(argv, 'out') ?? '.');
    const erg = await wendeSkillsAn(wurzel, ziel, plan, !pruefen && !trocken);
    console.log(`\n🧩 skills sync (${ziel}): ${plan.skills.length} skill${plan.skills.length === 1 ? '' : 's'} planned, ${plan.ausgeschlossen.length} lesson${plan.ausgeschlossen.length === 1 ? '' : 's'} left out`);
    for (const a of erg.aenderungen) if (a.art !== 'gleich') console.log(`   ${a.art}: ${a.pfad}`);
    if (plan.zuWenig.length) console.log(`   too few lessons for: ${plan.zuWenig.join(', ')}`);
    // OpenCode liest alle drei Ordner; ein Name in zweien ergibt dort "duplicate skill name".
    for (const dop of doppelteSkillOrdner(wurzel, ziel, plan.skills.map((s) => s.name))) {
      console.log(`   ⚠️  ${dop.name} is also in ${dop.auchIn.join(', ')}. OpenCode reads both folders and keeps only one copy: remove the other.`);
    }
    const lektionenDrift = erg.drift;
    // B6: freigegebene Skills aus dem Dashboard. Scheitert nur dieser Teil, bleibt alles
    // Bestehende stehen (nichts wird als "verschwunden" geloescht).
    let promptDrift = false;
    if (!argv.includes('--lessons-only')) {
      try {
        const eintraege = await holeFreigegebeneSkills(API_URL, apiKey, instanceId);
        const pplan = planePromptSkills(eintraege, { nurOrg: argv.includes('--only-org') });
        const perg = await wendePromptSkillsAn(wurzel, ziel, pplan, !pruefen && !trocken);
        promptDrift = perg.drift;
        console.log(`\n🧩 dashboard skills (${ziel}): ${pplan.skills.length} skill${pplan.skills.length === 1 ? '' : 's'} planned`);
        for (const a of perg.aenderungen) if (a.art !== 'gleich') console.log(`   ${a.art}: ${a.pfad}`);
      } catch (e) {
        console.log(`\n⚠️  Dashboard skills not synced (nothing was changed there): ${fehlerSatz(e)}`);
      }
    }
    if (pruefen) {
      const drift = lektionenDrift || promptDrift;
      console.log(drift ? '\n❌ Skills are out of date. Run: npx -y @cachly-dev/mcp-server@latest skills sync\n' : '\n✅ Skills are up to date.\n');
      process.exit(drift ? 1 : 0);
    }
    console.log(trocken ? '\n   Dry run: nothing written.\n' : '');
  } catch (e) {
    console.log(`\n❌ skills sync failed: ${fehlerSatz(e)}\n`);
    process.exit(1);
  }
  process.exit(0);
}

/** Der ganze Bestand ueber GET /export. Wirft, wenn der Server nicht alles lesen konnte. */
async function holeVollenBestand(apiKey: string, instanceId: string): Promise<ExportLesson[]> {
  if (!apiKey) throw new Error('no cachly key found (environment or ~/.cachly/credentials.json). Run: npx -y @cachly-dev/mcp-server@latest autopilot');
  const res = await fetch(`${API_URL}/api/v1/instances/${encodeURIComponent(instanceId)}/export`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(120000),
  });
  if (!res.ok) throw new Error(`export HTTP ${res.status}`);
  const dump = await res.json() as { lessons?: unknown[]; complete?: boolean; note?: string; lesson_count?: number };
  if (!Array.isArray(dump?.lessons)) throw new Error('unexpected answer from the export endpoint');
  const lektionen = dump.lessons.map(vonRohLektion).filter((l): l is ExportLesson => l !== null);
  if (dump.complete === false || dump.note || (typeof dump.lesson_count === 'number' && lektionen.length < dump.lesson_count)) {
    throw new Error(dump.note ?? 'the Brain could not be read completely, so nothing was changed');
  }
  return lektionen;
}

// ── CLI: cachly-mcp team-pack [--check] ───────────────────────────────────────────
// Regeln, Skills, Hooks und MCP-Eintrag aus dem Brain als pruefbares Paket (team-paket.ts).
// Kein MCP-Werkzeug: das Werkzeug-Schema bleibt, wie es ist.

if (process.argv[2] === 'team-pack') {
  const apiKey = cliSchluessel();
  const { teamPaketKommando } = await import('./team-paket.js');
  process.exit(await teamPaketKommando(process.argv.slice(3), {
    instanz: cliInstanz(),
    instanzAusFlag: !!instanzAusArgumenten(process.argv.slice(3)),
    heute: new Date().toISOString().split('T')[0]!,
    holeLektionen: (id) => holeVollenBestand(apiKey, id),
    // Nicht holeRegeln: das faellt still auf eine alte Kopie zurueck, hier zaehlt nur der Server.
    holeRegeln: (id) => regelAbrufMitFetch(API_URL, apiKey, fetch, 30000)(`/api/v1/instances/${encodeURIComponent(id)}/rules`)
      .catch((e: Error) => { throw new Error(`rules ${e.message}`); }),
    holeSkills: (id) => holeFreigegebeneSkills(API_URL, apiKey, id),
    mcpEnv: (id) => buildServerEnv('', id),
  }));
}

// ── CLI: cachly-mcp snapshot [save] | search "<frage>" ────────────────────────────
// Offline lesen (offline-schnappschuss.ts). `search` fasst das Netz nie an. Kein MCP-Werkzeug.

if (process.argv[2] === 'snapshot') {
  const instanceId = cliInstanz();
  const { dirname } = await import('node:path');
  const { schnappschussKommando } = await import('./offline-schnappschuss.js');
  process.exit(await schnappschussKommando(process.argv.slice(3), {
    instanz: instanceId,
    ordner: dirname(credentialsPath()),
    jetzt: () => new Date(),
    holeLektionen: () => holeVollenBestand(cliSchluessel(), instanceId),
  }));
}

// ── CLI: cachly-mcp import-docs <ordner> --source <id> ─────────────────────────────
// Usage: npx -y @cachly-dev/mcp-server@latest import-docs ./docs --source <id> [--dry-run]
// Liest *.md und *.mdx und schickt neue und geaenderte Dateien als Firmenwissen an
// die API (Stufe 2, B3). Die Quelle legt ein Mensch im Dashboard an; hier steht nur
// der Lauf. --dry-run fragt nur ab und zeigt neu / geaendert / gleich / entfernt.
// Kein MCP-Werkzeug: das Werkzeug-Schema bleibt, wie es ist.

if (process.argv[2] === 'import-docs') {
  const argv = process.argv.slice(3);
  const ordner = argv[0] && !argv[0].startsWith('-') ? argv[0] : '';
  const quelle = leseFlag(argv, 'source') ?? '';
  const apiKey = cliSchluessel();
  if (!ordner || !quelle) {
    console.log('\nUsage: npx -y @cachly-dev/mcp-server@latest import-docs <folder> --source <id> [--dry-run] [--confirm-removals]');
    console.log('       <id> is the ID of a source created in the dashboard (Team > Company knowledge > Sources).');
    console.log('       --dry-run shows what would change and writes nothing.\n');
    process.exit(1);
  }
  if (!apiKey) {
    console.log('\n⚠️  No cachly key found (environment or ~/.cachly/credentials.json).');
    console.log('   Run: npx -y @cachly-dev/mcp-server@latest autopilot\n');
    process.exit(1);
  }
  const { importiereDokumente } = await import('./import-docs.js');
  const erg = await importiereDokumente({
    dir: ordner, source: quelle, apiUrl: API_URL, apiKey,
    dryRun: argv.includes('--dry-run'), confirmRemovals: argv.includes('--confirm-removals'),
  });
  process.exit(erg.exitCode);
}

// ── CLI: cachly-mcp invite <email> ────────────────────────────────────────────────
// Usage: npx -y @cachly-dev/mcp-server@latest invite teammate@example.com
// Shares your Brain with a teammate: the API sends an invitation mail. Access
// runs through membership in the organisation the Brain belongs to; if the Brain
// has none yet, the API creates one. (Der Werbelink steht jetzt unter `refer`.)

if (process.argv[2] === 'invite') {
  const apiKey = cliSchluessel();
  const email = (process.argv[3] ?? '').trim();

  if (!email || email.startsWith('-')) {
    console.log('\nUsage: npx -y @cachly-dev/mcp-server@latest invite <email>');
    console.log('       Example: npx -y @cachly-dev/mcp-server@latest invite teammate@example.com');
    console.log('       Your referral link: npx -y @cachly-dev/mcp-server@latest refer\n');
    process.exit(1);
  }
  if (!apiKey) {
    console.log('\n⚠️  No cachly key found (environment or ~/.cachly/credentials.json).');
    console.log('   Run: npx -y @cachly-dev/mcp-server@latest autopilot\n');
    process.exit(1);
  }
  const instanceId = cliInstanz();
  if (!instanceId) {
    console.log('\n⚠️  No Brain selected. Set CACHLY_BRAIN_INSTANCE_ID or run:');
    console.log('   npx -y @cachly-dev/mcp-server@latest setup\n');
    process.exit(1);
  }

  try {
    const res = await fetch(`${API_URL}/api/v1/instances/${encodeURIComponent(instanceId)}/share`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
      signal: AbortSignal.timeout(15000),
    });
    if (res.status === 400) {
      console.log(`\n❌ "${email}" is not a valid email address.\n`);
      process.exit(1);
    }
    if (res.status === 404) {
      console.log('\n❌ This Brain was not found in your account. Only the owner of a Brain can invite people.');
      console.log(`   Brain: ${instanceId}\n`);
      process.exit(1);
    }
    if (res.status === 409) {
      console.log(`\nℹ️  ${email} already has access to this Brain. Nothing was sent.\n`);
      process.exit(1);
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json() as { org_id?: string; invite_sent_to?: string; instance?: { id?: string; name?: string } };
    const wen = data.invite_sent_to ?? email;
    const brain = data.instance?.name ?? instanceId;

    console.log('');
    console.log(`  ✅ Invitation sent to \x1b[1m${wen}\x1b[0m`);
    console.log(`     Brain: \x1b[1m${brain}\x1b[0m`);
    console.log('');
    console.log('  They get an email. They accept it in one of two ways:');
    console.log('    • open the link in the email, or');
    console.log('    • run the command from the email: npx -y @cachly-dev/mcp-server@latest join <token>');
    console.log('');
    console.log('  Members can read and learn. Deleting the Brain, rotating its password and billing stay with you.');
    console.log('');
  } catch (e) {
    console.log(`\n❌ Could not send the invitation: ${fehlerSatz(e)}\n`);
    process.exit(1);
  }
  process.exit(0);
}

// ── CLI: cachly-mcp refer ─────────────────────────────────────────────────────────
// Usage: npx -y @cachly-dev/mcp-server@latest refer
// Shows your personal referral link (new users sign up through it). This is
// not team sharing; for that use `invite <email>`.

if (process.argv[2] === 'refer') {
  const apiKey = cliSchluessel();

  if (!apiKey) {
    console.log('\n⚠️  No cachly key found (environment or ~/.cachly/credentials.json).');
    console.log('   Run: npx -y @cachly-dev/mcp-server@latest autopilot\n');
    process.exit(1);
  }

  try {
    const res = await fetch(`${API_URL}/api/v1/referral/me`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json() as { code?: string; url?: string; referral_count?: number };
    const referralUrl = data.url ?? cachlyUrl(`/r/${data.code}`, 'refer');
    const count = data.referral_count ?? 0;

    const slackMsg = `Hey, I've been using cachly to give my AI persistent memory across sessions — no more re-explaining my stack every morning.\n\nYou get a free Brain: ${referralUrl}`;
    const tweetText = encodeURIComponent(`I gave my AI persistent memory. It remembers fixes, patterns, and context across every session — no more re-explaining.\n\nTry it free: ${referralUrl}\n\n@cachlydev`);

    console.log('');
    console.log('┌─────────────────────────────────────────────────────────────┐');
    console.log('│  🧠 Your cachly referral link                                │');
    console.log('├─────────────────────────────────────────────────────────────┤');
    console.log(`│  ${referralUrl.padEnd(61)}│`);
    console.log('├─────────────────────────────────────────────────────────────┤');
    if (count > 0) {
      console.log(`│  \x1b[32m✓  ${count} developer${count === 1 ? '' : 's'} joined via your link so far\x1b[0m`.padEnd(72) + '│');
      console.log('├─────────────────────────────────────────────────────────────┤');
    }
    console.log('│  \x1b[33mSlack / DM message:\x1b[0m                                         │');
    console.log('│                                                              │');
    for (const line of slackMsg.split('\n')) {
      console.log(`│  \x1b[90m${line.slice(0, 58).padEnd(58)}\x1b[0m  │`);
    }
    console.log('│                                                              │');
    console.log('├─────────────────────────────────────────────────────────────┤');
    console.log(`│  \x1b[36m𝕏 Tweet:\x1b[0m https://twitter.com/intent/tweet?text=${tweetText.slice(0, 10)}...  │`);
    console.log('└─────────────────────────────────────────────────────────────┘');
    console.log('');
    console.log('\x1b[2m  Each developer who signs up via your link earns you 1 month Pro.\x1b[0m');
    console.log('\x1b[2m  To give someone access to your Brain: npx -y @cachly-dev/mcp-server@latest invite <email>\x1b[0m');
    console.log('');
  } catch (e) {
    console.log(`\n❌ Could not fetch referral link: ${fehlerSatz(e)}\n`);
    process.exit(1);
  }
  process.exit(0);
}

// ── CLI: cachly-mcp join <token> | join --brain <instance-id> ─────────────────────
// Usage: npx -y @cachly-dev/mcp-server@latest join <token>
//        npx -y @cachly-dev/mcp-server@latest join --brain <instance-id>
// <token>: accepts an invitation (POST /orgs/accept-invite), picks the Brain of
// the organisation and writes its ID into all detected editor MCP configs.
// --brain: connects a Brain you can already reach (for example after accepting
// the invitation on the web). Checks GET /instances/:id first.

// Muss vor `join` stehen: `join` richtet die Hooks ein wie `setup` und `init` (Temporal Dead Zone).
const EDITOR_HOOK_ZEILEN = {
  cursor: { datei: '.cursor/hooks.json', name: 'Cursor', wie: 'session briefing, per-prompt recall after the first tool call' },
  copilot: { datei: COPILOT_HOOKS_DATEI, name: 'VS Code / Copilot', wie: 'session briefing, per-prompt recall' },
  codex: { datei: CODEX_HOOKS_DATEI, name: 'Codex', wie: 'session briefing, per-prompt recall; trust it once in /hooks' },
  gemini: { datei: GEMINI_SETTINGS_DATEI, name: 'Gemini CLI', wie: 'session briefing, per-prompt recall' },
  antigravity: { datei: ANTIGRAVITY_HOOKS_DATEI, name: 'Antigravity', wie: 'session briefing, per-prompt recall, mailbox; adds text only, blocks nothing' },
  grok: { datei: GROK_HOOKS_DATEI, name: 'Grok Build', wie: 'session briefing and per-prompt recall, delivered at the next tool call; trust it once with /hooks-trust' },
} as const;

if (process.argv[2] === 'join') {
  const { writeFile: wfJ, readFile: rfJ, mkdir: mkJ } = await import('node:fs/promises');
  const { existsSync: exJ, readdirSync: lsJ } = await import('node:fs');
  const { resolve: resJ, dirname: dirJ } = await import('node:path');
  const { homedir } = await import('node:os');
  const { createInterface: ciJ } = await import('node:readline');

  const brainFlag = leseFlag(process.argv, 'brain');
  const token = brainFlag === undefined && process.argv[3] && !process.argv[3].startsWith('-') ? process.argv[3] : '';
  if (!token && !brainFlag) {
    console.log('\n❌ Usage: npx -y @cachly-dev/mcp-server@latest join <token>');
    console.log('         npx -y @cachly-dev/mcp-server@latest join --brain <instance-id>\n');
    console.log('   The token is in the invitation email. A teammate sends one with:');
    console.log('   npx -y @cachly-dev/mcp-server@latest invite <email>\n');
    process.exit(1);
  }

  // ── Step 1: Ensure a key (same /auth/device flow as setup & startDeviceFlow) ──
  let joinJwt = JWT;
  const joinBefehl = `npx -y @cachly-dev/mcp-server@latest join ${brainFlag ? `--brain ${brainFlag}` : token}`;
  if (!joinJwt) {
    console.log('\n  No API key found — starting sign-in...\n');
    const vorher = readSavedApiKey();
    const keineAnmeldung = (): Promise<never> => {
      console.log('\n  ⚠️  Could not start sign-in.');
      for (const z of anmeldeNetzZeilen()) console.log(`   ${z}`);
      console.log(`   Set CACHLY_JWT manually from ${cachlyUrl('/setup-ai', 'join')}\n`);
      sendFunnelEvent('device_flow_failed', { reason: 'device_flow_unavailable' });
      return beendeLauf(1);
    };
    const anmeldung = await beginneCliAnmeldung('join', 'join') ?? await keineAnmeldung();
    const { flow } = anmeldung;
    const { userCode, verifyUrl: verifyUri, deadline } = flow;
    let pollInterval = flow.pollInterval;
    let vonAnderem = false;

    if (!anmeldung.sofort) {
      if (anmeldung.uebernommen) console.log('  Continuing the sign-in from your last run.');
      console.log(`  👉 Code: \x1b[1m${userCode}\x1b[0m`);
      console.log(`     Open this URL, ${browserSchritt(flow.codeVon)}:`);
      console.log(`${verifyUri}\n`);
      console.log(`     ${WEITER_HINWEIS}\n`);
      openInBrowser(verifyUri, (ok, err) => {
        if (ok) {
          sendFunnelEvent('device_browser_opened', { stelle: 'join' });
          return;
        }
        sendFunnelEvent('device_browser_failed', { reason: err ?? 'unknown', stelle: 'join' });
        if (istOhneBrowserGrund(err)) return;
        console.log(`     ℹ️  No browser could be opened here (${err ?? 'unknown'}) — please open the URL yourself.\n`);
      });
    }

    while (Date.now() < deadline) {
      if (!anmeldung.sofort) await new Promise(r => setTimeout(r, pollInterval));
      try {
        const tok = anmeldung.sofort ?? await frageTokenAb(flow);
        if (tok?.access_token) {
          joinJwt = tok.access_token;
          if (joinJwt.startsWith('eyJ')) {
            try {
              const keyRes = await fetch(`${API_URL}/api/v1/api-keys`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${joinJwt}` },
                body: JSON.stringify({ name: 'cachly-mcp-join', scope: 'read_write' }),
                signal: AbortSignal.timeout(8000),
              });
              if (keyRes.ok) {
                const keyBody = await keyRes.json() as { key?: string };
                if (keyBody.key) joinJwt = keyBody.key;
              }
            } catch { /* fall back to JWT */ }
          }
          break;
        }
        if (tok?.error === 'slow_down') pollInterval = Math.min(pollInterval + 2000, 15000);
        else if (tok?.error && tok.error !== 'authorization_pending') {
          vergissAnmeldung(flow.deviceCode);
          const anderer = tok.error === 'expired_token' ? await schluesselVonAnderemProzess(vorher) : undefined;
          if (anderer) { joinJwt = anderer; vonAnderem = true; break; }
          sendFunnelEvent('device_flow_failed', { reason: tok.error });
          console.log(`\n❌ ${anmeldungEndeText(tok.error, joinBefehl)}`);
          await beendeLauf(1);
        }
      } catch { /* polling — keep going */ }
    }
    vergissAnmeldung(flow.deviceCode);
    if (!joinJwt) {
      sendFunnelEvent('device_flow_failed', { reason: 'timeout' });
      console.log(`\n❌ ${anmeldungEndeText('timeout', joinBefehl)}`);
      await beendeLauf(1);
    }
    JWT = joinJwt;
    // Sofort ablegen: der Einmal-Schluessel ist abgeholt, und alles Weitere
    // (Einladung, Dateien) kann noch scheitern. Bis 22.12.2026 stand hier weiter
    // unten `if (joinJwt !== JWT)`, was nach der Zeile darueber nie zutraf.
    // Ein Keycloak-Token (Tausch gescheitert) laeuft in Minuten ab und bleibt draussen.
    if (!vonAnderem && joinJwt.startsWith('cky_')) saveApiKey(joinJwt);
    if (!vonAnderem) sendFunnelEvent('device_flow_completed');
    console.log('  ✅ Signed in!\n');
  }
  if (!joinJwt) { console.log('\n❌ Sign-in did not return a key. Run the command again.\n'); process.exit(1); }
  const joinAuth = { Authorization: `Bearer ${joinJwt}` };

  // ── Step 2: Find the Brain ────────────────────────────────────────────────
  let instance_id = '';
  let instance_name = '';

  if (brainFlag) {
    // Brain, auf das man schon Zugriff hat: nur pruefen.
    console.log(`\n⏳ Checking access to Brain ${brainFlag}...`);
    try {
      const res = await mitAusdauer(() => fetch(`${API_URL}/api/v1/instances/${encodeURIComponent(brainFlag)}`, { headers: joinAuth, signal: AbortSignal.timeout(10000) }));
      if (res.status === 401) { console.log('\n❌ Your key was not accepted. Sign in again: npx -y @cachly-dev/mcp-server@latest autopilot\n'); process.exit(1); }
      if (res.status === 403 || res.status === 404) {
        console.log('\n❌ You do not have access to this Brain (or it does not exist).');
        console.log('   Ask the owner for an invitation: invite <your-email>. Accept it, then run this command again.\n');
        process.exit(1);
      }
      if (!res.ok) { console.log(`\n❌ Could not check the Brain: HTTP ${res.status}\n`); process.exit(1); }
      const inst = await res.json() as { id?: string; name?: string };
      instance_id = inst.id ?? brainFlag;
      instance_name = inst.name ?? instance_id;
    } catch (e) {
      console.log(`\n❌ Network error: ${fehlerSatz(e)}\n`);
      process.exit(1);
    }
  } else {
    console.log('\n⏳ Accepting invitation...');
    type Angenommen = { org_id?: string; instances?: Array<{ id: string; name?: string }> };
    let accepted = null as Angenommen | null;
    let fehler = '';
    try {
      const res = await fetch(`${API_URL}/api/v1/orgs/accept-invite`, {
        method: 'POST', headers: { ...joinAuth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }), signal: AbortSignal.timeout(15000),
      });
      if (res.ok) {
        const body = await res.json() as Record<string, unknown>;
        accepted = ((body['data'] && typeof body['data'] === 'object') ? body['data'] : body) as Angenommen;
      } else {
        fehler = res.status === 401 ? 'your key was not accepted (HTTP 401)' : `HTTP ${res.status}`;
      }
    } catch (e) {
      console.log(`\n❌ Network error: ${fehlerSatz(e)}\n`);
      process.exit(1);
    }

    if (!accepted) {
      // Kennt der alte Weg den Token? Dann ist es ein alter Link-Typ, der nie Zugriff gab.
      let alt = false;
      try {
        const r = await fetch(`${API_URL}/api/invite/${encodeURIComponent(token)}`, { signal: AbortSignal.timeout(8000) });
        alt = r.ok;
      } catch { /* kein Netz: dann gilt die allgemeine Meldung */ }
      if (alt) {
        console.log('\n❌ This old link type does not give access to the Brain.');
        console.log('   Ask the owner for a new invitation: npx -y @cachly-dev/mcp-server@latest invite <your-email>\n');
      } else {
        console.log(`\n❌ Could not accept the invitation: ${fehler}.`);
        console.log('   The token may be wrong, expired or already used. Ask for a new invitation.\n');
      }
      process.exit(1);
    }

    const liste = (accepted.instances ?? []).filter((i) => i && i.id);
    if (liste.length === 0) {
      console.log('\n✅ Invitation accepted, but this organisation has no Brain yet.');
      console.log('   When the owner adds one, connect it with: npx -y @cachly-dev/mcp-server@latest join --brain <instance-id>\n');
      process.exit(0);
    }
    let gewaehlt = liste[0]!;
    if (liste.length > 1) {
      console.log('\n  This organisation has several Brains:');
      liste.forEach((i, n) => console.log(`    ${n + 1}) ${i.name ?? i.id}  (${i.id})`));
      const rlJ = ciJ({ input: process.stdin, output: process.stdout });
      const antwort = await new Promise<string>((resolve) => {
        rlJ.question('  Which one? [1] ', (a) => { rlJ.close(); resolve(a.trim() || '1'); });
      });
      const nr = Number.parseInt(antwort, 10);
      if (!Number.isInteger(nr) || nr < 1 || nr > liste.length) { console.log('\n  Cancelled.\n'); process.exit(1); }
      gewaehlt = liste[nr - 1]!;
    }
    instance_id = gewaehlt.id;
    instance_name = gewaehlt.name ?? gewaehlt.id;
    console.log(`\n  ✅ Invitation accepted. Brain: \x1b[1m${instance_name}\x1b[0m\n`);
  }

  // ── Step 4: Write instance ID into all editor MCP configs ────────────────
  const cwd  = process.cwd();
  const home = homedir();

  // Cursor: bis 0.11.41 nur, wenn das Projekt .cursor/ schon hatte. Die Anleitung
  // fuer neue Mitglieder brauchte darum `mkdir .cursor` (02.12.2026). Jetzt reicht,
  // dass Cursor auf dem Rechner installiert ist (~/.cursor).
  const mitCursor = cursorGewuenscht(cwd, home);
  const editorFiles: Array<{ label: string; path: string; global?: boolean; anlegen?: boolean; vsCode?: boolean }> = [
    { label: '.mcp.json (Claude Code project)',    path: resJ(cwd, '.mcp.json') },
    { label: '.cursor/mcp.json',                   path: resJ(cwd, '.cursor', 'mcp.json'), anlegen: mitCursor },
    // Windsurf und Cline lesen eine Datei beim Nutzer (projektdateien.ts); sie
    // wird nur geschrieben, wenn das Programm seinen Ordner schon angelegt hat.
    { label: '~/.codeium/windsurf/mcp_config.json (Windsurf)', path: globaleMcpDatei('windsurf', diesesHeim())! },
    { label: 'cline_mcp_settings.json (Cline)',    path: globaleMcpDatei('cline', diesesHeim())! },
    { label: '.vscode/mcp.json (Copilot)',         path: resJ(cwd, '.vscode', 'mcp.json'), vsCode: true },
    { label: '~/.claude/mcp.json (global)',         path: resJ(home, '.claude', 'mcp.json'), global: true },
  ];

  let written = 0;
  for (const { label: eLabel, path: ePath, global: isGlobal, anlegen, vsCode } of editorFiles) {
    // Only write project configs if the directory exists (or global, or the editor is installed)
    const dir = dirJ(ePath);
    if (!isGlobal && !anlegen && !exJ(dir) && !exJ(ePath)) continue;
    try {
      await mkJ(dir, { recursive: true });
      let cfg: Record<string, unknown> = {};
      if (exJ(ePath)) {
        const roh = await rfJ(ePath, 'utf-8');
        const gelesen = leseMcpJson(roh);
        cfg = gelesen.inhalt;
        if (gelesen.verlust !== 'nichts') {
          const kopie = sichereMcpDatei(ePath, roh);
          if (kopie) console.log(`  ℹ️  ${eLabel}: original kept in ${kopie}`);
        }
      }
      // Update or create the cachly entry with the shared instance ID
      // VS Code `.vscode/mcp.json` uses top-level `servers` + `type: "stdio"`, not `mcpServers`.
      const topKey = vsCode ? 'servers' : 'mcpServers';
      const servers = istObjekt(cfg[topKey]) ? cfg[topKey] : {};
      const existing = (servers['cachly'] ?? {}) as Record<string, unknown>;
      const env = (existing['env'] ?? {}) as Record<string, string>;
      env['CACHLY_BRAIN_INSTANCE_ID'] = instance_id;
      // Der Schluessel gehoert nur in die globale Datei im Heimordner. Bis 0.10.184
      // stand er hier auch in .mcp.json, .cursor/mcp.json, .windsurf/mcp.json und
      // .vscode/mcp.json IM PROJEKT — Dateien, die `git add .` einsammelt. Der
      // Server findet ihn selbst (resolveApiKey: Umgebung, ~/.cachly/credentials.json).
      if (joinJwt && isGlobal && !env['CACHLY_JWT']) env['CACHLY_JWT'] = joinJwt;
      // Only persist a self-hosted backend URL; leave default-cloud configs clean.
      if (API_URL !== DEFAULT_API_URL) env['CACHLY_API_URL'] = API_URL;
      servers['cachly'] = {
        ...existing,
        ...(vsCode ? { type: 'stdio' } : {}),
        ...behalteStarter(existing, { command: 'npx', args: ['-y', '@cachly-dev/mcp-server@latest'] }),
        env,
      };
      cfg[topKey] = servers;
      schreibeSicher(ePath, mitZeilenende(JSON.stringify(cfg, null, 2)));
      console.log(`  ✅ ${eLabel}`);
      written++;
    } catch (joinWriteErr) {
      // Only surface unexpected errors — missing editor dirs are expected and silently skipped above
      if ((joinWriteErr as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.log(`  ⚠️  ${eLabel}: ${(joinWriteErr as Error).message}`);
      }
    }
  }

  // ── Hooks wie bei `setup` (Firmenregeln, 27.11.2026) ─────────────────────────
  // Bis dahin schrieb `join` nur die MCP-Eintraege. Ohne Hook kam das Briefing nie am
  // ersten Tag an, und die Firmenregeln nur ueber die erste Werkzeugantwort. Dieselben
  // Funktionen wie in `setup`: installAmbientHooks (Claude Code) und installEditorHooks.
  // Eingecheckte .claude/settings.json gehoert dem Team: dann settings.local.json,
  // sonst war jeder Beitritt ein Diff (Anleitung 02.12.2026: "git checkout -- …").
  const hookDatei = hookZiel(cwd);
  try {
    const a = await installAmbientHooks(cwd, instance_id, undefined, { settingsDatei: hookDatei });
    if (a.settings === 'skipped') {
      console.log(`⚠️  ${hookDatei} ${a.grund ?? 'is not valid JSON'} — left untouched, Ambient Recall hooks not wired`);
    } else {
      console.log(`  ✅ ${hookDatei} (Ambient Recall hooks wired${a.settings === 'unchanged' ? ' already' : ''})`);
    }
  } catch { /* Hooks sind ein Zusatz: scheitern sie, bleibt join gueltig */ }
  // Alle erkannten Hook-Editoren (Cursor, Copilot, Codex, Gemini, Antigravity, Grok).
  // Vorher kamen nur Cursor und Copilot dran, die anderen vier fehlten im leeren Projekt.
  const joinHookEditoren = erkenneHookEditoren({
    cwd,
    heim: diesesHeim(),
    umgebung: { localAppData: process.env.LOCALAPPDATA, path: process.env.PATH, grokHome: process.env.GROK_HOME, termProgram: process.env.TERM_PROGRAM },
    existiert: exJ,
    liste: (p) => { try { return lsJ(p); } catch { return []; } },
  });
  // Team-Postfach-Umgebung wie bei setup; faellt sie aus, bleibt der Eintrag ohne sie gueltig.
  const joinTeamEnv = await ermittleTeamPostfachEnv({ apiUrl: API_URL, apiKey: joinJwt, instanceId: instance_id, projektOrdner: cwd, heimOrdner: home })
    .catch(() => ({} as Record<string, string>));
  const joinAntigravityAufRechner = antigravityDa(diesesHeim(), { localAppData: process.env.LOCALAPPDATA, path: process.env.PATH }, exJ, (p) => { try { return lsJ(p); } catch { return []; } });
  for (const editor of joinHookEditoren) {
    // Liegt eine Editor-Datei im Team-Repo, bleibt sie unberuehrt (sonst waere jeder Beitritt ein Diff).
    const imTeam = (EDITOR_EIGENE_DATEIEN[editor] ?? []).filter((d) => istEingecheckt(cwd, d));
    if (imTeam.length > 0) {
      console.log(`  ℹ️  ${editor}: ${imTeam.join(', ')} is checked into git. join leaves ${editor} untouched; wire it in the team repo if needed.`);
      continue;
    }
    await installEditorHooks(editor, cwd, instance_id, ' ');
    if (editor === 'codex' || editor === 'gemini' || editor === 'antigravity' || editor === 'grok') {
      await installEditorMcp(editor, cwd, buildServerEnv('', instance_id, { extraEnv: joinTeamEnv }), ' ');
    }
    // Die Antigravity-IDE liest die Projektdatei nicht: dann auch die globale Datei (wie setup).
    if (editor === 'antigravity' && joinAntigravityAufRechner) await installAntigravityGlobal(home, buildServerEnv('', instance_id), ' ');
  }

  // Was join geschrieben hat, bleibt lokal: .git/info/exclude (nur dieser Rechner),
  // die eingecheckte .gitignore bleibt unberuehrt.
  const ausGit = await ausGitHalten(cwd, [...JOIN_DATEIEN]).catch(() => [] as string[]);
  if (ausGit.length > 0) console.log(`  ✅ Kept out of git (.git/info/exclude): ${ausGit.length} entr${ausGit.length === 1 ? 'y' : 'ies'} — nothing to commit`);

  // ── Firmenregeln: einmal holen und die Zahl zeigen ───────────────────────────
  // Das Mitglied sieht schon im Terminal, dass etwas ankommt.
  try {
    const regeln = await holeRegeln(instance_id, regelAbrufMitFetch(API_URL, joinJwt));
    if (regeln.count > 0) console.log(`  📏 ${regeln.count} company rule${regeln.count === 1 ? '' : 's'} active`);
  } catch { /* holeRegeln wirft nie */ }

  console.log('');
  if (written === 0) {
    console.log('  ⚠️  No editor configs found — run `cachly setup` first.\n');
  } else {
    console.log(`  🧠 You're now sharing Brain: \x1b[1m${instance_name}\x1b[0m`);
    console.log('     Restart your editor — your AI arrives pre-briefed from the team Brain.\n');
    console.log('  📛 Add the badge to your README:');
    console.log(`     npx -y @cachly-dev/mcp-server@latest badge\n`);
  }
  process.exit(0);
}

// ── CLI: cachly-mcp upgrade ───────────────────────────────────────────────────────
// Usage: npx -y @cachly-dev/mcp-server@latest upgrade
// Checks npm for the latest version and prints upgrade instructions if outdated.

if (process.argv[2] === 'upgrade') {
  process.stdout.write('\n⏳ Checking for updates...\n');
  try {
    const res = await fetch('https://registry.npmjs.org/@cachly-dev/mcp-server/latest', {
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`registry HTTP ${res.status}`);
    const pkg = await res.json() as { version?: string };
    const latest = pkg.version;
    if (!latest || !/^\d+\.\d+\.\d+/.test(latest)) throw new Error('npm registry returned unexpected response');

    if (latest === CURRENT_VERSION) {
      console.log(`\n✅ Already on the latest version: \x1b[32mv${CURRENT_VERSION}\x1b[0m\n`);
    } else {
      console.log('');
      console.log('\x1b[35m  ╔══════════════════════════════════════════════════════╗\x1b[0m');
      console.log('\x1b[35m  ║\x1b[0m  \x1b[1m🧠 cachly update available\x1b[0m                       \x1b[35m║\x1b[0m');
      console.log('\x1b[35m  ╚══════════════════════════════════════════════════════╝\x1b[0m');
      console.log('');
      console.log(`  Current : \x1b[31mv${CURRENT_VERSION}\x1b[0m`);
      console.log(`  Latest  : \x1b[32mv${latest}\x1b[0m`);
      console.log('');
      console.log('  Update your editor configs to pick up the new version:');
      console.log('');
      console.log('  \x1b[32m  npx -y @cachly-dev/mcp-server@latest autopilot\x1b[0m');
      console.log('');
      console.log('  \x1b[2m(npx always fetches the latest when @latest is specified)\x1b[0m');
      console.log('');
    }
  } catch (e) {
    const netz = netzHinweis(e);
    console.log(`\n❌ Could not reach registry.npmjs.org to check for updates (${ursachenCodes(e)[0] ?? fehlerSatz(e)}). You have v${CURRENT_VERSION}.`);
    console.log(`   ${netz || 'Check your network and run this again.'}\n`);
    process.exit(1);
  }
  process.exit(0);
}

// ── CLI: cachly-mcp bench ─────────────────────────────────────────────────────────
// Usage: npx -y @cachly-dev/mcp-server@latest bench [--json] [corpus.json]
// Runs the three-ranker recall quality benchmark (cachly vs BM25 vs flat-file)
// on the bundled external corpus. No auth required. One shareable headline.
if (process.argv[2] === 'bench') {
  const { fileURLToPath } = await import('node:url');
  const { dirname: _bd, resolve: _br } = await import('node:path');
  const { loadExternalCorpus, runExternalBenchmark } = await import('./bench/external-corpus.js');
  const asJson = process.argv.includes('--json');
  const customPath = process.argv.slice(3).find(a => !a.startsWith('--'));
  const here = _bd(fileURLToPath(import.meta.url));
  const corpusPath = customPath
    ? _br(process.cwd(), customPath)
    : _br(here, 'bench', 'external', 'sample-corpus.json');

  try {
    const corpus = await loadExternalCorpus(corpusPath);
    const r = await runExternalBenchmark(corpus);

    if (asJson) {
      console.log(JSON.stringify({
        corpus: corpus.name,
        lessons: r.corpusSize,
        queries: r.queryCount,
        cachly_p1:    Math.round(r.cachly.precisionAt1  * 1000) / 10,
        flatfile_p1:  Math.round(r.flatfile.precisionAt1 * 1000) / 10,
        cachly_mrr:   Math.round(r.cachly.mrr  * 1000) / 10,
        flatfile_mrr: Math.round(r.flatfile.mrr * 1000) / 10,
        p1_lift_vs_flatfile_pct: Math.round((r.cachly.precisionAt1 - r.flatfile.precisionAt1) * 1000) / 10,
        mrr_lift_vs_flatfile_pct: Math.round((r.cachly.mrr - r.flatfile.mrr) * 1000) / 10,
      }, null, 2));
      process.exit(0);
    }

    const p1Lift   = ((r.cachly.precisionAt1 - r.flatfile.precisionAt1) * 100).toFixed(1);
    const mrrLift  = ((r.cachly.mrr          - r.flatfile.mrr)          * 100).toFixed(1);
    const p1Bm25   = ((r.cachly.precisionAt1 - r.baseline.precisionAt1) * 100).toFixed(1);
    const p1Sign   = r.cachly.precisionAt1 >= r.flatfile.precisionAt1 ? '\x1b[32m+' : '\x1b[31m';
    const mrrSign  = r.cachly.mrr          >= r.flatfile.mrr          ? '\x1b[32m+' : '\x1b[31m';

    console.log('');
    console.log('\x1b[35m  ╔══════════════════════════════════════════════════════════════╗\x1b[0m');
    console.log('\x1b[35m  ║\x1b[0m  \x1b[1m🧠 cachly recall quality benchmark\x1b[0m                       \x1b[35m║\x1b[0m');
    console.log('\x1b[35m  ╚══════════════════════════════════════════════════════════════╝\x1b[0m');
    console.log('');
    console.log(`  Corpus : ${corpus.name ?? corpusPath}`);
    console.log(`  Dataset: ${r.corpusSize} lessons · ${r.queryCount} queries · 10 engineering domains`);
    console.log(`           (k8s, DB, auth, CI, frontend, API, payments, observability, Node.js, infra)`);
    console.log('');
    console.log('  \x1b[1mPrecision@1\x1b[0m (finds the right lesson at rank #1):');
    console.log(`    flat-file memory : \x1b[33m${(r.flatfile.precisionAt1 * 100).toFixed(1)}%\x1b[0m  (naive keyword overlap — no quality signal)`);
    console.log(`    raw BM25         : \x1b[33m${(r.baseline.precisionAt1 * 100).toFixed(1)}%\x1b[0m  (keyword ranking)`);
    console.log(`    cachly           : \x1b[1m\x1b[32m${(r.cachly.precisionAt1 * 100).toFixed(1)}%\x1b[0m  (BM25 + quality reranking)`);
    console.log('');
    console.log('  \x1b[1mMean Reciprocal Rank\x1b[0m (average rank of the right answer):');
    console.log(`    flat-file memory : \x1b[33m${(r.flatfile.mrr * 100).toFixed(1)}%\x1b[0m`);
    console.log(`    raw BM25         : \x1b[33m${(r.baseline.mrr * 100).toFixed(1)}%\x1b[0m`);
    console.log(`    cachly           : \x1b[1m\x1b[32m${(r.cachly.mrr * 100).toFixed(1)}%\x1b[0m`);
    console.log('');
    console.log('  \x1b[1mLift vs flat-file memory\x1b[0m (what you get by switching from plain memory files):');
    console.log(`    Precision@1 : ${p1Sign}${p1Lift}%\x1b[0m`);
    console.log(`    MRR         : ${mrrSign}${mrrLift}%\x1b[0m`);
    console.log(`    vs BM25     : \x1b[32m+${p1Bm25}%\x1b[0m Precision@1 (quality reranking on top of keyword search)`);
    console.log('');
    console.log('  \x1b[2mFlat-file = lexical overlap over raw text files (how Anthropic/Claude Memory works).\x1b[0m');
    console.log('  \x1b[2mAdversarial distractors included — failure lessons that share the exact query vocabulary.\x1b[0m');
    console.log('  \x1b[2mcachly ignores them because they have low confidence / failed outcome.\x1b[0m');
    console.log('');
    console.log('  Share your results:');
    console.log(`  \x1b[36m"My Brain: Precision@1 ${(r.cachly.precisionAt1 * 100).toFixed(1)}% (${p1Sign}${p1Lift}% vs flat-file memory, ${r.queryCount} queries)"\x1b[0m`);
    console.log('');
    console.log('  Run on a custom corpus:');
    console.log('  \x1b[2m  npx -y @cachly-dev/mcp-server@latest bench my-incidents.json\x1b[0m');
    console.log('  \x1b[2m  npx -y @cachly-dev/mcp-server@latest bench --json   # machine-readable\x1b[0m');
    console.log('');
    console.log('  \x1b[1m→ Give your AI this recall quality on your own work (free, 1–5 min):\x1b[0m');
    console.log('  \x1b[32m$ npx -y @cachly-dev/mcp-server@latest autopilot\x1b[0m');
    console.log('  \x1b[90m  Signs in, configures every editor, bootstraps from your git history.\x1b[0m');
    console.log(`  \x1b[90m  Or create your Brain at: \x1b[36m${cachlyUrl('/setup-ai', 'bench')}\x1b[0m`);
    console.log('');
  } catch (e) {
    console.error(`\n❌ bench failed: ${fehlerSatz(e)}\n`);
    process.exit(1);
  }
  process.exit(0);
}

// ── CLI: cachly-mcp demo ──────────────────────────────────────────────────────────
// Usage: npx -y @cachly-dev/mcp-server@latest demo
// Zero-signup. Reads local git history and shows what the AI Brain would know.
// The fastest path from "what is this?" to "I need this".

if (process.argv[2] === 'demo') {
  const { readFileSync } = await import('node:fs');
  const { resolve, basename } = await import('node:path');
  const { findeDemoQuelle, BEISPIEL_GIT_LOG, beispielHinweis } = await import('./demo-quelle.js');

  console.log('\n\x1b[35m🧠 cachly Brain — Live Demo\x1b[0m');
  console.log('\x1b[90mNo account needed. Reading your git history...\x1b[0m\n');

  // Repository: --repo <pfad> oder der aktuelle Ordner, auch aus einem
  // Unterordner heraus (demo-quelle.ts). Ohne Repository oder ohne Commit
  // zeigt demo ein markiertes Beispiel statt einer Sackgasse.
  const quelle = findeDemoQuelle(process.cwd(), process.argv.slice(3), (o, a) => gitLesen(o, a));
  if (quelle.art === 'pfad-fehlt') {
    console.log(`⚠️  --repo points to ${quelle.pfad}, which is not a directory.`);
    console.log('   Example: npx -y @cachly-dev/mcp-server@latest demo --repo ~/my-project\n');
    process.exit(1);
  }
  const cwd = quelle.art === 'repo' ? quelle.wurzel : quelle.ordner;
  let beispiel = false;

  // Get developer name from git config
  let devName = '';
  try {
    devName = gitLesen(cwd, ['config', 'user.name']).trim().split(' ')[0] ?? '';
  } catch { /* ignore */ }

  // Get project name from package.json or directory name
  let projectName = basename(cwd) || 'my-project';
  try {
    const pkg = JSON.parse(readFileSync(resolve(cwd, 'package.json'), 'utf-8')) as { name?: string };
    if (pkg.name) projectName = pkg.name.replace(/^@[^/]+\//, '');
  } catch { /* ignore */ }

  // Read git log
  let logOutput = '';
  if (quelle.art === 'repo') {
    try {
      logOutput = gitLesen(
        cwd,
        ['log', 'HEAD', `--pretty=format:${LOG_FORMAT}`, '--date=short', '--no-merges', '-n', '200'],
        { timeoutMs: 30_000 },
      );
    } catch { /* kein Commit (HEAD fehlt) oder Zeitgrenze: Beispiel unten */ }
  }
  if (!logOutput.trim()) {
    for (const z of beispielHinweis(quelle, quelle.art === 'repo' ? 'keine-commits' : 'kein-repo')) console.log(z);
    logOutput = BEISPIEL_GIT_LOG;
    beispiel = true;
    devName = '';
    projectName = 'example-project';
  }

  // Dieselbe Zerlegung wie die Vorschau vor der Anmeldung (wert-vor-anmeldung.ts).
  const commits = zerlegeGitLog(logOutput);

  if (commits.length === 0) {
    console.log('⚠️  No commits found.\n');
    process.exit(0);
  }

  // Einteilung aus src/commit-art.ts — dieselbe, mit der brain_from_git die
  // Lektionen anlegt. Vorher stand hier eine eigene, abweichende Fassung.
  const cats = new Map<string, number>();
  const fixes: string[] = [];
  const feats: string[] = [];
  const security: string[] = [];
  const authors = new Set<string>();
  let reverts = 0;

  for (const c of commits) {
    const cat = commitArt(c.subject);
    cats.set(cat, (cats.get(cat) ?? 0) + 1);
    if (istRueckbau(c.subject)) reverts++;
    if (cat === 'fix' && fixes.length < 5) fixes.push(c.subject.slice(0, 72));
    if (cat === 'feat' && feats.length < 5) feats.push(c.subject.slice(0, 72));
    if (cat === 'security' && security.length < 3) security.push(c.subject.slice(0, 72));
    // Voller Name: mit nur dem Vornamen zaehlten zwei "Tim" als einer.
    if (c.author) authors.add(c.author);
  }

  // Eine Lektion je Thema; leere Betreffzeilen und chore ("init") nicht, wie in
  // der Aufschluesselung darunter. Hier stand frueher "Commits minus chore" und daneben eine
  // geschaetzte Stundenzahl ("Time wasted re-explaining", 45 Minuten je
  // Werktag seit dem ersten Commit). Beides war keine Zaehlung.
  const totalLessons = zaehleDemoLektionen(commits.map(c => c.subject));
  const dateRange = `${commits[commits.length - 1]?.date ?? '?'} → ${commits[0]?.date ?? '?'}`;

  // Brain Level based on total lessons (matches Go ComputeBrainLevel thresholds)
  const brainLevelName = totalLessons >= 501 ? 'Oracle' : totalLessons >= 201 ? 'Architect' : totalLessons >= 51 ? 'Expert' : totalLessons >= 11 ? 'Explorer' : 'Apprentice';

  // Personalized header
  const greeting = devName ? `Hey ${devName} — ` : '';
  const headerTitle = beispiel
    ? `EXAMPLE — what your AI would know about ${projectName}`
    : `${greeting}here's what your AI would know about ${projectName}`;

  // Display the demo — every row padded by its VISIBLE width (demo-kasten.ts).
  // Kein \x1b[2K mehr: hier laeuft kein Spinner, und mit NO_COLOR stand das Steuerzeichen roh im Log.
  const sorted = [...cats.entries()].filter(([k]) => k !== 'chore').sort((a, b) => b[1] - a[1]);
  for (const zeile of demoKasten({
    kopf: headerTitle,
    commits: commits.length,
    zeitraum: dateRange,
    lektionen: totalLessons,
    mitwirkende: authors.size,
    stufe: brainLevelName,
    rueckbauten: reverts,
    kategorien: sorted,
    sicherheit: security,
    fixes,
    features: feats,
  })) console.log(zeile);
  console.log('');
  // Generate shareable preview URL with encoded stats
  const previewParams = new URLSearchParams({
    repo: projectName,
    commits: String(commits.length),
    lessons: String(totalLessons),
    level: brainLevelName,
    authors: String(authors.size),
    reverts: String(reverts),
  });
  const previewURL = cachlyUrl(`/preview?${previewParams.toString()}`, 'demo');

  if (beispiel) {
    // Beispielzahlen gehoeren in keine teilbare Vorschau "deines" Repositorys.
    console.log('  \x1b[1mSee it on your own project:\x1b[0m');
    console.log('  \x1b[32m$ npx -y @cachly-dev/mcp-server@latest demo --repo ~/my-project\x1b[0m');
    console.log('');
  }
  console.log('  \x1b[1mMake this permanent (free, no account needed, 1–5 minutes):\x1b[0m');
  console.log('  \x1b[32m$ npx -y @cachly-dev/mcp-server@latest autopilot\x1b[0m');
  console.log('');
  if (!beispiel) {
    console.log(`  \x1b[90m🔗 Shareable preview:\x1b[0m \x1b[36m${previewURL}\x1b[0m`);
    console.log('');
  }
  console.log('  Works with: Claude Code · Cursor · Windsurf · Copilot · OpenCode · Hermes Agent · Cline · Zed');
  console.log('  GDPR · EU-hosted · free tier, no credit card');
  console.log('');
  process.exit(0);
}

// ── CLI: cachly-mcp share ─────────────────────────────────────────────────────────
// Usage: npx -y @cachly-dev/mcp-server@latest share
// Generates a shareable ASCII card + tweet text with your Brain stats.

if (process.argv[2] === 'share') {
  const apiKey = cliSchluessel();
  const instanceId = cliInstanz();

  if (!apiKey || !instanceId) {
    console.log('\n⚠️  No cachly key or Brain instance found (environment or ~/.cachly/credentials.json).');
    console.log('   Run: npx -y @cachly-dev/mcp-server@latest autopilot  (takes 1–5 minutes)\n');
    process.exit(1);
  }

  process.stdout.write('\n🧠 Fetching your Brain stats...\n');

  try {
    const statsRes = await fetch(`${API_URL}/api/v1/instances/${instanceId}/memory`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(8000),
    });

    if (!statsRes.ok) throw new Error(`HTTP ${statsRes.status}`);
    const stats = await statsRes.json() as {
      lesson_count?: number; context_count?: number;
      iq_boost_pct?: number; total_recall_count?: number;
    };

    const lessons  = stats.lesson_count ?? 0;
    const recalls  = stats.total_recall_count ?? 0;
    const score    = Math.round(stats.iq_boost_pct ?? 0);
    const geliefert = lieferZeileKurz(await leseGelieferteToken(instanceId));

    const level = lessons === 0 ? 'Intern 🌱' :
      lessons < 10  ? 'Junior Dev 🔧' :
      lessons < 30  ? 'Mid Dev ⚡' :
      lessons < 60  ? 'Senior Dev 🧠' :
      lessons < 100 ? 'Staff Eng 🚀' : 'Principal Eng 🏆';

    console.log('');
    console.log('┌─────────────────────────────────────────────────────────────┐');
    console.log('│  🧠 My AI Brain  ·  powered by \x1b[35mcachly.dev\x1b[0m                   │');
    console.log('├─────────────────────────────────────────────────────────────┤');
    console.log(`│  Lessons stored : \x1b[33m${String(lessons).padEnd(8)}\x1b[0m  Brain level: \x1b[32m${level.padEnd(18)}\x1b[0m│`);
    console.log(`│  Total recalls  : \x1b[36m${String(recalls).padEnd(8)}\x1b[0m  Quality score: \x1b[32m${String(score).padEnd(3)}%\x1b[0m              │`);
    console.log(`│  From Brain     : \x1b[32m${geliefert.padEnd(42)}\x1b[0m│`);
    console.log('├─────────────────────────────────────────────────────────────┤');
    console.log('│  Works with: Claude Code · Cursor · Windsurf · Copilot      │');
    console.log('│  Free · GDPR · EU-hosted                                     │');
    console.log('│  \x1b[35mnpx -y @cachly-dev/mcp-server@latest autopilot\x1b[0m              │');
    console.log('└─────────────────────────────────────────────────────────────┘');
    console.log('');

    // Tweet text
    const shareUrl = cachlyUrl('/', 'share');
    const tweet = `🧠 My AI coding assistant now has persistent memory.\n\n${lessons} lessons stored · ${recalls} recalls · ${level}\n\nFix a bug once → AI remembers forever. Across Claude Code, Cursor, Windsurf, Copilot.\n\n${shareUrl}\n\n#AIMemory #ClaudeCode #Cursor #DeveloperTools`;

    console.log('  \x1b[1m📋 Share on Twitter/X (copy this):\x1b[0m');
    console.log('  ─────────────────────────────────────');
    console.log(tweet.split('\n').map(l => `  ${l}`).join('\n'));
    console.log('  ─────────────────────────────────────');
    console.log('');
    console.log('  \x1b[2mPro tip: add a screenshot of your Brain panel for 3x more engagement\x1b[0m');
    console.log('  \x1b[2mAlso add a live badge to your README:\x1b[0m');
    console.log(`  \x1b[90m  npx -y @cachly-dev/mcp-server@latest badge\x1b[0m`);
    console.log('');
  } catch (e) {
    console.log(`\n❌ Could not fetch stats: ${fehlerSatz(e)}\n`);
    process.exit(1);
  }
  process.exit(0);
}

// ── CLI: cachly-mcp publish ───────────────────────────────────────────────────────
// Creates a publicly importable Brain snapshot and prints the share URL + card.
// Usage: npx -y @cachly-dev/mcp-server@latest publish [--public] [--title "My Patterns"]

if (process.argv[2] === 'publish') {
  const apiKey    = cliSchluessel();
  const instanceId = cliInstanz();

  if (!apiKey || !instanceId) {
    console.log('\n⚠️  No cachly key or Brain instance found (environment or ~/.cachly/credentials.json).');
    console.log('   Run: npx -y @cachly-dev/mcp-server@latest autopilot\n');
    process.exit(1);
  }

  const publishTitle = leseFlag(process.argv, 'title') ?? 'My Brain Snapshot';
  const isPublic = process.argv.includes('--public');

  process.stdout.write('\n🧠 Publishing Brain snapshot...\n');

  try {
    // Fetch stats for the card
    const statsRes = await fetch(`${API_URL}/api/v1/instances/${instanceId}/memory`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(8000),
    });

    let lessons = 0, recalls = 0;
    if (statsRes.ok) {
      const stats = await statsRes.json() as { lesson_count?: number; total_recall_count?: number };
      lessons = stats.lesson_count ?? 0;
      recalls = stats.total_recall_count ?? 0;
    }

    // Create the public share via API
    const shareRes = await fetch(`${API_URL}/api/v1/brains/share`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: publishTitle, visibility: isPublic ? 'public' : 'unlisted', instance_id: instanceId }),
      signal: AbortSignal.timeout(15000),
    });

    if (!shareRes.ok) throw new Error(`HTTP ${shareRes.status}`);
    const share = await shareRes.json() as { share_id?: string };
    const shareId = share.share_id ?? 'unavailable';
    const shareUrl = cachlyUrl(`/brain/share/${shareId}`, 'publish');

    console.log('');
    console.log('┌─────────────────────────────────────────────────────────────┐');
    console.log('│  📤 Brain Published  ·  powered by \x1b[35mcachly.dev\x1b[0m                │');
    console.log('├─────────────────────────────────────────────────────────────┤');
    console.log(`│  Title     : \x1b[33m${publishTitle.slice(0, 44).padEnd(44)}\x1b[0m│`);
    console.log(`│  Lessons   : \x1b[32m${String(lessons).padEnd(10)}\x1b[0m  Recalls: \x1b[36m${String(recalls).padEnd(26)}\x1b[0m│`);
    console.log(`│  Visibility: \x1b[${isPublic ? '32' : '33'}m${(isPublic ? 'public (discoverable)' : 'unlisted (link only)').padEnd(44)}\x1b[0m│`);
    console.log('├─────────────────────────────────────────────────────────────┤');
    console.log(`│  \x1b[1mShare URL:\x1b[0m \x1b[36m${shareUrl.padEnd(51)}\x1b[0m│`);
    console.log('├─────────────────────────────────────────────────────────────┤');
    console.log('│  \x1b[2mAnyone can import with:\x1b[0m                                     │');
    console.log(`│  \x1b[90m  brain_import(instance_id="...", share_id="${shareId.slice(0, 17)}")\x1b[0m│`);
    console.log('└─────────────────────────────────────────────────────────────┘');
    console.log('');
    console.log(`  \x1b[1m📋 Share this with your team:\x1b[0m`);
    console.log(`  ${shareUrl}`);
    console.log('');
    console.log(`  \x1b[2mTo list all your shares:\x1b[0m  brain_share_list(instance_id="${instanceId.slice(0, 24)}...")`);
    console.log(`  \x1b[2mTo revoke this share:\x1b[0m     brain_unshare(share_id="${shareId.slice(0, 24)}...")`);
    console.log('');
  } catch (e) {
    console.log(`\n❌ Could not publish Brain: ${fehlerSatz(e)}\n`);
    process.exit(1);
  }
  process.exit(0);
}

// ── CLI: cachly-mcp tool-specs / openapi ───────────────────────────────────────────
// Emit the 124-tool surface in any agent framework's dialect, derived from the
// single TOOLS source of truth. Lets OpenAI Assistants, the Anthropic Messages
// API, LangChain, CrewAI and AutoGen wrap cachly without hand-written glue.
//   npx -y @cachly-dev/mcp-server tool-specs --format=openai   > cachly.openai.json
//   npx -y @cachly-dev/mcp-server openapi                      > cachly.openapi.json
if (process.argv[2] === 'tool-specs' || process.argv[2] === 'openapi') {
  const { renderToolSpecs } = await import('./toolspecs.js');
  // Accept both "--format openai" and "--format=openai".
  let format = 'openapi';
  if (process.argv[2] !== 'openapi') {
    const eqArg = process.argv.find(a => a.startsWith('--format='));
    if (eqArg) {
      format = eqArg.slice('--format='.length);
    } else {
      const fmtFlag = process.argv.indexOf('--format');
      if (fmtFlag !== -1) format = process.argv[fmtFlag + 1] ?? 'openapi';
    }
  }
  const valid = ['openapi', 'openai', 'anthropic', 'langchain'];
  if (!valid.includes(format)) {
    process.stderr.write(`\n❌ Unknown format "${format}". Use one of: ${valid.join(', ')}\n\n`);
    process.exit(1);
  }
  // Exit only after stdout has fully flushed — on a pipe, write() is async and an
  // immediate process.exit() truncates large payloads (~64KB) mid-flush.
  process.stdout.write(
    renderToolSpecs(TOOLS as unknown as Parameters<typeof renderToolSpecs>[0], format as 'openapi' | 'openai' | 'anthropic' | 'langchain', CURRENT_VERSION) + '\n',
    () => process.exit(0),
  );
}

// ── CLI: cachly-mcp badge ─────────────────────────────────────────────────────────
// Outputs the Markdown + HTML snippet for embedding a live Brain lesson-count
// badge in any README or website. Badge SVG served by cachly API (public, no auth).

if (process.argv[2] === 'badge') {
  const instanceId = cliInstanz();

  if (!instanceId) {
    console.log('\n⚠️  No Brain instance found (environment or ~/.cachly/credentials.json).');
    console.log('   Run: npx -y @cachly-dev/mcp-server@latest autopilot  (takes 1–5 minutes)\n');
    process.exit(1);
  }

  const badgeUrl   = `${API_URL}/api/v1/badge/${instanceId}`;
  const targetUrl  = cachlyUrl('/', 'badge');
  const markdown   = `[![cachly Brain](${badgeUrl})](${targetUrl})`;
  const htmlBadge  = `<a href="${targetUrl}"><img src="${badgeUrl}" alt="cachly Brain" /></a>`;

  console.log('');
  console.log('\x1b[35m  ╔═══════════════════════════════════════════════════════╗\x1b[0m');
  console.log('\x1b[35m  ║\x1b[0m  \x1b[1m🧠 cachly Brain Badge\x1b[0m                              \x1b[35m║\x1b[0m');
  console.log('\x1b[35m  ╚═══════════════════════════════════════════════════════╝\x1b[0m');
  console.log('');
  console.log('  Paste into your README.md:');
  console.log('');
  console.log(`  \x1b[32m${markdown}\x1b[0m`);
  console.log('');
  console.log('  ─────────────────────────────────────────────────────');
  console.log('  Or paste into HTML:');
  console.log('');
  console.log(`  \x1b[36m${htmlBadge}\x1b[0m`);
  console.log('');
  console.log('  ─────────────────────────────────────────────────────');
  console.log('  Badge URL (live, updates every hour):');
  console.log(`  \x1b[90m${badgeUrl}\x1b[0m`);
  console.log('');
  console.log('  \x1b[2mThe badge shows your current lesson count — no auth required,');
  console.log('  safe to embed in public repos. Updates hourly.\x1b[0m');
  console.log('');
  process.exit(0);
}

// ── Der nackte Startbefehl im Terminal (27.12.2026) ─────────────────────────
//
// Wer `npx -y @cachly-dev/mcp-server@latest` ohne Schluessel eingab (so stand es
// ganz oben auf cachly.dev), bekam eine Liste mit ueber 30 Befehlen und musste
// einen zweiten eintippen. Jetzt: was gleich passiert, in welchem Ordner, und Enter
// startet es. Mit Schluessel bleibt es bei der Liste unten. Ein Editor startet den
// Server mit Pipes, nie mit einem Terminal; fuer ihn aendert sich nichts.
if (!process.argv[2] && _isMain && !JWT && process.stdin.isTTY === true && process.stdout.isTTY === true) {
  console.log(startUebersicht(process.cwd()));
  const { createInterface } = await import('node:readline');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const los = await new Promise<boolean>((r) => {
    rl.once('close', () => r(false)); // Strg+C oder Strg+D
    rl.question('   Press Enter to start, or Ctrl+C to stop. ', () => r(true));
  });
  rl.close();
  if (!los) {
    console.log('\n\n   Nothing was changed. All commands: npx -y @cachly-dev/mcp-server@latest --help\n');
    process.exit(0);
  }
  console.log('');
  process.argv.push('autopilot');
}

// ── CLI: no-args splash screen ────────────────────────────────────────────────
// When run with no recognized subcommand, show a compelling pitch + help.

// cli-5 (03.11.2026): --help, --version und unbekannte Befehle am Terminal starteten
// still den Stdio-Server. Jetzt: Hilfe bzw. Version und Ende. Der MCP-Start ohne
// Argument und mit Pipes (Editor) bleibt unveraendert.
const _argumentArt = klassiereArgument(process.argv[2], process.stdin.isTTY === true && process.stdout.isTTY === true);
if (_argumentArt === 'version') {
  process.stdout.write(`${CURRENT_VERSION}\n`, () => process.exit(0));
  await new Promise(() => undefined);
}
if (_argumentArt === 'unbekannt') {
  console.error(`\nUnknown command: ${process.argv[2]}`);
}
if ((!process.argv[2] && process.stdout.isTTY) || _argumentArt === 'hilfe' || _argumentArt === 'unbekannt') {
  console.log('');
  console.log('\x1b[35m  ╔═══════════════════════════════════════════════════════╗\x1b[0m');
  console.log('\x1b[35m  ║\x1b[0m  \x1b[1m🧠 cachly — Persistent AI Memory for Developers\x1b[0m   \x1b[35m║\x1b[0m');
  console.log('\x1b[35m  ╚═══════════════════════════════════════════════════════╝\x1b[0m');
  console.log('');
  console.log('  Stop re-teaching your AI every morning.');
  console.log('  cachly gives it a permanent brain — pre-briefed every session.');
  console.log('');
  // Jeder Befehl fuer Nutzer steht hier, voran die taeglichen (GROW-025). Nicht hier:
  // die Hook-Eingaenge ambient-recall, ambient-auffrischen, ambient-credit, cls-ingest.
  const zeile = (befehl: string, was: string) =>
    console.log(`  \x1b[36m  ${befehl.padEnd(22)}\x1b[0m ${was}`);
  console.log('  \x1b[1mStart:\x1b[0m  \x1b[1m\x1b[32mnpx -y @cachly-dev/mcp-server@latest autopilot\x1b[0m ← \x1b[1mOne command, fully ready\x1b[0m');
  console.log('          More than one Brain? Add --instance-id <id> (default: CACHLY_BRAIN_INSTANCE_ID, else the newest)');
  console.log('          Every command below runs as: npx -y @cachly-dev/mcp-server@latest <command>');
  console.log('');
  console.log('  \x1b[1mEvery day:\x1b[0m');
  zeile('status', 'Lessons, recalls and team at a glance');
  zeile('ambient-stats', 'Tokens injected vs saved — the honest net, even when negative');
  zeile('statusline', 'One line for the Claude Code status bar (--help shows the setting)');
  zeile('doctor', 'Diagnose a broken or missing install');
  zeile('health', 'Check key, API, editor configs and git hook');
  zeile('digest', 'What your Brain learned this week');
  console.log('  \x1b[1mSet up:\x1b[0m');
  zeile('xray', 'Files your team keeps fixing, from git (no account)');
  zeile('demo', 'Try it first (no account)');
  zeile('login', 'Sign in again / fix a rejected key (same as autopilot)');
  zeile('setup', 'Interactive setup (pick editors)');
  zeile('init', 'Write the config for one editor (flags)');
  zeile('claim', 'Keep a test Brain in your own account');
  zeile('upgrade', 'Check for updates');
  zeile('uninstall', 'Take cachly out of this project (--dry-run first)');
  console.log('  \x1b[1mYour data:\x1b[0m');
  zeile('export', 'Write your lessons to disk (md / jsonl); --verify <dir> checks them');
  zeile('skills sync', 'Write team lessons as SKILL.md files (--check for CI)');
  zeile('okf export | import', 'Lessons as an Open Knowledge Format bundle (.okf/)');
  zeile('index [dir]', 'Index a project into the Brain (CI)');
  zeile('unindex [--yes]', 'Remove the code index again (lists first)');
  zeile('learn-git [repo]', 'Learn lessons from recent commits (CI)');
  zeile('hygiene [--dry-run]', 'Flag stale lessons, settle contradictions (weekly CI)');
  console.log('  \x1b[1mTeam & sharing:\x1b[0m');
  zeile('invite <email>', 'Share your Brain with a teammate (sends an email)');
  zeile('join <token>', 'Accept an invitation to a shared Brain');
  zeile('join --brain <id>', 'Connect a Brain you already have access to');
  zeile('refer', 'Your referral link for new users');
  zeile('share', 'Share your Brain stats');
  zeile('publish', 'Publish an importable Brain snapshot');
  zeile('badge', 'README badge for your Brain');
  console.log('  \x1b[1mMore:\x1b[0m');
  zeile('bench', 'Recall quality vs flat-file memory');
  zeile('tool-specs | openapi', 'Tool definitions for other agent frameworks');
  console.log('');
  console.log('  \x1b[90mWorks with: Claude Code · Cursor · Windsurf · GitHub Copilot · OpenCode · Hermes Agent · Cline · Zed\x1b[0m');
  // Aus TOOLS statt getippt — dieselbe Zahl stand auf der Landingpage
  // gleichzeitig als 122 und als 126, weil beide von Hand gepflegt wurden.
  console.log(`  \x1b[90mGDPR · EU-hosted · ${TOOLS.length} MCP tools\x1b[0m`);
  console.log('');
  process.exit(_argumentArt === 'unbekannt' ? 1 : 0);
}

// ── CLI: cachly-mcp init ──────────────────────────────────────────────────────────
// Usage: npx -y @cachly-dev/mcp-server init --instance-id <id> --api-key <key> [--editor claude|cursor|windsurf|copilot|continue|codex|gemini|opencode] [--project-dir /path]

/** What each editor's hook install prints (init/setup/autopilot). */

/** One summary line for an editor hook install (init/setup/autopilot). Silent when it failed. */
function reportEditorHooks(editor: keyof typeof EDITOR_HOOK_ZEILEN, r: EditorInstallResult | null, pad: string): void {
  if (!r) return;
  const { datei, name, wie } = EDITOR_HOOK_ZEILEN[editor];
  if (r.hooks === 'skipped') {
    console.log(`⚠️ ${pad}${datei} ${r.grund ?? 'is not valid JSON'} — left untouched, ${name} hooks not wired`);
    return;
  }
  const verb = r.hooks === 'unchanged' ? '✓  ' : '✅ ';
  const was = r.hooks === 'written' ? 'Written' : r.hooks === 'merged' ? 'Merged' : 'Already wired';
  console.log(`${verb}${pad}${was}: ${datei} (Ambient Recall for ${name} — ${wie})`);
}

/**
 * Auto-memory for OpenCode (opencode-plugin.ts): a plugin in the user folder, so
 * the project's git status stays clean. One line of output, never throws.
 */
async function installOpencodeMemory(pad: string): Promise<void> {
  const { homedir } = await import('node:os');
  const heim = process.env.HOME || process.env.USERPROFILE || homedir();
  const r = await installOpencodePlugin({ heim, xdg: process.env.XDG_CONFIG_HOME, version: CURRENT_VERSION }).catch(() => null);
  if (!r || r.status === 'skipped') {
    console.log(`⚠️ ${pad}OpenCode memory plugin not installed: ${r?.grund ?? 'the file could not be written'}${r ? ` (${r.pfad})` : ''}`);
    return;
  }
  const was = { written: 'Written', updated: 'Updated', unchanged: 'Already installed', kept: 'Kept' }[r.status];
  console.log(`${r.status === 'written' || r.status === 'updated' ? '✅ ' : '✓  '}${pad}${was}: ${r.pfad} (memory shows up in every OpenCode session; restart OpenCode)`);
}

/** Where Hermes Agent lives for this process (HERMES_HOME, %LOCALAPPDATA%\\hermes or ~/.hermes). */
function hermesOrt(): HermesOrt {
  const { heim, plattform } = diesesHeim();
  return { heim, plattform, hermesHome: process.env.HERMES_HOME, localAppData: process.env.LOCALAPPDATA };
}

/** The Hermes folder this machine really uses (the active profile, if one is set). */
async function hermesZiel(): Promise<{ ordner: string; profil: string | null }> {
  const { existsSync, readFileSync } = await import('node:fs');
  const lies = (p: string): string | null => { try { return readFileSync(p, 'utf-8'); } catch { return null; } };
  return hermesZielOrdner(hermesOrdner(hermesOrt(), existsSync), lies, existsSync);
}

/**
 * Hermes Agent keeps its MCP servers and skills in its own home, not in the
 * project (hermes.ts). Writes the entry and the cachly-memory skill
 * (--no-skill leaves the skill out). Never throws. `grund` is set when the
 * entry is NOT in place: the caller must not report success then.
 */
async function installHermes(env: Record<string, string>, vorgaben: Record<string, string>, pad: string): Promise<{ pfad: string; grund?: string }> {
  const { statSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { ordner, profil } = await hermesZiel();
  if (profil) {
    console.log(`ℹ️  ${pad}Hermes profile "${profil}" is active, so cachly goes into that profile. For another one: \`hermes profile use <name>\`, then run this again.`);
  }
  const r = await installHermesMcp(ordner, env, vorgaben)
    .catch((e): Awaited<ReturnType<typeof installHermesMcp>> => (
      { pfad: join(ordner, 'config.yaml'), status: 'skipped', grund: `could not be written (${(e as Error).message})` }));
  if (r.status === 'skipped') {
    console.log(`⚠️ ${pad}${r.pfad} ${r.grund}. Left untouched.`);
    // Kein Block zum Einfuegen: eine zweite "mcp_servers"-Stelle liest Hermes nicht, und es laeuft dann mit Werkseinstellungen.
    if (r.rat === 'hermes') {
      console.log(`   ${pad}Let Hermes add the server itself (do not paste a second "mcp_servers" key, Hermes cannot read a file with two):`);
      console.log(`   ${pad}${mcpAddBefehl('hermes', { ...vorgaben, ...env })!.befehl}`);
    } else {
      console.log(`   ${pad}Fix that, then run this command again.`);
    }
  } else if (r.status === 'kept') {
    console.log(`ℹ️  ${pad}${r.pfad} ${r.grund}. Left as it is. To replace it, delete that entry and run again.`);
  } else {
    const was = r.status === 'written' ? 'Written' : r.status === 'updated' ? 'Updated' : 'Already configured';
    console.log(`${r.status === 'unchanged' ? '✓  ' : '✅ '}${pad}${was}: ${r.pfad} (MCP server cachly for Hermes Agent${r.aus ? ', switched off in that file and left off' : ''})`);
    if (r.sicherung) console.log(`   ${pad}Backup of the old file: ${r.sicherung}`);
    if (r.eigenerSchluessel) console.log(`   ${pad}The entry has its own CACHLY_JWT. It wins over ~/.cachly/credentials.json.`);
  }
  if (!process.argv.includes('--no-skill')) {
    const s = await installHermesSkill(ordner).catch(() => null);
    if (!s) console.log(`⚠️ ${pad}The cachly-memory skill for Hermes could not be written.`);
    else if (s.status === 'kept') console.log(`ℹ️  ${pad}${s.pfad} is your own file. Left as it is.`);
    else console.log(`${s.status === 'unchanged' ? '✓  ' : '✅ '}${pad}${s.status === 'unchanged' ? 'Already installed' : s.status === 'updated' ? 'Updated' : 'Written'}: ${s.pfad} (tells Hermes when to use its memory)`);
  }
  let besitzer: number | undefined;
  try { besitzer = statSync(ordner).uid; } catch { /* kein Ordner */ }
  const root = hermesRootHinweis(ordner, process.getuid?.(), besitzer);
  if (root) console.log(`⚠️ ${pad}${root}`);
  return { pfad: r.pfad, ...(r.status === 'skipped' ? { grund: r.grund } : {}) };
}

/**
 * Writes the MCP entry for Codex or Gemini CLI into the project and prints one
 * line (editor-mcp-eintrag.ts). If the file cannot be rewritten safely, it stays
 * as it is and the editor's own `mcp add` line is printed instead. Never throws.
 */
async function installEditorMcp(editor: 'codex' | 'gemini' | 'antigravity' | 'grok' | 'opencode', projectDir: string, env: Record<string, string>, pad: string): Promise<void> {
  if (editor === 'opencode') {
    await installOpencodeMemory(pad);
    // Eigener Schreiber (opencode.ts): anderes Format, und ein Schluessel aus der Datei zieht um.
    const o = await installOpencodeMcp(projectDir, env, (k) => uebernimmProjektSchluessel(k, {})).catch(() => null);
    if (!o || o.status === 'skipped') {
      console.log(`⚠️ ${pad}${o ? `${o.datei} ${o.grund}. Left untouched.` : 'OpenCode MCP entry could not be written.'} Add this yourself:`);
      console.log(`   ${pad}${opencodeSchnipsel(env)}`);
      return;
    }
    if (o.status === 'kept') { console.log(`ℹ️  ${pad}${o.datei} ${o.grund}. Left as it is.`); return; }
    const was = o.status === 'written' ? 'Written' : o.status === 'updated' ? 'Updated' : 'Already configured';
    console.log(`${o.status === 'unchanged' ? '✓  ' : '✅ '}${pad}${was}: ${o.datei} (MCP server cachly for OpenCode${o.aus ? ', switched off in that file and left off' : ''})`);
    return;
  }
  const name = { codex: 'Codex', gemini: 'Gemini CLI', antigravity: 'Antigravity', grok: 'Grok Build' }[editor];
  const installer = { codex: installCodexMcp, gemini: installGeminiMcp, antigravity: installAntigravityMcp, grok: installGrokMcp }[editor];
  const r = await installer(projectDir, env).catch(() => null);
  if (!r || r.status === 'skipped') {
    const ausweg = mcpAddBefehl(editor, env);
    console.log(`⚠️ ${pad}${r ? `${r.datei} ${r.grund ?? 'could not be read'} — left untouched.` : `${name} MCP entry could not be written.`} Register cachly yourself:`);
    if (ausweg) console.log(`   ${pad}${ausweg.befehl}`);
    return;
  }
  const verb = r.status === 'unchanged' ? '✓  ' : '✅ ';
  const was = r.status === 'written' ? 'Written' : r.status === 'updated' ? 'Updated' : 'Already configured';
  console.log(`${verb}${pad}${was}: ${r.datei} (MCP server cachly for ${name}${editor === 'antigravity' || editor === 'grok' ? '' : ' — it asks once to trust this folder; until then the server stays off'})`);
}

/**
 * Writes the cachly entry into Antigravity's GLOBAL file ~/.gemini/config/mcp_config.json
 * and prints one line. A different "cachly" entry that is already there stays unless
 * --replace-antigravity is given. Never throws.
 */
async function installAntigravityGlobal(heimDir: string, env: Record<string, string>, pad: string): Promise<void> {
  const ersetzen = process.argv.includes('--replace-antigravity');
  const r = await installAntigravityGlobalMcp(heimDir, env, process.platform, ersetzen).catch(() => null);
  if (!r) { console.log(`⚠️ ${pad}Antigravity global MCP file could not be written.`); return; }
  if (r.status === 'skipped') {
    console.log(`⚠️ ${pad}${r.datei} ${r.grund ?? 'could not be read'} — left untouched. Add the "cachly" server by hand (command npx, args -y @cachly-dev/mcp-server@latest).`);
    return;
  }
  if (r.status === 'kept') {
    console.log(`ℹ️  ${pad}${r.datei} already has a different "cachly" entry — left as it is. To replace it, delete that entry or run again with --replace-antigravity.`);
    return;
  }
  const verb = r.status === 'unchanged' ? '✓  ' : '✅ ';
  const was = r.status === 'written' ? 'Written' : r.status === 'updated' ? 'Updated' : 'Already configured';
  console.log(`${verb}${pad}${was}: ${r.datei} (MCP server cachly for Antigravity, all sessions)`);
  await installAntigravityPlugin(heimDir, env.CACHLY_BRAIN_INSTANCE_ID ?? '', pad);
}

/**
 * Das globale Antigravity-Plugin (~/.gemini/config/plugins/cachly/, 17.12.2026): Briefing und
 * Lektionen in JEDER Antigravity-Sitzung, auch in ~ oder einem Ordner ohne `cachly init`.
 * Ohne Plugin war der Server global eingetragen, aber nichts sagte dem Modell, ihn zu fragen.
 * Gibt eine Zeile aus. Wirft nie.
 */
async function installAntigravityPlugin(heimDir: string, instanceId: string, pad: string): Promise<void> {
  if (!instanceId) return;
  const p = await installAntigravityGlobalPlugin(heimDir, instanceId, buildClaudeMdBlock(instanceId)).catch(() => null);
  const ort = '~/' + ANTIGRAVITY_PLUGIN_ORDNER + '/';
  if (!p) { console.log(`⚠️ ${pad}${ort} could not be written. Antigravity sessions outside set-up projects get no briefing.`); return; }
  if (p.status === 'skipped') { console.log(`ℹ️  ${pad}${ort} ${p.grund ?? 'could not be read'}. Left as it is.`); return; }
  const was = p.status === 'written' ? 'Written' : p.status === 'updated' ? 'Updated' : 'Already configured';
  console.log(`${p.status === 'unchanged' ? '✓  ' : '✅ '}${pad}${was}: ${ort} (Antigravity plugin: briefing and rules in every session, any folder)`);
}

/** Installs the hooks of one editor with its own hook format and prints one line. Never throws. */
async function installEditorHooks(editor: keyof typeof EDITOR_HOOK_ZEILEN, projectDir: string, instanceId: string, pad: string): Promise<void> {
  const installer = {
    cursor: installCursorHooks,
    copilot: installCopilotHooks,
    codex: installCodexHooks,
    gemini: installGeminiHooks,
    antigravity: installAntigravityHooks,
    grok: installGrokHooks,
  }[editor];
  reportEditorHooks(editor, await installer(projectDir, instanceId).catch(() => null), pad);
}

if (process.argv[2] === 'init') {
  const initStart = Date.now();
  const { readFile } = await import('node:fs/promises');
  const { resolve, dirname, relative } = await import('node:path');

  const argv = process.argv.slice(3);
  // cli-1 (03.11.2026): ein folgendes --flag ist kein Wert (sonst wurde "--api-key" die Instanz).
  const flag = (name: string) => leseFlag(argv, name);
  const ohneWert = flagsOhneWert(argv, ['instance-id', 'api-key', 'pair', 'editor', 'client', 'project-dir', 'api-url']);
  if (ohneWert.length > 0) {
    console.error(`\nMissing value for ${ohneWert.map((n) => `--${n}`).join(', ')}. Nothing was written.\n`);
    process.exit(1);
  }

  let instanceId = flag('instance-id') ?? process.env.CACHLY_BRAIN_INSTANCE_ID;
  let apiKey     = flag('api-key')     ?? process.env.CACHLY_JWT;
  const pairCode = flag('pair');
  // --client ist der zweite Name fuer --editor (Hermes, OpenCode und Co. sind keine Editoren).
  const editor     = (flag('editor') ?? flag('client') ?? 'claude').toLowerCase();
  const projectDir = resolve(flag('project-dir') ?? '.');
  // Self-hosting: --api-url overrides the backend baked into the written config.
  const apiUrlFlag = flag('api-url');
  // Auch in die Umgebung: die Hook-Skripte uebernehmen die Adresse von dort (ambient-hooks.ts).
  if (apiUrlFlag) { API_URL = apiUrlFlag.replace(/\/+$/, ''); process.env.CACHLY_API_URL = API_URL; }

  if (pairCode && !flag('api-key')) {
    const eingeloest = await loesePairingCodeEin(API_URL, pairCode);
    // Zweiter Lauf desselben Befehls: der Code ist verbraucht, aber der erste
    // Lauf hat den Schluessel abgelegt. Dann weiter damit statt abzubrechen.
    const gespeichert = eingeloest.ok || apiUrlFlag ? undefined : readSavedApiKey();
    if (eingeloest.ok) {
      apiKey = eingeloest.apiKey;
      console.log('✓  Paired with your logged-in cachly dashboard (single-use code redeemed)');
    } else if (instanceId && gespeichert
      && await pruefeGespeichertenSchluessel(API_URL, gespeichert, instanceId) === 'gueltig') {
      apiKey = gespeichert;
      console.log('✓  Pairing code already used; continuing with the key saved on this machine');
    } else {
      console.error(`\n❌ ${eingeloest.grund}\n`);
      process.exit(1);
    }
    if (!instanceId) {
      JWT = apiKey;
      const autoId = await autoProvisionInstance();
      if (autoId) instanceId = autoId;
    }
  }

  // Zero-arg path: fall back to credentials saved by a previous `setup`
  // (~/.cachly/credentials.json, from older versions ~/.claude/mcp.json). Makes
  // `init` a fast, idempotent re-configuration command you can run in any
  // project without copy-pasting tokens.
  if (!instanceId || !apiKey) {
    const gespeicherterSchluessel = readSavedApiKey();
    const gespeicherteInstanz = readInstanceId();
    if (gespeicherterSchluessel && gespeicherteInstanz) {
      apiKey ??= gespeicherterSchluessel;
      instanceId ??= gespeicherteInstanz;
      if (apiKey === gespeicherterSchluessel && instanceId === gespeicherteInstanz) {
        console.log('✓  Reusing credentials from ~/.cachly/credentials.json (saved by a prior setup)');
      }
    }
  }
  if (!instanceId || !apiKey) {
    try {
      const { existsSync } = await import('node:fs');
      const home = heimOrdner();
      const savedPath = home ? resolve(home, '.claude', 'mcp.json') : '';
      if (savedPath && existsSync(savedPath)) {
        const saved = JSON.parse(await readFile(savedPath, 'utf-8')) as {
          mcpServers?: Record<string, { env?: Record<string, string> }>;
        };
        const env = saved.mcpServers?.['cachly']?.env ?? {};
        apiKey ??= env['CACHLY_JWT'];
        instanceId ??= env['CACHLY_BRAIN_INSTANCE_ID'];
        if (apiKey && instanceId) {
          console.log('✓  Reusing credentials from ~/.claude/mcp.json (saved by a prior setup)');
        }
      }
    } catch { /* fall through to the usage error below */ }
  }

  if (!instanceId || !apiKey) {
    console.error('\nUsage: npx -y @cachly-dev/mcp-server@latest init --instance-id <uuid> --api-key <cky_live_...> [--editor|--client claude|cursor|windsurf|copilot|continue|cline|zed|codex|gemini|antigravity|grok|opencode|hermes] [--all-editors] [--with-governance-ci] [--project-dir /path] [--api-url https://your-self-hosted-backend]\n');
    console.error('First time? Run the zero-config wizard (signs you in, auto-provisions): npx -y @cachly-dev/mcp-server@latest autopilot\n');
    console.error(`Get your credentials from: ${cachlyUrl('/setup-ai', 'init')}\n`);
    process.exit(1);
  }

  // cli-1 + cli-6 (03.11.2026): erst pruefen, dann schreiben. Vorher ueberschrieb ein
  // Tippfehler den funktionierenden Schluessel in credentials.json und meldete Erfolg.
  const eingabeFehler = pruefeInitEingaben({ instanceId, apiKey, editor }, [...Object.keys(EDITOR_FILES), 'codex', 'gemini', 'antigravity', 'grok', 'opencode', 'hermes']);
  if (eingabeFehler.length > 0) {
    console.error('\nNothing was written:');
    for (const f of eingabeFehler) console.error(`  - ${f}`);
    console.error('');
    process.exit(1);
  }
  try {
    const antwort = await fetch(`${API_URL}/api/v1/instances/${instanceId}/memory`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(8000),
    });
    if (antwort.status === 401 || antwort.status === 403 || antwort.status === 404) {
      console.error(`\nThe server does not accept this key and instance (HTTP ${antwort.status}). Nothing was written.`);
      console.error(`Get your credentials from: ${cachlyUrl('/setup-ai', 'init')}\n`);
      process.exit(1);
    }
    // Jede andere Absage sagt nichts ueber den Schluessel. Bis 24.12.2026 meldete init dann
    // Erfolg, ohne zu sagen, dass niemand den Schluessel geprueft hat.
    if (!antwort.ok || (antwort.headers.get('content-type') ?? '').includes('text/html')) {
      const was = antwort.ok ? 'a web page instead of data, maybe a Wi-Fi login page' : `HTTP ${antwort.status}`;
      console.log(`⚠️  The key could not be checked right now (${was}). Writing the config anyway.`);
      console.log('   → Check it later with: npx -y @cachly-dev/mcp-server@latest doctor');
    }
  } catch {
    console.log('⚠️  Could not reach the server to check the key. Writing the config anyway.');
    console.log('   → Check it later with: npx -y @cachly-dev/mcp-server@latest doctor');
  }
  const sichereSchluessel = () => {
    saveApiKey(apiKey, apiUrlFlag ? { apiUrl: API_URL } : {});
    // Die Instanz neben den Schluessel legen, aber keine vorhandene Instanz ueberschreiben.
    if (!readInstanceId()) saveInstanceId(instanceId, { apiKey });
  };

  const teamPostfachInit = await ermittleTeamPostfachEnv({
    apiUrl: API_URL,
    apiKey,
    instanceId,
    projektOrdner: projectDir,
  });

  // Steht der Hermes-Eintrag nicht, darf am Ende nicht "configured" stehen.
  let hermesFehlt = false;
  if (editor === 'hermes') {
    sichereSchluessel();
    console.log('');
    hermesFehlt = !!(await installHermes(buildServerEnv(apiKey, instanceId), teamPostfachInit, '')).grund;
  } else if (editor === 'codex' || editor === 'gemini' || editor === 'antigravity' || editor === 'grok' || editor === 'opencode') {
    sichereSchluessel();
    console.log('');
    await installEditorMcp(editor, projectDir, buildServerEnv(apiKey, instanceId, { extraEnv: teamPostfachInit }), '');
  } else {
    const ziel = mcpZiel(editor, projectDir);
    const configFile = ziel.anzeige;
    const configPath = ziel.pfad;
    legeOrdnerAn(dirname(configPath));
    const { existsSync: exInit } = await import('node:fs');
    const configExisted = exInit(configPath);
    const prevConfig = configExisted ? await readFile(configPath, 'utf-8').catch(() => '') : '';
    sichereSchluessel();
    const merged = await mergeMcpConfig(configPath, apiKey, instanceId, ziel.format, { readFile, existsSync: exInit }, {}, teamPostfachInit);
    // Idempotent: only write when the content actually changes.
    if (merged !== prevConfig) {
      try {
        schreibeSicher(configPath, merged);
      } catch (e) {
        console.error(`\nCould not write ${configFile}: ${fehlerSatz(e)}\nThe file is unchanged. Fix that, then run init again.\n`);
        process.exit(1);
      }
      console.log(`\n✅ ${configExisted ? 'Updated' : 'Written'}: ${configFile}`);
    } else {
      console.log(`\n✓  Already configured: ${configFile} (no change)`);
    }
  }

  // Ohne --editor/--client: liegt Hermes Agent auf diesem Rechner (HERMES_HOME, ~/.hermes,
  // %LOCALAPPDATA%\hermes), bekommt es denselben Brain. Wer ein Ziel nennt, bekommt nur das.
  if (flag('editor') === undefined && flag('client') === undefined) {
    const { existsSync: hermesExistiert } = await import('node:fs');
    if (hermesDa(hermesOrt(), hermesExistiert)) {
      console.log('\nℹ️  Hermes Agent found on this machine, setting it up too (name one client with --editor to skip it).');
      hermesFehlt = !!(await installHermes(buildServerEnv(apiKey, instanceId), teamPostfachInit, '')).grund;
    }
  }

  // The brain protocol goes into the instruction file of THIS editor, plus
  // every instruction file that already exists (idempotent). Until 13.11.2026
  // the first run wrote six of them for every editor (CLAUDE.md, AGENTS.md,
  // Copilot, Cursor, Windsurf, Cline) — about ten new files with the hooks.
  // `--all-editors` keeps the old behaviour for teams that mix editors.
  const alleEditoren = argv.includes('--all-editors');
  const results = await writeInstructions(projectDir, instanceId, undefined, alleEditoren ? undefined : editor);
  for (const [path, action] of Object.entries(results)) {
    console.log(anweisungsZeile(path.split(/[\\/]/).pop() ?? path, action));
  }

  // ── CLS Phase 4: Auto-install git post-commit hook ─────────────────────────
  try {
    const r = await installClsPostCommitHook(projectDir, instanceId);
    // Der Ordner, den Git wirklich nutzt (core.hooksPath, Husky) — nicht immer .git/hooks (cli-4).
    const hookDatei = relative(projectDir, resolve(gitHookOrdner(projectDir), 'post-commit')).replace(/\\/g, '/');
    if (r === 'written')        console.log(`✅ Written: ${hookDatei} (CLS hook)`);
    else if (r === 'upgraded')  console.log(`✅ Upgraded: ${hookDatei} (CLS hook → ${CLS_HOOK_VERSION})`);
    else if (r === 'appended')  console.log(`✅ Appended: ${hookDatei} (CLS hook)`);
    else if (r === 'unchanged') console.log(`✓  CLS hook already current in ${hookDatei}`);
  } catch { /* non-critical — git hook is a best-effort feature */ }

  // ── Ambient Recall Phase 4: auto-install SessionStart + UserPromptSubmit hooks ─
  // Only for Claude Code (the hooks config lives in .claude/settings.json).
  if (editor === 'claude') {
    try {
      const a = await installAmbientHooks(projectDir, instanceId);
      if (a.settings === 'skipped') {
        console.log(`⚠️ .claude/settings.json ${a.grund ?? 'is not valid JSON'} — left untouched, Ambient Recall hooks not wired`);
      } else {
        const scriptVerb = a.scripts === 'written' ? '✅ Written' : a.scripts === 'upgraded' ? `✅ Upgraded (→ ${AMBIENT_HOOK_VERSION})` : '✓  Unchanged';
        console.log(`${scriptVerb}: .claude/hooks/ (Ambient Recall — session briefing, per-prompt recall, file briefing, auto-learn)`);
        if (a.settings === 'written')      console.log(`✅ Written: .claude/settings.json (Ambient Recall hooks wired)`);
        else if (a.settings === 'merged')  console.log(`✅ Merged: .claude/settings.json (Ambient Recall hooks wired)`);
        else                               console.log(`✓  Ambient Recall hooks already wired in .claude/settings.json`);
      }
    } catch { /* non-critical — ambient hooks are a best-effort feature */ }
  }
  // Cursor, VS Code / Copilot, Codex, Gemini CLI: same injection through each
  // editor's own hook file (cursor-hook.ts, copilot-hook.ts, codex-hook.ts, gemini-hook.ts).
  if (editor === 'cursor' || editor === 'copilot' || editor === 'codex' || editor === 'gemini' || editor === 'antigravity' || editor === 'grok') {
    await installEditorHooks(editor, projectDir, instanceId, '');
  }
  // init schreibt nur die Hooks des gewaehlten Editors. Liegt der Ordner eines anderen schon im
  // Projekt, sagt es, wie man dessen Hooks bekommt (sonst fehlt z. B. .codex/hooks.json ohne Wort).
  for (const f of fehlendeEditorHooks(projectDir, editor)) {
    console.log(`ℹ️  ${f.ordner}/ is in this project, but it has no cachly hooks yet. To add them: npx -y @cachly-dev/mcp-server@latest init --editor ${f.editor}`);
  }

  // Zubuchbare Module (alle opt-in, ohne Flag aendert sich nichts):
  //   --universal [--dry-run]   alle erkannten Clients (universal-setup.ts)
  //   --seed-git                die ersten Lektionen sofort aus `git log`
  //   --self-scoring / --no-self-scoring   Selbstbewertung ein/aus (selbstbewertung.ts)
  //   --with-governance-ci      Ratsche gegen neue Regel-Verstoesse in GitHub Actions (governance-ci.ts)
  if (argv.includes('--universal') || argv.includes('--seed-git')) {
    const fsSync = await import('node:fs');
    const heimInfo = diesesHeim();
    const lauf = await universalSetup({
      projektDir: projectDir,
      heim: heimInfo.heim,
      instanceId,
      dryRun: argv.includes('--dry-run'),
      nurGit: !argv.includes('--universal'),
      erkennung: {
        cwd: projectDir,
        heim: heimInfo,
        umgebung: { localAppData: process.env.LOCALAPPDATA, path: process.env.PATH, grokHome: process.env.GROK_HOME, termProgram: process.env.TERM_PROGRAM },
        existiert: fsSync.existsSync,
        liste: (p) => { try { return fsSync.readdirSync(p); } catch { return []; } },
      },
      seedGit: argv.includes('--seed-git')
        ? async () => {
          // Wie der Auto-Start: aus dem Heimordner und darueber nie von selbst lernen.
          if (await gitSperre(projectDir)) return null;
          JWT = apiKey ?? JWT;
          await handleFedbrainTool('brain_from_git', { instance_id: instanceId, repo_path: projectDir, limit: 100 }, getConnection, apiFetch);
          return _lastBrainFromGitCounts?.total ?? 0;
        }
        : undefined,
    });
    for (const z of formatiereUniversal(lauf)) console.log(z);
  }
  if (argv.includes('--self-scoring') || argv.includes('--no-self-scoring')) {
    const an = argv.includes('--self-scoring') && !argv.includes('--no-self-scoring');
    const r = installiereSelbstbewertung(projectDir, an);
    console.log(r.settings === 'skipped'
      ? `⚠️ Self-scoring: .claude/settings.json ${r.grund ?? 'could not be updated'} — left untouched`
      : `${an ? '✅' : '✓ '} Self-scoring ${an ? 'ON' : 'OFF'} (${r.settings}) — a green build after smart_recall adds a derived signal; 0 AI tokens`);
  }

  // Zuletzt, damit die Baseline auch die Dateien sieht, die init eben geschrieben hat.
  let governanceFehlt = false;
  if (argv.includes('--with-governance-ci')) {
    const g = richteGovernanceCiEin(projectDir, { dryRun: argv.includes('--dry-run') });
    for (const z of formatiereGovernance(g)) console.log(z);
    governanceFehlt = governanceFehlgeschlagen(g);
  }

  const initSecs = ((Date.now() - initStart) / 1000).toFixed(1);
  if (hermesFehlt && editor === 'hermes') {
    console.log('\n⚠️  Hermes Agent is NOT configured: its config.yaml was not changed (see above). The key and the project rules are saved.\n');
    process.exit(1);
  }
  if (hermesFehlt) console.log('\n⚠️  Hermes Agent is NOT configured (see above). The rest of the setup is done.');
  console.log(`\n🧠 Cachly AI Brain configured for ${editor === 'claude' ? 'Claude Code' : editor}! (${initSecs}s)`);
  console.log(editor === 'hermes'
    ? `   Start a new Hermes session (or type /reload mcp in a running one). Check with \`hermes mcp test cachly\`.`
    : editor === 'opencode'
    ? `   Start \`opencode\` in this folder (check with \`opencode mcp list\`). The API key comes from CACHLY_JWT or ~/.cachly/credentials.json.`
    : editor === 'grok'
    ? `   Start \`grok\` in this folder — the \`cachly\` MCP tools will appear (check with \`grok mcp list\`). The API key comes from CACHLY_JWT or ~/.cachly/credentials.json.
` +
      `   ${GROK_FREIGABE_HINWEIS}`
    : editor === 'antigravity'
    ? `   Start \`agy\` (or Antigravity) in this folder — the \`cachly\` MCP tools will appear. The API key comes from CACHLY_JWT or ~/.cachly/credentials.json.`
    : editor === 'codex'
    ? `   Start \`codex\` in this folder and trust it when asked. ${CODEX_FREIGABE_HINWEIS}\n` +
      `   \`codex exec\` never asks — do this once in an interactive session first. Check with \`npx -y @cachly-dev/mcp-server@latest doctor\`.`
    : editor === 'gemini'
    ? `   Start ${editor} in this folder and trust it when asked — the \`cachly\` MCP tools will appear.`
    : `   Restart your editor — the \`cachly\` MCP tools will appear.`);
  console.log(`   Re-run \`init\` anytime — it's idempotent (only writes what changed).`);
  console.log(`\n   📛 Add a live badge to your README:`);
  console.log(`      npx -y @cachly-dev/mcp-server@latest badge\n`);
  if (governanceFehlt) console.log('⚠️  The rules ratchet for GitHub Actions is NOT set up (see above). The rest of the setup is done.\n');
  process.exit(governanceFehlt ? 1 : 0);
}

// ── CLI: cachly-mcp health ────────────────────────────────────────────────────────
// Usage: npx -y @cachly-dev/mcp-server@latest health
// Checks: JWT valid, Brain API reachable, editor configs found, git hook present.

// ── CLI: cachly-mcp status ────────────────────────────────────────────────────────
// Usage: npx -y @cachly-dev/mcp-server@latest status
// Shows Brain health, team size, and quick stats at a glance.

if (process.argv[2] === 'status') {
  const apiKey = cliSchluessel();
  const instanceId = cliInstanz();

  if (!apiKey || !instanceId) {
    console.log('\n⚠️  No cachly key or Brain instance found (environment or ~/.cachly/credentials.json).');
    console.log('   Run: npx -y @cachly-dev/mcp-server@latest autopilot\n');
    process.exit(1);
  }

  try {
    const [statsRes, referralRes] = await Promise.all([
      fetch(`${API_URL}/api/v1/instances/${instanceId}/memory`, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(8000),
      }),
      fetch(`${API_URL}/api/v1/referral/me`, {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(8000),
      }),
    ]);

    if (!statsRes.ok) {
      console.log(`\n❌ ${absageZuStatus(statsRes.status, 'status')}\n`);
      process.exit(1);
    }
    const stats = await leseDaten(statsRes, API_URL) as {
      lesson_count?: number; total_recall_count?: number;
      iq_boost_pct?: number; team_authors?: string[];
    };
    const referral = referralRes.ok
      ? await referralRes.json() as { url?: string; referral_count?: number }
      : null;

    const lessons = stats.lesson_count ?? 0;
    const recalls = stats.total_recall_count ?? 0;
    const score   = Math.round(stats.iq_boost_pct ?? 0);
    const team    = stats.team_authors ?? [];
    const refCount = referral?.referral_count ?? 0;
    const refUrl   = referral?.url ?? '';

    const level = lessons === 0 ? 'Intern 🌱' :
      lessons < 10  ? 'Junior Dev 🔧' :
      lessons < 30  ? 'Mid Dev ⚡' :
      lessons < 60  ? 'Senior Dev 🧠' :
      lessons < 100 ? 'Staff Eng 🚀' : 'Principal Eng 🏆';

    const statusIcon = lessons > 0 ? '\x1b[32m●\x1b[0m' : '\x1b[33m●\x1b[0m';

    console.log('');
    console.log('┌─────────────────────────────────────────────────────────────┐');
    console.log(`│  ${statusIcon} \x1b[1mBrain status\x1b[0m · instance ${instanceId.slice(0, 8)}...              │`);
    console.log('├─────────────────────────────────────────────────────────────┤');
    console.log(`│  Lessons       : \x1b[33m${String(lessons).padEnd(8)}\x1b[0m  Level        : \x1b[32m${level.padEnd(18)}\x1b[0m│`);
    console.log(`│  Recalls       : \x1b[36m${String(recalls).padEnd(8)}\x1b[0m  Quality score: \x1b[32m${String(score).padEnd(3)}%\x1b[0m              │`);

    if (team.length > 0) {
      console.log('├─────────────────────────────────────────────────────────────┤');
      const teamStr = team.slice(0, 4).join(', ');
      console.log(`│  \x1b[36m👥 Team Brain\x1b[0m · ${String(team.length).padEnd(2)} developer${team.length === 1 ? ' ' : 's'} sharing lessons${' '.repeat(Math.max(0, 19 - teamStr.length))} │`);
      console.log(`│     ${teamStr.slice(0, 56).padEnd(56)} │`);
    }

    if (refUrl) {
      console.log('├─────────────────────────────────────────────────────────────┤');
      const refLine = `${refUrl.slice(0, 44)}${refUrl.length > 44 ? '…' : ''}`;
      console.log(`│  \x1b[35m🔗 Referral link\x1b[0m · ${refCount > 0 ? `\x1b[32m${refCount} joined\x1b[0m` : 'share to invite new users'}${' '.repeat(Math.max(0, 35 - String(refCount).length))} │`);
      console.log(`│     \x1b[2m${refLine.padEnd(56)}\x1b[0m │`);
    }

    console.log('└─────────────────────────────────────────────────────────────┘');
    console.log('');
    if (lessons === 0) {
      console.log('  \x1b[33m💡 No lessons yet.\x1b[0m Run a session with cachly connected to start learning.');
      console.log('');
    }
  } catch (e) {
    console.log(`\n❌ ${absageZuFehler(e, API_URL)}\n`);
    process.exit(1);
  }
  process.exit(0);
}

if (process.argv[2] === 'health') {
  const { existsSync } = await import('node:fs');
  const { readFile } = await import('node:fs/promises');
  const { resolve, join } = await import('node:path');

  const cwd = process.cwd();
  let passed = 0;
  let failed = 0;

  const ok  = (msg: string) => { console.log(`  ✅ ${msg}`); passed++; };
  const warn = (msg: string) => { console.log(`  ⚠️  ${msg}`); };
  const fail = (msg: string) => { console.log(`  ❌ ${msg}`); failed++; };

  console.log('\n🧠 cachly health check\n');

  // ── 1. JWT token ────────────────────────────────────────────────────────────
  console.log('🔑 Auth token');
  const jwt = cliSchluessel();
  if (!jwt) {
    fail('No cachly key found (environment or ~/.cachly/credentials.json) — run: npx -y @cachly-dev/mcp-server@latest autopilot');
  } else if (jwt.startsWith('cky_')) {
    // Long-lived API key (the credential `setup` provisions). It is not a JWT and
    // never expires client-side — treat a well-formed key as healthy.
    ok('Long-lived API key set (cky_…) — no client-side expiry');
  } else {
    try {
      const parts = jwt.split('.');
      if (parts.length !== 3) throw new Error('not a JWT');
      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf-8')) as {
        sub?: string; exp?: number;
      };
      const expMs = payload.exp ? payload.exp * 1000 : null;
      const minsLeft = expMs ? Math.floor((expMs - Date.now()) / 60_000) : null;
      if (expMs && expMs < Date.now()) {
        fail(`JWT expired ${Math.abs(minsLeft!)} minute(s) ago — get a new one: ${cachlyUrl('/setup-ai', 'health')}`);
      } else if (minsLeft !== null && minsLeft < 30) {
        warn(`JWT expires in ${minsLeft} minute(s) — refresh soon at ${cachlyUrl('/setup-ai', 'health')}`);
      } else {
        ok(`JWT valid${minsLeft !== null ? ` (expires in ${Math.floor(minsLeft / 60)}h ${minsLeft % 60}m)` : ''}`);
      }
    } catch {
      fail('CACHLY_JWT format invalid (expected a cky_ API key or a 3-part JWT)');
    }
  }

  // ── 2. Brain API reachability ───────────────────────────────────────────────
  console.log('\n🌐 Brain API');
  const apiUrl = process.env.CACHLY_API_URL ?? 'https://api.cachly.dev';
  try {
    const res = await fetch(`${apiUrl}/health`, { signal: AbortSignal.timeout(5000) });
    if (res.ok) {
      const body = await res.json() as { status?: string };
      ok(`${apiUrl} reachable (status: ${body.status ?? 'ok'})`);
    } else if (res.status === 401 || res.status === 403) {
      ok(`${apiUrl} reachable (auth required — expected)`);
    } else {
      fail(`${apiUrl}/health returned HTTP ${res.status}`);
    }
  } catch (e) {
    fail(`${apiUrl} unreachable: ${fehlerSatz(e)}`);
  }

  // ── 3. Brain instance ───────────────────────────────────────────────────────
  console.log('\n🧠 Brain instance');
  const instanceId = cliInstanz();
  if (!instanceId) {
    warn('No Brain instance found (environment or ~/.cachly/credentials.json) — will auto-resolve on first tool call');
  } else if (jwt) {
    try {
      const instRes = await fetch(`${apiUrl}/api/v1/instances/${instanceId}`, {
        headers: { Authorization: `Bearer ${jwt}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(5000),
      });
      if (instRes.ok) {
        const inst = await instRes.json() as { name?: string; status?: string; host?: string; port?: number; tls_enabled?: boolean };
        if (inst.status === 'running') {
          ok(`Instance "${inst.name}" (${instanceId.slice(0, 8)}…) is running`);
          // Attempt actual Redis PING to verify connectivity end-to-end
          console.log('\n🔌 Redis connectivity');
          if (inst.host && inst.port) {
            try {
              let pingPassword: string | undefined;
              let pingAuskunft: VerbindungsAuskunft | undefined;
              try {
                const connRes = await fetch(`${apiUrl}/api/v1/instances/${instanceId}/connection`, {
                  headers: { Authorization: `Bearer ${jwt}`, Accept: 'application/json' },
                  signal: AbortSignal.timeout(5000),
                });
                if (connRes.ok) {
                  const conn = await connRes.json() as VerbindungsAuskunft;
                  pingPassword = conn.password;
                  pingAuskunft = conn;
                }
              } catch { /* proceed without password */ }
              const pingWeg = verbindungsWeg({ host: inst.host, port: inst.port, tls_enabled: inst.tls_enabled }, pingAuskunft);
              const pingClient = new Redis({
                host: pingWeg.host, port: pingWeg.port,
                // Stufe 2: ein Mitglied meldet sich mit eigenem Benutzer an.
                ...(pingAuskunft?.username ? { username: pingAuskunft.username } : {}),
                password: pingPassword,
                ...(pingWeg.tls ? { tls: pingWeg.tls } : {}),
                lazyConnect: true, connectTimeout: 5000, retryStrategy: () => null,
              });
              await pingClient.connect();
              const pong = await pingClient.ping();
              pingClient.disconnect();
              if (pong === 'PONG') {
                ok(`Redis PING → PONG (${pingWeg.host}:${pingWeg.port}, ${pingWeg.art === 'klartext' ? 'unencrypted' : 'TLS'})`);
              } else {
                warn(`Redis responded but not PONG: ${pong}`);
              }
            } catch (pingErr) {
              fail(`Redis unreachable: ${fehlerSatz(pingErr)}`);
            }
          } else {
            warn('Instance has no host/port yet');
          }
        } else {
          warn(`Instance "${inst.name}" status: ${inst.status}`);
        }
      } else {
        fail(`Instance ${instanceId.slice(0, 8)}… not found (HTTP ${instRes.status})`);
      }
    } catch (e) {
      fail(`Could not check instance: ${fehlerSatz(e)}`);
    }
  }

  // ── 4. Editor configs ───────────────────────────────────────────────────────
  console.log('\n🛠  Editor configs (project dir)');
  const editorConfigs: Array<{ editor: string; path: string }> = [
    { editor: 'Claude Code',     path: '.mcp.json' },
    { editor: 'Cursor',          path: '.cursor/mcp.json' },
    { editor: 'Windsurf',        path: globaleMcpDatei('windsurf', diesesHeim())! },
    { editor: 'Cline',           path: globaleMcpDatei('cline', diesesHeim())! },
    { editor: 'Copilot',         path: '.vscode/mcp.json' },
    { editor: 'Zed',             path: '.zed/settings.json' },
    { editor: 'Continue.dev',    path: '.continue/config.json' },
    // cli-2 (03.11.2026): init --editor codex|gemini schreibt hierhin; health kannte die Dateien nicht.
    { editor: 'Codex',           path: '.codex/config.toml' },
    { editor: 'Gemini CLI',      path: '.gemini/settings.json' },
    { editor: 'Antigravity',     path: '.agents/mcp_config.json' },
    { editor: 'Antigravity (global)', path: resolve(diesesHeim().heim, ANTIGRAVITY_GLOBAL_DATEI) },
    { editor: 'Grok Build',      path: '.grok/config.toml' },
    { editor: 'Hermes Agent',    path: join((await hermesZiel()).ordner, 'config.yaml') },
    ...OPENCODE_DATEIEN.map((path) => ({ editor: 'OpenCode', path })),
  ];
  let configsFound = 0;
  for (const { editor, path } of editorConfigs) {
    const fullPath = resolve(cwd, path);
    if (existsSync(fullPath)) {
      try {
        const content = await readFile(fullPath, 'utf-8');
        const hasCachly = content.includes('@cachly-dev/mcp-server') || content.includes('cachly');
        if (hasCachly) {
          ok(`${editor}: ${path}`);
          configsFound++;
        } else {
          warn(`${editor}: ${path} exists but cachly not found inside`);
        }
      } catch {
        warn(`${editor}: ${path} exists but could not read`);
      }
    }
  }
  if (configsFound === 0) {
    fail('No editor MCP configs found in this folder — run: npx -y @cachly-dev/mcp-server@latest init (add --editor cursor|copilot|codex|gemini if needed)');
  }

  // ── 5. Git hook ─────────────────────────────────────────────────────────────
  console.log('\n🪝 Git hook (ambient learning)');
  const hookPath = resolve(cwd, '.git', 'hooks', 'post-commit');
  if (!existsSync(resolve(cwd, '.git'))) {
    warn('Not in a git repository — skip');
  } else if (existsSync(hookPath)) {
    try {
      const hook = await readFile(hookPath, 'utf-8');
      if (hook.includes('cachly')) {
        ok('.git/hooks/post-commit (cachly CLS hook present)');
      } else {
        warn('.git/hooks/post-commit exists but cachly hook not found — run setup to add it');
      }
    } catch {
      warn('.git/hooks/post-commit exists but could not read');
    }
  } else {
    warn('.git/hooks/post-commit not found — run: npx -y @cachly-dev/mcp-server@latest autopilot');
  }

  // ── 6. Embedding provider (BYOK) ─────────────────────────────────────────────
  console.log('\n🧬 Embedding provider (semantic search)');
  {
    const providerKeys: Array<[string, string]> = [
      ['OPENAI_API_KEY', 'openai'], ['GEMINI_API_KEY', 'gemini'],
      ['MISTRAL_API_KEY', 'mistral'], ['COHERE_API_KEY', 'cohere'],
      ['OLLAMA_BASE_URL', 'ollama'],
    ];
    const explicit = (process.env.CACHLY_EMBED_PROVIDER ?? '').toLowerCase();
    if (explicit && explicit !== 'cachly') {
      const envVar = providerKeys.find(([, p]) => p === explicit)?.[0];
      if (envVar && process.env[envVar]) ok(`BYOK: ${explicit} (key present in ${envVar})`);
      else warn(`CACHLY_EMBED_PROVIDER=${explicit} but its key env var is not set — semantic search will fail`);
    } else {
      // Report what embeddings.ts really does. A third-party key in the
      // environment never picks a provider (detectEmbedProvider), so doctor
      // must not say "auto-detected": until 2026-10-12 it did, and it made a
      // key set for another tool look like a data path to OpenAI.
      if (EMBED_PROVIDER === 'ollama') ok('Local Ollama (OLLAMA_BASE_URL) — text stays on your machine');
      else if (EMBED_PROVIDER === 'cachly') ok('Server-side embeddings (cachly, EU) — no key needed, uses your JWT');
      else warn('No embedding provider active — sign in (CACHLY_JWT) for EU-hosted embeddings; search runs on words until then');
      for (const [envVar, p] of providerKeys) {
        if (p !== 'ollama' && process.env[envVar]) {
          ok(`${envVar} is set but not used — ${p} runs only if you name it with CACHLY_EMBED_PROVIDER=${p}`);
        }
      }
    }
  }

  // ── Summary ─────────────────────────────────────────────────────────────────
  console.log(`\n${'─'.repeat(40)}`);
  if (failed === 0) {
    console.log(`✅ All checks passed (${passed} ok)\n`);
  } else {
    console.log(`❌ ${failed} check(s) failed, ${passed} passed\n`);
    console.log(`💡 Fix issues with: npx -y @cachly-dev/mcp-server@latest autopilot\n`);
    process.exit(1);
  }
  process.exit(0);
}

// ── CLI: cachly-mcp setup (interactive — no flags required) ───────────────────────
// Usage: npx -y @cachly-dev/mcp-server setup

// `autopilot` is the one-command entrypoint: it runs the exact same wizard as
// `setup` but fully automatic (no prompts) — auth → instance → all editor
// configs → CLAUDE.md → git/starter bootstrap → health, in a single shot.
// ── claim: ein Test-Brain ins eigene Konto uebernehmen ───────────────────────
// Usage: npx -y @cachly-dev/mcp-server@latest claim [--key cky_trial_…] [--api-url URL] [--auth-url URL]
//
// Anmeldung im Terminal (Keycloak-Geraete-Anmeldung), dann POST
// /auth/trial/claim mit Anmeldung UND Test-Schluessel im selben Aufruf
// (uebernahme.ts). Der Server widerruft jeden Test-Schluessel; der neue landet
// ueberall, wo der alte lag: ~/.cachly/credentials.json (dort lesen ihn die
// Hooks), ~/.claude/mcp.json, Cursor, Windsurf und die Editor-Configs in
// diesem Ordner.
if (process.argv[2] === 'claim') {
  const { readFile } = await import('node:fs/promises');
  const { existsSync } = await import('node:fs');
  const { resolve } = await import('node:path');
  const { homedir } = await import('node:os');
  const flagge = (name: string): string | undefined => leseFlag(process.argv, name);
  // Adressen NUR aus Schaltern, nie aus der Umgebung: CACHLY_API_URL und
  // CACHLY_AUTH_URL kann ein fremdes Repository setzen (.envrc). Dann ginge
  // das Anmelde-Token an einen fremden Server, oder eine falsche Anmeldestelle
  // gaebe ein Token fuer das Konto des Fremden aus.
  API_URL = (flagge('api-url') ?? 'https://api.cachly.dev').replace(/\/+$/, '');
  const authBasis = (flagge('auth-url') ?? KEYCLOAK_BASIS).replace(/\/+$/, '');

  console.log('\n🧠  cachly — keep your test Brain in your own account\n');
  if (API_URL !== 'https://api.cachly.dev' || authBasis !== KEYCLOAK_BASIS) {
    console.log(`⚠️  Not the cachly servers: API ${API_URL}, sign-in ${authBasis}\n`);
  }
  // Nur credentials.json oder --key — nie die Projekt-.mcp.json oder die
  // Umgebung, die ein fremdes Repository setzen kann (uebernahme.ts).
  const wahl = waehleTestSchluessel({ argument: flagge('key'), credentials: readSavedApiKey() });
  if (!wahl) {
    console.log('No test key (cky_trial_…) was found in ~/.cachly/credentials.json.');
    console.log('If you already use your own cachly account, there is nothing to claim.');
    console.log('Otherwise pass the key: npx -y @cachly-dev/mcp-server@latest claim --key cky_trial_…\n');
    process.exit(1);
  }
  const testSchluessel = wahl.schluessel;
  const quelle = { argument: '--key', credentials: '~/.cachly/credentials.json' }[wahl.quelle];
  console.log(`Test key: ${testSchluessel.slice(0, 14)}… (from ${quelle})\n`);

  // 1. Anmeldung — direkt bei Keycloak. Die cachly-Geraete-Anmeldung gaebe
  //    einen API-Schluessel aus, und der zaehlt hier nicht als Anmeldung.
  let anmeldeToken = '';
  try {
    console.log('Step 1: Sign in to your cachly account\n');
    const code = await starteKeycloakAnmeldung(fetch, authBasis);
    const ohneBrowser = hierOhneBrowser();
    console.log(`   Code: \x1b[1;33m${code.userCode}\x1b[0m`);
    console.log(ohneBrowser
      ? `   No browser can open here (${OHNE_BROWSER_NAME[ohneBrowser]}). Open this URL on your own computer and confirm the code:`
      : '   Open this URL and confirm the code:');
    console.log(`${code.adresse}\n`);
    openInBrowser(code.adresse, (ok, err) => {
      if (!ok && !istOhneBrowserGrund(err)) console.log(`\n   ℹ️  No browser could be opened here (${err ?? 'unknown'}) — please open the URL yourself.`);
    });
    process.stdout.write('   Waiting for sign-in');
    anmeldeToken = await warteAufKeycloakAnmeldung(fetch, code, { basis: authBasis, puls: () => process.stdout.write('.') });
    console.log(' \x1b[32m✓\x1b[0m\n');
  } catch (e) {
    console.error(`\n\n${fehlerSatz(e)}. Nothing was changed.\n`);
    process.exit(1);
  }

  // 2. Uebernahme: Anmeldung und Test-Schluessel im selben Aufruf.
  process.stdout.write('Step 2: Moving the test Brain into your account (it restarts once, up to a minute)…');
  let erg: UebernahmeAntwort;
  try {
    erg = await uebernimm(fetch, API_URL, anmeldeToken, testSchluessel, 'mcp', `cachly-mcp/${CURRENT_VERSION}`);
    console.log(' \x1b[32m✓\x1b[0m\n');
  } catch (e) {
    console.error(`\n\n${fehlerText(e)}\n`);
    process.exit(1);
  }

  // 3. Der neue Schluessel ueberall dort, wo der Test-Schluessel lag.
  JWT = erg.apiKey;
  saveApiKey(erg.apiKey, { apiUrl: API_URL });
  saveInstanceId(erg.instanceId, { apiKey: erg.apiKey });
  await persistApiKeyToConfig(erg.apiKey);
  await persistInstanceIdToConfig(erg.instanceId);
  const home = homedir();
  const kandidaten = new Set([
    ...[...Object.values(EDITOR_FILES), ...OPENCODE_DATEIEN].map((f) => resolve(process.cwd(), f)),
    resolve(home, '.claude.json'),
    resolve(home, '.claude', 'mcp.json'),
    resolve(home, '.cursor', 'mcp.json'),
    resolve(home, '.codeium', 'windsurf', 'mcp_config.json'),
  ]);
  let ersetzt = 0;
  for (const pfad of kandidaten) {
    if (!existsSync(pfad)) continue;
    try {
      const r = ersetzeSchluessel(await readFile(pfad, 'utf-8'), testSchluessel, erg.apiKey);
      if (r.ersetzt) {
        schreibeSicher(pfad, r.text);
        ersetzt++;
      }
    } catch { /* unlesbar oder schreibgeschuetzt — die anderen Ablagen reichen */ }
  }

  // 4. Erst nachsehen, dann "Lessons kept" sagen.
  const bestaetigt = await brainImKonto(fetch, API_URL, erg.apiKey, erg.instanceId);
  console.log(erfolgsText(erg, bestaetigt));
  console.log(`\nNew key stored in ~/.cachly/credentials.json${ersetzt ? ` and in ${ersetzt} editor config file(s) that held the test key` : ''}.`);
  console.log('Restart your editor (or reload its MCP servers) so it uses the new key.\n');
  process.exit(0);
}

// `login` ist derselbe Weg wie autopilot (Anmeldung, Brain, Editor-Configs): der kuerzeste Befehl
// fuer abgewiesene Schluessel (unknown_key, 19.12.2026: 69 Abweisungen in 7 Tagen).
const _isAutopilotCli = process.argv[2] === 'autopilot' || process.argv[2] === 'login';
// 'autosetup' is the canonical alias; 'setup' kept for backwards compat.
if (process.argv[2] === 'autosetup' || process.argv[2] === 'setup' || _isAutopilotCli) {
  const { readFile } = await import('node:fs/promises');
  const { existsSync, readdirSync } = await import('node:fs');
  const { resolve, dirname } = await import('node:path');
  const { createInterface } = await import('node:readline');

  const setupStartMs = Date.now();
  const cliSource = _isAutopilotCli ? 'autopilot' : 'setup';
  aussetzerLeise(); // hier liest ein Mensch stderr mit (aussetzer.ts)
  // Welches Brain? --instance-id vor CACHLY_BRAIN_INSTANCE_ID vor dem neuesten (waehleInstanz).
  // Ohne Wert wird vor der Anmeldung abgebrochen, damit nichts halb geschrieben wird.
  const _setupArgv = process.argv.slice(3);
  const _ohneWert = flagsOhneWert(_setupArgv, ['instance-id', 'api-url', 'pair']);
  if (_ohneWert.length > 0) {
    console.error(`\nMissing value for ${_ohneWert.map((n) => `--${n}`).join(', ')}. Nothing was written.\n`);
    process.exit(1);
  }
  const _wunschInstanz = leseFlag(_setupArgv, 'instance-id');
  const _pairCode = leseFlag(_setupArgv, 'pair');
  // Self-hosting: `setup --api-url https://cachly.mycorp.internal` points the whole
  // wizard (auth, provisioning, config writes) at a private backend.
  const _apiUrlFlag = leseFlag(_setupArgv, 'api-url');
  if (_apiUrlFlag) {
    API_URL = _apiUrlFlag.replace(/\/+$/, '');
    process.env.CACHLY_API_URL = API_URL; // fuer die Hook-Skripte (ambient-hooks.ts)
    console.log(`ℹ️  Using self-hosted backend: ${API_URL}\n`);
  }
  sendFunnelEvent('setup_started');
  /** Derselbe Befehl noch einmal, fuer jede Meldung, die einen zweiten Lauf empfiehlt. */
  const setupBefehl = `npx -y @cachly-dev/mcp-server@latest ${process.argv[2]}${_wunschInstanz ? ` --instance-id ${_wunschInstanz}` : ''}${_apiUrlFlag ? ` --api-url ${API_URL}` : ''}`;

  // --yes / -y → non-interactive mode (skips all prompts, picks defaults).
  // Also auto-detect a non-interactive stdin (VSCode tasks, CI, piped input):
  // a readline question against a non-TTY stdin never resolves and hangs the
  // wizard forever. Treat that exactly like --yes so we never block.
  const stdinIsInteractive = process.stdin.isTTY === true;
  // `autopilot` is always fully automatic — it IS the one-step onboarding.
  const nonInteractive = _isAutopilotCli || process.argv.includes('--yes') || process.argv.includes('-y') || !stdinIsInteractive;
  if (_isAutopilotCli) {
    console.log('🤖 One command sets up everything: Brain, editor configs, lessons from your git history.\n');
  } else if (!stdinIsInteractive && !process.argv.includes('--yes') && !process.argv.includes('-y')) {
    console.log('ℹ️  Non-interactive terminal detected — running in automatic mode (no prompts).\n');
  }

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  // Strg+C beendet die Einrichtung (02.01.2027). Ohne diesen Hoerer schloss das
  // erste nur readline: bei der Konto-Frage lief setup weiter und legte 10 s
  // spaeter ein Test-Konto an, beim Warten auf die Anmeldung brauchte es zwei.
  const abbrechen = () => {
    console.log('\n\n   Stopped. Run the same command again to continue.\n');
    void beendeLauf(130);
  };
  rl.on('SIGINT', abbrechen);
  const ask = (q: string, defaultVal = ''): Promise<string> => {
    if (nonInteractive) { console.log(`${q}${defaultVal}`); return Promise.resolve(defaultVal); }
    return new Promise(res => rl.question(q, ans => res(ans.trim() || defaultVal)));
  };

  console.log('\n🧠  cachly AI Brain — Setup');
  console.log('────────────────────────────────────────\n');

  // ── Step 1: Authenticate via one-time Web Pairing Code OR OAuth Device Flow ─
  let token = '';
  let ausAnmeldung = false;
  let pairGescheitert = false;
  if (_pairCode) {
    const eingeloest = await loesePairingCodeEin(API_URL, _pairCode);
    if (eingeloest.ok) {
      token = eingeloest.apiKey;
      ausAnmeldung = true;
      JWT = token; // vor der Meldung, sonst zaehlt sie keinem Konto
      console.log('✓  Paired with your logged-in cachly dashboard (single-use code redeemed — no second sign-in needed)\n');
      sendFunnelEvent('device_flow_completed', { source: 'web-pair' });
    } else {
      // Kein Abbruch mehr: ein verbrauchter oder abgelaufener Code ist kein
      // Grund, die Einrichtung zu beenden. Weiter mit dem gespeicherten
      // Schluessel oder der normalen Anmeldung.
      pairGescheitert = true;
      console.log(`ℹ️  ${eingeloest.grund}`);
      console.log('   Continuing without the pairing code.\n');
    }
  } else if (process.env.CACHLY_JWT) {
    token = process.env.CACHLY_JWT;
    console.log('✓  Using token from CACHLY_JWT env var\n');
  }
  // Schon angemeldet? Der Schluessel vom letzten Lauf erspart die zweite
  // Anmeldung. Nicht bei `login` (ausdruecklich neu anmelden), nicht mit
  // --api-url (der Schluessel gehoert zur Standard-API und geht an keinen
  // anderen Server). Nach einem gescheiterten --pair nur, wenn der Befehl das
  // Brain nennt: sonst liefe die Einrichtung womoeglich still in einem anderen
  // Konto. Seit 27.12.2026 zaehlt auch ein Test-Schluessel: vorher verlangte der
  // zweite Lauf eines Test-Nutzers eine Anmeldung.
  if (!token && process.argv[2] !== 'login' && !_apiUrlFlag && (!pairGescheitert || _wunschInstanz)) {
    const gespeichert = readSavedApiKey();
    if (gespeichert && await pruefeGespeichertenSchluessel(API_URL, gespeichert, _wunschInstanz) === 'gueltig') {
      token = gespeichert;
      if (istTestSchluessel(gespeichert)) {
        console.log(testBrainStart(false));
      } else {
        console.log('✓  Already signed in on this machine (key from ~/.cachly/credentials.json)');
        console.log('   Different account? Run: npx -y @cachly-dev/mcp-server@latest login\n');
      }
    }
  }
  // Kein Schluessel, kein Hinweis auf ein Konto: zuerst das Test-Brain, dieselbe
  // Reihenfolge wie beim ersten Werkzeugaufruf im Editor (setup-ausdauer.ts).
  if (!token && ohneAnmeldungMoeglich({
    befehl: process.argv[2],
    // JWT: auch CACHLY_API_KEY oder der alte Eintrag in .mcp.json.
    hatSchluessel: !!JWT || !!readSavedApiKey(),
    // Eine angefangene Anmeldung geht vor: ihr Code ist womoeglich schon bestaetigt.
    zeigtAufKonto: !!_pairCode || !!_wunschInstanz || istInstanzKennung(process.env.CACHLY_BRAIN_INSTANCE_ID)
      || ladeLaufendeAnmeldung(API_URL) !== null,
    eigenerServer: !!_apiUrlFlag,
    env: process.env,
  })) {
    // Nur wer davor sitzt, weiss, ob er schon ein Konto hat.
    const fragen = stdinIsInteractive && process.stdout.isTTY === true && !process.argv.includes('--yes') && !process.argv.includes('-y');
    const antwort = fragen ? await frageMitFrist(rl, KONTO_FRAGE, KONTO_FRAGE_S * 1000) : null;
    if (fragen) console.log(antwort === null ? '\n' : '');
    if (!hatKonto(antwort)) {
      process.stdout.write('⏳ Creating a free test Brain...');
      const konto = await testBrainMitAusdauer({ apiUrl: API_URL, version: CURRENT_VERSION, fristMs: SERVER_KONTO_FRIST_MS });
      if (konto.art === 'gescheitert') {
        console.log(' not available right now.');
        console.log('   Signing in works, and it is free as well.\n');
      } else {
        console.log(' ✓\n');
        // "vorhanden": der Editor war schneller und hat ihn eben abgelegt.
        token = konto.art === 'angelegt' ? konto.test.apiKey : konto.apiKey;
        JWT = token; // vor der Meldung, sonst zaehlt sie keinem Konto
        const instanzId = konto.art === 'angelegt' ? konto.test.instanzId : konto.instanzId;
        if (konto.art === 'angelegt') sendFunnelEvent('instant_trial_started', { tool: 'setup', ...(instanzId ? { instance_id: instanzId } : {}) });
        if (istTestSchluessel(token)) console.log(testBrainStart(konto.art === 'angelegt'));
      }
    }
  }
  if (!token) {
    // Wert vor der Anmeldung (wert-vor-anmeldung.ts): erst zeigen, was im
    // eigenen Repository steckt, dann um die Anmeldung bitten. Nur lokal, nichts
    // wird gesendet. Ohne Git-Geschichte steht hier nichts.
    const vorschau = vorschauZeilen(leseRepoVorschau(process.cwd(), gitLesen));
    if (vorschau.length > 0) {
      for (const zeile of vorschau) console.log(zeile);
      console.log('');
    }
    console.log('Step 1: Sign in to cachly (free, no credit card)\n');
    sendFunnelEvent('setup_auth_started');

    // Start device flow — cachly API first, direct Keycloak as fallback.
    //
    // Bis zum 11.10.2026 ging der erste Versuch an `/api/v1/auth/device/code`.
    // Diese Adresse gibt es im Server nicht: routes.go kennt nur `/auth/device`
    // und `/auth/device/token`, beide OHNE /api/v1. Jeder Lauf bekam ein 404 und
    // landete still bei Keycloak. Jetzt geht der erste Versuch an die echte
    // Adresse, wie im Werkzeugpfad (startDeviceFlow).
    //
    // Wer den Code ausgibt, beantwortet auch die Abfrage. Ein cachly-Code geht
    // nie an Keycloak: Keycloak kennt ihn nicht, antwortet mit einem Fehler, und
    // die Schleife unten bricht bei jedem Fehler ausser "pending" ab.
    //
    // Seit 22.12.2026 steht beides in startDeviceFlow, und ein Code aus einem
    // abgebrochenen Lauf wird weitergefuehrt (beginneCliAnmeldung).
    const anmeldeBefehl = setupBefehl;
    const vorher = readSavedApiKey();
    const anmeldung = await beginneCliAnmeldung('setup', cliSource);

    if (anmeldung) {
      const { flow } = anmeldung;
      const { userCode, verifyUrl: verifyUri, deadline } = flow;
      let pollInterval = flow.pollInterval;
      /*
       * ── Derselbe Fehler wie im Werkzeugpfad, hier noch mit Haken davor ─────
       *
       * Hier stand bis zum 23.08.2026:
       *
       *     openInBrowser(verifyUri);
       *     console.log('   ✓  Browser opened — confirm the code above ...');
       *
       * Zwei Zeilen, zwei Fehler. openInBrowser bekam keinen Rueckruf, also
       * blieb ein ENOENT (kein xdg-open in Containern, SSH-Sitzungen, WSL ohne
       * Oberflaeche) unbemerkt. Und die Zeile danach behauptete unbedingt, der
       * Browser sei aufgegangen — mit einem Haken davor, also mit dem
       * staerksten Zeichen fuer "erledigt", das die Ausgabe kennt.
       *
       * Der Mensch sass dann vor einem Terminal, das ihm sagte, sein Browser
       * sei offen, und wartete auf ein Fenster, das nie kam. Die Zahlen dazu:
       * setup_auth_started 13, setup_auth_completed 3.
       *
       * Jetzt steht die Handlung ZUERST und unbedingt da ("open the URL"), und
       * der Browser ist die Bequemlichkeit obendrauf. Gemeldet wird nur, was
       * wirklich passiert ist.
       */
      /*
       * ── Die Adresse steht ALLEIN auf ihrer Zeile ────────────────────────
       *
       * Vorher: `   URL:  https://…` — Beschriftung und Adresse zusammen.
       *
       * Viele Terminals nehmen beim Dreifachklick die GANZE Zeile. Der Mensch
       * kopiert dann `URL:  https://…` samt Vorspann und Leerzeichen, faengt
       * sich einen Fehler im Browser ein und weiss nicht, warum.
       *
       * Das trifft genau die Leute, bei denen kein Fenster aufging — also die,
       * fuer die dieser Link die EINZIGE Tuer ist. Fuer alle anderen ist die
       * Zeile Beiwerk.
       *
       * Deshalb: eine Zeile Beschriftung, eine Zeile Adresse, nichts davor und
       * nichts dahinter. Dieselbe Form benutzt Claude Code, und aus demselben
       * Grund.
       */
      // Ueber SSH, im Container und unter Linux ohne Anzeige wird kein
      // Browser versucht (ohne-browser.ts); dann sagt die Anweisung gleich,
      // dass der Link an den eigenen Rechner gehoert.
      const ohneBrowser = hierOhneBrowser();
      const zeigen = !anmeldung.sofort; // schon freigegeben: kein zweiter Gang in den Browser
      if (zeigen && anmeldung.uebernommen) console.log('   Continuing the sign-in from your last run.');
      if (zeigen) console.log(`   Code: \x1b[1;33m${userCode}\x1b[0m`);
      const schritt = browserSchritt(flow.codeVon);
      if (zeigen) console.log(ohneBrowser
        ? `   No browser can open here (${OHNE_BROWSER_NAME[ohneBrowser]}). Open this URL on your own computer, ${schritt}:`
        : `   Open this URL, ${schritt}:`);
      // Enter oeffnet den Browser erneut (geraete-warten.ts). Nur in einem
      // echten Terminal und nur dort, wo ueberhaupt ein Browser aufgehen kann.
      const enterMoeglich = zeigen && stdinIsInteractive && !ohneBrowser;
      const hinweis = enterHinweis(enterMoeglich);
      if (zeigen) {
        console.log(`${verifyUri}\n`);
        console.log(`   ${WEITER_HINWEIS}`);
      }
      if (hinweis) console.log(hinweis);
      console.log('');
      if (zeigen) openInBrowser(verifyUri, (ok, err) => {
        if (ok) {
          sendFunnelEvent('device_browser_opened', { stelle: 'setup' });
          return;
        }
        sendFunnelEvent('device_browser_failed', { reason: err ?? 'unknown', stelle: 'setup' });
        if (istOhneBrowserGrund(err)) return; // die Anweisung steht schon oben
        console.log(`   ℹ️  No browser could be opened here (${err ?? 'unknown'}) — please open the URL yourself.\n`);
      });

      // Poll for token with the server-returned expiry (30 min since 19.11.2026)
      // so users verifying email don't time out in CLI while /device still succeeds.
      const nochmalOeffnen = () => {
        console.log('\n   Opening the browser again…');
        openInBrowser(verifyUri, (ok, err) => {
          if (!ok) console.log(`\n   ℹ️  No browser could be opened here (${err ?? 'unknown'}). Please open the URL yourself.`);
        });
        process.stdout.write('   Waiting for authorization');
      };
      if (enterMoeglich) rl.on('line', nochmalOeffnen);
      process.stdout.write('   Waiting for authorization');
      let letzteErinnerung = Date.now();
      let vonAnderem = false;
      while (Date.now() < deadline) {
        if (!anmeldung.sofort) await new Promise(r => setTimeout(r, pollInterval));
        process.stdout.write('.');
        // Alle 60 Sekunden Code und Restzeit erneut: der erste Ausdruck ist
        // nach ein paar Minuten aus dem Bild gerutscht.
        if (erinnerungFaellig(letzteErinnerung, Date.now())) {
          letzteErinnerung = Date.now();
          console.log(`\n${codeErinnerung(userCode, deadline - Date.now(), enterMoeglich)}`);
          console.log(`   In the browser: ${schritt}.`);
          console.log(verifyUri);
          process.stdout.write('   Waiting for authorization');
        }
        try {
          // Poll the side that issued the code — never both.
          // Der Server meldet "wartet noch" mit 200 UND einem Feld error, Ablauf
          // und Absage mit 400/403 und error. Es zaehlt der Koerper, nicht der Status.
          const tokenData = anmeldung.sofort ?? await frageTokenAb(flow);
          if (tokenData?.access_token) {
            token = tokenData.access_token;
            ausAnmeldung = true;
            // Set JWT immediately so setup_auth_completed, device_flow_completed
            // and setup_instance_ready carry the authenticated tenant_id.
            JWT = token;
            console.log(' \x1b[32m✓ Authorized!\x1b[0m\n');
            sendFunnelEvent('setup_auth_completed');
            sendFunnelEvent('device_flow_completed');
            break;
          }
          if (tokenData?.error === 'slow_down') pollInterval = Math.min(pollInterval + 2000, 15000);
          else if (tokenData?.error && tokenData.error !== 'authorization_pending') {
            vergissAnmeldung(flow.deviceCode);
            const anderer = tokenData.error === 'expired_token' && !_apiUrlFlag
              ? await schluesselVonAnderemProzess(vorher) : undefined;
            if (anderer) {
              token = anderer;
              JWT = token;
              vonAnderem = true;
              console.log(' \x1b[32m✓ Signed in through your editor\x1b[0m\n');
              break;
            }
            sendFunnelEvent('device_flow_failed', { reason: tokenData.error });
            console.error(`\n\n❌ ${anmeldungEndeText(tokenData.error, anmeldeBefehl)}`);
            rl.close(); await beendeLauf(1);
          }
        } catch { /* network hiccup — keep polling */ }
      }
      rl.off('line', nochmalOeffnen);
      if (vonAnderem) sendFunnelEvent('setup_auth_completed');
      vergissAnmeldung(flow.deviceCode);
      if (!token) {
        sendFunnelEvent('device_flow_failed', { reason: 'timeout' });
        console.error(`\n\n❌ ${anmeldungEndeText('timeout', anmeldeBefehl)}`);
        rl.close(); await beendeLauf(1);
      }
      console.log('');
    } else {
      // Device flow unavailable — web fallback with automatic browser open
      sendFunnelEvent('device_flow_failed', { reason: 'device_flow_unavailable' });
      const signupUrl = cachlyUrl('/setup-ai', cliSource);
      console.log('   ⚠️  Could not start automatic sign-in. Opening browser for web sign-in...');
      for (const z of anmeldeNetzZeilen()) console.log(`   ${z}`);
      console.log('');
      console.log(`   URL: \x1b[36m${signupUrl}\x1b[0m`);
      console.log('   1. Sign up / log in at the URL above');
      console.log('   2. Go to Settings → API Keys → Create new key');
      console.log('   3. Copy the key (starts with cky_live_...)\n');
      openInBrowser(signupUrl);
      // In a non-interactive terminal (VSCode task, CI) we cannot read a pasted
      // key — exit with clear, actionable instructions instead of hanging.
      if (nonInteractive) {
        sendFunnelEvent('device_flow_failed', { reason: 'non_interactive_no_key' });
        console.error('\n   ⚠️  This terminal is non-interactive, so the key cannot be pasted here.');
        console.error('   Get your key at the URL above, then set it and re-run setup:\n');
        console.error('     \x1b[1mCACHLY_JWT=cky_live_xxx npx -y @cachly-dev/mcp-server@latest autopilot\x1b[0m\n');
        console.error('   Or add it to your editor\'s MCP config under env.CACHLY_JWT.\n');
        rl.close(); await beendeLauf(1);
      } else {
        token = await ask('   Paste API key (cky_live_...): ');
        if (!token) { console.error('\nAPI key is required. Aborting.\n'); rl.close(); process.exit(1); }
        JWT = token;
        sendFunnelEvent('setup_auth_completed');
        console.log('');
      }
    }
  }

  // ── Step 1b: Exchange Keycloak JWT → long-lived cky_live_ API key ──────────
  // Only do this when the token looks like a Keycloak JWT (starts with "eyJ"),
  // not when the user already pasted a cky_live_ key directly.
  if (token.startsWith('eyJ')) {
    process.stdout.write('⏳ Generating your API key...');
    try {
      const keyRes = await fetch(`${API_URL}/api/v1/api-keys`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ name: 'cachly-mcp-setup', scope: 'read_write' }),
        signal: AbortSignal.timeout(8000),
      });
      if (!keyRes.ok) throw new Error(`HTTP ${keyRes.status}`);
      const keyBody = await keyRes.json() as { key: string };
      if (!keyBody.key) throw new Error('no key in response');
      token = keyBody.key; // swap JWT → cky_live_...
      JWT = token;
      console.log(' ✓\n');
    } catch {
      console.log(' (skipped)\n');
      // Non-fatal: fall back to using the Keycloak JWT directly.
      // It will expire but setup still works for now.
    }
  }

  // Sofort ablegen, nicht erst nach dem Anlegen des Brains: startet das Brain
  // zu langsam, bricht der Lauf ab. Der naechste kommt dann ohne Browser aus.
  // Einen Test-Schluessel ueberschreibt erst das fertige Setup (Step 4): er
  // liegt nur hier, und ohne ihn ist das Test-Brain verloren.
  if (ausAnmeldung && token.startsWith('cky_') && !_apiUrlFlag && !istTestSchluessel(readSavedApiKey())) saveApiKey(token);

  /** Laeuft mit einem Test-Brain ohne Konto. */
  const testBrain = istTestSchluessel(token);
  /** Was bei einem Abbruch schon sicher ist: der naechste Lauf braucht keine Anmeldung. */
  const dabei = testBrain ? 'Your test Brain is saved' : 'You are signed in';

  // ── Step 2: Fetch & pick instance ─────────────────────────────────────────
  process.stdout.write('⏳ Fetching your instances...');
  type SetupBrain = { id: string; name: string; status: string; tier: string; region: string };
  let instances: SetupBrain[] = [];
  let startende: SetupBrain[] = []; // da, aber (noch) nicht `running`
  try {
    const res = await mitAusdauer(() => fetch(`${API_URL}/api/v1/instances`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15_000),
    }));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json() as { data: SetupBrain[] };
    instances = (body.data ?? []).filter(i => i.status === 'running');
    startende = (body.data ?? []).filter(i => i.status !== 'running');
  } catch (e) {
    const msg = (e as Error).message;
    sendFunnelEvent('auto_provision_failed', { reason: 'instance_list' });
    console.error(`\n\nFailed to fetch instances: ${msg}`);
    if (msg.includes('401')) {
      console.error(`Token rejected. Get a valid token at ${cachlyUrl('/setup-ai', cliSource)}\n`);
      openInBrowser(cachlyUrl('/setup-ai', cliSource));
    } else {
      console.error(`${dabei}. Run this again in a minute:\n\n   ${setupBefehl}\n`);
    }
    rl.close(); await beendeLauf(1);
  }
  console.log(` found ${instances.length}\n`);

  // Wartet, bis ein startendes oder schlafendes Brain laeuft. Hilft Warten nicht
  // (gesperrt, unbezahlt), endet der Lauf sofort mit dem Grund statt nach 135 s.
  const warteAufBrain = async (brain: SetupBrain): Promise<void> => {
    let stand = brain;
    if (brainKommtNoch(stand.status)) {
      // Die Verbindungsauskunft weckt ein schlafendes Brain; ihr Inhalt ist hier egal.
      if (stand.status === 'sleeping') {
        void fetch(`${API_URL}/api/v1/instances/${stand.id}/connection`, {
          headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(60_000),
        }).then((r) => r.body?.cancel()).catch(() => { /* die Schleife unten sieht den Stand */ });
      }
      // 45 attempts × 3s = 135s — generous for free-tier in slow regions.
      process.stdout.write('⏳ Waiting for your Brain to start');
      for (let attempt = 0; attempt < 45 && brainKommtNoch(stand.status); attempt++) {
        await new Promise(r => setTimeout(r, 3000));
        process.stdout.write('.');
        try {
          const checkRes = await fetch(`${API_URL}/api/v1/instances/${stand.id}`, {
            headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000),
          });
          if (checkRes.ok) stand = await checkRes.json() as SetupBrain;
        } catch { /* keep polling */ }
      }
      console.log('');
    }
    if (stand.status === 'running') { instances = [stand, ...instances]; return; }
    sendFunnelEvent('auto_provision_failed', { reason: `status_${stand.status}` });
    console.error(`\n❌ ${brainNichtBereitText(stand.name ?? 'cachly', stand.status, setupBefehl, testBrain ? 'your test Brain is saved' : undefined)}`);
    rl.close(); await beendeLauf(1);
  };

  if (_wunschInstanz && !findeInstanz(instances, _wunschInstanz)) {
    const gewuenscht = findeInstanz(startende, _wunschInstanz);
    if (gewuenscht) await warteAufBrain(gewuenscht);
  } else if (instances.length === 0) {
    const kommt = startende.find((i) => brainKommtNoch(i.status));
    if (kommt) await warteAufBrain(kommt);
  }

  if (instances.length === 0 && _wunschInstanz) {
    // Ein ausdruecklich gewuenschtes Brain fehlt: kein neues anlegen, sondern abbrechen.
    console.error(`\n❌ ${(waehleInstanz(instances, _wunschInstanz, undefined) as { fehler: string }).fehler}\n`);
    rl.close(); await beendeLauf(1);
  }
  if (instances.length === 0) {
    // Auto-provision a free Brain instance so users don't have to visit the website.
    process.stdout.write('⏳ Creating your free Brain instance...');
    try {
      // Idempotent: ein zweiter Versuch findet das Brain des ersten.
      const autoRes = await mitAusdauer(() => fetch(`${API_URL}/api/v1/instances/auto`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(30_000),
      }));
      if (!autoRes.ok) throw new Error(`HTTP ${autoRes.status}`);
      const autoBody = await autoRes.json() as { instance?: SetupBrain; instance_id?: string; status?: string; created?: boolean };
      if (autoBody.instance && autoBody.instance.status === 'running') {
        // Returned an existing running instance.
        instances = [autoBody.instance];
      } else if (autoBody.instance?.id || autoBody.instance_id) {
        // Newly created OR existing instance still provisioning — poll until running.
        const newId = autoBody.instance?.id ?? autoBody.instance_id!;
        if (autoBody.instance_id) console.log(` ✓ created (${newId.slice(0, 8)}…)\n`);
        else console.log(` ✓ found (${newId.slice(0, 8)}…, ${autoBody.instance?.status ?? 'provisioning'})\n`);
        await warteAufBrain(autoBody.instance ?? { id: newId, name: 'cachly', status: 'provisioning', tier: '', region: '' });
      }
    } catch (e) {
      sendFunnelEvent('auto_provision_failed', { reason: 'setup' });
      console.log(` failed: ${fehlerSatz(e)}\n`);
    }

    if (instances.length === 0) {
      console.error(`\nCould not create an instance automatically. Opening ${cachlyUrl('/instances', cliSource)} …`);
      console.error(`${dabei}. When the Brain exists, run this again:\n\n   ${setupBefehl}\n`);
      openInBrowser(cachlyUrl('/instances', cliSource));
      rl.close(); await beendeLauf(1);
    }
  }

  // --instance-id, dann CACHLY_BRAIN_INSTANCE_ID, sonst das neueste laufende Brain (kein Prompt).
  const _wahl = waehleInstanz(instances, _wunschInstanz, process.env.CACHLY_BRAIN_INSTANCE_ID);
  if (!_wahl.ok) {
    console.error(`\n❌ ${_wahl.fehler}\n`);
    rl.close(); process.exit(1);
  }
  const instance = _wahl.instanz;
  if (_wahl.hinweis) console.log(`ℹ️  ${_wahl.hinweis.split('\n').join('\n   ')}\n`);
  console.log(`✓  Instance: ${instance.name} (${instance.id.slice(0, 8)}…)\n`);
  sendFunnelEvent('setup_instance_ready', { instance_id: instance.id });

  // ── Step 3: Detect editors ────────────────────────────────────────────────
  const cwd = process.cwd();
  const detected: string[] = [];
  const { homedir } = await import('node:os');
  const home = homedir();
  // Hook-Editoren: dieselbe Erkennung wie in `join` (editor-erkennung.ts).
  const hookEditoren = erkenneHookEditoren({
    cwd,
    heim: diesesHeim(),
    umgebung: { localAppData: process.env.LOCALAPPDATA, path: process.env.PATH, grokHome: process.env.GROK_HOME, termProgram: process.env.TERM_PROGRAM },
    existiert: existsSync,
    liste: (p) => { try { return readdirSync(p); } catch { return []; } },
  });
  // Claude Code: always include (CLAUDE.md is universal)
  detected.push('claude');
  if (hookEditoren.includes('cursor')) detected.push('cursor');
  // Windsurf: Projektordner .windsurf ODER das Programm auf diesem Rechner
  // (~/.codeium/windsurf). Geschrieben wird in beiden Faellen die globale
  // Datei, die Windsurf liest (mcpZiel).
  const heimInfo = diesesHeim();
  if (existsSync(resolve(cwd, '.windsurf')) || globalerEditorDa('windsurf', heimInfo, existsSync)) detected.push('windsurf');
  // GitHub Copilot (VS Code & Copilot CLI): Projektordner .vscode ODER im VS-Code-Terminal
  // ODER VS Code (~/.vscode) / Copilot CLI (~/.copilot) auf diesem Rechner. Sonst ueberspringt
  // autopilot frische Repos ohne .vscode/ komplett.
  if (hookEditoren.includes('copilot')) detected.push('copilot');
  if (existsSync(resolve(cwd, '.continue'))) detected.push('continue');
  // Cline: sein eigener Speicherordner in VS Code. Bis 0.10.257 reichte unter
  // Windows und Linux ~/.vscode/extensions — den hat jeder VS-Code-Nutzer.
  if (globalerEditorDa('cline', heimInfo, existsSync)) detected.push('cline');
  // Zed editor — detect via app data dir
  const zedDir = process.platform === 'darwin'
    ? resolve(home, 'Library/Application Support/Zed')
    : resolve(home, '.config/zed');
  if (existsSync(zedDir)) detected.push('zed');
  // Google Antigravity: Projektordner .agents ODER das Programm auf diesem Rechner (agy.exe, PATH, ~/.gemini/antigravity*).
  const antigravityAufRechner = antigravityDa(heimInfo, { localAppData: process.env.LOCALAPPDATA, path: process.env.PATH }, existsSync, (p) => { try { return readdirSync(p); } catch { return []; } });
  if (hookEditoren.includes('antigravity')) detected.push('antigravity');
  // Grok Build (xAI): ~/.grok bzw. $GROK_HOME auf diesem Rechner ODER .grok im Projekt.
  if (hookEditoren.includes('grok')) detected.push('grok');
  // OpenCode: ~/.config/opencode, das Programm im PATH oder opencode.json / .opencode im Projekt.
  if (opencodeDa(heimInfo, { path: process.env.PATH, xdg: process.env.XDG_CONFIG_HOME }, cwd, existsSync)) detected.push('opencode');
  // Hermes Agent: $HERMES_HOME, ~/.hermes oder unter Windows %LOCALAPPDATA%\hermes.
  if (hermesDa(hermesOrt(), existsSync)) detected.push('hermes');
  // --editor <name> (Befehlsbox der Website) bzw. --client <name>: auch einrichten, wenn nicht gefunden.
  const wunschEditor = (leseFlag(_setupArgv, 'editor') ?? leseFlag(_setupArgv, 'client'))?.toLowerCase();
  if ((wunschEditor === 'opencode' || wunschEditor === 'hermes') && !detected.includes(wunschEditor)) detected.push(wunschEditor);

  const editorLabel = (e: string) =>
    ({ claude: 'Claude Code', cursor: 'Cursor', windsurf: 'Windsurf', copilot: 'GitHub Copilot', continue: 'Continue.dev', cline: 'Cline (VSCode)', zed: 'Zed', antigravity: 'Antigravity', grok: 'Grok Build', opencode: 'OpenCode', hermes: 'Hermes Agent' })[e] ?? e;

  // Auto-configure all detected editors — no prompt needed.
  // `--client hermes` heisst nur Hermes: sonst landen ein Dutzend Dateien fuer andere Editoren im Projekt.
  const nurHermes = wunschEditor === 'hermes';
  const editorsToSetup = nurHermes ? ['hermes'] : detected;
  console.log(`🔧 Configuring for: ${editorsToSetup.map(editorLabel).join(', ')}\n`);

  // ── Step 4: Write editor configs (project-level) ─────────────────────────
  // Uses mergeMcpConfig to preserve all existing MCP servers — only adds/updates
  // the cachly entry without touching filesystem, github, or other servers.
  const { existsSync: exSetup } = await import('node:fs');
  // Track config-write failures so the final summary tells the truth instead of
  // always claiming "Brain is ready" even when a config never got written.
  const configWriteFailures: Array<{ file: string; reason: string }> = [];
  let configWriteSuccesses = 0;
  saveApiKey(token);
  // Das Brain daneben: `init` ohne Argumente und die Hooks lesen beides hier.
  // Bis 0.10.225 fand `init` die Instanz nur in ~/.claude/mcp.json (Step 4b).
  saveInstanceId(instance.id, { apiKey: token });
  // Self-Hosting: der Schluessel gehoert zu dieser API (schluessel-bindung.ts).
  if (_apiUrlFlag) bindeSchluessel(token, API_URL);
  const teamPostfachSetup = await ermittleTeamPostfachEnv({
    apiUrl: API_URL,
    apiKey: token,
    instanceId: instance.id,
    projektOrdner: cwd,
    heimOrdner: home,
    tier: instance.tier,
  });
  // Antigravity hat eine eigene Datei und einen eigenen Schreiber (unten, installEditorMcp).
  for (const editor of editorsToSetup.filter((e) => e !== 'antigravity' && e !== 'grok' && e !== 'opencode' && e !== 'hermes')) {
    const ziel = mcpZiel(editor, cwd);
    const configFile = ziel.anzeige;
    const configPath = ziel.pfad;
    try {
      legeOrdnerAn(dirname(configPath));
      const wasExisting = exSetup(configPath);
      const merged = await mergeMcpConfig(configPath, token, instance.id, ziel.format, { readFile, existsSync: exSetup }, {}, teamPostfachSetup);
      schreibeSicher(configPath, merged);
      console.log(`✅ ${wasExisting ? 'Updated' : 'Written'}: ${configFile}`);
      configWriteSuccesses++;
    } catch (writeErr) {
      const reason = (writeErr as Error).message;
      console.log(`⚠️  Could not write ${configFile}: ${reason}`);
      console.log(`   Fix permissions or run with sudo, then re-run setup.`);
      configWriteFailures.push({ file: configFile, reason });
    }
  }

  // ── Step 4b entfaellt seit 0.10.226 ──────────────────────────────────────
  // Hier schrieb setup ~/.claude/mcp.json mit dem Schluessel im Klartext und
  // meldete "global — works in every project". Claude Code liest diese Datei
  // nicht: Seine Doku nennt fuer MCP-Server nur `.mcp.json` im Projekt,
  // `~/.claude.json` (Nutzer- und lokaler Bereich) und `managed-mcp.json`
  // (code.claude.com/docs/en/mcp, nachgelesen 03.11.2026). Der Schluessel
  // liegt seit GROW-015 in ~/.cachly/credentials.json (saveApiKey oben), und
  // dort findet ihn der Server. Fuer alle Projekte auf einmal gibt es das
  // Claude-Code-Plugin.


  // ── Step 5: Instructions für alle Vendors (immer, idempotent) ─────────────
  const instrResults = await writeInstructions(cwd, instance.id, undefined, nurHermes ? 'hermes' : undefined);
  for (const [file, res] of Object.entries(instrResults)) {
    // Relativ zum Projekt, wie die .mcp.json-Zeile davor — der volle Pfad
    // brach im Terminal ueber zwei Zeilen.
    const { relative } = await import('node:path');
    console.log(anweisungsZeile(relative(cwd, file) || file, res));
  }

  // ── Step 5b: Bootstrap Brain from git history ─────────────────────────────
  // Pre-populates the Brain with real lessons so the first session_start shows
  // actual project knowledge instead of an empty brain.
  JWT = token; // set global JWT so handleTool can authenticate
  let gitLessonCount = 0;
  // Hat brain_from_git schon einen echten Abruf gezeigt, entfaellt Schritt 5d.
  let gitBeweisGezeigt = false;
  // Was dieser Lauf neu gespeichert hat: am Ende eine Zeile, nur Gezaehltes (gespeichertZeile).
  const gerettet = { zahl: 0, thema: '', ausProjekt: false };
  const portGesperrt = () => sollHttpsDirekt(instance.id, transportLage());
  const uebersprungen = (text: string) => console.log(portGesperrt() ? ' the Brain port is blocked on this network.' : ` (skipped: ${text.split('\n')[0]!.replace(/\.$/, '')})`);
  if (existsSync(resolve(cwd, '.git')) && !portGesperrt()) {
    process.stdout.write('⏳ Bootstrapping Brain from git history (~10s)...');
    try {
      const gitResult = await handleTool('brain_from_git', {
        instance_id: instance.id,
        repo_path: cwd,
        limit: 100,
      });
      // Ein Fehler ist kein "✓ 0 lessons" (bis 0.10.225 sah ein abgebrochener
      // Import genau so aus wie ein Repo ohne Lernstoff).
      if (gitResult.startsWith('❌')) {
        uebersprungen(fuersTerminal(gitResult.replace(/^❌\s*/, '')));
      } else {
        const ingestedMatch = gitResult.match(/Ingested: \*\*(\d+)\*\*/);
        gitLessonCount = ingestedMatch ? parseInt(ingestedMatch[1], 10) : 0;
        if (gitLessonCount > 0 && letzteGitAblage) Object.assign(gerettet, { zahl: letzteGitAblage.neu, thema: letzteGitAblage.thema, ausProjekt: true });
        console.log(` ✓  ${gitLessonCount} lesson${gitLessonCount === 1 ? '' : 's'} extracted from git history`);
        const gitProofBlock = extractFirstRecallProof(gitResult);
        if (gitProofBlock) {
          console.log('');
          console.log(fuersTerminal(gitProofBlock));
          gitBeweisGezeigt = gitLessonCount > 0;
        }
      }
    } catch (e) {
      uebersprungen(fehlerSatz(e));
    }
  }

  // ── Step 5c: Seed the starter corpus when git yielded nothing ─────────────
  // Closes the empty-brain gap: a fresh repo (no .git, shallow clone, or no
  // fix-shaped commits) would otherwise leave the Brain empty and the very first
  // smart_recall returning nothing. Seeding 16 curated universal lessons makes
  // the single setup command produce an immediately-useful Brain — true 1-step
  // onboarding. Idempotent; never overwrites real lessons.
  if (gitLessonCount === 0 && !portGesperrt()) {
    process.stdout.write('🌱 Seeding 16 universal engineering lessons (first recall works instantly)...');
    try {
      const saat = await handleTool('brain_seed_starter', { instance_id: instance.id, stack: 'universal' });
      gerettet.zahl = Number(/\*\*(\d+)\*\* \S+ engineering lessons? added/.exec(saat)?.[1] ?? 0);
      console.log(' ✓');
      // Bonus, never a blocker: run one real recall against the corpus we just
      // seeded and show the top hit, so the seed path gets a proof too — not
      // just the weaker '✓' it used to leave the user with.
      try {
        const seedRecallText = await handleTool('smart_recall', {
          instance_id: instance.id,
          query: 'docker build slow',
        });
        const seedHit = extractTopHit(seedRecallText);
        if (seedHit) {
          console.log('');
          console.log(renderFirstRecallProof(seedHit.topic, seedHit.what));
        }
      } catch { /* proof is a bonus, never blocks setup */ }
    } catch (e) {
      uebersprungen(fehlerSatz(e));
    }
  }

  // ── Step 5c2: Der Port des Brains ist zu (Firmennetz, Hotel) ─────────────
  // brain_from_git und brain_seed_starter brauchen die direkte Verbindung. Bis 0.14.85 hiess das: 0 Lektionen,
  // zwei abgeschnittene Fehlermeldungen, und darunter "Brain is ready". HTTPS geht hier, sonst waeren wir nicht so weit.
  if (portGesperrt()) {
    process.stdout.write('⏳ Saving your first lessons over HTTPS instead...');
    const e: HttpsImport = await importiereUeberHttps({ cfg: { apiUrl: API_URL, jwt: token, instanceId: instance.id }, projekt: cwd, env: process.env })
      .catch((err: unknown) => ({ art: 'git' as const, gesendet: 0, thema: '', grund: fehlerSatz(err) }));
    if (e.gesendet > 0) {
      Object.assign(gerettet, { zahl: e.gesendet, thema: e.thema, ausProjekt: e.art === 'git' });
      console.log(e.art === 'git'
        ? ` ✓  ${e.gesendet} lesson${e.gesendet === 1 ? '' : 's'} extracted from git history`
        : ` ✓  ${e.gesendet} universal engineering lessons`);
    } else if (e.grund) {
      console.log(` not saved: ${fuersTerminal(e.grund).split('\n')[0]!.replace(/\.$/, '')}.`);
      console.log(e.adresse ? `   Next step: ${e.adresse}` : `   To try again: ${setupBefehl}`);
    } else {
      console.log(' nothing new to save.');
    }
    // Schritt 5d speichert und ruft ueber die direkte Verbindung ab.
    gitBeweisGezeigt = true;
  }

  // ── Step 5d: Minute 0, der erste echte Abruf (erster-abruf.ts) ───────────
  // Eine echte Lektion aus einem Fix- oder Entscheidungs-Commit speichern und
  // sofort ueber denselben Werkzeugweg wieder abrufen, den der Assistent
  // spaeter nimmt. Ohne Repo, in CI oder bei Fehlern still uebersprungen.
  // Nicht nach einem Beweis aus 5b: derselbe Fix-Commit stand sonst ein zweites
  // Mal im frischen Brain (fix:commit-<sha7> neben dem Thema aus brain_from_git),
  // und die Einrichtung zeigte zwei "erster Abruf"-Bloecke (Bug-Hunt Welle 5).
  if (!gitBeweisGezeigt) try {
    const ergebnis = await ersterAbruf({
      ordner: cwd,
      instanceId: instance.id,
      istGitRepo: (o) => {
        try { return gitLesen(o, ['rev-parse', '--is-inside-work-tree'], { timeoutMs: 3000 }).trim() === 'true'; }
        catch { return false; }
      },
      leseLog: (o) => gitLesen(o, ['log', 'HEAD', `--pretty=format:${ABRUF_LOG_FORMAT}`, '--no-merges', '-n', String(ABRUF_LOG_ANZAHL)], { timeoutMs: 5000 }),
      werkzeug: (name, args) => handleTool(name, args),
    });
    for (const zeile of abrufZeilen(ergebnis)) console.log(zeile);
    if (ergebnis.status === 'ok' && !ergebnis.schonDa) {
      gerettet.ausProjekt = gerettet.zahl === 0; // neben dem Startvorrat stimmte "project x" nicht fuer alle
      gerettet.thema ||= ergebnis.gespeichert;
      gerettet.zahl++;
    }
  } catch { /* der erste Abruf ist ein Geschenk, nie eine Huerde */ }

  // ── Step 6: Wie viel das Brain jetzt weiss ────────────────────────────────
  // Bis 0.10.225 stand hier ein Kasten mit "Level: Mid Dev ⚡" (aus der
  // Lektionszahl erfunden), einem "Quality score" und darunter ein zweiter
  // Kasten mit der Antwort von brain_predict: Markdown roh, nach 51 Zeichen
  // mitten im Wort abgeschnitten, und "✅ 100% tls:cert-expiry" fuer ein
  // frisches Projekt ohne TLS (gesehen 03.11.2026). Jetzt: die gezaehlte Zahl.
  try {
    const brainRes = await fetch(`${API_URL}/api/v1/instances/${instance.id}/memory`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(6000),
    });
    if (brainRes.ok) {
      const brainData = await brainRes.json() as { lesson_count?: number };
      const lessons = brainData.lesson_count ?? 0;
      console.log(lessons === 0
        ? '\n🧠 Your Brain is empty. It learns from your fixes and commits from now on.'
        : `\n🧠 Your Brain now holds ${lessons} lesson${lessons === 1 ? '' : 's'}.`);
    }
  } catch { /* eine Zahl weniger, die Einrichtung bleibt gueltig */ }

  // ── CLS Phase 4: Auto-install git post-commit hook in setup flow ─────────
  try {
    const r = await installClsPostCommitHook(process.cwd(), instance.id);
    if (r === 'written')        console.log(`\n✅  CLS git hook installed — your brain will learn from every commit.`);
    else if (r === 'upgraded')  console.log(`\n✅  CLS git hook upgraded to ${CLS_HOOK_VERSION}.`);
    else if (r === 'appended')  console.log(`\n✅  CLS git hook appended to existing post-commit.`);
  } catch { /* non-critical */ }

  // ── Ambient Recall Phase 4: auto-install SessionStart + UserPromptSubmit hooks ─
  // Only for Claude Code (the hooks config lives in .claude/settings.json). Without
  // this call, setup/autosetup/autopilot never install the hooks that make the
  // Brain speak up on its own — only `init` did (the bug POL-034 fixes).
  if (editorsToSetup.includes('claude')) {
    try {
      const a = await installAmbientHooks(process.cwd(), instance.id);
      if (a.settings === 'skipped') {
        console.log(`⚠️  .claude/settings.json ${a.grund ?? 'is not valid JSON'} — left untouched, Ambient Recall hooks not wired`);
      } else {
        const scriptVerb = a.scripts === 'written' ? '✅  Written' : a.scripts === 'upgraded' ? `✅  Upgraded (→ ${AMBIENT_HOOK_VERSION})` : '✓  Unchanged';
        console.log(`${scriptVerb}: .claude/hooks/ (Ambient Recall — session briefing, per-prompt recall, file briefing, auto-learn)`);
        if (a.settings === 'written')      console.log(`✅  Written: .claude/settings.json (Ambient Recall hooks wired)`);
        else if (a.settings === 'merged')  console.log(`✅  Merged: .claude/settings.json (Ambient Recall hooks wired)`);
        else                               console.log(`✓  Ambient Recall hooks already wired in .claude/settings.json`);
      }
    } catch { /* non-critical — ambient hooks are a best-effort feature */ }
  }
  // Cursor (detected by a .cursor folder): same injection through .cursor/hooks.json.
  if (editorsToSetup.includes('cursor')) await installEditorHooks('cursor', process.cwd(), instance.id, ' ');
  // VS Code with Copilot (detected by a .vscode folder): .github/hooks/cachly-ambient.json.
  if (editorsToSetup.includes('copilot')) await installEditorHooks('copilot', process.cwd(), instance.id, ' ');
  // Codex CLI and Gemini CLI keep their config in ~/.codex and ~/.gemini; a
  // project folder of the same name counts too. They get only the hook file
  // here — not part of the MCP config loop above (no .mcp.json of their own).
  if (!nurHermes && hookEditoren.includes('codex')) {
    await installEditorHooks('codex', process.cwd(), instance.id, ' ');
    await installEditorMcp('codex', process.cwd(), buildServerEnv('', instance.id, { extraEnv: teamPostfachSetup }), ' ');
  }
  if (!nurHermes && hookEditoren.includes('gemini')) {
    await installEditorHooks('gemini', process.cwd(), instance.id, ' ');
    await installEditorMcp('gemini', process.cwd(), buildServerEnv('', instance.id, { extraEnv: teamPostfachSetup }), ' ');
  }
  // Google Antigravity (agy / IDE): MCP-Datei im Projekt; die Regeln stehen in AGENTS.md.
  if (editorsToSetup.includes('antigravity')) {
    await installEditorMcp('antigravity', process.cwd(), buildServerEnv('', instance.id, { extraEnv: teamPostfachSetup }), ' ');
    await installEditorHooks('antigravity', process.cwd(), instance.id, ' ');
    // Die IDE liest die Projektdatei nicht (02.12.2026): auch die globale Datei, aber nur wenn das Programm auf diesem Rechner ist.
    if (antigravityAufRechner) await installAntigravityGlobal(home, buildServerEnv('', instance.id), ' ');
  }
  // OpenCode: opencode.json im Projekt; die Regeln stehen in AGENTS.md.
  if (editorsToSetup.includes('opencode')) {
    await installEditorMcp('opencode', process.cwd(), buildServerEnv('', instance.id, { extraEnv: teamPostfachSetup }), ' ');
  }
  // Hermes Agent: config.yaml und Skill in seinem Ordner; die Regeln stehen in AGENTS.md.
  if (editorsToSetup.includes('hermes')) {
    const h = await installHermes(buildServerEnv('', instance.id), teamPostfachSetup, ' ');
    if (h.grund) configWriteFailures.push({ file: h.pfad, reason: h.grund });
    else configWriteSuccesses++;
  }
  // Grok Build (xAI): .grok/config.toml im Projekt; die Regeln stehen in AGENTS.md.
  if (editorsToSetup.includes('grok')) {
    await installEditorMcp('grok', process.cwd(), buildServerEnv('', instance.id, { extraEnv: teamPostfachSetup }), ' ');
    await installEditorHooks('grok', process.cwd(), instance.id, ' ');
  }

  // Setup reached the end — close the funnel. Report config-write outcome so the
  // weekly funnel can spot permission/path problems blocking activation.
  JWT = token;
  const setupElapsedS = Math.round((Date.now() - setupStartMs) / 1000);
  if (configWriteFailures.length > 0) {
    sendFunnelEvent('setup_config_write_failed', {
      instance_id: instance.id,
      failed: configWriteFailures.length,
      succeeded: configWriteSuccesses,
    });
  }
  sendFunnelEvent('setup_completed', {
    instance_id: instance.id,
    elapsed_s: setupElapsedS,
    config_failures: configWriteFailures.length,
  });

  if (configWriteFailures.length > 0 && configWriteSuccesses === 0) {
    // Nothing got written — be honest, this is NOT "ready".
    console.log('\n╔══════════════════════════════════════════════════════╗');
    console.log('║  ⚠️   Setup incomplete — no editor config was written ║');
    console.log('╚══════════════════════════════════════════════════════╝');
    console.log('\n   Your Brain instance exists, but no editor knows about it yet.');
    console.log('   Failed writes:');
    for (const f of configWriteFailures) console.log(`     • ${f.file} — ${f.reason}`);
    console.log('\n   Fix what is named above and re-run, or configure manually:');
    console.log(`     CACHLY_JWT=${token.slice(0, 12)}… CACHLY_BRAIN_INSTANCE_ID=${instance.id}`);
    console.log(`   Docs: ${cachlyUrl('/docs/mcp', cliSource)}\n`);
    rl.close();
    await new Promise(r => setTimeout(r, 300));
    process.exit(1);
  }

  // ── Step 7: Freiwillige Fragen — erst wenn alles Noetige steht ─────────────
  // Bis 02.01.2027 standen sie vor den Git- und Editor-Hooks und vor
  // setup_completed: wer dort ging oder Strg+C drueckte, hatte beides nicht.
  // Ab hier heisst Strg+C nur noch "ueberspringen" (frageFreiwillig).
  rl.off('SIGINT', abbrechen);
  if (!nonInteractive) {
    const frage = (q: string) => frageFreiwillig(rl, q, FREIWILLIG_FRIST_S * 1000);
    console.log('\n👑  Governance (optional — role model: admin · reviewer · contributor · viewer)');
    console.log('────────────────────────────────────────');
    const addAdmin = await frage('   Set yourself as the first admin? (y/N): ');
    let weiterFragen = addAdmin !== null;
    if (addAdmin?.toLowerCase() === 'y') {
      const adminHandle = await frage('   Your handle (e.g. "alice"): ');
      weiterFragen = adminHandle !== null;
      if (adminHandle) {
        // team_assign_role: der erste Aufruf ist frei, spaetere brauchen einen Admin.
        const assignOut = await handleTool('team_assign_role', {
          instance_id: instance.id, handle: adminHandle, role: 'admin',
        }).catch(() => '');
        if (assignOut) {
          console.log(`   ✅  ${adminHandle} is now admin. Invite teammates:\n`);
          console.log(`   team_assign_role(instance_id="${instance.id}", handle="<teammate>", role="contributor", assigned_by="${adminHandle}")\n`);
        }
      }
    } else if (addAdmin !== null) {
      console.log('   Skipped — run team_assign_role at any time.\n');
    }
    const email = weiterFragen ? await frage('   📬 Stay in the loop? Email for release notes [Enter to skip]: ') : null;
    if (email?.includes('@')) {
      try {
        await fetch(`${API_URL}/api/newsletter/subscribe`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: email.toLowerCase(), source: 'mcp-setup' }),
          signal: AbortSignal.timeout(5000),
        });
        console.log('   ✅ Subscribed — you\'ll only hear from us when it matters.\n');
      } catch { /* fire and forget */ }
    }
  }

  console.log('\n╔══════════════════════════════════════════════════════╗');
  console.log('║  🚀  Brain is ready.                                 ║');
  console.log(`║  ⏱️   Setup completed in ${String(setupElapsedS + 's').padEnd(5)} — ${nurHermes ? 'restart Hermes      ' : 'restart your editor  '}║`);
  console.log('║      and your AI arrives pre-briefed every session.  ║');
  console.log('╚══════════════════════════════════════════════════════╝');
  // Eine Zeile, was jetzt sicher ist und zu welchem Projekt es gehoert. Der Startvorrat gilt ueberall.
  const quittung = gespeichertZeile(gerettet.zahl, gerettet.thema, gerettet.ausProjekt ? diesesProjekt(cwd)?.name : undefined);
  if (quittung) console.log(`\n   ${quittung}`);
  if (configWriteFailures.length > 0) {
    // Partial success — some editors configured, some not. Tell the truth.
    console.log('\n   ⚠️  Some editor configs could not be written (others succeeded):');
    for (const f of configWriteFailures) console.log(`     • ${f.file} — ${f.reason}`);
    console.log('   Fix what is named above and re-run setup to configure them too.');
  }
  // Der naechste Schritt steht zuletzt: dort liest man nach dem Durchlauf.
  console.log(`\n👉 Next: ${nurHermes ? 'start a new Hermes session' : 'restart your editor, start a new chat'} and ask:`);
  console.log('      What does my cachly Brain know about this project?');
  console.log('   Your AI should call the cachly tool smart_recall and answer from your Brain.\n');
  // Erste Lektion (Conversion-Sprint 1): ohne sie bleibt das Brain leer, und
  // der erste Abruf findet nichts. Satz wortgleich auf /device und /setup-ai.
  console.log('   After your next fix, ask your AI:');
  console.log(`      ${ERSTE_LEKTION_BITTE}\n`);
  // Das Dashboard verlangt ein Konto. Ein Test-Brain hat keins, der Link waere eine Sackgasse.
  if (testBrain) console.log(testBrainEnde());
  else console.log(`   Dashboard: ${cachlyUrl(`/instances/${instance.id}`, cliSource)}`);
  console.log(`   Step-by-step guide: ${cachlyUrl('/docs/setup', cliSource)}\n`);
  if (_isAutopilotCli) console.log(`${SKILLS_ZEILE}\n`);

  rl.close();
  // Give the fire-and-forget telemetry a moment to flush before exit.
  await new Promise(r => setTimeout(r, 300));
  process.exit(0);
}

// ── CLI: cachly-mcp index <dir> ───────────────────────────────────────────────────
// Usage: npx -y @cachly-dev/mcp-server@latest index [./path/to/project]
// Indexes the project directory into the Brain — perfect for CI/CD cron jobs.

if (process.argv[2] === 'index') {
  const { resolve } = await import('node:path');
  const argv = process.argv.slice(3);
  const flag = (name: string) => leseFlag(argv, name);

  verlangeWerte(argv, ['dir', 'instance-id', 'max-files', 'namespace']);
  const dir        = resolve(flag('dir') ?? ersterFreierWert(argv, ['dir', 'instance-id', 'max-files', 'max-commits', 'namespace']) ?? '.');
  const instanceId = flag('instance-id') || cliInstanz();
  const maxFiles   = parseInt(flag('max-files') ?? '500', 10);
  const namespace  = flag('namespace') ?? 'cachly:sem:code';

  if (!instanceId || !JWT) {
    console.error('\n❌  No Brain instance or key found (flag, environment or ~/.cachly/credentials.json)\n');
    console.error('   export CACHLY_BRAIN_INSTANCE_ID=<uuid>');
    console.error('   export CACHLY_JWT=<cky_live_...>');
    console.error('   npx -y @cachly-dev/mcp-server@latest index ./my-project\n');
    process.exit(1);
  }

  const sperre = indexSperre(dir);
  if (sperre) {
    console.error(`\n❌  cachly does not index ${sperre} (${dir}): private files would be copied into your Brain.\n    Pass the folder of one project.\n`);
    process.exit(1);
  }

  console.log(`\n📂  Indexing: ${dir}`);
  console.log(`    Instance: ${instanceId.slice(0, 8)}…  Max files: ${maxFiles}\n`);

  try {
    const result = await handleTool('index_project', {
      instance_id: instanceId,
      dir,
      max_files: maxFiles,
      ttl: 86400 * 7,
      namespace,
    });
    if (/^\s*❌/.test(result)) throw new Error(result.replace(/^\s*❌\s*/, ''));
    console.log(result);
    console.log('\n✅  Indexing complete.\n');
  } catch (err) {
    console.error(`\n❌  Indexing failed: ${fehlerSatz(err)}\n`);
    process.exit(1);
  }
  process.exit(0);
}

// ── CLI: cachly-mcp unindex ─────────────────────────────────────────────────────
// Loescht den Code-Index, beide Kopien (index-entfernen.ts). Ohne --yes nur die
// Liste. Braucht keinen Ordner: Aufraeumen geht von ueberall, auch von HOME.

if (process.argv[2] === 'unindex') {
  const argv = process.argv.slice(3);
  const instanceId = cliInstanz();
  if (!instanceId || !JWT) {
    console.error('\n❌  No Brain instance or key found (flag, environment or ~/.cachly/credentials.json)\n');
    process.exit(1);
  }
  let code = 1;
  try {
    const redis = await getConnection(instanceId);
    const inst = await apiFetch<Instance>(`/api/v1/instances/${instanceId}`);
    if (istMitglied(redis)) {
      console.error('Only the owner of this Brain can remove the code index. Nothing was removed.');
    } else {
      code = await entferneIndex({
        redis,
        vektor: process.env.CACHLY_VECTOR_URL ?? (inst.vector_token ? `https://api.cachly.dev/v1/sem/${inst.vector_token}` : null),
        namespace: leseFlag(argv, 'namespace') ?? 'cachly:sem:code',
        loeschen: argv.includes('--yes'),
        zeile: (z) => console.log(z),
      });
    }
  } catch (err) {
    console.error(`\n❌  ${fehlerSatz(err)}. Nothing was removed.\n`);
  }
  process.exit(code);
}

// ── CLI: cachly-mcp learn-git ─────────────────────────────────────────────────────
// Usage: npx -y @cachly-dev/mcp-server@latest learn-git [./repo] [--max-commits 50]
// Auto-learns brain lessons from recent git commits — ideal for CI on PR merge.
// Each meaningful commit becomes a lesson, so the Brain grows with zero manual work.

if (process.argv[2] === 'learn-git') {
  const { resolve } = await import('node:path');
  const argv = process.argv.slice(3);
  const flag = (name: string) => leseFlag(argv, name);

  verlangeWerte(argv, ['dir', 'instance-id', 'max-commits']);
  const repoDir    = resolve(flag('dir') ?? ersterFreierWert(argv, ['dir', 'instance-id', 'max-files', 'max-commits', 'namespace']) ?? '.');
  const instanceId = flag('instance-id') || cliInstanz();
  const maxCommits = parseInt(flag('max-commits') ?? '50', 10);

  if (!instanceId || !JWT) {
    console.error('\n❌  No Brain instance or key found (flag, environment or ~/.cachly/credentials.json)\n');
    console.error('   export CACHLY_BRAIN_INSTANCE_ID=<uuid>');
    console.error('   export CACHLY_JWT=<cky_live_...>');
    console.error('   npx -y @cachly-dev/mcp-server@latest learn-git .\n');
    process.exit(1);
  }

  console.log(`\n🧠  Learning from git history: ${repoDir}`);
  console.log(`    Instance: ${instanceId.slice(0, 8)}…  Max commits: ${maxCommits}\n`);

  try {
    const result = await handleTool('brain_from_git', {
      instance_id: instanceId,
      repo_path: repoDir,
      limit: maxCommits,
    });
    if (/^\s*❌/.test(result)) throw new Error(result.replace(/^\s*❌\s*/, ''));
    console.log(result);
    sendFunnelEvent('brain_from_git', { instance_id: instanceId });
    console.log(/Ingested: \*\*0\*\*|no new commits since/.test(result) ? '\nNothing new was stored.\n' : '\n✅  Brain learned from your commits.\n');
    // Let fire-and-forget telemetry flush before exit.
    await new Promise(r => setTimeout(r, 300));
  } catch (err) {
    console.error(`\n❌  learn-git failed: ${fehlerSatz(err)}\n`);
    process.exit(1);
  }
  process.exit(0);
}

// ── CLI: cachly-mcp xray ─────────────────────────────────────────────────────────
// Usage: npx -y @cachly-dev/mcp-server@latest xray [<folder>] [--commits <n>] [--json] [--protect]
// Liest nur Git, ohne Konto und ohne Netz (xray.ts). Erst --protect spricht mit dem Brain.

if (process.argv[2] === 'xray') {
  const { xrayBefehl } = await import('./xray.js');
  const argv = process.argv.slice(3);
  verlangeWerte(argv, ['commits', 'repo', 'instance-id']);
  const instanceId = cliInstanz();
  process.exit(await xrayBefehl({
    argv, cwd: process.cwd(), mitBrain: !!instanceId && !!JWT,
    lerne: async (lektion) => String(await handleTool('learn_from_attempts', { instance_id: instanceId, ...lektion })),
    schreib: (text) => { process.stdout.write(text); },
    seitStart: () => performance.now() / 1000,
  }));
}

// ── CLI: cachly-mcp hygiene ───────────────────────────────────────────────────────
// Usage: npx -y @cachly-dev/mcp-server@latest hygiene [--instance-id <id>] [--dry-run]
// Runs brain_hygiene once: the weekly job of the GitHub Action and the GitLab
// template. "Brain hygiene complete" is their proof that the sweep really ran.

if (process.argv[2] === 'hygiene') {
  const argv = process.argv.slice(3);
  verlangeWerte(argv, ['instance-id']);
  const instanceId = cliInstanz();
  if (!instanceId || !JWT) {
    console.error('\n❌  No Brain instance or key found (flag, environment or ~/.cachly/credentials.json)\n');
    console.error('   Sign in once: npx -y @cachly-dev/mcp-server@latest autopilot');
    console.error('   In CI: set CACHLY_JWT and CACHLY_BRAIN_INSTANCE_ID, then run');
    console.error('   npx -y @cachly-dev/mcp-server@latest hygiene\n');
    process.exit(1);
  }
  const dryRun = argv.includes('--dry-run');
  try {
    const result = String(await handleTool('brain_hygiene', { instance_id: instanceId, dry_run: dryRun }));
    if (/^\s*❌/.test(result)) throw new Error(result.replace(/^\s*❌\s*/, ''));
    console.log(result);
    console.log(`\n✅  Brain hygiene complete${dryRun ? ' (dry run, nothing was changed)' : ''}.\n`);
  } catch (err) {
    console.error(`\n❌  Brain hygiene failed: ${fehlerSatz(err)}\n`);
    process.exit(1);
  }
  process.exit(0);
}

// ── ambient-recall: CLI entrypoint for the Claude Code hooks ──────────────────
// Invoked as: <hook payload JSON on stdin> | cachly ambient-recall
// SessionStart/UserPromptSubmit/PreToolUse payloads run the ONE injection core
// (einblendung.ts via runEinblendung) — the same function our own repo hooks in
// tools/ambient-recall/ call: whole lesson stock from disk, local ranking, the
// reader (Leser) on the top 25, gate, frame — and print the `hookSpecificOutput`
// JSON that Claude Code injects as additionalContext, or nothing. Until
// 08.10.2026 this called `smart_recall` under a 3 s cap and injected 0 of 10
// measured questions. Stop payloads instead feed a fix-signal observation to
// the REST learn path (the automatic `learn_from_attempts`). Injections are
// booked into the net-token ledger (§6.2) as telemetry only — the old
// auto-backoff paused injection for good after 8 turns, because "prevented"
// is only ever credited by hand.
// Since 11.10.2026 the whole run lives in ambient-hook.ts — the same function
// the npx-free hook bundle (hooks/cachly-ambient-einblendung.mjs) runs. This
// subcommand stays for project hooks from before v5 that still call npx.
// Best-effort: no JWT, no stdin, a slow brain or any error → prints nothing and
// exits 0 so a hook can NEVER block or corrupt the agent's turn.
if (process.argv[2] === 'ambient-recall') {
  // The detached stock refresh re-enters this very binary (`… ambient-auffrischen`).
  await hookHauptlauf(process.argv.slice(3), process.argv[1]);
}

// ── postfach warten: wakes an idle session when another AI tool writes ────────
// KI-Postfach Stufe 3, Welle C2 (postfach-warten.ts). Runs in the background,
// prints the framed message block when mail arrives, exits 0.
if (process.argv[2] === 'postfach') {
  const { postfachKommando } = await import('./postfach-kommando.js');
  process.exit(await postfachKommando(process.argv.slice(3)));
}

if (process.argv[2] === 'secret') {
  const { secretKommando } = await import('./pq-vault.js');
  process.exit(await secretKommando(process.argv.slice(3)));
}

// ── ambient-auffrischen: detached refresh of the on-disk lesson stock ─────────
// Started by `ambient-recall` (einblendung.ts starteNebenlauf) when the stock on
// disk is older than ten minutes. The prompt that started it never waits for it.
if (process.argv[2] === 'ambient-auffrischen') {
  await auffrischenHauptlauf();
}

// ── startwissen-import: detached start import of a brand-new Brain ───────────
// Started by the SessionStart hook that just created the account
// (ambient-hook.ts legeKontoAn, startwissen-hook.ts). Re-enters this binary when
// the hook ran as `cachly ambient-recall`.
if (process.argv[2] === STARTWISSEN_IMPORT) {
  await startwissenImportHauptlauf(process.argv[3] ?? '');
}

// ── ambient-credit: agent-reported prevented-token credit (§6.2) ──────────────
// Invoked as: cachly ambient-credit <tokens> [note…] — called by the agent (or
// the user) when a recalled lesson changed its path. This is the client-side
// signal that makes the net ledger meaningful before the server-side dashboard
// exists. Silent + exit 0 always.
if (process.argv[2] === 'ambient-credit') {
  try {
    const tokens = Math.round(Number(process.argv[3]));
    if (Number.isFinite(tokens) && tokens > 0) {
      // Cap a single credit: self-reported savings should never let one
      // enthusiastic claim mask weeks of negative balance.
      const capped = Math.min(tokens, 20_000);
      const note = process.argv.slice(4).join(' ').slice(0, 200) || undefined;
      const entry = { ts: new Date().toISOString(), event: 'credit', injected: 0, prevented: capped, note, instanz: cliInstanz() || undefined };
      await appendLedgerEntry(entry);
      await reportAmbientLedgerEvent(process.env.CACHLY_BRAIN_INSTANCE_ID ?? _defaultInstanceId, entry); // org dashboard mirror
      console.log(`✅ ambient credit recorded: ${capped} tokens${note ? ` (${note})` : ''}`);
    } else {
      console.error('Usage: npx -y @cachly-dev/mcp-server@latest ambient-credit <tokens-saved> [note]');
    }
  } catch { /* telemetry — never fail loudly */ }
  process.exit(0);
}

// ── ambient-stats: the honest net-token readout (§6.2) ────────────────────────
// Shows injected vs prevented and the NET — even when it is negative.
if (process.argv[2] === 'ambient-stats') {
  // Eine Datei je Rechner, die Zahlen je Instanz (GROW-017). Ohne bekannte
  // Instanz zaehlt alles, wie bis 0.10.206.
  const instanz = cliInstanz();
  const teile = teileNachInstanz(await readLedger(), instanz || undefined);
  const entries = teile.eigene;
  const bal = netBalance(entries);
  const recent = entries.slice(-5);
  console.log('\n🧠 Ambient Recall — net-token ledger\n');
  console.log(`   Instance:         ${instanz ? `${instanz.slice(0, 8)}…` : '(none set — showing every entry on this computer)'}`);
  console.log(`   Turns recorded:   ${entries.length}`);
  console.log(`   Injected tokens:  ${bal.injected}`);
  console.log(`   Prevented tokens: ${bal.prevented} (agent-reported via ambient-credit)`);
  console.log(`   NET:              ${bal.net >= 0 ? '+' : ''}${bal.net} tokens`);
  if (recent.length > 0) {
    console.log('\n   Last entries:');
    for (const e of recent) {
      const what = e.prevented > 0 ? `+${e.prevented} prevented` : `-${e.injected} injected`;
      console.log(`   • ${e.ts.slice(0, 19)} ${e.event}: ${what}${e.note ? ` (${e.note})` : ''}`);
    }
  }
  if (teile.ohneInstanz > 0 || teile.andereInstanzen > 0) {
    console.log('\n   Not counted above:');
    if (teile.ohneInstanz > 0) console.log(`   • ${teile.ohneInstanz} older entries without an instance (before 0.10.207)`);
    if (teile.andereInstanzen > 0) console.log(`   • entries of ${teile.andereInstanzen} other instance${teile.andereInstanzen === 1 ? '' : 's'} on this computer`);
  }
  console.log('');
  process.exit(0);
}

// ── uninstall: take back what init/setup/autopilot wrote ──────────────────────
// Usage: npx -y @cachly-dev/mcp-server@latest uninstall [--dry-run] [--yes] [--global] [--project-dir <path>]
// Shows the numbers first, then the plan, then asks. Default: this project only.
// The home folder (key, ledger, caches) only with --global, with its own question.
// Cloud data is never deleted. Logic and tests: uninstall.ts.
if (process.argv[2] === 'uninstall') {
  const { homedir, tmpdir } = await import('node:os');
  const { resolve } = await import('node:path');
  const { createInterface } = await import('node:readline/promises');
  const argv = process.argv.slice(3);
  const flag = (name: string) => leseFlag(argv, name);
  verlangeWerte(argv, ['project-dir']); // sonst raeumte `--project-dir --yes` den aktuellen Ordner auf
  const umgebung: UninstallUmgebung = {
    hermesHome: process.env.HERMES_HOME,
    localAppData: process.env.LOCALAPPDATA,
    projekt: resolve(flag('project-dir') ?? '.'),
    heim: heimOrdner(),
    tmp: tmpdir(),
    schluessel: cliSchluessel(),
    instanz: cliInstanz(),
    apiUrl: API_URL,
    istTty: process.stdin.isTTY === true && process.stdout.isTTY === true,
    ausgabe: (zeile) => console.log(zeile),
    frage: async (text) => {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      try { return /^(y|yes|j|ja)$/i.test((await rl.question(text)).trim()); } finally { rl.close(); }
    },
  };
  process.exit(await uninstallBefehl(argv, umgebung));
}

// ── doctor: one-command setup diagnosis ───────────────────────────────────────
// Walks the whole activation chain — runtime → credential → API → auth →
// instance → hooks → ledger — and prints one ✅/⚠️/❌ report with a concrete
// next step per finding. Exit 1 only on hard failures (warnings stay 0).
if (process.argv[2] === 'doctor') {
  const {
    checkNodeVersion,
    checkCredential,
    checkApiReachable,
    checkAuthAccepted,
    checkInstance,
    checkVectorCoverage,
    inspectAmbientHooks,
    checkHooks,
    andererEditorImProjekt,
    checkOpencode,
    checkOpencodePlugin,
    checkHermes,
    checkLedger,
    renderDoctorReport,
    doctorExitCode,
  } = await import('./doctor.js');
  const hermes = checkHermes((await hermesZiel()).ordner);
  const checks = [
    checkNodeVersion(),
    checkCredential(JWT),
    await checkApiReachable(API_URL),
    await checkAuthAccepted(API_URL, JWT),
    checkInstance(cliInstanz() || _defaultInstanceId),
    // Karte hcg8neyut0kd: der stumme Bedeutungspfad (0 Vektoren bei 506
    // Lektionen, monatelang unbemerkt) bekommt seinen doctor-Check.
    await checkVectorCoverage(API_URL, JWT, cliInstanz() || _defaultInstanceId),
    checkHooks(inspectAmbientHooks(process.cwd()), { hermesAllein: hermes?.status === 'ok' && !andererEditorImProjekt(process.cwd()) }),
    // OpenCode: keine Hooks, darum zaehlt der Eintrag in opencode.json (nur wenn es eine gibt).
    ...[checkOpencode(process.cwd())].filter((c): c is NonNullable<typeof c> => c !== null),
    ...(hermes ? [hermes] : []),
    ...[checkOpencodePlugin(
      { heim: process.env.HOME || process.env.USERPROFILE || (await import('node:os')).homedir(), xdg: process.env.XDG_CONFIG_HOME },
      CURRENT_VERSION,
      opencodeDa(
        { heim: process.env.HOME || process.env.USERPROFILE || (await import('node:os')).homedir(), plattform: process.platform },
        { path: process.env.PATH, xdg: process.env.XDG_CONFIG_HOME },
        process.cwd(),
        (await import('node:fs')).existsSync,
      ),
    )].filter((c): c is NonNullable<typeof c> => c !== null),
    checkLedger(await readLedger(), defaultLedgerPath()),
  ];
  // 05.12.2026: "Hooks ✅ wired for codex" hiess nicht, dass Codex sie ausfuehrt.
  // Ohne Ordner- und Hook-Freigabe laeuft Codex still ohne cachly (codex-freigabe.ts).
  const { frageCodex, checkCodexFreigabe } = await import('./codex-freigabe.js');
  const codexZeile = checkCodexFreigabe(await frageCodex(process.cwd()));
  if (codexZeile) checks.splice(checks.length - 1, 0, codexZeile);
  console.log(renderDoctorReport(checks));
  process.exit(doctorExitCode(checks));
}

// ── cls-ingest: CLI entrypoint for the git post-commit hook ───────────────────
// Invoked as: cachly cls-ingest '<json>'  where json = { instance_id, source, payload }.
// Auth comes from CACHLY_JWT (embedded in the generated hook). This is a silent,
// best-effort sink: ANY problem (no JWT, bad JSON, network) exits 0 so a commit
// is never blocked or noisy. Without this command the hook was a no-op.
if (process.argv[2] === 'cls-ingest') {
  try {
    const raw = process.argv[3];
    if (!raw || !JWT) process.exit(0); // nothing to do / not authenticated → silent
    let parsed: { instance_id?: string; source?: string; payload?: Record<string, unknown> };
    try {
      parsed = JSON.parse(raw);
    } catch {
      process.exit(0); // malformed payload → never block the commit
    }
    const instanceId = parsed.instance_id ?? _defaultInstanceId;
    if (!instanceId || !parsed.source) process.exit(0);
    await handleTool('cls_ingest', {
      instance_id: instanceId,
      source: parsed.source,
      payload: parsed.payload ?? {},
    });
  } catch {
    // Swallow everything — a learning sink must never break `git commit`.
  }
  process.exit(0);
}

// ── Start ─────────────────────────────────────────────────────────────────────

// M2M / headless auth: if no JWT but client credentials are present, run the
// OAuth2 client_credentials grant before any credential-missing handling. This
// makes cachly fully non-interactive for CI runners, agent orchestrators and
// AI-to-AI pipelines — no device flow, no human, no browser.
if (!JWT) {
  const creds = readClientCredentialsFromEnv();
  if (creds) {
    try {
      const res = await fetch(clientCredentialsTokenUrl(creds), {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: buildClientCredentialsBody(creds),
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const tok = await res.json() as { access_token?: string };
        if (tok.access_token) {
          JWT = tok.access_token;
          setEmbedJwt(tok.access_token);
          sendFunnelEvent('m2m_auth_completed', { grant: 'client_credentials', client_id: creds.clientId });
          process.stderr.write('🤖 cachly: authenticated via client_credentials (M2M, headless).\n');
        }
      } else {
        process.stderr.write(`⚠️  cachly: client_credentials auth failed (${res.status}). Check CACHLY_CLIENT_ID / CACHLY_CLIENT_SECRET.\n`);
        sendFunnelEvent('m2m_auth_failed', { status: res.status });
      }
    } catch (err) {
      process.stderr.write(`⚠️  cachly: client_credentials auth error: ${(err as Error).message}\n`);
      sendFunnelEvent('m2m_auth_failed', { reason: 'network' });
    }
  }
}

// Credential-missing handling at startup. The critical distinction is HOW we were
// launched, because writing anything to stdout in stdio-MCP mode corrupts the
// JSON-RPC stream and exiting kills the zero-credential device-flow onboarding.
//   • Human in a real terminal (TTY), no args  → handled above (startUebersicht).
//   • Editor as an MCP stdio server (non-TTY)  → ONE stderr hint, then KEEP RUNNING
//     so tools/list works and the first tool call gets its access (zugang.ts).
// Skip entirely for CLI subcommands that intentionally run without credentials.
const _cliNoAuthCommands = ['demo', 'share', 'publish', 'health', 'autosetup', 'setup', 'autopilot', 'login', 'init', 'digest', 'invite', 'refer', 'badge', 'join', 'upgrade', 'bench', 'tool-specs', 'openapi', 'ambient-credit', 'ambient-stats', 'doctor', 'uninstall', 'xray'];
if (!JWT && !_cliNoAuthCommands.includes(process.argv[2] ?? '')) {
  // Launched as an MCP stdio server (or HTTP) without credentials. NEVER touch
  // stdout here — it carries the JSON-RPC protocol. Emit a single actionable
  // hint to stderr (shown in the editor's MCP log) and fall through so the
  // server starts. Was der erste Werkzeugaufruf tut, entscheidet zugang.ts: ein
  // Test-Brain, ausser der Eintrag nennt schon ein Brain (dann anmelden). Dieser
  // Satz darf nichts anderes sagen.
  process.stderr.write(
    istInstanzKennung(_defaultInstanceId)
      ? '\n🧠 cachly: no API key yet. This setup names an existing Brain, so the first cachly tool call shows a link to sign in once.\n'
        + '   (Or in a terminal: npx -y @cachly-dev/mcp-server@latest login)\n\n'
      : '\n🧠 cachly: no API key yet. The first cachly tool call sets up a free test Brain, no sign-in needed.\n'
        + '   (Own account: npx -y @cachly-dev/mcp-server@latest login)\n\n',
  );
} else {
  // Warn if the JWT is already expired or expiring within the hour.
  const expMs = jwtExpiryMs(JWT);
  if (expMs !== null) {
    const minsLeft = Math.floor((expMs - Date.now()) / 60_000);
    if (minsLeft <= 0) {
      process.stderr.write(
        `\n⚠️  cachly: CACHLY_JWT expired ${Math.abs(minsLeft)} minute(s) ago.\n` +
        `   All tool calls will fail. Get a fresh token at ${cachlyUrl('/setup-ai', 'jwt-expiry')}\n\n`,
      );
    } else if (minsLeft < 60) {
      process.stderr.write(
        `\n⚠️  cachly: CACHLY_JWT expires in ${minsLeft} minute(s).\n` +
        `   Refresh it soon at ${cachlyUrl('/setup-ai', 'jwt-expiry')} to avoid interruptions.\n\n`,
      );
    }
  }
}

// ── Neue Fassung (im Hintergrund, nichts wartet darauf) ──────────────────────
// Hoechstens eine Anfrage an npm je 24 h (~/.cachly/update-check.json), Zeit-
// grenze 2 s. Ist die laufende Fassung aelter, haengt EINE Zeile an der Antwort
// von session_start (siehe neue-fassung.ts). Der HTTP-Modus (Smithery) laeuft
// beim Betreiber und bekommt keinen Hinweis. Abschalten: CACHLY_UPDATE_CHECK=false.
// Als Plugin zaehlt die Fassung des Plugins (seine Hooks), nicht die des
// Servers — den holt npx ohnehin neu (eigeneFassung in neue-fassung.ts).
if (!process.env.PORT) {
  void pruefeNeueFassung({ aktuelle: eigeneFassung(CURRENT_VERSION) });
}

const httpPort = process.env.PORT ? parseInt(process.env.PORT, 10) : undefined;

/**
 * Stufe 2 (PR 2), einmal je Serverprozess, in beiden Betriebsarten:
 *   - die Rolle kommt aus GET /instances/:id/role (rolle.ts), im HTTP-Modus je
 *     Schluessel getrennt gemerkt;
 *   - jeder Aufruf an die API traegt X-Cachly-Client: mcp/<version>
 *     (client-kopf.ts), damit die API alte Fassungen zaehlen kann.
 */
function richteStufe2Ein(): void {
  richteRolleEin({
    abruf: apiFetch,
    bereich: () => (istMehrmandant() ? (mandantKontext()?.schluesselHash ?? '-') : ''),
  });
  installiereClientKopf(() => API_URL, clientKopfWert(CURRENT_VERSION));
}

if (httpPort) {
  // ── HTTP mode (Streamable HTTP transport) = Remote-MCP fuer VIELE Schluessel ──
  //
  // PORT=3000 node dist/src/index.js (hinter https://mcp.cachly.dev/mcp).
  //
  // Seit 0.10.259 oeffnet der Server das Brain DES AUFRUFERS: Kopf
  // `Authorization: Bearer cky_...`, optional `X-Cachly-Instance: <uuid>`.
  // Davor hielt der Prozess keinen Schluessel und zeigte nur die Werkzeugliste.
  // Seit 20.11.2026 auch per OAuth: `Authorization: Bearer <Keycloak-Token>`,
  // Metadaten unter /.well-known/oauth-protected-resource (remote-oauth.ts).
  //
  // Ab hier gilt in diesem Prozess nie mehr "der Schluessel des Prozesses":
  //   - JWT und Standard-Instanz des Prozesses werden geleert, jede Stelle liest
  //     jwt() / standardInstanz() und bekommt den Kontext der Anfrage;
  //   - die Verbindungen liegen im remotePool (Hash + Instanz, 10 min, 200 Stueck);
  //   - die Berechtigung prueft die API (baueZugangsAufloeser), nie dieser Server.
  setzeMehrmandant(true);
  JWT = '';
  _defaultInstanceId = '';
  setEmbedJwt('');
  erzwingeEmbedAnbieterRemote();
  richteStufe2Ein();
  // Die API soll je Aufrufer zaehlen, nicht je Container (remote-zugang.ts,
  // api/internal/middleware/mcp_intern.go). Nur der Zustand ins Log, nie der Wert.
  const aufruferAnApi = installiereApiKoepfe(API_URL, process.env.MCP_INTERNAL_SECRET?.trim());
  process.stderr.write(
    `cachly-mcp HTTP: API ${API_URL}, Aufrufer-Weitergabe ${aufruferAnApi ? 'an' : 'aus (MCP_INTERNAL_SECRET fehlt oder zu kurz)'}\n`,
  );
  const zugang = baueZugangsAufloeser(async (pfad, schluessel) => {
    const antwort = await leseMitZweitemVersuch(() => fetch(`${API_URL}${pfad}`, {
      headers: { Authorization: `Bearer ${schluessel}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    }));
    const body: unknown = antwort.ok ? await antwort.json().catch(() => null) : null;
    const ra = Number(antwort.headers.get('retry-after'));
    return { status: antwort.status, body, retryAfterS: Number.isFinite(ra) && ra > 0 ? ra : undefined };
  }, { grenze: bauePruefGrenze() });
  _vergissZugang = (schluessel) => zugang.vergiss(schluessel);
  const abgang = new Abgang();
  // OAuth (remote-oauth.ts): Claude.ai und ChatGPT melden sich ueber Keycloak an,
  // statt einen Kopf zu setzen. Eine kaputte URL in MCP_OAUTH_* bricht den Start ab.
  const oauth = leseOAuthEinstellungen();
  const jwtPruefer = baueJwtPruefer(oauth);
  process.stderr.write(
    `cachly-mcp HTTP: OAuth ${oauth.resource} -> ${oauth.aussteller}, ` +
    `Unterschrift ${oauth.jwksUrl ? 'hier geprueft' : 'nur in der API geprueft (MCP_OAUTH_JWKS_URL=aus)'}\n`,
  );
  // Origin-Pruefung (origin-pruefung.ts): Ein kaputter Eintrag in MCP_ALLOWED_ORIGINS bricht den Start ab.
  const erlaubteHerkuenfte = leseErlaubteHerkuenfte(process.env.MCP_ALLOWED_ORIGINS);
  process.stderr.write(`cachly-mcp HTTP: Origin-Pruefung an, ${erlaubteHerkuenfte.size} Herkuenfte erlaubt plus localhost\n`);
  // Jede abgelehnte Herkunft steht einmal je Prozess im Log, damit ein echter
  // Client auffaellt, der freigeschaltet werden muss. Hoechstens 200 Stueck.
  const gemeldeteHerkuenfte = new Set<string>();
  const { createServer } = await import('node:http');
  /**
   * Jede 401 sagt error="invalid_token" und nennt die Metadaten (RFC 9728, 5.1):
   * der Client holt ein (neues) Token. `beschreibung` wird error_description.
   */
  const abweisen = (
    res: import('node:http').ServerResponse, status: number, text: string, retryAfterS?: number, beschreibung?: string,
    id: string | number | null = null,
  ): void => {
    if (res.headersSent) return;
    res.writeHead(status, {
      'Content-Type': 'application/json',
      ...(status !== 401 && retryAfterS ? { 'Retry-After': String(retryAfterS) } : {}),
      ...(status === 401 ? { 'WWW-Authenticate': wwwAuthenticate(oauth, 'invalid_token', beschreibung) } : {}),
    });
    res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32001, message: text }, id }));
  };
  /** Liest den Rumpf, hoechstens `max` Bytes; undefined = zu gross. */
  const leseRumpf = async (req: import('node:http').IncomingMessage, max: number): Promise<string | undefined> => {
    const teile: Buffer[] = [];
    let n = 0;
    for await (const stueck of req) {
      const b = stueck as Buffer;
      n += b.length;
      if (n > max) return undefined;
      teile.push(b);
    }
    return Buffer.concat(teile).toString('utf8');
  };
  /**
   * Die ID der Anfrage fuer eine Ablehnung (JSON-RPC 2.0, Abschnitt 5): nur so
   * ordnet ein Client den Fehler seinem Aufruf zu. Zu gross oder kaputt: null.
   */
  const leseAnfrageId = async (req: import('node:http').IncomingMessage): Promise<string | number | null> => {
    if (req.method !== 'POST' || !String(req.headers['content-type'] ?? '').includes('application/json')) return null;
    const roh = await leseRumpf(req, MAX_RUMPF_OHNE_ANMELDUNG);
    if (roh === undefined) return null;
    try { return anfrageIdAus(JSON.parse(roh)); } catch { return null; }
  };
  const rumpfFehler = (res: import('node:http').ServerResponse, status: number, code: number, text: string): void => {
    res.writeHead(status, { 'Content-Type': 'application/json', ...(status === 413 ? { Connection: 'close' } : {}) });
    res.end(JSON.stringify({ jsonrpc: '2.0', error: { code, message: text }, id: null }));
  };
  const httpServer = createServer((req, res) => {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', `http://localhost:${httpPort}`);
    } catch {
      // `GET //` ist keine gueltige URL. Der Fehler flog hier ungefangen aus dem
      // Handler: ohne Anmeldung liess sich damit der Prozess stoeren (Audit 12/2026).
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Bad request' }));
      return;
    }
    if (url.pathname === '/health') {
      // Bewusst nur Zustand und Fassung. Frueher standen hier die letzten
      // Suchanfragen ohne Treffer — im Mehrmandanten-Betrieb waeren das fremde Texte.
      // Beim Abgang 503: Caddy und Docker nehmen den Prozess dann aus der Verteilung.
      // Die API steht hier bewusst NICHT: faellt sie aus, naehme Caddy sonst beide
      // Container heraus, und Clients saehen 503 statt der klaren Meldung. Dafuer: /ready.
      res.writeHead(abgang.laeuft ? 503 : 200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: abgang.laeuft ? 'draining' : 'ok', version: CURRENT_VERSION, mode: 'http-remote' }));
      return;
    }
    if (url.pathname === '/ready') {
      // Tiefer Blick fuer Ueberwachung und Ausrollen: erreicht dieser Prozess die API?
      void (async () => {
        const api = await fetch(`${API_URL}/health`, { signal: AbortSignal.timeout(3000) })
          .then(async (r) => { await r.body?.cancel(); return r.ok; }).catch(() => false);
        const bereit = api && !abgang.laeuft;
        res.writeHead(bereit ? 200 : 503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ status: bereit ? 'ready' : abgang.laeuft ? 'draining' : 'api-unreachable', version: CURRENT_VERSION, api, open_requests: abgang.offen }));
      })().catch(() => undefined);
      return;
    }
    if (beantworteLogo(req, res, url.pathname)) return;
    if (oauth.metadatenPfade.includes(url.pathname)) {
      // RFC 9728: wo die Anmeldung stattfindet. Oeffentlich, ohne Kopf, ohne Zustand.
      if (req.method === 'OPTIONS') { res.writeHead(204, { Allow: 'GET, HEAD, OPTIONS' }); res.end(); return; }
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD, OPTIONS' }); res.end(); return; }
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' });
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify(schutzMetadaten(oauth)));
      return;
    }
    // `/mcp`, `/` und seit 21.12.2026 `/mcp/<instanz>` (leseMcpPfad, remote-zugang.ts).
    const mcpPfad = leseMcpPfad(url.pathname);
    if (mcpPfad.art === 'mcp') {
      // ── 0. Origin: ein Browser mit fremder Herkunft bekommt 403 (Spezifikation,
      //       Schutz gegen DNS-Rebinding). Vor der Anmeldung und vor beiden
      //       Epochen. Ohne Origin-Kopf aendert sich nichts. ──
      const herkunft = pruefeHerkunft(req.headersDistinct?.origin ?? req.headers.origin, erlaubteHerkuenfte);
      if (herkunft.art === 'abgelehnt') {
        if (!gemeldeteHerkuenfte.has(herkunft.herkunft) && gemeldeteHerkuenfte.size < 200) {
          gemeldeteHerkuenfte.add(herkunft.herkunft);
          process.stderr.write(`cachly-mcp HTTP: Origin abgelehnt (${herkunft.grund}): ${herkunft.herkunft}\n`);
        }
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: 'Forbidden: Origin not allowed' }, id: null }));
        return;
      }
      halteStromWach(res);
      const lauf = abgang.beginne(res, () => abweisen(res, 503, NEUSTART_TEXT, 1));
      // Caddy setzt X-Real-IP auf die TCP-Adresse des Aufrufers. Die ganze
      // Anfrage, auch die Schluesselpruefung, laeuft mit dieser Adresse.
      const aufrufer = leseAufruferIp(req.headers['x-real-ip'], req.socket.remoteAddress);
      void imAufrufer(aufrufer, async () => {
        // ── 1. Kopf lesen: cky_-Schluessel oder Zugangstoken des Anmeldedienstes. ──
        const bearer = leseBearer(req.headersDistinct?.authorization ?? req.headers.authorization, { aussteller: oauth.aussteller });
        if (bearer.art === 'abgelehnt') {
          // Der Grund nennt die Art des Fehlers, nie den Kopf.
          const grund = bearer.grund === 'zu-lang' ? 'The Authorization header is too long.'
            : bearer.grund === 'mehrfach' ? 'Send the Authorization header only once.'
            : bearer.grund === 'kein-bearer' ? 'Only "Authorization: Bearer <API key or token>" is accepted.'
            : bearer.grund === 'aussteller' ? tokenFehlerText('aussteller')
            : 'That is not a cachly API key (keys start with cky_). Get a new one: ' + cachlyUrl('/setup-ai', 'setup');
          return abweisen(res, 401, grund, undefined, undefined, await leseAnfrageId(req));
        }
        // ── Ohne Kopf: 401 fuer JEDE MCP-Anfrage (seit 21.12.2026). ──
        // Vorher (Lazy Authentication, 20.11.2026) liefen initialize und
        // tools/list ohne Anmeldung mit 200, erst tools/call bekam 401. Belegt
        // am 21.12.2026 mit OpenClaw 2026.12.17: `openclaw mcp doctor --probe`
        // und OpenBot meldeten "ok"/"On" OHNE Schluessel und fragten nie nach
        // einer Anmeldung — ihr Pruefschritt ist initialize + tools/list. Jetzt
        // bekommt jede Anfrage ohne Kopf 401 mit WWW-Authenticate (RFC 9728,
        // MCP-Spezifikation "Authorization"); Claude.ai und ChatGPT starten
        // genau darauf die OAuth-Anmeldung. Offen bleiben nur /health, das Logo
        // und die Metadaten unter /.well-known/oauth-protected-resource (oben)
        // sowie OPTIONS (CORS-Vorabfrage ohne Kopf, wie der Browser sie schickt).
        // Die 401 traegt die ID der Anfrage (JSON-RPC 2.0, Abschnitt 5): nur so
        // ordnet ein Client sie seinem Aufruf zu (Mystery-Shopper 12/2026: "id":null
        // statt "id":3). Dafuer wird der Rumpf hoechstens MAX_RUMPF_OHNE_ANMELDUNG
        // gross gelesen; ist er zu gross oder kaputt, bleibt es bei 401 mit id null.
        if (bearer.art === 'fehlt' && req.method !== 'OPTIONS') {
          const anfrageId = await leseAnfrageId(req);
          return abweisen(res, 401, ANLEITUNG_OHNE_KOPF, undefined, ANMELDUNG_ERFORDERLICH, anfrageId);
        }
        // Instanzwahl: Kopf X-Cachly-Instance, sonst Pfad /mcp/<uuid>, sonst
        // ?instance= / ?instance_id=. Erst NACH der Anmeldung oben: ohne Kopf
        // bleibt es bei 401, auch mit Instanz in der URL. Ob der Schluessel die
        // Instanz oeffnen darf, entscheidet weiter die API (zugang.loese).
        const wahl = waehleRemoteInstanz({
          kopf: req.headers['x-cachly-instance'],
          pfadSegment: mcpPfad.segment,
          suche: url.searchParams,
        });
        if (wahl.art === 'abgelehnt') return abweisen(res, 400, instanzWahlFehlerText(wahl.quelle), undefined, undefined, await leseAnfrageId(req));
        const gewaehlt = wahl.art === 'ok' ? wahl.instanzId : undefined;
        /** API weg oder Zugang abgelehnt: Status, Retry-After und die ID der Anfrage. */
        const zugangGescheitert = async (err: unknown): Promise<void> => {
          const id = await leseAnfrageId(req);
          if (err instanceof ZugangAbgelehnt) {
            return abweisen(res, err.httpStatus, err.message, err.retryAfterS ?? (err.httpStatus === 502 ? 5 : undefined), undefined, id);
          }
          return abweisen(res, 502, 'The cachly API is not reachable right now. Please try again in a moment.', 5, undefined, id);
        };

        // ── 2. Mit Schluessel: die API sagt, welche Instanz er oeffnen darf. ──
        let kontext: ReturnType<typeof baueKontext> | undefined;
        if (bearer.art === 'ok') {
          try {
            const instanzId = await zugang.loese(bearer.schluessel, gewaehlt, aufrufer);
            kontext = baueKontext(bearer.schluessel, instanzId);
          } catch (err) {
            return zugangGescheitert(err);
          }
        }
        // ── 2b. Mit Zugangstoken: erst hier pruefen (Unterschrift, Zielgruppe, Ablauf),
        //        dann fragt die API mit DEMSELBEN Token, welche Instanz es oeffnet. ──
        if (bearer.art === 'jwt') {
          try {
            const a = await jwtPruefer.pruefe(bearer.token);
            const instanzId = await zugang.loese(bearer.token, gewaehlt, aufrufer, { anmeldung: true, bisMs: a.bisMs });
            kontext = baueKontext(bearer.token, instanzId, a.sub);
          } catch (err) {
            if (err instanceof TokenAbgelehnt) {
              const id = await leseAnfrageId(req);
              return err.grund === 'jwks-fehlt'
                ? abweisen(res, 502, err.message, 5, undefined, id)
                : abweisen(res, 401, err.message, undefined, undefined, id);
            }
            return zugangGescheitert(err);
          }
        }

        // Aus welchem Projekt der Aufruf kommt, sagt nur der Kopf (server-bereich.ts).
        const projekt = leseProjektKopf(req.headers);
        if (kontext && projekt) kontext = { ...kontext, projekt };

        // ── 2c. GET: hier gibt es keinen eigenen Ereignisstrom. ──
        // Der Server ist zustandslos, jede Antwort kommt auf ihrem POST. Bis
        // 23.12.2026 oeffnete GET trotzdem einen Strom, der nie etwas lieferte: er
        // hielt je Client einen Server im Speicher, bis ein Proxy ihn beendete, und
        // der Client verband sich danach von vorn.
        // 405 ist die Antwort der Spezifikation; Clients arbeiten dann nur mit POST.
        if (req.method === 'GET') {
          res.setHeader('Allow', 'POST, DELETE, OPTIONS');
          return abweisen(res, 405, 'This server has no separate event stream (GET). Send every request with POST; the answer comes on the same connection.');
        }

        // ── 3. Die Anfrage laeuft IM Kontext: alles, was sie startet, erbt ihn. ──
        const bediene = async (): Promise<void> => {
          // ── Neue Epoche (2026-07-28): erkennbar am Kopf MCP-Protocol-Version,
          //    den jeder neue Client bei JEDEM POST setzt. Ohne diesen Kopf laeuft
          //    alles wie bisher ueber das SDK. Die Anmeldung oben gilt fuer beide.
          if (istNeueHttpAnfrage(req.method, req.headers['mcp-protocol-version'])) {
            let rumpf: unknown;
            const roh = await leseRumpf(req, MAX_RUMPF_OHNE_ANMELDUNG);
            if (roh === undefined) {
              return rumpfFehler(res, 413, -32600, 'Request too large');
            }
            try {
              rumpf = zieheGerade(leseJson(roh));
            } catch {
              return rumpfFehler(res, 400, -32700, 'Parse error: Invalid JSON');
            }
            // Schliesst der Client die Verbindung vor der Antwort, ist das der Abbruch.
            const abbruch = new AbortController();
            lauf.beende = () => abweisen(res, 503, NEUSTART_TEXT, 1, undefined, anfrageIdAus(rumpf));
            res.on('close', () => { if (!res.writableEnded) abbruch.abort(); });
            try {
              const a = await bedieneNeueHttpAnfrage({
                rumpf,
                koepfe: {
                  version: req.headers['mcp-protocol-version'],
                  methode: req.headers['mcp-method'],
                  name: req.headers['mcp-name'],
                },
                baueServer: makeServer,
                einstellung: EPOCHEN,
                abbruch: abbruch.signal,
              });
              if (res.headersSent || res.destroyed) return;
              res.writeHead(a.status, a.koepfe);
              res.end(a.rumpf);
            } catch (err) {
              process.stderr.write(`cachly-mcp HTTP (2026-07-28): ${(err as Error).message}\n`);
              if (!res.headersSent) {
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32603, message: (err as Error).message || 'The cachly MCP server could not process this request (protocol 2026-07-28).' }, id: anfrageIdAus(rumpf) }));
              }
            }
            return;
          }
          // Den Rumpf lesen WIR, mit Grenze: das SDK liest ihn unbegrenzt in den
          // Speicher. Ein einziger Rumpf von 45 MB beendete den Prozess fuer alle
          // Nutzer (Audit 12/2026). Falscher Content-Type: 415 kommt weiter vom SDK,
          // ohne dass es den Rumpf liest.
          let gelesen: unknown;
          if (req.method === 'POST' && String(req.headers['content-type'] ?? '').includes('application/json')) {
            const roh = await leseRumpf(req, MAX_RUMPF_OHNE_ANMELDUNG);
            if (roh === undefined) return rumpfFehler(res, 413, -32600, 'Request too large');
            try {
              gelesen = leseJson(roh);
            } catch {
              return rumpfFehler(res, 400, -32700, 'Parse error: Invalid JSON');
            }
            // Ein Stapel startet alle Aufrufe zugleich; 4 MB fassen Zehntausende.
            if (Array.isArray(gelesen) && gelesen.length > MAX_STAPEL) {
              return rumpfFehler(res, 400, -32600, `Batch too large (at most ${MAX_STAPEL} messages)`);
            }
            if (Array.isArray(gelesen)) {
              // Das SDK fuehrt die Antworten nach ID: von zwei gleichen kaeme nur eine an.
              const doppelt = doppelteId(gelesen);
              if (doppelt !== undefined) return rumpfFehler(res, 400, -32600, `Invalid Request: the id ${JSON.stringify(doppelt)} appears twice in one batch`);
              gelesen = gelesen.map(zieheGerade);
            } else {
              const rahmen = pruefeRahmen(gelesen);
              if (rahmen.art === 'ablehnen') {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify(rahmen.antwort));
                return;
              }
              if (rahmen.art === 'gut') gelesen = rahmen.nachricht;
            }
          }
          // JEDE Anfrage bekommt einen eigenen Server samt Transport.
          //
          // Vorher gab es genau einen, beim Start erzeugt. Ein MCP-Server laesst
          // sich aber nur EINMAL initialisieren — der erste Aufruf nach dem Start
          // ging durch, jeder weitere endete mit 500 und leerem Rumpf. Siehe die
          // Begruendung bei makeServer().
          const s = makeServer();
          // Accept-Kopf tolerant lesen: Clients, die nur application/json (oder gar
          // nichts) senden, bekamen 406. Dann antwortet der Transport mit einfachem JSON.
          const accept = normalisiereAccept(req.method, req.headers.accept);
          if (accept.aendern) setzeAccept(req, accept.accept);
          const t = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: accept.nurJson });
          // Muss der Prozess gehen, bekommt jede noch offene Anfrage ihre Antwort auf
          // dem eigenen Strom. send() des SDK schreibt sie als SSE oder JSON und
          // schliesst danach; schon beantwortete IDs lehnt es ab.
          const ids = (Array.isArray(gelesen) ? gelesen : [gelesen]).filter((m) => typeof m?.method === 'string').map(anfrageIdAus).filter((id) => id !== null);
          lauf.beende = () => Promise.allSettled(ids.map((id) => t.send({ jsonrpc: '2.0', id, error: { code: -32000, message: NEUSTART_TEXT } })));
          // Aufraeumen, sobald die Antwort durch ist — sonst haelt jede Anfrage
          // ihren Server fest und der Speicher waechst mit jedem Aufruf.
          res.on('close', () => {
            t.close().catch(() => undefined);
            s.close().catch(() => undefined);
          });
          try {
            await s.connect(t);
            await t.handleRequest(req, res, gelesen);
          } catch (err) {
            // Ein Fehler ohne Text war genau das Problem, das hier behoben wird.
            // Nur die Meldung, nie die Anfrage: in ihr steht der Schluessel.
            process.stderr.write(`cachly-mcp HTTP: ${(err as Error).message}\n`);
            if (!res.headersSent) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32603, message: (err as Error).message || 'The cachly MCP server could not process this request.' }, id: anfrageIdAus(gelesen) }));
            }
          }
        };
        await (kontext ? imMandant(kontext, bediene) : bediene());
      }).catch(() => {
        // Der Client ist mitten im Rumpf weg (leseRumpf wirft). Ohne diesen Fang war
        // das eine unbehandelte Ausnahme je Abbruch, auch ohne Anmeldung.
        if (!res.headersSent && !res.destroyed) { res.writeHead(400); res.end(); }
      });
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });
  httpServer.keepAliveTimeout = KEEP_ALIVE_MS;
  _httpAbgang = async () => {
    if (!abgang.laeuft) process.stderr.write(`cachly-mcp HTTP: Abgang, ${abgang.offen} offene Anfragen werden fertig\n`);
    const abgebrochen = await abgang.gehe(httpServer);
    if (abgebrochen) schreibeStderr(`[cachly-mcp] shutdown: ${abgebrochen} request(s) not finished in time\n`);
  };
  starteSelbstheilung({
    knapp: () => speicherKnapp(undefined, HEILUNG_SCHWELLE),
    heile: () => {
      process.stderr.write('cachly-mcp HTTP: Heap dauerhaft voll, geordneter Neustart statt Absturz\n');
      void abgang.gehe(httpServer).finally(() => process.exit(1));
    },
  });
  httpServer.listen(httpPort, () => {
    process.stderr.write(`cachly-mcp HTTP server listening on :${httpPort}\n`);
  });
} else {
  // ── stdio mode (default for local editor use) ───────────────────────────
  richteStufe2Ein();
  // Beide Protokoll-Epochen auf einer Leitung (zwei-epochen.ts): alte
  // Nachrichten gehen unveraendert an das SDK, neue (2026-07-28) werden
  // erkannt, server/discover beantwortet und die Antworten nachgestempelt.
  const transport = new ZweiEpochenTransport(new StdioTransport(), EPOCHEN);
  zeitpunkt('start: Module geladen, stdio verbinden');
  await server.connect(transport);

  // Der Server stirbt mit seiner Session (Karte xm54lkjujmyi, 31.08.2026):
  // drei verwaiste Server, je ~26.700 CPU-Sekunden in 7,4 h — ein Kern pro
  // Waise, dauerhaft. Das SDK hoert auf stdin nur 'data'/'error'; endet der
  // Client, erfaehrt der Server es nie. Deshalb hier: derselbe geordnete
  // Abgang wie bei SIGTERM, sobald stdin endet, bricht oder schliesst —
  // auf Windows schickt beim Fenster-Schliessen niemand ein Signal, die
  // sterbende stdin-Pipe ist das einzige Lebenszeichen, das wir bekommen.
  // NUR im echten Serve-Betrieb (kein CLI-Befehl in argv). Die CLI-Befehle
  // (tool-specs, badge, doctor …) laufen mit stdin=EOF und beenden sich
  // selbst im stdout-Flush-Callback — ein stdin-Ende-Abgang exitete hier
  // DAZWISCHEN und schnitt den JSON-Dump ab. Beleg 31.08.2026: der
  // Drift-Guard fiel auf main ("Expected property name … at position
  // 291823"), weil tool-spec-snapshots genau so rendert.
  const cliBefehl = typeof process.argv[2] === 'string' && !process.argv[2].startsWith('-');
  if (!cliBefehl) {
    _startwissenErlaubt = true;
    // Die erste Antwort eines leeren Brains zeigt die letzten Commits des
    // Projekts (leeres-brain.ts) — nur hier, wo der Ordner der des Nutzers ist.
    setzeCommitQuelle(() => projektCommits(projektOrdnerVomClient));
    beobachteHookKonto();
    starteBrandWachhund();
    beiStdinEnde(process.stdin, (grund) => {
      schreibeStderr(`[cachly-mcp] ${grund} — session over, server exits too\n`);
      // Spaetestens nach 5 s ist Schluss, auch wenn session_end oder ein
      // Redis-quit am Netz haengt: niemand wartet mehr auf diesen Prozess.
      setTimeout(() => process.exit(0), 5_000).unref();
      void (async () => {
        await autoEndSession().catch(() => undefined);
        for (const client of alleVerbindungen()) await client.quit().catch(() => undefined);
        // Schliesst der Editor gleich nach dem ersten Aufruf, ging first_call_success sonst fuer
        // immer verloren: der Merker auf der Platte steht schon, ein zweiter Start meldet nichts nach.
        await _offeneMeldungen.abwarten();
        process.exit(0);
      })();
    }, process.stdout);
  }
}

notify('cachly', 'startup', { version: CURRENT_VERSION, mode: istMehrmandant() ? 'http' : 'stdio' }).catch(() => undefined);

