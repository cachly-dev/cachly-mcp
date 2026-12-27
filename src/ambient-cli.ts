// Ambient Recall — the CLI core that the installed hook scripts pipe to.
//
// The hooks written by `init`/`setup`/`autopilot` (ambient-hooks.ts) pipe
// Claude Code's hook payload JSON on stdin to `cachly ambient-recall`. This
// module is that command's brain: it parses the payload and runs the ONE
// injection core (einblendung.ts) — the same function our own repo hooks in
// tools/ambient-recall/ call. There is no second path.
//
// Why (08.10.2026): this command used to call `smart_recall` under a 3 s
// budget. Measured with 10 real questions against the live brain it injected
// 0 of 10 — every question ended exactly at the 3 s cap (3004–3018 ms), and
// with a 120 s cap still none returned. Our own hooks meanwhile sorted the
// whole lesson stock locally and injected on the same questions. Customers got
// the worse path; now they get the same one.
//
// Design constraints:
//   • Graceful: EVERY failure path returns '' (no output) — the caller exits 0
//     so a crashing hook can never block or corrupt the agent's turn.
//   • Bounded: the lesson stock comes from disk (refreshed in a detached side
//     run); only a cold start waits for `/export`, under `abrufMs`. The reader
//     (Leser) has its own 2.5 s cap and falls back to the local order.

import { existsSync } from 'node:fs';
import {
  ABRUF_TIMEOUT_MS,
  START_GEDULD_MS,
  bestandPfad,
  promptEinblendung,
  holeBestand,
  sitzungsKontextFuerQuelle,
  hookAusgabe,
  estimateTokens,
  frageAusPrompt,
  starteNebenlauf,
  type EinblendConfig,
  type EinblendLektion,
} from './einblendung.js';
import { korrekturHinweis } from './korrektur-waechter.js';
import { holeRegeln, merkeRegelLieferung, REGEL_HOOK_MS, regelAbrufMitFetch, regelBlock } from './firmenregeln.js';
import { WISSEN_ABRUF_MS, WISSEN_FEHLER_HINWEIS, holeWissensVorrat, wissenFuerPrompt } from './wissenssuche.js';
import { holePostfach, POSTFACH_ABRUF_MS, type PostfachErgebnis } from './postfach.js';
import { weckHinweis } from './postfach-warten.js';
import { fremdHinweis, merkeProjekte, projektKontext, trenne, type ProjektOrt } from './projekt-bereich.js';
import { ankerZeile, startZeile } from './quittung.js';
import { aktiverRegelBlock } from './kritische-regeln.js';
import type { Anker } from './anker.js';

/** The subset of the Claude Code hook payload we care about. */
export interface HookPayload {
  hook_event_name?: string;
  /** Present on UserPromptSubmit — the text the user just typed. */
  prompt?: string;
  /** Present on SessionStart — 'startup' | 'resume' | 'clear' | 'compact'. */
  source?: string;
  /** Present on PreToolUse — the tool about to run and its input. */
  tool_name?: string;
  tool_input?: { file_path?: string; [k: string]: unknown };
  /** Present on Stop — what the assistant just said (auto-learn signal). */
  last_assistant_message?: string;
  /** Present on every event — the session transcript (JSONL). Stop reads it for the Schreibbeleg. */
  transcript_path?: string;
  /** Present on Stop — true when this turn already continues because of a Stop hook. */
  stop_hook_active?: boolean;
  /** PreCompact: 'manual' (/compact) or 'auto'. */
  trigger?: string;
  /** PreCompact: the text passed to /compact, or null. */
  custom_instructions?: string | null;
  /** PostToolUse / PostToolUseFailure. */
  tool_use_id?: string;
  tool_response?: unknown;
  /** PostToolUseFailure: what went wrong; for Bash it starts with `Exit code N`. */
  error?: unknown;
  is_interrupt?: boolean;
  session_id?: string;
  cwd?: string;
}

