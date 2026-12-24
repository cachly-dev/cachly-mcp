/**
 * `snapshot`: ein kompakter Schnappschuss des Brains auf diesem Rechner und eine Wortsuche
 * darin, die kein Netz braucht (Zug, Ausfall, abgeschottetes Netz).
 *
 * Nur freigegebenes Wissen: private, Gruppen-, ersetzte, abgelaufene und vom Tuersteher
 * markierte Lektionen bleiben draussen (dieselbe Regel wie `skills sync`). Fehlschlaege
 * bleiben drin, sie sind markiert: "das ging nicht" ist offline genauso viel wert.
 * Geheimnisse und Personendaten werden geschwaerzt, der Autor steht nicht drin.
 *
 * Gesucht wird mit der Wortsuche des Produkts (search.ts), nicht mit einer zweiten.
 * Jede Ausgabe beginnt mit dem Stand: ein alter Schnappschuss darf nie wie live aussehen.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { textListe } from './text-liste.js';
import { dirname, join, resolve } from 'node:path';

import type { ExportLesson } from './brain-export.js';
import { leseFlag } from './cli-argumente.js';
import { legeOrdnerAn, schreibeSicher } from './datei-sicher.js';
import { normalisiereFrist } from './fristen.js';
import { schwaerzeFelder } from './geheimnis-filter.js';
import { STANDARD, schwaerzePersonendatenFelder } from './personendaten-filter.js';
import { bestandAusDokumenten, keywordSearchMitBestand } from './search.js';
import { ausschlussGrund, bereinige } from './skills-sync.js';

export const SCHNAPPSCHUSS_SCHEMA = 'cachly-snapshot-v1';
/** Dateiname im Ordner ~/.cachly; uninstall.ts raeumt danach auf. */
export const SCHNAPPSCHUSS_MUSTER = /^snapshot-[\w-]+\.json$/;
const STANDARD_TREFFER = 5;
const MAX_TREFFER = 50;

export interface SchnappschussLektion {
  topic: string;
  outcome?: string;
  severity?: string;
  what_worked?: string;
  what_failed?: string;
  commands?: string[];
  file_paths?: string[];
  tags?: string[];
  ts?: string;
  /** YYYY-MM-DD: ab diesem Tag gilt die Lektion nicht mehr, auch offline. */
  expires?: string;
}

export interface Schnappschuss {
  schema: typeof SCHNAPPSCHUSS_SCHEMA;
  instance_id: string;
  /** Wann der Bestand vom Server kam (ISO). */
  as_of: string;
  lessons: SchnappschussLektion[];
}

export interface SchnappschussDeps {
  instanz: string;
  /** Der Ordner ~/.cachly. */
  ordner: string;
  jetzt: () => Date;
  /** Nur `save` ruft das. Wirft, wenn der Bestand nicht vollstaendig gelesen wurde. */
  holeLektionen: () => Promise<ExportLesson[]>;
  log?: (zeile: string) => void;
}

export const standZeile = (s: Pick<Schnappschuss, 'as_of'>): string =>
  `Offline snapshot (as of ${s.as_of.slice(0, 10)}) — not live`;

// ── Bauen ────────────────────────────────────────────────────────────────────

export function baueSchnappschuss(
  lektionen: ExportLesson[], instanz: string, jetzt: Date,
): { schnappschuss: Schnappschuss; ausgelassen: number; geschwaerzt: number } {
  const heute = jetzt.toISOString().slice(0, 10);
  const text = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
  const liste = (v: unknown): string[] | undefined => {
    const l = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x !== '') : [];
    return l.length ? l : undefined;
  };
  const ueberholt = new Set(lektionen.map((l) => text(l.raw?.ersetzt)).filter(Boolean));
  const lessons: SchnappschussLektion[] = [];
  let geschwaerzt = 0;
  for (const l of lektionen) {
    const r = l.raw ?? {};
    // outcome zaehlt hier nicht als Ausschluss (siehe Kopf), alle anderen Gruende schon.
    if (ueberholt.has(l.topic) || ausschlussGrund({ ...l, outcome: 'success' }, heute)) continue;
    const expires = [normalisiereFrist(r.gilt_bis), normalisiereFrist(r.laeuft_ab)].filter((x): x is string => !!x).sort()[0];
    const roh: Record<string, unknown> = {
      topic: l.topic, outcome: l.outcome, severity: l.severity,
      what_worked: l.whatWorked, what_failed: l.whatFailed,
      commands: liste(r.commands), file_paths: l.filePaths, tags: l.tags,
    };
    const geheim = schwaerzeFelder(roh);
    const person = schwaerzePersonendatenFelder(geheim.felder, STANDARD);
    if (geheim.funde.length || person.arten.length) geschwaerzt++;
    lessons.push({ ...person.felder, ts: l.ts, expires } as unknown as SchnappschussLektion);
  }
  lessons.sort((a, b) => (a.topic < b.topic ? -1 : a.topic > b.topic ? 1 : 0));
  return {
    schnappschuss: { schema: SCHNAPPSCHUSS_SCHEMA, instance_id: instanz, as_of: jetzt.toISOString(), lessons },
    ausgelassen: lektionen.length - lessons.length,
    geschwaerzt,
  };
}

