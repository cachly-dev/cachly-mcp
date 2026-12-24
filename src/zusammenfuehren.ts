/**
 * Dieselbe Aussage unter zwei Themennamen: beim Schreiben EINE Lektion daraus machen.
 *
 * ── Warum so eng ────────────────────────────────────────────────────────────
 *
 * Am 13.08.2026 löschte eine "Duplikat"-Regel 529 von 626 Lektionen
 * (doppel-kandidat.ts). Eine falsche Zusammenführung ist teurer als eine Dublette:
 * "Port 5433" und "Port 6543", "vor" und "nach", "darf" und "muss" liegen für
 * jede Ähnlichkeitszahl dicht beieinander und sagen Verschiedenes. Deshalb
 * entscheidet hier keine Ähnlichkeit, sondern Gleichheit:
 *
 *   Zwei Texte sagen dasselbe, wenn nach dem Weglassen von Satzzeichen,
 *   Auszeichnung, Großschreibung, Umlaut-Schreibweise und Artikeln DIESELBEN
 *   Wörter in DERSELBEN Reihenfolge übrig bleiben.
 *
 * Eine andere Zahl, eine Verneinung, vertauschte Wörter: schon verschieden. Mit
 * anderen Worten Geschriebenes bleibt getrennt; darauf weist weiter doppelHinweis hin.
 *
 * ── Was verlorengeht: nichts ────────────────────────────────────────────────
 *
 * Bringt die zweite Fassung etwas Eigenes mit (Kontext, Befehl, Frist,
 * Versionsbereich), wird nicht zusammengeführt. Dateien, Etiketten und
 * Suchfragen werden vereinigt, der zweite Name bleibt als `auch_unter` abrufbar.
 */

/** Tragen nichts zur Aussage bei. KEINE Verneinung, kein Modalverb, keine Präposition. */
const FUELLWOERTER = new Set(
  ('the a an is are that and also then it der die das den dem des ein eine einen einem einer eines ist sind dass und auch dann es').split(' '),
);

/** Kürzer ist kein Satz, an dem sich Gleichheit ablesen ließe ("Fixed it."). */
export const MINDEST_WOERTER = 8;