/** Parse the hook payload from stdin. Never throws — returns null on any problem. */
export function parseHookPayload(raw: string): HookPayload | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  try {
    const p = JSON.parse(trimmed) as unknown;
    if (p && typeof p === 'object') return p as HookPayload;
    return null;
  } catch {
    return null;
  }
}

// PreToolUse fires for every tool; only file-mutating tools carry a wrong-path
// risk worth a recall (roadmap §6.1: file-open briefing on Edit/Write).
const FILE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

/**
 * The query to sort the lesson stock against, or null when nothing should be
 * injected for this payload:
 *   • UserPromptSubmit → the prompt itself. No separate "trivial" filter: the
 *     core's gate needs two distinct content words in a lesson, so "danke" or
 *     "ok mach" never inject — exactly as in our own repo hook. Editor markup
 *     (a background-task notification and the like) is dropped first
 *     (prompt-herkunft.ts); a prompt that is nothing but markup injects nothing.
 *   • PreToolUse       → the edited file's path (relative to cwd when possible),
 *     for Edit/Write-class tools only.
 *   • SessionStart / Stop → null (SessionStart briefs from the whole stock, Stop learns).
 */
export function recallQueryFor(payload: HookPayload): string | null {
  const event = payload.hook_event_name ?? 'UserPromptSubmit';
  if (event === 'SessionStart' || event === 'Stop') return null;
  if (event === 'PreToolUse') {
    if (payload.tool_name && !FILE_TOOLS.has(payload.tool_name)) return null;
    const filePath = payload.tool_input?.file_path;
    if (typeof filePath !== 'string' || !filePath.trim()) return null;
    const f = filePath.trim().replace(/\\/g, '/');
    const cwd = (payload.cwd ?? '').replace(/\\/g, '/').replace(/\/+$/, '');
    // The absolute prefix (C:/Users/<name>/Documents/...) would match half the
    // stock on words like "users" or "documents" — only the project part counts.
    return cwd && f.toLowerCase().startsWith(cwd.toLowerCase() + '/') ? f.slice(cwd.length + 1) : f;
  }
  const prompt = frageAusPrompt(payload.prompt ?? '');
  return prompt || null;
}

export interface StopObservation {
  action: string;
  outcome: 'success';
  details: string;
  severity: 'minor';
}

// Conservative fix-signal: only turns whose final message clearly reports a
// resolved problem become auto-lessons. Anything looser floods the brain with
// junk on every turn-end — the exact noise §6.4 warns about.
// 03.11.2026 (plugin-stop-failure-stored-as-success): "root cause" allein traf auch
// "root cause unknown" und speicherte ein Scheitern als Erfolg. Jetzt nur noch
// "root cause was/found/is ...", und Zweifelswoerter (ZWEIFEL_RE) sperren die Nachricht.
const FIX_SIGNAL_RE =
  /\b(fixed|resolved|behoben|gefixt|root cause (was|is|found)|the bug was|der fehler (lag|war)|ursache (war|gefunden)|now passes|tests? (are|is|sind) (green|grün)|deployed successfully)\b/i;

// Wer scheitert, schreibt "could not", "still red", "unknown", "konnte nicht" ...
// Solche Nachrichten sind kein Beleg fuer eine Loesung und werden nicht gespeichert.
const ZWEIFEL_RE =
  /\b(could not|couldn't|cannot|can't|unable to|not (yet )?(fixed|resolved|working)|still (fail|red|broken|not|deadlock)\w*|unknown|unclear|gave up|nicht (behoben|gefixt|gel(ö|oe)st)|konnte (ich )?(\w+ )?nicht|noch nicht|weiterhin|unklar)\b/i;