// ── Ablage ───────────────────────────────────────────────────────────────────

export function schnappschussPfad(ordner: string, instanz: string): string {
  return join(ordner, `snapshot-${instanz.replace(/[^\w-]/g, '')}.json`);
}

export function leseSchnappschuss(pfad: string): Schnappschuss {
  let roh: string;
  try { roh = readFileSync(pfad, 'utf8'); } catch { throw new Error(`no snapshot at ${pfad}. Save one while you are online: snapshot save`); }
  let s: Partial<Schnappschuss> | null = null;
  try { s = JSON.parse(roh) as Partial<Schnappschuss>; } catch { /* unten */ }
  // Ohne lesbares Datum gibt es keine Ausgabe: der Stand gehoert zu jeder Antwort.
  if (!s || s.schema !== SCHNAPPSCHUSS_SCHEMA || typeof s.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(s.as_of) || !Array.isArray(s.lessons)) {
    throw new Error(`${pfad} is not a readable snapshot. Save it again: snapshot save`);
  }
  return s as Schnappschuss;
}

/** Ohne bekannte Instanz gilt der einzige Schnappschuss; bei mehreren wird nicht geraten. */
function findePfad(deps: SchnappschussDeps): string {
  if (deps.instanz) return schnappschussPfad(deps.ordner, deps.instanz);
  let namen: string[] = [];
  try { namen = readdirSync(deps.ordner).filter((n) => SCHNAPPSCHUSS_MUSTER.test(n)).sort(); } catch { /* kein Ordner */ }
  if (namen.length === 1) return join(deps.ordner, namen[0]!);
  throw new Error(namen.length === 0
    ? `no snapshot in ${deps.ordner}. Save one while you are online: snapshot save`
    : `several snapshots in ${deps.ordner}. Pick one with --instance-id <id> or --file <path>`);
}

// ── Suchen ───────────────────────────────────────────────────────────────────

/** Wortsuche im Schnappschuss. Kein Netz. Seit dem Speichern abgelaufene Lektionen fallen weg. */
export function sucheOffline(s: Schnappschuss, frage: string, limit: number, heute: string): SchnappschussLektion[] {
  const gueltig = new Map(s.lessons.filter((l) => !l.expires || l.expires > heute).map((l) => [l.topic, l]));
  const bestand = bestandAusDokumenten([...gueltig].map(([key, l]) => ({ key, content: JSON.stringify(l) })));
  if (!bestand) return [];
  return keywordSearchMitBestand(bestand, frage, limit).flatMap((t) => gueltig.get(t.key) ?? []);
}

const kurz = (s: string, max = 500): string => {
  const a = Array.from(bereinige(s));
  return a.length <= max ? a.join('') : `${a.slice(0, max - 1).join('').trimEnd()}…`;
};

function zeigeTreffer(l: SchnappschussLektion, nr: number, log: (z: string) => void): void {
  const kopf = [l.outcome, l.severity, l.ts?.slice(0, 10)].filter(Boolean).join(' · ');
  log(`${nr}. ${kurz(l.topic, 200)}${kopf ? `  (${kurz(kopf, 100)})` : ''}`);
  if (l.what_worked) log(`   ${kurz(l.what_worked)}`);
  if (l.what_failed) log(`   Did not work: ${kurz(l.what_failed)}`);
  for (const c of textListe(l.commands).slice(0, 3)) log(`   $ ${kurz(c, 200)}`);
  if (l.file_paths?.length) log(`   Files: ${l.file_paths.slice(0, 5).map((p) => kurz(p, 120)).join(', ')}`);
  log('');
}

