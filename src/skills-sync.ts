/**
 * SK1 "lebende Team-Skills": schreibt aus bestaetigten Team-Lektionen
 * deterministische SKILL.md-Dateien ins Repository.
 *
 * Aufbau: `planeSkills` ist rein (Lektionen rein, Dateiinhalte raus),
 * `wendeSkillsAn` fasst das Dateisystem an. Der CLI-Befehl `skills sync`
 * in index.ts holt die Lektionen (GET /export) und ruft beides auf.
 *
 * Welche Felder einer Lektion gelesen werden (alle gibt es wirklich):
 *   visibility  fehlt oder 'team'/'org'/'public' = Team; 'private'/'group' = nie
 *   group       gesetzt = Gruppenraum, nie
 *   outcome     nur 'success'
 *   ersetzt_durch / gilt_bis   ersetzte Lektion, nie (gilt_bis ist das Ablaufdatum der alten Fassung)
 *   laeuft_ab   Ablaufdatum der Sache in der Welt; heute oder frueher = nie
 *   tags        'tuersteher:verdacht' = nie
 * Ein Feld `confirmed` gibt es im Brain NICHT. Das naechste echte Signal: die
 * Lektion liegt im freigegebenen Bestand (Vorschlaege der Freigabe-Pflicht
 * stehen getrennt und kommen nicht in /export) UND outcome=success UND weder
 * ersetzt noch abgelaufen.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, writeFile, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { ExportLesson } from './brain-export.js';
import { schwaerze } from './geheimnis-filter.js';
import { VERDACHT_TAG } from './tuersteher.js';
import { pruefeSchreibweg } from './schreibweg.js';
import { normalisiereFrist } from './fristen.js';
import { pruefeListe, type PromptEintrag } from './prompts-ausliefern.js';

export type SkillZiel = 'claude' | 'agents' | 'opencode';

export const ZIEL_ORDNER: Record<SkillZiel, string> = {
  claude: '.claude/skills',
  agents: '.agents/skills',
  opencode: '.opencode/skills',
};

/** Marker: nur Dateien mit dieser Zeile fasst `skills sync` an. */
export const MARKER = '<!-- generated-by: cachly skills sync';
export const ORDNER_PRAEFIX = 'cachly-';

export const STANDARD_MAX_LEKTIONEN = 12;
export const STANDARD_MAX_ZEILEN = 150;
export const STANDARD_MIN_LEKTIONEN = 2;

export interface SkillOptionen {
  /** Stichtag fuer Ablaufdaten (YYYY-MM-DD). */
  heute: string;
  minLektionen?: number;
  maxLektionen?: number;
  maxZeilen?: number;
}

export interface Ausschluss {
  topic: string;
  grund: 'privat' | 'gruppe' | 'nicht-erfolgreich' | 'ersetzt' | 'abgelaufen' | 'tuersteher' | 'ohne-praefix';
}

export interface GeplanterSkill {
  name: string; // cachly-billing
  praefix: string; // billing
  inhalt: string;
  lektionen: number;
  geschwaerzt: number;
}

export interface SkillPlan {
  skills: GeplanterSkill[];
  ausgeschlossen: Ausschluss[];
  /** Praefixe, die unter min_lektionen blieben. */
  zuWenig: string[];
}

function roh(l: ExportLesson): Record<string, unknown> {
  return l.raw ?? {};
}

