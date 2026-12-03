/**
 * Post ist Post: Postfach-Lektionen fallen aus dem Kandidatenkreis, nicht aus
 * der Trefferliste (KI-Postfach Stufe 3, Welle B, BAUPLAN-postfach-stufe-3.md E7).
 *
 * Nachrichten zwischen KI-Werkzeugen sind Lektionen mit dem Topic
 * `inbox:<empfaenger>:<datum>-<stichwort>`. Sie kommen ueber den 📬-Block des
 * Hooks und `agent_inbox` an. Im Briefing und im Lektionsblock verdraengten sie
 * Fachwissen: gemessen am 03.12.2026 standen 8 Postfach-Lektionen im Briefing
 * von session_start (neutraler Fokus, Haus-Brain), 4 davon an ein anderes
 * Werkzeug gerichtet.
 *
 * Gefiltert wird VOR der Reihung, damit die Trefferzahl voll bleibt.
 * Ausnahme: ausdruecklicher Zugriff. Wer selbst nach `inbox:` fragt (Fokus,
 * Frage, team_recall mit Topic, recall_best_solution), bekommt die Post wie bisher.
 */

const POSTFACH_PRAEFIX = /^inbox:/i;
const FRAGE_NACH_POST = /(^|[^a-z0-9])inbox:/i;

/** Ist diese Lektion eine Nachricht aus dem KI-Postfach? */
export function istPostfachThema(topic: unknown): boolean {
  return typeof topic === 'string' && POSTFACH_PRAEFIX.test(topic.trim());
}

/** Fragt jemand ausdruecklich nach Post? Dann bleibt sie im Ergebnis. */
export function fragtNachPost(text: unknown): boolean {
  return typeof text === 'string' && FRAGE_NACH_POST.test(text);
}

/** Wie der Hook: Post, die aelter ist, liest die Sitzung bei Bedarf selbst. */
export const BRIEFING_POST_FENSTER_MS = 24 * 60 * 60_000;

/**
 * Die EINE Postfach-Zeile im Briefing (Abnahme B2: 0 Lektionen, genau 1 Zeile).
 * Gezaehlt wird Post an `name` aus den letzten 24 h; ohne Namen (HTTP-Modus,
 * kein Client bekannt) alle Post, mit Hinweis auf `as`. Ohne Post: keine Zeile.
 */
export function postfachZeile(
  post: ReadonlyArray<{ topic?: unknown; ts?: unknown }>,
  name: string,
  jetzt: number = Date.now(),
): string[] {
  const praefix = name ? `inbox:${name}:` : 'inbox:';
  const zahl = post.filter((p) => {
    const t = Date.parse(String(p.ts ?? ''));
    return String(p.topic ?? '').toLowerCase().startsWith(praefix) && Number.isFinite(t) && jetzt - t <= BRIEFING_POST_FENSTER_MS;
  }).length;
  if (zahl === 0) return [];
  const mz = zahl === 1 ? '' : 's';
  return name
    ? [`📬 ${zahl} inbox message${mz} for ${name} in the last 24 h · read: agent_inbox(action="read")`, '']
    : [`📬 ${zahl} inbox message${mz} in the last 24 h · read: agent_inbox(action="read", as="<your tool>")`, ''];
}
