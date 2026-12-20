/**
 * Pre-Action Guardrails (opt-in Modul `guardrails`).
 *
 * ── Was schon da war (und hier wiederverwendet wird) ────────────────────────
 *   • kritische-regeln.ts / aktive-regeln.ts: ZEIGEN `rule:*`/critical-Lektionen
 *     im Briefing. Sie pruefen nichts.
 *   • einblendung-zulassung.ts (darfEingeblendetWerden): Tuersteher-Markierte,
 *     archivierte, ersetzte, private Lektionen sind raus. Dieselbe Zulassung
 *     gilt hier — eine verdaechtige Lektion kann keine Sperre ausloesen.
 *   • bash-wache.ts: lernt NACH einem Fehlschlag. Diese Datei greift DAVOR.
 *
 * ── Was neu ist ─────────────────────────────────────────────────────────────
 * Aus aktiven Regel-Lektionen werden deterministische Vorab-Pruefungen (kein
 * Sprachmodell, keine Netzaufrufe, keine vom Nutzer gelieferten Regexe).
 *
 * Vertrauensmodell: Lektionen kann jeder mit Schreibzugriff anlegen. Darum
 * kann eine Lektion nur EINSCHRAENKEN (warn/block), nie etwas freigeben, und
 * `block` gibt es nur fuer `rule:*`/`forbidden:*` mit severity critical.
 * Alles andere warnt hoechstens. Jedes Urteil nennt `lesson_topic`.
 *
 * Quellen einer Pruefung (je Lektion):
 *   1. Katalog: Schluesselwoerter im Lektionstext schalten eine eingebaute,
 *      fest codierte Pruefung frei (force-push, terraform destroy, reset --hard,
 *      --no-verify, Push ohne vorherigen Build/Test).
 *   2. Ausdrueckliche Verbote: `commands`-Eintrag mit Praefix `!` (Literal,
 *      kein Regex), z. B. `!kubectl delete namespace`.
 *   3. Port: Tag `guard-port:<dienst>=<port>`.
 *
 * AUS = null Aufwand: ohne Schalter liefert `erzeugeGuardrails` eine
 * eingefrorene Attrappe; die Lektionen werden NICHT gelesen.
 */

import { darfEingeblendetWerden } from '../../einblendung-zulassung.js';
import { istPluginAktiv, type PluginOptionen } from '../registry.js';

export type Urteil = 'allow' | 'warn' | 'block';

export interface Aktion {
  /** Werkzeugname, z. B. "Bash", "Edit". */
  tool: string;
  command?: string;
  path?: string;
  /** Zuvor ERFOLGREICH gelaufene Befehle dieser Sitzung (neueste zuletzt). Fehlt es, gibt es kein Build-Urteil. */
  verlauf?: readonly string[];
}

export interface GuardrailErgebnis {
  verdict: Urteil;
  reason?: string;
  lesson_topic?: string;
  /** Weitere ausgeloeste Regeln (Themen), schwaechere als das Hauptergebnis. */
  weitere?: string[];
}

export interface GuardrailPlugin {
  readonly name: 'guardrails';
  readonly aktiv: boolean;
  /** Anzahl kompilierter Pruefungen (0 wenn aus). */
  readonly pruefungen: number;
  evaluate(action: Aktion): GuardrailErgebnis;
}

export interface RegelLektion {
  topic?: unknown;
  severity?: unknown;
  what_worked?: unknown;
  what_failed?: unknown;
  commands?: unknown;
  tags?: unknown;
  gilt_bis?: unknown;
  [feld: string]: unknown;
}

interface Pruefung {
  topic: string;
  stufe: 'warn' | 'block';
  grund: string;
  trifft(a: Aktion, segmente: Segment[]): boolean;
}

// ── Befehle zerlegen ────────────────────────────────────────────────────────

interface Segment { tokens: string[]; text: string; /** abgestreifte Zuweisungen vorne (PORT=1 cmd) */ zuweisungen: string[] }

const WRAPPER = new Set(['sudo', 'env', 'command', 'time', 'nohup']);
const NUR_ANZEIGE = new Set(['echo', 'printf', 'cat', 'grep', 'rg', 'man', 'which', 'type']);