function text(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/** Warum eine Lektion NICHT in einen Skill darf; null = darf. */
export function ausschlussGrund(l: ExportLesson, heute: string): Ausschluss['grund'] | null {
  const r = roh(l);
  const sicht = text(r.visibility).toLowerCase();
  if (sicht === 'private') return 'privat';
  if (sicht === 'group' || text(r.group)) return 'gruppe';
  if (sicht && sicht !== 'team' && sicht !== 'org' && sicht !== 'public') return 'privat'; // unbekannt = zu, nicht offen
  const tags = Array.isArray(r.tags) ? (r.tags as unknown[]) : (l.tags ?? []);
  if (tags.includes(VERDACHT_TAG)) return 'tuersteher';
  const felder = [l.topic, l.whatWorked, l.whatFailed, ...(l.filePaths ?? [])].filter((x): x is string => !!x);
  if (felder.some((f) => pruefeSchreibweg(f).length > 0)) return 'tuersteher';
  if ((l.outcome ?? text(r.outcome)) !== 'success') return 'nicht-erfolgreich';
  if (text(r.ersetzt_durch) || text(r.ersetzt_am)) return 'ersetzt';
  const gilt = normalisiereFrist(r.gilt_bis);
  if (gilt && gilt <= heute) return 'abgelaufen';
  const frist = normalisiereFrist(r.laeuft_ab);
  if (frist && frist <= heute) return 'abgelaufen';
  return null;
}

/** Entfernt versteckte Kommentare, unsichtbare und Steuerzeichen; macht eine Zeile daraus. */
export function bereinige(s: string): string {
  return s
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<!--/g, ' ')
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function kuerze(s: string, max: number): string {
  const a = Array.from(s);
  return a.length <= max ? s : a.slice(0, max - 1).join('').trimEnd() + '…';
}

function ordnerName(praefix: string): string {
  return praefix.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function nurAnzeigeName(s: string): string {
  const t = bereinige(s).replace(/`/g, "'");
  return /^[\p{L}\p{N} ._-]{1,40}$/u.test(t) && !t.includes('@') ? t : '';
}

function tag(l: ExportLesson): string {
  return (l.ts ?? text(roh(l).ts)).slice(0, 10);
}

function vergleiche(a: ExportLesson, b: ExportLesson): number {
  // Nutzung (recall_count) vor Aktualitaet, dann Thema: stabil und ohne Zufall.
  const na = a.recallCount ?? 0;
  const nb = b.recallCount ?? 0;
  if (na !== nb) return nb - na;
  const ta = a.ts ?? '';
  const tb = b.ts ?? '';
  if (ta !== tb) return ta < tb ? 1 : -1;
  return a.topic < b.topic ? -1 : a.topic > b.topic ? 1 : 0;
}

function baueSkill(
  praefix: string,
  name: string,
  lektionen: ExportLesson[],
  maxZeilen: number,
): { inhalt: string; verwendet: number; geschwaerzt: number } {
  const kopf = (updated: string, zeilen: string[]): string =>
    [
      '---',
      `name: ${name}`,
      'description: >-',
      `  Verified team fixes and policies for ${praefix}.`,
      '  Generated from the shared cachly Brain; do not edit manually.',
      '---',
      '',
      `${MARKER} | source: team-brain | updated: ${updated} -->`,
      '',
      `# Team Skill: ${praefix}`,
      '',
      '## Verified Rules & Fixes',
      '',
      ...zeilen,
      `Need more detail or recent incidents? Run \`smart_recall("${praefix} <your question>")\` via the cachly MCP server.`,
      '',
    ].join('\n').replace(/\n+$/, '\n') + (n < 0 ? '' : '');

  const eintraege = lektionen.map((l, i) => {
    const thema = bereinige(l.topic).replace(/`/g, "'");
    const meta = ['proven'];
    const autor = nurAnzeigeName(l.author ?? '');
    if (autor) meta.push(`by ${autor}`);
    const datei = (l.filePaths ?? []).map((p) => bereinige(p).replace(/`/g, '')).filter(Boolean)[0];
    if (datei) meta.push(`\`${datei}\``);
    const regel = kuerze(bereinige(l.whatWorked ?? ''), 500);
    return [`${i + 1}. **\`${thema}\`** *(${meta.join(' · ')})*`, `   - **Rule:** ${regel || '(no description)'}`];
  });

  // Zeilenbudget: von hinten Lektionen streichen, bis es passt.
  let n = eintraege.length;
  const bauen = (k: number): string => {
    const neueste = lektionen.slice(0, k).map(tag).filter(Boolean).sort().pop() ?? '';
    return kopf(neueste, eintraege.slice(0, k).flat().concat(['']));
  };
  let inhalt = bauen(n);
  while (n > 0 && inhalt.split('\n').length - 1 > maxZeilen) {
    n -= 1;
    inhalt = bauen(n);
  }
  // Schwaerzung ueber den GANZEN erzeugten Text.
  const s = schwaerze(inhalt);
  return { inhalt: s.text, verwendet: n, geschwaerzt: s.funde.length };
}

export function planeSkills(lektionen: ExportLesson[], opt: SkillOptionen): SkillPlan {
  const min = opt.minLektionen ?? STANDARD_MIN_LEKTIONEN;
  const max = opt.maxLektionen ?? STANDARD_MAX_LEKTIONEN;
  const maxZeilen = opt.maxZeilen ?? STANDARD_MAX_ZEILEN;
  const ausgeschlossen: Ausschluss[] = [];
  const gruppen = new Map<string, ExportLesson[]>();

  // Ein Thema, das eine andere Lektion als `ersetzt` nennt, ist ueberholt.
  const ueberholt = new Set(lektionen.map((l) => text(roh(l).ersetzt)).filter(Boolean));

  for (const l of lektionen) {
    const grund = ueberholt.has(l.topic) ? 'ersetzt' : ausschlussGrund(l, opt.heute);
    if (grund) {
      ausgeschlossen.push({ topic: l.topic, grund });
      continue;
    }
    const i = l.topic.indexOf(':');
    const p = i > 0 ? ordnerName(l.topic.slice(0, i)) : '';
    if (!p) {
      ausgeschlossen.push({ topic: l.topic, grund: 'ohne-praefix' });
      continue;
    }
    (gruppen.get(p) ?? gruppen.set(p, []).get(p)!).push(l);
  }

  const skills: GeplanterSkill[] = [];
  const zuWenig: string[] = [];
  for (const p of [...gruppen.keys()].sort()) {
    const liste = gruppen.get(p)!.sort(vergleiche);
    if (liste.length < min) {
      zuWenig.push(p);
      continue;
    }
    const b = baueSkill(p, `${ORDNER_PRAEFIX}${p}`, liste.slice(0, max), maxZeilen);
    skills.push({ name: `${ORDNER_PRAEFIX}${p}`, praefix: p, inhalt: b.inhalt, lektionen: b.verwendet, geschwaerzt: b.geschwaerzt });
  }
  return { skills, ausgeschlossen, zuWenig };
}

// ── Dateisystem ───────────────────────────────────────────────────────────

export interface Aenderung {
  art: 'neu' | 'geaendert' | 'entfernt' | 'gleich' | 'fremd-uebersprungen';
  pfad: string;
}

export interface AnwendenErgebnis {
  aenderungen: Aenderung[];
  /** true, wenn sich Dateien aendern (wuerden). */
  drift: boolean;
}

const lf = (s: string): string => s.replace(/\r\n/g, '\n');

async function lies(pfad: string): Promise<string | null> {
  try {
    return lf(await readFile(pfad, 'utf-8'));
  } catch {
    return null;
  }
}

/**
 * Gleicht den Zielordner mit dem Plan ab. `schreiben=false` (--check, --dry-run)
 * liest nur. Fasst nie an: Ordner ohne `cachly-`-Praefix und Dateien ohne Marker.
 */
export async function wendeSkillsAn(
  wurzel: string,
  ziel: SkillZiel,
  plan: SkillPlan,
  schreiben: boolean,
): Promise<AnwendenErgebnis> {
  const basis = join(wurzel, ZIEL_ORDNER[ziel]);
  const aenderungen: Aenderung[] = [];
  const geplant = new Set<string>();

  for (const s of plan.skills) {
    geplant.add(s.name);
    const pfad = join(basis, s.name, 'SKILL.md');
    const bisher = await lies(pfad);
    if (bisher !== null && !bisher.includes(MARKER)) {
      aenderungen.push({ art: 'fremd-uebersprungen', pfad });
      continue;
    }
    if (bisher === null) aenderungen.push({ art: 'neu', pfad });
    else if (bisher !== s.inhalt) aenderungen.push({ art: 'geaendert', pfad });
    else {
      aenderungen.push({ art: 'gleich', pfad });
      continue;
    }
    if (schreiben) {
      await mkdir(join(basis, s.name), { recursive: true });
      await writeFile(pfad, s.inhalt, 'utf-8');
    }
  }

  // Verschwundene Themen: nur eigene, markierte Dateien entfernen.
  if (existsSync(basis)) {
    for (const eintrag of (await readdir(basis, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!eintrag.isDirectory() || !eintrag.name.startsWith(ORDNER_PRAEFIX) || geplant.has(eintrag.name)) continue;
      const pfad = join(basis, eintrag.name, 'SKILL.md');
      const bisher = await lies(pfad);
      if (bisher === null || !bisher.includes(MARKER)) continue;
      aenderungen.push({ art: 'entfernt', pfad });
      if (schreiben) {
        await rm(pfad);
        try { await rmdir(join(basis, eintrag.name)); } catch { /* Ordner nicht leer: bleibt */ }
      }
    }
  }

  return {
    aenderungen,
    drift: aenderungen.some((a) => a.art === 'neu' || a.art === 'geaendert' || a.art === 'entfernt'),
  };
}

// ── B6: freigegebene Skills aus dem Dashboard (Prompts & Skills) ──────────────
//
// Eigener Ordnerraum `cachly-skill-<slug>` und eigener Marker. Der Sync der
// Lektionen (`cachly-<topic>`) erkennt diese Dateien am Marker nicht als seine
// und loescht sie nie; dieser Teil fasst umgekehrt nur Dateien mit seinem
// eigenen Marker an. Kein neues MCP-Werkzeug.

/** Marker der Dashboard-Skills. Enthaelt absichtlich NICHT den Marker der Lektions-Skills. */
export const PROMPT_MARKER = '<!-- generated-by: cachly prompts sync';
export const PROMPT_ORDNER_PRAEFIX = 'cachly-skill-';
const SLUG_MAX = 64;

/** Macht aus einem Namen einen sicheren Ordner-Slug: nur a-z, 0-9 und "-". Leer, wenn nichts bleibt. */
export function sichererSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SLUG_MAX)
    .replace(/-+$/g, '');
}

