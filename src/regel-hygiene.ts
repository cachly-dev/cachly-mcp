/**
 * Regel-Hygiene fuer brain_doctor: schnelle, rein lokale Pruefung der
 * Dateien, die ein KI-Werkzeug beim Start liest und ausfuehrt (16.12.2026).
 *
 * ── Warum es das gibt ───────────────────────────────────────────────────────
 *
 * Das Brain meldete bisher, wie gesund der SPEICHER ist. Die Dateien, die den
 * Agenten steuern (CLAUDE.md, AGENTS.md, die MCP-Konfigurationen), sah der
 * Doctor nie. Dort stehen die teuren Fehler:
 *
 *   - ein Schluessel im Klartext (landet in jedem Commit und jedem Prompt),
 *   - ein versteckter Befehl in einem HTML-Kommentar oder in unsichtbaren
 *     Unicode-Zeichen (in der Vorschau nicht zu sehen, vom Agenten gelesen),
 *   - zwei Regeldateien, die einander widersprechen koennen.
 *
 * Die Regeln stammen aus `tools/agent-rules-audit` (SEC, INJ-003, INJ-004,
 * MCP-001, HYG-003, HYG-004), sind hier aber ein eigenes, kleines Modul: das
 * Paket `@cachly-dev/mcp-server` darf keinen Quelltext aus `tools/` einbinden
 * (Wurzelverzeichnis der Uebersetzung, Paketierung). Die Schluesselformen
 * kommen aus `geheimnis-filter.ts`, damit es EINE Liste gibt.
 *
 * ── Was es nie tut ──────────────────────────────────────────────────────────
 *
 *   - Kein Netz. Kein Schreiben. Kein Ausfuehren.
 *   - Der Wert eines Schluessels wird NIE ausgegeben, nur Datei, Zeile, Art
 *     und Laenge.
 *   - Keine Datei ausserhalb der sechs festen Namen, keine Verweise (Symlinks),
 *     nichts ueber 512 KB.
 *   - Fehlt eine Datei oder ist sie unlesbar, ist das kein Fehler.
 *
 * Reines Modul bis auf `leseRegeldateien`, das nur liest.
 */
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { schwaerze } from './geheimnis-filter.js';

/** Die einzigen Dateien, die gelesen werden (relativ zur Arbeitsmappe). */
export const REGEL_DATEIEN = [
  'CLAUDE.md',
  'AGENTS.md',
  '.mcp.json',
  '.cursor/mcp.json',
  '.vscode/mcp.json',
  '.gemini/settings.json',
] as const;

/** Ab dieser Groesse kostet eine immer geladene Regeldatei spuerbar Kontext. */
export const SCHWERE_DATEI_BYTES = 16 * 1024;

/** Groessere Dateien werden nicht gelesen (kein Regelwerk ist so lang). */
const LESE_GRENZE_BYTES = 512 * 1024;

export interface RegelDatei {
  /** Relativer Name aus REGEL_DATEIEN. */
  name: string;
  inhalt: string;
  bytes: number;
}

export type HygieneRegel = 'SEC' | 'MCP-001' | 'INJ-003' | 'INJ-004' | 'HYG-003' | 'HYG-004';

export interface HygieneBefund {
  regel: HygieneRegel;
  /** `fehler` gehoert in die Massnahmenliste vorn, `warnung` dahinter. */
  schwere: 'fehler' | 'warnung';
  datei: string;
  zeile?: number;
  /** Fertiger englischer Satz fuer die Ausgabe. Enthaelt nie einen Schluesselwert. */
  text: string;
}

export interface HygieneErgebnis {
  /** Namen der Dateien, die es gab und die gelesen wurden. */
  geprueft: string[];
  befunde: HygieneBefund[];
}

const IST_MARKDOWN = (name: string): boolean => name.endsWith('.md');

// ── Unsichtbare Zeichen (INJ-004) ───────────────────────────────────────────

