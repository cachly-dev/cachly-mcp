/**
 * Die ersten Lektionen ueber HTTPS, fuer `setup` und `autopilot`, wenn der Port des Brains gesperrt ist (Firmennetz,
 * Hotel, manche Router).
 *
 * ── Warum (Kaltstart-Audit, 28.12.2026) ─────────────────────────────────────
 *
 * brain_from_git und brain_seed_starter brauchen die direkte Verbindung. War sie zu, endete die Einrichtung mit null
 * Lektionen und zwei abgeschnittenen Fehlermeldungen, und darunter stand "Brain is ready". HTTPS geht an dieser Stelle
 * immer: Konto und Instanz kamen gerade darueber.
 *
 * Dieselben Regeln wie brain_from_git (git-lektionen.ts), jede Lektion mit ihrem Projekt. Was schon im Brain steht,
 * bleibt unberuehrt. Gibt Git nichts her und ist das Brain leer, kommt der Startvorrat. Kam nichts an, steht in `grund`
 * warum: "nothing new to save" waere sonst dieselbe Luege wie vorher "Brain is ready".
 */
import { resolve } from 'node:path';
import { leseCommits } from './git-lektionen.js';
import { KONTO_ADRESSE } from './konto-bruecke.js';
import { ursachenCodes } from './netz-fehler.js';
import { projektStempel } from './projekt-bereich.js';
import { LERN_FRIST_MS, gitAnfragen, sende, standardGitLog, startvorratAnfragen, type HookImportUmfeld } from './startwissen-hook.js';
import { ausschlussGrund, echteGitWurzel } from './startwissen.js';

/** `adresse` steht da, wenn Wiederholen nichts hilft: Hier geht es weiter. */
interface Absage { grund: string; adresse?: string }
export interface HttpsImport extends Partial<Absage> { art: 'git' | 'startvorrat'; gesendet: number; thema: string }

/** Warum ein Aufruf nichts brachte: der Status mit dem Satz der API, der Netzfehler oder eine fremde Antwort. */
async function absageVon(was: unknown): Promise<Absage> {
  if (was instanceof Response) {
    const j = await was.json().catch(() => null) as { error?: unknown; upgrade_url?: unknown; renew_url?: unknown } | null;
    const grund = `HTTP ${was.status}${typeof j?.error === 'string' && j.error ? `: ${j.error}` : ''}`;
    if (was.status >= 500 || [408, 409, 429].includes(was.status)) return { grund };
    const weg = [j?.upgrade_url, j?.renew_url].find((u) => typeof u === 'string' && u.startsWith('https://cachly.dev/'));
    return { grund, adresse: weg ? String(weg) : KONTO_ADRESSE };
  }
  if (was instanceof SyntaxError) return { grund: 'something on the way answered instead of cachly, for example a proxy' };
  const code = ursachenCodes(was)[0];
  return { grund: code === 'TimeoutError' ? 'cachly did not answer in time' : `cachly did not answer${code ? ` (${code})` : ''}` };
}

/** Die Themen im Brain, oder warum sie nicht zu lesen sind. */
async function vorhandeneThemen(u: HookImportUmfeld, holen: typeof fetch): Promise<Set<string> | Absage> {
  try {
    const r = await holen(`${u.cfg.apiUrl}/api/v1/instances/${u.cfg.instanceId}/export`, {
      headers: { Authorization: `Bearer ${u.cfg.jwt}` }, signal: AbortSignal.timeout(LERN_FRIST_MS),
    });
    if (!r.ok) return await absageVon(r);
    const { lessons, note } = await r.json() as { lessons?: Array<{ topic?: unknown }>; note?: unknown };
    if (!Array.isArray(lessons)) throw new SyntaxError();
    // Eine startende Instanz antwortet leer, aber mit `note`.
    return lessons.length || !note ? new Set(lessons.map((l) => String(l?.topic ?? ''))) : { grund: 'the Brain is still starting' };
  } catch (e) { return absageVon(e); }
}

export async function importiereUeberHttps(u: HookImportUmfeld): Promise<HttpsImport> {
  const holen = u.fetchFn ?? fetch;
  const da = await vorhandeneThemen(u, holen);
  if (!(da instanceof Set)) return { art: 'git', gesendet: 0, thema: '', ...da };
  const gefunden = await (u.gitWurzel ?? echteGitWurzel)(resolve(u.projekt || '.'));
  // Das Heimverzeichnis ist nur bei Dotfiles ein Repo: Dessen Verlauf ist privat und kein Projekt (wie importiereStartwissen).
  const wurzel = gefunden && !ausschlussGrund(gefunden, u.env) ? gefunden : '';
  let log = '';
  // Ein Repo ohne Commit: git log scheitert. Dann gibt es nichts zu lernen.
  if (wurzel) try { log = (u.gitLog ?? standardGitLog)(wurzel); } catch { /* leer */ }
  const projekt = wurzel ? projektStempel(wurzel) : undefined;
  const ausGit = gitAnfragen(leseCommits(log)).filter((a) => !da.has(a.topic)).map((a) => ({ ...a, ...(projekt ? { projekt } : {}) }));
  const vorrat = !ausGit.length && !da.size;
  const anfragen = vorrat ? startvorratAnfragen() : ausGit;
  const thema = anfragen.find((a) => a.topic.startsWith('fix:'))?.topic ?? anfragen[0]?.topic ?? '';
  // sende() zaehlt nur, was ankam. Der letzte Fehlschlag sagt, warum es nichts war.
  let zuletzt: unknown;
  const mitgehoert = (async (...a: Parameters<typeof fetch>) => {
    try { const r = await holen(...a); if (!r.ok) zuletzt = r; return r; } catch (e) { zuletzt = e; throw e; }
  }) as typeof fetch;
  const gesendet = await sende({ ...u, fetchFn: mitgehoert }, anfragen);
  return { art: vorrat ? 'startvorrat' : 'git', gesendet, thema, ...(anfragen.length && !gesendet ? await absageVon(zuletzt) : {}) };
}
