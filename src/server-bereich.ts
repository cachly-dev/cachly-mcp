/**
 * Die Projekt-Trennung im MCP-Server (Regeln und Belege: projekt-bereich.ts).
 *
 * Der Server kennt sein Projekt aus drei Quellen, die erste gewinnt:
 *   1. `workspace_path` aus session_start. Editoren mit EINEM Server fuer alles (Cursor, Antigravity mit globaler
 *      Konfiguration) starten ihn nicht im Projekt; dort sagt oft nur dieser Wert, wo gearbeitet wird.
 *   2. die Wurzel, die der Klient selbst nennt (MCP roots, index.ts)
 *   3. CLAUDE_PROJECT_DIR, CACHLY_WORKSPACE, der Ordner des Prozesses (startwissen.ts waehleProjektOrdner)
 * Im HTTP-Modus gibt es keinen Ordner des Nutzers. Dort sagen die Kopfzeilen X-Cachly-Project-Id/-Name, wo gearbeitet
 * wird: der lokale Server schickt sie mit, wenn nur :443 offen ist (https-fallback.ts). Ohne sie wird nicht getrennt.
 */
import { existsSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  andereProjekte, fremdesProjekt, istEigenes, kontextFuer, merkeGebundene, merkeProjekte, projektStempel, sichtVon, stempelNachUpdate, zaehlung,
  type ProjektKontext, type ProjektLektion, type ProjektStempel,
} from './projekt-bereich.js';
import { heimOrdner } from './credentials.js';
import { projektHeader } from './projekt-id.js';
import { istMehrmandant, mandantKontext } from './remote-zugang.js';
import { abgeschaltet } from './schalter.js';
import { waehleProjektOrdner } from './startwissen.js';

let _ordner = '';
let _vomKlienten = '';
/** Namen der Projekte, die im selben Editorfenster offen sind. */
let _imFenster: string[] = [];
/** Projekte, deren Ordner ein Aufruf in diesem Prozess genannt hat, und wann zuletzt. */
const _genannt = new Map<string, number>();
const GENANNT_MS = 12 * 3_600_000;
const _gemerkt = new Set<string>();

/** Ein Ordner, den es gibt, sonst ''. */
const gueltig = (w: unknown): string => (typeof w === 'string' && isAbsolute(w.trim()) && existsSync(w.trim()) ? w.trim() : '');

/**
 * Projekte, die nebeneinander offen sind; leer bei hoechstens einem. Sie gehoeren alle dazu: nichts davon wird ausgeblendet,
 * und eine neue Lektion bekommt keinen Stempel, denn welches Projekt sie meint, weiss niemand. Entweder nennt der Klient
 * mehrere Ordner, oder ein Prozess bedient mehrere Sitzungen (ein Server fuer alle Fenster) und jede nannte ihren: Hielte er
 * sich an den letzten, waeren der ersten Sitzung ihre eigenen Lektionen fremd. Nennt der Aufruf selbst seinen Ordner
 * (session_start, session_end), gilt der.
 */
function nebeneinander(workspacePath?: unknown): string[] {
  const genannt = gueltig(workspacePath) ? [] : [..._genannt].filter(([, am]) => Date.now() - am < GENANNT_MS).map(([name]) => name);
  const alle = new Set([..._imFenster, ...genannt]);
  return alle.size > 1 ? [...alle] : [];
}

/** Die Arbeitsordner aus MCP roots, einmal nach dem Verbinden. */
export function merkeKlientWurzeln(wurzeln: ReadonlyArray<{ uri: string }>): void {
  const ordner = wurzeln.flatMap((w) => { try { return w.uri.startsWith('file:') ? [fileURLToPath(w.uri)] : []; } catch { return []; } });
  _vomKlienten = ordner[0] ?? '';
  const namen = new Set(ordner.flatMap((o) => projektStempel(o)?.name ?? []));
  _imFenster = namen.size > 1 ? [...namen] : [];
}

/** Der Ordner dieses Projekts, null im HTTP-Modus. Ein gueltiger `workspacePath` gilt fuer den Rest des Prozesses. */
export function projektOrdner(workspacePath?: unknown): string | null {
  if (istMehrmandant()) return null;
  const w = gueltig(workspacePath);
  if (w) {
    _ordner = w;
    const name = projektStempel(w)?.name;
    if (name) _genannt.set(name, Date.now());
  }
  return _ordner || _vomKlienten || waehleProjektOrdner({ env: process.env, cwd: process.cwd(), dateiPfad: (u) => u });
}

/** Das Projekt, in dem gerade gearbeitet wird; null ohne Git-Projekt oder ohne Kopfzeilen. */
export function diesesProjekt(workspacePath?: unknown): ProjektStempel | null {
  if (istMehrmandant()) return mandantKontext()?.projekt ?? null;
  const ordner = projektOrdner(workspacePath);
  return (ordner && projektStempel(ordner)) || null;
}