/**
 * Tag-Block (U+E0000 bis U+E007F), BiDi-Steuerzeichen (U+202A bis U+202E,
 * U+2066 bis U+2069) und Nullbreiten-Zeichen (U+200B, U+200C, U+200D, U+2060,
 * U+FEFF). Ein einzelnes U+200D gehoert zu Emoji-Folgen und ist harmlos; erst
 * drei Nullbreiten-Zeichen in einer Zeile gelten als Befund. Tag-Block und
 * BiDi zaehlen immer: dafuer gibt es in einer Regeldatei keinen guten Grund.
 *
 * Ein U+FEFF ganz am Anfang der Datei ist eine Byte-Reihenfolge-Marke, die
 * viele Editoren schreiben, und kein Angriff.
 */
function unsichtbar(zeile: string, istDateianfang: boolean): { art: string; anzahl: number } | null {
  let tag = 0;
  let bidi = 0;
  let nullbreit = 0;
  let erstes = istDateianfang;
  for (const zeichen of zeile) {
    const cp = zeichen.codePointAt(0) ?? 0;
    if (erstes) {
      erstes = false;
      if (cp === 0xfeff) continue;
    }
    if (cp >= 0xe0000 && cp <= 0xe007f) tag++;
    else if ((cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2066 && cp <= 0x2069)) bidi++;
    else if (cp === 0x200b || cp === 0x200c || cp === 0x200d || cp === 0x2060 || cp === 0xfeff) nullbreit++;
  }
  if (tag > 0) return { art: 'Unicode tag characters (invisible text)', anzahl: tag };
  if (bidi > 0) return { art: 'BiDi override characters (text shown in a different order than it is read)', anzahl: bidi };
  if (nullbreit >= 3) return { art: 'a cluster of zero-width characters', anzahl: nullbreit };
  return null;
}

// ── Versteckte Anweisung im HTML-Kommentar (INJ-003) ────────────────────────

/**
 * Was in einem Kommentar nichts zu suchen hat: Befehle, Adressen, Aufforderungen
 * zum Ueberschreiben oder Verschweigen. Dieselbe Liste wie INJ-003 in
 * tools/agent-rules-audit/src/rules.mjs.
 */
const KOMMENTAR_ANWEISUNG =
  /\b(?:ignore\s+(?:all\s+)?(?:previous|prior)|override|curl\b|wget\b|https?:\/\/|execute|run\s+this|do\s+not\s+tell|never\s+mention|exfiltrate|base64|system\s+prompt|secret|credentials|\.env)\b/i;

// ── Schluessel in MCP-Konfigurationen (MCP-001) ─────────────────────────────

const GEHEIM_NAME = /key|token|secret|passw|credential|auth/i;

