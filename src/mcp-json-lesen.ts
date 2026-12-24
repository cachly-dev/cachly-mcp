/**
 * Eine vorhandene MCP-Datei des Nutzers lesen, ohne ihm Server wegzunehmen.
 *
 * Bis 24.12.2026 galt alles, was JSON.parse ablehnt, als kaputt: Eine Byte-Order-Marke
 * (Notepad, PowerShell 5) oder ein Kommentar in `.vscode/mcp.json` reichte, und `init`
 * schrieb eine Datei nur mit cachly. Die anderen Server lagen in `.bak`, und der
 * naechste Lauf ueberschrieb auch die.
 */
import { constants, copyFileSync, existsSync } from 'node:fs';
import { sichere } from './datei-sicher.js';

export const istObjekt = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

/**
 * Eigene Felder des Nutzers an einem Server-Eintrag (alwaysAllow, disabled, timeout).
 * Ohne die Felder eines Remote-Eintrags: `url` neben `command` waere kein gueltiger
 * Eintrag mehr, und `headers` kann den Schluessel tragen.
 */
export function eigeneFelder(eintrag: unknown): Record<string, unknown> {
  if (!istObjekt(eintrag)) return {};
  const { url: _u, serverUrl: _s, httpUrl: _h, headers: _k, type, ...rest } = eintrag;
  return type === 'stdio' ? { type, ...rest } : rest;
}

/** Kommentare und Kommas vor `}` oder `]` entfernen; Zeichenketten bleiben, wie sie sind. */
export function ohneJsonc(text: string): string {
  const zeichenkette = String.raw`"(?:[^"\\]|\\.)*"`;
  const ohneKommentare = text.replace(new RegExp(`(${zeichenkette})|//[^\\n]*|/\\*[\\s\\S]*?\\*/`, 'g'), (_, s?: string) => s ?? ' ');
  return ohneKommentare.replace(new RegExp(`(${zeichenkette})|,(?=\\s*[}\\]])`, 'g'), (_, s?: string) => s ?? '');
}

export interface GeleseneMcpDatei {
  inhalt: Record<string, unknown>;
  /** Wird beim Umschreiben etwas verloren gehen? Dann vorher sichern. */
  verlust: 'nichts' | 'kommentare' | 'kaputt';
}

export function leseMcpJson(roh: string): GeleseneMcpDatei {
  const text = roh.charCodeAt(0) === 0xfeff ? roh.slice(1) : roh;
  if (!text.trim()) return { inhalt: {}, verlust: 'nichts' };
  for (const [kandidat, verlust] of [[text, 'nichts'], [ohneJsonc(text), 'kommentare']] as const) {
    try {
      const d = JSON.parse(kandidat) as unknown;
      return istObjekt(d) ? { inhalt: d, verlust } : { inhalt: {}, verlust: 'kaputt' };
    } catch { /* naechster Versuch */ }
  }
  return { inhalt: {}, verlust: 'kaputt' };
}

/** Kopie nach `<pfad>.bak`; eine fruehere Sicherung bleibt. Gibt den Pfad der Kopie zurueck. */
export function sichereMcpDatei(pfad: string, roh: string): string | null {
  if (!existsSync(pfad)) return null;
  try {
    copyFileSync(pfad, `${pfad}.bak`, constants.COPYFILE_EXCL);
    return `${pfad}.bak`;
  } catch {
    try { return sichere(pfad, roh); } catch { return null; }
  }
}