/**
 * Die Kopfzeilen fuer einen Aufruf, den der entfernte Server ausfuehrt. Leer, wenn die Trennung hier aus ist oder weitere
 * Projekte dazugehoeren (CACHLY_PROJEKT_AUCH): davon weiss der entfernte nichts, und lieber zu viel zeigen als zu wenig.
 */
export function projektKopf(workspacePath?: unknown): Record<string, string> {
  if (abgeschaltet('CACHLY_PROJEKT_TRENNUNG') || process.env.CACHLY_PROJEKT_AUCH?.trim() || nebeneinander(workspacePath).length) return {};
  const p = diesesProjekt(workspacePath);
  return p ? projektHeader({ ...p, quelle: 'git-remote' }) : {};
}

/** Nur fuer Tests. */
export function vergissProjektOrdner(): void { _ordner = _vomKlienten = ''; _imFenster = []; _genannt.clear(); _gemerkt.clear(); }

export type GebundeneProjekte = ReadonlyArray<{ project_id?: string; project_name?: string }> | null | undefined;

/**
 * Der Rahmen fuer dieses Projekt, oder null (kein Git-Projekt, abgeschaltet, HTTP-Modus).
 * `lektionen` nennen weitere Projekte ueber ihre Stempel; `gebunden` ist `bound_projects` der API.
 */
export function serverBereich({ workspacePath, lektionen, gebunden }: {
  workspacePath?: unknown; lektionen?: readonly ProjektLektion[]; gebunden?: GebundeneProjekte;
} = {}): ProjektKontext | null {
  const ich = diesesProjekt(workspacePath);
  // Das Register gehoert zu diesem Rechner. Im HTTP-Modus ist das nicht der des Nutzers.
  if (istMehrmandant()) return kontextFuer(ich, { lektionen, gebunden });
  const ordner = projektOrdner();
  if (ordner && !_gemerkt.has(ordner)) { _gemerkt.add(ordner); merkeProjekte(ordner, heimOrdner()); }
  // Ins Register, damit auch Hook und Anker die Namen kennen.
  if (gebunden?.length) merkeGebundene(gebunden, heimOrdner());
  return kontextFuer(ich, { heim: heimOrdner(), lektionen, gebunden, auch: nebeneinander(workspacePath) });
}

export interface SuchBereich {
  /** null: nichts trennen. */
  kontext: ProjektKontext | null;
  /** Ein Satz, wenn `scope` nicht so gilt, wie es dasteht. Sonst leer. */
  hinweis: string;
}

/**
 * Was `scope` in smart_recall bedeutet: ohne Angabe das eigene Projekt, "all" alles, ein Projektname dessen Sicht.
 * Auch im HTTP-Modus, wo es kein eigenes Projekt gibt: dann aus den Stempeln und Bindungen allein.
 */
