/**
 * Werkzeug `agent_inbox`: Post an andere KI-Werkzeuge senden und eigene lesen.
 *
 * KI-Postfach Stufe 3, Welle A (.agent/cachly/BAUPLAN-postfach-stufe-3.md, E4).
 * Bis Stufe 2 schrieb ein Werkzeug Post per learn_from_attempts und musste die
 * Konvention kennen (Topic inbox:<an>:<datum>-<stichwort>, Tags for-/from-).
 * Jetzt baut der Server Topic und Tags selbst (POST /postfach) und filtert wie
 * bei jeder Lektion: Geheimnisse, Personendaten, eingeschleuste Anweisungen.
 *
 * Lesen: GET /postfach mit eigenem Leser (`m-`, je Server-Prozess und Konto)
 * und vollem Text (voll=1, bis 4.000 Zeichen). Danach quittiert das Werkzeug:
 * der naechste Aufruf zeigt nur Neues, `all` zeigt auch Gelesenes (7 Tage).
 * Der Prompt-Hook hat einen anderen Leser (die Sitzung) und zeigt neue Post
 * trotzdem; die Quittung hier zaehlt nur fuer "also shown in N other sessions".
 */

import { createHash } from 'node:crypto';
import { hostname } from 'node:os';
import { rahmeEin } from '../einblendung-rahmen.js';
import { schwaerze } from '../geheimnis-filter.js';
import { clientName, ermittleQuelle } from '../herkunft.js';
import {
  POSTFACH_HINWEIS, absenderVon, zeitText, zustellbar, type PostfachNachricht,
} from '../postfach.js';

type ApiFetch = <T>(path: string, options?: RequestInit) => Promise<T>;

export const POSTFACH_TOOL_NAMES = new Set(['agent_inbox']);

/** Hoechstens so viele Zeichen je Nachricht (wie der Server mit voll=1). */
export const POSTFACH_TEXT_MAX = 4000;
/** Hoechstens so viele Nachrichten je Lesen. */
const LESEN_LIMIT = 10;
const NAME_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const START = Date.now();

/**
 * Eigener Name aus dem MCP-Client: claude-code -> claude, cursor-vscode -> cursor.
 * Unbekannte Clients: ihr Name als Kennung (klein, a-z0-9-), '' ohne Client.
 */
export function absenderAusClient(client: string): string {
  const n = String(client ?? '').trim().toLowerCase();
  if (!n) return '';
  const bekannt: Array<[string, string]> = [
    ['claude', 'claude'], ['cursor', 'cursor'], ['antigravity', 'antigravity'], ['grok', 'grok'],
    ['windsurf', 'windsurf'], ['codex', 'codex'], ['gemini', 'gemini'], ['copilot', 'copilot'],
    ['visual studio code', 'copilot'], ['vscode', 'copilot'], ['zed', 'zed'],
  ];
  for (const [teil, name] of bekannt) if (n.includes(teil)) return name;
  return n.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '');
}

function eigenerName(as: unknown): string {
  if (typeof as === 'string' && as.trim()) return absenderAusClient(as);
  const ausSchalter = String(process.env.CACHLY_POSTFACH_NAME ?? '').trim().toLowerCase();
  if (ausSchalter && NAME_RE.test(ausSchalter)) return ausSchalter;
  return absenderAusClient(clientName());
}

/** Leser dieses Werkzeugs: je Server-Prozess und Konto, nur als Hashwert. */
export function werkzeugLeser(name: string, principal = ermittleQuelle().principal ?? ''): string {
  const roh = `${hostname()}|${process.pid}|${START}|${principal}|${name}`;
  return `m-${createHash('sha1').update(roh).digest('hex').slice(0, 16)}`;
}

function fehlt(was: string): string {
  return `⚠️ **agent_inbox** – ${was}`;
}

interface SendenAntwort {
  ok?: boolean;
  topic?: string;
  proposed?: boolean;
  geschwaerzt?: unknown;
  tuersteher?: unknown;
}