// Japanisch, Chinesisch, Koreanisch (14.12.2026). OHNE `\b`: in JavaScript kennt `\w` nur ASCII,
// zwischen zwei CJK-Zeichen gibt es nie eine Wortgrenze, eine `\b(...)\b`-Gruppe mit CJK traefe nie.
//
// Ein Loesungssignal braucht ein Verb der Vergangenheit ("修正しました", "已修复", "수정했습니다").
// Ein blosses "原因は", "原因是" oder "원인은" reicht NICHT: "原因は不明" heisst "Ursache unbekannt"
// und waere derselbe Fehler wie am 03.11.2026 bei "root cause" (ein Scheitern als Erfolg gespeichert).
const FIX_SIGNAL_CJK_RE =
  /(修正(しました|済み|完了|した)|解決(しました|済み|した)|直しました|原因は.{1,40}(でした|だった|です|でしたので)|已修复|已解决|修复(了|成功|完成)|解决了|根本原因(是|为)|原因是.{1,40}(导致|造成|引起)|수정(했습|했어|완료)|해결(했습|했어|완료)|원인은.{1,40}(였습|이었|때문)|고쳤습)/;

// Zweifel und Verneinung: "未解決", "解決できていません", "无法", "아직 ..." sperren die Nachricht,
// wie `ZWEIFEL_RE` es fuer Englisch und Deutsch tut.
const ZWEIFEL_CJK_RE =
  /(未解決|未修正|(解決|修正)(でき|して)(て)?(い)?(ません|ない)|不明|わからな|分からな|わかりません|分かりません|不確か|まだ|未解决|未修复|无法|不能|没有(解决|修复)|没能|还没|仍然|仍未|尚未|不清楚|不确定|해결(되지|하지|못)|수정(하지|못)|알 수 없|모르|불명|아직|여전히)/;

/** Trifft die Nachricht ein Loesungssignal (englisch, deutsch oder CJK)? */
function hatFixSignal(text: string): boolean {
  return FIX_SIGNAL_RE.test(text) || FIX_SIGNAL_CJK_RE.test(text);
}

/** Trifft sie ein Zweifelswort (englisch, deutsch oder CJK)? */
function hatZweifel(text: string): boolean {
  return ZWEIFEL_RE.test(text) || ZWEIFEL_CJK_RE.test(text);
}

const CJK_ZEICHEN_GLOBAL = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/g;

/**
 * Die Laenge fuer die Mindestlaenge einer Meldung. CJK sagt in einem Zeichen, was Latein in
 * zwei bis drei sagt; ein ehrlicher japanischer Satz mit 35 Zeichen fiel sonst unter die 80.
 * Ohne CJK ist das genau `text.length` wie bisher.
 */
function wirksameLaenge(text: string): number {
  const cjk = text.match(CJK_ZEICHEN_GLOBAL)?.length ?? 0;
  return text.length + cjk * 1.5;
}

/**
 * Derive an auto-learn observation from a Stop payload, or null when the turn
 * carries no clear fix signal. Pure — the caller feeds it to auto_learn_session.
 */
export function stopObservation(payload: HookPayload): StopObservation | null {
  const msg = (payload.last_assistant_message ?? '').trim();
  if (wirksameLaenge(msg) < 80) return null; // too short to describe a real fix
  if (!hatFixSignal(msg)) return null;
  if (hatZweifel(msg)) return null;
  // Thema aus der Zeile mit dem Loesungssignal, nicht aus der Hoeflichkeitsfloskel am Anfang.
  const zeilen = msg.split('\n').map((l) => l.trim()).filter((l) => l.length > 0);
  const firstLine = zeilen.find((l) => hatFixSignal(l)) ?? zeilen[0] ?? msg;
  return {
    action: firstLine.slice(0, 200),
    outcome: 'success',
    details: msg.slice(0, 500),
    severity: 'minor',
  };
}