/** Die Aussage eines Textes als Wortfolge. */
export function aussage(text: unknown): string[] {
  const t = String(text ?? '').normalize('NFKC')
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/Ä/g, 'Ae').replace(/Ö/g, 'Oe').replace(/Ü/g, 'Ue').replace(/ß/g, 'ss')
    .replace(/(?<=\p{L})-(?=\p{L})/gu, ' ');
  const aus: string[] = [];
  // Vergleichszeichen und alleinstehende Sterne (cron) sind Teil der Aussage.
  for (const [roh] of t.matchAll(/(?<=^|\s)\*(?=\s|$)|[<>=!&|]+|[\p{L}\p{N}_$~@#%+./:\\'’-]+/gu)) {
    if (/^[<>=!&|]+$/.test(roh)) { if (!/^!+$/.test(roh)) aus.push(roh); continue; }
    if (roh === '*') { aus.push(roh); continue; }
    const w = roh.replace(/’/g, "'").replace(/[.:/'-]+$/g, '').replace(/^[:']+/, '');
    if (!/[\p{L}\p{N}]/u.test(w)) continue;
    // Schalter sind groß und klein verschieden (-d, -D).
    const klein = /^-{1,2}\w/.test(w) ? w : w.toLowerCase();
    if (!FUELLWOERTER.has(klein)) aus.push(klein);
  }
  return aus;
}

const gleich = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((w, i) => w === b[i]);

/** Kategorien vor dem Doppelpunkt, die nur sagen, WAS FÜR eine Notiz es ist, nicht wofür sie gilt. */
const NOTIZART = new Set('fix debug bug issue error note lesson learned deploy infra ops ci config misc general tip howto'.split(' '));
const NACHSILBE = /^(?:\d{1,2}|v\d+|neu|new|again|copy|kopie|final)$/;

/**
 * Dürfen zwei Themennamen dieselbe Lektion meinen? `env:staging-backup` und
 * `env:production-backup` nicht, auch wenn der Text gleich ist: dann steht der
 * Geltungsbereich NUR im Namen. Ein Unterschied zählt also nur dann nicht, wenn das
 * Wort eine Notizart ist oder im Text selbst steht. `web:x` und `bug:x` widersprechen
 * sich nicht ("bug" nennt keinen Bereich), `web:x` und `api:x` schon.
 */
export function themenVertraeglich(a: string, b: string, text: readonly string[]): boolean {
  const zerlege = (t: string) => new Set(aussage(t.replace(/[:_/.-]+/g, ' ')));
  const wa = zerlege(a), wb = zerlege(b);
  const imText = new Set(text.flatMap((w) => [w, ...w.split(/[./:_-]+/)]));
  const nurIn = (x: Set<string>, y: Set<string>) => [...x].filter((w) => !y.has(w) && !NOTIZART.has(w) && !imText.has(w));
  const kategorie = (t: string) => (t.includes(':') ? t.slice(0, t.indexOf(':')).toLowerCase() : '');
  const ka = kategorie(a), kb = kategorie(b);
  const nurA = nurIn(wa, wb).filter((w) => !(w === ka && NOTIZART.has(kb)));
  const nurB = nurIn(wb, wa).filter((w) => !(w === kb && NOTIZART.has(ka)));
  // "x" und "x-2": eine angehängte Zählung. "shard-1" und "shard-2" bleiben verschieden.
  if (nurA.length === 0) return nurB.every((w) => NACHSILBE.test(w));
  if (nurB.length === 0) return nurA.every((w) => NACHSILBE.test(w));
  return false;
}

type L = Record<string, unknown>;
const liste = (x: unknown): string[] => (Array.isArray(x) ? x.filter((e): e is string => typeof e === 'string' && e.trim() !== '') : []);
const leer = (x: unknown): boolean => x === undefined || x === null || x === '' || (Array.isArray(x) && x.length === 0);

/** Sagt die neue Fassung nichts, was die alte nicht schon sagt? (Text, Fehlversuch, Kontext, Befehle) */
export function bringtNichtsNeues(alt: L, neu: L): boolean {
  const text = aussage(neu.what_worked);
  if (text.length < MINDEST_WOERTER || !gleich(text, aussage(alt.what_worked))) return false;
  if (alt.outcome !== neu.outcome) return false;
  for (const feld of ['what_failed', 'context'] as const) {
    if (!leer(neu[feld]) && !gleich(aussage(neu[feld]), aussage(alt[feld]))) return false;
  }
  const befehle = new Set(liste(alt.commands));
  return liste(neu.commands).every((b) => befehle.has(b));
}

/** Felder, die eine eigene Aussage tragen. Setzt der Schreiber eines, bleibt die Lektion eigenständig. */
const EIGENSTAENDIG = ['ersetzt', 'gilt_ab', 'gilt_fuer', 'laeuft_ab', 'depends_on', 'service', 'group'] as const;

/** Die vorhandene Lektion, in der die neue aufgeht, oder null. */
export function findeGleiche(neu: L & { topic: string }, kandidaten: readonly L[]): (L & { topic: string }) | null {
  if (EIGENSTAENDIG.some((f) => !leer(neu[f]))) return null;
  const text = aussage(neu.what_worked);
  for (const k of kandidaten) {
    if (typeof k.topic !== 'string' || k.topic === neu.topic) continue;
    if (!leer(k.ersetzt_durch) || k.state === 'archived' || !leer(k.pruefung_gefallen_am)) continue;
    if (bringtNichtsNeues(k, neu) && themenVertraeglich(k.topic, neu.topic, text)) return k as L & { topic: string };
  }
  return null;
}

const RANG: Record<string, number> = { minor: 0, major: 1, critical: 2 };

/** Vereinigt Dateien, Etiketten und Suchfragen; der Text der vorhandenen Lektion bleibt. */
export function fuehreZusammen(alt: L, neu: L & { topic: string }, fragenMax = 20): L {
  const union = (a: unknown, b: unknown): string[] => [...new Set([...liste(a), ...liste(b)])];
  const aus: L = { ...alt, auch_unter: union(alt.auch_unter, [neu.topic]) };
  for (const f of ['file_paths', 'tags'] as const) {
    const u = union(alt[f], neu[f]);
    if (u.length > 0) aus[f] = u;
  }
  const fragen = union(alt.search_questions, neu.search_questions).slice(0, fragenMax);
  if (fragen.length > 0) aus.search_questions = fragen;
  // Die Wichtigkeit steigt, sie sinkt nicht durch eine zweite Notiz.
  if ((RANG[String(neu.severity)] ?? -1) > (RANG[String(alt.severity)] ?? 1)) aus.severity = neu.severity;
  return aus;
}

/** Unter welchem Namen liegt eine zusammengeführte Lektion heute? */
export function findeUnterNebennamen(docs: ReadonlyArray<{ key: string; content: string }>, topic: string): string | null {
  for (const d of docs) {
    if (!d.content.includes('"auch_unter"')) continue;
    try {
      const l = JSON.parse(d.content) as L;
      if (typeof l.topic === 'string' && liste(l.auch_unter).includes(topic)) return l.topic;
    } catch { /* unlesbar: kein Nebenname */ }
  }
  return null;
}