// ── Befehl ───────────────────────────────────────────────────────────────────

const HILFE = [
  '',
  'Usage: npx -y @cachly-dev/mcp-server@latest snapshot [save] [--instance-id <id>] [--file <path>]',
  '       npx -y @cachly-dev/mcp-server@latest snapshot search "<query>" [--limit N] [--json] [--file <path>]',
  '       save needs the network and stores the approved lessons in ~/.cachly. search never uses the network.',
  '       Offline, npx needs the package in its cache; a global install (npm i -g) always works: cachly-mcp snapshot search "<query>"',
  '',
];
const MIT_WERT = ['limit', 'file', 'instance-id'];

/** Alles, was weder Schalter noch Wert eines Schalters ist. */
function freieWorte(argv: readonly string[]): string[] {
  return argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && MIT_WERT.some((n) => argv[i - 1] === `--${n}`)));
}

export async function schnappschussKommando(argv: readonly string[], deps: SchnappschussDeps): Promise<number> {
  const log = deps.log ?? ((z: string) => console.log(z));
  const [unter = 'save', ...rest] = freieWorte(argv);
  const frage = rest.join(' ').trim();
  const limit = argv.includes('--limit') ? Number(leseFlag(argv, 'limit')) : STANDARD_TREFFER;
  const datei = leseFlag(argv, 'file');
  if ((unter !== 'save' && unter !== 'search') || (unter === 'search' ? !frage : frage !== '')
    || !Number.isInteger(limit) || limit < 1 || (argv.includes('--file') && !datei)) {
    HILFE.forEach((z) => log(z));
    return 1;
  }
  try {
    if (unter === 'search') {
      const s = leseSchnappschuss(datei ? resolve(datei) : findePfad(deps));
      const treffer = sucheOffline(s, frage, Math.min(limit, MAX_TREFFER), deps.jetzt().toISOString().slice(0, 10));
      if (argv.includes('--json')) {
        log(JSON.stringify({ notice: standZeile(s), live: false, as_of: s.as_of, query: frage, results: treffer }, null, 2));
        return 0;
      }
      log(`\n⚠️  ${standZeile(s)}\n`);
      treffer.forEach((l, i) => zeigeTreffer(l, i + 1, log));
      if (!treffer.length) log(`No match for "${frage}" in ${s.lessons.length} saved lessons. The live Brain may know more.\n`);
      return 0;
    }

    if (!deps.instanz) throw new Error('no Brain instance found (CACHLY_BRAIN_INSTANCE_ID, ~/.cachly/credentials.json or --instance-id)');
    // Wirft der Abruf, bleibt der bisherige Schnappschuss liegen.
    const { schnappschuss, ausgelassen, geschwaerzt } = baueSchnappschuss(await deps.holeLektionen(), deps.instanz, deps.jetzt());
    const pfad = datei ? resolve(datei) : schnappschussPfad(deps.ordner, deps.instanz);
    legeOrdnerAn(dirname(pfad), 0o700);
    schreibeSicher(pfad, JSON.stringify(schnappschuss) + '\n', { neuModus: 0o600 });
    const n = schnappschuss.lessons.length;
    log(`\n📸 Snapshot saved: ${n} lesson${n === 1 ? '' : 's'}, as of ${schnappschuss.as_of.slice(0, 10)}`);
    log(`   ${pfad}`);
    if (ausgelassen) log(`   Left out ${ausgelassen}: private, group, replaced, expired or flagged as a possible instruction.`);
    if (geschwaerzt) log(`   Redacted secrets or personal data in ${geschwaerzt} lesson${geschwaerzt === 1 ? '' : 's'}.`);
    log('   Search it without network: npx -y @cachly-dev/mcp-server@latest snapshot search "<query>"\n');
    return 0;
  } catch (e) {
    log(`\n❌ snapshot ${unter} failed: ${(e as Error).message}\n`);
    return 1;
  }
}