/** Zerlegt an ; && || | und Zeilenumbruechen; wirft Zuweisungen/Wrapper vorne ab. Anfuehrungszeichen bleiben im Token. */
export function zerlegeBefehl(befehl: string): Segment[] {
  const aus: Segment[] = [];
  let aktuell = '';
  let q: string | null = null;
  const flush = () => {
    const t = aktuell.trim();
    aktuell = '';
    if (!t) return;
    const tokens: string[] = [];
    let tok = '';
    let qq: string | null = null;
    for (const c of t) {
      if (qq) { if (c === qq) qq = null; else tok += c; continue; }
      if (c === '"' || c === "'") { qq = c; continue; }
      if (/\s/.test(c)) { if (tok) { tokens.push(tok); tok = ''; } continue; }
      tok += c;
    }
    if (tok) tokens.push(tok);
    const zuweisungen: string[] = [];
    while (tokens.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[0]!) || WRAPPER.has(tokens[0]!.toLowerCase()))) {
      const t = tokens.shift()!;
      if (t.includes('=')) zuweisungen.push(t);
    }
    if (tokens.length) aus.push({ tokens, text: tokens.join(' ').toLowerCase(), zuweisungen });
  };
  for (let i = 0; i < befehl.length; i++) {
    const c = befehl[i]!;
    if (q) { aktuell += c; if (c === q) q = null; continue; }
    if (c === '"' || c === "'") { q = c; aktuell += c; continue; }
    if (c === ';' || c === '\n' || c === '|' || c === '&') {
      flush();
      continue;
    }
    aktuell += c;
  }
  flush();
  return aus;
}

const istAnzeige = (s: Segment) => NUR_ANZEIGE.has(s.tokens[0]!.toLowerCase());
const erstes = (s: Segment) => s.tokens[0]!.toLowerCase();
const hat = (s: Segment, ...flags: string[]) => s.tokens.some((t) => flags.includes(t.toLowerCase()));

const BUILD_ODER_TEST = /\b(go (build|vet|test)|tsc|npm (run )?(build|test)|npm test|npx tsc|vitest|cargo (build|test|check)|make (build|test)|pytest|mvn (test|verify|package)|gradle (build|test))\b/i;

// ── Katalog: Schluesselwort in der Lektion -> feste Pruefung ───────────────

interface KatalogEintrag {
  id: string;
  /** Muss im Lektionstext stehen, sonst bleibt die Pruefung aus. */
  schluessel: RegExp;
  was: string;
  trifft(a: Aktion, segmente: Segment[]): boolean;
}

const git = (s: Segment, sub: string) => erstes(s) === 'git' && s.tokens.slice(1).some((t) => t.toLowerCase() === sub);

export const KATALOG: readonly KatalogEintrag[] = [
  {
    id: 'force-push',
    schluessel: /force[\s-]?push|push\s+--force|--force-with-lease|push\s+-f\b/i,
    was: 'force-push',
    trifft: (_a, seg) => seg.some((s) => !istAnzeige(s) && git(s, 'push')
      && (hat(s, '--force', '-f', '--force-with-lease', '--force-if-includes') || s.tokens.some((t) => /^\+[^\s]+/.test(t)))),
  },
  {
    id: 'terraform-destroy',
    schluessel: /(terraform|tofu)\s+destroy/i,
    was: 'terraform destroy',
    trifft: (_a, seg) => seg.some((s) => !istAnzeige(s) && ['terraform', 'tofu'].includes(erstes(s))
      && (hat(s, 'destroy') || (hat(s, 'apply') && hat(s, '-destroy', '--destroy')))),
  },
  {
    id: 'reset-hard',
    schluessel: /reset\s+--hard/i,
    was: 'git reset --hard',
    trifft: (_a, seg) => seg.some((s) => !istAnzeige(s) && git(s, 'reset') && hat(s, '--hard')),
  },
  {
    id: 'no-verify',
    schluessel: /--no-verify|skip(ping)?\s+(the\s+)?hooks/i,
    was: '--no-verify',
    trifft: (_a, seg) => seg.some((s) => !istAnzeige(s) && erstes(s) === 'git' && hat(s, '--no-verify', '-n') && (git(s, 'commit') || git(s, 'push'))
      && !(git(s, 'push') && hat(s, '-n') && !hat(s, '--no-verify'))), // `git push -n` ist --dry-run
  },
  {
    id: 'push-ohne-build',
    schluessel: /(build|tsc|vet|tests?)\b[^.\n]{0,60}\bbefore\b[^.\n]{0,30}\bpush|before\s+(every\s+|each\s+|any\s+)?push|vor\s+(jedem\s+|dem\s+)?push/i,
    was: 'git push without a prior build/test run',
    trifft: (a, seg) => Array.isArray(a.verlauf)
      && seg.some((s) => !istAnzeige(s) && git(s, 'push') && !hat(s, '--dry-run', '-n'))
      && !a.verlauf.some((v) => BUILD_ODER_TEST.test(v)),
  },
];

