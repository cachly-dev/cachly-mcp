/**
 * Zu welchem Projekt gehoert eine Lektion, und gehoert sie hierher?
 *
 * ── Warum (27.12.2026) ──────────────────────────────────────────────────────
 *
 * Ein Brain bedient oft mehrere Projekte. Eine Lektion trug aber kein Projekt: Regeln aus
 * `fambande` standen in einer cachly-Sitzung, angepinnt und gleichberechtigt. Gemessen am
 * eingefrorenen echten Bestand (bench/experimental-compaction-shield, B1): 36 % der je Frage
 * eingeblendeten und 42 % der mit smart_recall gezeigten Lektionen kamen aus fremden Projekten.
 *
 * ── Regel ───────────────────────────────────────────────────────────────────
 *
 * Ausgeblendet wird nur mit BELEG, nie auf Verdacht. Belege, der staerkste zuerst:
 *   1. Stempel `projekt {id, name}`, den jedes Speichern seit heute setzt (projektStempel)
 *   2. Tag project:<name> oder Themenanfang (`fambande:deploy`, `rule:fambande-…`)
 *   3. absolute Dateipfade, die alle durch den Ordner des anderen Projekts laufen
 * 2 und 3 zaehlen nur, wenn das Projekt BEKANNT ist: aus Stempeln, aus der Projekt-Bindung der
 * API, aus ~/.cachly/projekte.json (jedes Projekt, in dem cachly auf diesem Rechner lief) oder als
 * Nachbar-Repo. `docker:`, `ci:` oder `redis:` sind darum nie fremd, auch wenn nebenan ein Repo so heisst.
 * Alles ohne Beleg bleibt, wie es war. Ohne Git-Projekt wird gar nicht getrennt.
 *
 * Der Name im Text genuegt nicht: "anders als in fambande" steht auch in eigenen Lektionen.
 *
 * ── Auswege ─────────────────────────────────────────────────────────────────
 *
 *   die Frage nennt das andere Projekt   nenntFremdes
 *   smart_recall(scope="all")            alles; scope="<projekt>" fragt aus dessen Sicht
 *   CACHLY_PROJEKT_AUCH=a,b              diese Projekte gehoeren dazu (ein Produkt in mehreren Repos)
 *   CACHLY_PROJEKT_TRENNUNG=0            aus
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { findeGitGemeinsam, ermittleProjektIdentitaet, leseRemoteUrlAusGitConfig, normalisiereGitRemoteUrl } from './projekt-id.js';
import { schreibeGanz } from './platten-ablage.js';
import { abgeschaltet } from './schalter.js';
import { REGEL_ANFANG } from './stehende-regeln.js';
import { textListe } from './text-liste.js';

/** Woher eine Lektion stammt. `id` wie im Kopf X-Cachly-Project-Id (projekt-id.ts). */
export interface ProjektStempel { id: string; name?: string }

/** In mehr als einem Projekt gelernt oder bestaetigt: gilt ueberall. */
export const MEHRERE = 'mehrere';

export interface ProjektLektion { topic?: unknown; tags?: unknown; file_paths?: unknown; projekt?: unknown }

export interface ProjektKontext {
  id: string;
  /** Der eigene Name und die Namen aus CACHLY_PROJEKT_AUCH, in Vergleichsform. */
  eigen: string[];
  /** Bekannte andere Projekte: Vergleichsform -> Anzeigename. */
  fremde: Map<string, string>;
}

/** Vergleichsform: `Kanzlei_Kompass` und `kanzlei-kompass` sind dasselbe Projekt. */
const norm = (s: unknown): string => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

// Woerter, die ein Sachgebiet benennen. Ein Repo darf so heissen; als Themenanfang sagen sie nichts ueber ein Projekt.
const ALLGEMEIN = new Set((
  'app apps api web website site www docs blog infra infrastructure deploy deployment build ci cd test tests testing e2e db database data sql auth login '
  + 'security config docker kubernetes k8s terraform ansible redis valkey postgres postgresql mysql sqlite mongo node react next nextjs vue python django '
  + 'golang rust java kotlin swift php laravel ruby android ios mobile desktop cli sdk server service services client backend frontend ui ux design core common '
  + 'shared lib libs utils tools tooling scripts plugin plugins extension vscode git github gitlab npm playwright vitest jest cypress stripe mail email cache '
  + 'queue worker search upload monitoring metrics logging logs tls ssl http cors oauth jwt keycloak nginx llm agent agents claude cursor codex gemini copilot '
  + 'demo example examples template starter playground sandbox notes misc main project projects release migration error errors feature rule rules regel regeln '
  + 'workflow runner registry windows linux macos open simple super smart cloud platform dashboard admin landing marketing'
).split(' '));

