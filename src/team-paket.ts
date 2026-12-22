/**
 * `team-pack`: ein deklaratives Team-Paket aus dem Brain, mit Pruefung auf Abweichung.
 *
 * Das Paket ist EINE Datei im Projekt (cachly-team-pack.json). Sie sagt, was gelten soll:
 *   rules   die Regeln des Brains (GET /rules), Text geschwaerzt
 *   skills  Name und Pruefsumme jeder SKILL.md, die `skills sync` erzeugt
 *   hooks   Pruefsummen der Hook-Skripte und die Gruppen in .claude/settings.json
 *   mcp     der cachly-Eintrag in .mcp.json (Paket und Umgebung, nie ein Schluessel)
 *
 * `team-pack` schreibt Paket und Dateien. `team-pack --check` schreibt nichts und vergleicht
 * das Paket nach zwei Seiten: mit dem Brain (hat das Team etwas geaendert?) und mit den
 * Dateien (hat jemand hier etwas geaendert?).
 *
 * Kein Zeitstempel im Paket: gleicher Stand ergibt dieselbe Datei, also keinen leeren Diff.
 * Pruefsummen statt Neubau bei den Hooks: eine neuere cachly-Version auf einem anderen
 * Rechner ist keine Abweichung, solange die Dateien zum Paket passen.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';

import { CLAUDE_HOOK_DIR, CLAUDE_SETTINGS_DATEI, BASH_MATCHER, installAmbientHooks } from './ambient-hooks.js';
import type { ExportLesson } from './brain-export.js';
import { leseFlag } from './cli-argumente.js';
import { schreibeSicher } from './datei-sicher.js';
import { CLAUDE_MCP_DATEI, installClaudeMcp, istPaketArg, istVariablenVerweis, kanonisch } from './editor-mcp-eintrag.js';
import { schwaerze } from './geheimnis-filter.js';
import { istPluginAktiv } from './plugins/registry.js';
import type { PromptEintrag } from './prompts-ausliefern.js';
import {
  MARKER, ORDNER_PRAEFIX, PROMPT_MARKER, ZIEL_ORDNER,
  planePromptSkills, planeSkills, wendePromptSkillsAn, wendeSkillsAn,
  type PromptSkillPlan, type SkillPlan, type SkillZiel,
} from './skills-sync.js';

export const PAKET_DATEI = 'cachly-team-pack.json';
export const PAKET_SCHEMA = 'cachly-team-pack-v1';
const HOOK_MARKE = `${CLAUDE_HOOK_DIR}/cachly-ambient-`;

export interface PaketRegel { id: string; category: string; title: string; text: string }
export interface PaketSkill { name: string; source: 'lessons' | 'dashboard'; sha256: string }
export interface TeamPaket {
  schema: typeof PAKET_SCHEMA;
  instance_id: string;
  rules: PaketRegel[];
  skills: {
    target: SkillZiel;
    dashboard: boolean;
    min_lessons?: number;
    max_lessons?: number;
    items: PaketSkill[];
  };
  hooks: {
    settings_file: string;
    /** Ereignis -> die cachly-Gruppen darin. */
    settings: Record<string, unknown[]>;
    /** Pfad im Projekt -> Pruefsumme. */
    files: Record<string, string>;
  };
  mcp: { file: string; server: 'cachly'; package: string; env: Record<string, string> };
}

export interface Abweichung {
  bereich: 'rules' | 'skills' | 'hooks' | 'mcp';
  /** brain: Paket passt nicht zum Brain. files: Dateien passen nicht zum Paket. */
  seite: 'brain' | 'files';
  was: string;
}

export interface TeamPaketDeps {
  /** Instanz aus Schalter, Umgebung oder Heimordner; '' wenn keine bekannt ist. */
  instanz: string;
  /** true: die Instanz steht ausdruecklich in `--instance-id`. */
  instanzAusFlag?: boolean;
  heute: string;
  /** Alle Lektionen. Wirft, wenn der Bestand nicht vollstaendig gelesen wurde. */
  holeLektionen: (instanz: string) => Promise<ExportLesson[]>;
  /** Rohe Antwort von GET /rules. Wirft bei jedem Fehler. */
  holeRegeln: (instanz: string) => Promise<unknown>;
  holeSkills: (instanz: string) => Promise<PromptEintrag[]>;
  /** env des MCP-Eintrags, ohne Schluessel. */
  mcpEnv: (instanz: string) => Record<string, string>;
  log?: (zeile: string) => void;
}