/** Body for `POST /api/v1/instances/:id/learn` (the REST learn path the VS Code extension uses). */
/** FNV-1a (32 Bit) als 8 Hexziffern: rein, ohne Abhaengigkeit, deterministisch. */
export function kurzkennung(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export interface StopLernanfrage {
  topic: string;
  outcome: 'success';
  what_worked: string;
  context: string;
  severity: 'minor';
  source: string;
  tags: string[];
}

/**
 * Turns a Stop observation into a REST learn request. The topic is derived as
 * auto_learn_session derives it (`auto:<first four words>`), so a lesson
 * learned here lands under the same name as before.
 *
 * Warum REST statt auto_learn_session (11.10.2026): Der Hook laeuft jetzt als
 * eigenstaendiges Buendel ohne npx. auto_learn_session schreibt direkt in die
 * Instanz-Datenbank und braeuchte den ganzen Server samt Treiber im Buendel.
 * Der REST-Weg schwaerzt ausserdem Schluessel vor dem Speichern und legt den
 * Bedeutungsvektor an — beides fehlte dem alten Weg. Die fixes-Kante im
 * Wissensgraphen legt die API nach derselben Regel an wie auto_learn_session:
 * der Tag `auto-learned` loest sie aus, das Problem kommt aus `context`
 * (api/internal/handler/lesson_write.go, schreibeKausalKante).
 */
export function stopLernanfrage(obs: StopObservation): StopLernanfrage {
  const roh = obs.action
    .toLowerCase()
    .replace(/[^a-z0-9:\-_\s]/g, '')
    .trim()
    .split(/\s+/)
    .slice(0, 4)
    .join('-');
  // Ohne Lateinbuchstaben blieb der Name leer ("auto:stop"), und jede japanische, koreanische
  // oder chinesische Meldung ueberschrieb die vorige unter demselben Namen. Mit CJK-Schrift
  // haengt darum eine feste Kurzkennung der Meldung dran (FNV-1a ueber die NFKC-Form, nur
  // ASCII, auf jedem Rechner gleich). Ohne CJK-Schrift bleibt es Zeichen fuer Zeichen wie bisher.
  const kennung = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af\uff66-\uff9f]/.test(obs.action)
    ? `cjk${kurzkennung(obs.action.normalize('NFKC'))}`
    : '';
  const mitKennung = kennung ? (roh ? `${roh}-${kennung}` : kennung) : roh;
  const topic = !mitKennung ? 'auto:stop' : mitKennung.includes(':') ? mitKennung : `auto:${mitKennung}`;
  return {
    topic,
    outcome: obs.outcome,
    what_worked: obs.action,
    context: obs.details,
    severity: obs.severity,
    source: 'ambient-stop',
    tags: ['auto-learned'],
  };
}

/**
 * Build the JSON Claude Code expects from a hook. Empty context → '' (no output),
 * which Claude Code treats as "hook contributed nothing".
 */
export const buildHookOutput = hookAusgabe;

/**
 * How long a cold start (nothing on disk yet) may wait for `/export` on a
 * per-prompt event. The installed hook has a 10 s outer timeout and npx
 * resolution alone costs ~2 s, so 5 s keeps the whole hook inside it.
 * SessionStart (30 s outer timeout) uses the core default of 8 s.
 */
export const PROMPT_ABRUF_MS = 5000;

/**
 * Wie lange die Einblendung bei einer erkannten Korrektur hoechstens dauern darf.
 * Der Pflicht-Hinweis (korrektur-waechter.ts) braucht kein Netz. Haengt der Abruf
 * (gemessen: bis 10,3 s), kaeme sonst nach der Gesamtfrist von 8 s (HOOK_FRIST_MS)
 * gar nichts an, und die Regel ginge verloren. Nach dieser Frist geht der Hinweis
 * allein raus. `CACHLY_KORREKTUR_FRIST_MS` ueberschreibt sie (Tests, wie CACHLY_HOOK_FRIST_MS).
 */
export const KORREKTUR_FRIST_MS = 5500;

/**
 * So viel der Gesamtfrist bleibt nach dem letzten Abruf uebrig: die Quittung der Post
 * (hoechstens 2 s, POSTFACH_QUITTUNG_MS) und die Ausgabe selbst.
 */
const NACHLAUF_MS = 2300;