/** Teilen sich zwei Repos ein Produkt? `cachly` und `cachly-brain`, `shop-api` und `shop-web`. */
function verwandt(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b || a.startsWith(`${b}-`) || b.startsWith(`${a}-`)) return true;
  const [x, y] = [a.split('-')[0]!, b.split('-')[0]!];
  return x === y && x.length >= 4 && !ALLGEMEIN.has(x);
}

/** Meint dieses Wort (Themenanfang, Tag) das Projekt? Ein Teil des Namens genuegt ab fuenf Zeichen: `kanzlei:` fuer kanzlei-kompass. */
const meint = (wort: string, projekt: string): boolean => !ALLGEMEIN.has(wort)
  && (wort === projekt || wort.startsWith(`${projekt}-`) || (wort.length >= 5 && projekt.split('-').includes(wort)));

const PROJEKT_TAG = /^(?:project|projekt|repo|product|produkt):(.+)$/i;
const ABSOLUT = /^(?:\/|~\/|[a-z]:\/)/;

function stempelVon(l: ProjektLektion): ProjektStempel | null {
  const p = l.projekt as ProjektStempel | null | undefined;
  return p && typeof p === 'object' && typeof p.id === 'string' && p.id ? p : null;
}

/** Name des fremden Projekts, zu dem die Lektion belegt gehoert, sonst null. */
export function fremdesProjekt(l: ProjektLektion, k: ProjektKontext): string | null {
  const stempel = stempelVon(l);
  if (stempel) {
    const name = norm(stempel.name);
    return stempel.id === MEHRERE || stempel.id === k.id || k.eigen.some((e) => verwandt(name, e)) ? null : stempel.name || 'another project';
  }
  if (k.fremde.size === 0) return null;
  const thema = String(l.topic ?? '');
  const rest = REGEL_ANFANG.test(thema) ? norm(thema.replace(REGEL_ANFANG, '')) : norm(thema.split(':')[0]);
  const worte = [rest, ...(REGEL_ANFANG.test(thema) ? [rest.split('-')[0]!] : []), ...textListe(l.tags).flatMap((t) => PROJEKT_TAG.exec(t)?.slice(1).map(norm) ?? [])];
  const pfade = textListe(l.file_paths).map((p) => p.replace(/\\/g, '/').toLowerCase()).filter((p) => ABSOLUT.test(p)).map((p) => p.split('/').map(norm));
  // Das eigene Projekt geht vor: ein Beleg fuer hier wiegt mehr als einer fuer woanders.
  if (k.eigen.some((e) => worte.some((w) => meint(w, e)) || pfade.some((p) => p.includes(e)))) return null;
  for (const [n, name] of k.fremde) {
    if (worte.some((w) => meint(w, n)) || (pfade.length > 0 && pfade.every((p) => p.includes(n)))) return name;
  }
  return null;
}

/** Nennt die Frage ein anderes Projekt beim vollen Namen? Dann will der Mensch dorthin sehen. */
export function nenntFremdes(frage: string, k: ProjektKontext): boolean {
  const f = `-${norm(frage)}-`;
  return [...k.fremde.keys()].some((n) => n.length > 2 && f.includes(`-${n}-`));
}

export interface Getrennt<L> {
  /** Was gezeigt werden darf, in der alten Reihenfolge. */
  hier: L[];
  /** Was ausgeblendet ist, je Projekt. */
  woanders: Map<string, L[]>;
}

/** Trennt eine Liste. Ohne Kontext, oder wenn die Frage ein anderes Projekt nennt, bleibt alles, wie es war. */
export function trenne<L extends ProjektLektion>(alle: L[], k: ProjektKontext | null | undefined, frage = ''): Getrennt<L> {
  const woanders = new Map<string, L[]>();
  if (!k || nenntFremdes(frage, k)) return { hier: alle, woanders };
  const hier = alle.filter((l) => {
    const p = fremdesProjekt(l, k);
    if (p) woanders.set(p, [...(woanders.get(p) ?? []), l]);
    return !p;
  });
  return { hier, woanders };
}

/** "fambande 8, kanzlei-kompass 3": die groessten zuerst, hoechstens drei beim Namen. */
export function zaehlung(woanders: ReadonlyMap<string, readonly unknown[]>): string {
  const je = [...woanders].map(([p, l]) => [p, l.length] as const).sort((a, b) => b[1] - a[1]);
  const rest = je.slice(3).reduce((s, [, n]) => s + n, 0);
  return [...je.slice(0, 3).map(([p, n]) => `${p} ${n}`), ...(rest ? [`others ${rest}`] : [])].join(', ');
}

