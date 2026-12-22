/**
 * Pruefliste zum Export: `lessons.manifest.json` neben `lessons.md` und `lessons.jsonl`.
 *
 * Rein: kein Netz, kein Dateizugriff. index.ts liest und schreibt die Dateien.
 *
 * Grenze: Pruefsummen zeigen Beschaedigung und versehentliche Aenderung. Wer Datei UND Manifest
 * austauscht, bleibt unerkannt; dafuer braeuchte es eine Signatur. Deshalb heisst das Merkmal
 * "pruefbar", nicht "faelschungssicher".
 */
import { createHash } from 'node:crypto';

export const MANIFEST_SCHEMA = 'cachly-export-v1';
export const MANIFEST_DATEI = 'lessons.manifest.json';

/** Nur diese Namen. Ein fremdes Manifest darf keine beliebigen Dateien lesen lassen. */
export const EXPORT_DATEIEN = ['lessons.md', 'lessons.jsonl'] as const;
export type ExportDatei = (typeof EXPORT_DATEIEN)[number];

export interface ManifestDatei {
  name: ExportDatei;
  bytes: number;
  sha256: string;
  lessons: number;
}

export interface ExportManifest {
  schema: typeof MANIFEST_SCHEMA;
  created_at: string;
  instance_id: string;
  tool_version: string;
  complete: boolean;
  note: string | null;
  lessons_total: number;
  lessons_withheld: number;
  files: ManifestDatei[];
}

export interface ManifestEingabe {
  erstelltAm: Date;
  instanzId: string;
  werkzeugVersion: string;
  /** Der Grund aus dem Export; leer heisst vollstaendig. */
  unvollstaendig: string;
  /** Alle gelesenen Lektionen, die zurueckgehaltenen eingeschlossen. */
  gesamt: number;
  /** Nur die Zahl. Themen zurueckgehaltener Lektionen gehoeren nicht ins Manifest. */
  zurueckgehalten: number;
  /** Genau der Inhalt, der auf die Platte geht. */
  dateien: ReadonlyArray<{ name: ExportDatei; inhalt: string }>;
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function baueManifest(e: ManifestEingabe): ExportManifest {
  return {
    schema: MANIFEST_SCHEMA,
    created_at: e.erstelltAm.toISOString(),
    instance_id: e.instanzId,
    tool_version: e.werkzeugVersion,
    complete: e.unvollstaendig === '',
    note: e.unvollstaendig || null,
    lessons_total: e.gesamt,
    lessons_withheld: e.zurueckgehalten,
    files: e.dateien.map(({ name, inhalt }) => {
      const bytes = Buffer.from(inhalt, 'utf-8');
      return { name, bytes: bytes.length, sha256: sha256(bytes), lessons: e.gesamt - e.zurueckgehalten };
    }),
  };
}

/** 0 unveraendert und vollstaendig, 1 Abweichung oder kaputt, 2 unveraendert, aber unvollstaendiger Export. */
export type PruefCode = 0 | 1 | 2;

export interface PruefErgebnis {
  code: PruefCode;
  /** Warum code 1. Sonst leer. */
  fehler: string[];
  /** Nur gesetzt, wenn das Manifest lesbar und gueltig ist. */
  manifest?: ExportManifest;
}

const istZahl = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const istObjekt = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Fremder Text im Terminal: ohne Steuer- und Richtungszeichen, begrenzt. */
export function sichererText(text: string): string {
  return text.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ').slice(0, 300);
}

function liesManifest(text: string): { manifest: ExportManifest } | { fehler: string[] } {
  let roh: unknown;
  try {
    roh = JSON.parse(text);
  } catch {
    return { fehler: [`${MANIFEST_DATEI} is not valid JSON`] };
  }
  if (!istObjekt(roh)) return { fehler: [`${MANIFEST_DATEI} is not a JSON object`] };
  if (roh.schema !== MANIFEST_SCHEMA) {
    return { fehler: [`unknown manifest schema ${sichererText(JSON.stringify(roh.schema) ?? 'missing')}, expected "${MANIFEST_SCHEMA}"`] };
  }

  const fehler: string[] = [];
  const feld = (name: string, gueltig: boolean): void => {
    if (!gueltig) fehler.push(`manifest field "${name}" is missing or invalid`);
  };
  feld('created_at', typeof roh.created_at === 'string' && !Number.isNaN(Date.parse(roh.created_at)));
  feld('instance_id', typeof roh.instance_id === 'string');
  feld('tool_version', typeof roh.tool_version === 'string');
  feld('complete', typeof roh.complete === 'boolean');
  feld('note', roh.note === null || typeof roh.note === 'string');
  feld('lessons_total', istZahl(roh.lessons_total));
  feld('lessons_withheld', istZahl(roh.lessons_withheld));

  if (!Array.isArray(roh.files) || roh.files.length === 0) {
    feld('files', false);
    return { fehler };
  }
  const gesehen = new Set<unknown>();
  for (const f of roh.files as unknown[]) {
    if (!istObjekt(f)) {
      feld('files', false);
      continue;
    }
    if (!(EXPORT_DATEIEN as readonly unknown[]).includes(f.name)) {
      fehler.push(`file name ${sichererText(JSON.stringify(f.name) ?? 'missing')} is not allowed, only ${EXPORT_DATEIEN.join(' and ')}`);
      continue;
    }
    const name = f.name as ExportDatei;
    if (gesehen.has(name)) fehler.push(`${name} is listed twice`);
    gesehen.add(name);
    if (!istZahl(f.bytes) || !istZahl(f.lessons) || typeof f.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(f.sha256)) {
      fehler.push(`manifest entry for ${name} is incomplete or invalid`);
    } else if (istZahl(roh.lessons_total) && istZahl(roh.lessons_withheld) && f.lessons !== roh.lessons_total - roh.lessons_withheld) {
      fehler.push(`manifest entry for ${name}: lesson count does not match lessons_total minus lessons_withheld`);
    }
  }
  return fehler.length > 0 ? { fehler } : { manifest: roh as unknown as ExportManifest };
}

/**
 * Prueft einen Export gegen sein Manifest.
 *
 * `lies` wird nur fuer die Namen aus EXPORT_DATEIEN gerufen, und erst, wenn das ganze Manifest
 * gueltig ist. null heisst: Datei fehlt oder ist nicht lesbar.
 */
export function pruefeManifest(
  manifestText: string,
  lies: (name: ExportDatei) => Uint8Array | null,
): PruefErgebnis {
  const gelesen = liesManifest(manifestText);
  if ('fehler' in gelesen) return { code: 1, fehler: gelesen.fehler };
  const { manifest } = gelesen;

  const fehler: string[] = [];
  for (const soll of manifest.files) {
    const ist = lies(soll.name);
    if (ist === null) {
      fehler.push(`${soll.name} is missing or not a readable file`);
      continue;
    }
    if (ist.length !== soll.bytes) fehler.push(`${soll.name}: ${ist.length} bytes, expected ${soll.bytes}`);
    else if (sha256(ist) !== soll.sha256) fehler.push(`${soll.name}: SHA-256 does not match, the content was changed`);
    if (soll.name === 'lessons.jsonl') {
      const zeilen = ist.reduce((n, b) => (b === 0x0a ? n + 1 : n), 0);
      if (zeilen !== soll.lessons) fehler.push(`${soll.name}: ${zeilen} lines, expected ${soll.lessons}`);
    }
  }
  if (fehler.length > 0) return { code: 1, fehler, manifest };
  return { code: manifest.complete ? 0 : 2, fehler, manifest };
}