export interface EinblendDeps {
  cfg: EinblendConfig;
  /** `node` arguments that start the detached stock refresh (see starteNebenlauf). */
  nebenlauf?: string[];
  /** Called with the estimated injected tokens whenever context is emitted. */
  onInject?: (tokens: number, event: string) => void;
  /** Write the per-prompt net log line (default true). */
  protokoll?: boolean;
  /** Which editor runs the hook ('claude', 'cursor', 'copilot', 'codex', 'gemini', 'vscode'). */
  editor?: string;
  /** Aufgeloeste Umgebung (z. B. inklusive CACHLY_POSTFACH_NAME / CACHLY_POSTFACH_WECKEN aus .mcp.json). */
  env?: Record<string, string | undefined>;
  /** Tests only. */
  fetchFn?: typeof fetch;
  /** Tests only: Frist, nach der bei einer Korrektur nur der Hinweis ausgegeben wird. */
  korrekturFristMs?: number;
  /**
   * Zeitpunkt (ms), zu dem der Hook spaetestens geantwortet haben muss. Kein Abruf darf
   * laenger dauern. Bis 27.12.2026 kannte dieser Weg die Frist nicht: jeder Abruf blieb in
   * seiner eigenen, die Summe lag darueber, und der Hook gab nichts aus statt eines Teils.
   */
  bis?: number;
  /** Das Projekt dieser Sitzung: Lektionen anderer Projekte bleiben draussen (projekt-bereich.ts). */
  ort?: ProjektOrt;
  /** Gesetzt, wenn in diesem Lauf der Anker faellig ist (ambient-hook.ts sitzungsWache). */
  anker?: (lektionen: EinblendLektion[]) => Anker;
}

/** `at`: Stand des Bestands, wenn der frische nicht rechtzeitig kam (holeBestand), sonst undefined. Unter einer Stunde kein Wort. */
function altHinweis(at = Date.now()): string {
  const stunden = Math.round((Date.now() - at) / 3600_000);
  if (stunden < 1) return '';
  return `[cachly] The Brain did not answer in time: these rules and lessons are a local copy from ${stunden < 48 ? `${stunden} h` : `${Math.round(stunden / 24)} days`} ago. `
    + 'session_start shows the current state.';
}

/**
 * The whole `ambient-recall` flow, as a function of (stdin, deps). Returns the
 * string to print on stdout — the hookSpecificOutput JSON or '' (nothing).
 * Never throws.
 */