// ── Kleine Helfer ────────────────────────────────────────────────────────────

const istObjekt = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

/** Zeilenenden zaehlen nicht: ein Windows-Checkout mit CRLF ist keine Abweichung. */
const pruefsumme = (s: string): string => createHash('sha256').update(s.replace(/\r\n/g, '\n')).digest('hex');

async function lies(pfad: string): Promise<string | null> {
  try { return await readFile(pfad, 'utf-8'); } catch { return null; }
}

/** undefined: Datei fehlt. null: kein lesbares JSON-Objekt. */
async function liesJson(pfad: string): Promise<Record<string, unknown> | null | undefined> {
  const roh = await lies(pfad);
  if (roh === null) return undefined;
  try {
    const d: unknown = JSON.parse(roh.replace(/^\uFEFF/, ''));
    return istObjekt(d) ? d : null;
  } catch { return null; }
}

// ── Aus dem Brain ────────────────────────────────────────────────────────────

/** Wirft bei einer Antwort ohne Regelliste: "keine Regeln" und "kaputt" sind zweierlei. */
export function regelnAusAntwort(roh: unknown): PaketRegel[] {
  const liste = istObjekt(roh) ? roh.rules : undefined;
  if (!Array.isArray(liste)) throw new Error('unexpected answer from the rules endpoint');
  const feld = (v: unknown): string => schwaerze(typeof v === 'string' ? v : '').text;
  return liste.filter(istObjekt).map((r) => ({
    id: feld(r.id) || feld(r.title), category: feld(r.category), title: feld(r.title), text: feld(r.text),
  })).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

interface SkillWahl { target: SkillZiel; dashboard: boolean; min_lessons?: number; max_lessons?: number }
interface BrainStand { regeln: PaketRegel[]; lektionen: SkillPlan; dashboard: PromptSkillPlan; items: PaketSkill[] }

async function leseBrain(deps: TeamPaketDeps, instanz: string, wahl: SkillWahl): Promise<BrainStand> {
  const [regeln, lektionen, eintraege] = await Promise.all([
    deps.holeRegeln(instanz).then(regelnAusAntwort),
    deps.holeLektionen(instanz),
    wahl.dashboard ? deps.holeSkills(instanz) : Promise.resolve([]),
  ]);
  const plan = planeSkills(lektionen, { heute: deps.heute, minLektionen: wahl.min_lessons, maxLektionen: wahl.max_lessons });
  // Nur Eintraege der Organisation: persoenliche Skills gehoeren nicht ins Team-Paket.
  const dashboard = planePromptSkills(eintraege, { nurOrg: true });
  const items: PaketSkill[] = [
    ...plan.skills.map((s) => ({ name: s.name, source: 'lessons' as const, sha256: pruefsumme(s.inhalt) })),
    ...dashboard.skills.map((s) => ({ name: s.name, source: 'dashboard' as const, sha256: pruefsumme(s.inhalt) })),
  ];
  return { regeln, lektionen: plan, dashboard, items };
}

/** Paket gegen Brain. */
function vergleicheBrain(paket: TeamPaket, brain: BrainStand): Abweichung[] {
  const aus: Abweichung[] = [];
  const melde = (bereich: Abweichung['bereich'], was: string): void => { aus.push({ bereich, seite: 'brain', was }); };

  const alteRegeln = new Map(paket.rules.map((r) => [r.id, r]));
  for (const r of brain.regeln) {
    const alt = alteRegeln.get(r.id);
    alteRegeln.delete(r.id);
    if (!alt) { melde('rules', `"${r.title}" is new in the Brain`); continue; }
    const felder = (['category', 'title', 'text'] as const).filter((f) => alt[f] !== r[f]);
    if (felder.length) melde('rules', `"${r.title}" changed in the Brain (${felder.join(', ')})`);
  }
  for (const r of alteRegeln.values()) melde('rules', `"${r.title}" is no longer in the Brain`);

  const alteSkills = new Map(paket.skills.items.map((s) => [s.name, s]));
  for (const s of brain.items) {
    const alt = alteSkills.get(s.name);
    alteSkills.delete(s.name);
    if (!alt) melde('skills', `${s.name} is new in the Brain`);
    else if (alt.sha256 !== s.sha256) melde('skills', `${s.name} changed in the Brain`);
  }
  for (const name of alteSkills.keys()) melde('skills', `${name} is no longer in the Brain`);
  return aus;
}

// ── Aus dem Projekt ──────────────────────────────────────────────────────────

/** Die cachly-Gruppen je Ereignis in settings.json; fremde Hooks bleiben aussen vor. */
function cachlyGruppen(settings: Record<string, unknown> | null | undefined): Record<string, unknown[]> {
  const aus: Record<string, unknown[]> = {};
  if (!istObjekt(settings?.hooks)) return aus;
  for (const [ereignis, gruppen] of Object.entries(settings.hooks)) {
    if (!Array.isArray(gruppen)) continue;
    const eigene = gruppen.filter((g) => istObjekt(g) && Array.isArray(g.hooks) && g.hooks.some((h: unknown) =>
      istObjekt(h) && typeof h.command === 'string' && h.command.replace(/\\/g, '/').includes(HOOK_MARKE)));
    if (eigene.length) aus[ereignis] = eigene;
  }
  return aus;
}

/** Paket gegen Dateien. Kein Netz, schreibt nichts. */
export async function vergleicheDateien(wurzel: string, paket: TeamPaket): Promise<Abweichung[]> {
  const aus: Abweichung[] = [];
  const melde = (bereich: Abweichung['bereich'], was: string): void => { aus.push({ bereich, seite: 'files', was }); };

  // Skills
  const ordner = ZIEL_ORDNER[paket.skills.target];
  const erwartet = new Set(paket.skills.items.map((s) => s.name));
  for (const s of paket.skills.items) {
    const datei = `${ordner}/${s.name}/SKILL.md`;
    const text = await lies(join(wurzel, datei));
    if (text === null) melde('skills', `${datei} is missing`);
    else if (pruefsumme(text) !== s.sha256) {
      const eigene = text.includes(s.source === 'lessons' ? MARKER : PROMPT_MARKER);
      melde('skills', eigene ? `${datei} differs from the pack` : `${datei} is a hand-written file in the place of a pack skill (cachly never overwrites it: rename it)`);
    }
  }
  if (existsSync(join(wurzel, ordner))) {
    for (const e of (await readdir(join(wurzel, ordner), { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (!e.isDirectory() || !e.name.startsWith(ORDNER_PRAEFIX) || erwartet.has(e.name)) continue;
      const text = await lies(join(wurzel, ordner, e.name, 'SKILL.md'));
      const vomPaket = text !== null && (text.includes(MARKER)
        || (paket.skills.dashboard && text.includes(PROMPT_MARKER) && !istPersoenlich(text)));
      if (vomPaket) melde('skills', `${ordner}/${e.name}/SKILL.md is not part of the pack`);
    }
  }

  // Hooks
  for (const [datei, summe] of Object.entries(paket.hooks.files)) {
    const text = await lies(join(wurzel, datei));
    if (text === null) melde('hooks', `${datei} is missing`);
    else if (pruefsumme(text) !== summe) melde('hooks', `${datei} differs from the pack`);
  }
  const settingsDatei = paket.hooks.settings_file;
  const settings = await liesJson(join(wurzel, settingsDatei));
  if (settings === undefined) melde('hooks', `${settingsDatei} is missing`);
  else if (settings === null) melde('hooks', `${settingsDatei} is not a plain JSON object`);
  else {
    const ist = cachlyGruppen(settings);
    for (const ereignis of [...new Set([...Object.keys(paket.hooks.settings), ...Object.keys(ist)])].sort()) {
      const soll = paket.hooks.settings[ereignis];
      if (!ist[ereignis]) melde('hooks', `${settingsDatei}: the ${ereignis} hook is missing`);
      else if (!soll) melde('hooks', `${settingsDatei}: the ${ereignis} hook is not part of the pack`);
      else if (kanonisch(soll) !== kanonisch(ist[ereignis])) melde('hooks', `${settingsDatei}: the ${ereignis} hook differs from the pack`);
    }
  }

  // MCP-Eintrag. Der Startbefehl darf abweichen (`cmd /c npx` unter Windows), das Paket nicht.
  const { file, env, package: npmPaket } = paket.mcp;
  const mcp = await liesJson(join(wurzel, file));
  if (mcp === undefined) melde('mcp', `${file} is missing`);
  else if (mcp === null) melde('mcp', `${file} is not a plain JSON object`);
  else {
    const eintrag = istObjekt(mcp.mcpServers) ? mcp.mcpServers.cachly : undefined;
    if (!istObjekt(eintrag)) melde('mcp', `${file}: the server "cachly" is missing`);
    else {
      const args = Array.isArray(eintrag.args) ? eintrag.args.filter((a): a is string => typeof a === 'string') : [];
      const gefunden = args.find(istPaketArg);
      if (gefunden !== npmPaket) melde('mcp', `${file}: starts ${gefunden ?? 'another program'} instead of ${npmPaket}`);
      const istEnv = istObjekt(eintrag.env) ? eintrag.env : {};
      for (const [k, v] of Object.entries(env)) {
        if (istEnv[k] === undefined) melde('mcp', `${file}: ${k} is missing`);
        else if (istEnv[k] !== v) melde('mcp', `${file}: ${k} differs from the pack`);
      }
      for (const k of ['CACHLY_JWT', 'CACHLY_API_KEY']) {
        // Nur der Name, nie der Wert.
        if (istEnv[k] && !istVariablenVerweis(istEnv[k])) melde('mcp', `${file}: ${k} holds a key in plain text; keys do not belong in a team file`);
      }
    }
  }
  return aus;
}

/** Skill aus dem Dashboard, den nur eine Person hat (Kopfzeile von planePromptSkills). */
const istPersoenlich = (text: string): boolean =>
  text.split('\n').some((z) => z.startsWith(PROMPT_MARKER) && z.includes('| level: ') && !z.includes('| level: org '));

// ── Paketdatei ───────────────────────────────────────────────────────────────

const istText = (x: unknown): x is string => typeof x === 'string';
/** Relativ und im Projekt: das Paket kommt aus einem Repository und darf nirgendwo sonst hin zeigen. */
const istProjektPfad = (p: unknown): boolean =>
  istText(p) && p !== '' && !/^(?:[/\\]|[A-Za-z]:)/.test(p) && !p.split(/[/\\]/).includes('..');

/** Prueft die Form. Wirft mit dem Feld, das nicht stimmt. */
export function lesePaket(text: string): TeamPaket {
  let p: unknown;
  try { p = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { throw new Error(`${PAKET_DATEI} is not valid JSON`); }
  const fordere = (ok: boolean, feld: string): void => { if (!ok) throw new Error(`${PAKET_DATEI}: "${feld}" is not valid`); };
  if (!istObjekt(p) || p.schema !== PAKET_SCHEMA) throw new Error(`${PAKET_DATEI}: this version reads only "${PAKET_SCHEMA}"`);
  const { rules, skills, hooks, mcp } = p;
  fordere(istText(p.instance_id) && /^[\w-]+$/.test(p.instance_id), 'instance_id');
  fordere(Array.isArray(rules) && rules.every((r) => istObjekt(r) && [r.id, r.category, r.title, r.text].every(istText)), 'rules');
  fordere(istObjekt(skills) && istText(skills.target) && Object.hasOwn(ZIEL_ORDNER, skills.target) && typeof skills.dashboard === 'boolean'
    && [skills.min_lessons, skills.max_lessons].every((n) => n === undefined || (Number.isInteger(n) && (n as number) > 0))
    && Array.isArray(skills.items) && skills.items.every((s) => istObjekt(s) && istText(s.name) && /^[a-z0-9-]+$/.test(s.name)
      && (s.source === 'lessons' || s.source === 'dashboard') && istText(s.sha256)), 'skills');
  fordere(istObjekt(hooks) && istProjektPfad(hooks.settings_file) && istObjekt(hooks.settings)
    && Object.values(hooks.settings).every(Array.isArray) && istObjekt(hooks.files)
    && Object.entries(hooks.files).every(([k, v]) => istProjektPfad(k) && istText(v)), 'hooks');
  fordere(istObjekt(mcp) && istProjektPfad(mcp.file) && istText(mcp.package)
    && istObjekt(mcp.env) && Object.values(mcp.env).every(istText), 'mcp');
  return p as unknown as TeamPaket;
}

// ── Befehl ───────────────────────────────────────────────────────────────────

const HILFE = [
  '',
  'Usage: npx -y @cachly-dev/mcp-server@latest team-pack [--out DIR] [--target claude|agents|opencode] [--lessons-only]',
  '       npx -y @cachly-dev/mcp-server@latest team-pack --check [--out DIR]',
  `       Writes ${PAKET_DATEI} plus the skills, hooks and the MCP entry it describes. No key goes into any of them.`,
  '       --check changes nothing. Exit 0: in sync. Exit 1: drift, every difference is listed. Exit 2: could not check.',
  '',
];

const zaehle = (n: number, wort: string): string => `${n} ${wort}${n === 1 ? '' : 's'}`;

function zeigeAbweichungen(liste: Abweichung[], log: (z: string) => void): void {
  const seiten: Array<[Abweichung['seite'], string]> = [
    ['brain', 'The Brain changed since the pack was written:'],
    ['files', 'Files in this project do not match the pack:'],
  ];
  for (const [seite, titel] of seiten) {
    const teil = liste.filter((a) => a.seite === seite);
    if (!teil.length) continue;
    log(`   ${titel}`);
    for (const a of teil) log(`     [${a.bereich}] ${a.was}`);
  }
}

async function pruefe(wurzel: string, deps: TeamPaketDeps, log: (z: string) => void): Promise<number> {
  const text = await lies(join(wurzel, PAKET_DATEI));
  if (text === null) throw new Error(`no ${PAKET_DATEI} in ${wurzel}. Run team-pack first`);
  const paket = lesePaket(text);
  if (deps.instanzAusFlag && deps.instanz !== paket.instance_id) {
    throw new Error(`the pack belongs to Brain ${paket.instance_id}, not to ${deps.instanz}`);
  }
  // Das Paket nennt sein Brain selbst: eine andere Vorgabe auf diesem Rechner zaehlt nicht.
  const [brain, dateien] = await Promise.all([
    leseBrain(deps, paket.instance_id, paket.skills),
    vergleicheDateien(wurzel, paket),
  ]);
  const abweichungen = [...vergleicheBrain(paket, brain), ...dateien];
  if (abweichungen.length === 0) {
    log(`\n✅ Team pack is in sync: ${zaehle(paket.rules.length, 'rule')}, ${zaehle(paket.skills.items.length, 'skill')}, hooks, MCP entry.\n`);
    return 0;
  }
  log(`\n❌ Team pack drift: ${zaehle(abweichungen.length, 'difference')}`);
  zeigeAbweichungen(abweichungen, log);
  log('\n   To take over the state of the Brain: npx -y @cachly-dev/mcp-server@latest team-pack\n');
  return 1;
}

async function erzeuge(wurzel: string, wahl: SkillWahl, deps: TeamPaketDeps, log: (z: string) => void): Promise<number> {
  // Erst alles lesen: faellt ein Abruf aus, bleibt das Projekt, wie es ist.
  const brain = await leseBrain(deps, deps.instanz, wahl);

  // Der zubuchbare Bash-Hook bleibt, wenn das Projekt ihn schon hat (nicht jeder Rechner setzt CACHLY_PLUGINS).
  const settingsPfad = join(wurzel, CLAUDE_SETTINGS_DATEI);
  const vorher = cachlyGruppen(await liesJson(settingsPfad)).PreToolUse ?? [];
  const guardrails = istPluginAktiv('guardrails') || vorher.some((g) => istObjekt(g) && g.matcher === BASH_MATCHER);
  const h = await installAmbientHooks(wurzel, deps.instanz, undefined, { guardrails });
  if (h.settings === 'skipped') throw new Error(`${CLAUDE_SETTINGS_DATEI} ${h.grund}. No pack was written`);
  const env = deps.mcpEnv(deps.instanz);
  const m = await installClaudeMcp(wurzel, env);
  if (m.status === 'skipped') throw new Error(`${m.datei} ${m.grund}. No pack was written`);

  await wendeSkillsAn(wurzel, wahl.target, brain.lektionen, true);
  if (wahl.dashboard) await wendePromptSkillsAn(wurzel, wahl.target, brain.dashboard, true, { behalte: istPersoenlich });

  const files: Record<string, string> = {};
  for (const p of [h.sessionStartPath, h.promptSubmitPath, h.preToolUsePath, h.stopPath, h.bundlePath]) {
    files[`${CLAUDE_HOOK_DIR}/${basename(p)}`] = pruefsumme(await readFile(p, 'utf-8'));
  }
  const paket: TeamPaket = {
    schema: PAKET_SCHEMA,
    instance_id: deps.instanz,
    rules: brain.regeln,
    skills: { ...wahl, items: brain.items },
    hooks: { settings_file: CLAUDE_SETTINGS_DATEI, settings: cachlyGruppen(await liesJson(settingsPfad)), files },
    mcp: { file: CLAUDE_MCP_DATEI, server: 'cachly', package: '@cachly-dev/mcp-server@latest', env },
  };
  const pfad = join(wurzel, PAKET_DATEI);
  const neu = JSON.stringify(paket, null, 2) + '\n';
  const gleich = (await lies(pfad))?.replace(/\r\n/g, '\n') === neu;
  if (!gleich) schreibeSicher(pfad, neu);

  log(`\n📦 Team pack ${gleich ? 'unchanged' : 'written'}: ${pfad}`);
  log(`   ${zaehle(paket.rules.length, 'rule')}, ${zaehle(paket.skills.items.length, 'skill')} (${ZIEL_ORDNER[wahl.target]}), hooks (${CLAUDE_SETTINGS_DATEI}), MCP entry (${CLAUDE_MCP_DATEI})`);
  // Was nicht ueberschrieben werden durfte (handgeschriebene SKILL.md), steht hier und nicht erst in der CI.
  const rest = await vergleicheDateien(wurzel, paket);
  if (rest.length) {
    zeigeAbweichungen(rest, log);
    log('');
    return 1;
  }
  log('   Commit these files. In CI: npx -y @cachly-dev/mcp-server@latest team-pack --check\n');
  return 0;
}

export async function teamPaketKommando(argv: readonly string[], deps: TeamPaketDeps): Promise<number> {
  const log = deps.log ?? ((z: string) => console.log(z));
  const pruefen = argv.includes('--check');
  const fehlerCode = pruefen ? 2 : 1;
  const ziel = leseFlag(argv, 'target') ?? 'claude';
  const ohneWert = ['out', 'target', 'min-lessons', 'max-lessons'].some((n) => argv.includes(`--${n}`) && leseFlag(argv, n) === undefined);
  const zahl = (n: string): number | undefined => { const v = leseFlag(argv, n); return v === undefined ? undefined : Number(v); };
  const [min, max] = [zahl('min-lessons'), zahl('max-lessons')];
  const zahlenOk = [min, max].every((n) => n === undefined || (Number.isInteger(n) && n > 0));
  if (ohneWert || !zahlenOk || !Object.hasOwn(ZIEL_ORDNER, ziel)) {
    HILFE.forEach((z) => log(z));
    return fehlerCode;
  }
  const wurzel = resolve(leseFlag(argv, 'out') ?? '.');
  try {
    if (pruefen) return await pruefe(wurzel, deps, log);
    if (!deps.instanz) throw new Error('no Brain instance found (CACHLY_BRAIN_INSTANCE_ID, ~/.cachly/credentials.json or --instance-id)');
    return await erzeuge(wurzel, {
      target: ziel as SkillZiel,
      dashboard: !argv.includes('--lessons-only'),
      ...(min !== undefined ? { min_lessons: min } : {}),
      ...(max !== undefined ? { max_lessons: max } : {}),
    }, deps, log);
  } catch (e) {
    log(`\n❌ team-pack${pruefen ? ' --check could not run' : ' failed'}: ${(e as Error).message}\n`);
    return fehlerCode;
  }
}
