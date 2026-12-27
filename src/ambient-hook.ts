// Der eine Hook-Lauf — fuer das Plugin, fuer die Projekt-Hooks und fuer
// `cachly ambient-recall`.
//
// ── Warum (11.10.2026) ────────────────────────────────────────────────────
//
// Bis heute rief jeder Hook `npx @cachly-dev/mcp-server@latest ambient-recall`.
// Gemessen auf einem Windows-Laptop: npx allein 3,7 bis 4,1 s warm und 14 bis
// 16 s kalt, der ganze Prompt-Hook 7,7 s warm und 17,1 s kalt — bei einer
// Grenze von 10 s. `@latest` fragt die Registry bei jedem Prompt.
//
// Jetzt buendelt `scripts/plugin-hooks-schreiben.mjs` diese Datei (ueber
// ambient-hook-start.ts) zu EINER Datei ohne node_modules:
// hooks/cachly-ambient-einblendung.mjs. Das Plugin ruft sie direkt mit
// `node`, die Projekt-Hooks laden sie aus .claude/hooks/. Kein npx mehr.
// `cachly ambient-recall` (index.ts) ruft dieselbe Funktion; aeltere
// Projekt-Hooks, die noch npx nehmen, bekommen also dasselbe Verhalten.
//
// Was ein Lauf tut:
//   1. Plugin-Lauf (`--plugin`): Hat das Projekt fuer dieses Ereignis schon
//      einen cachly-ambient-Hook, tritt das Plugin zurueck (nie doppelt).
//   2. Stop: Schreibbeleg zuerst — er braucht keinen Schluessel.
//   3. Schluessel und Instanz suchen (hook-zugang.ts). Fehlt eins: nichts.
//   4. Stop: Auto-Lernen ueber REST. Sonst: Einblendung (einblendung.ts).
// Jeder Fehler endet still mit Exit 0 — ein Hook blockiert nie den Zug.
//
// Cursor (11.10.2026): Mit `--cursor` oder einer Nutzlast mit `cursor_version`
// laeuft derselbe Weg ueber cursor-hook.ts — Cursors Eingabe wird auf die
// Claude-Nutzlast abgebildet, die Antwort in Cursors Format zurueckgegeben.
//
// VS Code mit Copilot (`--copilot`), Codex CLI (`--codex`), Gemini CLI
// (`--gemini`) und Grok Build (`--grok`) gehen genauso: copilot-hook.ts,
// codex-hook.ts, gemini-hook.ts, grok-hook.ts bilden nur Eingabe und Antwort ab;
// gerechnet wird hier.

import { basename } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { parseHookPayload, runEinblendung, stopLernanfrage, stopObservation } from './ambient-cli.js';
import { stopAntwort } from './schreibbeleg.js';
import { lernRueckfrage, lernRueckfrageOhneProtokoll, merkeSitzungsstart, autoLernenAus, lernaufrufImProtokollEnde, frageIstFrisch, meldeAutoLernen } from './lern-rueckfrage.js';
import { bestandIstFrisch, bestandPfad, holeBestand, hookAusgabe, NEBENLAUF_ABRUF_MS, starteNebenlauf } from './einblendung.js';
import { STARTWISSEN_IMPORT, hookImportFuerAuftrag, importiereStartwissen } from './startwissen-hook.js';
import { belohnungMelden } from './lernen.js';
import { appendLedgerEntry, reportLedgerEntry } from './ambient-ledger.js';
import {
  copilotHatHook,
  cursorHatHook,
  grokHatHook,
  findeInstanz,
  findePostfachName,
  findePostfachWecken,
  findeSchluessel,
  hookUmfeld,
  opencodeAbgeschaltet,
  pluginVersion,
  projektHatHook,
  type HookUmfeld,
} from './hook-zugang.js';
import { ermittleProjektIdentitaet, projektHeader } from './projekt-id.js';
import { ABKUEHLUNG_HOOK_MS, schreibeAuftrag, sichereKonto, startwissenEingeschaltet } from './konto-anlegen.js';
import { istInstanzKennung, sofortTestHinweis } from './zugang.js';
import {
  CURSOR_FLAG,
  cursorEreignis,
  cursorHookAntwort,
  cursorLeer,
  istCursorNutzlast,
  type CursorNutzlast,
} from './cursor-hook.js';
import {
  COPILOT_FLAG,
  copilotEreignis,
  copilotHookAntwort,
  istFremdeLaufzeit,
  type CopilotNutzlast,
} from './copilot-hook.js';
import { CODEX_FLAG, CODEX_STOP_ANTWORT, codexEreignis, codexHookAntwort, type CodexNutzlast } from './codex-hook.js';
import { GEMINI_FLAG, geminiEreignis, geminiHookAntwort, type GeminiNutzlast } from './gemini-hook.js';
import {
  ANTIGRAVITY_FLAG,
  antigravityEreignis,
  antigravityHookAntwort,
  antigravityZusatzEreignis,
  antigravityWurzel,
  raeumeAblagen,
  type AntigravityNutzlast,
} from './antigravity-hook.js';
import { GROK_FLAG, GROK_LEER, grokHookAntwort, type GrokNutzlast } from './grok-hook.js';
import { vorCompactSichern } from './vor-compact.js';
import { ANKER_ALLE_EINGABEN, baueAnker, type Anker } from './anker.js';
import { hookOrt, leseZettel, nimmEingabe, nimmProtokoll, raeumeZettel, schreibeZettel } from './merkzettel.js';
import { abgeschaltet } from './schalter.js';
import { loeseInstanzRechtzeitig } from './hook-instanz.js';
import { WACHE_ABRUF_MS, bashWache } from './bash-wache.js';
import { selbstbewertungOrdner, selbstbewertungEinstellungen, selbstbewertungVerarbeite } from './selbstbewertung.js';
import { guardrailHook } from './plugins/guardrails/hook.js';
import { holeWissensVorrat, raeumeWissensVorraete } from './wissenssuche.js';
import { meldeKopf } from './melde-weg.js';