/** Ein Satz fuer das Modell: es gibt mehr, und so kommt man heran. */
export const fremdHinweis = (woanders: ReadonlyMap<string, readonly unknown[]>): string => (woanders.size
  ? `[cachly] Lessons of other projects are kept out: ${zaehlung(woanders)}. smart_recall(query, scope="all") searches them.` : '');

export const summe = (woanders: ReadonlyMap<string, readonly unknown[]>): number => [...woanders.values()].reduce((s, l) => s + l.length, 0);

// ── Welche Projekte es gibt ──────────────────────────────────────────────────

export const registerPfad = (heim: string): string => join(heim, '.cachly', 'projekte.json');
/** So viele Projekte merkt sich der Rechner, die zuletzt gesehenen. */
const REGISTER_MAX = 200;

function leseRegister(heim: string): Record<string, string> {
  try {
    const p = (JSON.parse(readFileSync(registerPfad(heim), 'utf8')) as { projekte?: unknown }).projekte;
    return p && typeof p === 'object' ? p as Record<string, string> : {};
  } catch {
    return {};
  }
}

/** `host/besitzer` des Remotes, '' ohne. */
function besitzer(gitOrdner: string): string {
  try {
    const url = leseRemoteUrlAusGitConfig(readFileSync(join(gitOrdner, 'config'), 'utf8'));
    return url ? normalisiereGitRemoteUrl(url)?.kanonisch.split('/').slice(0, -1).join('/') ?? '' : '';
  } catch {
    return '';
  }
}

/** Ist cachly in diesem Ordner eingerichtet? */
const eingerichtet = (ordner: string): boolean => ['.mcp.json', '.cursor/mcp.json', '.claude/settings.json'].some((d) => {
  try { return readFileSync(join(ordner, d), 'utf8').includes('cachly'); } catch { return false; }
});

/**
 * Merkt sich dieses Projekt und seine Nachbarn. Ein Nachbar zaehlt nur, wenn er demselben Besitzer gehoert
 * oder cachly dort eingerichtet ist: ein danebenliegender Klon von `react` ist kein Projekt des Nutzers.
 * Nur beim Sitzungsstart (liest den Ordner der Projekte), nie je Frage. Wirft nie.
 */
export function merkeProjekte(ordner: string, heim: string): void {
  try {
    const ich = ermittleProjektIdentitaet(ordner);
    const git = findeGitGemeinsam(ordner);
    if (!ich?.name || !git) return;
    const neu: Record<string, string> = { [ich.id]: ich.name };
    const mein = besitzer(git.commonGitDir);
    const eltern = dirname(git.wurzel);
    for (const e of readdirSync(eltern, { withFileTypes: true }).slice(0, 300)) {
      const nachbar = join(eltern, e.name);
      if (!e.isDirectory() || nachbar === git.wurzel || !existsSync(join(nachbar, '.git'))) continue;
      const p = ermittleProjektIdentitaet(nachbar);
      if (!p?.name || p.id === ich.id) continue;
      const g = findeGitGemeinsam(nachbar);
      if ((mein && g && besitzer(g.commonGitDir) === mein) || eingerichtet(nachbar)) neu[p.id] = p.name;
    }
    merkeNamen(neu, heim);
  } catch { /* ohne Register kennt der Hook nur die Projekte aus den Stempeln */ }
}

/** Traegt Kennung -> Name ins Register ein, die neuesten vorn. Schreibt nur, wenn sich etwas aendert. */
function merkeNamen(neu: Record<string, string>, heim: string): void {
  const alt = leseRegister(heim);
  if (Object.entries(neu).every(([id, name]) => alt[id] === name)) return;
  const rest = Object.entries(alt).filter(([id]) => !(id in neu));
  schreibeGanz(registerPfad(heim), JSON.stringify({ projekte: Object.fromEntries([...Object.entries(neu), ...rest].slice(0, REGISTER_MAX)) }));
}

/** Die Projekte, an die die API dieses Brain gebunden hat (`bound_projects`, nur beim Besitzer). Wirft nie. */
export function merkeGebundene(liste: unknown, heim: string): void {
  try {
    merkeNamen(Object.fromEntries((liste as Array<{ project_id: string; project_name: string }>).map((g) => [g.project_id, g.project_name])), heim);
  } catch { /* aelterer Server: kein Feld */ }
}