export interface GeplanterPromptSkill {
  name: string; // cachly-skill-<slug>
  slug: string;
  inhalt: string;
  ebene: string;
}

export interface PromptSkillPlan {
  skills: GeplanterPromptSkill[];
  /** Eintraege ohne verwertbaren Namen oder keine Skills (Art prompt). */
  uebersprungen: number;
}

/** Entfernt einen eigenen Frontmatter-Block am Anfang; wir setzen name und description selbst. */
function ohneFrontmatter(inhalt: string): string {
  const t = inhalt.replace(/\r\n/g, '\n').replace(/^\uFEFF/, '');
  const m = /^---[ \t]*\n[\s\S]*?\n---[ \t]*(\n|$)/.exec(t);
  return (m ? t.slice(m[0].length) : t).replace(/^\n+/, '').replace(/\n+$/, '');
}

export function planePromptSkills(eintraege: PromptEintrag[], opt: { nurOrg?: boolean } = {}): PromptSkillPlan {
  const skills: GeplanterPromptSkill[] = [];
  const belegt = new Set<string>();
  let uebersprungen = 0;
  for (const e of eintraege) {
    if (e.art !== 'skill' || (opt.nurOrg && e.ebene !== 'org')) { uebersprungen += 1; continue; }
    const basis = sichererSlug(e.name) || sichererSlug(e.titel);
    if (!basis) { uebersprungen += 1; continue; }
    let slug = basis;
    for (let i = 2; belegt.has(slug); i += 1) slug = `${basis.slice(0, SLUG_MAX - String(i).length - 1)}-${i}`;
    belegt.add(slug);
    const name = `${PROMPT_ORDNER_PRAEFIX}${slug}`;
    const beschr = kuerze(bereinige(e.beschreibung || e.titel).replace(/`/g, "'"), 300) || name;
    const inhalt = [
      '---',
      `name: ${name}`,
      'description: >-',
      `  ${beschr}`,
      '---',
      '',
      `${PROMPT_MARKER} | source: dashboard | level: ${e.ebene} | version: ${e.version} -->`,
      '',
      ohneFrontmatter(e.inhalt),
      '',
    ].join('\n');
    skills.push({ name, slug, inhalt, ebene: e.ebene });
  }
  return { skills, uebersprungen };
}

/**
 * Holt die geltenden Eintraege (Stufe-1-Endpunkt). Wirft bei jedem Fehler, auch bei
 * kaputter Antwort: eine leere Liste heisst hier "wirklich keine", sonst wuerden
 * beim Abgleich alle Dashboard-Skills als "verschwunden" geloescht.
 */
export async function holeFreigegebeneSkills(
  apiUrl: string,
  apiKey: string,
  instanzId: string,
  abruf: typeof fetch = fetch,
): Promise<PromptEintrag[]> {
  const res = await abruf(`${apiUrl}/api/v1/instances/${encodeURIComponent(instanzId)}/prompts`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`prompts HTTP ${res.status}`);
  const rumpf = (await res.json()) as { prompts?: unknown };
  if (!rumpf || !Array.isArray(rumpf.prompts)) throw new Error('unexpected answer from the prompts endpoint');
  return pruefeListe(rumpf);
}

/**
 * Gleicht `cachly-skill-*` mit dem Plan ab. Fasst nie an: Ordner ohne Praefix,
 * Dateien ohne PROMPT_MARKER (auch Lektions-Skills und handgeschriebene).
 */
export async function wendePromptSkillsAn(
  wurzel: string,
  ziel: SkillZiel,
  plan: PromptSkillPlan,
  schreiben: boolean,
  /** `behalte`: eigene Dateien, die trotz fehlendem Plan liegen bleiben (team-pack: persoenliche Skills). */
  opt: { behalte?: (inhalt: string) => boolean } = {},
): Promise<AnwendenErgebnis> {
  const basis = join(wurzel, ZIEL_ORDNER[ziel]);
  const aenderungen: Aenderung[] = [];
  const geplant = new Set<string>();

  for (const s of plan.skills) {
    geplant.add(s.name);
    const pfad = join(basis, s.name, 'SKILL.md');
    const bisher = await lies(pfad);
    if (bisher !== null && !bisher.includes(PROMPT_MARKER)) {
      aenderungen.push({ art: 'fremd-uebersprungen', pfad });
      continue;
    }
    if (bisher === null) aenderungen.push({ art: 'neu', pfad });
    else if (bisher !== s.inhalt) aenderungen.push({ art: 'geaendert', pfad });
    else {
      aenderungen.push({ art: 'gleich', pfad });
      continue;
    }
    if (schreiben) {
      await mkdir(join(basis, s.name), { recursive: true });
      await writeFile(pfad, s.inhalt, 'utf-8');
    }
  }

  if (existsSync(basis)) {
    for (const eintrag of (await readdir(basis, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!eintrag.isDirectory() || !eintrag.name.startsWith(PROMPT_ORDNER_PRAEFIX) || geplant.has(eintrag.name)) continue;
      const pfad = join(basis, eintrag.name, 'SKILL.md');
      const bisher = await lies(pfad);
      if (bisher === null || !bisher.includes(PROMPT_MARKER) || opt.behalte?.(bisher)) continue;
      aenderungen.push({ art: 'entfernt', pfad });
      if (schreiben) {
        await rm(pfad);
        try { await rmdir(join(basis, eintrag.name)); } catch { /* Ordner nicht leer: bleibt */ }
      }
    }
  }

  return {
    aenderungen,
    drift: aenderungen.some((a) => a.art === 'neu' || a.art === 'geaendert' || a.art === 'entfernt'),
  };
}

/**
 * OpenCode liest Skills aus `.opencode/skills`, `.claude/skills` UND
 * `.agents/skills` (gemessen mit OpenCode 1.19.6, `opencode debug skill`). Liegt
 * derselbe Name in zwei Ordnern, schreibt OpenCode "duplicate skill name" ins
 * Protokoll und nimmt nur eine Fassung. Gibt fuer jeden eigenen Namen im
 * Zielordner die anderen Ordner zurueck, in denen er auch liegt.
 */
export function doppelteSkillOrdner(wurzel: string, ziel: SkillZiel, namen: string[]): { name: string; auchIn: string[] }[] {
  const andere = (Object.keys(ZIEL_ORDNER) as SkillZiel[]).filter((z) => z !== ziel);
  return namen
    .map((name) => ({ name, auchIn: andere.map((z) => ZIEL_ORDNER[z]).filter((o) => existsSync(join(wurzel, o, name, 'SKILL.md'))) }))
    .filter((d) => d.auchIn.length > 0);
}
