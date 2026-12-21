// okf — Lektionen als Open-Knowledge-Format-Buendel (OKF 0.1, gueltig auch unter 0.2) schreiben und lesen.
//
//   npx -y @cachly-dev/mcp-server okf export [--dir .okf] [--include-superseded] [--include-private]
//   npx -y @cachly-dev/mcp-server okf import [--dir .okf] [--update] [--dry-run]
//
// OKF: ein Ordner mit Markdown-Dateien, jede mit YAML-Kopf. Pflicht ist nur
// `type`. `index.md` ist der reservierte Name fuer die Uebersicht. Hier stehen nur
// die Regeln (rein, ohne Netz); das Holen und Speichern reicht index.ts hinein.
// Kein MCP-Werkzeug: das Werkzeug-Schema bleibt, wie es ist.

import { mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { leseFlag } from './cli-argumente.js';
import { sammleDokumente } from './import-docs.js';
import { schwaerzeFelder } from './geheimnis-filter.js';
import { STANDARD, schwaerzePersonendatenFelder } from './personendaten-filter.js';

/** Eine Lektion, wie /export sie liefert (nur die Felder, die OKF braucht). */
export type Lektion = Record<string, unknown>;

/** Kennung in jeder selbst erzeugten Datei; nur solche darf ein neuer Export loeschen. */
export const ERZEUGER = 'cachly';
const RESERVIERT = new Set(['index', 'log', 'con', 'prn', 'aux', 'nul']);
const VERDACHT_MARKE = 'tuersteher:verdacht';

const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const liste = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x) : []);

/** Von einer anderen Lektion abgeloest? (`ersetzt` heisst: diese hier ist die neue.) */
export function istAbgeloest(l: Lektion): boolean {
  return !!(text(l.ersetzt_durch) || text(l.superseded_by) || text(l.ersetzt_am));
}

/** Privat oder nur fuer eine Gruppe: gehoert nicht ungefragt in einen Ordner im Repo. */
export function istNichtFuersTeam(l: Lektion): boolean {
  return text(l.visibility) === 'private' || !!text(l.group);
}

export function dateiName(topic: string, vergeben: Set<string>): string {
  let s = topic.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 100) || 'lesson';
  if (RESERVIERT.has(s.split('.')[0]!)) s = `lesson-${s}`;
  let name = s;
  for (let n = 2; vergeben.has(name); n++) name = `${s}-${n}`;
  vergeben.add(name);
  return name;
}

/** Entfernt Schluessel und Personendaten aus allen Textfeldern. */
export function bereinige(l: Lektion): { lektion: Lektion; funde: number } {
  const geheim = schwaerzeFelder(l);
  const personen = schwaerzePersonendatenFelder(geheim.felder, STANDARD);
  return { lektion: personen.felder, funde: geheim.funde.length + personen.arten.length };
}

// ── Schreiben ────────────────────────────────────────────────────────────────

/** JSON-Zeichenketten und -Listen sind gueltiges YAML. */
function kopf(felder: Array<[string, unknown]>): string {
  const zeilen = felder
    .filter(([, v]) => !(v === undefined || v === '' || (Array.isArray(v) && v.length === 0)))
    .map(([k, v]) => `${k}: ${JSON.stringify(v)}`);
  return `---\n${zeilen.join('\n')}\n---\n`;
}

const einzeilig = (s: string, max: number): string => {
  const z = s.replace(/\s+/g, ' ').trim();
  return z.length > max ? `${z.slice(0, max - 1)}…` : z;
};

export function baueDokument(l: Lektion, verweise: Array<{ topic: string; datei: string }> = []): string {
  const topic = text(l.topic) || '(no topic)';
  const worked = text(l.what_worked);
  const failed = text(l.what_failed);
  const context = text(l.context);
  const teile = [
    kopf([
      ['type', 'lesson'],
      ['title', topic],
      ['description', einzeilig(worked || failed, 160)],
      ['tags', liste(l.tags)],
      ['timestamp', text(l.ts)],
      ['topic', topic],
      ['outcome', text(l.outcome)],
      ['severity', text(l.severity)],
      ['gilt_ab', text(l.gilt_ab)],
      ['verified_at', text(l.verified_at)],
      ['depends_on', liste(l.depends_on)],
      ['supersedes', text(l.ersetzt)],
      ['superseded_by', text(l.ersetzt_durch)],
      ['file_paths', liste(l.file_paths)],
      ['commands', liste(l.commands)],
      ['author', text(l.author)],
      ['okf_generator', ERZEUGER],
    ]),
    `# ${einzeilig(topic, 200)}`,
  ];
  if (worked) teile.push(`## What worked\n\n${worked}`);
  if (failed) teile.push(`## What failed\n\n${failed}`);
  if (context) teile.push(`## Context\n\n${context}`);
  if (verweise.length) {
    teile.push(`## Related\n\n${verweise.map((v) => `- [${v.topic}](./${v.datei}.md) [[${v.datei}]]`).join('\n')}`);
  }
  return `${teile.join('\n\n')}\n`;
}