// ── Kompilieren ─────────────────────────────────────────────────────────────

const REGEL_THEMA = /^(rule|forbidden):/i;

function text(l: RegelLektion): string {
  return `${String(l.topic ?? '')}\n${String(l.what_worked ?? '')}\n${String(l.what_failed ?? '')}`;
}

function kurz(l: RegelLektion): string {
  const t = String(l.what_worked || l.what_failed || '').replace(/\s+/g, ' ').trim();
  return t.length > 160 ? `${t.slice(0, 160)}…` : t;
}

/** Eine Lektion, die eine Pruefung speisen darf. */
export function istAktiveRegel(l: RegelLektion, jetzt: Date = new Date()): boolean {
  if (!darfEingeblendetWerden(l as never)) return false;
  const bis = Date.parse(String(l.gilt_bis ?? ''));
  if (!Number.isNaN(bis) && bis <= jetzt.getTime()) return false; // Tatsache abgelaufen (Bi-Temporal)
  const topic = String(l.topic ?? '');
  const critical = String(l.severity ?? '').toLowerCase() === 'critical';
  return REGEL_THEMA.test(topic) || critical;
}

function stufeVon(l: RegelLektion): 'warn' | 'block' {
  const hartes = REGEL_THEMA.test(String(l.topic ?? '')) && String(l.severity ?? '').toLowerCase() === 'critical';
  return hartes ? 'block' : 'warn';
}

const FLAGS_PORT = /^(?:--port|-p)$/i;

function portPruefung(l: RegelLektion, tag: string, topic: string, stufe: 'warn' | 'block'): Pruefung | null {
  const m = /^guard-port:([a-z0-9._-]{1,40})=(\d{1,5})$/i.exec(tag.trim());
  if (!m) return null;
  const dienst = m[1]!.toLowerCase();
  const soll = m[2]!;
  return {
    topic, stufe,
    grund: `port for "${dienst}" must be ${soll}`,
    trifft(a, seg) {
      const wort = new RegExp(`(^|[^a-z0-9])${dienst.replace(/[.]/g, '\\.')}([^a-z0-9]|$)`, 'i');
      return seg.some((s) => {
        if (istAnzeige(s) || !wort.test(s.text)) return false;
        const alle = [...s.zuweisungen, ...s.tokens];
        for (let i = 0; i < alle.length; i++) {
          const t = alle[i]!;
          let ist: string | undefined;
          if (FLAGS_PORT.test(t)) ist = alle[i + 1];
          else {
            const g = /^(?:--port=|PORT=)(\d{1,5})$/i.exec(t);
            if (g) ist = g[1];
          }
          if (ist !== undefined && /^\d{1,5}$/.test(ist) && ist !== soll) return true;
        }
        return false;
      });
    },
  };
}

/** Lektionen -> Pruefungen. Rein, wirft nie. */
export function kompiliere(lektionen: readonly RegelLektion[], jetzt: Date = new Date()): Pruefung[] {
  const aus: Pruefung[] = [];
  for (const l of lektionen) {
    try {
      if (!l || !istAktiveRegel(l, jetzt)) continue;
      const topic = String(l.topic ?? '');
      const stufe = stufeVon(l);
      const t = text(l);
      for (const k of KATALOG) {
        if (!k.schluessel.test(t)) continue;
        aus.push({ topic, stufe, grund: `${k.was} — ${kurz(l)}`, trifft: k.trifft });
      }
      const befehle = Array.isArray(l.commands) ? (l.commands as unknown[]) : [];
      for (const c of befehle) {
        const s = String(c ?? '').trim();
        if (!s.startsWith('!')) continue;
        const lit = s.slice(1).trim().replace(/\s+/g, ' ').toLowerCase();
        if (lit.length < 4) continue; // zu kurz = zu viele Fehlalarme
        aus.push({
          topic, stufe, grund: `forbidden command "${lit}" — ${kurz(l)}`,
          trifft: (_a, seg) => seg.some((x) => !istAnzeige(x) && (x.text === lit || x.text.startsWith(`${lit} `))),
        });
      }
      const tags = Array.isArray(l.tags) ? (l.tags as unknown[]) : [];
      for (const tag of tags) {
        const p = portPruefung(l, String(tag ?? ''), topic, stufe);
        if (p) aus.push(p);
      }
    } catch { /* eine kaputte Lektion darf die anderen nicht stoppen */ }
  }
  return aus;
}