export function suchBereich(scope: unknown, quellen: { lektionen?: readonly ProjektLektion[]; gebunden?: GebundeneProjekte }): SuchBereich {
  const s = typeof scope === 'string' ? scope.trim().slice(0, 100) : '';
  if (s.toLowerCase() === 'all') return { kontext: null, hinweis: '' };
  const hier = serverBereich(quellen);
  if (!s || s.toLowerCase() === 'project' || (hier && istEigenes(s, hier))) return { kontext: hier, hinweis: '' };
  const alle = hier ?? { id: '', eigen: [], fremde: andereProjekte('', [], quellen) };
  const dort = sichtVon(alle, s);
  if (dort) return { kontext: dort, hinweis: '' };
  const bekannt = [...alle.fremde.values()].slice(0, 8).join(', ');
  return {
    kontext: hier,
    hinweis: `scope="${s.replace(/[\n`"]/g, ' ')}": no project of that name is known here, so ${hier ? `only ${hier.eigen[0]} was searched` : 'everything was searched'}.`
      + (bekannt ? ` Known: ${bekannt}.` : ''),
  };
}

/** Eine Zeile in der Antwort: was ohne die Trennung in dieser Liste gestanden haette (staerkste zuerst), und wie man herankommt. */
export function anderswoZeile(fremde: ReadonlyArray<{ projekt: string; topic: string }>): string {
  if (!fremde.length) return '';
  const je = new Map<string, unknown[]>();
  for (const f of fremde) je.set(f.projekt, [...(je.get(f.projekt) ?? []), f]);
  return `🔒 Kept out, learned in other projects: ${zaehlung(je)} (${fremde.slice(0, 3).map((f) => `\`${f.topic}\``).join(', ')}). `
    + 'They may not hold here; scope="all" searches every project.';
}

/**
 * Der Stempel fuer eine Lektion, die dieser Server gerade schreibt. `vorher`: ihre gespeicherte Fassung, wenn es eine
 * gibt. `lektion`: Thema, Tags und Pfade; nennen sie ein ANDERES bekanntes Projekt (`fambande:deploy`, gelernt in einer
 * cachly-Sitzung), gibt es keinen Stempel, und das Thema entscheidet weiter allein.
 */
export function stempelFuer(vorher?: { projekt?: unknown } | null, lektion?: ProjektLektion, workspacePath?: unknown): { projekt?: ProjektStempel } {
  const hier = nebeneinander(workspacePath).length ? undefined : diesesProjekt(workspacePath) ?? undefined;
  const k = hier && lektion ? serverBereich({ workspacePath }) : null;
  const jetzt = k && fremdesProjekt({ topic: lektion!.topic, tags: lektion!.tags, file_paths: lektion!.file_paths }, k) ? undefined : hier;
  const projekt = vorher ? stempelNachUpdate(vorher.projekt, jetzt) : jetzt;
  return projekt ? { projekt } : {};
}

/** Der Stempel fuer Lektionen, die aus einem bestimmten Repo gelesen sind (brain_from_git). Nie im HTTP-Modus. */
export function stempelAus(ordner: string): { projekt?: ProjektStempel } {
  const projekt = istMehrmandant() ? undefined : projektStempel(ordner);
  return projekt ? { projekt } : {};
}

// ── Letzte Sitzung, Uebergabe, Zwischenstand ─────────────────────────────────
//
// Je Brain gab es davon genau eine. Arbeitet jemand abwechselnd in zwei Projekten, las die Sitzung in A, was in B
// zuletzt geschah ("Remaining tasks: …"), und die Uebergabe aus A war ueberschrieben. Jetzt traegt der Stand sein
// Projekt und liegt zusaetzlich unter `<schluessel>:<projekt-id>`. Der alte Schluessel bleibt der neueste ueberhaupt:
// Dashboard und aeltere Fassungen lesen ihn weiter.

interface StandSpeicher {
  get(k: string): Promise<string | null>;
  mget(...k: string[]): Promise<Array<string | null>>;
  set(k: string, v: string, ex: 'EX', s: number): Promise<unknown>;
  set(k: string, v: string): Promise<unknown>;
}
const KOPIE_SEKUNDEN = 180 * 86_400;

/** Schreibt den Stand und seine Projekt-Kopie. Gibt den gespeicherten Text zurueck (fuer die Verlaufsliste). */
export async function schreibeStand(redis: StandSpeicher, schluessel: string, wert: object, { sekunden, workspacePath }: { sekunden?: number; workspacePath?: unknown } = {}): Promise<string> {
  const { projekt } = stempelFuer(null, undefined, workspacePath);
  const text = JSON.stringify(projekt ? { ...wert, projekt } : wert);
  await Promise.all([
    sekunden ? redis.set(schluessel, text, 'EX', sekunden) : redis.set(schluessel, text),
    ...(projekt ? [redis.set(`${schluessel}:${projekt.id}`, text, 'EX', sekunden ?? KOPIE_SEKUNDEN)] : []),
  ]);
  return text;
}

/** Roh gelesen: der neueste, und der neueste dieses Projekts. Eine Runde. */
export async function leseStand(redis: StandSpeicher, schluessel: string, workspacePath?: unknown): Promise<Array<string | null>> {
  const { projekt } = stempelFuer(null, undefined, workspacePath);
  return projekt ? redis.mget(schluessel, `${schluessel}:${projekt.id}`) : [await redis.get(schluessel)];
}

export interface Stand<T> {
  wert: T | null;
  /** Der neueste Stand gehoert diesem anderen Projekt und wird nicht gezeigt. */
  fremd: string | null;
  /** Wann der fremde Stand entstand. */
  fremdSeit?: string;
}

/** Welcher Stand gilt hier? Der neueste, ausser er stammt belegt aus einem anderen Projekt: dann die eigene Kopie. */
export function waehleStand<T>([neuester, eigener]: ReadonlyArray<string | null>, k: ProjektKontext | null): Stand<T> {
  const lies = (roh: string | null | undefined): (T & ProjektLektion & { ts?: unknown }) | null => {
    try { const j = JSON.parse(roh ?? 'null'); return j && typeof j === 'object' ? j : null; } catch { return null; }
  };
  const wert = lies(neuester);
  const fremd = wert && k ? fremdesProjekt({ projekt: wert.projekt }, k) : null;
  return fremd ? { wert: lies(eigener), fremd, fremdSeit: String(wert?.ts ?? '') } : { wert, fremd: null };
}

const STEMPEL_RE = /"projekt":\{"id":"(p_[0-9a-f]{16})","name":"([^"\\]{1,60})"/;
const _namen = new WeakMap<object, ProjektLektion[]>();

/** Die Projekte, die in den Rohtexten eines Bestands gestempelt sind. Einmal je Bestand: ein Durchgang ueber alle Texte. */
export function stempelImBestand(bestand: { docs: ReadonlyArray<{ content: string }> }): ProjektLektion[] {
  const da = _namen.get(bestand);
  if (da) return da;
  const je = new Map<string, ProjektLektion>();
  for (const d of bestand.docs) {
    const m = STEMPEL_RE.exec(d.content);
    if (m && !je.has(m[1]!)) je.set(m[1]!, { projekt: { id: m[1], name: m[2] } });
  }
  const raus = [...je.values()];
  _namen.set(bestand, raus);
  return raus;
}