export interface Buendel {
  /** Dateiname -> Inhalt, `index.md` inklusive. */
  dateien: Map<string, string>;
  anzahl: number;
  abgeloest: number;
  privat: number;
  verdacht: number;
  geschwaerzt: number;
}

export function baueBuendel(
  roh: readonly unknown[],
  o: { mitAbgeloesten?: boolean; mitPrivaten?: boolean } = {},
): Buendel {
  let abgeloest = 0, privat = 0, verdacht = 0, geschwaerzt = 0;
  const auswahl: Lektion[] = [];
  for (const r of roh) {
    if (typeof r !== 'object' || r === null) continue;
    const l = r as Lektion;
    if (liste(l.tags).includes(VERDACHT_MARKE)) { verdacht++; continue; }
    if (!o.mitAbgeloesten && istAbgeloest(l)) { abgeloest++; continue; }
    if (!o.mitPrivaten && istNichtFuersTeam(l)) { privat++; continue; }
    const b = bereinige(l);
    geschwaerzt += b.funde;
    auswahl.push(b.lektion);
  }
  auswahl.sort((a, b) => text(a.topic).localeCompare(text(b.topic)));

  const vergeben = new Set<string>();
  const namen = auswahl.map((l) => dateiName(text(l.topic), vergeben));
  const nachThema = new Map(auswahl.map((l, i) => [text(l.topic), namen[i]!]));

  const dateien = new Map<string, string>();
  auswahl.forEach((l, i) => {
    const themen = [...new Set([text(l.ersetzt), text(l.ersetzt_durch), ...liste(l.depends_on)])];
    const verweise = themen
      .filter((t) => t && t !== text(l.topic) && nachThema.has(t))
      .map((t) => ({ topic: t, datei: nachThema.get(t)! }));
    dateien.set(`${namen[i]}.md`, baueDokument(l, verweise));
  });

  const zeilen = auswahl.map((l, i) => {
    const kurz = einzeilig(text(l.what_worked) || text(l.what_failed), 100);
    return `- [${text(l.topic)}](./${namen[i]}.md) [[${namen[i]}]]${kurz ? ` — ${kurz}` : ''}`;
  });
  dateien.set('index.md', `# Lessons\n\n${zeilen.join('\n') || 'No lessons.'}\n`);
  return { dateien, anzahl: auswahl.length, abgeloest, privat, verdacht, geschwaerzt };
}

// ── Lesen ────────────────────────────────────────────────────────────────────

function wert(roh: string): unknown {
  const s = roh.trim();
  if (s.startsWith('"') || s.startsWith('[')) {
    try { return JSON.parse(s); } catch { /* YAML ohne JSON-Form: unten */ }
  }
  if (s.startsWith('[') && s.endsWith(']')) {
    return s.slice(1, -1).split(',').map((x) => wert(x)).filter((x) => x !== '');
  }
  if (s.length > 1 && s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1).replace(/''/g, "'");
  return s;
}

/**
 * Liest den YAML-Kopf. Verstanden werden die Formen, die OKF-Dateien nutzen:
 * `key: wert`, Listen in Klammern oder mit `- `, und Blocktext mit `|` / `>`.
 * null = die Datei hat keinen Kopf.
 */
export function leseKopf(inhalt: string): { kopf: Record<string, unknown>; rumpf: string } | null {
  const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(inhalt);
  if (!m) return null;
  const zeilen = m[1]!.split(/\r?\n/);
  const out: Record<string, unknown> = {};
  for (let i = 0; i < zeilen.length; i++) {
    const z = /^([A-Za-z_][\w-]*):(?:\s+(.*))?$/.exec(zeilen[i]!);
    if (!z) continue;
    const [, k, v = ''] = z;
    const eingerueckt = (): string[] => {
      const block: string[] = [];
      while (i + 1 < zeilen.length && /^(\s+\S|\s*-\s|\s*$)/.test(zeilen[i + 1]!)) block.push(zeilen[++i]!);
      return block;
    };
    if (v === '' ) {
      const block = eingerueckt().filter((x) => /^\s*-\s/.test(x));
      out[k!] = block.map((x) => wert(x.replace(/^\s*-\s+/, '')));
    } else if (/^[|>][+-]?$/.test(v.trim())) {
      const block = eingerueckt().map((x) => x.trim());
      out[k!] = block.join(v.trim().startsWith('|') ? '\n' : ' ').trim();
    } else {
      out[k!] = wert(v);
    }
  }
  return { kopf: out, rumpf: inhalt.slice(m[0].length) };
}