// ── Das Plugin ──────────────────────────────────────────────────────────────

const ERLAUBT: GuardrailErgebnis = Object.freeze({ verdict: 'allow' }) as GuardrailErgebnis;

/** Die Attrappe fuer "aus": eine Konstante, nichts zu rechnen. */
export const GUARDRAILS_AUS: GuardrailPlugin = Object.freeze({
  name: 'guardrails' as const,
  aktiv: false,
  pruefungen: 0,
  evaluate: () => ERLAUBT,
});

/** Aus fertigen Lektionen, ohne Schalterpruefung (fuer Tests und eigene Einbindung). */
export function baueGuardrails(lektionen: readonly RegelLektion[], jetzt: Date = new Date()): GuardrailPlugin {
  const liste = kompiliere(lektionen, jetzt);
  if (liste.length === 0) return { name: 'guardrails', aktiv: true, pruefungen: 0, evaluate: () => ERLAUBT };
  return {
    name: 'guardrails',
    aktiv: true,
    pruefungen: liste.length,
    evaluate(a: Aktion): GuardrailErgebnis {
      try {
        const befehl = typeof a?.command === 'string' ? a.command : '';
        if (!befehl) return ERLAUBT; // Kataloge und Verbote greifen nur auf Befehle
        const seg = zerlegeBefehl(befehl);
        if (seg.length === 0) return ERLAUBT;
        const treffer = liste.filter((p) => { try { return p.trifft(a, seg); } catch { return false; } });
        if (treffer.length === 0) return ERLAUBT;
        treffer.sort((x, y) => (x.stufe === y.stufe ? 0 : x.stufe === 'block' ? -1 : 1));
        const [haupt, ...rest] = treffer as [Pruefung, ...Pruefung[]];
        const weitere = [...new Set(rest.map((r) => r.topic).filter((t) => t !== haupt.topic))];
        return {
          verdict: haupt.stufe,
          reason: `Rule ${haupt.topic}: ${haupt.grund}`,
          lesson_topic: haupt.topic,
          ...(weitere.length ? { weitere } : {}),
        };
      } catch {
        return ERLAUBT; // eine Wache, die abstuerzt, darf die Arbeit nie sperren
      }
    },
  };
}

/**
 * Einstieg. Aus (Normalzustand): feste Attrappe, `lektionen` wird NICHT gelesen.
 * `lektionen` darf ein Array oder ein Lieferant sein, damit auch das Laden
 * der Lektionen erst bei eingeschaltetem Modul passiert.
 */
export function erzeugeGuardrails(
  lektionen: readonly RegelLektion[] | (() => readonly RegelLektion[]),
  o: PluginOptionen & { jetzt?: Date } = {},
): GuardrailPlugin {
  if (!istPluginAktiv('guardrails', o)) return GUARDRAILS_AUS;
  let liste: readonly RegelLektion[];
  try { liste = typeof lektionen === 'function' ? lektionen() : lektionen; } catch { return GUARDRAILS_AUS; }
  return baueGuardrails(liste, o.jetzt);
}

// ── Hook-Adapter (rein; Verdrahtung in ambient-hooks ist bewusst NICHT Teil dieses PR) ──

/** PreToolUse-Nutzlast -> Aktion, oder null wenn das Werkzeug nichts zu pruefen gibt. */
export function aktionAusHook(p: { tool_name?: unknown; tool_input?: { command?: unknown; file_path?: unknown } }, verlauf?: readonly string[]): Aktion | null {
  const tool = typeof p?.tool_name === 'string' ? p.tool_name : '';
  if (!tool) return null;
  const command = typeof p.tool_input?.command === 'string' ? p.tool_input.command : undefined;
  const path = typeof p.tool_input?.file_path === 'string' ? p.tool_input.file_path : undefined;
  if (!command && !path) return null;
  return { tool, ...(command ? { command } : {}), ...(path ? { path } : {}), ...(verlauf ? { verlauf } : {}) };
}

/** Antwort fuer Claude Code (PreToolUse). allow -> null (nichts ausgeben). */
export function hookAntwort(e: GuardrailErgebnis): Record<string, unknown> | null {
  if (e.verdict === 'allow') return null;
  if (e.verdict === 'block') {
    return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: e.reason } };
  }
  return { systemMessage: `⚠️ cachly guardrail: ${e.reason}` };
}