export async function runEinblendung(raw: string, deps: EinblendDeps): Promise<string> {
  // Der Pflicht-Hinweis bei einer Korrektur des Menschen (korrektur-waechter.ts): 0 Netz, 0 Modell.
  // Steht hier ausserhalb von try, damit auch ein Fehler weiter unten ihn nicht verschluckt.
  let warnung = '';
  try {
    const payload = parseHookPayload(raw);
    if (!payload) return '';
    const event = payload.hook_event_name ?? 'UserPromptSubmit';
    if (!deps.cfg.jwt || !deps.cfg.instanceId) return '';
    const bis = deps.bis ?? Infinity;
    // Bei einer kurzen eigenen Frist (CACHLY_HOOK_FRIST_MS) nur ein Drittel: sonst bliebe fuer die Abrufe nichts.
    const spaetestens = bis - Math.min(NACHLAUF_MS, (bis - Date.now()) / 3);
    const hoechstens = (ms: number) => Math.max(1, Math.min(ms, spaetestens - Date.now()));

    let kontext = '';
    // Die Quittung fuer den Menschen (quittung.ts): nur nach einem Prompt, nur wenn Lektionen eingeblendet wurden.
    let quittung = '';
    let post: PostfachErgebnis | null = null;
    if (event === 'SessionStart') {
      // Fetch fresh — this warms the stock for every prompt of the session. With a copy on
      // disk nothing waits longer than START_GEDULD_MS; a side run then finishes the refresh.
      // Die Firmenregeln und wartende Post kommen parallel zum Bestand (hoechstens 4 s) — keine Stille Post beim Oeffnen!
      // Ebenso der Vorrat an Firmenwissen fuer die Prompts dieser Sitzung (wissenssuche.ts). Bei
      // langsamem Server: Firmenregeln haben ihre eigene Kopie, Post kommt mit dem naechsten Prompt.
      const geduld = existsSync(bestandPfad(deps.cfg.instanceId)) ? START_GEDULD_MS : Infinity;
      const regelMs = hoechstens(Math.min(geduld, REGEL_HOOK_MS));
      const [{ lessons, at }, regeln, startPost] = await Promise.all([
        holeBestand(deps.cfg, { force: true, fetchFn: deps.fetchFn, nebenlauf: deps.nebenlauf, abrufMs: hoechstens(Math.min(geduld, ABRUF_TIMEOUT_MS)) }),
        holeRegeln(deps.cfg.instanceId, regelAbrufMitFetch(deps.cfg.apiUrl, deps.cfg.jwt, deps.fetchFn, regelMs), { zeitlimitMs: regelMs }),
        holePostfach(deps.cfg, deps.editor, { fetchFn: deps.fetchFn, abrufMs: hoechstens(Math.min(geduld, POSTFACH_ABRUF_MS)), session: payload.session_id ?? null, env: deps.env }),
        holeWissensVorrat(deps.cfg, { fetchFn: deps.fetchFn, fristMs: hoechstens(Math.min(geduld, WISSEN_ABRUF_MS)) }),
      ]);
      post = startPost;
      if (deps.ort) merkeProjekte(deps.ort.ordner, deps.ort.heim);
      const { hier, woanders } = trenne(lessons, deps.ort && projektKontext(deps.ort.ordner, { ...deps.ort, lektionen: lessons }));
      const anker = deps.anker?.(hier);
      // Nach dem Verdichten: der Anker statt Regelblock und Lektionen (anker.ts). Regeln, die dort keinen Platz
      // hatten, folgen danach. CACHLY_ANKER=0: wie bisher die kritischen Regeln vorn (kritische-regeln.ts).
      kontext = anker?.text
        ? [anker.text, regelBlock(regeln), aktiverRegelBlock(anker.uebrig).text].filter(Boolean).join('\n\n')
        : [sitzungsKontextFuerQuelle(hier, regeln, payload.source), fremdHinweis(woanders)].filter(Boolean).join('\n\n');
      quittung = anker?.text ? ankerZeile(anker, estimateTokens(anker.text)) : startZeile(hier, woanders);
      if (kontext) kontext = [altHinweis(at), kontext].filter(Boolean).join('\n\n');
      // Marke: die erste Werkzeugantwort des Servers laesst den Block dann weg.
      if (regelBlock(regeln) && kontext) merkeRegelLieferung(deps.cfg.instanceId, regeln.hash, payload.cwd ?? process.cwd());
      // KI-Postfach Welle C: nur mit Einwilligung (CACHLY_POSTFACH_WECKEN=1) der
      // Befehl, der diese Sitzung im Leerlauf weckt. Sonst kein Wort davon.
      const wecken = weckHinweis(deps.editor, payload.session_id ?? null, deps.env);
      kontext = [kontext, post?.text, wecken].filter(Boolean).join('\n\n');
    } else {
      const query = recallQueryFor(payload);
      if (query === null) return '';
      if (event === 'UserPromptSubmit') warnung = korrekturHinweis(query);
      const hole = async (): Promise<{ post: PostfachErgebnis | null; text: string; quittung: string }> => {
        // KI-Postfach (postfach.ts): Nachrichten an dieses Werkzeug, parallel, hoechstens 4 s,
        // hoechstens alle 15 s. Nur bei einem Prompt, nicht vor jeder Dateiaenderung. Wirft nie.
        const postfach = event === 'UserPromptSubmit'
          ? holePostfach(deps.cfg, deps.editor, { fetchFn: deps.fetchFn, abrufMs: hoechstens(POSTFACH_ABRUF_MS), session: payload.session_id ?? null, env: deps.env })
          : Promise.resolve(null);
        // Firmenwissen (wissenssuche.ts): eigener Platz, parallel zu den Lektionen. Liegt ein Vorrat auf der Platte,
        // wartet der Prompt nicht darauf; sonst hoechstens 4 s (die Lektionen haben 8 s).
        // Nicht vor jeder Dateiaenderung (PreToolUse): dort zaehlt jede Sekunde. Wirft nie.
        const wissen = event === 'PreToolUse' ? null : wissenFuerPrompt(query, deps.cfg, { fetchFn: deps.fetchFn, fristMs: hoechstens(WISSEN_ABRUF_MS) });
        const r = await promptEinblendung(query, deps.cfg, {
          nebenlauf: deps.nebenlauf,
          abrufMs: hoechstens(PROMPT_ABRUF_MS),
          // Before every Edit each second counts: local order only, no reader call.
          leser: event !== 'PreToolUse',
          session: payload.session_id ?? null,
          protokoll: deps.protokoll,
          // Learning (lernen.ts) only acts on UserPromptSubmit; the event decides.
          ereignis: event,
          editor: deps.editor,
          ort: deps.ort,
          anker: deps.anker,
          fetchFn: deps.fetchFn,
        });
        // Reihenfolge: Firmenregeln (nur im Sitzungsbeginn), dann Post, dann Wissen, dann Lektionen.
        const platz = await wissen?.platz();
        if (deps.nebenlauf && wissen?.veraltet()) starteNebenlauf(deps.cfg, deps.nebenlauf);
        const meinePost = await postfach;
        // Scheitert die Suche (Zeitablauf, Fehler), steht eine Zeile da statt Stille. Nur bei 'fehler',
        // und nur ohne Vorrat. Kam auch kein Bestand an, fehlt nicht das Firmenwissen, sondern der Server.
        const wissenText = platz?.text || (platz?.stand === 'fehler' && r.quelle !== 'server-nicht-erreichbar' ? WISSEN_FEHLER_HINWEIS : '');
        return { post: meinePost, text: [meinePost?.text, wissenText, r.kontext].filter(Boolean).join('\n\n'), quittung: r.quittung };
      };
      // Ohne Korrektur wie bisher. Mit Korrektur gilt eine Frist: danach geht der Hinweis allein raus.
      const ergebnis = warnung
        ? await Promise.race([hole().catch(() => null), nachFrist(deps.korrekturFristMs ?? (Number(process.env.CACHLY_KORREKTUR_FRIST_MS) || KORREKTUR_FRIST_MS))])
        : await hole();
      if (ergebnis) {
        post = ergebnis.post;
        kontext = ergebnis.text;
        if (event === 'UserPromptSubmit') quittung = ergebnis.quittung;
      }
    }
    // Die Messung (onInject) zaehlt nur eingeblendete Lektionen, nicht den Pflicht-Hinweis.
    if (kontext) {
      try {
        deps.onInject?.(estimateTokens(kontext), event);
      } catch {
        // ledger is telemetry: never block the injection over it
      }
    }
    // Der Pflicht-Hinweis steht vorn: unuebersehbar, vor Post, Wissen und Lektionen.
    kontext = [warnung, kontext].filter(Boolean).join('\n\n');
    if (!kontext) return '';
    const ausgabe = hookAusgabe(event, kontext, quittung);
    // Erst jetzt gilt die Post als zugestellt: sie steht in der Ausgabe. Die
    // Quittung geht an den Server (Stand je Sitzung) und laeuft hoechstens 2 s.
    if (post?.text) await post.quittieren();
    return ausgabe;
  } catch {
    return warnung ? hookAusgabe('UserPromptSubmit', warnung) : '';
  }
}

/** Loest nach `ms` mit null auf. Der Zeitgeber haelt den Prozess nicht am Leben. */
function nachFrist(ms: number): Promise<null> {
  return new Promise<null>((fertig) => {
    const t = setTimeout(() => fertig(null), ms);
    t.unref?.();
  });
}