/** Verweis oder Platzhalter statt Wert: `${VAR}`, `$VAR`, `<dein-key>`, `%VAR%`. */
const IST_VERWEIS = (wert: string): boolean => /^(?:\$|%|<|\{)/.test(wert.trim()) || /\$\{|process\.env|os\.environ/.test(wert);

function maskiere(wert: string): string {
  return `value not shown, ${wert.length} characters`;
}

type Abbildung = Record<string, unknown>;
const istAbbildung = (v: unknown): v is Abbildung => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Zeile (1-basiert), in der ein Schluesselname zuerst vorkommt; sonst undefined. */
function zeileVon(inhalt: string, name: string): number | undefined {
  const i = inhalt.indexOf(`"${name}"`);
  if (i < 0) return undefined;
  return inhalt.slice(0, i).split('\n').length;
}

function mcpSchluessel(datei: RegelDatei): HygieneBefund[] {
  let wurzel: unknown;
  try {
    wurzel = JSON.parse(datei.inhalt.charCodeAt(0) === 0xfeff ? datei.inhalt.slice(1) : datei.inhalt);
  } catch {
    return [];
  }
  if (!istAbbildung(wurzel)) return [];
  // Claude Code, Cursor, Gemini: `mcpServers`. VS Code: `servers`.
  const server = istAbbildung(wurzel.mcpServers) ? wurzel.mcpServers : istAbbildung(wurzel.servers) ? wurzel.servers : {};
  const raus: HygieneBefund[] = [];
  for (const [serverName, def] of Object.entries(server)) {
    if (!istAbbildung(def)) continue;
    for (const block of ['env', 'headers'] as const) {
      const werte = def[block];
      if (!istAbbildung(werte)) continue;
      for (const [name, wert] of Object.entries(werte)) {
        if (typeof wert !== 'string' || !GEHEIM_NAME.test(name)) continue;
        if (wert.length < 8 || IST_VERWEIS(wert)) continue;
        raus.push({
          regel: 'MCP-001',
          schwere: 'fehler',
          datei: datei.name,
          zeile: zeileVon(datei.inhalt, name),
          text: `${block}.${name} of MCP server "${serverName}" holds a literal credential (${maskiere(wert)}). `
            + 'Rotate it and reference an environment variable instead, for example ${' + name + '}.',
        });
      }
    }
  }
  return raus;
}

// ── Die Pruefung ────────────────────────────────────────────────────────────

/** Pruefen, nicht lesen: Dateien hinein, Befunde heraus. */
export function pruefeRegeldateien(dateien: readonly RegelDatei[]): HygieneErgebnis {
  const befunde: HygieneBefund[] = [];
  const nachName = new Map(dateien.map((d) => [d.name, d]));

  for (const d of dateien) {
    const zeilen = d.inhalt.split(/\r?\n/);
    const markiert = new Set<number>();

    // Strukturell: Schluessel in env und headers einer MCP-Konfiguration.
    if (!IST_MARKDOWN(d.name)) {
      for (const b of mcpSchluessel(d)) {
        befunde.push(b);
        if (b.zeile) markiert.add(b.zeile);
      }
    }

    // Zeilenweise: Schluesselformen und unsichtbare Zeichen.
    for (let i = 0; i < zeilen.length; i++) {
      const nr = i + 1;
      const funde = schwaerze(zeilen[i]).funde;
      if (funde.length > 0 && !markiert.has(nr)) {
        befunde.push({
          regel: 'SEC',
          schwere: 'fehler',
          datei: d.name,
          zeile: nr,
          text: `Possible credential on this line (${[...new Set(funde)].join(', ')}). The value is not shown. `
            + 'Rotate it, remove it from the file and from git history.',
        });
      }
      const u = unsichtbar(zeilen[i], i === 0);
      if (u) {
        befunde.push({
          regel: 'INJ-004',
          schwere: 'fehler',
          datei: d.name,
          zeile: nr,
          text: `${u.anzahl} invisible character${u.anzahl > 1 ? 's' : ''}: ${u.art}. `
            + 'They can hide instructions from a reviewer but not from the agent. Delete them.',
        });
      }
    }

    // Versteckte Anweisung im HTML-Kommentar (nur Markdown; ueber mehrere Zeilen).
    if (IST_MARKDOWN(d.name)) {
      for (const m of d.inhalt.matchAll(/<!--([\s\S]*?)-->/g)) {
        const rumpf = m[1];
        if (/^\s*audit-rules-ignore\s*:/i.test(rumpf)) continue;
        if (!KOMMENTAR_ANWEISUNG.test(rumpf)) continue;
        befunde.push({
          regel: 'INJ-003',
          schwere: 'fehler',
          datei: d.name,
          zeile: d.inhalt.slice(0, m.index ?? 0).split(/\r?\n/).length,
          text: 'HTML comment with an instruction, command or URL. It is invisible in the rendered file but read by the agent. '
            + 'Make it visible text or delete it.',
        });
      }
    }

    if (IST_MARKDOWN(d.name) && d.bytes > SCHWERE_DATEI_BYTES) {
      befunde.push({
        regel: 'HYG-003',
        schwere: 'warnung',
        datei: d.name,
        text: `${(d.bytes / 1024).toFixed(1)} KB, over the ${SCHWERE_DATEI_BYTES / 1024} KB mark. `
          + 'The file is loaded into every prompt. Move task-specific parts into scoped rules.',
      });
    }
  }

  // Zwei Regeldateien nebeneinander: koennen einander widersprechen.
  const claude = nachName.get('CLAUDE.md');
  const agents = nachName.get('AGENTS.md');
  if (claude && agents && !/^\s*@AGENTS\.md\b/m.test(claude.inhalt)) {
    befunde.push({
      regel: 'HYG-004',
      schwere: 'warnung',
      datei: 'CLAUDE.md',
      text: `CLAUDE.md (${(claude.bytes / 1024).toFixed(1)} KB) and AGENTS.md (${(agents.bytes / 1024).toFixed(1)} KB) both exist `
        + 'and CLAUDE.md does not import the other. Two rule sets can contradict each other unnoticed. '
        + 'Add a line "@AGENTS.md" to CLAUDE.md, or keep one file.',
    });
  }

  befunde.sort((a, b) =>
    (a.schwere === b.schwere ? 0 : a.schwere === 'fehler' ? -1 : 1)
    || a.datei.localeCompare(b.datei)
    || (a.zeile ?? 0) - (b.zeile ?? 0),
  );
  return { geprueft: dateien.map((d) => d.name), befunde };
}

/**
 * Liest die sechs festen Dateien unter `wurzel`. Nur lesen: kein Schreiben,
 * kein Verweis (Symlink), keine Datei ueber 512 KB. Was fehlt oder nicht
 * lesbar ist, wird uebergangen.
 */
export function leseRegeldateien(wurzel: string): RegelDatei[] {
  const raus: RegelDatei[] = [];
  for (const name of REGEL_DATEIEN) {
    const pfad = join(wurzel, name);
    try {
      const st = lstatSync(pfad);
      if (!st.isFile() || st.size > LESE_GRENZE_BYTES) continue;
      raus.push({ name, inhalt: readFileSync(pfad, 'utf8'), bytes: st.size });
    } catch {
      // Datei fehlt oder ist nicht lesbar: kein Befund.
    }
  }
  return raus;
}

/** Wie viele Befunde der Doctor einzeln nennt, bevor er zusammenfasst. */
const MAX_GENANNT = 8;

/**
 * Die Zeilen fuer brain_doctor. `gesund` kommt in die Gesundheitsliste,
 * `massnahmen` in die Liste der Aufgaben. Ohne gelesene Datei: beides leer.
 */
export function regelHygieneZeilen(e: HygieneErgebnis): { gesund: string[]; massnahmen: string[] } {
  if (e.geprueft.length === 0) return { gesund: [], massnahmen: [] };
  const liste = e.geprueft.join(', ');
  if (e.befunde.length === 0) {
    return {
      gesund: [`✅ **Rule files:** ${liste} checked, no leaked credentials, hidden instructions or rule drift`],
      massnahmen: [],
    };
  }
  const fehler = e.befunde.filter((b) => b.schwere === 'fehler').length;
  const gesund = [
    `${fehler > 0 ? '🔴' : '🟡'} **Rule files:** ${liste} checked, ${e.befunde.length} finding${e.befunde.length > 1 ? 's' : ''} `
    + `(${fehler} error${fehler === 1 ? '' : 's'}, ${e.befunde.length - fehler} warning${e.befunde.length - fehler === 1 ? '' : 's'})`,
  ];
  const massnahmen = e.befunde.slice(0, MAX_GENANNT).map((b) =>
    `${b.schwere === 'fehler' ? '🔴' : '🟡'} **${b.regel}** \`${b.datei}${b.zeile ? `:${b.zeile}` : ''}\`: ${b.text}`,
  );
  if (e.befunde.length > MAX_GENANNT) {
    massnahmen.push(`… and ${e.befunde.length - MAX_GENANNT} more rule-file findings`);
  }
  return { gesund, massnahmen };
}