async function senden(instanz: string, args: Record<string, unknown>, ich: string, apiFetch: ApiFetch): Promise<string> {
  const an = String(args.to ?? '').trim().toLowerCase();
  const text = String(args.message ?? '').trim();
  const betreff = String(args.subject ?? '').trim();
  const antwortAuf = String(args.reply_to ?? '').trim();
  const artRoh = String(args.kind ?? '').trim().toLowerCase();
  if (artRoh && artRoh !== 'info' && artRoh !== 'handoff') {
    return fehlt('`kind` must be "info" or "handoff".');
  }
  if (!NAME_RE.test(an)) return fehlt('`to` is required: the recipient tool, e.g. claude, cursor, antigravity, grok.');
  if (!text) return fehlt('`message` is required. Put the request in the first 100 characters.');
  if ([...text].length > POSTFACH_TEXT_MAX) return fehlt(`\`message\` has ${[...text].length} characters, at most ${POSTFACH_TEXT_MAX}.`);

  const r = await apiFetch<SendenAntwort>(`/api/v1/instances/${encodeURIComponent(instanz)}/postfach`, {
    method: 'POST',
    body: JSON.stringify({
      an,
      von: ich,
      betreff,
      text,
      ...(antwortAuf ? { antwort_auf: antwortAuf } : {}),
      ...(artRoh === 'handoff' ? { art: 'handoff' } : {}),
    }),
  });
  const handoffHinweis = artRoh === 'handoff' ? ' (🤝 team handoff)' : '';
  const zeilen = [`📮 Message for **${an}** saved (from ${ich})${handoffHinweis}.`, `Topic: \`${r.topic ?? '?'}\``];
  if (r.proposed) {
    zeilen.push('⏳ Your role needs approval: an admin of this Brain must approve it before anyone sees it.');
  } else {
    zeilen.push(`${an} sees it in its next prompt (cachly hook) or with agent_inbox(action="read", as="${an}").`);
  }
  const geschwaerzt = Number(r.geschwaerzt ?? 0);
  if (Number.isFinite(geschwaerzt) && geschwaerzt > 0) zeilen.push(`🔒 ${geschwaerzt} secret(s) were redacted before saving.`);
  const verdacht = Array.isArray(r.tuersteher) ? r.tuersteher.length : r.tuersteher ? 1 : 0;
  if (verdacht > 0) zeilen.push('🚧 The gatekeeper flagged the text (instructions or a risky command). Flagged messages are not delivered.');
  return zeilen.join('\n');
}

async function lesen(instanz: string, args: Record<string, unknown>, ich: string, apiFetch: ApiFetch): Promise<string> {
  const alle = args.all === true || args.all === 'true';
  const leser = werkzeugLeser(ich);
  const basis = `/api/v1/instances/${encodeURIComponent(instanz)}/postfach`;
  const r = await apiFetch<{ nachrichten?: PostfachNachricht[] }>(
    `${basis}?an=${ich}&leser=${leser}&voll=1&limit=${LESEN_LIMIT}${alle ? '&alle=1' : ''}`,
  );
  const post = (Array.isArray(r?.nachrichten) ? r.nachrichten : []).filter((n) => zustellbar(n, `inbox:${ich}:`));
  if (post.length === 0) {
    return alle
      ? `📭 No messages for ${ich} in the last 7 days.`
      : `📭 No unread messages for ${ich}. Older ones: agent_inbox(action="read", all=true).`;
  }

  const zeilen = [`📬 ${post.length} message${post.length === 1 ? '' : 's'} for ${ich} (inbox:${ich}), newest first:`];
  for (const n of post) {
    const handoff = (n.tags ?? []).includes('kind-handoff') ? ' · 🤝 team handoff' : '';
    const gelesen = n.schon_gelesen ? ' · already read' : '';
    zeilen.push('', `### from ${absenderVon(n)} · ${zeitText(n.erstellt)} · ${n.topic}${handoff}${gelesen}`);
    zeilen.push(schwaerze(String(n.what_worked ?? '')).text.trim() || '(empty)');
  }
  zeilen.push('', `Reply: agent_inbox(action="send", to="<sender>", reply_to="<topic>", message="...")`);

  const neu = post.filter((n) => !n.schon_gelesen && typeof n.id === 'string' && n.id).map((n) => n.id as string);
  if (neu.length > 0) {
    try {
      await apiFetch(`${basis}/quittung`, { method: 'POST', body: JSON.stringify({ an: ich, leser, ids: neu }) });
    } catch {
      // Lieber doppelt als verloren: ohne Quittung zeigt der naechste Aufruf sie noch einmal.
    }
  }
  return rahmeEin(zeilen.join('\n'), POSTFACH_HINWEIS);
}

export async function handlePostfachTool(
  name: string,
  args: Record<string, unknown>,
  _getConnection: unknown,
  apiFetch: ApiFetch,
): Promise<string | null> {
  if (!POSTFACH_TOOL_NAMES.has(name)) return null;
  const instanz = String(args.instance_id ?? '').trim();
  if (!instanz) return fehlt('no Brain configured. Run `npx @cachly-dev/mcp-server setup` or pass instance_id.');
  const ich = eigenerName(args.as);
  if (!NAME_RE.test(ich)) return fehlt('`as` is required here: your own tool name, e.g. claude, cursor, antigravity.');
  const aktion = String(args.action ?? '').trim().toLowerCase();
  if (aktion === 'send') return senden(instanz, args, ich, apiFetch);
  if (aktion === 'read') return lesen(instanz, args, ich, apiFetch);
  return fehlt('`action` must be "send" or "read".');
}