const ABSCHNITT = /^## (What worked|What failed|Context|Related)[ \t]*$/;

function abschnitte(rumpf: string): Record<string, string> {
  const out: Record<string, string[]> = {};
  let jetzt = '';
  for (const zeile of rumpf.split(/\r?\n/)) {
    const m = ABSCHNITT.exec(zeile);
    if (m) { jetzt = m[1]!; out[jetzt] = []; continue; }
    if (jetzt) out[jetzt]!.push(zeile);
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.join('\n').trim()]));
}

export interface ImportLektion {
  topic: string;
  outcome: 'success' | 'failure' | 'partial';
  what_worked: string;
  what_failed?: string;
  context?: string;
  severity?: 'critical' | 'major' | 'minor';
  tags?: string[];
  commands?: string[];
  file_paths?: string[];
  depends_on?: string[];
  ersetzt?: string;
  gilt_ab?: string;
}

/** Eine OKF-Datei als Lektion, schon ohne Schluessel. null = kein Kopf oder kein `type`. */
export function parseDokument(inhalt: string, docKey: string): ImportLektion | null {
  const d = leseKopf(inhalt);
  if (!d || !text(d.kopf.type)) return null;
  const k = d.kopf;
  const teile = abschnitte(d.rumpf);
  const ueberschrift = /^#\s+(.+)$/m.exec(d.rumpf)?.[1]?.trim() ?? '';
  const titel = text(k.title) || ueberschrift;
  const slug = (s: string) => s.toLowerCase().replace(/\.mdx?$/, '').replace(/[^a-z0-9._:-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100);
  const topic = text(k.topic) || `okf:${slug(titel || docKey)}`;
  const freierText = d.rumpf.replace(/^#\s+.+$/m, '').trim();
  const outcome = k.outcome === 'failure' || k.outcome === 'partial' ? k.outcome : 'success';
  const failed = teile['What failed'] ?? '';
  const worked = teile['What worked']
    || (failed ? 'Unresolved: see what failed.' : freierText || text(k.description) || titel);
  if (!worked) return null;
  const roh: ImportLektion = {
    topic,
    outcome,
    what_worked: worked,
    ...(failed ? { what_failed: failed } : {}),
    ...(teile['Context'] ? { context: teile['Context'] } : {}),
    ...(k.severity === 'critical' || k.severity === 'major' || k.severity === 'minor' ? { severity: k.severity } : {}),
    ...(liste(k.tags).length ? { tags: liste(k.tags) } : {}),
    ...(liste(k.commands).length ? { commands: liste(k.commands) } : {}),
    ...(liste(k.file_paths).length ? { file_paths: liste(k.file_paths) } : {}),
    ...(liste(k.depends_on).length ? { depends_on: liste(k.depends_on) } : {}),
    ...(text(k.supersedes) ? { ersetzt: text(k.supersedes) } : {}),
    ...(text(k.gilt_ab) ? { gilt_ab: text(k.gilt_ab) } : {}),
  };
  return bereinige(roh as unknown as Lektion).lektion as unknown as ImportLektion;
}

// ── Befehl ───────────────────────────────────────────────────────────────────

export interface OkfDeps {
  /** Alle Lektionen des Brains; `unvollstaendig` nennt den Grund, falls nicht alle. */
  holeLektionen: () => Promise<{ lektionen: unknown[]; unvollstaendig?: string }>;
  /** Speichert eine Lektion (derselbe Weg wie learn_from_attempts). Liefert die Antwort. */
  speichere: (args: Record<string, unknown>) => Promise<string>;
  log?: (zeile: string) => void;
}

const HILFE = [
  'Usage: npx -y @cachly-dev/mcp-server@latest okf export [--dir .okf] [--include-superseded] [--include-private]',
  '       npx -y @cachly-dev/mcp-server@latest okf import [--dir .okf] [--update] [--dry-run]',
];

/** Loescht frueher erzeugte Dateien, deren Lektion nicht mehr im Buendel ist. */
async function raeumeAlte(ordner: string, behalten: Map<string, string>): Promise<number> {
  let weg = 0;
  for (const name of await readdir(ordner)) {
    if (!name.endsWith('.md') || behalten.has(name)) continue;
    const kopfzeilen = leseKopf(await readFile(join(ordner, name), 'utf8').catch(() => ''));
    if (kopfzeilen?.kopf.okf_generator !== ERZEUGER) continue;
    await unlink(join(ordner, name));
    weg++;
  }
  return weg;
}

export async function okfKommando(argv: readonly string[], deps: OkfDeps): Promise<number> {
  const log = deps.log ?? ((z: string) => console.log(z));
  const unter = argv[0];
  if (unter !== 'export' && unter !== 'import') {
    HILFE.forEach(log);
    return 1;
  }
  if (argv.includes('--dir') && leseFlag(argv, 'dir') === undefined) {
    log('--dir needs a folder.');
    return 1;
  }
  const ordner = resolve(leseFlag(argv, 'dir') ?? '.okf');

  try {
    if (unter === 'export') {
      const { lektionen, unvollstaendig } = await deps.holeLektionen();
      const b = baueBuendel(lektionen, {
        mitAbgeloesten: argv.includes('--include-superseded'),
        mitPrivaten: argv.includes('--include-private'),
      });
      await mkdir(ordner, { recursive: true });
      for (const [name, inhalt] of b.dateien) await writeFile(join(ordner, name), inhalt, 'utf8');
      // Nach einem unvollstaendigen Lesen wird nichts geloescht.
      const weg = unvollstaendig ? 0 : await raeumeAlte(ordner, b.dateien);
      log(`${b.anzahl} lesson${b.anzahl === 1 ? '' : 's'} written to ${ordner} (Open Knowledge Format, overview: index.md).`);
      if (b.abgeloest) log(`Left out ${b.abgeloest} superseded (add --include-superseded to keep them).`);
      if (b.privat) log(`Left out ${b.privat} private or group lessons (add --include-private to keep them).`);
      if (b.verdacht) log(`Left out ${b.verdacht} flagged as a possible instruction (review in the dashboard).`);
      if (b.geschwaerzt) log(`Redacted secrets or personal data in ${b.geschwaerzt} place(s).`);
      if (weg) log(`Removed ${weg} outdated file(s) from an earlier export.`);
      if (unvollstaendig) {
        log(`INCOMPLETE export: ${unvollstaendig}`);
        return 1;
      }
      return 0;
    }

    const { dokumente, zuGross } = await sammleDokumente(ordner);
    const lektionen: ImportLektion[] = [];
    let uebersprungen = 0;
    for (const d of dokumente) {
      const name = d.docKey.split('/').pop()!.toLowerCase();
      if (name === 'index.md' || name === 'log.md') continue;
      const l = parseDokument(d.content, d.docKey);
      if (l) lektionen.push(l); else uebersprungen++;
    }
    if (uebersprungen) log(`Skipped ${uebersprungen} file(s) without a YAML header with "type".`);
    // Die eigene Uebersicht wird nie importiert; ihre Groesse ist keine Meldung wert.
    const grosse = zuGross.filter((n) => !/(^|\/)(index|log)\.md$/i.test(n));
    if (grosse.length) log(`Skipped ${grosse.length} file(s) over 512 KB.`);

    // Vorhandene Themen werden nie still ueberschrieben.
    const vorhanden = new Set(
      (await deps.holeLektionen()).lektionen.map((l) => text((l as Lektion | null)?.topic)).filter(Boolean),
    );
    const aktualisieren = argv.includes('--update');
    const neu = lektionen.filter((l) => aktualisieren || !vorhanden.has(l.topic));
    const gleich = lektionen.length - neu.length;
    if (gleich) log(`${gleich} topic(s) already in the Brain, left unchanged (add --update to overwrite).`);
    if (argv.includes('--dry-run')) {
      for (const l of neu) log(`would save: ${l.topic}`);
      return 0;
    }

    let gespeichert = 0, fehler = 0;
    for (const l of neu) {
      const antwort = await deps.speichere({
        ...l,
        ...(vorhanden.has(l.topic) ? { grund: 'Updated from an OKF bundle (okf import --update).' } : {}),
      });
      if (/^\s*(❌|✋)/u.test(antwort)) {
        fehler++;
        log(`not saved: ${l.topic} — ${antwort.trim().split('\n')[0]}`);
      } else gespeichert++;
    }
    log(`${gespeichert} lesson${gespeichert === 1 ? '' : 's'} saved from ${ordner}.`);
    return fehler ? 1 : 0;
  } catch (e) {
    log(`okf ${unter} failed: ${(e as Error).message}`);
    return 1;
  }
}