export const STANDARD_API_URL = 'https://api.cachly.dev';

/**
 * So lange darf der SessionStart-Hook hoechstens am Konto arbeiten (Warten auf
 * eine Sperre und die Anfrage zusammen). Der Sofort-Test brauchte in der Probe
 * 0,42 s (ruhige Maschine). Unter Last — der MCP-Server startet gleichzeitig
 * per npx — brauchte der Hook schon ein Mehrfaches; drei Sekunden rissen in
 * einem Lauf. Die Grenze des Hooks liegt bei 30 s (EVENT_TIMEOUTS), die harte
 * Gesamtfrist bei 25 s (HOOK_FRIST_MS). Scheitert das Anlegen, bleibt es beim
 * Weg ueber den ersten Werkzeugaufruf.
 */
export const KONTO_FRIST_MS = 5_000;

/** Unterbefehl, mit dem der Hook seinen Bestand im Hintergrund auffrischt. */
export const AUFFRISCHEN = 'ambient-auffrischen';

/** Steht im Kontext, wenn beim Sitzungsstart nichts geladen war. Stille saehe aus wie "keine Regeln". */
export const NICHT_GELADEN_HINWEIS =
  '[cachly] The Brain did not answer in time, so no rules or lessons are loaded yet. They keep loading in the background. '
  + 'Call session_start before you rely on team rules.';