/** Wo eine Sitzung laeuft. */
export interface ProjektOrt { ordner: string; heim: string; env?: Record<string, string | undefined> }

export interface KontextQuellen {
  heim: string;
  /** Der Bestand: seine Stempel nennen weitere Projekte. */
  lektionen?: readonly ProjektLektion[];
  /** Projekte, die die API an dieses Brain gebunden hat (bound_projects). */
  gebunden?: ReadonlyArray<{ project_id?: string; project_name?: string } | null> | null;
  /** Weitere Projekte, die zu dieser Sitzung gehoeren. */
  auch?: readonly string[];
  env?: Record<string, string | undefined>;
}

/** Der Rahmen fuer dieses Projekt, oder null: abgeschaltet, kein Git-Projekt, kein Ordner. */
export const projektKontext = (ordner: string | undefined | null, q: KontextQuellen): ProjektKontext | null =>
  kontextFuer(ermittleProjektIdentitaet(ordner), q);

/** Dasselbe fuer ein Projekt, dessen Kennung schon feststeht. */
export function kontextFuer(ich: { id: string; name?: string } | null | undefined, q: Omit<KontextQuellen, 'heim'> & { heim?: string }): ProjektKontext | null {
  const env = q.env ?? process.env;
  if (!ich?.name || abgeschaltet('CACHLY_PROJEKT_TRENNUNG', env)) return null;
  const eigen = [ich.name, ...(q.auch ?? []), ...String(env.CACHLY_PROJEKT_AUCH ?? '').split(',')].map(norm).filter(Boolean);
  return { id: ich.id, eigen, fremde: andereProjekte(ich.id, eigen, q) };
}

/** Jedes bekannte Projekt ausser dem eigenen. Ohne `heim` (HTTP-Modus) nur, was Bestand und API nennen. */
export function andereProjekte(id: string, eigen: string[], q: Omit<KontextQuellen, 'heim'> & { heim?: string }): Map<string, string> {
  const fremde = new Map<string, string>();
  const dazu = (pid: unknown, name: unknown) => {
    const n = norm(name);
    if (n && pid !== id && pid !== MEHRERE && !eigen.some((e) => verwandt(n, e))) fremde.set(n, String(name));
  };
  for (const [pid, name] of Object.entries(q.heim ? leseRegister(q.heim) : {})) dazu(pid, name);
  for (const g of q.gebunden ?? []) dazu(g?.project_id, g?.project_name);
  for (const l of q.lektionen ?? []) { const s = stempelVon(l); if (s) dazu(s.id, s.name); }
  return fremde;
}

/** Derselbe Kontext, aus der Sicht eines anderen Projekts (smart_recall(scope="<projekt>")). null: unbekannt. */
export function sichtVon(k: ProjektKontext, projekt: string): ProjektKontext | null {
  const n = [...k.fremde.keys()].find((f) => f === norm(projekt) || meint(norm(projekt), f));
  if (!n) return null;
  const fremde = new Map(k.fremde);
  fremde.delete(n);
  if (k.eigen[0]) fremde.set(k.eigen[0], k.eigen[0]);
  return { id: '', eigen: [n], fremde };
}

/** Meint dieses Wort das Projekt, in dem gerade gearbeitet wird? */
export const istEigenes = (projekt: string, k: ProjektKontext): boolean => k.eigen.some((e) => e === norm(projekt) || meint(norm(projekt), e));

/** Der Stempel fuer eine neue Lektion. undefined ausserhalb eines Git-Projekts (dort ist der Ordnername privat). */
export function projektStempel(ordner: string | undefined | null): ProjektStempel | undefined {
  const ich = ermittleProjektIdentitaet(ordner);
  return ich?.name ? { id: ich.id, name: ich.name } : undefined;
}

/**
 * Der Stempel nach einem Update. Dasselbe Projekt: unveraendert. Ein zweites Projekt schreibt dieselbe
 * Lektion: sie gilt ueberall. Eine alte Lektion ohne Stempel bleibt ohne: woher sie kam, weiss niemand,
 * und ein blosses Bestaetigen darf sie den anderen Projekten nicht wegnehmen.
 */
export function stempelNachUpdate(vorher: unknown, jetzt: ProjektStempel | undefined): ProjektStempel | undefined {
  const alt = stempelVon({ projekt: vorher });
  if (!alt || !jetzt || alt.id === jetzt.id || alt.id === MEHRERE) return alt ?? undefined;
  return { id: MEHRERE };
}
