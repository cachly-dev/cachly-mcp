/**
 * Umgebung fuer Tests, die am Projekt haengen (server-bereich.ts, projekt-bereich.ts). Aufruf im `describe` oder oben in der Datei.
 *
 *   mitEigenemHeim()   sonst traegt jeder Aufruf mit einem Wegwerf-Repo es in das echte ~/.cachly/projekte.json ein
 *   imTestProjekt()    ein Git-Projekt. Ohne das haengt das Ergebnis davon ab, wo der Test laeuft: die CI packt ein Archiv
 *                      ohne `.git` aus, und ohne Repo gibt es zu Recht keinen Projektstempel (PR #2109)
 */
import { afterAll, beforeAll } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vergissProjektOrdner } from '../server-bereich.js';

const VARIABLEN = ['HOME', 'USERPROFILE', 'CACHLY_AUTHOR', 'CLAUDE_PROJECT_DIR'];

function inEinemOrdner(richteEin: (ordner: string) => Record<string, string>): void {
  const vorher = new Map(VARIABLEN.map((k) => [k, process.env[k]]));
  let ordner = '';
  beforeAll(() => {
    ordner = mkdtempSync(join(tmpdir(), 'cachly-umgebung-'));
    Object.assign(process.env, richteEin(ordner));
    vergissProjektOrdner();
  });
  afterAll(() => {
    for (const [k, wert] of vorher) { if (wert === undefined) delete process.env[k]; else process.env[k] = wert; }
    vergissProjektOrdner();
    rmSync(ordner, { recursive: true, force: true });
  });
}

// Der Autor kommt sonst aus der Git-Konfiguration im echten Heim (autor.ts).
export const mitEigenemHeim = (): void => inEinemOrdner((heim) => ({ HOME: heim, USERPROFILE: heim, CACHLY_AUTHOR: 'Test Person' }));

export const imTestProjekt = (name = 'cachly'): void => inEinemOrdner((ordner) => {
  mkdirSync(join(ordner, '.git'));
  writeFileSync(join(ordner, '.git', 'config'), `[remote "origin"]\n\turl = https://github.com/beispiel/${name}.git\n`);
  return { CLAUDE_PROJECT_DIR: ordner };
});
