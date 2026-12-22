/**
 * `init --with-governance-ci`: die Ratsche gegen neue Regel-Verstoesse in GitHub Actions.
 *
 * Schreibt zwei Dateien in die Wurzel des Git-Repos:
 *   - `.audit-rules-baseline.json`: die Befunde von heute, erzeugt von
 *     `@cachly-dev/audit-rules --save-baseline`. Hier wird nichts nachgerechnet.
 *   - `.github/workflows/cachly-rules-ratchet.yml`: ruft `audit-rules --ratchet`
 *     auf. Rot nur bei einem Befund, der nicht in der Baseline steht.
 *
 * Es gibt keine Note und keinen Score, nur Befunde und ihre Anzahl.
 *
 * Regeln:
 *   - Eine vorhandene Datei wird NIE ueberschrieben. Bei der Baseline waere das
 *     sogar falsch: ein zweiter Lauf wuerde neue Verstoesse still einfrieren.
 *   - Erst die Baseline, dann der Workflow. Ohne Baseline bricht `--ratchet` mit
 *     Code 3 ab; ein Workflow allein waere von Anfang an rot.
 *   - Die Version ist fest, damit eine neue Regel im Pruefer nicht ueber Nacht
 *     fremde Pipelines rot macht.
 */
import { spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { gitLesen } from './git-ohne-shell.js';

/** Feste Version des Pruefers. `--ratchet` gibt es dort ab 0.6.1. */
export const AUDIT_RULES_PAKET = '@cachly-dev/audit-rules@0.6.1';
export const RATSCHE_WORKFLOW_DATEI = '.github/workflows/cachly-rules-ratchet.yml';
export const RATSCHE_BASELINE_DATEI = '.audit-rules-baseline.json';

/** Argumente fuer den Pruefer. Baseline und Ratsche muessen denselben Pfad scannen (`.`). */
export const BASELINE_ARGUMENTE: readonly string[] = ['--save-baseline', RATSCHE_BASELINE_DATEI, '.'];
const BASELINE_BEFEHL = `npx -y ${AUDIT_RULES_PAKET} ${BASELINE_ARGUMENTE.join(' ')}`;

export function ratscheWorkflow(): string {
  return `# Fails only when a change adds a NEW finding to your AI rule files
# (CLAUDE.md, AGENTS.md, .mcp.json, ...). Known findings are in ${RATSCHE_BASELINE_DATEI}.
# After a clean-up, lock in the lower number and commit the file:
#   ${BASELINE_BEFEHL}
name: cachly rules ratchet

on:
  pull_request:
  push:
    branches: [main, master]

permissions:
  contents: read

jobs:
  ratchet:
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - name: No new findings in AI rule files
        run: npx -y ${AUDIT_RULES_PAKET} --ratchet ${RATSCHE_BASELINE_DATEI} .
`;
}

export type DateiStand = 'geschrieben' | 'unveraendert' | 'abweichend' | 'geplant' | 'fehler';

export interface BaselineZahlen { total: number; errors: number; warnings: number }

export interface GovernanceErgebnis {
  /** Ordner, in dem beide Dateien liegen: die Wurzel des Git-Repos, sonst der Projektordner. */
  wurzel: string;
  baseline: DateiStand;
  workflow: DateiStand;
  /** Nur bei einer frisch geschriebenen Baseline. */
  zahlen?: BaselineZahlen;
  /** Warum etwas nicht geschrieben wurde. */
  grund?: string;
}

/** Laesst den Pruefer in `ordner` laufen. `null`: Erfolg, sonst der Grund. */
export type PrueferLauf = (ordner: string) => string | null;

const starteNpx: PrueferLauf = (ordner) => {
  // npx ist unter Windows eine .cmd-Datei und startet nur ueber cmd. Alle
  // Argumente sind fest, der Ordner geht nur als cwd hinein.
  const npx = ['npx', '-y', AUDIT_RULES_PAKET, ...BASELINE_ARGUMENTE];
  const [befehl, ...args] = process.platform === 'win32' ? ['cmd', '/c', ...npx] : npx;
  const r = spawnSync(befehl!, args, { cwd: ordner, encoding: 'utf-8', timeout: 120_000, windowsHide: true });
  if (r.error) return r.error.message;
  if (r.status === 0) return null;
  const letzteZeile = (r.stderr ?? '').trim().split(/\r?\n/).pop() ?? '';
  return letzteZeile || `exit code ${r.status ?? r.signal}`;
};

/** Auch eine Verknuepfung ins Leere gilt als vorhanden. */
function vorhanden(pfad: string): boolean {
  try { lstatSync(pfad); return true; } catch { return false; }
}

function repoWurzel(projektDir: string): string {
  try { return resolve(gitLesen(projektDir, ['rev-parse', '--show-toplevel']).trim()); } catch { return resolve(projektDir); }
}

function liesZahlen(pfad: string): BaselineZahlen | null {
  try {
    const b = JSON.parse(readFileSync(pfad, 'utf-8')) as Partial<BaselineZahlen> & { entries?: unknown };
    if (!Array.isArray(b.entries) || typeof b.total !== 'number' || typeof b.errors !== 'number' || typeof b.warnings !== 'number') return null;
    return { total: b.total, errors: b.errors, warnings: b.warnings };
  } catch {
    return null;
  }
}

const meldung = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function richteGovernanceCiEin(
  projektDir: string,
  { dryRun = false, pruefer = starteNpx }: { dryRun?: boolean; pruefer?: PrueferLauf } = {},
): GovernanceErgebnis {
  const wurzel = repoWurzel(projektDir);
  const baselinePfad = join(wurzel, RATSCHE_BASELINE_DATEI);
  const workflowPfad = join(wurzel, RATSCHE_WORKFLOW_DATEI);
  const ergebnis: GovernanceErgebnis = { wurzel, baseline: 'unveraendert', workflow: 'unveraendert' };

  const workflowDa = vorhanden(workflowPfad);
  if (workflowDa) {
    let alt = '';
    try { alt = readFileSync(workflowPfad, 'utf-8'); } catch { /* unlesbar: gilt als abweichend */ }
    if (alt.replace(/\r\n/g, '\n') !== ratscheWorkflow()) ergebnis.workflow = 'abweichend';
  }
  const baselineDa = vorhanden(baselinePfad);

  if (dryRun) {
    if (!baselineDa) ergebnis.baseline = 'geplant';
    if (!workflowDa) ergebnis.workflow = 'geplant';
    return ergebnis;
  }

  if (!baselineDa) {
    const fehler = pruefer(wurzel);
    const zahlen = fehler === null ? liesZahlen(baselinePfad) : null;
    if (!zahlen) {
      ergebnis.baseline = 'fehler';
      ergebnis.grund = fehler ?? 'audit-rules wrote no readable baseline';
      if (!workflowDa) ergebnis.workflow = 'fehler';
      return ergebnis;
    }
    ergebnis.baseline = 'geschrieben';
    ergebnis.zahlen = zahlen;
  }

  if (!workflowDa) {
    try {
      mkdirSync(dirname(workflowPfad), { recursive: true });
      // 'wx' statt Pruefen-dann-Schreiben: legt nur neu an, ersetzt nie.
      writeFileSync(workflowPfad, ratscheWorkflow(), { encoding: 'utf-8', flag: 'wx' });
      ergebnis.workflow = 'geschrieben';
    } catch (e) {
      ergebnis.workflow = 'fehler';
      ergebnis.grund = meldung(e);
    }
  }
  return ergebnis;
}

export function governanceFehlgeschlagen(e: GovernanceErgebnis): boolean {
  return e.baseline === 'fehler' || e.workflow === 'fehler';
}

/** Ausgabezeilen fuer das Terminal. */
export function formatiereGovernance(e: GovernanceErgebnis): string[] {
  const zeilen = [`\nRules ratchet for GitHub Actions (${e.wurzel}):`];
  if (e.baseline === 'geschrieben' && e.zahlen) {
    const { total, errors, warnings } = e.zahlen;
    zeilen.push(`✅ Written: ${RATSCHE_BASELINE_DATEI} (${total} existing finding(s): ${errors} error(s), ${warnings} warning(s))`);
    if (errors > 0) {
      zeilen.push(`⚠️  The baseline accepts ${errors} existing error(s), for example a leaked key. CI stays green for them, so look at them now: npx -y ${AUDIT_RULES_PAKET} .`);
    }
  } else if (e.baseline === 'unveraendert') {
    zeilen.push(`✓  Kept: ${RATSCHE_BASELINE_DATEI} (already there, never overwritten)`);
  } else if (e.baseline === 'geplant') {
    zeilen.push(`   Would write: ${RATSCHE_BASELINE_DATEI}`);
  }

  if (e.workflow === 'geschrieben') zeilen.push(`✅ Written: ${RATSCHE_WORKFLOW_DATEI}`);
  else if (e.workflow === 'unveraendert') zeilen.push(`✓  Unchanged: ${RATSCHE_WORKFLOW_DATEI}`);
  else if (e.workflow === 'abweichend') zeilen.push(`⚠️  ${RATSCHE_WORKFLOW_DATEI} exists with other content and was left as it is. To get the current version, delete it and run this again.`);
  else if (e.workflow === 'geplant') zeilen.push(`   Would write: ${RATSCHE_WORKFLOW_DATEI}`);

  if (e.baseline === 'fehler') {
    zeilen.push(`❌ No baseline: ${e.grund}. The workflow was not written, because it needs one. Run this again, or create the baseline by hand: ${BASELINE_BEFEHL}`);
  } else if (e.workflow === 'fehler') {
    zeilen.push(`❌ Could not write ${RATSCHE_WORKFLOW_DATEI}: ${e.grund}`);
  } else if (e.baseline === 'geschrieben' || e.workflow === 'geschrieben') {
    zeilen.push('   Commit both files together with your rule files. A file that a rule mentions but that is not in Git counts as missing in CI.');
  }
  return zeilen;
}
