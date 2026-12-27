/**
 * Guardrails als Claude-Code-PreToolUse-Hook (nur Bash, nur wenn eingeschaltet).
 *
 * Aus (Normalzustand): die allererste Zeile gibt '' zurueck — kein Dateizugriff,
 * kein Netz. An: Lektionen kommen aus der lokalen Bestandsdatei, die der
 * Ambient-Hook ohnehin pflegt (bestand-datei.ts); es gibt KEINEN Netzaufruf.
 * Fail-open: jeder Fehler endet mit '' (die Arbeit wird nie wegen der Wache gesperrt).
 */

import { bestandPfad, leseBestand } from '../../bestand-datei.js';
import { bloecke, eintraegeAus, leseSchwanz } from '../../protokoll-lesen.js';
import { istPluginAktiv } from '../registry.js';
import {
  aktionAusHook, baueGuardrails, hookAntwort as antwortAus, type Aktion, type RegelLektion,
} from './index.js';

export interface GuardrailHookNutzlast {
  tool_name?: unknown;
  tool_input?: { command?: unknown; file_path?: unknown };
  transcript_path?: unknown;
}

const VERLAUF_MAX = 50;

/** Erfolgreich gelaufene Bash-Befehle aus dem Protokollende (tool_use + tool_result ohne is_error). */
export function erfolgreicheBefehle(transcriptPfad: unknown): string[] | undefined {
  if (typeof transcriptPfad !== 'string' || !transcriptPfad) return undefined;
  try {
    const befehle = new Map<string, string>();
    const gut: string[] = [];
    for (const e of eintraegeAus(leseSchwanz(transcriptPfad))) {
      for (const b of bloecke(e)) {
        if (b.type === 'tool_use' && b.name === 'Bash' && b.id) {
          const c = (b.input as { command?: unknown } | undefined)?.command;
          if (typeof c === 'string') befehle.set(b.id, c);
        } else if (b.type === 'tool_result' && b.tool_use_id && b.is_error !== true) {
          const c = befehle.get(b.tool_use_id);
          if (c) gut.push(c);
        }
      }
    }
    return gut.slice(-VERLAUF_MAX);
  } catch {
    return undefined; // kein Protokoll = kein Build-Urteil
  }
}

const NUR_BEI_PUSH = /\bgit\b[^|;&\n]*\bpush\b/;

/**
 * Die Hook-Ausgabe (JSON-Text) oder ''. `instanzId` fehlt -> ''.
 * `bestand` ist fuer Tests austauschbar.
 */
export function guardrailHook(
  payload: GuardrailHookNutzlast | null | undefined,
  o: {
    env: Record<string, string | undefined>;
    instanzId: string | null | undefined;
    bestand?: (instanzId: string) => readonly RegelLektion[];
  },
): string {
  try {
    if (!istPluginAktiv('guardrails', { env: o.env })) return '';
    if (payload?.tool_name !== 'Bash' || !o.instanzId) return '';
    const befehl = payload.tool_input?.command;
    if (typeof befehl !== 'string' || !befehl.trim()) return '';
    const lektionen = o.bestand
      ? o.bestand(o.instanzId)
      : ((leseBestand(bestandPfad(o.instanzId))?.lessons ?? []) as RegelLektion[]);
    const wache = baueGuardrails(lektionen);
    if (wache.pruefungen === 0) return '';
    const verlauf = NUR_BEI_PUSH.test(befehl) ? erfolgreicheBefehle(payload.transcript_path) : undefined;
    const aktion: Aktion | null = aktionAusHook(payload as never, verlauf);
    if (!aktion) return '';
    const antwort = antwortAus(wache.evaluate(aktion));
    return antwort ? JSON.stringify(antwort) : '';
  } catch {
    return '';
  }
}