const EREIGNISSE = new Set(['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'Stop', 'PreCompact', 'PostToolUse', 'PostToolUseFailure']);

export interface HookAufruf {
  /** Argumente nach dem Skript: `[<Ereignis>] [--plugin]`. */
  args: string[];
  /** Die Hook-Nutzlast von stdin. */
  raw: string;
  umfeld: HookUmfeld;
  apiUrl: string;
  /** Skript, das `node <selbst> ambient-auffrischen` startet (Bestand im Hintergrund). */
  selbst?: string;
  fetchFn?: typeof fetch;
  /** Nur Tests: Instanz nicht gegen die API pruefen/aufloesen. */
  keineInstanzAufloesung?: boolean;
  /** Zeitpunkt (ms), zu dem die Antwort spaetestens stehen muss (hookHauptlauf). */
  bis?: number;
  /**
   * Welcher Editor den Hook startet. Wird beim ersten Aufruf aus Schalter und
   * Nutzlast bestimmt und reist mit, wenn ein Editor-Lauf mit einer
   * Claude-Nutzlast zurueckkehrt (dort fehlt der Schalter).
   */
  editor?: string;
  /** Nur Tests. */
  einblenden?: typeof runEinblendung;
  /** Nur Tests: Ordner der Cursor-Ablage (cursor-hook.ts). */
  cursorAblage?: string;
  /** Nur Tests: Ordner der Copilot-CLI-Ablage (copilot-hook.ts). */
  copilotAblage?: string;
  /** Nur Tests: startet den Nebenlauf des Start-Imports (einblendung.ts starteNebenlauf). */
  nebenlauf?: typeof starteNebenlauf;
}

/**
 * Cursor-Lauf. Zwei Wege hierher:
 *   • `--cursor`: der Hook aus .cursor/hooks.json — er bedient sessionStart,
 *     beforeSubmitPrompt und postToolUse.
 *   • Nutzlast mit `cursor_version` ohne `--cursor`: ein Claude-Hook, den
 *     Cursor aus .claude/settings.json mitlaeuft. Hat das Projekt den
 *     Cursor-Hook, tritt er ganz zurueck (nie doppelt). Sonst bedient er nur
 *     das Briefing: ohne postToolUse kaeme eine Prompt-Einblendung nie an, und
 *     Cursor wartete vor jedem Prompt umsonst.
 */
async function cursorLauf(a: HookAufruf, payload: CursorNutzlast | null): Promise<string> {
  const eigenerHook = a.args.includes(CURSOR_FLAG);
  if (!eigenerHook) {
    if (cursorEreignis(payload, a.args) !== 'sessionStart' || cursorHatHook(a.umfeld)) return '';
  }
  const plugin = a.args.filter((x) => x === '--plugin');
  // Mehrere Projekte in einem Fenster: alle gehoeren dazu (projekt-bereich.ts).
  if (payload?.workspace_roots?.[1]) a.umfeld.env.CACHLY_PROJEKT_AUCH ??= payload.workspace_roots.map((o) => basename(o)).join();
  return cursorHookAntwort({
    payload,
    args: a.args,
    claudeLauf: (raw, claudeEreignis) => hookAntwort({ ...a, raw, args: [claudeEreignis, ...plugin] }),
    ablageOrdner: a.cursorAblage,
  });
}

/**
 * Die Laeufe der Editoren mit eigenem Hook-Format (`--copilot`, `--codex`,
 * `--gemini`, `--grok`). Jeder bildet nur Eingabe und Antwort ab und rechnet ueber
 * `hookAntwort` mit einer Claude-Nutzlast. null = kein solcher Lauf.
 */
function editorLauf(a: HookAufruf, payload: unknown): Promise<string> | null {
  const claudeLauf = (raw: string, claudeEreignis: string) => hookAntwort({ ...a, raw, args: [claudeEreignis] });
  if (a.args.includes(COPILOT_FLAG)) {
    return copilotHookAntwort({ payload: payload as CopilotNutzlast | null, args: a.args, claudeLauf, ablageOrdner: a.copilotAblage });
  }
  if (a.args.includes(CODEX_FLAG)) return codexHookAntwort({ payload: payload as CodexNutzlast | null, args: a.args, claudeLauf });
  if (a.args.includes(GEMINI_FLAG)) return geminiHookAntwort({ payload: payload as GeminiNutzlast | null, args: a.args, claudeLauf });
  if (a.args.includes(ANTIGRAVITY_FLAG)) return antigravityHookAntwort({ payload: payload as AntigravityNutzlast | null, args: a.args, claudeLauf });
  if (a.args.includes(GROK_FLAG)) return grokHookAntwort({ payload: payload as GrokNutzlast | null, args: a.args, claudeLauf, env: a.umfeld.env });
  return null;
}

/** Schalter des OpenCode-Plugins (opencode-plugin.ts). Es schickt eine Claude-Nutzlast. */
export const OPENCODE_FLAG = '--opencode';

/** Der Editor aus Schalter und Nutzlast — fuer das Protokoll des Lernens (lernen.ts). */
export function editorVon(args: string[], payload: unknown): string {
  if (args.includes(CURSOR_FLAG) || istCursorNutzlast(payload)) return 'cursor';
  if (args.includes(COPILOT_FLAG)) return 'copilot';
  if (args.includes(CODEX_FLAG)) return 'codex';
  if (args.includes(GEMINI_FLAG)) return 'gemini';
  if (args.includes(ANTIGRAVITY_FLAG)) return 'antigravity';
  if (args.includes(GROK_FLAG)) return 'grok';
  if (args.includes(OPENCODE_FLAG)) return 'opencode';
  if (istFremdeLaufzeit(payload)) return 'vscode';
  return 'claude';
}

/**
 * Legt fuer eine frische Plugin-Installation das Konto an — ueber dieselbe
 * Funktion wie der MCP-Server (konto-anlegen.ts: Sperre, ein Konto, nie zwei).
 *
 *   angelegt  -> Schluessel + Instanz stehen in ~/.cachly/credentials.json,
 *                ein Nebenlauf importiert die Lektionen ueber die API
 *                (startwissen-hook.ts) und hinterlaesst danach dem MCP-Server
 *                den Auftrag, und der Assistent bekommt den Hinweis, dem Nutzer
 *                einmal zu sagen, dass ein Test-Brain entstanden ist. Startet
 *                der Nebenlauf nicht, geht der Auftrag sofort an den Server,
 *                der dann selbst importiert (wie bis zum 13.10.2026).
 *   vorhanden -> ein anderer Prozess war schneller (z. B. der MCP-Server):
 *                weiter wie mit jedem Schluessel, ohne Hinweis und ohne Auftrag.
 *   sonst     -> null. Der Hook bleibt still; der MCP-Server versucht es beim
 *                ersten Werkzeugaufruf, wie bisher.
 *
 * Herkunft im User-Agent wie beim Server: das Plugin setzt dort CACHLY_QUELLE.
 */
const ANMELDUNG_NOETIG_HINWEIS =
  '[cachly] Not signed in yet (instant trial is disabled on this server). '
  + 'Tell the user once in 2 short lines how to finish setup: run `npx -y @cachly-dev/mcp-server@latest autopilot` '
  + 'in the terminal, or call any cachly MCP tool (for example `session_start`) to open browser sign-in.';

async function legeKontoAn(a: HookAufruf): Promise<{ apiKey: string; instanzId?: string; hinweis: string; anmeldungNoetig?: boolean } | null> {
  const ergebnis = await sichereKonto({
    apiUrl: a.apiUrl,
    version: pluginVersion(a.umfeld),
    home: a.umfeld.heim,
    env: { ...a.umfeld.env, CACHLY_QUELLE: 'claude-code-plugin' },
    fristMs: KONTO_FRIST_MS,
    anfrageMs: KONTO_FRIST_MS,
    abkuehlungMs: ABKUEHLUNG_HOOK_MS,
    holen: a.fetchFn,
  });
  if (ergebnis.art === 'vorhanden') return { apiKey: ergebnis.apiKey, instanzId: ergebnis.instanzId, hinweis: '' };
  if (ergebnis.art === 'gescheitert' && ergebnis.grund === 'anmeldung-noetig') {
    return { apiKey: '', hinweis: ANMELDUNG_NOETIG_HINWEIS, anmeldungNoetig: true };
  }
  if (ergebnis.art !== 'angelegt') return null;
  if (startwissenEingeschaltet(a.umfeld.env)) {
    const cfg = { apiUrl: a.apiUrl, jwt: ergebnis.test.apiKey, instanceId: ergebnis.test.instanzId };
    const gestartet = a.selbst
      ? (a.nebenlauf ?? starteNebenlauf)(cfg, [a.selbst, STARTWISSEN_IMPORT, a.umfeld.projekt], {
        zweck: STARTWISSEN_IMPORT,
        ordner: tmpdir(),
      })
      : false;
    if (!gestartet) {
      schreibeAuftrag({ instanzId: ergebnis.test.instanzId, projekt: a.umfeld.projekt }, { home: a.umfeld.heim });
    }
  }
  return { apiKey: ergebnis.test.apiKey, instanzId: ergebnis.test.instanzId, hinweis: sofortTestHinweis(ergebnis.test) };
}

/** Haengt den Hinweis VOR den Inhalt der SessionStart-Antwort (oder macht ihn zur Antwort). Leer = unveraendert. */
function mitHinweis(ausgabe: string, hinweis: string): string {
  const kopf = hinweis.replace(/^\s+/, '');
  if (!kopf) return ausgabe;
  if (!ausgabe) return hookAusgabe('SessionStart', kopf);
  try {
    const j = JSON.parse(ausgabe) as { hookSpecificOutput?: { additionalContext?: unknown } };
    const kontext = j.hookSpecificOutput?.additionalContext;
    if (!j.hookSpecificOutput || typeof kontext !== 'string') return ausgabe;
    j.hookSpecificOutput.additionalContext = `${kopf}\n\n${kontext}`;
    return JSON.stringify(j);
  } catch {
    return ausgabe;
  }
}

/** Was der Hook auf stdout schreibt — oder '' (nichts). Wirft nie. */
export async function hookAntwort(aufruf: HookAufruf): Promise<string> {
  try {
    const payload = parseHookPayload(aufruf.raw);
    const a: HookAufruf = { ...aufruf, editor: aufruf.editor ?? editorVon(aufruf.args, payload) };
    // Antigravity startet den Hook in `<projekt>/.agents`; die Wurzel steht in der Nutzlast.
    // Sie gilt fuer den ganzen Lauf (Zugang, Projekt-Dateien), und Antigravitys eigene
    // MCP-Konfiguration kommt vor ~/.cachly/credentials.json (hook-zugang.ts).
    if (a.editor === 'antigravity') {
      a.umfeld = { ...a.umfeld, antigravity: true, projekt: antigravityWurzel(payload as AntigravityNutzlast | null) };
    }
    if (a.args.includes(OPENCODE_FLAG)) {
      a.umfeld = { ...a.umfeld, opencode: true };
      if (opencodeAbgeschaltet(a.umfeld)) return '';
    }
    if (a.args.includes(CURSOR_FLAG) || istCursorNutzlast(payload)) {
      return await cursorLauf(a, payload as CursorNutzlast | null);
    }
    const editor = editorLauf(a, payload);
    if (editor) return await editor;
    // Grok Build fuehrt auch Claude-Hooks aus (.claude/settings.json, Plugin) und
    // setzt dabei GROK_HOOK_EVENT. Hat das Projekt den eigenen Grok-Hook
    // (.grok/hooks/cachly.json), tritt der Claude-Hook ganz zurueck: vor jedem
    // Netz. Sonst bliebe alles wie bisher. Der Grok-Lauf selbst rechnet ueber
    // hookAntwort mit editor 'grok' und ist ausgenommen.
    if (a.umfeld.env.GROK_HOOK_EVENT && a.editor !== 'grok' && grokHatHook(a.umfeld)) return '';
    const ereignis = payload?.hook_event_name
      ?? a.args.find((x) => EREIGNISSE.has(x))
      ?? a.umfeld.env.CACHLY_HOOK_EVENT
      ?? '';
    // Ein Claude-Hook, den VS Code oder Copilot CLI aus .claude/settings.json
    // mitlaeuft (erkennbar an `timestamp`, copilot-hook.ts): vor Werkzeugen und
    // am Ende nie (VS Code achtet dort nicht auf den Matcher, das Protokoll hat
    // ein anderes Format); Briefing und Prompt nur, solange das Projekt den
    // eigenen Hook in .github/hooks/ nicht hat — sonst kaeme alles doppelt.
    if (istFremdeLaufzeit(payload)) {
      if (ereignis !== 'SessionStart' && ereignis !== 'UserPromptSubmit') return '';
      if (copilotHatHook(a.umfeld)) return '';
    }
    if (a.args.includes('--plugin') && ereignis && projektHatHook(ereignis, a.umfeld)) return '';

    // Guardrails (opt-in, plugins/guardrails): PreToolUse vor Bash. Aus = ''
    // in der ersten Zeile. Nur Claude Code; lokal, ohne Netz; Fehler = erlaubt.
    if (ereignis === 'PreToolUse' && payload?.tool_name === 'Bash') {
      if (a.editor !== 'claude') return '';
      return guardrailHook(payload as never, { env: a.umfeld.env, instanzId: findeInstanz(a.umfeld) });
    }

    // Bash-Wache (16.12.2026, bash-wache.ts): nur Claude Code, nur Bash. Ein
    // Fehlschlag wird lokal gemerkt; erst der Erfolg desselben Befehls fragt
    // nach dem Schluessel und schickt EINE Lektion. Nie eine Ausgabe.
    if (ereignis === 'PostToolUse' || ereignis === 'PostToolUseFailure') {
      // Selbstbewertung (selbstbewertung.ts, opt-in, Standard AUS): nur Dateien, nie Netz, nie Ausgabe.
      if (a.editor === 'claude' && payload) {
        const sbOrdner = selbstbewertungOrdner(a.umfeld.heim);
        const sbEin = selbstbewertungEinstellungen(a.umfeld.env, sbOrdner);
        const sbInst = sbEin.aktiv ? findeInstanz(a.umfeld) : null;
        if (sbInst) selbstbewertungVerarbeite(payload as never, { instanz: sbInst, ordner: sbOrdner, einstellungen: sbEin });
      }
      if (a.editor !== 'claude' || payload?.tool_name !== 'Bash') return '';
      const lern = bashWache(payload, a.umfeld.heim);
      if (!lern) return '';
      const jwtB = findeSchluessel(a.umfeld);
      const instB = findeInstanz(a.umfeld);
      if (!jwtB || !instB) return '';
      await (a.fetchFn ?? fetch)(`${a.apiUrl}/api/v1/instances/${instB}/learn`, {
        method: 'POST',
        headers: { ...meldeKopf(jwtB), ...projektHeader(ermittleProjektIdentitaet(a.umfeld.projekt)) },
        body: JSON.stringify(lern),
        signal: AbortSignal.timeout(WACHE_ABRUF_MS),
      }).catch(() => undefined);
      return '';
    }

    // Vor dem Verdichten (16.12.2026, vor-compact.ts): lokal sichern ohne
    // Schluessel, mit Schluessel zusaetzlich an /context. Gesamtfrist 1,5 s.
    if (ereignis === 'PreCompact') {
      if (a.editor !== 'claude' || !payload) return '';
      const jwtC = findeSchluessel(a.umfeld);
      const instC = findeInstanz(a.umfeld);
      return await vorCompactSichern({
        payload,
        heim: a.umfeld.heim,
        projekt: a.umfeld.projekt,
        cfg: jwtC && instC ? { apiUrl: a.apiUrl, jwt: jwtC, instanceId: instC } : null,
        kopf: projektHeader(ermittleProjektIdentitaet(a.umfeld.projekt)),
        env: a.umfeld.env,
        fetchFn: a.fetchFn,
      });
    }

    const wache = sitzungsWache(a, ereignis, payload);

    // Schreibbeleg (07.10.2026): braucht keinen Schluessel, nur das Protokoll
    // des Zugs. Behauptet die Antwort eine Speicherung ohne erfolgreichen
    // Schreibaufruf, geht sie einmal zurueck — und es wird nichts gelernt.
    let zeilen: string[] | null = null;
    if (ereignis === 'Stop' && payload?.transcript_path) {
      try {
        zeilen = readFileSync(payload.transcript_path, 'utf-8').split('\n');
        const block = stopAntwort(zeilen, payload.stop_hook_active === true);
        if (block) return block;
      } catch {
        // Protokoll nicht lesbar → keine Pruefung, nie den Zug blockieren
      }
    }

    let jwt = findeSchluessel(a.umfeld);
    let instanceId = findeInstanz(a.umfeld);

    // Frische Installation (12.10.2026): kein Schluessel, SessionStart, als
    // Plugin installiert. Das Konto entsteht JETZT, nicht erst beim ersten
    // Werkzeugaufruf des Modells — sonst bekommt der Nutzer im ersten Prompt
    // nichts, und der Start-Import beginnt nie, wenn kein Werkzeug gerufen wird.
    let kontoHinweis = '';
    if (!jwt && ereignis === 'SessionStart' && a.args.includes('--plugin') && !istInstanzKennung(instanceId)) {
      const konto = await legeKontoAn(a);
      if (konto?.anmeldungNoetig) {
        return hookAusgabe('SessionStart', [wache.ohneBrain(), konto.hinweis].filter(Boolean).join('\n\n'));
      }
      if (konto) {
        jwt = konto.apiKey;
        instanceId = konto.instanzId ?? instanceId;
        kontoHinweis = konto.hinweis;
      }
    }
    // Lazy-Load-Clients: Instanz fehlt oder gehoert nicht zum Schluessel → die des Schluessels (hook-instanz.ts).
    // Hoechstens die halbe Restzeit: die andere Haelfte gehoert der Einblendung.
    if (jwt && !a.keineInstanzAufloesung) {
      instanceId = await loeseInstanzRechtzeitig({ apiUrl: a.apiUrl, jwt, instanceId, fetchFn: a.fetchFn }, ((a.bis ?? Infinity) - Date.now()) / 2);
    }
    if (!jwt || !instanceId) return hookAusgabe(ereignis, wache.ohneBrain());
    const cfg = { apiUrl: a.apiUrl, jwt, instanceId };

    // Startmarke fuer die Lern-Rueckfrage ohne Protokoll (lern-rueckfrage.ts):
    // Zeit und Git-Stand dieser Sitzung. Nur Claude Code, nur lokal, nie Netz.
    if (ereignis === 'SessionStart' && a.editor === 'claude' && payload?.session_id && !autoLernenAus(a.umfeld.env)) {
      merkeSitzungsstart(a.umfeld.heim, payload.session_id, a.umfeld.projekt);
    }

    if (ereignis === 'Stop') {
      // Lern-Rueckfrage (Claude Code): Arbeit ohne Lernaufruf schickt die KI einmal
      // zurueck. Die Wortsuche unten bleibt Rueckfall, wenn NICHT gefragt wird.
      const stopAktiv = payload?.stop_hook_active === true;
      const melden = (e: 'auto_learn_asked' | 'auto_learn_saved') =>
        meldeAutoLernen(e, { apiUrl: cfg.apiUrl, jwt: cfg.jwt, instanceId: cfg.instanceId, version: pluginVersion(a.umfeld), env: a.umfeld.env, fetchFn: a.fetchFn });
      const belohnung = belohnungMelden(cfg, payload?.session_id ?? null, zeilen, { fetchFn: a.fetchFn });
      // Ohne lesbares Protokoll (claude -p --no-session-persistence) entscheidet
      // der Git-Stand seit Sitzungsbeginn, ob gearbeitet wurde.
      const frage = a.editor !== 'claude'
        ? null
        : zeilen
          ? lernRueckfrage({ zeilen, sessionId: payload?.session_id ?? null, stopHookAktiv: stopAktiv, heim: a.umfeld.heim, env: a.umfeld.env, instanzId: cfg.instanceId })
          : lernRueckfrageOhneProtokoll({ sessionId: payload?.session_id ?? null, stopHookAktiv: stopAktiv, heim: a.umfeld.heim, projekt: a.umfeld.projekt, env: a.umfeld.env, instanzId: cfg.instanceId });
      if (frage) {
        await Promise.all([belohnung, melden('auto_learn_asked')]);
        return frage;
      }
      // Doppeltes Speichern vermeiden: lief im Zug schon ein Lernaufruf (oder ist
      // dies die Antwort auf unsere Frage), sucht die Wortsuche nicht noch einmal.
      const schonGelernt = !!zeilen && (lernaufrufImProtokollEnde(zeilen)
        || (stopAktiv && frageIstFrisch(a.umfeld.heim, payload?.session_id ?? '')));
      const obs = payload && !schonGelernt ? stopObservation(payload) : null;
      const lernen = obs
        ? (a.fetchFn ?? fetch)(`${cfg.apiUrl}/api/v1/instances/${cfg.instanceId}/learn`, {
          method: 'POST',
          headers: { ...meldeKopf(cfg.jwt), ...projektHeader(ermittleProjektIdentitaet(a.umfeld.projekt)) },
          body: JSON.stringify(stopLernanfrage(obs)),
          signal: AbortSignal.timeout(8000),
        }).then((r) => (r && r.ok ? melden('auto_learn_saved') : undefined)).catch(() => undefined)
        : undefined;
      // Lernen aus Nutzung (lernen.ts): hat der Agent eine eingeblendete
      // Lektion in diesem Zug aufgegriffen? Bewerten und melden.
      await Promise.all([lernen, belohnung]);
      return '';
    }

    const pfName = findePostfachName(a.umfeld);
    const pfWecken = findePostfachWecken(a.umfeld);
    const aufgeloesteEnv: Record<string, string | undefined> = {
      ...a.umfeld.env,
      ...(pfName ? { CACHLY_POSTFACH_NAME: pfName } : {}),
      ...(pfWecken ? { CACHLY_POSTFACH_WECKEN: pfWecken } : {}),
    };

    let gemeldet: Promise<void> | undefined;
    const out = await (a.einblenden ?? runEinblendung)(a.raw, {
      cfg,
      nebenlauf: a.selbst ? [a.selbst, AUFFRISCHEN] : undefined,
      editor: a.editor,
      env: aufgeloesteEnv,
      fetchFn: a.fetchFn,
      bis: a.bis,
      ort: { ordner: a.umfeld.projekt, heim: a.umfeld.heim, env: a.umfeld.env },
      anker: wache.anker,
      onInject: (tokens, event) => {
        const entry = { ts: new Date().toISOString(), event, injected: tokens, prevented: 0, instanz: cfg.instanceId };
        void appendLedgerEntry(entry);
        gemeldet = reportLedgerEntry(cfg, entry, a.fetchFn); // Spiegel fuer das Team-Dashboard
      },
    });
    // Begrenzt warten, damit die Meldung process.exit ueberlebt: nie mehr als 500 ms und nie ueber
    // die Gesamtfrist. Sonst ginge die fertige Antwort verloren, nur weil die Zaehlung haengt.
    if (gemeldet) await Promise.race([gemeldet, new Promise((r) => setTimeout(r, Math.max(0, Math.min(500, (a.bis ?? Infinity) - Date.now() - 100))))]);
    // Leeres Brain beim Sitzungsstart (17.11.2026, Aktivierungsprobe in frischen
    // Brains): Mit Schluessel, aber ohne eine Lektion blieb das Briefing leer, und
    // die Git-Historie las nur der MCP-Server ein. Der braucht beim ersten
    // Plugin-Start 14 bis 64 s; bis dahin lief jede Aufgabe ohne Wissen. Jetzt
    // stoesst der Hook den Import selbst an. Der Nebenlauf schreibt nur in ein
    // LEERES Brain (startwissen-hook.ts bereitUndLeer) und legt die Lektionen
    // sofort auf die Platte, also blendet schon der naechste Prompt ein. Ein
    // Brain mit Lektionen bleibt unberuehrt; die Sperre in starteNebenlauf
    // begrenzt den Versuch auf einen je Minute und Instanz.
    if (ereignis === 'SessionStart' && !out && !kontoHinweis && a.selbst && startwissenEingeschaltet(a.umfeld.env)) {
      (a.nebenlauf ?? starteNebenlauf)(cfg, [a.selbst, STARTWISSEN_IMPORT, a.umfeld.projekt], {
        zweck: STARTWISSEN_IMPORT,
        ordner: tmpdir(),
      });
    }
    // Ohne Bestand auf der Platte kam nichts an. Ein leeres Brain hat einen (leeren) Bestand und schweigt.
    const hinweis = kontoHinweis || (ereignis === 'SessionStart' && !out && !existsSync(bestandPfad(instanceId)) ? NICHT_GELADEN_HINWEIS : '');
    wache.fertig(!!out && ereignis === 'SessionStart');
    // Kam der Server nicht rechtzeitig, steht wenigstens der Merkzettel da: er liegt lokal.
    return mitHinweis(out, [out || ereignis !== 'SessionStart' ? '' : wache.ohneBrain(), hinweis].filter(Boolean).join('\n\n'));
  } catch {
    return '';
  }
}

/** Editoren, die ein Verdichten nicht melden. Codex tut es nur laut Doku: dort gilt es, bis das erste Signal kommt. */
const MELDET_VERDICHTEN = new Set(['claude', 'opencode']);

interface SitzungsWache {
  /** Baut den Anker, wenn er in diesem Lauf faellig ist; sonst undefined. */
  anker?: (lektionen: Parameters<typeof baueAnker>[0]) => Anker;
  /** Der Anker nur aus dem Merkzettel (kein Schluessel, Server antwortet nicht). '' wenn keiner faellig ist. */
  ohneBrain: () => string;
  /** Nach der Antwort: `regelnGezeigt`, wenn das Briefing die Regeln enthielt. Schreibt den Zettel. */
  fertig: (regelnGezeigt: boolean) => void;
}

/**
 * Fuehrt den Merkzettel dieser Sitzung (merkzettel.ts) und entscheidet, ob der Anker faellig ist:
 *   nach dem Verdichten                 SessionStart mit source "compact"
 *   alle ANKER_ALLE_EINGABEN Eingaben   in Editoren, die ein Verdichten nicht melden
 * CACHLY_ANKER=0 schaltet beides ab. Wirft nie; ohne Sitzungskennung passiert nichts.
 */
function sitzungsWache(a: HookAufruf, ereignis: string, payload: ReturnType<typeof parseHookPayload>): SitzungsWache {
  const nichts: SitzungsWache = { ohneBrain: () => '', fertig: () => {} };
  const sitzung = payload?.session_id;
  if (!payload || !sitzung || !['SessionStart', 'UserPromptSubmit'].includes(ereignis) || abgeschaltet('CACHLY_ANKER', a.umfeld.env)) return nichts;
  const { heim, projekt } = a.umfeld;
  const zettel = leseZettel(heim, projekt, sitzung);
  zettel.wo = hookOrt(a.editor, ermittleProjektIdentitaet(projekt)?.id);
  let faellig = false;
  if (ereignis === 'UserPromptSubmit') {
    nimmEingabe(zettel, String(payload.prompt ?? ''));
    const meldet = MELDET_VERDICHTEN.has(a.editor ?? '') || (a.editor === 'codex' && zettel.verdichtet > 0);
    faellig = !meldet && zettel.n - zettel.ankerBei >= ANKER_ALLE_EINGABEN;
  } else {
    raeumeZettel(heim);
    if (payload.source === 'compact') {
      // Auch ohne PreCompact (aeltere Einrichtung mit `init`): dasselbe Protokoll liegt noch da.
      if (a.editor === 'claude') nimmProtokoll(zettel, payload.transcript_path, payload.cwd ?? projekt);
      zettel.verdichtet++;
      faellig = true;
    }
  }
  const bau = (lektionen: Parameters<typeof baueAnker>[0]) => {
    const anker = baueAnker(lektionen, zettel);
    if (anker.text) zettel.ankerBei = zettel.n;
    return anker;
  };
  const schreibe = () => schreibeZettel(heim, projekt, sitzung, zettel);
  schreibe(); // schon jetzt: endet der Lauf an der Gesamtfrist, fehlt sonst diese Eingabe
  return {
    anker: faellig ? bau : undefined,
    ohneBrain: () => (faellig ? bau([]).text : ''),
    fertig: (regelnGezeigt) => {
      if (regelnGezeigt) zettel.ankerBei = zettel.n;
      if (regelnGezeigt || faellig) schreibe();
    },
  };
}

async function leseStdin(): Promise<string> {
  // Das kleine Grok-Skript hat stdin schon gelesen (fuer den schnellen Weg) und reicht es hier weiter.
  const vorgelesen = (globalThis as { __cachlyHookStdin?: unknown }).__cachlyHookStdin;
  if (typeof vorgelesen === 'string') return vorgelesen;
  if (process.stdin.isTTY) return '';
  const teile: Buffer[] = [];
  for await (const teil of process.stdin) teile.push(teil as Buffer);
  return Buffer.concat(teile).toString('utf-8');
}

function apiUrl(): string {
  return process.env.CACHLY_API_URL || STANDARD_API_URL;
}

/**
 * Harte Gesamtfrist je Ereignis, knapp unter dem Zeitlimit in den Einstellungen
 * (EVENT_TIMEOUTS in ambient-hooks.ts: 30 / 10 / 10 / 60 s).
 *
 * Warum (11.10.2026): Die Einzelfristen (Abruf 5 s, Leser 2,5 s) halten nicht
 * immer. Gemessen: ein kalter Abruf brauchte 10,3 s bis `server-nicht-erreichbar`,
 * statt nach 5 s abzubrechen — ein haengender Verbindungsaufbau, der erst am
 * Verbindungslimit von 10 s endet. Der Lauf dauerte 11,3 s, ueber der Grenze.
 * Claude Code bricht dann ab, der Prompt hat 10 s gewartet. Diese Frist endet
 * vorher still. `CACHLY_HOOK_FRIST_MS` ueberschreibt sie (Tests).
 */
export const HOOK_FRIST_MS: Record<string, number> = {
  SessionStart: 25_000,
  UserPromptSubmit: 8_000,
  PreToolUse: 8_000,
  Stop: 50_000,
  // Claude Code, nur das Plugin (16.12.2026): PreCompact sichert den Arbeitsstand
  // (vor-compact.ts) und darf das Verdichten kaum aufhalten. PostToolUseFailure
  // merkt einen Bash-Fehlschlag (bash-wache.ts); PostToolUse steht unten.
  PreCompact: 1_500,
  PostToolUseFailure: 3_000,
  // Cursor (CURSOR_TIMEOUTS in ambient-hooks.ts: 30 / 10 / 5 s). postToolUse
  // liest nur die Ablage — es laeuft nach JEDEM Werkzeugaufruf.
  sessionStart: 25_000,
  beforeSubmitPrompt: 8_000,
  postToolUse: 3_000,
  // VS Code / Copilot CLI (COPILOT_TIMEOUTS: 30 / 10 / 5 s), Gemini
  // (GEMINI_TIMEOUTS_MS: 30 / 10 s). Codex nutzt die Claude-Namen
  // (CODEX_TIMEOUTS: 30 / 10 / 10 / 60 s).
  userPromptSubmitted: 8_000,
  PostToolUse: 3_000,
  BeforeAgent: 8_000,
  // Antigravity (ANTIGRAVITY_TIMEOUTS_S in ambient-hooks.ts: 10 s je Ereignis).
  // SessionStart: ANTIGRAVITY_START_FRIST_MS.
  PreInvocation: 8_000,
};

/**
 * Antigravity bricht jeden Hook nach 10 s ab, auch SessionStart. Bis 27.12.2026 galt fuer beide
 * Ereignisse die Kappe von 8 s, und jeder Abruf hatte seine eigene Frist: Instanz bis 5 s, dann
 * der Export bis 8 s. Unter Last (8 bis 9,5 s) kam die Kappe zuerst, und der Hook gab ein
 * stilles `{}` aus. Jetzt kennen die Abrufe die Gesamtfrist (EinblendDeps.bis), liegt ein
 * Bestand auf der Platte, wartet niemand auf den Export, und eine Sekunde Luft genuegt.
 */
export const ANTIGRAVITY_START_FRIST_MS = 9_000;

/** `CACHLY_HOOK_FRIST_MS`, wenn gesetzt: eine bewusste Wahl, sie gilt fuer jeden Editor, kuerzer wie laenger. */
function eigeneFristMs(env: Record<string, string | undefined>): number {
  return Math.min(Math.max(0, Number(env.CACHLY_HOOK_FRIST_MS) || 0), Math.max(...Object.values(HOOK_FRIST_MS)));
}

/** Die Gesamtfrist eines Laufs: die eigene, sonst die des Ereignisses im jeweiligen Editor. */
export function gesamtFristMs(args: string[], ereignis: string, env: Record<string, string | undefined> = process.env): number {
  const vorgabe = args.includes(ANTIGRAVITY_FLAG)
    ? (ereignis === 'SessionStart' ? ANTIGRAVITY_START_FRIST_MS : HOOK_FRIST_MS.PreInvocation)
    : HOOK_FRIST_MS[ereignis] ?? HOOK_FRIST_MS.UserPromptSubmit;
  return eigeneFristMs(env) || vorgabe!;
}

/**
 * Was ein Lauf an der Gesamtfrist ausgibt. Claude Code und Codex: nichts (nur Codex-Stop: `{}`).
 * Cursor, VS Code / Copilot CLI und Gemini: eine gueltige Leer-Antwort in
 * ihrem Format (Gemini liest sonst stderr als Antwort, gemini-hook.ts).
 */
function leereAntwort(args: string[], payload: unknown): string {
  if (args.includes(CURSOR_FLAG)) return cursorLeer(cursorEreignis(payload as CursorNutzlast | null, args));
  if (args.includes(COPILOT_FLAG)) return copilotEreignis(payload as CopilotNutzlast | null, args) ? '{}' : '';
  if (args.includes(GEMINI_FLAG)) return geminiEreignis(payload as GeminiNutzlast | null, args) ? '{}' : '';
  if (args.includes(ANTIGRAVITY_FLAG)) return antigravityEreignis(payload as AntigravityNutzlast | null, args) || antigravityZusatzEreignis(payload as AntigravityNutzlast | null, args) ? '{}' : '';
  // Grok liest JSON; ein leeres stdout waere ungueltig.
  if (args.includes(GROK_FLAG)) return GROK_LEER;
  // Codex liest bei Stop JSON; die anderen Ereignisse duerfen schweigen.
  if (args.includes(CODEX_FLAG) && codexEreignis(payload as CodexNutzlast | null, args) === 'Stop') return CODEX_STOP_ANTWORT;
  return '';
}

/**
 * Fruehe Obergrenze, solange das Ereignis noch unbekannt ist (stdin wird gelesen).
 * Antigravity gibt jedem Ereignis 10 s: dort gilt gleich die laengste seiner Fristen.
 */
export function fruehFristMs(args: string[], env: Record<string, string | undefined> = process.env): number {
  return eigeneFristMs(env)
    || (args.includes(ANTIGRAVITY_FLAG) ? ANTIGRAVITY_START_FRIST_MS : Math.max(...Object.values(HOOK_FRIST_MS)));
}

/** Ganzer Hook-Lauf als Prozess: stdin lesen, antworten, Exit 0. */
export async function hookHauptlauf(args: string[], selbst: string | undefined): Promise<never> {
  const beginn = Date.now();
  // Haengt stdin (Elternprozess schliesst die Leitung nie) oder der Schreibvorgang
  // auf stdout, endet der Prozess trotzdem VOR dem Zeitlimit des Editors:
  // die Gesamtfrist deckt jetzt auch das Lesen und Schreiben ab, nicht nur die Antwort.
  const wache = setTimeout(() => process.exit(0), fruehFristMs(args) + 500);
  wache.unref?.();
  try {
    const raw = await Promise.race([
      leseStdin(),
      new Promise<string>((r) => setTimeout(() => r(''), fruehFristMs(args)).unref?.()),
    ]);
    const payload = parseHookPayload(raw);
    const ereignis = payload?.hook_event_name
      ?? args.find((x) => EREIGNISSE.has(x) || Object.hasOwn(HOOK_FRIST_MS, x))
      ?? '';
    // Die bereits beim Lesen von stdin verbrauchte Zeit zaehlt mit.
    const bis = beginn + gesamtFristMs(args, ereignis || (payload as AntigravityNutzlast | null)?.hookEventName || '');
    const leer = leereAntwort(args, payload);
    const out = await Promise.race([
      hookAntwort({ args, raw, umfeld: hookUmfeld(), apiUrl: apiUrl(), selbst, bis }),
      new Promise<string>((r) => setTimeout(() => r(leer), Math.max(0, bis - Date.now()))),
    ]);
    if (out) await new Promise<void>((r) => process.stdout.write(out, () => r()));
  } catch {
    // Ein Hook darf den Zug nie brechen.
  }
  process.exit(0);
}

/**
 * Frischt den Bestand und den Vorrat an Firmenwissen auf der Platte auf. Gestartet von einem
 * Hook-Lauf, wenn einer davon aelter als zehn Minuten ist oder fehlt; der Prompt wartet nie
 * darauf. Darum gilt hier eine lange Frist (NEBENLAUF_ABRUF_MS).
 */
export async function auffrischenHauptlauf(): Promise<never> {
  try {
    const u = hookUmfeld();
    const cfg = { apiUrl: apiUrl(), jwt: findeSchluessel(u), instanceId: findeInstanz(u) };
    if (cfg.jwt && cfg.instanceId) {
      await Promise.all([
        // lernen: Zaehlungen je Arm holen, ruhende Entscheidungen melden (lernen.ts).
        bestandIstFrisch(cfg.instanceId) || holeBestand(cfg, { force: true, lernen: true }),
        holeWissensVorrat(cfg, { fristMs: NEBENLAUF_ABRUF_MS }),
      ]);
    }
    // Beide lesen den ganzen Temp-Ordner. Darum hier, wo niemand wartet, und nie im Hook-Lauf.
    raeumeWissensVorraete();
    raeumeAblagen();
  } catch {
    // ein gescheiterter Abruf behaelt den alten Bestand; der naechste Prompt versucht es erneut
  }
  process.exit(0);
}

/**
 * Der Start-Import als abgekoppelter Prozess (startwissen-hook.ts), gestartet
 * vom SessionStart-Hook, der gerade das Konto angelegt hat. Danach geht der
 * Auftrag an den MCP-Server: mit `vomHook`, wenn die Lektionen da sind, sonst
 * der gewoehnliche, und der Server importiert selbst.
 */
export async function startwissenImportHauptlauf(projekt: string): Promise<never> {
  try {
    const u = hookUmfeld();
    const jwt = findeSchluessel(u);
    const instanceId = findeInstanz(u);
    if (jwt && istInstanzKennung(instanceId)) {
      const ergebnis = await importiereStartwissen({ cfg: { apiUrl: apiUrl(), jwt, instanceId }, projekt, env: u.env });
      if (ergebnis.art !== 'aus') {
        schreibeAuftrag({ instanzId: instanceId, projekt, vomHook: hookImportFuerAuftrag(ergebnis) }, { home: u.heim });
      }
    }
  } catch {
    // Ohne Auftrag laeuft alles weiter; nur der Import fehlt.
  }
  process.exit(0);
}
